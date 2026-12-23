'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X, ChevronLeft, ChevronRight, CheckCircle2, UserPlus } from 'lucide-react';
import { createUser } from '@/app/actions/user';
import { ErpPermissionMatrix, formatRoleLabel, type MatrixPermissionRow } from '@/components/erp';

type Stage = 1 | 2 | 3 | 4;

const COMPANY_WIDE_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS', 'PROJECT_DIRECTOR', 'DIRECTORS', 'ADMINISTRATOR', 'ADMIN']);

export default function AddUserWizardModal({
  onClose,
  roles,
  rbacRoles = [],
  permissions = [],
  projects = [],
  existingEmails = [],
}: {
  onClose: () => void;
  roles: string[];
  rbacRoles?: any[];
  permissions?: any[];
  projects?: Array<{ id: string; name: string; contractNumber?: string | null }>;
  existingEmails?: string[];
}) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(roles[0] || 'PROJECT_ENGINEER');
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  const normalizedExisting = useMemo(
    () => new Set(existingEmails.map((e) => String(e || '').trim().toLowerCase())),
    [existingEmails]
  );

  const selectedRbacRole = useMemo(
    () => rbacRoles.find((r) => r.roleCode === role || r.roleName === role) || null,
    [rbacRoles, role]
  );

  const rolePermRows: MatrixPermissionRow[] = useMemo(() => {
    if (!selectedRbacRole) return [];
    return permissions
      .filter((p) => p.roleId === selectedRbacRole.id)
      .map((p) => ({
        moduleName: p.moduleName || p.module?.moduleName || 'UNKNOWN',
        canView: Boolean(p.canView),
        canCreate: Boolean(p.canCreate),
        canEdit: Boolean(p.canEdit),
        canDelete: Boolean(p.canDelete),
        canSubmit: Boolean(p.canSubmit),
        canApprove: Boolean(p.canApprove),
        canReject: Boolean(p.canReject),
        canPost: Boolean(p.canPost),
        canExport: Boolean(p.canExport),
      }));
  }, [selectedRbacRole, permissions]);

  const validateStage1 = () => {
    if (!name.trim()) return 'Full name is required.';
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return 'A valid email address is required.';
    }
    if (normalizedExisting.has(cleanEmail)) {
      return 'An account with this email address already exists.';
    }
    return '';
  };

  const handleNext = () => {
    setError('');
    if (stage === 1) {
      const msg = validateStage1();
      if (msg) {
        setError(msg);
        return;
      }
    }
    if (stage === 2 && !role) {
      setError('Please select an authorized role.');
      return;
    }
    setStage((s) => Math.min(4, s + 1) as Stage);
  };

  const toggleProject = (pid: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const s1 = validateStage1();
    if (s1) {
      setError(s1);
      setStage(1);
      return;
    }
    if (!password || password.length < 12) {
      setError('Provide a unique initial password (minimum 12 characters). Shared default passwords are not permitted.');
      return;
    }

    setLoading(true);
    try {
      const res = await createUser({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        role,
      });
      if (!res?.success) {
        setError(res?.error || 'Failed to create user.');
        setLoading(false);
        return;
      }
      router.refresh();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unexpected error creating user.');
      setLoading(false);
    }
  };

  const isCompanyWide = COMPANY_WIDE_ROLES.has(String(role || '').toUpperCase());

  return (
    <div className="erp-drawer-backdrop" role="dialog" aria-modal="true" aria-label="Add User Wizard" data-testid="add-user-wizard-modal" style={{ justifyContent: 'center', alignItems: 'center', padding: '16px' }}>
      <div
        style={{
          width: 'min(780px, 96vw)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-secondary)',
          border: '1px solid var(--glass-border-highlight)',
          borderRadius: '12px',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0,0,0,0.65)',
        }}
      >
        <div className="erp-drawer-header">
          <div>
            <h2 className="erp-drawer-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <UserPlus size={18} color="#22d3ee" /> Add New System User
            </h2>
            <p className="erp-drawer-subtitle">4-stage guided provisioning. Zero shared default passwords; passwords are never displayed after saving.</p>
          </div>
          <button type="button" onClick={onClose} className="erp-btn erp-btn-ghost erp-btn-xs" aria-label="Close wizard">
            <X size={16} />
          </button>
        </div>

        {/* Stage Indicator */}
        <div style={{ display: 'flex', gap: '6px', padding: '10px 20px', borderBottom: '1px solid var(--glass-border)', overflowX: 'auto' }}>
          {[
            { n: 1, label: '1. Personal Info' },
            { n: 2, label: '2. Role & Permissions' },
            { n: 3, label: '3. Project Scope' },
            { n: 4, label: '4. Review & Activate' },
          ].map((s) => (
            <button
              key={s.n}
              type="button"
              onClick={() => { if (s.n <= stage) setStage(s.n as Stage); }}
              className={`erp-tab ${stage === s.n ? 'active' : ''}`}
              style={{ fontSize: '0.78rem', padding: '6px 10px' }}
            >
              {s.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="erp-drawer-body">
            {error && <div className="erp-alert erp-alert-error" data-testid="add-user-wizard-error">{error}</div>}

            {stage === 1 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }} data-testid="add-user-stage-1">
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  FULL NAME *
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Maria Santos" data-testid="wizard-input-name" />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  EMAIL ADDRESS *
                  <input type="text" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="maria.santos@company.local" data-testid="wizard-input-email" />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  DEPARTMENT (OPTIONAL)
                  <input type="text" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="e.g. Project Operations, Finance" />
                </label>
              </div>
            )}

            {stage === 2 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="add-user-stage-2">
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  AUTHORIZED SYSTEM ROLE *
                  <select value={role} onChange={(e) => setRole(e.target.value)} data-testid="wizard-select-role">
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {formatRoleLabel(r)} ({r})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
                  <div>
                    <strong>{formatRoleLabel(role)}</strong> ({isCompanyWide ? 'Eligible for company-wide access where granted' : 'Requires explicit project assignments'}). Internal key: <code>{role}</code>.
                    {selectedRbacRole?.description ? ` — ${selectedRbacRole.description}` : ''}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1' }}>
                  Effective Permissions Preview ({rolePermRows.length} module records)
                </div>
                <ErpPermissionMatrix rows={rolePermRows} compact emptyMessage="No explicit RolePermission rows configured for this role yet." />
              </div>
            )}

            {stage === 3 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="add-user-stage-3">
                <p className="erp-empty-inline">
                  {isCompanyWide
                    ? 'This administrative/executive role can access authorized company projects. Optionally pre-select specific projects to assign explicitly after creation.'
                    : 'Select one or more authorized projects for this account. After creation, finalize assignments in Project Access tab.'}
                </p>
                <div style={{ display: 'grid', gap: '8px' }}>
                  {projects.map((p) => {
                    const checked = selectedProjectIds.includes(p.id);
                    return (
                      <label key={p.id} className="erp-action-item" style={{ cursor: 'pointer', borderColor: checked ? 'rgba(0,240,255,0.45)' : undefined }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <input type="checkbox" checked={checked} onChange={() => toggleProject(p.id)} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{p.name}</div>
                            {p.contractNumber && <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{p.contractNumber}</div>}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {stage === 4 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }} data-testid="add-user-stage-4">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#34d399', fontWeight: 700, fontSize: '0.9rem' }}>
                  <CheckCircle2 size={17} /> Review Account Summary &amp; Set Initial Credential
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '0.84rem', padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid var(--glass-border)' }}>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Name:</span> <strong>{name}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Email:</span> <strong>{email}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Role:</span> <strong>{formatRoleLabel(role)}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Scope:</span> <strong>{isCompanyWide ? 'Company-Wide Eligible' : `${selectedProjectIds.length} Project(s) Selected`}</strong></div>
                </div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  UNIQUE INITIAL PASSWORD (MIN 12 CHARS, USER MUST CHANGE ON LOGIN) *
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter unique temporary password…" autoComplete="new-password" />
                </label>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 20px', borderTop: '1px solid var(--glass-border)', background: 'rgba(0,0,0,0.2)' }}>
            <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={stage === 1 ? onClose : () => setStage((s) => Math.max(1, s - 1) as Stage)}>
              {stage === 1 ? 'Cancel' : <><ChevronLeft size={14} /> Back</>}
            </button>
            {stage < 4 ? (
              <button type="button" className="erp-btn erp-btn-primary erp-btn-sm" onClick={handleNext} data-testid="wizard-btn-next">
                Next <ChevronRight size={14} />
              </button>
            ) : (
              <button type="submit" disabled={loading} className="erp-btn erp-btn-primary erp-btn-sm">
                {loading ? 'Creating User…' : 'Create User Account'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
