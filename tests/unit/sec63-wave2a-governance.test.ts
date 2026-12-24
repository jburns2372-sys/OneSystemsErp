jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/prisma', () => ({ prisma: {} }));
jest.mock('@/lib/tenant-scope', () => ({ withTenantRlsContext: jest.fn() }));

import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_BREAK_GLASS_TTL_HOURS,
  MIN_BREAK_GLASS_TTL_HOURS,
  validateBreakGlassTtl,
} from '@/lib/sec63/break-glass';
import { getCurrentPeriodKey, METERING_ENFORCEMENT_MODE } from '@/lib/sec63/usage-metering';
import { PROVISIONING_STEPS, slugifyTenantCode } from '@/lib/sec63/provisioning';

describe('Section 63 V2.1 Wave 2A — Control Center, Break-Glass, Metering & Provisioning', () => {
  test('break-glass TTL enforces strict 1..24 hour bounds', () => {
    expect(MIN_BREAK_GLASS_TTL_HOURS).toBe(1);
    expect(MAX_BREAK_GLASS_TTL_HOURS).toBe(24);
    expect(validateBreakGlassTtl(1)).toBe(1);
    expect(validateBreakGlassTtl(24)).toBe(24);
    expect(() => validateBreakGlassTtl(0)).toThrow('SEC63_BREAK_GLASS_INVALID_TTL');
    expect(() => validateBreakGlassTtl(25)).toThrow('SEC63_BREAK_GLASS_INVALID_TTL');
  });

  test('usage metering is strictly OBSERVE_ONLY and formats YYYY-MM period keys', () => {
    expect(METERING_ENFORCEMENT_MODE).toBe('OBSERVE_ONLY');
    expect(getCurrentPeriodKey(new Date('2026-12-25T00:00:00Z'))).toBe('2026-12');
  });

  test('provisioning state machine includes SECURITY_INITIALIZED before COMPLETED and sanitizes tenant slugs', () => {
    const secIdx = PROVISIONING_STEPS.indexOf('SECURITY_INITIALIZED');
    const doneIdx = PROVISIONING_STEPS.indexOf('COMPLETED');
    expect(secIdx).toBeGreaterThan(-1);
    expect(doneIdx).toBeGreaterThan(secIdx);
    expect(slugifyTenantCode('ABC Builders Corp. (PH)')).toBe('abc-builders-corp-ph');
  });

  test('Migration #65 enables FORCE RLS on all 4 Wave 2A tables with OBSERVE_ONLY constraint', () => {
    const sql = fs.readFileSync(
      path.join(
        __dirname,
        '../../prisma/migrations/20261225070000_sec63_wave2a_control_center_breakglass_metering_provisioning/migration.sql'
      ),
      'utf8'
    );
    expect(sql).toContain('ALTER TABLE public."ContractorRegistration" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."TenantProvisioningRun" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."SupportAccessGrant" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."TenantUsageMetric" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain(`CHECK ("enforcementMode" = 'OBSERVE_ONLY')`);
    expect(sql).toContain('CHECK ("ttlHours" BETWEEN 1 AND 24)');
  });
});
