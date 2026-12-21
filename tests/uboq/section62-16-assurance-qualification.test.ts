import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { verifyFrozenBaseline } from '../../scripts/assurance/change-impact-and-health.mjs';
import {
  MANDATORY_G10_CHECKS,
  evaluateReleaseGate,
  runReleaseGateRehearsal,
} from '../../scripts/assurance/release-gate-enforcer.mjs';

const REPO_ROOT = process.cwd();
const RECEIPT_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-16-qualification-receipt.json');
const REGISTER_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'master-functional-assurance-register.json');

test('Section 62.16: 13/13 frozen R2 baseline source files maintain exact LF-SHA256 integrity', () => {
  const frozen = verifyFrozenBaseline(REPO_ROOT);
  assert.equal(frozen.total, 13);
  assert.equal(frozen.ok, 13);
  assert.equal(frozen.fail, 0);
  assert.deepEqual(frozen.mismatches, []);
});

test('Section 62.16: release-gate-enforcer rejects FAIL, MISSING, SKIPPED and CANCELLED mandatory checks', () => {
  const allPass = Object.fromEntries(
    MANDATORY_G10_CHECKS.map((c) => [c.id, { status: 'PASS', detail: 'Verified' }])
  );
  const passRes = evaluateReleaseGate(allPass);
  assert.equal(passRes.decision, 'ALLOW_G10_TECHNICAL_PROMOTION');
  assert.equal(passRes.technicalGatePassed, true);
  assert.equal(passRes.productionDeployAuthorized, false);

  // Missing mandatory check must NEVER be treated as PASS
  const missingOne = { ...allPass };
  delete missingOne.CONTROLLED_FAILURE_QUALIFICATION_Q01_Q30;
  const missingRes = evaluateReleaseGate(missingOne);
  assert.equal(missingRes.decision, 'BLOCKED');
  assert.equal(missingRes.counts.MISSING, 1);

  // Skipped and Cancelled checks must BLOCK promotion
  const skippedCancelled = {
    ...allPass,
    MANDATORY_NEXT_ACTION_HANDOFFS: { status: 'SKIPPED', detail: 'Skipped' },
    INDEPENDENT_DELTA_SECURITY_AND_REGRESSIONS: { status: 'CANCELLED', detail: 'Cancelled' },
  };
  const scRes = evaluateReleaseGate(skippedCancelled);
  assert.equal(scRes.decision, 'BLOCKED');
  assert.equal(scRes.counts.SKIPPED, 1);
  assert.equal(scRes.counts.CANCELLED, 1);

  // Critical FAIL must BLOCK promotion
  const failedFin = {
    ...allPass,
    FINANCIAL_AND_INVENTORY_RECONCILIATION: { status: 'FAIL', detail: 'PHP 1.00 unexplained variance' },
  };
  const failRes = evaluateReleaseGate(failedFin);
  assert.equal(failRes.decision, 'BLOCKED');
  assert.equal(failRes.counts.FAIL, 1);
});

test('Section 62.16: non-deploying release gate rehearsal (A/B/C/D) passes end-to-end', async () => {
  const baseline = Object.fromEntries(
    MANDATORY_G10_CHECKS.map((c) => [c.id, { status: 'PASS', detail: 'Verified' }])
  );
  const rehearsal = await runReleaseGateRehearsal(baseline);
  assert.equal(rehearsal.verdict, 'PASS');
  assert.equal(rehearsal.productionUntouched, true);
  assert.equal(rehearsal.scenarios.A_knownGoodCandidate.decision, 'ALLOW_G10_TECHNICAL_PROMOTION');
  assert.equal(rehearsal.scenarios.B_deliberatelyFailingCandidate.decision, 'BLOCKED');
  assert.equal(rehearsal.scenarios.C_missingSkippedCancelledEvidence.decision, 'BLOCKED');
  assert.equal(rehearsal.scenarios.D_restoredCandidate.decision, 'ALLOW_G10_TECHNICAL_PROMOTION');
});

test('Section 62.16: qualification receipt records 30/30 qualified Q01-Q30 scenarios with 0 assurance gaps', () => {
  assert.equal(fs.existsSync(RECEIPT_PATH), true, 'Expected docs/uboq/section62-16-qualification-receipt.json');
  const receipt = JSON.parse(fs.readFileSync(RECEIPT_PATH, 'utf8'));
  assert.equal(receipt.verdict, 'PASS');
  assert.equal(receipt.applicableScenarios, 30);
  assert.equal(receipt.qualifiedPassed, 30);
  assert.equal(receipt.assuranceGaps, 0);
  assert.equal(receipt.releaseGateRehearsal.verdict, 'PASS');
  const ids = new Set((receipt.scenarios || []).map((s: any) => s.scenarioId));
  for (let i = 1; i <= 30; i++) {
    const id = `Q${String(i).padStart(2, '0')}`;
    assert.equal(ids.has(id), true, `Missing qualification scenario ${id}`);
  }
});

test('Section 62.16: Master Functional Assurance Register exposes all 8 Section 62.16 coverage metrics', () => {
  const reg = JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8'));
  assert.ok(reg.section62_16CoverageMetrics, 'Missing section62_16CoverageMetrics');
  const required = [
    'A_approvedRequirementTraceability',
    'B_functionalAcceptance',
    'C_automatedTestCoverage',
    'D_controlledFailureDetection',
    'E_mandatoryReleaseEnforcement',
    'F_financialReconciliation',
    'G_crossProjectIntegrity',
    'H_runtimeMonitoring',
  ];
  for (const key of required) {
    const m = reg.section62_16CoverageMetrics[key];
    assert.ok(m && typeof m.numerator === 'number' && typeof m.denominator === 'number' && m.evidence, `Invalid metric ${key}`);
  }
});

test('Section 62 reconciliation: official BL-001 baseline activation promotes Project status PLANNING -> ACTIVE', () => {
  const gatewaySrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'lib', 'services', 'schedule-gateway.ts'), 'utf8');
  assert.match(gatewaySrc, /tx\.project\.updateMany\(\{\s*where:\s*\{\s*id:\s*projectId,\s*status:\s*'PLANNING'\s*\},\s*data:\s*\{\s*status:\s*'ACTIVE'\s*\}/);
});
