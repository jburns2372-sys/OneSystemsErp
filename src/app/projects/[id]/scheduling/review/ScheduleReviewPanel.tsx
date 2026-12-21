'use client';

import React, { useState, useTransition, useRef } from 'react';
import { useRouter } from 'next/navigation';

function formatMoney(v: any): string {
  const n = Number(v || 0);
  return `₱ ${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function ScheduleReviewPanel({
  schedule,
  projectId,
  actor,
}: {
  schedule: any;
  projectId: string;
  actor?: any;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [comments, setComments] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; title: string; details?: string[] } | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  if (!schedule) return null;

  const status = schedule.workflowStatus || schedule.status;
  const approvals = Array.isArray(schedule.approvals) ? schedule.approvals : [];
  const reviewComments = Array.isArray(schedule.reviewComments) ? schedule.reviewComments : [];
  const currentRoundApprovals = approvals.filter((a: any) => a.reviewRound === schedule.reviewRound);
  const technicalApproval = currentRoundApprovals.find(
    (a: any) => a.approvalStage === 'TECHNICAL' && a.decision === 'APPROVE'
  );
  const financeApproval = currentRoundApprovals.find(
    (a: any) => a.approvalStage === 'FINANCE' && a.decision === 'APPROVE'
  );
  const latestReturn = approvals.find((a: any) => a.decision === 'RETURN_FOR_REVISION' || a.decision === 'REJECT');

  const hasTechnicalApproval = Boolean(technicalApproval);
  const hasFinanceApproval = Boolean(financeApproval);

  // Authoritative project role & permission flags resolved server-side in ProjectSchedulingHub
  const projectRole: string = actor?.projectRole || actor?.role || '';
  const perms = actor?.permissions || {};

  const isEngineer = ['PROJECT_ENGINEER', 'SITE_ENGINEER'].includes(projectRole);
  const isProjectManager = projectRole === 'PROJECT_MANAGER';
  const isFinanceOfficer = projectRole === 'FINANCE_OFFICER';
  const isDirector = projectRole === 'DIRECTORS' || projectRole === 'PROJECT_DIRECTOR';

  const canEngineerSubmit = isEngineer && Boolean(perms.canSubmit);
  const canEngineerRevise = isEngineer && Boolean(perms.canRevise);
  const canPmReview = isProjectManager && Boolean(perms.canReview);
  const canPmApproveTech = isProjectManager && Boolean(perms.canRecommend);
  const canPmReturn = isProjectManager && Boolean(perms.canReturnForCorrection);
  const canFinanceReview = isFinanceOfficer && Boolean(perms.canReview);
  const canFinanceApprove = isFinanceOfficer && Boolean(perms.canRecommend);
  const canFinanceReturn = isFinanceOfficer && Boolean(perms.canReturnForCorrection);
  const canDirectorActivate = isDirector && Boolean(perms.canApprove);
  const canDirectorReturn = isDirector && Boolean(perms.canReturnForCorrection);

  const postAction = async (actionUrl: string, bodyData: Record<string, any> = {}, rowVersionOverride?: number) => {
    const res = await fetch(`/api/projects/${projectId}/scheduling/${schedule.id}/${actionUrl}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedRowVersion: rowVersionOverride ?? schedule.rowVersion,
        ...bodyData,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (actionUrl === 'baseline/activate' && [400, 403].includes(res.status)) {
        idempotencyKeyRef.current = null;
      }
      const err: any = new Error(data.error || 'Workflow action failed');
      err.details = Array.isArray(data.errors) ? data.errors : undefined;
      throw err;
    }
    return data;
  };

  const handleAction = (actionUrl: string, bodyData: Record<string, any> = {}, successMsg?: string) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        await postAction(actionUrl, bodyData);
        if (actionUrl === 'baseline/activate') {
          idempotencyKeyRef.current = null;
        }
        setComments('');
        setRevisionReason('');
        setFeedback({ type: 'success', title: successMsg || 'Workflow transition recorded.' });
        router.refresh();
      } catch (err: any) {
        setFeedback({
          type: 'error',
          title: err?.message || 'Action failed',
          details: err?.details,
        });
      }
    });
  };

  // Cohesive Director action: runs existing mandatory baseline/submit then baseline/activate
  // preserving both backend authorization checks, rowVersion increments, and AuditLog entries.
  const handleDirectorApproveAndActivate = () => {
    setFeedback(null);
    startTransition(async () => {
      try {
        let nextRowVersion = Number(schedule.rowVersion);
        if (status === 'TECHNICALLY_APPROVED') {
          await postAction('baseline/submit', {}, nextRowVersion);
          nextRowVersion += 1;
        }
        if (!idempotencyKeyRef.current) {
          idempotencyKeyRef.current = crypto.randomUUID();
        }
        await postAction(
          'baseline/activate',
          { idempotencyKey: idempotencyKeyRef.current },
          nextRowVersion
        );
        idempotencyKeyRef.current = null;
        setFeedback({ type: 'success', title: 'Official schedule baseline approved and activated.' });
        router.refresh();
      } catch (err: any) {
        setFeedback({
          type: 'error',
          title: err?.message || 'Baseline activation failed',
          details: err?.details,
        });
        router.refresh();
      }
    });
  };

  const stageOwner =
    ['AI_GENERATED_DRAFT', 'TECHNICAL_REVISIONS_REQUIRED', 'INVALID_GENERATED_DRAFT', 'DRAFT'].includes(status)
      ? 'Project Engineer'
      : ['READY_FOR_REVIEW', 'UNDER_TECHNICAL_REVIEW'].includes(status)
        ? 'Project Manager'
        : status === 'TECHNICALLY_APPROVED' && !hasFinanceApproval
          ? 'Finance Officer'
          : status === 'TECHNICALLY_APPROVED' || status === 'PENDING_BASELINE_APPROVAL'
            ? 'Project Director'
            : status === 'ACTIVE_BASELINE'
              ? 'Locked Official Baseline'
              : status;

  const renderActions = () => {
    switch (status) {
      case 'AI_GENERATED_DRAFT':
      case 'TECHNICAL_REVISIONS_REQUIRED':
      case 'INVALID_GENERATED_DRAFT':
      case 'DRAFT':
        if (!canEngineerSubmit) {
          return (
            <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
              Waiting for the assigned <strong>Project Engineer</strong> to validate and submit this schedule draft for
              technical review.
            </div>
          );
        }
        return (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="btn-validate-submit"
              onClick={() =>
                handleAction(
                  'review/validate',
                  {},
                  'Schedule passed automated checks and was submitted for Project Manager technical review.'
                )
              }
              disabled={isPending}
              className="btn btn-primary"
            >
              {isPending ? 'Validating & Submitting…' : 'Validate & Submit for Technical Review'}
            </button>
          </div>
        );

      case 'READY_FOR_REVIEW':
        if (!canPmReview) {
          return (
            <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
              Schedule is submitted and awaiting <strong>Project Manager</strong> technical review.
            </div>
          );
        }
        return (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-start-review"
              onClick={() => handleAction('review/start', {}, 'Technical review started.')}
              disabled={isPending}
              className="btn btn-primary"
            >
              {isPending ? 'Starting Review…' : 'Start Technical Review'}
            </button>
          </div>
        );

      case 'UNDER_TECHNICAL_REVIEW':
        if (canPmApproveTech || canPmReview || canPmReturn) {
          return (
            <div style={{ display: 'grid', gap: '10px' }}>
              {canPmReview && (
                <div>
                  <button
                    type="button"
                    data-testid="btn-add-tech-checklist"
                    onClick={() => handleAction('review/comments', {}, 'Standard technical checklist comments recorded.')}
                    disabled={isPending}
                    className="btn btn-secondary"
                    style={{ fontSize: '0.82rem' }}
                  >
                    Record Standard Technical Review Checklist
                  </button>
                </div>
              )}
              <textarea
                data-testid="workflow-comments-input"
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="Enter technical approval notes or clear return-for-correction reason…"
                rows={3}
                style={{
                  width: '100%',
                  padding: '10px',
                  borderRadius: '6px',
                  background: 'rgba(15, 23, 42, 0.85)',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                }}
              />
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {canPmApproveTech && (
                  <button
                    type="button"
                    data-testid="btn-approve-technical"
                    onClick={() =>
                      handleAction('review/approve', { comments }, 'Technical approval recorded. Ready for Finance review.')
                    }
                    disabled={isPending || !comments.trim()}
                    className="btn btn-success"
                  >
                    Approve Technically
                  </button>
                )}
                {canPmReturn && (
                  <button
                    type="button"
                    data-testid="btn-return-correction"
                    onClick={() =>
                      handleAction('review/return', { reason: comments }, 'Schedule returned to Project Engineer for correction.')
                    }
                    disabled={isPending || !comments.trim()}
                    className="btn btn-warning"
                  >
                    Return for Correction
                  </button>
                )}
              </div>
            </div>
          );
        }
        if (canFinanceReview) {
          return (
            <div style={{ display: 'grid', gap: '10px' }}>
              <div data-testid="workflow-waiting-notice" style={{ color: '#cbd5e1', fontSize: '0.85rem' }}>
                Technical review is underway by the <strong>Project Manager</strong>. Financial approval unlocks once
                technical approval is completed. You may optionally log a preliminary financial review note now.
              </div>
              <div>
                <button
                  type="button"
                  data-testid="btn-add-finance-note"
                  onClick={() => handleAction('review/finance', {}, 'Financial review note recorded.')}
                  disabled={isPending}
                  className="btn btn-info"
                >
                  Record Financial Review Note
                </button>
              </div>
            </div>
          );
        }
        return (
          <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
            Under technical review by the <strong>Project Manager</strong>. No action is required from your role at this stage.
          </div>
        );

      case 'TECHNICALLY_APPROVED':
        if (!hasFinanceApproval) {
          if (canFinanceApprove || canFinanceReturn) {
            return (
              <div style={{ display: 'grid', gap: '10px' }}>
                <div style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
                  Technical approval is complete. Review the BOQ allocation and contract totals above, then record
                  Financial Approval or return to the Engineer with a clear correction reason.
                </div>
                <textarea
                  data-testid="workflow-comments-input"
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  placeholder="Optional note (required if returning for correction)…"
                  rows={2}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '6px',
                    background: 'rgba(15, 23, 42, 0.85)',
                    color: '#f8fafc',
                    border: '1px solid #475569',
                  }}
                />
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  {canFinanceApprove && (
                    <button
                      type="button"
                      data-testid="btn-approve-finance"
                      onClick={() =>
                        handleAction(
                          'review/finance-approve',
                          {},
                          'Financial approval recorded. Schedule is ready for Project Director baseline activation.'
                        )
                      }
                      disabled={isPending}
                      className="btn btn-info"
                    >
                      Approve Financially
                    </button>
                  )}
                  {canFinanceReturn && (
                    <button
                      type="button"
                      data-testid="btn-return-correction"
                      onClick={() =>
                        handleAction('review/return', { reason: comments }, 'Schedule returned for financial/BOQ correction.')
                      }
                      disabled={isPending || !comments.trim()}
                      className="btn btn-warning"
                    >
                      Return for Correction
                    </button>
                  )}
                </div>
              </div>
            );
          }
          return (
            <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
              Technical approval is complete. Waiting for the <strong>Finance Officer</strong> to approve BOQ and
              financial allocations before Project Director activation.
            </div>
          );
        }

        // Both TECHNICAL and FINANCE approvals are complete
        if (canDirectorActivate || canDirectorReturn) {
          return (
            <div style={{ display: 'grid', gap: '10px' }}>
              <div style={{ fontSize: '0.84rem', color: '#6ee7b7' }}>
                Both Technical Approval (PM) and Financial Approval (Finance Officer) are verified for Review Round{' '}
                {schedule.reviewRound}. Ready for final official baseline activation.
              </div>
              <textarea
                data-testid="workflow-comments-input"
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="Reason (required only if returning for correction)…"
                rows={2}
                style={{
                  width: '100%',
                  padding: '10px',
                  borderRadius: '6px',
                  background: 'rgba(15, 23, 42, 0.85)',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                }}
              />
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {canDirectorActivate && (
                  <button
                    type="button"
                    data-testid="btn-approve-activate-baseline"
                    onClick={handleDirectorApproveAndActivate}
                    disabled={isPending}
                    className="btn btn-success"
                  >
                    {isPending ? 'Activating Official Baseline…' : 'Approve & Activate Official Baseline'}
                  </button>
                )}
                {canDirectorReturn && (
                  <button
                    type="button"
                    data-testid="btn-return-correction"
                    onClick={() =>
                      handleAction('review/return', { reason: comments }, 'Schedule returned for correction.')
                    }
                    disabled={isPending || !comments.trim()}
                    className="btn btn-warning"
                  >
                    Return for Correction
                  </button>
                )}
              </div>
            </div>
          );
        }
        return (
          <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
            Technical and Financial approvals are complete. Waiting for the <strong>Project Director</strong> to perform
            final baseline approval and activation.
          </div>
        );

      case 'PENDING_BASELINE_APPROVAL':
        if (!canDirectorActivate && !canDirectorReturn) {
          return (
            <div data-testid="workflow-waiting-notice" style={{ color: '#94a3b8', fontSize: '0.86rem' }}>
              Pending final baseline activation by the <strong>Project Director</strong>.
            </div>
          );
        }
        return (
          <div style={{ display: 'grid', gap: '10px' }}>
            <textarea
              data-testid="workflow-comments-input"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              placeholder="Reason (required only if returning for correction)…"
              rows={2}
              style={{
                width: '100%',
                padding: '10px',
                borderRadius: '6px',
                background: 'rgba(15, 23, 42, 0.85)',
                color: '#f8fafc',
                border: '1px solid #475569',
              }}
            />
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {canDirectorActivate && (
                <button
                  type="button"
                  data-testid="btn-activate-baseline"
                  onClick={handleDirectorApproveAndActivate}
                  disabled={isPending}
                  className="btn btn-success"
                >
                  {isPending ? 'Activating…' : 'Activate Official Baseline'}
                </button>
              )}
              {canDirectorReturn && (
                <button
                  type="button"
                  data-testid="btn-return-correction"
                  onClick={() =>
                    handleAction('review/return', { reason: comments }, 'Schedule returned for correction.')
                  }
                  disabled={isPending || !comments.trim()}
                  className="btn btn-warning"
                >
                  Return for Correction
                </button>
              )}
            </div>
          </div>
        );

      case 'ACTIVE_BASELINE':
        return (
          <div style={{ display: 'grid', gap: '12px' }}>
            <div data-testid="active-baseline-locked-notice" style={{ color: '#34d399', fontWeight: 700, fontSize: '0.9rem' }}>
              Official Baseline {schedule.baselineCode || 'BL'} ({schedule.revisionCode || 'REV'}) is active and
              immutable. Routine ERP operational events synchronize automatically into the Live Working Schedule.
            </div>
            {canEngineerRevise && (
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  data-testid="revision-reason-input"
                  value={revisionReason}
                  onChange={(e) => setRevisionReason(e.target.value)}
                  placeholder="Revision reason (required for a new draft revision)…"
                  style={{
                    flex: '1 1 280px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    background: 'rgba(15, 23, 42, 0.85)',
                    color: '#f8fafc',
                    border: '1px solid #475569',
                    fontSize: '0.84rem',
                  }}
                />
                <button
                  type="button"
                  data-testid="btn-create-revision"
                  onClick={() =>
                    handleAction(
                      'revision',
                      { reason: revisionReason },
                      'Draft schedule revision created for approval workflow.'
                    )
                  }
                  disabled={isPending || !revisionReason.trim()}
                  className="btn btn-primary"
                >
                  Create New Draft Revision
                </button>
              </div>
            )}
          </div>
        );

      default:
        return <div style={{ color: '#94a3b8' }}>Current status: {status}</div>;
    }
  };

  return (
    <div
      className="glass-panel"
      data-testid="schedule-review-panel"
      style={{
        padding: '20px',
        border: '1px solid #334155',
        borderRadius: '10px',
        background: 'rgba(15, 23, 42, 0.88)',
        display: 'grid',
        gap: '16px',
      }}
    >
      {/* Header & Role Context */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h3 style={{ color: '#22d3ee', margin: 0, fontSize: '1.05rem' }}>
            Schedule Governance &amp; Approval Workflow
          </h3>
          <div style={{ fontSize: '0.82rem', color: '#94a3b8', marginTop: '4px' }}>
            Status: <strong data-testid="workflow-status-badge" style={{ color: '#f8fafc' }}>{status}</strong> · Next
            Owner: <strong data-testid="workflow-pending-owner" style={{ color: '#38bdf8' }}>{stageOwner}</strong> ·
            Your Role: <strong style={{ color: '#e2e8f0' }}>{projectRole || 'Assigned User'}</strong> · Row Version:{' '}
            {schedule.rowVersion} · Round: {schedule.reviewRound}
          </div>
        </div>
        {schedule.baselineCode && (
          <span
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              background: 'rgba(16, 185, 129, 0.16)',
              color: '#34d399',
              fontSize: '0.78rem',
              fontWeight: 700,
            }}
          >
            {schedule.baselineCode} ({schedule.revisionCode || 'REV'})
          </span>
        )}
      </div>

      {/* Supporting BOQ & Budget Reconciliation Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
        <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Awarded Contract</div>
          <div style={{ fontSize: '0.94rem', fontWeight: 700, color: '#f8fafc', marginTop: '2px' }}>
            {formatMoney(schedule.awardedContractAmount)}
          </div>
        </div>
        <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Scheduled BOQ Allocation</div>
          <div style={{ fontSize: '0.94rem', fontWeight: 700, color: '#22d3ee', marginTop: '2px' }}>
            {formatMoney(schedule.scheduledAmount)}
          </div>
        </div>
        <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Allocation Variance</div>
          <div
            style={{
              fontSize: '0.94rem',
              fontWeight: 700,
              color: Number(schedule.differenceAmount || 0) === 0 ? '#34d399' : '#f87171',
              marginTop: '2px',
            }}
          >
            {formatMoney(schedule.differenceAmount)}
          </div>
        </div>
        <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Approved BOQ Checksum</div>
          <div style={{ fontSize: '0.8rem', fontFamily: 'monospace', color: '#cbd5e1', marginTop: '4px' }}>
            {schedule.lockedBOQChecksum ? `${String(schedule.lockedBOQChecksum).slice(0, 16)}…` : 'Unbound'}
          </div>
        </div>
      </div>

      {/* 4-Stage Approval Sign-off Checklist */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px', fontSize: '0.78rem' }}>
        {[
          {
            label: '1. Project Engineer',
            done: !['AI_GENERATED_DRAFT', 'TECHNICAL_REVISIONS_REQUIRED', 'INVALID_GENERATED_DRAFT', 'DRAFT'].includes(status),
            detail: ['AI_GENERATED_DRAFT', 'TECHNICAL_REVISIONS_REQUIRED'].includes(status) ? 'Preparation / Revision' : 'Validated & Submitted',
          },
          {
            label: '2. Project Manager',
            done: hasTechnicalApproval || status === 'ACTIVE_BASELINE',
            detail: technicalApproval ? `Approved by ${technicalApproval.reviewerNameSnapshot}` : 'Technical Review Pending',
          },
          {
            label: '3. Finance Officer',
            done: hasFinanceApproval || status === 'ACTIVE_BASELINE',
            detail: financeApproval ? `Approved by ${financeApproval.reviewerNameSnapshot}` : 'Financial Approval Pending',
          },
          {
            label: '4. Project Director',
            done: status === 'ACTIVE_BASELINE',
            detail: status === 'ACTIVE_BASELINE' ? `Activated (${schedule.baselineCode || 'BL'})` : 'Final Baseline Pending',
          },
        ].map((item) => (
          <div
            key={item.label}
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              background: item.done ? 'rgba(16, 185, 129, 0.1)' : '#0f172a',
              border: item.done ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid #334155',
            }}
          >
            <div style={{ fontWeight: 700, color: item.done ? '#34d399' : '#cbd5e1' }}>{item.label}</div>
            <div style={{ color: '#94a3b8', marginTop: '2px' }}>{item.detail}</div>
          </div>
        ))}
      </div>

      {/* Return / Rejection Reason Banner */}
      {latestReturn && ['TECHNICAL_REVISIONS_REQUIRED', 'AI_GENERATED_DRAFT', 'REJECTED'].includes(status) && (
        <div
          data-testid="return-reason-banner"
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fde68a',
            fontSize: '0.84rem',
          }}
        >
          <strong>
            Returned by {latestReturn.reviewerNameSnapshot} ({latestReturn.reviewerRoleSnapshot}, Round{' '}
            {latestReturn.reviewRound}):
          </strong>{' '}
          {latestReturn.comments}
        </div>
      )}

      {/* Inline Validation / Action Feedback */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="workflow-feedback-banner"
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            background: feedback.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
            border:
              feedback.type === 'error'
                ? '1px solid rgba(239, 68, 68, 0.45)'
                : '1px solid rgba(16, 185, 129, 0.45)',
            color: feedback.type === 'error' ? '#fca5a5' : '#6ee7b7',
            fontSize: '0.84rem',
          }}
        >
          <div style={{ fontWeight: 700 }}>{feedback.title}</div>
          {feedback.details && feedback.details.length > 0 && (
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {feedback.details.map((d, idx) => (
                <li key={idx}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Role-Gated Authorized Actions */}
      <div>{renderActions()}</div>

      {/* Completed Approval & Review History */}
      {(approvals.length > 0 || reviewComments.length > 0) && (
        <div
          data-testid="workflow-approval-history"
          style={{ borderTop: '1px solid #334155', paddingTop: '12px', display: 'grid', gap: '8px' }}
        >
          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Approval &amp; Review History ({approvals.length + reviewComments.length})
          </div>
          {approvals.map((a: any) => (
            <div
              key={a.id}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: '#0f172a',
                border: '1px solid #1e293b',
                fontSize: '0.8rem',
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '6px',
              }}
            >
              <span>
                <strong style={{ color: a.decision === 'APPROVE' ? '#34d399' : '#fbbf24' }}>
                  [{a.approvalStage} · {a.decision}]
                </strong>{' '}
                {a.reviewerNameSnapshot} ({a.reviewerRoleSnapshot}) — {a.comments || 'No comment'}
              </span>
              <span style={{ color: '#64748b' }}>
                Round {a.reviewRound} · {a.createdAt ? String(a.createdAt).slice(0, 19).replace('T', ' ') : ''}
              </span>
            </div>
          ))}
          {reviewComments.map((c: any) => (
            <div
              key={c.id}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: '#0f172a',
                border: '1px solid #1e293b',
                fontSize: '0.78rem',
                color: '#cbd5e1',
              }}
            >
              <strong style={{ color: '#38bdf8' }}>[{c.commentType}]</strong> {c.createdByNameSnapshot} (
              {c.createdByRoleSnapshot}): {c.comment}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
