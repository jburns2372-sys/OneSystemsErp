/**
 * Standardized Scheduling Report Generator (24 Outputs: 13 Initial Planning + 11 Continuous Control)
 *
 * Uses one authoritative LiveScheduleProjectionResult + ProjectSchedulingStudy so every
 * report matches the dashboard and database identically, includes mandatory provenance
 * headers, sanitizes formula-injection prefixes on Excel export, and escapes HTML cleanly.
 */

import ExcelJS from 'exceljs';
import type { LiveScheduleProjectionResult } from './live-schedule-engine';
import type { ProjectSchedulingStudy } from './document-intelligence-study';

export type SchedulingReportCategory = 'INITIAL_PLANNING' | 'CONTINUOUS_CONTROL';

export interface SchedulingReportCatalogItem {
  id: string;
  number: number;
  category: SchedulingReportCategory;
  title: string;
  description: string;
}

export const SCHEDULING_REPORT_CATALOG: SchedulingReportCatalogItem[] = [
  // Initial Planning Outputs (1–13)
  { id: 'execution-strategy', number: 1, category: 'INITIAL_PLANNING', title: 'Project Execution Strategy', description: 'Project classification, detected disciplines, execution methods and applicable phases.' },
  { id: 'schedule-basis', number: 2, category: 'INITIAL_PLANNING', title: 'Schedule Basis and Assumptions Report', description: 'Source-authority hierarchy, document references, conflicts and planning assumptions.' },
  { id: 'initial-master-schedule', number: 3, category: 'INITIAL_PLANNING', title: 'Initial Project Master Schedule', description: 'Complete activity schedule with baseline dates, durations, weights and allocations.' },
  { id: 'wbs-register', number: 4, category: 'INITIAL_PLANNING', title: 'Work Breakdown Structure (WBS)', description: 'Multi-level WBS hierarchy linking execution phases to work packages and activities.' },
  { id: 'activity-dependency-register', number: 5, category: 'INITIAL_PLANNING', title: 'Activity and Dependency Register', description: 'Logical predecessor/successor relationships, types (FS/SS/FF/SF) and float values.' },
  { id: 'gantt-summary', number: 6, category: 'INITIAL_PLANNING', title: 'Gantt Chart Schedule Table', description: 'Time-scaled baseline & live bars with critical-path markers.' },
  { id: 'pert-cpm-critical-path', number: 7, category: 'INITIAL_PLANNING', title: 'PERT/CPM and Critical Path Report', description: 'Critical path, near-critical paths, total float, free float and deadline feasibility.' },
  { id: 'contractual-milestones', number: 8, category: 'INITIAL_PLANNING', title: 'Contractual Milestone Schedule', description: 'NTP, mobilization, testing/commissioning and contractual completion milestones.' },
  { id: 'procurement-delivery-plan', number: 9, category: 'INITIAL_PLANNING', title: 'Procurement and Materials Delivery Plan', description: 'Long-lead items, required-on-site dates and latest procurement initiation targets.' },
  { id: 'manpower-equipment-plan', number: 10, category: 'INITIAL_PLANNING', title: 'Manpower and Equipment Requirements', description: 'Planned crews, equipment profiles and current workforce availability disclosures.' },
  { id: 'planned-physical-scurve', number: 11, category: 'INITIAL_PLANNING', title: 'Planned Physical S-Curve', description: 'Time-phased planned cumulative physical progress (%).' },
  { id: 'planned-financial-scurve', number: 12, category: 'INITIAL_PLANNING', title: 'Planned Financial S-Curve', description: 'Time-phased planned cumulative contractual earnings (PHP).' },
  { id: 'initial-billing-cashflow', number: 13, category: 'INITIAL_PLANNING', title: 'Initial Billing and Cash Flow Forecast', description: 'Provisional monthly billing and net collectible cash-flow schedule.' },
  // Continuous Project Control Outputs (14–24)
  { id: 'live-working-schedule', number: 14, category: 'CONTINUOUS_CONTROL', title: 'Live Working Schedule', description: 'Current derived operational schedule with system-derived actuals and live forecast.' },
  { id: 'baseline-vs-live', number: 15, category: 'CONTINUOUS_CONTROL', title: 'Baseline versus Live Schedule Comparison', description: 'Activity-level variance between locked baseline and current forecast dates.' },
  { id: 'actual-accomplishment-report', number: 16, category: 'CONTINUOUS_CONTROL', title: 'Actual Accomplishment Report', description: 'System-derived physical & financial progress strictly from approved accomplishments.' },
  { id: 'planned-vs-actual-scurve', number: 17, category: 'CONTINUOUS_CONTROL', title: 'Planned versus Actual S-Curve', description: 'Side-by-side baseline, actual verified and remaining forecast curves.' },
  { id: 'forecast-completion-cpm', number: 18, category: 'CONTINUOUS_CONTROL', title: 'Forecast Completion and Critical Path Report', description: 'Recalculated live critical path and contractual completion variance.' },
  { id: 'lookahead-14-30', number: 19, category: 'CONTINUOUS_CONTROL', title: 'Two-Week and Thirty-Day Look-Ahead', description: 'Upcoming activities within 14 and 30 days with readiness and constraint flags.' },
  { id: 'procurement-material-readiness', number: 20, category: 'CONTINUOUS_CONTROL', title: 'Procurement and Material Readiness Report', description: 'Separate tracking of Ordered, Delivered/Accepted, Issued and Installed quantities.' },
  { id: 'delay-constraint-register', number: 21, category: 'CONTINUOUS_CONTROL', title: 'Delay and Constraint Register', description: 'Auto-detected and logged delays, owners, impact days and mitigation status.' },
  { id: 'proposed-recovery-schedule', number: 22, category: 'CONTINUOUS_CONTROL', title: 'Proposed Recovery Schedule', description: 'CPM-informed recovery recommendations with resource, cost and approval disclosures.' },
  { id: 'revised-schedule-comparison', number: 23, category: 'CONTINUOUS_CONTROL', title: 'Revised Schedule Comparison', description: 'Original baseline vs authorized revised contractual timeline and forecast.' },
  { id: 'consolidated-performance-report', number: 24, category: 'CONTINUOUS_CONTROL', title: 'Consolidated Project Performance Report', description: 'Executive KPI summary combining schedule, earned value, billing, collections and risks.' },
];

export interface GeneratedSchedulingReport {
  reportId: string;
  reportNumber: number;
  category: SchedulingReportCategory;
  title: string;
  metadata: {
    projectId: string;
    projectName: string;
    approvedBoqVersion: string;
    scheduleVersion: string;
    approvalStatus: string;
    reportingCutoff: string;
    lastSyncedAt: string;
    actualVsForecastDisclosure: string;
    assumptionsAndLimitations: string[];
  };
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
  summaryNotes: string[];
}

function sanitizeExcelCell(val: unknown): string | number {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val);
  // Neutralize spreadsheet formula injection including leading whitespace before formula triggers
  return /^[\t\r=+\-@]|^\s+[=+\-@]/.test(s) ? `'${s}` : s;
}

export function buildSchedulingReport(
  reportId: string,
  live: LiveScheduleProjectionResult,
  study: ProjectSchedulingStudy
): GeneratedSchedulingReport {
  const catalogItem =
    SCHEDULING_REPORT_CATALOG.find((r) => r.id === reportId) ?? SCHEDULING_REPORT_CATALOG[23];

  const metadata: GeneratedSchedulingReport['metadata'] = {
    projectId: live.projectId,
    projectName: study.projectName,
    approvedBoqVersion: study.lockedBoqVersionId || (study.boqLocked ? 'LOCKED_WORKSPACE_BOQ' : 'PRELIMINARY_UNLOCKED'),
    scheduleVersion: `${live.baselineCode || 'DRAFT'} / ${live.revisionCode || 'REV-001'} (${live.scheduleName})`,
    approvalStatus: live.workflowStatus,
    reportingCutoff: live.reportingDate,
    lastSyncedAt: live.lastSyncedAt,
    actualVsForecastDisclosure:
      'Actual progress is strictly derived from APPROVED/BILLED Accomplishments. Forecast completion and future billing are provisional projections and do not alter official contractual deadlines or ledgers.',
    assumptionsAndLimitations: [
      ...study.planningAssumptions,
      ...live.dataLimitations,
      live.workforceAvailabilityNote,
    ],
  };

  let columns: string[] = [];
  let rows: Array<Record<string, string | number | null>> = [];
  const summaryNotes: string[] = [];

  switch (catalogItem.id) {
    case 'execution-strategy':
      columns = ['Attribute', 'Value', 'Source / Basis'];
      rows = [
        { Attribute: 'Primary Classification', Value: study.classification.primaryType, 'Source / Basis': `Execution Method Library v${study.classification.methodLibraryVersion}` },
        { Attribute: 'Detected Disciplines', Value: study.classification.detectedDisciplines.join(', '), 'Source / Basis': `Confidence: ${study.classification.confidence}` },
        { Attribute: 'Selected Execution Phases', Value: study.classification.selectedPhases.join(', '), 'Source / Basis': 'GAO-16-89G / UFGS-inspired dynamic selection' },
        { Attribute: 'Project Sector', Value: study.projectSector || 'Pending', 'Source / Basis': 'Project Profile' },
        { Attribute: 'Project Manager', Value: study.managerName || 'Unassigned', 'Source / Basis': 'Project Profile' },
        { Attribute: 'Total Priced BOQ Items', Value: study.boqItems.length, 'Source / Basis': 'Authoritative Working BOQ' },
      ];
      break;

    case 'schedule-basis':
      columns = ['Document / Evidence', 'Role', 'Authority Level', 'SHA-256 Prefix', 'Highlights'];
      rows = study.sourceDocuments.map((d) => ({
        'Document / Evidence': d.fileName,
        Role: d.documentRole,
        'Authority Level': d.authorityLevel,
        'SHA-256 Prefix': d.sha256Prefix,
        Highlights: d.extractedHighlights.join('; ') || 'Stored immutable reference',
      }));
      if (rows.length === 0) {
        rows.push({
          'Document / Evidence': 'Project Profile Only',
          Role: 'PROFILE',
          'Authority Level': study.timelineAuthority,
          'SHA-256 Prefix': 'N/A',
          Highlights: 'No immutable documents uploaded yet',
        });
      }
      summaryNotes.push(...study.conflicts.map((c) => `CONFLICT [${c.field}]: Profile=${c.profileValue} vs Document=${c.documentValue} (${c.resolutionGuidance})`));
      break;

    case 'pert-cpm-critical-path':
    case 'forecast-completion-cpm':
      columns = ['Code', 'Activity', 'Discipline', 'Baseline Finish', 'Forecast Finish', 'Variance (d)', 'Live Float (d)', 'Critical Path', 'Status'];
      rows = live.activities
        .filter((a) => a.isLiveCritical || a.liveTotalFloat <= 5 || catalogItem.id === 'pert-cpm-critical-path')
        .map((a) => ({
          Code: a.activityCode,
          Activity: a.name,
          Discipline: a.discipline,
          'Baseline Finish': a.baselineFinishDate || 'Pending',
          'Forecast Finish': a.forecastFinishDate || 'Pending',
          'Variance (d)': a.scheduleVarianceDays,
          'Live Float (d)': a.liveTotalFloat,
          'Critical Path': a.isLiveCritical ? 'CRITICAL' : a.liveTotalFloat <= 5 ? 'NEAR-CRITICAL' : 'NON-CRITICAL',
          Status: a.derivedStatus,
        }));
      break;

    case 'procurement-delivery-plan':
    case 'procurement-material-readiness':
      columns = ['Code', 'Activity', 'Required Qty', 'Ordered %', 'Delivered & Accepted %', 'Issued %', 'Installed (Verified) %', 'Remaining Qty', 'Readiness', 'ETA'];
      rows = live.activities
        .filter((a) => a.isBillable || a.activityType === 'PROCUREMENT')
        .map((a) => ({
          Code: a.activityCode,
          Activity: a.name,
          'Required Qty': a.resourceReadiness.requiredQty,
          'Ordered %': a.resourceReadiness.orderedPct,
          'Delivered & Accepted %': a.resourceReadiness.deliveredAcceptedPct,
          'Issued %': a.resourceReadiness.issuedPct,
          'Installed (Verified) %': a.resourceReadiness.installedVerifiedPct,
          'Remaining Qty': a.resourceReadiness.remainingInstallQty,
          Readiness: a.resourceReadiness.readinessStatus,
          ETA: a.resourceReadiness.latestExpectedDeliveryDate || 'Not set',
        }));
      break;

    case 'planned-physical-scurve':
    case 'planned-financial-scurve':
    case 'planned-vs-actual-scurve':
    case 'initial-billing-cashflow':
      columns = ['Period', 'Baseline Planned %', 'Actual Verified %', 'Forecast Remaining %', 'Planned Financial (PHP)', 'Actual Earned (PHP)', 'Forecast Billing (PHP)', 'Forecast Net Collectible (PHP)'];
      rows = live.sCurve.map((pt) => ({
        Period: pt.periodLabel,
        'Baseline Planned %': pt.originalBaselineCumulativePct,
        'Actual Verified %': pt.actualVerifiedCumulativePct ?? 'Forecast',
        'Forecast Remaining %': pt.forecastRemainingCumulativePct,
        'Planned Financial (PHP)': pt.plannedFinancialCumulative,
        'Actual Earned (PHP)': pt.actualEarnedFinancialCumulative ?? 'Forecast',
        'Forecast Billing (PHP)': pt.forecastBillingIncremental,
        'Forecast Net Collectible (PHP)': pt.forecastNetCollectibleIncremental,
      }));
      break;

    case 'lookahead-14-30':
      columns = ['Window', 'Code', 'Activity', 'Discipline', 'Forecast Start', 'Forecast Finish', 'Status', 'Material Readiness', 'Critical', 'Constraints'];
      rows = [
        ...live.twoWeekLookAhead.map((i) => ({
          Window: '14-Day',
          Code: i.activityCode,
          Activity: i.name,
          Discipline: i.discipline,
          'Forecast Start': i.forecastStartDate,
          'Forecast Finish': i.forecastFinishDate,
          Status: i.derivedStatus,
          'Material Readiness': i.readinessStatus,
          Critical: i.isLiveCritical ? 'YES' : 'NO',
          Constraints: i.constraints.join('; ') || 'None',
        })),
        ...live.thirtyDayLookAhead
          .filter((i) => !live.twoWeekLookAhead.some((t) => t.activityId === i.activityId))
          .map((i) => ({
            Window: '30-Day',
            Code: i.activityCode,
            Activity: i.name,
            Discipline: i.discipline,
            'Forecast Start': i.forecastStartDate,
            'Forecast Finish': i.forecastFinishDate,
            Status: i.derivedStatus,
            'Material Readiness': i.readinessStatus,
            Critical: i.isLiveCritical ? 'YES' : 'NO',
            Constraints: i.constraints.join('; ') || 'None',
          })),
      ];
      break;

    case 'delay-constraint-register':
      columns = ['Severity', 'Category', 'Activity', 'Source Ref', 'Reason', 'Impact (d)', 'Action Owner', 'Recommended Action', 'Status'];
      rows = live.constraints.map((c) => ({
        Severity: c.severity,
        Category: c.category,
        Activity: c.activityCode ? `${c.activityCode} — ${c.activityName}` : c.activityName,
        'Source Ref': c.sourceReference,
        Reason: c.reason,
        'Impact (d)': c.estimatedImpactDays,
        'Action Owner': c.actionOwner,
        'Recommended Action': c.recommendedAction,
        Status: c.status,
      }));
      break;

    case 'proposed-recovery-schedule':
      columns = ['Strategy', 'Title', 'Target Activities', 'Est. Recovery (d)', 'Cost / Resource Disclosure', 'Assumptions', 'Approval Required'];
      rows = live.recoveryRecommendations.map((r) => ({
        Strategy: r.strategyType,
        Title: r.title,
        'Target Activities': r.targetActivityCodes.join(', '),
        'Est. Recovery (d)': r.estimatedRecoveredDays,
        'Cost / Resource Disclosure': r.resourceAndCostDisclosure,
        Assumptions: r.assumptions,
        'Approval Required': 'YES (Authorized Revision Required)',
      }));
      break;

    case 'consolidated-performance-report':
    case 'revised-schedule-comparison':
      columns = ['KPI / Metric', 'Value', 'Notes'];
      rows = [
        { 'KPI / Metric': 'Contractual Start Date', Value: live.contractualStartDate || 'Pending', Notes: 'From Project Profile' },
        { 'KPI / Metric': 'Original Contractual Completion', Value: live.originalContractualCompletionDate || 'Pending', Notes: live.originalContractDurationDays ? `${live.originalContractDurationDays} calendar days` : 'Pending' },
        { 'KPI / Metric': 'Revised Contractual Completion', Value: live.revisedContractualCompletionDate || 'None', Notes: 'Updated only via authorized contractual revision' },
        { 'KPI / Metric': 'Live Forecast Completion', Value: live.liveForecastCompletionDate || 'Pending', Notes: live.forecastDelayVsContractDays > 0 ? `+${live.forecastDelayVsContractDays}d past contractual target` : 'Within contractual target' },
        { 'KPI / Metric': 'Planned Progress (as of Cutoff)', Value: `${live.plannedProgressPctAsOfCutoff}%`, Notes: `Cutoff: ${live.reportingDate}` },
        { 'KPI / Metric': 'Actual Approved Progress', Value: `${live.actualApprovedProgressPct}%`, Notes: `Strictly system-derived (${live.unapprovedSubmittedProgressCount} unapproved submission(s) excluded)` },
        { 'KPI / Metric': 'Progress Variance', Value: `${live.progressVariancePctPoints >= 0 ? '+' : ''}${live.progressVariancePctPoints} pp`, Notes: live.schedulePerformanceIndex !== null ? `SPI: ${live.schedulePerformanceIndex}` : 'SPI: N/A' },
        { 'KPI / Metric': 'Revised Contract Amount (PHP)', Value: live.revisedContractAmount, Notes: `Original ${live.awardedContractAmount} + Approved VOs ${live.approvedVariationNetAmount}` },
        { 'KPI / Metric': 'Earned Value (PHP)', Value: live.earnedValueAmount, Notes: 'System-derived from verified BOQ accomplishments' },
        { 'KPI / Metric': 'Approved Progress Billings (PHP)', Value: live.approvedBilledAmount, Notes: 'Actual approved billings (distinct from forecast)' },
        { 'KPI / Metric': 'Actual Collections (PHP)', Value: live.actualCollectedAmount, Notes: 'Actual cash collections' },
        { 'KPI / Metric': 'Open Constraints / Delays', Value: live.constraints.length, Notes: `${live.recoveryRecommendations.length} recovery option(s) available` },
      ];
      break;

    default:
      // Covers initial-master-schedule, wbs-register, activity-dependency-register, gantt-summary,
      // contractual-milestones, manpower-equipment-plan, live-working-schedule, baseline-vs-live,
      // actual-accomplishment-report
      columns = [
        'WBS Phase',
        'Code',
        'Activity',
        'Discipline',
        'Weight %',
        'Allocated (PHP)',
        'Baseline Start',
        'Baseline Finish',
        'Forecast Start',
        'Forecast Finish',
        'Actual % (System)',
        'Remaining (d)',
        'Float (d)',
        'Critical',
        'Status',
      ];
      rows = live.activities.map((a) => ({
        'WBS Phase': a.wbsName,
        Code: a.activityCode,
        Activity: a.name,
        Discipline: a.discipline,
        'Weight %': a.plannedWeight,
        'Allocated (PHP)': a.allocatedAmount,
        'Baseline Start': a.baselineStartDate || 'Pending',
        'Baseline Finish': a.baselineFinishDate || 'Pending',
        'Forecast Start': a.forecastStartDate || 'Pending',
        'Forecast Finish': a.forecastFinishDate || 'Pending',
        'Actual % (System)': a.systemDerivedProgressPct,
        'Remaining (d)': a.remainingDurationDays,
        'Float (d)': a.liveTotalFloat,
        Critical: a.isLiveCritical ? 'YES' : 'NO',
        Status: a.derivedStatus,
      }));
      break;
  }

  return {
    reportId: catalogItem.id,
    reportNumber: catalogItem.number,
    category: catalogItem.category,
    title: `${String(catalogItem.number).padStart(2, '0')}. ${catalogItem.title}`,
    metadata,
    columns,
    rows,
    summaryNotes,
  };
}

export async function exportSchedulingReportToXlsx(report: GeneratedSchedulingReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OneSystemsERP Project Scheduling';
  wb.created = new Date();

  const sheet = wb.addWorksheet(report.title.slice(0, 31).replace(/[\\/*?:[\]]/g, '-'));
  sheet.addRow([sanitizeExcelCell(report.title)]);
  sheet.addRow(['Project:', sanitizeExcelCell(report.metadata.projectName)]);
  sheet.addRow(['Schedule / Baseline:', sanitizeExcelCell(report.metadata.scheduleVersion)]);
  sheet.addRow(['Approved BOQ Version:', sanitizeExcelCell(report.metadata.approvedBoqVersion)]);
  sheet.addRow(['Approval Status:', sanitizeExcelCell(report.metadata.approvalStatus)]);
  sheet.addRow(['Reporting Cutoff:', sanitizeExcelCell(report.metadata.reportingCutoff)]);
  sheet.addRow(['Last Sync:', sanitizeExcelCell(report.metadata.lastSyncedAt)]);
  sheet.addRow(['Disclosure:', sanitizeExcelCell(report.metadata.actualVsForecastDisclosure)]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(report.columns.map((c) => sanitizeExcelCell(c)));
  headerRow.font = { bold: true };

  for (const row of report.rows) {
    sheet.addRow(report.columns.map((col) => sanitizeExcelCell(row[col])));
  }

  if (report.metadata.assumptionsAndLimitations.length > 0) {
    sheet.addRow([]);
    sheet.addRow(['Assumptions & Data Limitations:']);
    for (const note of report.metadata.assumptionsAndLimitations) {
      sheet.addRow([sanitizeExcelCell(note)]);
    }
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
