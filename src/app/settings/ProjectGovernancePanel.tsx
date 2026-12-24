'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

type OperationType = 'RESET_TRANSACTIONS' | 'DELETE_PROJECT' | 'ARCHIVE_PROJECT' | 'RECOVER_PROJECT';
type ReasonCategory =
  | 'DUPLICATE_PROJECT'
  | 'INCORRECT_CREATION'
  | 'TRAINING_RESET'
  | 'CANCELLED_PROJECT'
  | 'OTHER_JUSTIFIED';

const OPERATION_LABELS: Record<OperationType, { title: string; badge: string; desc: string }> = {
  RESET_TRANSACTIONS: {
    title: 'Reset Project Transactions',
    badge: '#f59e0b',
    desc: 'Returns the selected project to its approved starting state while preserving project identity, assigned users, permissions, foundational documents, Awarded BOQ, Agency Direct Estimate, Master Materials List, and Procurement Benchmark.',
  },
  DELETE_PROJECT: {
    title: 'Delete Eligible Project',
    badge: '#ef4444',
    desc: 'Permits removal of an erroneous, duplicate, or unused project only when zero protected contractual, financial, payroll, billing, or immutable snapshot records exist. Protected projects must be archived instead.',
  },
  ARCHIVE_PROJECT: {
    title: 'Archive Project',
    badge: '#38bdf8',
    desc: 'Removes the selected project from active operations while preserving full historical read access, documents, BOQ, schedules, and financial records.',
  },
  RECOVER_PROJECT: {
    title: 'Recover Project from Verified Backup',
    badge: '#10b981',
    desc: 'Restores the selected project from a verified AES-256-GCM encrypted backup snapshot without overwriting subsequent transactions or affecting other projects.',
  },
};

const REASON_LABELS: Record<ReasonCategory, string> = {
  DUPLICATE_PROJECT: 'Duplicate Project',
  INCORRECT_CREATION: 'Incorrect Project Creation',
  TRAINING_RESET: 'Training / Acceptance Reset',
  CANCELLED_PROJECT: 'Cancelled Project',
  OTHER_JUSTIFIED: 'Other Justified Reason',
};

function confirmationPhraseFor(operationType: string, projectName: string): string {
  const prefix =
    operationType === 'RESET_TRANSACTIONS'
      ? 'RESET'
      : operationType === 'DELETE_PROJECT'
        ? 'DELETE'
        : operationType === 'ARCHIVE_PROJECT'
          ? 'ARCHIVE'
          : 'RECOVER';
  return `${prefix} ${String(projectName || '').trim()}`;
}

function statusColors(status: string): { bg: string; color: string } {
  switch (status) {
    case 'COMPLETED':
      return { bg: 'rgba(16, 185, 129, 0.16)', color: '#34d399' };
    case 'PENDING_APPROVAL':
      return { bg: 'rgba(56, 189, 248, 0.16)', color: '#38bdf8' };
    case 'RETURNED_FOR_CLARIFICATION':
      return { bg: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24' };
    case 'APPROVED_EXECUTING':
      return { bg: 'rgba(168, 85, 247, 0.18)', color: '#c084fc' };
    case 'REJECTED':
    case 'FAILED_RECOVERY_REQUIRED':
      return { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171' };
    default:
      return { bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1' };
  }
}

export default function ProjectGovernancePanel({
  initialProjectId = null,
  initialOperation = null,
}: {
  initialProjectId?: string | null;
  initialOperation?: OperationType | null;
} = {}) {
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [actor, setActor] = useState<{ id: string; name: string; email: string; role: string } | null>(null);
  const [environment, setEnvironment] = useState<string>('preview');
  const [projects, setProjects] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);

  // Director Request Form State
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId || '');
  const [operationType, setOperationType] = useState<OperationType>(
    initialOperation && ['RESET_TRANSACTIONS', 'DELETE_PROJECT', 'ARCHIVE_PROJECT', 'RECOVER_PROJECT'].includes(initialOperation)
      ? initialOperation
      : 'RESET_TRANSACTIONS'
  );
  const [reasonCategory, setReasonCategory] = useState<ReasonCategory>('TRAINING_RESET');
  const [justification, setJustification] = useState('');
  const [supportingDocsText, setSupportingDocsText] = useState('');
  const [targetSnapshotId, setTargetSnapshotId] = useState('');
  const [resubmitRequestId, setResubmitRequestId] = useState<string | null>(null);

  // Automatic Impact Assessment State
  const [impactLoading, setImpactLoading] = useState(false);
  const [impact, setImpact] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Super Admin Review Modal / Inline State
  const [activeReviewReq, setActiveReviewReq] = useState<any | null>(null);
  const [reviewMode, setReviewMode] = useState<'APPROVE_EXECUTE' | 'REJECT' | 'RETURN'>('APPROVE_EXECUTE');
  const [reviewComment, setReviewComment] = useState('');
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setAccessError(null);
    try {
      const [res, scopeRes] = await Promise.all([
        fetch('/api/settings/project-governance/context', { cache: 'no-store' }),
        fetch('/api/project-scope', { cache: 'no-store' }).catch(() => null),
      ]);
      const data = await res.json();
      const scopeData = scopeRes ? await scopeRes.json().catch(() => null) : null;
      if (!res.ok || !data.success) {
        setAccessError(data.error || 'Access restricted to assigned Project Directors and Super Administrators.');
        return;
      }
      setActor(data.actor);
      setEnvironment(data.environment || 'preview');
      const eligibleProjects = Array.isArray(data.projects) ? data.projects : [];
      setProjects(eligibleProjects);
      setRequests(Array.isArray(data.requests) ? data.requests : []);
      setSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
      const inheritedActiveId = initialProjectId || (scopeData?.success ? scopeData.activeProjectId : null);
      if (!selectedProjectId) {
        if (inheritedActiveId && eligibleProjects.some((p: any) => p.id === inheritedActiveId)) {
          setSelectedProjectId(inheritedActiveId);
        } else if (eligibleProjects?.[0]?.id) {
          setSelectedProjectId(eligibleProjects[0].id);
        }
      }
    } catch (e: any) {
      setAccessError(e?.message || 'Failed to load Project Reset & Deletion Management.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, initialProjectId]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const projectSnapshots = useMemo(() => {
    if (!selectedProjectId) return snapshots;
    return snapshots.filter((s) => s.projectId === selectedProjectId);
  }, [snapshots, selectedProjectId]);

  // Include deleted projects from snapshots in selector when operationType === RECOVER_PROJECT
  const selectableProjects = useMemo(() => {
    const map = new Map<string, { id: string; name: string; status: string; companyName?: string | null; companyCode?: string | null }>();
    for (const p of projects) {
      map.set(p.id, {
        id: p.id,
        name: p.companyCode ? `[${p.companyCode}] ${p.name}` : p.name,
        status: p.status,
        companyName: p.companyName ?? null,
        companyCode: p.companyCode ?? null,
      });
    }
    if (operationType === 'RECOVER_PROJECT') {
      for (const s of snapshots) {
        if (!map.has(s.projectId)) {
          map.set(s.projectId, {
            id: s.projectId,
            name: `${s.projectNameSnapshot} (Recoverable Snapshot)`,
            status: 'DELETED',
          });
        }
      }
    }
    return [...map.values()];
  }, [projects, snapshots, operationType]);

  const runImpactAssessment = async (overrideProjectId?: string, overrideOp?: OperationType, overrideSnap?: string) => {
    const pid = overrideProjectId || selectedProjectId;
    const op = overrideOp || operationType;
    const snap = overrideSnap !== undefined ? overrideSnap : targetSnapshotId;
    if (!pid) {
      toast.error('Please select a project first.');
      return;
    }
    setImpactLoading(true);
    setImpact(null);
    try {
      const res = await fetch('/api/settings/project-governance/impact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: pid,
          operationType: op,
          targetRecoverySnapshotId: op === 'RECOVER_PROJECT' ? snap || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Impact assessment failed.');
        return;
      }
      setImpact(data.impact);
    } catch (err: any) {
      toast.error(err?.message || 'Impact assessment failed.');
    } finally {
      setImpactLoading(false);
    }
  };

  const handleSubmitDirectorRequest = async () => {
    if (!selectedProjectId) {
      toast.error('Select an assigned project.');
      return;
    }
    if (justification.trim().length < 25) {
      toast.error('Detailed justification of at least 25 characters is required.');
      return;
    }
    setSubmitting(true);
    try {
      const supportingDocumentIds = supportingDocsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('/api/settings/project-governance/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: resubmitRequestId || undefined,
          projectId: selectedProjectId,
          operationType,
          reasonCategory,
          justification: justification.trim(),
          supportingDocumentIds,
          targetRecoverySnapshotId: operationType === 'RECOVER_PROJECT' ? targetSnapshotId || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Request submission failed.');
        return;
      }
      toast.success(
        resubmitRequestId
          ? `Governance request ${data.request.requestRef} resubmitted for Super Administrator review.`
          : `Governance request ${data.request.requestRef} submitted for Super Administrator approval.`
      );
      setJustification('');
      setSupportingDocsText('');
      setResubmitRequestId(null);
      setImpact(data.impact || null);
      await loadContext();
    } catch (err: any) {
      toast.error(err?.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRequest = async (req: any) => {
    try {
      const res = await fetch(`/api/settings/project-governance/requests/${req.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: req.projectId, reason: 'Cancelled prior to execution.' }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Failed to cancel request.');
        return;
      }
      toast.success(`Request ${req.requestRef} cancelled.`);
      await loadContext();
    } catch (err: any) {
      toast.error(err?.message || 'Cancel failed.');
    }
  };

  const handleSuperAdminReview = async () => {
    if (!activeReviewReq) return;
    setReviewSubmitting(true);
    try {
      const body: Record<string, any> = {
        projectId: activeReviewReq.projectId,
        decision: reviewMode,
        reviewComment: reviewComment.trim(),
      };
      if (reviewMode === 'APPROVE_EXECUTE') {
        body.stepUpPassword = stepUpPassword;
        body.confirmationPhrase = confirmPhrase.trim();
        body.expectedManifestHash = activeReviewReq.impactManifestHash;
        body.idempotencyKey = crypto.randomUUID();
      }
      const res = await fetch(`/api/settings/project-governance/requests/${activeReviewReq.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Review action failed.');
        if (data.code === 'STALE_IMPACT_MANIFEST') {
          await loadContext();
        }
        return;
      }
      toast.success(
        reviewMode === 'APPROVE_EXECUTE'
          ? `Executed ${activeReviewReq.operationType} for ${activeReviewReq.projectNameSnapshot} (Backup: ${data.backupSnapshotId || 'verified'}).`
          : reviewMode === 'REJECT'
            ? `Rejected request ${activeReviewReq.requestRef}.`
            : `Returned request ${activeReviewReq.requestRef} for clarification.`
      );
      setActiveReviewReq(null);
      setReviewComment('');
      setStepUpPassword('');
      setConfirmPhrase('');
      await loadContext();
    } catch (err: any) {
      toast.error(err?.message || 'Review request failed.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ padding: '1.5rem', color: '#94a3b8' }} data-testid="project-governance-loading">
        Loading Governed Project Reset, Deletion &amp; Recovery Management…
      </div>
    );
  }

  if (accessError) {
    return (
      <div
        data-testid="project-governance-denied"
        className="erp-card"
        style={{
          marginTop: '1rem',
          borderColor: 'rgba(245, 158, 11, 0.4)',
          background: 'rgba(245, 158, 11, 0.08)',
        }}
      >
        <h3 style={{ margin: '0 0 8px', color: '#fde68a', fontSize: '1rem' }}>
          Dual-Control Project Lifecycle Authorization Required
        </h3>
        <p style={{ margin: '0 0 10px', color: '#e2e8f0', fontSize: '0.88rem', lineHeight: 1.55 }}>
          {accessError}
        </p>
        <div style={{ fontSize: '0.82rem', color: '#cbd5e1', lineHeight: 1.6 }}>
          <strong>How to initiate or execute Archive, Reset, Delete, or Restore:</strong>
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            <li><strong>Step 1 — Request Initiation:</strong> An assigned <strong>Project Director</strong> selects the Company &amp; Project, runs automatic financial/dependency impact analysis, and submits written justification.</li>
            <li><strong>Step 2 — Independent Approval &amp; Execution:</strong> A separate <strong>Super Administrator</strong> verifies the impact manifest, confirms encrypted AES-256-GCM recovery backup custody, authenticates with step-up password + exact confirmation phrase, and executes with an immutable audit record.</li>
          </ul>
        </div>
      </div>
    );
  }

  const isDirector = actor?.role === 'PROJECT_DIRECTOR';
  const isSuperAdmin = actor?.role === 'SUPER_ADMIN';
  const deepLinkedProject = initialProjectId ? projects.find((p) => p.id === initialProjectId) : null;

  return (
    <section
      data-testid="project-governance-panel"
      style={{
        display: 'grid',
        gap: '1.25rem',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ color: '#22d3ee', margin: 0, fontSize: '1.18rem' }}>
            Governed Project Reset, Deletion, Archive &amp; Recovery Management
          </h2>
          <p style={{ color: '#94a3b8', margin: '6px 0 0', fontSize: '0.86rem', maxWidth: '860px' }}>
            Project-specific dual-control lifecycle management replacing the retired system-wide Master Reset. Requests
            must be initiated by an assigned <strong>Project Director</strong> with justification and executed exclusively
            by a separate <strong>Super Administrator</strong> after step-up authentication, automatic impact verification,
            and verified AES-256-GCM encrypted backup custody.
          </p>
        </div>
        <div style={{ fontSize: '0.8rem', color: '#cbd5e1', background: '#0f172a', padding: '8px 12px', borderRadius: '8px', border: '1px solid #334155' }}>
          Actor: <strong data-testid="governance-actor-role">{actor?.role}</strong> ({actor?.name}) · Env:{' '}
          <strong style={{ color: '#22d3ee' }}>{environment}</strong>
        </div>
      </div>

      {/* Explicit Role Guidance Banner (Section 62.19 §9) */}
      {isSuperAdmin && (
        <div
          data-testid="governance-role-guidance-superadmin"
          className="erp-alert erp-alert-info"
          style={{ display: 'grid', gap: '6px', lineHeight: 1.5 }}
        >
          <div>
            <strong>Super Administrator Role (Approver &amp; Executor):</strong> Under mandatory dual-control segregation of duties, Super Administrators review, approve, reject, return, and execute requests with step-up authentication — they do not self-initiate requests.
          </div>
          {deepLinkedProject && (
            <div style={{ color: '#e2e8f0', fontSize: '0.84rem' }}>
              Selected from Project Directory: <strong>{deepLinkedProject.name}</strong>
              {deepLinkedProject.companyName ? ` (${deepLinkedProject.companyName})` : ''} · Requested Action:{' '}
              <strong>{OPERATION_LABELS[operationType]?.title || operationType}</strong>. Have an assigned{' '}
              <strong>Project Director</strong> submit the request first; once submitted, it appears in the Super Administrator Review Queue below for step-up approval and verified execution.
            </div>
          )}
        </div>
      )}

      {/* ================= PROJECT DIRECTOR REQUEST FORM ================= */}
      {isDirector && (
        <div
          data-testid="director-request-form"
          style={{
            padding: '1.5rem',
            borderRadius: '10px',
            background: 'rgba(15, 23, 42, 0.82)',
            border: '1px solid #334155',
            display: 'grid',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>
              {resubmitRequestId ? 'Resubmit Returned Project Governance Request' : 'Initiate Project Governance Request (Project Director Only)'}
            </h3>
            {resubmitRequestId && (
              <button
                type="button"
                onClick={() => {
                  setResubmitRequestId(null);
                  setJustification('');
                }}
                style={{ padding: '4px 10px', borderRadius: '6px', background: 'transparent', border: '1px solid #475569', color: '#cbd5e1', cursor: 'pointer', fontSize: '0.78rem' }}
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
            <div>
              <label htmlFor="gov-project-select" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
                Assigned Project
              </label>
              <select
                id="gov-project-select"
                data-testid="gov-project-select"
                value={selectedProjectId}
                disabled={Boolean(resubmitRequestId)}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  setImpact(null);
                }}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc' }}
              >
                <option value="">— Select Assigned Project —</option>
                {selectableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} [{p.status}]
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gov-operation-select" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
                Requested Operation
              </label>
              <select
                id="gov-operation-select"
                data-testid="gov-operation-select"
                value={operationType}
                disabled={Boolean(resubmitRequestId)}
                onChange={(e) => {
                  setOperationType(e.target.value as OperationType);
                  setImpact(null);
                }}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc' }}
              >
                {(Object.keys(OPERATION_LABELS) as OperationType[]).map((k) => (
                  <option key={k} value={k}>
                    {OPERATION_LABELS[k].title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gov-reason-select" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
                Reason Category
              </label>
              <select
                id="gov-reason-select"
                data-testid="gov-reason-select"
                value={reasonCategory}
                onChange={(e) => setReasonCategory(e.target.value as ReasonCategory)}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc' }}
              >
                {(Object.keys(REASON_LABELS) as ReasonCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {REASON_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ fontSize: '0.82rem', color: '#94a3b8', background: '#0f172a', padding: '10px 12px', borderRadius: '6px', border: '1px solid #1e293b' }}>
            <strong style={{ color: OPERATION_LABELS[operationType].badge }}>{OPERATION_LABELS[operationType].title}:</strong>{' '}
            {OPERATION_LABELS[operationType].desc}
          </div>

          {operationType === 'RECOVER_PROJECT' && (
            <div>
              <label htmlFor="gov-snapshot-select" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
                Verified Encrypted Recovery Snapshot
              </label>
              <select
                id="gov-snapshot-select"
                data-testid="gov-snapshot-select"
                value={targetSnapshotId}
                onChange={(e) => {
                  setTargetSnapshotId(e.target.value);
                  setImpact(null);
                }}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc' }}
              >
                <option value="">— Select Verified Backup Snapshot —</option>
                {projectSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.operationType} · {String(s.createdAt).slice(0, 19).replace('T', ' ')} · SHA256:{String(s.plaintextSha256).slice(0, 12)}…
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="gov-justification" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
              Detailed Justification (minimum 25 characters)
            </label>
            <textarea
              id="gov-justification"
              data-testid="gov-justification-input"
              rows={3}
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder="Explain the exact operational, contractual, or training reason for this project-specific action…"
              style={{ width: '100%', padding: '10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc', boxSizing: 'border-box' }}
            />
          </div>

          <div>
            <label htmlFor="gov-supporting-docs" style={{ display: 'block', fontSize: '0.82rem', color: '#cbd5e1', marginBottom: '6px', fontWeight: 600 }}>
              Supporting Document IDs / References (optional, comma-separated)
            </label>
            <input
              id="gov-supporting-docs"
              type="text"
              value={supportingDocsText}
              onChange={(e) => setSupportingDocsText(e.target.value)}
              placeholder="e.g. memo-ref-2026-01, doc_id_123"
              style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', background: '#0f172a', border: '1px solid #475569', color: '#f8fafc', boxSizing: 'border-box' }}
            />
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="btn-run-impact"
              onClick={() => runImpactAssessment()}
              disabled={impactLoading || !selectedProjectId}
              style={{ padding: '9px 16px', borderRadius: '6px', background: 'rgba(34, 211, 238, 0.14)', border: '1px solid #22d3ee', color: '#22d3ee', fontWeight: 700, cursor: 'pointer' }}
            >
              {impactLoading ? 'Analyzing Impact…' : 'Run Automatic Impact Assessment'}
            </button>

            <button
              type="button"
              data-testid="btn-submit-governance-request"
              onClick={handleSubmitDirectorRequest}
              disabled={submitting || !selectedProjectId || justification.trim().length < 25}
              style={{ padding: '9px 18px', borderRadius: '6px', background: '#22d3ee', border: 'none', color: '#042f2e', fontWeight: 700, cursor: 'pointer', opacity: submitting || justification.trim().length < 25 ? 0.55 : 1 }}
            >
              {submitting ? 'Submitting…' : resubmitRequestId ? 'Resubmit Request for Approval' : 'Submit Request to Super Administrator'}
            </button>
          </div>

          {/* Automatic Impact Assessment Preview */}
          {impact && (
            <div
              data-testid="impact-assessment-card"
              style={{
                padding: '14px',
                borderRadius: '8px',
                background: '#0f172a',
                border: impact.eligibleForExecution ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(239, 68, 68, 0.45)',
                display: 'grid',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', fontSize: '0.84rem' }}>
                <div>
                  <strong style={{ color: '#f8fafc' }}>Impact Assessment: {impact.projectName}</strong> ({impact.operationType}) · Env:{' '}
                  <strong style={{ color: '#22d3ee' }}>{impact.environment}</strong>
                </div>
                <span style={{ fontFamily: 'monospace', fontSize: '0.76rem', color: '#94a3b8' }}>
                  Manifest: {String(impact.manifestHash).slice(0, 16)}…
                </span>
              </div>

              {impact.blockingDependencies?.length > 0 ? (
                <div data-testid="impact-blockers-list" style={{ padding: '10px', borderRadius: '6px', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#fca5a5', fontSize: '0.82rem' }}>
                  <strong>Blocking Dependencies Detected ({impact.blockingDependencies.length}):</strong>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                    {impact.blockingDependencies.map((b: any, i: number) => (
                      <li key={i}>
                        <strong>[{b.category}]</strong> {b.message}
                      </li>
                    ))}
                  </ul>
                  {impact.recommendedAlternative === 'ARCHIVE_PROJECT' && (
                    <div style={{ marginTop: '8px' }}>
                      <button
                        type="button"
                        data-testid="btn-switch-to-archive"
                        onClick={() => {
                          setOperationType('ARCHIVE_PROJECT');
                          runImpactAssessment(selectedProjectId, 'ARCHIVE_PROJECT');
                        }}
                        style={{ padding: '5px 12px', borderRadius: '6px', background: '#38bdf8', border: 'none', color: '#082f49', fontWeight: 700, cursor: 'pointer', fontSize: '0.78rem' }}
                      >
                        Switch to Archive Project Instead
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ color: '#34d399', fontSize: '0.82rem', fontWeight: 700 }}>
                  Eligible for execution — zero blocking dependencies detected.
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '8px', fontSize: '0.76rem', color: '#cbd5e1' }}>
                <div><strong>BOQ &amp; Docs:</strong> BOQ {impact.counts.boqAndDocuments.awardedBoqItems}, Snapshots {impact.counts.boqAndDocuments.approvedSnapshots}, Docs {impact.counts.boqAndDocuments.sourceDocuments}</div>
                <div><strong>Procurement:</strong> MR {impact.counts.procurementAndDeliveries.materialRequests}, PO {impact.counts.procurementAndDeliveries.purchaseOrders}, DR {impact.counts.procurementAndDeliveries.deliveries}</div>
                <div><strong>Inventory/Issuance:</strong> Iss {impact.counts.inventoryIssuanceReturns.materialIssuances}, Ret {impact.counts.inventoryIssuanceReturns.materialReturns}, Ledger {impact.counts.inventoryIssuanceReturns.resourceLedgerEntries}</div>
                <div><strong>Subcontracting:</strong> Pkgs {impact.counts.subcontractingAndBillings.subcontractPackages}, JO {impact.counts.subcontractingAndBillings.jobOrders}, Bills {impact.counts.subcontractingAndBillings.subcontractBillings}</div>
                <div><strong>Payroll:</strong> Periods {impact.counts.payrollAndBatches.payrollPeriods}, Rows {impact.counts.payrollAndBatches.payrollRows}, Batches {impact.counts.payrollAndBatches.paymentBatches}</div>
                <div><strong>Equipment:</strong> Dep {impact.counts.equipmentAndFleet.equipmentDeployments}, Util {impact.counts.equipmentAndFleet.equipmentUtilizations}</div>
                <div><strong>Accomp &amp; Sched:</strong> Acc {impact.counts.accomplishmentsAndScheduling.accomplishments}, Sched {impact.counts.accomplishmentsAndScheduling.projectSchedules}, BL {impact.counts.accomplishmentsAndScheduling.baselineActivations}</div>
                <div><strong>Variation Orders:</strong> VOs {impact.counts.variationOrders.variationOrders}, Docs {impact.counts.variationOrders.variationOrderDocuments}</div>
                <div><strong>Finance &amp; Coll:</strong> AP {impact.counts.financeAndCollections.accountsPayableTotal}, Exp {impact.counts.financeAndCollections.expenses}, Bill {impact.counts.financeAndCollections.billings}, Rcpt {impact.counts.financeAndCollections.clientReceipts}</div>
                <div><strong>Shared Masters (Preserved):</strong> Supp {impact.sharedMasterDataPreserved.suppliers}, Subcon {impact.sharedMasterDataPreserved.subcontractors}, Workers {impact.sharedMasterDataPreserved.workers}, Equip {impact.sharedMasterDataPreserved.equipmentMasters}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= CENTRALIZED REQUEST HISTORY & SUPER ADMIN APPROVAL QUEUE ================= */}
      <div
        data-testid="governance-requests-queue"
        style={{
          padding: '1.5rem',
          borderRadius: '10px',
          background: 'rgba(15, 23, 42, 0.82)',
          border: '1px solid #334155',
          display: 'grid',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>
            {isSuperAdmin ? 'Super Administrator Centralized Approval Queue & Audit History' : 'My Project Governance Requests & Status History'} ({requests.length})
          </h3>
          <button
            type="button"
            onClick={loadContext}
            style={{ padding: '5px 12px', borderRadius: '6px', background: 'transparent', border: '1px solid #475569', color: '#cbd5e1', cursor: 'pointer', fontSize: '0.78rem' }}
          >
            Refresh Queue
          </button>
        </div>

        {requests.length === 0 ? (
          <div style={{ color: '#94a3b8', fontSize: '0.86rem' }}>No project reset, deletion, archive, or recovery requests recorded yet.</div>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {requests.map((r) => {
              const badge = statusColors(r.status);
              const blockers = Array.isArray(r.blockingDependenciesJson) ? r.blockingDependenciesJson : [];
              return (
                <div
                  key={r.id}
                  data-testid={`governance-request-row-${r.requestRef}`}
                  style={{
                    padding: '14px',
                    borderRadius: '8px',
                    background: '#0f172a',
                    border: '1px solid #1e293b',
                    display: 'grid',
                    gap: '8px',
                    fontSize: '0.83rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <div>
                      <strong style={{ color: '#22d3ee', fontFamily: 'monospace' }}>{r.requestRef}</strong> ·{' '}
                      <strong style={{ color: '#f8fafc' }}>{r.projectNameSnapshot}</strong> ·{' '}
                      <span style={{ color: '#fbbf24', fontWeight: 700 }}>{r.operationType}</span> · v{r.requestVersion}
                    </div>
                    <span
                      data-testid={`request-status-${r.requestRef}`}
                      style={{ padding: '3px 10px', borderRadius: '999px', background: badge.bg, color: badge.color, fontWeight: 700, fontSize: '0.74rem' }}
                    >
                      {r.status}
                    </span>
                  </div>

                  <div style={{ color: '#cbd5e1' }}>
                    <strong>Reason ({r.reasonCategory}):</strong> {r.justification}
                  </div>

                  <div style={{ color: '#94a3b8', fontSize: '0.77rem', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <span>Requested by: <strong>{r.requestedByName}</strong> ({r.requestedByRole}) at {String(r.requestedAt).slice(0, 19).replace('T', ' ')}</span>
                    <span>Env: <strong>{r.environmentSnapshot}</strong></span>
                    <span style={{ fontFamily: 'monospace' }}>Manifest: {String(r.impactManifestHash).slice(0, 14)}…</span>
                    {r.backupSnapshotId && <span style={{ color: '#34d399' }}>Verified Backup: {r.backupSnapshotId}</span>}
                  </div>

                  {r.reviewComment && (
                    <div style={{ color: '#fde68a', fontSize: '0.8rem', background: 'rgba(245, 158, 11, 0.1)', padding: '6px 10px', borderRadius: '6px' }}>
                      <strong>Super Admin ({r.reviewedByName || 'Reviewer'}):</strong> {r.reviewComment}
                    </div>
                  )}

                  {r.failureDetails && (
                    <div style={{ color: '#fca5a5', fontSize: '0.8rem', background: 'rgba(239, 68, 68, 0.1)', padding: '6px 10px', borderRadius: '6px' }}>
                      <strong>Failure / Recovery Required:</strong> {r.failureDetails}
                    </div>
                  )}

                  {blockers.length > 0 && r.status === 'PENDING_APPROVAL' && (
                    <div style={{ color: '#fca5a5', fontSize: '0.78rem' }}>
                      Blockers ({blockers.length}): {blockers.map((b: any) => b.code).join(', ')}
                    </div>
                  )}

                  {/* Role-specific Actions */}
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                    {isSuperAdmin && r.status === 'PENDING_APPROVAL' && r.requestedById !== actor?.id && (
                      <>
                        <button
                          type="button"
                          data-testid={`btn-open-approve-${r.requestRef}`}
                          onClick={() => {
                            setActiveReviewReq(r);
                            setReviewMode('APPROVE_EXECUTE');
                            setReviewComment('');
                            setStepUpPassword('');
                            setConfirmPhrase('');
                          }}
                          style={{ padding: '6px 12px', borderRadius: '6px', background: '#10b981', border: 'none', color: '#052e16', fontWeight: 700, cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          Approve and Execute
                        </button>
                        <button
                          type="button"
                          data-testid={`btn-open-return-${r.requestRef}`}
                          onClick={() => {
                            setActiveReviewReq(r);
                            setReviewMode('RETURN');
                            setReviewComment('');
                          }}
                          style={{ padding: '6px 12px', borderRadius: '6px', background: '#f59e0b', border: 'none', color: '#451a03', fontWeight: 700, cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          Return for Clarification
                        </button>
                        <button
                          type="button"
                          data-testid={`btn-open-reject-${r.requestRef}`}
                          onClick={() => {
                            setActiveReviewReq(r);
                            setReviewMode('REJECT');
                            setReviewComment('');
                          }}
                          style={{ padding: '6px 12px', borderRadius: '6px', background: '#ef4444', border: 'none', color: '#ffffff', fontWeight: 700, cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          Reject
                        </button>
                      </>
                    )}

                    {isDirector && r.status === 'RETURNED_FOR_CLARIFICATION' && r.requestedById === actor?.id && (
                      <button
                        type="button"
                        data-testid={`btn-resubmit-${r.requestRef}`}
                        onClick={() => {
                          setResubmitRequestId(r.id);
                          setSelectedProjectId(r.projectId);
                          setOperationType(r.operationType);
                          setReasonCategory(r.reasonCategory);
                          setJustification(r.justification);
                          setTargetSnapshotId(r.targetRecoverySnapshotId || '');
                          runImpactAssessment(r.projectId, r.operationType, r.targetRecoverySnapshotId || '');
                        }}
                        style={{ padding: '6px 12px', borderRadius: '6px', background: '#22d3ee', border: 'none', color: '#042f2e', fontWeight: 700, cursor: 'pointer', fontSize: '0.78rem' }}
                      >
                        Edit &amp; Resubmit Clarification
                      </button>
                    )}

                    {['PENDING_APPROVAL', 'RETURNED_FOR_CLARIFICATION'].includes(r.status) &&
                      (isSuperAdmin || (isDirector && r.requestedById === actor?.id)) && (
                        <button
                          type="button"
                          data-testid={`btn-cancel-${r.requestRef}`}
                          onClick={() => handleCancelRequest(r)}
                          style={{ padding: '6px 12px', borderRadius: '6px', background: 'transparent', border: '1px solid #475569', color: '#cbd5e1', cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          Cancel Request
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ================= VERIFIED RECOVERY SNAPSHOTS ================= */}
      <div
        data-testid="governance-recovery-snapshots"
        style={{
          padding: '1.25rem 1.5rem',
          borderRadius: '10px',
          background: 'rgba(15, 23, 42, 0.72)',
          border: '1px solid #334155',
          display: 'grid',
          gap: '10px',
        }}
      >
        <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1rem' }}>
          Verified Encrypted Recovery Snapshots ({snapshots.length})
        </h3>
        {snapshots.length === 0 ? (
          <div style={{ color: '#94a3b8', fontSize: '0.84rem' }}>No recovery snapshots created yet.</div>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            {snapshots.slice(0, 15).map((s) => (
              <div key={s.id} style={{ padding: '10px 12px', borderRadius: '6px', background: '#0f172a', border: '1px solid #1e293b', fontSize: '0.78rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <span>
                  <strong style={{ color: '#34d399', fontFamily: 'monospace' }}>{s.id}</strong> ·{' '}
                  <strong>{s.projectNameSnapshot}</strong> ({s.operationType}) · {(Number(s.byteSize || 0) / 1024).toFixed(1)} KB
                </span>
                <span style={{ color: '#94a3b8', fontFamily: 'monospace' }}>
                  SHA-256: {String(s.plaintextSha256).slice(0, 16)}… · {s.restoredAt ? 'RESTORED' : 'VERIFIED'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ================= SUPER ADMIN REVIEW & STEP-UP MODAL ================= */}
      {activeReviewReq && isSuperAdmin && (
        <div
          data-testid="super-admin-review-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid #475569',
              borderRadius: '12px',
              padding: '24px',
              maxWidth: '560px',
              width: '100%',
              display: 'grid',
              gap: '14px',
              color: '#f8fafc',
            }}
          >
            <h3 style={{ margin: 0, color: reviewMode === 'APPROVE_EXECUTE' ? '#34d399' : reviewMode === 'RETURN' ? '#fbbf24' : '#f87171' }}>
              {reviewMode === 'APPROVE_EXECUTE'
                ? 'Approve & Execute Governed Project Operation'
                : reviewMode === 'RETURN'
                  ? 'Return Request for Clarification'
                  : 'Reject Governance Request'}
            </h3>
            <div style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Request: <strong>{activeReviewReq.requestRef}</strong> · Project:{' '}
              <strong>{activeReviewReq.projectNameSnapshot}</strong> · Operation:{' '}
              <strong>{activeReviewReq.operationType}</strong>
            </div>

            {reviewMode === 'APPROVE_EXECUTE' && (
              <>
                <div style={{ fontSize: '0.8rem', color: '#94a3b8', background: '#1e293b', padding: '10px', borderRadius: '6px' }}>
                  Bound Impact Manifest: <code style={{ color: '#22d3ee' }}>{String(activeReviewReq.impactManifestHash).slice(0, 24)}…</code>
                  <br />
                  An AES-256-GCM encrypted backup will be created and SHA-256 read-back verified before execution.
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '4px', fontWeight: 600 }}>
                    Step-Up Authentication (Re-enter your SUPER_ADMIN password)
                  </label>
                  <input
                    type="password"
                    data-testid="stepup-password-input"
                    value={stepUpPassword}
                    onChange={(e) => setStepUpPassword(e.target.value)}
                    placeholder="Current SUPER_ADMIN password"
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #475569', color: '#f8fafc', boxSizing: 'border-box' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '4px', fontWeight: 600 }}>
                    Type exact confirmation:{' '}
                    <code style={{ color: '#fbbf24' }}>
                      {confirmationPhraseFor(activeReviewReq.operationType, activeReviewReq.projectNameSnapshot)}
                    </code>
                  </label>
                  <input
                    type="text"
                    data-testid="confirm-phrase-input"
                    value={confirmPhrase}
                    onChange={(e) => setConfirmPhrase(e.target.value)}
                    placeholder={confirmationPhraseFor(activeReviewReq.operationType, activeReviewReq.projectNameSnapshot)}
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #475569', color: '#f8fafc', fontFamily: 'monospace', boxSizing: 'border-box' }}
                  />
                </div>
              </>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '4px', fontWeight: 600 }}>
                {reviewMode === 'APPROVE_EXECUTE' ? 'Approval Note (optional)' : 'Reason (required, min 10 characters)'}
              </label>
              <textarea
                data-testid="review-comment-input"
                rows={3}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder={reviewMode === 'APPROVE_EXECUTE' ? 'Optional approval remarks…' : 'State the exact reason for returning or rejecting…'}
                style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', background: '#1e293b', border: '1px solid #475569', color: '#f8fafc', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={reviewSubmitting}
                onClick={() => setActiveReviewReq(null)}
                style={{ padding: '8px 14px', borderRadius: '6px', background: 'transparent', border: '1px solid #475569', color: '#cbd5e1', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="btn-confirm-super-admin-action"
                disabled={reviewSubmitting}
                onClick={handleSuperAdminReview}
                style={{
                  padding: '8px 16px',
                  borderRadius: '6px',
                  border: 'none',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: reviewMode === 'APPROVE_EXECUTE' ? '#10b981' : reviewMode === 'RETURN' ? '#f59e0b' : '#ef4444',
                  color: reviewMode === 'REJECT' ? '#ffffff' : '#052e16',
                }}
              >
                {reviewSubmitting
                  ? 'Processing…'
                  : reviewMode === 'APPROVE_EXECUTE'
                    ? 'Confirm Step-Up & Execute'
                    : reviewMode === 'RETURN'
                      ? 'Confirm Return'
                      : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
