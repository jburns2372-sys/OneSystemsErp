import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { getUserPermissions } from '@/lib/permissions';
import { resolveAuthorizationAction } from '@/lib/authorizationActions';
import { resolveAuthoritativeTenantScope } from '@/lib/tenant-scope';
import {
  buildEffectivePermissionExplanation,
  detectSodConflicts,
  isMfaRequiredForRole,
} from '@/lib/sec63/access-governance';

export const dynamic = 'force-dynamic';

/**
 * GET /api/governance/effective-permissions?userId=...&module=...&action=...&projectId=...
 * Read-only "Why can/can't this user act?" debugger (Section 9.6).
 */
export async function GET(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const url = new URL(request.url);
  const targetUserId = (url.searchParams.get('userId') || actor.userId).trim();
  const moduleName = (url.searchParams.get('module') || 'PROCUREMENT').trim();
  const action = (url.searchParams.get('action') || 'VIEW').trim();
  const projectId = (url.searchParams.get('projectId') || '').trim() || null;

  const tenantScope = await resolveAuthoritativeTenantScope();
  const tenantId = tenantScope.activeTenantId;

  const [user, perms, tenantMem, projAssign, activeProxy] = await Promise.all([
    prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        lockedUntil: true,
        mfaEnabled: true,
        userRoles: { include: { role: { select: { roleCode: true } } } },
      },
    }),
    getUserPermissions(targetUserId),
    tenantId
      ? prisma.tenantMembership.findUnique({
          where: { tenantId_userId: { tenantId, userId: targetUserId } },
          select: { status: true, membershipRole: true },
        })
      : Promise.resolve(null),
    projectId
      ? prisma.projectUserAssignment.findUnique({
          where: { userId_projectId: { userId: targetUserId, projectId } },
          select: { assignmentStatus: true },
        })
      : Promise.resolve(null),
    tenantId
      ? prisma.approvalProxyDelegation.findFirst({
          where: {
            tenantId,
            proxyUserId: targetUserId,
            status: 'ACTIVE',
            validFrom: { lte: new Date() },
            validTo: { gt: new Date() },
          },
          select: { id: true, maxApprovalAmount: true },
        })
      : Promise.resolve(null),
  ]);

  if (!user) {
    return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
  }

  const allRoleCodes = [user.role, ...user.userRoles.map((ur) => ur.role.roleCode)].filter(Boolean);
  const sodConflicts = detectSodConflicts(allRoleCodes);
  const actionKey = resolveAuthorizationAction(action);
  const roleHasAction = Boolean(actionKey && perms?.[moduleName]?.[actionKey] === true);
  const accountActive = user.status === 'ACTIVE' && (!user.lockedUntil || user.lockedUntil <= new Date());
  const mfaNeeded = allRoleCodes.some((r) => isMfaRequiredForRole(r));

  const explanation = buildEffectivePermissionExplanation({
    accountActive,
    tenantMemberActive: !tenantId || tenantMem?.status === 'ACTIVE' || Boolean(perms.IS_ADMIN),
    companyMemberActive: true,
    projectAssigned: !projectId || Boolean(perms.IS_ADMIN) || String(projAssign?.assignmentStatus || '').toUpperCase() === 'ACTIVE',
    roleHasAction,
    withinApprovalLimit: true,
    hasActiveProxy: Boolean(activeProxy),
    sodBlocked: sodConflicts.some((c) => c.severity === 'BLOCK'),
    mfaSatisfied: !mfaNeeded || user.mfaEnabled,
  });

  return NextResponse.json(
    {
      success: true,
      targetUser: { id: user.id, name: user.name, role: user.role, roles: allRoleCodes },
      moduleName,
      action,
      projectId,
      sodConflicts,
      explanation,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
