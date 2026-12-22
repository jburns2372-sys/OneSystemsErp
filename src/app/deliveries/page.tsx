import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import styles from '../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import PermissionGuard from '@/components/PermissionGuard';

export const dynamic = 'force-dynamic';

export default async function DeliveriesPage() {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');
  const { userId, sessionVersion, role } = actor;
  const permissions = await getUserPermissions(userId);
  if (!permissions.IS_ADMIN && !permissions.DELIVERY_RECEIVING?.canView) {
    return <p role="alert">Delivery &amp; receiving access restricted.</p>;
  }
  const scope = await resolveAuthoritativeProjectScope();
  const projectIds = scope.activeProjectId ? [scope.activeProjectId] : scope.authorizedProjectIds;
  const groups = await Promise.all(
    projectIds.map((projectId) =>
      withUboqRlsContext({ userId, sessionVersion, projectId }, async () => {
        await assertProjectGraphOwnership(prisma, { userId, userRole: role, projectId });
        return prisma.delivery.findMany({
          where: { po: { mr: { projectId } } },
          orderBy: { date: 'desc' },
          include: { po: { include: { mr: { include: { project: true } } } } },
        });
      })
    )
  );
  const deliveries = groups.flat().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Deliveries</h1>
          <p>Track materials received on-site.</p>
        </div>
        <PermissionGuard permissions={permissions} moduleName="DELIVERY_RECEIVING" action="canCreate">
          <Link href="/deliveries/new" className={styles.primaryButton}>+ Receive Delivery</Link>
        </PermissionGuard>
      </header>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>DR Number</th>
              <th>Project</th>
              <th>Related PO</th>
              <th>Delivery Date</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.length === 0 ? (
              <tr>
                <td colSpan={6} className={styles.emptyState}>No deliveries logged.</td>
              </tr>
            ) : deliveries.map(delivery => (
              <tr key={delivery.id}>
                <td>
                  <div className={styles.projectName}>{delivery.receiptNumber || 'No DR'}</div>
                </td>
                <td>{delivery.po?.mr?.project?.name || 'N/A'}</td>
                <td>{delivery.po?.poNumber || 'N/A'}</td>
                <td>{new Date(delivery.date).toLocaleDateString()}</td>
                <td>
                  <span className={`${styles.badge} ${delivery.status === 'APPROVED' && delivery.hasProof !== false && !delivery.isMismatch ? styles.badgeActive : styles.badgeInactive}`}
                        style={delivery.status === 'APPROVED' && (delivery.hasProof === false || delivery.isMismatch) ? { background: 'rgba(234, 179, 8, 0.15)', color: '#eab308', border: '1px solid #eab308' } : {}}>
                    {delivery.status === 'APPROVED' ? (
                      delivery.hasProof === false && delivery.isMismatch ? 'APPROVED (LACKING DOCS & MATERIALS)' :
                      delivery.hasProof === false ? 'APPROVED (LACKING DOCUMENTS)' :
                      delivery.isMismatch ? 'APPROVED (LACKING MATERIALS)' : 'APPROVED'
                    ) : delivery.status.replace(/_/g, ' ')}
                  </span>
                </td>
                <td>
                  <Link href={`/deliveries/${delivery.id}`} className={styles.actionLink}>View Details</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
