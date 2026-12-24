import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { listAuthorizedCompanies, withCompanyRlsContext } from '@/lib/company-scope';
import { getSystemRoles } from '@/app/actions/user';
import UserAccessCenterClient from './UserAccessCenterClient';

export const dynamic = 'force-dynamic';

const FULL_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN']);
const DIRECTOR_TEAM_DIRECTORY_ROLES = new Set(['PROJECT_DIRECTOR']);

export default async function UsersPage() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }
  const roleUpper = actor.role.toUpperCase();
  const isFullAdmin = FULL_ADMIN_ROLES.has(roleUpper);
  const isDirectorReadOnly = !isFullAdmin && DIRECTOR_TEAM_DIRECTORY_ROLES.has(roleUpper);

  if (!isFullAdmin && !isDirectorReadOnly) {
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

  const discovered = await listAuthorizedProjectsBasic(
    prisma,
    { userId: actor.userId, sessionVersion: actor.sessionVersion },
    { fallbackActiveProjectId: activeProjectId, orderByName: true }
  );

  const projects = discovered.projects.map((p) => ({
    id: p.id,
    name: p.name,
    contractNumber: (p as any).contractNumber || null,
    status: p.status || null,
  }));

  // Decision 2 (Section 62.18.9 V5.0): PROJECT_DIRECTOR receives strictly read-only Project Team Directory
  // restricted exclusively to personnel associated with projects the Director is authorized to supervise.
  // Never expose unrelated users, credentials, lastLoginAt/session/lockout security metadata, global permissions, or audit logs.
  if (isDirectorReadOnly) {
    const supervisedPids = projects.map((p) => p.id);
    const perProjectRows = await Promise.all(
      supervisedPids.map((pid) =>
        withUboqRlsContext(
          { projectId: pid, userId: actor.userId, sessionVersion: actor.sessionVersion },
          async () => {
            const [projAssignments, projRow] = await Promise.all([
              prisma.projectUserAssignment.findMany({
                where: { projectId: pid, assignmentStatus: { in: ['active', 'ACTIVE'] } },
                select: {
                  id: true,
                  userId: true,
                  projectId: true,
                  projectRole: true,
                  accessLevel: true,
                  assignmentStatus: true,
                  dateAssigned: true,
                  user: {
                    select: {
                      id: true,
                      name: true,
                      email: true,
                      role: true,
                      status: true,
                      department: true,
                    },
                  },
                  project: { select: { id: true, name: true, contractNumber: true } },
                },
                orderBy: { createdAt: 'desc' },
              }),
              prisma.project.findUnique({
                where: { id: pid },
                select: {
                  manager: {
                    select: {
                      id: true,
                      name: true,
                      email: true,
                      role: true,
                      status: true,
                      department: true,
                    },
                  },
                },
              }),
            ]);
            return { projAssignments, manager: projRow?.manager || null };
          }
        ).catch(() => ({ projAssignments: [], manager: null }))
      )
    );

    const assignments = perProjectRows.flatMap((r) => r.projAssignments);
    const userMap = new Map<string, any>();
    for (const a of assignments) {
      if (a.user && !userMap.has(a.user.id)) {
        userMap.set(a.user.id, a.user);
      }
    }
    for (const r of perProjectRows) {
      if (r.manager && !userMap.has(r.manager.id)) {
        userMap.set(r.manager.id, r.manager);
      }
    }
    const scopedUsers = Array.from(userMap.values()).sort((a, b) =>
      String(a.name || a.email || '').localeCompare(String(b.name || b.email || ''))
    );

    return (
      <UserAccessCenterClient
        users={scopedUsers}
        roles={[]}
        rbacRoles={[]}
        modules={[]}
        permissions={[]}
        assignments={assignments}
        projects={projects}
        auditLogs={[]}
        currentAdminId={actor.userId}
        readOnlyDirectory={true}
      />
    );
  }

  // Strictly exclude password, passwordHash, tokens, and secrets!
  // ProjectUserAssignment is protected by PostgreSQL FORCE RLS — query per authorized project
  // inside signed withUboqRlsContext so real project assignments are accurately reconciled.
  const [users, roles, rbacRoles, modules, permissions, perProjectAssignments, auditLogs, companyDisc, companyAssignments] = await Promise.all([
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
    Promise.all(
      projects.map((p) =>
        withUboqRlsContext(
          { projectId: p.id, userId: actor.userId, sessionVersion: actor.sessionVersion },
          () =>
            prisma.projectUserAssignment.findMany({
              where: { projectId: p.id },
              select: {
                id: true,
                userId: true,
                projectId: true,
                projectRole: true,
                accessLevel: true,
                assignmentStatus: true,
                dateAssigned: true,
                createdAt: true,
                user: { select: { id: true, name: true, email: true, role: true } },
                project: { select: { id: true, name: true, contractNumber: true } },
              },
              orderBy: { createdAt: 'desc' },
            })
        ).catch(() => [])
      )
    ),
    prisma.auditLog.findMany({
      where: {
        moduleName: { in: ['USER_MANAGEMENT', 'SECURITY', 'RBAC', 'AUTH', 'SYSTEM_ROLES', 'COMPANY_MANAGEMENT'] },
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
    listAuthorizedCompanies(actor).catch(() => ({ companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false })),
    withCompanyRlsContext(actor, () =>
      prisma.companyUserAssignment.findMany({
        select: {
          id: true,
          userId: true,
          companyId: true,
          companyRole: true,
          accessLevel: true,
          status: true,
          company: { select: { id: true, code: true, legalName: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
    ).catch(() => []),
  ]);

  const assignmentMap = new Map<string, any>();
  for (const list of perProjectAssignments) {
    for (const row of list) {
      if (!assignmentMap.has(row.id)) {
        assignmentMap.set(row.id, row);
      }
    }
  }
  const assignments = Array.from(assignmentMap.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  const moduleById = new Map(modules.map((m) => [m.id, m.moduleName]));
  const enrichedPermissions = permissions.map((p: any) => ({
    ...p,
    moduleName: p.moduleName || moduleById.get(p.moduleId) || 'GENERAL',
  }));

  return (
    <UserAccessCenterClient
      users={users}
      roles={roles}
      rbacRoles={rbacRoles}
      modules={modules}
      permissions={enrichedPermissions}
      assignments={assignments}
      companyAssignments={companyAssignments}
      companies={companyDisc.companies.map((c) => ({ id: c.id, code: c.code, legalName: c.legalName }))}
      projects={projects}
      auditLogs={auditLogs}
      currentAdminId={actor.userId}
      readOnlyDirectory={false}
    />
  );
}
