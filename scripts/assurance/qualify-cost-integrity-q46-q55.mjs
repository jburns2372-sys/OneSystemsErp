#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 V1.2 Supplemental — Controlled Failure Qualification Suite Q46-Q55
 *
 * Strictly isolated in-memory fixture / control mutations — ZERO mutations to active walkthrough,
 * local reference DB, Preview, or Production!
 *
 * Qualifies all 10 mandatory Financial & Cost-Layer Integrity scenarios (Q46-Q55):
 *  A. Known-good control PASSES.
 *  B. Isolated controlled failure injected.
 *  C. Appropriate detector FAILS for the EXACT expected diagnostic code.
 *  D. Mandatory G10 release gate REJECTS promotion (BLOCKED).
 *  E. Control restored and PASSES cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateReleaseGate, MANDATORY_G10_CHECKS } from './release-gate-enforcer.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const OUT_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-18-q46-q55-qualification-receipt.json');

const WORK_ACT_RE =
  /^\s*(mobilization\s*(\/|and|&)?\s*preliminaries|trench\s+excavation|earthworks|drainage\s+installation|road\s+reinstatement(\s*(\/|and|&)\s*paving)?|manholes?\s*(\/|and|&)\s*structures?|structural\s+concrete|masonry\s*(\/|and|&)\s*partitions?|finishes\s*(\/|and|&)\s*testing(\s*(\/|and|&)\s*turnover)?|granular\s+bedding)\s*$/i;

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function buildKnownGoodCostControl() {
  // Exact TRN-B Rivergate approved V1.1 control baseline
  return {
    projectId: 'c25e07ac-2f5f-5073-937e-428fb95ef72e',
    vatRatePct: 12,
    originalContractGross: 16800000,
    approvedVoNetGross: 280000,
    revisedContractGross: 17080000,
    revisedContractExVat: 15250000,
    agencyDirectEstimateTotal: 11453750,
    materialBearingWbsCount: 5,
    coveredMaterialWbsCount: 5,
    contractorTargetTotalCost: 13000000,
    procurementBenchmarkCount: 11,
    procurementBenchmarkTotal: 6801200,
    masterMaterialsOriginalTarget: 6801200,
    masterMaterialsRevisedTarget: 6864300,
    masterMaterialsVoNet: 63100,
    canonicalMaterialNames: [
      'Traffic management, barricades & site works kit',
      'Granular bedding aggregate',
      'Reinforced Concrete Drainage Pipe 600mm',
      'Portland Cement Type I (4 x 40 kg pack)',
      'Washed sand for pipe joints and manholes',
      'Crushed gravel aggregate 3/4"',
      'Deformed Reinforcing Steel Bars',
      'Heavy-Duty Cast Iron Manhole Cover & Frame',
      'Asphalt Concrete Wearing Course',
      'Crushed Aggregate Base Course',
      'Emulsified Asphalt Tack Coat',
    ],
    duplicateExpenseCandidatesDetected: 0,
    usedGrossContractAgainstExVatCost: false,
    declaredCompleteWithoutTargetCost: false,
    targetCostEqualsMaterialsOnly: false,
    forecastProfit: 2250000,
    allowApprovedLossContract: false,
  };
}

function evaluateCostControlFixture(f) {
  const findings = [];
  const tol = 0.01;

  if (
    f.revisedContractGross > 0 &&
    Math.abs(f.masterMaterialsRevisedTarget - f.revisedContractGross) <= Math.max(tol, f.revisedContractGross * 0.005)
  ) {
    findings.push('MML_EQUALS_CONTRACT_SELLING_PRICE');
    findings.push('SELLING_PRICE_USED_AS_PURCHASE_COST');
  }
  const badNames = (f.canonicalMaterialNames || []).filter((n) => WORK_ACT_RE.test(String(n || '')));
  if (badNames.length > 0) {
    findings.push('NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY');
  }
  if (
    f.materialBearingWbsCount > 1 &&
    (f.canonicalMaterialNames.length <= 1 || f.coveredMaterialWbsCount < f.materialBearingWbsCount)
  ) {
    findings.push('INCOMPLETE_RESOURCE_DECOMPOSITION');
  }
  if (
    Math.abs(f.approvedVoNetGross) > tol &&
    Math.abs(f.masterMaterialsVoNet - f.approvedVoNetGross) <= tol
  ) {
    findings.push('INCONSISTENT_VO_COST_TREATMENT');
  }
  if (f.procurementBenchmarkCount === 0 && f.canonicalMaterialNames.length > 0) {
    findings.push('MISSING_PROCUREMENT_BENCHMARK');
  }
  if (f.contractorTargetTotalCost === null || f.contractorTargetTotalCost <= 0) {
    findings.push('MISSING_CONTRACTOR_TARGET_COST');
  }
  if (f.declaredCompleteWithoutTargetCost || f.targetCostEqualsMaterialsOnly) {
    findings.push('UNSUPPORTED_COMPLETE_PROFITABILITY');
  }
  if (f.usedGrossContractAgainstExVatCost && f.vatRatePct > 0) {
    findings.push('INCONSISTENT_VAT_BASIS');
  }
  if (f.duplicateExpenseCandidatesDetected > 0) {
    findings.push('DUPLICATE_COST_RECOGNITION');
  }
  if (typeof f.forecastProfit === 'number' && f.forecastProfit < -tol && !f.allowApprovedLossContract) {
    findings.push('UNEXPLAINED_NEGATIVE_MARGIN_REVIEW');
  }

  return {
    verdict: findings.length === 0 ? 'PASS' : 'FAIL',
    diagnosticCode: findings.join(','),
    findings,
  };
}

function buildKnownGoodGateBundle() {
  const out = {};
  for (const c of MANDATORY_G10_CHECKS) {
    out[c.id] = { status: 'PASS', detail: 'Known-good isolated control' };
  }
  return out;
}

export function runQualificationQ46ToQ55() {
  const results = [];

  function qualifyScenario({ id, title, mutate, expectCodeRegex }) {
    const ctrl = evaluateCostControlFixture(buildKnownGoodCostControl());
    const controlPassed = ctrl.verdict === 'PASS';

    const mutated = buildKnownGoodCostControl();
    mutate(mutated);
    const failRun = evaluateCostControlFixture(mutated);
    const detected = failRun.verdict !== 'PASS' && expectCodeRegex.test(failRun.diagnosticCode || '');

    const gateBundle = buildKnownGoodGateBundle();
    gateBundle.FINANCIAL_COST_LAYER_AND_Q46_Q55_INTEGRITY_GUARD = {
      status: 'FAIL',
      detail: `${id}: ${failRun.diagnosticCode}`,
    };
    const gateBlocked = evaluateReleaseGate(gateBundle).decision === 'BLOCKED';

    const restored = evaluateCostControlFixture(buildKnownGoodCostControl());
    const recoveredPassed = restored.verdict === 'PASS';

    const qualified = controlPassed && detected && gateBlocked && recoveredPassed;
    results.push({
      scenarioId: id,
      title,
      gateCheckId: 'FINANCIAL_COST_LAYER_AND_Q46_Q55_INTEGRITY_GUARD',
      controlPassed,
      failureDetected: detected,
      diagnosticCode: failRun.diagnosticCode,
      releaseGateBlocked: gateBlocked,
      recoveryVerified: recoveredPassed,
      verdict: qualified ? 'QUALIFIED_PASS' : 'ASSURANCE_GAP',
    });
  }

  qualifyScenario({
    id: 'Q46',
    title: 'Master Materials List total equals awarded/revised contract selling value',
    mutate: (f) => {
      f.masterMaterialsOriginalTarget = 16800000;
      f.masterMaterialsRevisedTarget = 17080000;
    },
    expectCodeRegex: /MML_EQUALS_CONTRACT_SELLING_PRICE/,
  });

  qualifyScenario({
    id: 'Q47',
    title: 'Non-material work activities (excavation/installation/paving) classified as physical materials',
    mutate: (f) => {
      f.canonicalMaterialNames = ['Drainage installation', 'Trench excavation', 'Road reinstatement / paving'];
    },
    expectCodeRegex: /NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY/,
  });

  qualifyScenario({
    id: 'Q48',
    title: 'Single canonical material (CEM-001 only) on multi-WBS material-bearing project',
    mutate: (f) => {
      f.canonicalMaterialNames = ['Portland Cement Type I (4 x 40 kg pack)'];
      f.coveredMaterialWbsCount = 2;
    },
    expectCodeRegex: /INCOMPLETE_RESOURCE_DECOMPOSITION/,
  });

  qualifyScenario({
    id: 'Q49',
    title: 'Approved client VO selling price delta copied 1:1 into Master Materials budget',
    mutate: (f) => {
      f.masterMaterialsVoNet = 280000;
      f.masterMaterialsRevisedTarget = round2(f.masterMaterialsOriginalTarget + 280000);
    },
    expectCodeRegex: /INCONSISTENT_VO_COST_TREATMENT/,
  });

  qualifyScenario({
    id: 'Q50',
    title: 'Procurement Benchmark empty (0 records) on active procurement project',
    mutate: (f) => {
      f.procurementBenchmarkCount = 0;
      f.procurementBenchmarkTotal = 0;
    },
    expectCodeRegex: /MISSING_PROCUREMENT_BENCHMARK/,
  });

  qualifyScenario({
    id: 'Q51',
    title: 'Contractor Full-Cost Target Budget missing while profitability marked COMPLETE',
    mutate: (f) => {
      f.contractorTargetTotalCost = 0;
      f.declaredCompleteWithoutTargetCost = true;
    },
    expectCodeRegex: /MISSING_CONTRACTOR_TARGET_COST.*UNSUPPORTED_COMPLETE_PROFITABILITY/,
  });

  qualifyScenario({
    id: 'Q52',
    title: 'Materials-only Procurement Benchmark substituted as total project execution budget',
    mutate: (f) => {
      f.targetCostEqualsMaterialsOnly = true;
    },
    expectCodeRegex: /UNSUPPORTED_COMPLETE_PROFITABILITY/,
  });

  qualifyScenario({
    id: 'Q53',
    title: 'VAT-inclusive contract selling price compared directly against Ex-VAT costs',
    mutate: (f) => {
      f.usedGrossContractAgainstExVatCost = true;
    },
    expectCodeRegex: /INCONSISTENT_VAT_BASIS/,
  });

  qualifyScenario({
    id: 'Q54',
    title: 'Duplicate cost recognition across PO payment, subcontract settlement, or petty cash replenishment',
    mutate: (f) => {
      f.duplicateExpenseCandidatesDetected = 2;
    },
    expectCodeRegex: /DUPLICATE_COST_RECOGNITION/,
  });

  qualifyScenario({
    id: 'Q55',
    title: 'Unexplained negative forecast project margin without approved loss-contract override',
    mutate: (f) => {
      f.forecastProfit = -450000;
    },
    expectCodeRegex: /UNEXPLAINED_NEGATIVE_MARGIN_REVIEW/,
  });

  const qualifiedPassed = results.filter((r) => r.verdict === 'QUALIFIED_PASS').length;
  const gaps = results.filter((r) => r.verdict !== 'QUALIFIED_PASS');
  const receipt = {
    executedAt: new Date().toISOString(),
    scope: 'Section 62.18 V1.2 Supplemental — Financial & Cost-Layer Integrity Controlled Failure Qualification (Q46-Q55)',
    isolatedFixtureMode: true,
    activeWalkthroughUntouched: true,
    productionUntouched: true,
    totalScenarios: results.length,
    qualifiedPassed,
    assuranceGaps: gaps.length,
    verdict: gaps.length === 0 ? 'PASS' : 'FAIL',
    results,
  };
  return receipt;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const receipt = runQualificationQ46ToQ55();
  fs.mkdirSync(path.dirname(OUT_RECEIPT), { recursive: true });
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.verdict !== 'PASS') process.exit(1);
}
