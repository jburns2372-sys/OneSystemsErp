'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  clearAccruedPayment,
  createPaymentIssuanceDraft,
  updatePaymentIssuanceDraft,
  submitPaymentIssuanceRequest,
  approvePaymentIssuanceRequest,
  rejectPaymentIssuanceRequest,
  releasePaymentIssuanceRequest,
} from '@/app/actions/financeActions';

export type PaymentRequestRow = {
  id: string;
  payableId: string;
  amount: number;
  paymentMethod: string;
  paymentRef: string;
  scheduledPayDate: string;
  remarks: string | null;
  status: string;
  preparedById: string;
  preparedByLabel: string;
  submittedById: string | null;
  submittedByLabel: string | null;
  submittedAt: string | null;
  approvedById: string | null;
  approvedByLabel: string | null;
  approvedAt: string | null;
  releasedById: string | null;
  releasedByLabel: string | null;
  releasedAt: string | null;
  rejectedByLabel: string | null;
  rejectionReason: string | null;
  createdAt: string;
};

export default function IssuePaymentForm({
  payable,
  userRole,
  currentUserId = '',
  canIssue,
  canPrepare = false,
  canSubmit = false,
  canApprove = false,
  canRelease = false,
  paymentRequests = [],
}: {
  payable: any;
  userRole: string;
  currentUserId?: string;
  canIssue: boolean;
  canPrepare?: boolean;
  canSubmit?: boolean;
  canApprove?: boolean;
  canRelease?: boolean;
  paymentRequests?: PaymentRequestRow[];
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const supplierTerms = payable.po?.supplier?.paymentTerms || 'BANK TRANSFER';
  const remaining = Math.max(0, Number(payable.amount || 0) - Number(payable.paidAmount || 0));

  const [formData, setFormData] = useState({
    amount: remaining,
    paymentMethod: supplierTerms,
    paymentRef: '',
    scheduledPayDate: new Date(new Date().getTime() + 8 * 60 * 60 * 1000).toISOString().split('T')[0],
    remarks: '',
  });

  const isPaid = payable.status === 'PAID';
  const isAccrued = payable.status === 'ACCRUED';
  const hasInFlight = paymentRequests.some((r) => r.status === 'SUBMITTED' || r.status === 'APPROVED');

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPrepare) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      if (editingId) {
        await updatePaymentIssuanceDraft(editingId, payable.id, formData);
        setNotice('Payment request draft updated. Submit for independent approval when ready.');
        setEditingId(null);
      } else {
        await createPaymentIssuanceDraft({ payableId: payable.id, ...formData });
        setNotice('Payment request draft created (no funds disbursed or AP settled yet).');
      }
      router.refresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to save payment request draft.');
    } finally {
      setLoading(false);
    }
  };

  const handleAction = async (fn: () => Promise<unknown>, successMessage: string) => {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(successMessage);
      router.refresh();
    } catch (err: any) {
      setError(err?.message || 'Workflow action failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    if (!canIssue) return;
    await handleAction(() => clearAccruedPayment(payable.id), 'Accrued payment marked cleared.');
  };

  const statusColor = (status: string) => {
    switch (status) {
      case 'DRAFT': return '#94a3b8';
      case 'SUBMITTED': return '#facc15';
      case 'APPROVED': return '#38bdf8';
      case 'RELEASED': return '#10b981';
      case 'REJECTED': return '#ef4444';
      default: return '#cbd5e1';
    }
  };

  return (
    <div style={{ background: 'var(--bg-secondary)', padding: '24px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
      <h2 style={{ marginTop: 0, marginBottom: '12px', color: 'var(--text-primary)', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', fontSize: '1.15rem' }}>
        Governed Payment Issuance (OBS-PERM-01)
      </h2>

      {canPrepare && !canApprove && !canRelease && !isPaid && (
        <div style={{ marginBottom: '14px', padding: '10px 12px', borderRadius: '8px', background: 'rgba(56,189,248,0.1)', border: '1px solid rgba(56,189,248,0.35)', fontSize: '0.82rem', color: '#bae6fd' }}>
          <strong>Separation of Duties ({userRole}):</strong> You may prepare, edit drafts, and submit payment requests. Independent Project Director approval and release authorization are required before disbursement.
        </div>
      )}

      {error && (
        <div role="alert" style={{ marginBottom: '14px', color: '#fca5a5', padding: '12px', background: 'rgba(239, 68, 68, 0.12)', borderRadius: '8px', border: '1px solid rgba(239, 68, 68, 0.35)', fontSize: '0.85rem' }}>
          {error}
        </div>
      )}

      {notice && (
        <div role="status" style={{ marginBottom: '14px', color: '#86efac', padding: '12px', background: 'rgba(16, 185, 129, 0.12)', borderRadius: '8px', border: '1px solid rgba(16, 185, 129, 0.35)', fontSize: '0.85rem' }}>
          {notice}
        </div>
      )}

      {isPaid ? (
        <div style={{ textAlign: 'center', padding: '26px 16px', background: 'rgba(16, 185, 129, 0.1)', borderRadius: '8px', border: '1px solid rgba(16, 185, 129, 0.3)', marginBottom: '16px' }}>
          <div style={{ fontSize: '2.2rem', marginBottom: '6px' }}>✅</div>
          <h3 style={{ color: '#10b981', margin: '0 0 8px 0' }}>Payment Completely Settled</h3>
          <p style={{ margin: '4px 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>Method: <strong>{payable.paymentMethod}</strong></p>
          <p style={{ margin: '4px 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>Reference: <strong>{payable.paymentRef}</strong></p>
          <p style={{ margin: '4px 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>Date: <strong>{payable.paidAt ? new Date(payable.paidAt).toLocaleDateString() : 'N/A'}</strong></p>
        </div>
      ) : isAccrued ? (
        <div style={{ textAlign: 'center', padding: '26px 16px', background: 'rgba(168, 85, 247, 0.1)', borderRadius: '8px', border: '1px solid rgba(168, 85, 247, 0.3)', marginBottom: '16px' }}>
          <h3 style={{ color: '#a855f7', margin: '0 0 8px 0' }}>Post-Dated Check Issued</h3>
          <p style={{ margin: '4px 0', color: 'var(--text-secondary)' }}>Reference: <strong>{payable.paymentRef}</strong></p>
          <button
            type="button"
            onClick={handleClear}
            disabled={loading || !canIssue}
            style={{ width: '100%', marginTop: '14px', padding: '12px', background: canIssue ? '#a855f7' : 'var(--bg-primary)', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: canIssue ? 'pointer' : 'not-allowed' }}
          >
            {loading ? 'Processing...' : 'Mark Check as Cleared'}
          </button>
        </div>
      ) : null}

      {/* Payment Request Queue & Approval / Release Controls */}
      {paymentRequests.length > 0 && (
        <div data-testid="payment-request-list" style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '18px' }}>
          <h3 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Payment Issuance Requests ({paymentRequests.length})
          </h3>
          {paymentRequests.map((req) => {
            const isSelfOriginator =
              Boolean(currentUserId) && (req.preparedById === currentUserId || req.submittedById === currentUserId);
            return (
              <div
                key={req.id}
                data-testid={`payment-request-${req.status}`}
                style={{ padding: '14px', borderRadius: '10px', background: 'rgba(15,23,42,0.55)', border: '1px solid var(--glass-border)' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <strong style={{ color: 'var(--text-primary)', fontSize: '0.95rem' }}>
                    ₱ {req.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} · {req.paymentRef}
                  </strong>
                  <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, border: `1px solid ${statusColor(req.status)}`, color: statusColor(req.status) }}>
                    {req.status}
                  </span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div>Method: {req.paymentMethod} · Scheduled: {new Date(req.scheduledPayDate).toLocaleDateString()}</div>
                  <div>Prepared by: {req.preparedByLabel}</div>
                  {req.submittedByLabel && <div>Submitted by: {req.submittedByLabel}</div>}
                  {req.approvedByLabel && <div>Approved by: {req.approvedByLabel}</div>}
                  {req.releasedByLabel && <div>Released by: {req.releasedByLabel}</div>}
                  {req.rejectionReason && <div style={{ color: '#fca5a5' }}>Rejected ({req.rejectedByLabel}): {req.rejectionReason}</div>}
                  {req.remarks && <div>Remarks: {req.remarks}</div>}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                  {req.status === 'DRAFT' && canPrepare && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setEditingId(req.id);
                        setFormData({
                          amount: req.amount,
                          paymentMethod: req.paymentMethod,
                          paymentRef: req.paymentRef,
                          scheduledPayDate: req.scheduledPayDate.slice(0, 10),
                          remarks: req.remarks || '',
                        });
                      }}
                      style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid var(--glass-border)', background: 'transparent', color: 'var(--text-primary)', fontSize: '0.8rem', cursor: 'pointer' }}
                    >
                      Edit Draft
                    </button>
                  )}

                  {req.status === 'DRAFT' && canSubmit && (
                    <button
                      type="button"
                      disabled={loading}
                      data-testid="btn-submit-payment-request"
                      onClick={() =>
                        handleAction(
                          () => submitPaymentIssuanceRequest(req.id, payable.id),
                          'Payment request submitted for independent Project Director approval.'
                        )
                      }
                      style={{ padding: '7px 12px', borderRadius: '6px', border: 'none', background: '#facc15', color: '#000', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                    >
                      Submit for Approval
                    </button>
                  )}

                  {req.status === 'SUBMITTED' && canApprove && !isSelfOriginator && (
                    <>
                      <button
                        type="button"
                        disabled={loading}
                        data-testid="btn-approve-payment-request"
                        onClick={() =>
                          handleAction(
                            () => approvePaymentIssuanceRequest(req.id, payable.id),
                            'Payment request approved. Ready for authorized release.'
                          )
                        }
                        style={{ padding: '7px 12px', borderRadius: '6px', border: 'none', background: '#10b981', color: '#000', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                      >
                        Approve Payment
                      </button>
                      <input
                        type="text"
                        placeholder="Rejection reason..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--glass-border)', background: 'var(--bg-primary)', color: 'var(--text-primary)', fontSize: '0.78rem' }}
                      />
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() =>
                          handleAction(
                            () => rejectPaymentIssuanceRequest(req.id, payable.id, rejectReason || 'Returned by approver'),
                            'Payment request rejected.'
                          )
                        }
                        style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #ef4444', background: 'transparent', color: '#fca5a5', fontSize: '0.8rem', cursor: 'pointer' }}
                      >
                        Reject
                      </button>
                    </>
                  )}

                  {req.status === 'SUBMITTED' && isSelfOriginator && (
                    <span style={{ fontSize: '0.76rem', color: '#fde68a' }}>
                      Awaiting independent approval (preparer/submitter cannot self-approve).
                    </span>
                  )}

                  {req.status === 'APPROVED' && canRelease && !isSelfOriginator && (
                    <button
                      type="button"
                      disabled={loading}
                      data-testid="btn-release-payment-request"
                      onClick={() =>
                        handleAction(
                          () => releasePaymentIssuanceRequest(req.id, payable.id),
                          'Simulated payment release authorized, Accounts Payable settled, and Expense posted.'
                        )
                      }
                      style={{ padding: '8px 14px', borderRadius: '6px', border: 'none', background: 'var(--accent-color)', color: '#000', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
                    >
                      Authorize Simulated Release &amp; Mark Paid
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Prepare / Edit Draft Form */}
      {!isPaid && !isAccrued && canPrepare && (!hasInFlight || editingId) && (
        <form onSubmit={handleSaveDraft} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <h3 style={{ margin: 0, fontSize: '0.92rem', color: 'var(--text-primary)' }}>
            {editingId ? 'Edit Payment Request Draft' : 'Prepare Payment Request Draft'}
          </h3>

          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>Amount (₱)</label>
            <input
              type="number"
              step="0.01"
              required
              min={0.01}
              max={remaining}
              value={formData.amount}
              onChange={(e) => setFormData({ ...formData, amount: parseFloat(e.target.value) })}
              style={{ width: '100%', padding: '10px', background: 'var(--bg-primary)', border: '1px solid var(--glass-border)', color: 'var(--text-primary)', borderRadius: '6px', fontWeight: 'bold' }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>Payment Method</label>
              <select
                value={formData.paymentMethod}
                onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                style={{ width: '100%', padding: '10px', background: 'var(--bg-primary)', border: '1px solid var(--glass-border)', color: 'var(--text-primary)', borderRadius: '6px' }}
              >
                <option value="BANK TRANSFER">BANK TRANSFER</option>
                <option value="DATED CHECK ON DELIVERY">DATED CHECK ON DELIVERY</option>
                <option value="CASH ON DELIVERY">CASH ON DELIVERY</option>
                <option value="PDC 30">PDC 30</option>
                <option value="PDC 45">PDC 45</option>
                <option value="PDC 60">PDC 60</option>
                <option value="GCASH">GCASH</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>Scheduled Pay Date</label>
              <input
                type="date"
                required
                value={formData.scheduledPayDate}
                onChange={(e) => setFormData({ ...formData, scheduledPayDate: e.target.value })}
                style={{ width: '100%', padding: '10px', background: 'var(--bg-primary)', border: '1px solid var(--glass-border)', color: 'var(--text-primary)', borderRadius: '6px' }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>Reference Number (Voucher / Check Ref)</label>
            <input
              type="text"
              required
              placeholder="e.g., PV-TRN-A-002"
              value={formData.paymentRef}
              onChange={(e) => setFormData({ ...formData, paymentRef: e.target.value })}
              style={{ width: '100%', padding: '10px', background: 'var(--bg-primary)', border: '1px solid var(--glass-border)', color: 'var(--text-primary)', borderRadius: '6px' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>Remarks</label>
            <input
              type="text"
              placeholder="Optional supporting remarks..."
              value={formData.remarks}
              onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
              style={{ width: '100%', padding: '10px', background: 'var(--bg-primary)', border: '1px solid var(--glass-border)', color: 'var(--text-primary)', borderRadius: '6px' }}
            />
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="submit"
              disabled={loading}
              data-testid="btn-save-payment-draft"
              style={{ flex: 1, padding: '12px', background: 'var(--accent-color)', color: '#000', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
            >
              {loading ? 'Saving...' : editingId ? 'Update Draft' : 'Save Payment Request Draft'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => setEditingId(null)}
                style={{ padding: '12px 16px', background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--glass-border)', borderRadius: '8px', cursor: 'pointer' }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {!isPaid && !isAccrued && !canPrepare && paymentRequests.length === 0 && (
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', margin: 0 }}>
          No payment request has been submitted yet. A Finance Officer must prepare and submit a payment request before approval and release.
        </p>
      )}
    </div>
  );
}
