import {
  emptyDraft,
  MODULES,
  recommendForm,
  fieldApplies,
  declaredBusinessProfit,
  otherSalaryExemption,
} from './domain/itr-domain';
import { calculateReturn } from './domain/itr-calculation';
import { validateDraft } from './domain/itr-validation';
import { parseImport } from './infrastructure/imports/itr-import';

describe('Expanded video field regression coverage', () => {
  it('validates only applicable new disclosure requirements and marks calculation for review', () => {
    const draft = emptyDraft();
    draft.records.residency = [{ status: 'resident' }];
    draft.records.foreignDisclosures = [
      { type: 'fa-a1', country: 'US', name: 'Synthetic Bank' },
      {
        type: 'fsi',
        country: 'US',
        incomeHead: 'other',
        foreignTaxIdOrPassport: 'SYNTHETIC',
        foreignTaxRate: '101',
      },
    ];
    const paths = validateDraft(draft, true).map((issue) => issue.fieldPath);
    expect(paths).toContain('records.foreignDisclosures.0.grossInterest');
    expect(paths).not.toContain(
      'records.foreignDisclosures.0.foreignTaxIdOrPassport',
    );
    expect(paths).toContain('records.foreignDisclosures.1.foreignTaxRate');
    expect(calculateReturn(draft, 1).calculationStatus).toBe(
      'accountant_review_required',
    );
  });

  it('checks partnership PAN and ownership percentage without treating captured amounts as computed income', () => {
    const draft = emptyDraft();
    draft.records.residency = [{ status: 'resident' }];
    draft.records.disclosures = [
      {
        type: 'partnership',
        name: 'Synthetic Firm',
        firmPan: 'not-a-pan',
        firmShare: '101',
        firmRemuneration: '5500',
      },
    ];
    expect(recommendForm(draft).form).toBe('ITR3');
    const paths = validateDraft(draft, true).map((issue) => issue.fieldPath);
    expect(paths).toContain('records.disclosures.0.firmPan');
    expect(paths).toContain('records.disclosures.0.firmShare');
    const calc = calculateReturn(draft, 1);
    expect(calc.calculationStatus).toBe('accountant_review_required');
    expect(calc.selected.heads.business).toBe('0.00');
  });

  it('accepts every bank account type without requiring hidden refund nomination', () => {
    const bankModule = MODULES.find((module) => module.id === 'banks')!;
    const types = bankModule.fields.find(
      (field) => field.key === 'accountType',
    )!;
    expect(types.options).toEqual([
      'savings',
      'cash-credit',
      'cgas',
      'current',
      'nonresident',
      'other',
    ]);
    for (const accountType of types.options!) {
      const draft = emptyDraft();
      draft.records.banks = [
        {
          bankName: 'Synthetic Bank',
          ifsc: 'ABCD0123456',
          accountNumber: '12345678901',
          accountType,
        },
      ];
      expect(
        validateDraft(draft, true).filter((issue) =>
          issue.fieldPath.startsWith('records.banks'),
        ),
      ).toEqual([]);
    }
    const missing = emptyDraft();
    expect(validateDraft(missing, true)).toContainEqual(
      expect.objectContaining({ fieldPath: 'records.banks' }),
    );
  });

  it('retains legacy hidden bank details without making them required inputs', () => {
    const draft = emptyDraft();
    draft.records.banks = [
      {
        bankName: 'Synthetic Bank',
        ifsc: 'ABCD0123456',
        accountNumber: '12345678901',
        accountType: 'savings',
        refund: 'no',
        country: 'India',
        swift: 'SYNTHETIC',
      },
    ];
    expect(
      validateDraft(draft, true).filter((issue) =>
        issue.fieldPath.startsWith('records.banks'),
      ),
    ).toEqual([]);
    expect(draft.records.banks[0].swift).toBe('SYNTHETIC');
    draft.records.banks[0].accountType = 'invalid';
    expect(validateDraft(draft, true)).toContainEqual(
      expect.objectContaining({ fieldPath: 'records.banks.0.accountType' }),
    );
  });

  it('routes foreign retirement and unlisted equity to detailed returns', () => {
    const draft = emptyDraft();
    draft.records.residency = [{ status: 'resident' }];
    draft.records.salary = [{ has89A: 'yes' }];
    expect(recommendForm(draft).form).toBe('ITR2');
    draft.records.business = [{ method: '44AD' }];
    expect(recommendForm(draft).form).toBe('ITR3');
    delete draft.records.salary;
    delete draft.records.business;
    draft.records.gains = [
      { asset: 'unlisted-equity', classification: '112A', proceeds: '100' },
    ];
    expect(recommendForm(draft).form).toBe('ITR2');
  });
  it('keeps old profit values and uses mode-wise profit once when provided', () => {
    const draft = emptyDraft();
    draft.records.residency = [{ status: 'resident' }];
    draft.records.business = [
      {
        name: 'Sample',
        code: '16019',
        businessType: 'Services',
        method: 'regular',
        profit: '999999',
        profitCash: '100.10',
        profitOther: '-0.10',
        profitDigital: '200.20',
      },
    ];
    expect(declaredBusinessProfit({ profit: '123.45' })).toBe('123.45');
    expect(declaredBusinessProfit(draft.records.business[0])).toBe('300.20');
    expect(calculateReturn(draft, 1).selected.heads.business).toBe('300.20');
    expect(validateDraft(draft, true)).toContainEqual(
      expect.objectContaining({ fieldPath: 'records.business.0.profit' }),
    );
    draft.records.business[0].profit = '300.20';
    expect(
      validateDraft(draft, true).some(
        (issue) => issue.fieldPath === 'records.business.0.profit',
      ),
    ).toBe(false);
  });

  it('replaces an employer aggregate with its itemized exemptions without double counting', () => {
    const draft = emptyDraft();
    draft.setup.regime = 'old';
    draft.records.salary = [
      {
        tan: 'ABCD12345E',
        gross: '1000000',
        hraExemption: '100000',
        otherExemptions: '90000',
      },
      { tan: 'EFGH12345I', gross: '100000', otherExemptions: '10000' },
    ];
    draft.records.salaryExemptions = [
      {
        employerTan: 'ABCD12345E',
        name: 'Eligible allowance',
        section: '10(14)',
        amount: '20000',
      },
      {
        employerTan: 'ABCD12345E',
        name: 'Second allowance',
        section: 'other',
        amount: '5000',
      },
    ];
    expect(
      otherSalaryExemption(
        draft.records.salary[0],
        draft.records.salaryExemptions,
      ),
    ).toBe('25000.00');
    expect(calculateReturn(draft, 1).selected.heads.salary).toBe('915000.00');
    expect(calculateReturn(draft, 1).comparison.new.heads.salary).toBe(
      '1025000.00',
    );
    expect(otherSalaryExemption(draft.records.salary[0], [])).toBe('90000');
  });

  it('allows incomplete linked exemptions in drafts but requires a known employer for review', () => {
    const draft = emptyDraft();
    draft.records.salaryExemptions = [
      {
        employerTan: 'ABCD12345E',
        name: 'Allowance',
        section: '10(14)',
        amount: '100',
      },
    ];
    expect(validateDraft(draft)).toEqual([]);
    expect(validateDraft(draft, true)).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.salaryExemptions.0.employerTan',
      }),
    );
    draft.records.salaryExemptions[0].employerTan = 'invalid';
    expect(validateDraft(draft)).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.salaryExemptions.0.employerTan',
      }),
    );
  });

  it('includes declared deemed capital gains and selects detailed return schedules', () => {
    const draft = emptyDraft();
    draft.records.residency = [{ status: 'resident' }];
    draft.records.deemedGains = [
      {
        name: 'Earlier property exemption',
        section: '54',
        amount: '700000',
        classification: '112',
      },
    ];
    expect(recommendForm(draft).form).toBe('ITR2');
    const result = calculateReturn(draft, 1);
    expect(result.selected.heads.capitalGains).toBe('700000.00');
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.deemedGains',
        severity: 'warning',
      }),
    );
    draft.records.business = [{ method: '44AD', profit: '100' }];
    expect(recommendForm(draft).form).toBe('ITR3');
  });

  it('retains section 89A income and explicitly requires reconciliation without reducing tax', () => {
    const draft = emptyDraft();
    draft.records.salary = [{ gross: '1500000' }];
    const before = calculateReturn(draft, 1);
    draft.records.salary[0] = {
      ...draft.records.salary[0],
      has89A: 'yes',
      income89A: '50000',
      country89A: 'US',
    };
    expect(validateDraft(draft)).toEqual([]);
    const after = calculateReturn(draft, 2);
    expect(after.selected.totalTax).toBe(before.selected.totalTax);
    expect(after.issues).toContainEqual(
      expect.objectContaining({
        fieldPath: 'records.salary.0.income89A',
        severity: 'warning',
      }),
    );
  });

  it('preserves hidden supporting fields and validates their format', () => {
    const draft = emptyDraft();
    draft.records.gains = [
      {
        asset: 'etf',
        investmentType: 'etf-other-funds',
        broker: 'Sample broker',
        sttPaid: 'yes',
        propertyAddress: 'Preserved address',
        buyerPan: 'ABCDE1234F',
      },
    ];
    draft.records.deductions = [
      {
        section: '80C',
        donationArn: 'Reference kept after category change',
        doneePin: '110001',
      },
    ];
    expect(validateDraft(draft)).toEqual([]);
    const propertyField = MODULES.find(
      (module) => module.id === 'gains',
    )!.fields.find((field) => field.key === 'propertyAddress')!;
    expect(fieldApplies(propertyField, draft.records.gains[0])).toBe(false);
    expect(fieldApplies(propertyField, { asset: 'land-building' })).toBe(true);
    draft.records.deductions[0].doneePin = '000001';
    expect(validateDraft(draft)).toContainEqual(
      expect.objectContaining({ fieldPath: 'records.deductions.0.doneePin' }),
    );
  });

  it('accepts expanded business fields through a structured import', async () => {
    const parsed = await parseImport(
      {
        buffer: Buffer.from(
          'name,code,method,businessType,profitCash,profitOther,profitDigital\nExample,16019,44AD,Services,100.10,0.20,200.30',
        ),
        originalname: 'business.csv',
        mimetype: 'text/csv',
      },
      emptyDraft(),
      'business',
    );
    expect(parsed.payload.records.business[0].businessType).toBe('Services');
    expect(declaredBusinessProfit(parsed.payload.records.business[0])).toBe(
      '300.60',
    );
  });
});
