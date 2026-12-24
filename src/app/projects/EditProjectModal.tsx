'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { updateProjectProfile } from '@/app/actions/project-intake';

export interface EditableProjectRecord {
  id: string;
  name: string;
  client?: string | null;
  location?: string | null;
  contractNumber?: string | null;
  projectCategory?: string | null;
  description?: string | null;
  managerId?: string | null;
  companyId?: string | null;
}

export default function EditProjectModal({
  project,
  companies,
  managers,
  canAssignManager,
  isGlobalSuperAdmin,
  onClose,
}: {
  project: EditableProjectRecord;
  companies: Array<{ id: string; code: string; legalName: string; status: string }>;
  managers: Array<{ id: string; name: string; role: string }>;
  canAssignManager: boolean;
  isGlobalSuperAdmin: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(project.name || '');
  const [client, setClient] = useState(project.client || '');
  const [location, setLocation] = useState(project.location || '');
  const [contractNumber, setContractNumber] = useState(project.contractNumber || '');
  const [sector, setSector] = useState(project.projectCategory || 'CORPORATE');
  const [description, setDescription] = useState(project.description || '');
  const [managerId, setManagerId] = useState(project.managerId || '');
  const [companyId, setCompanyId] = useState(project.companyId || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await updateProjectProfile({
        projectId: project.id,
        name,
        client,
        location,
        contractNumber,
        sector,
        description,
        managerId: canAssignManager ? managerId || null : undefined,
        companyId: isGlobalSuperAdmin && companyId ? companyId : undefined,
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to update project.');
        return;
      }
      toast.success(`Updated project "${name}".`);
      onClose();
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Project Profile"
      data-testid="edit-project-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(2, 6, 23, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="erp-card"
        style={{
          width: '100%',
          maxWidth: '640px',
          maxHeight: '90vh',
          overflowY: 'auto',
          display: 'grid',
          gap: '14px',
          background: '#0b1222',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.08rem' }}>Edit Project Profile</h2>
            <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
              Updates are audited and preserve BOQ baselines, documents, and financial ledgers.
            </div>
          </div>
          <button type="button" className="erp-btn erp-btn-ghost erp-btn-xs" onClick={onClose} disabled={saving}>
            Close
          </button>
        </div>

        <div className="erp-form-grid-2">
          <div className="erp-form-field" style={{ gridColumn: '1 / -1' }}>
            <label className="erp-form-label" htmlFor="edit-proj-name">Project Name *</label>
            <input id="edit-proj-name" className="erp-input" required minLength={3} maxLength={180} value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-company">Contractor Company</label>
            <select
              id="edit-proj-company"
              className="erp-select"
              value={companyId}
              disabled={!isGlobalSuperAdmin || saving}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.legalName} ({c.code})</option>
              ))}
            </select>
            {!isGlobalSuperAdmin && (
              <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                Company ownership transfer requires Super Administrator authorization.
              </span>
            )}
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-sector">Sector</label>
            <select id="edit-proj-sector" className="erp-select" value={sector} onChange={(e) => setSector(e.target.value)}>
              <option value="GOVERNMENT">Government / Agency</option>
              <option value="CORPORATE">Corporate</option>
              <option value="PRIVATE">Private</option>
            </select>
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-client">Client / Owner</label>
            <input id="edit-proj-client" className="erp-input" value={client} onChange={(e) => setClient(e.target.value)} />
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-ref">Contract Reference</label>
            <input id="edit-proj-ref" className="erp-input" value={contractNumber} onChange={(e) => setContractNumber(e.target.value)} />
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-loc">Location</label>
            <input id="edit-proj-loc" className="erp-input" value={location} onChange={(e) => setLocation(e.target.value)} />
          </div>

          <div className="erp-form-field">
            <label className="erp-form-label" htmlFor="edit-proj-mgr">Project Manager</label>
            <select
              id="edit-proj-mgr"
              className="erp-select"
              value={managerId}
              disabled={!canAssignManager || saving}
              onChange={(e) => setManagerId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
              ))}
            </select>
          </div>

          <div className="erp-form-field" style={{ gridColumn: '1 / -1' }}>
            <label className="erp-form-label" htmlFor="edit-proj-desc">Description / Notes</label>
            <textarea id="edit-proj-desc" className="erp-textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>

        <div className="erp-form-actions">
          <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" data-testid="btn-save-project-edit" disabled={saving}>
            {saving ? 'Saving…' : 'Save Project Profile'}
          </button>
        </div>
      </form>
    </div>
  );
}
