'use client';

import React from 'react';
import { AlertCircle, Inbox, Loader2 } from 'lucide-react';

export function ErpEmptyState({
  title = 'No records found',
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="erp-state-box">
      <Inbox size={24} className="erp-state-icon" aria-hidden="true" />
      <div className="erp-state-title">{title}</div>
      {description && <p className="erp-state-desc">{description}</p>}
      {action && <div style={{ marginTop: '10px' }}>{action}</div>}
    </div>
  );
}

export function ErpLoadingState({ message = 'Loading authoritative records…' }: { message?: string }) {
  return (
    <div className="erp-state-box">
      <Loader2 size={22} className="erp-spin" aria-hidden="true" />
      <div className="erp-state-title">{message}</div>
    </div>
  );
}

export function ErpErrorBanner({
  title = 'Unable to complete request',
  message,
  tone = 'error',
}: {
  title?: string;
  message: string;
  tone?: 'error' | 'warning' | 'info';
}) {
  return (
    <div className={`erp-alert erp-alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
      <div>
        <strong>{title}: </strong>
        <span>{message}</span>
      </div>
    </div>
  );
}
