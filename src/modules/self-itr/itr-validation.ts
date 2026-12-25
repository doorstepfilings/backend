import {
  MODULES,
  fieldApplies,
  declaredBusinessProfit,
  otherSalaryExemption,
  PROFIT_KEYS,
  type ItrDraft,
  type Issue,
  type JsonValue,
} from './itr-domain';
import Decimal from 'decimal.js';

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
function isValidAadhaar(value: string): boolean {
  if (!/^\d{12}$/.test(value)) return false;
  let c = 0;
  const digits = value.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digits[i]]];
  }
  return c === 0;
}

export function validateDraft(draft: ItrDraft, complete = false): Issue[] {
  const issues: Issue[] = [];
  const add = (
    fieldPath: string,
    message: string,
    severity: Issue['severity'] = 'error',
  ) => issues.push({ fieldPath, message, severity });
  if (
    draft.schemaVersion !== 2 ||
    draft.year !== 'FY 2025–26' ||
    !draft.records ||
    !draft.setup ||
    !draft.official ||
    !Array.isArray(draft.imports)
  )
    return [
      {
        fieldPath: 'setup',
        severity: 'error',
        message: 'Unsupported draft structure or financial year.',
      },
    ];
  if (!['new', 'old'].includes(draft.setup.regime))
    add('setup.regime', 'Choose a supported tax regime.');
  if (typeof draft.setup.declaration !== 'boolean')
    add('setup.declaration', 'Declaration must be a boolean.');
  if (
    draft.setup.legacyReviewed !== undefined &&
    typeof draft.setup.legacyReviewed !== 'boolean'
  )
    add(
      'setup.legacyReviewed',
      'Migration review confirmation must be a boolean.',
    );
  if (!['original', 'belated', 'revised'].includes(draft.setup.filingType))
    add('setup.filingType', 'Choose a supported filing category.');
  if (
    complete &&
    draft.setup.filingType === 'revised' &&
    (!draft.setup.previousAcknowledgement || !draft.setup.previousFilingDate)
  )
    add(
      'setup.previousAcknowledgement',
      'Enter the previous acknowledgement and filing date.',
    );
  for (const [id, rows] of Object.entries(draft.records)) {
    const mod = MODULES.find((m) => m.id === id);
    if (
      !mod ||
      !Array.isArray(rows) ||
      rows.length > 1000 ||
      (mod.singleton && rows.length > 1)
    ) {
      add(`records.${id}`, 'Invalid section or too many records.');
      continue;
    }
    rows.forEach((row, i) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        add(`records.${id}.${i}`, 'Invalid record.');
        return;
      }
      for (const [key, value] of Object.entries(row)) {
        const field = mod.fields.find((f) => f.key === key);
        if (
          typeof value !== 'string' ||
          value.length > 4000 ||
          (!field && key !== 'id')
        )
          add(`records.${id}.${i}.${key}`, 'Invalid field or value.');
      }
      for (const field of mod.fields) {
        const value = row[field.key];
        const path = `records.${id}.${i}.${field.key}`;
        if (value !== undefined && typeof value !== 'string') continue;
        if (
          complete &&
          field.required &&
          fieldApplies(field, row) &&
          !value?.trim()
        )
          add(path, `${field.label} is required.`);
        if (!value) continue;
        if (
          field.kind === 'amount' &&
          !(
            field.signed ? /^-?\d{1,14}(\.\d{1,2})?$/ : /^\d{1,14}(\.\d{1,2})?$/
          ).test(value)
        )
          add(path, 'Enter a valid amount with up to two decimal places.');
        if (field.options && !field.options.includes(value))
          add(path, 'Choose a listed option.');
        if (
          field.kind === 'date' &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(Date.parse(value)) ||
            new Date(value).toISOString().slice(0, 10) !== value)
        )
          add(path, 'Enter a valid date.');
        if (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
          add(path, 'Enter a valid email.');
        if (
          [
            'pan',
            'landlordPan',
            'coownerPan',
            'tenantPan',
            'representativePan',
            'buyerPan',
            'firmPan',
          ].includes(field.key) &&
          !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value)
        )
          add(path, 'Enter a valid uppercase PAN.');
        if (
          ['tan', 'employerTan'].includes(field.key) &&
          !/^[A-Z]{4}[0-9]{5}[A-Z]$/.test(value)
        )
          add(path, 'Enter a valid TAN.');
        if (
          ['firmShare', 'foreignTaxRate', 'treatyTaxRate'].includes(
            field.key,
          ) &&
          Number(value) > 100
        )
          add(path, 'Enter a percentage from 0 to 100.');
        if (field.key === 'doneePin' && !/^[1-9]\d{5}$/.test(value))
          add(path, 'Enter a valid six-digit Indian PIN code.');
        if (field.key === 'aadhaar' && !isValidAadhaar(value))
          add(path, 'Enter a valid 12-digit Aadhaar number.');
        if (field.key === 'ifsc' && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value))
          add(path, 'Enter a valid IFSC.');
      }
      if (row.purchaseDate && row.saleDate && row.purchaseDate > row.saleDate)
        add(
          `records.${id}.${i}.saleDate`,
          'Sale date cannot precede acquisition.',
        );
      if (
        row.saleDate &&
        (row.saleDate < '2025-04-01' || row.saleDate > '2026-03-31')
      )
        add(
          `records.${id}.${i}.saleDate`,
          'Transfer must fall within FY 2025–26.',
        );
      if (
        id === 'property' &&
        row.share &&
        (Number(row.share) <= 0 || Number(row.share) > 100)
      )
        add(
          `records.property.${i}.share`,
          'Ownership share must be greater than 0 and no more than 100.',
        );
      if (id === 'salary' && complete) {
        const numeric = (key: string) =>
          new Decimal(
            /^\d+(\.\d{1,2})?$/.test(row[key] || '0') ? row[key] || '0' : '0',
          );
        if (
          numeric('hraExemption')
            .plus(numeric('ltaExemption'))
            .plus(otherSalaryExemption(row, draft.records.salaryExemptions))
            .gt(
              numeric('gross')
                .plus(numeric('perquisites'))
                .plus(numeric('profitsInLieu')),
            )
        )
          add(
            `records.salary.${i}.otherExemptions`,
            'Salary exemptions cannot exceed the employer’s gross salary components.',
          );
      }
      if (
        complete &&
        id === 'salaryExemptions' &&
        !draft.records.salary?.some((salary) => salary.tan === row.employerTan)
      )
        add(
          `records.salaryExemptions.${i}.employerTan`,
          'Choose the TAN of an employer in Salary income.',
        );
      if (
        complete &&
        id === 'business' &&
        PROFIT_KEYS.some((key) => Boolean(row[key]?.trim()))
      ) {
        const total = declaredBusinessProfit(row);
        if (
          row.profit &&
          /^-?\d+(\.\d{1,2})?$/.test(row.profit) &&
          !new Decimal(row.profit).equals(total)
        )
          add(
            `records.business.${i}.profit`,
            'Declared profit must match the sum of cash, other and digital profit.',
          );
      }
      if (
        id === 'gains' &&
        row.ownershipShare &&
        (Number(row.ownershipShare) <= 0 || Number(row.ownershipShare) > 100)
      )
        add(
          `records.gains.${i}.ownershipShare`,
          'Ownership share must be greater than 0 and no more than 100.',
        );
    });
  }
  if (complete) {
    if (draft.legacy && !draft.setup.legacyReviewed)
      add(
        'setup.legacyReviewed',
        'Review your original draft and confirm the migrated income and deduction details in Filing setup.',
      );
    const sectionLabels: Record<string, string> = {
      personal: 'Permanent information',
      contact: 'Identification & contact details',
      address: 'Address',
      residency: 'Residential status',
      eligibility: 'Additional particulars',
    };
    for (const id of [
      'personal',
      'contact',
      'address',
      'residency',
      'eligibility',
    ])
      if (!draft.records[id]?.length)
        add(`records.${id}`, `Complete ${sectionLabels[id]}.`);
    if (!draft.records.banks?.length)
      add('records.banks', 'Add at least one bank account.');
    const dob = draft.records.personal?.[0]?.dob;
    if (dob && dob > '2026-03-31')
      add(
        'records.personal.0.dob',
        'Date of birth must be on or before 31 March 2026.',
      );
    if (!draft.setup.declaration)
      add(
        'setup.declaration',
        'Confirm the declaration before submitting for review.',
      );
    const eligibility = draft.records.eligibility?.[0] || {};
    const eligibilityLabels: Record<string, string> = {
      director: 'Answer whether you are a director in a company.',
      unlisted: 'Answer whether you held unlisted equity shares.',
      foreignAssets:
        'Answer whether you have foreign assets or signing authority.',
      deferredEsop: 'Answer whether you have deferred ESOP tax.',
      tds194N: 'Answer whether TDS under section 194N applies.',
      specialConditions:
        'Answer whether other special filing conditions apply.',
    };
    for (const key of [
      'director',
      'unlisted',
      'foreignAssets',
      'deferredEsop',
      'tds194N',
      'specialConditions',
    ])
      if (!['yes', 'no'].includes(eligibility[key]))
        add(`records.eligibility.0.${key}`, eligibilityLabels[key]);
    draft.records.banks?.forEach((bank, i) => {
      if (
        (!bank.country || ['IN', '91', 'India'].includes(bank.country)) &&
        !bank.ifsc
      )
        add(
          `records.banks.${i}.ifsc`,
          'Enter the IFSC for an Indian bank account.',
        );
      if (bank.accountNumber && !/^[A-Z0-9]{6,34}$/i.test(bank.accountNumber))
        add(
          `records.banks.${i}.accountNumber`,
          'Enter a valid bank account number.',
        );
    });
  }
  const tans = new Set<string>();
  draft.records.salary?.forEach((row, i) => {
    if (row.tan && tans.has(row.tan))
      add(
        `records.salary.${i}.tan`,
        'Combine salary records for the same employer TAN.',
      );
    if (row.tan) tans.add(row.tan);
  });
  draft.records.credits?.forEach((credit, i) => {
    if (credit.type !== 'tds' || !credit.tan) return;
    const alreadyEntered = [
      ...(draft.records.salary || []),
      ...(draft.records.interest || []),
    ].some((row) => row.tan === credit.tan && Number(row.tds || 0) > 0);
    if (alreadyEntered)
      add(
        `records.credits.${i}.tan`,
        'This deductor TAN already has salary or interest TDS. Reconcile it instead of claiming the same tax credit twice.',
      );
  });
  return issues;
}
export function assertSafeJson(
  value: unknown,
  depth = 0,
): asserts value is JsonValue {
  if (depth > 30) throw new Error('Draft nesting is too deep.');
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return;
  if (Array.isArray(value)) {
    if (value.length > 10000) throw new Error('Too many entries.');
    value.forEach((v) => assertSafeJson(v, depth + 1));
    return;
  }
  if (typeof value === 'object' && value) {
    for (const [key, v] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key))
        throw new Error('Invalid field.');
      assertSafeJson(v, depth + 1);
    }
    return;
  }
  throw new Error('Unsupported draft value.');
}
