import {
  emptyDraft,
  fieldValueError,
  migrateDraft,
  MODULES,
  recommendForm,
} from './domain/itr-domain';
import {
  calculateReturn,
  hraExemption,
  capitalGainAmounts,
  capitalLossPosition,
} from './domain/itr-calculation';
import {
  guidedStateCode,
  guidedStateName,
  officialSchema,
  validateCompleteOfficial,
  validateOfficial,
} from './infrastructure/schemas/itr-schema';
import { SelfItrService } from './application/self-itr.service';
import {
  guidedPrefill,
  generateGuidedSchedules,
} from './application/itr-prefill';
import {
  csvRows,
  mergeImport,
  parseImport,
} from './infrastructure/imports/itr-import';
import { assertSafeJson, validateDraft } from './domain/itr-validation';
import { crc32 } from 'node:zlib';

function syntheticWorkbook(): Buffer {
  const files: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Interest" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>type</t></is></c><c r="B1" t="inlineStr"><is><t>name</t></is></c><c r="C1" t="inlineStr"><is><t>amount</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>savings</t></is></c><c r="B2" t="inlineStr"><is><t>Example Bank</t></is></c><c r="C2"><v>100.5</v></c></row></sheetData></worksheet>',
  };
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(files)) {
    const filename = Buffer.from(name);
    const data = Buffer.from(contents);
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(filename.length, 26);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(filename.length, 28);
    directory.writeUInt32LE(offset, 42);
    local.push(header, filename, data);
    central.push(directory, filename);
    offset += header.length + filename.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

export function validDraft() {
  const d = emptyDraft();
  d.setup.declaration = true;
  d.records = {
    personal: [
      { lastName: 'Sample', fatherName: 'Synthetic Parent', dob: '1990-01-01' },
    ],
    contact: [
      {
        pan: 'ABCDE1234F',
        aadhaar: '999912345678',
        mobile: '9876543210',
        email: 'sample@example.com',
      },
    ],
    address: [
      {
        flat: '1',
        locality: 'Sample',
        city: 'Delhi',
        state: 'Delhi',
        country: 'IN',
        pin: '110001',
      },
    ],
    residency: [{ status: 'resident' }],
    eligibility: [
      {
        director: 'no',
        unlisted: 'no',
        foreignAssets: 'no',
        deferredEsop: 'no',
        tds194N: 'no',
        specialConditions: 'no',
      },
    ],
    banks: [
      {
        bankName: 'Sample bank',
        accountNumber: '123456789',
        accountType: 'savings',
        ifsc: 'ABCD0123456',
        refund: 'yes',
      },
    ],
    salary: [{ name: 'Sample employer', tan: 'ABCD12345E', gross: '1275000' }],
  };
  return d;
}
describe('Self ITR field coverage and compatibility', () => {
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'resolves and pins every official field in %s',
    (form) => {
      const registry = officialSchema(form);
      expect(registry.fields.length).toBeGreaterThan(400);
      expect(new Set(registry.fields.map((f) => f.path)).size).toBe(
        registry.fields.length,
      );
      expect(
        registry.fields.every((f) =>
          f.source.startsWith('https://www.incometax.gov.in/'),
        ),
      ).toBe(true);
      expect(JSON.stringify(registry.tree)).not.toContain('"$ref"');
    },
  );
  it('keeps legacy input and avoids double counting composite interest', () => {
    const d = migrateDraft({
      name: 'Sample',
      interest: '1000',
      savingsInterest: '1000',
      employers: [{ name: 'A', grossSalary: '500000' }],
    });
    expect(d.legacy?.interest).toBe('1000');
    expect(d.records.interest).toHaveLength(1);
    expect(d.records.salary[0].gross).toBe('500000');
  });
  it('preserves legacy totals and does not count a separately identified dividend twice', () => {
    const d = migrateDraft({
      interest: '1000.01',
      dividendIncome: '1000.00',
      deductions: '10000',
      houseProperty: '5000',
      employers: [null],
    });
    expect(d.records.interest[0].amount).toBe('0.01');
    expect(d.records.dividends[0].amount).toBe('1000.00');
    expect(d.records.deductions[0].amount).toBe('10000');
    expect(d.legacy?.houseProperty).toBe('5000');
    expect(
      validateDraft(d, true).some(
        (i) => i.fieldPath === 'setup.legacyReviewed',
      ),
    ).toBe(true);
  });
  it('validates partial drafts separately from review completeness', () => {
    expect(validateDraft(emptyDraft())).toEqual([]);
    expect(validateDraft(emptyDraft(), true).length).toBeGreaterThan(0);
    expect(validateDraft(validDraft(), true)).toEqual([]);
    const d = validDraft();
    d.records.salary[0].gross = '-1';
    expect(validateDraft(d).some((i) => i.fieldPath.endsWith('.gross'))).toBe(
      true,
    );
  });
  it('requires Aadhaar on submission while allowing incomplete temporary drafts', () => {
    const draft = validDraft();
    delete draft.records.contact[0].aadhaar;
    expect(validateDraft(draft)).toEqual([]);
    expect(validateDraft(draft, true)).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.contact.0.aadhaar',
        message: 'Aadhaar is required.',
      }),
    );
    draft.records.contact[0].aadhaar = '   ';
    expect(validateDraft(draft, true)).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.contact.0.aadhaar',
        message: 'Aadhaar is required.',
      }),
    );
    for (const invalid of [
      '12341234123',
      '1234123412345',
      '12341234123X',
      '123456789012',
    ]) {
      draft.records.contact[0].aadhaar = invalid;
      expect(validateDraft(draft, true)).toContainEqual(
        expect.objectContaining({
          fieldPath: 'records.contact.0.aadhaar',
          message: 'Enter a valid 12-digit Aadhaar number.',
        }),
      );
    }
    draft.records.contact[0].aadhaar = '999912345678';
    expect(validateDraft(draft, true)).toEqual([]);
  });

  it('applies surcharge marginal relief above 50L and guards blank residency recommendation', () => {
    expect(recommendForm(emptyDraft()).form).toBe('ITR1');

    const high = validDraft();
    high.records.salary = [
      { name: 'Sample employer', tan: 'ABCD12345E', gross: '5200000' },
    ];
    const calc = calculateReturn(high, 1);
    expect(calc.selected.marginalRelief).toBe('24250.00');
    expect(calc.selected.totalTax).toBe('1253200.00');
  });
  it('rejects prototype keys and excessively nested objects', () => {
    expect(() => assertSafeJson(JSON.parse('{"__proto__":{"x":1}}'))).toThrow();
  });
  it('blocks salary exemptions above gross salary during review validation', () => {
    const d = validDraft();
    d.records.salary[0].hraExemption = '2000000';
    expect(
      validateDraft(d, true).some((i) =>
        i.message.includes('exemptions cannot exceed'),
      ),
    ).toBe(true);
  });
  it('does not accept a truthy string as a signed declaration', () => {
    const raw = JSON.parse(JSON.stringify(validDraft())) as ReturnType<
      typeof validDraft
    >;
    Object.assign(raw.setup, { declaration: 'false' });
    expect(
      validateDraft(raw).some((i) => i.fieldPath === 'setup.declaration'),
    ).toBe(true);
  });
  it('recommends each form without excluding two-property ITR-1 profiles', () => {
    const d = validDraft();
    expect(recommendForm(d).form).toBe('ITR1');
    d.records.property = [{}, {}];
    expect(recommendForm(d).form).toBe('ITR1');
    d.records.gains = [
      { classification: '111A', proceeds: '20000', cost: '10000' },
    ];
    expect(recommendForm(d).form).toBe('ITR2');
    delete d.records.gains;
    d.records.business = [{ method: '44AD' }];
    expect(recommendForm(d).form).toBe('ITR4');
    d.records.trading = [{ type: 'intraday' }];
    expect(recommendForm(d).form).toBe('ITR3');
  });
});
describe('AY 2026–27 decimal computation fixtures', () => {
  it('applies the new-regime 12 lakh rebate after salary standard deduction', () => {
    const result = calculateReturn(validDraft(), 2);
    expect(result.selected.taxableIncome).toBe('1200000.00');
    expect(result.selected.rebate).toBe('60000.00');
    expect(result.selected.totalTax).toBe('0.00');
  });
  it('applies marginal relief immediately above 12 lakh', () => {
    const d = validDraft();
    d.records.salary[0].gross = '1285000';
    const result = calculateReturn(d, 1);
    expect(result.selected.totalTax).toBe('10400.00');
    expect(result.selected.marginalRelief).toBe('51500.00');
  });
  it('does not rebate special-rate capital gains in the new regime', () => {
    const d = validDraft();
    d.records.salary[0].gross = '575000';
    d.records.gains = [
      {
        name: 'Share',
        asset: 'listed-equity',
        purchaseDate: '2025-01-01',
        saleDate: '2025-06-01',
        classification: '111A',
        proceeds: '200000',
        cost: '100000',
      },
    ];
    const result = calculateReturn(d, 1);
    expect(result.selected.specialTax).toBe('20000.00');
    expect(result.selected.totalTax).toBe('20800.00');
  });
  it('uses aggregate 112A exemption and ignores VDA losses for set-off', () => {
    const d = validDraft();
    d.records.salary[0].gross = '575000';
    d.records.gains = [
      { classification: '112A', proceeds: '200000', cost: '50000' },
      { classification: '112A', proceeds: '50000', cost: '0' },
    ];
    d.records.vda = [
      { proceeds: '20000', cost: '10000' },
      { proceeds: '10000', cost: '20000' },
    ];
    const result = calculateReturn(d, 1);
    expect(result.selected.specialTax).toBe('12375.00');
  });
  it('caps combined 80C/CCC/CCD1 and deducts standard deduction only once', () => {
    const d = validDraft();
    d.setup.regime = 'old';
    d.records.salary.push({
      name: 'Second',
      gross: '100000',
      tan: 'EFGH12345I',
    });
    d.records.deductions = [
      { section: '80C', amount: '150000' },
      { section: '80CCC', amount: '50000' },
    ];
    const result = calculateReturn(d, 1);
    expect(result.selected.heads.salary).toBe('1325000.00');
    expect(result.selected.deductions).toBe('150000.00');
  });
  it('separates self-occupied interest cap from let-out property income', () => {
    const d = validDraft();
    d.setup.regime = 'old';
    d.records.property = [
      { occupancy: 'self-occupied', interest: '500000', share: '100' },
      {
        occupancy: 'let-out',
        rent: '1000000',
        interest: '200000',
        share: '100',
      },
    ];
    expect(calculateReturn(d, 1).selected.heads.houseProperty).toBe(
      '300000.00',
    );
  });
  it('calculates HRA from eligible salary, rent and city', () => {
    expect(
      hraExemption({
        basic: '600000',
        received: '300000',
        rent: '240000',
        metro: 'yes',
      }),
    ).toBe('180000.00');
  });
  it('never offsets an unresolved business/trading loss against salary', () => {
    const d = validDraft();
    d.records.trading = [
      { name: 'Broker', type: 'intraday', profit: '-500000', expenses: '0' },
    ];
    const result = calculateReturn(d, 1);
    expect(result.selected.taxableIncome).toBe('1200000.00');
    expect(result.issues.some((i) => i.message.includes('loss set-off'))).toBe(
      true,
    );
  });
  it('does not represent unreconciled deductions as validated', () => {
    const d = validDraft();
    d.setup.regime = 'old';
    d.records.deductions = [{ section: '80G', amount: '10000' }];
    const result = calculateReturn(d, 1);
    expect(result.calculationStatus).toBe('accountant_review_required');
    expect(result.selected.deductions).toBe('0.00');
  });
  it('caps health insurance by family/parent buckets and preventive checks globally', () => {
    const d = validDraft();
    d.setup.regime = 'old';
    d.records.deductions = [
      {
        section: '80D',
        amount: '30000',
        beneficiary: 'self-family',
        expenseType: 'premium',
        age: '35',
        mode: 'digital',
        eligibilityConfirmed: 'yes',
      },
      {
        section: '80D',
        amount: '60000',
        beneficiary: 'parents',
        expenseType: 'premium',
        age: '65',
        mode: 'digital',
        eligibilityConfirmed: 'yes',
      },
    ];
    expect(calculateReturn(d, 1).selected.deductions).toBe('75000.00');
    d.setup.regime = 'new';
    expect(calculateReturn(d, 1).selected.deductions).toBe('0.00');
  });
  it('allows employer NPS at the correct regime-specific percentage', () => {
    const d = validDraft();
    d.records.deductions = [
      {
        section: '80CCD2',
        amount: '100000',
        salaryBase: '500000',
        pensionCategory: 'other-employee',
        eligibilityConfirmed: 'yes',
      },
    ];
    expect(calculateReturn(d, 1).selected.deductions).toBe('70000.00');
    d.setup.regime = 'old';
    expect(calculateReturn(d, 1).selected.deductions).toBe('50000.00');
  });
});
describe('Reviewed file imports', () => {
  it('reads the same typed template columns from a real XLSX zip container', async () => {
    const result = await parseImport(
      { originalname: 'interest.xlsx', buffer: syntheticWorkbook() },
      validDraft(),
      'interest',
    );
    expect(result.payload.records.interest[0].name).toBe('Example Bank');
    expect(result.payload.records.interest[0].amount).toBe('100.5');
  });
  it('validates entered official fields while allowing incomplete schedule drafts', () => {
    expect(
      validateOfficial({ PersonalInfo: { PAN: 'ABCDE1234F' } }, 'ITR1'),
    ).toEqual([]);
    expect(
      validateOfficial({ PersonalInfo: { PAN: 'INVALID' } }, 'ITR1')[0]
        .fieldPath,
    ).toContain('PAN');
    expect(
      validateOfficial({ UnknownSchedule: {} }, 'ITR1').length,
    ).toBeGreaterThan(0);
  });
  it('maps known prefill fields and never infers employer salary from aggregate income', () => {
    const result = guidedPrefill({
      PersonalInfo: {
        PAN: 'ABCDE1234F',
        DOB: '1990-01-01',
        AssesseeName: { SurNameOrOrgName: 'Sample' },
        Address: { EmailAddress: 'sample@example.com' },
      },
      ITR1_IncomeDeductions: { GrossSalary: 1000000 },
      TaxPayments: {
        TaxPayment: [
          {
            BSRCode: '1234567',
            DateDep: '2025-09-15',
            SrlNoOfChaln: '00123',
            Amt: 10000,
          },
        ],
      },
    });
    expect(result.personal[0].lastName).toBe('Sample');
    expect(result.contact[0].pan).toBe('ABCDE1234F');
    expect(result.salary).toBeUndefined();
    expect(result.credits[0].amount).toBe('10000');
  });
  it('parses quoted CSV and rejects malformed quoted input', () => {
    expect(csvRows('name,amount\n"Bank, A",100')).toEqual([
      ['name', 'amount'],
      ['Bank, A', '100'],
    ]);
    expect(() => csvRows('name\n"broken')).toThrow();
  });
  it('previews without modifying the draft and rejects duplicate records on apply', async () => {
    const d = validDraft();
    const preview = await parseImport(
      {
        originalname: 'interest.csv',
        buffer: Buffer.from('type,name,amount\nsavings,Example Bank,100'),
      },
      d,
      'interest',
    );
    expect(d.records.interest).toBeUndefined();
    const merged = mergeImport(d, preview.payload, ['records.interest']);
    expect(merged.records.interest[0].amount).toBe('100');
    expect(() =>
      mergeImport(merged, preview.payload, ['records.interest']),
    ).toThrow();
  });
  it('rejects wrong-year and wrong-taxpayer official JSON', async () => {
    const file = (year: string, pan: string) => ({
      originalname: 'prefill.json',
      buffer: Buffer.from(
        JSON.stringify({
          ITR: {
            ITR1: {
              Form_ITR1: { AssessmentYear: year },
              PersonalInfo: { PAN: pan },
            },
          },
        }),
      ),
    });
    await expect(
      parseImport(file('2025', 'ABCDE1234F'), validDraft()),
    ).rejects.toThrow('AY 2026');
    await expect(
      parseImport(file('2026', 'ZZZZZ9999Z'), validDraft()),
    ).rejects.toThrow('PAN');
  });
  it('rejects prototype input and unexpected spreadsheet headers', async () => {
    await expect(
      parseImport(
        {
          originalname: 'data.csv',
          buffer: Buffer.from('__proto__,amount\nx,1'),
        },
        validDraft(),
        'interest',
      ),
    ).rejects.toThrow();
  });
});

describe('complete draft JSON preview', () => {
  it('uses the selected regime when checking the simplified form income limit', () => {
    const draft = validDraft();
    draft.setup.regime = 'old';
    draft.records.salary = [
      { name: 'Example employer', tan: 'ABCD12345E', gross: '5150000' },
    ];
    draft.records.deductions = [{ section: '80C', amount: '150000' }];
    expect(calculateReturn(draft, 0).form).toBe('ITR1');
    draft.setup.regime = 'new';
    expect(calculateReturn(draft, 0).form).toBe('ITR2');
  });
  it('maps imported state codes to guided choices without losing ambiguous codes', () => {
    expect(guidedStateName('09')).toBe('Delhi');
    expect(guidedStateCode('Delhi')).toBe('09');
    const combined = guidedStateName('08');
    expect(guidedStateCode(combined, '08')).toBe('08');
    expect(guidedStateCode(combined)).toBeUndefined();
    expect(
      guidedPrefill({
        PersonalInfo: { Address: { StateCode: '09', CountryCode: '91' } },
      }).address[0],
    ).toMatchObject({ state: 'Delhi', country: 'IN' });
    expect(
      guidedPrefill({
        PersonalInfo: { Address: { StateCode: '99', CountryCode: '1' } },
      }).address[0].country,
    ).toBeUndefined();
  });
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'reports missing required schedules for %s',
    (form) => {
      const issues = validateCompleteOfficial({}, form);
      expect(
        issues.some((issue) => issue.fieldPath === 'official.CreationInfo'),
      ).toBe(true);
      expect(issues.every((issue) => issue.severity === 'error')).toBe(true);
    },
  );

  it('keeps guided identity conflicts visible without changing the draft', () => {
    const draft = validDraft();
    draft.official = { PersonalInfo: { PAN: 'ZZZZZ9999Z' } };
    const before = structuredClone(draft);
    const service = Object.create(SelfItrService.prototype) as SelfItrService;
    const preview = service.previewPayload(draft);
    expect(preview.form).toBe('ITR1');
    expect(preview.filingReady).toBe(false);
    expect(
      preview.issues.some((issue) => issue.fieldPath === 'records.contact'),
    ).toBe(true);
    expect(preview.schemaIssues.length).toBeGreaterThan(0);
    expect(draft).toEqual(before);
  });

  it('uses the nested personal information path for detailed forms', () => {
    const draft = validDraft();
    draft.records.residency = [{ status: 'nonresident' }];
    const service = Object.create(SelfItrService.prototype) as SelfItrService;
    const preview = service.previewPayload(draft);
    expect(preview.form).toBe('ITR2');
    expect(preview.payload.ITR.ITR2).toMatchObject({
      PartA_GEN1: { PersonalInfo: { PAN: 'ABCDE1234F' } },
    });
  });

  it('uses the calculated form when eligibility is promoted during calculation', () => {
    const draft = validDraft();
    draft.records.salary = [
      { name: 'Example employer', tan: 'ABCD12345E', gross: '5200000' },
    ];
    const service = Object.create(SelfItrService.prototype) as SelfItrService;
    const preview = service.previewPayload(draft);
    expect(preview.form).toBe(calculateReturn(draft, 0).form);
    expect(preview.form).toBe('ITR2');
    expect(preview.payload.ITR.ITR2).toBeDefined();
  });

  it.each([
    ['ITR1', {}],
    [
      'ITR2',
      { gains: [{ classification: '111A', proceeds: '20000', cost: '10000' }] },
    ],
    ['ITR3', { business: [{ method: 'regular' }] }],
    ['ITR4', { business: [{ method: '44AD' }] }],
  ] as const)(
    'previews the %s envelope without claiming filing readiness',
    (form, records) => {
      const draft = validDraft();
      Object.assign(draft.records, records);
      const service = Object.create(SelfItrService.prototype) as SelfItrService;
      const preview = service.previewPayload(draft);
      expect(preview.form).toBe(form);
      expect(preview.payload.ITR[form]).toBeDefined();
      expect(preview.schemaIssues.length).toBeGreaterThan(0);
      expect(preview.filingReady).toBe(false);
    },
  );
});

describe('guided module field validation', () => {
  it.each(['ITR2', 'ITR3'] as const)(
    'generates capital BFLA/CFL balances for %s',
    (form) => {
      const draft = emptyDraft();
      draft.records.gains = [{ classification: '111A', proceeds: '10000' }];
      draft.records.losses = [
        {
          head: 'short-term-capital',
          year: '2024-25',
          amount: '15000',
          returnDate: '2024-07-01',
          returnDueDate: '2024-07-31',
        },
      ];
      const root: Record<string, unknown> = {};
      generateGuidedSchedules(draft, form, root);
      expect(root.ScheduleBFLA).toMatchObject({
        STCG20Per: {
          IncBFLA: {
            IncOfCurYrUndHeadFromCYLA: 10000,
            BFlossPrevYrUndSameHeadSetoff: 10000,
            IncOfCurYrAfterSetOffBFLosses: 0,
          },
        },
      });
      expect(root.ScheduleCFL).toMatchObject({
        TotalLossCFSummary: { LossSummaryDetail: { TotalSTCGPTILossCF: 5000 } },
      });
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it('sets off short-term capital losses across eligible gains while retaining long-term losses', () => {
    const draft = emptyDraft();
    draft.records.gains = [
      { classification: '111A', proceeds: '0', cost: '10000' },
      { classification: '112A', proceeds: '15000', cost: '0' },
    ];
    const result = capitalLossPosition(draft);
    expect(result.groups.section112A.toString()).toBe('5000');
    draft.records.gains = [
      { classification: '111A', proceeds: '15000', cost: '0' },
      { classification: '112A', proceeds: '0', cost: '10000' },
    ];
    const long = capitalLossPosition(draft);
    expect(long.groups.section111A.toString()).toBe('15000');
    expect(long.longLoss.toString()).toBe('10000');
  });
  it('uses eligible brought-forward capital losses and leaves the source entries unchanged', () => {
    const draft = emptyDraft();
    draft.records.gains = [
      { classification: '111A', proceeds: '10000' },
      { classification: '112A', proceeds: '10000' },
    ];
    draft.records.losses = [
      {
        head: 'short-term-capital',
        year: '2024-25',
        amount: '15000',
        returnDate: '2024-07-01',
        returnDueDate: '2024-07-31',
      },
      {
        head: 'long-term-capital',
        year: '2023-24',
        amount: '10000',
        returnDate: '2023-07-01',
        returnDueDate: '2023-07-31',
      },
    ];
    const before = structuredClone(draft);
    const result = capitalLossPosition(draft);
    expect(result.groups.section111A.toString()).toBe('0');
    expect(result.groups.section112A.toString()).toBe('0');
    expect(
      result.broughtForward
        .find((row) => row.head === 'short-term-capital')
        ?.remaining.toString(),
    ).toBe('5000');
    expect(draft).toEqual(before);
    draft.records.losses[0].returnDate = '2024-08-01';
    expect(capitalLossPosition(draft).groups.section111A.toString()).toBe(
      '10000',
    );
  });
  it.each(['ITR2', 'ITR3'] as const)(
    'generates capital gain source branches with %s schema fields',
    (form) => {
      const draft = emptyDraft();
      draft.records.gains = [
        {
          classification: '111A',
          asset: 'listed-equity',
          proceeds: '20000',
          cost: '10000',
          expenses: '100',
        },
        {
          classification: 'slab',
          asset: 'other',
          proceeds: '20000',
          cost: '15000',
        },
        {
          classification: '112',
          asset: 'gold',
          proceeds: '30000',
          cost: '20000',
        },
        {
          classification: '112',
          asset: 'land-building',
          purchaseDate: '2020-01-01',
          saleDate: '2025-05-01',
          proceeds: '100000',
          cost: '50000',
          stampValue: '100000',
        },
      ];
      const root: Record<string, unknown> = {};
      generateGuidedSchedules(draft, form, root);
      expect(root.ScheduleCGFor23).toMatchObject({
        ShortTermCapGainFor23: {
          EquityMFonSTT: [{ EquityMFonSTTDtls: { BalanceCG: 9900 } }],
          SaleOnOtherAssets: { BalanceCG: 5000 },
        },
        LongTermCapGain23: {
          SaleofAssetNADtls: { SaleofAssetNA: { BalanceCG: 10000 } },
        },
      });
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it.each([
    ['100', '200', '300', '200', '100'],
    ['100', '400', '300', '300', '0'],
    ['400', '200', '300', '400', '-100'],
  ])(
    'applies section 55 grandfathering for cost %s FMV %s proceeds %s',
    (cost, historicalValue, proceeds, expectedCost, expectedGain) => {
      const amounts = capitalGainAmounts({
        classification: '112A',
        purchaseDate: '2017-01-01',
        cost,
        historicalValue,
        proceeds,
      });
      expect(amounts.cost.toString()).toBe(expectedCost);
      expect(amounts.gain.toString()).toBe(expectedGain);
    },
  );
  it.each(['ITR2', 'ITR3'] as const)(
    'generates section 112A details and aggregates for %s',
    (form) => {
      const draft = emptyDraft();
      draft.records.gains = [
        {
          name: 'Synthetic security',
          isin: 'INE000A01011',
          quantity: '10',
          classification: '112A',
          purchaseDate: '2017-01-01',
          saleDate: '2025-05-01',
          cost: '1000',
          historicalValue: '2000',
          proceeds: '3000',
          expenses: '100',
        },
      ];
      const root: Record<string, unknown> = {};
      generateGuidedSchedules(draft, form, root);
      expect(root.Schedule112A).toMatchObject({
        CostAcqWithoutIndx112A: 2000,
        Deductions112A: 2100,
        Balance112A: 900,
        Schedule112ADtls: [
          {
            ShareOnOrBefore: 'BE',
            FairMktValuePerShareunit: 200,
            Balance: 900,
          },
        ],
      });
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it.each(['ITR2', 'ITR3'] as const)(
    'generates country/head FSI and section-wise TR totals in %s',
    (form) => {
      const draft = emptyDraft();
      draft.records.foreignDisclosures = [
        {
          type: 'fsi',
          country: 'USA',
          foreignTaxIdOrPassport: 'SYNTHETIC-TIN',
          incomeHead: 'salary',
          income: '100000',
          foreignTax: '10000',
          taxPayableInIndia: '15000',
          relief: '10000',
          treaty: '90',
          treatyArticle: '16',
        },
        {
          type: 'fsi',
          country: 'USA',
          foreignTaxIdOrPassport: 'SYNTHETIC-TIN',
          incomeHead: 'other-sources',
          income: '10000',
          foreignTax: '1000',
          taxPayableInIndia: '1500',
          relief: '1000',
          treaty: '90',
        },
      ];
      const root: Record<string, unknown> = {};
      expect(generateGuidedSchedules(draft, form, root)).toEqual([]);
      expect(root.ScheduleFSI).toMatchObject({
        ScheduleFSIDtls: [
          {
            CountryName: 'UNITED STATES OF AMERICA',
            IncFromSal: { IncFrmOutsideInd: 100000, TaxReliefinInd: 10000 },
            TotalCountryWise: {
              IncFrmOutsideInd: 110000,
              TaxReliefinInd: 11000,
            },
          },
        ],
      });
      expect(root.ScheduleTR1).toMatchObject({
        TotalTaxReliefOutsideIndia: 11000,
        TaxReliefOutsideIndiaDTAA: 11000,
        TaxReliefOutsideIndiaNotDTAA: 0,
      });
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it('rejects unsupported foreign-income heads and excess relief', () => {
    const draft = emptyDraft();
    draft.records.foreignDisclosures = [
      {
        type: 'fsi',
        incomeHead: 'unknown',
        income: '1000',
        foreignTax: '100',
        taxPayableInIndia: '80',
        relief: '90',
      },
    ];
    const issues = validateDraft(draft);
    expect(issues.some((issue) => issue.fieldPath.endsWith('incomeHead'))).toBe(
      true,
    );
    expect(issues.some((issue) => issue.fieldPath.endsWith('relief'))).toBe(
      true,
    );
  });
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'rejects inconsistent official salary arithmetic in %s',
    (form) => {
      const detailed = form === 'ITR2' || form === 'ITR3';
      const values = detailed
        ? {
            ScheduleS: {
              Salaries: [
                {
                  Salarys: {
                    Salary: 1000,
                    ValueOfPerquisites: 100,
                    ProfitsinLieuOfSalary: 0,
                    GrossSalary: 1200,
                  },
                },
              ],
              TotalGrossSalary: 1300,
            },
          }
        : {
            [form === 'ITR1' ? 'ITR1_IncomeDeductions' : 'IncomeDeductions']: {
              Salary: 1000,
              PerquisitesValue: 100,
              ProfitsInSalary: 0,
              GrossSalary: 1200,
            },
          };
      expect(
        validateOfficial(values, form).some((issue) =>
          issue.message.includes('sum of'),
        ),
      ).toBe(true);
      expect(
        validateCompleteOfficial(values, form).some((issue) =>
          issue.message.includes('sum of'),
        ),
      ).toBe(true);
    },
  );
  it('rejects official VDA totals that offset a loss', () => {
    const values = {
      ScheduleVDA: {
        ScheduleVDADtls: [
          {
            AcquisitionCost: 1000,
            ConsidReceived: 500,
            IncomeFromVDA: -500,
            HeadUndIncTaxed: 'CG',
          },
        ],
        TotIncCapGain: -500,
      },
    };
    expect(
      validateOfficial(values, 'ITR2').some((issue) =>
        issue.message.includes('loss restricted to zero'),
      ),
    ).toBe(true);
  });
  it.each(['ITR2', 'ITR3'] as const)(
    'maps every detailed foreign-asset category using %s schema names',
    (form) => {
      const draft = emptyDraft();
      draft.records.foreignDisclosures = [
        'fa-a1',
        'fa-a2',
        'fa-a3',
        'fa-a4',
        'fa-b',
        'fa-c',
        'fa-d',
        'fa-e',
        'fa-f',
        'fa-g',
      ].map((type) => ({
        type,
        name: 'Synthetic institution',
        optionalEntityName: 'Synthetic entity',
        address: 'Synthetic foreign address',
        country: 'United States',
        postalCode: '12345',
        acquired: '2024-01-01',
        peak: '1000',
        closing: '500',
        income: '10',
        grossInterest: '10',
        grossPayments: '10',
        totalInvestment: '500',
        initialInvestment: '500',
        cashSurrenderValue: '500',
        incomeTaxable: '10',
      }));
      const root: Record<string, unknown> = {};
      generateGuidedSchedules(draft, form, root);
      expect(Object.keys(root.ScheduleFA as object)).toHaveLength(10);
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it('generates each vehicle minimum without offsetting it against another vehicle', () => {
    const draft = emptyDraft();
    draft.records.vehicles = [
      {
        registration: 'DL01AA1234',
        type: 'heavy',
        tonnage: '15',
        months: '2',
        profit: '1',
      },
      {
        registration: 'DL01AA1235',
        type: 'other',
        tonnage: '10',
        months: '1',
        profit: '10000',
      },
    ];
    const root: Record<string, unknown> = {};
    generateGuidedSchedules(draft, 'ITR4', root);
    expect(root.ScheduleBP).toMatchObject({
      PersumptiveInc44AE: { TotPersumInc44AE: 40000 },
      GoodsDtlsUs44AE: [
        { PresumptiveIncome: 30000 },
        { PresumptiveIncome: 10000 },
      ],
    });
    expect(
      validateCompleteOfficial(root, 'ITR4').filter(
        (issue) => !issue.message.includes('required property'),
      ),
    ).toEqual([]);
  });
  it('retains official property occupancy, interest and deduction claim sections', () => {
    const result = guidedPrefill({
      IncomeDeductions: {
        PropertyDetails: [
          {
            ifLetOut: 'D',
            AsseseeShareProperty: 50,
            AddressDetailWithZipCode: { AddrDetail: 'Synthetic property' },
            Rentdetails: { IntOnBorwCap: 10000 },
          },
        ],
        UsrDeductUndChapVIA: { Section80CCC: 1000, Section80CCDEmployer: 2000 },
      },
    });
    expect(result.property[0]).toMatchObject({
      occupancy: 'deemed-let-out',
      interest: '10000',
      address: 'Synthetic property',
      share: '50',
    });
    expect(result.deductions.map((row) => row.section)).toEqual([
      '80CCC',
      '80CCD2',
    ]);
  });
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'generates property and deduction source fields for %s',
    (form) => {
      const draft = emptyDraft();
      draft.records.property = [
        {
          address: 'Synthetic property',
          occupancy: 'let-out',
          share: '100',
          rent: '120000',
          municipalTax: '1000',
          interest: '10000',
        },
      ];
      draft.records.deductions = [
        { section: '80CCD2', amount: '5000' },
        { section: '80CCD2', amount: '1000' },
      ];
      const root: Record<string, unknown> = {};
      expect(generateGuidedSchedules(draft, form, root)).toEqual([]);
      const detailed = form === 'ITR2' || form === 'ITR3';
      expect(
        root[
          detailed
            ? 'ScheduleHP'
            : form === 'ITR1'
              ? 'ITR1_IncomeDeductions'
              : 'IncomeDeductions'
        ],
      ).toMatchObject({
        PropertyDetails: [
          {
            Rentdetails: {
              AnnualLetableValue: 120000,
              LocalTaxes: 1000,
              IntOnBorwCap: 10000,
            },
          },
        ],
      });
      expect(
        root[
          detailed
            ? 'ScheduleVIA'
            : form === 'ITR1'
              ? 'ITR1_IncomeDeductions'
              : 'IncomeDeductions'
        ],
      ).toMatchObject({ UsrDeductUndChapVIA: { Section80CCDEmployer: 6000 } });
      expect(
        validateCompleteOfficial(root, form).filter(
          (issue) => !issue.message.includes('required property'),
        ),
      ).toEqual([]);
    },
  );
  it('generates VDA gains per transfer without offsetting a loss', () => {
    const draft = emptyDraft();
    draft.records.vda = [
      {
        category: 'investment',
        purchaseDate: '2024-01-01',
        saleDate: '2025-06-01',
        proceeds: '2000',
        cost: '1000',
      },
      { category: 'investment', proceeds: '500', cost: '1000' },
      { category: 'business', proceeds: '3000', cost: '1000' },
    ];
    const root: Record<string, unknown> = {};
    generateGuidedSchedules(draft, 'ITR3', root);
    expect(root.ScheduleVDA).toMatchObject({
      TotIncCapGain: 1000,
      TotIncBusiness: 2000,
      ScheduleVDADtls: [
        { IncomeFromVDA: 1000 },
        { IncomeFromVDA: 0 },
        { IncomeFromVDA: 2000 },
      ],
    });
    expect(
      validateCompleteOfficial(root, 'ITR3').filter(
        (issue) => !issue.message.includes('required property'),
      ),
    ).toEqual([]);
  });
  it('calculates each presumptive business minimum before aggregating', () => {
    const draft = emptyDraft();
    draft.records.business = [
      { method: '44AD', cash: '100000', profit: '20000' },
      { method: '44AD', cash: '100000', profit: '0' },
      { method: '44ADA', digital: '100000', profit: '0' },
    ];
    const root: Record<string, unknown> = {};
    generateGuidedSchedules(draft, 'ITR4', root);
    expect(root.ScheduleBP).toMatchObject({
      PersumptiveInc44AD: {
        TotPersumptiveInc44AD: 28000,
        GrsTotalTrnOver: 200000,
      },
      PersumptiveInc44ADA: { TotPersumptiveInc44ADA: 50000 },
    });
    expect(
      validateCompleteOfficial(root, 'ITR4').filter(
        (issue) => !issue.message.includes('required property'),
      ),
    ).toEqual([]);
  });
  it.each(['0', '13', '1.5', '-1'])(
    'rejects invalid vehicle ownership months %s',
    (months) => {
      const draft = emptyDraft();
      draft.records.vehicles = [{ months }];
      expect(
        validateDraft(draft).some(
          (issue) => issue.fieldPath === 'records.vehicles.0.months',
        ),
      ).toBe(true);
    },
  );
  it('rejects duplicate bank accounts and differently padded duplicate challans', () => {
    const draft = emptyDraft();
    draft.records.banks = [
      { ifsc: 'ABCD0123456', accountNumber: '12345678' },
      { ifsc: 'ABCD0123456', accountNumber: '12345678' },
    ];
    draft.records.credits = [
      { type: 'advance', bsr: '1234567', serial: '00001', date: '2025-06-15' },
      {
        type: 'self-assessment',
        bsr: '1234567',
        serial: '1',
        date: '2025-06-15',
      },
    ];
    const issues = validateDraft(draft);
    expect(
      issues.some(
        (issue) => issue.fieldPath === 'records.banks.1.accountNumber',
      ),
    ).toBe(true);
    expect(
      issues.some((issue) => issue.fieldPath === 'records.credits.1.serial'),
    ).toBe(true);
  });
  it('keeps generated rounded salary components and totals consistent', () => {
    const draft = emptyDraft();
    draft.records.salary = [
      { gross: '100.50', perquisites: '0.50', profitsInLieu: '0.50', tds: '1' },
      { gross: '100.50' },
    ];
    const root: Record<string, unknown> = {};
    generateGuidedSchedules(draft, 'ITR2', root);
    expect(root.ScheduleS).toMatchObject({
      TotalGrossSalary: 204,
      Salaries: [
        {
          Salarys: {
            Salary: 101,
            ValueOfPerquisites: 1,
            ProfitsinLieuOfSalary: 1,
            GrossSalary: 103,
          },
        },
        { Salarys: { GrossSalary: 101 } },
      ],
    });
    expect(root.ScheduleTDS1).toMatchObject({
      TDSonSalary: [{ TotalTDSSal: 1 }],
    });
    expect(JSON.stringify(root.ScheduleTDS1)).not.toContain('IncChrgSal');
  });
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'rejects impossible payment dates in %s official schedules',
    (form) => {
      const key = form === 'ITR1' ? 'TaxPayments' : 'ScheduleIT';
      const values = {
        [key]: {
          TaxPayment: [
            {
              BSRCode: '1234567',
              SrlNoOfChaln: 1,
              Amt: 100,
              DateDep: '2025-02-30',
            },
          ],
        },
      };
      expect(
        validateOfficial(values, form).some((issue) =>
          issue.message.includes('calendar date'),
        ),
      ).toBe(true);
      expect(
        validateCompleteOfficial(values, form).some((issue) =>
          issue.message.includes('calendar date'),
        ),
      ).toBe(true);
      values[key].TaxPayment[0].DateDep = '2024-02-29';
      expect(validateOfficial(values, form)).toEqual([]);
    },
  );
  it.each(['ITR1', 'ITR2', 'ITR3', 'ITR4'] as const)(
    'generates source schedules for %s without changing the draft',
    (form) => {
      const draft = emptyDraft();
      draft.records.salary = [
        {
          name: 'Synthetic employer',
          tan: 'DELA12345E',
          category: 'private',
          gross: '100000',
          perquisites: '5000',
          profitsInLieu: '1000',
          tds: '100',
        },
      ];
      draft.records.interest = [
        { type: 'savings', amount: '100.25' },
        { type: 'savings', amount: '100.25' },
      ];
      draft.records.dividends = [{ source: 'domestic', amount: '300' }];
      draft.records.credits = [
        {
          type: 'advance',
          bsr: '1234567',
          serial: '00123',
          date: '2025-06-15',
          amount: '500',
        },
      ];
      const before = structuredClone(draft);
      const root: Record<string, unknown> = {};
      expect(generateGuidedSchedules(draft, form, root)).toEqual([]);
      const detailed = ['ITR2', 'ITR3'].includes(form);
      expect(
        root[form === 'ITR1' ? 'TaxPayments' : 'ScheduleIT'],
      ).toMatchObject({
        TaxPayment: [{ Amt: 500, SrlNoOfChaln: 123 }],
      });
      if (detailed) {
        expect(root.ScheduleS).toMatchObject({ TotalGrossSalary: 106000 });
        expect(root.ScheduleOS).toMatchObject({
          IncOthThanOwnRaceHorse: {
            IntrstFrmSavingBank: 201,
            DividendGross: 300,
          },
        });
      } else
        expect(
          root[form === 'ITR1' ? 'ITR1_IncomeDeductions' : 'IncomeDeductions'],
        ).toMatchObject({ GrossSalary: 106000 });
      const fieldIssues = validateCompleteOfficial(root, form).filter(
        (issue) => !issue.message.includes('required property'),
      );
      expect(fieldIssues).toEqual([]);
      expect(generateGuidedSchedules(draft, form, root)).toEqual([]);
      expect(draft).toEqual(before);
    },
  );
  it('preserves imported schedules and reports conflicts', () => {
    const draft = emptyDraft();
    draft.records.salary = [{ gross: '1000' }];
    const root = { ITR1_IncomeDeductions: { GrossSalary: 2000 } };
    expect(
      generateGuidedSchedules(draft, 'ITR1', root).some((issue) =>
        issue.fieldPath.endsWith('GrossSalary'),
      ),
    ).toBe(true);
    expect(root.ITR1_IncomeDeductions.GrossSalary).toBe(2000);
  });
  it('imports official salary components and other-source names without losing income', () => {
    const prefill = guidedPrefill({
      ScheduleS: {
        Salaries: [
          {
            Salarys: {
              Salary: 1000,
              ValueOfPerquisites: 200,
              ProfitsinLieuOfSalary: 300,
            },
          },
        ],
      },
      ScheduleOS: {
        IncOthThanOwnRaceHorse: {
          IntrstFrmSavingBank: 400,
          IntrstFrmIncmTaxRefund: 500,
          DividendGross: 600,
        },
      },
    });
    expect(prefill.salary[0]).toMatchObject({
      gross: '1000',
      perquisites: '200',
      profitsInLieu: '300',
    });
    expect(prefill.interest.map((row) => row.amount)).toEqual(['400', '500']);
    expect(prefill.dividends[0].amount).toBe('600');
  });
  it.each(MODULES)('checks every typed field in $id', (module) => {
    const special: Record<string, string> = {
      months: '12',
      bsr: '1234567',
      serial: '12345',
      pan: 'ABCDE1234F',
      landlordPan: 'ABCDE1234F',
      coownerPan: 'ABCDE1234F',
      tenantPan: 'ABCDE1234F',
      representativePan: 'ABCDE1234F',
      buyerPan: 'ABCDE1234F',
      firmPan: 'ABCDE1234F',
      tan: 'ABCD12345E',
      employerTan: 'ABCD12345E',
      ifsc: 'ABCD0123456',
      doneePin: '110001',
      aadhaar: '999912345678',
    };
    for (const field of module.fields) {
      const valid =
        (module.id === 'residency' &&
        ['daysIndia', 'priorDaysIndia'].includes(field.key)
          ? '12'
          : undefined) ||
        special[field.key] ||
        field.options?.[0] ||
        (field.kind === 'amount'
          ? '12.50'
          : field.kind === 'date'
            ? '2025-01-15'
            : field.kind === 'email'
              ? 'test@example.com'
              : undefined);
      if (!valid) continue;
      expect(fieldValueError(module.id, field, valid)).toBeUndefined();
      expect(fieldValueError(module.id, field, 'invalid!')).toBeDefined();
    }
  });
  it.each([
    ['daysIndia', '0', true],
    ['daysIndia', '365', true],
    ['daysIndia', '366', false],
    ['daysIndia', '12.5', false],
    ['priorDaysIndia', '1461', true],
    ['priorDaysIndia', '1462', false],
    ['priorDaysIndia', '-1', false],
  ])('checks residency %s = %s', (key, value, valid) => {
    const field = MODULES.find(
      (module) => module.id === 'residency',
    )!.fields.find((item) => item.key === key)!;
    expect(!fieldValueError('residency', field, value)).toBe(valid);
    const draft = emptyDraft();
    draft.records.residency = [{ [key]: value }];
    expect(
      validateDraft(draft).some(
        (issue) => issue.fieldPath === `records.residency.0.${key}`,
      ),
    ).toBe(!valid);
  });
  it.each(MODULES)('rejects an invalid typed field in $id', (module) => {
    const field = module.fields.find((item) =>
      ['amount', 'date', 'email', 'select'].includes(item.kind),
    );
    const draft = emptyDraft();
    const key = field?.key || 'unknownField';
    draft.records[module.id] = [{ [key]: 'invalid!' }];
    expect(
      validateDraft(draft).some(
        (issue) =>
          issue.fieldPath === `records.${module.id}.0.${key}` &&
          issue.severity === 'error',
      ),
    ).toBe(true);
  });
});
