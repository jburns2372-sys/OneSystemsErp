import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getUserPermissions } from '@/lib/permissions';
import { parseDeliveryPeriod, parsePaymentTerms } from '@/lib/procurement/commercialTerms';
import PrintOrder from './PrintOrder';
import PurchaseOrderWorkflowActions from './PurchaseOrderWorkflowActions';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export const dynamic = 'force-dynamic';

function safeJson(raw: string | null | undefined): any {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export default async function PurchaseOrderDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const actor = await verifyOperationalSession();
  if (!actor) return <Link href="/login">Sign in</Link>;
  const { userId, role, sessionVersion } = actor;
  const permissions = await getUserPermissions(userId);
  if (!permissions.IS_ADMIN && !permissions.PURCHASE_ORDER?.canView) {
    return <AccessRestrictedScreen title="ACCESS RESTRICTED" message="Your current role does not have permission to view Purchase Orders." />;
  }
  const load = async () => {
    const [owner] = await prisma.$queryRaw<Array<{ proj: string | null }>>`SELECT public.uboq_resolve_po_id_project(${id}::text) AS proj`;
    const projectId = owner?.proj;
    if (!projectId) return null;
    return withUboqRlsContext({ userId, sessionVersion, projectId }, async () => {
      await assertProjectGraphOwnership(prisma, { userId, userRole: role, projectId, poId: id });
      const po = await prisma.purchaseOrder.findFirst({
        where: { id, mr: { projectId }, OR: [{ canvassFormId: null }, { canvassForm: { projectId } }] },
        include: {
          preparer: { select: { id: true, name: true, role: true } },
          approver: { select: { id: true, name: true, role: true } },
          supplier: { select: { name: true, contactPerson: true, email: true, isVatable: true, paymentTerms: true } },
          mr: { select: { mrNumber: true, projectId: true, project: { select: { name: true } } } },
          canvassForm: {
            select: {
              id: true,
              canvassNumber: true,
              preparedById: true,
              quotations: { select: { supplierId: true, deliveryPeriod: true, paymentTerms: true } },
            },
          },
          items: { include: { consolidatedBoqItem: { select: { itemCode: true, description: true, unit: true } }, canonicalResource: { select: { resourceCode: true, resourceDescription: true, resourceUomNormalized: true } } } },
        },
      });
      if (!po) return null;

      const auditIds = [po.id, po.canvassFormId].filter((x): x is string => Boolean(x));
      const logs = await prisma.auditLog.findMany({
        where: { transactionId: { in: auditIds } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const legacyWf = po.canvassFormId
        ? await prisma.transactionWorkflow.findFirst({
            where: { transactionId: po.canvassFormId, currentStatus: 'APPROVED', approvedBy: { not: null } },
          })
        : null;

      return { po, logs, legacyWf };
    });
  };
  const loaded = await load().catch(() => null);
  const po = loaded?.po || null;
  if (!po) return <section role="alert"><h2>Unable to open purchase order</h2>
    <p>Check the order list and project access before generating another order.</p>
    <Link href="/procurement/purchase-orders">Open purchase orders</Link></section>;

  const logs = loaded?.logs || [];
  const legacyWf = loaded?.legacyWf || null;
  const poComLog = logs.find((l) => l.transactionId === po.id && l.actionType === 'PO_COMMERCIAL_TERMS_UPDATED');
  const poComPayload = safeJson(poComLog?.newValue);
  const canvLogs = po.canvassFormId ? logs.filter((l) => l.transactionId === po.canvassFormId) : [];

  const latestReset = canvLogs.find((l) => l.actionType === 'CANVASS_QUOTATION_UPDATED' || l.actionType === 'CANVASS_RETURNED');
  const resetAtMs = latestReset ? new Date(latestReset.createdAt).getTime() : 0;
  const recLog = canvLogs.find((l) => l.actionType === 'CANVASS_COMPARE_AND_RECOMMEND' && new Date(l.createdAt).getTime() >= resetAtMs);
  const endLog = canvLogs.find((l) => l.actionType === 'CANVASS_ENDORSED' && new Date(l.createdAt).getTime() >= (recLog ? new Date(recLog.createdAt).getTime() : resetAtMs));
  const appLog = canvLogs.find((l) => l.actionType === 'CANVASS_APPROVED' && new Date(l.createdAt).getTime() >= (endLog ? new Date(endLog.createdAt).getTime() : resetAtMs));
  const ratifyLog = canvLogs.find((l) => l.actionType === 'CANVASS_LEGACY_APPROVAL_RATIFIED');
  const latestSup = canvLogs.find((l) => l.actionType === 'CANVASS_COMMERCIAL_SUPPLEMENT');
  const latestReviewCleared = canvLogs.find((l) => l.actionType === 'CANVASS_COMMERCIAL_REVIEW_CLEARED');
  const supPayload = safeJson(latestSup?.newValue);
  const commercialReviewPending = Boolean(
    supPayload?.commercialReviewRequired &&
      (!latestReviewCleared || new Date(latestReviewCleared.createdAt).getTime() < new Date(latestSup!.createdAt).getTime())
  );

  let approvalEvidenceClass = 'DIRECT_PURCHASE_EXEMPTION';
  if (po.canvassFormId) {
    if (recLog && endLog && appLog) approvalEvidenceClass = 'VERIFIED_AUDIT_CHAIN';
    else if (legacyWf) approvalEvidenceClass = 'VERIFIED_LEGACY_WORKFLOW';
    else if (ratifyLog) approvalEvidenceClass = 'PRESENT_DAY_RATIFIED';
    else approvalEvidenceClass = 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE';
  }

  const winningQuote = po.canvassForm?.quotations.find((q) => q.supplierId === po.supplierId);
  const supWin = Array.isArray(supPayload?.quotations)
    ? supPayload.quotations.find((q: any) => q.supplierId === po.supplierId)
    : null;
  const rawDeliv = poComPayload?.deliveryCommitment || supWin?.deliveryPeriod || winningQuote?.deliveryPeriod || (po.deliveryDate ? 'On-hand' : null);
  const rawPay =
    poComPayload?.paymentTerms ||
    supWin?.paymentTerms ||
    winningQuote?.paymentTerms ||
    (typeof po.paymentTermsDays === 'number' ? (po.paymentTermsDays === 0 ? 'COD' : `${po.paymentTermsDays} Days after Delivery`) : null);
  const parsedDeliv = parseDeliveryPeriod(rawDeliv);
  const parsedPay = parsePaymentTerms(rawPay);

  const canRatifyLegacyCanvass =
    !permissions.IS_GUEST_USER &&
    Boolean(permissions.IS_ADMIN || permissions.PROCUREMENT?.canApprove) &&
    Boolean(po.canvassFormId) &&
    po.canvassForm?.preparedById !== userId;

  return (
    <div style={{ padding: 'clamp(10px, 3vw, 20px)', maxWidth: '1000px', width: '100%', boxSizing: 'border-box', margin: '0 auto', overflowX: 'hidden' }}>
      <div className="glass-card" style={{ padding: 'clamp(16px, 4vw, 40px)', overflowX: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', borderBottom: '2px solid var(--glass-border)', paddingBottom: '20px', marginBottom: '20px' }}>
          <div>
            <h1 style={{ color: 'var(--accent-color)', margin: '0 0 10px 0' }}>PURCHASE ORDER</h1>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>PO No:</strong> <span style={{ color: '#fff' }}>{po.poNumber}</span></p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Date:</strong> <span style={{ color: '#fff' }}>{new Date(po.createdAt).toLocaleDateString()}</span></p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Status:</strong> 
              <span style={{ 
                marginLeft: '10px', padding: '4px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 'bold',
                backgroundColor: po.status === 'APPROVED' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)',
                color: po.status === 'APPROVED' ? '#4ade80' : '#facc15'
              }}>
                {po.status}
              </span>
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <h3 style={{ margin: '0 0 10px 0', color: 'var(--text-primary)' }}>Supplier Details</h3>
            <p style={{ margin: '5px 0', color: '#fff', fontWeight: 'bold' }}>{po.supplier.name}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>{po.supplier.contactPerson || 'No contact provided'}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>{po.supplier.email || 'No email provided'}</p>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', marginBottom: '30px' }}>
          <div style={{ background: 'rgba(255,255,255,0.02)', padding: '15px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent-color)' }}>Reference Documents</h4>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Material Request:</strong> {po.mr.mrNumber}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Project:</strong> {po.mr.project?.name}</p>
            {po.canvassForm && <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Canvass Form:</strong> {po.canvassForm.canvassNumber}</p>}
          </div>
          <div style={{ background: 'rgba(255,255,255,0.02)', padding: '15px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent-color)' }}>Financial Details</h4>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Total Amount:</strong> ₱{po.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>Net Amount:</strong> ₱{po.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
            <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}><strong>VAT Amount:</strong> ₱{Number(po.vatAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
          </div>
        </div>

        <h3 style={{ borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', color: 'var(--text-primary)' }}>Order Items</h3>
        <div style={{ width: '100%', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '10px' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--glass-border)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '12px 8px' }}>Item Description</th>
              <th style={{ padding: '12px 8px', textAlign: 'center' }}>Quantity</th>
              <th style={{ padding: '12px 8px', textAlign: 'right' }}>Unit Cost</th>
              <th style={{ padding: '12px 8px', textAlign: 'right' }}>Total Cost</th>
            </tr>
          </thead>
          <tbody>
            {po.items.map(item => {
              const res = (item as any).canonicalResource;
              const displayDesc = res ? `${res.resourceCode} — ${res.resourceDescription}` : item.consolidatedBoqItem.description;
              const displayUnit = (item as any).resourceUnit || res?.resourceUomNormalized || item.consolidatedBoqItem.unit;
              return (
              <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '12px 8px', color: '#fff' }}>
                  <div>{displayDesc}</div>
                  {res && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Work Group: {item.consolidatedBoqItem.itemCode} · {item.consolidatedBoqItem.description}
                    </div>
                  )}
                </td>
                <td style={{ padding: '12px 8px', textAlign: 'center', color: 'var(--text-secondary)' }}>{item.quantity} {displayUnit}</td>
                <td style={{ padding: '12px 8px', textAlign: 'right', color: 'var(--text-secondary)' }}>₱{item.unitCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                <td style={{ padding: '12px 8px', textAlign: 'right', color: '#fff', fontWeight: 'bold' }}>₱{(item.quantity * item.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
              </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} style={{ padding: '20px 8px', textAlign: 'right', color: 'var(--text-secondary)', fontWeight: 'bold' }}>GRAND TOTAL:</td>
              <td style={{ padding: '20px 8px', textAlign: 'right', color: 'var(--accent-color)', fontWeight: 'bold', fontSize: '1.2rem' }}>₱{po.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
            </tr>
          </tfoot>
        </table>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '20px' }}>
          <span>Prepared by: <strong style={{ color: '#e2e8f0' }}>{po.preparer?.name || 'Recorded Preparer'}</strong></span>
          <span>Approved by: <strong style={{ color: '#e2e8f0' }}>{po.approver?.name || 'Pending Independent Approval'}</strong></span>
        </div>

        <PurchaseOrderWorkflowActions
          poId={po.id}
          poNumber={po.poNumber}
          poUpdatedAtIso={new Date(po.updatedAt).toISOString()}
          canvassFormId={po.canvassFormId}
          canvassNumber={po.canvassForm?.canvassNumber || null}
          status={po.status}
          canSubmit={!permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canSubmit || permissions.PURCHASE_ORDER?.canCreate)}
          canEditDraft={!permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canEditDraft || permissions.PURCHASE_ORDER?.canCreate)}
          canApprove={!permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.PURCHASE_ORDER?.canApprove)}
          canRatifyLegacyCanvass={canRatifyLegacyCanvass}
          isSelfPreparer={Boolean(po.preparerId && po.preparerId === userId)}
          canReceiveDelivery={!permissions.IS_GUEST_USER && Boolean(permissions.IS_ADMIN || permissions.DELIVERY_RECEIVING?.canCreate)}
          supplierIsVatable={Boolean(po.supplier?.isVatable)}
          hasZeroVat={Number(po.vatAmount || 0) === 0}
          commercialSummary={{
            deliveryCommitment: parsedDeliv.valid ? (parsedDeliv.normalized || parsedDeliv.raw) : null,
            paymentTerms: parsedPay.valid ? (parsedPay.normalized || parsedPay.raw) : null,
            paymentTermsDays: parsedPay.valid ? parsedPay.paymentTermsDays : po.paymentTermsDays,
            paymentTrigger: parsedPay.valid ? parsedPay.trigger : null,
            termsComplete: parsedDeliv.valid && parsedPay.valid,
            approvalEvidenceClass,
            commercialReviewPending,
          }}
        />

        <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '15px' }}>
          {!permissions.IS_GUEST_USER && <PrintOrder />}
        </div>
      </div>

      <LinkedTransactionDocuments
        projectId={po.mr.projectId}
        title="Linked Purchase Order & Quotation Documents"
        matchTerms={[po.poNumber, po.mr.mrNumber, 'PO_REQUEST', 'QUOTE_']}
        moduleKeywords={['PROCUREMENT']}
        documentRoles={['PROCUREMENT']}
      />
    </div>
  );
}
