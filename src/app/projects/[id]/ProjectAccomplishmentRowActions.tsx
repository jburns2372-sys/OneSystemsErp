'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  approveProjectAccomplishmentAction,
  endorseProjectAccomplishmentAction,
  recordAccomplishmentInspectionAction,
  rejectProjectAccomplishmentAction,
  submitDraftAccomplishmentAction,
} from '@/app/actions/projectAccomplishmentActions';

export interface RowAccomplishmentLineSummary {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
  claimedQuantity: number;
  verifiedQuantity: number | null;
}

export default function ProjectAccomplishmentRowActions({
  projectId,
  accomplishmentId,
  billingPeriod,
  status,
  allItemsInspected = false,
  canInspect = true,
  canEndorse = true,
  canApprove = true,
  isSelfPreparer = false,
  hasEndorsement = false,
  items = [],
}: {
  projectId?: string;
  accomplishmentId: string;
  billingPeriod?: string;
  status: string;
  allItemsInspected?: boolean;
  canInspect?: boolean;
  canEndorse?: boolean;
  canApprove?: boolean;
  isSelfPreparer?: boolean;
  hasEndorsement?: boolean;
  items?: RowAccomplishmentLineSummary[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  // Inspection & Partial Verification Modal state
  const [showInspectModal, setShowInspectModal] = useState(false);
  const [inspectorName, setInspectorName] = useState('');
  const [inspectionFindings, setInspectionFindings] = useState('');
  const [verifiedMap, setVerifiedMap] = useState<Record<string, string>>({});

  // Endorse Modal state
  const [showEndorseModal, setShowEndorseModal] = useState(false);
  const [endorseRemarks, setEndorseRemarks] = useState('');

  // Return / Reject Modal state
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  if (!['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'REJECTED'].includes(status)) {
    return null;
  }

  const openInspectModal = () => {
    if (!items || items.length === 0) {
      void handleQuickInspect();
      return;
    }
    const init: Record<string, string> = {};
    for (const it of items) {
      init[it.id] = String(it.verifiedQuantity !== null ? it.verifiedQuantity : it.claimedQuantity);
    }
    setVerifiedMap(init);
    setShowInspectModal(true);
  };

  const handleSubmitDraft = async () => {
    setBusy(true);
    try {
      const res = await submitDraftAccomplishmentAction(accomplishmentId, projectId);
      if (!res.success) toast.error(res.error || 'Failed to submit draft.');
      else {
        toast.success('Draft submitted for independent field inspection.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickInspect = async () => {
    setBusy(true);
    try {
      const res = await recordAccomplishmentInspectionAction({ accomplishmentId, projectId });
      if (!res.success) {
        toast.error(res.error || 'Failed to record site inspection.');
      } else {
        toast.success(`Field inspection recorded for ${res.data.inspectedCount} item(s).`);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const itemVerifications = items.map((it) => {
        const raw = Number(verifiedMap[it.id] ?? it.claimedQuantity);
        const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(it.claimedQuantity, raw)) : it.claimedQuantity;
        return {
          accomplishmentItemId: it.id,
          actualQuantityVerified: clamped,
          remarks: clamped < it.claimedQuantity ? `Partial verification (${clamped} of ${it.claimedQuantity} ${it.unit})` : 'Fully verified on site',
        };
      });
      const res = await recordAccomplishmentInspectionAction({
        accomplishmentId,
        projectId,
        inspectorName: inspectorName.trim() || undefined,
        inspectionFindings: inspectionFindings.trim() || undefined,
        itemVerifications,
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to record site inspection.');
      } else {
        toast.success(
          `Field inspection recorded for ${res.data.inspectedCount} item(s)${res.data.partialCount > 0 ? ` (${res.data.partialCount} partial)` : ''}.`
        );
        setShowInspectModal(false);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmEndorse = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await endorseProjectAccomplishmentAction(
        accomplishmentId,
        projectId,
        endorseRemarks.trim() || undefined
      );
      if (!res.success) toast.error(res.error || 'Endorsement failed.');
      else {
        toast.success('Accomplishment endorsed for Project Director final approval.');
        setShowEndorseModal(false);
        setEndorseRemarks('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    setBusy(true);
    try {
      const res = await approveProjectAccomplishmentAction(accomplishmentId, projectId);
      if (!res.success) {
        toast.error(res.error || 'Approval failed.');
      } else {
        toast.success('Accomplishment approved and BOQ earned progress updated.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = rejectReason.trim();
    if (!cleanReason) {
      toast.error('Please enter a return/correction reason.');
      return;
    }
    setBusy(true);
    try {
      const res = await rejectProjectAccomplishmentAction(accomplishmentId, cleanReason, projectId);
      if (!res.success) {
        toast.error(res.error || 'Return/rejection failed.');
      } else {
        toast.success('Accomplishment returned for revision.');
        setShowRejectModal(false);
        setRejectReason('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  if (status === 'DRAFT' || status === 'REJECTED') {
    return (
      <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
        {projectId && (
          <Link
            href={`/accomplishments/${projectId}/new?draftId=${accomplishmentId}`}
            data-testid={`btn-resume-draft-${accomplishmentId}`}
            style={{
              background: 'rgba(59,130,246,0.18)',
              color: '#93c5fd',
              border: '1px solid rgba(59,130,246,0.4)',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            {status === 'REJECTED' ? 'Revise & Resubmit' : 'Resume Draft'}
          </Link>
        )}
        {status === 'DRAFT' && (
          <button
            type="button"
            data-testid={`btn-submit-draft-${accomplishmentId}`}
            disabled={busy}
            onClick={handleSubmitDraft}
            style={{
              background: '#10b981',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: busy ? 'wait' : 'pointer',
            }}
          >
            Submit for Inspection
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {!allItemsInspected && canInspect && !isSelfPreparer && (
          <button
            type="button"
            data-testid={`btn-inspect-${accomplishmentId}`}
            disabled={busy}
            onClick={openInspectModal}
            style={{
              background: '#0284c7',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.6 : 1,
            }}
          >
            Verify Inspection
          </button>
        )}
        {allItemsInspected && !hasEndorsement && canEndorse && !isSelfPreparer && (
          <button
            type="button"
            data-testid={`btn-endorse-${accomplishmentId}`}
            disabled={busy}
            onClick={() => setShowEndorseModal(true)}
            style={{
              background: '#7c3aed',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.6 : 1,
            }}
          >
            Endorse
          </button>
        )}
        {allItemsInspected && canApprove && !isSelfPreparer && (
          <button
            type="button"
            data-testid={`btn-approve-${accomplishmentId}`}
            disabled={busy}
            onClick={handleApprove}
            style={{
              background: '#10b981',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.6 : 1,
            }}
          >
            Approve
          </button>
        )}
        {isSelfPreparer && (
          <span style={{ fontSize: '0.74rem', color: '#fde68a', padding: '4px 8px' }}>
            SoD: Independent approver required
          </span>
        )}
        {(canApprove || canEndorse) && !isSelfPreparer && (
          <button
            type="button"
            data-testid={`btn-reject-${accomplishmentId}`}
            disabled={busy}
            onClick={() => setShowRejectModal(true)}
            style={{
              background: 'rgba(239, 68, 68, 0.15)',
              color: '#fca5a5',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '0.78rem',
              fontWeight: 600,
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.6 : 1,
            }}
          >
            Return / Reject
          </button>
        )}
      </div>

      {/* Field Inspection & Partial Verification Modal */}
      {showInspectModal && (
        <div
          data-testid={`modal-inspect-${accomplishmentId}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
            textAlign: 'left',
          }}
        >
          <form
            onSubmit={handleConfirmInspect}
            style={{
              width: '100%',
              maxWidth: '640px',
              maxHeight: '88vh',
              overflowY: 'auto',
              background: '#0f172a',
              border: '1px solid rgba(56, 189, 248, 0.35)',
              borderRadius: '12px',
              padding: '20px',
              color: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div>
              <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem' }}>
                Field Inspection &amp; Partial Quantity Verification
              </h3>
              <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
                {billingPeriod || accomplishmentId} — Verify actual installed quantities (enter less than claimed for partial verification).
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.78rem', color: '#cbd5e1' }}>
                Inspector Name
                <input
                  type="text"
                  data-testid="input-inspector-name"
                  value={inspectorName}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="Optional (defaults to signed-in user)"
                  style={{ padding: '8px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #334155', color: '#fff' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.78rem', color: '#cbd5e1' }}>
                Site Inspection Findings
                <input
                  type="text"
                  data-testid="input-inspection-findings"
                  value={inspectionFindings}
                  onChange={(e) => setInspectionFindings(e.target.value)}
                  placeholder="Field verification remarks..."
                  style={{ padding: '8px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #334155', color: '#fff' }}
                />
              </label>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                  <th style={{ padding: '6px' }}>BOQ Item</th>
                  <th style={{ padding: '6px', textAlign: 'right' }}>Claimed</th>
                  <th style={{ padding: '6px', textAlign: 'right' }}>Verified Qty</th>
                  <th style={{ padding: '6px', textAlign: 'right' }}>Deferred</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const val = Number(verifiedMap[it.id] ?? it.claimedQuantity);
                  const deferred = Math.max(0, Number((it.claimedQuantity - (Number.isFinite(val) ? val : 0)).toFixed(4)));
                  return (
                    <tr key={it.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={{ padding: '8px 6px' }}>
                        <strong>{it.itemCode}</strong> — {it.description}
                      </td>
                      <td style={{ padding: '8px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {it.claimedQuantity} {it.unit}
                      </td>
                      <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                        <input
                          type="number"
                          step="any"
                          min={0}
                          max={it.claimedQuantity}
                          data-testid={`input-verify-qty-${it.itemCode}`}
                          value={verifiedMap[it.id] ?? String(it.claimedQuantity)}
                          onChange={(e) => setVerifiedMap((prev) => ({ ...prev, [it.id]: e.target.value }))}
                          style={{
                            width: '96px',
                            padding: '6px 8px',
                            borderRadius: '6px',
                            background: '#1e293b',
                            border: '1px solid #38bdf8',
                            color: '#fff',
                            textAlign: 'right',
                          }}
                        />
                      </td>
                      <td style={{ padding: '8px 6px', textAlign: 'right', color: deferred > 0 ? '#fca5a5' : '#64748b' }}>
                        {deferred} {it.unit}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowInspectModal(false)}
                style={{ padding: '8px 14px', borderRadius: '6px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #334155', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="btn-confirm-inspect"
                disabled={busy}
                style={{ padding: '8px 16px', borderRadius: '6px', background: '#0284c7', color: '#fff', border: 'none', fontWeight: 700, cursor: busy ? 'wait' : 'pointer' }}
              >
                {busy ? 'Saving...' : 'Confirm Field Inspection'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Project Manager Endorsement Modal */}
      {showEndorseModal && (
        <div
          data-testid={`modal-endorse-${accomplishmentId}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
            textAlign: 'left',
          }}
        >
          <form
            onSubmit={handleConfirmEndorse}
            style={{
              width: '100%',
              maxWidth: '480px',
              background: '#0f172a',
              border: '1px solid rgba(124, 58, 237, 0.45)',
              borderRadius: '12px',
              padding: '20px',
              color: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Endorse Accomplishment for Final Approval</h3>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
              {billingPeriod || accomplishmentId} — Record independent Project Manager endorsement remarks before forwarding to Project Director.
            </p>
            <textarea
              rows={3}
              data-testid="input-endorse-remarks"
              value={endorseRemarks}
              onChange={(e) => setEndorseRemarks(e.target.value)}
              placeholder="Endorsement remarks (optional)..."
              style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #334155', color: '#fff' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowEndorseModal(false)}
                style={{ padding: '8px 14px', borderRadius: '6px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #334155', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="btn-confirm-endorse"
                disabled={busy}
                style={{ padding: '8px 16px', borderRadius: '6px', background: '#7c3aed', color: '#fff', border: 'none', fontWeight: 700, cursor: busy ? 'wait' : 'pointer' }}
              >
                {busy ? 'Endorsing...' : 'Confirm Endorsement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Return for Correction / Rejection Modal */}
      {showRejectModal && (
        <div
          data-testid={`modal-reject-${accomplishmentId}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
            textAlign: 'left',
          }}
        >
          <form
            onSubmit={handleConfirmReject}
            style={{
              width: '100%',
              maxWidth: '480px',
              background: '#0f172a',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              borderRadius: '12px',
              padding: '20px',
              color: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '1rem', color: '#fca5a5' }}>Return Accomplishment for Correction</h3>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
              {billingPeriod || accomplishmentId} — Provide mandatory correction instructions. Prior submission audit history is preserved.
            </p>
            <textarea
              rows={3}
              required
              data-testid="input-reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter reason for return / correction..."
              style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #ef4444', color: '#fff' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowRejectModal(false)}
                style={{ padding: '8px 14px', borderRadius: '6px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #334155', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="btn-confirm-reject"
                disabled={busy}
                style={{ padding: '8px 16px', borderRadius: '6px', background: '#dc2626', color: '#fff', border: 'none', fontWeight: 700, cursor: busy ? 'wait' : 'pointer' }}
              >
                {busy ? 'Returning...' : 'Confirm Return for Correction'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
