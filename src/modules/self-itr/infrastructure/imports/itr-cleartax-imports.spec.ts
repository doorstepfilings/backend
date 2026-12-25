import { calculateReturn } from '../../domain/itr-calculation';
import { emptyDraft } from '../../domain/itr-domain';
import { parseImport, mergeImport } from './itr-import';
import { guidedPrefill } from '../../application/itr-prefill';
import { validateDraft } from '../../domain/itr-validation';

describe('ClearTax-style Self ITR imports & prefill', () => {
  it('calculates interest using amount when present and accruedInterest without double-counting', () => {
    const draft = emptyDraft();
    draft.records.personal = [
      { firstName: 'Test', lastName: 'User', dob: '1990-01-01' },
    ];
    draft.records.contact = [
      { pan: 'ABCDE1234F', email: 't@example.com', mobile: '9999999999' },
    ];
    draft.records.residency = [{ status: 'resident' }];
    draft.records.interest = [
      {
        id: '1',
        type: 'deposit',
        name: 'HDFC FD',
        incomeSource: 'FD-1001',
        amount: '15000',
        accruedInterest: '15000',
        rate: '7.1',
      },
      {
        id: '2',
        type: 'deposit',
        name: 'SBI FD',
        incomeSource: 'FD-2002',
        amount: '',
        accruedInterest: '5000',
        rate: '6.8',
      },
    ];
    const result = calculateReturn(draft, 1);
    expect(result.selected.heads.interest).toBe('20000.00');
  });

  it('extracts interest, dividends, property, deductions, TDS/TCS and Schedule FA from official ITD JSON', () => {
    const prefill = guidedPrefill({
      PersonalInfo: {
        PAN: 'ABCDE1234F',
        DOB: '1990-01-01',
        AssesseeName: { FirstName: 'Asha', SurNameOrOrgName: 'Rao' },
      },
      ScheduleOS: {
        IncOthThanOwnRaceHorse: {
          IntrstFrmSavngBank: 4200,
          IntrstFrmTermDeposit: 18500,
          Dividend: 3100,
        },
      },
      ScheduleVIA: {
        DeductUndChapVIA: {
          Section80C: 150000,
          Section80D: 25000,
        },
      },
      ScheduleTDS2: {
        TDSonOthThanSal: [
          {
            EmployerOrDeductorOrCollectDetl: {
              EmployerOrDeductorOrCollecterName: 'HDFC BANK',
              TAN: 'MUMH12345A',
            },
            TotalTDSonOthThanSals: 1850,
          },
        ],
      },
      ScheduleFA: {
        DetailsForiegnBank: [
          {
            CountryName: 'United States',
            Bankname: 'Mercury',
            AccountNumber: 'XX1234',
            AccountOpeningDate: '2024-02-01',
            PeakBalanceDuringYear: 500000,
            ClosingBalance: 410000,
            InterestAccrued: 1200,
          },
        ],
      },
    });

    expect(prefill.interest).toHaveLength(2);
    expect(prefill.dividends).toHaveLength(1);
    expect(prefill.deductions).toHaveLength(2);
    expect(prefill.credits).toHaveLength(1);
    expect(prefill.credits[0].type).toBe('tds');
    expect(prefill.foreignDisclosures).toHaveLength(1);
    expect(prefill.foreignDisclosures[0].name).toBe('Mercury');
  });

  it('parses AIS JSON into interest, dividends and credits and rejects PAN mismatch', async () => {
    const draft = emptyDraft();
    draft.records.contact = [{ pan: 'ABCDE1234F' }];

    const aisPayload = JSON.stringify({
      pan: 'ABCDE1234F',
      aisData: [
        {
          infoCategory: 'SFT-016 Savings Interest',
          sourceName: 'ICICI Bank',
          reportedValue: '6400',
          accruedInterest: '1200',
          interestRate: '3.5',
          tdsAmount: '0',
        },
        {
          infoCategory: 'Dividend Income',
          sourceName: 'Infosys Ltd',
          reportedValue: '4500',
          tdsAmount: '450',
          tan: 'BLRI12345B',
        },
      ],
    });

    const preview = await parseImport(
      {
        originalname: 'ais.json',
        buffer: Buffer.from(aisPayload, 'utf8'),
      },
      draft,
      'interest',
      'ais',
    );
    expect(preview.parser).toBe('ais-json-v1');
    expect(preview.payload.records.interest).toHaveLength(1);
    expect(preview.payload.records.interest[0].rate).toBe('3.5');
    expect(preview.payload.records.dividends).toHaveLength(1);

    await expect(
      parseImport(
        {
          originalname: 'ais-wrong.json',
          buffer: Buffer.from(
            JSON.stringify({ pan: 'ZZZZZ9999Z', aisData: [] }),
            'utf8',
          ),
        },
        draft,
        'interest',
        'ais',
      ),
    ).rejects.toThrow('does not match your return');
  });

  it('parses foreign broker CSV (Vested / Schwab) into foreign and foreignDisclosures with SBI TT warning', async () => {
    const draft = emptyDraft();
    const csv = [
      'Symbol,Country,Currency,Account Number,Purchase Date,Sale Date,Quantity,Proceeds,Cost,Peak Value,Closing Value,Foreign Tax',
      'AAPL,United States,USD,DW-9988,2024-03-15,2025-11-10,10,2500,1800,2600,1200,15',
    ].join('\n');

    const preview = await parseImport(
      {
        originalname: 'vested-export.csv',
        buffer: Buffer.from(csv, 'utf8'),
      },
      draft,
      'foreign',
      'vested',
    );
    expect(preview.parser).toBe('foreign-vested-v1');
    expect(preview.payload.records.foreign).toHaveLength(1);
    expect(preview.payload.records.foreignDisclosures).toHaveLength(1);
    expect(preview.warnings.some((w) => w.includes('SBI TT Buying Rate'))).toBe(
      true,
    );

    const merged = mergeImport(draft, preview.payload, preview.paths);
    expect(merged.records.foreign).toHaveLength(1);
    expect(merged.records.foreignDisclosures).toHaveLength(1);
  });

  it('parses domestic broker CSV (Zerodha) into gains and dividends', async () => {
    const draft = emptyDraft();
    const csv = [
      'Symbol,ISIN,Quantity,Buy Date,Sell Date,Buy Value,Sell Value,Term,Dividend',
      'TCS,INE467B01029,5,2023-01-10,2025-08-12,15000,21000,LTCG,250',
    ].join('\n');

    const preview = await parseImport(
      {
        originalname: 'zerodha-pnl.csv',
        buffer: Buffer.from(csv, 'utf8'),
      },
      draft,
      'gains',
      'zerodha',
    );
    expect(preview.parser).toBe('broker-zerodha-v1');
    expect(preview.payload.records.gains[0].classification).toBe('112A');
    expect(preview.payload.records.dividends[0].amount).toBe('250');
  });

  it('parses friendly interest CSV headers including accrued interest and rate', async () => {
    const draft = emptyDraft();
    const csv = [
      'Interest category,Bank,Income source,Interest earned,Accrued interest,Interest rate (%),TDS,Deductor TAN',
      'deposit,Axis Bank,FD-551,12000,3000,7.25,1200,MUMB12345C',
    ].join('\n');

    const preview = await parseImport(
      {
        originalname: 'interest.csv',
        buffer: Buffer.from(csv, 'utf8'),
      },
      draft,
      'interest',
    );
    expect(preview.parser).toBe('interest-csv-v1');
    expect(preview.payload.records.interest[0].accruedInterest).toBe('3000');
    expect(preview.payload.records.interest[0].rate).toBe('7.25');
  });

  it('normalizes FD aliases in basic interest CSV and rejects invalid strict template options', async () => {
    const file = {
      originalname: 'interest.csv',
      buffer: Buffer.from(
        'type,name,amount\nsavings,Example Bank,100.25\nfd,Example Bank,250.50',
      ),
    };
    const draft = emptyDraft();
    const preview = await parseImport(file, draft, 'interest');
    expect(preview.payload.records.interest.map((row) => row.type)).toEqual([
      'savings',
      'deposit',
    ]);
    await expect(
      parseImport(file, draft, 'interest', 'doorstep-template'),
    ).rejects.toThrow('Choose a listed option for Interest category');
  });
  it('maps non-salary TDS to the declared credit enum and accepts 26AS challans', async () => {
    const draft = emptyDraft();
    const file = {
      originalname: '26as.csv',
      buffer: Buffer.from(
        'type,name,tan,amount,bsr,serial,date\ntds,Example Bank,ABCD12345E,1200,,,\nadvance,,,5000,1234567,12345,2025-09-15',
      ),
    };
    const preview = await parseImport(file, draft, 'credits', '26as');
    expect(preview.payload.records.credits.map((row) => row.type)).toEqual([
      'tds',
      'advance',
    ]);
    expect(
      validateDraft(mergeImport(draft, preview.payload, preview.paths)),
    ).toEqual([]);
  });

  it('blocks a second tax-credit claim for an interest deductor TAN', () => {
    const draft = emptyDraft();
    draft.records.interest = [
      {
        type: 'deposit',
        name: 'Example Bank',
        amount: '12000',
        tds: '1200',
        tan: 'ABCD12345E',
      },
    ];
    draft.records.credits = [
      { type: 'tds', name: 'Example Bank', amount: '1200', tan: 'ABCD12345E' },
    ];
    expect(validateDraft(draft)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: 'records.credits.0.tan',
          severity: 'error',
        }),
      ]),
    );
  });
});
