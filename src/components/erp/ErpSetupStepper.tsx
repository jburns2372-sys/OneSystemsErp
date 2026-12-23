'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Clock, ChevronDown, ChevronUp } from 'lucide-react';

export interface SetupStepItem {
  id: string;
  stepNumber: number;
  label: string;
  detail: string;
  status: 'COMPLETED' | 'IN_PROGRESS' | 'PENDING';
  href: string;
}

export default function ErpSetupStepper({
  title = 'Project Setup & Procurement Readiness',
  steps,
  defaultCollapsedWhenComplete = true,
  testId = 'project-setup-stepper',
}: {
  title?: string;
  steps: SetupStepItem[];
  defaultCollapsedWhenComplete?: boolean;
  testId?: string;
}) {
  const completedCount = steps.filter((s) => s.status === 'COMPLETED').length;
  const allComplete = steps.length > 0 && completedCount === steps.length;
  const [expanded, setExpanded] = useState(!(defaultCollapsedWhenComplete && allComplete));

  const nextActionStep = steps.find((s) => s.status !== 'COMPLETED');

  return (
    <section
      data-testid={testId}
      style={{
        backgroundColor: 'var(--bg-secondary)',
        border: allComplete
          ? '1px solid rgba(16, 185, 129, 0.32)'
          : '1px solid rgba(56, 189, 248, 0.32)',
        borderRadius: '10px',
        padding: '12px 16px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 9px',
              borderRadius: '999px',
              fontSize: '0.73rem',
              fontWeight: 700,
              backgroundColor: allComplete ? 'rgba(16, 185, 129, 0.16)' : 'rgba(56, 189, 248, 0.16)',
              color: allComplete ? '#6ee7b7' : '#7dd3fc',
              border: allComplete ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(56, 189, 248, 0.35)',
            }}
          >
            {completedCount}/{steps.length} Complete
          </span>
          <strong style={{ fontSize: '0.88rem', color: '#f8fafc' }}>{title}</strong>
          {allComplete ? (
            <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
              All setup prerequisites automatically verified — ready for daily operations.
            </span>
          ) : nextActionStep ? (
            <Link
              href={nextActionStep.href}
              style={{ fontSize: '0.78rem', color: '#67e8f9', fontWeight: 600, textDecoration: 'none' }}
            >
              Next: Step {nextActionStep.stepNumber} · {nextActionStep.label} →
            </Link>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="erp-btn erp-btn-ghost erp-btn-xs"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
        >
          {expanded ? (
            <>
              Hide Steps <ChevronUp size={13} />
            </>
          ) : (
            <>
              View Setup Checklist <ChevronDown size={13} />
            </>
          )}
        </button>
      </div>

      {expanded && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(185px, 100%), 1fr))',
            gap: '8px',
            marginTop: '12px',
          }}
        >
          {steps.map((step) => {
            const isDone = step.status === 'COMPLETED';
            const isActive = step.status === 'IN_PROGRESS';
            return (
              <Link
                key={step.id}
                href={step.href}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  padding: '9px 11px',
                  borderRadius: '8px',
                  textDecoration: 'none',
                  backgroundColor: isDone
                    ? 'rgba(16, 185, 129, 0.08)'
                    : isActive
                      ? 'rgba(56, 189, 248, 0.1)'
                      : 'rgba(255, 255, 255, 0.025)',
                  border: isDone
                    ? '1px solid rgba(16, 185, 129, 0.28)'
                    : isActive
                      ? '1px solid rgba(56, 189, 248, 0.35)'
                      : '1px solid rgba(148, 163, 184, 0.16)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {isDone ? (
                    <CheckCircle2 size={14} color="#34d399" />
                  ) : isActive ? (
                    <Clock size={14} color="#38bdf8" />
                  ) : (
                    <Circle size={14} color="#64748b" />
                  )}
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, color: isDone ? '#6ee7b7' : isActive ? '#7dd3fc' : '#94a3b8' }}>
                    STEP {step.stepNumber}
                  </span>
                </div>
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f8fafc' }}>{step.label}</div>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8', lineHeight: 1.35 }}>{step.detail}</div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
