import { cookies } from 'next/headers';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { verifySession } from '@/lib/dal/auth';
import styles from './page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';
import ProjectStartButton from './ProjectStartButton';
import ManagerAssigner from './ManagerAssigner';
import DeleteProjectButton from './DeleteProjectButton';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const __session = await verifySession();
  const userId = __session?.id || '';
  const permissions = await getUserPermissions(userId);

  const user = await prisma.user.findUnique({ where: { id: userId } });
  // Dashboard role simulation is presentation-only. Never use a mutable cookie
  // to widen the database query that determines visible project assignments.
  // These are the authenticated user's authoritative persisted role values.
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'SYSTEM_ADMIN';


  const listProjects = (id?: string) => prisma.project.findMany({
    where: { ...(id ? { id } : {}), ...(isSuperAdmin ? {} : {
      userAssignments: {
        some: {
          userId: userId,
          assignmentStatus: { in: ['active', 'ACTIVE'] }
        }
      }
    }) },
    orderBy: { createdAt: 'desc' },
    include: { 
      manager: true,
      consolidatedBoqItems: { select: { totalCost: true } },
      _count: { select: { uboqSourceDocuments: true } }
    }
  });

  let projects = await listProjects();
  let activeOnly = false;
  if (!projects.length) {
    const id = (await cookies()).get('activeProjectId')?.value;
    // Treat the cookie only as a lookup hint. Preserve assignment and signed RLS checks.
    if (__session && id && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
      projects = await withUboqRlsContext(
        { userId, sessionVersion: __session.sessionVersion, projectId: id },
        () => listProjects(id)
      );
      activeOnly = projects.length > 0;
    }
  }

  const canAssignManager = permissions?.PROJECT_MANAGEMENT?.canUpdate || false;
  let users: any[] = [];
  if (canAssignManager || permissions?.PROJECT_MANAGEMENT?.canCreate) {
    users = await prisma.user.findMany({ 
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' }
    });
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Projects</h1>
          <p>Create project profiles, upload documents and validate Universal BOQ baselines.</p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <PermissionGuard permissions={permissions} moduleName="PROJECT_MANAGEMENT" action="canCreate">
            <ProjectStartButton />
          </PermissionGuard>
        </div>
      </header>
      {activeOnly && <p role="status">Showing the active project only. The full list is unavailable.</p>}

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
            {projects.length === 0 ? (
              <tr>
                <td colSpan={7} className={styles.emptyState}>No projects visible in this session. Check project access before creating a new project.</td>
              </tr>
            ) : projects.map(project => {
              const formatDate = (d: any) => d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'TBA';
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
                  <div><strong>Awarded:</strong> {project.contractAmount > 0 ? `₱ ${project.contractAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : 'Pending BOQ approval'}</div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}><strong>Materials:</strong> ₱ {consolidatedCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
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
                    <DeleteProjectButton projectId={project.id} />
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
