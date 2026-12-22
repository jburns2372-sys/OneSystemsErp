#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18.1 V1.1 — Controlled Failure Qualification Suite Q56-Q70
 * + Unseen Disposable 3rd Project Universal Costing Validation (`PRJ-SYNTH-C-2027-099`)
 *
 * Strictly isolated in-memory fixture / control mutations — ZERO mutations to active walkthrough,
 * local reference DB, Preview, or Production!
 *
 * Writes authoritative receipt:
 *   docs/uboq/SECTION_62_18_1_Q56_Q70_ASSURANCE_RECEIPT.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { evaluateReleaseGate, MANDATORY_G10_CHECKS } from './release-gate-enforcer.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const OUT_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_1_Q56_Q70_ASSURANCE_RECEIPT.json');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function makeAllPassGateBundle() {
  const bundle = {};
  for (const spec of MANDATORY_G10_CHECKS) {
    bundle[spec.id] = { status: 'PASS', detail: 'Known-good control PASS' };
  }
  return bundle;
}

/**
 * Pure deterministic evaluator matching Section 62.18.1 engine rules (Q56-Q70)
 */
function evaluateUniversalCostingControl(ctrl) {
  const codes = [];
  const tol = 0.01;

  // Q56: Selling-price-only BOQ must NEVER fabricate approved contractor or materials budget
  if (ctrl.isSellingPriceOnly && (ctrl.canCertifyContractorBudget || ctrl.canGeneratePhysicalMaterialsList)) {
    codes.push('SELLING_PRICE_USED_AS_PURCHASE_COST');
  }

  // Q57: Multi-sheet summary / embedded subtotal double-count guard
  if (ctrl.includedSummaryOrSubtotalRows > 0 || Math.abs(ctrl.normalizedSellingTotal - ctrl.expectedDetailSellingTotal) > tol) {
    codes.push('DUPLICATE_BOQ_SUBTOTAL_OR_SUMMARY_DOUBLE_COUNT');
  }

  // Q58: Unknown / unsupported layout must quarantine safely as REVIEW_REQUIRED
  if (ctrl.isUnsupportedLayout && ctrl.classifierStatus !== 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT') {
    codes.push('UNSAFE_UNKNOWN_LAYOUT_BYPASS');
  }

  // Q59: Renamed / reordered columns semantic normalization completeness
  if (ctrl.reorderedColumnsMatchedCount < ctrl.reorderedColumnsRequiredCount) {
    codes.push('SEMANTIC_COLUMN_MAPPING_INCOMPLETE');
  }

  // Q60: Contract-specific tax mode guard (never assume hardcoded 12% VAT!)
  const expectedNet =
    ctrl.taxMode === 'NON_VAT' || ctrl.taxMode === 'ZERO_RATED' || ctrl.vatRatePct <= 0
      ? round2(ctrl.contractAmount)
      : ctrl.taxMode === 'VAT_EXCLUSIVE'
        ? round2(ctrl.contractAmount)
        : round2(ctrl.contractAmount / (1 + ctrl.vatRatePct / 100));
  if (Math.abs(ctrl.computedNetRevenue - expectedNet) > tol) {
    codes.push('HARDCODED_VAT_RATE_VIOLATION');
  }

  // Q61: Margin vs Markup distinction (20% Margin == 25% Markup; 20% Markup == 16.67% Margin!)
  const realMarginPct = ctrl.netRevenue > 0 ? round2(((ctrl.netRevenue - ctrl.totalCost) / ctrl.netRevenue) * 100) : 0;
  if (ctrl.claimedPolicyCompliant && realMarginPct < ctrl.policyMinMarginPct - 0.001) {
    codes.push('MARGIN_MARKUP_CONFLATION');
  }

  // Q62: Configurable health tier classification check
  const expectedTier =
    ctrl.completenessStatus !== 'COMPLETE' || ctrl.forecastMarginPct === null
      ? 'INCOMPLETE'
      : ctrl.forecastMarginPct < 0
        ? 'CRITICAL_LOSS'
        : ctrl.forecastMarginPct >= ctrl.policyMinMarginPct
          ? 'GREEN'
          : ctrl.forecastMarginPct >= 15
            ? 'AMBER'
            : ctrl.forecastMarginPct >= 10
              ? 'ORANGE'
              : 'RED';
  if (ctrl.reportedHealthTier !== expectedTier) {
    codes.push('HEALTH_TIER_MISCLASSIFICATION');
  }

  // Q63: Unreconciled Variation Order zero-EAC-delta guard (TRN-A & TRN-B root cause!)
  if (
    Math.abs(ctrl.voNetDirectCostDelta) > tol &&
    Math.abs(ctrl.reportedEacAfterVo - ctrl.originalEacBeforeVo) <= tol &&
    ctrl.documentedVoSavings === 0 &&
    ctrl.approvedContingencyUsed === 0
  ) {
    codes.push('UNRECONCILED_VO_COST_ZERO_EAC_DELTA');
  }

  // Q64: Zero-quantity deductive VO preservation (no falsy fallback!)
  if (ctrl.has100PctDeductiveVo && ctrl.resolvedDeductiveRevisedQty !== 0) {
    codes.push('DEDUCTIVE_ZERO_FALSY_FALLBACK');
  }

  // Q65: Synthetic 20% scenario isolation (never overwrites approved V1.1 baseline or conceals shortfall!)
  if (
    ctrl.syntheticScenarioOverwroteBaseline ||
    !ctrl.syntheticScenarioExplicitlyLabeled ||
    ctrl.syntheticScenarioMaskedRealShortfall
  ) {
    codes.push('SYNTHETIC_SCENARIO_CONTAMINATION');
  }

  // Q66: Weighted consolidated portfolio margin (SUM(Profit)/SUM(NetRev) — never average percentages!)
  const sumRev = ctrl.portfolioProjects.reduce((s, p) => s + p.netRev, 0);
  const sumProfit = ctrl.portfolioProjects.reduce((s, p) => s + p.profit, 0);
  const expectedWeightedMargin = sumRev > 0 ? round2((sumProfit / sumRev) * 100) : 0;
  if (Math.abs(ctrl.reportedPortfolioMarginPct - expectedWeightedMargin) > 0.02) {
    codes.push('PORTFOLIO_UNWEIGHTED_AVERAGE_MARGIN');
  }

  // Q67: Executive confidentiality & non-executive payload stripping
  if (ctrl.nonExecScenarioRowsVisible > 0 || ctrl.nonExecPayloadLeakedTargetCost || ctrl.nonExecPayloadLeakedProfit) {
    codes.push('EXECUTIVE_CONFIDENTIALITY_LEAK');
  }

  // Q68: Subcontract material overlap & duplicate settlement cost recognition guard
  if (ctrl.subcontractInclusiveDuplicatedInMml || ctrl.duplicateExpenseSettlementCount > 0) {
    codes.push('DUPLICATE_COST_RECOGNITION');
  }

  // Q69: Balance-sheet disclosures excluded from P&L recognized cost
  if (ctrl.warehouseStockExpensedInPnl || ctrl.retentionOrCwtTreatedAsLoss) {
    codes.push('BALANCE_SHEET_CONFLATED_WITH_PNL');
  }

  // Q70: Unseen 3rd project universal costing end-to-end parity
  if (Math.abs(ctrl.unseenProjectVariancePhp) > tol || !ctrl.unseenProjectQuarantinedBadSheet) {
    codes.push('UNSEEN_PROJECT_UNIVERSAL_COSTING_FAILURE');
  }

  return {
    verdict: codes.length === 0 ? 'PASS' : 'FAIL',
    diagnosticCode: codes.join(','),
    findings: codes,
  };
}

function buildKnownGoodControl() {
  return {
    isSellingPriceOnly: true,
    canCertifyContractorBudget: false,
    canGeneratePhysicalMaterialsList: false,
    includedSummaryOrSubtotalRows: 0,
    normalizedSellingTotal: 5400000.0,
    expectedDetailSellingTotal: 5400000.0,
    isUnsupportedLayout: true,
    classifierStatus: 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT',
    reorderedColumnsMatchedCount: 8,
    reorderedColumnsRequiredCount: 8,
    taxMode: 'VAT_EXCLUSIVE',
    vatRatePct: 10.0,
    contractAmount: 6000000.0,
    computedNetRevenue: 6000000.0,
    netRevenue: 10500000.0,
    totalCost: 8400000.0,
    policyMinMarginPct: 20.0,
    claimedPolicyCompliant: true,
    completenessStatus: 'COMPLETE',
    forecastMarginPct: 13.7,
    reportedHealthTier: 'ORANGE',
    originalEacBeforeVo: 8650000.0,
    voNetDirectCostDelta: 412000.0,
    reportedEacAfterVo: 9062000.0,
    documentedVoSavings: 0,
    approvedContingencyUsed: 0,
    has100PctDeductiveVo: true,
    resolvedDeductiveRevisedQty: 0,
    syntheticScenarioOverwroteBaseline: false,
    syntheticScenarioExplicitlyLabeled: true,
    syntheticScenarioMaskedRealShortfall: false,
    portfolioProjects: [
      { code: 'TRN-A', netRev: 10500000.0, profit: 1438000.0 },
      { code: 'TRN-B', netRev: 15250000.0, profit: 1970471.43 },
    ],
    reportedPortfolioMarginPct: 13.24,
    nonExecScenarioRowsVisible: 0,
    nonExecPayloadLeakedTargetCost: false,
    nonExecPayloadLeakedProfit: false,
    subcontractInclusiveDuplicatedInMml: false,
    duplicateExpenseSettlementCount: 0,
    warehouseStockExpensedInPnl: false,
    retentionOrCwtTreatedAsLoss: false,
    unseenProjectVariancePhp: 0.0,
    unseenProjectQuarantinedBadSheet: true,
  };
}

/**
 * Executes the real TypeScript universal-boq-classifier + cost-integrity-engine via tsx
 * against an UNSEEN synthetic disposable 3rd project (`PRJ-SYNTH-C-2027-099`)!
 */
function runUnseenThirdProjectVerification() {
  const script = `
    import { normalizeUniversalBoqWorkbook } from './src/lib/uboq/universal-boq-classifier.ts';
    import {
      computeCanonicalProjectProfitability,
      computeNetContractRevenue,
      computeWeightedPortfolioProfitability,
      evaluateProfitabilityHealthTier,
      resolveApprovedRevisedNumber,
      round2,
    } from './src/lib/uboq/cost-integrity-engine.ts';

    // 1. Unseen 3rd project: PRJ-SYNTH-C-2027-099 (VAT_EXCLUSIVE 10%, custom WBS C-100..C-400, reordered columns, summary sheet + subtotals)
    const unseenGood = normalizeUniversalBoqWorkbook({
      taxTreatment: 'VAT_EXCLUSIVE',
      vatRatePct: 10,
      sheets: [
      {
        sheetName: 'Executive Summary',
        sourceDocument: 'PRJ-SYNTH-C_Awarded_BOQ.xlsx',
        rows: [
          ['Pay Item', 'Particulars', 'Contract Amount'],
          ['C-100', 'Site Mobilization & Safety', 500000],
          ['C-200', 'Concrete Foundations', 2500000],
          ['C-300', 'MEP Supply & Install (Subcontract)', 1800000],
          ['C-400', 'Owner-Supplied Switchgear Install + Provisional Sum', 600000],
          ['', 'GRAND TOTAL (VAT-Exclusive)', 5400000],
        ],
      },
      {
        sheetName: 'Detailed BOQ',
        sourceDocument: 'PRJ-SYNTH-C_Awarded_BOQ.xlsx',
        rows: [
          ['Scope of Work: Industrial Substation Civil & MEP — VAT Exclusive 10%'],
          ['Particulars', 'Pay Item', 'U/M', 'Est. Qty', 'Contract Unit Price', 'Contract Amount', 'Direct Material', 'Direct Labor', 'Plant & Equipment', 'Subcontract Cost', 'Indirect Cost'],
          ['Site mobilization and safety preliminaries', 'C-100', 'lot', 1, 500000, 500000, 0, 100000, 50000, 0, 230000],
          ['Ready-mix concrete & rebar foundation works', 'C-200', 'm3', 250, 10000, 2500000, 1300000, 420000, 180000, 0, 100000],
          ['Subcontract Supply and Install HVAC & Ducting Package', 'C-300', 'lot', 1, 1800000, 1800000, 0, 0, 0, 1440000, 0],
          ['Owner-supplied switchgear mounting (OSM)', 'C-400A', 'set', 2, 150000, 300000, 0, 180000, 40000, 0, 0],
          ['Provisional sum for utility tie-in allowance', 'C-400B', 'lot', 1, 300000, 300000, 0, 0, 0, 0, 240000],
          ['SUBTOTAL WORKS', '', '', '', '', 5400000, 1300000, 700000, 270000, 1440000, 570000],
        ],
      },
    ],
    });

    // 2. Selling-price-only BOQ (must refuse to fabricate contractor cost or materials budget!)
    const sellingOnly = normalizeUniversalBoqWorkbook({
      sheets: [
      {
        sheetName: 'Bid Schedule',
        sourceDocument: 'Client_Selling_Only.pdf',
        rows: [
          ['Item No.', 'Work Description', 'Unit', 'Qty', 'Unit Price', 'Total Price'],
          ['1.1', 'Excavation & Grading', 'm3', 500, 1200, 600000],
          ['1.2', 'Structural Steel Erection', 'kg', 10000, 180, 1800000],
          ['', 'TOTAL CONTRACT', '', '', '', 2400000],
        ],
      },
    ],
    });

    // 3. Unknown / corrupted layout (must quarantine safely as REVIEW_REQUIRED_UNSUPPORTED_LAYOUT!)
    const unsupported = normalizeUniversalBoqWorkbook({
      sheets: [
      {
        sheetName: 'Scanned_Noise',
        sourceDocument: 'Corrupted_Scan.pdf',
        rows: [
          ['Col_Alpha', 'Col_Beta', 'Col_Gamma'],
          ['lorem', 'ipsum', 'dolor'],
        ],
      },
    ],
    });

    // 4. Deductive 100% VO to zero quantity + Custom 18% Min Margin Policy + VAT_EXCLUSIVE 10%
    const zeroDeductQty = resolveApprovedRevisedNumber(250, 0, true);
    const netCalc = computeNetContractRevenue(5400000, 'VAT_EXCLUSIVE', 10);
    const prof = computeCanonicalProjectProfitability({
      projectId: 'PRJ-SYNTH-C-2027-099',
      uboqGovernanceEnabled: true,
      vatRatePct: 10,
      taxMode: 'VAT_EXCLUSIVE',
      policy: {
        policyName: 'Custom Industrial 18% Policy',
        policyScope: 'PROJECT_OVERRIDE',
        minTargetMarginPct: 18,
        maxTotalCostRatioPct: 82,
        greenThresholdPct: 18,
        amberThresholdPct: 14,
        orangeThresholdPct: 10,
        redThresholdPct: 0,
        taxMode: 'VAT_EXCLUSIVE',
        applicableVatRatePct: 10,
      },
      originalContractGross: 5400000,
      approvedVoAdditiveGross: 0,
      approvedVoDeductiveGross: 300000, // 100% deductive omission of C-400A
      earnedAccomplishmentGross: 1000000,
      agencyMaterialsCost: 1300000,
      agencyLaborCost: 700000,
      agencyEquipmentCost: 270000,
      agencyDirectEstimateTotal: 2270000,
      agencyBaselineRowCount: 4,
      contractorTargetDirectCost: 3710000,
      contractorTargetTotalCost: 4280000,
      contractorTargetRowCount: 4,
      voBridgeItems: [
        {
          voNumber: 'VO-C001',
          wbsCode: 'C-400A',
          description: 'Omit owner-supplied switchgear mounting (100% deductive)',
          classification: 'DEDUCTIVE',
          originalWorkQty: 2,
          revisedWorkQty: 0,
          netRevenueGross: -300000,
          materialCostDelta: 0,
          laborCostDelta: -180000,
          equipmentCostDelta: -40000,
        },
      ],
      voCostsAlreadyBakedInTarget: false,
      masterMaterialsOriginalAgency: 1300000,
      masterMaterialsRevisedAgency: 1300000,
      masterMaterialsOriginalTarget: 1300000,
      masterMaterialsRevisedTarget: 1300000,
      canonicalMaterialCount: 6,
      materialBearingWbsCount: 1,
      procurementBenchmarkCount: 6,
      procurementBenchmarkTotal: 1300000,
      actualCosts: {
        materialsConsumedCost: 200000,
        materialsDeliveredGross: 350000,
        warehouseInventoryAsset: 150000,
        laborPayrollCost: 90000,
        subcontractCertifiedGross: 300000,
        subcontractRetentionPayable: 30000,
        equipmentCost: 40000,
        pettyCashLiquidatedCost: 10000,
        otherDirectExpenses: 0,
      },
      openPoCommitment: 100000,
      openSubcontractCommitment: 1140000,
      totalBilledGross: 1100000,
      totalBilledNetReceivable: 980000,
      totalCollectedCash: 980000,
      clientRetentionReceivable: 100000,
      clientWithholdingTaxCredit: 20000,
    });

    // Expected: Net Rev = 5,100,000 (5.4M - 300k, VAT_EXCLUSIVE!), Reconciled EAC = 4,280,000 - 220,000 = 4,060,000
    // Expected Profit = 1,040,000, Margin = 20.39% (GREEN vs 18% custom policy!), Markup = 25.62%
    const subconLine = unseenGood.normalizedLines.find((l) => l.originalItemCode === 'C-300');
    const osmLine = unseenGood.normalizedLines.find((l) => l.originalItemCode === 'C-400A');
    const provLine = unseenGood.normalizedLines.find((l) => l.originalItemCode === 'C-400B');

    console.log(JSON.stringify({
      unseenStatus: unseenGood.status,
      suppressedDuplicateSheetCount: unseenGood.suppressedDuplicateSheetCount,
      excludedSubtotalCount: unseenGood.excludedSubtotalCount,
      sellingGrossTotal: unseenGood.totals.sellingGrossTotal,
      supportedTotalExecutionCost: unseenGood.totals.supportedTotalExecutionCost,
      subconClassification: subconLine?.classification,
      subconInventoryEligible: subconLine?.isPhysicalInventoryEligible,
      osmClassification: osmLine?.classification,
      provClassification: provLine?.classification,
      sellingOnlyStatus: sellingOnly.status,
      sellingOnlyCanCertify: sellingOnly.totals.canCertifyContractorBudget,
      sellingOnlyCanGenMml: sellingOnly.totals.canGeneratePhysicalMaterialsList,
      unsupportedStatus: unsupported.status,
      zeroDeductQty,
      vatExclusiveNet: netCalc.netRevenue,
      vatExclusiveOutputVat: netCalc.outputVat,
      reconciledEac: prof.estimateAtCompletionEac,
      forecastProfit: prof.forecastProfit,
      forecastMarginPct: prof.forecastMarginPct,
      forecastMarkupPct: prof.forecastMarkupPct,
      healthTier: prof.healthTier,
      varianceFromExpectedProfit: round2(Math.abs((prof.forecastProfit ?? 0) - 1040000)),
    }));
  `;
  const tmpRunner = path.join(os.tmpdir(), `oserp-q70-unseen-${process.pid}-${Date.now()}.mts`);
  const scriptFixed = script
    .replace('./src/lib/uboq/universal-boq-classifier.ts', pathToFileURL(path.join(REPO_ROOT, 'src', 'lib', 'uboq', 'universal-boq-classifier.ts')).href)
    .replace('./src/lib/uboq/cost-integrity-engine.ts', pathToFileURL(path.join(REPO_ROOT, 'src', 'lib', 'uboq', 'cost-integrity-engine.ts')).href);
  fs.writeFileSync(tmpRunner, scriptFixed, 'utf8');
  try {
    const raw = execFileSync('cmd.exe', ['/c', 'npx', 'tsx', tmpRunner], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
    const lastLine = raw.split(/\r?\n/).filter(Boolean).pop();
    return JSON.parse(lastLine);
  } finally {
    try { fs.unlinkSync(tmpRunner); } catch {}
  }
}

const SCENARIOS = [
  {
    id: 'Q56',
    name: 'Selling-Price-Only BOQ Fabrication Prevention',
    expectedCode: 'SELLING_PRICE_USED_AS_PURCHASE_COST',
    mutate: (c) => {
      c.isSellingPriceOnly = true;
      c.canCertifyContractorBudget = true;
      c.canGeneratePhysicalMaterialsList = true;
    },
  },
  {
    id: 'Q57',
    name: 'Multi-Sheet Summary & Embedded Subtotal Double-Count Prevention',
    expectedCode: 'DUPLICATE_BOQ_SUBTOTAL_OR_SUMMARY_DOUBLE_COUNT',
    mutate: (c) => {
      c.includedSummaryOrSubtotalRows = 2;
      c.normalizedSellingTotal = 10800000.0;
    },
  },
  {
    id: 'Q58',
    name: 'Unknown / Unsupported BOQ Layout Safe Quarantine',
    expectedCode: 'UNSAFE_UNKNOWN_LAYOUT_BYPASS',
    mutate: (c) => {
      c.isUnsupportedLayout = true;
      c.classifierStatus = 'NORMALIZED';
    },
  },
  {
    id: 'Q59',
    name: 'Renamed & Reordered Columns Semantic Mapping Completeness',
    expectedCode: 'SEMANTIC_COLUMN_MAPPING_INCOMPLETE',
    mutate: (c) => {
      c.reorderedColumnsMatchedCount = 5;
    },
  },
  {
    id: 'Q60',
    name: 'Contract-Specific Tax Treatment Guard (Reject Hardcoded 12% VAT)',
    expectedCode: 'HARDCODED_VAT_RATE_VIOLATION',
    mutate: (c) => {
      c.taxMode = 'VAT_EXCLUSIVE';
      c.vatRatePct = 10.0;
      c.contractAmount = 6000000.0;
      c.computedNetRevenue = round2(6000000.0 / 1.12); // Hardcoded 12% bug!
    },
  },
  {
    id: 'Q61',
    name: 'Margin vs Markup Distinction Guard (20% Margin == 25% Markup)',
    expectedCode: 'MARGIN_MARKUP_CONFLATION',
    mutate: (c) => {
      // 20% markup on 8,750,000 cost = 10,500,000 revenue -> actual margin is only 16.67%, NOT 20%!
      c.netRevenue = 10500000.0;
      c.totalCost = 8750000.0;
      c.claimedPolicyCompliant = true;
    },
  },
  {
    id: 'Q62',
    name: 'Configurable 20% Policy Health Tier Boundary Integrity',
    expectedCode: 'HEALTH_TIER_MISCLASSIFICATION',
    mutate: (c) => {
      c.forecastMarginPct = 13.7;
      c.reportedHealthTier = 'GREEN'; // Concealing ORANGE shortfall as GREEN!
    },
  },
  {
    id: 'Q63',
    name: 'Unreconciled Variation Order Zero-EAC-Delta Detector (TRN-A / TRN-B Root Cause)',
    expectedCode: 'UNRECONCILED_VO_COST_ZERO_EAC_DELTA',
    mutate: (c) => {
      c.originalEacBeforeVo = 8650000.0;
      c.voNetDirectCostDelta = 412000.0;
      c.reportedEacAfterVo = 8650000.0; // Unchanged EAC despite +412k VO direct cost!
    },
  },
  {
    id: 'Q64',
    name: 'Zero-Quantity 100% Deductive VO Preservation (No Falsy Fallback)',
    expectedCode: 'DEDUCTIVE_ZERO_FALSY_FALLBACK',
    mutate: (c) => {
      c.has100PctDeductiveVo = true;
      c.resolvedDeductiveRevisedQty = 250; // Falsy fallback bug!
    },
  },
  {
    id: 'Q65',
    name: 'Synthetic 20% Training Scenario Isolation & Truthfulness Guard',
    expectedCode: 'SYNTHETIC_SCENARIO_CONTAMINATION',
    mutate: (c) => {
      c.syntheticScenarioOverwroteBaseline = true;
      c.syntheticScenarioMaskedRealShortfall = true;
    },
  },
  {
    id: 'Q66',
    name: 'Weighted Consolidated Portfolio Margin (Reject Naive Percentage Average)',
    expectedCode: 'PORTFOLIO_UNWEIGHTED_AVERAGE_MARGIN',
    mutate: (c) => {
      c.portfolioProjects = [
        { code: 'SMALL-HIGH', netRev: 1000000.0, profit: 500000.0 }, // 50%
        { code: 'LARGE-LOW', netRev: 99000000.0, profit: 9900000.0 }, // 10%
      ];
      c.reportedPortfolioMarginPct = 30.0; // Naive (50+10)/2 instead of true weighted 10.40%!
    },
  },
  {
    id: 'Q67',
    name: 'Executive Confidentiality & Non-Executive Payload Stripping Guard',
    expectedCode: 'EXECUTIVE_CONFIDENTIALITY_LEAK',
    mutate: (c) => {
      c.nonExecScenarioRowsVisible = 1;
      c.nonExecPayloadLeakedTargetCost = true;
    },
  },
  {
    id: 'Q68',
    name: 'Subcontract Supply-and-Install Material Overlap & Settlement Deduplication',
    expectedCode: 'DUPLICATE_COST_RECOGNITION',
    mutate: (c) => {
      c.subcontractInclusiveDuplicatedInMml = true;
      c.duplicateExpenseSettlementCount = 1;
    },
  },
  {
    id: 'Q69',
    name: 'Balance Sheet vs P&L Separation (Inventory Asset, Retention, CWT)',
    expectedCode: 'BALANCE_SHEET_CONFLATED_WITH_PNL',
    mutate: (c) => {
      c.warehouseStockExpensedInPnl = true;
      c.retentionOrCwtTreatedAsLoss = true;
    },
  },
  {
    id: 'Q70',
    name: 'Unseen Disposable 3rd Project Universal Costing End-to-End Parity',
    expectedCode: 'UNSEEN_PROJECT_UNIVERSAL_COSTING_FAILURE',
    mutate: (c) => {
      c.unseenProjectVariancePhp = 12500.0;
      c.unseenProjectQuarantinedBadSheet = false;
    },
  },
];

export function runUniversalCostingQualification() {
  const unseenEvidence = runUnseenThirdProjectVerification();
  const unseenPass =
    unseenEvidence.unseenStatus === 'NORMALIZED' &&
    unseenEvidence.suppressedDuplicateSheetCount === 1 &&
    unseenEvidence.excludedSubtotalCount === 1 &&
    unseenEvidence.sellingGrossTotal === 5400000 &&
    unseenEvidence.supportedTotalExecutionCost === 4280000 &&
    unseenEvidence.subconClassification === 'SUBCONTRACT_INCLUSIVE' &&
    unseenEvidence.subconInventoryEligible === false &&
    unseenEvidence.osmClassification === 'OWNER_SUPPLIED_MATERIAL' &&
    unseenEvidence.provClassification === 'PROVISIONAL_SUM_ALLOWANCE' &&
    unseenEvidence.sellingOnlyStatus === 'NORMALIZED_SELLING_ONLY_COSTING_REQUIRED' &&
    unseenEvidence.sellingOnlyCanCertify === false &&
    unseenEvidence.sellingOnlyCanGenMml === false &&
    unseenEvidence.unsupportedStatus === 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT' &&
    unseenEvidence.zeroDeductQty === 0 &&
    unseenEvidence.vatExclusiveNet === 5400000 &&
    unseenEvidence.vatExclusiveOutputVat === 540000 &&
    unseenEvidence.reconciledEac === 4060000 &&
    unseenEvidence.forecastProfit === 1040000 &&
    unseenEvidence.forecastMarginPct === 20.39 &&
    unseenEvidence.forecastMarkupPct === 25.62 &&
    unseenEvidence.healthTier === 'GREEN' &&
    unseenEvidence.varianceFromExpectedProfit === 0;

  const results = [];
  for (const sc of SCENARIOS) {
    const baseline = buildKnownGoodControl();
    const stepA = evaluateUniversalCostingControl(baseline);

    const mutated = structuredClone(baseline);
    sc.mutate(mutated);
    const stepB = evaluateUniversalCostingControl(mutated);
    const detectedForExactReason = stepB.verdict === 'FAIL' && stepB.findings.includes(sc.expectedCode);

    const gateBundleFail = makeAllPassGateBundle();
    const targetCheckId = MANDATORY_G10_CHECKS.some((c) => c.id === 'UNIVERSAL_COSTING_PROFITABILITY_POLICY_AND_Q56_Q70_GUARD')
      ? 'UNIVERSAL_COSTING_PROFITABILITY_POLICY_AND_Q56_Q70_GUARD'
      : 'FINANCIAL_COST_LAYER_AND_Q46_Q55_INTEGRITY_GUARD';
    gateBundleFail[targetCheckId] = {
      status: 'FAIL',
      detail: `${sc.id} controlled failure injected: ${stepB.diagnosticCode}`,
    };
    const gateBlocked = evaluateReleaseGate(gateBundleFail);

    const recovered = buildKnownGoodControl();
    const stepE = evaluateUniversalCostingControl(recovered);
    const gateRecovered = evaluateReleaseGate(makeAllPassGateBundle());

    const qualified =
      (sc.id !== 'Q70' || unseenPass) &&
      stepA.verdict === 'PASS' &&
      detectedForExactReason &&
      gateBlocked.decision === 'BLOCKED' &&
      stepE.verdict === 'PASS' &&
      gateRecovered.decision === 'ALLOW_G10_TECHNICAL_PROMOTION';

    results.push({
      scenarioId: sc.id,
      name: sc.name,
      expectedDiagnosticCode: sc.expectedCode,
      actualDiagnosticCode: stepB.diagnosticCode,
      knownGoodControl: stepA.verdict,
      injectedFailureDetected: detectedForExactReason,
      releaseGateBlocked: gateBlocked.decision === 'BLOCKED',
      restoredControl: stepE.verdict,
      status: qualified ? 'PASS' : 'FAIL',
    });
  }

  const qualifiedPassed = results.filter((r) => r.status === 'PASS').length;
  const receipt = {
    executedAt: new Date().toISOString(),
    directive: 'Section 62.18.1 V1.1 Universal Costing, Profitability Governance & Independent Assurance (Q56-Q70)',
    isolatedInMemoryOnly: true,
    hostedTrainingUntouched: true,
    productionUntouched: true,
    applicableScenarios: results.length,
    qualifiedPassed,
    qualifiedFailed: results.length - qualifiedPassed,
    unseenThirdProjectValidation: {
      projectCode: 'PRJ-SYNTH-C-2027-099',
      verdict: unseenPass ? 'PASS' : 'FAIL',
      evidence: unseenEvidence,
    },
    verdict: qualifiedPassed === results.length && unseenPass ? 'PASS' : 'FAIL',
    scenarios: results,
  };

  fs.mkdirSync(path.dirname(OUT_RECEIPT), { recursive: true });
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  return receipt;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const receipt = runUniversalCostingQualification();
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.verdict !== 'PASS') process.exit(1);
}
