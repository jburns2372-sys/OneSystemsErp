'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { approveProgressBillingAction } from '@/app/actions/progressBillingActions';

export default function ProjectBillingRowActions({
  projectId,
  billingId,
  status,
}: {
  projectId?: string;
  billingId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!['DRAFT', 'SUBMITTED'].includes(status)) {
    return null;
  }

  const handleApprove = async () => {
    setBusy(true);
    try {
      const res = await approveProgressBillingAction(billingId, projectId);
      if (!res.success) {
        toast.error(res.error || 'Failed to approve billing.');
      } else {
        toast.success('Progress Billing approved and ready for collection.');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleApprove}
      style={{
        background: '#2563eb',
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
      Approve Billing
    </button>
  );
}
