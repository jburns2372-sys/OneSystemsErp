import type { CollectionReportTableSpec } from '@/lib/collections/report-table';
import type { UnifiedProjectAccomplishmentSnapshot } from './unified-types';

export interface AccomplishmentReportDefinition {
  readonly code: string;
  readonly number: number;
  readonly title: string;
  readonly category: 'ACCOMPLISHMENT' | 'BILLING_FINANCE' | 'PERFORMANCE_INTEGRATION';
  readonly description: string;
}

export const ACCOMPLISHMENT_REPORT_CATALOG: ReadonlyArray<AccomplishmentReportDefinition> = [
  { code: 'SWA', number: 1, title: 'Statement of Work Accomplished', category: 'ACCOMPLISHMENT', description: 'Cumulative BOQ quantities, percentages, and approved contract earned values.' },
  { code: 'PAR', number: 2, title: 'Progress Accomplishment Report', category: 'ACCOMPLISHMENT', description: 'Chronological list of accomplishment claims, verification counts, and approval statuses.' },
  { code: 'DBW', number: 3, title: 'Detailed BOQ Accomplishment Worksheet', category: 'ACCOMPLISHMENT', description: 'Full line-by-line BOQ breakdown including original, VO, approved, pending, and remaining quantities.' },
  { code: 'QMS', number: 4, title: 'Quantity Measurement Sheet', category: 'ACCOMPLISHMENT', description: 'Itemized claimed, field-verified, deferred/rejected, and final approved quantities.' },
  { code: 'IAR', number: 5, title: 'Inspection and Acceptance Report', category: 'ACCOMPLISHMENT', description: 'Field inspection verification status, inspector identities, dates, and findings.' },
  { code: 'PPR', number: 6, title: 'Progress Photo Report Register', category: 'ACCOMPLISHMENT', description: 'Supporting photographic evidence file counts and linked vaulted documents (zero fabricated photos).' },
  { code: 'PVAR', number: 7, title: 'Planned versus Actual Progress Report', category: 'PERFORMANCE_INTEGRATION', description: 'Schedule baseline comparison, planned vs. actual physical progress, and delayed activities.' },
  { code: 'PBS', number: 8, title: 'Progress Billing Statement', category: 'BILLING_FINANCE', description: 'Authoritative client billing statements with gross, deductions, net due, and status.' },
  { code: 'CPBS', number: 9, title: 'Cumulative Progress Billing Schedule', category: 'BILLING_FINANCE', description: 'Period-by-period previous, current, cumulative, and contract balance billings.' },
  { code: 'RET', number: 10, title: 'Retention Schedule', category: 'BILLING_FINANCE', description: 'Retention withheld per progress billing and cumulative retention receivable.' },
  { code: 'ADV', number: 11, title: 'Advance Recovery Schedule', category: 'BILLING_FINANCE', description: 'Mobilization advance amount, recoupment method, recovered to date, and unrecovered balance.' },
  { code: 'BCS', number: 12, title: 'Billing and Collection Summary', category: 'BILLING_FINANCE', description: 'Reconciled net billings, posted collections, payment references, and outstanding receivables.' },
  { code: 'VOAS', number: 13, title: 'Variation Order Accomplishment Summary', category: 'PERFORMANCE_INTEGRATION', description: 'Approved additive/deductive BOQ variations and revised contract progress.' },
  { code: 'SPR', number: 14, title: 'Subcontractor Progress Reconciliation', category: 'PERFORMANCE_INTEGRATION', description: 'Approved subcontract packages and accomplishments separated from client billing eligibility.' },
  { code: 'EVM', number: 15, title: 'Earned Value and Cost Performance Report', category: 'PERFORMANCE_INTEGRATION', description: 'Strictly cost-based PV, EV, AC, SV, CV, SPI, CPI using approved target cost baseline.' },
  { code: 'CSF', number: 16, title: 'Client-Specific Accomplishment Format', category: 'ACCOMPLISHMENT', description: 'Standardized client-ready summary combining contract, VO, accomplishment, and billing totals.' },
];

const money = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? 'RESTRICTED'
    : `PHP ${Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const num = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '0.00'
    : Number(v).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildAccomplishmentReportTable(
  snap: UnifiedProjectAccomplishmentSnapshot,
  reportCode: string,
  actorLabel: string
): { spec: CollectionReportTableSpec; fileSlug: string; isDraftWatermark: boolean } {
  const res = _buildAccomplishmentReportTableInner(snap, reportCode, actorLabel);
  return {
    ...res,
    spec: {
      key: 'collections_summary' as CollectionReportTableSpec['key'],
      ...res.spec,
    },
  };
}

function _buildAccomplishmentReportTableInner(
  snap: UnifiedProjectAccomplishmentSnapshot,
  reportCode: string,
  actorLabel: string
): { spec: Omit<CollectionReportTableSpec, 'key'>; fileSlug: string; isDraftWatermark: boolean } {
  const code = String(reportCode || 'SWA').toUpperCase();
  const def = ACCOMPLISHMENT_REPORT_CATALOG.find((r) => r.code === code) || ACCOMPLISHMENT_REPORT_CATALOG[0];
  const hasUnapproved = snap.accomplishments.some((a) => ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'].includes(a.status));
  const isDraftWatermark = snap.accomplishments.length === 0 || hasUnapproved;
  const docNum = `ERP-${def.code}-${snap.project.contractNumber || snap.project.id.slice(0, 8)}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const subtitle = `${snap.project.name} (${snap.project.contractNumber || snap.project.id}) | Doc: ${docNum} | Cutoff: ${snap.evmSchedule.effectiveCutoffDate}${isDraftWatermark ? ' | [DRAFT WATERMARK — CONTAINS PENDING/UNAPPROVED ITEMS]' : ' | [AUTHORITATIVE APPROVED LEDGER]'}`;
  const disclaimer = `Generated from authoritative OneSystemsERP ledger by ${actorLabel} | Signatories: Prepared By: ____________ | Verified By: ____________ | Approved By: ____________ (No fabricated signatures or client acceptance).`;

  switch (def.code) {
    case 'PAR': {
      return {
        fileSlug: `Progress_Accomplishment_Report_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Billing Period' },
            { label: 'Date' },
            { label: 'Items', align: 'right' },
            { label: 'Inspected' },
            { label: 'Approved Amt', align: 'right' },
            { label: 'Status' },
          ],
          rows: snap.accomplishments.map((a) => [
            a.billingPeriod,
            a.accomplishmentDate.slice(0, 10),
            String(a.itemCount),
            `${a.verifiedItemCount}/${a.itemCount}`,
            money(a.approvedAmount ?? a.claimedAmount),
            a.status,
          ]),
          totalsRow: [
            'TOTAL APPROVED',
            '',
            String(snap.accomplishments.length),
            '',
            money(snap.kpis.approvedAccomplishmentValue),
            `${snap.kpis.approvedFinancialProgressPct.toFixed(2)}%`,
          ],
          disclaimer,
        },
      };
    }

    case 'QMS':
    case 'IAR': {
      const rows: string[][] = [];
      for (const acc of snap.accomplishments) {
        for (const l of acc.items) {
          rows.push([
            acc.billingPeriod,
            `${l.itemCode} - ${l.description.slice(0, 36)}`,
            `${num(l.claimedQuantity)} ${l.unit}`,
            l.verifiedQuantity !== null ? `${num(l.verifiedQuantity)} ${l.unit}` : 'PENDING',
            num(l.rejectedOrDeferredQuantity),
            l.approvedQuantity !== null ? `${num(l.approvedQuantity)} ${l.unit}` : 'PENDING',
            l.inspectorName || 'Awaiting Inspector',
            l.inspectionStatus,
          ]);
        }
      }
      return {
        fileSlug: `${def.code}_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Claim' },
            { label: 'BOQ Item' },
            { label: 'Claimed', align: 'right' },
            { label: 'Verified', align: 'right' },
            { label: 'Deferred/Rej', align: 'right' },
            { label: 'Approved', align: 'right' },
            { label: 'Inspector' },
            { label: 'Insp Status' },
          ],
          rows: rows.length ? rows : [['No accomplishment measurement rows recorded yet.', '', '', '', '', '', '', '']],
          disclaimer,
        },
      };
    }

    case 'PPR': {
      return {
        fileSlug: `Progress_Photo_Register_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Document / Evidence Ref' },
            { label: 'Category' },
            { label: 'Custody Status' },
            { label: 'Uploaded' },
          ],
          rows: snap.sourceDocuments.length
            ? snap.sourceDocuments.map((d) => [d.fileName, d.documentRole, d.status, d.uploadedAt.slice(0, 10)])
            : [['No photographic or source documents uploaded yet (zero fabricated photos).', '', '', '']],
          disclaimer,
        },
      };
    }

    case 'PVAR': {
      return {
        fileSlug: `Planned_vs_Actual_Progress_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Performance Indicator' },
            { label: 'Value', align: 'right' },
            { label: 'Basis / Notes' },
          ],
          rows: [
            ['Schedule Baseline', snap.evmSchedule.scheduleName || 'No Active Baseline', `Rev ${snap.evmSchedule.baselineRevision} (${snap.evmSchedule.scheduleStatus || 'N/A'})`],
            ['Planned Physical Progress', snap.evmSchedule.plannedPhysicalProgressPct !== null ? `${snap.evmSchedule.plannedPhysicalProgressPct.toFixed(2)}%` : 'Insufficient baseline data', `Cutoff ${snap.evmSchedule.effectiveCutoffDate}`],
            ['Actual Verified Physical Progress', `${snap.evmSchedule.actualVerifiedPhysicalProgressPct.toFixed(2)}%`, 'Derived from approved BOQ accomplishments'],
            ['Approved Financial Progress', `${snap.kpis.approvedFinancialProgressPct.toFixed(2)}%`, `Approved ${money(snap.kpis.approvedAccomplishmentValue)} / Revised ${money(snap.kpis.revisedApprovedContractAmount)}`],
            ['Schedule Variance (Physical)', snap.evmSchedule.scheduleVariancePct !== null ? `${snap.evmSchedule.scheduleVariancePct.toFixed(2)}%` : 'N/A', `Delayed Activities: ${snap.evmSchedule.delayedActivitiesCount}/${snap.evmSchedule.totalActivitiesCount}`],
          ],
          disclaimer,
        },
      };
    }

    case 'PBS':
    case 'CPBS':
    case 'RET':
    case 'ADV':
    case 'BCS': {
      return {
        fileSlug: `${def.code}_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark: snap.billings.some((b) => ['DRAFT', 'SUBMITTED'].includes(b.status)),
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Billing No.' },
            { label: 'Date' },
            { label: 'Previous', align: 'right' },
            { label: 'Current Gross', align: 'right' },
            { label: 'Retention', align: 'right' },
            { label: 'WHT', align: 'right' },
            { label: 'Adv Recovery', align: 'right' },
            { label: 'Net Due', align: 'right' },
            { label: 'Collected', align: 'right' },
            { label: 'Outstanding', align: 'right' },
            { label: 'Status' },
          ],
          rows: snap.billings.length
            ? snap.billings.map((b) => [
                b.billingNumber,
                b.billingDate.slice(0, 10),
                money(b.previousBillingAmount),
                money(b.grossBillingAmount),
                money(b.retentionAmount),
                money(b.withholdingTaxAmount),
                money(b.advanceRecoveryAmount),
                money(b.netAmountDue),
                money(b.collectedAmount),
                money(b.outstandingBalance),
                b.status,
              ])
            : [['No progress billings recorded yet.', '', '', '', '', '', '', '', '', '', '']],
          totalsRow: [
            'TOTAL',
            '',
            '',
            money(snap.kpis.grossBilledAmount),
            money(snap.kpis.retentionHeld),
            '',
            money(snap.kpis.totalAdvanceRecovered),
            money(snap.kpis.netAmountDue),
            money(snap.kpis.totalCollected),
            money(snap.kpis.outstandingReceivables),
            '',
          ],
          disclaimer,
        },
      };
    }

    case 'VOAS': {
      const voLines = snap.boqItems.filter((b) => Math.abs(b.approvedVoQuantity) > 0.0001);
      return {
        fileSlug: `Variation_Order_Accomplishment_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'BOQ Code' },
            { label: 'Description' },
            { label: 'Original Qty', align: 'right' },
            { label: 'Approved VO Qty', align: 'right' },
            { label: 'Revised Qty', align: 'right' },
            { label: 'Approved Accomp.', align: 'right' },
            { label: 'Revised Contract', align: 'right' },
          ],
          rows: voLines.length
            ? voLines.map((b) => [
                b.itemCode,
                b.description.slice(0, 42),
                num(b.originalQuantity),
                num(b.approvedVoQuantity),
                num(b.revisedContractQuantity),
                num(b.previousApprovedQuantity),
                money(b.revisedContractAmount),
              ])
            : [
                [
                  'SUMMARY',
                  `Approved VOs: ${snap.crossModule.approvedVariationOrdersCount}`,
                  money(snap.kpis.originalContractAmount),
                  money(snap.crossModule.netApprovedVariationAmount),
                  money(snap.kpis.revisedApprovedContractAmount),
                  money(snap.kpis.approvedAccomplishmentValue),
                  `${snap.kpis.approvedFinancialProgressPct.toFixed(2)}%`,
                ],
              ],
          disclaimer,
        },
      };
    }

    case 'SPR': {
      return {
        fileSlug: `Subcontractor_Reconciliation_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Subcontract Control Metric' },
            { label: 'Value', align: 'right' },
            { label: 'Governance Rule' },
          ],
          rows: [
            ['Approved Subcontract Packages', String(snap.crossModule.subcontractPackagesCount), 'Tracked independently from client billing'],
            ['Approved Subcontract Contract Value', money(snap.crossModule.subcontractApprovedContractTotal), 'Internal contractor cost obligation'],
            ['Approved Subcontract Accomplishment', money(snap.crossModule.subcontractApprovedAccomplishmentTotal), 'Never auto-recognized as client-accepted work'],
            ['Client Approved Accomplishment', money(snap.kpis.approvedAccomplishmentValue), 'Authoritative client-facing progress'],
            ['Job Orders Linked', String(snap.crossModule.jobOrdersCount), 'Completed/accepted job orders'],
          ],
          disclaimer,
        },
      };
    }

    case 'EVM': {
      const e = snap.evmSchedule;
      return {
        fileSlug: `EVM_Cost_Performance_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'EVM / Cost Metric' },
            { label: 'Value', align: 'right' },
            { label: 'Cost-Based Governance Basis' },
          ],
          rows: [
            ['EVM Status', e.evmStatusLabel, e.basisNote],
            ['Target Direct Cost Budget', money(e.targetDirectCostBudget), 'Approved Contractor Target Budget (Cost Layer)'],
            ['Target Total Cost Budget (BAC)', money(e.targetTotalCostBudget), 'Separated from Client Selling Contract'],
            ['Planned Value (PV)', e.pv !== null ? money(e.pv) : 'Insufficient baseline data', 'BAC x Planned %'],
            ['Earned Value (EV)', e.ev !== null ? money(e.ev) : 'Insufficient baseline data', 'BAC x Verified Physical %'],
            ['Actual Cost (AC)', e.ac !== null ? money(e.ac) : 'Insufficient baseline data', 'Eligible Payroll + Equipment + Expenses + Subcontracts'],
            ['Schedule Variance (SV = EV - PV)', e.sv !== null ? money(e.sv) : 'Insufficient baseline data', e.spi !== null ? `SPI = ${e.spi.toFixed(2)}` : 'SPI = N/A'],
            ['Cost Variance (CV = EV - AC)', e.cv !== null ? money(e.cv) : 'Insufficient baseline data', e.cpi !== null ? `CPI = ${e.cpi.toFixed(2)}` : 'CPI = N/A'],
            ['Estimate at Completion (EAC = BAC / CPI)', e.eac !== null ? money(e.eac) : 'N/A', 'Cost-based completion forecast'],
            ['Committed Costs (Active POs)', money(e.committedCost), 'Commitment Ledger'],
          ],
          disclaimer,
        },
      };
    }

    case 'CSF': {
      return {
        fileSlug: `Client_Accomplishment_Summary_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'Contract & Financial Summary Line' },
            { label: 'Amount / Value', align: 'right' },
          ],
          rows: [
            ['Original Contract Amount', money(snap.kpis.originalContractAmount)],
            ['Net Approved Variation Orders', money(snap.crossModule.netApprovedVariationAmount)],
            ['Revised Approved Contract Amount', money(snap.kpis.revisedApprovedContractAmount)],
            ['Verified Physical Progress', `${snap.kpis.actualVerifiedPhysicalProgressPct.toFixed(2)}%`],
            ['Approved Accomplishment Value', money(snap.kpis.approvedAccomplishmentValue)],
            ['Approved Unbilled Amount', money(snap.kpis.approvedUnbilledAmount)],
            ['Gross Billed Amount', money(snap.kpis.grossBilledAmount)],
            ['Retention Held', money(snap.kpis.retentionHeld)],
            ['Net Amount Due', money(snap.kpis.netAmountDue)],
            ['Total Collected', money(snap.kpis.totalCollected)],
            ['Outstanding Receivables', money(snap.kpis.outstandingReceivables)],
          ],
          disclaimer,
        },
      };
    }

    default: {
      return {
        fileSlug: `${def.code}_${snap.project.contractNumber || snap.project.id.slice(0, 8)}`,
        isDraftWatermark,
        spec: {
          title: def.title,
          subtitle,
          columns: [
            { label: 'BOQ Code' },
            { label: 'Description' },
            { label: 'Unit' },
            { label: 'Revised Qty', align: 'right' },
            { label: 'Approved Qty', align: 'right' },
            { label: 'Remaining', align: 'right' },
            { label: 'Cum. %', align: 'right' },
            { label: 'Contract Rate', align: 'right' },
            { label: 'Approved Value', align: 'right' },
          ],
          rows: snap.boqItems.map((b) => [
            b.itemCode,
            b.description.slice(0, 44),
            b.unit,
            num(b.revisedContractQuantity),
            num(b.previousApprovedQuantity),
            num(b.remainingEligibleQuantity),
            `${b.cumulativePercentage.toFixed(2)}%`,
            money(b.unitRate),
            money(b.approvedAmountToDate),
          ]),
          totalsRow: [
            'TOTAL',
            `${snap.boqItems.length} BOQ Items`,
            '',
            '',
            '',
            '',
            `${snap.kpis.actualVerifiedPhysicalProgressPct.toFixed(2)}%`,
            money(snap.kpis.revisedApprovedContractAmount),
            money(snap.kpis.approvedAccomplishmentValue),
          ],
          disclaimer,
        },
      };
    }
  }
}
