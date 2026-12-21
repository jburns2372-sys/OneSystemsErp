'use client';

import React, { useTransition, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useParams, usePathname } from 'next/navigation';
import { setActiveProjectCookie } from '@/app/actions/activeProject';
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

export default function ActiveProjectSelector({
  assignments,
  activeProjectId,
  activeScopeValue,
  staleCookieDetected = false,
  isGlobalProjectReader = false,
}: {
  assignments: {
    projectId: string;
    project: {
      name: string;
      status?: string;
      contractNumber?: string | null;
      location?: string | null;
      contractAmount?: number;
      originalContractDuration?: number | null;
    };
    projectRole: string;
    accessLevel: string;
  }[];
  activeProjectId: string | null;
  activeScopeValue?: string;
  staleCookieDetected?: boolean;
  isGlobalProjectReader?: boolean;
}) {
  const router = useRouter();
  const params = useParams();
  const path = usePathname();
  const [isPending, startTransition] = useTransition();
  const syncedUrlProjectRef = useRef<string | null>(null);
  const repairedStaleRef = useRef(false);

  const candidate = params?.projectId || (path?.startsWith('/projects/') ? params?.id : undefined);
  const urlProjectId = typeof candidate === 'string' && !isConsolidatedScopeValue(candidate) ? candidate : undefined;
  const defaultConsolidatedValue = isGlobalProjectReader
    ? CONSOLIDATED_COMPANY_SCOPE
    : CONSOLIDATED_ASSIGNED_SCOPE;

  const displayScopeValue =
    urlProjectId || activeProjectId || activeScopeValue || defaultConsolidatedValue;
  const isConsolidated = isConsolidatedScopeValue(displayScopeValue);

  // Sync cookie when navigating directly to a /projects/[id] URL
  useEffect(() => {
    if (
      urlProjectId &&
      urlProjectId !== activeProjectId &&
      syncedUrlProjectRef.current !== urlProjectId &&
      assignments.some((a) => a.projectId === urlProjectId)
    ) {
      syncedUrlProjectRef.current = urlProjectId;
      void setActiveProjectCookie(urlProjectId).then((res) => {
        if (res?.ok) {
          broadcastProjectScopeChange(res.scopeValue);
          router.refresh();
        }
      });
    }
  }, [urlProjectId, activeProjectId, assignments, router]);

  // Clear stale/revoked cookie once if server detected invalid persisted project
  useEffect(() => {
    if (staleCookieDetected && !repairedStaleRef.current) {
      repairedStaleRef.current = true;
      void setActiveProjectCookie(defaultConsolidatedValue).then((res) => {
        if (res?.ok) {
          broadcastProjectScopeChange(res.scopeValue);
        }
      });
    }
  }, [staleCookieDetected, defaultConsolidatedValue]);

  const allSummaries: ProjectOptionSummary[] = assignments.map((a) => ({
    id: a.projectId,
    name: a.project.name,
    status: a.project.status || 'ACTIVE',
    contractNumber: a.project.contractNumber ?? null,
    location: a.project.location ?? null,
    contractAmount: a.project.contractAmount ?? 0,
    originalContractDuration: a.project.originalContractDuration ?? null,
  }));

  const handleScopeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextValue = e.target.value;
    if (nextValue === displayScopeValue) return;
    if (!confirmProjectScopeSwitchIfDirty()) {
      e.target.value = displayScopeValue;
      return;
    }

    startTransition(async () => {
      const res = await setActiveProjectCookie(nextValue);
      if (!res?.ok) {
        router.refresh();
        return;
      }
      broadcastProjectScopeChange(res.scopeValue);

      // Preserve current module wherever supported!
      const currentPath = path || '/';
      if (isConsolidatedScopeValue(res.scopeValue)) {
        if (currentPath.startsWith('/projects/')) {
          router.push('/projects');
        } else if (currentPath.startsWith('/material-requests/create')) {
          router.push('/material-requests');
        } else {
          // Strip stale ?projectId query params while staying on the same module
          router.push(currentPath);
          router.refresh();
        }
      } else {
        const nextPid = res.scopeValue;
        const projSubMatch = /^\/projects\/[^/]+(\/.*)?$/.exec(currentPath);
        if (projSubMatch) {
          const suffix = projSubMatch[1] || '';
          router.push(`/projects/${nextPid}${suffix}`);
        } else if (currentPath.startsWith('/material-requests/create')) {
          router.push(`/material-requests/create?projectId=${encodeURIComponent(nextPid)}`);
        } else {
          router.push(currentPath);
          router.refresh();
        }
      }
    });
  };

  if (assignments.length === 0) {
    if (!activeProjectId && !urlProjectId) {
      return (
        <Link
          href="/projects"
          data-testid="project-scope-empty-link"
          style={{
            padding: '6px 12px',
            fontSize: '0.8rem',
            color: '#cbd5e1',
            border: '1px solid rgba(148, 163, 184, 0.3)',
            borderRadius: '6px',
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          {isGlobalProjectReader ? 'No Active Projects Yet' : 'No Assigned Projects'}
        </Link>
      );
    }
    return (
      <div
        role="status"
        style={{
          padding: '6px 12px',
          fontSize: '0.8rem',
          color: isGlobalProjectReader ? '#cbd5e1' : '#fcd34d',
          border: isGlobalProjectReader
            ? '1px solid rgba(148, 163, 184, 0.3)'
            : '1px solid rgba(245, 158, 11, 0.35)',
          borderRadius: '6px',
          backgroundColor: isGlobalProjectReader
            ? 'rgba(15, 23, 42, 0.55)'
            : 'rgba(245, 158, 11, 0.1)',
        }}
      >
        {isGlobalProjectReader ? 'Loading project context…' : 'No assigned projects'}
      </div>
    );
  }

  const currentAssignment = !isConsolidated
    ? assignments.find((a) => a.projectId === displayScopeValue)
    : undefined;
  const totalPortfolioBudget = assignments.reduce(
    (sum, a) => sum + Number(a.project.contractAmount || 0),
    0
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }} data-testid="unified-project-scope-selector">
      <label
        htmlFor="active-project-selector"
        style={{
          fontSize: '0.7rem',
          color: 'var(--accent-color)',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
        }}
      >
        Project Scope
      </label>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <select
          id="active-project-selector"
          aria-label="Project Scope Selector"
          data-testid="active-project-selector"
          value={displayScopeValue}
          onChange={handleScopeChange}
          disabled={isPending}
          style={{
            padding: '6px 10px',
            borderRadius: '6px',
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
            color: 'var(--text-primary)',
            border: '1px solid var(--glass-border)',
            fontWeight: 600,
            outline: 'none',
            cursor: isPending ? 'wait' : 'pointer',
            opacity: isPending ? 0.55 : 1,
            minWidth: '220px',
            maxWidth: '300px',
          }}
        >
          <option value={defaultConsolidatedValue}>
            {isGlobalProjectReader ? '🏢 ' : '📁 '}
            {consolidatedScopeLabel(isGlobalProjectReader)} ({assignments.length})
          </option>
          {allSummaries.map((proj) => (
            <option key={proj.id} value={proj.id}>
              {formatProjectOptionLabel(proj, allSummaries)}
            </option>
          ))}
        </select>

        {currentAssignment ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }} data-testid="scope-indicator-pill">
            <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                Scope: Individual · {currentAssignment.accessLevel.replace(/_/g, ' ').toUpperCase()}
              </span>
              <span style={{ fontSize: '0.72rem', color: 'var(--accent-color)', fontWeight: 600 }}>
                Contract:{' '}
                {currentAssignment.project.contractAmount
                  ? `₱${currentAssignment.project.contractAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : 'Pending'}
              </span>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }} data-testid="scope-indicator-pill">
            <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
              <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 600 }}>
                Consolidated ({assignments.length} {assignments.length === 1 ? 'Project' : 'Projects'})
              </span>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                Portfolio: ₱{totalPortfolioBudget.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
