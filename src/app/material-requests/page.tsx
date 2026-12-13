import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { verifySession } from '@/lib/dal/auth';
import styles from '../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { cookies } from 'next/headers';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';

import CreateMRFDropdown from './CreateMRFDropdown';

export const dynamic = 'force-dynamic';

export default async function MaterialRequestsPage({searchParams}:{searchParams:Promise<{projectId?:string}>}) {
  const cookieStore = await cookies();
  const __session = await verifySession();
  const userId = __session?.id || '';
  const permissions = await getUserPermissions(userId);
  const simulatedRole = cookieStore.get('simulatedRole')?.value;
  const selected=(await searchParams).projectId;
  const activeProjectId = (typeof selected==='string' && selected) || cookieStore.get('activeProjectId')?.value || null;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'SYSTEM_ADMIN';

  const whereClause: any = {};
  if (!isSuperAdmin) {
    whereClause.project = {
      userAssignments: {
        some: { userId, assignmentStatus: 'active' }
      }
    };
  }
  if (activeProjectId) {
    whereClause.projectId = activeProjectId;
  }

  const loadRequests = () => prisma.materialRequest.findMany({
    where: whereClause,
    orderBy: { createdAt: 'desc' },
    include: { 
      project: true, 
      requester: true,
      _count: {
        select: { items: true }
      }
    }
  });

  const requests=activeProjectId && __session ? await withUboqRlsContext(
    {userId,sessionVersion:__session.sessionVersion ?? 0,projectId:activeProjectId}, async()=>loadRequests()
  ) : await loadRequests();

  const discoveredLocked = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion: __session?.sessionVersion ?? 0 },
    {
      previewRecent: !simulatedRole,
      fallbackActiveProjectId: activeProjectId,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({
          where: { id: pid },
          select: { id: true, name: true, consolidatedBOQLocked: true },
        });
        if (!p) return null;
        if (!permissions.IS_ADMIN && !p.consolidatedBOQLocked) return null;
        return { id: p.id, name: p.name };
      },
      fetchAllNonRls: () =>
        prisma.project.findMany({
          where: permissions.IS_ADMIN ? {} : { consolidatedBOQLocked: true },
          select: { id: true, name: true },
          orderBy: { createdAt: 'desc' },
        }),
    }
  );
  const lockedProjects = discoveredLocked.projects;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Material Requests</h1>
          <p>{activeProjectId ? 'Project requests · '+(requests[0]?.project.name || lockedProjects.find(p=>p.id===activeProjectId)?.name || 'Selected project') : 'Select a project to review its requests.'}</p>
          {simulatedRole && (
            <div style={{ marginTop: '10px', padding: '10px', backgroundColor: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '4px', fontSize: '0.85rem' }}>
              <strong>Notice:</strong> You are currently simulating the <strong>{simulatedRole}</strong> role. Some actions like "Create MRF" may be hidden based on this role's permissions. To regain full access, please reset your simulated role to SUPER_ADMIN in the Dashboard.
            </div>
          )}
        </div>
        <PermissionGuard permissions={permissions} moduleName="PROCUREMENT" action="canCreate">
          <CreateMRFDropdown projects={lockedProjects} />
        </PermissionGuard>
      </header>

      <PermissionGuard permissions={permissions} moduleName="PROCUREMENT" action="canView" fallback={<div style={{ padding: '20px', color: '#ef4444' }}>You do not have permission to view Material Requests.</div>}>
        <div className={styles.tableContainer}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>MR Number</th>
                <th>Project</th>
                <th>Requester</th>
                <th>Needed by</th><th>Priority</th>
                <th>Items</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={8} className={styles.emptyState}>No material requests found.</td>
                </tr>
              ) : requests.map(req => (
                <tr key={req.id}>
                  <td>
                    <div className={styles.projectName}>{req.mrNumber}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{req.purpose || 'No purpose specified'}</div>
                  </td>
                  <td>{req.project.name}</td>
                  <td>{req.requester.name}</td>
                  <td>{req.dateNeeded?.toLocaleDateString('en-PH',{timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric'}) || 'Unscheduled'}</td>
                  <td>
                    <span style={{
                      fontWeight: 'bold',
                      color: req.priority === 'URGENT' ? '#ef4444' : 
                             req.priority === 'HIGH' ? '#f97316' : 
                             req.priority === 'LOW' ? '#94a3b8' : 'var(--text-primary)'
                    }}>
                      {req.priority}
                    </span>
                  </td>
                  <td>{req._count.items} {req._count.items===1?'item':'items'}</td>
                  <td>
                    <span className={`${styles.badge} ${styles['status-' + req.status.toLowerCase()]} badge-${req.status}`}>
                      {req.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td>
                    <Link href={`/material-requests/${req.id}`} className={styles.actionLink}>View Details</Link>
                  </td>
                </tr>
              ))}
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
