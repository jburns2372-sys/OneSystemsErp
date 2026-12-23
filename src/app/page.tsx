import { verifySession } from '@/lib/dal/auth';
// @ts-nocheck
import { getPreviewCoverage } from './actions/executiveActions';
import ProjectSummaryTab from './projects/[id]/ProjectSummaryTab';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';

import { getDashboardStats } from '@/app/actions/project';
import { getUserPermissions } from '@/lib/permissions';
import RoleDashboardClient from './RoleDashboardClient';
import { redirect } from 'next/navigation';

export default async function Home() {
  const __session = await verifySession();
  if (!__session?.id) {
    redirect('/login');
  }

  const cookieStore = await cookies();
  const sessionId = __session.id;

  let currentUser = null;
  if (sessionId) {
    currentUser = await prisma.user.findUnique({
      where: { id: sessionId },
      include: { userRoles: { include: { role: true } } }
    });
  }

  let isSystemAdmin = false;
  let primaryRole = 'PROJECT_DIRECTOR';

  if (currentUser) {
    primaryRole = currentUser.role || 'PROJECT_DIRECTOR';
    if (primaryRole === 'SUPER_ADMIN' || primaryRole === 'SYSTEM_ADMIN') {
      let primaryRoleRecord = await prisma.role.findFirst({
        where: { OR: [{ roleCode: primaryRole }, { roleName: primaryRole }] },
        select: { isActive: true },
      });
      if (!primaryRoleRecord && primaryRole === 'SYSTEM_ADMIN') {
        primaryRoleRecord = await prisma.role.findFirst({
          where: { OR: [{ roleCode: 'SUPER_ADMIN' }, { roleName: 'SUPER_ADMIN' }] },
          select: { isActive: true },
        });
      }
      isSystemAdmin = primaryRoleRecord?.isActive === true;
    }
  }

  // Only global system admins can simulate roles; simulation never alters real role redirects
  const simulatedRole = isSystemAdmin ? cookieStore.get('simulatedRole')?.value : undefined;

  if (primaryRole === 'DIRECTORS' && !simulatedRole) {
    redirect('/executive/home');
  }

  const userPermissions: Record<string, any> = sessionId
    ? await getUserPermissions(sessionId).catch(() => ({}))
    : {};
  const isGuestViewer = Boolean(
    userPermissions?.IS_GUEST_USER ||
      String(primaryRole || '').toUpperCase() === 'GUEST_USER' ||
      String(primaryRole || '').toUpperCase() === 'GUEST USER'
  );

  // Guest / Client readers use a dedicated read-only authorized project overview
  // rather than triggering a staff-stats BACKEND_HTTP_403 error banner.
  let guestProjects: Array<{
    id: string;
    name: string;
    contractNumber?: string | null;
    status: string;
    documentCount: number;
    approvedBillingCount: number;
    physicalProgressPct: number;
  }> = [];

  let stats: any = null;
  if (isGuestViewer) {
    const discovered = await listAuthorizedProjects(
      prisma,
      { userId: sessionId, sessionVersion: __session.sessionVersion ?? 0 },
      {
        fetchById: (pid) =>
          prisma.project.findUnique({
            where: { id: pid },
            select: {
              id: true,
              name: true,
              contractNumber: true,
              status: true,
              awardedBoqItems: { select: { totalCost: true, amountAccomplished: true } },
              _count: {
                select: {
                  uboqSourceDocuments: true,
                  billings: { where: { status: { in: ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] } } },
                },
              },
            },
          }),
        fetchAllNonRls: () =>
          prisma.project.findMany({
            where: {
              userAssignments: { some: { userId: sessionId, assignmentStatus: { in: ['active', 'ACTIVE'] } } },
            },
            select: {
              id: true,
              name: true,
              contractNumber: true,
              status: true,
              awardedBoqItems: { select: { totalCost: true, amountAccomplished: true } },
              _count: {
                select: {
                  uboqSourceDocuments: true,
                  billings: { where: { status: { in: ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] } } },
                },
              },
            },
          }),
      }
    ).catch(() => ({ status: 'ERROR', projects: [] as any[] }));

    guestProjects = (discovered.projects || []).map((p: any) => {
      const totalCost = (p.awardedBoqItems || []).reduce((s: number, i: any) => s + Number(i.totalCost || 0), 0);
      const accomplished = (p.awardedBoqItems || []).reduce((s: number, i: any) => s + Number(i.amountAccomplished || 0), 0);
      return {
        id: p.id,
        name: p.name,
        contractNumber: p.contractNumber || null,
        status: p.status || 'ACTIVE',
        documentCount: Number(p._count?.uboqSourceDocuments || 0),
        approvedBillingCount: Number(p._count?.billings || 0),
        physicalProgressPct: totalCost > 0 ? Math.round((accomplished / totalCost) * 1000) / 10 : 0,
      };
    });

    stats = {
      statsUnavailable: false,
      totalProjects: guestProjects.length,
      scopeMode: 'ALL_ASSIGNED',
      scopeLabel:
        guestProjects.length === 1
          ? guestProjects[0].name
          : `Authorized Client Projects (${guestProjects.length})`,
    };
  } else {
    stats = await getDashboardStats();
  }

  const coverage = isSystemAdmin && stats.statsUnavailable && !simulatedRole
    ? await getPreviewCoverage('ALL').catch(()=>null) : null;
  const active = coverage?.projects.find(p=>p.id === cookieStore.get('activeProjectId')?.value);
  const summary = active ? await withUboqRlsContext(
    {projectId:active.id,userId:sessionId,sessionVersion:__session.sessionVersion ?? 0},
    ()=>ProjectSummaryTab({projectId:active.id})
  ).catch(()=>null) : null;

  return (
    <RoleDashboardClient
      scopedSummary={summary && <section><h2>{active?.name} · Project figures</h2>{summary}</section>}
      coverage={coverage}
      stats={stats}
      isSystemAdmin={isSystemAdmin}
      initialRole={primaryRole}
      permissions={userPermissions}
      isSimulated={Boolean(simulatedRole && simulatedRole !== primaryRole)}
      guestProjects={guestProjects}
    />
  );
}
