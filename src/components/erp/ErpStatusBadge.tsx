'use client';

import React from 'react';

export type ErpStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'purple';

const TONE_MAP: Record<ErpStatusTone, { bg: string; border: string; text: string }> = {
  neutral: { bg: 'rgba(148, 163, 184, 0.12)', border: 'rgba(148, 163, 184, 0.3)', text: '#cbd5e1' },
  info: { bg: 'rgba(0, 240, 255, 0.1)', border: 'rgba(0, 240, 255, 0.35)', text: '#67e8f9' },
  success: { bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.38)', text: '#6ee7b7' },
  warning: { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.38)', text: '#fde68a' },
  danger: { bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(239, 68, 68, 0.38)', text: '#fca5a5' },
  purple: { bg: 'rgba(139, 92, 246, 0.14)', border: 'rgba(139, 92, 246, 0.38)', text: '#c4b5fd' },
};

export function inferStatusTone(status: string | null | undefined): ErpStatusTone {
  const s = String(status || '').toUpperCase();
  if (/APPROVED|ACTIVE|PAID|COMPLETED|VERIFIED|RELEASED|FRESH|LIQUIDATED|POSTED|HEALTHY|CONNECTED|ONLINE/.test(s)) return 'success';
  if (/PARTIAL|PENDING|REVIEW|FOR_REVIEW|SUBMITTED|EVALUATED|WARNING|DRAFT|IN_PROGRESS|IDLE|REVISED|MAINTENANCE/.test(s)) return 'warning';
  if (/REJECT|DENIED|BLOCK|CANCEL|SUSPEND|INACTIVE|DEACTIVAT|LOCK|ERROR|FAIL|OVERDUE|CRITICAL|DISCREPANCY|CONFLICT|REVERSED/.test(s)) return 'danger';
  if (/BASELINE|LOCKED|SUPERSEDED|ARCHIVE/.test(s)) return 'purple';
  if (/INFO|SCHEDULE|PLANNING|OPEN|NEW/.test(s)) return 'info';
  return 'neutral';
}

export default function ErpStatusBadge({
  label,
  tone,
  size = 'sm',
  title,
}: {
  label: string | null | undefined;
  tone?: ErpStatusTone;
  size?: 'xs' | 'sm';
  title?: string;
}) {
  const text = String(label || '—').replace(/_/g, ' ');
  const resolved = TONE_MAP[tone || inferStatusTone(label)];
  return (
    <span
      title={title}
      className="erp-badge"
      style={{
        backgroundColor: resolved.bg,
        borderColor: resolved.border,
        color: resolved.text,
        fontSize: size === 'xs' ? '0.69rem' : '0.74rem',
        padding: size === 'xs' ? '2px 7px' : '3px 9px',
      }}
    >
      {text}
    </span>
  );
}
