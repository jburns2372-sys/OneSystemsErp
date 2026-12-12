import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import ProgressBillingGenerator from './ProgressBillingGenerator';

export const dynamic = 'force-dynamic';

export default async function GenerateProgressBillingPage({ params }: { params: Promise<{ projectId: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const { projectId } = await params;

  let project: {
    name: string;
    retentionPercentage: number;
    withholdingTaxPercentage: number;
    advanceRecoupmentMethod: string;
    contractAmount: number;
  } | null = null;
  let unbilledAccomplishments: Array<{
    id: string;
    billingPeriod: string;
    accomplishmentDate: Date;
    approvedAmount: number | null;
  }> = [];

  try {
    const res = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        const [proj, accs] = await Promise.all([
          prisma.project.findUnique({
            where: { id: projectId },
            select: {
              name: true,
              retentionPercentage: true,
              withholdingTaxPercentage: true,
              advanceRecoupmentMethod: true,
              contractAmount: true,
            },
          }),
          // ONLY real APPROVED unbilled accomplishments (billed ones transition to status='BILLED') — ZERO mock rows!
          prisma.accomplishment.findMany({
            where: {
              projectId,
              status: 'APPROVED',
            },
            select: {
              id: true,
              billingPeriod: true,
              accomplishmentDate: true,
              approvedAmount: true,
            },
            orderBy: { accomplishmentDate: 'asc' },
          }),
        ]);
        return { proj, accs };
      }
    );
    project = res.proj;
    unbilledAccomplishments = res.accs;
  } catch {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-red-50 border border-red-200 text-red-800 p-5 rounded-lg">
          <h2 className="font-semibold mb-1">Access Restricted</h2>
          <p className="text-sm">You are not authorized to generate progress billings for this project.</p>
          <Link href="/projects" className="text-blue-600 hover:underline mt-3 inline-block text-sm">
            &larr; Back to Projects
          </Link>
        </div>
      </div>
    );
  }

  if (!project) {
    return <div className="p-6 text-gray-500">Project not found.</div>;
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center mb-2">
        <div>
          <div className="flex items-center space-x-2 text-sm text-gray-500 mb-2">
            <Link href={`/projects/${projectId}?tab=billing`} className="hover:text-blue-600">
              {project.name}
            </Link>
            <span>/</span>
            <span className="text-gray-900">Generate Progress Billing</span>
          </div>
          <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Generate Progress Billing</h1>
        </div>
      </div>

      <ProgressBillingGenerator
        projectId={projectId}
        unbilledAccomplishments={unbilledAccomplishments}
        projectInfo={project}
      />
    </div>
  );
}
