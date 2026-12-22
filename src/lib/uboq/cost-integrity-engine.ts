/**
 * OneSystemsERP Canonical Cost-Layer Separation, Universal Profitability Governance,
 * Variation Order Cost Bridge, Management Alerts & Automated Financial Exception Engine
 * (Section 62.18 V1.2 Supplemental + Section 62.18.1 V1.1 Universal Costing & 20% Policy Governance)
 *
 * Enforces strict separation across all 14 financial layers (A–N):
 *  A. Client Contract Selling Price (Gross & Contract-Specific Net Revenue Ex-Tax)
 *  B. Agency Direct Estimate & DUPA
 *  C. Contractor Direct Execution Cost
 *  D. Contractor Indirect Costs (Overhead, Admin, Supervision/Bonds, Contingency)
 *  E. Contractor Full-Cost Budget (Direct + Indirect)
 *  F. Master Materials List (Decomposed Physical Resource Requirements ONLY)
 *  G. Procurement Benchmark
 *  H. Actual Incurred Cost (Consumption-Based Materials, Payroll, Equipment, Subcontract, Petty Cash)
 *  I. Outstanding Commitments (Undelivered POs + Uncertified Subcontracts — zero double-counting)
 *  J. Estimated Cost to Complete (Uncommitted ETC)
 *  K. Forecast Cost at Completion (EAC — including reconciled Variation Order cost bridge!)
 *  L. Contractor Profit (Target vs Forecast vs Realized Earned — Margin vs Markup clearly distinguished!)
 *  M. Cash Flow & Collections
 *  N. Tax, Retention & Withholding Balance-Sheet Disclosures (never treated as P&L losses!)
 */

export type CostingCompletenessStatus =
  | 'COMPLETE'
  | 'PARTIAL_DECOMPOSITION'
  | 'PROVISIONAL_MISSING_TARGET_BUDGET'
  | 'PROVISIONAL_ROLE_RESTRICTED'
  | 'INCOMPLETE_COSTING';

export type ProfitabilityHealthTier =
  | 'GREEN'
  | 'AMBER'
  | 'ORANGE'
  | 'RED'
  | 'CRITICAL_LOSS'
  | 'INCOMPLETE';

export type ContractTaxMode = 'VAT_INCLUSIVE' | 'VAT_EXCLUSIVE' | 'NON_VAT' | 'ZERO_RATED';

export type FinancialExceptionSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export type FinancialExceptionCode =
  | 'MML_EQUALS_CONTRACT_SELLING_PRICE'
  | 'MML_EXCEEDS_CONTRACT_VALUE'
  | 'MATERIALS_EXCEEDS_DIRECT_COST'
  | 'TOTAL_COST_EXCEEDS_POLICY_THRESHOLD'
  | 'INCOMPLETE_RESOURCE_DECOMPOSITION'
  | 'SELLING_PRICE_USED_AS_PURCHASE_COST'
  | 'MISSING_CONTRACTOR_TARGET_COST'
  | 'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY'
  | 'MISSING_PROCUREMENT_BENCHMARK'
  | 'DUPLICATE_COST_RECOGNITION'
  | 'UNEXPLAINED_NEGATIVE_MARGIN_REVIEW'
  | 'INCONSISTENT_VO_COST_TREATMENT'
  | 'UNRECONCILED_VO_COST_ZERO_EAC_DELTA'
  | 'INCONSISTENT_VAT_BASIS'
  | 'UNSUPPORTED_COMPLETE_PROFITABILITY'
  | 'NEGATIVE_REMAINING_BUDGET'
  | 'MISSING_COST_CATEGORY_COVERAGE'
  | 'UNAPPROVED_EXCESSIVE_PRICE_VARIANCE';

export interface ProfitabilityPolicyConfig {
  policyName: string;
  policyScope: 'COMPANY_DEFAULT' | 'PROJECT_OVERRIDE';
  minTargetMarginPct: number;
  maxTotalCostRatioPct: number;
  greenThresholdPct: number;
  amberThresholdPct: number;
  orangeThresholdPct: number;
  redThresholdPct: number;
  taxMode: ContractTaxMode;
  applicableVatRatePct: number;
  profitDefinition: string;
  indirectOverheadPctRef: number;
  adminAllocationPctRef: number;
  contingencyPctRef: number;
}

export const DEFAULT_OSIPI_PROFITABILITY_POLICY: ProfitabilityPolicyConfig = {
  policyName: 'OSIPI Standard 20% Minimum Project Margin Policy',
  policyScope: 'COMPANY_DEFAULT',
  minTargetMarginPct: 20.0,
  maxTotalCostRatioPct: 80.0,
  greenThresholdPct: 20.0,
  amberThresholdPct: 15.0,
  orangeThresholdPct: 10.0,
  redThresholdPct: 0.0,
  taxMode: 'VAT_INCLUSIVE',
  applicableVatRatePct: 12.0,
  profitDefinition: 'BEFORE_CORPORATE_INCOME_TAX',
  indirectOverheadPctRef: 5.0,
  adminAllocationPctRef: 3.0,
  contingencyPctRef: 2.0,
};

export interface FinancialIntegrityException {
  code: FinancialExceptionCode;
  severity: FinancialExceptionSeverity;
  title: string;
  detail: string;
  layer: string;
  expected?: number | string;
  actual?: number | string;
  variancePhp?: number;
  recommendedAction?: string;
}

export interface VariationOrderBridgeItemInput {
  voNumber: string;
  wbsCode: string;
  description: string;
  classification: 'ADDITIVE' | 'DEDUCTIVE' | 'MIXED';
  originalWorkQty: number;
  revisedWorkQty: number;
  netRevenueGross: number;
  materialCostDelta: number;
  laborCostDelta: number;
  equipmentCostDelta: number;
  subcontractCostDelta?: number;
  indirectCostDelta?: number;
  nonRecoverableSunkCost?: number;
  supportedSavings?: number;
  approvedContingencyUsed?: number;
}

export interface VariationOrderCostBridgeResult {
  originalRevenueExVat: number;
  voRevenueAdditiveExVat: number;
  voRevenueDeductiveExVat: number;
  voNetRevenueExVat: number;
  revisedRevenueExVat: number;
  originalCostForecast: number;
  voAdditionalDirectCost: number;
  voAvoidableDeductiveCost: number;
  voNetMaterialsDelta: number;
  voNetLaborDelta: number;
  voNetEquipmentDelta: number;
  voNetSubcontractDelta: number;
  voNetIndirectDelta: number;
  nonRecoverableAdjustments: number;
  supportedSavings: number;
  approvedContingencyUsed: number;
  voNetCostDelta: number;
  revisedCostForecast: number;
  voNetProfitImpact: number;
  originalForecastProfit: number;
  revisedForecastProfit: number;
  originalMarginPct: number | null;
  revisedMarginPct: number | null;
  hasUnreconciledZeroEacDelta: boolean;
  lines: Array<{
    voNumber: string;
    wbsCode: string;
    description: string;
    classification: string;
    originalWorkQty: number;
    revisedWorkQty: number;
    netRevenueExVat: number;
    materialDelta: number;
    laborDelta: number;
    equipmentDelta: number;
    subcontractDelta: number;
    indirectDelta: number;
    netCostDelta: number;
    netProfitImpact: number;
  }>;
}

export interface CostScenarioSummary {
  id?: string;
  scenarioCode: string;
  scenarioName: string;
  scenarioType: 'SYNTHETIC_TRAINING_SCENARIO' | 'MANAGEMENT_RECOVERY_PLAN' | 'APPROVED_REVISION_PROPOSAL';
  isSynthetic: boolean;
  versionNumber: number;
  status: string;
  netRevenueBasis: number;
  materialsBudget: number;
  directLaborBudget: number;
  equipmentBudget: number;
  subcontractBudget: number;
  otherDirectBudget: number;
  totalDirectCost: number;
  projectOverheadBudget: number;
  administrationBudget: number;
  contingencyBudget: number;
  otherIndirectBudget: number;
  totalIndirectCost: number;
  totalBudgetedCost: number;
  targetProfit: number;
  targetMarginPct: number;
  targetMarkupPct: number;
  healthTier: ProfitabilityHealthTier;
  assumptions?: Record<string, unknown>;
}

export interface RawCanonicalResourceInput {
  id: string;
  consolidatedBoqItemId: string;
  resourceCode: string;
  resourceDescription: string;
  resourceSpec: string;
  resourceClass: string;
  fulfillmentChannel: string;
  resourceUomNormalized: string;
  activeApprovedPrId?: string | null;
  activeApprovedQty: number;
  openMrReservedQty: number;
  openCommittedPoQty: number;
  deliveredReceivedQty: number;
  consumedIssuedQty: number;
  damagedReturnedQty: number;
  availablePhysicalStockQty: number;
  remainingProcurementQty: number;
  isOvercommittedByRevision: boolean;
  targetResourceUnitCost: number;
  prrVersions: Array<{
    id: string;
    versionNumber: number;
    status: string;
    requiredQty: number;
    benchmarkUnitCost: number;
    procurementBudget: number;
    sourceDocumentId?: string | null;
    sourceSheetName?: string | null;
    sourceCellRef?: string | null;
    workItemAllocations?: Array<{
      allocatedQty: number;
      phaseLine?: { itemCode?: string | null; workDescription?: string | null } | null;
      awardedBoqItem?: { itemCode?: string | null; description?: string | null } | null;
    }>;
  }>;
  poLines?: Array<{
    quantity: number;
    deliveredApprovedQty: number;
    unitCost: number;
    poStatus: string;
  }>;
}

export interface MasterMaterialRow {
  id: string;
  canonicalResourceId: string;
  consolidatedBoqItemId: string;
  materialCode: string;
  materialName: string;
  specification: string;
  category: string;
  resourceClass: string;
  sourceWbsCodes: string[];
  sourceWbsLabel: string;
  sourceReference: string;
  unit: string;
  originalQty: number;
  voAdditiveQty: number;
  voDeductiveQty: number;
  revisedQty: number;
  agencyUnitCost: number;
  contractorTargetUnitCost: number;
  latestActualPurchaseUnitCost: number | null;
  unitCostVariance: number;
  originalBudgetAgency: number;
  voAdditiveBudgetAgency: number;
  voDeductiveBudgetAgency: number;
  revisedBudgetAgency: number;
  originalBudgetTarget: number;
  voAdditiveBudgetTarget: number;
  voDeductiveBudgetTarget: number;
  revisedBudgetTarget: number;
  requestedQty: number;
  committedPoQty: number;
  deliveredQty: number;
  consumedIssuedQty: number;
  damagedReturnedQty: number;
  availableStockQty: number;
  remainingProcurementQty: number;
  committedAmount: number;
  actualPurchasedAmount: number;
  consumedCostAmount: number;
  inventoryAssetAmount: number;
  availableMaterialsBudget: number;
  varianceSavingsOverrun: number;
  procurementStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'OVERCOMMITTED' | 'COMPLETED' | 'OMITTED_BY_VO';
  hasVoImpact: boolean;
  voReference: string | null;
}

export interface MasterMaterialsSummary {
  isUboqDecomposed: boolean;
  completenessStatus: CostingCompletenessStatus;
  materialCount: number;
  hasAnyVoImpact: boolean;
  originalContractGross: number;
  voNetContractGross: number;
  revisedContractGross: number;
  revisedContractExVat: number;
  vatRatePct: number;
  taxMode: ContractTaxMode;
  originalMaterialsBudgetAgency: number;
  voAdditiveMaterialsAgency: number;
  voDeductiveMaterialsAgency: number;
  revisedMaterialsBudgetAgency: number;
  originalMaterialsBudgetTarget: number;
  voAdditiveMaterialsTarget: number;
  voDeductiveMaterialsTarget: number;
  revisedMaterialsBudgetTarget: number;
  rateVarianceVsAgency: number;
  totalCommittedAmount: number;
  totalActualPurchasedAmount: number;
  totalConsumedCostAmount: number;
  totalInventoryAssetAmount: number;
  totalAvailableMaterialsBudget: number;
  totalSavingsOverrun: number;
  materialsShareOfExVatContractPct: number;
  rows: MasterMaterialRow[];
  exceptions: FinancialIntegrityException[];
}

export interface ActualCostBreakdownInput {
  materialsConsumedCost: number;
  materialsDeliveredGross: number;
  warehouseInventoryAsset: number;
  laborPayrollCost: number;
  subcontractCertifiedGross: number;
  subcontractRetentionPayable: number;
  equipmentCost: number;
  pettyCashLiquidatedCost: number;
  otherDirectExpenses: number;
  duplicateExpenseCandidatesDetected?: number;
}

export interface ProjectProfitabilityInput {
  projectId: string;
  uboqGovernanceEnabled: boolean;
  vatRatePct: number;
  taxMode?: ContractTaxMode;
  policy?: Partial<ProfitabilityPolicyConfig> | null;
  originalContractGross: number;
  approvedVoAdditiveGross: number;
  approvedVoDeductiveGross: number;
  earnedAccomplishmentGross: number;
  // Layer B — Agency Direct Estimate
  agencyMaterialsCost: number;
  agencyLaborCost: number;
  agencyEquipmentCost: number;
  agencyDirectEstimateTotal: number;
  agencyBaselineRowCount: number;
  // Layer C/D/E — Approved Contractor Target Budget (Static Baseline)
  contractorTargetDirectCost: number;
  contractorTargetTotalCost: number;
  contractorTargetRowCount: number;
  contractorTargetRestrictedByRole?: boolean;
  // Optional Independent VO Cost Bridge inputs
  voBridgeItems?: VariationOrderBridgeItemInput[];
  voCostsAlreadyBakedInTarget?: boolean;
  // Optional Separately Labeled Training / Recovery Scenarios
  scenarios?: CostScenarioSummary[];
  // Layer F & G — Master Materials & Benchmark
  masterMaterialsOriginalAgency: number;
  masterMaterialsRevisedAgency: number;
  masterMaterialsOriginalTarget: number;
  masterMaterialsRevisedTarget: number;
  canonicalMaterialCount: number;
  materialBearingWbsCount: number;
  procurementBenchmarkCount: number;
  procurementBenchmarkTotal: number;
  // Layer H & I — Actuals & Commitments
  actualCosts: ActualCostBreakdownInput;
  openPoCommitment: number;
  openSubcontractCommitment: number;
  // Cashflow & Balance Sheet
  totalBilledGross: number;
  totalBilledNetReceivable: number;
  totalCollectedCash: number;
  clientRetentionReceivable: number;
  clientWithholdingTaxCredit: number;
  // Optional Validation Flags
  suspectedWorkActivityNamesInMml?: string[];
  allowApprovedLossContract?: boolean;
  missingRequiredCostCategories?: string[];
  excessivePurchasePriceVariances?: Array<{ materialCode: string; variancePct: number; variancePhp: number }>;
}

export interface ProjectProfitabilityResult {
  taxBasisLabel: string;
  taxMode: ContractTaxMode;
  vatRatePct: number;
  completenessStatus: CostingCompletenessStatus;
  healthTier: ProfitabilityHealthTier;
  policy: ProfitabilityPolicyConfig;
  // Policy Governance Metrics (20% / 80% Configurable)
  policyMetrics: {
    maxAllowableTotalCost: number;
    minRequiredTargetProfit: number;
    forecastMarginPct: number | null;
    forecastMarkupPct: number | null;
    targetMarginPct: number | null;
    targetMarkupPct: number | null;
    forecastCostRatioPct: number | null;
    profitShortfall: number | null;
    requiredCostRecovery: number | null;
    meetsMarginPolicy: boolean | null;
    availableContingency: number | null;
    remainingSpendingCapacity: number | null;
  };
  // Layer A — Client Selling Price & Net Revenue
  originalContractGross: number;
  approvedVoNetGross: number;
  revisedContractGross: number;
  originalContractExVat: number;
  revisedContractExVat: number;
  outputVatAmount: number;
  // Layer B — Agency Direct Estimate
  agencyDirectEstimate: {
    materials: number;
    labor: number;
    equipment: number;
    total: number;
    indirectOcmAndProfitExVat: number;
    available: boolean;
  };
  // Layer C/D/E — Contractor Full-Cost Target Budget (Approved Static Baseline)
  contractorTargetBudget: {
    directCost: number;
    indirectAndOverhead: number;
    fullCostTarget: number | null;
    available: boolean;
    restrictedByRole: boolean;
  };
  // Independent Variation Order Cost Bridge
  variationOrderBridge: VariationOrderCostBridgeResult | null;
  // Separately Labeled Versioned Training / Recovery Scenarios (strictly executive-only!)
  scenarios: CostScenarioSummary[];
  // Layer F & G — Master Materials & Procurement Benchmark
  materialsLayer: {
    originalAgency: number;
    revisedAgency: number;
    originalTarget: number;
    revisedTarget: number;
    procurementBenchmarkTotal: number;
    procurementBenchmarkCount: number;
    canonicalMaterialCount: number;
    materialsShareOfNetRevenuePct: number;
  };
  // Layer H — Recognized Actual Costs (Ex-Tax, Zero Double-Counting)
  actualCosts: {
    materialsConsumed: number;
    laborPayroll: number;
    subcontractCertifiedGross: number;
    equipmentUtilizationAndMaint: number;
    pettyCashAndDirectExpenses: number;
    totalRecognizedActualCost: number;
    materialsDeliveredGross: number;
    warehouseInventoryAsset: number;
  };
  // Layer I/J/K — Commitments, ETC & Reconciled EAC
  openPoCommitment: number;
  openSubcontractCommitment: number;
  totalOpenCommitments: number;
  totalCommittedAndActual: number;
  uncommittedEtc: number | null;
  estimateAtCompletionEac: number | null;
  staticBaselineEac: number | null;
  // Layer L — Profitability & Margins (Consistent Net Revenue Basis)
  targetProfit: number | null;
  targetMarginPct: number | null;
  targetMarkupPct: number | null;
  forecastProfit: number | null;
  forecastMarginPct: number | null;
  forecastMarkupPct: number | null;
  staticBaselineProfit: number | null;
  staticBaselineMarginPct: number | null;
  earnedRevenueGross: number;
  earnedRevenueExVat: number;
  realizedEarnedProfit: number;
  realizedEarnedMarginPct: number;
  projectCompletionPct: number;
  executionVarianceVsTarget: number | null;
  budgetRemainingVsTarget: number | null;
  isProjectedOverrun: boolean;
  // Layer N — Balance Sheet Disclosures (Never P&L Losses!)
  balanceSheetDisclosures: {
    warehouseInventoryAsset: number;
    clientRetentionReceivable: number;
    clientWithholdingTaxCredit: number;
    subcontractRetentionPayable: number;
  };
  // Layer M — Cash Flow
  cashFlow: {
    totalBilled: number;
    totalBilledGross: number;
    totalCollected: number;
    uncollectedBilling: number;
    totalPayables: number;
    cashSurplus: number;
  };
  // Backwards-compatible fields
  contractRevenue: number;
  targetExecutionCost: number;
  actualCostIncurred: number;
  committedCost: number;
  totalExecutionCost: number;
  realizedProfit: number;
  realizedProfitMargin: number;
  targetProfitMargin: number;
  veSavings: number;
  isOverrun: boolean;
  exceptions: FinancialIntegrityException[];
}

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export function stripVat(grossAmount: number, vatRatePct: number): number {
  const rate = Number.isFinite(vatRatePct) && vatRatePct > 0 ? vatRatePct : 0;
  if (rate <= 0) return round2(grossAmount);
  return round2(grossAmount / (1 + rate / 100));
}

export function computeNetContractRevenue(
  amount: number,
  taxMode: ContractTaxMode = 'VAT_INCLUSIVE',
  vatRatePct: number = 12
): { grossAmount: number; netRevenue: number; outputVat: number; label: string } {
  const safeAmt = Number.isFinite(amount) ? amount : 0;
  const rate = Number.isFinite(vatRatePct) && vatRatePct > 0 ? vatRatePct : 0;
  if (taxMode === 'NON_VAT' || taxMode === 'ZERO_RATED' || rate <= 0) {
    return {
      grossAmount: round2(safeAmt),
      netRevenue: round2(safeAmt),
      outputVat: 0,
      label: taxMode === 'ZERO_RATED' ? 'VAT Zero-Rated (0%)' : 'Non-VAT / Tax-Exempt',
    };
  }
  if (taxMode === 'VAT_EXCLUSIVE') {
    const netRevenue = round2(safeAmt);
    const outputVat = round2(netRevenue * (rate / 100));
    const grossAmount = round2(netRevenue + outputVat);
    return {
      grossAmount,
      netRevenue,
      outputVat,
      label: `VAT-Exclusive Contract (+${rate}% Output VAT excluded from revenue)`,
    };
  }
  const grossAmount = round2(safeAmt);
  const netRevenue = stripVat(grossAmount, rate);
  const outputVat = round2(grossAmount - netRevenue);
  return {
    grossAmount,
    netRevenue,
    outputVat,
    label: `VAT-Exclusive Net Revenue (Gross / ${(1 + rate / 100).toFixed(2)}; ${rate}% VAT excluded)`,
  };
}

/**
 * Strictly preserves approved zero quantities/amounts — NEVER falls back via falsy `revised || original`!
 */
export function resolveApprovedRevisedNumber(
  originalValue: number,
  revisedValue: number | null | undefined,
  hasApprovedVariation: boolean
): number {
  if (hasApprovedVariation && typeof revisedValue === 'number' && Number.isFinite(revisedValue)) {
    return revisedValue;
  }
  if (typeof revisedValue === 'number' && Number.isFinite(revisedValue) && revisedValue !== 0) {
    return revisedValue;
  }
  return Number.isFinite(originalValue) ? originalValue : 0;
}

export function resolveEffectivePolicy(
  override?: Partial<ProfitabilityPolicyConfig> | null,
  projectVatRate?: number | null
): ProfitabilityPolicyConfig {
  const taxMode: ContractTaxMode = override?.taxMode || DEFAULT_OSIPI_PROFITABILITY_POLICY.taxMode;
  const vatRate =
    taxMode === 'NON_VAT' || taxMode === 'ZERO_RATED'
      ? 0
      : override?.applicableVatRatePct !== undefined && override?.applicableVatRatePct !== null
        ? Number(override.applicableVatRatePct)
        : projectVatRate !== undefined && projectVatRate !== null
          ? Number(projectVatRate)
          : DEFAULT_OSIPI_PROFITABILITY_POLICY.applicableVatRatePct;
  const minMargin = Number(override?.minTargetMarginPct ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.minTargetMarginPct);
  const maxCost = Number(override?.maxTotalCostRatioPct ?? round2(100 - minMargin));
  return {
    policyName: override?.policyName || DEFAULT_OSIPI_PROFITABILITY_POLICY.policyName,
    policyScope: override?.policyScope || DEFAULT_OSIPI_PROFITABILITY_POLICY.policyScope,
    minTargetMarginPct: minMargin,
    maxTotalCostRatioPct: maxCost,
    greenThresholdPct: Number(override?.greenThresholdPct ?? minMargin),
    amberThresholdPct: Number(override?.amberThresholdPct ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.amberThresholdPct),
    orangeThresholdPct: Number(override?.orangeThresholdPct ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.orangeThresholdPct),
    redThresholdPct: Number(override?.redThresholdPct ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.redThresholdPct),
    taxMode,
    applicableVatRatePct: vatRate,
    profitDefinition: override?.profitDefinition || DEFAULT_OSIPI_PROFITABILITY_POLICY.profitDefinition,
    indirectOverheadPctRef: Number(override?.indirectOverheadPctRef ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.indirectOverheadPctRef),
    adminAllocationPctRef: Number(override?.adminAllocationPctRef ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.adminAllocationPctRef),
    contingencyPctRef: Number(override?.contingencyPctRef ?? DEFAULT_OSIPI_PROFITABILITY_POLICY.contingencyPctRef),
  };
}

/**
 * Configurable Management Health Tier Classification (Section 12):
 *  - GREEN:         margin >= greenThresholdPct (default 20.00%)
 *  - AMBER:         amberThresholdPct (15.00%) <= margin < 20.00%
 *  - ORANGE:        orangeThresholdPct (10.00%) <= margin < 15.00%
 *  - RED:           0.00% <= margin < 10.00%
 *  - CRITICAL_LOSS: margin < 0.00%
 *  - INCOMPLETE:    missing / unreliable / zero-revenue / restricted cost inputs
 */
export function evaluateProfitabilityHealthTier(
  forecastMarginPct: number | null,
  policy: ProfitabilityPolicyConfig = DEFAULT_OSIPI_PROFITABILITY_POLICY,
  completenessStatus: CostingCompletenessStatus = 'COMPLETE'
): ProfitabilityHealthTier {
  if (
    forecastMarginPct === null ||
    !Number.isFinite(forecastMarginPct) ||
    completenessStatus !== 'COMPLETE'
  ) {
    return 'INCOMPLETE';
  }
  if (forecastMarginPct < policy.redThresholdPct) return 'CRITICAL_LOSS';
  if (forecastMarginPct >= policy.greenThresholdPct) return 'GREEN';
  if (forecastMarginPct >= policy.amberThresholdPct) return 'AMBER';
  if (forecastMarginPct >= policy.orangeThresholdPct) return 'ORANGE';
  return 'RED';
}

export function computeVariationOrderCostBridge(params: {
  originalRevenueExVat: number;
  originalCostForecast: number;
  taxMode: ContractTaxMode;
  vatRatePct: number;
  items: VariationOrderBridgeItemInput[];
  reportedEacAfterVo?: number | null;
}): VariationOrderCostBridgeResult {
  const { originalRevenueExVat, originalCostForecast, taxMode, vatRatePct, items, reportedEacAfterVo } = params;

  let voRevenueAdditiveExVat = 0;
  let voRevenueDeductiveExVat = 0;
  let voAdditionalDirectCost = 0;
  let voAvoidableDeductiveCost = 0;
  let voNetMaterialsDelta = 0;
  let voNetLaborDelta = 0;
  let voNetEquipmentDelta = 0;
  let voNetSubcontractDelta = 0;
  let voNetIndirectDelta = 0;
  let nonRecoverableAdjustments = 0;
  let supportedSavings = 0;
  let approvedContingencyUsed = 0;

  const lines = items.map((it) => {
    const rev = computeNetContractRevenue(it.netRevenueGross, taxMode, vatRatePct).netRevenue;
    if (rev >= 0) voRevenueAdditiveExVat += rev;
    else voRevenueDeductiveExVat += Math.abs(rev);

    const mat = round2(it.materialCostDelta || 0);
    const lab = round2(it.laborCostDelta || 0);
    const eqp = round2(it.equipmentCostDelta || 0);
    const sub = round2(it.subcontractCostDelta || 0);
    const ind = round2(it.indirectCostDelta || 0);
    const nonRec = round2(Math.max(0, it.nonRecoverableSunkCost || 0));
    const sav = round2(Math.max(0, it.supportedSavings || 0));
    const cont = round2(Math.max(0, it.approvedContingencyUsed || 0));

    const directSum = round2(mat + lab + eqp + sub);
    if (directSum >= 0) voAdditionalDirectCost += directSum;
    else voAvoidableDeductiveCost += Math.abs(directSum);

    voNetMaterialsDelta += mat;
    voNetLaborDelta += lab;
    voNetEquipmentDelta += eqp;
    voNetSubcontractDelta += sub;
    voNetIndirectDelta += ind;
    nonRecoverableAdjustments += nonRec;
    supportedSavings += sav;
    approvedContingencyUsed += cont;

    const lineNetCost = round2(directSum + ind + nonRec - sav - cont);
    return {
      voNumber: it.voNumber,
      wbsCode: it.wbsCode,
      description: it.description,
      classification: it.classification,
      originalWorkQty: round4(it.originalWorkQty),
      revisedWorkQty: round4(it.revisedWorkQty),
      netRevenueExVat: rev,
      materialDelta: mat,
      laborDelta: lab,
      equipmentDelta: eqp,
      subcontractDelta: sub,
      indirectDelta: ind,
      netCostDelta: lineNetCost,
      netProfitImpact: round2(rev - lineNetCost),
    };
  });

  voRevenueAdditiveExVat = round2(voRevenueAdditiveExVat);
  voRevenueDeductiveExVat = round2(voRevenueDeductiveExVat);
  const voNetRevenueExVat = round2(voRevenueAdditiveExVat - voRevenueDeductiveExVat);
  const revisedRevenueExVat = round2(originalRevenueExVat + voNetRevenueExVat);

  voAdditionalDirectCost = round2(voAdditionalDirectCost);
  voAvoidableDeductiveCost = round2(voAvoidableDeductiveCost);
  voNetMaterialsDelta = round2(voNetMaterialsDelta);
  voNetLaborDelta = round2(voNetLaborDelta);
  voNetEquipmentDelta = round2(voNetEquipmentDelta);
  voNetSubcontractDelta = round2(voNetSubcontractDelta);
  voNetIndirectDelta = round2(voNetIndirectDelta);
  nonRecoverableAdjustments = round2(nonRecoverableAdjustments);
  supportedSavings = round2(supportedSavings);
  approvedContingencyUsed = round2(approvedContingencyUsed);

  const voNetCostDelta = round2(
    voAdditionalDirectCost -
      voAvoidableDeductiveCost +
      voNetIndirectDelta +
      nonRecoverableAdjustments -
      supportedSavings -
      approvedContingencyUsed
  );
  const revisedCostForecast = round2(originalCostForecast + voNetCostDelta);
  const originalForecastProfit = round2(originalRevenueExVat - originalCostForecast);
  const revisedForecastProfit = round2(revisedRevenueExVat - revisedCostForecast);
  const voNetProfitImpact = round2(voNetRevenueExVat - voNetCostDelta);
  const originalMarginPct = originalRevenueExVat > 0 ? round2((originalForecastProfit / originalRevenueExVat) * 100) : null;
  const revisedMarginPct = revisedRevenueExVat > 0 ? round2((revisedForecastProfit / revisedRevenueExVat) * 100) : null;

  // Flag suspicious unchanged EAC when VO introduces material/direct cost without offsetting savings/contingency!
  const hasUnreconciledZeroEacDelta =
    reportedEacAfterVo !== undefined &&
    reportedEacAfterVo !== null &&
    Math.abs(voNetCostDelta) > 0.01 &&
    Math.abs(reportedEacAfterVo - originalCostForecast) <= 0.01 &&
    supportedSavings === 0 &&
    approvedContingencyUsed === 0;

  return {
    originalRevenueExVat: round2(originalRevenueExVat),
    voRevenueAdditiveExVat,
    voRevenueDeductiveExVat,
    voNetRevenueExVat,
    revisedRevenueExVat,
    originalCostForecast: round2(originalCostForecast),
    voAdditionalDirectCost,
    voAvoidableDeductiveCost,
    voNetMaterialsDelta,
    voNetLaborDelta,
    voNetEquipmentDelta,
    voNetSubcontractDelta,
    voNetIndirectDelta,
    nonRecoverableAdjustments,
    supportedSavings,
    approvedContingencyUsed,
    voNetCostDelta,
    revisedCostForecast,
    voNetProfitImpact,
    originalForecastProfit,
    revisedForecastProfit,
    originalMarginPct,
    revisedMarginPct,
    hasUnreconciledZeroEacDelta,
    lines,
  };
}

/**
 * Weighted Consolidated Portfolio Profitability (Section 13F):
 * ALWAYS computes SUM(ForecastProfit) / SUM(RevisedNetRevenue) * 100 — NEVER averages project percentages!
 */
export function computeWeightedPortfolioProfitability(
  projects: Array<{
    projectId: string;
    revisedNetRevenueExVat: number;
    forecastEac: number | null;
    actualCostIncurred: number;
    completenessStatus: CostingCompletenessStatus;
  }>,
  policy: ProfitabilityPolicyConfig = DEFAULT_OSIPI_PROFITABILITY_POLICY
): {
  totalNetRevenueExVat: number;
  totalForecastEac: number | null;
  totalForecastProfit: number | null;
  weightedForecastMarginPct: number | null;
  weightedForecastMarkupPct: number | null;
  totalActualCost: number;
  totalProfitShortfall: number | null;
  healthTier: ProfitabilityHealthTier;
  allProjectsComplete: boolean;
} {
  const totalNetRevenueExVat = round2(projects.reduce((s, p) => s + Number(p.revisedNetRevenueExVat || 0), 0));
  const totalActualCost = round2(projects.reduce((s, p) => s + Number(p.actualCostIncurred || 0), 0));
  const allProjectsComplete =
    projects.length > 0 && projects.every((p) => p.forecastEac !== null && p.completenessStatus === 'COMPLETE');

  if (!allProjectsComplete) {
    return {
      totalNetRevenueExVat,
      totalForecastEac: null,
      totalForecastProfit: null,
      weightedForecastMarginPct: null,
      weightedForecastMarkupPct: null,
      totalActualCost,
      totalProfitShortfall: null,
      healthTier: 'INCOMPLETE',
      allProjectsComplete: false,
    };
  }

  const totalForecastEac = round2(projects.reduce((s, p) => s + Number(p.forecastEac || 0), 0));
  const totalForecastProfit = round2(totalNetRevenueExVat - totalForecastEac);
  const weightedForecastMarginPct =
    totalNetRevenueExVat > 0 ? round2((totalForecastProfit / totalNetRevenueExVat) * 100) : null;
  const weightedForecastMarkupPct =
    totalForecastEac > 0 ? round2((totalForecastProfit / totalForecastEac) * 100) : null;
  const minReqProfit = round2(totalNetRevenueExVat * (policy.minTargetMarginPct / 100));
  const totalProfitShortfall = round2(Math.max(0, minReqProfit - totalForecastProfit));
  const healthTier = evaluateProfitabilityHealthTier(weightedForecastMarginPct, policy, 'COMPLETE');

  return {
    totalNetRevenueExVat,
    totalForecastEac,
    totalForecastProfit,
    weightedForecastMarginPct,
    weightedForecastMarkupPct,
    totalActualCost,
    totalProfitShortfall,
    healthTier,
    allProjectsComplete: true,
  };
}

const WORK_ACTIVITY_PATTERNS: RegExp[] = [
  /^\s*mobilization\s*(\/|and|&)?\s*preliminaries\s*$/i,
  /^\s*trench\s+excavation\s*$/i,
  /^\s*earthworks\s*$/i,
  /^\s*drainage\s+installation\s*$/i,
  /^\s*road\s+reinstatement(\s*(\/|and|&)\s*paving)?\s*$/i,
  /^\s*manholes?\s*(\/|and|&)\s*structures?\s*$/i,
  /^\s*structural\s+concrete\s*$/i,
  /^\s*masonry\s*(\/|and|&)\s*partitions?\s*$/i,
  /^\s*finishes\s*(\/|and|&)\s*testing(\s*(\/|and|&)\s*turnover)?\s*$/i,
  /^\s*granular\s+bedding\s*$/i,
];

export function isNonMaterialWorkActivityLabel(label: string): boolean {
  const clean = String(label || '').trim();
  if (!clean) return false;
  return WORK_ACTIVITY_PATTERNS.some((re) => re.test(clean));
}

export function buildDecomposedMasterMaterials(params: {
  originalContractGross: number;
  approvedVoAdditiveGross: number;
  approvedVoDeductiveGross: number;
  vatRatePct: number;
  taxMode?: ContractTaxMode;
  uboqGovernanceEnabled: boolean;
  materialBearingWbsCount: number;
  procurementBenchmarkCount: number;
  canonicalResources: RawCanonicalResourceInput[];
  voReferenceLabel?: string | null;
}): MasterMaterialsSummary {
  const {
    originalContractGross,
    approvedVoAdditiveGross,
    approvedVoDeductiveGross,
    vatRatePct,
    taxMode = 'VAT_INCLUSIVE',
    uboqGovernanceEnabled,
    materialBearingWbsCount,
    procurementBenchmarkCount,
    canonicalResources,
    voReferenceLabel = null,
  } = params;

  const voNetContractGross = round2(approvedVoAdditiveGross - approvedVoDeductiveGross);
  const revisedContractGross = round2(originalContractGross + voNetContractGross);
  const revNetCalc = computeNetContractRevenue(revisedContractGross, taxMode, vatRatePct);
  const revisedContractExVat = revNetCalc.netRevenue;

  const rows: MasterMaterialRow[] = [];
  const suspectedWorkActivityNames: string[] = [];

  for (const acct of canonicalResources) {
    const sortedPrrs = [...(acct.prrVersions || [])].sort((a, b) => a.versionNumber - b.versionNumber);
    const v1Prr = sortedPrrs.find((p) => p.versionNumber === 1) || sortedPrrs[0] || null;
    const activePrr =
      sortedPrrs.find((p) => p.id === acct.activeApprovedPrId) ||
      [...sortedPrrs].reverse().find((p) => p.status === 'APPROVED') ||
      sortedPrrs[sortedPrrs.length - 1] ||
      null;

    // Strictly preserve 0.0000 when a VO deducts an item to zero (NO falsy fallback!)
    const originalQty = round4(v1Prr !== null ? Number(v1Prr.requiredQty) : Number(acct.activeApprovedQty));
    const revisedQty = round4(activePrr !== null ? Number(activePrr.requiredQty) : Number(acct.activeApprovedQty));
    const netDeltaQty = round4(revisedQty - originalQty);
    const voAdditiveQty = netDeltaQty > 0 ? netDeltaQty : 0;
    const voDeductiveQty = netDeltaQty < 0 ? round4(Math.abs(netDeltaQty)) : 0;

    const agencyUnitCost = round4(
      activePrr !== null
        ? Number(activePrr.benchmarkUnitCost)
        : v1Prr !== null
          ? Number(v1Prr.benchmarkUnitCost)
          : Number(acct.targetResourceUnitCost || 0)
    );
    const contractorTargetUnitCost = round4(
      acct.targetResourceUnitCost !== undefined && acct.targetResourceUnitCost !== null && acct.targetResourceUnitCost > 0
        ? Number(acct.targetResourceUnitCost)
        : agencyUnitCost
    );
    const unitCostVariance = round4(contractorTargetUnitCost - agencyUnitCost);

    const originalBudgetAgency = round2(originalQty * agencyUnitCost);
    const voAdditiveBudgetAgency = round2(voAdditiveQty * agencyUnitCost);
    const voDeductiveBudgetAgency = round2(voDeductiveQty * agencyUnitCost);
    const revisedBudgetAgency = round2(revisedQty * agencyUnitCost);

    const originalBudgetTarget = round2(originalQty * contractorTargetUnitCost);
    const voAdditiveBudgetTarget = round2(voAdditiveQty * contractorTargetUnitCost);
    const voDeductiveBudgetTarget = round2(voDeductiveQty * contractorTargetUnitCost);
    const revisedBudgetTarget = round2(revisedQty * contractorTargetUnitCost);

    const activePoStatuses = new Set(['APPROVED', 'ISSUED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CLOSED']);
    let committedAmount = 0;
    let actualPurchasedAmount = 0;
    let latestActualPurchaseUnitCost: number | null = null;
    const poLines = (acct.poLines || []).filter((l) => activePoStatuses.has(String(l.poStatus || '').toUpperCase()));
    if (poLines.length > 0) {
      for (const line of poLines) {
        const undelivered = Math.max(0, Number(line.quantity || 0) - Number(line.deliveredApprovedQty || 0));
        committedAmount += undelivered * Number(line.unitCost || 0);
        actualPurchasedAmount += Number(line.deliveredApprovedQty || 0) * Number(line.unitCost || 0);
        if (Number(line.unitCost || 0) > 0) latestActualPurchaseUnitCost = Number(line.unitCost);
      }
      committedAmount = round2(committedAmount);
      actualPurchasedAmount = round2(actualPurchasedAmount);
    } else {
      committedAmount = round2(Number(acct.openCommittedPoQty || 0) * contractorTargetUnitCost);
      actualPurchasedAmount = round2(Number(acct.deliveredReceivedQty || 0) * contractorTargetUnitCost);
    }

    const consumedCostAmount = round2(Number(acct.consumedIssuedQty || 0) * (latestActualPurchaseUnitCost ?? contractorTargetUnitCost));
    const inventoryAssetAmount = round2(Number(acct.availablePhysicalStockQty || 0) * (latestActualPurchaseUnitCost ?? contractorTargetUnitCost));
    const availableMaterialsBudget = round2(revisedBudgetTarget - (actualPurchasedAmount + committedAmount));
    const varianceSavingsOverrun = availableMaterialsBudget;

    const wbsSet = new Set<string>();
    const allocs = activePrr?.workItemAllocations?.length
      ? activePrr.workItemAllocations
      : v1Prr?.workItemAllocations || [];
    for (const al of allocs) {
      const code = String(al.phaseLine?.itemCode || al.awardedBoqItem?.itemCode || '').trim();
      if (code) wbsSet.add(code);
    }
    const sourceWbsCodes = Array.from(wbsSet).sort();
    const sourceWbsLabel = sourceWbsCodes.length > 0 ? sourceWbsCodes.join(', ') : 'Unmapped WBS';
    const sourceReference = [activePrr?.sourceSheetName, activePrr?.sourceCellRef].filter(Boolean).join(' · ') || 'Approved PRR';

    const hasVoImpact = voAdditiveQty > 0 || voDeductiveQty > 0;
    let procurementStatus: MasterMaterialRow['procurementStatus'] = 'NOT_STARTED';
    if (acct.isOvercommittedByRevision || availableMaterialsBudget < -0.01) {
      procurementStatus = 'OVERCOMMITTED';
    } else if (revisedQty === 0 && originalQty > 0) {
      procurementStatus = 'OMITTED_BY_VO';
    } else if (revisedQty > 0 && acct.deliveredReceivedQty >= revisedQty - 0.0001) {
      procurementStatus = 'COMPLETED';
    } else if (acct.deliveredReceivedQty > 0 || acct.openCommittedPoQty > 0 || acct.openMrReservedQty > 0) {
      procurementStatus = 'IN_PROGRESS';
    }

    if (isNonMaterialWorkActivityLabel(acct.resourceDescription)) {
      suspectedWorkActivityNames.push(acct.resourceDescription);
    }

    rows.push({
      id: acct.id,
      canonicalResourceId: acct.id,
      consolidatedBoqItemId: acct.consolidatedBoqItemId,
      materialCode: acct.resourceCode,
      materialName: acct.resourceDescription,
      specification: acct.resourceSpec,
      category: acct.resourceClass === 'EQUIPMENT_SUPPLY' ? 'Permanent Equipment Supply' : 'Construction Material',
      resourceClass: acct.resourceClass,
      sourceWbsCodes,
      sourceWbsLabel,
      sourceReference,
      unit: acct.resourceUomNormalized,
      originalQty,
      voAdditiveQty,
      voDeductiveQty,
      revisedQty,
      agencyUnitCost,
      contractorTargetUnitCost,
      latestActualPurchaseUnitCost,
      unitCostVariance,
      originalBudgetAgency,
      voAdditiveBudgetAgency,
      voDeductiveBudgetAgency,
      revisedBudgetAgency,
      originalBudgetTarget,
      voAdditiveBudgetTarget,
      voDeductiveBudgetTarget,
      revisedBudgetTarget,
      requestedQty: round4(acct.openMrReservedQty),
      committedPoQty: round4(acct.openCommittedPoQty),
      deliveredQty: round4(acct.deliveredReceivedQty),
      consumedIssuedQty: round4(acct.consumedIssuedQty),
      damagedReturnedQty: round4(acct.damagedReturnedQty),
      availableStockQty: round4(acct.availablePhysicalStockQty),
      remainingProcurementQty: round4(acct.remainingProcurementQty),
      committedAmount,
      actualPurchasedAmount,
      consumedCostAmount,
      inventoryAssetAmount,
      availableMaterialsBudget,
      varianceSavingsOverrun,
      procurementStatus,
      hasVoImpact,
      voReference: hasVoImpact ? (voReferenceLabel || 'Approved VO') : null,
    });
  }

  rows.sort((a, b) => a.materialCode.localeCompare(b.materialCode));

  const originalMaterialsBudgetAgency = round2(rows.reduce((s, r) => s + r.originalBudgetAgency, 0));
  const voAdditiveMaterialsAgency = round2(rows.reduce((s, r) => s + r.voAdditiveBudgetAgency, 0));
  const voDeductiveMaterialsAgency = round2(rows.reduce((s, r) => s + r.voDeductiveBudgetAgency, 0));
  const revisedMaterialsBudgetAgency = round2(rows.reduce((s, r) => s + r.revisedBudgetAgency, 0));

  const originalMaterialsBudgetTarget = round2(rows.reduce((s, r) => s + r.originalBudgetTarget, 0));
  const voAdditiveMaterialsTarget = round2(rows.reduce((s, r) => s + r.voAdditiveBudgetTarget, 0));
  const voDeductiveMaterialsTarget = round2(rows.reduce((s, r) => s + r.voDeductiveBudgetTarget, 0));
  const revisedMaterialsBudgetTarget = round2(rows.reduce((s, r) => s + r.revisedBudgetTarget, 0));

  const totalCommittedAmount = round2(rows.reduce((s, r) => s + r.committedAmount, 0));
  const totalActualPurchasedAmount = round2(rows.reduce((s, r) => s + r.actualPurchasedAmount, 0));
  const totalConsumedCostAmount = round2(rows.reduce((s, r) => s + r.consumedCostAmount, 0));
  const totalInventoryAssetAmount = round2(rows.reduce((s, r) => s + r.inventoryAssetAmount, 0));
  const totalAvailableMaterialsBudget = round2(revisedMaterialsBudgetTarget - (totalActualPurchasedAmount + totalCommittedAmount));
  const rateVarianceVsAgency = round2(revisedMaterialsBudgetTarget - revisedMaterialsBudgetAgency);
  const materialsShareOfExVatContractPct =
    revisedContractExVat > 0 ? round2((revisedMaterialsBudgetTarget / revisedContractExVat) * 100) : 0;

  const coveredWbs = new Set(rows.flatMap((r) => r.sourceWbsCodes));
  let completenessStatus: CostingCompletenessStatus = 'COMPLETE';
  if (rows.length === 0) {
    completenessStatus = 'INCOMPLETE_COSTING';
  } else if (materialBearingWbsCount > 1 && (rows.length <= 1 || coveredWbs.size < materialBearingWbsCount)) {
    completenessStatus = 'PARTIAL_DECOMPOSITION';
  }

  const exceptions = evaluateFinancialIntegrityExceptions({
    originalContractGross,
    revisedContractGross,
    revisedContractExVat,
    vatRatePct,
    approvedVoNetGross: voNetContractGross,
    masterMaterialsOriginal: originalMaterialsBudgetTarget,
    masterMaterialsRevised: revisedMaterialsBudgetTarget,
    masterMaterialsVoNet: round2(voAdditiveMaterialsTarget - voDeductiveMaterialsTarget),
    canonicalMaterialCount: rows.length,
    materialBearingWbsCount,
    coveredMaterialWbsCount: coveredWbs.size,
    procurementBenchmarkCount,
    hasActiveProcurement: totalCommittedAmount > 0 || totalActualPurchasedAmount > 0 || rows.some((r) => r.requestedQty > 0),
    suspectedWorkActivityNamesInMml: suspectedWorkActivityNames,
    negativeRemainingBudgetAmount: totalAvailableMaterialsBudget < -0.01 ? totalAvailableMaterialsBudget : 0,
    uboqGovernanceEnabled,
  });

  return {
    isUboqDecomposed: uboqGovernanceEnabled,
    completenessStatus,
    materialCount: rows.length,
    hasAnyVoImpact: rows.some((r) => r.hasVoImpact),
    originalContractGross: round2(originalContractGross),
    voNetContractGross,
    revisedContractGross,
    revisedContractExVat,
    vatRatePct,
    taxMode,
    originalMaterialsBudgetAgency,
    voAdditiveMaterialsAgency,
    voDeductiveMaterialsAgency,
    revisedMaterialsBudgetAgency,
    originalMaterialsBudgetTarget,
    voAdditiveMaterialsTarget,
    voDeductiveMaterialsTarget,
    revisedMaterialsBudgetTarget,
    rateVarianceVsAgency,
    totalCommittedAmount,
    totalActualPurchasedAmount,
    totalConsumedCostAmount,
    totalInventoryAssetAmount,
    totalAvailableMaterialsBudget,
    totalSavingsOverrun: totalAvailableMaterialsBudget,
    materialsShareOfExVatContractPct,
    rows,
    exceptions,
  };
}

export function evaluateFinancialIntegrityExceptions(params: {
  originalContractGross: number;
  revisedContractGross: number;
  revisedContractExVat: number;
  vatRatePct: number;
  approvedVoNetGross: number;
  masterMaterialsOriginal: number;
  masterMaterialsRevised: number;
  masterMaterialsVoNet: number;
  canonicalMaterialCount: number;
  materialBearingWbsCount: number;
  coveredMaterialWbsCount?: number;
  procurementBenchmarkCount: number;
  hasActiveProcurement: boolean;
  contractorTargetDirectCost?: number;
  contractorTargetTotalCost?: number | null;
  contractorTargetRestrictedByRole?: boolean;
  agencyDirectEstimateTotal?: number;
  suspectedWorkActivityNamesInMml?: string[];
  duplicateExpenseCandidatesDetected?: number;
  forecastEac?: number | null;
  forecastProfit?: number | null;
  forecastMarginPct?: number | null;
  policy?: ProfitabilityPolicyConfig;
  hasUnreconciledVoZeroEacDelta?: boolean;
  negativeRemainingBudgetAmount?: number;
  missingRequiredCostCategories?: string[];
  excessivePurchasePriceVariances?: Array<{ materialCode: string; variancePct: number; variancePhp: number }>;
  allowApprovedLossContract?: boolean;
  usedGrossContractAgainstExVatCost?: boolean;
  declaredCompleteWithoutTargetCost?: boolean;
  targetCostEqualsMaterialsOnly?: boolean;
  uboqGovernanceEnabled?: boolean;
}): FinancialIntegrityException[] {
  const out: FinancialIntegrityException[] = [];
  const tol = 0.01;
  const policy = params.policy || DEFAULT_OSIPI_PROFITABILITY_POLICY;

  // 1. MML equals client contract selling price
  if (params.revisedContractGross > 0 && params.masterMaterialsRevised > 0) {
    const diffRev = Math.abs(params.masterMaterialsRevised - params.revisedContractGross);
    const diffOrig = params.originalContractGross > 0 ? Math.abs(params.masterMaterialsOriginal - params.originalContractGross) : Infinity;
    if (diffRev <= Math.max(tol, params.revisedContractGross * 0.005) || diffOrig <= Math.max(tol, params.originalContractGross * 0.005)) {
      out.push({
        code: 'MML_EQUALS_CONTRACT_SELLING_PRICE',
        severity: 'CRITICAL',
        title: 'Master Materials Budget Equals Client Contract Selling Price',
        detail: `Master Materials List (PHP ${params.masterMaterialsRevised.toLocaleString()}) matches client selling contract (PHP ${params.revisedContractGross.toLocaleString()}).`,
        layer: 'Layer F — Master Materials List',
        expected: '< Revised Net Contract Revenue',
        actual: params.masterMaterialsRevised,
        variancePhp: round2(params.masterMaterialsRevised - params.revisedContractExVat),
      });
    }
  }

  // 2. MML equals or exceeds net contract revenue
  if (params.revisedContractExVat > 0 && params.masterMaterialsRevised >= params.revisedContractExVat - tol) {
    out.push({
      code: 'MML_EXCEEDS_CONTRACT_VALUE',
      severity: 'CRITICAL',
      title: 'Master Materials Budget Equals or Exceeds Net Contract Revenue',
      detail: `Master Materials budget (PHP ${params.masterMaterialsRevised.toLocaleString()}) equals or exceeds net contract revenue (PHP ${params.revisedContractExVat.toLocaleString()}).`,
      layer: 'Layer F — Master Materials List',
      expected: `< ${params.revisedContractExVat}`,
      actual: params.masterMaterialsRevised,
      variancePhp: round2(params.masterMaterialsRevised - params.revisedContractExVat),
    });
  }

  // 3. Materials budget exceeds applicable direct cost budget
  if (
    typeof params.contractorTargetDirectCost === 'number' &&
    params.contractorTargetDirectCost > 0 &&
    params.masterMaterialsRevised > params.contractorTargetDirectCost + tol
  ) {
    out.push({
      code: 'MATERIALS_EXCEEDS_DIRECT_COST',
      severity: 'HIGH',
      title: 'Materials Budget Exceeds Direct Execution Cost Budget',
      detail: `Revised Materials (PHP ${params.masterMaterialsRevised.toLocaleString()}) exceeds Contractor Direct Cost (PHP ${params.contractorTargetDirectCost.toLocaleString()}).`,
      layer: 'Layer C vs Layer F',
      expected: `<= ${params.contractorTargetDirectCost}`,
      actual: params.masterMaterialsRevised,
      variancePhp: round2(params.masterMaterialsRevised - params.contractorTargetDirectCost),
    });
  }

  // 4. Total forecast cost exceeds configurable 80% policy threshold (below 20% minimum margin!)
  if (
    typeof params.forecastEac === 'number' &&
    params.revisedContractExVat > 0 &&
    !params.contractorTargetRestrictedByRole
  ) {
    const maxAllowable = round2(params.revisedContractExVat * (policy.maxTotalCostRatioPct / 100));
    if (params.forecastEac > maxAllowable + tol) {
      const exposure = round2(params.forecastEac - maxAllowable);
      out.push({
        code: 'TOTAL_COST_EXCEEDS_POLICY_THRESHOLD',
        severity: (params.forecastMarginPct ?? 0) < policy.orangeThresholdPct ? 'CRITICAL' : 'HIGH',
        title: `Forecast Total Cost Exceeds ${policy.maxTotalCostRatioPct}% Policy Cap (Below ${policy.minTargetMarginPct}% Min Margin)`,
        detail: `Forecast EAC (PHP ${params.forecastEac.toLocaleString()}) exceeds the ${policy.maxTotalCostRatioPct}% policy ceiling (PHP ${maxAllowable.toLocaleString()}) by PHP ${exposure.toLocaleString()} (forecast margin ${(params.forecastMarginPct ?? 0).toFixed(2)}% vs ${policy.minTargetMarginPct.toFixed(2)}% target).`,
        layer: 'Layer K / L — Profitability Policy Governance',
        expected: `<= PHP ${maxAllowable.toLocaleString()} (>= ${policy.minTargetMarginPct.toFixed(2)}% margin)`,
        actual: `PHP ${params.forecastEac.toLocaleString()} (${(params.forecastMarginPct ?? 0).toFixed(2)}% margin)`,
        variancePhp: exposure,
        recommendedAction: `Execute supported procurement savings, crew/equipment optimization, or commercial recovery of PHP ${exposure.toLocaleString()} (or obtain governed executive margin exception approval).`,
      });
    }
  }

  // 5. Incomplete resource decomposition
  if (
    params.materialBearingWbsCount > 1 &&
    (params.canonicalMaterialCount <= 1 ||
      (typeof params.coveredMaterialWbsCount === 'number' && params.coveredMaterialWbsCount < params.materialBearingWbsCount))
  ) {
    out.push({
      code: 'INCOMPLETE_RESOURCE_DECOMPOSITION',
      severity: 'CRITICAL',
      title: 'Incomplete WBS-to-Material Resource Decomposition',
      detail: `Only ${params.canonicalMaterialCount} canonical material account(s) covering ${params.coveredMaterialWbsCount ?? 0}/${params.materialBearingWbsCount} material-bearing WBS lines are populated.`,
      layer: 'Layer F — Master Materials List',
      expected: `${params.materialBearingWbsCount} material-bearing WBS lines decomposed`,
      actual: `${params.canonicalMaterialCount} materials`,
    });
  }

  // 6. Selling price used as purchase cost
  if (
    (params.revisedContractGross > 0 && Math.abs(params.masterMaterialsRevised - params.revisedContractGross) <= Math.max(tol, params.revisedContractGross * 0.005)) ||
    (params.suspectedWorkActivityNamesInMml && params.suspectedWorkActivityNamesInMml.length > 0 && params.masterMaterialsRevised >= params.revisedContractExVat)
  ) {
    out.push({
      code: 'SELLING_PRICE_USED_AS_PURCHASE_COST',
      severity: 'CRITICAL',
      title: 'Client Selling Price Substituted for Material Purchase Cost',
      detail: 'Detected client-facing contract selling amounts being treated as contractor material purchase costs.',
      layer: 'Layer A vs Layer F/G',
      expected: 'Decomposed direct material cost',
      actual: params.masterMaterialsRevised,
    });
  }

  // 7. Non-material work activity classified as inventory
  if (params.suspectedWorkActivityNamesInMml && params.suspectedWorkActivityNamesInMml.length > 0) {
    out.push({
      code: 'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY',
      severity: 'HIGH',
      title: 'Non-Material Construction Work Activity Classified as Physical Material',
      detail: `Work-activity BOQ lines found inside Master Materials List: ${params.suspectedWorkActivityNamesInMml.join(', ')}.`,
      layer: 'Layer F — Master Materials List',
      expected: 'Physical material resources only',
      actual: params.suspectedWorkActivityNamesInMml.join(', '),
    });
  }

  // 8. Missing Procurement Benchmark
  if (params.procurementBenchmarkCount === 0 && (params.hasActiveProcurement || params.canonicalMaterialCount > 0)) {
    out.push({
      code: 'MISSING_PROCUREMENT_BENCHMARK',
      severity: 'HIGH',
      title: 'Procurement Benchmark Missing for Active Project',
      detail: 'Project has active material requirements or procurement transactions but zero approved ProcurementBenchmarkItem records.',
      layer: 'Layer G — Procurement Benchmark',
      expected: '>= 1 approved benchmark item',
      actual: 0,
    });
  }

  // 9. Missing Contractor Target Cost (only when not restricted by non-executive RLS)
  if (
    params.contractorTargetTotalCost !== undefined &&
    !params.contractorTargetRestrictedByRole &&
    (params.contractorTargetTotalCost === null || params.contractorTargetTotalCost <= 0)
  ) {
    out.push({
      code: 'MISSING_CONTRACTOR_TARGET_COST',
      severity: 'HIGH',
      title: 'Contractor Full-Cost Target Budget Missing',
      detail: 'No approved UboqContractorTargetBudget is recorded. Profitability forecast is INCOMPLETE / PROVISIONAL.',
      layer: 'Layer E — Contractor Target Budget',
      expected: '> 0 approved full-cost target',
      actual: params.contractorTargetTotalCost ?? 0,
    });
  }

  // 10. Duplicate Cost Recognition
  if (params.duplicateExpenseCandidatesDetected && params.duplicateExpenseCandidatesDetected > 0) {
    out.push({
      code: 'DUPLICATE_COST_RECOGNITION',
      severity: 'CRITICAL',
      title: 'Duplicate Cost Recognition Detected',
      detail: `${params.duplicateExpenseCandidatesDetected} mirrored settlement expense(s) overlapped with recognized ProjectCostLedger / Subcontract / Delivery entries.`,
      layer: 'Layer H — Actual Cost Ledger',
      expected: 0,
      actual: params.duplicateExpenseCandidatesDetected,
    });
  }

  // 11. Unexplained Negative Forecast Margin (CRITICAL LOSS)
  if (
    typeof params.forecastProfit === 'number' &&
    params.forecastProfit < -tol &&
    !params.allowApprovedLossContract
  ) {
    out.push({
      code: 'UNEXPLAINED_NEGATIVE_MARGIN_REVIEW',
      severity: 'CRITICAL',
      title: 'CRITICAL LOSS — Negative Forecast Project Margin',
      detail: `Forecast project profit is negative (PHP ${params.forecastProfit.toLocaleString()}) without an approved loss-contract authorization.`,
      layer: 'Layer L — Profitability Center',
      expected: '>= 0',
      actual: params.forecastProfit,
      variancePhp: Math.abs(params.forecastProfit),
    });
  }

  // 12. Inconsistent VO Cost Treatment (selling price copied 1:1 into materials)
  if (
    Math.abs(params.approvedVoNetGross) > tol &&
    Math.abs(params.masterMaterialsVoNet) > tol &&
    Math.abs(params.masterMaterialsVoNet - params.approvedVoNetGross) <= tol
  ) {
    out.push({
      code: 'INCONSISTENT_VO_COST_TREATMENT',
      severity: 'CRITICAL',
      title: 'Variation Order Selling Price Copied Directly into Materials Budget',
      detail: `Materials VO delta (${params.masterMaterialsVoNet.toLocaleString()}) equals client VO selling price delta (${params.approvedVoNetGross.toLocaleString()}).`,
      layer: 'Layer A vs Layer F (Variation Orders)',
      expected: 'Decomposed material resource cost delta',
      actual: params.masterMaterialsVoNet,
      variancePhp: round2(params.masterMaterialsVoNet - params.approvedVoNetGross),
    });
  }

  // 13. Unreconciled VO Cost — Zero EAC Change Despite Approved VO Cost Delta (Section 7 / Q65!)
  if (params.hasUnreconciledVoZeroEacDelta) {
    out.push({
      code: 'UNRECONCILED_VO_COST_ZERO_EAC_DELTA',
      severity: 'HIGH',
      title: 'Approved Variation Order Added Direct Costs While Static Baseline EAC Remained Unchanged',
      detail: 'Approved variation order modified resource requirements/direct cost, but the historical static target budget was not separately bridged for pre-VO vs post-VO scope. Profitability Center displays the independently reconciled post-VO EAC.',
      layer: 'Layer K — Variation Order Cost Bridge',
      expected: 'Explicit pre-VO + VO cost delta = revised EAC',
      actual: 'Static baseline EAC unchanged (PHP 0.00 delta)',
    });
  }

  // 14. Inconsistent VAT Basis
  if (params.usedGrossContractAgainstExVatCost && params.vatRatePct > 0) {
    out.push({
      code: 'INCONSISTENT_VAT_BASIS',
      severity: 'CRITICAL',
      title: 'Inconsistent VAT Basis in Profitability Calculation',
      detail: `Output VAT (${params.vatRatePct}%) was included in contract revenue while costs are Ex-VAT, inflating reported contractor profit.`,
      layer: 'Layer A / N — Tax Treatment',
      expected: 'Net Contract Revenue (Ex-VAT) vs Ex-VAT Costs',
      actual: 'VAT-Inclusive Revenue vs Ex-VAT Costs',
    });
  }

  // 15. Unsupported Complete Profitability (missing target or materials-only benchmark substituted!)
  if (params.declaredCompleteWithoutTargetCost || params.targetCostEqualsMaterialsOnly) {
    out.push({
      code: 'UNSUPPORTED_COMPLETE_PROFITABILITY',
      severity: 'CRITICAL',
      title: 'Profitability Cannot Be Declared Complete Without Full Contractor Target Cost',
      detail: params.targetCostEqualsMaterialsOnly
        ? 'Materials-only Procurement Benchmark was mistakenly substituted as total project execution budget.'
        : 'Profitability marked COMPLETE without approved full-cost Contractor Target Budget.',
      layer: 'Layer E vs Layer L',
      expected: 'Full-Cost Contractor Target Budget',
      actual: params.targetCostEqualsMaterialsOnly ? 'Materials-Only Benchmark' : 'Missing Target Budget',
    });
  }

  // 16. Negative Remaining Budget
  if (typeof params.negativeRemainingBudgetAmount === 'number' && params.negativeRemainingBudgetAmount < -tol) {
    out.push({
      code: 'NEGATIVE_REMAINING_BUDGET',
      severity: 'HIGH',
      title: 'Negative Remaining Budget / Cost Overrun',
      detail: `Committed + actual expenditure exceeds approved budget by PHP ${Math.abs(params.negativeRemainingBudgetAmount).toLocaleString()}.`,
      layer: 'Layer I / J — Budget Control',
      expected: '>= 0',
      actual: params.negativeRemainingBudgetAmount,
      variancePhp: Math.abs(params.negativeRemainingBudgetAmount),
    });
  }

  // 17. Missing Cost Category Coverage (Q66) & Excessive Purchase Price Variance
  if (params.missingRequiredCostCategories && params.missingRequiredCostCategories.length > 0) {
    out.push({
      code: 'MISSING_COST_CATEGORY_COVERAGE',
      severity: 'HIGH',
      title: 'Incomplete Cost Category Coverage in Contractor Budget',
      detail: `Missing required cost category breakdown(s): ${params.missingRequiredCostCategories.join(', ')}.`,
      layer: 'Layer C / D — Direct & Indirect Costing',
      expected: 'Complete Direct + Indirect category coverage',
      actual: `Missing: ${params.missingRequiredCostCategories.join(', ')}`,
    });
  }

  if (params.excessivePurchasePriceVariances && params.excessivePurchasePriceVariances.length > 0) {
    out.push({
      code: 'UNAPPROVED_EXCESSIVE_PRICE_VARIANCE',
      severity: 'MEDIUM',
      title: 'Unapproved Excessive Purchase Price Variance vs Benchmark',
      detail: params.excessivePurchasePriceVariances
        .map((v) => `${v.materialCode}: +${v.variancePct.toFixed(1)}% (PHP ${v.variancePhp.toLocaleString()})`)
        .join('; '),
      layer: 'Layer G / H — Procurement Price Control',
    });
  }

  return out;
}

export function computeCanonicalProjectProfitability(input: ProjectProfitabilityInput): ProjectProfitabilityResult {
  const policy = resolveEffectivePolicy(input.policy, input.vatRatePct);
  const taxMode: ContractTaxMode = input.taxMode || policy.taxMode;
  const vatRatePct =
    taxMode === 'NON_VAT' || taxMode === 'ZERO_RATED'
      ? 0
      : Number.isFinite(input.vatRatePct) && input.vatRatePct >= 0
        ? input.vatRatePct
        : policy.applicableVatRatePct;

  const origRev = computeNetContractRevenue(input.originalContractGross, taxMode, vatRatePct);
  const approvedVoNetGross = round2(input.approvedVoAdditiveGross - input.approvedVoDeductiveGross);
  const revisedContractGross = round2(origRev.grossAmount + (taxMode === 'VAT_EXCLUSIVE' ? round2(approvedVoNetGross * (1 + vatRatePct / 100)) : approvedVoNetGross));
  const revCalc = computeNetContractRevenue(
    taxMode === 'VAT_EXCLUSIVE' ? round2(origRev.netRevenue + approvedVoNetGross) : revisedContractGross,
    taxMode,
    vatRatePct
  );

  const originalContractGross = origRev.grossAmount;
  const originalContractExVat = origRev.netRevenue;
  const revisedContractExVat = revCalc.netRevenue;
  const outputVatAmount = revCalc.outputVat;

  const hasAgencyEstimate = input.agencyBaselineRowCount > 0 && input.agencyDirectEstimateTotal > 0;
  const agencyIndirectOcmAndProfitExVat = hasAgencyEstimate
    ? round2(Math.max(0, originalContractExVat - input.agencyDirectEstimateTotal))
    : 0;

  const restrictedByRole = Boolean(input.contractorTargetRestrictedByRole);
  const hasContractorTarget = !restrictedByRole && input.contractorTargetRowCount > 0 && input.contractorTargetTotalCost > 0;
  const staticFullCostTarget = hasContractorTarget ? round2(input.contractorTargetTotalCost) : null;
  const contractorIndirectAndOverhead = hasContractorTarget
    ? round2(Math.max(0, input.contractorTargetTotalCost - input.contractorTargetDirectCost))
    : 0;

  // Independent Variation Order Cost Bridge (when VO items & static target are present!)
  let variationOrderBridge: VariationOrderCostBridgeResult | null = null;
  if (hasContractorTarget && Array.isArray(input.voBridgeItems) && input.voBridgeItems.length > 0 && staticFullCostTarget !== null) {
    variationOrderBridge = computeVariationOrderCostBridge({
      originalRevenueExVat: originalContractExVat,
      originalCostForecast: staticFullCostTarget,
      taxMode,
      vatRatePct,
      items: input.voBridgeItems,
      reportedEacAfterVo: input.voCostsAlreadyBakedInTarget ? staticFullCostTarget : undefined,
    });
  }

  // Recognized Actual Cost (Consumption-based materials + Payroll + Subcontract Certified Gross + Equipment + Liquidated Petty Cash/Other)
  const materialsConsumed = round2(input.actualCosts.materialsConsumedCost);
  const laborPayroll = round2(input.actualCosts.laborPayrollCost);
  const subcontractCertifiedGross = round2(input.actualCosts.subcontractCertifiedGross);
  const equipmentUtilizationAndMaint = round2(input.actualCosts.equipmentCost);
  const pettyCashAndDirectExpenses = round2(
    input.actualCosts.pettyCashLiquidatedCost + input.actualCosts.otherDirectExpenses
  );
  const totalRecognizedActualCost = round2(
    materialsConsumed +
      laborPayroll +
      subcontractCertifiedGross +
      equipmentUtilizationAndMaint +
      pettyCashAndDirectExpenses
  );

  const openPoCommitment = round2(Math.max(0, input.openPoCommitment));
  const openSubcontractCommitment = round2(Math.max(0, input.openSubcontractCommitment));
  const totalOpenCommitments = round2(openPoCommitment + openSubcontractCommitment);
  const totalCommittedAndActual = round2(totalRecognizedActualCost + totalOpenCommitments);

  // Reconciled Full-Cost Forecast Baseline (Static Target + Reconciled VO Direct Cost Delta when NOT explicitly offset by savings/contingency!)
  const reconciledTargetTotalCost =
    staticFullCostTarget !== null
      ? variationOrderBridge && !input.voCostsAlreadyBakedInTarget
        ? variationOrderBridge.revisedCostForecast
        : staticFullCostTarget
      : null;

  // EAC = Actual + Open Commitments + Uncommitted ETC (strictly >= Reconciled Full-Cost Forecast!)
  const uncommittedEtc =
    reconciledTargetTotalCost !== null
      ? round2(Math.max(0, reconciledTargetTotalCost - totalCommittedAndActual))
      : null;
  const estimateAtCompletionEac =
    reconciledTargetTotalCost !== null
      ? round2(totalCommittedAndActual + (uncommittedEtc ?? 0))
      : null;

  // Static baseline metrics (preserved for transparent comparison against reconciled post-VO forecast!)
  const staticBaselineProfit =
    staticFullCostTarget !== null ? round2(revisedContractExVat - staticFullCostTarget) : null;
  const staticBaselineMarginPct =
    staticBaselineProfit !== null && revisedContractExVat > 0
      ? round2((staticBaselineProfit / revisedContractExVat) * 100)
      : null;

  const targetProfit =
    reconciledTargetTotalCost !== null ? round2(revisedContractExVat - reconciledTargetTotalCost) : null;
  const targetMarginPct =
    targetProfit !== null && revisedContractExVat > 0
      ? round2((targetProfit / revisedContractExVat) * 100)
      : null;
  const targetMarkupPct =
    targetProfit !== null && reconciledTargetTotalCost !== null && reconciledTargetTotalCost > 0
      ? round2((targetProfit / reconciledTargetTotalCost) * 100)
      : null;

  const forecastProfit =
    estimateAtCompletionEac !== null ? round2(revisedContractExVat - estimateAtCompletionEac) : null;
  const forecastMarginPct =
    forecastProfit !== null && revisedContractExVat > 0
      ? round2((forecastProfit / revisedContractExVat) * 100)
      : null;
  const forecastMarkupPct =
    forecastProfit !== null && estimateAtCompletionEac !== null && estimateAtCompletionEac > 0
      ? round2((forecastProfit / estimateAtCompletionEac) * 100)
      : null;
  const forecastCostRatioPct =
    estimateAtCompletionEac !== null && revisedContractExVat > 0
      ? round2((estimateAtCompletionEac / revisedContractExVat) * 100)
      : null;

  const maxAllowableTotalCost = round2(revisedContractExVat * (policy.maxTotalCostRatioPct / 100));
  const minRequiredTargetProfit = round2(revisedContractExVat * (policy.minTargetMarginPct / 100));
  const profitShortfall =
    forecastProfit !== null ? round2(Math.max(0, minRequiredTargetProfit - forecastProfit)) : null;
  const requiredCostRecovery = profitShortfall;
  const meetsMarginPolicy =
    forecastMarginPct !== null ? forecastMarginPct >= policy.minTargetMarginPct - 0.0001 : null;
  const availableContingency =
    reconciledTargetTotalCost !== null
      ? round2(Math.max(0, revisedContractExVat * (policy.contingencyPctRef / 100) - (variationOrderBridge?.approvedContingencyUsed || 0)))
      : null;
  const remainingSpendingCapacity =
    reconciledTargetTotalCost !== null ? round2(reconciledTargetTotalCost - totalCommittedAndActual) : null;

  const earnedRevCalc = computeNetContractRevenue(input.earnedAccomplishmentGross, taxMode, vatRatePct);
  const earnedRevenueGross = earnedRevCalc.grossAmount;
  const earnedRevenueExVat = earnedRevCalc.netRevenue;
  const realizedEarnedProfit = round2(earnedRevenueExVat - totalRecognizedActualCost);
  const realizedEarnedMarginPct =
    earnedRevenueExVat > 0 ? round2((realizedEarnedProfit / earnedRevenueExVat) * 100) : 0;
  const projectCompletionPct =
    revisedContractGross > 0 ? round2((earnedRevenueGross / revisedContractGross) * 100) : 0;

  const executionVarianceVsTarget =
    reconciledTargetTotalCost !== null ? round2(reconciledTargetTotalCost - totalRecognizedActualCost) : null;
  const budgetRemainingVsTarget = remainingSpendingCapacity;
  const isProjectedOverrun = budgetRemainingVsTarget !== null && budgetRemainingVsTarget < -0.01;

  // Completeness Classification
  let completenessStatus: CostingCompletenessStatus = 'COMPLETE';
  if (restrictedByRole) {
    completenessStatus = 'PROVISIONAL_ROLE_RESTRICTED';
  } else if (!hasContractorTarget || revisedContractExVat <= 0) {
    completenessStatus = 'PROVISIONAL_MISSING_TARGET_BUDGET';
  } else if (
    input.canonicalMaterialCount === 0 ||
    input.procurementBenchmarkCount === 0 ||
    (input.missingRequiredCostCategories && input.missingRequiredCostCategories.length > 0)
  ) {
    completenessStatus = 'INCOMPLETE_COSTING';
  }

  const healthTier = evaluateProfitabilityHealthTier(forecastMarginPct, policy, completenessStatus);

  const exceptions = evaluateFinancialIntegrityExceptions({
    originalContractGross,
    revisedContractGross,
    revisedContractExVat,
    vatRatePct,
    approvedVoNetGross,
    masterMaterialsOriginal: input.masterMaterialsOriginalTarget,
    masterMaterialsRevised: input.masterMaterialsRevisedTarget,
    masterMaterialsVoNet: round2(input.masterMaterialsRevisedTarget - input.masterMaterialsOriginalTarget),
    canonicalMaterialCount: input.canonicalMaterialCount,
    materialBearingWbsCount: input.materialBearingWbsCount,
    procurementBenchmarkCount: input.procurementBenchmarkCount,
    hasActiveProcurement: totalCommittedAndActual > 0,
    contractorTargetDirectCost: input.contractorTargetDirectCost,
    contractorTargetTotalCost: staticFullCostTarget,
    contractorTargetRestrictedByRole: restrictedByRole,
    agencyDirectEstimateTotal: input.agencyDirectEstimateTotal,
    suspectedWorkActivityNamesInMml: input.suspectedWorkActivityNamesInMml,
    duplicateExpenseCandidatesDetected: input.actualCosts.duplicateExpenseCandidatesDetected,
    forecastEac: estimateAtCompletionEac,
    forecastProfit,
    forecastMarginPct,
    policy,
    hasUnreconciledVoZeroEacDelta: Boolean(variationOrderBridge?.hasUnreconciledZeroEacDelta),
    negativeRemainingBudgetAmount: isProjectedOverrun ? budgetRemainingVsTarget ?? 0 : 0,
    missingRequiredCostCategories: input.missingRequiredCostCategories,
    excessivePurchasePriceVariances: input.excessivePurchasePriceVariances,
    allowApprovedLossContract: input.allowApprovedLossContract,
    uboqGovernanceEnabled: input.uboqGovernanceEnabled,
  });

  const uncollectedBilling = round2(Math.max(0, input.totalBilledNetReceivable - input.totalCollectedCash));
  const cashSurplus = round2(input.totalCollectedCash - totalRecognizedActualCost);
  const materialsShareOfNetRevenuePct =
    revisedContractExVat > 0 ? round2((input.masterMaterialsRevisedTarget / revisedContractExVat) * 100) : 0;

  // Strictly suppress scenarios for role-restricted (non-executive) users!
  const visibleScenarios = restrictedByRole ? [] : (input.scenarios || []);

  return {
    taxBasisLabel: revCalc.label,
    taxMode,
    vatRatePct,
    completenessStatus,
    healthTier,
    policy,
    policyMetrics: {
      maxAllowableTotalCost,
      minRequiredTargetProfit,
      forecastMarginPct,
      forecastMarkupPct,
      targetMarginPct,
      targetMarkupPct,
      forecastCostRatioPct,
      profitShortfall,
      requiredCostRecovery,
      meetsMarginPolicy,
      availableContingency,
      remainingSpendingCapacity,
    },
    originalContractGross,
    approvedVoNetGross,
    revisedContractGross,
    originalContractExVat,
    revisedContractExVat,
    outputVatAmount,
    agencyDirectEstimate: {
      materials: round2(input.agencyMaterialsCost),
      labor: round2(input.agencyLaborCost),
      equipment: round2(input.agencyEquipmentCost),
      total: round2(input.agencyDirectEstimateTotal),
      indirectOcmAndProfitExVat: agencyIndirectOcmAndProfitExVat,
      available: hasAgencyEstimate,
    },
    contractorTargetBudget: {
      directCost: round2(input.contractorTargetDirectCost),
      indirectAndOverhead: contractorIndirectAndOverhead,
      fullCostTarget: staticFullCostTarget,
      available: hasContractorTarget,
      restrictedByRole,
    },
    variationOrderBridge: restrictedByRole ? null : variationOrderBridge,
    scenarios: visibleScenarios,
    materialsLayer: {
      originalAgency: round2(input.masterMaterialsOriginalAgency),
      revisedAgency: round2(input.masterMaterialsRevisedAgency),
      originalTarget: round2(input.masterMaterialsOriginalTarget),
      revisedTarget: round2(input.masterMaterialsRevisedTarget),
      procurementBenchmarkTotal: round2(input.procurementBenchmarkTotal),
      procurementBenchmarkCount: input.procurementBenchmarkCount,
      canonicalMaterialCount: input.canonicalMaterialCount,
      materialsShareOfNetRevenuePct,
    },
    actualCosts: {
      materialsConsumed,
      laborPayroll,
      subcontractCertifiedGross,
      equipmentUtilizationAndMaint,
      pettyCashAndDirectExpenses,
      totalRecognizedActualCost,
      materialsDeliveredGross: round2(input.actualCosts.materialsDeliveredGross),
      warehouseInventoryAsset: round2(input.actualCosts.warehouseInventoryAsset),
    },
    openPoCommitment,
    openSubcontractCommitment,
    totalOpenCommitments,
    totalCommittedAndActual,
    uncommittedEtc,
    estimateAtCompletionEac,
    staticBaselineEac: staticFullCostTarget,
    targetProfit,
    targetMarginPct,
    targetMarkupPct,
    forecastProfit,
    forecastMarginPct,
    forecastMarkupPct,
    staticBaselineProfit,
    staticBaselineMarginPct,
    earnedRevenueGross,
    earnedRevenueExVat,
    realizedEarnedProfit,
    realizedEarnedMarginPct,
    projectCompletionPct,
    executionVarianceVsTarget,
    budgetRemainingVsTarget,
    isProjectedOverrun,
    balanceSheetDisclosures: {
      warehouseInventoryAsset: round2(input.actualCosts.warehouseInventoryAsset),
      clientRetentionReceivable: round2(input.clientRetentionReceivable),
      clientWithholdingTaxCredit: round2(input.clientWithholdingTaxCredit),
      subcontractRetentionPayable: round2(input.actualCosts.subcontractRetentionPayable),
    },
    cashFlow: {
      totalBilled: round2(input.totalBilledNetReceivable),
      totalBilledGross: round2(input.totalBilledGross),
      totalCollected: round2(input.totalCollectedCash),
      uncollectedBilling,
      totalPayables: totalOpenCommitments,
      cashSurplus,
    },
    contractRevenue: revisedContractExVat,
    targetExecutionCost: reconciledTargetTotalCost ?? 0,
    actualCostIncurred: totalRecognizedActualCost,
    committedCost: totalOpenCommitments,
    totalExecutionCost: totalCommittedAndActual,
    realizedProfit: realizedEarnedProfit,
    realizedProfitMargin: realizedEarnedMarginPct,
    targetProfitMargin: targetMarginPct ?? 0,
    veSavings: budgetRemainingVsTarget ?? 0,
    isOverrun: isProjectedOverrun,
    exceptions,
  };
}

/**
 * Shared Universal Variation Order Cost Bridge Line Builder (Section 7):
 * Reconstructs Materials, Labor, Equipment, Subcontract & Indirect deltas for every approved VO line
 * from explicit VO cost fields OR decomposed PRR v1->v2 allocations + Agency DUPA baseline ratios.
 * Strictly zero-hardcoding; works identically across any project & across all 18 UI/API screens.
 */
export function buildVariationOrderBridgeItems(params: {
  approvedVariationOrders: Array<{
    voNumber: string;
    items?: Array<{
      voItemNumber?: string | null;
      itemClassification?: string | null;
      description?: string | null;
      originalQuantity?: number | null;
      revisedQuantity?: number | null;
      netAmount?: number | null;
      originalBoqItemId?: string | null;
      materialCost?: number | null;
      laborCost?: number | null;
      equipmentCost?: number | null;
      subcontractCost?: number | null;
      overhead?: number | null;
    }>;
  }>;
  awardedItems: Array<{ id: string; itemCode?: string | null; quantity?: number | null }>;
  agencyBaselines: Array<{
    estimateMaterialCost?: number | null;
    estimateLaborCost?: number | null;
    estimateEquipmentCost?: number | null;
    phaseLine?: { itemCode?: string | null; awardedBoqItemId?: string | null } | null;
  }>;
  canonicalAccounts: Array<{
    activeApprovedPrId?: string | null;
    targetResourceUnitCost?: number | null;
    prrVersions?: Array<{
      id: string;
      versionNumber: number;
      status: string;
      requiredQty?: number | null;
      benchmarkUnitCost?: number | null;
      workItemAllocations?: Array<{
        allocatedQty?: number | null;
        awardedBoqItemId?: string | null;
        phaseLine?: { itemCode?: string | null; awardedBoqItemId?: string | null } | null;
      }>;
    }>;
  }>;
}): VariationOrderBridgeItemInput[] {
  const { approvedVariationOrders, awardedItems, agencyBaselines, canonicalAccounts } = params;

  const normalizeCode = (raw: string | null | undefined): string => {
    const str = String(raw || '').trim();
    if (!str) return '';
    const idx = str.lastIndexOf(':');
    return (idx >= 0 ? str.slice(idx + 1) : str).trim().toUpperCase();
  };

  const awardedById = new Map(awardedItems.map((a) => [a.id, a]));
  const awardedByCode = new Map(awardedItems.map((a) => [normalizeCode(a.itemCode), a]));

  const adeByAwardedId = new Map<string, (typeof agencyBaselines)[number]>();
  const adeByCode = new Map<string, (typeof agencyBaselines)[number]>();
  for (const b of agencyBaselines) {
    if (b.phaseLine?.awardedBoqItemId) adeByAwardedId.set(b.phaseLine.awardedBoqItemId, b);
    const code = normalizeCode(b.phaseLine?.itemCode);
    if (code) adeByCode.set(code, b);
  }

  // Precompute PRR v1->active material cost delta per WBS code (and per awardedBoqItemId)
  const prrMaterialDeltaByWbs = new Map<string, number>();
  const prrMaterialDeltaByAwardedId = new Map<string, number>();
  const wbsHasPrrAllocation = new Set<string>();
  const awardedHasPrrAllocation = new Set<string>();

  for (const acct of canonicalAccounts) {
    const sorted = [...(acct.prrVersions || [])].sort((a, b) => a.versionNumber - b.versionNumber);
    if (sorted.length < 2) continue;
    const v1 = sorted.find((p) => p.versionNumber === 1) || sorted[0];
    const active =
      sorted.find((p) => p.id === acct.activeApprovedPrId) ||
      [...sorted].reverse().find((p) => p.status === 'APPROVED') ||
      sorted[sorted.length - 1];
    if (!v1 || !active || v1.id === active.id) continue;

    const rate = Number(acct.targetResourceUnitCost || active.benchmarkUnitCost || v1.benchmarkUnitCost || 0);
    const v1ByCode = new Map<string, number>();
    const v2ByCode = new Map<string, number>();
    const v1ByAid = new Map<string, number>();
    const v2ByAid = new Map<string, number>();

    for (const al of v1.workItemAllocations || []) {
      const qty = Number(al.allocatedQty || 0);
      const code = normalizeCode(al.phaseLine?.itemCode);
      const aid = al.awardedBoqItemId || al.phaseLine?.awardedBoqItemId || '';
      if (code) {
        v1ByCode.set(code, (v1ByCode.get(code) || 0) + qty);
        wbsHasPrrAllocation.add(code);
      }
      if (aid) {
        v1ByAid.set(aid, (v1ByAid.get(aid) || 0) + qty);
        awardedHasPrrAllocation.add(aid);
      }
    }
    for (const al of active.workItemAllocations || []) {
      const qty = Number(al.allocatedQty || 0);
      const code = normalizeCode(al.phaseLine?.itemCode);
      const aid = al.awardedBoqItemId || al.phaseLine?.awardedBoqItemId || '';
      if (code) {
        v2ByCode.set(code, (v2ByCode.get(code) || 0) + qty);
        wbsHasPrrAllocation.add(code);
      }
      if (aid) {
        v2ByAid.set(aid, (v2ByAid.get(aid) || 0) + qty);
        awardedHasPrrAllocation.add(aid);
      }
    }

    const allCodes = new Set([...v1ByCode.keys(), ...v2ByCode.keys()]);
    for (const code of allCodes) {
      const deltaCost = round2(((v2ByCode.get(code) || 0) - (v1ByCode.get(code) || 0)) * rate);
      if (Math.abs(deltaCost) > 0.001) {
        prrMaterialDeltaByWbs.set(code, round2((prrMaterialDeltaByWbs.get(code) || 0) + deltaCost));
      }
    }
    const allAids = new Set([...v1ByAid.keys(), ...v2ByAid.keys()]);
    for (const aid of allAids) {
      const deltaCost = round2(((v2ByAid.get(aid) || 0) - (v1ByAid.get(aid) || 0)) * rate);
      if (Math.abs(deltaCost) > 0.001) {
        prrMaterialDeltaByAwardedId.set(aid, round2((prrMaterialDeltaByAwardedId.get(aid) || 0) + deltaCost));
      }
    }
  }

  const lines: VariationOrderBridgeItemInput[] = [];
  for (const vo of approvedVariationOrders) {
    for (const it of vo.items || []) {
      const awarded =
        (it.originalBoqItemId ? awardedById.get(it.originalBoqItemId) : undefined) ||
        awardedByCode.get(normalizeCode(it.voItemNumber));
      const wbsCode = normalizeCode(awarded?.itemCode || it.voItemNumber) || 'UNMAPPED';
      const ade =
        (it.originalBoqItemId ? adeByAwardedId.get(it.originalBoqItemId) : undefined) ||
        (awarded ? adeByAwardedId.get(awarded.id) : undefined) ||
        adeByCode.get(wbsCode);

      const origQty = Number(it.originalQuantity ?? awarded?.quantity ?? 0);
      const revQty =
        it.revisedQuantity !== null && it.revisedQuantity !== undefined && Number.isFinite(Number(it.revisedQuantity))
          ? Number(it.revisedQuantity)
          : origQty;
      const deltaRatio = origQty > 0 ? (revQty - origQty) / origQty : 0;
      const netRevGross = Number(it.netAmount || 0);
      const sign = String(it.itemClassification || '').toUpperCase() === 'DEDUCTIVE' || netRevGross < 0 ? -1 : 1;

      let materialCostDelta = 0;
      if (Math.abs(Number(it.materialCost || 0)) > 0.001) {
        materialCostDelta = Number(it.materialCost) < 0 ? round2(Number(it.materialCost)) : round2(sign * Math.abs(Number(it.materialCost)));
      } else if (it.originalBoqItemId && awardedHasPrrAllocation.has(it.originalBoqItemId) && prrMaterialDeltaByAwardedId.has(it.originalBoqItemId)) {
        materialCostDelta = round2(prrMaterialDeltaByAwardedId.get(it.originalBoqItemId)!);
      } else if (wbsHasPrrAllocation.has(wbsCode) && prrMaterialDeltaByWbs.has(wbsCode)) {
        materialCostDelta = round2(prrMaterialDeltaByWbs.get(wbsCode)!);
      } else if (ade && Number(ade.estimateMaterialCost || 0) > 0 && deltaRatio !== 0) {
        materialCostDelta = round2(Number(ade.estimateMaterialCost) * deltaRatio);
      }

      let laborCostDelta = 0;
      if (Math.abs(Number(it.laborCost || 0)) > 0.001) {
        laborCostDelta = Number(it.laborCost) < 0 ? round2(Number(it.laborCost)) : round2(sign * Math.abs(Number(it.laborCost)));
      } else if (ade && Number(ade.estimateLaborCost || 0) > 0 && deltaRatio !== 0) {
        laborCostDelta = round2(Number(ade.estimateLaborCost) * deltaRatio);
      }

      let equipmentCostDelta = 0;
      if (Math.abs(Number(it.equipmentCost || 0)) > 0.001) {
        equipmentCostDelta = Number(it.equipmentCost) < 0 ? round2(Number(it.equipmentCost)) : round2(sign * Math.abs(Number(it.equipmentCost)));
      } else if (ade && Number(ade.estimateEquipmentCost || 0) > 0 && deltaRatio !== 0) {
        equipmentCostDelta = round2(Number(ade.estimateEquipmentCost) * deltaRatio);
      }

      const subcontractCostDelta =
        Math.abs(Number(it.subcontractCost || 0)) > 0.001
          ? Number(it.subcontractCost) < 0
            ? round2(Number(it.subcontractCost))
            : round2(sign * Math.abs(Number(it.subcontractCost)))
          : 0;
      const indirectCostDelta =
        Math.abs(Number(it.overhead || 0)) > 0.001
          ? Number(it.overhead) < 0
            ? round2(Number(it.overhead))
            : round2(sign * Math.abs(Number(it.overhead)))
          : 0;

      const rawClass = String(it.itemClassification || '').toUpperCase();
      const classification: 'ADDITIVE' | 'DEDUCTIVE' | 'MIXED' =
        rawClass === 'DEDUCTIVE' ? 'DEDUCTIVE' : rawClass === 'MIXED' ? 'MIXED' : 'ADDITIVE';

      lines.push({
        voNumber: vo.voNumber,
        wbsCode,
        description: String(it.description || wbsCode),
        classification,
        originalWorkQty: origQty,
        revisedWorkQty: revQty,
        netRevenueGross: netRevGross,
        materialCostDelta,
        laborCostDelta,
        equipmentCostDelta,
        subcontractCostDelta,
        indirectCostDelta,
      });
    }
  }
  return lines;
}
