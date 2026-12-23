import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { getSystemRoles } from '@/app/actions/user';
import { ErpModuleShell, formatRoleLabel } from '@/components/erp';
import EditUserClient from './EditUserClient';
import UserTabs from './UserTabs';
import ProjectAccessClient from './ProjectAccessClient';

export const dynamic = 'force-dynamic';

export default async function EditUserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await verifyOperationalSession();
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
