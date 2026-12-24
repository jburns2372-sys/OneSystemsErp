'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ErpTabBar, type ErpTabItem } from '@/components/erp';

const EXECUTIVE_TABS: ErpTabItem[] = [
  { id: '/executive/home', label: 'Company Overview', href: '/executive/home' },
  { id: '/executive/portfolio', label: 'Project Portfolio', href: '/executive/portfolio' },
  { id: '/executive/validation', label: 'AI Validation', href: '/executive/validation' },
  { id: '/executive/reports', label: 'AI Reports Library', href: '/executive/reports' },
];

/**
 * Unified Dark Executive Command Center Layout (Section 62.18.9 V5.0 — W3.1).
 * Runs inside the single root ERP shell (Topbar + Sidebar + single Training banner + single AI Assistant + single Universal Back button).
 */
export default function ExecutiveLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/executive/home';
  const activeTab =
    EXECUTIVE_TABS.find((t) => pathname.startsWith(t.id))?.id || '/executive/home';

  return (
    <div className="erp-page" data-testid="executive-unified-dark-shell">
      <div
        className="no-print-nav"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '6px',
        }}
      >
        <nav aria-label="Breadcrumb" className="erp-breadcrumbs">
          <Link href="/" className="erp-breadcrumb-link">Dashboard</Link>
          <span className="erp-breadcrumb-sep">/</span>
          <span className="erp-breadcrumb-current">Executive Command Center</span>
        </nav>
      </div>

      <div className="no-print-nav" style={{ marginBottom: '10px' }}>
        <ErpTabBar
          tabs={EXECUTIVE_TABS}
          activeTab={activeTab}
          ariaLabel="Executive Command Center sections"
        />
      </div>

      {children}
    </div>
  );
}
