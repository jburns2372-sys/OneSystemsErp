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

export default function ProjectAccomplishmentRowActions({
  projectId,
  accomplishmentId,
  status,
  allItemsInspected = false,
  canInspect = true,
  canEndorse = true,
  canApprove = true,
  isSelfPreparer = false,
  hasEndorsement = false,
}: {
  projectId?: string;
  accomplishmentId: string;
  status: string;
  allItemsInspected?: boolean;
  canInspect?: boolean;
  canEndorse?: boolean;
  canApprove?: boolean;
  isSelfPreparer?: boolean;
  hasEndorsement?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'REJECTED'].includes(status)) {
    return null;
  }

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

  const handleInspect = async () => {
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

  const handleEndorse = async () => {
    setBusy(true);
    try {
      const res = await endorseProjectAccomplishmentAction(accomplishmentId, projectId);
      if (!res.success) toast.error(res.error || 'Endorsement failed.');
      else {
        toast.success('Accomplishment endorsed for Project Director final approval.');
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

  const handleReject = async () => {
    setBusy(true);
    try {
      const res = await rejectProjectAccomplishmentAction(accomplishmentId, 'Returned for measurement revision', projectId);
      if (!res.success) {
        toast.error(res.error || 'Return/rejection failed.');
      } else {
        toast.success('Accomplishment returned for revision.');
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
    <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
      {!allItemsInspected && canInspect && (
        <button
          type="button"
          data-testid={`btn-inspect-${accomplishmentId}`}
          disabled={busy}
          onClick={handleInspect}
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
          onClick={handleEndorse}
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
          onClick={handleReject}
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
  );
}
