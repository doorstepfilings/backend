import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULES, type ItrForm } from '../../domain/itr-domain';
import type { Issue } from '../../domain/itr-domain';
import Ajv from 'ajv-draft-04';
import type { ValidateFunction } from 'ajv';
import Decimal from 'decimal.js';

export interface SchemaNode {
  type?: string;
  title?: string;
  description?: string;
  $ref?: string;
  properties?: Record<string, SchemaNode>;
  definitions?: Record<string, SchemaNode>;
  items?: SchemaNode;
  required?: string[];
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  allOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  additionalProperties?: boolean;
}
export interface OfficialField {
  path: string;
  schedule: string;
  label: string;
  type: string;
  required: boolean;
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  source: string;
  mode: 'entered' | 'calculated' | 'system';
}
export const SCHEMA_FILES: Record<
  ItrForm,
  { file: string; sha256: string; url: string }
> = {
  ITR1: {
    file: 'ITR-1_2026_Main_V1.1.json',
    sha256: 'ee0729b982386837074e60523feb73d8d668ccb85a90bc3916e8e16a8235e732',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-06/ITR-1_2026_Main_V1.1.json',
  },
  ITR2: {
    file: 'ITR-2_2026_Main_V1.2.json',
    sha256: 'b35f9052616a1b00d8d9810ebe08b4efbbb2d02e45bb78f77146cbcf0ce9a1cf',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-08/ITR-2_2026_Main_V1.2.json',
  },
  ITR3: {
    file: 'ITR-3_2026_Main_V1.1.json',
    sha256: 'a1bd1a4020db0faff2ad1af738fd2ea599790e7c3b265fc4f5d979e280f0b8ae',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-3_2026_Main_V1.1.json',
  },
  ITR4: {
    file: 'ITR-4_2026_Main_V1.1.json',
    sha256: 'e4f640764e3c523bdf391c1f5a07adebcf02e033ec8b209240b6f75fb612cf87',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-4_2026_Main_V1.1.json',
  },
};
const cache = new Map<
  ItrForm,
  { schema: SchemaNode; tree: SchemaNode; fields: OfficialField[] }
>();
const partialValidators = new Map<ItrForm, ValidateFunction>();
const completeValidators = new Map<ItrForm, ValidateFunction>();

function calendarIssues(
  values: unknown,
  node: SchemaNode,
  path = 'official',
): Issue[] {
  if (
    typeof values === 'string' &&
    node.pattern?.includes('(0[1-9]|1[0-2])') &&
    /^\d{4}-\d{2}-\d{2}$/.test(values) &&
    (!Number.isFinite(Date.parse(values)) ||
      new Date(values).toISOString().slice(0, 10) !== values)
  )
    return [
      {
        fieldPath: path,
        severity: 'error',
        message: `${path} must be a valid calendar date.`,
      },
    ];
  if (Array.isArray(values) && node.items)
    return values.flatMap((value, index) =>
      calendarIssues(value, node.items!, `${path}.${index}`),
    );
  if (values && typeof values === 'object')
    return Object.entries(values).flatMap(([key, value]) =>
      node.properties?.[key]
        ? calendarIssues(value, node.properties[key], `${path}.${key}`)
        : [],
    );
  return [];
}

function arithmeticIssues(values: Record<string, unknown>): Issue[] {
  const issues: Issue[] = [];
  const object = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const rows = (value: unknown) =>
    Array.isArray(value) ? value.map(object) : [];
  const numeric = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);
  const equal = (
    row: Record<string, unknown>,
    target: string,
    parts: string[],
    path: string,
  ) => {
    if (!numeric(row[target]) || !parts.every((key) => numeric(row[key])))
      return;
    const total = parts.reduce(
      (sum, key) => sum.plus(row[key] as number),
      new Decimal(0),
    );
    if (!total.equals(row[target]))
      issues.push({
        fieldPath: `${path}.${target}`,
        severity: 'error',
        message: `${target} must equal the sum of ${parts.join(', ')}.`,
      });
  };
  for (const key of ['ITR1_IncomeDeductions', 'IncomeDeductions'])
    equal(
      object(values[key]),
      'GrossSalary',
      ['Salary', 'PerquisitesValue', 'ProfitsInSalary'],
      `official.${key}`,
    );
  const scheduleS = object(values.ScheduleS);
  const salaries = rows(scheduleS.Salaries);
  salaries.forEach((row, index) =>
    equal(
      object(row.Salarys),
      'GrossSalary',
      ['Salary', 'ValueOfPerquisites', 'ProfitsinLieuOfSalary'],
      `official.ScheduleS.Salaries.${index}.Salarys`,
    ),
  );
  if (
    salaries.length &&
    numeric(scheduleS.TotalGrossSalary) &&
    salaries.every((row) => numeric(object(row.Salarys).GrossSalary))
  ) {
    const total = salaries.reduce(
      (sum, row) => sum.plus(object(row.Salarys).GrossSalary as number),
      new Decimal(0),
    );
    if (!total.equals(scheduleS.TotalGrossSalary))
      issues.push({
        fieldPath: 'official.ScheduleS.TotalGrossSalary',
        severity: 'error',
        message:
          'Total gross salary must equal the sum of employer gross salaries.',
      });
  }
  const vda = object(values.ScheduleVDA);
  const transfers = rows(vda.ScheduleVDADtls);
  transfers.forEach((row, index) => {
    if (
      numeric(row.AcquisitionCost) &&
      numeric(row.ConsidReceived) &&
      numeric(row.IncomeFromVDA) &&
      !Decimal.max(
        0,
        new Decimal(row.ConsidReceived).minus(row.AcquisitionCost),
      ).equals(row.IncomeFromVDA)
    )
      issues.push({
        fieldPath: `official.ScheduleVDA.ScheduleVDADtls.${index}.IncomeFromVDA`,
        severity: 'error',
        message:
          'VDA income must equal consideration less acquisition cost, with each loss restricted to zero.',
      });
    if (
      typeof row.DateofAcquisition === 'string' &&
      typeof row.DateofTransfer === 'string' &&
      row.DateofAcquisition > row.DateofTransfer
    )
      issues.push({
        fieldPath: `official.ScheduleVDA.ScheduleVDADtls.${index}.DateofTransfer`,
        severity: 'error',
        message: 'Transfer cannot precede acquisition.',
      });
  });
  for (const [target, head] of [
    ['TotIncCapGain', 'CG'],
    ['TotIncBusiness', 'BI'],
  ]) {
    if (
      !transfers.length ||
      !numeric(vda[target]) ||
      !transfers.every(
        (row) =>
          numeric(row.IncomeFromVDA) &&
          ['CG', 'BI'].includes(String(row.HeadUndIncTaxed)),
      )
    )
      continue;
    const total = transfers
      .filter((row) => row.HeadUndIncTaxed === head)
      .reduce(
        (sum, row) => sum.plus(row.IncomeFromVDA as number),
        new Decimal(0),
      );
    if (!total.equals(vda[target]))
      issues.push({
        fieldPath: `official.ScheduleVDA.${target}`,
        severity: 'error',
        message: 'VDA head total must equal its transfer income rows.',
      });
  }
  const bp = object(values.ScheduleBP);
  equal(
    object(bp.PersumptiveInc44AD),
    'GrsTotalTrnOver',
    ['GrsTrnOverBank', 'GrsTotalTrnOverInCash', 'GrsTrnOverAnyOthMode'],
    'official.ScheduleBP.PersumptiveInc44AD',
  );
  equal(
    object(bp.PersumptiveInc44ADA),
    'GrsReceipt',
    [
      'GrsTrnOverBank44ADA',
      'GrsTotalTrnOverInCash44ADA',
      'GrsTrnOverAnyOthMode44ADA',
    ],
    'official.ScheduleBP.PersumptiveInc44ADA',
  );
  return issues;
}

/** Validate the complete ITD envelope without relaxing required fields. */
export function validateCompleteOfficial(
  values: Record<string, unknown>,
  form: ItrForm,
): Issue[] {
  let validate = completeValidators.get(form);
  if (!validate) {
    const ajv = new Ajv({
      allErrors: true,
      strict: false,
      validateFormats: false,
    });
    validate = ajv.compile(officialSchema(form).schema);
    completeValidators.set(form, validate);
  }
  validate({ ITR: { [form]: values } });
  const issues: Issue[] = (validate.errors || []).slice(0, 200).map((error) => {
    const path = error.instancePath
      .replace(/^\/ITR\/ITR[1-4]/, '')
      .split('/')
      .filter(Boolean)
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (
      error.keyword === 'required' &&
      typeof error.params.missingProperty === 'string'
    )
      path.push(error.params.missingProperty);
    const fieldPath = ['official', ...path].join('.');
    return {
      fieldPath,
      severity: 'error',
      message: `${fieldPath} ${error.message || 'is invalid'}.`,
    };
  });
  return [
    ...issues,
    ...calendarIssues(values, officialSchema(form).tree),
    ...arithmeticIssues(values),
  ];
}
export function validateOfficial(
  values: Record<string, unknown>,
  form: ItrForm,
): Issue[] {
  if (!Object.keys(values).length) return [];
  let validate = partialValidators.get(form);
  if (!validate) {
    const source = officialSchema(form).schema;
    const partial = JSON.parse(
      JSON.stringify({
        ...source.definitions?.[form],
        definitions: source.definitions,
      }),
    ) as SchemaNode;
    const relax = (node: SchemaNode) => {
      delete node.required;
      for (const child of Object.values(node.properties || {})) relax(child);
      for (const child of Object.values(node.definitions || {})) relax(child);
      if (node.items) relax(node.items);
      for (const child of [
        ...(node.allOf || []),
        ...(node.anyOf || []),
        ...(node.oneOf || []),
      ])
        relax(child);
    };
    relax(partial);
    const ajv = new Ajv({
      allErrors: true,
      strict: false,
      validateFormats: false,
    });
    validate = ajv.compile(partial);
    partialValidators.set(form, validate);
  }
  validate(values);
  const issues: Issue[] = (validate.errors || [])
    .slice(0, 100)
    .map((error) => ({
      fieldPath: `official${error.instancePath.replaceAll('/', '.')}`,
      severity: 'error',
      message: `Official schedule field ${error.instancePath || 'root'} ${error.message || 'is invalid'}.`,
    }));
  return [
    ...issues,
    ...calendarIssues(values, officialSchema(form).tree),
    ...arithmeticIssues(values),
  ];
}
export function labelFor(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
}

/** Translate the official address code to the guided form's state choices. */
export function guidedStateName(code: string): string {
  if (code === '99') return 'Outside India';
  if (code === '07' || code === '08')
    return 'Dadra and Nagar Haveli and Daman and Diu';
  const description =
    officialSchema('ITR1').schema.definitions?.Address?.properties?.StateCode
      ?.description;
  const name = description
    ?.split(';')
    .map((entry) => entry.trim().match(/^(\d{2})\s*-\s*(.+)$/))
    .find((entry) => entry?.[1] === code)?.[2];
  const options =
    MODULES.find((module) => module.id === 'address')?.fields.find(
      (field) => field.key === 'state',
    )?.options || [];
  return (
    options.find((option) => option.toLowerCase() === name?.toLowerCase()) ||
    code
  );
}

export function guidedStateCode(
  name: string,
  existing?: unknown,
): string | undefined {
  if (/^\d{2}$/.test(name)) return name;
  if (typeof existing === 'string' && guidedStateName(existing) === name)
    return existing;
  const codes =
    officialSchema('ITR1').schema.definitions?.Address?.properties?.StateCode
      ?.enum || [];
  const matches = codes.filter(
    (code) => typeof code === 'string' && guidedStateName(code) === name,
  );
  return matches.length === 1 ? String(matches[0]) : undefined;
}
export function officialSchema(form: ItrForm) {
  const hit = cache.get(form);
  if (hit) return hit;
  const source = SCHEMA_FILES[form];
  const schemaPath =
    [
      join(__dirname, source.file),
      join(
        process.cwd(),
        'src',
        'modules',
        'self-itr',
        'infrastructure',
        'schemas',
        source.file,
      ),
    ].find((candidate) => existsSync(candidate)) ??
    join(__dirname, source.file);
  const normalizedText = readFileSync(schemaPath, 'utf8').replace(
    /\r\n/g,
    '\n',
  );
  if (
    createHash('sha256').update(normalizedText).digest('hex') !== source.sha256
  )
    throw new Error('Official schema integrity check failed.');
  const schema = JSON.parse(normalizedText) as SchemaNode;
  const resolve = (node: SchemaNode, depth = 0): SchemaNode => {
    if (depth > 35) throw new Error('Schema reference depth exceeded.');
    if (node.$ref) {
      const target = schema.definitions?.[node.$ref.split('/').pop()!];
      if (!target) throw new Error('Unresolved official schema reference.');
      const rest = { ...node };
      delete rest.$ref;
      return resolve({ ...target, ...rest }, depth + 1);
    }
    let result = { ...node };
    if (result.allOf) {
      for (const part of result.allOf)
        result = { ...result, ...resolve(part, depth + 1) };
      delete result.allOf;
    }
    if (result.properties)
      result.properties = Object.fromEntries(
        Object.entries(result.properties).map(([key, value]) => [
          key,
          resolve(value, depth + 1),
        ]),
      );
    if (result.items) result.items = resolve(result.items, depth + 1);
    return result;
  };
  const root = schema.definitions?.[form];
  if (!root) throw new Error('Missing form root.');
  const tree = resolve(root);
  const fields: OfficialField[] = [];
  const walk = (node: SchemaNode, path: string, required: boolean) => {
    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties))
        walk(
          child,
          path ? `${path}.${key}` : key,
          Boolean(node.required?.includes(key)),
        );
      return;
    }
    if (node.items) {
      walk(node.items, `${path}[]`, required);
      return;
    }
    const schedule = path.split('.')[0];
    fields.push({
      path,
      schedule,
      label: labelFor(path.split('.').pop()!),
      type: node.type || 'string',
      required,
      enum: node.enum,
      pattern: node.pattern,
      minimum: node.minimum,
      maximum: node.maximum,
      minLength: node.minLength,
      maxLength: node.maxLength,
      source: source.url,
      mode: /CreationInfo|Form_ITR/.test(schedule)
        ? 'system'
        : /TaxComputation|PartB|TaxPaid/.test(schedule)
          ? 'calculated'
          : 'entered',
    });
  };
  walk(tree, '', false);
  const result = { schema, tree, fields };
  cache.set(form, result);
  return result;
}
