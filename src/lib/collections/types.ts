export type CollectionBillingType =
  | 'DOWNPAYMENT'
  | 'MOBILIZATION_ADVANCE'
  | 'PROGRESS'
  | 'VARIATION_ORDER'
  | 'FINAL'
  | 'RETENTION_RELEASE';

export type CollectionApprovalStatus = 'DRAFT' | 'FOR_VERIFICATION' | 'POSTED' | 'REVERSED';

export type PaymentClearanceStatus = 'PENDING_CLEARANCE' | 'CLEARED' | 'BOUNCED' | 'CANCELLED';

export type PaymentMethodType =
  | 'BANK_TRANSFER'
  | 'CHECK'
  | 'LAND_BANK_ADA'
  | 'CASH'
  | 'ONLINE_TRANSFER'
  | 'OTHER';

export type Bir2307Status =
  | 'PENDING'
  | 'RECEIVED'
  | 'VERIFIED'
  | 'DISPUTED'
  | 'CORRECTED'
  | 'UTILIZED'
  | 'NOT_APPLICABLE';

export type WithholdingTaxClassification =
  | 'EWT_INCOME_TAX'
  | 'CREDITABLE_VAT'
  | 'OTHER_WHT';

export interface Bir2307TaxLine {
  readonly atcCode: string;
  readonly taxClassification: WithholdingTaxClassification;
  readonly taxableBase: number;
  readonly taxRate: number;
  readonly taxWithheld: number;
}

export interface Bir2307AmendmentEntry {
  readonly amendedAt: string;
  readonly amendedById: string;
  readonly previousStatus: Bir2307Status;
  readonly newStatus: Bir2307Status;
  readonly previousTotalTaxWithheld: number;
  readonly newTotalTaxWithheld: number;
  readonly reason: string;
}

export interface Bir2307CertificateRecord {
  readonly id: string;
  readonly projectId: string;
  readonly projectName?: string;
  readonly contractRef: string | null;
  readonly withholdingAgent: string;
  readonly payorTin: string;
  readonly payeeTin: string;
  readonly billingIds: ReadonlyArray<string>;
  readonly billingNumbers?: ReadonlyArray<string>;
  readonly paymentIds: ReadonlyArray<string>;
  readonly receiptIds: ReadonlyArray<string>;
  readonly taxableMonthOrQuarter: string;
  readonly taxableYear: number;
  readonly lines: ReadonlyArray<Bir2307TaxLine>;
  readonly ewtAmount: number;
  readonly vatWithheldAmount: number;
  readonly otherWithheldAmount: number;
  readonly totalTaxWithheld: number;
  readonly certificateRef: string;
  readonly issueDate: string | null;
  readonly receiptDate: string | null;
  readonly uploadedDocumentName: string | null;
  readonly uploadedDocumentRef: string | null;
  readonly verificationStatus: Bir2307Status;
  readonly utilizedAmount: number;
  readonly remainingCredit: number;
  readonly remarks: string | null;
  readonly amendmentHistory: ReadonlyArray<Bir2307AmendmentEntry>;
  readonly createdById: string;
  readonly createdAt: string;
  readonly verifiedById: string | null;
  readonly verifiedAt: string | null;
}

export interface BillingScheduleMeta {
  readonly billingId: string;
  readonly projectId: string;
  readonly dueDate: string | null;
  readonly expectedCollectionDate: string | null;
  readonly retentionReleaseCondition: string | null;
  readonly expectedRetentionReleaseDate: string | null;
  readonly updatedById: string;
  readonly updatedAt: string;
}

export interface CollectionPaymentMeta {
  readonly paymentId: string;
  readonly receiptId: string | null;
  readonly receiptReference: string | null;
  readonly projectId: string;
  readonly billingId: string;
  readonly paymentMethod: PaymentMethodType;
  readonly clearanceStatus: PaymentClearanceStatus;
  readonly approvalStatus: CollectionApprovalStatus;
  readonly bir2307Status: Bir2307Status;
  readonly supportingDocName: string | null;
  readonly supportingDocRef: string | null;
  readonly idempotencyKey: string | null;
  readonly recordedById: string;
  readonly verifiedById: string | null;
  readonly verifiedAt: string | null;
  readonly reversedById: string | null;
  readonly reversedAt: string | null;
  readonly reversalReason: string | null;
  readonly updatedAt: string;
}

export interface CollectionTaxRuleConfig {
  readonly id: string;
  readonly projectId: string;
  readonly sectorType: 'GOVERNMENT' | 'PRIVATE' | 'CORPORATE';
  readonly ewtRatePct: number;
  readonly creditableVatRatePct: number;
  readonly retentionRatePct: number;
  readonly advanceRecoupmentRatePct: number;
  readonly effectiveFrom: string;
  readonly financeApprovedById: string | null;
  readonly financeApprovedAt: string | null;
  readonly notes: string | null;
}

export interface CollectionPaymentHistoryRow {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly billingId: string;
  readonly billingNumber: string;
  readonly billingType: CollectionBillingType;
  readonly receiptId: string | null;
  readonly receiptReference: string | null;
  readonly receiptStatus: string | null;
  readonly paymentDate: string;
  readonly amountPaid: number;
  readonly paymentMethod: PaymentMethodType;
  readonly paymentReferenceNumber: string | null;
  readonly bankOrCheckNumber: string | null;
  readonly orNumber: string | null;
  readonly ewtCertificateReference: string | null;
  readonly paymentStatus: string;
  readonly approvalStatus: CollectionApprovalStatus;
  readonly clearanceStatus: PaymentClearanceStatus;
  readonly bir2307Status: Bir2307Status;
  readonly supportingDocName: string | null;
  readonly remarks: string | null;
  readonly reversalReason: string | null;
  readonly verifiedById: string | null;
  readonly verifiedAt: string | null;
  readonly createdAt: string;
}

export interface BillingReceivableRow {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly client: string;
  readonly contractNumber: string | null;
  readonly billingNumber: string;
  readonly billingType: CollectionBillingType;
  readonly billingDate: string;
  readonly billingPeriodFrom: string;
  readonly billingPeriodTo: string;
  readonly dueDate: string;
  readonly expectedCollectionDate: string | null;
  readonly billingStatus: string;
  readonly approvedById: string | null;
  readonly grossApprovedBilling: number;
  readonly advanceRecoupment: number;
  readonly retention: number;
  readonly creditableIncomeTaxWithheld: number;
  readonly creditableVatWithheld: number;
  readonly otherDeductions: number;
  readonly totalDeductions: number;
  readonly netCollectibleAmount: number;
  readonly actualCashCollected: number;
  readonly pendingVerificationAmount: number;
  readonly outstandingRegularBalance: number;
  readonly collectionStatus:
    | 'UNAPPROVED'
    | 'UNCOLLECTED'
    | 'PARTIALLY_COLLECTED'
    | 'PENDING_VERIFICATION'
    | 'FULLY_COLLECTED'
    | 'OVERDUE';
  readonly daysPastDue: number;
  readonly agingBucket: 'CURRENT' | '1_30' | '31_60' | '61_90' | 'OVER_90' | 'SETTLED';
  readonly bir2307Status: Bir2307Status;
  readonly retentionReleaseCondition: string | null;
  readonly expectedRetentionReleaseDate: string | null;
  readonly payments: ReadonlyArray<CollectionPaymentHistoryRow>;
}

export interface CollectionOverviewSummary {
  readonly originalContractAmount: number;
  readonly approvedVariationOrders: number;
  readonly revisedContractAmount: number;
  readonly totalApprovedProgressBillings: number;
  readonly totalDownpaymentsAndAdvancesReceived: number;
  readonly totalActualCashCollections: number;
  readonly outstandingRegularReceivable: number;
  readonly outstandingRetentionReceivable: number;
  readonly creditableIncomeTaxWithheld: number;
  readonly creditableVatWithheld: number;
  readonly totalWithholdingTaxes: number;
  readonly verifiedTaxCredits: number;
  readonly utilizedTaxCredits: number;
  readonly remainingAvailableTaxCredits: number;
  readonly pendingWithholdingTaxCertificates: number;
  readonly totalAdvanceRecouped: number;
  readonly remainingUnrecoupedAdvances: number;
  readonly remainingUnbilledContractValue: number;
  readonly expectedUpcomingCollections: number;
  readonly overdueCollections: number;
  readonly openBillingsCount: number;
  readonly pendingVerificationCollectionsCount: number;
}

export interface RetentionRegisterEntry {
  readonly billingId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly client: string;
  readonly billingNumber: string;
  readonly billingType: CollectionBillingType;
  readonly billingDate: string;
  readonly retentionDeducted: number;
  readonly retentionReleasedCollected: number;
  readonly releaseCondition: string | null;
  readonly expectedReleaseDate: string | null;
  readonly status: 'HELD' | 'RELEASE_APPROVED' | 'RELEASED_COLLECTED';
}

export interface RetentionRegisterSummary {
  readonly totalRetentionDeducted: number;
  readonly totalRetentionReleaseApproved: number;
  readonly totalRetentionReleasedCollected: number;
  readonly outstandingRetentionBalance: number;
  readonly entries: ReadonlyArray<RetentionRegisterEntry>;
  readonly releaseBillings: ReadonlyArray<BillingReceivableRow>;
}

export interface AdvanceRegisterEntry {
  readonly billingId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly client: string;
  readonly billingNumber: string;
  readonly billingType: CollectionBillingType;
  readonly billingDate: string;
  readonly grossAdvanceAmount: number;
  readonly netAdvanceCollectible: number;
  readonly actualAdvanceCollected: number;
  readonly billingStatus: string;
}

export interface AdvanceRecoupmentRow {
  readonly billingId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly billingNumber: string;
  readonly billingDate: string;
  readonly recoupmentAmount: number;
}

export interface AdvanceRegisterSummary {
  readonly totalContractualAdvancesAuthorized: number;
  readonly totalAdvancesCollected: number;
  readonly totalAdvanceRecouped: number;
  readonly remainingUnrecoupedBalance: number;
  readonly advanceBillings: ReadonlyArray<AdvanceRegisterEntry>;
  readonly recoupments: ReadonlyArray<AdvanceRecoupmentRow>;
}

export interface UpstreamPrerequisiteNotice {
  readonly code: string;
  readonly severity: 'info' | 'warning';
  readonly missingItem: string;
  readonly originatingModule: string;
  readonly requiredTransaction: string;
  readonly authorizedAction: string;
  readonly actionHref: string;
}

export interface CollectionsProjectOption {
  readonly id: string;
  readonly name: string;
  readonly client: string;
  readonly contractNumber: string | null;
  readonly status: string;
  readonly originalContractAmount: number;
  readonly approvedVariationOrders: number;
  readonly revisedContractAmount: number;
  readonly retentionPercentage: number;
  readonly withholdingTaxPercentage: number;
  readonly mobilizationAdvanceAmount: number;
  readonly paymentTerms: string | null;
}

export type CollectionsReportKey =
  | 'BILLING_COLLECTION_STATEMENT'
  | 'STATEMENT_OF_ACCOUNTS'
  | 'AR_AGING'
  | 'COLLECTION_FORECAST_CASHFLOW'
  | 'WITHHOLDING_TAX_BIR_2307'
  | 'RETENTION_REGISTER'
  | 'ADVANCE_RECOUPMENT'
  | 'CONSOLIDATED_PROJECT_COLLECTIONS';

export interface AgingSummaryBuckets {
  readonly current: number;
  readonly days1to30: number;
  readonly days31to60: number;
  readonly days61to90: number;
  readonly over90: number;
  readonly total: number;
}

export interface CashFlowForecastRow {
  readonly periodMonth: string;
  readonly expectedCollections: number;
  readonly actualCashCollected: number;
  readonly billingsCount: number;
}

export interface CompanyCoverageStatus {
  readonly complete: boolean;
  readonly discoveryStatus: string;
  readonly discoveredProjectCount: number;
  readonly disclosureMessage: string | null;
}

export interface CollectionsWorkspacePayload {
  readonly scope: 'PROJECT' | 'COMPANY';
  readonly selectedProjectId: string | null;
  readonly generatedAt: string;
  readonly companyCoverage: CompanyCoverageStatus;
  readonly actor: {
    readonly userId: string;
    readonly role: string;
    readonly canRecordCollection: boolean;
    readonly canVerifyCollection: boolean;
    readonly canManageBillings: boolean;
    readonly canManageTaxRules: boolean;
  };
  readonly projects: ReadonlyArray<CollectionsProjectOption>;
  readonly overview: CollectionOverviewSummary;
  readonly billings: ReadonlyArray<BillingReceivableRow>;
  readonly payments: ReadonlyArray<CollectionPaymentHistoryRow>;
  readonly certificates: ReadonlyArray<Bir2307CertificateRecord>;
  readonly missingCertificateBillings: ReadonlyArray<{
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
  }>;
  readonly retentionRegister: RetentionRegisterSummary;
  readonly advanceRegister: AdvanceRegisterSummary;
  readonly taxRules: ReadonlyArray<CollectionTaxRuleConfig>;
  readonly aging: AgingSummaryBuckets;
  readonly cashFlowForecast: ReadonlyArray<CashFlowForecastRow>;
  readonly prerequisiteNotices: ReadonlyArray<UpstreamPrerequisiteNotice>;
}
