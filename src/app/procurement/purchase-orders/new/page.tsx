import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import GeneratePOForm from './GeneratePOForm';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import { ErpModuleShell, ErpFormSection, ErpFormActions } from '@/components/erp';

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
    return (
      <ErpModuleShell
        title="Generate Purchase Order"
        subtitle="Purchase Orders must be created from an approved Material Request or Canvass."
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Procurement', href: '/procurement' },
          { label: 'Purchase Orders', href: '/procurement/purchase-orders' },
          { label: 'Generate PO' },
        ]}
      >
        <div className="erp-form-layout-1col">
          <ErpFormSection
            title="Select an Approved Material Request First"
            subtitle="Open an approved Material Request or Canvass record to generate a linked Purchase Order."
          >
            <div className="erp-alert erp-alert-warning" role="alert">
              A Material Request reference is required before generating a Purchase Order.
            </div>
            <ErpFormActions align="between">
              <Link href="/procurement/purchase-orders" className="erp-btn erp-btn-secondary">
                View Purchase Orders
              </Link>
              <Link href="/material-requests" className="erp-btn erp-btn-primary">
                Select Approved Material Request →
              </Link>
            </ErpFormActions>
          </ErpFormSection>
        </div>
      </ErpModuleShell>
    );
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
    <ErpModuleShell
      title="Generate Purchase Order"
      subtitle={`Based on Material Request ${mr.mrNumber} · ${mr.project.name}`}
      scopeLabel={mr.project.name}
      scopeMode="Project"
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Procurement', href: '/procurement' },
        { label: 'Purchase Orders', href: '/procurement/purchase-orders' },
        { label: mr.mrNumber },
      ]}
    >
      <GeneratePOForm mr={mr} suppliers={suppliers} />
    </ErpModuleShell>
  );
}
