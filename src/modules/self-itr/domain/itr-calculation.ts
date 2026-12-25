import Decimal from 'decimal.js';
import {
  recommendForm,
  declaredBusinessProfit,
  otherSalaryExemption,
  type Entry,
  type ItrDraft,
  type ItrForm,
  type Issue,
} from './itr-domain';
import { validateDraft } from './itr-validation';

export const RULES_VERSION = 'AY2026-27.review-2';
const D = (n: Decimal.Value = 0) => new Decimal(n || 0);
const min = (...values: Decimal.Value[]) => Decimal.min(...values);
const max = (...values: Decimal.Value[]) => Decimal.max(...values);
const total = (rows: Entry[] = [], key = 'amount') =>
  rows.reduce((s, r) => s.plus(D(r[key])), D());
const out = (n: Decimal) =>
  n.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const round10 = (n: Decimal) =>
  n.div(10).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).mul(10);
const positive = (n: Decimal) => max(0, n);

/** Section 55(2)(ac) uses total FMV, limited to consideration, for pre-February 2018 section 112A assets. */
export function capitalGainAmounts(entry: Entry) {
  const proceeds = D(entry.proceeds);
  const actualCost = D(entry.cost);
  const grandfathered =
    entry.classification === '112A' &&
    Boolean(entry.purchaseDate) &&
    entry.purchaseDate < '2018-02-01';
  const fairMarketValue = grandfathered ? D(entry.historicalValue) : D();
  const cost =
    grandfathered && entry.historicalValue
      ? max(actualCost, min(fairMarketValue, proceeds))
      : actualCost;
  const improvement = D(entry.improvement);
  const expenses = D(entry.expenses);
  return {
    proceeds,
    actualCost,
    fairMarketValue,
    cost,
    improvement,
    expenses,
    gain: proceeds.minus(cost).minus(improvement).minus(expenses),
  };
}

export function capitalLossPosition(draft: ItrDraft) {
  const groups = {
    normal: D(),
    section111A: D(),
    section112: D(),
    section112A: D(),
  };
  const entries = [
    ...(draft.records.gains || []),
    ...(draft.records.deemedGains || []).map((row) => ({
      classification: row.classification,
      proceeds: row.amount,
    })),
  ];
  for (const row of entries) {
    const key =
      row.classification === '111A'
        ? 'section111A'
        : row.classification === '112'
          ? 'section112'
          : row.classification === '112A'
            ? 'section112A'
            : 'normal';
    groups[key] = groups[key].plus(capitalGainAmounts(row).gain);
  }
  const before = { ...groups };
  let shortLoss = positive(groups.normal.negated()).plus(
    positive(groups.section111A.negated()),
  );
  let longLoss = positive(groups.section112.negated()).plus(
    positive(groups.section112A.negated()),
  );
  for (const key of Object.keys(groups) as Array<keyof typeof groups>)
    groups[key] = positive(groups[key]);
  const apply = (amount: Decimal, keys: Array<keyof typeof groups>) => {
    let remaining = amount;
    for (const key of keys) {
      const used = min(remaining, groups[key]);
      groups[key] = groups[key].minus(used);
      remaining = remaining.minus(used);
    }
    return remaining;
  };
  // Long-term losses remain confined to long-term gains. Short-term losses may offset either category.
  const longKeys: Array<keyof typeof groups> = ['section112', 'section112A'];
  const allKeys: Array<keyof typeof groups> = [
    'normal',
    'section111A',
    ...longKeys,
  ];
  longLoss = apply(longLoss, longKeys);
  shortLoss = apply(shortLoss, allKeys);
  const afterCurrentYear = { ...groups };
  const orderedLosses = (draft.records.losses || [])
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        Number(b.row.head === 'long-term-capital') -
          Number(a.row.head === 'long-term-capital') ||
        (a.row.year || '').localeCompare(b.row.year || ''),
    );
  const broughtForward = orderedLosses
    .map(({ row, index }) => {
      if (!['short-term-capital', 'long-term-capital'].includes(row.head))
        return null;
      const year = /^(?:AY\s*)?(\d{4})-(\d{2})$/.exec(row.year || '');
      const eligible = Boolean(
        year &&
        Number(year[2]) === (Number(year[1]) + 1) % 100 &&
        Number(year[1]) >= 2018 &&
        Number(year[1]) <= 2025 &&
        row.returnDate &&
        row.returnDueDate &&
        row.returnDate <= row.returnDueDate,
      );
      const amount = /^\d+(\.\d{1,2})?$/.test(row.amount || '')
        ? D(row.amount)
        : D();
      const requested =
        row.used === undefined || row.used === ''
          ? amount
          : /^\d+(\.\d{1,2})?$/.test(row.used)
            ? min(amount, D(row.used))
            : D();
      const remaining = eligible
        ? apply(
            requested,
            row.head === 'long-term-capital' ? longKeys : allKeys,
          )
        : requested;
      const used = requested.minus(remaining);
      return {
        index,
        head: row.head,
        year: row.year,
        eligible,
        amount,
        used,
        remaining: amount.minus(used),
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
  return {
    before,
    afterCurrentYear,
    groups,
    shortLoss,
    longLoss,
    broughtForward,
  };
}
export interface RegimeResult {
  regime: 'new' | 'old';
  heads: Record<string, string>;
  grossTotalIncome: string;
  deductionClaims: Array<{
    section: string;
    claimed: string;
    eligible: string;
  }>;
  deductions: string;
  taxableIncome: string;
  normalIncome: string;
  specialIncome: string;
  slabTax: string;
  specialTax: string;
  rebate: string;
  marginalRelief: string;
  surcharge: string;
  cess: string;
  totalTax: string;
  credits: string;
  netPayable: string;
  refund: string;
}
export interface ItrComputation {
  rulesVersion: string;
  draftVersion: number;
  form: ItrForm;
  formReasons: string[];
  selected: RegimeResult;
  comparison: { new: RegimeResult; old: RegimeResult };
  issues: Issue[];
  calculationStatus: 'calculated' | 'accountant_review_required';
  filingEnabled: false;
  computationId?: string;
}
function slab(
  income: Decimal,
  regime: 'new' | 'old',
  age: number,
  resident: boolean,
): Decimal {
  const bands: Array<[number, string]> =
    regime === 'new'
      ? [
          [400000, '0'],
          [800000, '.05'],
          [1200000, '.10'],
          [1600000, '.15'],
          [2000000, '.20'],
          [2400000, '.25'],
          [Number.MAX_SAFE_INTEGER, '.30'],
        ]
      : [
          [
            resident && age >= 80
              ? 500000
              : resident && age >= 60
                ? 300000
                : 250000,
            '0',
          ],
          [500000, '.05'],
          [1000000, '.20'],
          [Number.MAX_SAFE_INTEGER, '.30'],
        ];
  let lower = D();
  let tax = D();
  for (const [upper, rate] of bands) {
    tax = tax.plus(positive(min(income, upper).minus(lower)).mul(rate));
    lower = D(upper);
  }
  return tax;
}
export function hraExemption(row: Entry): string {
  const salary = D(row.basic).plus(D(row.da)).plus(D(row.commission));
  return out(
    positive(
      min(
        D(row.received),
        D(row.rent).minus(salary.mul('.10')),
        salary.mul(row.metro === 'yes' ? '.50' : '.40'),
      ),
    ),
  );
}
export function calculateReturn(
  draft: ItrDraft,
  version: number,
): ItrComputation {
  const issues = validateDraft(draft, true).filter(
    (i) => i.fieldPath !== 'setup.declaration',
  );
  const warn = (fieldPath: string, message: string) =>
    issues.push({ fieldPath, severity: 'warning', message });
  const r = draft.records;
  const resident = r.residency?.[0]?.status === 'resident';
  const dob = r.personal?.[0]?.dob;
  const age = dob
    ? 2026 - Number(dob.slice(0, 4)) - (dob.slice(5) > '03-31' ? 1 : 0)
    : 0;
  const recommendation = recommendForm(draft);
  let form = recommendation.form;
  // These records require schedule-specific reconciliation rather than guessing an amount.
  for (const id of ['foreign', 'foreignDisclosures', 'disclosures'])
    if (r[id]?.length)
      warn(
        `records.${id}`,
        'Detailed schedule reconciliation is required by your accountant; the displayed calculation excludes unresolved adjustments from this section.',
      );
  if (
    r.losses?.some(
      (row) => !['short-term-capital', 'long-term-capital'].includes(row.head),
    )
  )
    warn(
      'records.losses',
      'Non-capital brought-forward losses and unabsorbed depreciation require detailed schedule reconciliation; these adjustments are excluded.',
    );
  if (Object.keys(draft.official).length)
    warn(
      'official',
      'Official schedules are retained for review. Reconcile their amounts with the guided income records before relying on this calculation.',
    );
  if (['nonresident', 'rnor'].includes(r.residency?.[0]?.status ?? ''))
    warn(
      'records.residency',
      'Nonresident / RNOR exemptions, treaty and foreign-source treatment require accountant review.',
    );
  if (draft.setup.filingType !== 'original')
    warn(
      'setup.filingType',
      'Revised/belated filing interest and fee reconciliation is required.',
    );
  for (const row of r.business || []) {
    if (row.method === 'regular')
      warn(
        'records.business',
        'Regular-books tax adjustments, audit schedules and depreciation require accountant reconciliation.',
      );
    if (draft.setup.regime === 'old' && row.oldRegimeEligible !== 'yes')
      issues.push({
        fieldPath: 'records.business',
        severity: 'error',
        message:
          'Confirm the applicable old-regime election and Form 10-IEA particulars.',
      });
    if (row.method === '44AD') {
      const revenue = D(row.cash).plus(D(row.digital)).plus(D(row.other));
      const cashWithin5 = D(row.cash).lte(revenue.mul('.05'));
      if (revenue.gt(cashWithin5 ? 30000000 : 20000000)) {
        form = 'ITR3';
        issues.push({
          fieldPath: 'records.business',
          severity: 'error',
          message:
            'Section 44AD turnover limit exceeded; use regular books and applicable schedules.',
        });
      }
    }
    if (row.method === '44ADA') {
      const revenue = D(row.cash).plus(D(row.digital)).plus(D(row.other));
      if (revenue.gt(D(row.cash).lte(revenue.mul('.05')) ? 7500000 : 5000000)) {
        form = 'ITR3';
        issues.push({
          fieldPath: 'records.business',
          severity: 'error',
          message: 'Section 44ADA receipts limit exceeded.',
        });
      }
    }
  }
  if ((r.salary || []).some((s) => D(s.relief89).gt(0)))
    warn(
      'records.salary',
      'Relief under section 89 requires Form 10E reconciliation.',
    );
  r.salary?.forEach((salary, index) => {
    if (salary.has89A === 'yes' || D(salary.income89A).gt(0))
      warn(
        `records.salary.${index}.income89A`,
        'Section 89A income and relief require retirement-account and Form 10EE reconciliation. The entered section 89A amount is retained for review; no automatic reduction is applied to salary.',
      );
  });
  if (r.deemedGains?.length)
    warn(
      'records.deemedGains',
      'Declared deemed capital gains are included by the chosen tax classification. Your accountant must verify the deeming provision, original exemption and assessment year.',
    );
  if ((r.salary || []).some((s) => D(s.entertainment).gt(0)))
    warn(
      'records.salary',
      'Entertainment allowance eligibility and the section 16(ii) limit require reconciliation; it is excluded from this calculation.',
    );
  if ((r.property || []).some((p) => D(p.interest).gt(0)))
    warn(
      'records.property',
      'Confirm loan purpose, completion conditions and interest eligibility; reconcile any remaining house-property loss.',
    );
  for (const g of r.gains || [])
    if (
      (D(g.historicalValue).gt(0) && g.classification !== '112A') ||
      D(g.stampValue).gt(0) ||
      D(g.exemption).gt(0) ||
      g.classification === '112'
    )
      warn(
        'records.gains',
        'Grandfathering, property valuation, section 112 cost/indexation comparison or exemption claims require accountant reconciliation.',
      );
  const warnings = new Set<string>();
  const capital = capitalLossPosition(draft);
  for (const loss of capital.broughtForward) {
    const requested = r.losses?.[loss.index]?.used;
    if (
      loss.eligible &&
      requested &&
      /^\d+(\.\d{1,2})?$/.test(requested) &&
      D(requested).gt(loss.used)
    )
      issues.push({
        fieldPath: `records.losses.${loss.index}.used`,
        severity: 'error',
        message:
          'Set-off claimed exceeds the eligible capital gains available for this loss.',
      });
  }
  const compute = (regime: 'new' | 'old'): RegimeResult => {
    const grossSalary = total(r.salary, 'gross')
      .plus(total(r.salary, 'perquisites'))
      .plus(total(r.salary, 'profitsInLieu'));
    const exemptSalary =
      regime === 'old'
        ? total(r.salary, 'hraExemption')
            .plus(total(r.salary, 'ltaExemption'))
            .plus(
              (r.salary || []).reduce(
                (sum, salary) =>
                  sum.plus(otherSalaryExemption(salary, r.salaryExemptions)),
                D(),
              ),
            )
        : D();
    const salary = positive(
      grossSalary
        .minus(exemptSalary)
        .minus(
          min(
            positive(grossSalary.minus(exemptSalary)),
            regime === 'new' ? 75000 : 50000,
          ),
        )
        .minus(regime === 'old' ? total(r.salary, 'professionalTax') : 0),
    );
    let property = D();
    let selfInterest = D();
    for (const p of r.property || []) {
      const share = D(p.share || '100').div(100);
      if (p.occupancy === 'self-occupied') {
        if (regime === 'old')
          selfInterest = selfInterest.plus(D(p.interest).mul(share));
      } else
        property = property.plus(
          positive(D(p.rent).minus(D(p.municipalTax)))
            .mul('.7')
            .minus(D(p.interest))
            .mul(share)
            .plus(D(p.arrears).mul('.7').mul(share)),
        );
    }
    property =
      regime === 'new'
        ? positive(property)
        : max(-200000, property.minus(min(selfInterest, 200000)));
    const interest = (r.interest || []).reduce(
      (s, row) =>
        s.plus(D(row.amount).gt(0) ? D(row.amount) : D(row.accruedInterest)),
      D(),
    );
    const dividends = total(r.dividends);
    let business = D();
    for (const b of r.business || []) {
      const receipts = D(b.cash).plus(D(b.digital)).plus(D(b.other));
      if (b.method === '44AD')
        business = business.plus(
          max(
            D(declaredBusinessProfit(b)),
            D(b.cash).plus(D(b.other)).mul('.08').plus(D(b.digital).mul('.06')),
          ),
        );
      else if (b.method === '44ADA')
        business = business.plus(
          max(D(declaredBusinessProfit(b)), receipts.mul('.5')),
        );
      else
        business = business.plus(
          D(declaredBusinessProfit(b))
            .plus(D(b.adjustments))
            .minus(D(b.depreciation)),
        );
    }
    for (const v of r.vehicles || [])
      business = business.plus(
        max(
          D(v.profit),
          D(v.months).mul(
            v.type === 'heavy' ? D(v.tonnage).mul(1000) : D(7500),
          ),
        ),
      );
    const trading = (r.trading || []).reduce(
      (sum, t) => sum.plus(positive(D(t.profit).minus(D(t.expenses)))),
      D(),
    );
    if (
      business.isNegative() ||
      (r.trading || []).some((t) =>
        D(t.profit).minus(D(t.expenses)).isNegative(),
      )
    )
      warnings.add(
        'Business/trading loss set-off requires detailed schedule reconciliation.',
      );
    business = positive(business);
    let other = D();
    let winnings = D();
    let agriculture = D();
    for (const o of r.other || []) {
      const value = D(o.amount);
      if (['winnings', 'gaming'].includes(o.type))
        winnings = winnings.plus(value);
      else if (o.type === 'family-pension')
        other = other.plus(
          value.minus(min(value.div(3), regime === 'new' ? 25000 : 15000)),
        );
      else if (o.type === 'agriculture') agriculture = agriculture.plus(value);
      else if (o.type !== 'exempt') other = other.plus(value);
    }
    if (agriculture.gt(5000)) {
      warnings.add(
        'Agricultural income aggregation requires accountant reconciliation.',
      );
      if (form === 'ITR1') form = 'ITR2';
      if (form === 'ITR4') form = 'ITR3';
    }
    const cg111 = capital.groups.section111A;
    const cg112A = capital.groups.section112A;
    const cg112 = capital.groups.section112;
    const cgNormal = capital.groups.normal;
    if (capital.shortLoss.gt(0) || capital.longLoss.gt(0))
      warnings.add(
        'Unabsorbed current-year capital losses are retained for carry-forward schedule review.',
      );
    const vda = (r.vda || []).reduce(
      (s, v) => s.plus(positive(D(v.proceeds).minus(D(v.cost)))),
      D(),
    );
    const ordinaryBefore = positive(
      salary
        .plus(property)
        .plus(interest)
        .plus(dividends)
        .plus(business)
        .plus(trading)
        .plus(other)
        .plus(positive(cgNormal)),
    );
    const grossTotal = ordinaryBefore
      .plus(positive(cg111))
      .plus(positive(cg112A))
      .plus(positive(cg112))
      .plus(vda)
      .plus(winnings);
    const deductionClaims: RegimeResult['deductionClaims'] = [];
    let deductions = D();
    let shared80C = D();
    const healthUsed: Record<string, Decimal> = {};
    let preventiveUsed = D();
    const usedBySection: Record<string, Decimal> = {};
    for (const claim of r.deductions || []) {
      const amount = D(claim.amount);
      let eligible = D();
      if (regime === 'old' || claim.section === '80CCD2') {
        const already = usedBySection[claim.section] || D();
        if (['80C', '80CCC', '80CCD1'].includes(claim.section)) {
          eligible = min(amount, positive(D(150000).minus(shared80C)));
          if (claim.section === '80CCD1') {
            if (claim.eligibilityConfirmed !== 'yes' || !claim.salaryBase) {
              eligible = D();
              warnings.add(
                'Provide the NPS salary/income base and eligibility confirmation for section 80CCD(1).',
              );
            } else
              eligible = min(
                eligible,
                D(claim.salaryBase).mul(
                  claim.pensionCategory === 'self-employed' ? '.20' : '.10',
                ),
              );
          }
          shared80C = shared80C.plus(eligible);
        } else if (claim.section === '80CCD1B')
          eligible = min(amount, positive(D(50000).minus(already)));
        else if (claim.section === '80CCD2') {
          if (
            claim.eligibilityConfirmed === 'yes' &&
            claim.salaryBase &&
            claim.pensionCategory &&
            claim.pensionCategory !== 'self-employed'
          )
            eligible = min(
              amount,
              D(claim.salaryBase).mul(
                regime === 'new' ||
                  claim.pensionCategory === 'government-employee'
                  ? '.14'
                  : '.10',
              ),
            );
          else
            warnings.add(
              'Provide the employer NPS salary base, category and eligibility confirmation for section 80CCD(2).',
            );
        } else if (claim.section === '80D') {
          if (
            claim.eligibilityConfirmed === 'yes' &&
            claim.beneficiary &&
            claim.expenseType &&
            claim.age &&
            claim.mode
          ) {
            const bucket = claim.beneficiary;
            const senior = (r.deductions || []).some(
              (c) =>
                c.section === '80D' &&
                c.beneficiary === bucket &&
                Number(c.age || 0) >= 60,
            );
            const cap = senior ? 50000 : 25000;
            const used = healthUsed[bucket] || D();
            if (claim.expenseType === 'preventive') {
              eligible = min(
                amount,
                positive(D(5000).minus(preventiveUsed)),
                positive(D(cap).minus(used)),
              );
              preventiveUsed = preventiveUsed.plus(eligible);
            } else if (
              claim.mode !== 'cash' &&
              (claim.expenseType === 'premium' ||
                (claim.expenseType === 'uninsured-senior-medical' &&
                  Number(claim.age) >= 60))
            )
              eligible = min(amount, positive(D(cap).minus(used)));
            healthUsed[bucket] = used.plus(eligible);
          } else
            warnings.add(
              'Complete covered persons, health expense type, age, payment mode and eligibility confirmation for section 80D.',
            );
        } else if (['80DD', '80U'].includes(claim.section)) {
          if (
            resident &&
            claim.eligibilityConfirmed === 'yes' &&
            claim.disability &&
            claim.receipt
          )
            eligible = min(
              amount,
              positive(
                D(
                  claim.disability === 'severe-disability' ? 125000 : 75000,
                ).minus(already),
              ),
            );
          else
            warnings.add(
              `Provide residency, disability category and certificate particulars for ${claim.section}.`,
            );
        } else if (claim.section === '80E') {
          const firstYear = Number(claim.firstRepaymentYear);
          if (
            claim.eligibilityConfirmed === 'yes' &&
            firstYear >= 2018 &&
            firstYear <= 2025 &&
            Number.isInteger(firstYear)
          )
            eligible = amount;
          else
            warnings.add(
              'Confirm education-loan eligibility and an initial repayment year within the eight-year deduction window.',
            );
        } else if (claim.section === '80TTA' && age < 60)
          eligible = min(
            amount,
            positive(
              min(
                10000,
                total((r.interest || []).filter((i) => i.type === 'savings')),
              ).minus(already),
            ),
          );
        else if (claim.section === '80TTB' && resident && age >= 60)
          eligible = min(
            amount,
            positive(
              min(
                50000,
                total(
                  (r.interest || []).filter((i) =>
                    ['savings', 'deposit'].includes(i.type),
                  ),
                ),
              ).minus(already),
            ),
          );
        else if (
          [
            '80E',
            '80CCD2',
            '80D',
            '80DD',
            '80DDB',
            '80U',
            '80EE',
            '80EEA',
            '80EEB',
            '80G',
            '80GGA',
            '80GGC',
            'other',
          ].includes(claim.section)
        ) {
          warnings.add(
            `Deduction ${claim.section} requires supporting eligibility/limit reconciliation; it is not included in the provisional calculation.`,
          );
        }
      }
      usedBySection[claim.section] = (usedBySection[claim.section] || D()).plus(
        eligible,
      );
      deductions = deductions.plus(eligible);
      deductionClaims.push({
        section: claim.section,
        claimed: out(amount),
        eligible: out(eligible),
      });
    }
    deductions = min(deductions, ordinaryBefore);
    const ordinary = positive(ordinaryBefore.minus(deductions));
    const taxableIncome = round10(positive(grossTotal.minus(deductions)));
    const normalIncome = positive(
      taxableIncome
        .minus(positive(cg111))
        .minus(positive(cg112A))
        .minus(positive(cg112))
        .minus(vda)
        .minus(winnings),
    );
    let normalTax = slab(normalIncome, regime, age, resident);
    const basic =
      regime === 'new'
        ? 400000
        : resident && age >= 80
          ? 500000
          : resident && age >= 60
            ? 300000
            : 250000;
    let unusedBasic = resident ? positive(D(basic).minus(normalIncome)) : D();
    const capitalTaxable = (value: Decimal) => {
      const used = min(positive(value), unusedBasic);
      unusedBasic = unusedBasic.minus(used);
      return positive(value.minus(used));
    };
    const tax111 = capitalTaxable(positive(cg111)).mul('.20');
    const tax112 = capitalTaxable(positive(cg112)).mul('.125');
    const tax112A = positive(
      capitalTaxable(positive(cg112A)).minus(125000),
    ).mul('.125');
    let specialTax = tax111
      .plus(tax112)
      .plus(tax112A)
      .plus(vda.mul('.30'))
      .plus(winnings.mul('.30'));
    let rebate = D();
    let marginal = D();
    if (resident && regime === 'new') {
      if (taxableIncome.lte(1200000)) rebate = min(normalTax, 60000);
      else {
        marginal = min(
          normalTax,
          positive(
            normalTax.plus(specialTax).minus(taxableIncome.minus(1200000)),
          ),
        );
      }
    } else if (resident && regime === 'old' && taxableIncome.lte(500000))
      rebate = min(12500, normalTax.plus(tax111).plus(tax112));
    if (regime === 'old' && rebate.gt(normalTax))
      specialTax = positive(specialTax.minus(rebate.minus(normalTax)));
    normalTax = positive(normalTax.minus(rebate).minus(marginal));
    const baseTax = normalTax.plus(specialTax);
    let surcharge = D();
    let surchargeMarginal = D();
    if (taxableIncome.gt(5000000)) {
      const rate =
        taxableIncome.gt(50000000) && regime === 'old'
          ? '.37'
          : taxableIncome.gt(20000000)
            ? '.25'
            : taxableIncome.gt(10000000)
              ? '.15'
              : '.10';
      const rawSurcharge = baseTax.mul(rate);
      const threshold =
        taxableIncome.gt(50000000) && regime === 'old'
          ? 50000000
          : taxableIncome.gt(20000000)
            ? 20000000
            : taxableIncome.gt(10000000)
              ? 10000000
              : 5000000;
      const prevRate =
        threshold === 50000000
          ? '.25'
          : threshold === 20000000
            ? '.15'
            : threshold === 10000000
              ? '.10'
              : '0';
      const specialAtThreshold = tax111
        .plus(tax112)
        .plus(tax112A)
        .plus(vda.mul('.30'))
        .plus(winnings.mul('.30'));
      const normalAtThreshold = slab(
        positive(
          D(threshold)
            .minus(positive(cg111))
            .minus(positive(cg112A))
            .minus(positive(cg112))
            .minus(vda)
            .minus(winnings),
        ),
        regime,
        age,
        resident,
      );
      const taxAtThreshold = normalAtThreshold.plus(specialAtThreshold);
      const cap = taxAtThreshold
        .mul(D(1).plus(prevRate))
        .plus(taxableIncome.minus(threshold));
      const totalWithRaw = baseTax.plus(rawSurcharge);
      if (totalWithRaw.gt(cap)) {
        surchargeMarginal = totalWithRaw.minus(cap);
        surcharge = positive(rawSurcharge.minus(surchargeMarginal));
      } else {
        surcharge = rawSurcharge;
      }
      marginal = marginal.plus(surchargeMarginal);
      if (regime === draft.setup.regime) {
        if (form === 'ITR1') form = 'ITR2';
        if (form === 'ITR4') form = 'ITR3';
      }
    }
    const cess = baseTax.plus(surcharge).mul('.04');
    const liability = baseTax.plus(surcharge).plus(cess);
    const credits = ['salary', 'interest', 'dividends', 'vda', 'other']
      .reduce((s, id) => s.plus(total(r[id], 'tds')), D())
      .plus(total(r.credits));
    const delta = round10(liability.minus(credits));
    if (delta.gt(0))
      warnings.add(
        'Interest under sections 234A/B/C and late-filing fees must be reconciled using actual filing dates and instalment history; they are excluded here.',
      );
    return {
      regime,
      heads: {
        salary: out(salary),
        houseProperty: out(property),
        interest: out(interest),
        dividends: out(dividends),
        business: out(business),
        trading: out(trading),
        other: out(other),
        capitalGains: out(
          positive(cg111)
            .plus(positive(cg112A))
            .plus(positive(cg112))
            .plus(positive(cgNormal)),
        ),
        vda: out(vda),
        winnings: out(winnings),
      },
      grossTotalIncome: out(grossTotal),
      deductionClaims,
      deductions: out(deductions),
      taxableIncome: out(taxableIncome),
      normalIncome: out(ordinary),
      specialIncome: out(
        positive(cg111)
          .plus(positive(cg112A))
          .plus(positive(cg112))
          .plus(vda)
          .plus(winnings),
      ),
      slabTax: out(normalTax),
      specialTax: out(specialTax),
      rebate: out(rebate),
      marginalRelief: out(marginal),
      surcharge: out(surcharge),
      cess: out(cess),
      totalTax: out(liability),
      credits: out(credits),
      netPayable: out(positive(delta)),
      refund: out(positive(delta.negated())),
    };
  };
  const comparison = { new: compute('new'), old: compute('old') };
  for (const message of warnings) warn('summary', message);
  return {
    rulesVersion: RULES_VERSION,
    draftVersion: version,
    form,
    formReasons: recommendation.reasons,
    selected: comparison[draft.setup.regime],
    comparison,
    issues,
    calculationStatus: issues.length
      ? 'accountant_review_required'
      : 'calculated',
    filingEnabled: false,
  };
}
