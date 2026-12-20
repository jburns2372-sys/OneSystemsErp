import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import NewMRFForm from './NewMRFForm';

export const dynamic = 'force-dynamic';

export default async function NewMRFPage({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const params = await searchParams;
  const projectId = params?.projectId;

  if (!projectId) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
        <h2>Invalid Request</h2>
        <p>Please select a project from the Material Requests dashboard first.</p>
      </div>
    );
  }

  const actor=await verifyOperationalSession();
  if(!actor) redirect('/login');
  const ctx={userId:actor.userId,sessionVersion:actor.sessionVersion,projectId};
  return withUboqRlsContext(ctx,async()=>{
  try { await assertProjectGraphOwnership(prisma,{userId:actor.userId,userRole:actor.role,projectId}); }
  catch { return <p>Unable to verify project access. Return to Material Requests and select an authorized project.</p>; }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
        <h2>Project Not Found</h2>
      </div>
    );
  }

  const allItems = await prisma.consolidatedBOQItem.findMany({
    where: { projectId },
    orderBy: [
      { isVariationItem: 'asc' },
      { itemCode: 'asc' }
    ]
  });

  const items = allItems.filter(item => {
    const isLot = item.unit?.toLowerCase().includes('lot') || false;
    return !isLot;
  });

  const users = await prisma.user.findMany({
    select: { id: true, name: true }
  });

  const governed = Boolean((project as { uboqGovernanceEnabled?: boolean }).uboqGovernanceEnabled);
  const resourceAccounts = (await prisma.uboqCanonicalResourceAccount.findMany({
    where: { projectId, activeApprovedPrId: { not: null } },
    select: {
      id: true, consolidatedBoqItemId: true, resourceCode: true, resourceDescription: true,
      resourceUomNormalized: true, activeApprovedPrId: true, remainingProcurementQty: true,
    },
    orderBy: { resourceCode: 'asc' },
  })).map(a => ({ ...a, remainingProcurementQty: Number(a.remainingProcurementQty) }));

  return (
    <div style={{ padding: '20px', maxWidth: '1400px', margin: '0 auto' }}>
      <header style={{ marginBottom: '30px', borderBottom: '1px solid var(--glass-border)', paddingBottom: '20px' }}>
        <h1 style={{ margin: '0 0 10px 0', color: 'var(--text-primary)' }}>Create Material Request</h1>
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Project: <strong>{project.name}</strong></p>
      </header>

      <NewMRFForm projectId={projectId} items={items} users={users} governed={governed} resourceAccounts={resourceAccounts} />
    </div>
  );
  });
}
