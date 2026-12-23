#!/usr/bin/env node
/**
 * Self-test proving Section 62.18.8 §8 anti-false-positive assurance guards
 * genuinely reject every prohibited false-positive pattern.
 */
import assert from 'node:assert/strict';
import {
  assertNumericReconciliation,
  validateOperationalTestRecord,
  StrictAssuranceRecorder,
} from './assurance-guard-lib.mjs';

const baseValidBrowser = {
  testId: 'GUARD-SAMPLE-01',
  title: 'Valid browser transaction sample',
  actorRole: 'PROJECT_DIRECTOR',
  environmentId: 'qa-e2e-v11-verify / br-ephemeral',
  buildSha: '197af9eb2ba45cf7f0212ec04f2d94e2b38c1f59',
  transactionRef: 'ACC-001',
  expectedResult: 'Status transitions from FOR_REVIEW to APPROVED and persists after reload',
  actualResult: 'Status transitioned to APPROVED (PHP 540,000.00) and persisted after reload',
  verificationMethod: 'PLAYWRIGHT_BROWSER_UI_AND_DB_RECONCILIATION',
  mutationOrigin: 'BROWSER_UI',
  beforeState: { status: 'FOR_REVIEW', boqQty: 0 },
  afterState: { status: 'APPROVED', boqQty: 8 },
  persistenceConfirmed: true,
  auditEvidence: [{ id: 'aud_1', actionType: 'ACCOMPLISHMENT_APPROVED', userId: 'qa_dir' }],
  requireAuditEvidence: true,
  browserEvidence: {
    uiActions: ['click btn-approve', 'reload page'],
    reloadedAfterMutation: true,
    finalUrl: 'https://one-systems-erp-git-qa-e2e-v11-verify-jburns2372-sys-projects.vercel.app/accomplishments',
  },
  numericChecks: [{ label: 'approvedAmount', expected: 540000, actual: 540000 }],
  classification: 'HOSTED_BROWSER_TRANSACTION_PASS',
};

const checks = [];
function runGuardCheck(id, description, fn) {
  fn();
  checks.push({ id, description, status: 'PASS' });
  console.log(`[GUARD SELF-TEST PASS] ${id}: ${description}`);
}

runGuardCheck('FG-01', 'Accepts fully evidenced HOSTED_BROWSER_TRANSACTION_PASS record', () => {
  const rec = validateOperationalTestRecord(baseValidBrowser);
  assert.equal(rec.classification, 'HOSTED_BROWSER_TRANSACTION_PASS');
});

runGuardCheck('FG-02', 'Rejects unconditional PASS with empty beforeState/afterState', () => {
  assert.throws(
    () => validateOperationalTestRecord({ ...baseValidBrowser, beforeState: {}, afterState: {} }),
    /ASSURANCE_GUARD_UNCONDITIONAL_PASS_REJECTED/
  );
});

runGuardCheck('FG-03', 'Rejects promoting STATIC_LABEL_CHECK into HOSTED_BROWSER_TRANSACTION_PASS', () => {
  assert.throws(
    () => validateOperationalTestRecord({ ...baseValidBrowser, verificationMethod: 'STATIC_LABEL_CHECK' }),
    /ASSURANCE_GUARD_STATIC_PROMOTION_REJECTED/
  );
});

runGuardCheck('FG-04', 'Rejects DIRECT_SQL business transaction substitution in transactional pass', () => {
  assert.throws(
    () => validateOperationalTestRecord({ ...baseValidBrowser, mutationOrigin: 'DIRECT_SQL', classification: 'HOSTED_API_TRANSACTION_PASS' }),
    /ASSURANCE_GUARD_DIRECT_SQL_MUTATION_REJECTED/
  );
});

runGuardCheck('FG-05', 'Rejects fake HOSTED_BROWSER_TRANSACTION_PASS without reload persistence', () => {
  assert.throws(
    () =>
      validateOperationalTestRecord({
        ...baseValidBrowser,
        browserEvidence: { uiActions: ['click'], reloadedAfterMutation: false, finalUrl: 'https://example.test' },
      }),
    /ASSURANCE_GUARD_FAKE_BROWSER_PASS_REJECTED/
  );
});

runGuardCheck('FG-06', 'Rejects generic audit boolean instead of concrete AuditLog ID/actionType', () => {
  assert.throws(
    () => validateOperationalTestRecord({ ...baseValidBrowser, auditEvidence: { exists: true } }),
    /ASSURANCE_GUARD_MISSING_AUDIT_EVIDENCE/
  );
});

runGuardCheck('FG-07', 'Rejects unexplained numerical variance > 0.01', () => {
  assert.throws(
    () => assertNumericReconciliation(540000, 540010, 0.01, 'approvedAmount'),
    /ASSURANCE_GUARD_NUMERIC_VARIANCE_REJECTED/
  );
});

runGuardCheck('FG-08', 'StrictAssuranceRecorder rejects invalid classification string', () => {
  const r = new StrictAssuranceRecorder({ suiteId: 'SELF_TEST', environmentId: 'local', buildSha: 'test' });
  assert.throws(
    () => r.record({ ...baseValidBrowser, classification: 'UNSUPPORTED_PASS' }),
    /ASSURANCE_GUARD_INVALID_CLASSIFICATION/
  );
});

console.log(`\n[ASSURANCE_FALSE_POSITIVE_CONTROLS_VERIFIED] ${checks.length}/${checks.length} negative & positive guard checks PASSED.`);
