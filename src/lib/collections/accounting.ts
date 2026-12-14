import type {
  AdvanceRecoupmentRow,
  AdvanceRegisterEntry,
  AgingSummaryBuckets,
  BillingReceivableRow,
  BillingScheduleMeta,
  Bir2307CertificateRecord,
  Bir2307Status,
  CashFlowForecastRow,
  CollectionApprovalStatus,
  CollectionBillingType,
  CollectionOverviewSummary,
  CollectionPaymentHistoryRow,
  CollectionPaymentMeta,
  CollectionTaxRuleConfig,
  CollectionsProjectOption,
  PaymentClearanceStatus,
  PaymentMethodType,
  RetentionRegisterEntry,
  UpstreamPrerequisiteNotice,
} from './types';

// Exact minor-unit (centavo) arithmetic — eliminates IEEE-754 rounding drift on PHP currency calculations
export function toCents(value: number | string | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function sumCents(values: ReadonlyArray<number>): number {
  let total = 0;
  for (const v of values) total += toCents(v);
  return total;
}

export function normalizeBillingType(raw: string | null | undefined): CollectionBillingType {
  const norm = String(raw || 'PROGRESS')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (norm === 'DOWNPAYMENT' || norm === 'DOWN_PAYMENT') return 'DOWNPAYMENT';
  if (norm === 'MOBILIZATION_ADVANCE' || norm === 'MOBILIZATION' || norm === 'ADVANCE_PAYMENT') {
    return 'MOBILIZATION_ADVANCE';
  }
  if (norm === 'VARIATION_ORDER' || norm === 'VO' || norm === 'CHANGE_ORDER') return 'VARIATION_ORDER';
  if (norm === 'FINAL' || norm === 'FINAL_BILLING') return 'FINAL';
  if (norm === 'RETENTION_RELEASE' || norm === 'RETENTION') return 'RETENTION_RELEASE';
  return 'PROGRESS';
}

export function isAdvanceBillingType(t: CollectionBillingType): boolean {
  return t === 'DOWNPAYMENT' || t === 'MOBILIZATION_ADVANCE';
}

export function isRetentionReleaseType(t: CollectionBillingType): boolean {
  return t === 'RETENTION_RELEASE';
}

export function isProgressRevenueBillingType(t: CollectionBillingType): boolean {
  return t === 'PROGRESS' || t === 'VARIATION_ORDER' || t === 'FINAL';
}

export interface DeductionInput {
  readonly grossBilling: number;
  readonly advanceRecoupment?: number;
  readonly retention?: number;
  readonly creditableIncomeTaxWithheld?: number;
  readonly creditableVatWithheld?: number;
  readonly otherDeductions?: number;
}

export interface ComputedDeductions {
  readonly grossBilling: number;
  readonly advanceRecoupment: number;
  readonly retention: number;
  readonly creditableIncomeTaxWithheld: number;
  readonly creditableVatWithheld: number;
  readonly otherDeductions: number;
  readonly totalDeductions: number;
  readonly totalWithholdingTax: number;
  readonly netCollectibleAmount: number;
}

export function computeBillingDeductions(input: DeductionInput): ComputedDeductions {
  const grossCents = toCents(input.grossBilling);
  const advCents = toCents(input.advanceRecoupment);
  const retCents = toCents(input.retention);
  const ewtCents = toCents(input.creditableIncomeTaxWithheld);
  const vatCents = toCents(input.creditableVatWithheld);
  const othCents = toCents(input.otherDeductions);

  if (grossCents < 0) throw new Error('INVALID_DEDUCTIONS: Gross billing cannot be negative.');
  if (advCents < 0 || retCents < 0 || ewtCents < 0 || vatCents < 0 || othCents < 0) {
    throw new Error('INVALID_DEDUCTIONS: Deduction amounts cannot be negative.');
  }

  const totalDeductionsCents = advCents + retCents + ewtCents + vatCents + othCents;
  if (totalDeductionsCents > grossCents) {
    throw new Error(
      `INVALID_DEDUCTIONS: Total deductions (${fromCents(totalDeductionsCents).toFixed(2)}) exceed gross billing (${fromCents(grossCents).toFixed(2)}).`
    );
  }

  const netCents = grossCents - totalDeductionsCents;
  return {
    grossBilling: fromCents(grossCents),
    advanceRecoupment: fromCents(advCents),
    retention: fromCents(retCents),
    creditableIncomeTaxWithheld: fromCents(ewtCents),
    creditableVatWithheld: fromCents(vatCents),
    otherDeductions: fromCents(othCents),
    totalDeductions: fromCents(totalDeductionsCents),
    totalWithholdingTax: fromCents(ewtCents + vatCents),
    netCollectibleAmount: fromCents(netCents),
  };
}

export interface RawProjectForCollections {
  readonly id: string;
  readonly name: string;
  readonly client: string | null;
  readonly contractNumber: string | null;
  readonly status: string;
  readonly contractAmount: number;
  readonly retentionPercentage: number;
  readonly withholdingTaxPercentage: number;
  readonly mobilizationAdvanceAmount: number;
  readonly paymentTerms: string | null;
  readonly approvedVariationOrderTotal: number;
  readonly awardedBoqCount: number;
}

export interface RawBillingForCollections {
  readonly id: string;
  readonly projectId: string;
  readonly billingNumber: string;
  readonly billingType: string;
  readonly billingDate: Date | string;
  readonly billingPeriodFrom: Date | string;
  readonly billingPeriodTo: Date | string;
  readonly currentBillingAmount: number;
  readonly status: string;
  readonly approvedById: string | null;
  readonly deductions: ReadonlyArray<{
    readonly grossBilling: number;
    readonly retention: number;
    readonly withholdingTax: number;
    readonly vat: number;
    readonly mobilizationAdvanceRecoupment: number;
    readonly previousOverpayment: number;
    readonly liquidatedDamages: number;
    readonly backCharges: number;
    readonly otherDeductions: number;
    readonly netAmountDue: number;
  }>;
  readonly payments: ReadonlyArray<{
    readonly id: string;
    readonly amountPaid: number;
    readonly paymentDate: Date | string;
    readonly paymentReferenceNumber: string | null;
    readonly bankOrCheckNumber: string | null;
    readonly orNumber: string | null;
    readonly ewtCertificateReference: string | null;
    readonly paymentStatus: string;
    readonly remarks: string | null;
    readonly createdAt: Date | string;
    readonly uboqReceiptAllocation?: {
      readonly receiptId: string;
      readonly receipt?: {
        readonly id: string;
        readonly receiptReference: string;
        readonly status: string;
        readonly verifiedById: string | null;
        readonly verifiedAt: Date | string | null;
      } | null;
    } | null;
  }>;
}

function toIsoDate(d: Date | string | null | undefined): string {
  if (!d) return new Date().toISOString().slice(0, 10);
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  return dt.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function parsePaymentTermsDays(terms: string | null | undefined): number {
  const m = String(terms || '').match(/(\d+)\s*day/i);
  if (m) {
    const parsed = Number.parseInt(m[1], 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 365) return parsed;
  }
  return 30;
}

function derivePaymentStatuses(
  paymentStatusRaw: string,
  meta: CollectionPaymentMeta | undefined,
  receiptStatus: string | null
): {
  approvalStatus: CollectionApprovalStatus;
  clearanceStatus: PaymentClearanceStatus;
  countsAsPostedCash: boolean;
  countsAsPendingVerification: boolean;
} {
  const upper = String(paymentStatusRaw || '').trim().toUpperCase();
  const metaApproval = meta?.approvalStatus;
  const metaClearance = meta?.clearanceStatus;

  if (
    metaApproval === 'REVERSED' ||
    upper === 'REVERSED' ||
    upper === 'VOID' ||
    upper === 'CANCELLED' ||
    upper === 'BOUNCED' ||
    metaClearance === 'BOUNCED' ||
    metaClearance === 'CANCELLED'
  ) {
    return {
      approvalStatus: 'REVERSED',
      clearanceStatus: metaClearance || (upper === 'BOUNCED' ? 'BOUNCED' : 'CANCELLED'),
      countsAsPostedCash: false,
      countsAsPendingVerification: false,
    };
  }

  if (metaApproval === 'DRAFT' || upper === 'DRAFT') {
    return {
      approvalStatus: 'DRAFT',
      clearanceStatus: metaClearance || 'PENDING_CLEARANCE',
      countsAsPostedCash: false,
      countsAsPendingVerification: true,
    };
  }

  if (metaApproval === 'FOR_VERIFICATION' || upper === 'FOR_VERIFICATION' || upper === 'PENDING') {
    return {
      approvalStatus: 'FOR_VERIFICATION',
      clearanceStatus: metaClearance || 'PENDING_CLEARANCE',
      countsAsPostedCash: false,
      countsAsPendingVerification: true,
    };
  }

  const isPosted =
    metaApproval === 'POSTED' ||
    upper === 'PAID' ||
    upper === 'POSTED' ||
    upper === 'VERIFIED' ||
    receiptStatus === 'VERIFIED';

  return {
    approvalStatus: isPosted ? 'POSTED' : 'FOR_VERIFICATION',
    clearanceStatus: metaClearance || (isPosted ? 'CLEARED' : 'PENDING_CLEARANCE'),
    countsAsPostedCash: isPosted,
    countsAsPendingVerification: !isPosted,
  };
}

export function buildCollectionsComputation(params: {
  readonly projects: ReadonlyArray<RawProjectForCollections>;
  readonly billings: ReadonlyArray<RawBillingForCollections>;
  readonly scheduleMetaByBillingId: ReadonlyMap<string, BillingScheduleMeta>;
  readonly paymentMetaByPaymentId: ReadonlyMap<string, CollectionPaymentMeta>;
  readonly certificates: ReadonlyArray<Bir2307CertificateRecord>;
  readonly taxRules: ReadonlyArray<CollectionTaxRuleConfig>;
  readonly asOfDate?: Date;
}) {
  const asOf = params.asOfDate ?? new Date();
  const asOfIso = toIsoDate(asOf);
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));

  const projectOptions: CollectionsProjectOption[] = params.projects.map((p) => {
    const origCents = toCents(p.contractAmount);
    const voCents = toCents(p.approvedVariationOrderTotal);
    return {
      id: p.id,
      name: p.name,
      client: p.client || 'Client / Agency',
      contractNumber: p.contractNumber,
      status: p.status,
      originalContractAmount: fromCents(origCents),
      approvedVariationOrders: fromCents(voCents),
      revisedContractAmount: fromCents(origCents + voCents),
      retentionPercentage: p.retentionPercentage,
      withholdingTaxPercentage: p.withholdingTaxPercentage,
      mobilizationAdvanceAmount: p.mobilizationAdvanceAmount,
      paymentTerms: p.paymentTerms,
    };
  });

  // Map verified/utilized BIR 2307 certificates per billing
  const certsByBillingId = new Map<string, Bir2307CertificateRecord[]>();
  for (const cert of params.certificates) {
    for (const bid of cert.billingIds) {
      const list = certsByBillingId.get(bid) ?? [];
      list.push(cert);
      certsByBillingId.set(bid, list);
    }
  }

  const allPayments: CollectionPaymentHistoryRow[] = [];
  const receivableRows: BillingReceivableRow[] = [];
  const retentionEntries: RetentionRegisterEntry[] = [];
  const advanceEntries: AdvanceRegisterEntry[] = [];
  const advanceRecoupments: AdvanceRecoupmentRow[] = [];

  let origContractCents = 0;
  let approvedVoCents = 0;
  for (const p of params.projects) {
    origContractCents += toCents(p.contractAmount);
    approvedVoCents += toCents(p.approvedVariationOrderTotal);
  }

  let approvedProgressBillingsCents = 0;
  let advancesCollectedCents = 0;
  let totalCashCollectionsCents = 0;
  let outstandingRegularReceivableCents = 0;
  let retentionDeductedCents = 0;
  let retentionReleaseApprovedCents = 0;
  let retentionReleasedCollectedCents = 0;
  let ewtWithheldCents = 0;
  let vatWithheldCents = 0;
  let totalAdvanceRecoupedCents = 0;
  let contractualAdvancesAuthorizedCents = 0;
  let expectedUpcomingCents = 0;
  let overdueCents = 0;
  let openBillingsCount = 0;
  let pendingVerificationCollectionsCount = 0;

  let agingCurrentCents = 0;
  let aging1to30Cents = 0;
  let aging31to60Cents = 0;
  let aging61to90Cents = 0;
  let agingOver90Cents = 0;

  const forecastByMonth = new Map<string, { expectedCents: number; collectedCents: number; count: number }>();

  for (const b of params.billings) {
    const proj = projectMap.get(b.projectId);
    const projectName = proj?.name || b.projectId;
    const client = proj?.client || 'Client / Agency';
    const bType = normalizeBillingType(b.billingType);
    const statusUpper = String(b.status || 'DRAFT').trim().toUpperCase();
    const isRejectedOrCancelled = statusUpper === 'REJECTED' || statusUpper === 'CANCELLED';
    const isApprovedFamily = ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(statusUpper);

    const ded = b.deductions[0];
    const grossCents = toCents(ded?.grossBilling ?? b.currentBillingAmount);
    const advRecoupCents = toCents(ded?.mobilizationAdvanceRecoupment ?? 0);
    const retCents = toCents(ded?.retention ?? 0);
    const ewtCents = toCents(ded?.withholdingTax ?? 0);
    const vatCents = toCents(ded?.vat ?? 0);
    const otherDedCents =
      toCents(ded?.previousOverpayment ?? 0) +
      toCents(ded?.liquidatedDamages ?? 0) +
      toCents(ded?.backCharges ?? 0) +
      toCents(ded?.otherDeductions ?? 0);
    const totalDedCents = advRecoupCents + retCents + ewtCents + vatCents + otherDedCents;
    const netCollectibleCents =
      ded && Number.isFinite(Number(ded.netAmountDue))
        ? toCents(ded.netAmountDue)
        : Math.max(0, grossCents - totalDedCents);

    const schedMeta = params.scheduleMetaByBillingId.get(b.id);
    const billingDateIso = toIsoDate(b.billingDate);
    const dueDateIso = schedMeta?.dueDate || addDaysIso(billingDateIso, parsePaymentTermsDays(proj?.paymentTerms));
    const expectedDateIso = schedMeta?.expectedCollectionDate || dueDateIso;

    let postedCashCents = 0;
    let pendingVerifCents = 0;
    const billingPaymentRows: CollectionPaymentHistoryRow[] = [];

    for (const p of b.payments) {
      const pMeta = params.paymentMetaByPaymentId.get(p.id);
      const receipt = p.uboqReceiptAllocation?.receipt ?? null;
      const derived = derivePaymentStatuses(p.paymentStatus, pMeta, receipt?.status ?? null);
      const amtCents = toCents(p.amountPaid);

      if (derived.countsAsPostedCash) {
        postedCashCents += amtCents;
        const pMonth = toIsoDate(p.paymentDate).slice(0, 7);
        const fc = forecastByMonth.get(pMonth) ?? { expectedCents: 0, collectedCents: 0, count: 0 };
        fc.collectedCents += amtCents;
        forecastByMonth.set(pMonth, fc);
      } else if (derived.countsAsPendingVerification) {
        pendingVerifCents += amtCents;
        pendingVerificationCollectionsCount += 1;
      }

      const row: CollectionPaymentHistoryRow = {
        id: p.id,
        projectId: b.projectId,
        projectName,
        billingId: b.id,
        billingNumber: b.billingNumber,
        billingType: bType,
        receiptId: receipt?.id ?? pMeta?.receiptId ?? null,
        receiptReference: receipt?.receiptReference ?? pMeta?.receiptReference ?? null,
        receiptStatus: receipt?.status ?? null,
        paymentDate: toIsoDate(p.paymentDate),
        amountPaid: fromCents(amtCents),
        paymentMethod: (pMeta?.paymentMethod ?? 'BANK_TRANSFER') as PaymentMethodType,
        paymentReferenceNumber: p.paymentReferenceNumber,
        bankOrCheckNumber: p.bankOrCheckNumber,
        orNumber: p.orNumber,
        ewtCertificateReference: p.ewtCertificateReference,
        paymentStatus: p.paymentStatus,
        approvalStatus: derived.approvalStatus,
        clearanceStatus: derived.clearanceStatus,
        bir2307Status:
          pMeta?.bir2307Status ??
          (ewtCents + vatCents === 0
            ? 'NOT_APPLICABLE'
            : p.ewtCertificateReference
              ? 'RECEIVED'
              : 'PENDING'),
        supportingDocName: pMeta?.supportingDocName ?? null,
        remarks: p.remarks,
        reversalReason: pMeta?.reversalReason ?? null,
        verifiedById: receipt?.verifiedById ?? pMeta?.verifiedById ?? null,
        verifiedAt: receipt?.verifiedAt
          ? toIsoDate(receipt.verifiedAt)
          : pMeta?.verifiedAt ?? null,
        createdAt: toIsoDate(p.createdAt),
      };
      billingPaymentRows.push(row);
      allPayments.push(row);
    }

    const outstandingCents = isApprovedFamily ? Math.max(0, netCollectibleCents - postedCashCents) : 0;

    // Aging calculation against due date for open approved receivables
    const dueMs = new Date(`${dueDateIso}T00:00:00.000Z`).getTime();
    const asOfMs = new Date(`${asOfIso}T00:00:00.000Z`).getTime();
    const daysPastDue = outstandingCents > 0 ? Math.max(0, Math.floor((asOfMs - dueMs) / 86_400_000)) : 0;

    let agingBucket: BillingReceivableRow['agingBucket'] = 'SETTLED';
    if (isApprovedFamily && outstandingCents > 0) {
      if (daysPastDue <= 0) agingBucket = 'CURRENT';
      else if (daysPastDue <= 30) agingBucket = '1_30';
      else if (daysPastDue <= 60) agingBucket = '31_60';
      else if (daysPastDue <= 90) agingBucket = '61_90';
      else agingBucket = 'OVER_90';
    }

    // Derive BIR 2307 status for this billing
    const linkedCerts = certsByBillingId.get(b.id) ?? [];
    let billingBirStatus: Bir2307Status = 'NOT_APPLICABLE';
    if (ewtCents + vatCents > 0) {
      if (linkedCerts.some((c) => c.verificationStatus === 'UTILIZED')) billingBirStatus = 'UTILIZED';
      else if (linkedCerts.some((c) => c.verificationStatus === 'VERIFIED')) billingBirStatus = 'VERIFIED';
      else if (linkedCerts.some((c) => c.verificationStatus === 'DISPUTED')) billingBirStatus = 'DISPUTED';
      else if (linkedCerts.some((c) => c.verificationStatus === 'CORRECTED')) billingBirStatus = 'CORRECTED';
      else if (linkedCerts.some((c) => c.verificationStatus === 'RECEIVED')) billingBirStatus = 'RECEIVED';
      else billingBirStatus = 'PENDING';
    }

    let collectionStatus: BillingReceivableRow['collectionStatus'] = 'UNAPPROVED';
    if (isApprovedFamily) {
      if (outstandingCents === 0 && netCollectibleCents > 0) {
        collectionStatus = 'FULLY_COLLECTED';
      } else if (pendingVerifCents > 0 && postedCashCents === 0) {
        collectionStatus = 'PENDING_VERIFICATION';
      } else if (postedCashCents > 0) {
        collectionStatus = 'PARTIALLY_COLLECTED';
      } else if (daysPastDue > 0) {
        collectionStatus = 'OVERDUE';
      } else {
        collectionStatus = 'UNCOLLECTED';
      }
    }

    const row: BillingReceivableRow = {
      id: b.id,
      projectId: b.projectId,
      projectName,
      client,
      contractNumber: proj?.contractNumber ?? null,
      billingNumber: b.billingNumber,
      billingType: bType,
      billingDate: billingDateIso,
      billingPeriodFrom: toIsoDate(b.billingPeriodFrom),
      billingPeriodTo: toIsoDate(b.billingPeriodTo),
      dueDate: dueDateIso,
      expectedCollectionDate: expectedDateIso,
      billingStatus: statusUpper,
      approvedById: b.approvedById,
      grossApprovedBilling: fromCents(grossCents),
      advanceRecoupment: fromCents(advRecoupCents),
      retention: fromCents(retCents),
      creditableIncomeTaxWithheld: fromCents(ewtCents),
      creditableVatWithheld: fromCents(vatCents),
      otherDeductions: fromCents(otherDedCents),
      totalDeductions: fromCents(totalDedCents),
      netCollectibleAmount: fromCents(netCollectibleCents),
      actualCashCollected: fromCents(postedCashCents),
      pendingVerificationAmount: fromCents(pendingVerifCents),
      outstandingRegularBalance: fromCents(outstandingCents),
      collectionStatus,
      daysPastDue,
      agingBucket,
      bir2307Status: billingBirStatus,
      retentionReleaseCondition: schedMeta?.retentionReleaseCondition ?? null,
      expectedRetentionReleaseDate: schedMeta?.expectedRetentionReleaseDate ?? null,
      payments: billingPaymentRows,
    };
    receivableRows.push(row);

    if (isRejectedOrCancelled || !isApprovedFamily) continue;

    // Accumulate authoritative KPIs without double counting advances or retention releases as progress revenue!
    totalCashCollectionsCents += postedCashCents;

    if (isProgressRevenueBillingType(bType)) {
      approvedProgressBillingsCents += grossCents;
    }

    if (isAdvanceBillingType(bType)) {
      contractualAdvancesAuthorizedCents += grossCents;
      advancesCollectedCents += postedCashCents;
      advanceEntries.push({
        billingId: b.id,
        projectId: b.projectId,
        projectName,
        client,
        billingNumber: b.billingNumber,
        billingType: bType,
        billingDate: billingDateIso,
        grossAdvanceAmount: fromCents(grossCents),
        netAdvanceCollectible: fromCents(netCollectibleCents),
        actualAdvanceCollected: fromCents(postedCashCents),
        billingStatus: statusUpper,
      });
    }

    if (isRetentionReleaseType(bType)) {
      retentionReleaseApprovedCents += grossCents;
      retentionReleasedCollectedCents += postedCashCents;
    } else {
      // Regular receivables, aging, and regular open counts exclude retention-release billings (tracked separately in retention receivable)
      outstandingRegularReceivableCents += outstandingCents;
      if (outstandingCents > 0) {
        openBillingsCount += 1;
        const fMonth = expectedDateIso.slice(0, 7);
        const fc = forecastByMonth.get(fMonth) ?? { expectedCents: 0, collectedCents: 0, count: 0 };
        fc.expectedCents += outstandingCents;
        fc.count += 1;
        forecastByMonth.set(fMonth, fc);

        if (daysPastDue > 0) {
          overdueCents += outstandingCents;
        } else {
          expectedUpcomingCents += outstandingCents;
        }

        if (agingBucket === 'CURRENT') agingCurrentCents += outstandingCents;
        else if (agingBucket === '1_30') aging1to30Cents += outstandingCents;
        else if (agingBucket === '31_60') aging31to60Cents += outstandingCents;
        else if (agingBucket === '61_90') aging61to90Cents += outstandingCents;
        else if (agingBucket === 'OVER_90') agingOver90Cents += outstandingCents;
      }
    }

    // Deductions are counted ONCE per approved billing — never multiplied by partial payments
    if (advRecoupCents > 0) {
      totalAdvanceRecoupedCents += advRecoupCents;
      advanceRecoupments.push({
        billingId: b.id,
        projectId: b.projectId,
        projectName,
        billingNumber: b.billingNumber,
        billingDate: billingDateIso,
        recoupmentAmount: fromCents(advRecoupCents),
      });
    }

    if (retCents > 0) {
      retentionDeductedCents += retCents;
      retentionEntries.push({
        billingId: b.id,
        projectId: b.projectId,
        projectName,
        client,
        billingNumber: b.billingNumber,
        billingType: bType,
        billingDate: billingDateIso,
        retentionDeducted: fromCents(retCents),
        retentionReleasedCollected: 0,
        releaseCondition: schedMeta?.retentionReleaseCondition ?? 'Final Acceptance & Defect Liability Expiry',
        expectedReleaseDate: schedMeta?.expectedRetentionReleaseDate ?? null,
        status: 'HELD',
      });
    }

    ewtWithheldCents += ewtCents;
    vatWithheldCents += vatCents;
  }

  // Per-project fallback for legacy projects where mobilizationAdvanceAmount was set on Project without an advance billing yet
  const projectsWithAdvanceBilling = new Set(advanceEntries.map((a) => a.projectId));
  for (const p of params.projects) {
    if (projectsWithAdvanceBilling.has(p.id)) continue;
    const legacyMobCents = toCents(p.mobilizationAdvanceAmount);
    if (legacyMobCents > 0) {
      contractualAdvancesAuthorizedCents += legacyMobCents;
      advancesCollectedCents += legacyMobCents;
    }
  }

  // Tax credit reconciliation from BIR Form 2307 register
  let verifiedTaxCreditsCents = 0;
  let utilizedTaxCreditsCents = 0;
  for (const cert of params.certificates) {
    if (cert.verificationStatus === 'VERIFIED' || cert.verificationStatus === 'UTILIZED') {
      verifiedTaxCreditsCents += toCents(cert.totalTaxWithheld);
      utilizedTaxCreditsCents += toCents(cert.utilizedAmount);
    }
  }

  // Missing certificate monitoring per billing
  const missingCertificateBillings: Array<{
    readonly billingId: string;
    readonly projectId: string;
    readonly projectName: string;
    readonly client: string;
    readonly billingNumber: string;
    readonly billingDate: string;
    readonly ewtWithheld: number;
    readonly vatWithheld: number;
    readonly totalWithheld: number;
    readonly verifiedCertificateAmount: number;
    readonly missingCertificateAmount: number;
  }> = [];

  for (const row of receivableRows) {
    if (!['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(row.billingStatus)) continue;
    const totalWhCents = toCents(row.creditableIncomeTaxWithheld) + toCents(row.creditableVatWithheld);
    if (totalWhCents <= 0) continue;

    const linkedCerts = (certsByBillingId.get(row.id) ?? []).filter((c) =>
      ['VERIFIED', 'UTILIZED'].includes(c.verificationStatus)
    );
    const verifiedForBillingCents = linkedCerts.reduce((sum, c) => sum + toCents(c.totalTaxWithheld), 0);
    const missingCents = Math.max(0, totalWhCents - verifiedForBillingCents);
    if (missingCents > 0) {
      missingCertificateBillings.push({
        billingId: row.id,
        projectId: row.projectId,
        projectName: row.projectName,
        client: row.client,
        billingNumber: row.billingNumber,
        billingDate: row.billingDate,
        ewtWithheld: row.creditableIncomeTaxWithheld,
        vatWithheld: row.creditableVatWithheld,
        totalWithheld: fromCents(totalWhCents),
        verifiedCertificateAmount: fromCents(Math.min(totalWhCents, verifiedForBillingCents)),
        missingCertificateAmount: fromCents(missingCents),
      });
    }
  }

  const totalWithholdingCents = ewtWithheldCents + vatWithheldCents;
  const pendingCertsCents = Math.max(0, totalWithholdingCents - verifiedTaxCreditsCents);
  const outstandingRetentionCents = Math.max(0, retentionDeductedCents - retentionReleasedCollectedCents);
  const remainingUnrecoupedAdvanceCents = Math.max(0, advancesCollectedCents - totalAdvanceRecoupedCents);
  const revisedContractCents = origContractCents + approvedVoCents;
  const remainingUnbilledCents = Math.max(0, revisedContractCents - approvedProgressBillingsCents);

  // Update retention entry statuses per-project so multi-project company views never cross-contaminate release state
  const retDedByProj = new Map<string, number>();
  const retRelApprByProj = new Map<string, number>();
  const retRelColByProj = new Map<string, number>();
  for (const r of receivableRows) {
    if (!['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(r.billingStatus)) continue;
    retDedByProj.set(r.projectId, (retDedByProj.get(r.projectId) ?? 0) + toCents(r.retention));
    if (isRetentionReleaseType(r.billingType)) {
      retRelApprByProj.set(r.projectId, (retRelApprByProj.get(r.projectId) ?? 0) + toCents(r.grossApprovedBilling));
      retRelColByProj.set(r.projectId, (retRelColByProj.get(r.projectId) ?? 0) + toCents(r.actualCashCollected));
    }
  }
  const finalRetentionEntries: RetentionRegisterEntry[] = retentionEntries.map((entry) => {
    const pDed = retDedByProj.get(entry.projectId) ?? 0;
    const pAppr = retRelApprByProj.get(entry.projectId) ?? 0;
    const pCol = retRelColByProj.get(entry.projectId) ?? 0;
    if (pDed > 0 && pCol >= pDed) {
      return { ...entry, retentionReleasedCollected: entry.retentionDeducted, status: 'RELEASED_COLLECTED' };
    }
    if (pAppr > 0 && pCol < pAppr) {
      return { ...entry, status: 'RELEASE_APPROVED' };
    }
    return entry;
  });

  const overview: CollectionOverviewSummary = {
    originalContractAmount: fromCents(origContractCents),
    approvedVariationOrders: fromCents(approvedVoCents),
    revisedContractAmount: fromCents(revisedContractCents),
    totalApprovedProgressBillings: fromCents(approvedProgressBillingsCents),
    totalDownpaymentsAndAdvancesReceived: fromCents(advancesCollectedCents),
    totalActualCashCollections: fromCents(totalCashCollectionsCents),
    outstandingRegularReceivable: fromCents(outstandingRegularReceivableCents),
    outstandingRetentionReceivable: fromCents(outstandingRetentionCents),
    creditableIncomeTaxWithheld: fromCents(ewtWithheldCents),
    creditableVatWithheld: fromCents(vatWithheldCents),
    totalWithholdingTaxes: fromCents(totalWithholdingCents),
    verifiedTaxCredits: fromCents(verifiedTaxCreditsCents),
    utilizedTaxCredits: fromCents(utilizedTaxCreditsCents),
    remainingAvailableTaxCredits: fromCents(Math.max(0, verifiedTaxCreditsCents - utilizedTaxCreditsCents)),
    pendingWithholdingTaxCertificates: fromCents(pendingCertsCents),
    totalAdvanceRecouped: fromCents(totalAdvanceRecoupedCents),
    remainingUnrecoupedAdvances: fromCents(remainingUnrecoupedAdvanceCents),
    remainingUnbilledContractValue: fromCents(remainingUnbilledCents),
    expectedUpcomingCollections: fromCents(expectedUpcomingCents),
    overdueCollections: fromCents(overdueCents),
    openBillingsCount,
    pendingVerificationCollectionsCount,
  };

  const aging: AgingSummaryBuckets = {
    current: fromCents(agingCurrentCents),
    days1to30: fromCents(aging1to30Cents),
    days31to60: fromCents(aging31to60Cents),
    days61to90: fromCents(aging61to90Cents),
    over90: fromCents(agingOver90Cents),
    total: fromCents(agingCurrentCents + aging1to30Cents + aging31to60Cents + aging61to90Cents + agingOver90Cents),
  };

  const cashFlowForecast: CashFlowForecastRow[] = [...forecastByMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([periodMonth, v]) => ({
      periodMonth,
      expectedCollections: fromCents(v.expectedCents),
      actualCashCollected: fromCents(v.collectedCents),
      billingsCount: v.count,
    }));

  // Clear upstream prerequisite notices (Section 5: never display misleading empty states!)
  const prerequisiteNotices: UpstreamPrerequisiteNotice[] = [];
  if (params.projects.length === 0) {
    prerequisiteNotices.push({
      code: 'NO_AUTHORIZED_PROJECT',
      severity: 'warning',
      missingItem: 'Authorized Project Record',
      originatingModule: 'Projects',
      requiredTransaction: 'Create a project or obtain an active project assignment.',
      authorizedAction: 'Open Projects to create or select an authorized project.',
      actionHref: '/projects',
    });
  } else {
    const primaryProject = params.projects[0];
    if (params.projects.length === 1 && toCents(primaryProject.contractAmount) <= 0) {
      prerequisiteNotices.push({
        code: 'CONTRACT_AMOUNT_MISSING',
        severity: 'warning',
        missingItem: 'Verified Contract Amount',
        originatingModule: 'Universal BOQ / Contract Documents',
        requiredTransaction: 'Upload contract agreement / Notice of Award to establish contract authority.',
        authorizedAction: 'Open Project Documents to upload contract evidence.',
        actionHref: `/projects/${primaryProject.id}/documents`,
      });
    }
    const approvedCount = receivableRows.filter((r) =>
      ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(r.billingStatus)
    ).length;
    const draftCount = receivableRows.filter((r) => !['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED'].includes(r.billingStatus)).length;

    if (approvedCount === 0 && draftCount > 0) {
      prerequisiteNotices.push({
        code: 'BILLINGS_AWAITING_APPROVAL',
        severity: 'info',
        missingItem: `${draftCount} Draft Billing(s) Awaiting Approval`,
        originatingModule: 'Progress Billing / Project Workspace',
        requiredTransaction: 'Approve draft billings before recording client cash collections.',
        authorizedAction: 'Approve pending billings in Tab 2 (Billings & Receivables) or Project Workspace.',
        actionHref: params.projects.length === 1 ? `/projects/${primaryProject.id}?tab=billing` : '/progress-billings',
      });
    } else if (approvedCount === 0) {
      prerequisiteNotices.push({
        code: 'NO_APPROVED_BILLINGS_YET',
        severity: 'info',
        missingItem: 'Approved Downpayment or Progress Billing',
        originatingModule: 'Accomplishments & Progress Billing',
        requiredTransaction: 'Record a contractual Downpayment/Advance request in Tab 4C or generate an approved Progress Billing from verified accomplishments.',
        authorizedAction: 'Generate Progress Billing or record a Downpayment request.',
        actionHref: params.projects.length === 1 ? `/progress-billings/${primaryProject.id}/generate` : '/progress-billings',
      });
    }
  }

  return {
    projectOptions,
    overview,
    billings: receivableRows.sort((a, b) => b.billingDate.localeCompare(a.billingDate)),
    payments: allPayments.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)),
    missingCertificateBillings,
    retentionRegister: {
      totalRetentionDeducted: fromCents(retentionDeductedCents),
      totalRetentionReleaseApproved: fromCents(retentionReleaseApprovedCents),
      totalRetentionReleasedCollected: fromCents(retentionReleasedCollectedCents),
      outstandingRetentionBalance: fromCents(outstandingRetentionCents),
      entries: finalRetentionEntries,
      releaseBillings: receivableRows.filter((r) => isRetentionReleaseType(r.billingType)),
    },
    advanceRegister: {
      totalContractualAdvancesAuthorized: fromCents(contractualAdvancesAuthorizedCents),
      totalAdvancesCollected: fromCents(advancesCollectedCents),
      totalAdvanceRecouped: fromCents(totalAdvanceRecoupedCents),
      remainingUnrecoupedBalance: fromCents(remainingUnrecoupedAdvanceCents),
      advanceBillings: advanceEntries,
      recoupments: advanceRecoupments,
    },
    aging,
    cashFlowForecast,
    prerequisiteNotices,
  };
}
