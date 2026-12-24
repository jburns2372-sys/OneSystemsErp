/**
 * Section 63 V2.1 — Workstream 63.6 Universal Access Governance
 * Platform-only role guards, OOO Proxy Approval validation, SoD Conflict Detector,
 * Effective-Permissions Debugger, and Privileged-Role MFA policy.
 */

export const PLATFORM_ONLY_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PLATFORM_SOC_ADMIN',
]);

export const MFA_REQUIRED_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMINISTRATOR',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'FINANCE_OFFICER',
  'ACCOUNTANT',
  'PROJECT_ACCOUNTANT',
  'PAYROLL_MASTER',
  'COMPANY_ADMIN',
  'TENANT_OWNER',
  'TENANT_ADMIN',
]);

export interface SodConflict {
  readonly severity: 'BLOCK' | 'WARNING';
  readonly code: string;
  readonly roles: [string, string];
  readonly message: string;
}

const BUILTIN_SOD_CONFLICTS: ReadonlyArray<SodConflict> = [
  {
    severity: 'BLOCK',
    code: 'SOD_PO_REQUESTER_APPROVER',
    roles: ['PURCHASING_OFFICER', 'PROJECT_DIRECTOR'],
    message: 'Segregation of Duties conflict: Purchasing Officer cannot simultaneously hold Project Director final PO approval authority.',
  },
  {
    severity: 'BLOCK',
    code: 'SOD_PAYROLL_PREPARER_RELEASER',
    roles: ['PAYROLL_OFFICER', 'FINANCE_OFFICER'],
    message: 'Segregation of Duties conflict: Payroll preparer cannot also act as Finance bank disbursement releaser.',
  },
  {
    severity: 'WARNING',
    code: 'SOD_WAREHOUSE_COST_CONTROL',
    roles: ['WAREHOUSEMAN', 'COST_OFFICER'],
    message: 'Reviewable SoD warning: Inventory custodian paired with Cost Officer adjustment authority.',
  },
];

export function isPlatformOnlyRole(roleCode: string): boolean {
  return PLATFORM_ONLY_ROLES.has(roleCode.trim().toUpperCase());
}

export function isMfaRequiredForRole(roleCode: string): boolean {
  return MFA_REQUIRED_ROLES.has(roleCode.trim().toUpperCase());
}

export function detectSodConflicts(assignedRoleCodes: string[]): SodConflict[] {
  const normalized = new Set(assignedRoleCodes.map((r) => r.trim().toUpperCase()));
  return BUILTIN_SOD_CONFLICTS.filter(
    (rule) => normalized.has(rule.roles[0]) && normalized.has(rule.roles[1])
  );
}

export function validateProxyDelegation(params: {
  delegatorUserId: string;
  proxyUserId: string;
  delegatorMaxLimit: number;
  requestedLimit: number;
  validFrom: Date;
  validTo: Date;
  existingReverseDelegation?: boolean;
}): { ok: true } | { ok: false; code: string; error: string } {
  if (params.delegatorUserId === params.proxyUserId) {
    return { ok: false, code: 'PROXY_SELF_DELEGATION_BLOCKED', error: 'Self-delegation is prohibited.' };
  }
  if (params.existingReverseDelegation) {
    return { ok: false, code: 'PROXY_CIRCULAR_DELEGATION_BLOCKED', error: 'Circular proxy delegation is prohibited.' };
  }
  if (params.validTo <= params.validFrom) {
    return { ok: false, code: 'PROXY_INVALID_WINDOW', error: 'Proxy end date must be after start date.' };
  }
  if (params.requestedLimit <= 0 || params.requestedLimit > params.delegatorMaxLimit) {
    return {
      ok: false,
      code: 'PROXY_LIMIT_EXCEEDS_DELEGATOR',
      error: 'Proxy approval limit cannot exceed the delegator authorized limit.',
    };
  }
  return { ok: true };
}

export interface EffectivePermissionExplanation {
  readonly allowed: boolean;
  readonly summary: string;
  readonly factors: ReadonlyArray<{
    readonly check: string;
    readonly passed: boolean;
    readonly detail: string;
  }>;
}

export function buildEffectivePermissionExplanation(input: {
  accountActive: boolean;
  tenantMemberActive: boolean;
  companyMemberActive: boolean;
  projectAssigned: boolean;
  roleHasAction: boolean;
  withinApprovalLimit: boolean;
  hasActiveProxy: boolean;
  sodBlocked: boolean;
  mfaSatisfied: boolean;
}): EffectivePermissionExplanation {
  const factors = [
    { check: 'Account Status', passed: input.accountActive, detail: input.accountActive ? 'Active user account' : 'Account is inactive or locked' },
    { check: 'Tenant Membership', passed: input.tenantMemberActive, detail: input.tenantMemberActive ? 'Active tenant membership verified' : 'No active membership in target tenant' },
    { check: 'Legal Company Scope', passed: input.companyMemberActive, detail: input.companyMemberActive ? 'Authorized for target legal company' : 'Not assigned to target legal company' },
    { check: 'Project Scope', passed: input.projectAssigned, detail: input.projectAssigned ? 'Assigned to project or company-wide role' : 'Not assigned to target project' },
    { check: 'Role Permission / Proxy', passed: input.roleHasAction || input.hasActiveProxy, detail: input.roleHasAction ? 'Granted by authoritative RolePermission matrix' : input.hasActiveProxy ? 'Granted via active OOO Proxy Delegation' : 'Action not permitted by assigned role or proxy' },
    { check: 'Approval Threshold', passed: input.withinApprovalLimit, detail: input.withinApprovalLimit ? 'Within authorized transaction limit' : 'Exceeds transaction approval limit' },
    { check: 'Segregation of Duties', passed: !input.sodBlocked, detail: !input.sodBlocked ? 'No blocking SoD conflict' : 'Blocked by Segregation of Duties policy' },
    { check: 'MFA Policy', passed: input.mfaSatisfied, detail: input.mfaSatisfied ? 'MFA requirement satisfied' : 'Privileged role requires MFA enrollment' },
  ];

  const failed = factors.filter((f) => !f.passed);
  return {
    allowed: failed.length === 0,
    summary:
      failed.length === 0
        ? 'Action is PERMITTED under current role, tenant, company, project, limit, and SoD rules.'
        : `Action is DENIED due to: ${failed.map((f) => f.check).join(', ')}.`,
    factors,
  };
}
