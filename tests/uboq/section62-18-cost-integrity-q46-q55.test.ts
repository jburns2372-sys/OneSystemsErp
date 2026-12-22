import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDecomposedMasterMaterials,
  computeCanonicalProjectProfitability,
  evaluateFinancialIntegrityExceptions,
  isNonMaterialWorkActivityLabel,
  stripVat,
} from '../../src/lib/uboq/cost-integrity-engine';

test('stripVat strictly removes output VAT from gross selling values', () => {
  assert.equal(stripVat(11760000, 12), 10500000);
  assert.equal(stripVat(17080000, 12), 15250000);
  assert.equal(stripVat(1000000, 0), 1000000);
});

test('isNonMaterialWorkActivityLabel detects construction work scopes masquerading as materials', () => {
  assert.equal(isNonMaterialWorkActivityLabel('Drainage installation'), true);
  assert.equal(isNonMaterialWorkActivityLabel('Trench excavation'), true);
  assert.equal(isNonMaterialWorkActivityLabel('Road reinstatement / paving'), true);
  assert.equal(isNonMaterialWorkActivityLabel('Manholes / structures'), true);
  assert.equal(isNonMaterialWorkActivityLabel('Portland Cement Type I (4 x 40 kg pack)'), false);
  assert.equal(isNonMaterialWorkActivityLabel('Reinforced Concrete Drainage Pipe 600mm'), false);
});

test('TRN-B decomposed Master Materials separates physical materials from PHP 17.08M selling value', () => {
  const summary = buildDecomposedMasterMaterials({
    originalContractGross: 16800000,
    approvedVoAdditiveGross: 840000,
    approvedVoDeductiveGross: 560000,
    vatRatePct: 12,
    uboqGovernanceEnabled: true,
    materialBearingWbsCount: 2,
    procurementBenchmarkCount: 2,
    voReferenceLabel: 'VO-B001',
    canonicalResources: [
      {
        id: 'res-cem',
        consolidatedBoqItemId: 'cgrp-b03',
        resourceCode: 'CEM-001',
        resourceDescription: 'Portland Cement Type I (4 x 40 kg pack)',
        resourceSpec: '4 x 40 kg pack',
        resourceClass: 'MATERIAL',
        fulfillmentChannel: 'SUPPLIER_PO',
        resourceUomNormalized: 'pack',
        activeApprovedPrId: 'prr-v2',
        activeApprovedQty: 590,
        openMrReservedQty: 0,
        openCommittedPoQty: 0,
        deliveredReceivedQty: 200,
        consumedIssuedQty: 130,
        damagedReturnedQty: 0,
        availablePhysicalStockQty: 70,
        remainingProcurementQty: 390,
        isOvercommittedByRevision: false,
        targetResourceUnitCost: 800,
        prrVersions: [
          {
            id: 'prr-v1',
            versionNumber: 1,
            status: 'SUPERSEDED',
            requiredQty: 450,
            benchmarkUnitCost: 760,
            procurementBudget: 342000,
            workItemAllocations: [
              { allocatedQty: 100, phaseLine: { itemCode: 'B03' } },
              { allocatedQty: 350, phaseLine: { itemCode: 'B06' } },
            ],
          },
          {
            id: 'prr-v2',
            versionNumber: 2,
            status: 'APPROVED',
            requiredQty: 590,
            benchmarkUnitCost: 760,
            procurementBudget: 448400,
            workItemAllocations: [
              { allocatedQty: 90, phaseLine: { itemCode: 'B03' } },
              { allocatedQty: 500, phaseLine: { itemCode: 'B06' } },
            ],
          },
        ],
      },
      {
        id: 'res-drn',
        consolidatedBoqItemId: 'cgrp-b03',
        resourceCode: 'B-DRN',
        resourceDescription: 'Reinforced Concrete Drainage Pipe 600mm',
        resourceSpec: 'Class IV RCPC 600mm dia (incl. 2% allowance)',
        resourceClass: 'MATERIAL',
        fulfillmentChannel: 'SUPPLIER_PO',
        resourceUomNormalized: 'm',
        activeApprovedPrId: 'prr-drn-v2',
        activeApprovedQty: 918,
        openMrReservedQty: 0,
        openCommittedPoQty: 0,
        deliveredReceivedQty: 0,
        consumedIssuedQty: 0,
        damagedReturnedQty: 0,
        availablePhysicalStockQty: 0,
        remainingProcurementQty: 918,
        isOvercommittedByRevision: false,
        targetResourceUnitCost: 2550,
        prrVersions: [
          {
            id: 'prr-drn-v1',
            versionNumber: 1,
            status: 'SUPERSEDED',
            requiredQty: 1020,
            benchmarkUnitCost: 2500,
            procurementBudget: 2550000,
            workItemAllocations: [{ allocatedQty: 1020, phaseLine: { itemCode: 'B03' } }],
          },
          {
            id: 'prr-drn-v2',
            versionNumber: 2,
            status: 'APPROVED',
            requiredQty: 918,
            benchmarkUnitCost: 2500,
            procurementBudget: 2295000,
            workItemAllocations: [{ allocatedQty: 918, phaseLine: { itemCode: 'B03' } }],
          },
        ],
      },
    ],
  });

  assert.equal(summary.completenessStatus, 'COMPLETE');
  assert.equal(summary.revisedContractGross, 17080000);
  assert.equal(summary.revisedContractExVat, 15250000);
  assert.equal(summary.originalMaterialsBudgetAgency, 2892000);
  assert.equal(summary.revisedMaterialsBudgetAgency, 2743400);
  assert.equal(summary.originalMaterialsBudgetTarget, 2961000);
  assert.equal(summary.voAdditiveMaterialsTarget, 112000);
  assert.equal(summary.voDeductiveMaterialsTarget, 260100);
  assert.equal(summary.revisedMaterialsBudgetTarget, 2812900);
  assert.equal(summary.totalConsumedCostAmount, 104000);
  assert.equal(summary.totalInventoryAssetAmount, 56000);
  assert.equal(summary.exceptions.length, 0);
});

test('Canonical Profitability Center reconciles TRN-A and TRN-B exact V1.1 MasterOracle targets (VAT-Excl)', () => {
  const trnA = computeCanonicalProjectProfitability({
    projectId: '080a0f20-8f96-59e1-82c1-be0c65a91933',
    uboqGovernanceEnabled: true,
    vatRatePct: 12,
    originalContractGross: 11200000,
    approvedVoAdditiveGross: 560000,
    approvedVoDeductiveGross: 0,
    earnedAccomplishmentGross: 2520000,
    agencyMaterialsCost: 4968500,
    agencyLaborCost: 1790000,
    agencyEquipmentCost: 875000,
    agencyDirectEstimateTotal: 7633500,
    agencyBaselineRowCount: 8,
    contractorTargetDirectCost: 7633500,
    contractorTargetTotalCost: 8650000,
    contractorTargetRowCount: 8,
    masterMaterialsOriginalAgency: 4968500,
    masterMaterialsRevisedAgency: 5328500,
    masterMaterialsOriginalTarget: 5070300,
    masterMaterialsRevisedTarget: 5434300,
    canonicalMaterialCount: 17,
    materialBearingWbsCount: 7,
    procurementBenchmarkCount: 17,
    procurementBenchmarkTotal: 5070300,
    actualCosts: {
      materialsConsumedCost: 40000,
      materialsDeliveredGross: 100000,
      warehouseInventoryAsset: 60000,
      laborPayrollCost: 8000,
      subcontractCertifiedGross: 80000,
      subcontractRetentionPayable: 4000,
      equipmentCost: 15000,
      pettyCashLiquidatedCost: 1200,
      otherDirectExpenses: 0,
    },
    openPoCommitment: 0,
    openSubcontractCommitment: 120000,
    totalBilledGross: 2520000,
    totalBilledNetReceivable: 2217600,
    totalCollectedCash: 1500000,
    clientRetentionReceivable: 252000,
    clientWithholdingTaxCredit: 50400,
  });

  assert.equal(trnA.completenessStatus, 'COMPLETE');
  assert.equal(trnA.revisedContractExVat, 10500000);
  assert.equal(trnA.outputVatAmount, 1260000);
  assert.equal(trnA.actualCosts.totalRecognizedActualCost, 144200);
  assert.equal(trnA.balanceSheetDisclosures.warehouseInventoryAsset, 60000);
  assert.equal(trnA.estimateAtCompletionEac, 8650000);
  assert.equal(trnA.forecastProfit, 1850000);
  assert.equal(trnA.forecastMarginPct, 17.62);
  assert.equal(trnA.exceptions.filter((e) => e.severity === 'CRITICAL').length, 0);
  assert.ok(trnA.exceptions.some((e) => e.code === 'TOTAL_COST_EXCEEDS_POLICY_THRESHOLD'));

  const trnB = computeCanonicalProjectProfitability({
    projectId: 'c25e07ac-2f5f-5073-937e-428fb95ef72e',
    uboqGovernanceEnabled: true,
    vatRatePct: 12,
    originalContractGross: 16800000,
    approvedVoAdditiveGross: 840000,
    approvedVoDeductiveGross: 560000,
    earnedAccomplishmentGross: 3920000,
    agencyMaterialsCost: 6653750,
    agencyLaborCost: 2270000,
    agencyEquipmentCost: 2530000,
    agencyDirectEstimateTotal: 11453750,
    agencyBaselineRowCount: 6,
    contractorTargetDirectCost: 11453750,
    contractorTargetTotalCost: 13000000,
    contractorTargetRowCount: 6,
    masterMaterialsOriginalAgency: 6653750,
    masterMaterialsRevisedAgency: 6711150,
    masterMaterialsOriginalTarget: 6801200,
    masterMaterialsRevisedTarget: 6864300,
    canonicalMaterialCount: 11,
    materialBearingWbsCount: 5,
    procurementBenchmarkCount: 11,
    procurementBenchmarkTotal: 6801200,
    actualCosts: {
      materialsConsumedCost: 104000,
      materialsDeliveredGross: 160000,
      warehouseInventoryAsset: 56000,
      laborPayrollCost: 11200,
      subcontractCertifiedGross: 150000,
      subcontractRetentionPayable: 15000,
      equipmentCost: 35000,
      pettyCashLiquidatedCost: 2500,
      otherDirectExpenses: 0,
    },
    openPoCommitment: 0,
    openSubcontractCommitment: 300000,
    totalBilledGross: 3920000,
    totalBilledNetReceivable: 3449600,
    totalCollectedCash: 2000000,
    clientRetentionReceivable: 392000,
    clientWithholdingTaxCredit: 78400,
  });

  assert.equal(trnB.completenessStatus, 'COMPLETE');
  assert.equal(trnB.revisedContractExVat, 15250000);
  assert.equal(trnB.outputVatAmount, 1830000);
  assert.equal(trnB.actualCosts.totalRecognizedActualCost, 302700);
  assert.equal(trnB.estimateAtCompletionEac, 13000000);
  assert.equal(trnB.forecastProfit, 2250000);
  assert.equal(trnB.forecastMarginPct, 14.75);
  assert.equal(trnB.exceptions.filter((e) => e.severity === 'CRITICAL').length, 0);
  assert.ok(trnB.exceptions.some((e) => e.code === 'TOTAL_COST_EXCEEDS_POLICY_THRESHOLD'));
});

test('evaluateFinancialIntegrityExceptions flags all critical anomalies (Q46-Q55)', () => {
  const ex = evaluateFinancialIntegrityExceptions({
    originalContractGross: 16800000,
    revisedContractGross: 17080000,
    revisedContractExVat: 15250000,
    vatRatePct: 12,
    approvedVoNetGross: 280000,
    masterMaterialsOriginal: 16800000,
    masterMaterialsRevised: 17080000,
    masterMaterialsVoNet: 280000,
    canonicalMaterialCount: 1,
    materialBearingWbsCount: 5,
    coveredMaterialWbsCount: 2,
    procurementBenchmarkCount: 0,
    hasActiveProcurement: true,
    contractorTargetTotalCost: 0,
    suspectedWorkActivityNamesInMml: ['Drainage installation', 'Trench excavation'],
    duplicateExpenseCandidatesDetected: 1,
    forecastProfit: -250000,
    usedGrossContractAgainstExVatCost: true,
    declaredCompleteWithoutTargetCost: true,
    targetCostEqualsMaterialsOnly: true,
  });

  const codes = new Set(ex.map((e) => e.code));
  for (const required of [
    'MML_EQUALS_CONTRACT_SELLING_PRICE',
    'INCOMPLETE_RESOURCE_DECOMPOSITION',
    'SELLING_PRICE_USED_AS_PURCHASE_COST',
    'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY',
    'MISSING_PROCUREMENT_BENCHMARK',
    'MISSING_CONTRACTOR_TARGET_COST',
    'DUPLICATE_COST_RECOGNITION',
    'UNEXPLAINED_NEGATIVE_MARGIN_REVIEW',
    'INCONSISTENT_VO_COST_TREATMENT',
    'INCONSISTENT_VAT_BASIS',
    'UNSUPPORTED_COMPLETE_PROFITABILITY',
  ]) {
    assert.ok(codes.has(required as any), `Expected exception code ${required}`);
  }
});
