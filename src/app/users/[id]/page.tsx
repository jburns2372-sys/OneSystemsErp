import { prisma } from '@/lib/prisma';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { getSystemRoles } from '@/app/actions/user';
import { ErpModuleShell, formatRoleLabel } from '@/components/erp';
import EditUserClient from './EditUserClient';
import UserTabs from './UserTabs';
import ProjectAccessClient from './ProjectAccessClient';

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
      projectAssignments: {
        include: {
          project: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!user) {
    notFound();
  }

  const roles = await getSystemRoles();
  const discovered = actor
    ? await listAuthorizedProjectsBasic(
        prisma,
        { userId: actor.userId, sessionVersion: actor.sessionVersion },
        { fallbackActiveProjectId: activeProjectId, orderByName: true }
      )
    : { projects: [] };
  const availableProjects = discovered.projects
    .filter((p) => !['COMPLETED', 'ARCHIVED'].includes(String(p.status || '').toUpperCase()))
    .map((p) => ({ id: p.id, name: p.name }));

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
        projectAccessContent={
          <ProjectAccessClient
            userId={user.id}
            assignments={user.projectAssignments}
            availableProjects={availableProjects}
          />
        }
      />
    </ErpModuleShell>
  );
}
