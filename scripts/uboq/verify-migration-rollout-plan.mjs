#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 (Section 19 & Q45) — Authoritative Migration Rollout Manifest
 * & Deterministic Execution-Plan Consistency Guard
 *
 * Explicitly reconciles EVERY target environment's applied migration prefix vs pending forward
 * migrations so Production (#14-#57 from c9240741 13-mig pre-UBOQ baseline, or #9-#57 from
 * origin/main 8-mig baseline), Recovered Preview (#46-#57 from 45-mig Sec 49 baseline), and
 * Hosted Training (#57 from 56-mig Sec 62 baseline) are NEVER conflated.
 *
 * NEVER touches Production or any hosted Neon database.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const MIGS_DIR = path.join(REPO_ROOT, 'prisma', 'migrations');
const ROLLBACKS_DIR = path.join(MIGS_DIR, 'rollbacks');
const OUT_MANIFEST = path.join(REPO_ROOT, 'docs', 'uboq', 'migration-rollout-plan-manifest.json');
const CANONICAL_MIG14_NAME = '20261104193000_add_uboq_engine_and_g01_exc_01';
const CANONICAL_MIG14_SHA256 = 'a4accf399ceeccd246e98f659dd1057805583e61af247a1a88f6e060a8b2016e';

export function buildAuthoritativeMigrationManifest({ dbContainer = 'oserp-training-v11-pg18', dbName = 'oserp_training_v11_reference' } = {}) {
  const m14Gate = require(path.join(REPO_ROOT, 'scripts', 'uboq', 'verify-migration14-provenance-gate.cjs'));
  const diskMigs = m14Gate.loadDiskMigrations();
  const totalMigrations = diskMigs.length;

  const gitCount = (rev) => {
    try {
      return execFileSync('git', ['ls-tree', '-r', '--name-only', rev, '--', 'prisma/migrations'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      })
        .trim()
        .split(/\r?\n/)
        .filter((p) => p.endsWith('/migration.sql')).length;
    } catch {
      return null;
    }
  };

  const originMainCount = gitCount('origin/main') ?? 8;
  const prodDeployedCount = gitCount('c9240741d0dcd1dc836647fd58f68c22807bb5ab') ?? 13;

  const m14Index = diskMigs.findIndex((m) => m.migrationName === CANONICAL_MIG14_NAME);
  const m14Sql = fs.readFileSync(path.join(MIGS_DIR, CANONICAL_MIG14_NAME, 'migration.sql'), 'utf8').replace(/\r\n/g, '\n');
  const m14LfSha = crypto.createHash('sha256').update(m14Sql, 'utf8').digest('hex');

  // Build ordered catalog using local PG18 applied order + any new repo migrations appended at the end
  let orderedNames = diskMigs.map((m) => m.migrationName);
  let localDbAppliedCount = 0;
  try {
    const dbNames = execFileSync(
      'docker',
      ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', dbName],
      {
        input: `SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY started_at ASC, migration_name ASC;`,
        encoding: 'utf8',
      }
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    localDbAppliedCount = dbNames.length;
    const dbSet = new Set(dbNames);
    const remainingOnDisk = diskMigs.map((m) => m.migrationName).filter((n) => !dbSet.has(n));
    orderedNames = [...dbNames, ...remainingOnDisk];
  } catch {}

  const inventory = orderedNames.map((name, idx) => {
    const sqlPath = path.join(MIGS_DIR, name, 'migration.sql');
    const existsInRepo = fs.existsSync(sqlPath);
    const raw = existsInRepo ? fs.readFileSync(sqlPath, 'utf8').replace(/\r\n/g, '\n') : '';
    const lfSha256 = existsInRepo ? crypto.createHash('sha256').update(raw, 'utf8').digest('hex') : 'MISSING';
    const rbRel = `prisma/migrations/rollbacks/${name}.rollback.sql`;
    const hasDedicatedRollback = fs.existsSync(path.join(REPO_ROOT, rbRel));
    return {
      sequenceNumber: idx + 1,
      migrationName: name,
      relativePath: `prisma/migrations/${name}/migration.sql`,
      existsInRepo,
      lfBytes: Buffer.byteLength(raw, 'utf8'),
      lfSha256,
      hasDedicatedRollbackScript: hasDedicatedRollback,
      rollbackPath: hasDedicatedRollback ? rbRel : null,
    };
  });

  const targetEnvironments = {
    ORIGIN_MAIN_GIT_BASELINE: {
      appliedCount: originMainCount,
      appliedRange: `#1-#${originMainCount}`,
      pendingStartSeq: originMainCount + 1,
      pendingEndSeq: totalMigrations,
      pendingCount: totalMigrations - originMainCount,
      pendingRange: `#${originMainCount + 1}-#${totalMigrations}`,
      requiresMigration14ReadOnlyPreflight: true,
      note: 'Historical origin/main branch contains 8 pre-Phase3 migrations.',
    },
    PRODUCTION_DEPLOYED_C9240741: {
      deployedSha: 'c9240741d0dcd1dc836647fd58f68c22807bb5ab',
      appliedCount: prodDeployedCount,
      appliedRange: `#1-#${prodDeployedCount}`,
      pendingStartSeq: prodDeployedCount + 1,
      pendingEndSeq: totalMigrations,
      pendingCount: totalMigrations - prodDeployedCount,
      pendingRange: `#${prodDeployedCount + 1}-#${totalMigrations}`,
      requiresMigration14ReadOnlyPreflight: true,
      executionStatus: 'PREPARED_ONLY_HELD_FOR_G13_DBA_WINDOW',
      note: 'Production deployed SHA c9240741 contains 13 pre-UBOQ migrations. Run read-only Migration #14 provenance gate against live Production BEFORE applying forward migrations #14-#' + totalMigrations + ' (never replay #1-#13).',
    },
    RECOVERED_PREVIEW_LITTLE_DUST: {
      neonProjectId: 'little-dust-61510840',
      appliedCount: 45,
      appliedRange: '#1-#45',
      pendingStartSeq: 46,
      pendingEndSeq: totalMigrations,
      pendingCount: totalMigrations - 45,
      pendingRange: `#46-#${totalMigrations}`,
      requiresMigration14ReadOnlyPreflight: false,
      executionStatus: 'PRESERVED_UNTOUCHED_SECTION_49_BASELINE',
      note: 'Recovered Preview already applied #1-#45 in Section 49; only #46-#' + totalMigrations + ' are pending if/when promoted.',
    },
    HOSTED_TRAINING_BITTER_WAVE: {
      neonProjectId: 'bitter-wave-87411914',
      appliedCount: 56,
      appliedRange: '#1-#56',
      pendingStartSeq: totalMigrations > 56 ? 57 : null,
      pendingEndSeq: totalMigrations > 56 ? totalMigrations : null,
      pendingCount: Math.max(0, totalMigrations - 56),
      pendingRange: totalMigrations > 56 ? `#57-#${totalMigrations}` : 'NONE',
      requiresMigration14ReadOnlyPreflight: false,
      executionStatus: 'AUTHORIZED_ADDITIVE_TRAINING_UPGRADE_ONLY',
      note: 'Dedicated synthetic training DB has #1-#56 applied; Section 62.18 additive Migration #57 (governed subcontract RPCs) is authorized for non-destructive incremental application.',
    },
  };

  return {
    generatedAt: new Date().toISOString(),
    totalMigrationsInRepo: totalMigrations,
    localReferenceDbAppliedCount: localDbAppliedCount,
    migration14ProvenancePreflight: {
      migrationName: CANONICAL_MIG14_NAME,
      sequenceNumber: m14Index + 1,
      canonicalLfSha256: CANONICAL_MIG14_SHA256,
      diskLfSha256MatchesCanonical: m14LfSha === CANONICAL_MIG14_SHA256,
      purpose: 'READ_ONLY_PROVENANCE_VERIFICATION_BEFORE_PRODUCTION_FORWARD_MIGRATIONS',
      neverReplayAlreadyAppliedMigrations: true,
    },
    targetEnvironments,
    latestMigrations46ToHead: inventory.slice(45),
    verdict:
      totalMigrations >= 57 &&
      m14LfSha === CANONICAL_MIG14_SHA256 &&
      inventory.every((m) => m.existsInRepo)
        ? 'PASS'
        : 'FAIL',
  };
}

/**
 * Deterministic Q45 Preflight Guard:
 * Rejects any migration execution plan whose proposed start/end sequence conflicts with
 * the authoritative pending migration list for the target environment (e.g., claiming
 * Production only needs #46-#56 when Production baseline is #1-#13, or attempting to
 * replay already-applied migrations #1-#45 on Preview).
 */
export function validateMigrationExecutionPlan({
  targetEnvironment,
  proposedStartSeq,
  proposedEndSeq,
  includesMigration14Preflight = true,
  manifest = buildAuthoritativeMigrationManifest(),
}) {
  const envSpec = manifest.targetEnvironments[targetEnvironment];
  const errors = [];
  if (!envSpec) {
    return { valid: false, verdict: 'BLOCKED', code: 'MIG_PLAN_UNKNOWN_TARGET_ENVIRONMENT', errors: [`Unknown targetEnvironment: ${targetEnvironment}`] };
  }
  if (envSpec.pendingCount === 0 && (proposedStartSeq != null || proposedEndSeq != null)) {
    errors.push(`No pending migrations for ${targetEnvironment}, but plan proposed #${proposedStartSeq}-#${proposedEndSeq}`);
  } else if (envSpec.pendingCount > 0) {
    if (proposedStartSeq !== envSpec.pendingStartSeq) {
      errors.push(
        proposedStartSeq < envSpec.pendingStartSeq
          ? `REPLAY_ALREADY_APPLIED_MIGRATIONS: proposed start #${proposedStartSeq} replays already-applied range ${envSpec.appliedRange} for ${targetEnvironment}`
          : `SKIPPED_REQUIRED_MIGRATIONS: proposed start #${proposedStartSeq} skips required pending migrations starting at #${envSpec.pendingStartSeq} (expected ${envSpec.pendingRange}) for ${targetEnvironment}`
      );
    }
    if (proposedEndSeq !== envSpec.pendingEndSeq) {
      errors.push(
        `INCOMPLETE_OR_OUT_OF_RANGE_END_SEQ: proposed end #${proposedEndSeq} conflicts with verified latest migration #${envSpec.pendingEndSeq} for ${targetEnvironment}`
      );
    }
  }
  if (envSpec.requiresMigration14ReadOnlyPreflight && !includesMigration14Preflight) {
    errors.push(`MISSING_MIGRATION14_PROVENANCE_PREFLIGHT: ${targetEnvironment} requires read-only Migration #14 provenance verification prior to forward rollout`);
  }
  return {
    valid: errors.length === 0,
    verdict: errors.length === 0 ? 'PASS' : 'BLOCKED',
    code: errors.length === 0 ? 'MIG_PLAN_CONSISTENT' : 'MIG_PLAN_CONFLICTS_WITH_VERIFIED_MANIFEST',
    targetEnvironment,
    expectedPendingRange: envSpec.pendingRange,
    proposedRange: `#${proposedStartSeq}-#${proposedEndSeq}`,
    errors,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = buildAuthoritativeMigrationManifest();
  fs.writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const prodCheck = validateMigrationExecutionPlan({
    targetEnvironment: 'PRODUCTION_DEPLOYED_C9240741',
    proposedStartSeq: 14,
    proposedEndSeq: manifest.totalMigrationsInRepo,
    includesMigration14Preflight: true,
    manifest,
  });
  const previewCheck = validateMigrationExecutionPlan({
    targetEnvironment: 'RECOVERED_PREVIEW_LITTLE_DUST',
    proposedStartSeq: 46,
    proposedEndSeq: manifest.totalMigrationsInRepo,
    includesMigration14Preflight: false,
    manifest,
  });
  console.log(JSON.stringify({ manifestVerdict: manifest.verdict, totalMigrationsInRepo: manifest.totalMigrationsInRepo, prodCheck, previewCheck }, null, 2));
  if (manifest.verdict !== 'PASS' || !prodCheck.valid || !previewCheck.valid) process.exit(1);
}
