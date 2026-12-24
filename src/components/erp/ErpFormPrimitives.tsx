'use client';

import React, { useEffect } from 'react';
import ErpStatusBadge, { type ErpStatusTone } from './ErpStatusBadge';

export function ErpFormLayout({
  children,
  aside,
  testId,
}: {
  children: React.ReactNode;
  aside?: React.ReactNode;
  testId?: string;
}) {
  if (!aside) {
    return (
      <div className="erp-form-layout-1col" data-testid={testId}>
        {children}
      </div>
    );
  }
  return (
    <div className="erp-form-layout-2col" data-testid={testId}>
      <div className="erp-form-main">{children}</div>
      <aside className="erp-form-aside">{aside}</aside>
    </div>
  );
}

export function ErpFormSection({
  title,
  subtitle,
  badge,
  badgeTone = 'info',
  headerRight,
  children,
  testId,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  badgeTone?: ErpStatusTone;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <section className="erp-form-section" data-testid={testId}>
      <div className="erp-form-section-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h2 className="erp-form-section-title">{title}</h2>
            {badge && <ErpStatusBadge label={badge} tone={badgeTone} size="xs" />}
          </div>
          {subtitle && <p className="erp-form-section-subtitle">{subtitle}</p>}
        </div>
        {headerRight && <div>{headerRight}</div>}
      </div>
      {children}
    </section>
  );
}

export function ErpFormField({
  label,
  htmlFor,
  required,
  help,
  error,
  spanFull,
  children,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  help?: string;
  error?: string | null;
  spanFull?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`erp-form-field ${spanFull ? 'erp-form-span-full' : ''}`}>
      <label className="erp-form-label" htmlFor={htmlFor}>
        <span>{label}</span>
        {required && (
          <span className="erp-form-required" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <span className="erp-form-error" role="alert">
          {error}
        </span>
      ) : help ? (
        <span className="erp-form-help">{help}</span>
      ) : null}
    </div>
  );
}

export interface FinancialSummaryRow {
  label: string;
  value: string;
  tone?: 'default' | 'muted' | 'deduction' | 'positive' | 'accent' | 'warning' | 'danger';
  bold?: boolean;
  dividerBefore?: boolean;
}

const ROW_TONE_COLOR: Record<NonNullable<FinancialSummaryRow['tone']>, string> = {
  default: '#f8fafc',
  muted: '#94a3b8',
  deduction: '#fca5a5',
  positive: '#34d399',
  accent: '#22d3ee',
  warning: '#fbbf24',
  danger: '#f87171',
};

export function ErpFinancialSummaryCard({
  title,
  subtitle,
  statusLabel,
  statusTone = 'info',
  metaItems,
  rows,
  projectionRows,
  projectionNote,
  testId,
}: {
  title: string;
  subtitle?: string;
  statusLabel?: string;
  statusTone?: ErpStatusTone;
  metaItems?: Array<{ label: string; value: string }>;
  rows: FinancialSummaryRow[];
  projectionRows?: FinancialSummaryRow[];
  projectionNote?: React.ReactNode;
  testId?: string;
}) {
  return (
    <section className="erp-summary-card" data-testid={testId}>
      <div className="erp-summary-meta">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <h3 className="erp-form-section-title">{title}</h3>
          {statusLabel && <ErpStatusBadge label={statusLabel} tone={statusTone} size="xs" />}
        </div>
        {subtitle && <p className="erp-form-section-subtitle" style={{ margin: 0 }}>{subtitle}</p>}
        {metaItems && metaItems.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' }}>
            {metaItems.map((m) => (
              <div key={m.label} className="erp-summary-row" style={{ fontSize: '0.8rem' }}>
                <span className="erp-summary-row-label">{m.label}</span>
                <span style={{ color: '#e2e8f0', fontWeight: 600, textAlign: 'right' }}>{m.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="erp-summary-rows">
        {rows.map((r, idx) => (
          <React.Fragment key={`${r.label}-${idx}`}>
            {r.dividerBefore && <div className="erp-summary-divider" />}
            <div className="erp-summary-row">
              <span
                className="erp-summary-row-label"
                style={r.bold ? { color: '#f8fafc', fontWeight: 700 } : undefined}
              >
                {r.label}
              </span>
              <span
                className="erp-summary-row-value"
                style={{
                  color: ROW_TONE_COLOR[r.tone || 'default'],
                  fontWeight: r.bold ? 800 : 600,
                  fontSize: r.bold ? '0.94rem' : '0.84rem',
                }}
              >
                {r.value}
              </span>
            </div>
          </React.Fragment>
        ))}
      </div>

      {projectionRows && projectionRows.length > 0 && (
        <div className="erp-summary-highlight">
          {projectionRows.map((r, idx) => (
            <div key={`${r.label}-${idx}`} className="erp-summary-row">
              <span
                className="erp-summary-row-label"
                style={r.bold ? { color: '#f8fafc', fontWeight: 700 } : undefined}
              >
                {r.label}
              </span>
              <span
                className="erp-summary-row-value"
                style={{
                  color: ROW_TONE_COLOR[r.tone || 'accent'],
                  fontWeight: r.bold ? 800 : 700,
                  fontSize: r.bold ? '1rem' : '0.88rem',
                }}
              >
                {r.value}
              </span>
            </div>
          ))}
          {projectionNote}
        </div>
      )}
    </section>
  );
}

export function ErpFormActions({
  children,
  align = 'right',
}: {
  children: React.ReactNode;
  align?: 'right' | 'between';
}) {
  return (
    <div
      className="erp-form-actions"
      style={align === 'between' ? { justifyContent: 'space-between' } : undefined}
    >
      {children}
    </div>
  );
}

export function ErpConfirmDialog({
  open,
  title,
  subtitle,
  confirmLabel = 'Confirm',
  cancelLabel = 'Back to Edit',
  confirmVariant = 'primary',
  busy = false,
  onCancel,
  onConfirm,
  children,
  testId,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="erp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="erp-confirm-dialog-title"
      data-testid={testId}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="erp-modal-dialog">
        <div className="erp-modal-header">
          <div>
            <h3 id="erp-confirm-dialog-title" className="erp-form-section-title">
              {title}
            </h3>
            {subtitle && <p className="erp-form-section-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="erp-btn erp-btn-ghost erp-btn-xs"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close confirmation dialog"
          >
            ✕
          </button>
        </div>
        <div className="erp-modal-body">{children}</div>
        <div className="erp-modal-footer">
          <button
            type="button"
            className="erp-btn erp-btn-secondary erp-btn-sm"
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`erp-btn ${confirmVariant === 'danger' ? 'erp-btn-danger' : 'erp-btn-primary'} erp-btn-sm`}
            onClick={onConfirm}
            disabled={busy}
            data-testid="erp-confirm-dialog-submit"
          >
            {busy ? 'Posting...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
