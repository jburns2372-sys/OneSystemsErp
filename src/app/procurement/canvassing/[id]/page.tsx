import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getUserPermissions } from '@/lib/permissions';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import CanvassClientTabs from './CanvassClientTabs';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export const dynamic = 'force-dynamic';

export default async function CanvassDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in</Link>;
  const permissions = await getUserPermissions(actor.userId);
  if (!permissions.IS_ADMIN && !(permissions.PROCUREMENT as { canView?: boolean } | undefined)?.canView) {
    return <p role="alert">Access restricted.</p>;
  }

  const load = async () => {
    const [ref] = await prisma.$queryRaw<Array<{ proj: string | null }>>`SELECT public.uboq_resolve_canvass_project(${id}::text) AS proj`;
    const projectId = ref?.proj;
    if (!projectId) return null;
    return withUboqRlsContext({ projectId, userId: actor.userId, sessionVersion: actor.sessionVersion }, async () => {
      await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId, canvassFormId: id });
      const canvass = await prisma.canvassForm.findFirst({
        where: { id, projectId, mr: { projectId } },
        include: {
          preparedBy: { select: { id: true, name: true, email: true, role: true } },
          purchaseOrders: { where: { mr: { projectId } }, select: { id: true, poNumber: true, status: true } },
          mr: true,
          project: true,
          items: {
            include: { consolidatedBoqItem: true, canonicalResource: true }
          },
          quotations: {
            include: {
              supplier: true,
              items: true
            },
            orderBy: { createdAt: 'asc' }
          }
        }
      });
      if (!canvass) return null;

      const auditLogs = await prisma.auditLog.findMany({
        where: {
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: {
            in: [
              'CANVASS_COMPARE_AND_RECOMMEND',
              'CANVASS_QUOTATION_UPDATED',
              'CANVASS_ENDORSED',
              'CANVASS_APPROVED',
              'CANVASS_RETURNED',
            ],
          },
        },
        include: { user: { select: { id: true, name: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      return { canvass, auditLogs };
    });
  };

  const loaded = await load().catch(() => null);
  if (!loaded?.canvass) return <Link href="/procurement/canvassing">Unable to open this form. Return to Canvassing</Link>;

  const { canvass, auditLogs } = loaded;
  const suppliers = await prisma.supplier.findMany({ orderBy: { name: 'asc' } });

  const latestReset = auditLogs.find(
    (l) => l.actionType === 'CANVASS_QUOTATION_UPDATED' || l.actionType === 'CANVASS_RETURNED'
  );
  const resetAtMs = latestReset ? new Date(latestReset.createdAt).getTime() : 0;

  const latestRecommend = auditLogs.find(
    (l) => l.actionType === 'CANVASS_COMPARE_AND_RECOMMEND' && new Date(l.createdAt).getTime() >= resetAtMs
  );
  const recAtMs = latestRecommend ? new Date(latestRecommend.createdAt).getTime() : resetAtMs;

  const latestEndorse = auditLogs.find(
    (l) => l.actionType === 'CANVASS_ENDORSED' && new Date(l.createdAt).getTime() >= recAtMs
  );
  const endAtMs = latestEndorse ? new Date(latestEndorse.createdAt).getTime() : recAtMs;

  const latestApprove = auditLogs.find(
    (l) => l.actionType === 'CANVASS_APPROVED' && new Date(l.createdAt).getTime() >= endAtMs
  );
  const latestReturn = auditLogs.find((l) => l.actionType === 'CANVASS_RETURNED');

  const recommendedById = latestRecommend?.userId || null;
  const endorsedById = latestEndorse?.userId || null;

  const isGuest = Boolean(permissions.IS_GUEST_USER);
  const isAdmin = Boolean(permissions.IS_ADMIN);
  const canEncodeQuotation = !isGuest && Boolean(isAdmin || permissions.PROCUREMENT?.canCreate);
  const canEditQuotation = !isGuest && Boolean(isAdmin || permissions.PROCUREMENT?.canEditDraft || permissions.PROCUREMENT?.canCreate);
  const canRunAiCompare = !isGuest && Boolean(isAdmin || (permissions.PROCUREMENT?.canView && permissions.PROCUREMENT?.canRecommend));
  const hasEndorseRole = !isGuest && Boolean(isAdmin || permissions.PROCUREMENT?.canReview);
  const hasApproveRole = !isGuest && Boolean(isAdmin || permissions.PROCUREMENT?.canApprove);
  const hasReturnRole = !isGuest && Boolean(isAdmin || permissions.PROCUREMENT?.canReturnForCorrection || permissions.PROCUREMENT?.canApprove);
  const canGeneratePo = !isGuest && Boolean(isAdmin || permissions.PURCHASE_ORDER?.canCreate);

  const isPreparerOrRecommender = actor.userId === canvass.preparedById || (Boolean(recommendedById) && actor.userId === recommendedById);
  const isEndorser = Boolean(endorsedById) && actor.userId === endorsedById;

  const canEndorseNow =
    canvass.status === 'DRAFT' &&
    Boolean(canvass.recommendedSupplierId) &&
    Boolean(canvass.aiSummary) &&
    hasEndorseRole &&
    Boolean(recommendedById) &&
    !isPreparerOrRecommender;

  const canApproveNow =
    canvass.status === 'ENDORSED' &&
    Boolean(canvass.recommendedSupplierId) &&
    Boolean(canvass.aiSummary) &&
    hasApproveRole &&
    Boolean(recommendedById && endorsedById) &&
    !isPreparerOrRecommender &&
    !isEndorser;

  const canReturnNow =
    (canvass.status === 'DRAFT' &&
      Boolean(canvass.recommendedSupplierId || canvass.aiSummary) &&
      hasEndorseRole &&
      !isPreparerOrRecommender) ||
    (canvass.status === 'ENDORSED' &&
      (hasApproveRole || hasReturnRole) &&
      actor.userId !== canvass.preparedById &&
      !isEndorser);

  const hasNonCancelledPo = canvass.purchaseOrders.some((po) => po.status !== 'CANCELLED');

  let sodNotice: string | null = null;
  if (canvass.status === 'DRAFT' && canvass.recommendedSupplierId && hasEndorseRole && isPreparerOrRecommender) {
    sodNotice = 'Segregation of Duties: you prepared or generated this recommendation, so an independent Project Manager or reviewer must endorse it.';
  } else if (canvass.status === 'DRAFT' && canvass.recommendedSupplierId && hasEndorseRole && !recommendedById) {
    sodNotice = 'Persisted recommender identity could not be verified. Have an authorized Purchasing Officer re-run AI Comparison before endorsement.';
  } else if (canvass.status === 'ENDORSED' && hasApproveRole && (isPreparerOrRecommender || isEndorser)) {
    sodNotice = 'Segregation of Duties: you prepared, recommended, or endorsed this canvass, so an independent approver is required.';
  } else if (canvass.status === 'ENDORSED' && hasApproveRole && (!recommendedById || !endorsedById)) {
    sodNotice = 'Persisted recommender or endorser identity could not be verified. Return to DRAFT for independent recommendation and endorsement.';
  }

  const capabilities = {
    actorRole: actor.role,
    isGuest,
    canEncodeQuotation,
    canEditQuotation,
    canRunAiCompare,
    canEndorse: canEndorseNow,
    canApprove: canApproveNow,
    canReturn: canReturnNow,
    canGeneratePo: canGeneratePo && !hasNonCancelledPo,
    hasNonCancelledPo,
    sodNotice,
  };

  const actorLineage = {
    preparedByName: canvass.preparedBy?.name || 'Recorded Preparer',
    recommendedByName: latestRecommend?.user?.name || null,
    endorsedByName: latestEndorse?.user?.name || null,
    approvedByName: latestApprove?.user?.name || null,
    lastReturnRemarks: latestReturn?.remarks || null,
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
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
        <div
          data-testid="canvass-status-badge"
          style={{
            padding: '6px 14px',
            borderRadius: '12px',
            backgroundColor:
              canvass.status === 'COMPLETED' || canvass.status === 'APPROVED'
                ? 'rgba(34, 197, 94, 0.2)'
                : canvass.status === 'ENDORSED'
                ? 'rgba(59, 130, 246, 0.2)'
                : 'rgba(234, 179, 8, 0.2)',
            color:
              canvass.status === 'COMPLETED' || canvass.status === 'APPROVED'
                ? '#4ade80'
                : canvass.status === 'ENDORSED'
                ? '#93c5fd'
                : '#facc15',
            fontWeight: 'bold'
          }}
        >
          {canvass.status}
        </div>
      </div>

      {(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canView) && canvass.purchaseOrders.map(order =>
        <p key={order.id} data-testid="canvass-linked-po">
          <Link href={`/procurement/purchase-orders/${order.id}`} style={{ color: 'var(--accent-color)', fontWeight: 600 }}>
            Open Purchase Order {order.poNumber} ({order.status}) →
          </Link>
        </p>
      )}
      <CanvassClientTabs
        canvass={{ ...canvass, purchaseOrders: undefined } as any}
        suppliers={suppliers}
        capabilities={capabilities}
        actorLineage={actorLineage}
      />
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

