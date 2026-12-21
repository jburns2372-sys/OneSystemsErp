import {receivingScope} from '@/lib/receivingScope';

import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';

import Link from 'next/link';
import IssuePaymentForm from './IssuePaymentForm';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import styles from '../../projects/page.module.css';

export default async function PayableDetailsPage({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<{ origin?: string }> }) {
  const { origin } = await searchParams;
  const {id}=await params;
  const scope=await receivingScope('payable',id);
  if (!scope) return <p role="alert">Select an authorized project and check your access to continue.</p>;
  const {permissions,role:userRole,projectId,userId}=scope;

  const [payable, paymentRequests] = await scope.run(async () => {
    const ap = await prisma.accountsPayable.findFirst({
      where:{id,po:{mr:{projectId}}},include:{po:{include:{supplier:true}},delivery:true}
    });
    if (!ap) return [null, []] as const;
    const reqs = await prisma.paymentIssuanceRequest.findMany({
      where: { payableId: id, projectId },
      orderBy: { createdAt: 'desc' },
    }).catch(() => []);
    return [ap, reqs] as const;
  });
  if (!payable) return notFound();

  const actorIds = Array.from(
    new Set(
      paymentRequests.flatMap((r) => [r.preparedById, r.submittedById, r.approvedById, r.releasedById, r.rejectedById].filter((v): v is string => Boolean(v)))
    )
  );
  const actorNameMap: Record<string, string> = {};
  if (actorIds.length > 0) {
    const users = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, role: true } }).catch(() => []);
    for (const u of users) actorNameMap[u.id] = `${u.name || u.id} (${u.role})`;
  }

  const canPrepare = Boolean(permissions.IS_ADMIN || permissions.PAYMENT_ISSUANCE?.canCreate || permissions.PAYMENT_ISSUANCE?.canEditDraft);
  const canSubmit = Boolean(permissions.IS_ADMIN || permissions.PAYMENT_ISSUANCE?.canSubmit);
  const canApprove = Boolean(permissions.IS_ADMIN || permissions.PAYMENT_ISSUANCE?.canApprove);
  const canRelease = Boolean(permissions.IS_ADMIN || permissions.PAYMENT_ISSUANCE?.canReleasePayment);
  const canIssue = Boolean(permissions.IS_ADMIN || permissions.PAYMENT_ISSUANCE?.[payable.status==='ACCRUED'?'canEdit':'canReleasePayment']);

  const serializedRequests = paymentRequests.map((r) => ({
    id: r.id,
    payableId: r.payableId,
    amount: r.amount,
    paymentMethod: r.paymentMethod,
    paymentRef: r.paymentRef,
    scheduledPayDate: r.scheduledPayDate.toISOString(),
    remarks: r.remarks,
    status: r.status,
    preparedById: r.preparedById,
    preparedByLabel: actorNameMap[r.preparedById] || r.preparedById,
    submittedById: r.submittedById,
    submittedByLabel: r.submittedById ? (actorNameMap[r.submittedById] || r.submittedById) : null,
    submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
    approvedById: r.approvedById,
    approvedByLabel: r.approvedById ? (actorNameMap[r.approvedById] || r.approvedById) : null,
    approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
    releasedById: r.releasedById,
    releasedByLabel: r.releasedById ? (actorNameMap[r.releasedById] || r.releasedById) : null,
    releasedAt: r.releasedAt ? r.releasedAt.toISOString() : null,
    rejectedByLabel: r.rejectedById ? (actorNameMap[r.rejectedById] || r.rejectedById) : null,
    rejectionReason: r.rejectionReason,
    createdAt: r.createdAt.toISOString(),
  }));

  return (
    <div className={styles.container} style={{ maxWidth: '1000px', margin: '0 auto' }}>
      <header className={styles.header} style={{ marginBottom: '30px' }}>
        <div>
          <Link href={origin === 'expenses' ? '/expenses' : '/supplier-payables'} style={{ color: 'var(--text-secondary)', textDecoration: 'none', marginBottom: '10px', display: 'inline-block' }}>
            ← {origin === 'expenses' ? 'Back to Expenses' : 'Back to Payables'}
          </Link>
          <h1>Payment Voucher</h1>
          <p style={{ color: 'var(--text-secondary)', marginTop: '5px' }}>Process and record payment for Supplier Delivery.</p>
        </div>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '30px' }}>
        {/* Left Side: Details */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          
          <div style={{ background: 'var(--bg-secondary)', padding: '20px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
            <h3 style={{ marginTop: 0, color: 'var(--text-secondary)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '1px' }}>Supplier Information</h3>
            <p style={{ fontSize: '1.5rem', fontWeight: 'bold', margin: '10px 0', color: 'var(--text-primary)' }}>
              {payable.po.supplier.name}
            </p>
            {payable.po.supplier.contactPerson && <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>Contact: {payable.po.supplier.contactPerson}</p>}
            {payable.po.supplier.paymentTerms && <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>Terms: {payable.po.supplier.paymentTerms}</p>}
            
            {payable.voucherNumber && (
              <div style={{ marginTop: '15px', paddingTop: '15px', borderTop: '1px solid var(--glass-border)' }}>
                <p style={{ margin: '0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Voucher Number</p>
                <p style={{ margin: '5px 0 0 0', fontWeight: 'bold', fontSize: '1.2rem', color: 'var(--accent-color)' }}>
                  {payable.voucherNumber}
                </p>
              </div>
            )}
          </div>

          <div style={{ background: 'var(--bg-secondary)', padding: '20px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
            <h3 style={{ marginTop: 0, color: 'var(--text-secondary)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '1px' }}>Transaction Details</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px', marginTop: '15px' }}>
              <div>
                <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>PO Number</span>
                <span style={{ fontWeight: 'bold' }}>{payable.po.poNumber}</span>
              </div>
              <div>
                <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>DR / Invoice No</span>
                <span style={{ fontWeight: 'bold' }}>{payable.delivery.receiptNumber || 'N/A'}</span>
              </div>
              <div>
                <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Delivery Date</span>
                <span style={{ fontWeight: 'bold' }}>{new Date(payable.delivery.createdAt).toLocaleDateString()}</span>
              </div>
              <div>
                <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Due Date</span>
                <span style={{ fontWeight: 'bold', color: new Date(payable.dueDate) < new Date() && payable.status !== 'PAID' ? '#ef4444' : 'inherit' }}>
                  {new Date(payable.dueDate).toLocaleDateString()}
                </span>
              </div>
            </div>
          </div>

          <div style={{ background: 'rgba(0, 240, 255, 0.05)', padding: '20px', borderRadius: '12px', border: '1px solid var(--accent-color)' }}>
            <h3 style={{ marginTop: 0, color: 'var(--accent-color)', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '1px' }}>Account Summary</h3>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '15px', paddingBottom: '5px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Total Amount</span>
              <span style={{ fontWeight: 'bold' }}>₱ {payable.amount.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>

            {(payable.vatAmount > 0 || payable.netAmount > 0) && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '5px', paddingBottom: '5px', fontSize: '0.85rem' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>↳ Net Amount</span>
                  <span>₱ {payable.netAmount.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '5px', paddingBottom: '10px', borderBottom: '1px solid rgba(255,255,255,0.1)', fontSize: '0.85rem' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>↳ 12% VAT Input</span>
                  <span>₱ {payable.vatAmount.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                </div>
              </>
            )}
            
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', paddingBottom: '10px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Paid Amount</span>
              <span style={{ fontWeight: 'bold', color: '#10b981' }}>₱ {payable.paidAmount.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
            </div>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '15px', fontSize: '1.2rem' }}>
              <span style={{ fontWeight: 'bold' }}>Remaining Balance</span>
              <span style={{ fontWeight: 'bold', color: 'var(--accent-color)' }}>
                ₱ {(payable.amount - payable.paidAmount).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
              </span>
            </div>
          </div>

        </div>

        {/* Right Side: Governed Payment Request & Release Workflow (OBS-PERM-01) */}
        <div>
          {payable.delivery.hasProof && payable.delivery.proofFileUrl ? (
            <IssuePaymentForm
              key={`${payable.paidAmount}-${serializedRequests.length}-${serializedRequests[0]?.status || 'none'}`}
              payable={payable}
              userRole={userRole}
              currentUserId={userId}
              canIssue={canIssue}
              canPrepare={canPrepare}
              canSubmit={canSubmit}
              canApprove={canApprove}
              canRelease={canRelease}
              paymentRequests={serializedRequests}
            />
          ) : (
            <Link href={`/deliveries/${payable.deliveryId}`}>Upload delivery proof before recording payment</Link>
          )}
        </div>
      </div>

      <LinkedTransactionDocuments
        projectId={projectId}
        title="Linked Supplier Invoices, Delivery & Payment Evidence"
        matchTerms={[payable.po.poNumber, payable.delivery.receiptNumber || '', 'INVOICE', 'PAYMENT']}
        moduleKeywords={['FINANCE', 'PAYABLE', 'DELIVERY']}
        documentRoles={['FINANCIAL_EVIDENCE']}
      />
    </div>
  );
}
