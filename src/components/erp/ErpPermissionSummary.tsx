'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';
import { formatRoleLabel } from './formatters';

export interface PermissionEntryLike {
  canView?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canSubmit?: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  canPost?: boolean;
  canExport?: boolean;
}

/**
 * Compact collapsible permission summary derived STRICTLY from authoritative server RBAC permissions.
 * Never claims or implies that AI grants or validates permissions (§6).
 */
export default function ErpPermissionSummary({
  roleCode,
  permissions = {},
  isSimulated = false,
}: {
  roleCode: string;
  permissions?: Record<string, any>;
  isSimulated?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(() => {
    const viewMods: string[] = [];
    const createMods: string[] = [];
    const approveMods: string[] = [];
    const exportMods: string[] = [];

    for (const [key, val] of Object.entries(permissions || {})) {
      if (!val || typeof val !== 'object') continue;
      if (['IS_ADMIN', 'IS_GUEST_USER'].includes(key)) continue;
      const p = val as PermissionEntryLike;
      const label = key
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      if (p.canView) viewMods.push(label);
      if (p.canCreate) createMods.push(label);
      if (p.canApprove) approveMods.push(label);
      if (p.canExport) exportMods.push(label);
    }

    return {
      isAdmin: Boolean(permissions?.IS_ADMIN),
      isGuest: Boolean(permissions?.IS_GUEST_USER),
      viewMods: viewMods.sort(),
      createMods: createMods.sort(),
      approveMods: approveMods.sort(),
      exportMods: exportMods.sort(),
    };
  }, [permissions]);

  const roleLabel = formatRoleLabel(roleCode);

  return (
    <div className="erp-perm-summary" data-testid="erp-permission-summary">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="erp-perm-summary-toggle"
        aria-expanded={expanded}
        data-testid="erp-permission-summary-toggle"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <ShieldCheck size={15} color="#22d3ee" aria-hidden="true" />
          <strong style={{ color: '#e2e8f0', fontSize: '0.84rem' }}>Access Summary:</strong>
          <span style={{ color: '#67e8f9', fontSize: '0.82rem', fontWeight: 600 }}>{roleLabel}</span>
          {summary.isAdmin && <span className="erp-badge" style={{ background: 'rgba(139,92,246,0.16)', borderColor: 'rgba(139,92,246,0.4)', color: '#c4b5fd', fontSize: '0.68rem', padding: '1px 6px' }}>Admin</span>}
          {summary.isGuest && <span className="erp-badge" style={{ background: 'rgba(245,158,11,0.14)', borderColor: 'rgba(245,158,11,0.4)', color: '#fde68a', fontSize: '0.68rem', padding: '1px 6px' }}>Read-Only</span>}
          <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>
            {summary.viewMods.length} viewable · {summary.createMods.length} create · {summary.approveMods.length} approve · {summary.exportMods.length} export
          </span>
          {isSimulated && (
            <span style={{ color: '#fbbf24', fontSize: '0.74rem', fontWeight: 600 }}>
              (Preview mode — server approvals require real account authority)
            </span>
          )}
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '0.76rem' }}>
          {expanded ? 'Hide details' : 'View details'}
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </button>

      {expanded && (
        <div className="erp-perm-summary-body">
          <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginBottom: '10px' }}>
            Derived directly from authoritative RBAC, PBAC, and PostgreSQL FORCE RLS rules. AI tools never grant or override permissions.
          </div>
          <div className="erp-perm-summary-grid">
            <div>
              <div className="erp-kpi-label">View Modules ({summary.viewMods.length})</div>
              <div className="erp-perm-chips">{summary.viewMods.length ? summary.viewMods.join(', ') : 'Restricted'}</div>
            </div>
            <div>
              <div className="erp-kpi-label">Create Authority ({summary.createMods.length})</div>
              <div className="erp-perm-chips">{summary.createMods.length ? summary.createMods.join(', ') : 'None'}</div>
            </div>
            <div>
              <div className="erp-kpi-label">Approval Authority ({summary.approveMods.length})</div>
              <div className="erp-perm-chips">{summary.approveMods.length ? summary.approveMods.join(', ') : 'None'}</div>
            </div>
            <div>
              <div className="erp-kpi-label">Export Authority ({summary.exportMods.length})</div>
              <div className="erp-perm-chips">{summary.exportMods.length ? summary.exportMods.join(', ') : 'None'}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
