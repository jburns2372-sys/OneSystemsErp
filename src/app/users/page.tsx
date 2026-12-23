import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { getSystemRoles } from '@/app/actions/user';
import UserAccessCenterClient from './UserAccessCenterClient';

export const dynamic = 'force-dynamic';

const ADMIN_DIRECTORY_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PROJECT_DIRECTOR']);

export default async function UsersPage() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }
  if (!ADMIN_DIRECTORY_ROLES.has(actor.role.toUpperCase())) {
    return (
      <div className="erp-card" style={{ maxWidth: '640px', margin: '32px auto' }} data-testid="access-restricted-screen">
        <h1 style={{ margin: '0 0 8px', color: '#fca5a5', fontSize: '1.3rem' }}>ACCESS RESTRICTED</h1>
        <p className="erp-empty-inline">Administrator authority is required to view and manage system users, roles, and permissions.</p>
        <div style={{ marginTop: '12px' }}>
          <Link href="/projects" className="erp-btn erp-btn-secondary erp-btn-sm">Return to Projects</Link>
        </div>
      </div>
    );
  }

  const activeProjectId = (await cookies()).get('activeProjectId')?.value || null;

  // Strictly exclude password, passwordHash, tokens, and secrets!
  const [users, roles, rbacRoles, modules, permissions, assignments, discovered, auditLogs] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        department: true,
        lastLoginAt: true,
        sessionVersion: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    getSystemRoles(),
    prisma.role.findMany({ orderBy: { roleName: 'asc' } }),
    prisma.module.findMany({ orderBy: { moduleName: 'asc' } }),
    prisma.rolePermission.findMany(),
    prisma.projectUserAssignment.findMany({
      select: {
        id: true,
        userId: true,
        projectId: true,
        projectRole: true,
        accessLevel: true,
        assignmentStatus: true,
        dateAssigned: true,
        user: { select: { id: true, name: true, email: true, role: true } },
        project: { select: { id: true, name: true, contractNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    listAuthorizedProjectsBasic(
      prisma,
      { userId: actor.userId, sessionVersion: actor.sessionVersion },
      { fallbackActiveProjectId: activeProjectId, orderByName: true }
    ),
    prisma.auditLog.findMany({
      where: {
        moduleName: { in: ['USER_MANAGEMENT', 'SECURITY', 'RBAC', 'AUTH', 'SYSTEM_ROLES'] },
      },
      select: {
        id: true,
        userId: true,
        userRole: true,
        moduleName: true,
        actionType: true,
        transactionId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }).catch(() => []),
  ]);

  const moduleById = new Map(modules.map((m) => [m.id, m.moduleName]));
  const enrichedPermissions = permissions.map((p: any) => ({
    ...p,
    moduleName: p.moduleName || moduleById.get(p.moduleId) || 'GENERAL',
  }));

  const projects = discovered.projects.map((p) => ({
    id: p.id,
    name: p.name,
    contractNumber: (p as any).contractNumber || null,
    status: p.status || null,
  }));

  return (
    <UserAccessCenterClient
      users={users}
      roles={roles}
      rbacRoles={rbacRoles}
      modules={modules}
      permissions={enrichedPermissions}
      assignments={assignments}
      projects={projects}
      auditLogs={auditLogs}
      currentAdminId={actor.userId}
    />
  );
}
