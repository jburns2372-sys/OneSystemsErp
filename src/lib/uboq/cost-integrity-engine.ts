/**
 * OneSystemsERP Canonical Cost-Layer Separation, Master Materials List,
 * Profitability Reconciliation & Automated Financial Exception Engine
 *
 * Enforces strict separation between:
 *  Layer A: Awarded Contract BOQ (Client Selling Price — Gross & VAT-Exclusive)
 *  Layer B: Agency Direct Estimate & DUPA (Material / Labor / Equipment Reference)
 *  Layer C: Contractor Direct & Full-Cost Target Budget (Internal Execution Baseline)
 *  Layer D: Master Materials List (Decomposed Physical Materials ONLY)
 *  Layer E: Procurement Benchmark (Contractor Target Procurement Prices & Budgets)
 *  Layer F: Actual Cost Ledger (Consumption-Based Materials, Payroll, Subcontract, Equipment, Petty Cash)
 *  Layer G: Profitability Center (VAT-Consistent EAC, Forecast Margin, Earned Margin & Exceptions)
 */

export type CostingCompletenessStatus =
  | 'COMPLETE'
  | 'PARTIAL_DECOMPOSITION'
  | 'PROVISIONAL_MISSING_TARGET_BUDGET'
  | 'PROVISIONAL_ROLE_RESTRICTED'
  | 'INCOMPLETE_COSTING';

export type FinancialExceptionSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export type FinancialExceptionCode =
  | 'MML_EQUALS_CONTRACT_SELLING_PRICE'
  | 'MML_EXCEEDS_CONTRACT_VALUE'
  | 'INCOMPLETE_RESOURCE_DECOMPOSITION'
  | 'SELLING_PRICE_USED_AS_PURCHASE_COST'
  | 'MISSING_CONTRACTOR_TARGET_COST'
  | 'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY'
  | 'MISSING_PROCUREMENT_BENCHMARK'
  | 'DUPLICATE_COST_RECOGNITION'
  | 'UNEXPLAINED_NEGATIVE_MARGIN_REVIEW'
  | 'INCONSISTENT_VO_COST_TREATMENT'
  | 'INCONSISTENT_VAT_BASIS'
  | 'UNSUPPORTED_COMPLETE_PROFITABILITY';

export interface FinancialIntegrityException {
  code: FinancialExceptionCode;
  severity: FinancialExceptionSeverity;
  title: string;
  detail: string;
  layer: string;
  expected?: number | string;
  actual?: number | string;
  variancePhp?: number;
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
  availableStockQty: number;
  remainingProcurementQty: number;
  committedAmount: number;
  actualPurchasedAmount: number;
  consumedCostAmount: number;
  inventoryAssetAmount: number;
  availableMaterialsBudget: number;
  varianceSavingsOverrun: number;
  procurementStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'OVERCOMMITTED' | 'COMPLETED';
  hasVoImpact: boolean;
  voReference: string | null;
}

export interface MasterMaterialsSummary {
  isUboqDecomposed: boolean;
  completenessStatus: CostingCompletenessStatus;
  materialCount: number;
  hasAnyVoImpact: boolean;
  // Layer A (displayed strictly as reference — NEVER conflated with materials!)
  originalContractGross: number;
  voNetContractGross: number;
  revisedContractGross: number;
  revisedContractExVat: number;
  vatRatePct: number;
  // Layer D — Agency Direct Estimate Material Basis
  originalMaterialsBudgetAgency: number;
  voAdditiveMaterialsAgency: number;
  voDeductiveMaterialsAgency: number;
  revisedMaterialsBudgetAgency: number;
  // Layer D/E — Contractor Target Procurement Benchmark Basis
  originalMaterialsBudgetTarget: number;
  voAdditiveMaterialsTarget: number;
  voDeductiveMaterialsTarget: number;
  revisedMaterialsBudgetTarget: number;
  rateVarianceVsAgency: number;
  // Execution & Financial Control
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
  originalContractGross: number;
  approvedVoAdditiveGross: number;
  approvedVoDeductiveGross: number;
  earnedAccomplishmentGross: number;
  // Layer B
  agencyMaterialsCost: number;
  agencyLaborCost: number;
  agencyEquipmentCost: number;
  agencyDirectEstimateTotal: number;
  agencyBaselineRowCount: number;
  // Layer C
  contractorTargetDirectCost: number;
  contractorTargetTotalCost: number;
  contractorTargetRowCount: number;
  contractorTargetRestrictedByRole?: boolean;
  // Layer D & E
  masterMaterialsOriginalAgency: number;
  masterMaterialsRevisedAgency: number;
  masterMaterialsOriginalTarget: number;
  masterMaterialsRevisedTarget: number;
  canonicalMaterialCount: number;
  materialBearingWbsCount: number;
  procurementBenchmarkCount: number;
  procurementBenchmarkTotal: number;
  // Layer F
  actualCosts: ActualCostBreakdownInput;
  openPoCommitment: number;
  openSubcontractCommitment: number;
  // Cashflow & Balance Sheet
  totalBilledGross: number;
  totalBilledNetReceivable: number;
  totalCollectedCash: number;
  clientRetentionReceivable: number;
  clientWithholdingTaxCredit: number;
  // Optional validation inputs
  suspectedWorkActivityNamesInMml?: string[];
  allowApprovedLossContract?: boolean;
}

export interface ProjectProfitabilityResult {
  taxBasisLabel: string;
  vatRatePct: number;
  completenessStatus: CostingCompletenessStatus;
  // Layer A — Client Selling Price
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
  // Layer C — Contractor Full-Cost Target Budget
  contractorTargetBudget: {
    directCost: number;
    indirectAndOverhead: number;
    fullCostTarget: number | null;
    available: boolean;
    restrictedByRole: boolean;
  };
  // Layer D & E — Master Materials & Procurement Benchmark
  materialsLayer: {
    originalAgency: number;
    revisedAgency: number;
    originalTarget: number;
    revisedTarget: number;
    procurementBenchmarkTotal: number;
    procurementBenchmarkCount: number;
    canonicalMaterialCount: number;
  };
  // Layer F — Recognized Actual Costs (Ex-Tax, Zero Double-Counting)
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
  // Commitments & EAC
  openPoCommitment: number;
  openSubcontractCommitment: number;
  totalOpenCommitments: number;
  totalCommittedAndActual: number;
  uncommittedEtc: number | null;
  estimateAtCompletionEac: number | null;
  // Layer G — Profitability & Margins (Consistent Ex-VAT Basis)
  targetProfit: number | null;
  targetMarginPct: number | null;
  forecastProfit: number | null;
  forecastMarginPct: number | null;
  earnedRevenueGross: number;
  earnedRevenueExVat: number;
  realizedEarnedProfit: number;
  realizedEarnedMarginPct: number;
  executionVarianceVsTarget: number | null;
  budgetRemainingVsTarget: number | null;
  isProjectedOverrun: boolean;
  // Balance Sheet / Cash Flow (Separate from P&L!)
  balanceSheetDisclosures: {
    warehouseInventoryAsset: number;
    clientRetentionReceivable: number;
    clientWithholdingTaxCredit: number;
    subcontractRetentionPayable: number;
  };
  cashFlow: {
    totalBilled: number;
    totalBilledGross: number;
    totalCollected: number;
    uncollectedBilling: number;
    totalPayables: number;
    cashSurplus: number;
  };
  // Backwards-compatible aliases (strictly VAT-consistent & full-cost target based!)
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
    uboqGovernanceEnabled,
    materialBearingWbsCount,
    procurementBenchmarkCount,
    canonicalResources,
    voReferenceLabel = null,
  } = params;

  const voNetContractGross = round2(approvedVoAdditiveGross - approvedVoDeductiveGross);
  const revisedContractGross = round2(originalContractGross + voNetContractGross);
  const revisedContractExVat = stripVat(revisedContractGross, vatRatePct);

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

    const originalQty = round4(v1Prr ? Number(v1Prr.requiredQty || 0) : Number(acct.activeApprovedQty || 0));
    const revisedQty = round4(activePrr ? Number(activePrr.requiredQty || 0) : Number(acct.activeApprovedQty || 0));
    const netDeltaQty = round4(revisedQty - originalQty);
    const voAdditiveQty = netDeltaQty > 0 ? netDeltaQty : 0;
    const voDeductiveQty = netDeltaQty < 0 ? round4(Math.abs(netDeltaQty)) : 0;

    const agencyUnitCost = round4(
      Number(activePrr?.benchmarkUnitCost ?? v1Prr?.benchmarkUnitCost ?? acct.targetResourceUnitCost ?? 0)
    );
    const contractorTargetUnitCost = round4(
      Number(acct.targetResourceUnitCost || agencyUnitCost || 0)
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
    const poLines = (acct.poLines || []).filter((l) => activePoStatuses.has(String(l.poStatus || '').toUpperCase()));
    if (poLines.length > 0) {
      for (const line of poLines) {
        const undelivered = Math.max(0, Number(line.quantity || 0) - Number(line.deliveredApprovedQty || 0));
        committedAmount += undelivered * Number(line.unitCost || 0);
        actualPurchasedAmount += Number(line.deliveredApprovedQty || 0) * Number(line.unitCost || 0);
      }
      committedAmount = round2(committedAmount);
      actualPurchasedAmount = round2(actualPurchasedAmount);
    } else {
      committedAmount = round2(Number(acct.openCommittedPoQty || 0) * contractorTargetUnitCost);
      actualPurchasedAmount = round2(Number(acct.deliveredReceivedQty || 0) * contractorTargetUnitCost);
    }

    const consumedCostAmount = round2(Number(acct.consumedIssuedQty || 0) * contractorTargetUnitCost);
    const inventoryAssetAmount = round2(Number(acct.availablePhysicalStockQty || 0) * contractorTargetUnitCost);
    const availableMaterialsBudget = round2(revisedBudgetTarget - (actualPurchasedAmount + committedAmount));
    const varianceSavingsOverrun = availableMaterialsBudget;

    // Collect source WBS codes from PRR work-item allocations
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
      category: acct.resourceClass === 'EQUIPMENT_SUPPLY' ? 'Mechanical / Equipment Supply' : 'Construction Material',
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

  // Determine completeness status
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
  contractorTargetTotalCost?: number | null;
  contractorTargetRestrictedByRole?: boolean;
  agencyDirectEstimateTotal?: number;
  suspectedWorkActivityNamesInMml?: string[];
  duplicateExpenseCandidatesDetected?: number;
  forecastProfit?: number | null;
  allowApprovedLossContract?: boolean;
  usedGrossContractAgainstExVatCost?: boolean;
  declaredCompleteWithoutTargetCost?: boolean;
  targetCostEqualsMaterialsOnly?: boolean;
  uboqGovernanceEnabled?: boolean;
}): FinancialIntegrityException[] {
  const out: FinancialIntegrityException[] = [];
  const tol = 0.01;

  // 1. Master Materials List equals total awarded or revised contract selling price
  if (params.revisedContractGross > 0 && params.masterMaterialsRevised > 0) {
    const diffRev = Math.abs(params.masterMaterialsRevised - params.revisedContractGross);
    const diffOrig = params.originalContractGross > 0 ? Math.abs(params.masterMaterialsOriginal - params.originalContractGross) : Infinity;
    if (diffRev <= Math.max(tol, params.revisedContractGross * 0.005) || diffOrig <= Math.max(tol, params.originalContractGross * 0.005)) {
      out.push({
        code: 'MML_EQUALS_CONTRACT_SELLING_PRICE',
        severity: 'CRITICAL',
        title: 'Master Materials Budget Equals Client Contract Selling Price',
        detail: `Master Materials List (${params.masterMaterialsRevised.toLocaleString()}) matches client selling contract (${params.revisedContractGross.toLocaleString()}). Materials must reflect decomposed direct purchase costs only, never full contract selling prices.`,
        layer: 'Layer D — Master Materials List',
        expected: '< Revised Ex-VAT Contract',
        actual: params.masterMaterialsRevised,
        variancePhp: round2(params.masterMaterialsRevised - params.revisedContractExVat),
      });
    }
  }

  // 2. Master Materials List exceeds revised contract selling value
  if (params.revisedContractGross > 0 && params.masterMaterialsRevised > params.revisedContractGross + tol) {
    out.push({
      code: 'MML_EXCEEDS_CONTRACT_VALUE',
      severity: 'CRITICAL',
      title: 'Master Materials Budget Exceeds Revised Contract Value',
      detail: `Master Materials budget (${params.masterMaterialsRevised.toLocaleString()}) exceeds revised contract (${params.revisedContractGross.toLocaleString()}).`,
      layer: 'Layer D — Master Materials List',
      expected: `<= ${params.revisedContractGross}`,
      actual: params.masterMaterialsRevised,
      variancePhp: round2(params.masterMaterialsRevised - params.revisedContractGross),
    });
  }

  // 3. Incomplete resource decomposition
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
      layer: 'Layer D — Master Materials List',
      expected: `${params.materialBearingWbsCount} material-bearing WBS lines decomposed`,
      actual: `${params.canonicalMaterialCount} materials (${params.coveredMaterialWbsCount ?? 0} WBS mapped)`,
    });
  }

  // 4. Selling price used as purchase cost (also flagged when MML equals selling price or non-material work items appear)
  if (
    (params.revisedContractGross > 0 && Math.abs(params.masterMaterialsRevised - params.revisedContractGross) <= Math.max(tol, params.revisedContractGross * 0.005)) ||
    (params.suspectedWorkActivityNamesInMml && params.suspectedWorkActivityNamesInMml.length > 0 && params.masterMaterialsRevised >= params.revisedContractExVat)
  ) {
    out.push({
      code: 'SELLING_PRICE_USED_AS_PURCHASE_COST',
      severity: 'CRITICAL',
      title: 'Client Selling Price Substituted for Material Purchase Cost',
      detail: 'Detected client-facing contract selling amounts being treated as contractor material purchase costs.',
      layer: 'Layer A vs Layer D/E',
      expected: 'Decomposed direct material cost',
      actual: params.masterMaterialsRevised,
    });
  }

  // 5. Non-material work activity classified as inventory / physical material
  if (params.suspectedWorkActivityNamesInMml && params.suspectedWorkActivityNamesInMml.length > 0) {
    out.push({
      code: 'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY',
      severity: 'HIGH',
      title: 'Non-Material Construction Work Activity Classified as Material',
      detail: `Work-activity BOQ lines found inside Master Materials List: ${params.suspectedWorkActivityNamesInMml.join(', ')}.`,
      layer: 'Layer D — Master Materials List',
      expected: 'Physical material resources only',
      actual: params.suspectedWorkActivityNamesInMml.join(', '),
    });
  }

  // 6. Missing Procurement Benchmark
  if (params.procurementBenchmarkCount === 0 && (params.hasActiveProcurement || params.canonicalMaterialCount > 0)) {
    out.push({
      code: 'MISSING_PROCUREMENT_BENCHMARK',
      severity: 'HIGH',
      title: 'Procurement Benchmark Missing for Active Project',
      detail: 'Project has active material requirements or procurement transactions but zero approved ProcurementBenchmarkItem records.',
      layer: 'Layer E — Procurement Benchmark',
      expected: '>= 1 approved benchmark item',
      actual: 0,
    });
  }

  // 7. Missing Contractor Target Cost (when not merely hidden by non-executive RLS)
  if (
    params.contractorTargetTotalCost !== undefined &&
    !params.contractorTargetRestrictedByRole &&
    (params.contractorTargetTotalCost === null || params.contractorTargetTotalCost <= 0)
  ) {
    out.push({
      code: 'MISSING_CONTRACTOR_TARGET_COST',
      severity: 'HIGH',
      title: 'Contractor Full-Cost Target Budget Missing',
      detail: 'No approved UboqContractorTargetBudget is recorded. Profitability forecast is PROVISIONAL until full contractor execution budget is approved.',
      layer: 'Layer C — Contractor Target Budget',
      expected: '> 0 approved full-cost target',
      actual: params.contractorTargetTotalCost ?? 0,
    });
  }

  // 8. Duplicate Cost Recognition
  if (params.duplicateExpenseCandidatesDetected && params.duplicateExpenseCandidatesDetected > 0) {
    out.push({
      code: 'DUPLICATE_COST_RECOGNITION',
      severity: 'CRITICAL',
      title: 'Duplicate Cost Recognition Prevented / Detected',
      detail: `${params.duplicateExpenseCandidatesDetected} mirrored settlement expense(s) overlapped with recognized ProjectCostLedger / Subcontract / Delivery entries.`,
      layer: 'Layer F — Actual Cost Ledger',
      expected: 0,
      actual: params.duplicateExpenseCandidatesDetected,
    });
  }

  // 9. Unexplained Negative Forecast Margin
  if (
    typeof params.forecastProfit === 'number' &&
    params.forecastProfit < -tol &&
    !params.allowApprovedLossContract
  ) {
    out.push({
      code: 'UNEXPLAINED_NEGATIVE_MARGIN_REVIEW',
      severity: 'HIGH',
      title: 'Negative Forecast Project Margin Requires Executive Review',
      detail: `Forecast project profit is negative (PHP ${params.forecastProfit.toLocaleString()}) without an approved loss-contract authorization.`,
      layer: 'Layer G — Profitability Center',
      expected: '>= 0',
      actual: params.forecastProfit,
      variancePhp: params.forecastProfit,
    });
  }

  // 10. Inconsistent VO Cost Treatment (client selling VO copied 1:1 into materials budget)
  if (
    Math.abs(params.approvedVoNetGross) > tol &&
    Math.abs(params.masterMaterialsVoNet) > tol &&
    Math.abs(params.masterMaterialsVoNet - params.approvedVoNetGross) <= tol
  ) {
    out.push({
      code: 'INCONSISTENT_VO_COST_TREATMENT',
      severity: 'CRITICAL',
      title: 'Variation Order Selling Price Copied Directly into Materials Budget',
      detail: `Materials VO delta (${params.masterMaterialsVoNet.toLocaleString()}) equals client VO selling price delta (${params.approvedVoNetGross.toLocaleString()}) instead of decomposed physical resource cost.`,
      layer: 'Layer A vs Layer D (Variation Orders)',
      expected: 'Decomposed material resource cost delta',
      actual: params.masterMaterialsVoNet,
      variancePhp: round2(params.masterMaterialsVoNet - params.approvedVoNetGross),
    });
  }

  // 11. Inconsistent VAT Basis
  if (params.usedGrossContractAgainstExVatCost && params.vatRatePct > 0) {
    out.push({
      code: 'INCONSISTENT_VAT_BASIS',
      severity: 'CRITICAL',
      title: 'Inconsistent VAT Basis in Profitability Calculation',
      detail: `Output VAT (${params.vatRatePct}%) was included in contract revenue while costs are Ex-VAT, inflating reported contractor profit.`,
      layer: 'Layer G — Profitability Center',
      expected: 'VAT-Exclusive Revenue vs Ex-VAT Costs',
      actual: 'VAT-Inclusive Revenue vs Ex-VAT Costs',
    });
  }

  // 12. Profitability Declared Complete Without Full Target Cost Support (or using materials-only as full budget)
  if (params.declaredCompleteWithoutTargetCost || params.targetCostEqualsMaterialsOnly) {
    out.push({
      code: 'UNSUPPORTED_COMPLETE_PROFITABILITY',
      severity: 'CRITICAL',
      title: 'Profitability Cannot Be Declared Complete Without Full Contractor Target Cost',
      detail: params.targetCostEqualsMaterialsOnly
        ? 'Materials-only Procurement Benchmark was mistakenly substituted as total project execution budget (excluding labor, equipment, subcontracting, and indirects).'
        : 'Profitability marked COMPLETE without approved full-cost Contractor Target Budget.',
      layer: 'Layer C vs Layer G',
      expected: 'Full-Cost Contractor Target Budget',
      actual: params.targetCostEqualsMaterialsOnly ? 'Materials-Only Benchmark' : 'Missing Target Budget',
    });
  }

  return out;
}

export function computeCanonicalProjectProfitability(input: ProjectProfitabilityInput): ProjectProfitabilityResult {
  const vatRatePct = Number.isFinite(input.vatRatePct) && input.vatRatePct >= 0 ? input.vatRatePct : 12;
  const originalContractGross = round2(input.originalContractGross);
  const approvedVoNetGross = round2(input.approvedVoAdditiveGross - input.approvedVoDeductiveGross);
  const revisedContractGross = round2(originalContractGross + approvedVoNetGross);
  const originalContractExVat = stripVat(originalContractGross, vatRatePct);
  const revisedContractExVat = stripVat(revisedContractGross, vatRatePct);
  const outputVatAmount = round2(revisedContractGross - revisedContractExVat);

  const hasAgencyEstimate = input.agencyBaselineRowCount > 0 && input.agencyDirectEstimateTotal > 0;
  const agencyIndirectOcmAndProfitExVat = hasAgencyEstimate
    ? round2(Math.max(0, originalContractExVat - input.agencyDirectEstimateTotal))
    : 0;

  const restrictedByRole = Boolean(input.contractorTargetRestrictedByRole);
  const hasContractorTarget = !restrictedByRole && input.contractorTargetRowCount > 0 && input.contractorTargetTotalCost > 0;
  const fullCostTarget = hasContractorTarget ? round2(input.contractorTargetTotalCost) : null;
  const contractorIndirectAndOverhead = hasContractorTarget
    ? round2(Math.max(0, input.contractorTargetTotalCost - input.contractorTargetDirectCost))
    : 0;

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

  // EAC = Actual + Open Commitments + Uncommitted ETC (strictly >= Full-Cost Target when target exists!)
  const uncommittedEtc =
    fullCostTarget !== null ? round2(Math.max(0, fullCostTarget - totalCommittedAndActual)) : null;
  const estimateAtCompletionEac =
    fullCostTarget !== null ? round2(totalCommittedAndActual + (uncommittedEtc ?? 0)) : null;

  const targetProfit = fullCostTarget !== null ? round2(revisedContractExVat - fullCostTarget) : null;
  const targetMarginPct =
    targetProfit !== null && revisedContractExVat > 0
      ? round2((targetProfit / revisedContractExVat) * 100)
      : null;

  const forecastProfit =
    estimateAtCompletionEac !== null ? round2(revisedContractExVat - estimateAtCompletionEac) : null;
  const forecastMarginPct =
    forecastProfit !== null && revisedContractExVat > 0
      ? round2((forecastProfit / revisedContractExVat) * 100)
      : null;

  const earnedRevenueGross = round2(input.earnedAccomplishmentGross);
  const earnedRevenueExVat = stripVat(earnedRevenueGross, vatRatePct);
  const realizedEarnedProfit = round2(earnedRevenueExVat - totalRecognizedActualCost);
  const realizedEarnedMarginPct =
    earnedRevenueExVat > 0 ? round2((realizedEarnedProfit / earnedRevenueExVat) * 100) : 0;

  const executionVarianceVsTarget =
    fullCostTarget !== null ? round2(fullCostTarget - totalRecognizedActualCost) : null;
  const budgetRemainingVsTarget =
    fullCostTarget !== null ? round2(fullCostTarget - totalCommittedAndActual) : null;
  const isProjectedOverrun = budgetRemainingVsTarget !== null && budgetRemainingVsTarget < -0.01;

  // Completeness Classification
  let completenessStatus: CostingCompletenessStatus = 'COMPLETE';
  if (restrictedByRole) {
    completenessStatus = 'PROVISIONAL_ROLE_RESTRICTED';
  } else if (!hasContractorTarget) {
    completenessStatus = 'PROVISIONAL_MISSING_TARGET_BUDGET';
  } else if (input.canonicalMaterialCount === 0 || input.procurementBenchmarkCount === 0) {
    completenessStatus = 'INCOMPLETE_COSTING';
  }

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
    contractorTargetTotalCost: fullCostTarget,
    contractorTargetRestrictedByRole: restrictedByRole,
    agencyDirectEstimateTotal: input.agencyDirectEstimateTotal,
    suspectedWorkActivityNamesInMml: input.suspectedWorkActivityNamesInMml,
    duplicateExpenseCandidatesDetected: input.actualCosts.duplicateExpenseCandidatesDetected,
    forecastProfit,
    allowApprovedLossContract: input.allowApprovedLossContract,
    uboqGovernanceEnabled: input.uboqGovernanceEnabled,
  });

  const uncollectedBilling = round2(Math.max(0, input.totalBilledNetReceivable - input.totalCollectedCash));
  const cashSurplus = round2(input.totalCollectedCash - totalRecognizedActualCost);

  return {
    taxBasisLabel: vatRatePct > 0 ? `VAT-Exclusive (Gross / ${(1 + vatRatePct / 100).toFixed(2)})` : 'Tax-Exempt / Net',
    vatRatePct,
    completenessStatus,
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
      fullCostTarget,
      available: hasContractorTarget,
      restrictedByRole,
    },
    materialsLayer: {
      originalAgency: round2(input.masterMaterialsOriginalAgency),
      revisedAgency: round2(input.masterMaterialsRevisedAgency),
      originalTarget: round2(input.masterMaterialsOriginalTarget),
      revisedTarget: round2(input.masterMaterialsRevisedTarget),
      procurementBenchmarkTotal: round2(input.procurementBenchmarkTotal),
      procurementBenchmarkCount: input.procurementBenchmarkCount,
      canonicalMaterialCount: input.canonicalMaterialCount,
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
    targetProfit,
    targetMarginPct,
    forecastProfit,
    forecastMarginPct,
    earnedRevenueGross,
    earnedRevenueExVat,
    realizedEarnedProfit,
    realizedEarnedMarginPct,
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
    // Backwards-compatible summary fields (strictly VAT-consistent & full-cost target based)
    contractRevenue: revisedContractExVat,
    targetExecutionCost: fullCostTarget ?? 0,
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
