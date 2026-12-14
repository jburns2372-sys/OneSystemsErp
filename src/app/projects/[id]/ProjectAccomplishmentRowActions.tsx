'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  approveProjectAccomplishmentAction,
  recordAccomplishmentInspectionAction,
  rejectProjectAccomplishmentAction,
} from '@/app/actions/projectAccomplishmentActions';

export default function ProjectAccomplishmentRowActions({
  projectId,
  accomplishmentId,
  status,
  allItemsInspected = false,
}: {
  projectId?: string;
  accomplishmentId: string;
  status: string;
  allItemsInspected?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!['DRAFT', 'SUBMITTED', 'FOR_REVIEW'].includes(status)) {
    return null;
  }

  const handleInspect = async () => {
    setBusy(true);
    try {
      const res = await recordAccomplishmentInspectionAction({ accomplishmentId, projectId });
      if (!res.success) {
        toast.error(res.error || 'Failed to record site inspection.');
      } else {
        toast.success(`Field inspection recorded for ${res.data.inspectedCount} item(s). Ready for approval.`);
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
      const res = await rejectProjectAccomplishmentAction(accomplishmentId, undefined, projectId);
      if (!res.success) {
        toast.error(res.error || 'Rejection failed.');
      } else {
        toast.success('Accomplishment marked rejected.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'inline-flex', gap: '8px' }}>
      {!allItemsInspected && (
        <button
          type="button"
          disabled={busy}
          onClick={handleInspect}
          style={{
            background: '#0284c7',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            padding: '6px 12px',
            fontSize: '0.8rem',
            fontWeight: 700,
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.6 : 1,
          }}
        >
          Verify Inspection
        </button>
      )}
      {allItemsInspected && (
        <button
          type="button"
          disabled={busy}
          onClick={handleApprove}
          style={{
            background: '#10b981',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            padding: '6px 12px',
            fontSize: '0.8rem',
            fontWeight: 700,
            cursor: busy ? 'wait' : 'pointer',
            opacity: busy ? 0.6 : 1,
          }}
        >
          Approve
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={handleReject}
        style={{
          background: 'rgba(239, 68, 68, 0.15)',
          color: '#fca5a5',
          border: '1px solid rgba(239, 68, 68, 0.35)',
          borderRadius: '6px',
          padding: '6px 12px',
          fontSize: '0.8rem',
          fontWeight: 600,
          cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.6 : 1,
        }}
      >
        Reject
      </button>
    </div>
  );
}
