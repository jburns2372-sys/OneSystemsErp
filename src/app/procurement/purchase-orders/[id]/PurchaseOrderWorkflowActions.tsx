'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { approvePurchaseOrder, submitPOForApproval, updatePoCommercialTerms } from '@/app/actions/poActions';
import { ratifyLegacyCanvassApproval } from '@/app/actions/canvass';

interface ValidationFailure {
  rule: string;
  code: string;
  message: string;
  actionRequired: string;
}

interface Props {
  poId: string;
  poNumber: string;
  poUpdatedAtIso: string;
  canvassFormId?: string | null;
  canvassNumber?: string | null;
  status: string;
  canSubmit: boolean;
  canEditDraft: boolean;
  canApprove: boolean;
  canRatifyLegacyCanvass: boolean;
  isSelfPreparer: boolean;
  canReceiveDelivery: boolean;
  supplierIsVatable: boolean;
  hasZeroVat: boolean;
  commercialSummary: {
    deliveryCommitment: string | null;
    paymentTerms: string | null;
    paymentTermsDays: number | null;
    paymentTrigger: string | null;
    termsComplete: boolean;
    approvalEvidenceClass: string;
    commercialReviewPending: boolean;
  };
}

export default function PurchaseOrderWorkflowActions({
  poId,
  poNumber,
  poUpdatedAtIso,
  canvassFormId,
  canvassNumber,
  status,
  canSubmit,
  canEditDraft,
  canApprove,
  canRatifyLegacyCanvass,
  isSelfPreparer,
  canReceiveDelivery,
  supplierIsVatable,
  hasZeroVat,
  commercialSummary,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [failures, setFailures] = useState<ValidationFailure[]>([]);

  // Commercial terms completion form state
  const [showTermsEditor, setShowTermsEditor] = useState(false);
  const [deliveryCommitment, setDeliveryCommitment] = useState(commercialSummary.deliveryCommitment || '');
  const [paymentTerms, setPaymentTerms] = useState(commercialSummary.paymentTerms || '');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [termsReason, setTermsReason] = useState('');
  const [applyVatBreakdown, setApplyVatBreakdown] = useState(false);

  // Present-day legacy ratification form state
  const [showRatifyForm, setShowRatifyForm] = useState(false);
  const [ratifyReason, setRatifyReason] = useState('');

  function handleSaveCommercialTerms() {
    setNotice(null);
    setFailures([]);
    startTransition(async () => {
      const res = await updatePoCommercialTerms(poId, {
        deliveryCommitment,
        paymentTerms,
        applyVatBreakdown,
        evidenceRef,
        reason: termsReason,
        expectedUpdatedAt: poUpdatedAtIso,
      });
      if (res?.success) {
        setShowTermsEditor(false);
        setNotice({ kind: 'success', text: res.message || 'Commercial terms saved to DRAFT PO.' });
        router.refresh();
      } else {
        setNotice({ kind: 'error', text: res?.error || 'Could not save commercial terms.' });
      }
    });
  }

  function handleRatifyLegacy() {
    if (!canvassFormId) return;
    setNotice(null);
    setFailures([]);
    startTransition(async () => {
      const res = await ratifyLegacyCanvassApproval(canvassFormId, ratifyReason);
      if (res?.success) {
        setShowRatifyForm(false);
        setRatifyReason('');
        setNotice({ kind: 'success', text: res.message || 'Present-day independent ratification recorded.' });
        router.refresh();
      } else {
        setNotice({ kind: 'error', text: res?.error || 'Unable to record independent ratification.' });
      }
    });
  }

  function handleSubmit() {
    setNotice(null);
    setFailures([]);
    startTransition(async () => {
      const res = await submitPOForApproval(poId);
      if (res?.success) {
        setNotice({ kind: 'success', text: `Purchase Order ${poNumber} passed all pre-submission safeguards and was submitted for independent Project Director approval.` });
        router.refresh();
      } else {
        setFailures(Array.isArray(res?.validationFailures) ? res.validationFailures : []);
        setNotice({ kind: 'error', text: res?.error || 'Unable to submit Purchase Order.' });
      }
    });
  }

  function handleApprove() {
    setNotice(null);
    setFailures([]);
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
      ? !commercialSummary.termsComplete
        ? { text: 'Missing verified supplier commercial terms (delivery commitment and/or payment terms). Complete verified terms before submitting.', role: 'Purchasing Officer' }
        : commercialSummary.approvalEvidenceClass === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE'
        ? { text: `Historical approval audit evidence is unavailable for ${canvassNumber || 'originating canvass'}. Independent Project Director present-day ratification is required before PO submission.`, role: 'Project Director (Independent)' }
        : commercialSummary.commercialReviewPending
        ? { text: 'Commercial terms supplement altered ranking. Independent Project Director review clearance required before submission.', role: 'Project Director (Independent)' }
        : { text: 'Draft Purchase Order commercial terms and approval evidence verified. Purchasing Officer may submit for independent approval.', role: 'Purchasing Officer' }
      : status === 'FOR_REVIEW'
      ? { text: 'Submitted for approval. Awaiting independent Project Director approval (preparer cannot self-approve).', role: 'Project Director (Independent)' }
      : status === 'APPROVED' || status === 'PARTIAL_DELIVERY' || status === 'ISSUED'
      ? { text: 'PO approved and committed. Warehouseman / Site Custodian may record incoming deliveries.', role: 'Warehouseman / Site Custodian' }
      : { text: `Purchase Order status: ${status}.`, role: 'Completed / Closed' };

  return (
    <div style={{ marginTop: '24px' }}>
      {/* Commercial Terms & Approval Audit Readiness Panel */}
      <div
        data-testid="po-commercial-readiness-panel"
        style={{
          padding: '14px 16px',
          borderRadius: '8px',
          marginBottom: '14px',
          background: 'rgba(15, 23, 42, 0.55)',
          border: '1px solid var(--glass-border)',
          fontSize: '0.86rem',
        }}
      >
        <div style={{ fontWeight: 700, color: 'var(--accent-color)', marginBottom: '8px' }}>
          Commercial Terms &amp; Approval Audit Readiness
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '8px 16px', color: 'var(--text-secondary)' }}>
          <div>
            Delivery Commitment:{' '}
            <strong style={{ color: commercialSummary.deliveryCommitment ? '#e2e8f0' : '#f59e0b' }}>
              {commercialSummary.deliveryCommitment || 'Missing (Required)'}
            </strong>
          </div>
          <div>
            Payment Terms:{' '}
            <strong style={{ color: commercialSummary.paymentTerms ? '#e2e8f0' : '#f59e0b' }}>
              {commercialSummary.paymentTerms || 'Missing (Required)'}
            </strong>
          </div>
          <div>
            Due-Date Trigger:{' '}
            <strong style={{ color: '#e2e8f0' }}>
              {commercialSummary.paymentTrigger || 'Pending confirmed terms'}
            </strong>
          </div>
          <div>
            Canvass Approval Audit:{' '}
            <strong
              data-testid="po-approval-evidence-class"
              style={{
                color:
                  commercialSummary.approvalEvidenceClass === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE'
                    ? '#f59e0b'
                    : '#4ade80',
              }}
            >
              {commercialSummary.approvalEvidenceClass}
            </strong>
          </div>
        </div>
      </div>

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
            padding: '12px 14px',
            borderRadius: '6px',
            marginBottom: '14px',
            background: notice.kind === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)',
            border: notice.kind === 'error' ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
            color: notice.kind === 'error' ? '#fca5a5' : '#6ee7b7',
          }}
        >
          <div>{notice.text}</div>
          {failures.length > 0 && (
            <ul data-testid="po-validation-failures" style={{ margin: '8px 0 0 18px', padding: 0, fontSize: '0.84rem' }}>
              {failures.map((f, idx) => (
                <li key={idx} style={{ marginBottom: '4px' }}>
                  <strong>[Rule {f.rule} · {f.code}]</strong> {f.message} — <em>{f.actionRequired}</em>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Non-Destructive Commercial Terms Completion Form (DRAFT PO only) */}
      {showTermsEditor && status === 'DRAFT' && canEditDraft && (
        <div
          data-testid="po-commercial-terms-form"
          style={{
            padding: '16px',
            borderRadius: '8px',
            marginBottom: '16px',
            background: 'rgba(0,0,0,0.35)',
            border: '1px solid var(--glass-border)',
          }}
        >
          <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent-color)' }}>
            Complete Verified Commercial Terms (Non-Destructive — Status Remains DRAFT)
          </h4>
          <p style={{ margin: '0 0 12px 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Records verified supplier delivery commitment and payment terms without altering PO number, supplier, quantities, prices, or total. Do not enter supplier master defaults without supplier confirmation.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', marginBottom: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Delivery Commitment *</label>
              <input
                data-testid="po-delivery-input"
                type="text"
                placeholder='e.g. "7 Days after PO" or "On-hand"'
                value={deliveryCommitment}
                onChange={(e) => setDeliveryCommitment(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.06)', color: '#fff', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Payment Terms *</label>
              <input
                data-testid="po-payment-input"
                type="text"
                placeholder='e.g. "COD", "30 Days after Delivery", "50% Down / 50% Delivery"'
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.06)', color: '#fff', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Supporting Evidence / Source Reference *</label>
              <input
                data-testid="po-evidence-input"
                type="text"
                placeholder="e.g. Supplier Quotation Ref / Confirmation Email"
                value={evidenceRef}
                onChange={(e) => setEvidenceRef(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.06)', color: '#fff', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Reason for Completion *</label>
              <input
                data-testid="po-terms-reason-input"
                type="text"
                placeholder="e.g. Supplier-confirmed commercial terms recorded prior to PO submission"
                value={termsReason}
                onChange={(e) => setTermsReason(e.target.value)}
                style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.06)', color: '#fff', boxSizing: 'border-box' }}
              />
            </div>
          </div>
          {supplierIsVatable && hasZeroVat && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: '#fde68a', marginBottom: '12px', cursor: 'pointer' }}>
              <input type="checkbox" checked={applyVatBreakdown} onChange={(e) => setApplyVatBreakdown(e.target.checked)} />
              Apply 12% VAT-inclusive breakdown (keeps total unchanged, splits Net + 12% VAT for VAT-registered supplier)
            </label>
          )}
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setShowTermsEditor(false)} style={{ background: 'transparent', border: '1px solid var(--glass-border)', color: '#fff', padding: '8px 14px', borderRadius: '6px', cursor: 'pointer' }}>
              Cancel
            </button>
            <button
              type="button"
              data-testid="btn-save-po-commercial-terms"
              disabled={isPending || !deliveryCommitment.trim() || !paymentTerms.trim() || !evidenceRef.trim() || !termsReason.trim()}
              onClick={handleSaveCommercialTerms}
              style={{ background: '#4ade80', border: 'none', color: '#000', fontWeight: 'bold', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer' }}
            >
              {isPending ? 'Saving...' : 'Save Commercial Terms'}
            </button>
          </div>
        </div>
      )}

      {/* Controlled Present-Day Independent Ratification Form */}
      {showRatifyForm && canRatifyLegacyCanvass && canvassFormId && (
        <div
          data-testid="po-ratify-legacy-form"
          style={{
            padding: '16px',
            borderRadius: '8px',
            marginBottom: '16px',
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
          }}
        >
          <h4 style={{ margin: '0 0 8px 0', color: '#fde68a' }}>
            Present-Day Independent Ratification — {canvassNumber}
          </h4>
          <p style={{ margin: '0 0 10px 0', fontSize: '0.82rem', color: '#e2e8f0' }}>
            Original historical endorsement/approval audit events were unavailable for this pre-audit canvass. Recording this present-day independent ratification creates a distinct, timestamped AuditLog event without altering historical records.
          </p>
          <textarea
            data-testid="po-ratify-reason-input"
            rows={2}
            value={ratifyReason}
            onChange={(e) => setRatifyReason(e.target.value)}
            placeholder="Enter independent verification rationale (e.g., Reviewed 3 quotations, commercial terms, and supplier selection independently)..."
            style={{ width: '100%', padding: '8px', borderRadius: '4px', border: '1px solid var(--glass-border)', background: 'rgba(0,0,0,0.35)', color: '#fff', marginBottom: '10px', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setShowRatifyForm(false)} style={{ background: 'transparent', border: '1px solid var(--glass-border)', color: '#fff', padding: '8px 14px', borderRadius: '6px', cursor: 'pointer' }}>
              Cancel
            </button>
            <button
              type="button"
              data-testid="btn-confirm-ratify-legacy"
              disabled={isPending || !ratifyReason.trim()}
              onClick={handleRatifyLegacy}
              style={{ background: '#f59e0b', border: 'none', color: '#000', fontWeight: 'bold', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer' }}
            >
              {isPending ? 'Recording...' : 'Confirm Independent Ratification'}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '12px' }}>
        {status === 'DRAFT' && canEditDraft && (
          <button
            type="button"
            data-testid="btn-open-po-commercial-terms"
            disabled={isPending}
            onClick={() => setShowTermsEditor(!showTermsEditor)}
            style={{
              background: 'transparent',
              border: '1px solid var(--accent-color)',
              color: 'var(--accent-color)',
              fontWeight: 'bold',
              padding: '10px 16px',
              borderRadius: '6px',
              cursor: 'pointer',
            }}
          >
            📋 {commercialSummary.termsComplete ? 'Review / Update Commercial Terms' : 'Complete Commercial Terms'}
          </button>
        )}

        {status === 'DRAFT' &&
          canRatifyLegacyCanvass &&
          canvassFormId &&
          commercialSummary.approvalEvidenceClass === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE' && (
            <button
              type="button"
              data-testid="btn-open-ratify-legacy"
              disabled={isPending}
              onClick={() => setShowRatifyForm(!showRatifyForm)}
              style={{
                background: '#f59e0b',
                border: 'none',
                color: '#000',
                fontWeight: 'bold',
                padding: '10px 16px',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              ✍️ Independent Legacy Ratification
            </button>
          )}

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
            {isPending ? 'Validating & Submitting...' : '📤 Submit PO for Approval'}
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
