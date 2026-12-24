import { prisma } from '@/lib/prisma';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getSystemRoles } from '@/app/actions/user';
import { ErpModuleShell, formatRoleLabel } from '@/components/erp';
import EditUserClient from './EditUserClient';
import UserTabs from './UserTabs';
import ProjectAccessClient from './ProjectAccessClient';
import CompanyAccessClient from './CompanyAccessClient';
import { listAuthorizedCompanies, withCompanyRlsContext } from '@/lib/company-scope';

export const dynamic = 'force-dynamic';

const FULL_USER_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN']);

export default async function EditUserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }
  if (!FULL_USER_ADMIN_ROLES.has(actor.role.toUpperCase())) {
    return (
      <div className="erp-card" style={{ maxWidth: '640px', margin: '32px auto' }} data-testid="access-restricted-screen">
        <h1 style={{ margin: '0 0 8px', color: '#fca5a5', fontSize: '1.3rem' }}>ACCESS RESTRICTED</h1>
        <p className="erp-empty-inline">
          Only a System Administrator may edit user profiles, reset passwords, or modify global access assignments.
        </p>
        <div style={{ marginTop: '12px' }}>
          <Link href="/users" className="erp-btn erp-btn-secondary erp-btn-sm">Return to Directory</Link>
        </div>
      </div>
    );
  }
  const activeProjectId = (await cookies()).get('activeProjectId')?.value || null;

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      department: true,
      lastLoginAt: true,
    },
  });

  if (!user) {
    notFound();
  }

  const [roles, discovered, companyDisc, companyAssignments] = await Promise.all([
    getSystemRoles(),
    actor
      ? listAuthorizedProjectsBasic(
          prisma,
          { userId: actor.userId, sessionVersion: actor.sessionVersion },
          { fallbackActiveProjectId: activeProjectId, orderByName: true }
        )
      : Promise.resolve({ projects: [] }),
    listAuthorizedCompanies(actor).catch(() => ({ companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false })),
    withCompanyRlsContext(actor, () =>
      prisma.companyUserAssignment.findMany({
        where: { userId: user.id },
        include: {
          company: { select: { id: true, code: true, legalName: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
    ).catch(() => []),
  ]);

  // ProjectUserAssignment is protected by PostgreSQL FORCE RLS — query per authorized project
  // under signed withUboqRlsContext so user project assignments display accurately.
  const perProjectUserAssignments = await Promise.all(
    discovered.projects.map((p) =>
      withUboqRlsContext(
        { projectId: p.id, userId: actor.userId, sessionVersion: actor.sessionVersion },
        () =>
          prisma.projectUserAssignment.findMany({
            where: { userId: user.id, projectId: p.id },
            include: {
              project: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
          })
      ).catch(() => [])
    )
  );
  const userProjectAssignments = perProjectUserAssignments
    .flat()
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  const availableProjects = discovered.projects
    .filter((p) => !['COMPLETED', 'ARCHIVED'].includes(String(p.status || '').toUpperCase()))
    .map((p) => ({ id: p.id, name: p.name }));
  const availableCompanies = companyDisc.companies
    .filter((c) => String(c.status || '').toUpperCase() !== 'ARCHIVED')
    .map((c) => ({ id: c.id, code: c.code, legalName: c.legalName, status: c.status }));

  return (
    <ErpModuleShell
      title={user.name || 'User Profile'}
      subtitle={`${formatRoleLabel(user.role)} (${user.role}) · ${user.email}`}
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'User & Access Management', href: '/users' },
        { label: user.name || user.email || 'User' },
      ]}
    >
      <UserTabs
        profileContent={
          <EditUserClient
            roles={roles}
            user={{
              id: user.id,
              name: user.name || '',
              email: user.email || '',
              role: user.role,
            }}
          />
        }
        companyAccessContent={
          <CompanyAccessClient
            userId={user.id}
            assignments={companyAssignments}
            availableCompanies={availableCompanies}
          />
        }
        projectAccessContent={
          <ProjectAccessClient
            userId={user.id}
            assignments={userProjectAssignments}
            availableProjects={availableProjects}
          />
        }
      />
    </ErpModuleShell>
  );
}
