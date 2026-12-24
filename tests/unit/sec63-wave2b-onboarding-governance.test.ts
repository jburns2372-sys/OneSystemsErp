import fs from 'node:fs';
import path from 'node:path';
import {
  computeOnboardingReadinessScore,
  evaluatePcabComplianceAdvisory,
  STARTER_BOQ_COST_CODE_LIBRARY,
  validateLogoUpload,
} from '@/lib/sec63/onboarding';
import {
  buildEffectivePermissionExplanation,
  detectSodConflicts,
  isMfaRequiredForRole,
  isPlatformOnlyRole,
  validateProxyDelegation,
} from '@/lib/sec63/access-governance';

describe('Section 63 V2.1 Wave 2B — Onboarding, Branding, PCAB, Proxy, SoD, Debugger & MFA', () => {
  test('validates logo uploads (PNG/JPG/WebP <= 5 MB) and rejects invalid formats or oversize', () => {
    expect(validateLogoUpload({ mimeType: 'image/png', byteSize: 500_000 }).valid).toBe(true);
    expect(validateLogoUpload({ mimeType: 'image/svg+xml', byteSize: 10_000 }).valid).toBe(false);
    expect(validateLogoUpload({ mimeType: 'image/png', byteSize: 6 * 1024 * 1024 }).valid).toBe(false);
  });

  test('Starter BOQ library covers Civil, Architectural, Structural, and MEPF trades', () => {
    const trades = new Set(STARTER_BOQ_COST_CODE_LIBRARY.map((i) => i.trade));
    expect(trades.has('CIVIL')).toBe(true);
    expect(trades.has('ARCHITECTURAL')).toBe(true);
    expect(trades.has('STRUCTURAL')).toBe(true);
    expect(trades.has('MECHANICAL')).toBe(true);
    expect(trades.has('ELECTRICAL')).toBe(true);
    expect(trades.has('PLUMBING')).toBe(true);
    expect(trades.has('FIRE_PROTECTION')).toBe(true);
  });

  test('PCAB compliance advisory flags expiry and size-range cap breaches without legal overclaim', () => {
    const expired = evaluatePcabComplianceAdvisory({
      pcabExpiryDate: new Date('2026-01-01'),
      pcabSizeRangeCap: 50_000_000,
      activeContractValue: 60_000_000,
      now: new Date('2026-12-25'),
    });
    expect(expired.status).toBe('EXPIRED');
    expect(expired.alerts.length).toBe(2);
    expect(computeOnboardingReadinessScore([1, 2, 3])).toBe(50);
  });

  test('enforces platform-only role separation, MFA policy, SoD conflicts, and OOO proxy rules', () => {
    expect(isPlatformOnlyRole('SUPER_ADMIN')).toBe(true);
    expect(isPlatformOnlyRole('PROJECT_MANAGER')).toBe(false);
    expect(isMfaRequiredForRole('FINANCE_OFFICER')).toBe(true);
    expect(isMfaRequiredForRole('SITE_ENGINEER')).toBe(false);

    const conflicts = detectSodConflicts(['PURCHASING_OFFICER', 'PROJECT_DIRECTOR']);
    expect(conflicts.some((c) => c.severity === 'BLOCK' && c.code === 'SOD_PO_REQUESTER_APPROVER')).toBe(true);

    const selfProxy = validateProxyDelegation({
      delegatorUserId: 'u1',
      proxyUserId: 'u1',
      delegatorMaxLimit: 500_000,
      requestedLimit: 100_000,
      validFrom: new Date('2026-12-25'),
      validTo: new Date('2026-12-30'),
    });
    expect(selfProxy.ok).toBe(false);

    const overLimit = validateProxyDelegation({
      delegatorUserId: 'u1',
      proxyUserId: 'u2',
      delegatorMaxLimit: 100_000,
      requestedLimit: 250_000,
      validFrom: new Date('2026-12-25'),
      validTo: new Date('2026-12-30'),
    });
    expect(overLimit.ok).toBe(false);
  });

  test('effective-permissions debugger explains allowed and denied states clearly', () => {
    const denied = buildEffectivePermissionExplanation({
      accountActive: true,
      tenantMemberActive: true,
      companyMemberActive: true,
      projectAssigned: false,
      roleHasAction: true,
      withinApprovalLimit: true,
      hasActiveProxy: false,
      sodBlocked: false,
      mfaSatisfied: true,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.summary).toContain('Project Scope');
  });

  test('Migration #66 enables FORCE RLS on all 4 Wave 2B tables and seeds BIR 10-year retention rules', () => {
    const sql = fs.readFileSync(
      path.join(
        __dirname,
        '../../prisma/migrations/20261225073000_sec63_wave2b_onboarding_access_governance_privacy/migration.sql'
      ),
      'utf8'
    );
    expect(sql).toContain('ALTER TABLE public."OnboardingWizardState" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."ApprovalProxyDelegation" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."DataSubjectRequest" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public."RetentionPolicyRule" FORCE ROW LEVEL SECURITY;');
    expect(sql).toContain('ret_bir_financial_ledgers');
  });
});
