/** Shared wire contract. Synced to frontend lib/self-itr/itr-domain.ts. */
export type ItrForm = 'ITR1' | 'ITR2' | 'ITR3' | 'ITR4';
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };
export type Entry = Record<string, string>;
export type Issue = {
  fieldPath: string;
  severity: 'error' | 'warning';
  message: string;
};
export type Field = {
  key: string;
  label: string;
  kind: 'text' | 'amount' | 'date' | 'select' | 'email';
  required?: boolean;
  options?: string[];
  optionLabels?: Record<string, string>;
  hidden?: boolean;
  signed?: boolean;
  sections?: string[];
  group?: string;
  hint?: string;
  when?: { key: string; values: string[] };
};
export type ItrModule = {
  id: string;
  tab: number;
  title: string;
  description: string;
  evidence: string;
  fields: Field[];
  singleton?: boolean;
};
export type ItrDraft = {
  schemaVersion: 2;
  year: 'FY 2025–26';
  setup: {
    filingType: string;
    regime: 'new' | 'old';
    previousAcknowledgement: string;
    previousFilingDate: string;
    declaration: boolean;
    legacyReviewed?: boolean;
  };
  records: Record<string, Entry[]>;
  official: Record<string, JsonValue>;
  imports: Array<{
    id: string;
    name: string;
    sha256: string;
    parser: string;
    appliedAt: string;
    paths: string[];
  }>;
  legacy?: Record<string, JsonValue>;
};
const f = (
  key: string,
  label: string,
  kind: Field['kind'] = 'text',
  required = false,
  options?: string[],
  signed = false,
): Field => ({ key, label, kind, required, options, signed });
const money = (key: string, label: string, signed = false) =>
  f(key, label, 'amount', false, undefined, signed);
const choice = (
  key: string,
  label: string,
  options: string[],
  required = false,
) => f(key, label, 'select', required, options);
const yesno = (key: string, label: string): Field => ({
  ...choice(key, label, ['no', 'yes']),
  optionLabels: { no: 'No', yes: 'Yes' },
});
const defineModule = (
  id: string,
  tab: number,
  title: string,
  description: string,
  fields: Field[],
  singleton = false,
  evidence = 'Official AY 2026–27 schema',
): ItrModule => ({ id, tab, title, description, fields, singleton, evidence });
const disclosureField = (field: Field, types: string[]): Field => ({
  ...field,
  when: { key: 'type', values: types },
});

export const MODULES: ItrModule[] = [
  defineModule(
    'personal',
    0,
    'Permanent information',
    'Your name and date of birth should match your PAN.',
    [
      f('firstName', 'First name'),
      f('middleName', 'Middle name'),
      f('lastName', 'Last name', 'text', true),
      f('fatherName', "Father's name", 'text', true),
      f('dob', 'Date of birth', 'date', true),
      {
        ...choice('gender', 'Gender', ['male', 'female', 'other']),
        optionLabels: { male: 'Male', female: 'Female', other: 'Other' },
      },
    ],
    true,
    'Video 03:48',
  ),
  defineModule(
    'contact',
    0,
    'Identification & contact details',
    'Identity and contact information for your return.',
    [
      f('pan', 'PAN', 'text', true),
      f('aadhaar', 'Aadhaar', 'text', true),
      f('mobile', 'Mobile number', 'text', true),
      f('email', 'Email', 'email', true),
      f('alternateMobile', 'Alternate mobile'),
      f('alternateEmail', 'Alternate email', 'email'),
    ],
    true,
    'Video 04:18',
  ),
  defineModule(
    'address',
    0,
    'Your address',
    'Enter your current or permanent residential address.',
    [
      f('flat', 'Flat / door / premise / building', 'text', true),
      f('street', 'Street'),
      f('locality', 'Locality', 'text', true),
      f('city', 'Town / city', 'text', true),
      f('district', 'District'),
      choice(
        'state',
        'State',
        [
          'Andhra Pradesh',
          'Arunachal Pradesh',
          'Assam',
          'Bihar',
          'Chhattisgarh',
          'Goa',
          'Gujarat',
          'Haryana',
          'Himachal Pradesh',
          'Jharkhand',
          'Karnataka',
          'Kerala',
          'Madhya Pradesh',
          'Maharashtra',
          'Manipur',
          'Meghalaya',
          'Mizoram',
          'Nagaland',
          'Odisha',
          'Punjab',
          'Rajasthan',
          'Sikkim',
          'Tamil Nadu',
          'Telangana',
          'Tripura',
          'Uttar Pradesh',
          'Uttarakhand',
          'West Bengal',
          'Andaman and Nicobar Islands',
          'Chandigarh',
          'Dadra and Nagar Haveli and Daman and Diu',
          'Delhi',
          'Jammu and Kashmir',
          'Ladakh',
          'Lakshadweep',
          'Puducherry',
          'Outside India',
        ],
        true,
      ),
      {
        ...choice(
          'country',
          'Country',
          ['IN', 'US', 'GB', 'AE', 'SG', 'CA', 'AU', 'OTHER'],
          true,
        ),
        optionLabels: {
          IN: 'India (IN)',
          US: 'United States (US)',
          GB: 'United Kingdom (GB)',
          AE: 'United Arab Emirates (AE)',
          SG: 'Singapore (SG)',
          CA: 'Canada (CA)',
          AU: 'Australia (AU)',
          OTHER: 'Other',
        },
      },
      f('pin', 'PIN / postal code', 'text', true),
      f('alternateAddress', 'Alternate address'),
    ],
    true,
    'Video 04:18',
  ),
  defineModule(
    'residency',
    0,
    'Residential status',
    'Residency depends on your stay in India and other statutory conditions.',
    [
      {
        ...choice(
          'status',
          'Residential status',
          ['resident', 'rnor', 'nonresident'],
          true,
        ),
        optionLabels: {
          resident: 'Resident (ROR)',
          rnor: 'Resident but Not Ordinarily Resident (RNOR)',
          nonresident: 'Non-Resident (NRI)',
        },
      },
      f('citizenship', 'Citizenship'),
      f('country', 'Country of residence'),
      f('taxId', 'Overseas tax identifier'),
      money('daysIndia', 'Days in India this year'),
      money('priorDaysIndia', 'Days in India in preceding four years'),
    ],
    true,
    'Video 04:19',
  ),
  defineModule(
    'banks',
    0,
    'Bank details',
    'Add your bank account details. Entered accounts are not automatically government validated.',
    [
      f('bankName', 'Bank name', 'text', true),
      f('ifsc', 'IFSC', 'text', true),
      f('accountNumber', 'Account number', 'text', true),
      {
        ...choice(
          'accountType',
          'Account type',
          ['savings', 'cash-credit', 'cgas', 'current', 'nonresident', 'other'],
          true,
        ),
        optionLabels: {
          savings: 'Saving',
          'cash-credit': 'Cash Credit',
          cgas: 'CGAS',
          current: 'Current',
          nonresident: 'Non Resident',
          other: 'Other',
        },
      },
      { ...yesno('refund', 'Nominate for refund'), hidden: true },
      { ...f('country', 'Country (for overseas account)'), hidden: true },
      { ...f('swift', 'SWIFT / IBAN'), hidden: true },
    ],
    false,
    'Video 04:19',
  ),
  defineModule(
    'eligibility',
    0,
    'Additional particulars',
    'These answers help recommend the applicable ITR.',
    [
      yesno('director', 'Director in a company'),
      yesno('unlisted', 'Held unlisted equity shares'),
      yesno('foreignAssets', 'Foreign assets / signing authority'),
      yesno('deferredEsop', 'Deferred ESOP tax'),
      yesno('tds194N', 'TDS under section 194N'),
      yesno('specialConditions', 'Other special filing conditions'),
      {
        ...choice('employerCategory', 'Employer category', [
          'private',
          'central-government',
          'state-government',
          'psu',
          'pensioner',
          'not-applicable',
        ]),
        optionLabels: {
          private: 'Private',
          'central-government': 'Central Government',
          'state-government': 'State Government',
          psu: 'PSU',
          pensioner: 'Pensioner',
          'not-applicable': 'Not Applicable',
        },
      },
      f('representative', 'Representative name / capacity'),
      f('representativePan', 'Representative PAN'),
    ],
    true,
  ),
  defineModule(
    'salary',
    1,
    'Salary income',
    'Add each employer or pension payer. Upload Form 16 or enter manually.',
    [
      f('name', 'Employer / pension payer', 'text', true),
      f('tan', 'Employer TAN', 'text', true),
      {
        ...choice('category', 'Employer category', [
          'private',
          'central-government',
          'state-government',
          'psu',
          'pensioner',
          'not-applicable',
        ]),
        optionLabels: {
          private: 'Private',
          'central-government': 'Central Government',
          'state-government': 'State Government',
          psu: 'PSU',
          pensioner: 'Pensioner',
          'not-applicable': 'Not Applicable',
        },
      },
      money('gross', 'Salary under section 17(1)'),
      money('perquisites', 'Perquisites under 17(2)'),
      money('profitsInLieu', 'Profits in lieu under 17(3)'),
      money('hraExemption', 'HRA exemption claimed'),
      money('ltaExemption', 'LTA exemption claimed'),
      money('otherExemptions', 'Other exempt allowances'),
      money('professionalTax', 'Professional tax paid'),
      money('entertainment', 'Entertainment allowance deduction'),
      money('relief89', 'Relief under section 89'),
      {
        ...money('income89A', 'Income claimed for relief under section 89A'),
        hint: 'Retirement-account income requiring section 89A reconciliation. Your accountant will review this; automatic relief is not applied.',
      },
      {
        ...f('country89A', 'Section 89A notified country'),
        when: { key: 'has89A', values: ['yes'] },
      },
      yesno('has89A', 'Claiming section 89A treatment'),
      money('tds', 'Tax deducted at source'),
    ],
    false,
    'Video 04:48–05:30',
  ),
  defineModule(
    'salaryExemptions',
    1,
    'Other salary exemptions',
    'Itemise other exempt allowances for each employer. These replace that employer’s aggregate Other exempt allowances; keep HRA and LTA in Salary income.',
    [
      f('employerTan', 'Employer TAN', 'text', true),
      f('name', 'Exempt allowance description', 'text', true),
      choice(
        'section',
        'Exemption section',
        [
          '10(7)',
          '10(10)',
          '10(10A)',
          '10(10AA)',
          '10(10B)',
          '10(10C)',
          '10(14)',
          'other',
        ],
        true,
      ),
      f('otherSection', 'Other exemption section / clause'),
      { ...money('amount', 'Exempt amount'), required: true },
    ],
    false,
    'Video 05:08–05:16: Add more items; section options from official schedules',
  ),
  defineModule(
    'hra',
    1,
    'HRA worksheet',
    'Period-wise details supporting your salary HRA claim.',
    [
      f('employerTan', 'Employer TAN'),
      f('from', 'From', 'date'),
      f('to', 'To', 'date'),
      money('basic', 'Eligible basic salary'),
      money('da', 'Eligible dearness allowance'),
      money('commission', 'Eligible turnover commission'),
      money('received', 'HRA received'),
      money('rent', 'Rent paid'),
      yesno('metro', 'Delhi / Mumbai / Kolkata / Chennai'),
      f('landlord', 'Landlord name'),
      f('landlordPan', 'Landlord PAN'),
    ],
  ),
  defineModule(
    'interest',
    1,
    'Interest income',
    'Savings, deposits, P2P lending, bonds, PF, refunds and other interest.',
    [
      choice(
        'type',
        'Interest category',
        [
          'savings',
          'deposit',
          'p2p',
          'bond',
          'provident-fund',
          'refund',
          'employee-shares',
          'other',
        ],
        true,
      ),
      f('name', 'Bank / payer / source', 'text', true),
      f('incomeSource', 'Income source / account'),
      money('amount', 'Interest earned'),
      money('accruedInterest', 'Accrued interest'),
      money('rate', 'Interest rate (%)'),
      money('tds', 'Tax deducted'),
      f('tan', 'Deductor TAN'),
    ],
    false,
    'Video 05:36–06:12',
  ),
  defineModule(
    'property',
    1,
    'House properties owned by you',
    'Rent, municipal taxes, ownership and home-loan interest.',
    [
      f('name', 'Property description', 'text', true),
      f('address', 'Property address', 'text', true),
      choice(
        'occupancy',
        'Occupancy',
        ['self-occupied', 'let-out', 'deemed-let-out'],
        true,
      ),
      money('share', 'Ownership share (%)'),
      money('rent', 'Annual rent / expected rent'),
      money('municipalTax', 'Municipal taxes paid'),
      money('interest', 'Loan interest'),
      money('arrears', 'Rent arrears / recovery'),
      f('coowner', 'Co-owner name'),
      f('coownerPan', 'Co-owner PAN'),
      f('tenant', 'Tenant name'),
      f('tenantPan', 'Tenant PAN'),
      f('lender', 'Lender name'),
      f('loanAccount', 'Loan account'),
    ],
    false,
    'Video 04:24 (details from official schedules)',
  ),
  defineModule(
    'gains',
    1,
    'Gains from stocks, mutual funds, F&O & others',
    'Record investments by asset. Intraday and F&O business belong in Trading income.',
    [
      {
        ...choice(
          'asset',
          'Asset type',
          [
            'listed-equity',
            'unlisted-equity',
            'equity-fund',
            'etf',
            'other-fund',
            'bond',
            'land-building',
            'gold',
            'other',
          ],
          true,
        ),
        optionLabels: {
          'listed-equity': 'Listed Equity',
          'unlisted-equity': 'Unlisted Equity',
          'equity-fund': 'Equity Mutual Fund',
          etf: 'ETF',
          'other-fund': 'Other Mutual Fund',
          bond: 'Bond / Debenture',
          'land-building': 'Land & Building',
          gold: 'Gold',
          other: 'Other',
        },
      },
      {
        ...choice('investmentType', 'Investment category', [
          'stocks',
          'mutual-funds',
          'etf-other-funds',
          'other-assets',
        ]),
        optionLabels: {
          stocks: 'Stocks',
          'mutual-funds': 'Mutual Funds',
          'etf-other-funds': 'ETF / Other Funds',
          'other-assets': 'Other Assets',
        },
      },
      f('broker', 'Broker / statement source'),
      f('name', 'Security / asset name', 'text', true),
      yesno('sttPaid', 'Securities transaction tax paid'),
      f('isin', 'ISIN'),
      money('quantity', 'Quantity'),
      f('purchaseDate', 'Purchase date', 'date', true),
      f('saleDate', 'Sale date', 'date', true),
      money('proceeds', 'Sale proceeds'),
      money('cost', 'Acquisition cost'),
      money('improvement', 'Improvement cost'),
      money('expenses', 'Eligible transfer expenses'),
      money('historicalValue', 'Applicable grandfathering / historical value'),
      money('stampValue', 'Property stamp duty value'),
      choice(
        'classification',
        'Tax classification',
        ['111A', '112A', '112', 'slab'],
        true,
      ),
      money('exemption', 'Capital-gain exemption claimed'),
      f('exemptionSection', 'Exemption section (54 / 54F / 54EC etc.)'),
      {
        ...f('propertyAddress', 'Sold property address'),
        when: { key: 'asset', values: ['land-building'] },
      },
      {
        ...f('buyerName', 'Buyer name'),
        when: { key: 'asset', values: ['land-building'] },
      },
      {
        ...f('buyerPan', 'Buyer PAN'),
        when: { key: 'asset', values: ['land-building'] },
      },
      {
        ...money('ownershipShare', 'Sold property ownership share (%)'),
        when: { key: 'asset', values: ['land-building'] },
      },
    ],
    false,
    'Video 06:24–07:42',
  ),
  defineModule(
    'deemedGains',
    1,
    'Deemed capital gains',
    'Declare a capital gain arising without a fresh sale, including an earlier exemption becoming taxable. Your accountant must check the applicable section and year.',
    [
      f('name', 'Reason / original asset', 'text', true),
      f('section', 'Applicable deeming / exemption section', 'text', true),
      f('originalYear', 'Original exemption assessment year'),
      choice(
        'classification',
        'Tax classification',
        ['112A', '112', 'slab'],
        true,
      ),
      { ...money('amount', 'Deemed gain amount'), required: true },
      f('details', 'Supporting particulars'),
    ],
    false,
    'Video 07:37–07:44: Deemed Capital Gains; details from official capital-gains schedules',
  ),
  defineModule(
    'foreign',
    1,
    'Foreign investments & employee shares',
    'Foreign assets, RSUs / ESOPs / ESPPs and tax-credit particulars.',
    [
      f('name', 'Asset / security name', 'text', true),
      f('country', 'Country', 'text', true),
      f('currency', 'Currency'),
      choice('assetType', 'Foreign investment / employee-share type', [
        'foreign-stock',
        'foreign-fund',
        'rsu',
        'esop',
        'espp',
        'other',
      ]),
      f('broker', 'Foreign broker / plan administrator'),
      money('quantity', 'Units / shares transferred'),
      f('purchaseDate', 'Acquisition date', 'date'),
      f('saleDate', 'Sale date', 'date'),
      f('vestingDate', 'Vesting / exercise date', 'date'),
      money('perquisiteCost', 'Perquisite cost in INR'),
      money('proceeds', 'Sale proceeds in INR'),
      money('cost', 'Cost in INR'),
      money('foreignTax', 'Foreign tax in INR'),
      f('conversion', 'Conversion-rate basis'),
      f('taxId', 'Foreign tax ID'),
    ],
    false,
    'Video 07:12',
  ),
  defineModule(
    'dividends',
    1,
    'Dividend income',
    'Add domestic or foreign dividends and applicable period details.',
    [
      f('name', 'Payer', 'text', true),
      choice('source', 'Source', ['domestic', 'foreign'], true),
      money('amount', 'Dividend'),
      money('tds', 'Tax deducted'),
      {
        ...choice('period', 'Receipt period', [
          'up-to-june-15',
          'june16-sept15',
          'sept16-dec15',
          'dec16-march15',
          'march16-31',
        ]),
        optionLabels: {
          'up-to-june-15': 'Up to Jun 15',
          'june16-sept15': 'Jun 16 – Sep 15',
          'sept16-dec15': 'Sep 16 – Dec 15',
          'dec16-march15': 'Dec 16 – Mar 15',
          'march16-31': 'Mar 16 – Mar 31',
        },
      },
      f('country', 'Country'),
    ],
    false,
    'Video 07:48',
  ),
  defineModule(
    'business',
    1,
    'Professional, freelancing & business income',
    'Presumptive sections 44AD / 44ADA or regular books.',
    [
      f('name', 'Business / profession name', 'text', true),
      f('businessType', 'Business type'),
      f('code', 'Nature of business code', 'text', true),
      choice('method', 'Method', ['44AD', '44ADA', 'regular'], true),
      f('description', 'Description'),
      money('cash', 'Revenue via cash'),
      money('digital', 'Revenue via eligible digital modes'),
      money('other', 'Revenue via other modes'),
      money('profit', 'Declared profit', true),
      {
        ...money('profitCash', 'Profit via cash', true),
        hint: 'Optional breakdown. When any profit-by-mode field is entered, their sum replaces Declared profit.',
      },
      money('profitOther', 'Profit via other modes', true),
      money('profitDigital', 'Profit via digital modes', true),
      money('expenses', 'Business expenses'),
      money('depreciation', 'Tax depreciation'),
      money('adjustments', 'Tax adjustments', true),
      f('gstin', 'GSTIN'),
      yesno('audit', 'Audit applicable'),
      f('auditDate', 'Audit report date', 'date'),
      f('auditAck', 'Audit acknowledgement'),
      yesno('oldRegimeEligible', 'Eligible old-regime election / Form 10-IEA'),
      f('form10IEA', 'Form 10-IEA acknowledgement'),
      f('form10IEADate', 'Form 10-IEA date', 'date'),
    ],
    false,
    'Video 07:54–08:18',
  ),
  defineModule(
    'vehicles',
    1,
    'Goods carriage — section 44AE',
    'Add each goods vehicle with its ownership period.',
    [
      f('registration', 'Vehicle registration', 'text', true),
      choice('type', 'Vehicle type', ['heavy', 'other'], true),
      money('tonnage', 'Tonnage'),
      money('months', 'Months or part-months owned'),
      money('profit', 'Declared income'),
    ],
  ),
  defineModule(
    'trading',
    1,
    'Intraday & F&O trading',
    'Keep speculative and non-speculative business separate.',
    [
      f('name', 'Broker / business', 'text', true),
      {
        ...choice(
          'type',
          'Trading activity',
          ['intraday', 'futures-options'],
          true,
        ),
        optionLabels: {
          intraday: 'Intraday Equity',
          'futures-options': 'Futures & Options',
        },
      },
      money('turnover', 'Turnover'),
      money('profit', 'Trading profit / loss', true),
      money('expenses', 'Eligible expenses'),
      yesno('audit', 'Audit applicable'),
    ],
    false,
    'Video 07:54',
  ),
  defineModule(
    'vda',
    1,
    'Crypto income (Virtual Digital Assets)',
    'Record each transfer. Losses cannot offset other VDA gains.',
    [
      f('name', 'Asset', 'text', true),
      choice(
        'category',
        'Transaction category',
        ['investment', 'business'],
        true,
      ),
      f('purchaseDate', 'Acquisition date', 'date', true),
      f('saleDate', 'Transfer date', 'date', true),
      money('proceeds', 'Consideration'),
      money('cost', 'Permitted acquisition cost'),
      money('tds', 'TDS under 194S'),
    ],
    false,
    'Video 08:24',
  ),
  defineModule(
    'other',
    1,
    'Exempt, online gaming & other income',
    'Family pension, gifts, winnings, agricultural and other income.',
    [
      f('name', 'Source', 'text', true),
      choice(
        'type',
        'Income category',
        [
          'family-pension',
          'gift',
          'winnings',
          'gaming',
          'agriculture',
          'exempt',
          'other',
        ],
        true,
      ),
      money('amount', 'Income'),
      money('tds', 'Tax deducted'),
      f('exemptionSection', 'Exemption section'),
    ],
    false,
    'Video 07:48',
  ),
  defineModule(
    'deductions',
    2,
    'Tax savings deductions',
    'Enter the claimed amount. The calculation separately shows eligibility.',
    [
      choice(
        'section',
        'Deduction section',
        [
          '80C',
          '80CCC',
          '80CCD1',
          '80CCD1B',
          '80CCD2',
          '80D',
          '80DD',
          '80DDB',
          '80U',
          '80TTA',
          '80TTB',
          '80E',
          '80EE',
          '80EEA',
          '80EEB',
          '80G',
          '80GGA',
          '80GGC',
          'other',
        ],
        true,
      ),
      money('amount', 'Amount claimed'),
      {
        ...choice('beneficiary', 'Covered persons', ['self-family', 'parents']),
        sections: ['80D'],
      },
      {
        ...choice('expenseType', 'Health expense category', [
          'premium',
          'preventive',
          'uninsured-senior-medical',
        ]),
        sections: ['80D'],
      },
      {
        ...money('salaryBase', 'Eligible salary / income base for NPS'),
        sections: ['80CCD1', '80CCD2'],
      },
      {
        ...choice('pensionCategory', 'NPS contributor category', [
          'government-employee',
          'other-employee',
          'self-employed',
        ]),
        sections: ['80CCD1', '80CCD2'],
      },
      {
        ...choice('disability', 'Disability category', [
          'disability',
          'severe-disability',
        ]),
        sections: ['80DD', '80U'],
      },
      {
        ...f(
          'firstRepaymentYear',
          'First education-loan repayment FY starting year',
        ),
        sections: ['80E'],
      },
      {
        ...yesno(
          'eligibilityConfirmed',
          'I meet the statutory eligibility conditions for this claim',
        ),
        sections: ['80D', '80DD', '80U', '80E', '80CCD1', '80CCD2'],
      },
      f('person', 'Beneficiary / dependent / donee'),
      money('age', 'Beneficiary age'),
      f('pan', 'PAN / donee PAN'),
      choice('mode', 'Payment mode', ['digital', 'cheque', 'cash']),
      f('receipt', 'Receipt / certificate / registration number'),
      f('date', 'Payment / loan sanction date', 'date'),
      f('details', 'Supporting particulars'),
      {
        ...choice('donationCategory', 'Donation eligibility category', [
          '100-percent-without-limit',
          '50-percent-without-limit',
          '100-percent-with-limit',
          '50-percent-with-limit',
        ]),
        sections: ['80G'],
      },
      {
        ...f('doneeAddress', 'Donee address'),
        sections: ['80G', '80GGA', '80GGC'],
      },
      { ...f('doneeCity', 'Donee town / city'), sections: ['80G', '80GGA'] },
      { ...f('doneeState', 'Donee state code'), sections: ['80G', '80GGA'] },
      { ...f('doneePin', 'Donee PIN code'), sections: ['80G', '80GGA'] },
      {
        ...f('donationArn', 'Donation reference number (ARN)'),
        sections: ['80G'],
      },
      {
        ...f('transactionReference', 'Payment transaction reference'),
        sections: ['80G', '80GGA', '80GGC'],
      },
      {
        ...f('loanAccount', 'Loan account number'),
        sections: ['80E', '80EE', '80EEA', '80EEB'],
      },
      {
        ...f('lenderName', 'Lender name'),
        sections: ['80E', '80EE', '80EEA', '80EEB'],
      },
      {
        ...f(
          'certificateDate',
          'Medical / disability certificate date',
          'date',
        ),
        sections: ['80DD', '80DDB', '80U'],
      },
    ],
    false,
    'Video 08:42–08:48',
  ),
  defineModule(
    'credits',
    2,
    'Taxes paid, TDS & TCS',
    'Do not repeat withholding already entered against income records.',
    [
      choice(
        'type',
        'Credit type',
        ['tds', 'tcs', 'advance', 'self-assessment'],
        true,
      ),
      f('name', 'Deductor / payment description'),
      f('tan', 'Deductor TAN / PAN'),
      money('income', 'Related income'),
      money('amount', 'Tax credit'),
      f('year', 'Year attribution'),
      f('bsr', 'BSR code'),
      f('serial', 'Challan serial number'),
      f('date', 'Payment date', 'date'),
    ],
    false,
    'Video 08:30',
  ),
  defineModule(
    'losses',
    1,
    'Carry-forward losses',
    'Head-wise losses, originating year and unabsorbed depreciation.',
    [
      choice(
        'head',
        'Income head',
        [
          'house-property',
          'short-term-capital',
          'long-term-capital',
          'business',
          'speculative',
          'depreciation',
        ],
        true,
      ),
      f('year', 'Originating assessment year', 'text', true),
      money('amount', 'Brought-forward amount'),
      money('used', 'Set-off claimed'),
      f('returnDate', 'Original return filing date', 'date'),
      f('returnDueDate', 'Due date for the original return', 'date'),
    ],
    false,
    'Video 08:30 (expanded fields from official schedules)',
  ),
  defineModule(
    'foreignDisclosures',
    1,
    'Foreign assets, income & relief',
    'Accounts, signing authority, foreign income and tax relief.',
    [
      {
        ...choice(
          'type',
          'Disclosure type',
          [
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
            'fsi',
            'tr',
            'account',
            'equity',
            'immovable-property',
            'signing-authority',
            'income',
            'tax-relief',
          ],
          true,
        ),
        optionLabels: {
          'fa-a1': 'FA A1 · Foreign depository account',
          'fa-a2': 'FA A2 · Foreign custodial account',
          'fa-a3': 'FA A3 · Foreign equity or debt',
          'fa-a4': 'FA A4 · Foreign insurance or annuity',
          'fa-b': 'FA B · Financial interest',
          'fa-c': 'FA C · Foreign immovable property',
          'fa-d': 'FA D · Other foreign assets',
          'fa-e': 'FA E · Signing authority',
          'fa-f': 'FA F · Foreign trust',
          'fa-g': 'FA G · Other foreign income',
          fsi: 'FSI · Foreign income and tax paid',
          tr: 'TR · Prior-year relief refund review',
          account: 'Foreign Bank Account (Legacy)',
          equity: 'Foreign Equity (Legacy)',
          'immovable-property': 'Foreign Immovable Property (Legacy)',
          'signing-authority': 'Foreign Signing Authority (Legacy)',
          income: 'Foreign Income (Legacy)',
          'tax-relief': 'Foreign Tax Relief (Legacy)',
        },
      },
      f('country', 'Country', 'text', true),
      disclosureField(
        f('name', 'Institution / entity / source name', 'text', true),
        [
          'account',
          'equity',
          'immovable-property',
          'signing-authority',
          'income',
          'tax-relief',
          'fa-a1',
          'fa-a2',
          'fa-b',
          'fa-f',
          'fa-g',
        ],
      ),
      disclosureField(f('optionalEntityName', 'Institution / entity name'), [
        'fa-a3',
        'fa-a4',
        'fa-e',
      ]),
      disclosureField(f('address', 'Institution, source or property address'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fa-a1',
        'fa-a2',
        'fa-a3',
        'fa-a4',
        'fa-b',
        'fa-c',
        'fa-e',
        'fa-f',
        'fa-g',
      ]),
      disclosureField(f('account', 'Account / asset reference'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fa-a1',
        'fa-a2',
        'fa-e',
      ]),
      disclosureField(f('taxId', 'Foreign tax identifier'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
      ]),
      disclosureField(
        f(
          'acquired',
          'Opening, contract, acquisition or role start date',
          'date',
        ),
        [
          'account',
          'equity',
          'immovable-property',
          'signing-authority',
          'income',
          'tax-relief',
          'fa-a1',
          'fa-a2',
          'fa-a3',
          'fa-a4',
          'fa-b',
          'fa-c',
          'fa-d',
          'fa-f',
        ],
      ),
      disclosureField(f('peak', 'Peak balance / investment in INR', 'amount'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fa-a1',
        'fa-a2',
        'fa-a3',
        'fa-e',
      ]),
      disclosureField(
        f('closing', 'Closing balance / value in INR', 'amount'),
        [
          'account',
          'equity',
          'immovable-property',
          'signing-authority',
          'income',
          'tax-relief',
          'fa-a1',
          'fa-a2',
          'fa-a3',
        ],
      ),
      disclosureField(f('income', 'Foreign income in INR', 'amount'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fa-b',
        'fa-c',
        'fa-d',
        'fa-g',
        'fsi',
      ]),
      disclosureField(f('foreignTax', 'Foreign tax paid in INR', 'amount'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fsi',
      ]),
      disclosureField(f('relief', 'Relief claimed in INR', 'amount'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fsi',
      ]),
      disclosureField(f('treaty', 'Treaty / relief section'), [
        'account',
        'equity',
        'immovable-property',
        'signing-authority',
        'income',
        'tax-relief',
        'fsi',
      ]),
      disclosureField(f('postalCode', 'Foreign postal / ZIP code'), [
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
      ]),
      disclosureField(f('ownershipStatus', 'Owner status / ownership type'), [
        'fa-a1',
        'fa-a2',
        'fa-c',
        'fa-d',
      ]),
      disclosureField(f('natureOfEntity', 'Nature of entity'), [
        'fa-a3',
        'fa-b',
      ]),
      disclosureField(f('natureOfInterest', 'Nature of financial interest'), [
        'fa-b',
      ]),
      disclosureField(f('assetNature', 'Nature of asset'), ['fa-d']),
      disclosureField(
        f('grossInterest', 'Gross interest in INR', 'amount', true),
        ['fa-a1'],
      ),
      disclosureField(
        f('grossPayments', 'Gross income / payment in INR', 'amount'),
        ['fa-a2', 'fa-a3'],
      ),
      disclosureField(
        f('initialInvestment', 'Initial investment in INR', 'amount'),
        ['fa-a3'],
      ),
      disclosureField(
        f(
          'saleRedemptionProceeds',
          'Sale or redemption proceeds in INR',
          'amount',
        ),
        ['fa-a3'],
      ),
      disclosureField(
        f('cashSurrenderValue', 'Cash or surrender value in INR', 'amount'),
        ['fa-a4'],
      ),
      disclosureField(
        f(
          'investmentDuringYear',
          'Investment during the year in INR',
          'amount',
        ),
        ['fa-a4'],
      ),
      disclosureField(
        f('totalInvestment', 'Total investment in INR', 'amount'),
        ['fa-b', 'fa-c', 'fa-d'],
      ),
      disclosureField(f('natureOfIncome', 'Nature of income'), [
        'fa-a2',
        'fa-b',
        'fa-c',
        'fa-d',
        'fa-e',
        'fa-f',
        'fa-g',
      ]),
      disclosureField(f('incomeTaxable', 'Income taxable in INR', 'amount'), [
        'fa-b',
        'fa-c',
        'fa-d',
        'fa-e',
        'fa-f',
        'fa-g',
      ]),
      disclosureField(
        f('scheduleWhereOffered', 'Schedule where income is offered'),
        ['fa-b', 'fa-c', 'fa-d', 'fa-e', 'fa-f', 'fa-g'],
      ),
      disclosureField(f('scheduleItemNumber', 'Item number of that schedule'), [
        'fa-b',
        'fa-c',
        'fa-d',
        'fa-e',
        'fa-f',
        'fa-g',
      ]),
      disclosureField(f('accountHolderName', 'Name mentioned in the account'), [
        'fa-e',
      ]),
      disclosureField(f('otherTrusteesName', 'Other trustees: names'), [
        'fa-f',
      ]),
      disclosureField(f('otherTrusteesAddress', 'Other trustees: addresses'), [
        'fa-f',
      ]),
      disclosureField(f('settlorName', 'Settlor name'), ['fa-f']),
      disclosureField(f('settlorAddress', 'Settlor address'), ['fa-f']),
      disclosureField(f('beneficiariesName', 'Beneficiary names'), ['fa-f']),
      disclosureField(f('beneficiariesAddress', 'Beneficiary addresses'), [
        'fa-f',
      ]),
      disclosureField(f('incomeHead', 'Head of foreign income', 'text', true), [
        'fsi',
      ]),
      disclosureField(
        f(
          'foreignTaxIdOrPassport',
          'Foreign TIN or passport number',
          'text',
          true,
        ),
        ['fsi'],
      ),
      disclosureField(
        f(
          'taxPayableInIndia',
          'Tax payable in India under normal provisions',
          'amount',
        ),
        ['fsi'],
      ),
      disclosureField(f('treatyArticle', 'DTAA article number'), ['fsi']),
      disclosureField(f('foreignTaxRate', 'Rate (%)', 'amount'), ['fsi']),
      disclosureField(f('treatyTaxRate', 'Rate as per DTAA (%)', 'amount'), [
        'fsi',
      ]),
      disclosureField(
        f('alternativeTaxAmount', 'Tax payable under 115JB / 115JC', 'amount'),
        ['fsi'],
      ),
      disclosureField(
        f(
          'previousReliefRefund',
          'Prior-year foreign tax relief received as a refund',
          'amount',
        ),
        ['tr'],
      ),
    ],
  ),
  defineModule(
    'disclosures',
    2,
    'Unlisted shares, assets & other disclosures',
    'Unlisted equity, assets/liabilities, clubbing, pass-through income and deferred ESOP tax.',
    [
      choice(
        'type',
        'Disclosure type',
        [
          'unlisted-shares',
          'asset',
          'liability',
          'clubbed-income',
          'pass-through',
          'deferred-esop',
          'partnership',
          'other',
        ],
        true,
      ),
      f('name', 'Description / entity', 'text', true),
      f('pan', 'Related PAN'),
      money('opening', 'Opening value / quantity'),
      money('additions', 'Additions'),
      money('disposals', 'Disposals'),
      money('closing', 'Closing value / quantity'),
      money('income', 'Related income'),
      f('details', 'Supporting particulars'),
      disclosureField(f('dpiitNumber', 'Employer DPIIT registration number'), [
        'deferred-esop',
      ]),
      disclosureField(f('firmPan', 'Partnership firm PAN', 'text', true), [
        'partnership',
      ]),
      disclosureField(f('firmShare', 'Share in firm (%)', 'amount', true), [
        'partnership',
      ]),
      disclosureField(yesno('firmAudit', 'Is the firm liable for audit?'), [
        'partnership',
      ]),
      disclosureField(
        f('firmRemuneration', 'Remuneration from firm', 'amount'),
        ['partnership'],
      ),
      disclosureField(f('firmInterest', 'Interest from firm', 'amount'), [
        'partnership',
      ]),
      disclosureField(
        f('firmProfit', 'Profit share received from firm', 'amount'),
        ['partnership'],
      ),
      disclosureField(
        f(
          'firmCapital',
          'Capital balance in firm at financial year end',
          'amount',
        ),
        ['partnership'],
      ),
      disclosureField(
        f(
          'firmOtherDeduction',
          'Other amount allowable as deduction',
          'amount',
        ),
        ['partnership'],
      ),
    ],
  ),
];

/** Field visibility affects presentation and submission requirements, never draft preservation. */
export function fieldApplies(field: Field, entry: Entry): boolean {
  return (
    (!field.sections || field.sections.includes(entry.section)) &&
    (!field.when || field.when.values.includes(entry[field.when.key]))
  );
}

export function withResidencyDays(entry: Entry, days: string): Entry {
  return { ...entry, daysIndia: days };
}

export function residencyDayError(
  moduleId: string,
  key: string,
  value?: string,
): string | undefined {
  if (moduleId !== 'residency' || !value) return undefined;
  const max = key === 'daysIndia' ? 365 : key === 'priorDaysIndia' ? 1461 : 0;
  if (!max) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > max)
    return `Enter a whole number from 0 to ${max}.`;
  return undefined;
}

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

export function fieldValueError(
  moduleId: string,
  field: Field,
  value?: string,
): string | undefined {
  if (!value) return undefined;
  if (
    moduleId === 'vehicles' &&
    field.key === 'months' &&
    (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 12)
  )
    return 'Enter whole months from 1 to 12, including each part-month.';
  if (
    moduleId === 'credits' &&
    field.key === 'bsr' &&
    !/^\d{3}[0-9A-Z]{4}$/.test(value)
  )
    return 'Enter a valid seven-character BSR code.';
  if (
    moduleId === 'credits' &&
    field.key === 'serial' &&
    !/^\d{1,5}$/.test(value)
  )
    return 'Enter a challan serial number of up to five digits.';
  const days = residencyDayError(moduleId, field.key, value);
  if (days) return days;
  if (
    field.kind === 'amount' &&
    !(
      field.signed ? /^-?\d{1,14}(\.\d{1,2})?$/ : /^\d{1,14}(\.\d{1,2})?$/
    ).test(value)
  )
    return 'Enter a valid amount with up to two decimal places.';
  if (field.options && !field.options.includes(value))
    return 'Choose a listed option.';
  if (
    field.kind === 'date' &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)
  )
    return 'Enter a valid date.';
  if (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    return 'Enter a valid email.';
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
    !/^[A-Z]{5}\d{4}[A-Z]$/.test(value)
  )
    return 'Enter a valid uppercase PAN.';
  if (
    ['tan', 'employerTan'].includes(field.key) &&
    !/^[A-Z]{4}\d{5}[A-Z]$/.test(value)
  )
    return 'Enter a valid TAN.';
  if (field.key === 'ifsc' && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value))
    return 'Enter a valid IFSC.';
  if (field.key === 'doneePin' && !/^[1-9]\d{5}$/.test(value))
    return 'Enter a valid six-digit Indian PIN code.';
  if (field.key === 'aadhaar' && !isValidAadhaar(value))
    return 'Enter a valid 12-digit Aadhaar number.';
  return undefined;
}

export const DEDUCTION_GROUPS = [
  {
    id: 'investments',
    title: 'Popular tax saving investments',
    sections: ['80C', '80CCC', '80CCD1', '80CCD1B', '80CCD2', '80TTA', '80TTB'],
  },
  {
    id: 'health',
    title: 'Medical insurance, health & disability',
    sections: ['80D', '80DD', '80DDB', '80U'],
  },
  {
    id: 'donations',
    title: 'Donations & contributions',
    sections: ['80G', '80GGA', '80GGC'],
  },
  { id: 'loans', title: 'Loans', sections: ['80E', '80EE', '80EEA', '80EEB'] },
  { id: 'other', title: 'Other deductions', sections: ['other'] },
];

const EDITOR_GROUPS: Record<string, Record<string, string[]>> = {
  salary: {
    '1. Gross salary': ['gross', 'perquisites', 'profitsInLieu'],
    '2. Exempt allowances': ['hraExemption', 'ltaExemption', 'otherExemptions'],
    '3. Deductions & relief': [
      'professionalTax',
      'entertainment',
      'relief89',
      'has89A',
      'income89A',
      'country89A',
    ],
    '4. Employer & TDS details': ['name', 'tan', 'category', 'tds'],
  },
  business: {
    'Business / profession details': [
      'name',
      'businessType',
      'code',
      'method',
      'description',
    ],
    'Total gross revenue / turnover': ['cash', 'other', 'digital'],
    'Income / profit by payment mode': [
      'profit',
      'profitCash',
      'profitOther',
      'profitDigital',
    ],
    'Expenses, audit & regime election': [
      'expenses',
      'depreciation',
      'adjustments',
      'gstin',
      'audit',
      'auditDate',
      'auditAck',
      'oldRegimeEligible',
      'form10IEA',
      'form10IEADate',
    ],
  },
  gains: {
    'Investment & asset details': [
      'investmentType',
      'asset',
      'broker',
      'name',
      'isin',
      'quantity',
      'sttPaid',
    ],
    'Transaction amounts & dates': [
      'purchaseDate',
      'saleDate',
      'proceeds',
      'cost',
      'improvement',
      'expenses',
    ],
    'Tax classification, valuation & exemptions': [
      'classification',
      'historicalValue',
      'stampValue',
      'exemption',
      'exemptionSection',
    ],
    'Property sale particulars': [
      'propertyAddress',
      'buyerName',
      'buyerPan',
      'ownershipShare',
    ],
  },
};
for (const section of MODULES) {
  for (const [group, keys] of Object.entries(EDITOR_GROUPS[section.id] || {})) {
    for (const field of section.fields)
      if (keys.includes(field.key)) field.group = group;
  }
}

export const PROFIT_KEYS = ['profitCash', 'profitOther', 'profitDigital'];
/** Decimal-string arithmetic for entry totals, without binary floating point. */
export function sumEntryAmounts(entry: Entry, keys: string[]): string {
  const units = keys.reduce((sum, key) => {
    const match = /^(-?)(\d{1,14})(?:\.(\d{1,2}))?$/.exec(entry[key] || '0');
    if (!match) return sum;
    const value =
      BigInt(match[2]) * BigInt(100) +
      BigInt((match[3] || '').padEnd(2, '0') || '0');
    return sum + (match[1] ? -value : value);
  }, BigInt(0));
  const absolute = units < BigInt(0) ? -units : units;
  return `${units < BigInt(0) ? '-' : ''}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, '0')}`;
}
export function declaredBusinessProfit(entry: Entry): string {
  return PROFIT_KEYS.some((key) => Boolean(entry[key]?.trim()))
    ? sumEntryAmounts(entry, PROFIT_KEYS)
    : entry.profit || '0';
}
export function otherSalaryExemption(
  entry: Entry,
  items: Entry[] = [],
): string {
  const linked = items.filter(
    (item) => Boolean(entry.tan) && item.employerTan === entry.tan,
  );
  if (!linked.length) return entry.otherExemptions || '0';
  return sumEntryAmounts(
    Object.fromEntries(
      linked.map((item, index) => [String(index), item.amount || '0']),
    ),
    linked.map((_, index) => String(index)),
  );
}
export function emptyDraft(): ItrDraft {
  return {
    schemaVersion: 2,
    year: 'FY 2025–26',
    setup: {
      filingType: 'original',
      regime: 'new',
      previousAcknowledgement: '',
      previousFilingDate: '',
      declaration: false,
    },
    records: {},
    official: {},
    imports: [],
  };
}
export function migrateDraft(value: unknown): ItrDraft {
  const d =
    value && typeof value === 'object'
      ? (value as Record<string, JsonValue>)
      : {};
  if (d.schemaVersion === 2) return d as unknown as ItrDraft;
  const next = emptyDraft();
  const primitive = (value: JsonValue | undefined): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const s = (key: string) => primitive(d[key]);
  next.legacy = d;
  next.setup.legacyReviewed = false;
  next.setup.regime = d.regime === 'old' ? 'old' : 'new';
  next.setup.filingType = s('filingType') || 'original';
  next.records.personal = [
    {
      lastName: s('name'),
      fatherName: s('fatherName'),
      dob: s('dob'),
      gender: s('gender'),
    },
  ];
  next.records.contact = [
    {
      pan: s('pan'),
      aadhaar: s('aadhaar'),
      email: s('email'),
      mobile: s('mobile'),
    },
  ];
  next.records.address = [
    {
      flat: s('flatNo') || s('address'),
      locality: s('locality'),
      city: s('city'),
      state: s('state'),
      pin: s('pinCode'),
      country: 'IN',
    },
  ];
  next.records.residency = [{ status: d.resident === 'yes' ? 'resident' : '' }];
  next.records.eligibility = [
    { director: s('director'), foreignAssets: s('foreignAssets') },
  ];
  if (Array.isArray(d.employers))
    next.records.salary = d.employers.map((raw) => {
      const e =
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as Record<string, JsonValue>)
          : {};
      return {
        name: primitive(e.name),
        tan: primitive(e.tan),
        gross: primitive(e.grossSalary),
        perquisites: primitive(e.perquisites),
        otherExemptions: primitive(e.exemptAllowances),
        professionalTax: primitive(e.professionalTax),
        tds: primitive(e.tds),
      };
    });
  next.records.interest = ['savingsInterest', 'fdInterest', 'otherInterest']
    .filter((k) => s(k) && s(k) !== '0')
    .map((k) => ({
      type:
        k === 'savingsInterest'
          ? 'savings'
          : k === 'fdInterest'
            ? 'deposit'
            : 'other',
      name: 'Migrated interest',
      amount: s(k),
    }));
  if (!next.records.interest.length && s('interest') && s('interest') !== '0') {
    const units = (input: string) => {
      const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input);
      return match
        ? BigInt(match[1]) * BigInt(100) +
            BigInt((match[2] || '').padEnd(2, '0') || '0')
        : BigInt(0);
    };
    const remainder = units(s('interest')) - units(s('dividendIncome'));
    next.records.interest = [
      {
        type: 'other',
        name: 'Migrated interest — reconcile source',
        amount:
          remainder > BigInt(0)
            ? `${remainder / BigInt(100)}.${String(remainder % BigInt(100)).padStart(2, '0')}`
            : '0',
      },
    ];
  }
  if (s('dividendIncome'))
    next.records.dividends = [
      {
        name: 'Migrated dividends',
        source: 'domestic',
        amount: s('dividendIncome'),
      },
    ];
  if (s('housePropertyType') && d.housePropertyType !== 'none')
    next.records.property = [
      {
        name: 'Migrated property',
        occupancy:
          d.housePropertyType === 'self_occupied' ? 'self-occupied' : 'let-out',
        rent: s('rentalIncome'),
        municipalTax: s('municipalTax'),
        interest: s('homeLoanInterest'),
        share: '100',
      },
    ];
  next.records.deductions = ['80C', '80CCD1B', '80D', '80TTA', '80E', '80G']
    .filter((k) => s('deduction' + k))
    .map((k) => ({ section: k, amount: s('deduction' + k) }));
  if (
    !next.records.deductions.length &&
    s('deductions') &&
    s('deductions') !== '0'
  )
    next.records.deductions = [
      {
        section: 'other',
        amount: s('deductions'),
        details: 'Migrated aggregate — reconcile deduction sections.',
      },
    ];
  if (s('advanceTax') && s('advanceTax') !== '0')
    next.records.credits = [
      {
        type: 'advance',
        amount: s('advanceTax'),
        bsr: s('bsrCode'),
        date: s('challanDate'),
        serial: s('challan'),
      },
    ];
  if (s('accountNumber') || s('bank'))
    next.records.banks = [
      {
        bankName: s('bankName'),
        ifsc: s('ifsc'),
        accountNumber: s('accountNumber') || s('bank'),
        accountType: s('accountType') || 'savings',
        refund: 'yes',
      },
    ];
  return next;
}
export function recommendForm(draft: ItrDraft): {
  form: ItrForm;
  reasons: string[];
} {
  const r = draft.records;
  const has = (id: string) => Boolean(r[id]?.length);
  const e = r.eligibility?.[0] || {};
  const reasons: string[] = [];
  if (r.disclosures?.some((row) => row.type === 'partnership')) {
    return {
      form: 'ITR3',
      reasons: [
        'Partnership firm disclosures require detailed business schedules.',
      ],
    };
  }
  const scheduleLabels: Record<string, string> = {
    foreign: 'Foreign Income',
    foreignDisclosures: 'Foreign Disclosures',
    losses: 'Carried Forward Losses',
    trading: 'Trading / F&O',
    vda: 'VDA',
    deemedGains: 'Deemed Capital Gains',
  };
  const complex = [
    'foreign',
    'foreignDisclosures',
    'losses',
    'trading',
    'vda',
    'deemedGains',
  ].filter(has);
  if (complex.length)
    reasons.push(
      'Additional schedules: ' +
        complex.map((id) => scheduleLabels[id] ?? id).join(', ') +
        '.',
    );
  if (
    r.salary?.some(
      (salary) => salary.has89A === 'yes' || Number(salary.income89A || 0) > 0,
    )
  )
    reasons.push(
      'Foreign retirement-account treatment requires detailed schedules.',
    );
  if (r.gains?.some((gain) => gain.asset === 'unlisted-equity'))
    reasons.push('Unlisted equity requires detailed capital-gains schedules.');
  if (r.residency?.[0]?.status && r.residency?.[0]?.status !== 'resident')
    reasons.push('Residency requires detailed schedules.');
  if (
    [
      'director',
      'unlisted',
      'foreignAssets',
      'deferredEsop',
      'tds194N',
      'specialConditions',
    ].some((k) => e[k] === 'yes')
  )
    reasons.push('Additional personal disclosures apply.');
  if ((r.property?.length || 0) > 2)
    reasons.push('More than two house properties.');
  // Final eligibility is rechecked against computed total income and gain amounts.
  const gains = r.gains || [];
  const gain112A = gains.reduce(
    (sum, g) =>
      sum +
      Number(g.proceeds || 0) -
      Number(g.cost || 0) -
      Number(g.expenses || 0),
    0,
  );
  if (
    gains.some((g) => g.classification !== '112A') ||
    gain112A < 0 ||
    gain112A > 125000
  )
    reasons.push('Capital gains exceed simplified-return eligibility.');
  if (
    r.dividends?.some((d) => d.source === 'foreign') ||
    r.other?.some(
      (o) =>
        ['winnings', 'gaming'].includes(o.type) ||
        (o.type === 'agriculture' && Number(o.amount || 0) > 5000),
    )
  )
    reasons.push('Foreign or special-rate income requires detailed schedules.');
  if (
    has('business') ||
    has('vehicles') ||
    has('trading') ||
    r.vda?.some((v) => v.category === 'business')
  ) {
    if (reasons.length || r.business?.some((b) => b.method === 'regular'))
      return {
        form: 'ITR3',
        reasons: [...reasons, 'Business income requires ITR-3.'],
      };
    return {
      form: 'ITR4',
      reasons: [
        'Presumptive business / profession; final eligibility depends on statutory limits.',
      ],
    };
  }
  return reasons.length
    ? { form: 'ITR2', reasons }
    : {
        form: 'ITR1',
        reasons: [
          'Resident individual with simpler income sources; final eligibility is checked during computation.',
        ],
      };
}
