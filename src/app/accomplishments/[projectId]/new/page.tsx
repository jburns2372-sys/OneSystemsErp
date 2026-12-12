import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import AccomplishmentForm from './AccomplishmentForm';

export const dynamic = 'force-dynamic';

export default async function NewAccomplishmentPage({ params }: { params: Promise<{ projectId: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const { projectId } = await params;

  let project: { id: string; name: string } | null = null;
  let awardedBoq: Awaited<ReturnType<typeof prisma.awardedBOQItem.findMany>> = [];

  try {
    const res = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        const [proj, boq] = await Promise.all([
          prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true } }),
          prisma.awardedBOQItem.findMany({ where: { projectId }, orderBy: { itemCode: 'asc' } }),
        ]);
        return { proj, boq };
      }
    );
    project = res.proj;
    awardedBoq = res.boq;
  } catch {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-red-50 border border-red-200 text-red-800 p-5 rounded-lg">
          <h2 className="font-semibold mb-1">Access Restricted</h2>
          <p className="text-sm">You are not authorized to record accomplishments for this project.</p>
          <Link href="/projects" className="text-blue-600 hover:underline mt-3 inline-block text-sm">
            &larr; Back to Projects
          </Link>
        </div>
      </div>
    );
  }

  if (!project) {
    return <div className="p-6">Project not found.</div>;
  }

  const formattedBoqItems = awardedBoq.map((item) => {
    const contractQuantity = Number(item.revisedContractQuantity || item.quantity || 0);
    const effectiveContractAmt = Number(item.revisedContractAmount || item.totalCost || 0);
    const effectiveUnitCost =
      contractQuantity > 0 && effectiveContractAmt > 0
        ? effectiveContractAmt / contractQuantity
        : Number(item.combinedUnitCost || 0);
    return {
      id: item.id,
      itemCode: item.itemCode,
      description: item.description,
      unit: item.unit,
      contractQuantity,
      previousQuantity: Number(item.totalQuantityAccomplished || 0),
      unitCost: effectiveUnitCost,
    };
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center mb-2">
        <div>
          <div className="flex items-center space-x-2 text-sm text-gray-500 mb-2">
            <Link href={`/projects/${projectId}?tab=accomplishment`} className="hover:text-blue-600">
              {project.name}
            </Link>
            <span>/</span>
            <span className="text-gray-900">Record Accomplishment</span>
          </div>
          <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Record Accomplishment</h1>
        </div>
      </div>

      {awardedBoq.length === 0 ? (
        <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 p-4 rounded-lg">
          No operational Awarded BOQ items found for this project yet. Establish the Awarded BOQ first before recording physical accomplishments.
        </div>
      ) : (
        <AccomplishmentForm projectId={projectId} boqItems={formattedBoqItems} />
      )}
    </div>
  );
}
