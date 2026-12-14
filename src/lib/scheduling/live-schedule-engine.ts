/**
 * Automated Live Working Schedule & System-Derived Accomplishment Engine
 *
 * Strictly read-only projection over locked Original & Current Approved Baselines.
 * NEVER modifies locked baseline dates/durations/allocations, NEVER accepts manual
 * schedule percentages that contradict source transactions, NEVER auto-splits shared
 * BOQ accomplishments proportionally across activities, NEVER caps ahead-of-schedule
 * historical actual S-Curves, and NEVER equates purchased or delivered materials
 * with installed physical accomplishment.
 *
 * Authoritative ERP Sources:
 *  - Accomplishments (APPROVED / BILLED only, using actual accomplishmentDate — NOT approval date)
 *  - ScheduleProgressUpdate (Verified activity-specific attribution for shared BOQ items)
 *  - PurchaseOrderItem / DeliveryItem / IssuanceItem / ConsolidatedBOQItem / BOQMapping (Resource readiness)
 *  - EquipmentDeployment / EquipmentMaintenance (Downtime constraints on affected activities)
 *  - Worker / DailyTimeRecord (Workforce availability — NEVER counted as physical accomplishment)
 *  - VariationOrder (APPROVED scope changes vs PENDING provisional risk)
 *  - Billing / Payment / ProjectCollectionsOverlay / UboqTaxPricingProfile (Canonical Collections & tax terms)
 *  - Expense (Actual project costs — kept strictly separate from Earned Value, Billing & Collections)
 *  - ScheduleDelayRecord (Verified project constraints & delays)
 */

import { calculateCPM, resolveWorkingDayDates, type CPMActivity, type CPMDependency } from '@/lib/cpm-engine';
import { formatDateOnlyUtc, normalizeToUtcDateOnly } from '@/lib/projects/timeline';
import { loadProjectCollectionsOverlay } from '@/lib/collections/overlay-store';
import {
  staleSchedule,
  verifyProjection,
  type ProjectScheduleFreshnessState,
} from './live-sync-orchestrator';
import type { prisma as appPrisma } from '@/lib/prisma';

type SchedulingPrismaClient = typeof appPrisma;
const MS_PER_DAY = 86_400_000;

export type RemainingDurationBasis =
  | 'COMPLETED'
  | 'SUPPORTED_PRODUCTIVITY_FORECAST'
  | 'PROVISIONAL_PERCENTAGE_FALLBACK';

export interface ResourceReadinessSnapshot {
  orderedQty: number;
  deliveredAcceptedQty: number;
  reservedAvailableQty: number;
  issuedQty: number;
  installedVerifiedQty: number;
  requiredQty: number;
  orderedPct: number;
  deliveredAcceptedPct: number;
  issuedPct: number;
  installedVerifiedPct: number;
  remainingInstallQty: number;
  readinessStatus: 'READY' | 'PARTIAL' | 'SHORTAGE' | 'NOT_APPLICABLE';
  latestExpectedDeliveryDate: string | null;
}

export interface LiveActivityProjection {
  activityId: string;
  activityCode: string;
  name: string;
  wbsId: string | null;
  wbsName: string;
  discipline: string;
  activityType: string;
  isBillable: boolean;
  plannedWeight: number;
  allocatedAmount: number;
  crewCountAssumption: number | null;
  // Baseline dates (immutable once activated)
  baselineStartDate: string | null;
  baselineFinishDate: string | null;
  plannedDuration: number;
  // System-derived actuals (STRICTLY from APPROVED/BILLED Accomplishments)
  systemDerivedProgressPct: number;
  derivedStatus: 'NOT_STARTED' | 'READY_TO_START' | 'IN_PROGRESS' | 'AWAITING_INSPECTION' | 'BLOCKED' | 'COMPLETED';
  actualStartDate: string | null;
  actualFinishDate: string | null;
  earnedValueAmount: number;
  remainingDurationDays: number;
  remainingDurationBasis: RemainingDurationBasis;
  verifiedDailyProductivity: number | null;
  // Live recalculated forecast
  forecastStartDate: string | null;
  forecastFinishDate: string | null;
  scheduleVarianceDays: number; // negative = behind baseline
  liveTotalFloat: number;
  liveFreeFloat: number;
  isLiveCritical: boolean;
  isOutOfSequence: boolean;
  hasAmbiguousBoqAllocation: boolean;
  // Resource readiness (strictly distinct from installed progress!)
  resourceReadiness: ResourceReadinessSnapshot;
  constraints: string[];
  linkedBoqCodes: string[];
}

export interface AutoDetectedConstraint {
  id: string;
  category:
    | 'PROCUREMENT_DELAY'
    | 'MATERIAL_SHORTAGE'
    | 'PAYROLL_DELAY'
    | 'EQUIPMENT_DOWNTIME'
    | 'CRITICAL_SLIP'
    | 'INSPECTION_PENDING'
    | 'OUT_OF_SEQUENCE'
    | 'UNRESOLVED_ACTIVITY_ALLOCATION'
    | 'BOQ_ALLOCATION_AMBIGUITY'
    | 'VARIATION_SCOPE';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  activityId: string | null;
  activityCode: string | null;
  activityName: string;
  sourceReference: string;
  reason: string;
  requiredDate: string | null;
  expectedResolutionDate: string | null;
  estimatedImpactDays: number;
  actionOwner: string;
  recommendedAction: string;
  status: 'OPEN' | 'MONITORING';
}

export interface RecoveryRecommendation {
  id: string;
  title: string;
  strategyType:
    | 'PARALLEL_WORK_FRONT'
    | 'PARTIAL_DELIVERY'
    | 'LONG_LEAD_EXPEDITE'
    | 'CREW_AUGMENTATION'
    | 'NONCRITICAL_RESEQUENCE';
  targetActivityCodes: string[];
  estimatedRecoveredDays: number;
  resourceAndCostDisclosure: string;
  assumptions: string;
  requiresFormalApproval: true;
}

export interface LiveSCurvePoint {
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  originalBaselineCumulativePct: number;
  currentBaselineCumulativePct: number;
  actualVerifiedCumulativePct: number | null;
  forecastRemainingCumulativePct: number;
  plannedFinancialCumulative: number;
  actualEarnedFinancialCumulative: number | null;
  forecastBillingIncremental: number;
  forecastNetCollectibleIncremental: number;
}

export interface LookAheadActivityItem {
  activityId: string;
  activityCode: string;
  name: string;
  discipline: string;
  forecastStartDate: string;
  forecastFinishDate: string;
  derivedStatus: string;
  readinessStatus: string;
  isLiveCritical: boolean;
  constraints: string[];
}

export interface LiveDependencySummary {
  id: string;
  predecessorId: string;
  predecessorCode: string;
  predecessorName: string;
  successorId: string;
  successorCode: string;
  successorName: string;
  type: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
  remarks: string | null;
}

export interface LiveMilestoneSummary {
  id: string;
  name: string;
  targetDate: string | null;
  actualDate: string | null;
  status: string;
}

export interface LiveScheduleProjectionResult {
  projectId: string;
  scheduleId: string;
  scheduleName: string;
  workflowStatus: string;
  baselineCode: string | null;
  originalBaselineCode: string | null;
  hasDistinctOriginalBaseline: boolean;
  revisionCode: string | null;
  reportingDate: string;
  lastSyncedAt: string | null;
  freshness: ProjectScheduleFreshnessState;
  // Authoritative dates (distinct: contractual vs forecast!)
  contractualStartDate: string | null;
  originalContractDurationDays: number | null;
  originalContractualCompletionDate: string | null;
  revisedContractualCompletionDate: string | null;
  originalBaselineFinishDate: string | null;
  baselineForecastFinishDate: string | null;
  liveForecastCompletionDate: string | null;
  forecastDelayVsContractDays: number; // positive = forecast days past contractual target
  forecastDelayVsBaselineDays: number;
  // System-derived progress KPIs
  plannedProgressPctAsOfCutoff: number;
  actualApprovedProgressPct: number;
  unapprovedSubmittedProgressCount: number;
  progressVariancePctPoints: number; // actual - planned
  schedulePerformanceIndex: number | null;
  // Financial indicators (strictly separated: Earned Value != Planned Financial != Forecast Billing != Approved Billing != Actual Cost != Actual Collection!)
  awardedContractAmount: number;
  approvedVariationNetAmount: number;
  revisedContractAmount: number;
  pendingVariationCount: number;
  earnedValueAmount: number;
  unattributedSharedBoqEarnedValue: number;
  approvedBilledAmount: number;
  actualCollectedAmount: number;
  actualProjectCostToDate: number;
  financialTermsStatus: 'CONFIRMED_CONTRACTUAL' | 'PROVISIONAL_ASSUMPTION';
  appliedRetentionPct: number;
  appliedWithholdingTaxPct: number;
  financialAssumptionsDisclosure: string;
  collectionsReconciliationSource: string;
  // Operational breakdown
  activities: LiveActivityProjection[];
  dependencies: LiveDependencySummary[];
  milestones: LiveMilestoneSummary[];
  constraints: AutoDetectedConstraint[];
  recoveryRecommendations: RecoveryRecommendation[];
  sCurve: LiveSCurvePoint[];
  twoWeekLookAhead: LookAheadActivityItem[];
  thirtyDayLookAhead: LookAheadActivityItem[];
  // Honest disclosures
  dataLimitations: string[];
  workforceAvailabilityNote: string;
}

export interface PureLiveScheduleInput {
  projectId: string;
  reportingDate: Date;
  contractualStartDate: Date | null;
  originalContractDurationDays: number | null;
  originalContractualCompletionDate: Date | null;
  revisedContractualCompletionDate: Date | null;
  awardedContractAmount: number;
  /** Pass null/undefined when not contractually confirmed — engine marks PROVISIONAL_ASSUMPTION cleanly */
  retentionPct?: number | null;
  withholdingTaxPct?: number | null;
  retentionPctConfirmed?: boolean;
  withholdingTaxPctConfirmed?: boolean;
  /** Optional earliest original approved baseline (e.g. BL-001) kept strictly distinct from current baseline */
  originalBaselineCode?: string | null;
  originalBaselineActivities?: Array<{
    id: string;
    plannedWeight: number;
    allocatedAmount: number;
    baselineStartDate: Date | null;
    baselineFinishDate: Date | null;
  }>;
  schedule: {
    id: string;
    name: string;
    workflowStatus: string;
    baselineCode: string | null;
    revisionCode: string | null;
    baselineStartDate: Date | null;
    baselineFinishDate: Date | null;
    currentStartDate: Date | null;
    currentFinishDate: Date | null;
    workDaysConfig: string | null;
    holidays: string | null;
    activities: Array<{
      id: string;
      activityCode: string;
      name: string;
      wbsId: string | null;
      wbsName: string;
      discipline: string;
      activityType: string;
      plannedWeight: number;
      allocatedAmount: number;
      plannedDuration: number;
      crewCountAssumption?: number | null;
      /** Verified daily installation productivity (qty/working day); enables SUPPORTED_PRODUCTIVITY_FORECAST */
      verifiedDailyProductivity?: number | null;
      crewAvailabilityFactor?: number | null;
      baselineStartDate: Date | null;
      baselineFinishDate: Date | null;
      plannedStartDate: Date | null;
      plannedFinishDate: Date | null;
      boqAllocations: Array<{
        awardedBoqItemId: string;
        itemCode: string;
        allocatedQuantity: number;
        allocatedAmount: number;
      }>;
    }>;
    dependencies: Array<{
      id: string;
      predecessorId: string;
      successorId: string;
      type: 'FS' | 'SS' | 'FF' | 'SF';
      lagDays: number;
      remarks?: string | null;
    }>;
    milestones?: Array<{
      id: string;
      name: string;
      targetDate: Date | null;
      actualDate?: Date | null;
      status: string;
    }>;
  };
  /** ONLY APPROVED / BILLED accomplishment items — caller/engine filters out unapproved drafts! */
  accomplishments: Array<{
    id: string;
    status: string;
    accomplishmentDate: Date;
    items: Array<{
      boqItemId: string;
      currentQuantity: number;
      previousQuantity: number;
      /** Optional verified activity-specific attribution for shared BOQ items */
      activityId?: string | null;
    }>;
  }>;
  /** Optional ScheduleProgressUpdate records linking approved accomplishments to specific activities */
  activityProgressUpdates?: Array<{
    accomplishmentId: string;
    activityId: string;
    boqItemId?: string | null;
    actualQuantity: number;
    updateDate: Date;
  }>;
  /** Resource & operational signals mapped by BOQ item ID or general project scope */
  procurementByBoqId?: Record<
    string,
    {
      orderedQty: number;
      deliveredAcceptedQty: number;
      issuedQty: number;
      availableStockQty: number;
      latestExpectedDeliveryDate?: Date | null;
    }
  >;
  approvedVariationNetAmount?: number;
  pendingVariationCount?: number;
  approvedBilledAmount?: number;
  actualCollectedAmount?: number;
  actualProjectCostToDate?: number;
  collectionsReconciliationSource?: string;
  equipmentDowntimeConstraints?: Array<{
    equipmentName: string;
    affectedDiscipline: string;
    expectedResumeDate: Date | null;
    delayDays: number;
  }>;
  delayRecords?: Array<{
    id: string;
    activityId: string | null;
    category: string;
    cause: string;
    delayDays: number;
    impactToCriticalPath: boolean;
    approvalStatus: string;
  }>;
  overduePayroll?: boolean;
  equipmentUnavailable?: boolean;
  activeWorkerCount?: number | null;
  dataLimitations?: string[];
  freshness?: ProjectScheduleFreshnessState;
}

interface DatedEarnedEvent {
  workDate: Date;
  earnedAmount: number;
  weightPct: number;
}

/**
 * Pure deterministic Live Working Schedule engine — 100% testable with synthetic inputs
 * and guaranteed reproducible from authoritative source records.
 */
export function calculatePureLiveWorkingSchedule(input: PureLiveScheduleInput): LiveScheduleProjectionResult {
  const reportingUtc = normalizeToUtcDateOnly(input.reportingDate) ?? new Date();
  const reportingStr = formatDateOnlyUtc(reportingUtc);
  const dataLimitations = [...(input.dataLimitations ?? [])];

  // Financial terms transparency: NEVER silently claim fallback 10% / 2% are verified contractual terms!
  const hasConfirmedRetention =
    input.retentionPctConfirmed ?? (input.retentionPct !== null && input.retentionPct !== undefined);
  const hasConfirmedWht =
    input.withholdingTaxPctConfirmed ?? (input.withholdingTaxPct !== null && input.withholdingTaxPct !== undefined);
  const financialTermsStatus: 'CONFIRMED_CONTRACTUAL' | 'PROVISIONAL_ASSUMPTION' =
    hasConfirmedRetention && hasConfirmedWht ? 'CONFIRMED_CONTRACTUAL' : 'PROVISIONAL_ASSUMPTION';
  const appliedRetentionPct =
    input.retentionPct !== null && input.retentionPct !== undefined ? Number(input.retentionPct) : 0;
  const appliedWithholdingTaxPct =
    input.withholdingTaxPct !== null && input.withholdingTaxPct !== undefined ? Number(input.withholdingTaxPct) : 0;
  const financialAssumptionsDisclosure =
    financialTermsStatus === 'CONFIRMED_CONTRACTUAL'
      ? `Forecast net collectible applies confirmed project terms (Retention ${appliedRetentionPct}%, Withholding Tax ${appliedWithholdingTaxPct}%). Provisional forecast only; does not alter official billing/collections ledgers.`
      : `Contractual retention and/or withholding tax terms are not yet confirmed on this project (applying ${appliedRetentionPct}% retention / ${appliedWithholdingTaxPct}% WHT as PROVISIONAL_ASSUMPTION). Confirm contractual/tax terms in Project Collections or Project Profile before relying on net cash-flow forecasts.`;

  // 1) Separate APPROVED/BILLED accomplishments from unapproved submissions (NEVER include DRAFT/SUBMITTED/REJECTED!)
  const approvedStatuses = new Set(['APPROVED', 'BILLED', 'VERIFIED']);
  const approvedAccomplishments = input.accomplishments.filter((a) =>
    approvedStatuses.has(String(a.status || '').toUpperCase())
  );
  const unapprovedSubmittedProgressCount = input.accomplishments.filter((a) =>
    ['SUBMITTED', 'INSPECTED', 'PENDING', 'PENDING_APPROVAL'].includes(String(a.status || '').toUpperCase())
  ).length;

  // Index BOQ allocations across activities (detect shared BOQ items across >1 activities!)
  const boqAllocationCount = new Map<string, number>();
  const boqTotalAllocatedQty = new Map<string, number>();
  const boqTotalAllocatedAmt = new Map<string, number>();
  const boqItemCodeById = new Map<string, string>();
  const activityAllocByKey = new Map<string, { allocatedQuantity: number; allocatedAmount: number }>();

  const totalScheduleAllocatedAmt = input.schedule.activities.reduce(
    (s, a) => s + (a.allocatedAmount > 0 ? a.allocatedAmount : 0),
    0
  );
  const totalScheduleWeight = input.schedule.activities.reduce(
    (s, a) => s + (a.plannedWeight > 0 ? a.plannedWeight : 0),
    0
  );

  for (const act of input.schedule.activities) {
    for (const alloc of act.boqAllocations) {
      boqAllocationCount.set(alloc.awardedBoqItemId, (boqAllocationCount.get(alloc.awardedBoqItemId) ?? 0) + 1);
      boqTotalAllocatedQty.set(
        alloc.awardedBoqItemId,
        (boqTotalAllocatedQty.get(alloc.awardedBoqItemId) ?? 0) + Math.max(0, Number(alloc.allocatedQuantity || 0))
      );
      boqTotalAllocatedAmt.set(
        alloc.awardedBoqItemId,
        (boqTotalAllocatedAmt.get(alloc.awardedBoqItemId) ?? 0) + Math.max(0, Number(alloc.allocatedAmount || 0))
      );
      if (!boqItemCodeById.has(alloc.awardedBoqItemId)) {
        boqItemCodeById.set(alloc.awardedBoqItemId, alloc.itemCode);
      }
      activityAllocByKey.set(`${act.id}::${alloc.awardedBoqItemId}`, {
        allocatedQuantity: Math.max(0, Number(alloc.allocatedQuantity || 0)),
        allocatedAmount: Math.max(0, Number(alloc.allocatedAmount || 0)),
      });
    }
  }

  // Build verified activity-specific attribution map strictly from approved accomplishments + ScheduleProgressUpdate
  const approvedAccMap = new Map<string, Date | null>();
  const seenAccIds = new Set<string>();
  const boqApprovedQty = new Map<string, number>();
  const boqFirstWorkDate = new Map<string, Date>();
  const boqLastWorkDate = new Map<string, Date>();
  // Key: `${activityId}::${boqItemId}` -> verified net quantity attributed specifically to that activity
  const explicitActBoqQty = new Map<string, number>();
  const seenExplicitAttrKeys = new Set<string>();
  const explicitActFirstDate = new Map<string, Date>();
  const explicitActLastDate = new Map<string, Date>();
  // Chronological historical earned-value events (honors actual work date & negative reversals!)
  const datedEarnedEvents: DatedEarnedEvent[] = [];

  for (const acc of approvedAccomplishments) {
    if (seenAccIds.has(acc.id)) continue;
    seenAccIds.add(acc.id);
    const workDate = normalizeToUtcDateOnly(acc.accomplishmentDate);
    approvedAccMap.set(acc.id, workDate);

    for (const item of acc.items) {
      const qty = Number(item.currentQuantity || 0);
      if (qty === 0) continue;

      boqApprovedQty.set(item.boqItemId, (boqApprovedQty.get(item.boqItemId) ?? 0) + qty);

      if (workDate && qty > 0) {
        const prevMin = boqFirstWorkDate.get(item.boqItemId);
        if (!prevMin || workDate.getTime() < prevMin.getTime()) boqFirstWorkDate.set(item.boqItemId, workDate);
        const prevMax = boqLastWorkDate.get(item.boqItemId);
        if (!prevMax || workDate.getTime() > prevMax.getTime()) boqLastWorkDate.set(item.boqItemId, workDate);
      }

      if (item.activityId) {
        const k = `${item.activityId}::${item.boqItemId}`;
        seenExplicitAttrKeys.add(`${acc.id}::${k}`);
        explicitActBoqQty.set(k, (explicitActBoqQty.get(k) ?? 0) + qty);
        if (workDate && qty > 0) {
          const pMin = explicitActFirstDate.get(item.activityId);
          if (!pMin || workDate.getTime() < pMin.getTime()) explicitActFirstDate.set(item.activityId, workDate);
          const pMax = explicitActLastDate.get(item.activityId);
          if (!pMax || workDate.getTime() > pMax.getTime()) explicitActLastDate.set(item.activityId, workDate);
        }
      }

      // Record chronological BOQ-level earned value event for uncapped historical S-Curve (honors reversals!)
      if (workDate) {
        const totalQty = boqTotalAllocatedQty.get(item.boqItemId) ?? 0;
        const totalAmt = boqTotalAllocatedAmt.get(item.boqItemId) ?? 0;
        if (totalQty > 0 && totalAmt > 0) {
          const eventAmt = (qty / totalQty) * totalAmt;
          const eventWeightPct =
            totalScheduleAllocatedAmt > 0 ? (eventAmt / totalScheduleAllocatedAmt) * 100 : 0;
          datedEarnedEvents.push({
            workDate,
            earnedAmount: eventAmt,
            weightPct: eventWeightPct,
          });
        }
      }
    }
  }

  // Incorporate ScheduleProgressUpdate records ONLY when linked to an APPROVED/BILLED accomplishment
  for (const upd of input.activityProgressUpdates ?? []) {
    if (!approvedAccMap.has(upd.accomplishmentId)) continue;
    const updQty = Number(upd.actualQuantity || 0);
    if (updQty === 0) continue;
    const workDate = normalizeToUtcDateOnly(upd.updateDate) ?? approvedAccMap.get(upd.accomplishmentId) ?? null;

    let targetBoqId = upd.boqItemId ?? null;
    if (!targetBoqId) {
      const act = input.schedule.activities.find((a) => a.id === upd.activityId);
      if (act && act.boqAllocations.length === 1) {
        targetBoqId = act.boqAllocations[0].awardedBoqItemId;
      }
    }
    if (targetBoqId) {
      const k = `${upd.activityId}::${targetBoqId}`;
      if (seenExplicitAttrKeys.has(`${upd.accomplishmentId}::${k}`)) continue;
      seenExplicitAttrKeys.add(`${upd.accomplishmentId}::${k}`);
      explicitActBoqQty.set(k, (explicitActBoqQty.get(k) ?? 0) + updQty);
      if (workDate && updQty > 0) {
        const pMin = explicitActFirstDate.get(upd.activityId);
        if (!pMin || workDate.getTime() < pMin.getTime()) explicitActFirstDate.set(upd.activityId, workDate);
        const pMax = explicitActLastDate.get(upd.activityId);
        if (!pMax || workDate.getTime() > pMax.getTime()) explicitActLastDate.set(upd.activityId, workDate);
      }
    }
  }

  // Track attributed quantities per shared BOQ item so we detect unattributed shared BOQ progress cleanly
  const sharedBoqAttributedQty = new Map<string, number>();

  // Track shared stock consumption across competing activities so inventory is NEVER double-allocated
  const remainingStockByBoqId = new Map<string, number>();
  if (input.procurementByBoqId) {
    for (const [boqId, proc] of Object.entries(input.procurementByBoqId)) {
      remainingStockByBoqId.set(boqId, Math.max(0, Number(proc.availableStockQty || 0)));
    }
  }

  // 2) Compute per-activity system-derived actual accomplishment & separate resource readiness
  const constraints: AutoDetectedConstraint[] = [];
  // Project-wide risks have no activity linkage or verified duration. Never
  // infer installed quantities, lost days or paid amounts from these flags.
  for (const category of ['PAYROLL_DELAY', 'EQUIPMENT_DOWNTIME'] as const) {
    const payroll = category === 'PAYROLL_DELAY';
    if (!(payroll ? input.overduePayroll : input.equipmentUnavailable)) continue;
    constraints.push({
      id: category + '-' + input.projectId, category, severity: 'MEDIUM',
      activityId: null, activityCode: null, activityName: 'Project resources',
      sourceReference: payroll ? 'Overdue approved payroll' : 'Active equipment deployments',
      reason: payroll ? 'Outstanding payroll may affect workforce availability.' : 'Deployed equipment is unavailable.',
      requiredDate: null, expectedResolutionDate: null, estimatedImpactDays: 0,
      actionOwner: payroll ? 'Payroll' : 'Fleet Manager',
      recommendedAction: payroll ? 'Verify settlement before relying on crew availability.' : 'Confirm repair or replacement.',
      status: 'MONITORING',
    });
  }
  const prelimActivities: Array<{
    raw: PureLiveScheduleInput['schedule']['activities'][number];
    progressPct: number;
    actualStart: Date | null;
    actualFinish: Date | null;
    remainingDuration: number;
    remainingDurationBasis: RemainingDurationBasis;
    readiness: ResourceReadinessSnapshot;
    earnedValue: number;
    hasAmbiguousAlloc: boolean;
    activityConstraints: string[];
    earliestMaterialReadyDate: Date | null;
    extraDelayDays: number;
  }> = [];

  for (const act of input.schedule.activities) {
    const activityConstraints: string[] = [];
    let hasAmbiguousAlloc = false;
    let earliestMaterialReadyDate: Date | null = null;
    let extraDelayDays = 0;

    let totalRequiredQty = 0;
    let totalOrderedQty = 0;
    let totalDeliveredQty = 0;
    let totalReservedQty = 0;
    let totalIssuedQty = 0;
    let totalInstalledQty = 0;
    let weightedEarned = 0;
    let totalAllocValue = 0;
    let earliestWorkDate: Date | null = null;
    let latestWorkDate: Date | null = null;

    for (const alloc of act.boqAllocations) {
      const allocQty = Math.max(0, Number(alloc.allocatedQuantity || 0));
      const allocAmt = Math.max(0, Number(alloc.allocatedAmount || 0));
      totalRequiredQty += allocQty;
      totalAllocValue += allocAmt;

      const sharingCount = boqAllocationCount.get(alloc.awardedBoqItemId) ?? 1;
      const totalSharedQty = boqTotalAllocatedQty.get(alloc.awardedBoqItemId) ?? allocQty;
      const rawApprovedBoqQty = Math.max(0, boqApprovedQty.get(alloc.awardedBoqItemId) ?? 0);

      // STRICT §5 RULE: NEVER auto-split shared BOQ accomplishments proportionally across activities!
      let activityApprovedQty = 0;
      if (sharingCount > 1) {
        const explicitQty = Math.max(0, explicitActBoqQty.get(`${act.id}::${alloc.awardedBoqItemId}`) ?? 0);
        if (explicitQty > 0) {
          activityApprovedQty = allocQty > 0 ? Math.min(allocQty, explicitQty) : explicitQty;
          sharedBoqAttributedQty.set(
            alloc.awardedBoqItemId,
            (sharedBoqAttributedQty.get(alloc.awardedBoqItemId) ?? 0) + activityApprovedQty
          );
          const efw = explicitActFirstDate.get(act.id) ?? boqFirstWorkDate.get(alloc.awardedBoqItemId);
          const elw = explicitActLastDate.get(act.id) ?? boqLastWorkDate.get(alloc.awardedBoqItemId);
          if (efw && (!earliestWorkDate || efw.getTime() < earliestWorkDate.getTime())) earliestWorkDate = efw;
          if (elw && (!latestWorkDate || elw.getTime() > latestWorkDate.getTime())) latestWorkDate = elw;
        } else if (rawApprovedBoqQty > 0) {
          // Do NOT assign guessed progress to this activity — flag unresolved attribution if unattributed qty remains!
          hasAmbiguousAlloc = true;
        }
      } else {
        activityApprovedQty = allocQty > 0 ? Math.min(allocQty, rawApprovedBoqQty) : rawApprovedBoqQty;
        if (activityApprovedQty > 0) {
          const fw = boqFirstWorkDate.get(alloc.awardedBoqItemId);
          const lw = boqLastWorkDate.get(alloc.awardedBoqItemId);
          if (fw && (!earliestWorkDate || fw.getTime() < earliestWorkDate.getTime())) earliestWorkDate = fw;
          if (lw && (!latestWorkDate || lw.getTime() > latestWorkDate.getTime())) latestWorkDate = lw;
        }
      }

      totalInstalledQty += activityApprovedQty;
      const itemFrac = allocQty > 0 ? Math.min(1, Math.max(0, activityApprovedQty / allocQty)) : 0;
      weightedEarned += allocAmt * itemFrac;

      // Separate Resource Readiness (strictly NEVER counted as installed accomplishment!)
      const proc = input.procurementByBoqId?.[alloc.awardedBoqItemId];
      if (proc) {
        const shareFactor = sharingCount > 1 && totalSharedQty > 0 ? allocQty / totalSharedQty : 1;
        totalOrderedQty += Number(proc.orderedQty || 0) * shareFactor;
        totalDeliveredQty += Number(proc.deliveredAcceptedQty || 0) * shareFactor;
        totalIssuedQty += Number(proc.issuedQty || 0) * shareFactor;

        // Allocate available stock sequentially without double counting
        const remainingNeeded = Math.max(0, allocQty - activityApprovedQty);
        const availPool = remainingStockByBoqId.get(alloc.awardedBoqItemId) ?? 0;
        const reservedForThis = Math.min(remainingNeeded, availPool);
        totalReservedQty += reservedForThis;
        remainingStockByBoqId.set(alloc.awardedBoqItemId, Math.max(0, availPool - reservedForThis));

        if (proc.latestExpectedDeliveryDate) {
          const eta = normalizeToUtcDateOnly(proc.latestExpectedDeliveryDate);
          if (eta && (!earliestMaterialReadyDate || eta.getTime() > earliestMaterialReadyDate.getTime())) {
            earliestMaterialReadyDate = eta;
          }
        }
      }
    }

    // Derive system progress percentage strictly from verified BOQ allocations
    const progressPct =
      totalAllocValue > 0
        ? Number(Math.min(100, Math.max(0, (weightedEarned / totalAllocValue) * 100)).toFixed(2))
        : totalRequiredQty > 0
          ? Number(Math.min(100, Math.max(0, (totalInstalledQty / totalRequiredQty) * 100)).toFixed(2))
          : 0;

    // Resource readiness metrics (separate indicators!)
    const orderedPct =
      totalRequiredQty > 0 ? Number(Math.min(100, (totalOrderedQty / totalRequiredQty) * 100).toFixed(1)) : 0;
    const deliveredAcceptedPct =
      totalRequiredQty > 0 ? Number(Math.min(100, (totalDeliveredQty / totalRequiredQty) * 100).toFixed(1)) : 0;
    const issuedPct =
      totalRequiredQty > 0 ? Number(Math.min(100, (totalIssuedQty / totalRequiredQty) * 100).toFixed(1)) : 0;
    const installedVerifiedPct =
      totalRequiredQty > 0 ? Number(Math.min(100, (totalInstalledQty / totalRequiredQty) * 100).toFixed(1)) : progressPct;
    const remainingInstallQty = Math.max(0, Number((totalRequiredQty - totalInstalledQty).toFixed(3)));

    const readinessStatus: ResourceReadinessSnapshot['readinessStatus'] =
      totalRequiredQty <= 0
        ? 'NOT_APPLICABLE'
        : totalDeliveredQty + totalReservedQty >= totalRequiredQty - 0.001
          ? 'READY'
          : totalDeliveredQty > 0 || totalOrderedQty > 0
            ? 'PARTIAL'
            : 'SHORTAGE';

    // Check equipment downtime affecting this activity's discipline only
    for (const eq of input.equipmentDowntimeConstraints ?? []) {
      if (eq.affectedDiscipline.toUpperCase() === act.discipline.toUpperCase() && progressPct < 100) {
        extraDelayDays = Math.max(extraDelayDays, Math.max(0, eq.delayDays));
        activityConstraints.push(`Equipment downtime: ${eq.equipmentName} (+${eq.delayDays}d)`);
        constraints.push({
          id: `eq-${act.id}-${eq.equipmentName}`,
          category: 'EQUIPMENT_DOWNTIME',
          severity: eq.delayDays >= 5 ? 'HIGH' : 'MEDIUM',
          activityId: act.id,
          activityCode: act.activityCode,
          activityName: act.name,
          sourceReference: `Equipment Maintenance: ${eq.equipmentName}`,
          reason: `${eq.equipmentName} is under downtime/maintenance affecting ${act.discipline} execution.`,
          requiredDate: act.plannedStartDate ? formatDateOnlyUtc(act.plannedStartDate) : null,
          expectedResolutionDate: eq.expectedResumeDate ? formatDateOnlyUtc(eq.expectedResumeDate) : null,
          estimatedImpactDays: eq.delayDays,
          actionOwner: 'Equipment / Fleet Manager',
          recommendedAction: 'Arrange backup/rental equipment or re-sequence unaffected parallel work fronts.',
          status: 'OPEN',
        });
      }
    }

    // Check recorded delay constraints linked to this activity
    for (const dr of input.delayRecords ?? []) {
      if (dr.activityId === act.id && progressPct < 100) {
        extraDelayDays = Math.max(extraDelayDays, Math.max(0, dr.delayDays));
        activityConstraints.push(`Recorded delay (${dr.category}): ${dr.cause} (+${dr.delayDays}d)`);
      }
    }

    // Check material delivery ETA push past planned start
    const baseStart = normalizeToUtcDateOnly(act.baselineStartDate ?? act.plannedStartDate);
    if (
      earliestMaterialReadyDate &&
      baseStart &&
      progressPct < 100 &&
      earliestMaterialReadyDate.getTime() > baseStart.getTime()
    ) {
      const matSlip = Math.round((earliestMaterialReadyDate.getTime() - baseStart.getTime()) / MS_PER_DAY);
      if (matSlip > 0) {
        activityConstraints.push(
          `Material delivery ETA ${formatDateOnlyUtc(earliestMaterialReadyDate)} (+${matSlip}d vs planned start)`
        );
        constraints.push({
          id: `mat-${act.id}`,
          category: 'PROCUREMENT_DELAY',
          severity: matSlip >= 7 ? 'CRITICAL' : 'HIGH',
          activityId: act.id,
          activityCode: act.activityCode,
          activityName: act.name,
          sourceReference: 'Purchase Order / Delivery Schedule',
          reason: `Expected material delivery (${formatDateOnlyUtc(earliestMaterialReadyDate)}) arrives after planned activity start (${formatDateOnlyUtc(baseStart)}).`,
          requiredDate: formatDateOnlyUtc(baseStart),
          expectedResolutionDate: formatDateOnlyUtc(earliestMaterialReadyDate),
          estimatedImpactDays: matSlip,
          actionOwner: 'Purchasing / Supply Chain Officer',
          recommendedAction: 'Expedite supplier delivery or arrange partial shipment to unlock initial work fronts.',
          status: 'OPEN',
        });
      }
    }

    // §7 Remaining Duration: Prefer verified productivity rate (remainingQty / (verifiedDailyProductivity * crewFactor))
    // Fall back to percentage-remaining ONLY as explicitly labeled PROVISIONAL_PERCENTAGE_FALLBACK.
    const plannedDur = Math.max(1, act.plannedDuration || 1);
    let remainingDuration = 0;
    let remainingDurationBasis: RemainingDurationBasis = 'COMPLETED';

    if (progressPct >= 99.99) {
      remainingDuration = 0;
      remainingDurationBasis = 'COMPLETED';
    } else if (
      act.verifiedDailyProductivity &&
      act.verifiedDailyProductivity > 0 &&
      remainingInstallQty > 0
    ) {
      const crewFactor = Math.max(0.25, Math.min(2.0, Number(act.crewAvailabilityFactor ?? 1) || 1));
      const effectiveRate = act.verifiedDailyProductivity * crewFactor;
      remainingDuration = Math.max(1, Math.ceil(remainingInstallQty / effectiveRate)) + extraDelayDays;
      remainingDurationBasis = 'SUPPORTED_PRODUCTIVITY_FORECAST';
    } else {
      remainingDuration = Math.max(1, Math.ceil(plannedDur * (1 - progressPct / 100))) + extraDelayDays;
      remainingDurationBasis = 'PROVISIONAL_PERCENTAGE_FALLBACK';
    }

    prelimActivities.push({
      raw: act,
      progressPct,
      actualStart: earliestWorkDate,
      actualFinish: progressPct >= 99.99 ? latestWorkDate : null,
      remainingDuration,
      remainingDurationBasis,
      readiness: {
        orderedQty: Number(totalOrderedQty.toFixed(3)),
        deliveredAcceptedQty: Number(totalDeliveredQty.toFixed(3)),
        reservedAvailableQty: Number(totalReservedQty.toFixed(3)),
        issuedQty: Number(totalIssuedQty.toFixed(3)),
        installedVerifiedQty: Number(totalInstalledQty.toFixed(3)),
        requiredQty: Number(totalRequiredQty.toFixed(3)),
        orderedPct,
        deliveredAcceptedPct,
        issuedPct,
        installedVerifiedPct,
        remainingInstallQty,
        readinessStatus,
        latestExpectedDeliveryDate: earliestMaterialReadyDate ? formatDateOnlyUtc(earliestMaterialReadyDate) : null,
      },
      earnedValue: Number(weightedEarned.toFixed(2)),
      hasAmbiguousAlloc,
      activityConstraints,
      earliestMaterialReadyDate,
      extraDelayDays,
    });
  }

  // Reconcile unattributed shared-BOQ approved quantities: preserve total BOQ progress while keeping unattributed activities at 0% & raising UNRESOLVED_ACTIVITY_ALLOCATION!
  let unattributedSharedBoqEarnedValue = 0;
  for (const [boqId, sharingCount] of boqAllocationCount.entries()) {
    if (sharingCount <= 1) continue;
    const rawApprovedQty = Math.max(0, boqApprovedQty.get(boqId) ?? 0);
    const totalSharedQty = boqTotalAllocatedQty.get(boqId) ?? 0;
    const totalSharedAmt = boqTotalAllocatedAmt.get(boqId) ?? 0;
    const cappedApprovedQty = totalSharedQty > 0 ? Math.min(totalSharedQty, rawApprovedQty) : rawApprovedQty;
    const attributedQty = sharedBoqAttributedQty.get(boqId) ?? 0;
    const unattributedQty = Math.max(0, cappedApprovedQty - attributedQty);

    if (unattributedQty > 0.0001) {
      if (totalSharedQty > 0 && totalSharedAmt > 0) {
        unattributedSharedBoqEarnedValue += (unattributedQty / totalSharedQty) * totalSharedAmt;
      }
      const itemCode = boqItemCodeById.get(boqId) || boqId;
      constraints.push({
        id: `unattr-${boqId}`,
        category: 'UNRESOLVED_ACTIVITY_ALLOCATION',
        severity: 'HIGH',
        activityId: null,
        activityCode: itemCode,
        activityName: `Shared BOQ Item ${itemCode}`,
        sourceReference: `BOQ ${itemCode} (${sharingCount} linked activities)`,
        reason: `Approved accomplishment of ${unattributedQty.toFixed(2)} unit(s) on shared BOQ item ${itemCode} lacks verified activity-specific attribution. Overall BOQ progress is preserved while unattributed activities remain at 0% until attributed.`,
        requiredDate: null,
        expectedResolutionDate: null,
        estimatedImpactDays: 0,
        actionOwner: 'Site Engineer / Project Manager',
        recommendedAction: 'Link verified activity-specific quantities via ScheduleProgressUpdate or Accomplishment attribution; never auto-split proportionally.',
        status: 'OPEN',
      });
      // Also surface note on the affected unattributed activities
      for (const p of prelimActivities) {
        if (p.raw.boqAllocations.some((al) => al.awardedBoqItemId === boqId) && p.progressPct === 0) {
          p.hasAmbiguousAlloc = true;
          p.activityConstraints.push(
            `UNRESOLVED_ACTIVITY_ALLOCATION: Shared BOQ ${itemCode} has ${unattributedQty.toFixed(2)} approved unit(s) awaiting activity attribution.`
          );
        }
      }
    } else {
      // Shared BOQ was cleanly attributed to specific activities — clear false ambiguity flags on unworked sibling activities!
      for (const p of prelimActivities) {
        if (p.raw.boqAllocations.some((al) => al.awardedBoqItemId === boqId)) {
          p.hasAmbiguousAlloc = false;
        }
      }
    }
  }
  unattributedSharedBoqEarnedValue = Number(unattributedSharedBoqEarnedValue.toFixed(2));

  // 3) Detect out-of-sequence actual progress truthfully (NEVER delete technical dependencies!)
  const progressMap = new Map(prelimActivities.map((p) => [p.raw.id, p.progressPct]));
  const outOfSequenceSet = new Set<string>();
  for (const dep of input.schedule.dependencies) {
    if (dep.type === 'FS') {
      const predProg = progressMap.get(dep.predecessorId) ?? 0;
      const succProg = progressMap.get(dep.successorId) ?? 0;
      if (succProg > 0 && predProg < 100) {
        outOfSequenceSet.add(dep.successorId);
        const succAct = input.schedule.activities.find((a) => a.id === dep.successorId);
        const predAct = input.schedule.activities.find((a) => a.id === dep.predecessorId);
        if (succAct && predAct) {
          constraints.push({
            id: `oos-${dep.id}`,
            category: 'OUT_OF_SEQUENCE',
            severity: 'MEDIUM',
            activityId: succAct.id,
            activityCode: succAct.activityCode,
            activityName: succAct.name,
            sourceReference: `Dependency ${predAct.activityCode} -> ${succAct.activityCode}`,
            reason: `Out-of-sequence progress detected: ${succAct.activityCode} has verified work (${succProg}%) while FS predecessor ${predAct.activityCode} is ${predProg}%.`,
            requiredDate: null,
            expectedResolutionDate: null,
            estimatedImpactDays: 0,
            actionOwner: 'Project Manager',
            recommendedAction:
              'Review technical sequence and submit an authorized schedule logic revision if parallel work is approved.',
            status: 'OPEN',
          });
        }
      }
    }
  }

  // 4) Live CPM recalculation for remaining work from reporting/status date
  // Keep completed activities fixed at duration 0; NEVER double-count material delivery ETA in both dependency lag AND post-CPM date shift!
  const workDays: string[] = (() => {
    try {
      const parsed = input.schedule.workDaysConfig ? JSON.parse(input.schedule.workDaysConfig) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    } catch {
      return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    }
  })();
  const holidays: Date[] = (() => {
    try {
      const parsed = input.schedule.holidays ? JSON.parse(input.schedule.holidays) : null;
      return Array.isArray(parsed)
        ? parsed.map((d: string) => new Date(d)).filter((d) => !Number.isNaN(d.getTime()))
        : [];
    } catch {
      return [];
    }
  })();

  const scheduleOrigin =
    normalizeToUtcDateOnly(
      input.schedule.baselineStartDate ?? input.schedule.currentStartDate ?? input.contractualStartDate
    ) ?? reportingUtc;

  const cpmActivities: CPMActivity[] = prelimActivities.map((p) => {
    const isCompleted = p.progressPct >= 99.99;
    return {
      id: p.raw.id,
      name: p.raw.name,
      duration: isCompleted ? 0 : Math.max(1, p.remainingDuration),
    };
  });

  // Preserve original technical dependency lags cleanly (no synthetic double-counted ETA lag inflation!)
  const cpmDeps: CPMDependency[] = input.schedule.dependencies.map((d) => ({
    id: d.id,
    predecessorId: d.predecessorId,
    successorId: d.successorId,
    type: d.type,
    lagDays: d.lagDays,
  }));

  const rawLiveCpm = calculateCPM(cpmActivities, cpmDeps);
  const liveAnchorDate = reportingUtc.getTime() > scheduleOrigin.getTime() ? reportingUtc : scheduleOrigin;
  const resolvedLiveCpm = resolveWorkingDayDates(rawLiveCpm, liveAnchorDate, workDays, holidays);

  // Build final LiveActivityProjection rows — apply explicit material ETA constraint ONCE cleanly if later than CPM early start
  const liveActivities: LiveActivityProjection[] = prelimActivities.map((p) => {
    const cpm = resolvedLiveCpm.results.get(p.raw.id);
    const baseStart = normalizeToUtcDateOnly(p.raw.baselineStartDate ?? p.raw.plannedStartDate);
    const baseFinish = normalizeToUtcDateOnly(p.raw.baselineFinishDate ?? p.raw.plannedFinishDate);

    let forecastStart = p.actualStart ?? cpm?.earlyStartDate ?? baseStart;
    let forecastFinish = p.actualFinish ?? cpm?.earlyFinishDate ?? baseFinish;

    if (
      p.progressPct < 99.99 &&
      p.earliestMaterialReadyDate &&
      forecastStart &&
      p.earliestMaterialReadyDate.getTime() > forecastStart.getTime()
    ) {
      const shiftMs = p.earliestMaterialReadyDate.getTime() - forecastStart.getTime();
      forecastStart = p.earliestMaterialReadyDate;
      if (forecastFinish) {
        forecastFinish = new Date(forecastFinish.getTime() + shiftMs);
      }
    }

    const scheduleVarianceDays =
      baseFinish && forecastFinish ? Math.round((baseFinish.getTime() - forecastFinish.getTime()) / MS_PER_DAY) : 0;

    let derivedStatus: LiveActivityProjection['derivedStatus'] = 'NOT_STARTED';
    if (p.progressPct >= 99.99) {
      derivedStatus = 'COMPLETED';
    } else if (p.progressPct > 0) {
      derivedStatus = 'IN_PROGRESS';
    } else if (p.activityConstraints.length > 0 || p.readiness.readinessStatus === 'SHORTAGE') {
      derivedStatus = 'BLOCKED';
    } else if (p.readiness.readinessStatus === 'READY') {
      derivedStatus = 'READY_TO_START';
    } else {
      derivedStatus = 'NOT_STARTED';
    }

    const isLiveCritical = Boolean(cpm?.isCritical) && p.progressPct < 99.99;

    if (isLiveCritical && scheduleVarianceDays < 0) {
      constraints.push({
        id: `crit-${p.raw.id}`,
        category: 'CRITICAL_SLIP',
        severity: Math.abs(scheduleVarianceDays) >= 7 ? 'CRITICAL' : 'HIGH',
        activityId: p.raw.id,
        activityCode: p.raw.activityCode,
        activityName: p.raw.name,
        sourceReference: `Live CPM (${p.raw.activityCode})`,
        reason: `Critical-path activity forecast finishes ${Math.abs(scheduleVarianceDays)} day(s) behind baseline.`,
        requiredDate: baseFinish ? formatDateOnlyUtc(baseFinish) : null,
        expectedResolutionDate: forecastFinish ? formatDateOnlyUtc(forecastFinish) : null,
        estimatedImpactDays: Math.abs(scheduleVarianceDays),
        actionOwner: 'Project Manager',
        recommendedAction:
          'Prioritize resources, evaluate parallel work fronts, or prepare a formal Recovery Schedule.',
        status: 'OPEN',
      });
    }

    return {
      activityId: p.raw.id,
      activityCode: p.raw.activityCode,
      name: p.raw.name,
      wbsId: p.raw.wbsId,
      wbsName: p.raw.wbsName,
      discipline: p.raw.discipline,
      activityType: p.raw.activityType,
      isBillable: p.raw.allocatedAmount > 0 || p.raw.boqAllocations.length > 0,
      plannedWeight: p.raw.plannedWeight,
      allocatedAmount: p.raw.allocatedAmount,
      crewCountAssumption: p.raw.crewCountAssumption ?? null,
      baselineStartDate: baseStart ? formatDateOnlyUtc(baseStart) : null,
      baselineFinishDate: baseFinish ? formatDateOnlyUtc(baseFinish) : null,
      plannedDuration: p.raw.plannedDuration,
      systemDerivedProgressPct: p.progressPct,
      derivedStatus,
      actualStartDate: p.actualStart ? formatDateOnlyUtc(p.actualStart) : null,
      actualFinishDate: p.actualFinish ? formatDateOnlyUtc(p.actualFinish) : null,
      earnedValueAmount: p.earnedValue,
      remainingDurationDays: p.remainingDuration,
      remainingDurationBasis: p.remainingDurationBasis,
      verifiedDailyProductivity: p.raw.verifiedDailyProductivity ?? null,
      forecastStartDate: forecastStart ? formatDateOnlyUtc(forecastStart) : null,
      forecastFinishDate: forecastFinish ? formatDateOnlyUtc(forecastFinish) : null,
      scheduleVarianceDays,
      liveTotalFloat: cpm?.totalFloat ?? 0,
      liveFreeFloat: cpm?.freeFloat ?? 0,
      isLiveCritical,
      isOutOfSequence: outOfSequenceSet.has(p.raw.id),
      hasAmbiguousBoqAllocation: p.hasAmbiguousAlloc,
      resourceReadiness: p.readiness,
      constraints: p.activityConstraints,
      linkedBoqCodes: p.raw.boqAllocations.map((b) => b.itemCode),
    };
  });

  // 5) Compute overall Weighted Planned vs System-Derived Actual Progress & Forecast Completion
  // Exclude post-completion PH-12 from contractual completion forecast
  const contractualActivities = liveActivities.filter((a) => !a.activityCode.startsWith('CLOSE-POST'));

  let liveForecastDate: Date | null = null;
  let baselineFinishDate: Date | null = null;
  for (const a of contractualActivities) {
    const ff = normalizeToUtcDateOnly(a.forecastFinishDate);
    if (ff && (!liveForecastDate || ff.getTime() > liveForecastDate.getTime())) {
      liveForecastDate = ff;
    }
    const bf = normalizeToUtcDateOnly(a.baselineFinishDate);
    if (bf && (!baselineFinishDate || bf.getTime() > baselineFinishDate.getTime())) {
      baselineFinishDate = bf;
    }
  }

  let originalBaselineFinishDate: Date | null = null;
  if (input.originalBaselineActivities && input.originalBaselineActivities.length > 0) {
    for (const oa of input.originalBaselineActivities) {
      const bf = normalizeToUtcDateOnly(oa.baselineFinishDate);
      if (bf && (!originalBaselineFinishDate || bf.getTime() > originalBaselineFinishDate.getTime())) {
        originalBaselineFinishDate = bf;
      }
    }
  } else {
    originalBaselineFinishDate = baselineFinishDate;
  }

  const totalAllocatedAmt = liveActivities.reduce((s, a) => s + (a.allocatedAmount > 0 ? a.allocatedAmount : 0), 0);
  const attributedEarnedValue = liveActivities.reduce((s, a) => s + a.earnedValueAmount, 0);
  // Total project Earned Value preserves unattributed shared-BOQ verified accomplishments cleanly
  const earnedValueAmount = Number(
    Math.min(
      totalAllocatedAmt > 0 ? totalAllocatedAmt : Infinity,
      attributedEarnedValue + unattributedSharedBoqEarnedValue
    ).toFixed(2)
  );

  const actualApprovedProgressPct =
    totalAllocatedAmt > 0
      ? Number(Math.min(100, Math.max(0, (earnedValueAmount / totalAllocatedAmt) * 100)).toFixed(2))
      : totalScheduleWeight > 0
        ? Number(
            Math.min(
              100,
              Math.max(
                0,
                liveActivities.reduce(
                  (s, a) => s + (a.plannedWeight / totalScheduleWeight) * a.systemDerivedProgressPct,
                  0
                )
              )
            ).toFixed(2)
          )
        : 0;

  // Weighted Planned Physical Progress as of reportingDate
  let plannedProgressPctAsOfCutoff = 0;
  for (const a of liveActivities) {
    const weightShare =
      totalAllocatedAmt > 0
        ? (a.allocatedAmount / totalAllocatedAmt) * 100
        : totalScheduleWeight > 0
          ? (a.plannedWeight / totalScheduleWeight) * 100
          : 0;
    if (weightShare <= 0) continue;
    const bs = normalizeToUtcDateOnly(a.baselineStartDate);
    const bf = normalizeToUtcDateOnly(a.baselineFinishDate);
    if (!bs || !bf) continue;
    if (reportingUtc.getTime() >= bf.getTime()) {
      plannedProgressPctAsOfCutoff += weightShare;
    } else if (reportingUtc.getTime() >= bs.getTime()) {
      const span = Math.max(1, Math.round((bf.getTime() - bs.getTime()) / MS_PER_DAY) + 1);
      const elapsed = Math.round((reportingUtc.getTime() - bs.getTime()) / MS_PER_DAY) + 1;
      plannedProgressPctAsOfCutoff += weightShare * Math.min(1, elapsed / span);
    }
  }
  plannedProgressPctAsOfCutoff = Number(Math.min(100, plannedProgressPctAsOfCutoff).toFixed(2));

  const progressVariancePctPoints = Number((actualApprovedProgressPct - plannedProgressPctAsOfCutoff).toFixed(2));
  const schedulePerformanceIndex =
    plannedProgressPctAsOfCutoff > 0
      ? Number((actualApprovedProgressPct / plannedProgressPctAsOfCutoff).toFixed(2))
      : null;

  const officialContractTarget = normalizeToUtcDateOnly(
    input.revisedContractualCompletionDate ?? input.originalContractualCompletionDate
  );
  const forecastDelayVsContractDays =
    liveForecastDate && officialContractTarget
      ? Math.max(0, Math.round((liveForecastDate.getTime() - officialContractTarget.getTime()) / MS_PER_DAY))
      : 0;
  const forecastDelayVsBaselineDays =
    liveForecastDate && baselineFinishDate
      ? Math.round((liveForecastDate.getTime() - baselineFinishDate.getTime()) / MS_PER_DAY)
      : 0;

  // 6) Generate CPM-informed Recovery Recommendations when delays or shortages exist
  const recoveryRecommendations: RecoveryRecommendation[] = [];
  const criticalSlipped = liveActivities.filter((a) => a.isLiveCritical && a.scheduleVarianceDays < 0);
  const materialBlocked = liveActivities.filter(
    (a) => a.resourceReadiness.readinessStatus === 'SHORTAGE' || a.resourceReadiness.readinessStatus === 'PARTIAL'
  );

  if (materialBlocked.length > 0) {
    recoveryRecommendations.push({
      id: 'rec-partial-delivery',
      title: 'Coordinate Staged / Partial Material Deliveries for Constrained Packages',
      strategyType: 'PARTIAL_DELIVERY',
      targetActivityCodes: materialBlocked.slice(0, 4).map((a) => a.activityCode),
      estimatedRecoveredDays: Math.min(14, Math.max(3, Math.ceil(forecastDelayVsContractDays * 0.4) || 5)),
      resourceAndCostDisclosure: 'Requires supplier confirmation of split-lot shipping; verify freight cost impact.',
      assumptions: 'Assumes work fronts can commence once first partial lot passes receiving inspection.',
      requiresFormalApproval: true,
    });
  }
  if (criticalSlipped.length > 0 || forecastDelayVsContractDays > 0) {
    recoveryRecommendations.push({
      id: 'rec-parallel-fronts',
      title: 'Open Parallel Work Fronts & Evaluate Authorized Crew Augmentation on Critical Path',
      strategyType: 'PARALLEL_WORK_FRONT',
      targetActivityCodes: (criticalSlipped.length > 0 ? criticalSlipped : liveActivities.filter((a) => a.isLiveCritical))
        .slice(0, 4)
        .map((a) => a.activityCode),
      estimatedRecoveredDays: Math.min(
        21,
        Math.max(4, Math.ceil(Math.max(forecastDelayVsContractDays, forecastDelayVsBaselineDays) * 0.5) || 5)
      ),
      resourceAndCostDisclosure: 'Additional crew/overtime costs require separate Project Director & Finance authorization.',
      assumptions: 'Assumes safe site work-area access and material readiness are verified before mobilizing extra crews.',
      requiresFormalApproval: true,
    });
  }

  // 7) Build 4-Series Independent S-Curve & Monthly Expected Billing / Net Cash Flow Forecast (§6 & §9!)
  const sCurve = buildLiveSCurveAndCashFlow({
    activities: liveActivities,
    originalBaselineActivities: input.originalBaselineActivities,
    datedEarnedEvents,
    reportingUtc,
    totalAllocatedAmt,
    retentionPct: appliedRetentionPct,
    withholdingTaxPct: appliedWithholdingTaxPct,
  });

  // 8) Build 2-Week (14d) & 30-Day Look-Ahead lists
  const in14Days = new Date(reportingUtc.getTime() + 14 * MS_PER_DAY);
  const in30Days = new Date(reportingUtc.getTime() + 30 * MS_PER_DAY);
  const toLookAhead = (limit: Date): LookAheadActivityItem[] =>
    liveActivities
      .filter((a) => {
        if (a.derivedStatus === 'COMPLETED') return false;
        const fs = normalizeToUtcDateOnly(a.forecastStartDate);
        const ff = normalizeToUtcDateOnly(a.forecastFinishDate);
        if (!fs || !ff) return false;
        return fs.getTime() <= limit.getTime() && ff.getTime() >= reportingUtc.getTime();
      })
      .map((a) => ({
        activityId: a.activityId,
        activityCode: a.activityCode,
        name: a.name,
        discipline: a.discipline,
        forecastStartDate: a.forecastStartDate!,
        forecastFinishDate: a.forecastFinishDate!,
        derivedStatus: a.derivedStatus,
        readinessStatus: a.resourceReadiness.readinessStatus,
        isLiveCritical: a.isLiveCritical,
        constraints: a.constraints,
      }));

  // Build dependency & milestone summaries for full 24-report support
  const actLookup = new Map(liveActivities.map((a) => [a.activityId, a]));
  const dependencies: LiveDependencySummary[] = input.schedule.dependencies.map((d) => {
    const pred = actLookup.get(d.predecessorId);
    const succ = actLookup.get(d.successorId);
    return {
      id: d.id,
      predecessorId: d.predecessorId,
      predecessorCode: pred?.activityCode ?? d.predecessorId.slice(0, 8),
      predecessorName: pred?.name ?? 'Unknown Predecessor',
      successorId: d.successorId,
      successorCode: succ?.activityCode ?? d.successorId.slice(0, 8),
      successorName: succ?.name ?? 'Unknown Successor',
      type: d.type,
      lagDays: d.lagDays,
      remarks: d.remarks ?? null,
    };
  });

  const milestones: LiveMilestoneSummary[] = (input.schedule.milestones ?? []).map((m) => ({
    id: m.id,
    name: m.name,
    targetDate: m.targetDate ? formatDateOnlyUtc(m.targetDate) : null,
    actualDate: m.actualDate ? formatDateOnlyUtc(m.actualDate) : null,
    status: m.status,
  }));

  const approvedVariationNetAmount = Number((input.approvedVariationNetAmount ?? 0).toFixed(2));
  const revisedContractAmount = Number((input.awardedContractAmount + approvedVariationNetAmount).toFixed(2));
  const workforceAvailabilityNote =
    input.activeWorkerCount === null || input.activeWorkerCount === undefined
      ? 'Workforce availability currently unavailable under Preview DBA custody (Worker table SELECT pending DBA Step 3) — attendance is never counted as physical accomplishment.'
      : `${input.activeWorkerCount} active project worker(s) assigned (manpower informs remaining duration only; attendance never counts as physical accomplishment).`;

  const hasDistinctOriginalBaseline = Boolean(
    input.originalBaselineActivities && input.originalBaselineActivities.length > 0
  );
  const freshness = input.freshness ?? staleSchedule();

  return {
    projectId: input.projectId,
    scheduleId: input.schedule.id,
    scheduleName: input.schedule.name,
    workflowStatus: input.schedule.workflowStatus,
    baselineCode: input.schedule.baselineCode,
    originalBaselineCode: input.originalBaselineCode ?? input.schedule.baselineCode,
    hasDistinctOriginalBaseline,
    revisionCode: input.schedule.revisionCode,
    reportingDate: reportingStr,
    lastSyncedAt: freshness.lastSyncedAt,
    freshness,
    contractualStartDate: input.contractualStartDate ? formatDateOnlyUtc(input.contractualStartDate) : null,
    originalContractDurationDays: input.originalContractDurationDays,
    originalContractualCompletionDate: input.originalContractualCompletionDate
      ? formatDateOnlyUtc(input.originalContractualCompletionDate)
      : null,
    revisedContractualCompletionDate: input.revisedContractualCompletionDate
      ? formatDateOnlyUtc(input.revisedContractualCompletionDate)
      : null,
    originalBaselineFinishDate: originalBaselineFinishDate ? formatDateOnlyUtc(originalBaselineFinishDate) : null,
    baselineForecastFinishDate: baselineFinishDate ? formatDateOnlyUtc(baselineFinishDate) : null,
    liveForecastCompletionDate: liveForecastDate ? formatDateOnlyUtc(liveForecastDate) : null,
    forecastDelayVsContractDays,
    forecastDelayVsBaselineDays,
    plannedProgressPctAsOfCutoff,
    actualApprovedProgressPct,
    unapprovedSubmittedProgressCount,
    progressVariancePctPoints,
    schedulePerformanceIndex,
    awardedContractAmount: input.awardedContractAmount,
    approvedVariationNetAmount,
    revisedContractAmount,
    pendingVariationCount: input.pendingVariationCount ?? 0,
    earnedValueAmount,
    unattributedSharedBoqEarnedValue,
    approvedBilledAmount: Number((input.approvedBilledAmount ?? 0).toFixed(2)),
    actualCollectedAmount: Number((input.actualCollectedAmount ?? 0).toFixed(2)),
    actualProjectCostToDate: Number((input.actualProjectCostToDate ?? 0).toFixed(2)),
    financialTermsStatus,
    appliedRetentionPct,
    appliedWithholdingTaxPct,
    financialAssumptionsDisclosure,
    collectionsReconciliationSource:
      input.collectionsReconciliationSource ?? 'Billing & Payment Tables (Canonical Collections Overlay)',
    activities: liveActivities,
    dependencies,
    milestones,
    constraints,
    recoveryRecommendations,
    sCurve,
    twoWeekLookAhead: toLookAhead(in14Days),
    thirtyDayLookAhead: toLookAhead(in30Days),
    dataLimitations,
    workforceAvailabilityNote,
  };
}

function buildLiveSCurveAndCashFlow(params: {
  activities: LiveActivityProjection[];
  originalBaselineActivities?: PureLiveScheduleInput['originalBaselineActivities'];
  datedEarnedEvents: DatedEarnedEvent[];
  reportingUtc: Date;
  totalAllocatedAmt: number;
  retentionPct: number;
  withholdingTaxPct: number;
}): LiveSCurvePoint[] {
  const {
    activities,
    originalBaselineActivities,
    datedEarnedEvents,
    reportingUtc,
    totalAllocatedAmt,
    retentionPct,
    withholdingTaxPct,
  } = params;

  const dated = activities.filter(
    (a) => (a.baselineStartDate || a.forecastStartDate) && (a.baselineFinishDate || a.forecastFinishDate)
  );
  if (dated.length === 0) return [];

  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const a of dated) {
    for (const dStr of [a.baselineStartDate, a.baselineFinishDate, a.forecastStartDate, a.forecastFinishDate]) {
      const d = normalizeToUtcDateOnly(dStr);
      if (d) {
        if (d.getTime() < minMs) minMs = d.getTime();
        if (d.getTime() > maxMs) maxMs = d.getTime();
      }
    }
  }
  for (const oa of originalBaselineActivities ?? []) {
    for (const dt of [oa.baselineStartDate, oa.baselineFinishDate]) {
      const d = normalizeToUtcDateOnly(dt);
      if (d) {
        if (d.getTime() < minMs) minMs = d.getTime();
        if (d.getTime() > maxMs) maxMs = d.getTime();
      }
    }
  }
  for (const ev of datedEarnedEvents) {
    if (ev.workDate.getTime() < minMs) minMs = ev.workDate.getTime();
    if (ev.workDate.getTime() > maxMs) maxMs = ev.workDate.getTime();
  }
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) return [];

  const startD = new Date(minMs);
  const endD = new Date(maxMs);
  const periods: Array<{ label: string; start: Date; end: Date }> = [];
  let cursor = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth(), 1));
  const endLimit = new Date(Date.UTC(endD.getUTCFullYear(), endD.getUTCMonth() + 1, 0));

  while (cursor.getTime() <= endLimit.getTime() && periods.length < 120) {
    const pStart = new Date(cursor.getTime());
    const pEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    periods.push({
      label: pStart.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      start: pStart,
      end: pEnd,
    });
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }

  const totalWeight = dated.reduce((s, a) => s + (a.plannedWeight > 0 ? a.plannedWeight : 0), 0) || 1;
  const origDated = (originalBaselineActivities ?? []).filter((a) => a.baselineStartDate && a.baselineFinishDate);
  const origTotalAmt = origDated.reduce((s, a) => s + (a.allocatedAmount > 0 ? a.allocatedAmount : 0), 0);
  const origTotalWeight = origDated.reduce((s, a) => s + (a.plannedWeight > 0 ? a.plannedWeight : 0), 0) || 1;

  const deductionFactor = Math.max(0, 1 - (retentionPct + withholdingTaxPct) / 100);

  let cumOrigBasePct = 0;
  let cumCurrBasePct = 0;
  let cumPlanFin = 0;
  let cumActualEarned = 0;
  let cumActualPct = 0;
  let cumForecastRemainingAmt = 0;

  // Precompute total remaining unearned work so future forecast starts cleanly from actualVerifiedCumulativePct
  const totalActualEarnedAsOfCutoff = datedEarnedEvents
    .filter((ev) => ev.workDate.getTime() <= reportingUtc.getTime())
    .reduce((s, ev) => s + ev.earnedAmount, 0);
  const clampedActualAsOfCutoff = Math.max(
    0,
    totalAllocatedAmt > 0 ? Math.min(totalAllocatedAmt, totalActualEarnedAsOfCutoff) : totalActualEarnedAsOfCutoff
  );

  return periods.map((p) => {
    const pStartMs = p.start.getTime();
    const pEndMs = p.end.getTime();
    let incOrigBasePct = 0;
    let incCurrBasePct = 0;
    let incPlanFin = 0;
    let incForecastBilling = 0;

    // 1) Original Approved Baseline S-Curve (strictly independent when BL-001 exists!)
    if (origDated.length > 0) {
      for (const oa of origDated) {
        const wShare =
          origTotalAmt > 0 ? (oa.allocatedAmount / origTotalAmt) * 100 : (oa.plannedWeight / origTotalWeight) * 100;
        const bs = normalizeToUtcDateOnly(oa.baselineStartDate);
        const bf = normalizeToUtcDateOnly(oa.baselineFinishDate);
        if (bs && bf) {
          const span = Math.max(1, Math.round((bf.getTime() - bs.getTime()) / MS_PER_DAY) + 1);
          const ovS = Math.max(pStartMs, bs.getTime());
          const ovE = Math.min(pEndMs, bf.getTime());
          if (ovE >= ovS) {
            const frac = Math.min(1, (Math.round((ovE - ovS) / MS_PER_DAY) + 1) / span);
            incOrigBasePct += wShare * frac;
          }
        }
      }
    }

    // 2) Current Approved Baseline S-Curve & Future Forecast Remaining S-Curve
    for (const a of dated) {
      const weightShare =
        totalAllocatedAmt > 0
          ? (a.allocatedAmount / totalAllocatedAmt) * 100
          : (a.plannedWeight / totalWeight) * 100;

      const bs = normalizeToUtcDateOnly(a.baselineStartDate);
      const bf = normalizeToUtcDateOnly(a.baselineFinishDate);
      if (bs && bf) {
        const span = Math.max(1, Math.round((bf.getTime() - bs.getTime()) / MS_PER_DAY) + 1);
        const ovS = Math.max(pStartMs, bs.getTime());
        const ovE = Math.min(pEndMs, bf.getTime());
        if (ovE >= ovS) {
          const frac = Math.min(1, (Math.round((ovE - ovS) / MS_PER_DAY) + 1) / span);
          incCurrBasePct += weightShare * frac;
          incPlanFin += a.allocatedAmount * frac;
        }
      }

      // Forecast remaining work strictly for periods on/after reporting cutoff (so future rescheduling NEVER alters past actuals!)
      if (pEndMs >= reportingUtc.getTime() && a.systemDerivedProgressPct < 99.99) {
        const fs = normalizeToUtcDateOnly(a.forecastStartDate);
        const ff = normalizeToUtcDateOnly(a.forecastFinishDate);
        if (fs && ff) {
          const remStartMs = Math.max(fs.getTime(), reportingUtc.getTime());
          const remEndMs = Math.max(remStartMs, ff.getTime());
          const remSpan = Math.max(1, Math.round((remEndMs - remStartMs) / MS_PER_DAY) + 1);
          const ovS = Math.max(pStartMs, remStartMs);
          const ovE = Math.min(pEndMs, remEndMs);
          if (ovE >= ovS) {
            const frac = Math.min(1, (Math.round((ovE - ovS) / MS_PER_DAY) + 1) / remSpan);
            const remAmt = Math.max(0, a.allocatedAmount - a.earnedValueAmount);
            incForecastBilling += remAmt * frac;
          }
        }
      }
    }

    // 3) Chronological Historical Actual Verified S-Curve directly from dated approved Accomplishments (UNCAPPED!)
    const isPastOrCurrent = pStartMs <= reportingUtc.getTime();
    if (isPastOrCurrent) {
      const effectivePeriodEndMs = Math.min(pEndMs, reportingUtc.getTime());
      let periodEarnedDelta = 0;
      let periodWeightDelta = 0;
      for (const ev of datedEarnedEvents) {
        const t = ev.workDate.getTime();
        if (t >= pStartMs && t <= effectivePeriodEndMs) {
          periodEarnedDelta += ev.earnedAmount;
          periodWeightDelta += ev.weightPct;
        }
      }
      cumActualEarned = Math.max(
        0,
        totalAllocatedAmt > 0 ? Math.min(totalAllocatedAmt, cumActualEarned + periodEarnedDelta) : cumActualEarned + periodEarnedDelta
      );
      cumActualPct =
        totalAllocatedAmt > 0
          ? Math.min(100, Math.max(0, (cumActualEarned / totalAllocatedAmt) * 100))
          : Math.min(100, Math.max(0, cumActualPct + periodWeightDelta));
    }

    cumCurrBasePct = Math.min(100, cumCurrBasePct + incCurrBasePct);
    cumOrigBasePct = origDated.length > 0 ? Math.min(100, cumOrigBasePct + incOrigBasePct) : cumCurrBasePct;
    cumPlanFin += incPlanFin;

    if (pEndMs >= reportingUtc.getTime()) {
      cumForecastRemainingAmt += incForecastBilling;
    }

    // Forecast curve tracks actuals up to cutoff, then smoothly accumulates remaining forecast work after cutoff
    const forecastCumPct = isPastOrCurrent
      ? pEndMs >= reportingUtc.getTime()
        ? totalAllocatedAmt > 0
          ? Math.min(100, ((clampedActualAsOfCutoff + cumForecastRemainingAmt) / totalAllocatedAmt) * 100)
          : Math.min(100, cumActualPct)
        : cumActualPct
      : totalAllocatedAmt > 0
        ? Math.min(100, ((clampedActualAsOfCutoff + cumForecastRemainingAmt) / totalAllocatedAmt) * 100)
        : Math.min(100, cumCurrBasePct);

    return {
      periodLabel: p.label,
      periodStart: formatDateOnlyUtc(p.start),
      periodEnd: formatDateOnlyUtc(p.end),
      originalBaselineCumulativePct: Number(cumOrigBasePct.toFixed(2)),
      currentBaselineCumulativePct: Number(cumCurrBasePct.toFixed(2)),
      actualVerifiedCumulativePct: isPastOrCurrent ? Number(cumActualPct.toFixed(2)) : null,
      forecastRemainingCumulativePct: Number(forecastCumPct.toFixed(2)),
      plannedFinancialCumulative: Number(cumPlanFin.toFixed(2)),
      actualEarnedFinancialCumulative: isPastOrCurrent ? Number(cumActualEarned.toFixed(2)) : null,
      forecastBillingIncremental: Number(incForecastBilling.toFixed(2)),
      forecastNetCollectibleIncremental: Number((incForecastBilling * deductionFactor).toFixed(2)),
    };
  });
}

/**
 * Loads all authoritative ERP operational records inside the caller's active RLS context
 * and computes the Live Working Schedule projection cleanly (handling Preview DBA-restricted
 * tables gracefully with explicit data limitation disclosures).
 */
export async function computeLiveWorkingScheduleForProject(
  prisma: SchedulingPrismaClient, projectId: string, scheduleId?: string,
  reportingDate = new Date(), workerId?: string
): Promise<LiveScheduleProjectionResult | null> {
  try {
    return await prisma.$transaction(async tx => {
      if (workerId) {
        const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>
          `SELECT pg_try_advisory_xact_lock(hashtextextended(${'live-schedule:' + projectId}, 0)) AS acquired`;
        if (!lock?.acquired) throw new Error('Schedule reconciliation already running');
      }
      return calculateSnapshot(tx as unknown as SchedulingPrismaClient, projectId, scheduleId, reportingDate, true, workerId);
    }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  } catch (error) {
    // A denied optional query aborts a PostgreSQL transaction. Preserve the
    // existing partial Preview view, but never certify this fallback.
    if (workerId) throw error;
    return calculateSnapshot(prisma, projectId, scheduleId, reportingDate, false);
  }
}

async function calculateSnapshot(
  prisma: SchedulingPrismaClient,
  projectId: string,
  scheduleId: string | undefined,
  reportingDate: Date,
  consistent: boolean,
  workerId?: string
): Promise<LiveScheduleProjectionResult | null> {
  const dataLimitations: string[] = [];
  const safe = async <T,>(label: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/42501|permission denied/i.test(msg)) {
        dataLimitations.push(`${label} unavailable under current Preview DB role privileges (pending DBA custody).`);
        return fallback;
      }
      dataLimitations.push(`${label} could not be queried.`);
      return fallback;
    }
  };

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      contractAmount: true,
      startDate: true,
      originalContractDuration: true,
      originalCompletionDate: true,
      revisedCompletionDate: true,
      retentionPercentage: true,
      withholdingTaxPercentage: true,
    },
  });
  if (!project) return null;

  const scheduleInclude = {
    wbsNodes: true,
    activities: {
      include: {
        wbs: true,
        boqAllocations: {
          include: { awardedBoqItem: { select: { id: true, itemCode: true } } },
        },
        progressUpdates: true,
      },
      orderBy: [{ plannedStartDate: 'asc' as const }, { createdAt: 'asc' as const }],
    },
    dependencies: true,
    milestones: { orderBy: { targetDate: 'asc' as const } },
    delayRecords: true,
  };

  const schedule = scheduleId
    ? await prisma.projectSchedule.findFirst({
        where: { id: scheduleId, projectId },
        include: scheduleInclude,
      })
    : await prisma.projectSchedule.findFirst({
        where: {
          projectId,
          status: {
            notIn: [
              'FAILED_GENERATION',
              'FAILED_VALIDATION',
              'INVALID_GENERATED_DRAFT',
              'LEGACY_INVALID_DRAFT',
              'EMPTY_DRAFT',
              'ARCHIVED',
            ],
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        include: scheduleInclude,
      });

  if (!schedule) return null;

  // Load earliest original approved baseline (e.g. BL-001) independently when superseded/revised!
  const originalBaseline = await safe('Original Approved Baseline', null, () =>
    prisma.projectSchedule.findFirst({
      where: {
        projectId,
        id: { not: schedule.id },
        workflowStatus: { in: ['ACTIVE_BASELINE', 'SUPERSEDED_BASELINE'] },
      },
      orderBy: [{ revisionNumber: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        baselineCode: true,
        activities: {
          select: {
            id: true,
            plannedWeight: true,
            allocatedAmount: true,
            baselineStartDate: true,
            baselineFinishDate: true,
          },
        },
      },
    })
  );

  const [
    accomplishments,
    approvedVos,
    pendingVoCount,
    billings,
    collectionsOverlay,
    taxProfile,
    expensesAgg,
    consolidatedItems,
    activeWorkerCount, overduePay, unavailableFleet,
  ] = await Promise.all([
    safe('Accomplishments', [], () =>
      prisma.accomplishment.findMany({
        where: { projectId },
        include: { items: true },
        orderBy: { createdAt: 'asc' },
      })
    ),
    safe('Approved Variation Orders', [], () =>
      prisma.variationOrder.findMany({
        where: { projectId, currentStatus: 'APPROVED' },
        select: { additionalAmount: true, deductiveAmount: true },
      })
    ),
    safe('Pending Variation Orders', 0, () =>
      prisma.variationOrder.count({
        where: { projectId, currentStatus: { notIn: ['APPROVED', 'REJECTED', 'CANCELLED'] } },
      })
    ),
    safe('Progress Billings', [], () =>
      prisma.billing.findMany({
        where: { projectId, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] } },
        include: { payments: true },
      })
    ),
    safe('Collections Overlay', null, () => loadProjectCollectionsOverlay(prisma, projectId)),
    safe('Tax Pricing Profile', null, () =>
      prisma.uboqTaxPricingProfile.findFirst({
        where: { projectId, approvedById: { not: null } },
        orderBy: { effectiveFrom: 'desc' },
        select: { retentionRate: true, ewtRate: true, govVatWithholdingRate: true },
      })
    ),
    safe('Project Expenses', { _sum: { amount: 0 } }, () =>
      prisma.expense.aggregate({
        where: { projectId, status: { notIn: ['REJECTED', 'CANCELLED'] } },
        _sum: { amount: true },
      })
    ),
    safe('Procurement & Material Readiness', [], () =>
      prisma.consolidatedBOQItem.findMany({
        where: { projectId },
        select: {
          id: true,
          itemCode: true,
          purchasedQuantity: true,
          deliveredQty: true,
          issuedQuantity: true,
          consumedQty: true,
          mappings: { select: { awardedBoqItemId: true } },
          poItems: {
            select: {
              quantity: true,
              po: { select: { status: true, deliveryDate: true } },
            },
          },
          deliveryItems: {
            select: {
              quantity: true,
              delivery: { select: { status: true } },
            },
          },
          returnItems: {
            where: { materialReturn: { projectId, status: 'COMPLETED' } },
            select: { returnedQty: true, condition: true },
          },
          issuanceItems: {
            select: {
              releasedQty: true,
              issuance: { select: { status: true } },
            },
          },
        },
      })
    ),
    safe<number | null>('Active Workforce', null, () =>
      prisma.worker.count({ where: { projectId, employmentStatus: 'ACTIVE' } })
    ),
    safe('Payroll readiness', 0, () => prisma.payroll.count({ where: {
      projectId, paymentStatus: { in: ['PENDING', 'FAILED', 'UNPAID'] },
      payrollPeriod: { status: { in: ['APPROVED', 'RELEASED'] }, payrollDate: { lt: normalizeToUtcDateOnly(reportingDate) ?? reportingDate } },
    } })),
    safe('Equipment availability', 0, () => prisma.equipmentDeployment.count({ where: {
      projectId, dateDeployed: { lte: reportingDate }, dateReturned: null,
      equipment: { OR: [
        { status: { in: ['MAINTENANCE', 'UNDER_MAINTENANCE', 'DOWN', 'OUT_OF_SERVICE'] } },
        { maintenances: { some: { completedDate: null, status: 'IN_PROGRESS' } } },
      ] },
    } })),
  ]);

  // Build real live procurementByBoqId map from ConsolidatedBOQItem -> BOQMapping / itemCode -> AwardedBOQItem!
  const awardedCodeToIds = new Map<string, string[]>();
  for (const act of schedule.activities) {
    for (const al of act.boqAllocations) {
      if (!al.awardedBoqItemId) continue;
      const codeKey = (al.awardedBoqItem?.itemCode || '').trim().toUpperCase();
      if (codeKey) {
        const list = awardedCodeToIds.get(codeKey) ?? [];
        if (!list.includes(al.awardedBoqItemId)) list.push(al.awardedBoqItemId);
        awardedCodeToIds.set(codeKey, list);
      }
    }
  }

  const procurementByBoqId: NonNullable<PureLiveScheduleInput['procurementByBoqId']> = {};
  for (const ci of consolidatedItems) {
    const targetBoqIds = new Set<string>();
    for (const m of ci.mappings ?? []) {
      if (m.awardedBoqItemId) targetBoqIds.add(m.awardedBoqItemId);
    }
    const byCode = awardedCodeToIds.get((ci.itemCode || '').trim().toUpperCase()) ?? [];
    for (const id of byCode) targetBoqIds.add(id);
    if (targetBoqIds.size === 0) continue;

    const poOrdered = (ci.poItems ?? [])
      .filter((pi) => !['DRAFT', 'CANCELLED', 'REJECTED'].includes(String(pi.po?.status || '').toUpperCase()))
      .reduce((s, pi) => s + Number(pi.quantity || 0), 0);
    const delAccepted = (ci.deliveryItems ?? [])
      .filter((di) => ['APPROVED', 'ACCEPTED', 'RECEIVED', 'VERIFIED'].includes(String(di.delivery?.status || '').toUpperCase()))
      .reduce((s, di) => s + Number(di.quantity || 0), 0);
    const issuedRel = (ci.issuanceItems ?? [])
      .filter((ii) => ['RELEASED', 'APPROVED', 'ISSUED', 'COMPLETED'].includes(String(ii.issuance?.status || '').toUpperCase()))
      .reduce((s, ii) => s + Number(ii.releasedQty || 0), 0);

    const orderedQty = Math.max(poOrdered, Number(ci.purchasedQuantity || 0));
    const deliveredAcceptedQty = Math.max(delAccepted, Number(ci.deliveredQty || 0));
    const { issuedQty, availableStockQty } = netMaterialReadiness(
      deliveredAcceptedQty, Math.max(issuedRel, Number(ci.issuedQuantity || 0)), ci.returnItems
    );

    let latestEta: Date | null = null;
    for (const pi of ci.poItems ?? []) {
      if (['DRAFT', 'CANCELLED', 'REJECTED'].includes(String(pi.po?.status).toUpperCase())) continue;
      const eta = pi.po?.deliveryDate ? normalizeToUtcDateOnly(pi.po.deliveryDate) : null;
      if (eta && (!latestEta || eta.getTime() > latestEta.getTime())) latestEta = eta;
    }

    for (const boqId of targetBoqIds) {
      const prev = procurementByBoqId[boqId] ?? {
        orderedQty: 0,
        deliveredAcceptedQty: 0,
        issuedQty: 0,
        availableStockQty: 0,
        latestExpectedDeliveryDate: null,
      };
      procurementByBoqId[boqId] = {
        orderedQty: prev.orderedQty + orderedQty,
        deliveredAcceptedQty: prev.deliveredAcceptedQty + deliveredAcceptedQty,
        issuedQty: prev.issuedQty + issuedQty,
        availableStockQty: prev.availableStockQty + availableStockQty,
        latestExpectedDeliveryDate:
          latestEta && (!prev.latestExpectedDeliveryDate || latestEta.getTime() > prev.latestExpectedDeliveryDate.getTime())
            ? latestEta
            : prev.latestExpectedDeliveryDate,
      };
    }
  }

  // Canonical Collections Reconciliation: exclude reversed/bounced/rejected payments using Collections overlay!
  const approvedVariationNetAmount = approvedVos.reduce(
    (s, vo) => s + Number(vo.additionalAmount || 0) - Number(vo.deductiveAmount || 0),
    0
  );
  const approvedBilledAmount = billings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0);
  const actualCollectedAmount = billings.reduce((s, b) => {
    const validPayments = b.payments.filter((p) => {
      const meta = collectionsOverlay?.paymentMetaByPaymentId?.get(p.id);
      if (meta?.approvalStatus && ['REJECTED', 'REVERSED', 'CANCELLED'].includes(meta.approvalStatus)) return false;
      if (meta?.clearanceStatus && ['BOUNCED', 'REVERSED'].includes(meta.clearanceStatus)) return false;
      if (['REJECTED', 'REVERSED', 'CANCELLED'].includes(String(p.paymentStatus || '').toUpperCase())) return false;
      return true;
    });
    return s + validPayments.reduce((ps, p) => ps + Number(p.amountPaid || 0), 0);
  }, 0);
  const actualProjectCostToDate = Number(expensesAgg?._sum?.amount || 0);

  // Confirm retention & WHT strictly from Finance-approved TaxProfile / Collections overlay / Project Profile — NO silent fake defaults!
  const overlayRules = collectionsOverlay ? Array.from(collectionsOverlay.taxRulesById.values()) : [];
  const latestOverlayRule = overlayRules.length > 0 ? overlayRules[overlayRules.length - 1] : null;

  const confirmedRetention =
    taxProfile?.retentionRate !== null && taxProfile?.retentionRate !== undefined
      ? Number(taxProfile.retentionRate) * 100
      : latestOverlayRule && typeof latestOverlayRule.retentionRatePct === 'number'
        ? latestOverlayRule.retentionRatePct
        : project.retentionPercentage !== null && project.retentionPercentage !== undefined
          ? Number(project.retentionPercentage)
          : null;

  const confirmedWht =
    taxProfile?.ewtRate !== null && taxProfile?.ewtRate !== undefined
      ? (Number(taxProfile.ewtRate) + Number(taxProfile.govVatWithholdingRate || 0)) * 100
      : latestOverlayRule && typeof latestOverlayRule.ewtRatePct === 'number'
        ? latestOverlayRule.ewtRatePct + Number(latestOverlayRule.creditableVatRatePct || 0)
        : project.withholdingTaxPercentage !== null && project.withholdingTaxPercentage !== undefined
          ? Number(project.withholdingTaxPercentage)
          : null;

  // Gather activity-specific verified ScheduleProgressUpdate records
  const activityProgressUpdates: NonNullable<PureLiveScheduleInput['activityProgressUpdates']> = [];
  for (const act of schedule.activities) {
    for (const pu of act.progressUpdates ?? []) {
      if (!pu.accomplishmentId) continue;
      activityProgressUpdates.push({
        accomplishmentId: pu.accomplishmentId,
        activityId: act.id,
        boqItemId: act.boqAllocations.length === 1 ? act.boqAllocations[0].awardedBoqItemId : null,
        actualQuantity: Number(pu.actualQuantity || 0),
        updateDate: pu.updateDate,
      });
    }
  }

  const inputs: PureLiveScheduleInput = {
    overduePayroll: overduePay > 0, equipmentUnavailable: unavailableFleet > 0,
    projectId,
    reportingDate,
    contractualStartDate: project.startDate,
    originalContractDurationDays: project.originalContractDuration,
    originalContractualCompletionDate: project.originalCompletionDate,
    revisedContractualCompletionDate: project.revisedCompletionDate,
    awardedContractAmount: Number(project.contractAmount || 0),
    retentionPct: confirmedRetention,
    withholdingTaxPct: confirmedWht,
    retentionPctConfirmed: confirmedRetention !== null,
    withholdingTaxPctConfirmed: confirmedWht !== null,
    originalBaselineCode: originalBaseline?.baselineCode ?? schedule.baselineCode,
    originalBaselineActivities: originalBaseline
      ? originalBaseline.activities.map((oa) => ({
          id: oa.id,
          plannedWeight: Number(oa.plannedWeight || 0),
          allocatedAmount: Number(oa.allocatedAmount || 0),
          baselineStartDate: oa.baselineStartDate,
          baselineFinishDate: oa.baselineFinishDate,
        }))
      : undefined,
    schedule: {
      id: schedule.id,
      name: schedule.name,
      workflowStatus: schedule.workflowStatus,
      baselineCode: schedule.baselineCode,
      revisionCode: schedule.revisionCode,
      baselineStartDate: schedule.baselineStartDate,
      baselineFinishDate: schedule.baselineFinishDate,
      currentStartDate: schedule.currentStartDate,
      currentFinishDate: schedule.currentFinishDate,
      workDaysConfig: schedule.workDaysConfig,
      holidays: schedule.holidays,
      activities: schedule.activities.map((a) => ({
        id: a.id,
        activityCode: a.activityCode || a.id.slice(0, 8),
        name: a.name,
        wbsId: a.wbsId,
        wbsName: a.wbs?.name || 'Unassigned Phase',
        discipline: a.discipline || 'GENERAL',
        activityType: a.activityType || 'TASK',
        plannedWeight: Number(a.plannedWeight || 0),
        allocatedAmount: Number(a.allocatedAmount || 0),
        plannedDuration: Number(a.plannedDuration || 1),
        crewCountAssumption: a.crewCountAssumption ?? null,
        verifiedDailyProductivity:
          a.productivityAssumption && a.productivityAssumption > 0 ? Number(a.productivityAssumption) : null,
        baselineStartDate: a.baselineStartDate,
        baselineFinishDate: a.baselineFinishDate,
        plannedStartDate: a.plannedStartDate,
        plannedFinishDate: a.plannedFinishDate,
        boqAllocations: a.boqAllocations
          .filter((al) => Boolean(al.awardedBoqItemId))
          .map((al) => ({
            awardedBoqItemId: al.awardedBoqItemId!,
            itemCode: al.awardedBoqItem?.itemCode || 'BOQ',
            allocatedQuantity: Number(al.allocatedQuantity || 0),
            allocatedAmount: Number(al.allocatedAmount || 0),
          })),
      })),
      dependencies: schedule.dependencies.map((d) => ({
        id: d.id,
        predecessorId: d.predecessorId,
        successorId: d.successorId,
        type: (['FS', 'SS', 'FF', 'SF'].includes(d.type) ? d.type : 'FS') as 'FS' | 'SS' | 'FF' | 'SF',
        lagDays: Number(d.lagDays || 0),
        remarks: d.remarks ?? null,
      })),
      milestones: (schedule.milestones ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        targetDate: m.targetDate,
        actualDate: m.actualDate ?? null,
        status: m.status,
      })),
    },
    accomplishments: accomplishments.map((acc) => ({
      id: acc.id,
      status: acc.status,
      // Use actual operational work date (periodEnd / date / createdAt), NEVER approval date
      accomplishmentDate: (acc as any).periodEnd ?? (acc as any).date ?? acc.createdAt,
      items: acc.items.map((it) => ({
        boqItemId: it.boqItemId,
        currentQuantity: Number(it.approvedQuantity ?? it.currentQuantityClaimed ?? 0),
        previousQuantity: Number(it.previousQuantity || 0),
      })),
    })),
    activityProgressUpdates,
    procurementByBoqId,
    approvedVariationNetAmount,
    pendingVariationCount: pendingVoCount,
    approvedBilledAmount,
    actualCollectedAmount,
    actualProjectCostToDate,
    collectionsReconciliationSource: collectionsOverlay
      ? 'Canonical Project Collections Overlay + Billing/Payment Tables'
      : 'Billing/Payment Tables (Overlay Unavailable)',
    delayRecords: (schedule.delayRecords || []).map((dr) => ({
      id: dr.id,
      activityId: dr.activityId,
      category: dr.category,
      cause: dr.cause,
      delayDays: Number(dr.delayDays || 0),
      impactToCriticalPath: Boolean(dr.impactToCriticalPath),
      approvalStatus: dr.approvalStatus,
    })),
    activeWorkerCount,
    dataLimitations,
  };
  const result = calculatePureLiveWorkingSchedule(inputs);
  if (consistent && !dataLimitations.length) {
    result.freshness = await verifyProjection(prisma, projectId, schedule.id,
      { ...inputs, reportingDate: result.reportingDate, overduePay, unavailableFleet,
        progress: result.actualApprovedProgressPct, forecast: result.liveForecastCompletionDate }, workerId);
    result.lastSyncedAt = result.freshness.lastSyncedAt;
  }
  return result;
}

export function netMaterialReadiness(delivered: number, issued: number,
  completedReturns: Array<{ returnedQty: number; condition: string }>) {
  let returned = 0;
  let reusable = 0;
  for (const item of completedReturns) {
    const qty = Math.max(0, item.returnedQty);
    returned += qty;
    if (item.condition === 'GOOD') reusable += qty;
  }
  return {
    issuedQty: Math.max(0, issued - returned),
    availableStockQty: Math.max(0, delivered - issued + Math.min(issued, reusable)),
  };
}
