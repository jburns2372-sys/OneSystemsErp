'use client';

import React from 'react';
import Link from 'next/link';

export interface ErpBreadcrumbItem {
  label: string;
  href?: string;
}

export interface ErpTabItem {
  id: string;
  label: string;
  badge?: string | number | null;
  href?: string;
  testId?: string;
}

export function ErpTabBar({
  tabs,
  activeTab,
  onTabChange,
  ariaLabel = 'Module sections',
}: {
  tabs: ErpTabItem[];
  activeTab: string;
  onTabChange?: (id: string) => void;
  ariaLabel?: string;
}) {
  return (
    <nav aria-label={ariaLabel} className="erp-tabs" role="tablist">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        const inner = (
          <>
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && (
              <span className={`erp-tab-badge ${isActive ? 'active' : ''}`}>{tab.badge}</span>
            )}
          </>
        );
        if (tab.href) {
          return (
            <Link
              key={tab.id}
              href={tab.href}
              role="tab"
              aria-selected={isActive}
              data-testid={tab.testId || `erp-tab-${tab.id}`}
              className={`erp-tab ${isActive ? 'active' : ''}`}
            >
              {inner}
            </Link>
          );
        }
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-testid={tab.testId || `erp-tab-${tab.id}`}
            className={`erp-tab ${isActive ? 'active' : ''}`}
            onClick={() => onTabChange?.(tab.id)}
          >
            {inner}
          </button>
        );
      })}
    </nav>
  );
}

export default function ErpModuleShell({
  title,
  subtitle,
  scopeLabel,
  scopeMode,
  breadcrumbs,
  actions,
  tabs,
  activeTab,
  onTabChange,
  children,
  testId,
}: {
  title: string;
  subtitle?: string;
  scopeLabel?: string;
  scopeMode?: string;
  breadcrumbs?: ErpBreadcrumbItem[];
  actions?: React.ReactNode;
  tabs?: ErpTabItem[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="erp-page" data-testid={testId}>
      <header className="erp-module-header">
        <div className="erp-module-header-main">
          {breadcrumbs && breadcrumbs.length > 0 && (
            <nav aria-label="Breadcrumb" className="erp-breadcrumbs">
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={`${b.label}-${i}`}>
                  {i > 0 && <span className="erp-breadcrumb-sep">/</span>}
                  {b.href ? (
                    <Link href={b.href} className="erp-breadcrumb-link">
                      {b.label}
                    </Link>
                  ) : (
                    <span className="erp-breadcrumb-current">{b.label}</span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          )}
          <div className="erp-module-title-row">
            <h1 className="erp-page-title">{title}</h1>
            {scopeLabel && (
              <span className="erp-scope-pill" data-testid="module-scope-pill">
                <span className="erp-scope-dot" />
                <span>{scopeLabel}</span>
                {scopeMode && <span className="erp-scope-mode">{scopeMode}</span>}
              </span>
            )}
          </div>
          {subtitle && <p className="erp-page-subtitle">{subtitle}</p>}
        </div>
        {actions && <div className="erp-module-actions">{actions}</div>}
      </header>

      {tabs && tabs.length > 0 && activeTab !== undefined && (
        <ErpTabBar tabs={tabs} activeTab={activeTab} onTabChange={onTabChange} ariaLabel={`${title} tabs`} />
      )}

      <div className="erp-module-body">{children}</div>
    </div>
  );
}
