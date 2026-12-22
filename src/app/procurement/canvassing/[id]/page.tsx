import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getUserPermissions } from '@/lib/permissions';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import CanvassClientTabs from './CanvassClientTabs';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export default async function CanvassDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  
  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in</Link>;
  const permissions = await getUserPermissions(actor.userId);
  if (!permissions.IS_ADMIN && !(permissions.PROCUREMENT as {canView?:boolean}|undefined)?.canView) return <p>Access restricted.</p>;
  const load = async () => {
    const [ref] = await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_canvass_project(${id}::text) AS proj`;
    const projectId = ref?.proj;
    if (!projectId) return null;
    return withUboqRlsContext({projectId,userId:actor.userId,sessionVersion:actor.sessionVersion},async()=>{
      await assertProjectGraphOwnership(prisma,{userId:actor.userId,userRole:actor.role,projectId,canvassFormId:id});
      return prisma.canvassForm.findFirst({
    where: { id, projectId, mr:{projectId} },
    include: {
      purchaseOrders: {where:{mr:{projectId}},select:{id:true,poNumber:true}},
      mr: true,
      project: true,
      items: {
        include: { consolidatedBoqItem: true, canonicalResource: true }
      },
      quotations: {
        include: {
          supplier: true,
          items: true
        }
      }
    }
  });

    });
  };
  const canvass = await load().catch(()=>null);
  if (!canvass) return <Link href="/procurement/canvassing">Unable to open this form. Return to Canvassing</Link>;

  const suppliers = await prisma.supplier.findMany();

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div>
          <Link href="/procurement/canvassing" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontSize: '0.9rem' }}>
            ← Back to Canvassing Dashboard
          </Link>
          <h1 style={{ color: 'var(--accent-color)', margin: '10px 0 0 0', textShadow: '0 0 10px var(--accent-glow)' }}>
            Canvass #{canvass.canvassNumber}
          </h1>
          <p style={{ color: 'var(--text-secondary)', margin: '5px 0 0 0' }}>
            Based on MRF: {canvass.mr?.mrNumber} | Project: {canvass.project?.name}
          </p>
        </div>
        <div style={{
          padding: '6px 12px',
          borderRadius: '12px',
          backgroundColor: canvass.status === 'COMPLETED' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)',
          color: canvass.status === 'COMPLETED' ? '#4ade80' : '#facc15',
          fontWeight: 'bold'
        }}>
          {canvass.status}
        </div>
      </div>

      {(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canView) && canvass.purchaseOrders.map(order =>
        <p key={order.id}><Link href={`/procurement/purchase-orders/${order.id}`}>Open purchase order {order.poNumber} →</Link></p>
      )}
      <CanvassClientTabs canvass={{...canvass,purchaseOrders:undefined} as any} suppliers={suppliers} />
      <LinkedTransactionDocuments
        projectId={canvass.projectId}
        title="Linked Quotations, Canvassing & Supplier Documents"
        matchTerms={[canvass.canvassNumber, canvass.mr?.mrNumber || '', 'QUOTE_', 'SUPPLIERS', 'MRF_']}
        moduleKeywords={['PROCUREMENT', 'CANVASS']}
        documentRoles={['PROCUREMENT']}
      />
    </div>
  );
}

