import { materialParts } from '@/lib/uboq/material-identity';
import { buildDecomposedMasterMaterials, type RawCanonicalResourceInput } from '@/lib/uboq/cost-integrity-engine';
import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import AutoConsolidateButton from './AutoConsolidateButton';
import ConsolidatedBOQViewer from './ConsolidatedBOQViewer';
import UploadMasterMaterialsButton from './UploadMasterMaterialsButton';

export default async function BOQConsolidationTab({
  projectId,
  isBenchmarkLocked,
}: {
  projectId: string;
  isBenchmarkLocked: boolean;
}) {
  const [project, approvedVos, canonicalAccounts, agencyBaselines, benchmarkCount] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        contractAmount: true,
        vatRate: true,
        consolidatedBOQLocked: true,
        procurementBenchmarkLocked: true,
        uboqGovernanceEnabled: true,
      },
    }),
    prisma.variationOrder
      .findMany({
        where: { projectId, currentStatus: 'APPROVED' },
        select: { voNumber: true, additionalAmount: true, deductiveAmount: true },
        orderBy: { createdAt: 'asc' },
      })
      .catch(() => []),
    prisma.uboqCanonicalResourceAccount
      .findMany({
        where: { projectId },
        orderBy: { resourceCode: 'asc' },
        include: {
          prrVersions: {
            orderBy: { versionNumber: 'asc' },
            include: {
              workItemAllocations: {
                include: {
                  phaseLine: { select: { itemCode: true, workDescription: true } },
                  awardedBoqItem: { select: { itemCode: true, description: true } },
                },
              },
            },
          },
          poItems: {
            select: {
              quantity: true,
              deliveredApprovedQty: true,
              unitCost: true,
              po: { select: { status: true } },
            },
          },
        },
      })
      .catch(() => []),
    prisma.uboqAgencyEstimateBaseline
      .findMany({
        where: { projectId },
        select: { id: true, estimateMaterialCost: true },
      })
      .catch(() => []),
    prisma.procurementBenchmarkItem.count({ where: { projectId } }).catch(() => 0),
  ]);

  const isConsolidatedLocked = project ? project.consolidatedBOQLocked : false;
  const isUboqProject = Boolean(project?.uboqGovernanceEnabled) || canonicalAccounts.length > 0;

  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';

  let currentUser = null;
  if (sessionId) {
    currentUser = await prisma.user.findUnique({
      where: { id: sessionId },
      include: { userRoles: { include: { role: true } } },
    });
  }

  if (!currentUser) {
    const email = cookieStore.get('demo_user_email')?.value;
    if (!email) {
      redirect('/');
    }
    currentUser = await prisma.user.findFirst({
      where: { email: { equals: email } },
      include: { userRoles: { include: { role: true } } },
    });
  }

  const isPurchasingOfficer = currentUser?.userRoles?.some((ur) => ur.role.roleCode === 'PURCHASING_OFFICER');
  const isSuperAdmin =
    currentUser?.role === 'SUPER_ADMIN' ||
    currentUser?.role === 'SYSTEM_ADMIN' ||
    currentUser?.userRoles?.some((ur) => ur.role.roleCode === 'SUPER_ADMIN' || ur.role.roleCode === 'SYSTEM_ADMIN');

  const [projectAssignments, globalAdmins] = await Promise.all([
    prisma.projectUserAssignment
      .findMany({
        where: { projectId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
        select: { userId: true, accessLevel: true },
      })
      .catch(() => []),
    prisma.user
      .findMany({
        where: {
          status: 'ACTIVE',
          role: { in: ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'] },
        },
        select: { id: true },
      })
      .catch(() => []),
  ]);

  const eligibleUserIds = Array.from(
    new Set([
      ...(currentUser?.id ? [currentUser.id] : []),
      ...projectAssignments
        .filter((a) => !['VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST'].includes((a.accessLevel || '').toUpperCase()))
        .map((a) => a.userId),
      ...globalAdmins.map((u) => u.id),
    ])
  ).filter((uid) => !uid.startsWith('svc_'));

  const users = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      ...(eligibleUserIds.length > 0 ? { id: { in: eligibleUserIds } } : {}),
    },
    select: { id: true, name: true, role: true },
    orderBy: { name: 'asc' },
  });

  // ============================================================================
  // UBOQ DECOMPOSED PHYSICAL MASTER MATERIALS LIST (Strict Cost-Layer Separation)
  // Never displays work-activity Awarded BOQ selling prices as materials budget!
  // ============================================================================
  if (isUboqProject) {
    const originalContractGross = Number(project?.contractAmount || 0);
    const approvedVoAdditiveGross = approvedVos.reduce((s, v) => s + Number(v.additionalAmount || 0), 0);
    const approvedVoDeductiveGross = approvedVos.reduce((s, v) => s + Number(v.deductiveAmount || 0), 0);
    const vatRatePct = Number(project?.vatRate ?? 12);
    const materialBearingWbsCount = agencyBaselines.filter((b) => Number(b.estimateMaterialCost || 0) > 0).length;
    const voRefLabel = approvedVos.map((v) => v.voNumber).filter(Boolean).join(', ') || null;

    const rawInputs: RawCanonicalResourceInput[] = canonicalAccounts.map((a) => ({
      id: a.id,
      consolidatedBoqItemId: a.consolidatedBoqItemId,
      resourceCode: a.resourceCode,
      resourceDescription: a.resourceDescription,
      resourceSpec: a.resourceSpec,
      resourceClass: String(a.resourceClass),
      fulfillmentChannel: String(a.fulfillmentChannel),
      resourceUomNormalized: a.resourceUomNormalized,
      activeApprovedPrId: a.activeApprovedPrId,
      activeApprovedQty: Number(a.activeApprovedQty || 0),
      openMrReservedQty: Number(a.openMrReservedQty || 0),
      openCommittedPoQty: Number(a.openCommittedPoQty || 0),
      deliveredReceivedQty: Number(a.deliveredReceivedQty || 0),
      consumedIssuedQty: Number(a.consumedIssuedQty || 0),
      damagedReturnedQty: Number(a.damagedReturnedQty || 0),
      availablePhysicalStockQty: Number(a.availablePhysicalStockQty || 0),
      remainingProcurementQty: Number(a.remainingProcurementQty || 0),
      isOvercommittedByRevision: Boolean(a.isOvercommittedByRevision),
      targetResourceUnitCost: Number(a.targetResourceUnitCost || 0),
      prrVersions: (a.prrVersions || []).map((p) => ({
        id: p.id,
        versionNumber: p.versionNumber,
        status: String(p.status),
        requiredQty: Number(p.requiredQty || 0),
        benchmarkUnitCost: Number(p.benchmarkUnitCost || 0),
        procurementBudget: Number(p.procurementBudget || 0),
        sourceDocumentId: p.sourceDocumentId,
        sourceSheetName: p.sourceSheetName,
        sourceCellRef: p.sourceCellRef,
        workItemAllocations: (p.workItemAllocations || []).map((al) => ({
          allocatedQty: Number(al.allocatedQty || 0),
          phaseLine: al.phaseLine ? { itemCode: al.phaseLine.itemCode, workDescription: al.phaseLine.workDescription } : null,
          awardedBoqItem: al.awardedBoqItem ? { itemCode: al.awardedBoqItem.itemCode, description: al.awardedBoqItem.description } : null,
        })),
      })),
      poLines: (a.poItems || []).map((pi) => ({
        quantity: Number(pi.quantity || 0),
        deliveredApprovedQty: Number(pi.deliveredApprovedQty || 0),
        unitCost: Number(pi.unitCost || 0),
        poStatus: String(pi.po?.status || ''),
      })),
    }));

    const decomposedSummary = buildDecomposedMasterMaterials({
      originalContractGross,
      approvedVoAdditiveGross,
      approvedVoDeductiveGross,
      vatRatePct,
      uboqGovernanceEnabled: true,
      materialBearingWbsCount,
      procurementBenchmarkCount: benchmarkCount,
      canonicalResources: rawInputs,
      voReferenceLabel: voRefLabel,
    });

    const activePrrByResourceId = new Map(
      canonicalAccounts.map((a) => [a.id, { activeApprovedPrId: a.activeApprovedPrId, resourceUomNormalized: a.resourceUomNormalized }])
    );

    // Map physical material rows into MRF-modal-compatible structures (strictly using physical material quantities, PRR bindings & target costs)
    const mrfReadyRows = decomposedSummary.rows.map((r) => {
      const meta = activePrrByResourceId.get(r.canonicalResourceId);
      return {
        id: r.consolidatedBoqItemId,
        rowKey: r.canonicalResourceId,
        itemCode: r.materialCode,
        category: r.category,
        description: `${r.materialName} — ${r.specification}`,
        unit: r.unit,
        quantity: r.revisedQty,
        unitCost: r.contractorTargetUnitCost,
        totalCost: r.revisedBudgetTarget,
        deliveredQty: r.deliveredQty,
        canonicalResourceId: r.canonicalResourceId,
        uboqResourceRequirementId: meta?.activeApprovedPrId ?? null,
        resourceUnit: meta?.resourceUomNormalized ?? r.unit,
        remainingProcurementQty: r.remainingProcurementQty,
      };
    });

    return (
      <div>
        <ConsolidatedBOQViewer
          projectId={projectId}
          projectName={project?.name || undefined}
          isLocked={isConsolidatedLocked}
          consolidatedItems={mrfReadyRows}
          totalItems={decomposedSummary.materialCount}
          totalAmount={decomposedSummary.revisedMaterialsBudgetTarget}
          users={users}
          currentUserId={currentUser?.id}
          canCreateMRF={!isPurchasingOfficer && decomposedSummary.materialCount > 0}
          canLock={!cookieStore.get('simulatedRole')?.value && (isConsolidatedLocked ? !!isSuperAdmin : isBenchmarkLocked && (!isPurchasingOfficer || !!isSuperAdmin))}
          isSuperAdmin={isSuperAdmin}
          decomposedSummary={decomposedSummary}
        />
      </div>
    );
  }

  // ============================================================================
  // LEGACY NON-UBOQ PROJECT FALLBACK
  // ============================================================================
  const consolidatedItems = await prisma.consolidatedBOQItem.findMany({
    where: { projectId },
    orderBy: [{ isVariationItem: 'asc' }, { category: 'asc' }, { description: 'asc' }],
  });

  if (consolidatedItems.length === 0) {
    if (isPurchasingOfficer) {
      return (
        <div
          style={{
            textAlign: 'center',
            padding: '40px',
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            borderRadius: '8px',
            border: '1px solid rgba(239, 68, 68, 0.3)',
          }}
        >
          <h3 style={{ color: '#ef4444' }}>Master Materials List Not Generated</h3>
          <p style={{ color: 'var(--text-secondary)' }}>
            The Master Materials List has not been generated yet. Only a Project Manager or Project Director can generate it from the Procurement Benchmark.
          </p>
        </div>
      );
    }
    return (
      <div>
        <UploadMasterMaterialsButton projectId={projectId} />

        {isBenchmarkLocked ? (
          <AutoConsolidateButton projectId={projectId} />
        ) : (
          <div
            style={{
              textAlign: 'center',
              marginTop: '20px',
              padding: '40px',
              border: '1px solid var(--glass-border)',
              borderRadius: '12px',
              background: 'rgba(0, 0, 0, 0.2)',
            }}
          >
            <h3 style={{ marginBottom: '15px' }}>Option B: AI Auto-Generate</h3>
            <p style={{ color: '#ef4444', marginBottom: '15px' }}>Procurement Benchmark Not Locked</p>
            <p style={{ color: 'var(--text-secondary)', maxWidth: '600px', margin: '0 auto' }}>
              You must upload and lock the Procurement Benchmark (Forecast BOQ) before you can auto-generate the Master Materials List using AI.
            </p>
          </div>
        )}
      </div>
    );
  }

  const links = await prisma.bOQMapping.findMany({
    where: { consolidatedBoqItemId: { in: consolidatedItems.map((item) => item.id) } },
    select: { consolidatedBoqItemId: true, procurementBenchmarkItemId: true },
  });
  const original = await prisma.procurementBenchmarkItem.findMany({
    where: { projectId, id: { in: links.flatMap((x) => (x.procurementBenchmarkItemId ? [x.procurementBenchmarkItemId] : [])) } },
    select: { id: true, category: true, description: true, unit: true, itemCode: true, quantity: true, totalCost: true },
  });
  const byId = new Map(original.map((row) => [row.id, row] as const));
  const reviewed = consolidatedItems.map((item) => {
    const sources = links
      .filter((x) => x.consolidatedBoqItemId === item.id)
      .flatMap((x) => {
        const row = byId.get(x.procurementBenchmarkItemId || '');
        return row ? [row] : [];
      });
    return { ...item, parts: materialParts(sources) };
  });
  const mixed = reviewed.some((item) => item.parts.length > 1);
  const totalItems = consolidatedItems.length;
  const totalAmount = consolidatedItems.reduce((sum, item) => sum + item.totalCost, 0);

  return (
    <div>
      <ConsolidatedBOQViewer
        projectId={projectId}
        projectName={project?.name || undefined}
        isLocked={isConsolidatedLocked}
        consolidatedItems={reviewed}
        totalItems={totalItems}
        totalAmount={totalAmount}
        users={users}
        canCreateMRF={!isPurchasingOfficer && !mixed}
        canLock={
          !cookieStore.get('simulatedRole')?.value &&
          (isConsolidatedLocked ? !!isSuperAdmin : (isBenchmarkLocked || !original.length) && !mixed && (!isPurchasingOfficer || !!isSuperAdmin))
        }
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
