import {receivingScope} from '@/lib/receivingScope';

import styles from '../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';

import PermissionGuard from '@/components/PermissionGuard';

export const dynamic = 'force-dynamic';

export default async function DeliveriesPage() {
  const scope=await receivingScope('delivery');
  if (!scope) return <p role="alert">Select an authorized project and check your access to continue.</p>;
  const {permissions,projectId}=scope;
  const deliveries=await scope.run(()=>prisma.delivery.findMany({
    where:{po:{mr:{projectId}}},orderBy:{date:'desc'},
    include:{po:{include:{mr:{include:{project:true}}}}}
  }));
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
