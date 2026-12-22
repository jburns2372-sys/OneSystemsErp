import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import {
  ConsolidatedScopeBanner,
  MissingPrerequisiteAlert,
} from '@/components/project-scope/ProjectContextBanner';
import NewMRFForm from './NewMRFForm';

export const dynamic = 'force-dynamic';

export default async function NewMRFPage({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string }>;
}) {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');

  const permissions = await getUserPermissions(actor.userId);
  if (!permissions.IS_ADMIN && !permissions.MATERIAL_REQUEST?.canCreate && !permissions.PROCUREMENT?.canCreate) {
    return (
      <div style={{ padding: '40px', maxWidth: '720px', margin: '0 auto' }}>
        <div role="alert" style={{ padding: '20px', borderRadius: '8px', backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid #ef4444', color: '#fca5a5' }}>
          <h2 style={{ margin: '0 0 8px' }}>Material Request Creation Restricted</h2>
          <p style={{ margin: '0 0 12px' }}>Your role does not have permission to prepare Material Requests.</p>
          <Link href="/material-requests" style={{ color: '#38bdf8', fontWeight: 600 }}>← Back to Material Requests</Link>
        </div>
      </div>
    );
  }

  const params = await searchParams;
  const scope = await resolveAuthoritativeProjectScope({ urlProjectId: params?.projectId });

  if (scope.unauthorizedRequestedProjectId) {
    return (
      <div style={{ padding: '40px', maxWidth: '720px', margin: '0 auto' }}>
        <div
          role="alert"
          data-testid="mrf-create-unauthorized-project"
          style={{
            padding: '20px',
            borderRadius: '8px',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid #ef4444',
            color: '#fca5a5',
          }}
        >
          <h2 style={{ margin: '0 0 8px' }}>Unauthorized Project Access</h2>
          <p style={{ margin: '0 0 12px' }}>
            You do not have active authorization for the requested project. Return to Material Requests and select an
            authorized project.
          </p>
          <Link href="/material-requests" style={{ color: '#38bdf8', fontWeight: 600 }}>
            ← Back to Material Requests
          </Link>
        </div>
      </div>
    );
  }

  // Consolidated ALL scope without a specific project -> require explicit eligible project selection
  const projectId = scope.activeProjectId;
  if (!projectId) {
    return (
      <div style={{ padding: '32px', maxWidth: '820px', margin: '0 auto', display: 'grid', gap: '16px' }}>
        <h1 style={{ margin: 0, color: 'var(--text-primary)' }}>Create Material Request</h1>
        <ConsolidatedScopeBanner
          scopeLabel={scope.scopeLabel}
          actionDescription="You are currently viewing consolidated projects. Select one specific authorized project below (or in the top Project Scope Selector) to load its approved Master Materials List and create an MRF."
        />
        <div style={{ display: 'grid', gap: '8px' }}>
          {scope.authorizedProjects.map((p) => (
            <Link
              key={p.id}
              href={`/material-requests/create?projectId=${encodeURIComponent(p.id)}`}
              style={{
                padding: '12px 16px',
                borderRadius: '8px',
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                border: '1px solid var(--glass-border)',
                color: 'var(--text-primary)',
                textDecoration: 'none',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <strong>{p.name}</strong>
              <span style={{ color: 'var(--accent-color)', fontSize: '0.84rem' }}>Select Project →</span>
            </Link>
          ))}
        </div>
      </div>
    );
  }

  const ctx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };
  return withUboqRlsContext(ctx, async () => {
    try {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });
    } catch {
      return (
        <div style={{ padding: '40px', maxWidth: '720px', margin: '0 auto', color: '#fca5a5' }}>
          Unable to verify project access. Return to Material Requests and select an authorized project.
        </div>
      );
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
          <h2>Project Not Found</h2>
        </div>
      );
    }

    const allItems = await prisma.consolidatedBOQItem.findMany({
      where: { projectId },
      orderBy: [{ isVariationItem: 'asc' }, { itemCode: 'asc' }],
    });

    const items = allItems.filter((item) => {
      const isLot = item.unit?.toLowerCase().includes('lot') || false;
      return !isLot;
    });

    const [projectAssignments, globalAdmins] = await Promise.all([
      prisma.projectUserAssignment.findMany({
        where: { projectId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
        select: { userId: true, accessLevel: true },
      }),
      prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          role: { in: ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'] },
        },
        select: { id: true },
      }),
    ]);

    const eligibleUserIds = Array.from(
      new Set([
        actor.userId,
        ...(project.managerId ? [project.managerId] : []),
        ...projectAssignments
          .filter((a) => !['VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST'].includes((a.accessLevel || '').toUpperCase()))
          .map((a) => a.userId),
        ...globalAdmins.map((u) => u.id),
      ])
    ).filter((uid) => !uid.startsWith('svc_'));

    const users = await prisma.user.findMany({
      where: { status: 'ACTIVE', id: { in: eligibleUserIds } },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });

    const governed = Boolean((project as { uboqGovernanceEnabled?: boolean }).uboqGovernanceEnabled);
    const resourceAccounts = (
      await prisma.uboqCanonicalResourceAccount.findMany({
        where: { projectId, activeApprovedPrId: { not: null } },
        select: {
          id: true,
          consolidatedBoqItemId: true,
          resourceCode: true,
          resourceDescription: true,
          resourceSpec: true,
          resourceUomNormalized: true,
          activeApprovedPrId: true,
          activeApprovedQty: true,
          openMrReservedQty: true,
          openCommittedPoQty: true,
          deliveredReceivedQty: true,
          remainingProcurementQty: true,
        },
        orderBy: { resourceCode: 'asc' },
      })
    ).map((a) => ({
      ...a,
      activeApprovedQty: Number(a.activeApprovedQty),
      openMrReservedQty: Number(a.openMrReservedQty),
      openCommittedPoQty: Number(a.openCommittedPoQty),
      deliveredReceivedQty: Number(a.deliveredReceivedQty),
      remainingProcurementQty: Number(a.remainingProcurementQty),
    }));

    const missingPrerequisites: string[] = [];
    if (items.length === 0) {
      missingPrerequisites.push(
        'No eligible non-lot items exist in this project’s Master Materials List / Consolidated BOQ.'
      );
    }
    if (!project.consolidatedBOQLocked && !['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(actor.role)) {
      missingPrerequisites.push(
        'This project’s Procurement Benchmark / Consolidated BOQ is not yet locked for material requisitioning.'
      );
    }
    if (governed && resourceAccounts.length === 0) {
      missingPrerequisites.push(
        'This UBOQ-governed project has no approved Procurement Resource Requirements (PRR) available for requisitioning.'
      );
    }

    return (
      <div style={{ padding: '20px', maxWidth: '1400px', margin: '0 auto' }}>
        <header style={{ marginBottom: '24px', borderBottom: '1px solid var(--glass-border)', paddingBottom: '16px' }}>
          <h1 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)' }}>Create Material Request</h1>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Project context automatically inherited from your active project selection — only this project&apos;s
            approved Master Materials List &amp; Procurement Benchmark are loaded.
          </p>
        </header>

        {missingPrerequisites.length > 0 ? (
          <MissingPrerequisiteAlert
            projectId={project.id}
            projectName={project.name}
            title="Cannot Draft MRF — Missing Procurement Prerequisites"
            missingItems={missingPrerequisites}
            correctiveLinks={[
              {
                href: `/projects/${project.id}`,
                label: 'Open Project BOQ & Procurement Benchmark',
              },
              {
                href: '/documents',
                label: 'Open Universal BOQ Documents',
              },
              {
                href: '/material-requests',
                label: 'Back to Material Requests',
              },
            ]}
          />
        ) : (
          <NewMRFForm
            projectId={project.id}
            projectName={project.name}
            projectStatus={project.status}
            contractNumber={project.contractNumber}
            items={items}
            users={users}
            currentUserId={actor.userId}
            governed={governed}
            resourceAccounts={resourceAccounts}
          />
        )}
      </div>
    );
  });
}
