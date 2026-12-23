import { verifySession } from '@/lib/dal/auth';
import styles from './page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { listEligibleProjectManagers } from '@/lib/projects/manager-eligibility';
import { formatHumanDateUtc } from '@/lib/projects/timeline';
import ProjectStartButton from './ProjectStartButton';
import ManagerAssigner from './ManagerAssigner';
import DeleteProjectButton from './DeleteProjectButton';

const fmtPhp = (amount: number, opts?: { signed?: boolean }) => {
  const n = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(n).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (opts?.signed) {
    return `${n > 0 ? '+' : n < 0 ? '−' : ''}₱${abs}`;
  }
  return `${n < 0 ? '−' : ''}₱${abs}`;
};

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const permissions = await getUserPermissions(userId);

  // Dashboard role simulation is presentation-only. Never read mutable cookies
  // to widen or narrow the authoritative database project discovery boundary.
  const projectInclude = {
    manager: { select: { id: true, name: true, role: true } },
    userAssignments: {
      where: {
        assignmentStatus: { in: ['active', 'ACTIVE'] as string[] },
        projectRole: 'PROJECT_MANAGER',
      },
      include: { user: { select: { id: true, name: true, role: true } } },
      take: 1,
    },
    variationOrders: {
      where: { currentStatus: 'APPROVED' },
      select: { netVariationAmount: true, additionalAmount: true, deductiveAmount: true },
    },
    uboqCanonicalResourceAccounts: {
      select: { activeApprovedQty: true, targetResourceUnitCost: true },
    },
    consolidatedBoqItems: { select: { id: true } },
    _count: { select: { uboqSourceDocuments: true } },
  };

  const discovery = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion },
    {
      previewRecent: true,
      fetchById: (projectId) =>
        prisma.project.findUnique({
          where: { id: projectId },
          include: projectInclude,
        }),
      fetchAllNonRls: (isGlobalAdmin) =>
        prisma.project.findMany({
          where: isGlobalAdmin
            ? {}
            : {
                userAssignments: {
                  some: {
                    userId: userId,
                    assignmentStatus: 'active',
                  },
                },
              },
          orderBy: { createdAt: 'desc' },
          include: projectInclude,
        }),
    }
  );
  const projects = discovery.projects;
  const recentOnly = discovery.status === 'DISCOVERY_RPC_UNAVAILABLE' && projects.length > 0;

  const canAssignManager = Boolean(
    !permissions?.IS_GUEST_USER &&
      (permissions?.IS_ADMIN ||
        permissions?.PROJECT_MANAGEMENT?.canEditDraft ||
        permissions?.PROJECT_MANAGEMENT?.canApprove ||
        permissions?.PROJECT_MANAGEMENT?.canUpdate)
  );
  const eligibleManagers =
    canAssignManager || permissions?.PROJECT_MANAGEMENT?.canCreate
      ? await listEligibleProjectManagers(prisma)
      : [];
  const users = eligibleManagers.map((u) => ({ id: u.id, name: u.name, role: u.role }));

  const enrichedProjects = projects.map((project: any) => {
    const originalContract = Number(project.contractAmount || 0);
    const approvedVoNet = (project.variationOrders || []).reduce((sum: number, vo: any) => {
      if (vo.netVariationAmount !== null && vo.netVariationAmount !== undefined) {
        return sum + Number(vo.netVariationAmount || 0);
      }
      return sum + Number(vo.additionalAmount || 0) - Number(vo.deductiveAmount || 0);
    }, 0);
    const revisedContract = Math.round((originalContract + approvedVoNet) * 100) / 100;

    // Strictly use Contractor Procurement Benchmark / Canonical Resource Accounts for physical materials budget;
    // NEVER sum Awarded Contract selling value (ConsolidatedBOQItem.totalCost) under Materials!
    const canonicalAccounts = Array.isArray(project.uboqCanonicalResourceAccounts)
      ? project.uboqCanonicalResourceAccounts
      : [];
    const hasDecomposedMaterials = canonicalAccounts.length > 0;
    const contractorMaterialsBudget = hasDecomposedMaterials
      ? Math.round(
          canonicalAccounts.reduce(
            (sum: number, acct: any) =>
              sum + Number(acct.activeApprovedQty || 0) * Number(acct.targetResourceUnitCost || 0),
            0
          ) * 100
        ) / 100
      : null;

    // Authoritative fallback from ProjectUserAssignment (PROJECT_MANAGER) when Project.managerId is unset
    const effectiveManager =
      project.manager || project.userAssignments?.[0]?.user || null;

    return {
      ...project,
      originalContract,
      approvedVoNet,
      revisedContract,
      hasDecomposedMaterials,
      contractorMaterialsBudget,
      effectiveManager,
    };
  });

  const totalOriginalContract = enrichedProjects.reduce((s, p) => s + p.originalContract, 0);
  const totalRevisedContract = enrichedProjects.reduce((s, p) => s + p.revisedContract, 0);
  const totalMaterialsBudget = enrichedProjects.reduce(
    (s, p) => s + (p.contractorMaterialsBudget ?? 0),
    0
  );
  const totalDocs = enrichedProjects.reduce((s, p) => s + Number(p._count?.uboqSourceDocuments || 0), 0);

  return (
    <div className="erp-page" data-testid="projects-directory-shell">
      <header className="erp-module-header">
        <div className="erp-module-header-main">
          <nav aria-label="Breadcrumb" className="erp-breadcrumbs">
            <Link href="/" className="erp-breadcrumb-link">Dashboard</Link>
            <span className="erp-breadcrumb-sep">/</span>
            <span className="erp-breadcrumb-current">Projects</span>
          </nav>
          <div className="erp-module-title-row">
            <h1 className="erp-page-title">Projects Directory</h1>
            <span className="erp-scope-pill" data-testid="module-scope-pill">
              <span className="erp-scope-dot" />
              <span>{enrichedProjects.length} Authorized Project{enrichedProjects.length === 1 ? '' : 's'}</span>
              <span className="erp-scope-mode">Portfolio</span>
            </span>
          </div>
          <p className="erp-page-subtitle">
            Manage construction projects, setup readiness, contract baselines, contractor materials budgets, and authorized workspace navigation.
          </p>
        </div>
        <div className="erp-module-actions">
          <PermissionGuard permissions={permissions} moduleName="PROJECT_MANAGEMENT" action="canCreate">
            <ProjectStartButton eligibleManagers={eligibleManagers} canAssignManager={canAssignManager} />
          </PermissionGuard>
        </div>
      </header>

      <div className="erp-module-body">
        {recentOnly && (
          <div role="status" data-testid="projects-recent-only" className="erp-alert erp-alert-info">
            Recent projects from your benchmark imports. The full directory is temporarily unavailable.
          </div>
        )}
        {discovery.status !== 'OK' && !recentOnly && (
          <div
            role="alert"
            data-testid="projects-discovery-error"
            className={`erp-alert ${discovery.status === 'DISCOVERY_RPC_UNAVAILABLE' ? 'erp-alert-warning' : 'erp-alert-error'}`}
          >
            <strong>
              {discovery.status === 'UNAUTHORIZED'
                ? 'Project access could not be authorized.'
                : discovery.status === 'DISCOVERY_RPC_UNAVAILABLE'
                  ? 'Project directory discovery requires database authorization update.'
                  : 'Project directory failed to load.'}
            </strong>{' '}
            {discovery.message}{' '}
            {discovery.diagnosticCode && (
              <code style={{ opacity: 0.85 }}>[{discovery.diagnosticCode}]</code>
            )}
          </div>
        )}

        <div className="erp-kpi-strip">
          <div className="erp-kpi-card erp-kpi-cyan">
            <div className="erp-kpi-label">Authorized Projects</div>
            <div className="erp-kpi-value">{enrichedProjects.length}</div>
            <div className="erp-kpi-sub">Scoped to your access rights</div>
          </div>
          <div className="erp-kpi-card erp-kpi-blue">
            <div className="erp-kpi-label">Revised Contract Total</div>
            <div className="erp-kpi-value">{fmtPhp(totalRevisedContract)}</div>
            <div className="erp-kpi-sub">Original {fmtPhp(totalOriginalContract)}</div>
          </div>
          <div className="erp-kpi-card erp-kpi-green">
            <div className="erp-kpi-label">Contractor Materials Budget</div>
            <div className="erp-kpi-value">{fmtPhp(totalMaterialsBudget)}</div>
            <div className="erp-kpi-sub">Decomposed physical materials target</div>
          </div>
          <Link href="/documents" className="erp-kpi-card erp-kpi-purple" style={{ textDecoration: 'none' }}>
            <div className="erp-kpi-label">Vaulted Documents</div>
            <div className="erp-kpi-value">{totalDocs}</div>
            <div className="erp-kpi-sub">Encrypted source &amp; baseline files</div>
          </Link>
        </div>

        <div className="erp-table-wrap">
          <div className="erp-table-scroll">
            <table className="erp-table" data-testid="projects-directory-table">
              <thead>
                <tr>
                  <th>Project Name</th>
                  <th>Status</th>
                  <th>Documents</th>
                  <th style={{ textAlign: 'right' }}>Contract (Selling Value)</th>
                  <th style={{ textAlign: 'right' }}>Contractor Materials Budget</th>
                  <th>Timeline</th>
                  <th>Project Manager</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {discovery.status !== 'OK' && !recentOnly ? (
                  <tr>
                    <td colSpan={8} className="erp-table-empty">
                      Unable to verify authorized project list ({discovery.diagnosticCode || discovery.status}). Existing projects and documents have not been altered.
                    </td>
                  </tr>
                ) : enrichedProjects.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="erp-table-empty">
                      No projects yet. Create a project first, then add its contract, BOQ and supporting documents.
                    </td>
                  </tr>
                ) : enrichedProjects.map((project) => {
                  const formatDate = (d: Date | string | null | undefined) => formatHumanDateUtc(d, 'Pending');
                  return (
                    <tr key={project.id} data-testid={`project-row-${project.id}`}>
                      <td>
                        <Link
                          href={`/projects/${project.id}`}
                          style={{ color: '#f8fafc', fontWeight: 700, textDecoration: 'none', display: 'block' }}
                        >
                          {project.name}
                        </Link>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                          {project.contractNumber ? `${project.contractNumber} · ` : ''}
                          {project.location || 'No location specified'}
                        </div>
                      </td>
                      <td>
                        <span className={`${styles.badge} ${styles['status-' + String(project.status || '').toLowerCase()] || styles.badgeDefault}`}>
                          {project.status}
                        </span>
                      </td>
                      <td>
                        <Link
                          href={`/projects/${project.id}/documents`}
                          style={{ color: '#67e8f9', fontSize: '0.82rem', fontWeight: 600, textDecoration: 'none' }}
                        >
                          {project._count.uboqSourceDocuments} files · Intake
                        </Link>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontWeight: 700, color: '#f8fafc' }}>
                          {project.revisedContract > 0 ? fmtPhp(project.revisedContract) : 'Awaiting contract'}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                          Orig: {fmtPhp(project.originalContract)}
                          {project.approvedVoNet !== 0 ? ` · VO ${fmtPhp(project.approvedVoNet, { signed: true })}` : ''}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }} data-testid={`project-materials-budget-${project.id}`}>
                        {project.contractorMaterialsBudget !== null ? (
                          <>
                            <div style={{ fontWeight: 700, color: '#34d399' }}>
                              {fmtPhp(project.contractorMaterialsBudget)}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                              {project.uboqCanonicalResourceAccounts.length} physical materials
                            </div>
                          </>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Pending benchmark</span>
                        )}
                      </td>
                      <td style={{ fontSize: '0.8rem', color: '#cbd5e1', whiteSpace: 'nowrap' }}>
                        <div><strong>Start:</strong> {formatDate(project.startDate)}</div>
                        <div style={{ marginTop: '2px', color: 'var(--text-secondary)' }}>
                          <strong>Target:</strong> {formatDate(project.revisedCompletionDate || project.originalCompletionDate)}
                        </div>
                      </td>
                      <td>
                        <ManagerAssigner
                          projectId={project.id}
                          currentManager={project.effectiveManager}
                          users={users}
                          canEdit={canAssignManager}
                        />
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                          <Link href={`/projects/${project.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">
                            Open Workspace →
                          </Link>
                          <PermissionGuard permissions={permissions} moduleName="PROJECT_MANAGEMENT" action="canDelete">
                            {project._count.uboqSourceDocuments || project.consolidatedBoqItems.length ? (
                              <span
                                title="Only empty projects can be deleted"
                                style={{ fontSize: '0.72rem', color: '#64748b' }}
                              >
                                Protected
                              </span>
                            ) : (
                              <DeleteProjectButton projectId={project.id} />
                            )}
                          </PermissionGuard>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {enrichedProjects.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={3}>Portfolio Totals ({enrichedProjects.length} projects · PHP)</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {fmtPhp(totalRevisedContract)}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#34d399' }}>
                      {fmtPhp(totalMaterialsBudget)}
                    </td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
