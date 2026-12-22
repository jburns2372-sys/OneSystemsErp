'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { approvePurchaseOrder, submitPOForApproval } from '@/app/actions/poActions';

interface Props {
  poId: string;
  poNumber: string;
  status: string;
  canSubmit: boolean;
  canApprove: boolean;
  isSelfPreparer: boolean;
  canReceiveDelivery: boolean;
}

export default function PurchaseOrderWorkflowActions({
  poId,
  poNumber,
  status,
  canSubmit,
  canApprove,
  isSelfPreparer,
  canReceiveDelivery,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  function handleSubmit() {
    setNotice(null);
    startTransition(async () => {
      const res = await submitPOForApproval(poId);
      if (res?.success) {
        setNotice({ kind: 'success', text: `Purchase Order ${poNumber} submitted for independent Project Director approval.` });
        router.refresh();
      } else {
        setNotice({ kind: 'error', text: res?.error || 'Unable to submit Purchase Order.' });
      }
    });
  }

  function handleApprove() {
    setNotice(null);
    startTransition(async () => {
      const res = await approvePurchaseOrder(poId);
      if (res?.success) {
        setNotice({ kind: 'success', text: `Purchase Order ${poNumber} approved and committed. Warehouse may now receive delivery.` });
        router.refresh();
      } else {
        setNotice({ kind: 'error', text: res?.error || 'Unable to approve Purchase Order.' });
      }
    });
  }

  const nextGuidance =
    status === 'DRAFT'
      ? { text: 'Draft Purchase Order created. Purchasing Officer must submit it for independent approval.', role: 'Purchasing Officer' }
      : status === 'FOR_REVIEW'
      ? { text: 'Submitted for approval. Awaiting independent Project Director approval (preparer cannot self-approve).', role: 'Project Director (Independent)' }
      : status === 'APPROVED' || status === 'PARTIAL_DELIVERY' || status === 'ISSUED'
      ? { text: 'PO approved and committed. Warehouseman / Site Custodian may record incoming deliveries.', role: 'Warehouseman / Site Custodian' }
      : { text: `Purchase Order status: ${status}.`, role: 'Completed / Closed' };

  return (
    <div style={{ marginTop: '24px' }}>
      <div
        data-testid="po-workflow-banner"
        style={{
          padding: '12px 16px',
          borderRadius: '8px',
          marginBottom: '16px',
          background: 'rgba(59, 130, 246, 0.08)',
          border: '1px solid rgba(59, 130, 246, 0.25)',
          display: 'flex',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <div style={{ fontSize: '0.9rem', color: '#fff' }}>
          <strong style={{ color: '#93c5fd' }}>Next Step:</strong> {nextGuidance.text}
        </div>
        <span style={{ fontSize: '0.82rem', color: '#fde68a', fontWeight: 600 }}>
          Responsible Role: {nextGuidance.role}
        </span>
      </div>

      {isSelfPreparer && status === 'FOR_REVIEW' && (
        <div
          data-testid="po-sod-notice"
          role="status"
          style={{
            padding: '10px 14px',
            borderRadius: '6px',
            marginBottom: '14px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.4)',
            color: '#fde68a',
            fontSize: '0.86rem',
          }}
        >
          Segregation of Duties: you prepared this Purchase Order, so an independent Project Director or approver must approve it.
        </div>
      )}

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          data-testid="po-workflow-notice"
          style={{
            padding: '10px 14px',
            borderRadius: '6px',
            marginBottom: '14px',
            background: notice.kind === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)',
            border: notice.kind === 'error' ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
            color: notice.kind === 'error' ? '#fca5a5' : '#6ee7b7',
          }}
        >
          {notice.text}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '12px' }}>
        {status === 'DRAFT' && canSubmit && (
          <button
            type="button"
            data-testid="btn-submit-po"
            disabled={isPending}
            onClick={handleSubmit}
            style={{
              background: '#3b82f6',
              border: 'none',
              color: '#fff',
              fontWeight: 'bold',
              padding: '10px 20px',
              borderRadius: '6px',
              cursor: isPending ? 'not-allowed' : 'pointer',
              opacity: isPending ? 0.6 : 1,
            }}
          >
            {isPending ? 'Submitting...' : '📤 Submit PO for Approval'}
          </button>
        )}

        {status === 'FOR_REVIEW' && canApprove && !isSelfPreparer && (
          <button
            type="button"
            data-testid="btn-approve-po"
            disabled={isPending}
            onClick={handleApprove}
            style={{
              background: '#10b981',
              border: 'none',
              color: '#fff',
              fontWeight: 'bold',
              padding: '10px 20px',
              borderRadius: '6px',
              cursor: isPending ? 'not-allowed' : 'pointer',
              opacity: isPending ? 0.6 : 1,
            }}
          >
            {isPending ? 'Approving...' : '✅ Approve Purchase Order'}
          </button>
        )}

        {(status === 'APPROVED' || status === 'PARTIAL_DELIVERY' || status === 'ISSUED') && canReceiveDelivery && (
          <Link
            href="/deliveries/new"
            data-testid="link-receive-delivery"
            style={{
              background: 'var(--accent-color)',
              color: '#000',
              fontWeight: 'bold',
              padding: '10px 20px',
              borderRadius: '6px',
              textDecoration: 'none',
            }}
          >
            📦 Receive Delivery →
          </Link>
        )}
      </div>
    </div>
  );
}
