export type AccomplishmentDashboardTab =
  | 'overview'
  | 'record'
  | 'inspection'
  | 'billings'
  | 'documents';

export type MeasurementMethod = 'UNIT_RATE' | 'LUMP_SUM_PCT' | 'LUMP_SUM_MILESTONE' | 'MIXED';

export interface RoleAccomplishmentCapabilities {
  readonly role: string;
  readonly isReadOnly: boolean;
  readonly canCreateAccomplishment: boolean;
  readonly canInspect: boolean;
  readonly canEndorse: boolean;
  readonly canApproveAccomplishment: boolean;
  readonly canGenerateBilling: boolean;
  readonly canApproveBilling: boolean;
  readonly canRecordCollection: boolean;
  readonly canViewContractRates: boolean;
  readonly canViewCostingAndEvm: boolean;
  readonly canManageTemplates: boolean;
}

export interface AttentionAlertItem {
  readonly id: string;
  readonly severity: 'info' | 'warning' | 'action';
  readonly title: string;
  readonly detail: string;
  readonly targetTab: AccomplishmentDashboardTab;
  readonly href?: string;
  readonly actionLabel?: string;
}

export interface UnifiedBoqProgressRow {
  readonly id: string;
  readonly itemCode: string;
  readonly category: string;
  readonly description: string;
  readonly unit: string;
  readonly measurementMethod: MeasurementMethod;
  readonly originalQuantity: number;
  readonly approvedVoQuantity: number;
  readonly revisedContractQuantity: number;
  readonly previousApprovedQuantity: number;
  readonly pendingClaimQuantity: number;
  readonly remainingEligibleQuantity: number;
  readonly cumulativePercentage: number;
  readonly unitRate: number | null; // null if hidden by permission
  readonly originalContractAmount: number | null;
  readonly revisedContractAmount: number | null;
  readonly approvedAmountToDate: number | null;
  readonly billedQuantity: number;
  readonly scopeBelowApprovedException: boolean;
  readonly scheduleActivityName: string | null;
}

export interface UnifiedAccomplishmentLine {
  readonly id: string;
  readonly boqItemId: string;
  readonly itemCode: string;
  readonly description: string;
  readonly unit: string;
  readonly workCategory: string;
  readonly contractQuantity: number;
  readonly previousQuantity: number;
  readonly claimedQuantity: number;
  readonly verifiedQuantity: number | null;
  readonly approvedQuantity: number | null;
  readonly rejectedOrDeferredQuantity: number;
  readonly unitCost: number | null;
  readonly currentAmount: number | null;
  readonly percentageAccomplished: number;
  readonly inspectionStatus: string;
  readonly approvalStatus: string;
  readonly inspectorName: string | null;
  readonly dateInspected: string | null;
  readonly inspectionFindings: string | null;
  readonly remarks: string | null;
}

export interface UnifiedAccomplishmentRow {
  readonly id: string;
  readonly projectId: string;
  readonly billingPeriod: string;
  readonly accomplishmentDate: string;
  readonly status: string;
  readonly canonicalStageLabel: string;
  readonly preparedById: string | null;
  readonly preparedByName: string | null;
  readonly remarks: string | null;
  readonly claimedAmount: number | null;
  readonly approvedAmount: number | null;
  readonly itemCount: number;
  readonly verifiedItemCount: number;
  readonly allItemsInspected: boolean;
  readonly evidenceCount: number;
  readonly endorsedById: string | null;
  readonly endorsedByName: string | null;
  readonly endorsedAt: string | null;
  readonly approvedById: string | null;
  readonly approvedByName: string | null;
  readonly approvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: UnifiedAccomplishmentLine[];
}

export interface UnifiedBillingPaymentRow {
  readonly id: string;
  readonly paymentDate: string;
  readonly amountPaid: number;
  readonly paymentReferenceNumber: string | null;
  readonly orNumber: string | null;
  readonly paymentStatus: string;
  readonly eligibleRecognized: boolean;
  readonly remarks: string | null;
}

export interface UnifiedBillingRow {
  readonly id: string;
  readonly projectId: string;
  readonly billingNumber: string;
  readonly billingType: string;
  readonly billingDate: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly status: string;
  readonly contractAmount: number;
  readonly revisedContractAmount: number;
  readonly previousBillingAmount: number;
  readonly grossBillingAmount: number;
  readonly cumulativeBillingAmount: number;
  readonly retentionAmount: number;
  readonly withholdingTaxAmount: number;
  readonly vatAmount: number;
  readonly advanceRecoveryAmount: number;
  readonly liquidatedDamagesAmount: number;
  readonly backChargesAmount: number;
  readonly otherDeductionsAmount: number;
  readonly netAmountDue: number;
  readonly collectedAmount: number;
  readonly outstandingBalance: number;
  readonly preparedById: string | null;
  readonly approvedById: string | null;
  readonly itemCount: number;
  readonly payments: UnifiedBillingPaymentRow[];
}

export interface UnifiedEvmScheduleSummary {
  readonly hasBaseline: boolean;
  readonly scheduleName: string | null;
  readonly scheduleStatus: string | null;
  readonly baselineRevision: number;
  readonly effectiveCutoffDate: string;
  readonly plannedPhysicalProgressPct: number | null;
  readonly actualVerifiedPhysicalProgressPct: number;
  readonly scheduleVariancePct: number | null;
  readonly delayedActivitiesCount: number;
  readonly totalActivitiesCount: number;
  readonly criticalDelayedCount: number;
  readonly evmAvailable: boolean;
  readonly costEvmAvailable: boolean;
  readonly scheduleEvmAvailable: boolean;
  readonly evmStatusLabel: string;
  readonly basisNote: string;
  readonly bac: number | null;
  readonly pv: number | null;
  readonly ev: number | null;
  readonly ac: number | null;
  readonly sv: number | null;
  readonly cv: number | null;
  readonly spi: number | null;
  readonly cpi: number | null;
  readonly eac: number | null;
  readonly targetDirectCostBudget: number | null;
  readonly targetTotalCostBudget: number | null;
  readonly committedCost: number | null;
  readonly actualIncurredCost: number | null;
}

export interface UnifiedCrossModuleSummary {
  readonly approvedVariationOrdersCount: number;
  readonly netApprovedVariationAmount: number;
  readonly pendingVariationOrdersCount: number;
  readonly subcontractPackagesCount: number;
  readonly subcontractApprovedContractTotal: number;
  readonly subcontractApprovedAccomplishmentTotal: number;
  readonly jobOrdersCount: number;
  readonly openMaterialRequestsCount: number;
  readonly approvedPurchaseOrdersCount: number;
  readonly deliveriesReceivedCount: number;
  readonly materialIssuancesCount: number;
  readonly payrollCostTotal: number | null;
  readonly equipmentCostTotal: number | null;
  readonly directExpensesTotal: number | null;
  readonly sourceDocumentsCount: number;
}

export interface UnifiedLegacyFileRow {
  readonly id: string;
  readonly fileName: string;
  readonly fileSize: number;
  readonly status: string;
  readonly isLockedOriginal: boolean;
  readonly originalFilePath: string;
  readonly createdAt: string;
}

export interface UnifiedSourceDocumentRow {
  readonly id: string;
  readonly fileName: string;
  readonly documentRole: string;
  readonly status: string;
  readonly uploadedAt: string;
}

export interface UnifiedProjectAccomplishmentSnapshot {
  readonly project: {
    readonly id: string;
    readonly name: string;
    readonly contractNumber: string | null;
    readonly location: string | null;
    readonly status: string;
    readonly projectCategory: string | null;
    readonly contractMeasurementLabel: string;
    readonly originalContractAmount: number;
    readonly revisedContractAmount: number;
    readonly retentionPercentage: number;
    readonly withholdingTaxPercentage: number;
    readonly vatRate: number;
    readonly contractAmountVATInclusive: boolean;
    readonly mobilizationAdvanceAmount: number;
    readonly advanceRecoupmentMethod: string;
    readonly startDate: string | null;
    readonly endDate: string | null;
  };
  readonly kpis: {
    readonly originalContractAmount: number;
    readonly revisedApprovedContractAmount: number;
    readonly plannedPhysicalProgressPct: number | null;
    readonly actualVerifiedPhysicalProgressPct: number;
    readonly approvedFinancialProgressPct: number;
    readonly billedFinancialProgressPct: number;
    readonly scheduleVariancePct: number | null;
    readonly approvedAccomplishmentValue: number;
    readonly approvedUnbilledAmount: number;
    readonly grossBilledAmount: number;
    readonly netAmountDue: number;
    readonly totalCollected: number;
    readonly outstandingReceivables: number;
    readonly retentionHeld: number;
    readonly totalAdvanceRecovered: number;
    readonly outstandingAdvanceRecovery: number;
    readonly pendingInspectionsCount: number;
    readonly pendingApprovalsCount: number;
    readonly approvedUnbilledClaimsCount: number;
  };
  readonly attentionAlerts: AttentionAlertItem[];
  readonly boqItems: UnifiedBoqProgressRow[];
  readonly accomplishments: UnifiedAccomplishmentRow[];
  readonly billings: UnifiedBillingRow[];
  readonly evmSchedule: UnifiedEvmScheduleSummary;
  readonly crossModule: UnifiedCrossModuleSummary;
  readonly sourceDocuments: UnifiedSourceDocumentRow[];
  readonly legacyFiles: UnifiedLegacyFileRow[];
  readonly recentAuditHistory: Array<{
    readonly id: string;
    readonly actionType: string;
    readonly moduleName: string;
    readonly transactionId: string;
    readonly actorName: string;
    readonly remarks: string | null;
    readonly createdAt: string;
  }>;
}

export interface PortfolioAccomplishmentRow {
  readonly projectId: string;
  readonly name: string;
  readonly contractNumber: string | null;
  readonly status: string;
  readonly originalContractAmount: number;
  readonly revisedContractAmount: number;
  readonly actualPhysicalProgressPct: number;
  readonly approvedFinancialProgressPct: number;
  readonly approvedAccomplishmentValue: number;
  readonly approvedUnbilledAmount: number;
  readonly grossBilledAmount: number;
  readonly netAmountDue: number;
  readonly totalCollected: number;
  readonly outstandingReceivables: number;
  readonly pendingInspectionsCount: number;
  readonly pendingApprovalsCount: number;
  readonly accomplishmentCount: number;
  readonly billingCount: number;
}

export interface UnifiedAccomplishmentsWorkspaceData {
  readonly mode: 'SINGLE_PROJECT' | 'PORTFOLIO';
  readonly scopeLabel: string;
  readonly isGlobalAdmin: boolean;
  readonly actorUserId: string;
  readonly capabilities: RoleAccomplishmentCapabilities;
  readonly selectedProject: UnifiedProjectAccomplishmentSnapshot | null;
  readonly portfolioRows: PortfolioAccomplishmentRow[];
  readonly portfolioTotals: {
    readonly projectCount: number;
    readonly originalContractTotal: number;
    readonly revisedContractTotal: number;
    readonly approvedAccomplishmentTotal: number;
    readonly approvedUnbilledTotal: number;
    readonly grossBilledTotal: number;
    readonly netAmountDueTotal: number;
    readonly totalCollected: number;
    readonly outstandingReceivables: number;
    readonly pendingInspectionsCount: number;
    readonly pendingApprovalsCount: number;
  };
  readonly unauthorizedRequestedProjectId: string | null;
}
