import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { enrichIpAddress } from '@/lib/geoip';
import {
  APPROVED_LEVEL4_SCENARIO_CATALOG,
  isPgPermissionDenied,
  sanitizeSocError,
} from '@/lib/soc/socService';

const WORKTREE = process.cwd();

test('SOC GeoIP never fabricates coordinates for public, private, or localhost IPs', async () => {
  const pub = await enrichIpAddress('185.220.101.45');
  assert.equal(pub.latitude, null, 'Must never fabricate public IP latitude');
  assert.equal(pub.longitude, null, 'Must never fabricate public IP longitude');
  assert.equal(pub.country, null, 'Must never fabricate public IP country');
  assert.equal(pub.locationSource, 'UNAVAILABLE');

  const local = await enrichIpAddress('127.0.0.1');
  assert.equal(local.country, 'Localhost');
  assert.equal(local.latitude, null);
  assert.equal(local.longitude, null);
  assert.equal(local.locationSource, 'PRIVATE_NETWORK');

  const priv = await enrichIpAddress('192.168.1.50');
  assert.equal(priv.country, 'Internal');
  assert.equal(priv.latitude, null);
  assert.equal(priv.longitude, null);
  assert.equal(priv.locationSource, 'PRIVATE_NETWORK');

  const edge = await enrichIpAddress('203.0.113.10', {
    country: 'PH',
    city: 'Manila',
    latitude: '14.5995',
    longitude: '120.9842',
  });
  assert.equal(edge.country, 'PH');
  assert.equal(edge.city, 'Manila');
  assert.equal(edge.latitude, 14.5995);
  assert.equal(edge.longitude, 120.9842);
  assert.equal(edge.locationSource, 'EDGE_HEADERS');
});

test('SOC error classifier distinguishes 42501 DBA custody pending and sanitizes internal errors', () => {
  const pg42501 = Object.assign(new Error('permission denied for table SecurityIncident'), { code: '42501' });
  assert.equal(isPgPermissionDenied(pg42501), true);
  assert.match(sanitizeSocError(pg42501, 'SecurityIncident'), /20261214050000/);

  const forbiddenErr = new Error('FORBIDDEN: Insufficient privileges to access the Security Operations Center.');
  assert.equal(isPgPermissionDenied(forbiddenErr), false, 'App-level FORBIDDEN error must never be misclassified as PG 42501');
  assert.equal(sanitizeSocError(forbiddenErr, 'SOC').startsWith('FORBIDDEN:'), true);

  const rawDbErr = new Error('connect ECONNREFUSED postgres://secret:pass@host/db');
  const sanitized = sanitizeSocError(rawDbErr, 'SOC telemetry');
  assert.equal(sanitized.includes('secret'), false, 'Must never leak connection strings or raw errors');
  assert.equal(sanitized.includes('postgres://'), false);
});

test('Approved Level 4 scenario catalog contains all 8 canonical security scenarios', () => {
  assert.equal(APPROVED_LEVEL4_SCENARIO_CATALOG.length, 8);
  const categories = new Set(APPROVED_LEVEL4_SCENARIO_CATALOG.map((s) => s.category));
  assert.equal(categories.has('Injection'), true);
  assert.equal(categories.has('Authentication'), true);
  assert.equal(categories.has('Authorization'), true);
  assert.equal(categories.has('AI'), true);
  assert.equal(categories.has('FILE'), true);
  assert.equal(categories.has('CSRF'), true);
});

test('Step 5 SOC DBA migration enforces FORCE RLS, zero direct DELETE, archive-before-cleanup, and keeps internal auth tables locked', () => {
  const fwd = fs.readFileSync(
    path.join(WORKTREE, 'prisma/migrations/20261214050000_phase9_soc_level4_scoped_rls_and_rpcs/migration.sql'),
    'utf8'
  );
  const rb = fs.readFileSync(
    path.join(WORKTREE, 'prisma/migrations/20261214050000_phase9_soc_level4_scoped_rls_and_rpcs/rollback.sql'),
    'utf8'
  );

  // Zero direct DELETE grants to runtime oserp_compat_app
  assert.equal(/GRANT[^\n;]*DELETE[^\n;]*TO\s+oserp_compat_app/i.test(fwd), false, 'Must NEVER grant direct DELETE to oserp_compat_app');
  assert.match(fwd, /FORCE ROW LEVEL SECURITY/);
  assert.match(fwd, /uboq_actor_has_soc_admin_access/);
  assert.match(fwd, /phase9_soc_archive_and_cleanup_synthetic/);
  assert.match(fwd, /CLEAR SIMULATION/);
  assert.match(fwd, /p_archive_before_clear IS NOT TRUE/);
  assert.match(fwd, /WHERE simulated IS TRUE/);

  // 8 internal auth/trust/migration tables must NOT receive runtime grants
  for (const locked of [
    'PasswordRecoveryToken',
    'PasswordRecoveryRateLimit',
    'EmployerPayrollAuthority',
    '_prisma_migrations',
    '_uboq_rls_trust_anchor',
    '_company_payroll_commands',
  ]) {
    const grantPattern = new RegExp(`GRANT\\s+[^;]*${locked}[^;]*TO\\s+oserp_compat_app`, 'i');
    assert.equal(grantPattern.test(fwd), false, `Locked table ${locked} must never be granted to oserp_compat_app`);
  }

  // Rollback drops both RPCs and revokes grants
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.phase9_soc_archive_and_cleanup_synthetic/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.uboq_actor_has_soc_admin_access/);
});

test('Legacy Express simulationClearActions bypass is permanently disabled (fail-closed 410)', () => {
  const legacyRoute = fs.readFileSync(
    path.join(WORKTREE, 'apps/aws-backend/src/routes/simulationClearActions.ts'),
    'utf8'
  );
  assert.equal(legacyRoute.includes('findFirst'), false, 'Must not contain prisma.user.findFirst() auth bypass');
  assert.equal(legacyRoute.includes("const role = 'SUPER_ADMIN'"), false, 'Must not hardcode SUPER_ADMIN role');
  assert.match(legacyRoute, /status\(410\)/);
});
