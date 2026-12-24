'use client';

import React, { useTransition, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useParams, usePathname } from 'next/navigation';
import { setActiveProjectCookie } from '@/app/actions/activeProject';
import { setActiveCompanyCookie } from '@/app/actions/companyActions';
import {
  ALL_COMPANIES_SCOPE,
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  consolidatedScopeLabel,
  formatProjectOptionLabel,
  isAllCompaniesScopeValue,
  isConsolidatedScopeValue,
  type ProjectOptionSummary,
} from '@/lib/project-scope-constants';
import {
  broadcastProjectScopeChange,
  confirmProjectScopeSwitchIfDirty,
} from '@/lib/project-scope-client';

export interface TopbarCompanyOption {
  id: string;
  code: string;
  legalName: string;
  status: string;
}

export default function ActiveProjectSelector({
  companies = [],
  activeCompanyId = null,
  companyScopeValue = ALL_COMPANIES_SCOPE,
  canViewAllCompaniesOption = false,
  assignments,
  activeProjectId,
  activeScopeValue,
  staleCookieDetected = false,
  isGlobalProjectReader = false,
}: {
  companies?: TopbarCompanyOption[];
  activeCompanyId?: string | null;
  companyScopeValue?: string;
  canViewAllCompaniesOption?: boolean;
  assignments: {
    projectId: string;
    project: {
      name: string;
      status?: string;
      companyId?: string | null;
      companyCode?: string | null;
      companyName?: string | null;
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

  const displayCompanyValue =
    activeCompanyId ||
    (!isAllCompaniesScopeValue(companyScopeValue) ? companyScopeValue : undefined) ||
    (!canViewAllCompaniesOption && companies.length === 1 ? companies[0].id : ALL_COMPANIES_SCOPE);
  const activeCompanyObj = companies.find((c) => c.id === displayCompanyValue) || null;

  const displayScopeValue =
    urlProjectId || activeProjectId || activeScopeValue || defaultConsolidatedValue;
  const isConsolidated = isConsolidatedScopeValue(displayScopeValue);

  // Sync cookies when navigating directly to a /projects/[id] URL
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
    companyId: a.project.companyId ?? null,
    companyCode: a.project.companyCode ?? null,
    companyName: a.project.companyName ?? null,
    contractNumber: a.project.contractNumber ?? null,
    location: a.project.location ?? null,
    contractAmount: a.project.contractAmount ?? 0,
    originalContractDuration: a.project.originalContractDuration ?? null,
  }));

  const handleCompanyChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextCompany = e.target.value;
    if (nextCompany === displayCompanyValue) return;
    if (!confirmProjectScopeSwitchIfDirty()) {
      e.target.value = displayCompanyValue;
      return;
    }
    startTransition(async () => {
      const res = await setActiveCompanyCookie(nextCompany);
      if (!res?.ok) {
        router.refresh();
        return;
      }
      broadcastProjectScopeChange(`COMPANY:${res.companyScopeValue}`);
      const currentPath = path || '/';
      if (res.resetProjectScope && currentPath.startsWith('/projects/')) {
        router.push('/projects');
      } else if (res.resetProjectScope && currentPath.startsWith('/material-requests/create')) {
        router.push('/material-requests');
      } else {
        router.push(currentPath);
        router.refresh();
      }
    });
  };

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

      const currentPath = path || '/';
      if (isConsolidatedScopeValue(res.scopeValue)) {
        if (currentPath.startsWith('/projects/')) {
          router.push('/projects');
        } else if (currentPath.startsWith('/material-requests/create')) {
          router.push('/material-requests');
        } else {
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

  const selectStyle: React.CSSProperties = {
    padding: '6px 10px',
    borderRadius: '6px',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    color: 'var(--text-primary)',
    border: '1px solid var(--glass-border)',
    fontWeight: 600,
    fontSize: '0.82rem',
    outline: 'none',
    cursor: isPending ? 'wait' : 'pointer',
    opacity: isPending ? 0.55 : 1,
  };

  const labelStyle: React.CSSProperties = {
    fontSize: '0.67rem',
    color: 'var(--accent-color)',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  };

  const currentAssignment = !isConsolidated
    ? assignments.find((a) => a.projectId === displayScopeValue)
    : undefined;
  const totalPortfolioBudget = assignments.reduce(
    (sum, a) => sum + Number(a.project.contractAmount || 0),
    0
  );

  const showCompanyPrefix = isAllCompaniesScopeValue(displayCompanyValue) && companies.length > 1;
  const consolidatedProjectLabel = activeCompanyObj
    ? `All Projects · ${activeCompanyObj.code} (${assignments.length})`
    : `${consolidatedScopeLabel(isGlobalProjectReader)} (${assignments.length})`;

  return (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}
      data-testid="unified-project-scope-selector"
    >
      {/* 1. Persistent Contractor Company Scope Selector */}
      {companies.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <label htmlFor="active-company-selector" style={labelStyle}>
            Contractor Company
          </label>
          <select
            id="active-company-selector"
            aria-label="Contractor Company Scope Selector"
            data-testid="active-company-selector"
            value={displayCompanyValue}
            onChange={handleCompanyChange}
            disabled={isPending || (!canViewAllCompaniesOption && companies.length <= 1)}
            style={{ ...selectStyle, minWidth: '185px', maxWidth: '240px' }}
          >
            {canViewAllCompaniesOption && (
              <option value={ALL_COMPANIES_SCOPE}>
                All Authorized Companies ({companies.length})
              </option>
            )}
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName} ({c.code}){c.status !== 'ACTIVE' ? ` [${c.status}]` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 2. Persistent Project Scope Selector (filtered by Contractor Company) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        <label htmlFor="active-project-selector" style={labelStyle}>
          Project Scope
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {assignments.length === 0 ? (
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
              {activeCompanyObj
                ? `No projects under ${activeCompanyObj.code}`
                : isGlobalProjectReader
                  ? 'No Active Projects Yet'
                  : 'No Assigned Projects'}
            </Link>
          ) : (
            <select
              id="active-project-selector"
              aria-label="Project Scope Selector"
              data-testid="active-project-selector"
              value={displayScopeValue}
              onChange={handleScopeChange}
              disabled={isPending}
              style={{ ...selectStyle, minWidth: '205px', maxWidth: '280px' }}
            >
              <option value={defaultConsolidatedValue}>{consolidatedProjectLabel}</option>
              {allSummaries.map((proj) => {
                const baseLabel = formatProjectOptionLabel(proj, allSummaries);
                return (
                  <option key={proj.id} value={proj.id}>
                    {showCompanyPrefix && proj.companyCode ? `[${proj.companyCode}] ${baseLabel}` : baseLabel}
                  </option>
                );
              })}
            </select>
          )}

          {currentAssignment ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }} data-testid="scope-indicator-pill">
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  {currentAssignment.project.companyCode ? `${currentAssignment.project.companyCode} · ` : ''}Individual Project
                </span>
                <span style={{ fontSize: '0.72rem', color: 'var(--accent-color)', fontWeight: 600 }}>
                  Contract:{' '}
                  {currentAssignment.project.contractAmount
                    ? `₱${currentAssignment.project.contractAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : 'Pending'}
                </span>
              </div>
            </div>
          ) : assignments.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }} data-testid="scope-indicator-pill">
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
                <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 600 }}>
                  {activeCompanyObj ? `${activeCompanyObj.code} Consolidated` : 'Multi-Company'} ({assignments.length})
                </span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  Portfolio: ₱{totalPortfolioBudget.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
