import { randomUUID } from 'node:crypto';
import type { Entry } from '../../domain/itr-domain';

export type BrokerSourceFormat =
  | 'auto'
  | 'doorstep-template'
  | 'vested'
  | 'indmoney'
  | 'schwab'
  | 'ibkr'
  | 'etrade'
  | 'fidelity'
  | 'zerodha'
  | 'groww'
  | 'upstox'
  | 'cams-cas'
  | '26as';

const FOREIGN_BROKERS = new Set<string>([
  'vested',
  'indmoney',
  'schwab',
  'ibkr',
  'etrade',
  'fidelity',
]);

const DOMESTIC_BROKERS = new Set<string>([
  'zerodha',
  'groww',
  'upstox',
  'cams-cas',
]);

const normHeader = (h: string) =>
  h
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const cleanNum = (val: string | undefined) => {
  if (!val) return '';
  const stripped = val.replace(/[₹$,\s]/g, '').trim();
  return /^-?\d+(?:\.\d+)?$/.test(stripped) ? stripped : '';
};

const pick = (row: Record<string, string>, aliases: string[]): string => {
  for (const alias of aliases) {
    const val = row[normHeader(alias)];
    if (val !== undefined && val.trim() !== '') return val.trim();
  }
  return '';
};

function toRowObjects(rows: string[][]): {
  headers: string[];
  items: Array<Record<string, string>>;
} {
  const [rawHeaders, ...body] = rows;
  const headers = (rawHeaders || []).map(normHeader);
  const items = body
    .filter((r) => r.some((cell) => cell.trim() !== ''))
    .map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = (r[idx] ?? '').trim();
      });
      return obj;
    });
  return { headers, items };
}

export function detectBrokerFormat(
  headers: string[],
  sourceFormat?: string,
): BrokerSourceFormat | null {
  if (
    sourceFormat &&
    sourceFormat !== 'auto' &&
    sourceFormat !== 'doorstep-template'
  ) {
    return sourceFormat as BrokerSourceFormat;
  }
  const joined = headers.join(' | ');
  if (joined.includes('vested') || joined.includes('drivewealth'))
    return 'vested';
  if (joined.includes('indmoney')) return 'indmoney';
  if (joined.includes('schwab') || joined.includes('grant date'))
    return 'schwab';
  if (joined.includes('ibkr') || joined.includes('conid')) return 'ibkr';
  if (joined.includes('etrade') || joined.includes('e trade')) return 'etrade';
  if (joined.includes('fidelity')) return 'fidelity';
  if (
    joined.includes('zerodha') ||
    (joined.includes('isin') &&
      joined.includes('buy value') &&
      joined.includes('sell value'))
  )
    return 'zerodha';
  if (joined.includes('groww')) return 'groww';
  if (joined.includes('upstox')) return 'upstox';
  if (
    joined.includes('cams') ||
    joined.includes('kfintech') ||
    joined.includes('folio')
  )
    return 'cams-cas';
  if (joined.includes('bsr code') && joined.includes('challan')) return '26as';
  return null;
}

export function isForeignBroker(format: string | undefined): boolean {
  return Boolean(format && FOREIGN_BROKERS.has(format));
}

export function isDomesticBroker(format: string | undefined): boolean {
  return Boolean(format && DOMESTIC_BROKERS.has(format));
}

export function parseForeignBrokerRows(
  rows: string[][],
  format: BrokerSourceFormat,
): {
  records: Record<string, Entry[]>;
  warnings: string[];
  parser: string;
} {
  const { items } = toRowObjects(rows);
  const foreign: Entry[] = [];
  const foreignDisclosures: Entry[] = [];
  const warnings: string[] = [];
  let missingInrCount = 0;

  const brokerLabel: Record<string, string> = {
    vested: 'Vested (DriveWealth)',
    indmoney: 'INDmoney (DriveWealth)',
    schwab: 'Charles Schwab',
    ibkr: 'Interactive Brokers',
    etrade: 'E*TRADE',
    fidelity: 'Fidelity',
  };
  const brokerName = brokerLabel[format] || format;

  for (const row of items) {
    const symbol = pick(row, [
      'symbol',
      'ticker',
      'security',
      'security name',
      'asset name',
      'stock',
      'name',
    ]);
    const country = pick(row, ['country', 'jurisdiction']) || 'United States';
    const currency = pick(row, ['currency', 'ccy']) || 'USD';
    const accountRef = pick(row, [
      'account',
      'account number',
      'account id',
      'client id',
    ]);
    const saleDate = pick(row, [
      'sale date',
      'sell date',
      'date sold',
      'close date',
    ]);
    const purchaseDate = pick(row, [
      'purchase date',
      'buy date',
      'acquisition date',
      'acquired',
      'open date',
    ]);
    const vestingDate = pick(row, [
      'vesting date',
      'vest date',
      'exercise date',
    ]);
    const qty = cleanNum(pick(row, ['quantity', 'qty', 'shares', 'units']));
    const proceedsInr = cleanNum(
      pick(row, ['proceeds inr', 'sale value inr', 'sale proceeds inr']),
    );
    const costInr = cleanNum(
      pick(row, ['cost inr', 'cost basis inr', 'acquisition cost inr']),
    );
    const peakInr = cleanNum(
      pick(row, ['peak value inr', 'peak balance inr', 'peak']),
    );
    const closingInr = cleanNum(
      pick(row, ['closing value inr', 'closing balance inr', 'closing']),
    );
    const proceedsRaw =
      proceedsInr ||
      cleanNum(
        pick(row, ['proceeds', 'sale value', 'sell value', 'gross proceeds']),
      );
    const costRaw =
      costInr ||
      cleanNum(
        pick(row, ['cost', 'cost basis', 'buy value', 'purchase value']),
      );
    const peakRaw =
      peakInr ||
      cleanNum(pick(row, ['peak value', 'peak balance', 'max value']));
    const closingRaw =
      closingInr ||
      cleanNum(
        pick(row, [
          'closing value',
          'closing balance',
          'market value',
          'ending value',
        ]),
      );
    const foreignTax = cleanNum(
      pick(row, ['foreign tax', 'withholding tax', 'tax withheld', 'tds']),
    );
    const dividend = cleanNum(
      pick(row, ['dividend', 'income', 'gross dividend', 'interest']),
    );
    const rawType = pick(row, [
      'asset type',
      'type',
      'award type',
    ]).toLowerCase();
    const assetType = rawType.includes('rsu')
      ? 'rsu'
      : rawType.includes('esop')
        ? 'esop'
        : rawType.includes('espp')
          ? 'espp'
          : rawType.includes('fund') || rawType.includes('etf')
            ? 'foreign-fund'
            : 'foreign-stock';

    if (
      !proceedsInr &&
      !costInr &&
      !peakInr &&
      !closingInr &&
      currency !== 'INR'
    ) {
      missingInrCount++;
    }

    // Realized sale / employee share lot -> `foreign`
    if (saleDate || proceedsRaw || vestingDate) {
      foreign.push({
        id: randomUUID(),
        name: symbol || `${brokerName} Equity`,
        country,
        currency,
        assetType,
        broker: brokerName,
        ...(qty ? { quantity: qty } : {}),
        ...(purchaseDate ? { purchaseDate } : {}),
        ...(saleDate ? { saleDate } : {}),
        ...(vestingDate ? { vestingDate } : {}),
        ...(proceedsRaw ? { proceeds: proceedsRaw } : {}),
        ...(costRaw ? { cost: costRaw } : {}),
        ...(foreignTax ? { foreignTax } : {}),
        conversion:
          proceedsInr || costInr
            ? 'SBI TT Buying Rate'
            : `${currency} — verify SBI TT rate`,
      });
    }

    // Schedule FA holding / custodial account -> `foreignDisclosures`
    if (peakRaw || closingRaw || accountRef || (!saleDate && symbol)) {
      foreignDisclosures.push({
        id: randomUUID(),
        type: symbol ? 'equity' : 'account',
        country,
        name: symbol ? `${symbol} (${brokerName})` : brokerName,
        ...(accountRef ? { account: accountRef } : {}),
        ...(purchaseDate ? { acquired: purchaseDate } : {}),
        ...(peakRaw ? { peak: peakRaw } : {}),
        ...(closingRaw ? { closing: closingRaw } : {}),
        ...(dividend ? { income: dividend } : {}),
        ...(foreignTax ? { foreignTax } : {}),
      });
    }
  }

  if (missingInrCount > 0) {
    warnings.push(
      `${missingInrCount} row(s) did not include pre-converted INR columns. Verify and convert foreign currency amounts using the SBI TT Buying Rate before final submission.`,
    );
  }
  warnings.push(
    'Schedule FA requires Calendar Year (Jan 1 – Dec 31, 2025) peak and closing balances, whereas Capital Gains follow Financial Year (Apr 1, 2025 – Mar 31, 2026).',
  );

  const records: Record<string, Entry[]> = {};
  if (foreign.length) records.foreign = foreign;
  if (foreignDisclosures.length)
    records.foreignDisclosures = foreignDisclosures;
  return { records, warnings, parser: `foreign-${format}-v1` };
}

export function parseDomesticBrokerRows(
  rows: string[][],
  format: BrokerSourceFormat,
): {
  records: Record<string, Entry[]>;
  warnings: string[];
  parser: string;
} {
  const { items } = toRowObjects(rows);
  const gains: Entry[] = [];
  const dividends: Entry[] = [];
  const warnings: string[] = [];

  const brokerLabel: Record<string, string> = {
    zerodha: 'Zerodha',
    groww: 'Groww',
    upstox: 'Upstox',
    'cams-cas': 'CAMS / KFintech CAS',
  };
  const brokerName = brokerLabel[format] || format;

  for (const row of items) {
    const name = pick(row, [
      'symbol',
      'security',
      'security name',
      'scheme name',
      'fund name',
      'stock name',
      'scrip',
      'name',
    ]);
    if (!name) continue;
    const isin = pick(row, ['isin']);
    const qty = cleanNum(pick(row, ['quantity', 'qty', 'units']));
    const purchaseDate = pick(row, ['buy date', 'purchase date', 'entry date']);
    const saleDate = pick(row, [
      'sell date',
      'sale date',
      'exit date',
      'redemption date',
    ]);
    const proceeds = cleanNum(
      pick(row, ['sell value', 'sale value', 'proceeds', 'redemption value']),
    );
    const cost = cleanNum(
      pick(row, ['buy value', 'purchase value', 'cost', 'cost of acquisition']),
    );
    const expenses = cleanNum(
      pick(row, ['expenses', 'brokerage', 'charges', 'stt']),
    );
    const divAmt = cleanNum(pick(row, ['dividend', 'dividend amount']));
    const rawTerm = pick(row, [
      'term',
      'gain type',
      'classification',
      'tax classification',
    ]).toLowerCase();
    const isMutualFund =
      format === 'cams-cas' || /fund|mf|liquid|debt|nifty/i.test(name);

    if (divAmt && Number(divAmt) > 0) {
      dividends.push({
        id: randomUUID(),
        name,
        source: 'domestic',
        amount: divAmt,
      });
    }

    if (saleDate || proceeds || cost) {
      const classification =
        rawTerm.includes('112a') ||
        rawTerm.includes('ltcg') ||
        rawTerm.includes('long')
          ? '112A'
          : rawTerm.includes('111a') ||
              rawTerm.includes('stcg') ||
              rawTerm.includes('short')
            ? '111A'
            : rawTerm.includes('112')
              ? '112'
              : '111A';
      gains.push({
        id: randomUUID(),
        asset: isMutualFund ? 'equity-fund' : 'listed-equity',
        investmentType: isMutualFund ? 'mutual-funds' : 'stocks',
        broker: brokerName,
        name,
        sttPaid: 'yes',
        ...(isin ? { isin } : {}),
        ...(qty ? { quantity: qty } : {}),
        purchaseDate: purchaseDate || '2025-04-01',
        saleDate: saleDate || '2026-03-31',
        ...(proceeds ? { proceeds } : {}),
        ...(cost ? { cost } : {}),
        ...(expenses ? { expenses } : {}),
        classification,
      });
    }
  }

  warnings.push(
    `Review ${brokerName} tax classification (111A/112A/112/slab), grandfathering, and transfer expenses against your consolidated broker Tax P&L.`,
  );

  const records: Record<string, Entry[]> = {};
  if (gains.length) records.gains = gains;
  if (dividends.length) records.dividends = dividends;
  return { records, warnings, parser: `broker-${format}-v1` };
}

export function parseFriendlyInterestRows(rows: string[][]): Entry[] | null {
  const { headers, items } = toRowObjects(rows);
  const hasInterestHeader = headers.some(
    (h) =>
      h.includes('interest') ||
      h.includes('accrued') ||
      h.includes('income source'),
  );
  // Minimal bank exports often use the same headers as our CSV template.
  // Auto-detection should normalize FD/RD aliases before previewing them.
  const hasBasicInterestHeaders = ['type', 'name', 'amount'].every((h) =>
    headers.includes(h),
  );
  if ((!hasInterestHeader && !hasBasicInterestHeaders) || !items.length)
    return null;

  const entries: Entry[] = [];
  for (const row of items) {
    const name = pick(row, [
      'name',
      'bank',
      'payer',
      'bank payer source',
      'institution',
    ]);
    const incomeSource =
      pick(row, [
        'income source',
        'income source account',
        'source',
        'account',
      ]) || name;
    const amount = cleanNum(
      pick(row, ['amount', 'interest earned', 'interest', 'gross interest']),
    );
    const accruedInterest = cleanNum(
      pick(row, ['accrued interest', 'accrued']),
    );
    const rate = cleanNum(
      pick(row, ['rate', 'interest rate', 'interest rate %']),
    );
    const tds = cleanNum(pick(row, ['tds', 'tax deducted']));
    const tan = pick(row, ['tan', 'deductor tan']);
    const rawType = pick(row, [
      'type',
      'category',
      'interest category',
    ]).toLowerCase();
    const type = rawType.includes('sav')
      ? 'savings'
      : rawType.includes('dep') ||
          rawType.includes('fd') ||
          rawType.includes('rd')
        ? 'deposit'
        : rawType.includes('p2p')
          ? 'p2p'
          : rawType.includes('bond')
            ? 'bond'
            : rawType.includes('pf') || rawType.includes('provident')
              ? 'provident-fund'
              : rawType.includes('refund')
                ? 'refund'
                : 'other';

    if (name || amount || accruedInterest) {
      entries.push({
        id: randomUUID(),
        type,
        name: name || incomeSource || 'Interest Income',
        ...(incomeSource ? { incomeSource } : {}),
        ...(amount ? { amount } : {}),
        ...(accruedInterest ? { accruedInterest } : {}),
        ...(rate ? { rate } : {}),
        ...(tds ? { tds } : {}),
        ...(tan ? { tan } : {}),
      });
    }
  }
  return entries;
}

export function parse26AsRows(rows: string[][]): {
  records: Record<string, Entry[]>;
  warnings: string[];
  parser: string;
} {
  const { items } = toRowObjects(rows);
  const credits: Entry[] = [];
  for (const row of items) {
    const amount = cleanNum(
      pick(row, ['amount', 'tax deposited', 'tds', 'tcs', 'amount paid']),
    );
    if (!amount) continue;
    const bsr = pick(row, ['bsr', 'bsr code']);
    const serial = pick(row, ['serial', 'challan', 'challan serial']);
    const date = pick(row, ['date', 'deposit date']);
    const tan = pick(row, ['tan', 'deductor tan']);
    const name = pick(row, ['name', 'deductor', 'deductor name']);
    const rawType = pick(row, ['type', 'section']).toLowerCase();
    const type =
      bsr || serial
        ? date && date < '2026-04-01'
          ? 'advance'
          : 'self-assessment'
        : rawType.includes('tcs')
          ? 'tcs'
          : 'tds';
    credits.push({
      id: randomUUID(),
      type,
      ...(name ? { name } : {}),
      ...(tan ? { tan } : {}),
      amount,
      ...(bsr ? { bsr } : {}),
      ...(serial ? { serial } : {}),
      ...(date ? { date } : {}),
    });
  }
  return {
    records: credits.length ? { credits } : {},
    warnings: credits.length
      ? [
          'Verify 26AS tax credits against your salary/interest TDS to avoid claiming duplicate credits.',
        ]
      : [],
    parser: '26as-v1',
  };
}
