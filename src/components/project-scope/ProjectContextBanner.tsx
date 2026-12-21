'use client';

import React from 'react';
import Link from 'next/link';
import { useProjectScopeGuard } from '@/lib/project-scope-client';

/**
 * Read-only inherited project identity badge/field for transaction creation forms.
 * Eliminates redundant project dropdowns when a specific authorized project is active,
 * and actively monitors cross-tab project scope drift so stale forms cannot submit
 * transactions to the wrong project.
 */
export function InheritedProjectField({
  projectId,
  projectName,
  projectStatus,
  contractNumber,
  label = 'Project (Inherited from Active Scope)',
  formKey,
  formLabel,
  isDirty,
  onScopeDrift,
  variant = 'dark',
}: {
  projectId: string;
  projectName: string;
  projectStatus?: string | null;
  contractNumber?: string | null;
  label?: string;
  formKey?: string;
  formLabel?: string;
  isDirty?: boolean;
  onScopeDrift?: (drifted: boolean) => void;
  variant?: 'dark' | 'light';
}) {
  const { scopeDrifted } = useProjectScopeGuard(projectId, {
    formKey,
    formLabel,
    isDirty,
  });

  React.useEffect(() => {
    onScopeDrift?.(scopeDrifted);
  }, [scopeDrifted, onScopeDrift]);

  const isLight = variant === 'light';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <label
        style={{
          fontSize: '0.82rem',
          fontWeight: 600,
          color: isLight ? '#374151' : 'var(--text-secondary)',
        }}
      >
        {label}
      </label>
      <div
        data-testid="inherited-project-field"
        data-project-id={projectId}
        style={{
          padding: '10px 12px',
          borderRadius: '6px',
          backgroundColor: isLight ? '#f1f5f9' : 'rgba(15, 23, 42, 0.72)',
          border: scopeDrifted
            ? '1px solid #ef4444'
            : isLight
              ? '1px solid #cbd5e1'
              : '1px solid rgba(56, 189, 248, 0.4)',
          color: isLight ? '#0f172a' : '#f8fafc',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>
          {projectName}
          {contractNumber ? ` · ${contractNumber}` : ''}
        </span>
        <span
          style={{
            fontSize: '0.72rem',
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: '999px',
            backgroundColor: isLight ? '#e0f2fe' : 'rgba(56, 189, 248, 0.16)',
            color: isLight ? '#0369a1' : '#38bdf8',
          }}
        >
          READ-ONLY · {projectStatus ? String(projectStatus).toUpperCase() : 'ACTIVE'}
        </span>
      </div>
      <input type="hidden" name="projectId" value={projectId} />

      {scopeDrifted && (
        <div
          role="alert"
          data-testid="project-scope-drift-alert"
          style={{
            padding: '10px 12px',
            borderRadius: '6px',
            backgroundColor: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid #ef4444',
            color: isLight ? '#991b1b' : '#fca5a5',
            fontSize: '0.82rem',
          }}
        >
          <strong>Active Project Changed in Another Tab:</strong> Your workspace scope switched away from{' '}
          <strong>{projectName}</strong>. Refresh this page or switch back before submitting to prevent a wrong-project
          transaction.
        </div>
      )}
    </div>
  );
}

/**
 * Shown when a user is in consolidated All Projects scope and needs to select a single
 * eligible project before creating a project-specific transaction.
 */
export function ConsolidatedScopeBanner({
  scopeLabel,
  actionDescription,
  variant = 'dark',
}: {
  scopeLabel: string;
  actionDescription: string;
  variant?: 'dark' | 'light';
}) {
  const isLight = variant === 'light';
  return (
    <div
      role="status"
      data-testid="consolidated-scope-notice"
      style={{
        padding: '12px 16px',
        borderRadius: '8px',
        backgroundColor: isLight ? '#eff6ff' : 'rgba(56, 189, 248, 0.1)',
        border: isLight ? '1px solid #93c5fd' : '1px solid rgba(56, 189, 248, 0.35)',
        color: isLight ? '#1e3a8a' : '#e0f2fe',
        fontSize: '0.86rem',
      }}
    >
      <strong>Consolidated Scope ({scopeLabel}):</strong> {actionDescription}
    </div>
  );
}

/**
 * Displays exact missing readiness prerequisites for a selected active project with
 * corrective navigation links — never silently substituting another project.
 */
export function MissingPrerequisiteAlert({
  projectId,
  projectName,
  title,
  missingItems,
  correctiveLinks,
}: {
  projectId: string;
  projectName: string;
  title: string;
  missingItems: string[];
  correctiveLinks: Array<{ href: string; label: string }>;
}) {
  return (
    <div
      role="alert"
      data-testid="missing-prerequisite-alert"
      data-project-id={projectId}
      style={{
        padding: '18px 20px',
        borderRadius: '10px',
        backgroundColor: 'rgba(245, 158, 11, 0.12)',
        border: '1px solid rgba(245, 158, 11, 0.45)',
        color: '#fef3c7',
        display: 'grid',
        gap: '10px',
      }}
    >
      <div style={{ fontWeight: 700, fontSize: '1rem', color: '#fbbf24' }}>
        {title} — {projectName}
      </div>
      <ul style={{ margin: '0 0 0 18px', padding: 0, fontSize: '0.88rem', lineHeight: 1.55 }}>
        {missingItems.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ul>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
        {correctiveLinks.map((lnk) => (
          <Link
            key={lnk.href}
            href={lnk.href}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              backgroundColor: '#f59e0b',
              color: '#111827',
              fontWeight: 700,
              fontSize: '0.84rem',
              textDecoration: 'none',
            }}
          >
            {lnk.label} →
          </Link>
        ))}
      </div>
    </div>
  );
}
