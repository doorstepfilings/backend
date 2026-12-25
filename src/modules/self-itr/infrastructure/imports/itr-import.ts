import { BadRequestException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { readSheet } from 'read-excel-file/node';
import {
  MODULES,
  type Entry,
  type ItrDraft,
  type JsonValue,
} from '../../domain/itr-domain';
import { assertSafeJson } from '../../domain/itr-validation';
import {
  guidedPrefill,
  prefillFromAisJson,
} from '../../application/itr-prefill';
import {
  detectBrokerFormat,
  isDomesticBroker,
  isForeignBroker,
  parse26AsRows,
  parseDomesticBrokerRows,
  parseForeignBrokerRows,
  parseFriendlyInterestRows,
} from './itr-broker-import';
export type ImportPayload = {
  records: Record<string, Entry[]>;
  official: Record<string, JsonValue>;
};
export type ImportPreview = {
  name: string;
  sha256: string;
  parser: string;
  payload: ImportPayload;
  warnings: string[];
  paths: string[];
};
export type ImportFile = {
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
};

export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
    if (rows.length > 1000 || cell.length > 4000)
      throw new BadRequestException(
        'Import exceeds the 1,000-row / 4,000-character field limit.',
      );
  }
  if (quoted) throw new BadRequestException('Unclosed quoted CSV field.');
  row.push(cell);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
function templateRecords(rows: string[][], moduleId: string): Entry[] {
  const mod = MODULES.find((m) => m.id === moduleId);
  if (!mod)
    throw new BadRequestException('Choose a supported destination section.');
  const [headers, ...body] = rows;
  if (!headers?.length || body.length > 1000)
    throw new BadRequestException(
      'Template is empty or contains too many rows.',
    );
  const rawHeaders = headers.map((h) => h.replace(/^\uFEFF/, '').trim());
  const keys = rawHeaders.map((header) => {
    const normalized = header.toLowerCase();
    const matched = mod.fields.find(
      (f) => f.key === header || f.label.trim().toLowerCase() === normalized,
    );
    return matched?.key ?? '';
  });
  if (new Set(keys).size !== keys.length || keys.some((k) => !k))
    throw new BadRequestException(
      'Use the downloaded template headers for this section.',
    );
  return body
    .filter((row) => row.some(Boolean))
    .map((row) => {
      if (row.length !== keys.length)
        throw new BadRequestException(
          'CSV row has a different number of columns than its header.',
        );
      const values = Object.fromEntries(
        keys.map((key, i) => [key, row[i]?.trim() || '']),
      );
      for (const [key, value] of Object.entries(values)) {
        const field = mod.fields.find((candidate) => candidate.key === key);
        if (value && field?.options && !field.options.includes(value))
          throw new BadRequestException(
            `Choose a listed option for ${field.label} in the import template.`,
          );
      }
      return { id: randomUUID(), ...values };
    });
}
function checkZip(buffer: Buffer) {
  let size = 0;
  let entries = 0;
  for (let offset = 0; offset + 46 < buffer.length; offset++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) continue;
    size += buffer.readUInt32LE(offset + 24);
    entries++;
    if (size > 25 * 1024 * 1024 || entries > 1000)
      throw new BadRequestException(
        'Expanded workbook exceeds the import limit.',
      );
  }
  if (!entries) throw new BadRequestException('Invalid XLSX workbook.');
}
export async function parseImport(
  file: ImportFile,
  draft: ItrDraft,
  moduleId?: string,
  sourceFormat?: string,
): Promise<ImportPreview> {
  const bytes = file.buffer;
  if (!bytes?.length || bytes.length > 5 * 1024 * 1024)
    throw new BadRequestException('Select an import file no larger than 5 MB.');
  const name = (file.originalname || 'import')
    .split(/[\\/]/)
    .pop()!
    .slice(0, 255);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const payload: ImportPayload = { records: {}, official: {} };
  const warnings: string[] = [];
  let parser = '';
  try {
    if (/\.json$/i.test(name)) {
      const parsed: unknown = JSON.parse(bytes.toString('utf8'));
      assertSafeJson(parsed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('Invalid JSON root.');
      const json = parsed as Record<string, JsonValue>;
      if (
        sourceFormat === 'ais' ||
        json.aisData !== undefined ||
        json.tisData !== undefined ||
        json.SFT !== undefined
      ) {
        parser = 'ais-json-v1';
        const expectedPan = draft.records.contact?.[0]?.pan;
        const aisPan =
          typeof json.pan === 'string'
            ? json.pan
            : typeof json.PAN === 'string'
              ? json.PAN
              : '';
        if (expectedPan && aisPan && aisPan !== expectedPan)
          throw new BadRequestException(
            'The taxpayer PAN in this AIS import does not match your return.',
          );
        const ais = prefillFromAisJson(json);
        if (!Object.keys(ais.records).length)
          throw new BadRequestException(
            'No supported interest, dividend or tax credit entries were found in this AIS JSON.',
          );
        payload.records = ais.records;
        warnings.push(...ais.warnings);
      } else {
        parser = 'official-json-v1';
        const itr =
          json.ITR && typeof json.ITR === 'object'
            ? (json.ITR as Record<string, JsonValue>)
            : json;
        const rootKey = Object.keys(itr).find((k) => /^ITR[1-4]$/.test(k));
        const root = rootKey ? itr[rootKey] : json;
        if (!root || typeof root !== 'object' || Array.isArray(root))
          throw new Error('Invalid return.');
        const data = root as Record<string, JsonValue>;
        const text = JSON.stringify(data);
        const years = [
          ...text.matchAll(/"AssessmentYear"\s*:\s*"?(\d{4})/g),
        ].map((m) => m[1]);
        if (!years.length || years.some((y) => y !== '2026'))
          throw new BadRequestException('Import must identify AY 2026–27.');
        const pans = [
          ...text.matchAll(/"PAN"\s*:\s*"([A-Z]{5}\d{4}[A-Z])"/g),
        ].map((m) => m[1]);
        const expectedPan = draft.records.contact?.[0]?.pan;
        // Only taxpayer PAN is compared; employer/co-owner/donee PAN may legitimately differ.
        const personal = (data.PersonalInfo ||
          (data.PartA_GEN1 as Record<string, JsonValue> | undefined)
            ?.PersonalInfo) as Record<string, JsonValue> | undefined;
        const taxpayerPan = personal?.PAN;
        if (typeof taxpayerPan !== 'string' || !pans.length)
          throw new BadRequestException(
            'Import does not identify the taxpayer PAN.',
          );
        if (expectedPan && taxpayerPan !== expectedPan)
          throw new BadRequestException(
            'The taxpayer PAN in this import does not match your return.',
          );
        payload.records = guidedPrefill(data);
        payload.official = data;
        warnings.push(
          'Official schedules are retained in Advanced schedules. Reconcile guided income records before calculating; imported totals are not automatically added a second time.',
        );
      }
    } else if (/\.csv$/i.test(name) || /\.xlsx$/i.test(name)) {
      let rows: string[][];
      if (/\.csv$/i.test(name)) {
        parser = 'doorstep-csv-v1';
        rows = csvRows(bytes.toString('utf8'));
      } else {
        parser = 'doorstep-xlsx-v1';
        checkZip(bytes);
        const sheet = await readSheet(bytes, 1);
        if (sheet.length > 1001 || sheet.some((row) => row.length > 100))
          throw new BadRequestException(
            'Use one template worksheet with at most 1,000 data rows.',
          );
        rows = sheet.map((row) =>
          row.map((value) =>
            value instanceof Date
              ? value.toISOString().slice(0, 10)
              : value === null
                ? ''
                : String(value),
          ),
        );
      }
      const headers = (rows[0] || []).map((h) =>
        h
          .replace(/^\uFEFF/, '')
          .trim()
          .toLowerCase(),
      );
      const brokerFormat = detectBrokerFormat(headers, sourceFormat);
      if (brokerFormat && isForeignBroker(brokerFormat)) {
        const parsedForeign = parseForeignBrokerRows(rows, brokerFormat);
        if (!Object.keys(parsedForeign.records).length)
          throw new BadRequestException(
            'No foreign asset or equity rows could be mapped from this file.',
          );
        parser = parsedForeign.parser;
        payload.records = parsedForeign.records;
        warnings.push(...parsedForeign.warnings);
      } else if (brokerFormat && isDomesticBroker(brokerFormat)) {
        const parsedBroker = parseDomesticBrokerRows(rows, brokerFormat);
        if (!Object.keys(parsedBroker.records).length)
          throw new BadRequestException(
            'No capital gains or dividend rows could be mapped from this broker file.',
          );
        parser = parsedBroker.parser;
        payload.records = parsedBroker.records;
        warnings.push(...parsedBroker.warnings);
      } else if (brokerFormat === '26as') {
        const parsed26As = parse26AsRows(rows);
        if (!Object.keys(parsed26As.records).length)
          throw new BadRequestException(
            'No 26AS tax credit rows were found in this file.',
          );
        parser = parsed26As.parser;
        payload.records = parsed26As.records;
        warnings.push(...parsed26As.warnings);
      } else if (
        moduleId === 'interest' &&
        sourceFormat !== 'doorstep-template'
      ) {
        const friendly = parseFriendlyInterestRows(rows);
        if (friendly) {
          parser = 'interest-csv-v1';
          payload.records.interest = friendly;
        } else {
          payload.records[moduleId] = templateRecords(rows, moduleId);
        }
      } else {
        payload.records[moduleId || ''] = templateRecords(rows, moduleId || '');
      }
    } else if (
      /\.pdf$/i.test(name) &&
      bytes.subarray(0, 5).toString() === '%PDF-'
    ) {
      parser = 'form16-text-v1';
      const { PDFParse } = await import('pdf-parse');
      const pdf = new PDFParse({ data: new Uint8Array(bytes) });
      let text: string;
      try {
        text = (await pdf.getText({ first: 30 })).text;
      } finally {
        await pdf.destroy();
      }
      const pan = draft.records.contact?.[0]?.pan;
      if (!pan || !text.includes(pan))
        throw new BadRequestException(
          'Enter your PAN first; the Form 16 must contain that taxpayer PAN.',
        );
      if (!/2025\s*[-–/]\s*(?:20)?26|2026\s*[-–/]\s*(?:20)?27/.test(text))
        throw new BadRequestException(
          'Could not establish the supported financial year in this PDF.',
        );
      const tan = text.match(/\b[A-Z]{4}\d{5}[A-Z]\b/)?.[0] || '';
      const employerMatch = text.match(
        /(?:name and address of the employer|employer name|employer)\s*[:-]?\s*([^\n]{3,120})/i,
      );
      const employerName = employerMatch ? employerMatch[1].trim() : '';
      const stripSectionRefs = (snippet: string) =>
        snippet
          .replace(/\b(?:u\/s|sec(?:tion)?)\s*\d+(?:\([a-z0-9]+\))*/gi, ' ')
          .replace(
            /\b17\s*\(\s*\d+\s*\)|\b10\s*\([^)]+\)|\b16\s*\([^)]+\)|\b80[A-Z]+\b/gi,
            ' ',
          );
      const matchAmount = (pattern: RegExp) => {
        const match = text.match(pattern);
        if (!match) return '';
        const cleaned = stripSectionRefs(match[0]);
        const nums = [...cleaned.matchAll(/([\d,]+(?:\.\d{1,2})?)/g)].map((m) =>
          m[1].replace(/,/g, ''),
        );
        return nums.length ? nums[nums.length - 1] : '';
      };
      const gross = matchAmount(
        /(?:salary\s+as\s+per\s+(?:provisions|section)\s*(?:contained\s+in\s+)?(?:sec(?:tion)?\.?\s*)?17\s*\(?1\)?)[^\n]{0,120}/i,
      );
      const perquisites = matchAmount(
        /(?:value\s+of\s+perquisites\s+(?:under\s+)?section\s*17\s*\(?2\)?)[^\n]{0,120}/i,
      );
      const profitsInLieu = matchAmount(
        /(?:profits\s+in\s+lieu\s+of\s+salary\s+(?:under\s+)?section\s*17\s*\(?3\)?)[^\n]{0,120}/i,
      );
      const hraExemption = matchAmount(
        /(?:house\s+rent\s+allowance[^\n]{0,80}10\s*\(?13A\)?)[^\n]{0,80}/i,
      );
      const ltaExemption = matchAmount(
        /(?:travel\s+concession[^\n]{0,80}10\s*\(?5\)?)[^\n]{0,80}/i,
      );
      const professionalTax = matchAmount(
        /(?:tax\s+on\s+employment[^\n]{0,80}16\s*\(?iii\)?)[^\n]{0,80}/i,
      );
      const tds = matchAmount(
        /(?:total\s*\(?rs\.?\)?\s*tax\s+deducted|total\s+tax\s+deducted\s+at\s+source)[^\n]{0,100}/i,
      );
      if (!gross || !tan)
        throw new BadRequestException(
          'This Form 16 layout could not be reliably extracted. Keep it as a supporting document and enter salary manually.',
        );
      payload.records.salary = [
        {
          id: randomUUID(),
          name: employerName,
          tan,
          gross,
          ...(perquisites ? { perquisites } : {}),
          ...(profitsInLieu ? { profitsInLieu } : {}),
          ...(hraExemption ? { hraExemption } : {}),
          ...(ltaExemption ? { ltaExemption } : {}),
          ...(professionalTax ? { professionalTax } : {}),
          ...(tds ? { tds } : {}),
        },
      ];
      const ded80C = matchAmount(
        /(?:section\s*80C\b)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i,
      );
      const ded80D = matchAmount(
        /(?:section\s*80D\b)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i,
      );
      const deductions: Entry[] = [];
      if (ded80C && Number(ded80C) > 0)
        deductions.push({
          id: randomUUID(),
          section: '80C',
          description: 'Section 80C (Form 16)',
          amount: ded80C,
        });
      if (ded80D && Number(ded80D) > 0)
        deductions.push({
          id: randomUUID(),
          section: '80D',
          description: 'Section 80D (Form 16)',
          amount: ded80D,
        });
      if (deductions.length) payload.records.deductions = deductions;
      warnings.push(
        'Review the employer name, salary, exemptions, deductions and TDS against your Form 16 before applying. Text extraction may omit fields.',
      );
    } else
      throw new BadRequestException(
        'Supported imports: official ITD/AIS JSON, Doorstep/broker CSV/XLSX files, and text-based Form 16 PDF.',
      );
    if (Buffer.byteLength(JSON.stringify(payload)) > 2 * 1024 * 1024)
      throw new BadRequestException('Parsed import is too large.');
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(
      'This file could not be read. Use a supported template or enter the details manually.',
    );
  }
  const paths = [
    ...Object.keys(payload.records).map((k) => `records.${k}`),
    ...Object.keys(payload.official).map((k) => `official.${k}`),
  ];
  return { name, sha256, parser, payload, warnings, paths };
}
export function mergeImport(
  draft: ItrDraft,
  payload: ImportPayload,
  paths: string[],
): ItrDraft {
  const result = structuredClone(draft);
  for (const path of paths) {
    if (path.startsWith('records.')) {
      const id = path.slice(8);
      const rows = payload.records[id];
      const mod = MODULES.find((m) => m.id === id);
      if (!mod || !rows)
        throw new BadRequestException('Invalid import selection.');
      const existing = result.records[id] || [];
      if (mod.singleton)
        result.records[id] = [{ ...(existing[0] || {}), ...rows[0] }];
      else {
        const signature = (entry: Entry) =>
          JSON.stringify(
            Object.entries(entry)
              .filter(([key]) => key !== 'id')
              .sort(),
          );
        const signatures = new Set(existing.map(signature));
        for (const row of rows) {
          if (signatures.has(signature(row)))
            throw new BadRequestException(
              'Import contains a record already in this return.',
            );
          if (
            id === 'salary' &&
            existing.some((e) => e.tan && e.tan === row.tan)
          )
            throw new BadRequestException(
              'An employer with this TAN already exists. Edit the existing salary record to avoid duplicate income.',
            );
          signatures.add(signature(row));
        }
        result.records[id] = [...existing, ...rows];
      }
    } else if (path.startsWith('official.')) {
      const key = path.slice(9);
      if (!(key in payload.official))
        throw new BadRequestException('Invalid schedule selection.');
      result.official[key] = payload.official[key];
    } else throw new BadRequestException('Invalid import destination.');
  }
  return result;
}
