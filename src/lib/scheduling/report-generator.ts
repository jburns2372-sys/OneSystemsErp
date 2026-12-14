/**
 * Standardized Scheduling Report Generator (ALL 24 Distinct Outputs: 13 Initial Planning + 11 Continuous Control)
 *
 * Uses one authoritative LiveScheduleProjectionResult + ProjectSchedulingStudy so every
 * report matches the dashboard and database identically, includes mandatory provenance
 * headers, sanitizes formula-injection prefixes on Excel export, and enforces strict
 * separation between Earned Value, Planned Financial, Forecast Billing, Approved Billing,
 * Actual Project Costs, and Actual Collections.
 */

import ExcelJS from 'exceljs';
import type { LiveScheduleProjectionResult } from './live-schedule-engine';
import type { ProjectSchedulingStudy } from './document-intelligence-study';
import {
  SCHEDULING_REPORT_CATALOG,
  type GeneratedSchedulingReport,
  type SchedulingReportCatalogItem,
  type SchedulingReportCategory,
} from './report-catalog';

export {
  SCHEDULING_REPORT_CATALOG,
  type GeneratedSchedulingReport,
  type SchedulingReportCatalogItem,
  type SchedulingReportCategory,
};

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
    approvedBoqVersion:
      study.lockedBoqVersionId || (study.boqLocked ? 'LOCKED_WORKSPACE_BOQ' : 'PRELIMINARY_UNLOCKED'),
    scheduleVersion: `${live.baselineCode || 'DRAFT'} / ${live.revisionCode || 'REV-001'} (${live.scheduleName})`,
    approvalStatus: live.workflowStatus,
    reportingCutoff: live.reportingDate,
    lastSyncedAt: live.lastSyncedAt ?? 'Unverified',
    actualVsForecastDisclosure:
      'Actual progress is strictly derived from APPROVED/BILLED Accomplishments. Forecast completion and future billing are provisional projections and do not alter official contractual deadlines or ledgers.',
    assumptionsAndLimitations: [
      live.financialAssumptionsDisclosure,
      ...study.planningAssumptions,
      ...live.dataLimitations,
      live.workforceAvailabilityNote,
    ],
  };

  let columns: string[] = [];
  let rows: Array<Record<string, string | number | null>> = [];
  const summaryNotes: string[] = [];

  switch (catalogItem.id) {
    // 01. Project Execution Strategy
    case 'execution-strategy':
      columns = ['Attribute', 'Value', 'Source / Basis'];
      rows = [
        { Attribute: 'Primary Classification', Value: study.classification.primaryType, 'Source / Basis': `Execution Method Library v${study.classification.methodLibraryVersion}` },
        { Attribute: 'Detected Disciplines', Value: study.classification.detectedDisciplines.join(', '), 'Source / Basis': `Confidence: ${study.classification.confidence}` },
        { Attribute: 'Selected Execution Phases', Value: study.classification.selectedPhases.join(', '), 'Source / Basis': 'Dynamic scope-driven phase selection (non-applicable phases pruned)' },
        { Attribute: 'Detected Work Areas / Fronts', Value: (study.detectedWorkAreas ?? []).join(', ') || 'Single Site Front', 'Source / Basis': 'Extracted from project documents & BOQ sections' },
        { Attribute: 'Extracted Document Requirements', Value: (study.extractedRequirements ?? []).length, 'Source / Basis': 'Deep document content inspection (EXTRACTED_DOCUMENT_REQUIREMENT)' },
        { Attribute: 'Project Sector', Value: study.projectSector || 'Pending', 'Source / Basis': 'Project Profile' },
        { Attribute: 'Project Manager', Value: study.managerName || 'Unassigned', 'Source / Basis': 'Project Profile' },
        { Attribute: 'Total Priced BOQ Items', Value: study.boqItems.length, 'Source / Basis': 'Authoritative Working BOQ' },
      ];
      break;

    // 02. Schedule Basis and Assumptions Report
    case 'schedule-basis':
      columns = ['Category', 'Document / Evidence', 'Source Location', 'Authority Level', 'Detail / Highlights'];
      rows = [
        ...study.sourceDocuments.map((d) => ({
          Category: `SOURCE_DOC (${d.documentRole})`,
          'Document / Evidence': d.fileName,
          'Source Location': `SHA:${d.sha256Prefix} (${d.inspectedSectionsCount ?? 0} sections / ${d.inspectedRowsCount ?? 0} rows)`,
          'Authority Level': d.authorityLevel,
          'Detail / Highlights': d.extractedHighlights.join('; ') || 'Stored immutable reference',
        })),
        ...(study.extractedRequirements ?? []).map((req) => ({
          Category: req.category,
          'Document / Evidence': req.fileName,
          'Source Location': `${req.sourceLocation} (doc:${req.documentId.slice(0, 8)})`,
          'Authority Level': req.authorityLevel,
          'Detail / Highlights': `${req.title} — ${req.detail}`,
        })),
      ];
      if (rows.length === 0) {
        rows.push({
          Category: 'PROJECT_PROFILE',
          'Document / Evidence': 'Project Profile Only',
          'Source Location': 'Project Record',
          'Authority Level': study.timelineAuthority,
          'Detail / Highlights': 'No immutable source documents uploaded yet',
        });
      }
      summaryNotes.push(
        ...study.conflicts.map(
          (c) => `CONFLICT [${c.field}]: Profile=${c.profileValue} vs Document=${c.documentValue} (${c.resolutionGuidance})`
        )
      );
      break;

    // 03. Initial Project Master Schedule
    case 'initial-master-schedule':
      columns = [
        'WBS Phase',
        'Code',
        'Activity',
        'Discipline',
        'Type',
        'Planned Duration (d)',
        'Weight %',
        'Allocated (PHP)',
        'Baseline Start',
        'Baseline Finish',
        'Critical',
      ];
      rows = live.activities.map((a) => ({
        'WBS Phase': a.wbsName,
        Code: a.activityCode,
        Activity: a.name,
        Discipline: a.discipline,
        Type: a.activityType,
        'Planned Duration (d)': a.plannedDuration,
        'Weight %': a.plannedWeight,
        'Allocated (PHP)': a.allocatedAmount,
        'Baseline Start': a.baselineStartDate || 'Pending',
        'Baseline Finish': a.baselineFinishDate || 'Pending',
        Critical: a.isLiveCritical ? 'YES' : 'NO',
      }));
      break;

    // 04. Work Breakdown Structure (WBS)
    case 'wbs-register': {
      columns = [
        'WBS Node',
        'Activity Count',
        'Billable Activities',
        'Total Weight %',
        'Total Allocated (PHP)',
        'Earliest Baseline Start',
        'Latest Baseline Finish',
        'Weighted Actual %',
      ];
      const byWbs = new Map<
        string,
        {
          count: number;
          billable: number;
          weight: number;
          alloc: number;
          earned: number;
          minStart: string | null;
          maxFinish: string | null;
        }
      >();
      for (const a of live.activities) {
        const key = a.wbsName || 'Unassigned Phase';
        const cur = byWbs.get(key) ?? {
          count: 0,
          billable: 0,
          weight: 0,
          alloc: 0,
          earned: 0,
          minStart: null,
          maxFinish: null,
        };
        cur.count += 1;
        if (a.isBillable) cur.billable += 1;
        cur.weight += a.plannedWeight;
        cur.alloc += a.allocatedAmount;
        cur.earned += a.earnedValueAmount;
        if (a.baselineStartDate && (!cur.minStart || a.baselineStartDate < cur.minStart)) cur.minStart = a.baselineStartDate;
        if (a.baselineFinishDate && (!cur.maxFinish || a.baselineFinishDate > cur.maxFinish)) cur.maxFinish = a.baselineFinishDate;
        byWbs.set(key, cur);
      }
      rows = Array.from(byWbs.entries()).map(([wbsName, agg]) => ({
        'WBS Node': wbsName,
        'Activity Count': agg.count,
        'Billable Activities': agg.billable,
        'Total Weight %': Number(agg.weight.toFixed(2)),
        'Total Allocated (PHP)': Number(agg.alloc.toFixed(2)),
        'Earliest Baseline Start': agg.minStart || 'Pending',
        'Latest Baseline Finish': agg.maxFinish || 'Pending',
        'Weighted Actual %': agg.alloc > 0 ? Number(((agg.earned / agg.alloc) * 100).toFixed(2)) : 0,
      }));
      break;
    }

    // 05. Activity and Dependency Register
    case 'activity-dependency-register': {
      columns = [
        'Predecessor Code',
        'Predecessor Activity',
        'Relationship',
        'Lag (d)',
        'Successor Code',
        'Successor Activity',
        'Successor Float (d)',
        'Remarks',
      ];
      const actMap = new Map(live.activities.map((a) => [a.activityId, a]));
      rows = (live.dependencies ?? []).map((d) => ({
        'Predecessor Code': d.predecessorCode,
        'Predecessor Activity': d.predecessorName,
        Relationship: d.type,
        'Lag (d)': d.lagDays,
        'Successor Code': d.successorCode,
        'Successor Activity': d.successorName,
        'Successor Float (d)': actMap.get(d.successorId)?.liveTotalFloat ?? 0,
        Remarks: d.remarks || 'Logical technical dependency',
      }));
      if (rows.length === 0) {
        rows.push({
          'Predecessor Code': 'N/A',
          'Predecessor Activity': 'No dependencies recorded on this schedule',
          Relationship: 'N/A',
          'Lag (d)': 0,
          'Successor Code': 'N/A',
          'Successor Activity': 'Generate or link dependencies',
          'Successor Float (d)': 0,
          Remarks: 'Single-activity or unlinked draft',
        });
      }
      break;
    }

    // 06. Gantt Chart Schedule Table
    case 'gantt-summary':
      columns = [
        'WBS Phase',
        'Code',
        'Activity',
        'Baseline Bar Window',
        'Forecast Bar Window',
        'Planned (d)',
        'Remaining (d)',
        'Actual % (System)',
        'Critical Bar',
        'Status',
      ];
      rows = live.activities.map((a) => ({
        'WBS Phase': a.wbsName,
        Code: a.activityCode,
        Activity: a.name,
        'Baseline Bar Window': `${a.baselineStartDate || 'Pending'} -> ${a.baselineFinishDate || 'Pending'}`,
        'Forecast Bar Window': `${a.forecastStartDate || 'Pending'} -> ${a.forecastFinishDate || 'Pending'}`,
        'Planned (d)': a.plannedDuration,
        'Remaining (d)': a.remainingDurationDays,
        'Actual % (System)': a.systemDerivedProgressPct,
        'Critical Bar': a.isLiveCritical ? 'CRITICAL' : a.liveTotalFloat <= 5 ? 'NEAR-CRITICAL' : 'STANDARD',
        Status: a.derivedStatus,
      }));
      break;

    // 07. PERT/CPM and Critical Path Report
    case 'pert-cpm-critical-path':
      columns = [
        'Code',
        'Activity',
        'Discipline',
        'Planned (d)',
        'Remaining (d)',
        'Total Float (d)',
        'Free Float (d)',
        'Criticality',
        'Baseline Finish',
        'Forecast Finish',
      ];
      rows = live.activities.map((a) => ({
        Code: a.activityCode,
        Activity: a.name,
        Discipline: a.discipline,
        'Planned (d)': a.plannedDuration,
        'Remaining (d)': a.remainingDurationDays,
        'Total Float (d)': a.liveTotalFloat,
        'Free Float (d)': a.liveFreeFloat,
        Criticality: a.isLiveCritical ? 'CRITICAL' : a.liveTotalFloat <= 5 ? 'NEAR-CRITICAL' : 'NON-CRITICAL',
        'Baseline Finish': a.baselineFinishDate || 'Pending',
        'Forecast Finish': a.forecastFinishDate || 'Pending',
      }));
      break;

    // 08. Contractual Milestone Schedule
    case 'contractual-milestones':
      columns = ['Milestone', 'Target Date', 'Actual / Forecast Date', 'Status', 'Authority Basis'];
      rows =
        (live.milestones ?? []).length > 0
          ? live.milestones.map((m) => ({
              Milestone: m.name,
              'Target Date': m.targetDate || 'Pending',
              'Actual / Forecast Date': m.actualDate || 'Pending',
              Status: m.status,
              'Authority Basis': 'Persisted ScheduleMilestone',
            }))
          : [
              {
                Milestone: 'Contractual Start / NTP',
                'Target Date': live.contractualStartDate || 'Pending',
                'Actual / Forecast Date': live.contractualStartDate || 'Pending',
                Status: live.contractualStartDate ? 'CONFIRMED' : 'PENDING',
                'Authority Basis': 'Project Profile',
              },
              {
                Milestone: 'Original Contractual Completion',
                'Target Date': live.originalContractualCompletionDate || 'Pending',
                'Actual / Forecast Date': live.liveForecastCompletionDate || 'Pending',
                Status: live.forecastDelayVsContractDays > 0 ? 'AT_RISK' : 'ON_TRACK',
                'Authority Basis': 'Project Profile vs Live CPM',
              },
              ...(live.revisedContractualCompletionDate
                ? [
                    {
                      Milestone: 'Revised Contractual Completion',
                      'Target Date': live.revisedContractualCompletionDate,
                      'Actual / Forecast Date': live.liveForecastCompletionDate || 'Pending',
                      Status: live.forecastDelayVsContractDays > 0 ? 'AT_RISK' : 'ON_TRACK',
                      'Authority Basis': 'Authorized Contractual Revision',
                    },
                  ]
                : []),
            ];
      break;

    // 09. Procurement and Materials Delivery Plan
    case 'procurement-delivery-plan':
      columns = ['Package / Item Code', 'Description', 'Lead Time (d)', 'Required Qty', 'Ordered %', 'Expected ETA', 'Readiness', 'Basis'];
      rows = [
        ...study.longLeadIndicators.map((l) => ({
          'Package / Item Code': l.itemCode,
          Description: l.description,
          'Lead Time (d)': l.suggestedLeadDays,
          'Required Qty': 'Per BOQ',
          'Ordered %': 'See Readiness',
          'Expected ETA': 'Supplier Quote Required',
          Readiness: 'LONG_LEAD_FLAGGED',
          Basis: l.reason,
        })),
        ...live.activities
          .filter((a) => a.activityType === 'PROCUREMENT' || a.isBillable)
          .map((a) => ({
            'Package / Item Code': a.activityCode,
            Description: a.name,
            'Lead Time (d)': a.plannedDuration,
            'Required Qty': a.resourceReadiness.requiredQty,
            'Ordered %': a.resourceReadiness.orderedPct,
            'Expected ETA': a.resourceReadiness.latestExpectedDeliveryDate || a.forecastStartDate || 'Not set',
            Readiness: a.resourceReadiness.readinessStatus,
            Basis: a.activityType === 'PROCUREMENT' ? 'Procurement Activity' : 'Billable Installation Package',
          })),
      ];
      break;

    // 10. Manpower and Equipment Requirements
    case 'manpower-equipment-plan':
      columns = [
        'Code',
        'Activity',
        'Discipline',
        'Planned Crew Count',
        'Verified Productivity (qty/d)',
        'Remaining Duration (d)',
        'Forecast Basis',
        'Status',
      ];
      rows = live.activities.map((a) => ({
        Code: a.activityCode,
        Activity: a.name,
        Discipline: a.discipline,
        'Planned Crew Count': a.crewCountAssumption ?? 'Unassigned',
        'Verified Productivity (qty/d)': a.verifiedDailyProductivity ?? 'Not set',
        'Remaining Duration (d)': a.remainingDurationDays,
        'Forecast Basis': a.remainingDurationBasis,
        Status: a.derivedStatus,
      }));
      summaryNotes.push(live.workforceAvailabilityNote);
      break;

    // 11. Planned Physical S-Curve
    case 'planned-physical-scurve':
      columns = ['Period', 'Period Start', 'Period End', 'Original Baseline Cumulative %', 'Current Baseline Cumulative %'];
      rows = live.sCurve.map((pt) => ({
        Period: pt.periodLabel,
        'Period Start': pt.periodStart,
        'Period End': pt.periodEnd,
        'Original Baseline Cumulative %': pt.originalBaselineCumulativePct,
        'Current Baseline Cumulative %': pt.currentBaselineCumulativePct,
      }));
      break;

    // 12. Planned Financial S-Curve
    case 'planned-financial-scurve': {
      columns = ['Period', 'Period Start', 'Period End', 'Planned Financial Incremental (PHP)', 'Planned Financial Cumulative (PHP)'];
      let prevCum = 0;
      rows = live.sCurve.map((pt) => {
        const inc = Number(Math.max(0, pt.plannedFinancialCumulative - prevCum).toFixed(2));
        prevCum = pt.plannedFinancialCumulative;
        return {
          Period: pt.periodLabel,
          'Period Start': pt.periodStart,
          'Period End': pt.periodEnd,
          'Planned Financial Incremental (PHP)': inc,
          'Planned Financial Cumulative (PHP)': pt.plannedFinancialCumulative,
        };
      });
      break;
    }

    // 13. Initial Billing and Cash Flow Forecast
    case 'initial-billing-cashflow':
      columns = [
        'Period',
        'Forecast Billing Gross (PHP)',
        'Retention % Applied',
        'WHT % Applied',
        'Forecast Net Collectible (PHP)',
        'Terms Status',
      ];
      rows = live.sCurve.map((pt) => ({
        Period: pt.periodLabel,
        'Forecast Billing Gross (PHP)': pt.forecastBillingIncremental,
        'Retention % Applied': live.appliedRetentionPct,
        'WHT % Applied': live.appliedWithholdingTaxPct,
        'Forecast Net Collectible (PHP)': pt.forecastNetCollectibleIncremental,
        'Terms Status': live.financialTermsStatus,
      }));
      summaryNotes.push(live.financialAssumptionsDisclosure);
      break;

    // 14. Live Working Schedule
    case 'live-working-schedule':
      columns = [
        'WBS Phase',
        'Code',
        'Activity',
        'Forecast Start',
        'Forecast Finish',
        'Actual % (System)',
        'Remaining (d)',
        'Duration Basis',
        'Float (d)',
        'Status',
        'Constraints',
      ];
      rows = live.activities.map((a) => ({
        'WBS Phase': a.wbsName,
        Code: a.activityCode,
        Activity: a.name,
        'Forecast Start': a.forecastStartDate || 'Pending',
        'Forecast Finish': a.forecastFinishDate || 'Pending',
        'Actual % (System)': a.systemDerivedProgressPct,
        'Remaining (d)': a.remainingDurationDays,
        'Duration Basis': a.remainingDurationBasis,
        'Float (d)': a.liveTotalFloat,
        Status: a.derivedStatus,
        Constraints: a.constraints.join('; ') || 'None',
      }));
      break;

    // 15. Baseline versus Live Schedule Comparison
    case 'baseline-vs-live':
      columns = [
        'Code',
        'Activity',
        'Baseline Start',
        'Baseline Finish',
        'Forecast Start',
        'Forecast Finish',
        'Variance (d)',
        'Variance Status',
        'Critical Impact',
      ];
      rows = live.activities.map((a) => ({
        Code: a.activityCode,
        Activity: a.name,
        'Baseline Start': a.baselineStartDate || 'Pending',
        'Baseline Finish': a.baselineFinishDate || 'Pending',
        'Forecast Start': a.forecastStartDate || 'Pending',
        'Forecast Finish': a.forecastFinishDate || 'Pending',
        'Variance (d)': a.scheduleVarianceDays,
        'Variance Status':
          a.scheduleVarianceDays < 0 ? 'BEHIND_BASELINE' : a.scheduleVarianceDays > 0 ? 'AHEAD_OF_BASELINE' : 'ON_BASELINE',
        'Critical Impact': a.isLiveCritical ? 'CRITICAL' : 'NON_CRITICAL',
      }));
      break;

    // 16. Actual Accomplishment Report
    case 'actual-accomplishment-report':
      columns = [
        'Code',
        'Activity',
        'Linked BOQ Codes',
        'Allocated (PHP)',
        'Actual % (System)',
        'Earned Value (PHP)',
        'Actual Start',
        'Actual Finish',
        'Attribution Status',
      ];
      rows = live.activities
        .filter((a) => a.isBillable || a.systemDerivedProgressPct > 0)
        .map((a) => ({
          Code: a.activityCode,
          Activity: a.name,
          'Linked BOQ Codes': a.linkedBoqCodes.join(', ') || 'Non-Billable',
          'Allocated (PHP)': a.allocatedAmount,
          'Actual % (System)': a.systemDerivedProgressPct,
          'Earned Value (PHP)': a.earnedValueAmount,
          'Actual Start': a.actualStartDate || 'Not started',
          'Actual Finish': a.actualFinishDate || 'In progress / open',
          'Attribution Status': a.hasAmbiguousBoqAllocation ? 'UNRESOLVED_ACTIVITY_ALLOCATION' : 'VERIFIED',
        }));
      if (live.unattributedSharedBoqEarnedValue > 0) {
        summaryNotes.push(
          `Unattributed shared-BOQ verified earned value preserved in project total: PHP ${live.unattributedSharedBoqEarnedValue.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
        );
      }
      break;

    // 17. Planned versus Actual S-Curve
    case 'planned-vs-actual-scurve':
      columns = [
        'Period',
        'Original Baseline %',
        'Current Baseline %',
        'Actual Verified %',
        'Variance vs Current (pp)',
        'Forecast Remaining %',
        'Planned Financial (PHP)',
        'Actual Earned (PHP)',
      ];
      rows = live.sCurve.map((pt) => ({
        Period: pt.periodLabel,
        'Original Baseline %': pt.originalBaselineCumulativePct,
        'Current Baseline %': pt.currentBaselineCumulativePct,
        'Actual Verified %': pt.actualVerifiedCumulativePct ?? 'Forecast',
        'Variance vs Current (pp)':
          pt.actualVerifiedCumulativePct !== null
            ? Number((pt.actualVerifiedCumulativePct - pt.currentBaselineCumulativePct).toFixed(2))
            : 'N/A',
        'Forecast Remaining %': pt.forecastRemainingCumulativePct,
        'Planned Financial (PHP)': pt.plannedFinancialCumulative,
        'Actual Earned (PHP)': pt.actualEarnedFinancialCumulative ?? 'Forecast',
      }));
      break;

    // 18. Forecast Completion and Critical Path Report
    case 'forecast-completion-cpm':
      columns = [
        'Code',
        'Activity',
        'Discipline',
        'Baseline Finish',
        'Forecast Finish',
        'Variance (d)',
        'Live Float (d)',
        'Critical Path',
        'Status',
      ];
      rows = live.activities
        .filter((a) => a.isLiveCritical || a.liveTotalFloat <= 5 || a.scheduleVarianceDays < 0)
        .map((a) => ({
          Code: a.activityCode,
          Activity: a.name,
          Discipline: a.discipline,
          'Baseline Finish': a.baselineFinishDate || 'Pending',
          'Forecast Finish': a.forecastFinishDate || 'Pending',
          'Variance (d)': a.scheduleVarianceDays,
          'Live Float (d)': a.liveTotalFloat,
          'Critical Path': a.isLiveCritical ? 'CRITICAL' : a.liveTotalFloat <= 5 ? 'NEAR-CRITICAL' : 'SLIPPED',
          Status: a.derivedStatus,
        }));
      summaryNotes.push(
        `Live Forecast Completion: ${live.liveForecastCompletionDate || 'Pending'} (${live.forecastDelayVsContractDays > 0 ? `+${live.forecastDelayVsContractDays}d past contractual target` : 'Within contractual target'}).`
      );
      break;

    // 19. Two-Week and Thirty-Day Look-Ahead
    case 'lookahead-14-30':
      columns = [
        'Window',
        'Code',
        'Activity',
        'Discipline',
        'Forecast Start',
        'Forecast Finish',
        'Status',
        'Material Readiness',
        'Critical',
        'Constraints',
      ];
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

    // 20. Procurement and Material Readiness Report
    case 'procurement-material-readiness':
      columns = [
        'Code',
        'Activity',
        'Required Qty',
        'Ordered %',
        'Delivered & Accepted %',
        'Issued %',
        'Installed (Verified) %',
        'Remaining Qty',
        'Readiness',
        'ETA',
      ];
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

    // 21. Delay and Constraint Register
    case 'delay-constraint-register':
      columns = [
        'Severity',
        'Category',
        'Activity',
        'Source Ref',
        'Reason',
        'Impact (d)',
        'Action Owner',
        'Recommended Action',
        'Status',
      ];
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

    // 22. Proposed Recovery Schedule
    case 'proposed-recovery-schedule':
      columns = [
        'Strategy',
        'Title',
        'Target Activities',
        'Est. Recovery (d)',
        'Cost / Resource Disclosure',
        'Assumptions',
        'Approval Required',
      ];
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

    // 23. Revised Schedule Comparison
    case 'revised-schedule-comparison':
      columns = ['Schedule Reference', 'Code / Version', 'Completion Date', 'Delta vs Original Contract', 'Governance Status'];
      rows = [
        {
          'Schedule Reference': 'Original Contractual Target',
          'Code / Version': live.originalContractDurationDays ? `${live.originalContractDurationDays} cal days` : 'Pending',
          'Completion Date': live.originalContractualCompletionDate || 'Pending',
          'Delta vs Original Contract': '0 d (Baseline Reference)',
          'Governance Status': 'CONTRACTUAL',
        },
        {
          'Schedule Reference': 'Original Approved Baseline',
          'Code / Version': live.originalBaselineCode || 'Not yet activated',
          'Completion Date': live.originalBaselineFinishDate || 'Pending',
          'Delta vs Original Contract': live.hasDistinctOriginalBaseline ? 'Preserved Distinct Original Baseline' : 'Matches Current Schedule',
          'Governance Status': live.hasDistinctOriginalBaseline ? 'LOCKED_ORIGINAL_BASELINE' : live.workflowStatus,
        },
        {
          'Schedule Reference': 'Current Active Baseline / Revision',
          'Code / Version': `${live.baselineCode || 'DRAFT'} / ${live.revisionCode || 'REV-001'}`,
          'Completion Date': live.baselineForecastFinishDate || 'Pending',
          'Delta vs Original Contract': `${live.forecastDelayVsBaselineDays >= 0 ? '+' : ''}${live.forecastDelayVsBaselineDays} d vs Live`,
          'Governance Status': live.workflowStatus,
        },
        {
          'Schedule Reference': 'Authorized Revised Contractual Target',
          'Code / Version': `${live.pendingVariationCount} pending VO(s)`,
          'Completion Date': live.revisedContractualCompletionDate || 'No authorized time extension',
          'Delta vs Original Contract': live.revisedContractualCompletionDate ? 'Authorized Revision' : 'Unchanged',
          'Governance Status': live.revisedContractualCompletionDate ? 'CONTRACTUAL_REVISION' : 'NONE',
        },
        {
          'Schedule Reference': 'Live Working Forecast',
          'Code / Version': `Freshness: ${live.freshness.status}`,
          'Completion Date': live.liveForecastCompletionDate || 'Pending',
          'Delta vs Original Contract':
            live.forecastDelayVsContractDays > 0 ? `+${live.forecastDelayVsContractDays} d overrun` : 'Within contractual target',
          'Governance Status': 'PROVISIONAL_DERIVED_FORECAST',
        },
      ];
      break;

    // 24. Consolidated Project Performance Report
    case 'consolidated-performance-report':
    default:
      columns = ['KPI / Metric', 'Value', 'Category / Reconciliation Source'];
      rows = [
        { 'KPI / Metric': 'Contractual Start Date', Value: live.contractualStartDate || 'Pending', 'Category / Reconciliation Source': 'Project Profile' },
        { 'KPI / Metric': 'Original Contractual Completion', Value: live.originalContractualCompletionDate || 'Pending', 'Category / Reconciliation Source': live.originalContractDurationDays ? `${live.originalContractDurationDays} calendar days` : 'Pending' },
        { 'KPI / Metric': 'Revised Contractual Completion', Value: live.revisedContractualCompletionDate || 'None', 'Category / Reconciliation Source': 'Authorized contractual revision only' },
        { 'KPI / Metric': 'Live Forecast Completion', Value: live.liveForecastCompletionDate || 'Pending', 'Category / Reconciliation Source': live.forecastDelayVsContractDays > 0 ? `+${live.forecastDelayVsContractDays}d past contractual target` : 'Within contractual target' },
        { 'KPI / Metric': 'Planned Progress (as of Cutoff)', Value: `${live.plannedProgressPctAsOfCutoff}%`, 'Category / Reconciliation Source': `Cutoff: ${live.reportingDate}` },
        { 'KPI / Metric': 'Actual Approved Progress', Value: `${live.actualApprovedProgressPct}%`, 'Category / Reconciliation Source': `Strictly system-derived (${live.unapprovedSubmittedProgressCount} unapproved submission(s) excluded)` },
        { 'KPI / Metric': 'Progress Variance', Value: `${live.progressVariancePctPoints >= 0 ? '+' : ''}${live.progressVariancePctPoints} pp`, 'Category / Reconciliation Source': live.schedulePerformanceIndex !== null ? `SPI: ${live.schedulePerformanceIndex}` : 'SPI: N/A' },
        { 'KPI / Metric': 'Revised Contract Amount (PHP)', Value: live.revisedContractAmount, 'Category / Reconciliation Source': `Original ${live.awardedContractAmount} + Approved VOs ${live.approvedVariationNetAmount}` },
        { 'KPI / Metric': 'Earned Value (PHP)', Value: live.earnedValueAmount, 'Category / Reconciliation Source': 'System-derived from verified BOQ accomplishments (distinct from Billing & Cost)' },
        { 'KPI / Metric': 'Approved Progress Billings (PHP)', Value: live.approvedBilledAmount, 'Category / Reconciliation Source': live.collectionsReconciliationSource },
        { 'KPI / Metric': 'Actual Collections (PHP)', Value: live.actualCollectedAmount, 'Category / Reconciliation Source': live.collectionsReconciliationSource },
        { 'KPI / Metric': 'Actual Project Cost to Date (PHP)', Value: live.actualProjectCostToDate, 'Category / Reconciliation Source': 'Approved/Recorded Expenses (strictly separate from Earned Value)' },
        { 'KPI / Metric': 'Open Constraints / Delays', Value: live.constraints.length, 'Category / Reconciliation Source': `${live.recoveryRecommendations.length} recovery option(s) available` },
        { 'KPI / Metric': 'Projection Freshness', Value: live.freshness.status, 'Category / Reconciliation Source': live.freshness.lastImpactEvent ? `Last event: ${live.freshness.lastImpactEvent}` : `Synced: ${live.lastSyncedAt}` },
      ];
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

  if (report.summaryNotes.length > 0) {
    sheet.addRow([]);
    sheet.addRow(['Summary Notes:']);
    for (const note of report.summaryNotes) {
      sheet.addRow([sanitizeExcelCell(note)]);
    }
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
