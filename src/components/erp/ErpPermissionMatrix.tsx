'use client';

import React from 'react';
import { Check, Minus } from 'lucide-react';

export interface MatrixPermissionRow {
  moduleName: string;
  canView?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canSubmit?: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  canPost?: boolean;
  canExport?: boolean;
  canManageUsers?: boolean;
  canManageRoles?: boolean;
}

const ACTION_COLS: Array<{ key: keyof MatrixPermissionRow; label: string }> = [
  { key: 'canView', label: 'View' },
  { key: 'canCreate', label: 'Create' },
  { key: 'canEdit', label: 'Edit' },
  { key: 'canSubmit', label: 'Submit' },
  { key: 'canApprove', label: 'Approve' },
  { key: 'canReject', label: 'Reject' },
  { key: 'canPost', label: 'Post' },
  { key: 'canExport', label: 'Export' },
  { key: 'canDelete', label: 'Delete' },
];

export default function ErpPermissionMatrix({
  rows,
  emptyMessage = 'No explicit permission records found for this role.',
  compact = false,
  testId = 'erp-permission-matrix',
}: {
  rows: MatrixPermissionRow[];
  emptyMessage?: string;
  compact?: boolean;
  testId?: string;
}) {
  const activeCols = ACTION_COLS.filter((c) => rows.some((r) => c.key in r));
  const colsToShow = activeCols.length > 0 ? activeCols : ACTION_COLS.slice(0, 7);

  if (rows.length === 0) {
    return (
      <div className="erp-state-box" style={{ padding: '20px' }} data-testid={testId}>
        <div className="erp-state-desc">{emptyMessage}</div>
      </div>
    );
  }

  return (
    <div className="erp-table-wrap" data-testid={testId}>
      <div className="erp-table-scroll">
        <table className={`erp-table ${compact ? 'erp-table-compact' : ''}`}>
          <thead>
            <tr>
              <th>Module</th>
              {colsToShow.map((c) => (
                <th key={c.key} style={{ textAlign: 'center', width: '78px' }}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .slice()
              .sort((a, b) => a.moduleName.localeCompare(b.moduleName))
              .map((row) => (
                <tr key={row.moduleName}>
                  <td style={{ fontWeight: 600, color: '#e2e8f0' }}>
                    {row.moduleName
                      .replace(/_/g, ' ')
                      .toLowerCase()
                      .replace(/\b\w/g, (ch) => ch.toUpperCase())}
                  </td>
                  {colsToShow.map((c) => {
                    const allowed = Boolean(row[c.key]);
                    return (
                      <td key={c.key} style={{ textAlign: 'center' }}>
                        {allowed ? (
                          <span
                            title={`${row.moduleName}: ${c.label} allowed`}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: '22px',
                              height: '22px',
                              borderRadius: '6px',
                              background: 'rgba(16, 185, 129, 0.16)',
                              color: '#34d399',
                            }}
                          >
                            <Check size={13} />
                          </span>
                        ) : (
                          <Minus size={13} color="#475569" aria-label="Not granted" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
