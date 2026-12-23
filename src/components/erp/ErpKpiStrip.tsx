'use client';

import React from 'react';
import Link from 'next/link';

export type ErpKpiAccent = 'cyan' | 'green' | 'amber' | 'red' | 'purple' | 'blue' | 'neutral';

export interface ErpKpiItem {
  label: string;
  value: string | number;
  sublabel?: string;
  accent?: ErpKpiAccent;
  href?: string;
  testId?: string;
  title?: string;
}

const ACCENT_COLORS: Record<ErpKpiAccent, string> = {
  cyan: '#22d3ee',
  green: '#34d399',
  amber: '#fbbf24',
  red: '#f87171',
  purple: '#a78bfa',
  blue: '#60a5fa',
  neutral: '#f8fafc',
};

export default function ErpKpiStrip({
  items,
  minCardWidth = 175,
  className = '',
}: {
  items: ErpKpiItem[];
  minCardWidth?: number;
  className?: string;
}) {
  return (
    <div
      className={`erp-kpi-grid ${className}`}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${minCardWidth}px, 100%), 1fr))` }}
    >
      {items.map((item) => {
        const color = ACCENT_COLORS[item.accent || 'neutral'];
        const card = (
          <div
            className={`erp-kpi-card ${item.href ? 'interactive' : ''}`}
            style={{ borderTopColor: item.accent && item.accent !== 'neutral' ? color : undefined }}
            data-testid={item.testId}
            title={item.title}
          >
            <div className="erp-kpi-label">{item.label}</div>
            <div className="erp-kpi-value" style={{ color }}>
              {item.value}
            </div>
            {item.sublabel && <div className="erp-kpi-sublabel">{item.sublabel}</div>}
          </div>
        );
        return item.href ? (
          <Link key={item.label} href={item.href} style={{ textDecoration: 'none', minWidth: 0 }}>
            {card}
          </Link>
        ) : (
          <React.Fragment key={item.label}>{card}</React.Fragment>
        );
      })}
    </div>
  );
}
