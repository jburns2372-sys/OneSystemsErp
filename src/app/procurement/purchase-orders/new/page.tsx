import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import GeneratePOForm from './GeneratePOForm';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export const dynamic = 'force-dynamic';

export default async function NewPurchaseOrderPage({ searchParams }: { searchParams: Promise<{ mrId?: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');
  const permissions = await getUserPermissions(actor.userId);
  if (permissions.IS_GUEST_USER || (!permissions.IS_ADMIN && !permissions.PURCHASE_ORDER?.canCreate)) {
    return <AccessRestrictedScreen title="ACCESS RESTRICTED" message="Your current role does not have permission to generate Purchase Orders." />;
  }

  const params = await searchParams;
  const mrId = params.mrId;

  if (!mrId) {
    return <div style={{ padding: '40px', color: '#ef4444' }}>Error: Material Request ID is required to generate a PO.</div>;
  }

  const load = async () => {
    const [owner] = await prisma.$queryRaw<Array<{ proj: string | null }>>`SELECT public.uboq_resolve_mr_project(${mrId}::text) AS proj`;
    const projectId = owner?.proj;
    if (!projectId) return null;
    return withUboqRlsContext({ userId: actor.userId, sessionVersion: actor.sessionVersion, projectId }, async () => {
      await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId, mrId });
      return prisma.materialRequest.findFirst({
        where: { id: mrId, projectId },
        include: {
          project: true,
          items: {
            include: {
              consolidatedBoqItem: true
            }
          }
        }
      });
    });
  };

  const mr = await load().catch(() => null);
  const suppliers = await prisma.supplier.findMany({ orderBy: { name: 'asc' } });

  if (!mr) {
    return <div style={{ padding: '40px', color: '#ef4444' }}>Error: Material Request not found or access denied.</div>;
  }

  return (
    <div style={{ padding: '40px 20px', maxWidth: '1200px', margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '20px' }}>
        <Link href="/procurement/purchase-orders" style={{ color: 'var(--accent-color)', textDecoration: 'none', fontWeight: 'bold', marginRight: '20px' }}>&larr; Back</Link>
        <h1 style={{ color: 'var(--text-primary)', margin: 0 }}>Generate Purchase Order</h1>
      </div>

      <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '20px', borderRadius: '12px', border: '1px solid var(--glass-border)', marginBottom: '30px' }}>
        <h3 style={{ margin: '0 0 10px 0', color: 'var(--text-secondary)' }}>Based on Material Request: <strong style={{ color: 'var(--text-primary)' }}>{mr.mrNumber}</strong></h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Project: <strong style={{ color: 'var(--text-primary)' }}>{mr.project.name}</strong></p>
      </div>

      <GeneratePOForm mr={mr} suppliers={suppliers} />
    </div>
  );
}
