import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { resolveAccomplishmentCapabilities } from '@/lib/accomplishments/unified-service';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import AccomplishmentForm, { type BoqEncodingItem, type ExistingDraftData } from './AccomplishmentForm';

export const dynamic = 'force-dynamic';

function inferMethod(unit: string): 'UNIT_RATE' | 'LUMP_SUM_PCT' {
  const u = String(unit || '').trim().toLowerCase();
  return ['ls', 'l.s.', 'l.s', 'lot', 'lump sum', 'lumpsum'].includes(u) ? 'LUMP_SUM_PCT' : 'UNIT_RATE';
}

export default async function NewAccomplishmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ draftId?: string }>;
}) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const { projectId } = await params;
  const sp = await searchParams;
  const draftId = sp?.draftId ? String(sp.draftId).trim() : null;

  const caps = await resolveAccomplishmentCapabilities({ userId: actor.userId, role: actor.role }, projectId);
  if (!caps.canCreateAccomplishment) {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message={`Your role (${actor.role}) does not have permission to record or edit project accomplishments.`}
        fallbackHref={`/accomplishments?projectId=${projectId}`}
        fallbackLabel="Accomplishments"
      />
    );
  }

  let project: { id: string; name: string; contractNumber: string | null } | null = null;
  let formattedBoqItems: BoqEncodingItem[] = [];
  let existingDraft: ExistingDraftData | null = null;

  try {
    const res = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        const [proj, boq, openClaims, draftRow] = await Promise.all([
          prisma.project.findUnique({
            where: { id: projectId },
            select: { id: true, name: true, contractNumber: true },
          }),
          prisma.awardedBOQItem.findMany({
            where: { projectId },
            include: {
              scheduleAllocations: {
                include: { activity: { select: { name: true, activityCode: true } } },
                take: 1,
              },
            },
            orderBy: { itemCode: 'asc' },
          }),
          prisma.accomplishment.findMany({
            where: {
              projectId,
              status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
              ...(draftId ? { id: { not: draftId } } : {}),
            },
            include: { items: { select: { boqItemId: true, currentQuantityClaimed: true } } },
          }),
          draftId
            ? prisma.accomplishment.findUnique({
                where: { id: draftId },
                include: { items: true },
              })
            : Promise.resolve(null),
        ]);
        return { proj, boq, openClaims, draftRow };
      }
    );

    project = res.proj;
    const pendingByBoq = new Map<string, number>();
    for (const c of res.openClaims) {
      for (const it of c.items) {
        pendingByBoq.set(it.boqItemId, (pendingByBoq.get(it.boqItemId) || 0) + Number(it.currentQuantityClaimed || 0));
      }
    }

    formattedBoqItems = res.boq.map((item) => {
      const contractQuantity = Number(item.revisedContractQuantity || item.quantity || 0);
      const effectiveContractAmt = Number(item.revisedContractAmount || item.totalCost || 0);
      const effectiveUnitCost =
        contractQuantity > 0 && effectiveContractAmt > 0
          ? effectiveContractAmt / contractQuantity
          : Number(item.combinedUnitCost || 0);
      const previousQuantity = Number(item.totalQuantityAccomplished || 0);
      const pendingQuantity = Number((pendingByBoq.get(item.id) || 0).toFixed(4));
      const schedAct = item.scheduleAllocations?.[0]?.activity;
      return {
        id: item.id,
        itemCode: item.itemCode,
        category: item.category || 'General Works',
        description: item.description,
        unit: item.unit,
        measurementMethod: inferMethod(item.unit),
        originalQuantity: Number(item.quantity || 0),
        approvedVoQuantity: Number(item.approvedClientVoQuantity || contractQuantity - Number(item.quantity || 0)),
        contractQuantity,
        previousQuantity,
        pendingQuantity,
        remainingQuantity: Math.max(0, Number((contractQuantity - previousQuantity - pendingQuantity).toFixed(4))),
        unitCost: caps.canViewContractRates ? Number(effectiveUnitCost.toFixed(2)) : null,
        revisedContractAmount: caps.canViewContractRates ? Number(effectiveContractAmt.toFixed(2)) : null,
        scheduleActivityName: schedAct ? `${schedAct.activityCode ? schedAct.activityCode + ' ' : ''}${schedAct.name}` : null,
      };
    });

    if (res.draftRow && res.draftRow.projectId === projectId && ['DRAFT', 'REJECTED'].includes(res.draftRow.status)) {
      const claimMap: Record<string, number> = {};
      for (const it of res.draftRow.items) {
        claimMap[it.boqItemId] = Number(it.currentQuantityClaimed || 0);
      }
      existingDraft = {
        id: res.draftRow.id,
        billingPeriod: res.draftRow.billingPeriod,
        accomplishmentDate: res.draftRow.accomplishmentDate.toISOString().slice(0, 10),
        remarks: res.draftRow.remarks || '',
        claims: claimMap,
      };
    }
  } catch {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message="You are not authorized to record accomplishments for this project."
        fallbackHref="/accomplishments"
        fallbackLabel="Accomplishments"
      />
    );
  }

  if (!project) {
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
    <div style={{ maxWidth: '1440px', margin: '0 auto' }}>
      <div style={{ marginBottom: '18px' }}>
        <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginBottom: '4px' }}>
          <Link href={`/accomplishments?projectId=${projectId}`} style={{ color: '#38bdf8' }}>
            {project.contractNumber ? `${project.contractNumber} — ` : ''}
            {project.name}
          </Link>{' '}
          / {existingDraft ? 'Resume Draft Accomplishment' : 'Record Accomplishment'}
        </div>
        <h1 style={{ margin: 0, fontSize: '1.7rem', color: '#f8fafc' }}>
          {existingDraft ? 'Resume & Edit Draft Accomplishment' : 'Record BOQ Accomplishment'}
        </h1>
      </div>

      {formattedBoqItems.length === 0 ? (
        <div style={{ padding: '20px', borderRadius: '12px', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#fde68a' }}>
          No approved Awarded BOQ items exist for this project yet. Establish the Awarded BOQ first before recording accomplishments.
        </div>
      ) : (
        <AccomplishmentForm
          projectId={projectId}
          projectName={project.name}
          boqItems={formattedBoqItems}
          existingDraft={existingDraft}
          canViewRates={caps.canViewContractRates}
        />
      )}
    </div>
  );
}
