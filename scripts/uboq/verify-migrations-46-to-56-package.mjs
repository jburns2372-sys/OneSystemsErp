#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.17 (Section 9) — Production Migrations #46-#56 DBA Manifest & Verification
 *
 * Inventories all 56 repository migrations, computes exact LF SHA-256 digests for
 * pending Production migrations #46-#56, verifies Migration #14 provenance gate test,
 * verifies rollback script availability & full 56-migration parity on local PG18 reference DB,
 * and writes `docs/uboq/migrations-46-to-56-dba-manifest.json`.
 *
 * NEVER touches Production or any hosted Neon database.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const MIGS_DIR = path.join(REPO_ROOT, 'prisma', 'migrations');
const ROLLBACKS_DIR = path.join(MIGS_DIR, 'rollbacks');
const OUT_MANIFEST = path.join(REPO_ROOT, 'docs', 'uboq', 'migrations-46-to-56-dba-manifest.json');
const CANONICAL_MIG14_SHA256 = 'a4accf399ceeccd246e98f659dd1057805583e61af247a1a88f6e060a8b2016e';

const m14Gate = require(path.join(REPO_ROOT, 'scripts', 'uboq', 'verify-migration14-provenance-gate.cjs'));
const diskMigsFromGate = m14Gate.loadDiskMigrations();

const allMigDirs = diskMigsFromGate.map((m) => m.migrationName);
const migration14 = allMigDirs.find((n) => n === '20261104193000_add_uboq_engine_and_g01_exc_01') || allMigDirs[13];
const m14Sql = fs.readFileSync(path.join(MIGS_DIR, migration14, 'migration.sql'), 'utf8').replace(/\r\n/g, '\n');
const m14Sha = crypto.createHash('sha256').update(m14Sql, 'utf8').digest('hex');

// Run self-contained deterministic Migration #14 provenance gate verification using actual classifier
function runSelfContainedMigration14GateSelfTest() {
  const prefix39 = diskMigsFromGate.slice(0, 39).map((m) => {
    const lfSql = fs.readFileSync(path.join(REPO_ROOT, m.relPath), 'utf8').replace(/\r\n/g, '\n');
    const lfHash = crypto.createHash('sha256').update(lfSql, 'utf8').digest('hex');
    return { ...m, sha256: lfHash };
  });
  const authority = {
    approved: prefix39.map((m) => ({ relPath: m.relPath, migrationName: m.migrationName, sha256: m.sha256 })),
    originMainCommit: 'd08740b50d2c0eee9110497f247e213c20d0e06e',
    originMainCount: 8,
    releaseBaselineCount: 13,
  };
  const makeRow = (m, idx, overrides = {}) => ({
    migration_name: m.migrationName,
    checksum: m.sha256,
    started_at: new Date(Date.UTC(2026, 10, 1, 0, idx * 2, 0)).toISOString(),
    finished_at: new Date(Date.UTC(2026, 10, 1, 0, idx * 2 + 1, 0)).toISOString(),
    rolled_back_at: null,
    applied_steps_count: 1,
    logs: null,
    ...overrides,
  });

  const c1PreUboq = m14Gate.evaluateTargetLedgerForMigration14(
    prefix39.slice(0, 13).map((m, i) => makeRow(m, i)),
    prefix39,
    authority,
  );
  const c2Canonical = m14Gate.evaluateTargetLedgerForMigration14(
    prefix39.slice(0, 14).map((m, i) => makeRow(m, i)),
    prefix39,
    authority,
  );
  const c3Divergent = m14Gate.evaluateTargetLedgerForMigration14(
    [
      ...prefix39.slice(0, 13).map((m, i) => makeRow(m, i)),
      makeRow(prefix39[13], 13, { checksum: '2b26be208ef667ceb135b97a664a40f0ba73cea0f45c0f5413698d5ce55daa17' }),
    ],
    prefix39,
    authority,
  );
  const c4Incomplete = m14Gate.evaluateTargetLedgerForMigration14(
    [
      ...prefix39.slice(0, 13).map((m, i) => makeRow(m, i)),
      makeRow(prefix39[13], 13, { finished_at: null }),
    ],
    prefix39,
    authority,
  );
  const c5EmptyBlocked = m14Gate.evaluateTargetLedgerForMigration14([], prefix39, authority);

  const checks = {
    diskMigrationsLoadedCleanlySkippingRollbacks: diskMigsFromGate.length === 56 && !allMigDirs.includes('rollbacks'),
    canonicalM14HashMatch: m14Sha === CANONICAL_MIG14_SHA256,
    preUboq13Eligible: c1PreUboq.eligible === true && c1PreUboq.classification === 'ELIGIBLE_PRE_UBOQ_BASELINE',
    canonicalM14Eligible: c2Canonical.eligible === true && c2Canonical.classification === 'ELIGIBLE_CANONICAL_REVIEWED_LINEAGE',
    divergentM14Blocked:
      c3Divergent.eligible === false &&
      c3Divergent.classification === 'BLOCKED_DIVERGENT_MIGRATION14_PROVENANCE' &&
      c3Divergent.evidence?.knownHistoricalDivergence === true,
    incompleteM14Blocked:
      c4Incomplete.eligible === false &&
      c4Incomplete.classification === 'BLOCKED_INCOMPLETE_ROLLED_BACK_OR_FAILED_MIGRATION',
    emptyBaselineBlockedByDefault:
      c5EmptyBlocked.eligible === false &&
      c5EmptyBlocked.classification === 'BLOCKED_EMPTY_BASELINE_REQUIRES_EXPLICIT_APPROVAL',
  };
  return {
    passed: Object.values(checks).every(Boolean),
    checks,
  };
}

const m14SelfTest = runSelfContainedMigration14GateSelfTest();
const m14GateTestPassed = m14SelfTest.passed;

// Reconcile pending Production migrations from #46 (index 45 in 56-migration ledger) through #56
const dbOrderedMigs = execFileSync(
  'docker',
  ['exec', '-i', '-u', 'postgres', 'oserp-training-v11-pg18', 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', 'oserp_training_v11_reference'],
  { input: `SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL ORDER BY started_at ASC, migration_name ASC;`, encoding: 'utf8' }
).trim().split(/\r?\n/).filter(Boolean);

const m46Start = Math.max(0, dbOrderedMigs.length - 11);
const migrations46To56 = dbOrderedMigs.slice(m46Start).map((name, idx) => {
  const num = 46 + idx;
  const sqlPath = path.join(MIGS_DIR, name, 'migration.sql');
  const existsInRepo = fs.existsSync(sqlPath);
  const raw = existsInRepo ? fs.readFileSync(sqlPath, 'utf8').replace(/\r\n/g, '\n') : '';
  const lfSha256 = existsInRepo ? crypto.createHash('sha256').update(raw, 'utf8').digest('hex') : 'MISSING';
  const rollbackFile = path.join(ROLLBACKS_DIR, `${name}.rollback.sql`);
  const hasDedicatedRollback = fs.existsSync(rollbackFile);
  return {
    sequenceNumber: num,
    migrationName: name,
    relativePath: `prisma/migrations/${name}/migration.sql`,
    existsInRepo,
    lfBytes: Buffer.byteLength(raw, 'utf8'),
    lfSha256,
    rollbackStrategy: hasDedicatedRollback
      ? `Dedicated rollback script: prisma/migrations/rollbacks/${name}.rollback.sql + pre-cutover PITR/pg_dump`
      : 'Pre-cutover verified PITR + pg_dump -Fc snapshot restore (forward-only compensating migration model per Migrations #37/#38 ledger guard)',
    hasDedicatedRollbackScript: hasDedicatedRollback,
  };
});

// Verify actual local PG18 56-migration ledger parity (non-destructive read-only)
const dbParityRaw = execFileSync(
  'docker',
  [
    'exec', '-i', '-u', 'postgres', 'oserp-training-v11-pg18', 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', 'oserp_training_v11_reference',
  ],
  {
    input: `
      SELECT json_build_object(
        'appliedMigrationsCount', (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
        'failedOrRolledBackCount', (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL),
        'forceRlsTables', (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity),
        'rlsPolicies', (SELECT count(*)::int FROM pg_policies WHERE schemaname='public'),
        'validatedFks', (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace),
        'm14ChecksumInDb', (SELECT checksum FROM public._prisma_migrations WHERE migration_name = '${migration14}' LIMIT 1)
      );
    `,
    encoding: 'utf8',
  }
).trim();
const dbParity = JSON.parse(dbParityRaw);

const manifest = {
  generatedAt: new Date().toISOString(),
  totalMigrationsInRepo: allMigDirs.length,
  productionBaselineMigrationsOnMain: 13,
  migration14ProvenancePreflight: {
    migrationName: migration14,
    canonicalLfSha256: m14Sha,
    preflightGateScript: 'scripts/uboq/verify-migration14-provenance-gate.cjs',
    preflightSelfTestPassed: m14GateTestPassed,
    preflightSelfTestChecks: m14SelfTest.checks,
    dbLedgerChecksumMatchesCanonical: dbParity.m14ChecksumInDb === m14Sha,
  },
  migrations46To56Count: migrations46To56.length,
  migrations46To56,
  isolatedLocalPg18Parity: dbParity,
  productionExecutionStatus: 'PREPARED_AND_REHEARSED_ONLY_HELD_FOR_G13_DBA_WINDOW',
  trainingDataTransferProhibited: true,
  verdict:
    migrations46To56.length === 11 &&
    migrations46To56.every((m) => m.existsInRepo) &&
    m14GateTestPassed &&
    dbParity.m14ChecksumInDb === m14Sha &&
    dbParity.appliedMigrationsCount === 56 &&
    dbParity.failedOrRolledBackCount === 0 &&
    dbParity.forceRlsTables >= 182
      ? 'PASS'
      : 'FAIL',
};

fs.writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(manifest, null, 2));
if (manifest.verdict !== 'PASS') process.exit(1);
