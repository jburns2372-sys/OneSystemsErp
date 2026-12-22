import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PERMISSION_FIELDS = [
  'canView',
  'canCreate',
  'canEditDraft',
  'canDeleteDraft',
  'canSubmit',
  'canReview',
  'canRecommend',
  'canApprove',
  'canReject',
  'canReturnForCorrection',
  'canCancel',
  'canRevise',
  'canLock',
  'canUnlockWithAuthorization',
  'canReleasePayment',
  'canMarkAsPaid',
  'canUploadAttachment',
  'canDownloadAttachment',
  'canPrint',
  'canExport',
  'canVoidRecord',
  'canViewAuditLogs',
] as const;

const MASTER_ADMIN_MODULES = [
  'DASHBOARD', 'PROJECT_MANAGEMENT', 'AI_COMMAND_CENTER', 'PROCUREMENT', 'INVENTORY',
  'MATERIAL_ISSUANCE', 'FINANCE', 'SUBCONTRACTING', 'ACCOMPLISHMENTS', 'PAYROLL',
  'EQUIPMENT', 'VARIATION_ORDERS', 'REPORTS', 'DOCUMENTS', 'KNOWLEDGE_CENTER',
  'SYSTEM_ROLES', 'SYSTEM_SETTINGS', 'PROJECT_SCHEDULING', 'Scheduling',
  'WORKER_DATABASE', 'DELIVERY_RECEIVING', 'PURCHASE_ORDER', 'PAYMENT_ISSUANCE', 'MATERIAL_REQUEST',
];

const GUEST_BLOCKED_MODULES = new Set(['SYSTEM_ROLES', 'SYSTEM_SETTINGS', 'USERS']);

function isSystemAdminRole(role?: string | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'SYSTEM_ADMIN';
}

function isGuestRole(role?: string | null): boolean {
  return role === 'GUEST_USER' || role === 'GUEST USER';
}

function mergeRolePermissions(
  aggregated: Record<string, any>,
  role: { isActive: boolean; rolePermissions: Array<{ moduleName: string; [key: string]: any }> }
) {
  if (!role.isActive) return;
  for (const rp of role.rolePermissions) {
    const existing = aggregated[rp.moduleName];
    aggregated[rp.moduleName] = {
      ...rp,
      ...Object.fromEntries(
        PERMISSION_FIELDS.map((field) => [field, existing?.[field] === true || (rp as any)[field] === true])
      ),
    };
  }
}

function restrictGuestPermissions(aggregated: Record<string, any>): Record<string, any> {
  // Parity with frontend src/lib/permissions.ts: ONLY configured DB rows survive with canView=true
  // (excluding system admin modules). Never fabricate canView=true on confidential modules or audit logs.
  for (const [mod, row] of Object.entries(aggregated)) {
    if (!row || typeof row !== 'object') continue;
    aggregated[mod] = {
      ...row,
      ...Object.fromEntries(
        PERMISSION_FIELDS.map((field) => [
          field,
          field === 'canView' && row.canView === true && !GUEST_BLOCKED_MODULES.has(mod),
        ])
      ),
    };
  }
  aggregated['IS_ADMIN'] = false;
  aggregated['IS_GUEST_USER'] = true;
  return aggregated;
}

function applySuperAdminFlags(aggregated: Record<string, any>) {
  aggregated['IS_ADMIN'] = true;
  for (const mod of MASTER_ADMIN_MODULES) {
    if (!aggregated[mod]) aggregated[mod] = {};
    for (const field of PERMISSION_FIELDS) {
      aggregated[mod][field] = true;
    }
    // Preserve legacy aliases for backend callers
    aggregated[mod]['canEdit'] = true;
    aggregated[mod]['canDelete'] = true;
  }
}

export async function getUserPermissions(userId: string, simulatedRole?: string) {
  if (!userId) return {};
  const [user, userRoles] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true, lockedUntil: true } }),
    prisma.userRole.findMany({
      where: { userId },
      include: {
        role: {
          include: {
            rolePermissions: true
          }
        }
      }
    })
  ]);

  if (!user || user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > new Date())) {
    return {};
  }

  const primaryRoleCode = user.role === 'SYSTEM_ADMIN' ? 'SUPER_ADMIN' : user.role;
  const primaryRole = primaryRoleCode
    ? await prisma.role.findFirst({
        where: {
          OR: [
            { roleName: primaryRoleCode },
            { roleCode: primaryRoleCode }
          ]
        },
        include: { rolePermissions: true }
      })
    : null;

  // Only active SUPER_ADMIN / SYSTEM_ADMIN roles may simulate another role (parity with frontend).
  if (simulatedRole && isSystemAdminRole(user.role) && primaryRole?.isActive) {
    return getPermissionsForRole(simulatedRole);
  }

  const aggregatedPermissions: Record<string, any> = {};

  if (primaryRole) {
    mergeRolePermissions(aggregatedPermissions, primaryRole);
  }

  for (const ur of userRoles) {
    mergeRolePermissions(aggregatedPermissions, ur.role);
  }

  if (isSystemAdminRole(user.role) && primaryRole?.isActive) {
    applySuperAdminFlags(aggregatedPermissions);
  }

  const isGuestUser =
    isGuestRole(user.role) ||
    userRoles.some((ur) => ur.role.isActive && (isGuestRole(ur.role.roleCode) || isGuestRole(ur.role.roleName)));

  if (isGuestUser) {
    return restrictGuestPermissions(aggregatedPermissions);
  }

  return aggregatedPermissions;
}

export async function getPermissionsForRole(roleCode: string) {
  const aggregatedPermissions: Record<string, any> = {};
  const effectiveRoleCode = roleCode === 'SYSTEM_ADMIN' ? 'SUPER_ADMIN' : roleCode;

  const roleRecord = await prisma.role.findFirst({
    where: { OR: [{ roleName: effectiveRoleCode }, { roleCode: effectiveRoleCode }] },
    include: { rolePermissions: true }
  });

  if (!roleRecord || !roleRecord.isActive) {
    return {};
  }

  mergeRolePermissions(aggregatedPermissions, roleRecord);

  if (isSystemAdminRole(effectiveRoleCode)) {
    applySuperAdminFlags(aggregatedPermissions);
  }

  if (isGuestRole(effectiveRoleCode) || isGuestRole(roleRecord.roleCode) || isGuestRole(roleRecord.roleName)) {
    return restrictGuestPermissions(aggregatedPermissions);
  }

  return aggregatedPermissions;
}

const BACKEND_ACTION_ALIAS: Readonly<Record<string, string>> = {
  canEdit: 'canEditDraft',
  canUpdate: 'canEditDraft',
  canDelete: 'canDeleteDraft',
};

export async function hasPermission(userId: string, moduleName: string, action: string, simulatedRole?: string): Promise<boolean> {
  const permissions = await getUserPermissions(userId, simulatedRole);
  if (permissions.IS_ADMIN) return true;
  if (permissions.IS_GUEST_USER && action !== 'canView') return false;
  const modulePerms = Object.prototype.hasOwnProperty.call(permissions, moduleName) ? permissions[moduleName] : null;
  if (!modulePerms || typeof modulePerms !== 'object') return false;

  if (modulePerms[action] === true) return true;
  const alias = BACKEND_ACTION_ALIAS[action];
  return alias ? modulePerms[alias] === true : false;
}

export async function requirePermission(userId: string, moduleName: string, action: string, simulatedRole?: string) {
  const authorized = await hasPermission(userId, moduleName, action, simulatedRole);
  if (!authorized) {
    throw new Error(`Unauthorized Action: You do not have permission to ${action.replace('can', '')} in the ${moduleName} module.`);
  }
}
