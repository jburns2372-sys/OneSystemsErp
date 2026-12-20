import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import styles from '../../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { cookies } from 'next/headers';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export default async function ProcurementPage() {
  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in</Link>;
  const {userId,role,sessionVersion} = actor;
  const permissions = await getUserPermissions(userId);
  if (!permissions.IS_ADMIN && !permissions.PURCHASE_ORDER?.canView) return <p role="alert">Purchase order access restricted.</p>;
  const active = (await cookies()).get('activeProjectId')?.value;
  const canCreate = permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canCreate || permissions.PURCHASE_ORDER?.canSubmit;
  const load = async () => {
    const dir = active && active !== 'ALL' ? {projects:[{id:active}],status:'OK'} :
      await listAuthorizedProjectsBasic(prisma,{userId,sessionVersion},{previewRecent:true});
    const rows = await Promise.all(dir.projects.map(({id:projectId}) =>
      withUboqRlsContext({userId,sessionVersion,projectId},async()=>{
        await assertProjectGraphOwnership(prisma,{userId,userRole:role,projectId});
        const orders = await prisma.purchaseOrder.findMany({
          where:{mr:{projectId},OR:[{canvassFormId:null},{canvassForm:{projectId}}]},
          include:{supplier:{select:{name:true}},mr:{select:{project:{select:{name:true}}}}}
        });
        const requests = canCreate ? await prisma.materialRequest.findMany({
          where:{projectId,status:'APPROVED',purchaseOrders:{none:{}},canvassForms:{none:{}}},
          include:{project:true}
        }) : [];
        return {orders,requests};
      })
    ));
    return {rows,limited:dir.status !== 'OK'};
  };
  const result = await load().catch(()=>null);
  if (!result) return <p role="alert">Purchase orders unavailable. Check project access and retry.</p>;
  const pos = result.rows.flatMap(row=>row.orders).sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime());
  const pendingMRFs = result.rows.flatMap(row=>row.requests);
  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Procurement (POs)</h1>
          <p>Manage all purchase orders and supplier transactions.</p>
        </div>
      </header>
      {result.limited && <p role="status">Project directory limited. Select a project to check its orders.</p>}

      <PermissionGuard permissions={permissions} moduleName="PURCHASE_ORDER" action="canCreate">
        {pendingMRFs.length > 0 && (
          <div style={{ marginBottom: '40px', backgroundColor: 'rgba(250, 204, 21, 0.1)', border: '1px solid rgba(250, 204, 21, 0.3)', padding: '20px', borderRadius: '12px' }}>
            <h2 style={{ color: '#facc15', margin: '0 0 15px 0', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              ⚠️ Action Required: Approved MRFs Awaiting PO
            </h2>
            <div style={{ display: 'grid', gap: '10px' }}>
              {pendingMRFs.map(mr => (
                <div key={mr.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)', padding: '15px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
                  <div>
                    <strong style={{ color: 'var(--text-primary)', fontSize: '1.1rem' }}>{mr.mrNumber}</strong>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '4px' }}>Project: {mr.project.name} | Needed By: {mr.dateNeeded ? new Date(mr.dateNeeded).toLocaleDateString() : 'N/A'}</div>
                  </div>
                  <Link 
                    href={`/procurement/purchase-orders/new?mrId=${mr.id}`}
                    style={{ backgroundColor: 'var(--accent-color)', color: '#000', padding: '10px 20px', borderRadius: '8px', textDecoration: 'none', fontWeight: 'bold' }}
                  >
                    Generate PO
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}
      </PermissionGuard>

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>PO Number</th>
              <th>Project</th>
              <th>Supplier</th>
              <th>Total Amount</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {pos.length === 0 ? (
              <tr>
                <td colSpan={6} className={styles.emptyState}>No purchase orders found.</td>
              </tr>
            ) : pos.map(po => (
              <tr key={po.id}>
                <td>
                  <div className={styles.projectName}>{po.poNumber}</div>
                  <div className={styles.projectLocation}>{new Date(po.createdAt).toLocaleDateString()}</div>
                </td>
                <td>{po.mr?.project?.name || 'N/A'}</td>
                <td>{po.supplier.name}</td>
                <td className={styles.amount}>
                  ₱ {po.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td>
                  <span className={`${styles.badge} ${styles['status-' + po.status.toLowerCase()] || styles.badgeDefault}`}>
                    {po.status}
                  </span>
                </td>
                <td>
                  <Link href={`/procurement/purchase-orders/${po.id}`} className={styles.actionLink}>View Details</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
