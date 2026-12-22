import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { resolveAccomplishmentCapabilities } from '@/lib/accomplishments/unified-service';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import ProgressBillingGenerator from './ProgressBillingGenerator';

export const dynamic = 'force-dynamic';

export default async function GenerateProgressBillingPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const { projectId } = await params;
  const caps = await resolveAccomplishmentCapabilities({ userId: actor.userId, role: actor.role }, projectId);
  if (!caps.canGenerateBilling) {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message={`Your role (${actor.role}) does not have permission to generate progress billings.`}
        fallbackHref={`/accomplishments?projectId=${projectId}&tab=billings`}
        fallbackLabel="Progress Billings"
      />
    );
  }

  let data: {
    project: {
      name: string;
      contractNumber: string | null;
      retentionPercentage: number;
      withholdingTaxPercentage: number;
      advanceRecoupmentMethod: string;
      mobilizationAdvanceAmount: number;
      contractAmount: number;
      revisedContractAmount: number;
      approvedVoAmount: number;
      previousAccomplishmentTotal: number;
      previousBillingsGross: number;
      previousCollectionsTotal: number;
      previousAdvanceRecovered: number;
    };
    unbilledAccomplishments: Array<{
      id: string;
      billingPeriod: string;
      accomplishmentDate: string;
      approvedAmount: number;
    }>;
  } | null = null;

  try {
    data = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        const [proj, boqRows, vos, allAccs, priorBillings] = await Promise.all([
          prisma.project.findUnique({
            where: { id: projectId },
            select: {
              name: true,
              contractNumber: true,
              retentionPercentage: true,
              withholdingTaxPercentage: true,
              advanceRecoupmentMethod: true,
              mobilizationAdvanceAmount: true,
              contractAmount: true,
            },
          }),
          prisma.awardedBOQItem.findMany({
            where: { projectId },
            select: { revisedContractAmount: true, totalCost: true },
          }),
          prisma.variationOrder.findMany({
            where: { projectId, currentStatus: 'APPROVED' },
            select: { netVariationAmount: true },
          }),
          prisma.accomplishment.findMany({
            where: { projectId, status: { in: ['APPROVED', 'BILLED'] } },
            select: { id: true, billingPeriod: true, accomplishmentDate: true, approvedAmount: true, status: true },
            orderBy: { accomplishmentDate: 'asc' },
          }),
          prisma.billing.findMany({
            where: { projectId, status: { notIn: ['REJECTED', 'CANCELLED', 'VOID'] } },
            include: { deductions: true, payments: true },
          }),
        ]);
        if (!proj) return null;

        const boqRev = boqRows.reduce((s, r) => s + Number(r.revisedContractAmount || r.totalCost || 0), 0);
        const approvedVoAmount = vos.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0);
        const revisedContractAmount = boqRev > 0 ? boqRev : Number(proj.contractAmount || 0) + approvedVoAmount;
        const previousAccomplishmentTotal = allAccs
          .filter((a) => a.status === 'BILLED')
          .reduce((s, a) => s + Number(a.approvedAmount || 0), 0);
        const previousBillingsGross = priorBillings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0);
        const previousAdvanceRecovered = priorBillings.reduce(
          (s, b) => s + Number(b.deductions[0]?.mobilizationAdvanceRecoupment || 0),
          0
        );
        const previousCollectionsTotal = priorBillings.reduce((sum, b) => {
          const paid = b.payments.reduce((ps, p) => {
            const st = String(p.paymentStatus || '').toUpperCase();
            if (['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED', 'DRAFT', 'FOR_VERIFICATION'].includes(st)) return ps;
            return ps + Number(p.amountPaid || 0);
          }, 0);
          return sum + paid;
        }, 0);

        return {
          project: {
            ...proj,
            revisedContractAmount,
            approvedVoAmount,
            previousAccomplishmentTotal,
            previousBillingsGross,
            previousCollectionsTotal,
            previousAdvanceRecovered,
          },
          unbilledAccomplishments: allAccs
            .filter((a) => a.status === 'APPROVED')
            .map((a) => ({
              id: a.id,
              billingPeriod: a.billingPeriod,
              accomplishmentDate: a.accomplishmentDate.toISOString(),
              approvedAmount: Number(a.approvedAmount || 0),
            })),
        };
      }
    );
  } catch {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message="You are not authorized to generate progress billings for this project."
        fallbackHref="/accomplishments"
        fallbackLabel="Accomplishments"
      />
    );
  }

  if (!data) {
    return (
      <AccessRestrictedScreen
        title="PROJECT NOT FOUND"
        message="The requested project could not be located."
        fallbackHref="/accomplishments"
        fallbackLabel="Accomplishments"
      />
    );
  }

  return (
    <div style={{ maxWidth: '1320px', margin: '0 auto' }}>
      <div style={{ marginBottom: '18px' }}>
        <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginBottom: '4px' }}>
          <Link href={`/accomplishments?projectId=${projectId}&tab=billings`} style={{ color: '#38bdf8' }}>
            {data.project.contractNumber ? `${data.project.contractNumber} — ` : ''}
            {data.project.name}
          </Link>{' '}
          / Generate Progress Billing
        </div>
        <h1 style={{ margin: 0, fontSize: '1.7rem', color: '#f8fafc' }}>Generate Progress Billing</h1>
      </div>

      <ProgressBillingGenerator
        projectId={projectId}
        unbilledAccomplishments={data.unbilledAccomplishments}
        projectInfo={data.project}
      />
    </div>
  );
}
