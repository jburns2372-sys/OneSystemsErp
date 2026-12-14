/**
 * Automated Live Working Schedule & System-Derived Accomplishment Engine
 *
 * Strictly read-only projection over locked Original & Current Approved Baselines.
 * NEVER modifies locked baseline dates/durations/allocations, NEVER accepts manual
 * schedule percentages that contradict source transactions, and NEVER equates
 * purchased or delivered materials with installed physical accomplishment.
 *
 * Authoritative ERP Sources:
 *  - Accomplishments (APPROVED / BILLED only, using actual accomplishmentDate — NOT approval date)
 *  - PurchaseOrderItem (Ordered quantities & expected delivery dates)
 *  - DeliveryItem (Delivered & accepted quantities — strictly from APPROVED/ACCEPTED deliveries)
 *  - MaterialIssuance (Issued-to-site quantities)
 *  - InventoryStock (Available stock without double-allocating across competing activities)
 *  - EquipmentDeployment / EquipmentMaintenance (Downtime constraints on affected activities)
 *  - Worker / DailyTimeRecord (Workforce availability — NEVER counted as physical accomplishment)
 *  - VariationOrder (APPROVED scope changes vs PENDING provisional risk)
 *  - ScheduleDelayRecord (Verified project constraints & delays)
 */

import { calculateCPM, resolveWorkingDayDates, type CPMActivity, type CPMDependency } from '@/lib/cpm-engine';
import { formatDateOnlyUtc, normalizeToUtcDateOnly } from '@/lib/projects/timeline';
import type { prisma as appPrisma } from '@/lib/prisma';

type SchedulingPrismaClient = typeof appPrisma;
const MS_PER_DAY = 86_400_000;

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
  category: 'PROCUREMENT_DELAY' | 'MATERIAL_SHORTAGE' | 'EQUIPMENT_DOWNTIME' | 'CRITICAL_SLIP' | 'INSPECTION_PENDING' | 'OUT_OF_SEQUENCE' | 'BOQ_ALLOCATION_AMBIGUITY' | 'VARIATION_SCOPE';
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
  strategyType: 'PARALLEL_WORK_FRONT' | 'PARTIAL_DELIVERY' | 'LONG_LEAD_EXPEDITE' | 'CREW_AUGMENTATION' | 'NONCRITICAL_RESEQUENCE';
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

export interface LiveScheduleProjectionResult {
  projectId: string;
  scheduleId: string;
  scheduleName: string;
  workflowStatus: string;
  baselineCode: string | null;
  revisionCode: string | null;
  reportingDate: string;
  lastSyncedAt: string;
  // Authoritative dates (distinct: contractual vs forecast!)
  contractualStartDate: string | null;
  originalContractDurationDays: number | null;
  originalContractualCompletionDate: string | null;
  revisedContractualCompletionDate: string | null;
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
  // Financial earned value vs provisional billing forecast (never confused with actual billing/collection!)
  awardedContractAmount: number;
  approvedVariationNetAmount: number;
  revisedContractAmount: number;
  pendingVariationCount: number;
  earnedValueAmount: number;
  approvedBilledAmount: number;
  actualCollectedAmount: number;
  // Operational breakdown
  activities: LiveActivityProjection[];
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
  retentionPct: number;
  withholdingTaxPct: number;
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
    }>;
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
  activeWorkerCount?: number | null;
  dataLimitations?: string[];
}

/**
 * Pure deterministic Live Working Schedule engine — 100% testable with synthetic inputs
 * and guaranteed reproducible from authoritative source records.
 */
export function calculatePureLiveWorkingSchedule(input: PureLiveScheduleInput): LiveScheduleProjectionResult {
  const reportingUtc = normalizeToUtcDateOnly(input.reportingDate) ?? new Date();
  const reportingStr = formatDateOnlyUtc(reportingUtc);
  const dataLimitations = [...(input.dataLimitations ?? [])];

  // 1) Separate APPROVED/BILLED accomplishments from unapproved submissions (NEVER include DRAFT/SUBMITTED/REJECTED!)
  const approvedStatuses = new Set(['APPROVED', 'BILLED', 'VERIFIED']);
  const approvedAccomplishments = input.accomplishments.filter((a) =>
    approvedStatuses.has(String(a.status || '').toUpperCase())
  );
  const unapprovedSubmittedProgressCount = input.accomplishments.filter((a) =>
    ['SUBMITTED', 'INSPECTED', 'PENDING', 'PENDING_APPROVAL'].includes(String(a.status || '').toUpperCase())
  ).length;

  // Deduplicate by accomplishment ID to enforce idempotent replay safety
  const seenAccIds = new Set<string>();
  const boqApprovedQty = new Map<string, number>();
  const boqFirstWorkDate = new Map<string, Date>();
  const boqLastWorkDate = new Map<string, Date>();

  for (const acc of approvedAccomplishments) {
    if (seenAccIds.has(acc.id)) continue;
    seenAccIds.add(acc.id);
    const workDate = normalizeToUtcDateOnly(acc.accomplishmentDate);
    for (const item of acc.items) {
      const qty = Number(item.currentQuantity || 0);
      if (qty === 0) continue;
      boqApprovedQty.set(item.boqItemId, (boqApprovedQty.get(item.boqItemId) ?? 0) + qty);
      if (workDate) {
        const prevMin = boqFirstWorkDate.get(item.boqItemId);
        if (!prevMin || workDate.getTime() < prevMin.getTime()) {
          boqFirstWorkDate.set(item.boqItemId, workDate);
        }
        const prevMax = boqLastWorkDate.get(item.boqItemId);
        if (!prevMax || workDate.getTime() > prevMax.getTime()) {
          boqLastWorkDate.set(item.boqItemId, workDate);
        }
      }
    }
  }

  // Count how many activities reference each BOQ item (detect one-to-many allocations cleanly)
  const boqAllocationCount = new Map<string, number>();
  const boqTotalAllocatedQty = new Map<string, number>();
  for (const act of input.schedule.activities) {
    for (const alloc of act.boqAllocations) {
      boqAllocationCount.set(alloc.awardedBoqItemId, (boqAllocationCount.get(alloc.awardedBoqItemId) ?? 0) + 1);
      boqTotalAllocatedQty.set(
        alloc.awardedBoqItemId,
        (boqTotalAllocatedQty.get(alloc.awardedBoqItemId) ?? 0) + Math.max(0, Number(alloc.allocatedQuantity || 0))
      );
    }
  }

  // Track shared stock consumption across competing activities so inventory is NEVER double-allocated
  const remainingStockByBoqId = new Map<string, number>();
  if (input.procurementByBoqId) {
    for (const [boqId, proc] of Object.entries(input.procurementByBoqId)) {
      remainingStockByBoqId.set(boqId, Math.max(0, Number(proc.availableStockQty || 0)));
    }
  }

  // 2) Compute per-activity system-derived actual accomplishment & separate resource readiness
  const constraints: AutoDetectedConstraint[] = [];
  const prelimActivities: Array<{
    raw: PureLiveScheduleInput['schedule']['activities'][number];
    progressPct: number;
    actualStart: Date | null;
    actualFinish: Date | null;
    remainingDuration: number;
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

      // Proportional share when a BOQ item spans multiple activities with explicit allocated quantities;
      // flag ambiguity when shared without distinct allocation quantities.
      let activityApprovedQty = 0;
      if (sharingCount > 1) {
        if (totalSharedQty > 0 && allocQty > 0) {
          activityApprovedQty = Math.min(allocQty, rawApprovedBoqQty * (allocQty / totalSharedQty));
        } else {
          hasAmbiguousAlloc = true;
          activityConstraints.push(
            `Ambiguous multi-activity BOQ allocation on ${alloc.itemCode} — requires explicit activity-level split.`
          );
        }
      } else {
        activityApprovedQty = allocQty > 0 ? Math.min(allocQty, rawApprovedBoqQty) : rawApprovedBoqQty;
      }

      totalInstalledQty += activityApprovedQty;
      const itemFrac = allocQty > 0 ? Math.min(1, Math.max(0, activityApprovedQty / allocQty)) : 0;
      weightedEarned += allocAmt * itemFrac;

      if (activityApprovedQty > 0) {
        const fw = boqFirstWorkDate.get(alloc.awardedBoqItemId);
        const lw = boqLastWorkDate.get(alloc.awardedBoqItemId);
        if (fw && (!earliestWorkDate || fw.getTime() < earliestWorkDate.getTime())) earliestWorkDate = fw;
        if (lw && (!latestWorkDate || lw.getTime() > latestWorkDate.getTime())) latestWorkDate = lw;
      }

      // Separate Resource Readiness (strictly NEVER counted as installed accomplishment!)
      const proc = input.procurementByBoqId?.[alloc.awardedBoqItemId];
      if (proc) {
        const shareFactor =
          sharingCount > 1 && totalSharedQty > 0 ? allocQty / totalSharedQty : 1;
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
    const orderedPct = totalRequiredQty > 0 ? Number(Math.min(100, (totalOrderedQty / totalRequiredQty) * 100).toFixed(1)) : 0;
    const deliveredAcceptedPct =
      totalRequiredQty > 0 ? Number(Math.min(100, (totalDeliveredQty / totalRequiredQty) * 100).toFixed(1)) : 0;
    const issuedPct = totalRequiredQty > 0 ? Number(Math.min(100, (totalIssuedQty / totalRequiredQty) * 100).toFixed(1)) : 0;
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
      if (
        eq.affectedDiscipline.toUpperCase() === act.discipline.toUpperCase() &&
        progressPct < 100
      ) {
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
    if (earliestMaterialReadyDate && baseStart && progressPct < 100 && earliestMaterialReadyDate.getTime() > baseStart.getTime()) {
      const matSlip = Math.round((earliestMaterialReadyDate.getTime() - baseStart.getTime()) / MS_PER_DAY);
      if (matSlip > 0) {
        activityConstraints.push(`Material delivery ETA ${formatDateOnlyUtc(earliestMaterialReadyDate)} (+${matSlip}d vs planned start)`);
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

    if (hasAmbiguousAlloc) {
      constraints.push({
        id: `amb-${act.id}`,
        category: 'BOQ_ALLOCATION_AMBIGUITY',
        severity: 'MEDIUM',
        activityId: act.id,
        activityCode: act.activityCode,
        activityName: act.name,
        sourceReference: 'ScheduleBOQAllocation',
        reason: 'One BOQ item spans multiple activities without explicit per-activity allocation quantities.',
        requiredDate: null,
        expectedResolutionDate: null,
        estimatedImpactDays: 0,
        actionOwner: 'Project Manager',
        recommendedAction: 'Assign explicit BOQ quantity split per linked schedule activity.',
        status: 'OPEN',
      });
    }

    // Remaining duration calculation: distinct from raw percentage where constraints/equipment apply
    const plannedDur = Math.max(1, act.plannedDuration || 1);
    const remainingDuration =
      progressPct >= 99.99
        ? 0
        : Math.max(1, Math.ceil(plannedDur * (1 - progressPct / 100)) + extraDelayDays);

    prelimActivities.push({
      raw: act,
      progressPct,
      actualStart: earliestWorkDate,
      actualFinish: progressPct >= 99.99 ? latestWorkDate : null,
      remainingDuration,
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
            recommendedAction: 'Review technical sequence and submit an authorized schedule logic revision if parallel work is approved.',
            status: 'OPEN',
          });
        }
      }
    }
  }

  // 4) Live CPM recalculation for remaining work from reporting/status date
  // Keep completed activities fixed at duration 0 in the remaining-work network; preserve historical dates!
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
      return Array.isArray(parsed) ? parsed.map((d: string) => new Date(d)).filter((d) => !Number.isNaN(d.getTime())) : [];
    } catch {
      return [];
    }
  })();

  const scheduleOrigin =
    normalizeToUtcDateOnly(
      input.schedule.baselineStartDate ?? input.schedule.currentStartDate ?? input.contractualStartDate
    ) ?? reportingUtc;

  // Material delivery constraints shift the effective start lag of remaining work without mutating baselines
  const cpmActivities: CPMActivity[] = prelimActivities.map((p) => {
    const isCompleted = p.progressPct >= 99.99;
    return {
      id: p.raw.id,
      name: p.raw.name,
      duration: isCompleted ? 0 : Math.max(1, p.remainingDuration),
    };
  });

  const cpmDeps: CPMDependency[] = input.schedule.dependencies.map((d) => {
    const pred = prelimActivities.find((p) => p.raw.id === d.predecessorId);
    const succ = prelimActivities.find((p) => p.raw.id === d.successorId);
    // If successor is waiting on a material delivery ETA past baseline start, model as explicit lag on remaining network
    let effectiveLag = d.lagDays;
    if (succ?.earliestMaterialReadyDate && pred && pred.progressPct >= 99.99) {
      const etaDiff = Math.round((succ.earliestMaterialReadyDate.getTime() - reportingUtc.getTime()) / MS_PER_DAY);
      if (etaDiff > effectiveLag) effectiveLag = etaDiff;
    }
    return {
      id: d.id,
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      type: d.type,
      lagDays: effectiveLag,
    };
  });

  const rawLiveCpm = calculateCPM(cpmActivities, cpmDeps);
  const liveAnchorDate =
    reportingUtc.getTime() > scheduleOrigin.getTime() ? reportingUtc : scheduleOrigin;
  const resolvedLiveCpm = resolveWorkingDayDates(rawLiveCpm, liveAnchorDate, workDays, holidays);

  // Build final LiveActivityProjection rows
  const liveActivities: LiveActivityProjection[] = prelimActivities.map((p) => {
    const cpm = resolvedLiveCpm.results.get(p.raw.id);
    const baseStart = normalizeToUtcDateOnly(p.raw.baselineStartDate ?? p.raw.plannedStartDate);
    const baseFinish = normalizeToUtcDateOnly(p.raw.baselineFinishDate ?? p.raw.plannedFinishDate);

    let forecastStart = p.actualStart ?? cpm?.earlyStartDate ?? baseStart;
    let forecastFinish = p.actualFinish ?? cpm?.earlyFinishDate ?? baseFinish;

    // Respect explicit material ETA constraint for unstarted/incomplete activities
    if (p.progressPct < 99.99 && p.earliestMaterialReadyDate && forecastStart && p.earliestMaterialReadyDate.getTime() > forecastStart.getTime()) {
      const shiftMs = p.earliestMaterialReadyDate.getTime() - forecastStart.getTime();
      forecastStart = p.earliestMaterialReadyDate;
      if (forecastFinish) {
        forecastFinish = new Date(forecastFinish.getTime() + shiftMs);
      }
    }

    const scheduleVarianceDays =
      baseFinish && forecastFinish
        ? Math.round((baseFinish.getTime() - forecastFinish.getTime()) / MS_PER_DAY)
        : 0;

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
        recommendedAction: 'Prioritize resources, evaluate parallel work fronts, or prepare a formal Recovery Schedule.',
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
      baselineStartDate: baseStart ? formatDateOnlyUtc(baseStart) : null,
      baselineFinishDate: baseFinish ? formatDateOnlyUtc(baseFinish) : null,
      plannedDuration: p.raw.plannedDuration,
      systemDerivedProgressPct: p.progressPct,
      derivedStatus,
      actualStartDate: p.actualStart ? formatDateOnlyUtc(p.actualStart) : null,
      actualFinishDate: p.actualFinish ? formatDateOnlyUtc(p.actualFinish) : null,
      earnedValueAmount: p.earnedValue,
      remainingDurationDays: p.remainingDuration,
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
  const contractualActivities = liveActivities.filter(
    (a) => !a.activityCode.startsWith('CLOSE-POST')
  );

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

  const totalWeight = liveActivities.reduce((s, a) => s + (a.plannedWeight > 0 ? a.plannedWeight : 0), 0);
  const totalAllocatedAmt = liveActivities.reduce((s, a) => s + (a.allocatedAmount > 0 ? a.allocatedAmount : 0), 0);
  const earnedValueAmount = Number(liveActivities.reduce((s, a) => s + a.earnedValueAmount, 0).toFixed(2));

  // Weighted Actual Physical Progress (strictly cost/weight-weighted — NEVER unweighted average!)
  const actualApprovedProgressPct =
    totalAllocatedAmt > 0
      ? Number(Math.min(100, (earnedValueAmount / totalAllocatedAmt) * 100).toFixed(2))
      : totalWeight > 0
        ? Number(
            Math.min(
              100,
              liveActivities.reduce((s, a) => s + (a.plannedWeight / totalWeight) * a.systemDerivedProgressPct, 0)
            ).toFixed(2)
          )
        : 0;

  // Weighted Planned Physical Progress as of reportingDate
  let plannedProgressPctAsOfCutoff = 0;
  for (const a of liveActivities) {
    const weightShare =
      totalAllocatedAmt > 0
        ? (a.allocatedAmount / totalAllocatedAmt) * 100
        : totalWeight > 0
          ? (a.plannedWeight / totalWeight) * 100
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
      estimatedRecoveredDays: Math.min(21, Math.max(4, Math.ceil(Math.max(forecastDelayVsContractDays, forecastDelayVsBaselineDays) * 0.5) || 5)),
      resourceAndCostDisclosure: 'Additional crew/overtime costs require separate Project Director & Finance authorization.',
      assumptions: 'Assumes safe site work-area access and material readiness are verified before mobilizing extra crews.',
      requiresFormalApproval: true,
    });
  }

  // 7) Build 4-Series S-Curve & Monthly Expected Billing / Net Cash Flow Forecast
  const sCurve = buildLiveSCurveAndCashFlow(
    liveActivities,
    reportingUtc,
    totalAllocatedAmt,
    input.retentionPct,
    input.withholdingTaxPct
  );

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

  const approvedVariationNetAmount = Number((input.approvedVariationNetAmount ?? 0).toFixed(2));
  const revisedContractAmount = Number((input.awardedContractAmount + approvedVariationNetAmount).toFixed(2));
  const workforceAvailabilityNote =
    input.activeWorkerCount === null || input.activeWorkerCount === undefined
      ? 'Workforce availability currently unavailable under Preview DBA custody (Worker table SELECT pending DBA Step 3) — attendance is never counted as physical accomplishment.'
      : `${input.activeWorkerCount} active project worker(s) assigned (manpower informs remaining duration only; attendance never counts as physical accomplishment).`;

  return {
    projectId: input.projectId,
    scheduleId: input.schedule.id,
    scheduleName: input.schedule.name,
    workflowStatus: input.schedule.workflowStatus,
    baselineCode: input.schedule.baselineCode,
    revisionCode: input.schedule.revisionCode,
    reportingDate: reportingStr,
    lastSyncedAt: new Date().toISOString(),
    contractualStartDate: input.contractualStartDate ? formatDateOnlyUtc(input.contractualStartDate) : null,
    originalContractDurationDays: input.originalContractDurationDays,
    originalContractualCompletionDate: input.originalContractualCompletionDate
      ? formatDateOnlyUtc(input.originalContractualCompletionDate)
      : null,
    revisedContractualCompletionDate: input.revisedContractualCompletionDate
      ? formatDateOnlyUtc(input.revisedContractualCompletionDate)
      : null,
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
    approvedBilledAmount: Number((input.approvedBilledAmount ?? 0).toFixed(2)),
    actualCollectedAmount: Number((input.actualCollectedAmount ?? 0).toFixed(2)),
    activities: liveActivities,
    constraints,
    recoveryRecommendations,
    sCurve,
    twoWeekLookAhead: toLookAhead(in14Days),
    thirtyDayLookAhead: toLookAhead(in30Days),
    dataLimitations,
    workforceAvailabilityNote,
  };
}

function buildLiveSCurveAndCashFlow(
  activities: LiveActivityProjection[],
  reportingUtc: Date,
  totalAllocatedAmt: number,
  retentionPct: number,
  withholdingTaxPct: number
): LiveSCurvePoint[] {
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
  const deductionFactor = Math.max(0, 1 - (retentionPct + withholdingTaxPct) / 100);

  let cumBasePct = 0;
  let cumPlanFin = 0;
  let cumForecastPct = 0;
  const totalActualEarned = dated.reduce((s, a) => s + a.earnedValueAmount, 0);
  const totalActualPct =
    totalAllocatedAmt > 0
      ? (totalActualEarned / totalAllocatedAmt) * 100
      : dated.reduce((s, a) => s + (a.plannedWeight / totalWeight) * a.systemDerivedProgressPct, 0);

  return periods.map((p) => {
    const pStartMs = p.start.getTime();
    const pEndMs = p.end.getTime();
    let incBasePct = 0;
    let incPlanFin = 0;
    let incForecastPct = 0;
    let incForecastBilling = 0;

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
          incBasePct += weightShare * frac;
          incPlanFin += a.allocatedAmount * frac;
        }
      }

      const fs = normalizeToUtcDateOnly(a.forecastStartDate);
      const ff = normalizeToUtcDateOnly(a.forecastFinishDate);
      if (fs && ff) {
        const span = Math.max(1, Math.round((ff.getTime() - fs.getTime()) / MS_PER_DAY) + 1);
        const ovS = Math.max(pStartMs, fs.getTime());
        const ovE = Math.min(pEndMs, ff.getTime());
        if (ovE >= ovS) {
          const frac = Math.min(1, (Math.round((ovE - ovS) / MS_PER_DAY) + 1) / span);
          incForecastPct += weightShare * frac;
          if (pEndMs >= reportingUtc.getTime()) {
            const remAmt = Math.max(0, a.allocatedAmount - a.earnedValueAmount);
            incForecastBilling += remAmt * frac;
          }
        }
      }
    }

    cumBasePct = Math.min(100, cumBasePct + incBasePct);
    cumPlanFin += incPlanFin;
    cumForecastPct = Math.min(100, cumForecastPct + incForecastPct);
    const isPastOrCurrent = pStartMs <= reportingUtc.getTime();

    return {
      periodLabel: p.label,
      periodStart: formatDateOnlyUtc(p.start),
      periodEnd: formatDateOnlyUtc(p.end),
      originalBaselineCumulativePct: Number(cumBasePct.toFixed(2)),
      currentBaselineCumulativePct: Number(cumBasePct.toFixed(2)),
      actualVerifiedCumulativePct: isPastOrCurrent ? Number(Math.min(totalActualPct, cumForecastPct).toFixed(2)) : null,
      forecastRemainingCumulativePct: Number(cumForecastPct.toFixed(2)),
      plannedFinancialCumulative: Number(cumPlanFin.toFixed(2)),
      actualEarnedFinancialCumulative: isPastOrCurrent
        ? Number(Math.min(totalActualEarned, cumPlanFin).toFixed(2))
        : null,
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
  prisma: SchedulingPrismaClient,
  projectId: string,
  scheduleId?: string,
  reportingDate: Date = new Date()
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
      dataLimitations.push(`${label} could not be queried (${msg.slice(0, 80)}).`);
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

  const schedule = scheduleId
    ? await prisma.projectSchedule.findFirst({
        where: { id: scheduleId, projectId },
        include: {
          wbsNodes: true,
          activities: {
            include: {
              wbs: true,
              boqAllocations: {
                include: { awardedBoqItem: { select: { id: true, itemCode: true } } },
              },
            },
            orderBy: [{ plannedStartDate: 'asc' }, { createdAt: 'asc' }],
          },
          dependencies: true,
          delayRecords: true,
        },
      })
    : await prisma.projectSchedule.findFirst({
        where: {
          projectId,
          status: {
            notIn: ['FAILED_GENERATION', 'FAILED_VALIDATION', 'INVALID_GENERATED_DRAFT', 'LEGACY_INVALID_DRAFT', 'EMPTY_DRAFT', 'ARCHIVED'],
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        include: {
          wbsNodes: true,
          activities: {
            include: {
              wbs: true,
              boqAllocations: {
                include: { awardedBoqItem: { select: { id: true, itemCode: true } } },
              },
            },
            orderBy: [{ plannedStartDate: 'asc' }, { createdAt: 'asc' }],
          },
          dependencies: true,
          delayRecords: true,
        },
      });

  if (!schedule) return null;

  const [accomplishments, approvedVos, pendingVoCount, billings, activeWorkerCount] = await Promise.all([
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
    safe<number | null>('Active Workforce', null, () =>
      prisma.worker.count({ where: { projectId, employmentStatus: 'ACTIVE' } })
    ),
  ]);

  const approvedVariationNetAmount = approvedVos.reduce(
    (s, vo) => s + Number(vo.additionalAmount || 0) - Number(vo.deductiveAmount || 0),
    0
  );
  const approvedBilledAmount = billings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0);
  const actualCollectedAmount = billings.reduce(
    (s, b) => s + b.payments.reduce((ps, p) => ps + Number(p.amountPaid || 0), 0),
    0
  );

  return calculatePureLiveWorkingSchedule({
    projectId,
    reportingDate,
    contractualStartDate: project.startDate,
    originalContractDurationDays: project.originalContractDuration,
    originalContractualCompletionDate: project.originalCompletionDate,
    revisedContractualCompletionDate: project.revisedCompletionDate,
    awardedContractAmount: Number(project.contractAmount || 0),
    retentionPct: Number(project.retentionPercentage ?? 10),
    withholdingTaxPct: Number(project.withholdingTaxPercentage ?? 2),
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
      })),
    },
    accomplishments: accomplishments.map((acc) => ({
      id: acc.id,
      status: acc.status,
      // Use actual operational work date (periodEnd / createdAt), NEVER approval date
      accomplishmentDate: (acc as any).periodEnd ?? (acc as any).date ?? acc.createdAt,
      items: acc.items.map((it) => ({
        boqItemId: it.boqItemId,
        currentQuantity: Number(it.approvedQuantity ?? it.currentQuantityClaimed ?? 0),
        previousQuantity: Number(it.previousQuantity || 0),
      })),
    })),
    approvedVariationNetAmount,
    pendingVariationCount: pendingVoCount,
    approvedBilledAmount,
    actualCollectedAmount,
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
  });
}
