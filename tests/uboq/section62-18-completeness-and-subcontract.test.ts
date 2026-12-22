import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TRN_A_ID,
  TRN_B_ID,
  CLASSIFICATIONS,
  evaluateBusinessScenarioCompleteness,
} from '../../scripts/assurance/business-scenario-completeness-auditor.mjs';
import { runQualificationQ31ToQ45 } from '../../scripts/assurance/qualify-completeness-q31-q45.mjs';
import {
  buildAuthoritativeMigrationManifest,
  validateMigrationExecutionPlan,
} from '../../scripts/uboq/verify-migration-rollout-plan.mjs';

const REPO_ROOT = process.cwd();

test('Section 62.18: Q31-Q45 controlled failure qualification passes 15/15 with 0 assurance gaps', () => {
  const res = runQualificationQ31ToQ45();
  assert.equal(res.verdict, 'PASS');
  assert.equal(res.applicableScenarios, 15);
  assert.equal(res.qualifiedPassed, 15);
  assert.equal(res.assuranceGaps, 0);
  const ids = new Set(res.scenarios.map((s) => s.scenarioId));
  for (let i = 31; i <= 45; i++) {
    assert.equal(ids.has(`Q${i}`), true, `Missing Q${i}`);
  }
});

test('Section 62.18: Production health mode NEVER requires synthetic training records and rejects training contamination', () => {
  const genuineProd = {
    projects: [{ id: 'prod-1', name: 'PGH HVAC Modernization', status: 'ACTIVE', contractAmount: 43106674.89 }],
    byProject: [{ projectId: 'prod-1', name: 'PGH HVAC Modernization', status: 'ACTIVE', contractAmount: 43106674.89, subcontract_packages: 0 }],
    global: {},
  };
  const prodClean = evaluateBusinessScenarioCompleteness(genuineProd, { mode: 'production-health' });
  assert.equal(prodClean.verdict, 'PASS');

  const contaminatedProd = {
    projects: [{ id: TRN_A_ID, name: 'Northpoint Training Commercial Building', status: 'ACTIVE', contractAmount: 11200000 }],
    byProject: [{ projectId: TRN_A_ID, name: 'Northpoint Training Commercial Building', status: 'ACTIVE', contractAmount: 11200000 }],
    global: {},
  };
  const prodBad = evaluateBusinessScenarioCompleteness(contaminatedProd, { mode: 'production-health' });
  assert.equal(prodBad.verdict, 'FAIL');
  assert.equal(prodBad.defects[0].code, 'PROD_SYNTHETIC_TRAINING_CONTAMINATION');
});

test('Section 62.18: Migration rollout plan guard reconciles Prod (#14-#58), Preview (#46-#58) & rejects conflicting plans (Q45)', () => {
  const manifest = buildAuthoritativeMigrationManifest();
  assert.equal(manifest.verdict, 'PASS');
  assert.equal(manifest.totalMigrationsInRepo, 58);
  assert.equal(manifest.targetEnvironments.PRODUCTION_DEPLOYED_C9240741.pendingRange, '#14-#58');
  assert.equal(manifest.targetEnvironments.RECOVERED_PREVIEW_LITTLE_DUST.pendingRange, '#46-#58');

  // Conflicting Production plan proposing #46-#58 must be BLOCKED
  const badProd = validateMigrationExecutionPlan({
    targetEnvironment: 'PRODUCTION_DEPLOYED_C9240741',
    proposedStartSeq: 46,
    proposedEndSeq: 58,
    includesMigration14Preflight: true,
    manifest,
  });
  assert.equal(badProd.valid, false);
  assert.equal(badProd.verdict, 'BLOCKED');

  // Replaying already-applied #14-#58 on Preview (#1-#45 already applied) must be BLOCKED
  const replayPreview = validateMigrationExecutionPlan({
    targetEnvironment: 'RECOVERED_PREVIEW_LITTLE_DUST',
    proposedStartSeq: 14,
    proposedEndSeq: 58,
    includesMigration14Preflight: false,
    manifest,
  });
  assert.equal(replayPreview.valid, false);
  assert.equal(replayPreview.verdict, 'BLOCKED');

  // Valid Production plan #14-#58 with M14 preflight passes
  const goodProd = validateMigrationExecutionPlan({
    targetEnvironment: 'PRODUCTION_DEPLOYED_C9240741',
    proposedStartSeq: 14,
    proposedEndSeq: 58,
    includesMigration14Preflight: true,
    manifest,
  });
  assert.equal(goodProd.valid, true);
});

test('Section 62.18: Migrations #57 and #58 forward & rollback SQL preserve H02 ordinary-write protection, SoD, and Neon BYPASSRLS compat', () => {
  const fwdPath = path.join(REPO_ROOT, 'prisma/migrations/20261222090000_section62_18_governed_subcontract_rpcs/migration.sql');
  const rbPath = path.join(REPO_ROOT, 'prisma/migrations/rollbacks/20261222090000_section62_18_governed_subcontract_rpcs.rollback.sql');
  const fwd = fs.readFileSync(fwdPath, 'utf8');
  const rb = fs.readFileSync(rbPath, 'utf8');
  assert.ok(fwd.includes('phase9_create_governed_subcontract_package'));
  assert.ok(fwd.includes('H02_SUBCONTRACT_SELF_APPROVAL_DENIED'));
  assert.ok(fwd.includes('H02_FOREIGN_AWARDED_ITEM_DENIED'));
  assert.ok(fwd.includes('uboq_h02_ordinary_allowed'));
  assert.ok(rb.includes('DROP FUNCTION IF EXISTS public.phase9_create_governed_subcontract_package'));

  const fwd58Path = path.join(REPO_ROOT, 'prisma/migrations/20261222093000_section62_18_neon_rls_owner_compat/migration.sql');
  const rb58Path = path.join(REPO_ROOT, 'prisma/migrations/rollbacks/20261222093000_section62_18_neon_rls_owner_compat.rollback.sql');
  const fwd58 = fs.readFileSync(fwd58Path, 'utf8');
  const rb58 = fs.readFileSync(rb58Path, 'utf8');
  assert.ok(fwd58.includes('rolbypassrls'));
  assert.ok(fwd58.includes("current_user IN ('oserp_migrations_owner', 'neondb_owner', 'postgres')"));
  assert.ok(rb58.includes('20261222093000_section62_18_neon_rls_owner_compat'));

  const rehearsalReceipt = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/section62-18-migration57-rehearsal-receipt.json'), 'utf8')
  );
  assert.equal(rehearsalReceipt.verdict, 'PASS');
  assert.equal(rehearsalReceipt.checks.directOrdinaryInsertStillBlockedH02, true);
  assert.equal(rehearsalReceipt.checks.creatorSelfApprovalBlockedSoD, true);
  assert.equal(rehearsalReceipt.checks.rollbackDroppedFunctionCleanly, true);
});

test('Section 62.18: Zero-record false-pass classifications export all 10 required states', () => {
  const required = [
    'PASS_COMPLETE',
    'PASS_VALID_OPEN_STATE',
    'PASS_DOCUMENTED_NOT_APPLICABLE',
    'FAIL_MISSING_REQUIRED_DATA',
    'FAIL_INCOMPLETE_TRANSACTION',
    'FAIL_MISSING_HANDOFF',
    'FAIL_FINANCIAL_VARIANCE',
    'FAIL_INCORRECT_ACCEPTANCE',
    'BLOCKED_EXTERNAL_DEPENDENCY',
    'NOT_VERIFIED',
  ];
  for (const k of required) {
    assert.equal(CLASSIFICATIONS[k], k);
  }
  assert.ok(TRN_A_ID && TRN_B_ID);
});
