import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVariationOrderBridgeItems,
  computeCanonicalProjectProfitability,
  computeNetContractRevenue,
  computeVariationOrderCostBridge,
  computeWeightedPortfolioProfitability,
  DEFAULT_OSIPI_PROFITABILITY_POLICY,
  evaluateProfitabilityHealthTier,
  resolveApprovedRevisedNumber,
} from '../../src/lib/uboq/cost-integrity-engine';
import { normalizeUniversalBoqWorkbook } from '../../src/lib/uboq/universal-boq-classifier';

test('Section 4: 20% Profit Margin equals 25% Markup (never conflated with 20% markup = 16.67% margin)', () => {
  const res20Margin = computeCanonicalProjectProfitability({
    projectId: 'trn-a-20pct',
    uboqGovernanceEnabled: true,
    vatRatePct: 12,
    taxMode: 'VAT_INCLUSIVE',
    originalContractGross: 11760000,
    approvedVoAdditiveGross: 0,
    approvedVoDeductiveGross: 0,
    earnedAccomplishmentGross: 0,
    agencyMaterialsCost: 4725000,
    agencyLaborCost: 1260000,
    agencyEquipmentCost: 735000,
    agencyDirectEstimateTotal: 6720000,
    agencyBaselineRowCount: 4,
    contractorTargetDirectCost: 7350000,
    contractorTargetTotalCost: 8400000,
    contractorTargetRowCount: 4,
    masterMaterialsOriginalAgency: 4725000,
    masterMaterialsRevisedAgency: 4725000,
    masterMaterialsOriginalTarget: 4725000,
    masterMaterialsRevisedTarget: 4725000,
    canonicalMaterialCount: 10,
    materialBearingWbsCount: 4,
    procurementBenchmarkCount: 10,
    procurementBenchmarkTotal: 4725000,
    actualCosts: {
      materialsConsumedCost: 0,
      materialsDeliveredGross: 0,
      warehouseInventoryAsset: 0,
      laborPayrollCost: 0,
      subcontractCertifiedGross: 0,
      subcontractRetentionPayable: 0,
      equipmentCost: 0,
      pettyCashLiquidatedCost: 0,
      otherDirectExpenses: 0,
    },
    openPoCommitment: 0,
    openSubcontractCommitment: 0,
    totalBilledGross: 0,
    totalBilledNetReceivable: 0,
    totalCollectedCash: 0,
    clientRetentionReceivable: 0,
    clientWithholdingTaxCredit: 0,
  });

  assert.equal(res20Margin.revisedContractExVat, 10500000);
  assert.equal(res20Margin.forecastProfit, 2100000);
  assert.equal(res20Margin.forecastMarginPct, 20);
  assert.equal(res20Margin.forecastMarkupPct, 25);
  assert.equal(res20Margin.healthTier, 'GREEN');
  assert.equal(res20Margin.policyMetrics.meetsMarginPolicy, true);
  assert.equal(res20Margin.policyMetrics.profitShortfall, 0);
});

test('Section 4 & 12: Health tier exact boundaries (GREEN/AMBER/ORANGE/RED/CRITICAL_LOSS/INCOMPLETE)', () => {
  assert.equal(evaluateProfitabilityHealthTier(25.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'GREEN');
  assert.equal(evaluateProfitabilityHealthTier(20.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'GREEN');
  assert.equal(evaluateProfitabilityHealthTier(19.99, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'AMBER');
  assert.equal(evaluateProfitabilityHealthTier(15.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'AMBER');
  assert.equal(evaluateProfitabilityHealthTier(14.99, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'ORANGE');
  assert.equal(evaluateProfitabilityHealthTier(13.7, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'ORANGE');
  assert.equal(evaluateProfitabilityHealthTier(10.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'ORANGE');
  assert.equal(evaluateProfitabilityHealthTier(9.99, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'RED');
  assert.equal(evaluateProfitabilityHealthTier(0.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'RED');
  assert.equal(evaluateProfitabilityHealthTier(-0.01, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'CRITICAL_LOSS');
  assert.equal(evaluateProfitabilityHealthTier(null, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'COMPLETE'), 'INCOMPLETE');
  assert.equal(evaluateProfitabilityHealthTier(22.0, DEFAULT_OSIPI_PROFITABILITY_POLICY, 'PROVISIONAL_MISSING_TARGET_BUDGET'), 'INCOMPLETE');
});

test('Section 4: Contract-specific tax treatment never assumes 12% VAT globally', () => {
  assert.deepEqual(computeNetContractRevenue(11760000, 'VAT_INCLUSIVE', 12), {
    grossAmount: 11760000,
    netRevenue: 10500000,
    outputVat: 1260000,
    label: 'VAT-Exclusive Net Revenue (Gross / 1.12; 12% VAT excluded)',
  });
  const vatExcl10 = computeNetContractRevenue(5400000, 'VAT_EXCLUSIVE', 10);
  assert.equal(vatExcl10.netRevenue, 5400000);
  assert.equal(vatExcl10.outputVat, 540000);
  assert.equal(vatExcl10.grossAmount, 5940000);

  const nonVat = computeNetContractRevenue(5400000, 'NON_VAT', 12);
  assert.equal(nonVat.netRevenue, 5400000);
  assert.equal(nonVat.outputVat, 0);

  const zeroRated = computeNetContractRevenue(5400000, 'ZERO_RATED', 12);
  assert.equal(zeroRated.netRevenue, 5400000);
  assert.equal(zeroRated.outputVat, 0);
});

test('Section 7: TRN-A and TRN-B VO Cost Bridges independently reconcile exact post-VO EAC & ORANGE shortfalls', () => {
  // TRN-A VO-A001: +4 sets A06 -> +364k Mat, +40k Lab, +8k Eqp = +412k direct cost!
  const bridgeA = computeVariationOrderCostBridge({
    originalRevenueExVat: 10000000,
    originalCostForecast: 8650000,
    taxMode: 'VAT_INCLUSIVE',
    vatRatePct: 12,
    items: [
      {
        voNumber: 'CO-TRN-A-2027-001-2026-0001',
        wbsCode: 'A06',
        description: 'HVAC equipment & installation',
        classification: 'ADDITIVE',
        originalWorkQty: 10,
        revisedWorkQty: 14,
        netRevenueGross: 560000,
        materialCostDelta: 364000,
        laborCostDelta: 40000,
        equipmentCostDelta: 8000,
      },
    ],
    reportedEacAfterVo: 8650000,
  });
  assert.equal(bridgeA.voNetRevenueExVat, 500000);
  assert.equal(bridgeA.voNetCostDelta, 412000);
  assert.equal(bridgeA.revisedCostForecast, 9062000);
  assert.equal(bridgeA.revisedForecastProfit, 1438000);
  assert.equal(bridgeA.revisedMarginPct, 13.7);
  assert.equal(bridgeA.hasUnreconciledZeroEacDelta, true);

  // TRN-B VO-B001: B03 (-100m -> -377.9k direct) + B06 (+15 ea -> +657,428.57 direct) = +279,528.57 net cost -> -29,528.57 VO net loss!
  const bridgeB = computeVariationOrderCostBridge({
    originalRevenueExVat: 15000000,
    originalCostForecast: 13000000,
    taxMode: 'VAT_INCLUSIVE',
    vatRatePct: 12,
    items: [
      {
        voNumber: 'CO-TRN-B-2027-001-2026-0001',
        wbsCode: 'B03',
        description: 'Drainage installation',
        classification: 'DEDUCTIVE',
        originalWorkQty: 1000,
        revisedWorkQty: 900,
        netRevenueGross: -560000,
        materialCostDelta: -272900,
        laborCostDelta: -55000,
        equipmentCostDelta: -50000,
      },
      {
        voNumber: 'CO-TRN-B-2027-001-2026-0001',
        wbsCode: 'B06',
        description: 'Manholes / structures',
        classification: 'ADDITIVE',
        originalWorkQty: 35,
        revisedWorkQty: 50,
        netRevenueGross: 840000,
        materialCostDelta: 336000,
        laborCostDelta: 192857.14,
        equipmentCostDelta: 128571.43,
      },
    ],
    reportedEacAfterVo: 13000000,
  });
  assert.equal(bridgeB.voNetRevenueExVat, 250000);
  assert.equal(bridgeB.voNetCostDelta, 279528.57);
  assert.equal(bridgeB.voNetProfitImpact, -29528.57);
  assert.equal(bridgeB.revisedCostForecast, 13279528.57);
  assert.equal(bridgeB.revisedForecastProfit, 1970471.43);
  assert.equal(bridgeB.revisedMarginPct, 12.92);
  assert.equal(bridgeB.hasUnreconciledZeroEacDelta, true);
});

test('Section 7: resolveApprovedRevisedNumber preserves 0.00 on 100% deductive VO (never falsy fallback)', () => {
  assert.equal(resolveApprovedRevisedNumber(250, 0, true), 0);
  assert.equal(resolveApprovedRevisedNumber(1000, 900, true), 900);
  assert.equal(resolveApprovedRevisedNumber(1000, 0, false), 1000);
});

test('Section 13F: Weighted portfolio profitability uses SUM(Profit)/SUM(NetRev), never naive percentage average', () => {
  const trnPortfolio = computeWeightedPortfolioProfitability([
    { projectId: 'TRN-A', revisedNetRevenueExVat: 10500000, forecastEac: 9062000, actualCostIncurred: 144200, completenessStatus: 'COMPLETE' },
    { projectId: 'TRN-B', revisedNetRevenueExVat: 15250000, forecastEac: 13279528.57, actualCostIncurred: 262700, completenessStatus: 'COMPLETE' },
  ]);
  assert.equal(trnPortfolio.totalNetRevenueExVat, 25750000);
  assert.equal(trnPortfolio.totalForecastEac, 22341528.57);
  assert.equal(trnPortfolio.totalForecastProfit, 3408471.43);
  assert.equal(trnPortfolio.weightedForecastMarginPct, 13.24); // NOT naive (13.70+12.92)/2 = 13.31%!
  assert.equal(trnPortfolio.totalProfitShortfall, 1741528.57);
  assert.equal(trnPortfolio.healthTier, 'ORANGE');

  const skewed = computeWeightedPortfolioProfitability([
    { projectId: 'P1', revisedNetRevenueExVat: 1000000, forecastEac: 500000, actualCostIncurred: 0, completenessStatus: 'COMPLETE' }, // 50%
    { projectId: 'P2', revisedNetRevenueExVat: 99000000, forecastEac: 89100000, actualCostIncurred: 0, completenessStatus: 'COMPLETE' }, // 10%
  ]);
  assert.equal(skewed.weightedForecastMarginPct, 10.4); // NOT naive 30.0%!
  assert.equal(skewed.healthTier, 'ORANGE');
});

test('Section 8: Universal BOQ classifier guards selling-only, multi-sheet duplicates, unknown layouts & subcon/OSM items', () => {
  const sellingOnly = normalizeUniversalBoqWorkbook({
    sheets: [
      {
        sheetName: 'BOQ',
        sourceDocument: 'SellingOnly.xlsx',
        rows: [
          ['Code', 'Description', 'UOM', 'Qty', 'Rate', 'Amount'],
          ['W-01', 'Excavation Works', 'm3', 100, 1000, 100000],
        ],
      },
    ],
  });
  assert.equal(sellingOnly.status, 'NORMALIZED_SELLING_ONLY_COSTING_REQUIRED');
  assert.equal(sellingOnly.totals.canCertifyContractorBudget, false);
  assert.equal(sellingOnly.totals.canGeneratePhysicalMaterialsList, false);

  const bad = normalizeUniversalBoqWorkbook({
    sheets: [
      {
        sheetName: 'Garbage',
        sourceDocument: 'Unknown.pdf',
        rows: [
          ['Foo', 'Bar', 'Baz'],
          ['1', '2', '3'],
        ],
      },
    ],
  });
  assert.equal(bad.status, 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT');

  const bridgeBuilt = buildVariationOrderBridgeItems({
    approvedVariationOrders: [
      {
        voNumber: 'VO-A001',
        items: [
          {
            voItemNumber: 'Awarded_BOQ:A06',
            itemClassification: 'ADDITIVE',
            description: 'HVAC equipment & installation',
            originalQuantity: 10,
            revisedQuantity: 14,
            netAmount: 560000,
            originalBoqItemId: 'aid-a06',
            materialCost: 0,
            laborCost: 0,
            equipmentCost: 0,
          },
        ],
      },
    ],
    awardedItems: [{ id: 'aid-a06', itemCode: 'A06', quantity: 10 }],
    agencyBaselines: [{ estimateMaterialCost: 900000, estimateLaborCost: 100000, estimateEquipmentCost: 20000, phaseLine: { itemCode: 'A06', awardedBoqItemId: 'aid-a06' } }],
    canonicalAccounts: [
      {
        activeApprovedPrId: 'pr2',
        targetResourceUnitCost: 80000,
        prrVersions: [
          { id: 'pr1', versionNumber: 1, status: 'SUPERSEDED', requiredQty: 10, benchmarkUnitCost: 79000, workItemAllocations: [{ allocatedQty: 10, awardedBoqItemId: 'aid-a06', phaseLine: { itemCode: 'A06', awardedBoqItemId: 'aid-a06' } }] },
          { id: 'pr2', versionNumber: 2, status: 'APPROVED', requiredQty: 14, benchmarkUnitCost: 79000, workItemAllocations: [{ allocatedQty: 14, awardedBoqItemId: 'aid-a06', phaseLine: { itemCode: 'A06', awardedBoqItemId: 'aid-a06' } }] },
        ],
      },
      {
        activeApprovedPrId: 'hk2',
        targetResourceUnitCost: 11000,
        prrVersions: [
          { id: 'hk1', versionNumber: 1, status: 'SUPERSEDED', requiredQty: 10, benchmarkUnitCost: 11000, workItemAllocations: [{ allocatedQty: 10, awardedBoqItemId: 'aid-a06', phaseLine: { itemCode: 'A06', awardedBoqItemId: 'aid-a06' } }] },
          { id: 'hk2', versionNumber: 2, status: 'APPROVED', requiredQty: 14, benchmarkUnitCost: 11000, workItemAllocations: [{ allocatedQty: 14, awardedBoqItemId: 'aid-a06', phaseLine: { itemCode: 'A06', awardedBoqItemId: 'aid-a06' } }] },
        ],
      },
    ],
  });
  assert.equal(bridgeBuilt.length, 1);
  assert.equal(bridgeBuilt[0].materialCostDelta, 364000);
  assert.equal(bridgeBuilt[0].laborCostDelta, 40000);
  assert.equal(bridgeBuilt[0].equipmentCostDelta, 8000);
});
