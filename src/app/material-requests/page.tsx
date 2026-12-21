import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { verifySession } from '@/lib/dal/auth';
import styles from '../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { cookies } from 'next/headers';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import {
  ConsolidatedScopeBanner,
  MissingPrerequisiteAlert,
} from '@/components/project-scope/ProjectContextBanner';
import CreateMRFDropdown from './CreateMRFDropdown';

export const dynamic = 'force-dynamic';

export default async function MaterialRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string }>;
}) {
  const cookieStore = await cookies();
  const __session = await verifySession();
  const userId = __session?.id || '';
  const permissions = await getUserPermissions(userId);
  const simulatedRole = cookieStore.get('simulatedRole')?.value;
  const selected = (await searchParams).projectId;

  const scope = await resolveAuthoritativeProjectScope({ urlProjectId: selected });

  // Fail closed on unauthorized URL projectId
  if (scope.unauthorizedRequestedProjectId) {
    return (
      <div className={styles.container}>
        <div
          role="alert"
          data-testid="unauthorized-project-alert"
          style={{
            padding: '20px',
            borderRadius: '8px',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid #ef4444',
            color: '#fca5a5',
          }}
        >
          <strong>Unauthorized Project Scope:</strong> You do not have active access to the requested project. Select an
          authorized project from the top Project Scope Selector.
        </div>
      </div>
    );
  }

  const activeProjectId = scope.activeProjectId;

  // Load Material Requests safely under FORCE RLS across either the active project OR consolidated authorized scope
  const { items: rawRequests } = await runAcrossAuthorizedProjectScope(
    async (pid) =>
      prisma.materialRequest.findMany({
        where: { projectId: pid },
        orderBy: { createdAt: 'desc' },
        include: {
          project: { select: { id: true, name: true } },
          requester: { select: { id: true, name: true } },
          _count: { select: { items: true } },
        },
      }),
    activeProjectId
  );
  const requests = [...rawRequests].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  // Check active project procurement readiness (only when an individual project is selected!)
  let activeProjectReadiness: {
    ready: boolean;
    missingItems: string[];
  } | null = null;

  if (activeProjectId && scope.activeProject && __session) {
    activeProjectReadiness = await withUboqRlsContext(
      { userId, sessionVersion: __session.sessionVersion ?? 0, projectId: activeProjectId },
      async () => {
        const proj = await prisma.project.findUnique({
          where: { id: activeProjectId },
          select: {
            id: true,
            name: true,
            consolidatedBOQLocked: true,
            uboqGovernanceEnabled: true,
            _count: {
              select: {
                consolidatedBoqItems: true,
                awardedBoqItems: true,
              },
            },
          },
        });
        const approvedPrrCount = proj?.uboqGovernanceEnabled
          ? await prisma.uboqCanonicalResourceAccount.count({
              where: { projectId: activeProjectId, activeApprovedPrId: { not: null } },
            })
          : 0;

        const missingItems: string[] = [];
        if (!proj) {
          missingItems.push('Project record could not be loaded under current authorization.');
        } else {
          if (proj._count.consolidatedBoqItems === 0) {
            missingItems.push(
              'No Master Materials List / Consolidated BOQ items exist yet for this project.'
            );
          }
          if (!proj.consolidatedBOQLocked && !permissions.IS_ADMIN) {
            missingItems.push(
              'Consolidated BOQ / Procurement Benchmark is not yet locked for procurement.'
            );
          }
          if (proj.uboqGovernanceEnabled && approvedPrrCount === 0) {
            missingItems.push(
              'UBOQ-governed project requires at least one approved Procurement Resource Requirement (PRR) takeoff before creating an MRF.'
            );
          }
        }
        return {
          ready: missingItems.length === 0,
          missingItems,
        };
      }
    );
  }

  // Eligible projects list for Consolidated (ALL) scope selector
  let eligibleProjects: Array<{
    id: string;
    name: string;
    status: string;
    contractNumber?: string | null;
    location?: string | null;
  }> = [];

  if (scope.isConsolidated) {
    const discoveredLocked = await listAuthorizedProjects(
      prisma,
      { userId, sessionVersion: __session?.sessionVersion ?? 0 },
      {
        previewRecent: !simulatedRole,
        fetchById: async (pid) => {
          const p = await prisma.project.findUnique({
            where: { id: pid },
            select: {
              id: true,
              name: true,
              status: true,
              contractNumber: true,
              location: true,
              consolidatedBOQLocked: true,
              _count: { select: { consolidatedBoqItems: true } },
            },
          });
          if (!p || String(p.status || '').toUpperCase() === 'ARCHIVED') return null;
          if (p._count.consolidatedBoqItems === 0) return null;
          if (!permissions.IS_ADMIN && !p.consolidatedBOQLocked) return null;
          return {
            id: p.id,
            name: p.name,
            status: p.status,
            contractNumber: p.contractNumber,
            location: p.location,
          };
        },
        fetchAllNonRls: () =>
          prisma.project.findMany({
            where: permissions.IS_ADMIN
              ? { status: { not: 'ARCHIVED' } }
              : { consolidatedBOQLocked: true, status: { not: 'ARCHIVED' } },
            select: { id: true, name: true, status: true, contractNumber: true, location: true },
            orderBy: { name: 'asc' },
          }),
      }
    );
    eligibleProjects = discoveredLocked.projects;
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Material Requests</h1>
          <p data-testid="mrf-scope-subtitle">
            {scope.activeProject
              ? `Active Project Scope · ${scope.activeProject.name}`
              : `Consolidated Scope · ${scope.scopeLabel} (${scope.authorizedProjectIds.length} authorized projects)`}
          </p>
          {simulatedRole && (
            <div
              style={{
                marginTop: '10px',
                padding: '10px',
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                color: '#ef4444',
                border: '1px solid #ef4444',
                borderRadius: '4px',
                fontSize: '0.85rem',
              }}
            >
              <strong>Notice:</strong> You are currently simulating the <strong>{simulatedRole}</strong> role. Some
              actions like &quot;Create MRF&quot; may be hidden based on this role&apos;s permissions.
            </div>
          )}
        </div>
        {(permissions.IS_ADMIN || permissions.MATERIAL_REQUEST?.canCreate || permissions.PROCUREMENT?.canCreate) && (
          <CreateMRFDropdown
            projects={eligibleProjects}
            activeProject={
              scope.activeProject
                ? {
                    id: scope.activeProject.id,
                    name: scope.activeProject.name,
                    ready: Boolean(activeProjectReadiness?.ready),
                  }
                : null
            }
          />
        )}
      </header>

      {scope.isConsolidated && (
        <div style={{ marginBottom: '16px' }}>
          <ConsolidatedScopeBanner
            scopeLabel={scope.scopeLabel}
            actionDescription="Showing Material Requests across your authorized projects. Select a specific project in the top Project Scope Selector or choose an eligible project from + Create MRF to draft a new request."
          />
        </div>
      )}

      {scope.activeProject && activeProjectReadiness && !activeProjectReadiness.ready && (
        <div style={{ marginBottom: '18px' }}>
          <MissingPrerequisiteAlert
            projectId={scope.activeProject.id}
            projectName={scope.activeProject.name}
            title="Procurement Prerequisites Missing for Material Requests"
            missingItems={activeProjectReadiness.missingItems}
            correctiveLinks={[
              {
                href: `/projects/${scope.activeProject.id}`,
                label: 'Open Project BOQ & Procurement Benchmark',
              },
              {
                href: `/documents`,
                label: 'Upload / Review Universal BOQ Documents',
              },
            ]}
          />
        </div>
      )}

      <PermissionGuard
        permissions={permissions}
        moduleName="PROCUREMENT"
        action="canView"
        fallback={
          <div style={{ padding: '20px', color: '#ef4444' }}>
            You do not have permission to view Material Requests.
          </div>
        }
      >
        <div className={styles.tableContainer}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>MR Number</th>
                <th>Project</th>
                <th>Requester</th>
                <th>Needed by</th>
                <th>Priority</th>
                <th>Items</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={8} className={styles.emptyState}>
                    No material requests found for this project scope.
                  </td>
                </tr>
              ) : (
                requests.map((req) => (
                  <tr key={req.id}>
                    <td>
                      <div className={styles.projectName}>{req.mrNumber}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        {req.purpose || 'No purpose specified'}
                      </div>
                    </td>
                    <td>{req.project.name}</td>
                    <td>{req.requester.name}</td>
                    <td>
                      {req.dateNeeded?.toLocaleDateString('en-PH', {
                        timeZone: 'Asia/Manila',
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      }) || 'Unscheduled'}
                    </td>
                    <td>
                      <span
                        style={{
                          fontWeight: 'bold',
                          color:
                            req.priority === 'URGENT'
                              ? '#ef4444'
                              : req.priority === 'HIGH'
                                ? '#f97316'
                                : req.priority === 'LOW'
                                  ? '#94a3b8'
                                  : 'var(--text-primary)',
                        }}
                      >
                        {req.priority}
                      </span>
                    </td>
                    <td>
                      {req._count.items} {req._count.items === 1 ? 'item' : 'items'}
                    </td>
                    <td>
                      <span
                        className={`${styles.badge} ${styles['status-' + req.status.toLowerCase()]} badge-${req.status}`}
                      >
                        {req.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td>
                      <Link href={`/material-requests/${req.id}`} className={styles.actionLink}>
                        View Details
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </PermissionGuard>

      <style>{`
        .btn-primary {
          background-color: var(--accent-color);
          color: #000;
          border: none;
          padding: 8px 16px;
          border-radius: 6px;
          cursor: pointer;
          font-weight: 600;
          box-shadow: 0 0 10px var(--accent-glow);
          transition: all 0.2s;
          text-decoration: none;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .btn-primary:hover {
          transform: translateY(-2px);
          box-shadow: 0 0 15px var(--accent-glow);
        }
        .badge-DRAFT { background-color: rgba(148, 163, 184, 0.2); color: #cbd5e1; }
        .badge-AI_CHECKING { background-color: rgba(56, 189, 248, 0.2); color: #38bdf8; }
        .badge-SUBMITTED { background-color: rgba(250, 204, 21, 0.2); color: #facc15; }
        .badge-FOR_REVIEW { background-color: rgba(168, 85, 247, 0.2); color: #c084fc; }
        .badge-APPROVED { background-color: rgba(74, 222, 128, 0.2); color: #4ade80; }
        .badge-REJECTED { background-color: rgba(248, 113, 113, 0.2); color: #f87171; }
        .badge-RETURNED { background-color: rgba(251, 146, 60, 0.2); color: #fb923c; }
      `}</style>
    </div>
  );
}
