import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { getPermissionsForRole, getUserPermissions } from '@/lib/permissions';
import { isSystemAdminRole, resolveAuthorizationAction, type PermissionField } from '@/lib/authorizationActions';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';

export interface ActorSchedulingPermissions {
  canView: boolean;
  canCreate: boolean;
  canEditDraft: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canRecommend: boolean;
  canApprove: boolean;
  canReject: boolean;
  canReturnForCorrection: boolean;
  canRevise: boolean;
  canLock: boolean;
  canExport: boolean;
}

const EMPTY_SCHEDULING_PERMISSIONS: ActorSchedulingPermissions = {
  canView: false,
  canCreate: false,
  canEditDraft: false,
  canSubmit: false,
  canReview: false,
  canRecommend: false,
  canApprove: false,
  canReject: false,
  canReturnForCorrection: false,
  canRevise: false,
  canLock: false,
  canExport: false,
};

function isReadOnlyAccessLevel(accessLevel?: string | null): boolean {
  const norm = (accessLevel || '').trim().toLowerCase();
  return norm === 'view_only' || norm === 'read_only';
}

function hasSchedulingFlag(perms: Record<string, any> | null | undefined, field: PermissionField): boolean {
  if (!perms) return false;
  return perms.Scheduling?.[field] === true || perms.PROJECT_SCHEDULING?.[field] === true;
}

function extractSchedulingPermissions(
  perms: Record<string, any> | null | undefined,
  readOnly: boolean
): ActorSchedulingPermissions {
  const check = (field: PermissionField) =>
    hasSchedulingFlag(perms, field) && (!readOnly || field === 'canView');
  return {
    canView: check('canView'),
    canCreate: check('canCreate'),
    canEditDraft: check('canEditDraft'),
    canSubmit: check('canSubmit'),
    canReview: check('canReview'),
    canRecommend: check('canRecommend'),
    canApprove: check('canApprove'),
    canReject: check('canReject'),
    canReturnForCorrection: check('canReturnForCorrection'),
    canRevise: check('canRevise'),
    canLock: check('canLock'),
    canExport: check('canExport'),
  };
}

export async function getSessionActor() {
  const __session = await verifySession();
  const userId = __session?.id || '';

  if (!userId) {
    throw new Error('UNAUTHORIZED: No active session');
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new Error('UNAUTHORIZED: User not found');
  }

  return { id: user.id, role: user.role, name: user.name, email: user.email, sessionVersion: user.sessionVersion ?? 0 };
}

export async function getActorSchedulingContext(
  actorId: string,
  projectId: string
): Promise<{
  allowed: boolean;
  projectRole?: string;
  isSystemAdmin: boolean;
  accessLevel?: string;
  permissions: ActorSchedulingPermissions;
}> {
  if (!actorId || !projectId) {
    return { allowed: false, isSystemAdmin: false, permissions: { ...EMPTY_SCHEDULING_PERMISSIONS } };
  }
  try {
    const user = await prisma.user.findUnique({
      where: { id: actorId },
      select: { role: true, status: true, lockedUntil: true, sessionVersion: true },
    });
    if (!user || user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > new Date())) {
      return { allowed: false, isSystemAdmin: false, permissions: { ...EMPTY_SCHEDULING_PERMISSIONS } };
    }
    return await withUboqRlsContext(
      { userId: actorId, sessionVersion: user.sessionVersion ?? 0, projectId },
      async () => {
        if (!(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }))) {
          return { allowed: false, isSystemAdmin: false, permissions: { ...EMPTY_SCHEDULING_PERMISSIONS } };
        }
        const permissions = await getUserPermissions(actorId);
        const systemAdmin = isSystemAdminRole(user.role) && permissions.IS_ADMIN === true;
        const assignment = await prisma.projectUserAssignment.findUnique({
          where: { userId_projectId: { userId: actorId, projectId } },
        });
        if (!systemAdmin && (!assignment || String(assignment.assignmentStatus || '').toLowerCase() !== 'active')) {
          return { allowed: false, isSystemAdmin: false, permissions: { ...EMPTY_SCHEDULING_PERMISSIONS } };
        }

        const readOnly = !systemAdmin && isReadOnlyAccessLevel(assignment?.accessLevel);
        const direct = extractSchedulingPermissions(permissions, readOnly);

        let effective = direct;
        if (
          !systemAdmin &&
          assignment &&
          !isSystemAdminRole(assignment.projectRole) &&
          !permissions.IS_GUEST_USER
        ) {
          const projectRolePerms = extractSchedulingPermissions(
            await getPermissionsForRole(assignment.projectRole),
            readOnly
          );
          effective = {
            canView: direct.canView || projectRolePerms.canView,
            canCreate: direct.canCreate || projectRolePerms.canCreate,
            canEditDraft: direct.canEditDraft || projectRolePerms.canEditDraft,
            canSubmit: direct.canSubmit || projectRolePerms.canSubmit,
            canReview: direct.canReview || projectRolePerms.canReview,
            canRecommend: direct.canRecommend || projectRolePerms.canRecommend,
            canApprove: direct.canApprove || projectRolePerms.canApprove,
            canReject: direct.canReject || projectRolePerms.canReject,
            canReturnForCorrection: direct.canReturnForCorrection || projectRolePerms.canReturnForCorrection,
            canRevise: direct.canRevise || projectRolePerms.canRevise,
            canLock: direct.canLock || projectRolePerms.canLock,
            canExport: direct.canExport || projectRolePerms.canExport,
          };
        }

        return {
          allowed: effective.canView,
          projectRole: assignment?.projectRole || (systemAdmin ? user.role : undefined),
          isSystemAdmin: systemAdmin,
          accessLevel: assignment?.accessLevel,
          permissions: effective,
        };
      }
    );
  } catch {
    return { allowed: false, isSystemAdmin: false, permissions: { ...EMPTY_SCHEDULING_PERMISSIONS } };
  }
}

export async function checkSchedulingAccess(
  actorId: string,
  _actorRole: string,
  projectId: string,
  action: string = 'canView'
): Promise<{ allowed: boolean; projectRole?: string }> {
  // _actorRole is a display snapshot, never an authority supplied by the caller.
  const field = resolveAuthorizationAction(action);
  if (!field || !actorId || !projectId) return { allowed: false };
  try {
    const user = await prisma.user.findUnique({
      where: { id: actorId },
      select: { role: true, status: true, lockedUntil: true, sessionVersion: true },
    });
    if (!user || user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > new Date())) {
      return { allowed: false };
    }
    return await withUboqRlsContext(
      { userId: actorId, sessionVersion: user.sessionVersion ?? 0, projectId },
      async () => {
        if (!(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }))) {
          return { allowed: false };
        }
        const permissions = await getUserPermissions(actorId);
        const systemAdmin = isSystemAdminRole(user.role) && permissions.IS_ADMIN === true;
        const assignment = await prisma.projectUserAssignment.findUnique({
          where: { userId_projectId: { userId: actorId, projectId } },
        });
        if (
          !systemAdmin &&
          (!assignment ||
            String(assignment.assignmentStatus || '').toLowerCase() !== 'active' ||
            (isReadOnlyAccessLevel(assignment.accessLevel) && field !== 'canView'))
        ) {
          return { allowed: false };
        }
        // Strictly evaluate canonical Scheduling / PROJECT_SCHEDULING permissions — never
        // inherit unrelated PROJECT_MANAGEMENT write/approve privileges into Scheduling.
        if (hasSchedulingFlag(permissions, field)) {
          return { allowed: true, projectRole: assignment?.projectRole || (systemAdmin ? user.role : undefined) };
        }
        // Project-role grants cannot promote a non-admin into a system admin, or
        // override the guest read-only restriction.
        if (!assignment || isSystemAdminRole(assignment.projectRole) || permissions.IS_GUEST_USER) {
          return { allowed: false };
        }
        const projectPermissions = await getPermissionsForRole(assignment.projectRole);
        return {
          allowed: hasSchedulingFlag(projectPermissions, field),
          projectRole: assignment.projectRole,
        };
      }
    );
  } catch {
    return { allowed: false };
  }
}
