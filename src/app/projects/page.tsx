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

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const permissions = await getUserPermissions(userId);

  // Dashboard role simulation is presentation-only. Never read mutable cookies
  // to widen or narrow the authoritative database project discovery boundary.
  const projectInclude = {
    manager: true,
    consolidatedBoqItems: { select: { totalCost: true } },
    _count: { select: { uboqSourceDocuments: true } },
  } as const;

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

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Projects</h1>
          <p>Create project profiles, upload documents and validate Universal BOQ baselines.</p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <PermissionGuard permissions={permissions} moduleName="PROJECT_MANAGEMENT" action="canCreate">
            <ProjectStartButton eligibleManagers={eligibleManagers} canAssignManager={canAssignManager} />
          </PermissionGuard>
        </div>
      </header>

      {recentOnly && (
        <p role="status" data-testid="projects-recent-only">
          Recent projects from your benchmark imports. The full directory is temporarily unavailable.
        </p>
      )}
      {discovery.status !== 'OK' && !recentOnly && (
        <div
          role="alert"
          data-testid="projects-discovery-error"
          style={{
            marginBottom: '16px',
            padding: '14px 16px',
            borderRadius: '10px',
            background:
              discovery.status === 'DISCOVERY_RPC_UNAVAILABLE'
                ? 'rgba(245, 158, 11, 0.14)'
                : 'rgba(239, 68, 68, 0.14)',
            border:
              discovery.status === 'DISCOVERY_RPC_UNAVAILABLE'
                ? '1px solid rgba(245, 158, 11, 0.45)'
                : '1px solid rgba(239, 68, 68, 0.45)',
            color: discovery.status === 'DISCOVERY_RPC_UNAVAILABLE' ? '#fde68a' : '#fecaca',
            fontSize: '0.88rem',
            lineHeight: 1.5,
          }}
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

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Project Name</th>
              <th>Status</th>
              <th>Documents</th>
              <th>Contract Amounts</th>
              <th>Timeline</th>
              <th>Manager</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {discovery.status !== 'OK' && !recentOnly ? (
              <tr>
                <td colSpan={7} className={styles.emptyState}>
                  Unable to verify authorized project list ({discovery.diagnosticCode || discovery.status}). Existing projects and documents have not been altered.
                </td>
              </tr>
            ) : projects.length === 0 ? (
              <tr>
                <td colSpan={7} className={styles.emptyState}>No projects yet. Create a project first, then add its contract, BOQ and supporting documents.</td>
              </tr>
            ) : projects.map(project => {
              const formatDate = (d: Date | string | null | undefined) => formatHumanDateUtc(d, 'Pending');
              const consolidatedCost = project.consolidatedBoqItems?.reduce((sum, i) => sum + (i.totalCost || 0), 0) || 0;
              return (
              <tr key={project.id}>
                <td>
                  <div className={styles.projectName}>{project.name}</div>
                  <div className={styles.projectLocation}>{project.location || 'No location specified'}</div>
                </td>
                <td>
                  <span className={`${styles.badge} ${styles['status-' + project.status.toLowerCase()] || styles.badgeDefault}`}>
                    {project.status}
                  </span>
                </td>
                <td>
                  <Link href={`/projects/${project.id}/documents`} className={styles.actionLink}>
                    {project._count.uboqSourceDocuments} files · Open Intake
                  </Link>
                </td>
                <td className={styles.amount}>
                  <div><strong>Awarded:</strong> {project.contractAmount > 0 ? `₱ ${project.contractAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : 'Awaiting contract confirmation'}</div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}><strong>Materials:</strong> {project.consolidatedBoqItems?.length ? '₱ ' + consolidatedCost.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'No baseline'}</div>
                </td>
                <td style={{ fontSize: '0.85rem', color: '#4b5563', whiteSpace: 'nowrap' }}>
                  <div><strong>Start:</strong> {formatDate(project.startDate)}</div>
                  <div style={{ marginTop: '4px' }}><strong>Target:</strong> {formatDate(project.revisedCompletionDate || project.originalCompletionDate)}</div>
                </td>
                <td>
                  <ManagerAssigner 
                    projectId={project.id} 
                    currentManager={project.manager} 
                    users={users} 
                    canEdit={canAssignManager} 
                  />
                </td>
                <td style={{ display: 'flex', gap: '15px', alignItems: 'center', height: '100%' }}>
                  <Link href={`/projects/${project.id}`} className={styles.actionLink}>View Details</Link>
                  <PermissionGuard permissions={permissions} moduleName="PROJECT_MANAGEMENT" action="canDelete">
                    {project._count.uboqSourceDocuments || project.consolidatedBoqItems.length ?
                    <span title="Only empty projects can be deleted">Protected · linked records</span> :
                    <DeleteProjectButton projectId={project.id} />}
                  </PermissionGuard>
                </td>
              </tr>
            )})}
          </tbody>
        </table>
      </div>
    </div>
  );
}
