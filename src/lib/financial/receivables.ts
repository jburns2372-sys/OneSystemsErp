/**
 * Authoritative Shared Accounts Receivable Calculation Service
 * (Section 62.18.9 V5.0 — Owner Decision 3: Net Outstanding Collectible Receivables)
 *
 * Single source of truth used across:
 *   - Executive Center (src/app/actions/executiveActions.ts)
 *   - Finance Hub & Reports Center (apps/aws-backend/src/routes/reportActions.ts)
 *   - Unified Accomplishments & Progress Billing (src/lib/accomplishments/unified-service.ts)
 *   - Role Dashboards (apps/aws-backend/src/routes/projects.ts)
 *
 * Accounting Basis:
 *   - Gross Billed (Revenue) = SUM(currentBillingAmount) for non-advance / non-retention-release approved billings
 *   - Deductions = Retention Held + Withholding Tax (WHT) + Advance Recoupment + Liquidated Damages + Back Charges + Other Deductions
 *   - Net Billed (Collectible) = SUM(deductions[0].netAmountDue ?? currentBillingAmount)
 *   - Verified Collections = SUM(eligible posted payment amounts; excludes reversed/void/cancelled/bounced/rejected/draft/pending)
 *   - Net Outstanding Collectible Receivables (Authoritative AR Headline) = SUM_per_billing(MAX(0, netCollectible - verifiedCollected))
 *     excluding RETENTION_RELEASE billings from trade AR double-counting.
 */

export const RECEIVABLE_INELIGIBLE_PAYMENT_STATUSES = new Set([
  'REVERSED',
  'VOID',
  'VOIDED',
  'CANCELLED',
  'BOUNCED',
  'REJECTED',
  'DRAFT',
  'FOR_VERIFICATION',
  'PENDING',
]);

export const RECEIVABLE_NON_REVENUE_BILLING_TYPES = new Set([
  'DOWNPAYMENT',
  'DOWN_PAYMENT',
  'MOBILIZATION_ADVANCE',
  'MOBILIZATION',
  'ADVANCE_PAYMENT',
  'RETENTION_RELEASE',
  'RETENTION',
]);

export const RECEIVABLE_ACTIVE_BILLING_STATUSES = [
  'APPROVED',
  'APPROVED_FOR_PAYMENT',
  'PARTIALLY_PAID',
  'PAID',
] as const;

const RECEIVABLE_ACTIVE_BILLING_STATUS_SET = new Set<string>(RECEIVABLE_ACTIVE_BILLING_STATUSES);

export function isEligibleReceivableBillingStatus(status?: string | null): boolean {
  const st = String(status || '').trim().toUpperCase();
  // When callers omit status on already-filtered projections, treat as eligible;
  // when status is supplied, strictly enforce approved/active statuses (exclude DRAFT/REJECTED/CANCELLED/SUBMITTED).
  if (!st) return true;
  return RECEIVABLE_ACTIVE_BILLING_STATUS_SET.has(st);
}

export interface BillingDeductionInput {
  netAmountDue?: unknown;
  retention?: unknown;
  withholdingTax?: unknown;
  vat?: unknown;
  mobilizationAdvanceRecoupment?: unknown;
  liquidatedDamages?: unknown;
  backCharges?: unknown;
  otherDeductions?: unknown;
}

export interface BillingPaymentInput {
  amountPaid?: unknown;
  paymentStatus?: string | null;
}

export interface ReceivableBillingInput {
  status?: string | null;
  billingType?: string | null;
  currentBillingAmount?: unknown;
  deductions?: BillingDeductionInput[] | null;
  payments?: BillingPaymentInput[] | null;
}

export interface SingleBillingReceivableBreakdown {
  normalizedBillingType: string;
  isRevenueBilling: boolean;
  grossBilled: number;
  retentionHeld: number;
  withholdingTax: number;
  vatAmount: number;
  advanceRecoupment: number;
  liquidatedDamages: number;
  backCharges: number;
  otherDeductions: number;
  totalDeductions: number;
  netBilled: number;
  collected: number;
  netCollectibleOutstanding: number;
}

export interface ReceivablesSummary {
  grossBilled: number;
  retentionHeld: number;
  withholdingTax: number;
  vatAmount: number;
  advanceRecoupment: number;
  liquidatedDamages: number;
  backCharges: number;
  otherDeductions: number;
  totalDeductions: number;
  netBilled: number;
  collected: number;
  /** Authoritative AR Headline: Net Outstanding Collectible Receivables */
  netCollectibleReceivables: number;
  /** Secondary reconciliation reference only: Gross Billed minus Collections */
  grossOutstandingBalance: number;
  billingCount: number;
}

function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function isEligibleCollectionPayment(paymentStatus?: string | null): boolean {
  const st = String(paymentStatus || '').trim().toUpperCase();
  if (!st) return true;
  return !RECEIVABLE_INELIGIBLE_PAYMENT_STATUSES.has(st);
}

export function normalizeBillingType(billingType?: string | null): string {
  return String(billingType || 'PROGRESS')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
}

export function computeSingleBillingReceivable(
  billing: ReceivableBillingInput
): SingleBillingReceivableBreakdown {
  const normalizedBillingType = normalizeBillingType(billing.billingType);
  const isRevenueBilling = !RECEIVABLE_NON_REVENUE_BILLING_TYPES.has(normalizedBillingType);
  const gross = round2(Number(billing.currentBillingAmount || 0));
  const ded = Array.isArray(billing.deductions) ? billing.deductions[0] : undefined;

  const retentionHeld = round2(Number(ded?.retention || 0));
  const withholdingTax = round2(Number(ded?.withholdingTax || 0));
  const vatAmount = round2(Number(ded?.vat || 0));
  const advanceRecoupment = round2(Number(ded?.mobilizationAdvanceRecoupment || 0));
  const liquidatedDamages = round2(Number(ded?.liquidatedDamages || 0));
  const backCharges = round2(Number(ded?.backCharges || 0));
  const otherDeductions = round2(Number(ded?.otherDeductions || 0));

  const explicitDeductions = round2(
    retentionHeld + withholdingTax + advanceRecoupment + liquidatedDamages + backCharges + otherDeductions
  );

  const rawNetDue =
    ded?.netAmountDue !== undefined && ded?.netAmountDue !== null
      ? Number(ded.netAmountDue)
      : Math.max(0, gross - explicitDeductions);
  const netBilled = round2(rawNetDue);
  const totalDeductions =
    explicitDeductions > 0 ? explicitDeductions : round2(Math.max(0, gross - netBilled));

  const collected = round2(
    (billing.payments || []).reduce((sum, pmt) => {
      if (!isEligibleCollectionPayment(pmt.paymentStatus)) return sum;
      return sum + Number(pmt.amountPaid || 0);
    }, 0)
  );

  const netCollectibleOutstanding =
    normalizedBillingType === 'RETENTION_RELEASE'
      ? 0
      : round2(Math.max(0, netBilled - collected));

  return {
    normalizedBillingType,
    isRevenueBilling,
    grossBilled: isRevenueBilling ? gross : 0,
    retentionHeld,
    withholdingTax,
    vatAmount,
    advanceRecoupment,
    liquidatedDamages,
    backCharges,
    otherDeductions,
    totalDeductions,
    netBilled,
    collected,
    netCollectibleOutstanding,
  };
}

export function computeReceivablesSummary(
  billings: ReceivableBillingInput[] | null | undefined
): ReceivablesSummary {
  const list = (Array.isArray(billings) ? billings : []).filter((b) =>
    isEligibleReceivableBillingStatus(b?.status)
  );
  let grossBilled = 0;
  let retentionHeld = 0;
  let withholdingTax = 0;
  let vatAmount = 0;
  let advanceRecoupment = 0;
  let liquidatedDamages = 0;
  let backCharges = 0;
  let otherDeductions = 0;
  let totalDeductions = 0;
  let netBilled = 0;
  let collected = 0;
  let netCollectibleReceivables = 0;

  for (const billing of list) {
    const row = computeSingleBillingReceivable(billing);
    grossBilled += row.grossBilled;
    retentionHeld += row.retentionHeld;
    withholdingTax += row.withholdingTax;
    vatAmount += row.vatAmount;
    advanceRecoupment += row.advanceRecoupment;
    liquidatedDamages += row.liquidatedDamages;
    backCharges += row.backCharges;
    otherDeductions += row.otherDeductions;
    totalDeductions += row.totalDeductions;
    netBilled += row.netBilled;
    collected += row.collected;
    netCollectibleReceivables += row.netCollectibleOutstanding;
  }

  grossBilled = round2(grossBilled);
  collected = round2(collected);

  return {
    grossBilled,
    retentionHeld: round2(retentionHeld),
    withholdingTax: round2(withholdingTax),
    vatAmount: round2(vatAmount),
    advanceRecoupment: round2(advanceRecoupment),
    liquidatedDamages: round2(liquidatedDamages),
    backCharges: round2(backCharges),
    otherDeductions: round2(otherDeductions),
    totalDeductions: round2(totalDeductions),
    netBilled: round2(netBilled),
    collected,
    netCollectibleReceivables: round2(netCollectibleReceivables),
    grossOutstandingBalance: round2(Math.max(0, grossBilled - collected)),
    billingCount: list.length,
  };
}
