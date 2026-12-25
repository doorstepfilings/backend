import { randomUUID } from 'node:crypto';
import type {
  Entry,
  JsonValue,
  ItrDraft,
  ItrForm,
  Issue,
} from '../domain/itr-domain';
import Decimal from 'decimal.js';
import { isDeepStrictEqual } from 'node:util';
import {
  guidedStateName,
  officialSchema,
} from '../infrastructure/schemas/itr-schema';
import { declaredBusinessProfit } from '../domain/itr-domain';
import {
  capitalGainAmounts,
  capitalLossPosition,
} from '../domain/itr-calculation';

type ObjectValue = Record<string, JsonValue>;

/** Generate source-backed schedule fields without replacing imported official values. */
export function generateGuidedSchedules(
  draft: ItrDraft,
  form: ItrForm,
  root: Record<string, unknown>,
): Issue[] {
  const issues: Issue[] = [];
  const detailed = form === 'ITR2' || form === 'ITR3';
  const sum = (rows: Entry[], key: string) =>
    rows.reduce((total, row) => total.plus(row[key] || '0'), new Decimal(0));
  const money = (value: Decimal) =>
    value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  const countryDetails = (
    input: string | undefined,
  ): Record<string, string> => {
    if (!input) return {};
    const definition =
      officialSchema(form).schema.definitions?.CountryCodeExcludingIndia;
    const options = (definition?.description || '')
      .split(';')
      .map((label) => {
        const match = /^\s*(\d+)\s*:\s*(.+?)\s*$/.exec(label);
        return match ? { code: match[1], name: match[2] } : undefined;
      })
      .filter((item): item is { code: string; name: string } => Boolean(item));
    const aliases: Record<string, string> = {
      USA: 'UNITED STATES OF AMERICA',
      US: 'UNITED STATES OF AMERICA',
      'UNITED STATES': 'UNITED STATES OF AMERICA',
      UK: 'UNITED KINGDOM',
      UAE: 'UNITED ARAB EMIRATES',
    };
    const name =
      aliases[input.trim().toUpperCase()] || input.trim().toUpperCase();
    const matches = options.filter(
      (option) =>
        option.code === input.trim() || option.name.toUpperCase() === name,
    );
    return matches.length === 1
      ? {
          CountryName: matches[0].name,
          CountryCodeExcludingIndia: matches[0].code,
        }
      : /^\d+$/.test(input)
        ? { CountryCodeExcludingIndia: input }
        : { CountryName: input };
  };
  const merge = (
    target: Record<string, unknown>,
    source: Record<string, unknown>,
    path: string,
  ) => {
    for (const [key, value] of Object.entries(source)) {
      if (target[key] === undefined) target[key] = value;
      else if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        target[key] &&
        typeof target[key] === 'object' &&
        !Array.isArray(target[key])
      )
        merge(
          target[key] as Record<string, unknown>,
          value as Record<string, unknown>,
          `${path}.${key}`,
        );
      else if (!isDeepStrictEqual(target[key], value))
        issues.push({
          fieldPath: `${path}.${key}`,
          severity: 'error',
          message:
            'Guided and official schedule values differ. Reconcile the source amounts.',
        });
    }
  };
  const simpleKey =
    form === 'ITR1' ? 'ITR1_IncomeDeductions' : 'IncomeDeductions';
  const salary = draft.records.salary || [];
  if (salary.length) {
    const component = (row: Entry, key: string) =>
      money(new Decimal(row[key] || 0));
    const rowGross = (row: Entry) =>
      component(row, 'gross') +
      component(row, 'perquisites') +
      component(row, 'profitsInLieu');
    const basic = salary.reduce(
      (total, row) => total + component(row, 'gross'),
      0,
    );
    const perquisites = salary.reduce(
      (total, row) => total + component(row, 'perquisites'),
      0,
    );
    const profits = salary.reduce(
      (total, row) => total + component(row, 'profitsInLieu'),
      0,
    );
    const gross = basic + perquisites + profits;
    merge(
      root,
      detailed
        ? {
            ScheduleS: {
              TotalGrossSalary: gross,
              Salaries: salary.map((row) => ({
                ...(row.name ? { NameOfEmployer: row.name } : {}),
                ...(row.tan ? { TANofEmployer: row.tan } : {}),
                ...({
                  private: 'OTH',
                  'central-government': 'CGOV',
                  'state-government': 'SGOV',
                  psu: 'PSU',
                }[row.category]
                  ? {
                      NatureOfEmployment: {
                        private: 'OTH',
                        'central-government': 'CGOV',
                        'state-government': 'SGOV',
                        psu: 'PSU',
                      }[row.category],
                    }
                  : {}),
                Salarys: {
                  Salary: money(new Decimal(row.gross || 0)),
                  ValueOfPerquisites: money(new Decimal(row.perquisites || 0)),
                  ProfitsinLieuOfSalary: money(
                    new Decimal(row.profitsInLieu || 0),
                  ),
                  GrossSalary: rowGross(row),
                },
              })),
            },
          }
        : {
            [simpleKey]: {
              Salary: basic,
              PerquisitesValue: perquisites,
              ProfitsInSalary: profits,
              GrossSalary: gross,
            },
          },
      'official',
    );
    const withholding = salary.filter(
      (row) => row.tds && new Decimal(row.tds).gt(0),
    );
    if (withholding.length)
      merge(
        root,
        {
          [detailed ? 'ScheduleTDS1' : 'TDSonSalaries']: {
            TDSonSalary: withholding.map((row) => ({
              EmployerOrDeductorOrCollectDetl: {
                TAN: row.tan,
                EmployerOrDeductorOrCollecterName: row.name,
              },
              TotalTDSSal: money(new Decimal(row.tds)),
            })),
          },
        },
        'official',
      );
  }
  const interest = draft.records.interest || [];
  const dividends = (draft.records.dividends || []).filter(
    (row) => row.source !== 'foreign',
  );
  if (interest.length || dividends.length) {
    const categories = {
      savings: 'IntrstFrmSavingBank',
      deposit: 'IntrstFrmTermDeposit',
      refund: 'IntrstFrmIncmTaxRefund',
      other: 'IntrstFrmOthers',
    };
    const detail: Record<string, unknown> = {};
    const rows: Record<string, unknown>[] = [];
    for (const [kind, key] of Object.entries(categories)) {
      const selected = interest.filter((row) => row.type === kind);
      if (!selected.length) continue;
      const amount = money(sum(selected, 'amount'));
      detail[key] = amount;
      rows.push({
        OthSrcNatureDesc: {
          savings: 'SAV',
          deposit: 'IFD',
          refund: 'TAX',
          other: 'OTH',
        }[kind],
        OthSrcOthAmount: amount,
      });
    }
    if (dividends.length) {
      const amount = money(sum(dividends, 'amount'));
      detail.DividendGross = amount;
      rows.push({ OthSrcNatureDesc: 'DIV', OthSrcOthAmount: amount });
    }
    if (interest.length)
      detail.InterestGross = Object.values(categories).reduce(
        (total, key) => total + Number(detail[key] || 0),
        0,
      );
    merge(
      root,
      detailed
        ? { ScheduleOS: { IncOthThanOwnRaceHorse: detail } }
        : { [simpleKey]: { OthersInc: { OthersIncDtlsOthSrc: rows } } },
      'official',
    );
  }
  const properties = draft.records.property || [];
  if (properties.length) {
    const rows = properties.map((row, index) => ({
      HPSNo: index + 1,
      ...(row.address
        ? { AddressDetailWithZipCode: { AddrDetail: row.address } }
        : {}),
      PropertyOwner: 'SE',
      ...(row.coowner
        ? {
            CoOwners: [
              {
                CoOwnersSNo: 1,
                NameCoOwner: row.coowner,
                ...(row.coownerPan ? { PAN_CoOwner: row.coownerPan } : {}),
              },
            ],
          }
        : {}),
      ...(row.tenant
        ? {
            TenantDetails: [
              {
                TenantSNo: 1,
                NameofTenant: row.tenant,
                ...(row.tenantPan ? { PANTANofTenant: row.tenantPan } : {}),
              },
            ],
          }
        : {}),
      ...(row.share
        ? {
            AsseseeShareProperty: Number(row.share),
            PropCoOwnedFlg: new Decimal(row.share).lt(100) ? 'YES' : 'NO',
          }
        : {}),
      ...(row.occupancy
        ? {
            ifLetOut: {
              'self-occupied': 'S',
              'let-out': 'L',
              'deemed-let-out': 'D',
            }[row.occupancy],
          }
        : {}),
      Rentdetails: {
        ...(row.rent
          ? { AnnualLetableValue: money(new Decimal(row.rent)) }
          : {}),
        ...(row.municipalTax
          ? { LocalTaxes: money(new Decimal(row.municipalTax)) }
          : {}),
        ...(row.interest
          ? { IntOnBorwCap: money(new Decimal(row.interest)) }
          : {}),
        ...(row.arrears
          ? { ArrearsUnrealizedRentRcvd: money(new Decimal(row.arrears)) }
          : {}),
      },
    }));
    merge(
      root,
      detailed
        ? { ScheduleHP: { PropertyDetails: rows } }
        : { [simpleKey]: { PropertyDetails: rows } },
      'official',
    );
  }
  const deductions = draft.records.deductions || [];
  if (deductions.length) {
    const sections: Record<string, string> = {
      '80CCD1': 'Section80CCDEmployeeOrSE',
      '80CCD2': 'Section80CCDEmployer',
    };
    const claims: Record<string, unknown> = {};
    for (const section of new Set(deductions.map((row) => row.section))) {
      if (section === 'other') continue;
      claims[sections[section] || `Section${section}`] = money(
        sum(
          deductions.filter((row) => row.section === section),
          'amount',
        ),
      );
    }
    merge(
      root,
      detailed
        ? { ScheduleVIA: { UsrDeductUndChapVIA: claims } }
        : { [simpleKey]: { UsrDeductUndChapVIA: claims } },
      'official',
    );
  }
  const equityGains = (draft.records.gains || []).filter(
    (row) => row.classification === '112A',
  );
  if (detailed) {
    const gains = draft.records.gains || [];
    const ordinaryShort = gains.filter(
      (row) => row.classification === 'slab' && row.asset !== 'land-building',
    );
    const shortEquity = gains.filter((row) => row.classification === '111A');
    const otherLong = gains.filter(
      (row) => row.classification === '112' && row.asset !== 'land-building',
    );
    const capitalSource = (rows: Entry[]) => {
      const proceeds = money(sum(rows, 'proceeds'));
      const cost = money(sum(rows, 'cost'));
      const improvement = money(sum(rows, 'improvement'));
      const expenses = money(sum(rows, 'expenses'));
      return {
        FullConsideration: proceeds,
        DeductSec48: {
          AquisitCost: cost,
          ImproveCost: improvement,
          ExpOnTrans: expenses,
          TotalDedn: cost + improvement + expenses,
        },
        BalanceCG: proceeds - cost - improvement - expenses,
        CapgainonAssets: proceeds - cost - improvement - expenses,
      };
    };
    if (shortEquity.length)
      merge(
        root,
        {
          ScheduleCGFor23: {
            ShortTermCapGainFor23: {
              EquityMFonSTT: [
                {
                  MFSectionCode: '1A',
                  EquityMFonSTTDtls: capitalSource(shortEquity),
                },
              ],
            },
          },
        },
        'official',
      );
    if (ordinaryShort.length)
      merge(
        root,
        {
          ScheduleCGFor23: {
            ShortTermCapGainFor23: {
              SaleOnOtherAssets: capitalSource(ordinaryShort),
            },
          },
        },
        'official',
      );
    if (otherLong.length)
      merge(
        root,
        {
          ScheduleCGFor23: {
            LongTermCapGain23: {
              SaleofAssetNADtls: { SaleofAssetNA: capitalSource(otherLong) },
            },
          },
        },
        'official',
      );
    for (const [classification, branch] of [
      ['slab', 'ShortTermCapGainFor23'],
      ['112', 'LongTermCapGain23'],
    ]) {
      const rows = gains.filter(
        (row) =>
          row.asset === 'land-building' &&
          row.classification === classification,
      );
      if (!rows.length) continue;
      const details = rows.map((row) => ({
        ...(row.purchaseDate ? { DateofPurchase: row.purchaseDate } : {}),
        ...(row.saleDate ? { DateofSale: row.saleDate } : {}),
        ...(row.proceeds
          ? { FullConsideration: money(new Decimal(row.proceeds)) }
          : {}),
        ...(row.stampValue
          ? { PropertyValuation: money(new Decimal(row.stampValue)) }
          : {}),
        ...(row.cost ? { AquisitCost: money(new Decimal(row.cost)) } : {}),
        ...(row.expenses
          ? { ExpOnTrans: money(new Decimal(row.expenses)) }
          : {}),
        ...(classification === 'slab' && row.improvement
          ? { ImproveCost: money(new Decimal(row.improvement)) }
          : {}),
      }));
      merge(
        root,
        {
          ScheduleCGFor23: {
            [branch]: { SaleofLandBuild: { SaleofLandBuildDtls: details } },
          },
        },
        'official',
      );
    }
  }
  if (equityGains.length && detailed) {
    const rows = equityGains.map((row) => {
      const amounts = capitalGainAmounts(row);
      const before = row.purchaseDate && row.purchaseDate < '2018-02-01';
      const quantity = new Decimal(row.quantity || 0);
      return {
        ...(row.purchaseDate ? { ShareOnOrBefore: before ? 'BE' : 'AE' } : {}),
        ...(row.isin
          ? { ISINCode: row.isin }
          : !before && row.purchaseDate
            ? { ISINCode: 'INNOTREQUIRD' }
            : {}),
        ...(row.name ? { ShareUnitName: row.name } : {}),
        ...(row.quantity ? { NumSharesUnits: quantity.toNumber() } : {}),
        ...(quantity.gt(0)
          ? {
              SalePricePerShareUnit: amounts.proceeds
                .div(quantity)
                .toDecimalPlaces(4)
                .toNumber(),
            }
          : {}),
        TotSaleValue: money(amounts.proceeds),
        AcquisitionCost: money(amounts.actualCost),
        CostAcqWithoutIndx: money(amounts.cost),
        [form === 'ITR3' ? 'LTCGBeforelower6and11' : 'LTCGBeforelowerB1B2']:
          money(Decimal.min(amounts.fairMarketValue, amounts.proceeds)),
        ...(quantity.gt(0) || !before
          ? {
              FairMktValuePerShareunit: quantity.gt(0)
                ? amounts.fairMarketValue
                    .div(quantity)
                    .toDecimalPlaces(4)
                    .toNumber()
                : 0,
            }
          : {}),
        TotFairMktValueCapAst: money(amounts.fairMarketValue),
        ExpExclCnctTransfer: money(amounts.expenses),
        TotalDeductions: money(amounts.cost.plus(amounts.expenses)),
        Balance:
          money(amounts.proceeds) - money(amounts.cost.plus(amounts.expenses)),
      };
    });
    const total = (key: string) =>
      rows.reduce((sum, row) => {
        const value = (row as Record<string, unknown>)[key];
        return sum.plus(typeof value === 'number' ? value : 0);
      }, new Decimal(0));
    merge(
      root,
      {
        Schedule112A: {
          Schedule112ADtls: rows,
          SaleValue112A: money(total('TotSaleValue')),
          CostAcqWithoutIndx112A: money(total('CostAcqWithoutIndx')),
          AcquisitionCost112A: money(total('AcquisitionCost')),
          LTCGBeforelowerB1B2112A: money(
            total(
              form === 'ITR3' ? 'LTCGBeforelower6and11' : 'LTCGBeforelowerB1B2',
            ),
          ),
          FairMktValueCapAst112A: money(total('TotFairMktValueCapAst')),
          ExpExclCnctTransfer112A: money(total('ExpExclCnctTransfer')),
          Deductions112A: money(total('TotalDeductions')),
          Balance112A: money(total('Balance')),
          ...(form === 'ITR2'
            ? { TotalBalance112A: money(total('Balance')) }
            : {}),
        },
      },
      'official',
    );
  }
  const transfers = draft.records.vda || [];
  if (transfers.length && detailed) {
    const rows = transfers.map((row) => ({
      ...(row.purchaseDate ? { DateofAcquisition: row.purchaseDate } : {}),
      ...(row.saleDate ? { DateofTransfer: row.saleDate } : {}),
      HeadUndIncTaxed: row.category === 'business' ? 'BI' : 'CG',
      AcquisitionCost: money(new Decimal(row.cost || 0)),
      ConsidReceived: money(new Decimal(row.proceeds || 0)),
      IncomeFromVDA: Math.max(
        0,
        money(new Decimal(row.proceeds || 0)) -
          money(new Decimal(row.cost || 0)),
      ),
    }));
    merge(
      root,
      {
        ScheduleVDA: {
          ScheduleVDADtls: rows,
          TotIncCapGain: rows
            .filter((row) => row.HeadUndIncTaxed === 'CG')
            .reduce((total, row) => total + row.IncomeFromVDA, 0),
          ...(form === 'ITR3'
            ? {
                TotIncBusiness: rows
                  .filter((row) => row.HeadUndIncTaxed === 'BI')
                  .reduce((total, row) => total + row.IncomeFromVDA, 0),
              }
            : {}),
        },
      },
      'official',
    );
  }
  if (form === 'ITR4') {
    const vehicles = draft.records.vehicles || [];
    if (vehicles.length) {
      const rows = vehicles.map((row) => {
        const minimum = new Decimal(row.months || 0).mul(
          row.type === 'heavy' ? new Decimal(row.tonnage || 0).mul(1000) : 7500,
        );
        return {
          ...(row.registration
            ? { RegNumberGoodsCarriage: row.registration }
            : {}),
          OwnedLeasedHiredFlag: 'OWN',
          ...(row.tonnage ? { TonnageCapacity: Number(row.tonnage) } : {}),
          ...(row.months ? { HoldingPeriod: Number(row.months) } : {}),
          PresumptiveIncome: money(Decimal.max(row.profit || 0, minimum)),
        };
      });
      const income = rows.reduce(
        (total, row) => total + row.PresumptiveIncome,
        0,
      );
      merge(
        root,
        {
          ScheduleBP: {
            GoodsDtlsUs44AE: rows,
            PersumptiveInc44AE: {
              TotPersumInc44AE: income,
              TotalPersumptiveInc: income,
              IncChargeableUnderBus: income,
            },
          },
        },
        'official',
      );
    }
    const businesses = draft.records.business || [];
    for (const method of ['44AD', '44ADA']) {
      const rows = businesses.filter((row) => row.method === method);
      if (!rows.length) continue;
      const cash = money(sum(rows, 'cash'));
      const digital = money(sum(rows, 'digital'));
      const other = money(sum(rows, 'other'));
      const income = rows.reduce((total, row) => {
        const cashOther = new Decimal(row.cash || 0).plus(row.other || 0);
        const minimum =
          method === '44AD'
            ? cashOther
                .mul('.08')
                .plus(new Decimal(row.digital || 0).mul('.06'))
            : cashOther.plus(row.digital || 0).mul('.5');
        return total + money(Decimal.max(declaredBusinessProfit(row), minimum));
      }, 0);
      const nature = rows.map((row) => ({
        ...(row.name ? { NameOfBusiness: row.name } : {}),
        ...(row.code
          ? { [method === '44AD' ? 'CodeAD' : 'CodeADA']: row.code }
          : {}),
        ...(row.description ? { Description: row.description } : {}),
      }));
      merge(
        root,
        {
          ScheduleBP:
            method === '44AD'
              ? {
                  NatOfBus44AD: nature,
                  PersumptiveInc44AD: {
                    GrsTotalTrnOver: cash + digital + other,
                    GrsTrnOverBank: digital,
                    GrsTotalTrnOverInCash: cash,
                    GrsTrnOverAnyOthMode: other,
                    TotPersumptiveInc44AD: income,
                  },
                }
              : {
                  NatOfBus44ADA: nature,
                  PersumptiveInc44ADA: {
                    GrsReceipt: cash + digital + other,
                    GrsTrnOverBank44ADA: digital,
                    GrsTotalTrnOverInCash44ADA: cash,
                    GrsTrnOverAnyOthMode44ADA: other,
                    TotPersumptiveInc44ADA: income,
                  },
                },
        },
        'official',
      );
    }
  }
  if (
    detailed &&
    (draft.records.gains?.length || draft.records.losses?.length)
  ) {
    const position = capitalLossPosition(draft);
    const before = position.afterCurrentYear;
    const after = position.groups;
    const byHead = [
      ['STCG20Per', before.section111A, after.section111A],
      ['STCGAppRate', before.normal, after.normal],
      [
        'LTCG12_5Per',
        before.section112.plus(before.section112A),
        after.section112.plus(after.section112A),
      ],
    ] as const;
    const cyla: Record<string, unknown> = {};
    const bfla: Record<string, unknown> = {};
    for (const [head, current, final] of byHead) {
      const income = money(current);
      const remaining = money(final);
      cyla[head] = { IncCYLA: { IncOfCurYrUnderThatHead: income } };
      bfla[head] = {
        IncBFLA: {
          IncOfCurYrUndHeadFromCYLA: income,
          BFlossPrevYrUndSameHeadSetoff: income - remaining,
          IncOfCurYrAfterSetOffBFLosses: remaining,
        },
      };
    }
    const cfl: Record<string, unknown> = {};
    const yearFields =
      officialSchema(form).tree.properties?.ScheduleCFL?.properties || {};
    const totals = {
      TotalSTCGPTILossCF: new Decimal(0),
      TotalLTCGPTILossCF: new Decimal(0),
    };
    const used = {
      TotalSTCGPTILossCF: new Decimal(0),
      TotalLTCGPTILossCF: new Decimal(0),
    };
    for (const loss of position.broughtForward) {
      if (!loss.eligible) continue;
      const year = loss.year.replace(/^AY\s*/, '');
      const yearKey = Object.keys(yearFields).find((key) =>
        yearFields[key].description?.includes(`AY${year}`),
      );
      if (!yearKey) continue;
      const key =
        loss.head === 'short-term-capital'
          ? 'TotalSTCGPTILossCF'
          : 'TotalLTCGPTILossCF';
      const existing = cfl[yearKey] as
        | { CarryFwdLossDetail: Record<string, unknown> }
        | undefined;
      const detail = existing?.CarryFwdLossDetail || {};
      detail[key] = Number(detail[key] || 0) + money(loss.amount);
      const filed = draft.records.losses?.[loss.index]?.returnDate;
      if (filed && detail.DateOfFiling && detail.DateOfFiling !== filed)
        issues.push({
          fieldPath: `records.losses.${loss.index}.returnDate`,
          severity: 'error',
          message:
            'Reconcile different original filing dates for losses from the same assessment year.',
        });
      else if (filed) detail.DateOfFiling = filed;
      cfl[yearKey] = { CarryFwdLossDetail: detail };
      totals[key] = totals[key].plus(loss.remaining);
      used[key] = used[key].plus(loss.used);
    }
    cfl.AdjTotBFLossInBFLA = {
      LossSummaryDetail: {
        TotalSTCGPTILossCF: money(used.TotalSTCGPTILossCF),
        TotalLTCGPTILossCF: money(used.TotalLTCGPTILossCF),
      },
    };
    cfl.CurrentAYloss = {
      LossSummaryDetail: {
        TotalSTCGPTILossCF: money(position.shortLoss),
        TotalLTCGPTILossCF: money(position.longLoss),
      },
    };
    cfl.TotalLossCFSummary = {
      LossSummaryDetail: {
        TotalSTCGPTILossCF: money(
          totals.TotalSTCGPTILossCF.plus(position.shortLoss),
        ),
        TotalLTCGPTILossCF: money(
          totals.TotalLTCGPTILossCF.plus(position.longLoss),
        ),
      },
    };
    merge(
      root,
      { ScheduleCYLA: cyla, ScheduleBFLA: bfla, ScheduleCFL: cfl },
      'official',
    );
  }
  if (detailed) {
    const foreignFields: Record<string, [string, Record<string, string>]> = {
      'fa-a1': [
        'DetailsForiegnBank',
        {
          name: 'Bankname',
          address: 'AddressOfBank',
          account: 'ForeignAccountNumber',
          ownershipStatus: 'OwnerStatus',
          acquired: 'AccOpenDate',
          peak: 'PeakBalanceDuringYear',
          closing: 'ClosingBalance',
          grossInterest: 'IntrstAccured',
        },
      ],
      'fa-a2': [
        'DtlsForeignCustodialAcc',
        {
          name: 'FinancialInstName',
          address: 'FinancialInstAddress',
          account: 'AccountNumber',
          ownershipStatus: 'Status',
          acquired: 'AccOpenDate',
          peak: 'PeakBalanceDuringPeriod',
          closing: 'ClosingBalance',
          grossPayments: 'GrossAmtPaidCredited',
          natureOfIncome: 'NatureOfAmount',
        },
      ],
      'fa-a3': [
        'DtlsForeignEquityDebtInterest',
        {
          optionalEntityName: 'NameOfEntity',
          address: 'AddressOfEntity',
          natureOfEntity: 'NatureOfEntity',
          acquired: 'InterestAcquiringDate',
          initialInvestment: 'InitialValOfInvstmnt',
          peak: 'PeakBalanceDuringPeriod',
          closing: 'ClosingBalance',
          grossPayments: 'TotGrossAmtPaidCredited',
          saleRedemptionProceeds: 'TotGrossProceeds',
        },
      ],
      'fa-a4': [
        'DtlsForeignCashValueInsurance',
        {
          optionalEntityName: 'FinancialInstName',
          address: 'FinancialInstAddress',
          acquired: 'ContractDate',
          cashSurrenderValue: 'CashValOrSurrenderVal',
          grossPayments: 'TotGrossAmtPaidCredited',
        },
      ],
      'fa-b': [
        'DetailsFinancialInterest',
        {
          name: 'NameOfEntity',
          address: 'AddressOfEntity',
          natureOfEntity: 'NatureOfEntity',
          natureOfInterest: 'NatureOfInt',
          acquired: 'DateHeld',
          totalInvestment: 'TotalInvestment',
          income: 'IncFromInt',
          natureOfIncome: 'NatureOfInc',
          incomeTaxable: 'IncTaxAmt',
          scheduleWhereOffered: 'IncTaxSch',
          scheduleItemNumber: 'IncTaxSchNo',
        },
      ],
      'fa-c': [
        'DetailsImmovableProperty',
        {
          address: 'AddressOfProperty',
          ownershipStatus: 'Ownership',
          acquired: 'DateOfAcq',
          totalInvestment: 'TotalInvestment',
          income: 'IncDrvProperty',
          natureOfIncome: 'NatureOfInc',
          incomeTaxable: 'IncTaxAmt',
          scheduleWhereOffered: 'IncTaxSch',
          scheduleItemNumber: 'IncTaxSchNo',
        },
      ],
      'fa-d': [
        'DetailsOthAssets',
        {
          assetNature: 'NatureOfAsset',
          ownershipStatus: 'Ownership',
          acquired: 'DateOfAcq',
          totalInvestment: 'TotalInvestment',
          income: 'IncDrvAsset',
          natureOfIncome: 'NatureOfInc',
          incomeTaxable: 'IncTaxAmt',
          scheduleWhereOffered: 'IncTaxSch',
          scheduleItemNumber: 'IncTaxSchNo',
        },
      ],
      'fa-e': [
        'DetailsOfAccntsHvngSigningAuth',
        {
          optionalEntityName: 'NameOfInstitution',
          address: 'AddressOfInstitution',
          accountHolderName: 'NameMentionedInAccnt',
          account: 'InstitutionAccountNumber',
          peak: 'PeakBalanceOrInvestment',
          income: 'IncAccuredInAcc',
          incomeTaxable: 'IncOfferedAmt',
          scheduleWhereOffered: 'IncOfferedSch',
          scheduleItemNumber: 'IncOfferedSchNo',
        },
      ],
      'fa-f': [
        'DetailsOfTrustOutIndiaTrustee',
        {
          name: 'NameOfTrust',
          address: 'AddressOfTrust',
          otherTrusteesName: 'NameOfOtherTrustees',
          otherTrusteesAddress: 'AddressOfOtherTrustees',
          settlorName: 'NameOfSettlor',
          settlorAddress: 'AddressOfSettlor',
          beneficiariesName: 'NameOfBeneficiaries',
          beneficiariesAddress: 'AddressOfBeneficiaries',
          acquired: 'DateHeld',
          income: 'IncDrvFromTrust',
          incomeTaxable: 'IncOfferedAmt',
          scheduleWhereOffered: 'IncOfferedSch',
          scheduleItemNumber: 'IncOfferedSchNo',
        },
      ],
      'fa-g': [
        'DetailsOfOthSourcesIncOutsideIndia',
        {
          name: 'NameOfPerson',
          address: 'AddressOfPerson',
          income: 'IncDerived',
          natureOfIncome: 'NatureOfInc',
          incomeTaxable: 'IncOfferedAmt',
          scheduleWhereOffered: 'IncOfferedSch',
          scheduleItemNumber: 'IncOfferedSchNo',
        },
      ],
    };
    const amounts = new Set([
      'peak',
      'closing',
      'income',
      'grossInterest',
      'grossPayments',
      'initialInvestment',
      'saleRedemptionProceeds',
      'cashSurrenderValue',
      'totalInvestment',
      'incomeTaxable',
    ]);
    const fa: Record<string, Record<string, unknown>[]> = {};
    for (const row of draft.records.foreignDisclosures || []) {
      const mapping = foreignFields[row.type];
      if (!mapping) continue;
      const [schedule, fields] = mapping;
      const output: Record<string, unknown> = {};
      Object.assign(output, countryDetails(row.country));
      if (row.postalCode) output.ZipCode = row.postalCode;
      for (const [source, target] of Object.entries(fields)) {
        if (row[source] === undefined || row[source] === '') continue;
        output[target] = amounts.has(source)
          ? money(new Decimal(row[source]))
          : row[source];
      }
      (fa[schedule] ||= []).push(output);
    }
    if (Object.keys(fa).length) merge(root, { ScheduleFA: fa }, 'official');
  }
  if (detailed) {
    const foreignIncome = (draft.records.foreignDisclosures || []).filter(
      (row) => row.type === 'fsi',
    );
    const heads: Record<string, string> = {
      salary: 'IncFromSal',
      salaries: 'IncFromSal',
      SA: 'IncFromSal',
      'house-property': 'IncFromHP',
      HP: 'IncFromHP',
      'capital-gains': 'IncCapGain',
      CG: 'IncCapGain',
      'other-sources': 'IncOthSrc',
      OS: 'IncOthSrc',
    };
    const countries = new Map<
      string,
      { rows: Entry[]; country: Record<string, string>; taxId: string }
    >();
    for (const row of foreignIncome) {
      const country = countryDetails(row.country);
      const taxId = row.foreignTaxIdOrPassport || row.taxId || '';
      const key = JSON.stringify([country, taxId]);
      const group = countries.get(key) || { rows: [], country, taxId };
      group.rows.push(row);
      countries.set(key, group);
    }
    const fsi: Record<string, unknown>[] = [];
    const reliefRows: Record<string, unknown>[] = [];
    for (const group of countries.values()) {
      const entry: Record<string, unknown> = {
        ...group.country,
        ...(group.taxId ? { TaxIdentificationNo: group.taxId } : {}),
      };
      const totals: Record<string, number> = {
        IncFrmOutsideInd: 0,
        TaxPaidOutsideInd: 0,
        TaxPayableinInd: 0,
        TaxReliefinInd: 0,
      };
      for (const target of [
        'IncFromSal',
        'IncFromHP',
        'IncCapGain',
        'IncOthSrc',
      ]) {
        const rows = group.rows.filter(
          (row) => heads[row.incomeHead] === target,
        );
        const detail: Record<string, unknown> = {};
        for (const [source, key] of [
          ['income', 'IncFrmOutsideInd'],
          ['foreignTax', 'TaxPaidOutsideInd'],
          ['taxPayableInIndia', 'TaxPayableinInd'],
          ['relief', 'TaxReliefinInd'],
        ]) {
          const amount = money(sum(rows, source));
          detail[key] = amount;
          totals[key] += amount;
        }
        const articles = [
          ...new Set(rows.map((row) => row.treatyArticle).filter(Boolean)),
        ];
        if (articles.length === 1) detail.DTAAReliefUs90or90A = articles[0];
        if (articles.length > 1)
          issues.push({
            fieldPath: 'records.foreignDisclosures',
            severity: 'error',
            message:
              'Reconcile multiple treaty articles for the same country and income head in Schedule FSI.',
          });
        entry[target] = detail;
      }
      entry.TotalCountryWise = totals;
      fsi.push(entry);
      for (const section of ['90', '90A', '91']) {
        const rows = group.rows.filter((row) => row.treaty === section);
        if (!rows.length) continue;
        reliefRows.push({
          ...group.country,
          ...(group.taxId ? { TaxIdentificationNo: group.taxId } : {}),
          TaxPaidOutsideIndia: money(sum(rows, 'foreignTax')),
          TaxReliefOutsideIndia: money(sum(rows, 'relief')),
          ReliefClaimedUsSection: section,
        });
      }
    }
    if (fsi.length)
      merge(root, { ScheduleFSI: { ScheduleFSIDtls: fsi } }, 'official');
    if (reliefRows.length) {
      const total = (key: string, sections: string[]) =>
        reliefRows
          .filter((row) =>
            sections.includes(String(row.ReliefClaimedUsSection)),
          )
          .reduce(
            (amount, row) => amount.plus(row[key] as number),
            new Decimal(0),
          );
      merge(
        root,
        {
          ScheduleTR1: {
            ScheduleTR: reliefRows,
            TotalTaxPaidOutsideIndia: money(
              total('TaxPaidOutsideIndia', ['90', '90A', '91']),
            ),
            TotalTaxReliefOutsideIndia: money(
              total('TaxReliefOutsideIndia', ['90', '90A', '91']),
            ),
            TaxReliefOutsideIndiaDTAA: money(
              total('TaxReliefOutsideIndia', ['90', '90A']),
            ),
            TaxReliefOutsideIndiaNotDTAA: money(
              total('TaxReliefOutsideIndia', ['91']),
            ),
          },
        },
        'official',
      );
    }
  }
  const payments = (draft.records.credits || []).filter((row) =>
    ['advance', 'self-assessment'].includes(row.type),
  );
  if (payments.length)
    merge(
      root,
      {
        [form === 'ITR1' ? 'TaxPayments' : 'ScheduleIT']: {
          TaxPayment: payments.map((row) => ({
            ...(row.bsr ? { BSRCode: row.bsr } : {}),
            ...(row.serial ? { SrlNoOfChaln: Number(row.serial) } : {}),
            ...(row.date ? { DateDep: row.date } : {}),
            ...(row.amount ? { Amt: money(new Decimal(row.amount)) } : {}),
          })),
        },
      },
      'official',
    );
  return issues;
}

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
        state: address.StateCode
          ? guidedStateName(string(address.StateCode))
          : '',
        // CountryCode is a telephone calling code in the ITD address schema.
        // A domestic state identifies India; a foreign address needs user confirmation.
        country: /^(0[1-9]|[12]\d|3[0-7])$/.test(string(address.StateCode))
          ? 'IN'
          : '',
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
        perquisites: string(
          detail.ValueOfPerquisites ?? detail.PerquisitesValue,
        ),
        profitsInLieu: string(
          detail.ProfitsinLieuOfSalary ?? detail.ProfitsInSalary,
        ),
        tds: string(tax?.TotalTDSSal),
      });
    });
  const simple = object(root.ITR1_IncomeDeductions || root.IncomeDeductions);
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
    osDetail.IntrstFrmSavingBank ??
      osDetail.IntrstFrmSavngBank ??
      simple.IntrstFrmSavngBank,
  );
  addInterest(
    'deposit',
    'Term deposit / FD interest (ITD Prefill)',
    osDetail.IntrstFrmTermDeposit || simple.IntrstFrmTermDeposit,
  );
  addInterest(
    'refund',
    'Income tax refund interest (ITD Prefill)',
    osDetail.IntrstFrmIncmTaxRefund ??
      osDetail.IntrstFrmIncmTaxRfnd ??
      simple.IntrstFrmIncmTaxRfnd,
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

  const osDiv = string(osDetail.DividendGross ?? osDetail.Dividend);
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
  const properties = array(
    object(root.ScheduleHP).PropertyDetails || simple.PropertyDetails,
  );
  if (properties.length) {
    result.property = properties.map((p, idx) => {
      const addr = object(
        p.AddressDetailWithZipCode || p.AddressDetailWithState,
      );
      const rent = object(p.Rentdetails);
      const occCode = string(p.ifLetOut || p.PropertyType);
      const occupancy =
        occCode === 'D'
          ? 'deemed-let-out'
          : occCode === 'S'
            ? 'self-occupied'
            : occCode === 'L' || Number(rent.AnnualLetableValue || 0) > 0
              ? 'let-out'
              : 'self-occupied';
      return clean({
        id: randomUUID(),
        name: `Property ${idx + 1} (ITD Prefill)`,
        address: [
          string(addr.AddrDetail || addr.Address),
          string(addr.CityOrTownOrDistrict),
          string(addr.PinCode),
        ]
          .filter(Boolean)
          .join(', '),
        occupancy,
        share: string(p.AsseseeShareProperty) || '100',
        rent: string(rent.AnnualLetableValue),
        municipalTax: string(rent.LocalTaxes),
        interest: string(rent.IntOnBorwCap ?? rent.InterestPayable),
        arrears: string(rent.ArrearsUnrealizedRentRcvd),
      });
    });
  }

  // Deductions from ScheduleVIA / UsrDeductUndChapVIA
  const via = object(
    object(root.ScheduleVIA).UsrDeductUndChapVIA ||
      object(root.ScheduleVIA).DeductUndChapVIA ||
      simple.UsrDeductUndChapVIA ||
      simple.DeductUndChapVIA,
  );
  const deductionRows: Entry[] = [];
  const viaMap: Array<[string, string, string]> = [
    ['Section80C', '80C', 'Section 80C'],
    ['Section80CCC', '80CCC', 'Section 80CCC'],
    ['Section80CCDEmployeeOrSE', '80CCD1', 'Section 80CCD(1)'],
    ['Section80CCD1B', '80CCD1B', 'Section 80CCD(1B) NPS'],
    ['Section80CCD2', '80CCD2', 'Section 80CCD(2) Employer NPS'],
    ['Section80CCDEmployer', '80CCD2', 'Section 80CCD(2) Employer NPS'],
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
