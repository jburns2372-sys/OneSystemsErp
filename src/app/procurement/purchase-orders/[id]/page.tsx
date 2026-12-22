import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getUserPermissions } from '@/lib/permissions';
import PrintOrder from './PrintOrder';
import { approvePurchaseOrder } from '@/app/actions/poActions';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export default async function PurchaseOrderDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in</Link>;
  const {userId,role,sessionVersion} = actor;
  const permissions = await getUserPermissions(userId);
  if (!permissions.IS_ADMIN && !permissions.PURCHASE_ORDER?.canView) return <p role="alert">Purchase order access restricted.</p>;
  const load = async () => {
    const [owner] = await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_po_id_project(${id}::text) AS proj`;
    const projectId = owner?.proj;
    if (!projectId) return null;
    return withUboqRlsContext({userId,sessionVersion,projectId},async () => {
      await assertProjectGraphOwnership(prisma,{userId,userRole:role,projectId,poId:id});
      return prisma.purchaseOrder.findFirst({
        where:{id,mr:{projectId},OR:[{canvassFormId:null},{canvassForm:{projectId}}]},
        include:{
          supplier:{select:{name:true,contactPerson:true,email:true}},
          mr:{select:{mrNumber:true,projectId:true,project:{select:{name:true}}}},
          canvassForm:{select:{canvassNumber:true}},
          items:{include:{consolidatedBoqItem:{select:{itemCode:true,description:true,unit:true}},canonicalResource:{select:{resourceCode:true,resourceDescription:true,resourceUomNormalized:true}}}}
        }
      });
    });
  };
  const po = await load().catch(() => null);
  if (!po) return <section role="alert"><h2>Unable to open purchase order</h2>
    <p>Check the order list and project access before generating another order.</p>
    <Link href="/procurement/purchase-orders">Open purchase orders</Link></section>;

  return (
    <div style={{ padding: 'clamp(10px, 3vw, 20px)', maxWidth: '1000px', width: '100%', boxSizing: 'border-box', margin: '0 auto', overflowX: 'hidden' }}>
      <Link href="/procurement/purchase-orders" style={{ color: 'var(--text-secondary)', textDecoration: 'none', marginBottom: '20px', display: 'inline-block' }}>
        ← Back to Purchase Orders
      </Link>
      
      <div className="glass-card" style={{ padding: 'clamp(16px, 4vw, 40px)', overflowX: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', borderBottom: '2px solid var(--glass-border)', paddingBottom: '20px', marginBottom: '20px' }}>
          <div>
            <h1 style={{ color: 'var(--accent-color)', margin: '0 0 10px 0' }}>PURCHASE ORDER</h1>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>PO No:</strong> <span style={{ color: '#fff' }}>{po.poNumber}</span></p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Date:</strong> <span style={{ color: '#fff' }}>{new Date(po.createdAt).toLocaleDateString()}</span></p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Status:</strong> 
              <span style={{ 
                marginLeft: '10px', padding: '4px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 'bold',
                backgroundColor: po.status === 'APPROVED' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)',
                color: po.status === 'APPROVED' ? '#4ade80' : '#facc15'
              }}>
                {po.status}
              </span>
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <h3 style={{ margin: '0 0 10px 0', color: 'var(--text-primary)' }}>Supplier Details</h3>
            <p style={{ margin: '5px 0', color: '#fff', fontWeight: 'bold' }}>{po.supplier.name}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>{po.supplier.contactPerson || 'No contact provided'}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>{po.supplier.email || 'No email provided'}</p>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginBottom: '30px' }}>
          <div style={{ background: 'rgba(255,255,255,0.02)', padding: '15px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent-color)' }}>Reference Documents</h4>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Material Request:</strong> {po.mr.mrNumber}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Project:</strong> {po.mr.project?.name}</p>
            {po.canvassForm && <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Canvass Form:</strong> {po.canvassForm.canvassNumber}</p>}
          </div>
          <div style={{ background: 'rgba(255,255,255,0.02)', padding: '15px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent-color)' }}>Financial Details</h4>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Total Amount:</strong> ₱{po.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Net Amount:</strong> ₱{po.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
          </div>
        </div>

        <h3 style={{ borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', color: 'var(--text-primary)' }}>Order Items</h3>
        <div style={{ width: '100%', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '10px' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--glass-border)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '12px 8px' }}>Item Description</th>
              <th style={{ padding: '12px 8px', textAlign: 'center' }}>Quantity</th>
              <th style={{ padding: '12px 8px', textAlign: 'right' }}>Unit Cost</th>
              <th style={{ padding: '12px 8px', textAlign: 'right' }}>Total Cost</th>
            </tr>
          </thead>
          <tbody>
            {po.items.map(item => {
              const res = (item as any).canonicalResource;
              const displayDesc = res ? `${res.resourceCode} — ${res.resourceDescription}` : item.consolidatedBoqItem.description;
              const displayUnit = (item as any).resourceUnit || res?.resourceUomNormalized || item.consolidatedBoqItem.unit;
              return (
              <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '12px 8px', color: '#fff' }}>
                  <div>{displayDesc}</div>
                  {res && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Work Group: {item.consolidatedBoqItem.itemCode} · {item.consolidatedBoqItem.description}
                    </div>
                  )}
                </td>
                <td style={{ padding: '12px 8px', textAlign: 'center', color: 'var(--text-secondary)' }}>{item.quantity} {displayUnit}</td>
                <td style={{ padding: '12px 8px', textAlign: 'right', color: 'var(--text-secondary)' }}>₱{item.unitCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                <td style={{ padding: '12px 8px', textAlign: 'right', color: '#fff', fontWeight: 'bold' }}>₱{(item.quantity * item.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
              </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} style={{ padding: '20px 8px', textAlign: 'right', color: 'var(--text-secondary)', fontWeight: 'bold' }}>GRAND TOTAL:</td>
              <td style={{ padding: '20px 8px', textAlign: 'right', color: 'var(--accent-color)', fontWeight: 'bold', fontSize: '1.2rem' }}>₱{po.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
            </tr>
          </tfoot>
        </table>
        </div>

        <div style={{ marginTop: '40px', display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '15px' }}>
          <PrintOrder />
          
          {/* Action buttons */}
          {(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canApprove) && po.status !== 'APPROVED' && po.status !== 'COMPLETED' && (
             <form action={async () => {
               'use server';
               await approvePurchaseOrder(po.id);
             }}>
               <button type="submit" style={{
                 background: '#10b981', border: 'none', color: '#fff', fontWeight: 'bold',
                 padding: '10px 20px', borderRadius: '4px', cursor: 'pointer'
               }}>✅ Approve Purchase Order</button>
             </form>
          )}
        </div>
      </div>

      <LinkedTransactionDocuments
        projectId={po.mr.projectId}
        title="Linked Purchase Order & Quotation Documents"
        matchTerms={[po.poNumber, po.mr.mrNumber, 'PO_REQUEST', 'QUOTE_']}
        moduleKeywords={['PROCUREMENT']}
        documentRoles={['PROCUREMENT']}
      />
    </div>
  );
}
