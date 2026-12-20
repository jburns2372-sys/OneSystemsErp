export interface EligibleProjectManager {
  id: string;
  name: string;
  email: string | null;
  role: string;
  department: string | null;
}

export const INELIGIBLE_MANAGER_ROLES = new Set(['GUEST_USER', 'GUEST USER']);
export const MANAGER_ASSIGNMENT_ADMIN_ROLES = new Set([
  'SUPER_ADMIN',
  'SUPER ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
]);

type ManagerPrismaLike = {
  user: {
    findMany: (...args: any[]) => Promise<any[]>;
    findUnique: (...args: any[]) => Promise<any>;
  };
  rolePermission?: {
    findFirst: (...args: any[]) => Promise<any>;
  };
  role?: {
    findFirst: (...args: any[]) => Promise<any>;
  };
};

/**
 * Lists active, unlocked, non-guest registered users eligible to serve as a Project Manager.
 */
export async function listEligibleProjectManagers(
  prisma: Pick<ManagerPrismaLike, 'user'>
): Promise<EligibleProjectManager[]> {
  const now = new Date();
  const rows = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      role: { notIn: Array.from(INELIGIBLE_MANAGER_ROLES) },
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      department: true,
    },
    orderBy: [{ name: 'asc' }, { email: 'asc' }],
  });

  return rows.map((u) => ({
    id: u.id,
    name: (u.name || u.email || 'Unnamed User').trim(),
    email: u.email ?? null,
    role: u.role,
    department: u.department ?? null,
  }));
}

/**
 * Verifies whether the authenticated actor is authorized to assign a Project Manager
 * during project creation or project updates, strictly from authoritative DB permissions.
 */
export async function canActorAssignProjectManager(
  prisma: Pick<ManagerPrismaLike, 'rolePermission' | 'role'>,
  actor: { role: string }
): Promise<boolean> {
  if (!actor?.role || INELIGIBLE_MANAGER_ROLES.has(actor.role)) {
    return false;
  }
  const hasEditGrant = prisma.rolePermission
    ? await prisma.rolePermission.findFirst({
        where: {
          moduleName: 'PROJECT_MANAGEMENT',
          OR: [{ canEditDraft: true }, { canApprove: true }],
          role: { roleCode: actor.role, isActive: true },
        },
        select: { id: true },
      })
    : null;
  if (hasEditGrant) return true;

  if (MANAGER_ASSIGNMENT_ADMIN_ROLES.has(actor.role) && prisma.role) {
    const activeAdmin = await prisma.role.findFirst({
      where: {
        OR: [{ roleCode: actor.role }, { roleName: actor.role }],
        isActive: true,
      },
      select: { id: true },
    });
    return Boolean(activeAdmin);
  }
  return false;
}

/**
 * Server-side validation of a selected Project Manager ID.
 * Rejects unknown, inactive, locked, or guest accounts without mutating any permissions.
 */
export async function validateSelectedProjectManager(
  prisma: Pick<ManagerPrismaLike, 'user'>,
  managerId: string
): Promise<{ manager: EligibleProjectManager } | { error: string }> {
  const trimmed = managerId.trim();
  if (!trimmed) {
    return { error: 'Invalid Project Manager identifier.' };
  }
  const user = await prisma.user.findUnique({
    where: { id: trimmed },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      department: true,
      status: true,
      lockedUntil: true,
    },
  });
  if (!user) {
    return { error: 'Selected Project Manager does not exist.' };
  }
  if (user.status !== 'ACTIVE') {
    return { error: 'Selected Project Manager is inactive and cannot be assigned.' };
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return { error: 'Selected Project Manager account is currently locked and cannot be assigned.' };
  }
  if (INELIGIBLE_MANAGER_ROLES.has(user.role)) {
    return { error: 'Guest accounts are not eligible to be assigned as Project Manager.' };
  }

  return {
    manager: {
      id: user.id,
      name: (user.name || user.email || 'Unnamed User').trim(),
      email: user.email ?? null,
      role: user.role,
      department: user.department ?? null,
    },
  };
}
