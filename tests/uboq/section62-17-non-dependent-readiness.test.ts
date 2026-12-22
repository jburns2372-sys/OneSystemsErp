import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

import {
  validateSchedulerConfig,
  runAlwaysOnScheduleSync,
} from '../../scripts/scheduling/always-on-schedule-sync-runner.mjs';
import {
  sealOffHostKeyEscrow,
  runSyntheticSelfTest,
} from '../../scripts/security/offhost-key-escrow-utility.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = process.cwd();

test('Section 62.17: Always-on scheduler enforces least-privilege roles, G12 gate, allowlist, overlap lock, and bounded retries', async () => {
  // 1. Forbidden elevated roles must be blocked
  for (const role of ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PROJECT_DIRECTOR', 'FINANCE_OFFICER']) {
    const check = validateSchedulerConfig({
      environment: 'preview',
      host: 'one-systems-erp.vercel.app',
      actorId: 'svc-1',
      actorRole: role,
      projectIds: ['proj-1'],
      sessionCookie: 'sid=test',
    });
    assert.equal(check.valid, false, `Role ${role} must be rejected`);
    assert.ok(check.errors.some((e: string) => e.startsWith('PROHIBITED_ELEVATED_SCHEDULER_ROLE')));
  }

  // 2. Production execution blocked unless G12 PRODUCTION_SCHEDULE_SYNC_ENABLED='true'
  const prodBlocked = validateSchedulerConfig({
    environment: 'production',
    productionSyncEnabled: 'false',
    host: 'erp.onesystemserp.com',
    actorId: 'svc-schedule-sync',
    actorRole: 'PROJECT_ENGINEER',
    projectIds: ['proj-1'],
    sessionCookie: 'sid=test',
  });
  assert.equal(prodBlocked.valid, false);
  assert.ok(prodBlocked.errors.includes('PRODUCTION_SCHEDULER_NOT_AUTHORIZED_G12'));

  // 3. Unallowlisted host blocked
  const hostBlocked = validateSchedulerConfig({
    environment: 'preview',
    host: 'evil.example.net',
    actorId: 'svc-schedule-sync',
    actorRole: 'PROJECT_ENGINEER',
    projectIds: ['proj-1'],
    sessionCookie: 'sid=test',
  });
  assert.equal(hostBlocked.valid, false);
  assert.ok(hostBlocked.errors.includes('INVALID_OR_UNALLOWLISTED_HOST'));

  // 4. Active overlap lock prevents duplicate run
  const lockPath = path.join(os.tmpdir(), `oserp-test-lock-${crypto.randomBytes(4).toString('hex')}.lock`);
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid }), 'utf8');
  try {
    const skipped = await runAlwaysOnScheduleSync({
      environment: 'preview',
      host: 'one-systems-erp.vercel.app',
      actorId: 'svc-schedule-sync',
      actorRole: 'PROJECT_ENGINEER',
      projectIds: ['proj-1'],
      sessionCookie: 'sid=test',
      lockFilePath: lockPath,
    });
    assert.equal(skipped.verdict, 'SKIPPED_OVERLAP_LOCK_ACTIVE');
  } finally {
    try { fs.unlinkSync(lockPath); } catch {}
  }

  // 5. Retries transient 503 once and verifies FRESH on attempt 2, cleaning up lockfile
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    if (calls === 1) {
      return { ok: false, status: 503, json: async () => ({ error: 'COLD_START' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ verified: true, asOf: '2026-12-22T00:00:00.000Z' }),
    };
  };
  const runLock = path.join(os.tmpdir(), `oserp-test-run-${crypto.randomBytes(4).toString('hex')}.lock`);
  const res = await runAlwaysOnScheduleSync(
    {
      environment: 'preview',
      host: 'one-systems-erp.vercel.app',
      actorId: 'svc-schedule-sync',
      actorRole: 'PROJECT_ENGINEER',
      projectIds: ['proj-alpha'],
      sessionCookie: 'sid=test',
      lockFilePath: runLock,
      baseBackoffMs: 10,
      maxRetries: 3,
    },
    mockFetch as unknown as typeof fetch,
  );
  assert.equal(res.verdict, 'PASS');
  assert.equal(res.verifiedProjects, 1);
  assert.equal(res.projects[0].attempts, 2);
  assert.equal(res.projects[0].status, 'FRESH_VERIFIED');
  assert.equal(fs.existsSync(runLock), false, 'Lockfile must be removed after run');
});

test('Section 62.17: Off-host DR vault key escrow utility passes synthetic round-trip and rejects weak inputs', () => {
  const res = runSyntheticSelfTest();
  assert.equal(res.verdict, 'PASS');
  assert.equal(res.checks.noPlaintextInBundle, true);
  assert.equal(res.checks.fingerprintMatch, true);
  assert.equal(res.checks.roundTripByteParity, true);
  assert.equal(res.checks.wrongPassphraseRejected, true);
  assert.equal(res.checks.tamperedCiphertextRejected, true);
  assert.equal(res.checks.tamperedNamespaceRejected, true);

  assert.throws(
    () => sealOffHostKeyEscrow({ keyHex: 'short', passphrase: 'a-very-strong-passphrase-1234', namespace: 'test-ns' }),
    /INVALID_VAULT_KEY_FORMAT/,
  );
  assert.throws(
    () => sealOffHostKeyEscrow({ keyHex: 'a'.repeat(64), passphrase: 'short', namespace: 'test-ns' }),
    /WEAK_ESCROW_PASSPHRASE/,
  );
});

test('Section 62.17: Payment polling cron route enforces fail-closed timing-safe CRON_SECRET auth with zero dev bypass', async () => {
  const routePath = path.join(REPO_ROOT, 'src', 'app', 'api', 'cron', 'payment-polling', 'route.ts');
  const src = fs.readFileSync(routePath, 'utf8');
  assert.ok(src.includes('timingSafeEqual'), 'Must use timingSafeEqual for CRON_SECRET');
  assert.equal(src.includes('Bypassing for dev'), false, 'Demo/dev bypass comment must remain removed');

  const prevSecret = process.env.CRON_SECRET;
  try {
    const mod = await import('../../src/app/api/cron/payment-polling/route');
    // Unset secret -> fail closed 401
    delete process.env.CRON_SECRET;
    const rUnset = await mod.GET(new Request('http://localhost/api/cron/payment-polling', {
      headers: { authorization: 'Bearer anything' },
    }));
    assert.equal(rUnset.status, 401);

    // Configured secret, missing header -> 401
    process.env.CRON_SECRET = 'sec62-17-test-cron-secret-value';
    const rMissing = await mod.GET(new Request('http://localhost/api/cron/payment-polling'));
    assert.equal(rMissing.status, 401);

    // Configured secret, mismatched bearer -> 401
    const rWrong = await mod.GET(new Request('http://localhost/api/cron/payment-polling', {
      headers: { authorization: 'Bearer wrong-secret' },
    }));
    assert.equal(rWrong.status, 401);
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }
});

test('Section 62.17: Migration #14 provenance gate cleanly loads all disk migrations (>=56) skipping rollbacks/', () => {
  const m14Gate = require(path.join(REPO_ROOT, 'scripts', 'uboq', 'verify-migration14-provenance-gate.cjs'));
  const disk = m14Gate.loadDiskMigrations();
  assert.ok(disk.length >= 56);
  assert.equal(disk.some((m: { migrationName: string }) => m.migrationName === 'rollbacks'), false);
});

test('Section 62.17: All generated readiness receipts, G11 payload, and Production/DR runbook are valid PASS artifacts', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/section62-17-baseline-activation-receipt.json'), 'utf8'));
  assert.equal(baseline.verdict, 'PASS');
  assert.equal(baseline.result.beforeStatus, 'PLANNING');
  assert.equal(baseline.result.afterStatus, 'ACTIVE');
  assert.equal(baseline.result.selfApprovalRejected, true);

  const monitor = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/section62-17-monitoring-receipt.json'), 'utf8'));
  assert.equal(monitor.verdict, 'PASS');

  const closeout = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/section62-17-project-closeout-receipt.json'), 'utf8'));
  assert.equal(closeout.verdict, 'PASS');
  assert.equal(closeout.projectCloseoutSummary.length, 2);
  assert.ok(closeout.projectCloseoutSummary.every((p: { status: string; unpaid_ap_count: number }) => p.status === 'COMPLETED' && p.unpaid_ap_count === 0));
  assert.equal(closeout.financialReconciliationVerdict, 'PASS');
  assert.equal(closeout.unexplainedFinancialVariancePhp, 0);

  const dbaManifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/migrations-46-to-56-dba-manifest.json'), 'utf8'));
  assert.equal(dbaManifest.verdict, 'PASS');
  assert.equal(dbaManifest.migrations46To56Count, 11);
  assert.equal(dbaManifest.isolatedLocalPg18Parity.appliedMigrationsCount, 56);
  assert.ok(dbaManifest.isolatedLocalPg18Parity.forceRlsTables >= 182);

  const g11Payload = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/github-branch-protection-g11-payload.json'), 'utf8'));
  assert.ok(
    g11Payload.apiPayload.required_status_checks.contexts.includes('Mandatory G10 Assurance, Frozen Baseline & Release Gate Enforcement'),
  );

  const runbook = fs.readFileSync(path.join(REPO_ROOT, 'docs/uboq/production-cutover-and-dr-runbook.md'), 'utf8');
  assert.ok(runbook.includes('NEVER'));
  assert.ok(runbook.includes('offhost-key-escrow-utility.mjs'));
  assert.ok(runbook.includes('migrations-46-to-56-dba-manifest.json'));
});
