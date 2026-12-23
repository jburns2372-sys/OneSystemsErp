'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { updateSubcontractor, deleteSubcontractor } from '@/app/actions/subcontractingActions';
import { ErpStatusBadge } from '@/components/erp';

export default function SubcontractorListClient({ initialData }: { initialData: any[] }) {
  const [subcontractors, setSubcontractors] = useState(initialData);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const handleUpdateStatus = async (id: string, newStatus: string) => {
    setLoadingId(id);
    await updateSubcontractor(id, { accreditation: newStatus });
    setSubcontractors((prev) => prev.map((s) => (s.id === id ? { ...s, accreditation: newStatus } : s)));
    setLoadingId(null);
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this subcontractor?')) return;
    setLoadingId(id);
    const res = await deleteSubcontractor(id);
    if (res.success) {
      setSubcontractors((prev) => prev.filter((s) => s.id !== id));
    } else {
      alert('Failed to delete subcontractor');
    }
    setLoadingId(null);
  };

  return (
    <div className="erp-table-wrap" data-testid="subcontractors-master-table-wrap">
      <div className="erp-table-scroll">
        <table className="erp-table" data-testid="subcontractors-master-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Trade Category</th>
              <th>Contact</th>
              <th>Accreditation</th>
              <th>Compliance Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {subcontractors.length === 0 ? (
              <tr>
                <td colSpan={6} className="erp-table-empty">
                  No accredited subcontractors found in the active scope.
                </td>
              </tr>
            ) : (
              subcontractors.map((sub: any) => (
                <tr key={sub.id}>
                  <td>
                    <strong style={{ color: '#f8fafc' }}>{sub.name}</strong>
                    {sub.businessName && (
                      <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '2px' }}>{sub.businessName}</div>
                    )}
                  </td>
                  <td>{sub.tradeCategory || 'General Trade'}</td>
                  <td>
                    <div>{sub.contactPerson || '—'}</div>
                    {sub.contactNumber && (
                      <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{sub.contactNumber}</div>
                    )}
                  </td>
                  <td>
                    <select
                      value={sub.accreditation}
                      disabled={loadingId === sub.id}
                      onChange={(e) => handleUpdateStatus(sub.id, e.target.value)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--glass-border)',
                        cursor: loadingId === sub.id ? 'wait' : 'pointer',
                        backgroundColor:
                          sub.accreditation === 'APPROVED'
                            ? 'rgba(16, 185, 129, 0.16)'
                            : sub.accreditation === 'PENDING'
                              ? 'rgba(245, 158, 11, 0.16)'
                              : 'rgba(239, 68, 68, 0.16)',
                        color:
                          sub.accreditation === 'APPROVED'
                            ? '#6ee7b7'
                            : sub.accreditation === 'PENDING'
                              ? '#fde68a'
                              : '#fca5a5',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                      }}
                    >
                      <option value="PENDING">Pending</option>
                      <option value="APPROVED">Approved</option>
                      <option value="SUSPENDED">Suspended</option>
                      <option value="BLACKLISTED">Blacklisted</option>
                    </select>
                  </td>
                  <td>
                    <ErpStatusBadge
                      label={sub.blacklistStatus || 'CLEAR'}
                      tone={sub.blacklistStatus === 'CLEAR' ? 'success' : 'danger'}
                      size="xs"
                    />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: '6px', justifyContent: 'flex-end' }}>
                      <Link href={`/subcontracting/subcontractors/${sub.id}/edit`} className="erp-btn erp-btn-secondary erp-btn-xs">
                        Edit / View
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(sub.id)}
                        disabled={loadingId === sub.id}
                        className="erp-btn erp-btn-danger erp-btn-xs"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
