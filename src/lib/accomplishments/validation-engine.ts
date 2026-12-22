import type { MeasurementMethod } from './unified-types';

export type ValidationSeverity = 'GREEN' | 'AMBER' | 'RED';

export interface AccomplishmentValidationFinding {
  readonly code: string;
  readonly severity: ValidationSeverity;
  readonly boqItemId?: string;
  readonly itemCode?: string;
  readonly reason: string;
  readonly evidence: string;
  readonly responsibleRole: string;
  readonly recommendedAction: string;
}

export interface AccomplishmentValidationResult {
  readonly overallStatus: ValidationSeverity;
  readonly deterministicBlocked: boolean;
  readonly aiStatus: 'NOT_REQUESTED' | 'UNAVAILABLE_DETERMINISTIC_ONLY' | 'ADVISORY_ATTACHED';
  readonly aiAdvisoryNote: string | null;
  readonly checkedAt: string;
  readonly summary: {
    readonly greenCount: number;
    readonly amberCount: number;
    readonly redCount: number;
  };
  readonly findings: AccomplishmentValidationFinding[];
}

export interface MeasurementCalculationInput {
  readonly measurementMethod: MeasurementMethod;
  readonly contractQuantity: number;
  readonly revisedContractAmount: number;
  readonly unitRate: number;
  readonly previousApprovedQty: number;
  readonly currentClaimedQty: number;
  readonly incrementalPercentInput?: number | null;
}

export interface MeasurementCalculationOutput {
  readonly effectiveQuantity: number;
  readonly effectiveUnitRate: number;
  readonly currentEarnedAmount: number;
  readonly cumulativeQuantity: number;
  readonly cumulativePercentage: number;
  readonly remainingQuantity: number;
  readonly formulaBasis: string;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
}

/**
 * Universal Contract Measurement Calculation (§10)
 * - UNIT_RATE: verified eligible qty * approved contract unit rate
 * - LUMP_SUM_PCT / LUMP_SUM_MILESTONE: approved allocated value * (incremental % / 100) — NEVER applies % twice
 * - MIXED: line-level determination
 */
export function calculateUniversalLineAccomplishment(
  input: MeasurementCalculationInput
): MeasurementCalculationOutput {
  const contractQty = Math.max(0, Number(input.contractQuantity || 0));
  const revAmt = Math.max(0, Number(input.revisedContractAmount || 0));
  const prevQty = Math.max(0, Number(input.previousApprovedQty || 0));
  const effectiveRate =
    contractQty > 0 && revAmt > 0
      ? revAmt / contractQty
      : Math.max(0, Number(input.unitRate || 0));

  let effectiveQty = Math.max(0, Number(input.currentClaimedQty || 0));
  let currentEarnedAmount = 0;
  let formulaBasis = '';

  if (
    (input.measurementMethod === 'LUMP_SUM_PCT' || input.measurementMethod === 'LUMP_SUM_MILESTONE') &&
    input.incrementalPercentInput !== null &&
    input.incrementalPercentInput !== undefined &&
    Number.isFinite(input.incrementalPercentInput) &&
    input.incrementalPercentInput > 0
  ) {
    // Convert incremental percentage into exact proportional quantity on the contract line WITHOUT double-applying %
    const incPct = Number(input.incrementalPercentInput);
    effectiveQty = contractQty > 0 ? round4((contractQty * incPct) / 100) : round4(incPct / 100);
    currentEarnedAmount = round2(revAmt * (incPct / 100));
    formulaBasis = `Lump Sum: Allocated PHP ${revAmt.toFixed(2)} × ${incPct.toFixed(2)}% incremental`;
  } else {
    currentEarnedAmount = round2(effectiveQty * effectiveRate);
    formulaBasis =
      input.measurementMethod === 'LUMP_SUM_PCT' || input.measurementMethod === 'LUMP_SUM_MILESTONE'
        ? `Lump Sum Qty Proportion: ${effectiveQty} / ${contractQty} × PHP ${revAmt.toFixed(2)}`
        : `Unit Rate: ${effectiveQty} × PHP ${effectiveRate.toFixed(2)}`;
  }

  const cumulativeQuantity = round4(prevQty + effectiveQty);
  const cumulativePercentage =
    contractQty > 0 ? round2((cumulativeQuantity / contractQty) * 100) : 0;
  const remainingQuantity = Math.max(0, round4(contractQty - cumulativeQuantity));

  return {
    effectiveQuantity: effectiveQty,
    effectiveUnitRate: round2(effectiveRate),
    currentEarnedAmount,
    cumulativeQuantity,
    cumulativePercentage,
    remainingQuantity,
    formulaBasis,
  };
}

export interface DeterministicCheckLineInput {
  readonly boqItemId: string;
  readonly itemCode: string;
  readonly description: string;
  readonly unit: string;
  readonly originalContractQty: number;
  readonly revisedContractQty: number;
  readonly previousApprovedQty: number;
  readonly otherPendingClaimQty: number;
  readonly totalBilledQty: number;
  readonly currentClaimedQty: number;
  readonly unitRate: number;
  readonly materialIssuedQty?: number | null;
  readonly hasVerifiedInspection?: boolean;
}

export interface DeterministicCheckContext {
  readonly billingPeriod: string;
  readonly hasExistingSamePeriodClaim: boolean;
  readonly hasUnapprovedVariationOrders: boolean;
  readonly subcontractApprovedTotal: number;
  readonly projectApprovedTotal: number;
  readonly scheduleVariancePct: number | null;
  readonly hasCostBaseline: boolean;
  readonly costPerformanceIndex: number | null;
  readonly lines: ReadonlyArray<DeterministicCheckLineInput>;
  readonly requireInspectionCheck?: boolean;
}

/**
 * Deterministic Primary Accomplishment Validation Engine (§18 — GREEN / AMBER / RED)
 * Only deterministic mandatory controls (RED) may independently block submission/approval.
 */
export function runDeterministicAccomplishmentCheck(
  ctx: DeterministicCheckContext
): AccomplishmentValidationResult {
  const findings: AccomplishmentValidationFinding[] = [];

  if (!ctx.billingPeriod.trim()) {
    findings.push({
      code: 'MISSING_BILLING_PERIOD',
      severity: 'RED',
      reason: 'Accomplishment period / reference label is required.',
      evidence: 'billingPeriod is empty',
      responsibleRole: 'Project Engineer',
      recommendedAction: 'Enter a clear accomplishment period (e.g., "Month 2 — Structural Works").',
    });
  }

  if (ctx.lines.length === 0) {
    findings.push({
      code: 'NO_CLAIMED_LINES',
      severity: 'RED',
      reason: 'No positive claimed quantities were entered.',
      evidence: '0 positive BOQ lines',
      responsibleRole: 'Project Engineer',
      recommendedAction: 'Enter at least one positive quantity or percentage on an eligible BOQ line.',
    });
  }

  // Duplicate BOQ items in same submission
  const seenBoq = new Set<string>();
  for (const line of ctx.lines) {
    if (seenBoq.has(line.boqItemId)) {
      findings.push({
        code: 'DUPLICATE_BOQ_ITEM_IN_CLAIM',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `Duplicate entry detected for BOQ item ${line.itemCode} in the same claim.`,
        evidence: `Multiple rows reference boqItemId=${line.boqItemId}`,
        responsibleRole: 'Project Engineer',
        recommendedAction: 'Combine quantities into a single row per BOQ item.',
      });
    }
    seenBoq.add(line.boqItemId);

    if (!Number.isFinite(line.currentClaimedQty) || line.currentClaimedQty <= 0) {
      findings.push({
        code: 'NON_POSITIVE_QUANTITY',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `Claimed quantity for ${line.itemCode} must be greater than zero.`,
        evidence: `currentClaimedQty=${line.currentClaimedQty}`,
        responsibleRole: 'Project Engineer',
        recommendedAction: 'Enter a valid positive measured quantity.',
      });
      continue;
    }

    if (line.revisedContractQty <= 0) {
      findings.push({
        code: 'MISSING_MEASUREMENT_BASIS',
        severity: 'AMBER',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `BOQ line ${line.itemCode} has zero revised contract quantity; verify contractual measurement basis.`,
        evidence: `revisedContractQty=${line.revisedContractQty}`,
        responsibleRole: 'Project Manager / QS Engineer',
        recommendedAction: 'Confirm contract BOQ quantity or approved variation before billing.',
      });
    }

    // Deductive VO scope reconciliation exception (§10D)
    if (line.revisedContractQty > 0 && line.previousApprovedQty > line.revisedContractQty + 0.0001) {
      findings.push({
        code: 'SCOPE_BELOW_APPROVED_RECONCILIATION',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `Deductive variation reduced revised scope (${line.revisedContractQty}) below previously approved quantity (${line.previousApprovedQty}) on ${line.itemCode}.`,
        evidence: `prevApproved=${line.previousApprovedQty} > revisedQty=${line.revisedContractQty}`,
        responsibleRole: 'Project Manager / Project Director',
        recommendedAction: 'Resolve deductive reconciliation adjustment before claiming additional progress on this item; historical claims remain preserved.',
      });
      continue;
    }

    // Already 100% completed / billed
    if (line.revisedContractQty > 0 && line.previousApprovedQty >= line.revisedContractQty - 0.0001) {
      findings.push({
        code: 'ALREADY_FULLY_ACCOMPLISHED',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `BOQ item ${line.itemCode} is already 100% accomplished (${line.previousApprovedQty}/${line.revisedContractQty} ${line.unit}).`,
        evidence: `billed=${line.totalBilledQty}, prevApproved=${line.previousApprovedQty}`,
        responsibleRole: 'Project Engineer',
        recommendedAction: 'Remove this item or obtain an approved additive Variation Order first.',
      });
      continue;
    }

    // Pending claim overlap conflict
    const projectedWithPending = line.previousApprovedQty + line.otherPendingClaimQty + line.currentClaimedQty;
    if (line.revisedContractQty > 0 && projectedWithPending > line.revisedContractQty + 0.0001) {
      const isPendingConflict = line.otherPendingClaimQty > 0 && line.previousApprovedQty + line.currentClaimedQty <= line.revisedContractQty + 0.0001;
      findings.push({
        code: isPendingConflict ? 'PENDING_QUANTITY_CONFLICT' : 'EXCESS_CONTRACT_QUANTITY',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: isPendingConflict
          ? `Claiming ${line.currentClaimedQty} ${line.unit} on ${line.itemCode} conflicts with ${line.otherPendingClaimQty} ${line.unit} already pending inspection/approval.`
          : `Cumulative quantity (${(line.previousApprovedQty + line.currentClaimedQty).toFixed(2)}) exceeds approved revised quantity (${line.revisedContractQty.toFixed(2)}) on ${line.itemCode}.`,
        evidence: `prev=${line.previousApprovedQty}, otherPending=${line.otherPendingClaimQty}, claimed=${line.currentClaimedQty}, revised=${line.revisedContractQty}`,
        responsibleRole: 'Project Engineer',
        recommendedAction: isPendingConflict
          ? 'Wait for pending claim resolution or reduce claimed quantity to remaining eligible balance.'
          : 'Reduce quantity to remaining eligible balance or secure an approved additive Variation Order.',
      });
    }

    // Material issuance supporting variance check (AMBER advisory only — material issuance does not prove/disprove installation!)
    if (
      line.materialIssuedQty !== null &&
      line.materialIssuedQty !== undefined &&
      line.materialIssuedQty > 0 &&
      line.currentClaimedQty > line.materialIssuedQty * 1.25
    ) {
      findings.push({
        code: 'MATERIAL_CONSUMPTION_VARIANCE',
        severity: 'AMBER',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `Claimed installation quantity (${line.currentClaimedQty}) exceeds linked material issuances (${line.materialIssuedQty}) by >25% on ${line.itemCode}.`,
        evidence: `claimed=${line.currentClaimedQty}, issued=${line.materialIssuedQty}`,
        responsibleRole: 'Site Inspector / Warehouseman',
        recommendedAction: 'Verify material supply source (e.g., subcontractor-supplied or prior inventory) during field inspection.',
      });
    }

    if (ctx.requireInspectionCheck && !line.hasVerifiedInspection) {
      findings.push({
        code: 'MISSING_FIELD_INSPECTION',
        severity: 'RED',
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        reason: `No verified site inspection recorded for ${line.itemCode}.`,
        evidence: '0 verified Inspection records',
        responsibleRole: 'Site Engineer / QA-QC Inspector',
        recommendedAction: 'Complete independent field inspection verification before final approval.',
      });
    }
  }

  // Advisory contextual checks (AMBER)
  if (ctx.hasExistingSamePeriodClaim) {
    findings.push({
      code: 'SAME_PERIOD_MULTIPLE_CLAIMS',
      severity: 'AMBER',
      reason: `Another accomplishment already exists for period "${ctx.billingPeriod}".`,
      evidence: 'Existing record shares identical billingPeriod label',
      responsibleRole: 'Project Manager',
      recommendedAction: 'Confirm distinct work zones/measurements so duplicate quantities are not claimed.',
    });
  }

  if (ctx.hasUnapprovedVariationOrders) {
    findings.push({
      code: 'PENDING_VARIATION_ORDERS_EXCLUDED',
      severity: 'AMBER',
      reason: 'Unapproved variation orders exist on this project and are excluded from eligible quantities.',
      evidence: 'Pending VOs detected',
      responsibleRole: 'Project Manager / Project Director',
      recommendedAction: 'Approve variation orders before claiming additional VO scope.',
    });
  }

  if (ctx.subcontractApprovedTotal > 0 && ctx.projectApprovedTotal > 0) {
    findings.push({
      code: 'SUBCONTRACT_DOUBLE_COUNT_REMINDER',
      severity: 'AMBER',
      reason: 'Active approved subcontract accomplishments exist; verify claimed client quantities do not double-count subcontract work.',
      evidence: `Subcontract approved total PHP ${ctx.subcontractApprovedTotal.toFixed(2)}`,
      responsibleRole: 'Project Manager / QS Engineer',
      recommendedAction: 'Reconcile subcontractor measured work against main BOQ pay items prior to endorsement.',
    });
  }

  if (ctx.scheduleVariancePct !== null && ctx.scheduleVariancePct < -10) {
    findings.push({
      code: 'SIGNIFICANT_SCHEDULE_VARIANCE',
      severity: 'AMBER',
      reason: `Physical progress trails planned schedule by ${Math.abs(ctx.scheduleVariancePct).toFixed(2)}%.`,
      evidence: `SV% = ${ctx.scheduleVariancePct.toFixed(2)}%`,
      responsibleRole: 'Project Manager',
      recommendedAction: 'Review delayed activities and recovery plan in Project Scheduling.',
    });
  }

  if (!ctx.hasCostBaseline) {
    findings.push({
      code: 'MISSING_COST_EVM_BASELINE',
      severity: 'AMBER',
      reason: 'Cost-loaded EVM baseline or active schedule baseline is incomplete.',
      evidence: 'Insufficient baseline data for full PV/EV/SPI/CPI',
      responsibleRole: 'Project Manager / Finance Officer',
      recommendedAction: 'Establish Contractor Target Cost Budget and approved schedule baseline for EVM tracking.',
    });
  } else if (ctx.costPerformanceIndex !== null && ctx.costPerformanceIndex < 0.9) {
    findings.push({
      code: 'COST_OVERRUN_ALERT',
      severity: 'AMBER',
      reason: `Cost Performance Index (CPI = ${ctx.costPerformanceIndex.toFixed(2)}) indicates potential cost overrun.`,
      evidence: `CPI < 0.90`,
      responsibleRole: 'Project Director / Finance Officer',
      recommendedAction: 'Audit actual labor, equipment, and material costs in Profitability Center.',
    });
  }

  const redCount = findings.filter((f) => f.severity === 'RED').length;
  const amberCount = findings.filter((f) => f.severity === 'AMBER').length;

  if (findings.length === 0) {
    findings.push({
      code: 'ALL_DETERMINISTIC_CHECKS_PASSED',
      severity: 'GREEN',
      reason: 'All deterministic quantity, BOQ scope, overlap, and valuation checks passed.',
      evidence: `${ctx.lines.length} BOQ line(s) validated against approved revised contract scope.`,
      responsibleRole: 'Site Inspector / Project Manager',
      recommendedAction: 'Proceed to Submit for Inspection.',
    });
  }

  const greenCount = findings.filter((f) => f.severity === 'GREEN').length;
  const overallStatus: ValidationSeverity = redCount > 0 ? 'RED' : amberCount > 0 ? 'AMBER' : 'GREEN';

  return {
    overallStatus,
    deterministicBlocked: redCount > 0,
    aiStatus: 'UNAVAILABLE_DETERMINISTIC_ONLY',
    aiAdvisoryNote:
      'Deterministic validation completed. Optional AI narrative advisory is skipped when AI service is unavailable; deterministic controls remain fully active.',
    checkedAt: new Date().toISOString(),
    summary: { greenCount, amberCount, redCount },
    findings,
  };
}
