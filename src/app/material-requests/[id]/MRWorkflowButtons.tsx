'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  updateMRStatus,
  runMRFAIValidation,
  type MrfWorkflowActionResult,
} from '@/app/actions/mutations';

interface EligibleApprover {
  id: string;
  name: string;
  role: string;
}

interface Props {
  mrId: string;
  status: string;
  currentUser: { id: string; name: string | null; role: string } | null;
  requesterId?: string;
  preparerId?: string | null;
  hasPoAllocation?: boolean;
  eligibleApprovers?: EligibleApprover[];
}

const PREPARER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'OPERATIONS_MANAGER',
  'PROJECT_ENGINEER',
  'SITE_ENGINEER',
  'MATERIALS_ENGINEER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'COST_ENGINEER',
  'COST_CONTROL',
  'PURCHASING_OFFICER',
  'PURCHASING_MANAGER',
  'WAREHOUSEMAN',
]);

const CHECKER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'OPERATIONS_MANAGER',
  'COST_CONTROL',
  'COST_ENGINEER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'PURCHASING_MANAGER',
]);

const APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'PROJECT_MANAGER',
  'OPERATIONS_MANAGER',
  'PURCHASING_MANAGER',
]);

export default function MRWorkflowButtons({
  mrId,
  status,
  currentUser,
  requesterId,
  preparerId,
  hasPoAllocation = false,
  eligibleApprovers = [],
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<MrfWorkflowActionResult | null>(null);

  const role = (currentUser?.role || '').trim().toUpperCase();
  if (!role || role === 'GUEST_USER' || role === 'GUEST') return null;

  const canPrepare = PREPARER_ROLES.has(role);
  const canCheck = CHECKER_ROLES.has(role);
  const canApproveRole = APPROVER_ROLES.has(role);
  const isSelfCreator = Boolean(
    currentUser?.id &&
      (currentUser.id === requesterId || (preparerId && currentUser.id === preparerId))
  );
  const canApproveFinal = canApproveRole && !isSelfCreator;
  const canCancelDraft =
    ['DRAFT', 'AI_CHECKING', 'RETURNED'].includes(status) && (isSelfCreator || canApproveRole);
  const canCancelInFlight = ['SUBMITTED', 'FOR_REVIEW'].includes(status) && canApproveRole;
  const canCancelApproved = status === 'APPROVED' && canApproveRole && !hasPoAllocation;

  function handleAIValidation() {
    if (isPending) return;
    setFeedback(null);
    setActiveAction('AI_CHECK');
    startTransition(async () => {
      try {
        const res = await runMRFAIValidation(mrId);
        setFeedback(res);
        if (res.ok) router.refresh();
      } catch {
        setFeedback({
          ok: false,
          code: 'NETWORK_OR_SERVER_ERROR',
          message: 'Unable to run AI validation due to a connection or server interruption.',
          retryable: true,
          requiredAction: 'Refresh the page and retry.',
        });
      } finally {
        setActiveAction(null);
      }
    });
  }

  function handleStatusUpdate(newStatus: string, confirmMessage?: string) {
    if (isPending || !currentUser?.id) return;
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    setFeedback(null);
    setActiveAction(newStatus);
    startTransition(async () => {
      try {
        const res = await updateMRStatus(mrId, newStatus, currentUser.id);
        setFeedback(res);
        if (res.ok) router.refresh();
      } catch {
        setFeedback({
          ok: false,
          code: 'NETWORK_OR_SERVER_ERROR',
          message: 'Unable to complete the Material Request status transition. Refresh to check the current state.',
          retryable: true,
          requiredAction: 'Refresh the page and try again.',
        });
      } finally {
        setActiveAction(null);
      }
    });
  }

  return (
    <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Maker-Checker Separation of Duties notice when requester/preparer views FOR_REVIEW */}
      {status === 'FOR_REVIEW' && canApproveRole && isSelfCreator && (
        <div
          role="status"
          data-testid="mrf-sod-notice"
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fcd34d',
            fontSize: '0.88rem',
            lineHeight: 1.5,
          }}
        >
          <strong style={{ display: 'block', marginBottom: '4px', color: '#fde68a' }}>
            🔒 Maker-Checker Separation of Duties (VAL-20) — Independent Approver Required
          </strong>
          <span>
            Your account is recorded as the {currentUser?.id === preparerId ? 'Preparer' : 'Requester'} of this
            Material Request, so self-approval is enforced off. To approve this existing MRF without recreating it,
            sign in as an independent authorized approver assigned to this project:
          </span>
          {eligibleApprovers.length > 0 ? (
            <div style={{ marginTop: '6px', color: '#fef3c7', fontWeight: 600 }}>
              Eligible Independent Approvers:{' '}
              {eligibleApprovers.map((u) => `${u.name} (${u.role.replace(/_/g, ' ')})`).join(' · ')}
            </div>
          ) : (
            <div style={{ marginTop: '6px', color: '#fef3c7' }}>
              Assign an independent Project Manager or Project Director to this project to complete final approval.
            </div>
          )}
        </div>
      )}

      {/* Structured Action Feedback Banner */}
      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          data-testid={feedback.ok ? 'mrf-action-success' : 'mrf-action-error'}
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: feedback.ok ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
            border: `1px solid ${feedback.ok ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)'}`,
            color: feedback.ok ? '#a7f3d0' : '#fecaca',
            fontSize: '0.88rem',
            lineHeight: 1.45,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
            <div>
              <strong style={{ display: 'block', marginBottom: '2px' }}>
                {feedback.ok ? '✅ ' : '⚠️ '}
                {feedback.message}
              </strong>
              {feedback.requiredAction && (
                <div style={{ fontSize: '0.82rem', opacity: 0.92, marginTop: '4px' }}>
                  Next Step: {feedback.requiredAction}
                </div>
              )}
              {feedback.diagnosticRef && (
                <div style={{ fontSize: '0.75rem', opacity: 0.78, marginTop: '4px' }}>
                  Code: {feedback.code} · Ref: {feedback.diagnosticRef}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: '0.9rem',
              }}
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
        {/* Preparation Phase */}
        {status === 'DRAFT' && (
          <button
            type="button"
            data-testid="mrf-btn-ai-check"
            onClick={handleAIValidation}
            disabled={isPending || !canPrepare}
            className="btn-ai"
            title="Validate requested physical materials against approved PRR ceiling"
          >
            {activeAction === 'AI_CHECK' ? 'Running AI Check...' : '🤖 Run AI Check'}
          </button>
        )}

        {(status === 'AI_CHECKING' || status === 'RETURNED') && (
          <>
            <button
              type="button"
              data-testid="mrf-btn-ai-recheck"
              onClick={handleAIValidation}
              disabled={isPending || !canPrepare}
              className="btn-ai"
              title="Re-validate against current PRR resource ceilings"
            >
              {activeAction === 'AI_CHECK' ? 'Running AI Check...' : '🤖 Re-run AI Check'}
            </button>
            <button
              type="button"
              data-testid="mrf-btn-submit"
              onClick={() => handleStatusUpdate('SUBMITTED')}
              disabled={isPending || !canPrepare}
              className="btn-primary"
              title="Submit validated MRF for Cost Control / PM checking"
            >
              {activeAction === 'SUBMITTED' ? 'Submitting...' : '📤 Submit for Review'}
            </button>
          </>
        )}

        {/* Checking Phase */}
        {status === 'SUBMITTED' && (
          <>
            <button
              type="button"
              data-testid="mrf-btn-check"
              onClick={() => handleStatusUpdate('FOR_REVIEW')}
              disabled={isPending || !canCheck}
              className="btn-primary"
              title="Endorse MRF for final independent approval"
            >
              {activeAction === 'FOR_REVIEW' ? 'Endorsing...' : '🔍 Mark as Checked & Endorse'}
            </button>
            <button
              type="button"
              data-testid="mrf-btn-return"
              onClick={() => handleStatusUpdate('RETURNED')}
              disabled={isPending || !canCheck}
              className="btn-warn"
              title="Return MRF to preparer for correction"
            >
              {activeAction === 'RETURNED' ? 'Returning...' : '↩️ Return to Preparer'}
            </button>
          </>
        )}

        {/* Final Approval Phase */}
        {status === 'FOR_REVIEW' && (
          <>
            <button
              type="button"
              data-testid="mrf-btn-approve"
              onClick={() => handleStatusUpdate('APPROVED')}
              disabled={isPending || !canApproveFinal}
              className="btn-success"
              title={
                isSelfCreator
                  ? 'Blocked by Maker-Checker SoD (VAL-20): Requester/Preparer cannot self-approve'
                  : 'Complete final MRF approval and atomically reserve physical material quantities'
              }
            >
              {activeAction === 'APPROVED'
                ? 'Approving...'
                : isSelfCreator
                  ? '🔒 Approve MRF (Independent Approver Required)'
                  : '✅ Approve MRF (Final Approval)'}
            </button>
            <button
              type="button"
              data-testid="mrf-btn-return-review"
              onClick={() => handleStatusUpdate('RETURNED')}
              disabled={isPending || !canApproveRole}
              className="btn-warn"
              title="Return MRF to preparer for revision"
            >
              {activeAction === 'RETURNED' ? 'Returning...' : '↩️ Return for Revision'}
            </button>
            <button
              type="button"
              data-testid="mrf-btn-reject"
              onClick={() => handleStatusUpdate('REJECTED', 'Reject this Material Request? This action cannot be undone.')}
              disabled={isPending || !canApproveRole}
              className="btn-danger"
              title="Reject Material Request"
            >
              {activeAction === 'REJECTED' ? 'Rejecting...' : '❌ Reject MRF'}
            </button>
          </>
        )}

        {/* Controlled Cancel / Reservation Release */}
        {(canCancelDraft || canCancelInFlight || canCancelApproved) && (
          <button
            type="button"
            data-testid="mrf-btn-cancel"
            onClick={() =>
              handleStatusUpdate(
                'CANCELLED',
                status === 'APPROVED'
                  ? 'Cancel this APPROVED Material Request and release its reserved physical material quantities back to the Procurement Resource Requirement balance?'
                  : 'Cancel this Material Request?'
              )
            }
            disabled={isPending}
            className="btn-danger"
            title={
              status === 'APPROVED'
                ? 'Cancel unallocated approved MRF and release reserved procurement quantities'
                : 'Cancel this Material Request'
            }
          >
            {activeAction === 'CANCELLED'
              ? 'Cancelling...'
              : status === 'APPROVED'
                ? '🚫 Cancel & Release Reservation'
                : '🚫 Cancel MRF'}
          </button>
        )}
      </div>

      <style>{`
        .btn-ai {
          background: linear-gradient(135deg, #8b5cf6, #a855f7);
          color: white; border: none; padding: 10px 20px;
          border-radius: 8px; font-weight: bold; cursor: pointer;
          box-shadow: 0 4px 15px rgba(139, 92, 246, 0.4);
          transition: all 0.2s;
        }
        .btn-ai:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(139, 92, 246, 0.6); }
        .btn-ai:disabled { opacity: 0.55; cursor: not-allowed; }

        .btn-primary {
          background-color: var(--accent-color);
          color: #000; border: none; padding: 10px 20px;
          border-radius: 8px; font-weight: bold; cursor: pointer;
          box-shadow: 0 4px 15px rgba(0, 255, 163, 0.3);
          transition: all 0.2s;
        }
        .btn-primary:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(0, 255, 163, 0.5); }
        .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }

        .btn-success {
          background-color: #22c55e;
          color: white; border: none; padding: 10px 20px;
          border-radius: 8px; font-weight: bold; cursor: pointer;
          box-shadow: 0 4px 15px rgba(34, 197, 94, 0.3);
          transition: all 0.2s;
        }
        .btn-success:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(34, 197, 94, 0.5); }
        .btn-success:disabled { opacity: 0.5; cursor: not-allowed; }

        .btn-warn {
          background-color: transparent;
          border: 1px solid #f59e0b; color: #f59e0b;
          padding: 10px 18px; border-radius: 8px; font-weight: bold; cursor: pointer;
          transition: all 0.2s;
        }
        .btn-warn:hover:not(:disabled) { background-color: rgba(245, 158, 11, 0.12); }
        .btn-warn:disabled { opacity: 0.55; cursor: not-allowed; }

        .btn-danger {
          background-color: transparent;
          border: 1px solid #ef4444; color: #ef4444;
          padding: 10px 18px; border-radius: 8px; font-weight: bold; cursor: pointer;
          transition: all 0.2s;
        }
        .btn-danger:hover:not(:disabled) { background-color: rgba(239, 68, 68, 0.1); }
        .btn-danger:disabled { opacity: 0.55; cursor: not-allowed; }
      `}</style>
    </div>
  );
}
