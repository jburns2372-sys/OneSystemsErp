'use client';

import React, { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setExecutiveProjectContext } from '@/app/actions/executiveContextActions';
import {
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  consolidatedScopeLabel,
  formatProjectOptionLabel,
  isConsolidatedScopeValue,
  type ProjectOptionSummary,
} from '@/lib/project-scope-constants';
import {
  broadcastProjectScopeChange,
  confirmProjectScopeSwitchIfDirty,
} from '@/lib/project-scope-client';

export default function GlobalProjectSelector({
  projects,
  currentProjectId,
  isGlobalAdmin = false,
}: {
  projects: ProjectOptionSummary[];
  currentProjectId: string;
  isGlobalAdmin?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const defaultConsolidatedValue = isGlobalAdmin
    ? CONSOLIDATED_COMPANY_SCOPE
    : CONSOLIDATED_ASSIGNED_SCOPE;
  const effectiveValue = isConsolidatedScopeValue(currentProjectId)
    ? defaultConsolidatedValue
    : currentProjectId;

  const handleSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newContextId = e.target.value;
    if (newContextId === effectiveValue) return;
    if (!confirmProjectScopeSwitchIfDirty()) {
      e.target.value = effectiveValue;
      return;
    }
    startTransition(async () => {
      const res = await setExecutiveProjectContext(newContextId);
      if (res?.ok) {
        broadcastProjectScopeChange(res.scopeValue);
      }
      router.refresh();
    });
  };

  const selectedProject = !isConsolidatedScopeValue(effectiveValue)
    ? projects.find((p) => p.id === effectiveValue)
    : undefined;

  const formatDate = (dateStr: string | Date | null | undefined) => {
    if (!dateStr) return 'TBA';
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginRight: '24px', flexShrink: 1, minWidth: 0 }}>
      <span style={{ fontSize: '0.875rem', fontWeight: 600, color: '#4b5563', whiteSpace: 'nowrap' }}>Project Scope:</span>
      <select
        data-testid="executive-project-scope-selector"
        value={effectiveValue}
        onChange={handleSelect}
        disabled={isPending}
        style={{
          padding: '6px 12px',
          borderRadius: '6px',
          border: '1px solid #d1d5db',
          backgroundColor: isPending ? '#f3f4f6' : 'white',
          fontSize: '0.875rem',
          color: '#111827',
          outline: 'none',
          cursor: isPending ? 'wait' : 'pointer',
          minWidth: '240px',
          maxWidth: '500px',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
        }}
      >
        <option value={defaultConsolidatedValue}>
          {isGlobalAdmin ? '🏢 ' : '📁 '}
          {consolidatedScopeLabel(isGlobalAdmin)} ({projects.length})
        </option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            📁 {formatProjectOptionLabel(p, projects)}
          </option>
        ))}
      </select>

      {selectedProject && (
        <div style={{ display: 'flex', gap: '12px', marginLeft: '16px', fontSize: '0.8rem', color: '#6b7280', whiteSpace: 'nowrap', borderLeft: '1px solid #e5e7eb', paddingLeft: '16px' }}>
          <span><strong style={{ color: '#374151' }}>Start:</strong> {formatDate(selectedProject.startDate)}</span>
          <span><strong style={{ color: '#374151' }}>Target:</strong> {formatDate(selectedProject.endDate)}</span>
        </div>
      )}
    </div>
  );
}
