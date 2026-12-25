import { randomUUID } from 'node:crypto';
import type { Entry, JsonValue } from './itr-domain';

type ObjectValue = Record<string, JsonValue>;

const object = (v: JsonValue | undefined): ObjectValue =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : {};

const string = (v: JsonValue | undefined) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';

const array = (v: JsonValue | undefined): ObjectValue[] =>
  Array.isArray(v) ? v.map(object) : [];

const clean = (entry: Entry) =>
  Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== ''));

/** Never infer employer-wise income from a computed aggregate. */
export function guidedPrefill(root: ObjectValue): Record<string, Entry[]> {
  const result: Record<string, Entry[]> = {};
  const personal = object(
    root.PersonalInfo || object(root.PartA_GEN1).PersonalInfo,
  );
  const name = object(personal.AssesseeName);
  const address = object(personal.Address);

  if (Object.keys(name).length)
    result.personal = [
      clean({
        firstName: string(name.FirstName),
        middleName: string(name.MiddleName),
        lastName: string(name.SurNameOrOrgName),
        dob: string(personal.DOB),
      }),
    ];
  result.contact = [
    clean({
      pan: string(personal.PAN),
      aadhaar: string(personal.AadhaarCardNo),
      email: string(address.EmailAddress),
      mobile: string(address.MobileNo),
      alternateEmail: string(address.EmailAddressSec),
      alternateMobile: string(address.MobileNoSec),
    }),
  ];
  if (Object.keys(address).length)
    result.address = [
      clean({
        flat: string(address.ResidenceNo),
        street: string(address.RoadOrStreet),
        locality: string(address.LocalityOrArea),
        city: string(address.CityOrTownOrDistrict),
        state: string(address.StateCode),
        country: string(address.CountryCode),
        pin: string(address.PinCode || address.ZipCode),
      }),
    ];

  const withholding = array(
    object(root.TDSonSalaries || root.ScheduleTDS1).TDSonSalary,
  );
  const salaries = array(object(root.ScheduleS).Salaries);
  if (salaries.length)
    result.salary = salaries.map((row) => {
      const detail = object(row.Salarys);
      const tax = withholding.find(
        (t) =>
          object(t.EmployerOrDeductorOrCollectDetl).TAN === row.TANofEmployer,
      );
      return clean({
        id: randomUUID(),
        name: string(row.NameOfEmployer),
        tan: string(row.TANofEmployer),
        gross: string(detail.Salary),
        perquisites: string(detail.PerquisitesValue),
        profitsInLieu: string(detail.ProfitsInSalary),
        tds: string(tax?.TotalTDSSal),
      });
    });
  const simple = object(root.ITR1_IncomeDeductions);
  if (
    !salaries.length &&
    withholding.length === 1 &&
    simple.Salary !== undefined
  ) {
    const employer = object(withholding[0].EmployerOrDeductorOrCollectDetl);
    result.salary = [
      clean({
        id: randomUUID(),
        name: string(employer.EmployerOrDeductorOrCollecterName),
        tan: string(employer.TAN),
        gross: string(simple.Salary),
        perquisites: string(simple.PerquisitesValue),
        profitsInLieu: string(simple.ProfitsInSalary),
        professionalTax: string(simple.ProfessionalTaxUs16iii),
        tds: string(withholding[0].TotalTDSSal),
      }),
    ];
  }

  // Interest & Dividends from ScheduleOS / ITR1_IncomeDeductions
  const interestRows: Entry[] = [];
  const dividendRows: Entry[] = [];
  const scheduleOs = object(root.ScheduleOS);
  const osDetail = object(scheduleOs.IncOthThanOwnRaceHorse);

  const addInterest = (
    type: string,
    sourceName: string,
    amt: JsonValue | undefined,
  ) => {
    const num = string(amt);
    if (num && Number(num) > 0) {
      interestRows.push(
        clean({
          id: randomUUID(),
          type,
          name: sourceName,
          incomeSource: sourceName,
          amount: num,
        }),
      );
    }
  };

  addInterest(
    'savings',
    'Savings bank interest (ITD Prefill)',
    osDetail.IntrstFrmSavngBank || simple.IntrstFrmSavngBank,
  );
  addInterest(
    'deposit',
    'Term deposit / FD interest (ITD Prefill)',
    osDetail.IntrstFrmTermDeposit || simple.IntrstFrmTermDeposit,
  );
  addInterest(
    'refund',
    'Income tax refund interest (ITD Prefill)',
    osDetail.IntrstFrmIncmTaxRfnd || simple.IntrstFrmIncmTaxRfnd,
  );
  addInterest(
    'other',
    'Other interest (ITD Prefill)',
    osDetail.OthSrcOthThanOwnRaceHorse || osDetail.IntrstFrmOthers,
  );

  for (const item of array(object(simple.OthersInc).OthersIncDtlsOthSrc)) {
    const nature = string(item.OthSrcNatureDesc);
    const amt = string(item.OthSrcOthAmount);
    if (!amt || Number(amt) <= 0) continue;
    if (/div/i.test(nature)) {
      dividendRows.push(
        clean({
          id: randomUUID(),
          name: nature || 'Dividend (ITD Prefill)',
          source: 'domestic',
          amount: amt,
        }),
      );
    } else {
      const type = /sav/i.test(nature)
        ? 'savings'
        : /fd|term|deposit/i.test(nature)
          ? 'deposit'
          : /refund/i.test(nature)
            ? 'refund'
            : 'other';
      interestRows.push(
        clean({
          id: randomUUID(),
          type,
          name: nature || 'Interest (ITD Prefill)',
          incomeSource: nature,
          amount: amt,
        }),
      );
    }
  }

  const osDiv = string(osDetail.Dividend);
  if (osDiv && Number(osDiv) > 0) {
    dividendRows.push(
      clean({
        id: randomUUID(),
        name: 'Dividend income (ITD Prefill)',
        source: 'domestic',
        amount: osDiv,
      }),
    );
  }
  if (interestRows.length) result.interest = interestRows;
  if (dividendRows.length) result.dividends = dividendRows;

  // House Property from ScheduleHP
  const properties = array(object(root.ScheduleHP).PropertyDetails);
  if (properties.length) {
    result.property = properties.map((p, idx) => {
      const addr = object(p.AddressDetailWithState);
      const rent = object(p.Rentdetails);
      const occCode = string(p.PropCoOwnedFlg || p.PropertyType);
      const occupancy =
        occCode === 'L' || Number(rent.AnnualLetableValue || 0) > 0
          ? 'let-out'
          : occCode === 'D'
            ? 'deemed-let-out'
            : 'self-occupied';
      return clean({
        id: randomUUID(),
        name: `Property ${idx + 1} (ITD Prefill)`,
        address: [
          string(addr.Address),
          string(addr.CityOrTownOrDistrict),
          string(addr.PinCode),
        ]
          .filter(Boolean)
          .join(', '),
        occupancy,
        share: string(p.AsseseeShareProperty) || '100',
        rent: string(rent.AnnualLetableValue),
        municipalTax: string(rent.LocalTaxes),
        interest: string(rent.InterestPayable),
      });
    });
  }

  // Deductions from ScheduleVIA / UsrDeductUndChapVIA
  const via = object(
    object(root.ScheduleVIA).DeductUndChapVIA ||
      simple.UsrDeductUndChapVIA ||
      simple.DeductUndChapVIA,
  );
  const deductionRows: Entry[] = [];
  const viaMap: Array<[string, string, string]> = [
    ['Section80C', '80C', 'Section 80C'],
    ['Section80CCC', '80C', 'Section 80CCC'],
    ['Section80CCD1B', '80CCD1B', 'Section 80CCD(1B) NPS'],
    ['Section80CCD2', '80CCD2', 'Section 80CCD(2) Employer NPS'],
    ['Section80D', '80D', 'Section 80D Health Insurance'],
    ['Section80E', '80E', 'Section 80E Education Loan'],
    ['Section80G', '80G', 'Section 80G Donations'],
    ['Section80TTA', '80TTA', 'Section 80TTA Savings Interest'],
    ['Section80TTB', '80TTB', 'Section 80TTB Senior Interest'],
  ];
  for (const [key, section, label] of viaMap) {
    const val = string(via[key]);
    if (val && Number(val) > 0) {
      deductionRows.push(
        clean({
          id: randomUUID(),
          section,
          description: `${label} (ITD Prefill)`,
          amount: val,
        }),
      );
    }
  }
  if (deductionRows.length) result.deductions = deductionRows;

  // Tax Credits: Advance/Self-Assessment (ScheduleIT), TDS other than salary (TDS2/3), TCS
  const creditRows: Entry[] = [];
  const payments = array(
    object(root.TaxPayments || root.ScheduleIT).TaxPayment,
  );
  for (const payment of payments) {
    creditRows.push(
      clean({
        id: randomUUID(),
        type:
          string(payment.DateDep) < '2026-04-01'
            ? 'advance'
            : 'self-assessment',
        amount: string(payment.Amt),
        bsr: string(payment.BSRCode),
        serial: string(payment.SrlNoOfChaln),
        date: string(payment.DateDep),
      }),
    );
  }
  const tdsOther = array(
    object(root.TDSonOthThanSals || root.ScheduleTDS2).TDSonOthThanSal,
  );
  for (const t of tdsOther) {
    const deductor = object(t.EmployerOrDeductorOrCollectDetl);
    const amt = string(t.TotalTDSonOthThanSals || t.ClaimOutOfTotTDSOnAmtPaid);
    if (amt && Number(amt) > 0) {
      creditRows.push(
        clean({
          id: randomUUID(),
          type: 'tds',
          name: string(deductor.EmployerOrDeductorOrCollecterName),
          tan: string(deductor.TAN),
          amount: amt,
        }),
      );
    }
  }
  const tcsRows = array(object(root.ScheduleTCS).TCS);
  for (const t of tcsRows) {
    const collector = object(t.EmployerOrDeductorOrCollectDetl);
    const amt = string(t.TotalTCS || t.AmtTCSClaimedThisYear);
    if (amt && Number(amt) > 0) {
      creditRows.push(
        clean({
          id: randomUUID(),
          type: 'tcs',
          name: string(collector.EmployerOrDeductorOrCollecterName),
          tan: string(collector.TAN),
          amount: amt,
        }),
      );
    }
  }
  if (creditRows.length) result.credits = creditRows;

  // Foreign Assets from ScheduleFA
  const scheduleFa = object(root.ScheduleFA);
  const foreignDisclosures: Entry[] = [];
  for (const bank of array(scheduleFa.DetailsForiegnBank)) {
    foreignDisclosures.push(
      clean({
        id: randomUUID(),
        type: 'account',
        country: string(bank.CountryName || bank.CountryCode),
        name: string(bank.Bankname),
        address: string(bank.AddressOfBank),
        account: string(bank.AccountNumber),
        acquired: string(bank.AccountOpeningDate),
        peak: string(bank.PeakBalanceDuringYear),
        closing: string(bank.ClosingBalance),
        income: string(bank.InterestAccrued),
      }),
    );
  }
  for (const eq of array(scheduleFa.DetailsCapitalAsset)) {
    foreignDisclosures.push(
      clean({
        id: randomUUID(),
        type: 'equity',
        country: string(eq.CountryName || eq.CountryCode),
        name: string(eq.NameOfEntity),
        address: string(eq.AddressOfEntity),
        acquired: string(eq.DateOfAcq),
        peak: string(eq.PeakValueOfInvestment),
        closing: string(eq.ClosingValue),
        income: string(eq.TotalGrossAmtPaidCredited),
      }),
    );
  }
  if (foreignDisclosures.length) result.foreignDisclosures = foreignDisclosures;

  return result;
}

/** Extract interest, dividends and TDS/TCS credits from an AIS JSON export. */
export function prefillFromAisJson(root: ObjectValue): {
  records: Record<string, Entry[]>;
  warnings: string[];
} {
  const records: Record<string, Entry[]> = {};
  const warnings: string[] = [];
  const interestRows: Entry[] = [];
  const dividendRows: Entry[] = [];
  const creditRows: Entry[] = [];

  const buckets = [
    ...array(root.aisData),
    ...array(root.tisData),
    ...array(root.SFT),
    ...array(root.TDS),
    ...array(root.records),
  ];

  for (const item of buckets) {
    const category = string(
      item.infoCategory || item.category || item.type || item.description,
    ).toLowerCase();
    const sourceName =
      string(
        item.sourceName || item.deductorName || item.name || item.bankName,
      ) || 'AIS Source';
    const amount = string(
      item.reportedValue || item.amount || item.grossAmount || item.value,
    );
    const tds = string(item.tdsAmount || item.taxDeducted || item.tds);
    const tan = string(item.tan || item.deductorTan);
    const rate = string(item.interestRate || item.rate);
    const accrued = string(item.accruedInterest);

    if (!amount && !tds && !accrued) continue;

    if (category.includes('dividend')) {
      dividendRows.push(
        clean({
          id: randomUUID(),
          name: sourceName,
          source: category.includes('foreign') ? 'foreign' : 'domestic',
          amount,
          tds,
        }),
      );
    } else if (
      category.includes('interest') ||
      category.includes('sft-016') ||
      category.includes('savings') ||
      category.includes('deposit')
    ) {
      const type = category.includes('sav')
        ? 'savings'
        : category.includes('deposit') || category.includes('fd')
          ? 'deposit'
          : category.includes('refund')
            ? 'refund'
            : 'other';
      interestRows.push(
        clean({
          id: randomUUID(),
          type,
          name: sourceName,
          incomeSource: sourceName,
          amount,
          accruedInterest: accrued,
          rate,
          tds,
          tan,
        }),
      );
    } else if (tds && Number(tds) > 0) {
      creditRows.push(
        clean({
          id: randomUUID(),
          type: category.includes('tcs') ? 'tcs' : 'tds',
          name: sourceName,
          tan,
          amount: tds,
        }),
      );
    }
  }

  if (interestRows.length) records.interest = interestRows;
  if (dividendRows.length) records.dividends = dividendRows;
  if (creditRows.length) records.credits = creditRows;
  if (Object.keys(records).length) {
    warnings.push(
      'AIS entries are imported as draft suggestions. Reconcile against your bank statements and Form 26AS to avoid double-counting.',
    );
  }
  return { records, warnings };
}
