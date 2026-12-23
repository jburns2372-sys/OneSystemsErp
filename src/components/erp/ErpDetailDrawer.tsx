'use client';

import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export default function ErpDetailDrawer({
  open,
  title,
  subtitle,
  onClose,
  headerActions,
  children,
  width = 'min(640px, 96vw)',
  testId = 'erp-detail-drawer',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
  testId?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="erp-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={testId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="erp-drawer-panel" style={{ width }}>
        <div className="erp-drawer-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="erp-drawer-title">{title}</h2>
            {subtitle && <p className="erp-drawer-subtitle">{subtitle}</p>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            {headerActions}
            <button type="button" onClick={onClose} className="erp-btn erp-btn-ghost erp-btn-xs" aria-label="Close panel">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="erp-drawer-body">{children}</div>
      </div>
    </div>
  );
}
