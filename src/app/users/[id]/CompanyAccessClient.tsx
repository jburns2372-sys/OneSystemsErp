'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { upsertCompanyUserAssignmentAction } from '@/app/actions/companyActions';
import { ErpStatusBadge } from '@/components/erp';

export interface CompanyAccessRow {
  id: string;
  companyId: string;
  companyRole: string;
  accessLevel: string;
  status: string;
  remarks?: string | null;
  company: {
    id: string;
    code: string;
    legalName: string;
    status: string;
  };
}

export interface AvailableCompanyItem {
  id: string;
  code: string;
  legalName: string;
  status: string;
}

export default function CompanyAccessClient({
  userId,
  assignments,
  availableCompanies,
}: {
  userId: string;
  assignments: CompanyAccessRow[];
  availableCompanies: AvailableCompanyItem[];
}) {
  const router = useRouter();
  const [isAdding, setIsAdding] = useState(false);
  const [companyId, setCompanyId] = useState('');
  const [companyRole, setCompanyRole] = useState<
    'COMPANY_ADMIN' | 'COMPANY_DIRECTOR' | 'COMPANY_MANAGER' | 'COMPANY_STAFF' | 'COMPANY_VIEWER'
  >('COMPANY_STAFF');
  const [accessLevel, setAccessLevel] = useState<'FULL' | 'STANDARD' | 'LIMITED' | 'VIEW_ONLY'>('STANDARD');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyId) {
      toast.error('Select a contractor company.');
      return;
    }
    setBusy(true);
    try {
      const res = await upsertCompanyUserAssignmentAction({
        companyId,
        userId,
        companyRole,
        accessLevel,
        status: 'ACTIVE',
        remarks: remarks.trim() || null,
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to save company assignment.');
      } else {
        toast.success('Company assignment updated.');
        setIsAdding(false);
        setCompanyId('');
        setRemarks('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStatusToggle = async (row: CompanyAccessRow, nextStatus: 'ACTIVE' | 'REVOKED') => {
    setBusy(true);
    try {
      const res = await upsertCompanyUserAssignmentAction({
        companyId: row.companyId,
        userId,
        companyRole: row.companyRole as any,
        accessLevel: row.accessLevel as any,
        status: nextStatus,
        remarks: nextStatus === 'REVOKED' ? 'Access revoked via User Management' : 'Access restored via User Management',
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to update assignment status.');
      } else {
        toast.success(`Company access ${nextStatus === 'ACTIVE' ? 'restored' : 'revoked'} for ${row.company.code}.`);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="erp-card" data-testid="user-company-access-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1rem' }}>Contractor Company Assignments</h3>
          <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#94a3b8' }}>
            Controls which contractor companies this user may access. Revoking company membership immediately blocks projects under that company.
          </p>
        </div>
        {!isAdding && (
          <button
            type="button"
            className="erp-btn erp-btn-primary erp-btn-sm"
            data-testid="btn-assign-company"
            onClick={() => setIsAdding(true)}
          >
            + Assign to Company
          </button>
        )}
      </div>

      {isAdding && (
        <form onSubmit={handleSave} className="erp-form-section" style={{ marginBottom: '18px' }}>
          <div className="erp-form-grid-2">
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="cua-company">Contractor Company *</label>
              <select
                id="cua-company"
                className="erp-select"
                required
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                disabled={busy}
              >
                <option value="">-- Select Contractor Company --</option>
                {availableCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="cua-role">Company Role *</label>
              <select
                id="cua-role"
                className="erp-select"
                value={companyRole}
                onChange={(e) => setCompanyRole(e.target.value as any)}
                disabled={busy}
              >
                <option value="COMPANY_ADMIN">Company Administrator</option>
                <option value="COMPANY_DIRECTOR">Company Project Director</option>
                <option value="COMPANY_MANAGER">Company Project Manager</option>
                <option value="COMPANY_STAFF">Company Operational / Finance Staff</option>
                <option value="COMPANY_VIEWER">Company Viewer / Client</option>
              </select>
            </div>

            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="cua-level">Access Level</label>
              <select
                id="cua-level"
                className="erp-select"
                value={accessLevel}
                onChange={(e) => setAccessLevel(e.target.value as any)}
                disabled={busy}
              >
                <option value="FULL">Full Company Access</option>
                <option value="STANDARD">Standard Access</option>
                <option value="LIMITED">Limited Access</option>
                <option value="VIEW_ONLY">View Only</option>
              </select>
            </div>

            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="cua-remarks">Remarks</label>
              <input
                id="cua-remarks"
                className="erp-input"
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Authorization note or effective date"
                disabled={busy}
              />
            </div>
          </div>

          <div className="erp-form-actions">
            <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={() => setIsAdding(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={busy}>
              {busy ? 'Saving…' : 'Save Company Assignment'}
            </button>
          </div>
        </form>
      )}

      {assignments.length === 0 ? (
        <p className="erp-empty-inline">No explicit company assignments recorded for this user yet.</p>
      ) : (
        <div className="erp-table-wrap">
          <div className="erp-table-scroll">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Contractor Company</th>
                  <th>Company Role</th>
                  <th>Access Level</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((row) => {
                  const isActive = String(row.status || '').toUpperCase() === 'ACTIVE';
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong style={{ color: '#f8fafc' }}>{row.company.legalName}</strong>
                        <span style={{ marginLeft: '6px', fontSize: '0.74rem', color: '#38bdf8' }}>({row.company.code})</span>
                      </td>
                      <td>{row.companyRole.replace(/_/g, ' ')}</td>
                      <td>{row.accessLevel.replace(/_/g, ' ')}</td>
                      <td>
                        <ErpStatusBadge label={row.status} tone={isActive ? 'success' : 'danger'} size="xs" />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {isActive ? (
                          <button
                            type="button"
                            className="erp-btn erp-btn-danger erp-btn-sm"
                            disabled={busy}
                            onClick={() => handleStatusToggle(row, 'REVOKED')}
                          >
                            Revoke
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="erp-btn erp-btn-secondary erp-btn-sm"
                            disabled={busy}
                            onClick={() => handleStatusToggle(row, 'ACTIVE')}
                          >
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
