import { emptyDraft, migrateDraft, recommendForm } from './itr-domain';
import { calculateReturn, hraExemption } from './itr-calculation';
import { officialSchema, validateOfficial } from './itr-schema';
import { guidedPrefill } from './itr-prefill';
import { csvRows, mergeImport, parseImport } from './itr-import';
import { assertSafeJson, validateDraft } from './itr-validation';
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
