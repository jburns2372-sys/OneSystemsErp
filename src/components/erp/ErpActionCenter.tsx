'use client';

import React from 'react';
import Link from 'next/link';
import ErpStatusBadge from './ErpStatusBadge';

export interface ErpActionItem {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  href?: string;
  onClick?: () => void;
  actionLabel?: string;
}

export interface ErpQuickAction {
  label: string;
  href?: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
  testId?: string;
}

export default function ErpActionCenter({
  title = 'Action Center',
  items = [],
  quickActions = [],
  emptyText = 'No pending actions or exceptions in the current scope.',
  testId = 'erp-action-center',
}: {
  title?: string;
  items?: ErpActionItem[];
  quickActions?: ErpQuickAction[];
  emptyText?: string;
  testId?: string;
}) {
  return (
    <section className="erp-card erp-action-center" data-testid={testId}>
      <div className="erp-card-header">
        <h3 className="erp-section-title">{title}</h3>
        <span className="erp-muted-count">{items.length} item{items.length === 1 ? '' : 's'}</span>
      </div>

      {quickActions.length > 0 && (
        <div className="erp-quick-actions">
          {quickActions.map((qa) => {
            const cls = qa.variant === 'primary' ? 'erp-btn erp-btn-primary erp-btn-sm' : 'erp-btn erp-btn-secondary erp-btn-sm';
            return qa.href ? (
              <Link key={qa.label} href={qa.href} className={cls} data-testid={qa.testId}>
                {qa.label}
              </Link>
            ) : (
              <button key={qa.label} type="button" className={cls} onClick={qa.onClick} data-testid={qa.testId}>
                {qa.label}
              </button>
            );
          })}
        </div>
      )}

      {items.length === 0 ? (
        <p className="erp-empty-inline">{emptyText}</p>
      ) : (
        <ul className="erp-action-list">
          {items.map((item) => (
            <li key={item.id} className="erp-action-item">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="erp-action-title">
                  <span>{item.title}</span>
                  {item.badge && <ErpStatusBadge label={item.badge} size="xs" />}
                </div>
                {item.subtitle && <div className="erp-action-sub">{item.subtitle}</div>}
              </div>
              {item.href ? (
                <Link href={item.href} className="erp-btn erp-btn-ghost erp-btn-xs">
                  {item.actionLabel || 'Open →'}
                </Link>
              ) : item.onClick ? (
                <button type="button" onClick={item.onClick} className="erp-btn erp-btn-ghost erp-btn-xs">
                  {item.actionLabel || 'Open →'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
