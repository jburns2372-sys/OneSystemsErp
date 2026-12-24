'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  createCompanyAction,
  createCompanyBankAccountAction,
  setCompanyStatusAction,
  toggleCompanyBankAccountAction,
  updateCompanyAction,
  upsertCompanyUserAssignmentAction,
} from '@/app/actions/companyActions';
import { ErpKpiStrip, ErpStatusBadge, formatPhp } from '@/components/erp';

export interface CompanyWorkspaceRecord {
  id: string;
  code: string;
  legalName: string;
  tradeName: string | null;
  logoUrl: string | null;
  secRegistrationNumber: string | null;
  tin: string | null;
  taxRegistrationType: string;
  registeredAddress: string | null;
  businessAddress: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  authorizedRepresentativesJson: Array<{ name: string; title: string; email?: string }>;
  fiscalYearStartMonth: number;
  defaultCurrency: string;
  taxConfigJson: Record<string, any>;
  documentNumberingConfigJson: Record<string, any>;
  approvalPoliciesJson: Record<string, any>;
  status: string;
  isDefault: boolean;
  projects: Array<{ id: string; name: string; contractNumber: string | null; status: string; contractAmount: number }>;
  userAssignments: Array<{
    id: string;
    userId: string;
    companyRole: string;
    accessLevel: string;
    status: string;
    user: { id: string; name: string | null; email: string | null; role: string };
  }>;
  bankAccounts: Array<{
    id: string;
    bankName: string;
    branchName: string | null;
    accountName: string;
    accountNumberMasked: string;
    accountType: string;
    currency: string;
    isPrimary: boolean;
    isActive: boolean;
  }>;
}

export interface AssignableUserOption {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export default function CompanyManagementSection({
  companies,
  assignableUsers,
  isGlobalSuperAdmin,
  canViewBankAccounts,
}: {
  companies: CompanyWorkspaceRecord[];
  assignableUsers: AssignableUserOption[];
  isGlobalSuperAdmin: boolean;
  canViewBankAccounts: boolean;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string>(companies[0]?.id || '');
  const [detailTab, setDetailTab] = useState<'PROFILE' | 'PROJECTS' | 'ADMINS' | 'BANKS'>('PROFILE');
  const [showRegister, setShowRegister] = useState(false);
  const [busy, setBusy] = useState(false);

  // Register Company form state
  const [regForm, setRegForm] = useState({
    code: '',
    legalName: '',
    tradeName: '',
    secRegistrationNumber: '',
    tin: '',
    taxRegistrationType: 'VAT',
    registeredAddress: '',
    businessAddress: '',
    contactEmail: '',
    contactPhone: '',
    logoUrl: '',
    fiscalYearStartMonth: 1,
    defaultCurrency: 'PHP',
    repName: '',
    repTitle: '',
    vatRatePct: 12,
    ewtRatePct: 2,
    retentionRatePct: 10,
    poDirectorThreshold: 100000,
  });

  // Edit Company form state
  const selected = useMemo(
    () => companies.find((c) => c.id === selectedId) || companies[0] || null,
    [companies, selectedId]
  );

  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<any>({});

  // Assign Company Admin / Staff form
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRole, setAssignRole] = useState<
    'COMPANY_ADMIN' | 'COMPANY_DIRECTOR' | 'COMPANY_MANAGER' | 'COMPANY_STAFF' | 'COMPANY_VIEWER'
  >('COMPANY_ADMIN');

  // Add Bank Account form
  const [bankForm, setBankForm] = useState({
    bankName: '',
    branchName: '',
    accountName: '',
    accountNumber: '',
    accountType: 'CHECKING' as 'CHECKING' | 'SAVINGS' | 'PAYROLL' | 'ESCROW',
    currency: 'PHP',
    isPrimary: false,
  });

  const activeCount = companies.filter((c) => c.status === 'ACTIVE').length;
  const totalProjects = companies.reduce((s, c) => s + c.projects.length, 0);
  const totalBanks = companies.reduce((s, c) => s + c.bankAccounts.filter((b) => b.isActive).length, 0);

  const startEdit = (c: CompanyWorkspaceRecord) => {
    const reps = Array.isArray(c.authorizedRepresentativesJson) ? c.authorizedRepresentativesJson : [];
    setEditingCompanyId(c.id);
    setEditForm({
      legalName: c.legalName,
      tradeName: c.tradeName || '',
      logoUrl: c.logoUrl || '',
      secRegistrationNumber: c.secRegistrationNumber || '',
      tin: c.tin || '',
      taxRegistrationType: c.taxRegistrationType || 'VAT',
      registeredAddress: c.registeredAddress || '',
      businessAddress: c.businessAddress || '',
      contactEmail: c.contactEmail || '',
      contactPhone: c.contactPhone || '',
      fiscalYearStartMonth: c.fiscalYearStartMonth || 1,
      defaultCurrency: c.defaultCurrency || 'PHP',
      repName: reps[0]?.name || '',
      repTitle: reps[0]?.title || '',
      vatRatePct: Number(c.taxConfigJson?.vatRatePct ?? 12),
      ewtRatePct: Number(c.taxConfigJson?.ewtRatePct ?? 2),
      retentionRatePct: Number(c.taxConfigJson?.retentionRatePct ?? 10),
      mrPrefix: c.documentNumberingConfigJson?.mrPrefix || `${c.code}-MR`,
      poPrefix: c.documentNumberingConfigJson?.poPrefix || `${c.code}-PO`,
      billingPrefix: c.documentNumberingConfigJson?.billingPrefix || `${c.code}-PB`,
      voPrefix: c.documentNumberingConfigJson?.voPrefix || `${c.code}-VO`,
      poDirectorApprovalThreshold: Number(c.approvalPoliciesJson?.poDirectorApprovalThreshold ?? 100000),
      requireDualControl: Boolean(c.approvalPoliciesJson?.requireDualControl ?? true),
    });
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await createCompanyAction({
        code: regForm.code,
        legalName: regForm.legalName,
        tradeName: regForm.tradeName || null,
        logoUrl: regForm.logoUrl || null,
        secRegistrationNumber: regForm.secRegistrationNumber || null,
        tin: regForm.tin || null,
        taxRegistrationType: regForm.taxRegistrationType,
        registeredAddress: regForm.registeredAddress || null,
        businessAddress: regForm.businessAddress || null,
        contactEmail: regForm.contactEmail || null,
        contactPhone: regForm.contactPhone || null,
        fiscalYearStartMonth: Number(regForm.fiscalYearStartMonth),
        defaultCurrency: regForm.defaultCurrency,
        authorizedRepresentatives: regForm.repName.trim()
          ? [{ name: regForm.repName.trim(), title: regForm.repTitle.trim() || 'Authorized Representative' }]
          : [],
        taxConfig: {
          vatRatePct: Number(regForm.vatRatePct),
          ewtRatePct: Number(regForm.ewtRatePct),
          retentionRatePct: Number(regForm.retentionRatePct),
          taxMode: regForm.taxRegistrationType === 'NON_VAT' ? 'NON_VAT' : 'VAT_INCLUSIVE',
        },
        approvalPolicies: {
          requireDualControl: true,
          poDirectorApprovalThreshold: Number(regForm.poDirectorThreshold),
          requireCanvassAttachment: true,
        },
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to register company.');
        return;
      }
      toast.success(`Registered contractor company "${res.company?.legalName}" (${res.company?.code}).`);
      setShowRegister(false);
      setRegForm({
        code: '', legalName: '', tradeName: '', secRegistrationNumber: '', tin: '',
        taxRegistrationType: 'VAT', registeredAddress: '', businessAddress: '',
        contactEmail: '', contactPhone: '', logoUrl: '', fiscalYearStartMonth: 1,
        defaultCurrency: 'PHP', repName: '', repTitle: '', vatRatePct: 12,
        ewtRatePct: 2, retentionRatePct: 10, poDirectorThreshold: 100000,
      });
      if (res.company?.id) setSelectedId(res.company.id);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompanyId) return;
    setBusy(true);
    try {
      const res = await updateCompanyAction(editingCompanyId, {
        legalName: editForm.legalName,
        tradeName: editForm.tradeName || null,
        logoUrl: editForm.logoUrl || null,
        secRegistrationNumber: editForm.secRegistrationNumber || null,
        tin: editForm.tin || null,
        taxRegistrationType: editForm.taxRegistrationType,
        registeredAddress: editForm.registeredAddress || null,
        businessAddress: editForm.businessAddress || null,
        contactEmail: editForm.contactEmail || null,
        contactPhone: editForm.contactPhone || null,
        fiscalYearStartMonth: Number(editForm.fiscalYearStartMonth),
        defaultCurrency: editForm.defaultCurrency,
        authorizedRepresentatives: editForm.repName?.trim()
          ? [{ name: editForm.repName.trim(), title: editForm.repTitle?.trim() || 'Authorized Representative' }]
          : [],
        taxConfig: {
          vatRatePct: Number(editForm.vatRatePct),
          ewtRatePct: Number(editForm.ewtRatePct),
          retentionRatePct: Number(editForm.retentionRatePct),
          taxMode: editForm.taxRegistrationType === 'NON_VAT' ? 'NON_VAT' : 'VAT_INCLUSIVE',
        },
        documentNumberingConfig: {
          mrPrefix: editForm.mrPrefix,
          poPrefix: editForm.poPrefix,
          billingPrefix: editForm.billingPrefix,
          voPrefix: editForm.voPrefix,
        },
        approvalPolicies: {
          requireDualControl: Boolean(editForm.requireDualControl),
          poDirectorApprovalThreshold: Number(editForm.poDirectorApprovalThreshold),
          requireCanvassAttachment: true,
        },
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to save company profile.');
        return;
      }
      toast.success('Company profile & business policies updated.');
      setEditingCompanyId(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (c: CompanyWorkspaceRecord, nextStatus: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED') => {
    const verb = nextStatus === 'ACTIVE' ? 'activate' : nextStatus === 'INACTIVE' ? 'deactivate (preserving all historical records)' : 'archive';
    if (!confirm(`Confirm: ${verb} "${c.legalName}"? Historical records are strictly preserved.`)) return;
    setBusy(true);
    try {
      const res = await setCompanyStatusAction(c.id, nextStatus, `Changed via Settings Company Management`);
      if (!res.success) {
        toast.error(res.error || 'Status update failed.');
      } else {
        toast.success(`Company "${c.code}" is now ${nextStatus}.`);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAssignCompanyUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !assignUserId) return;
    setBusy(true);
    try {
      const res = await upsertCompanyUserAssignmentAction({
        companyId: selected.id,
        userId: assignUserId,
        companyRole: assignRole,
        status: 'ACTIVE',
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to assign user.');
      } else {
        toast.success('Company user assignment saved.');
        setAssignUserId('');
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const res = await createCompanyBankAccountAction({
        companyId: selected.id,
        ...bankForm,
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to add bank account.');
      } else {
        toast.success(`Added masked bank account for ${selected.code}.`);
        setBankForm({ bankName: '', branchName: '', accountName: '', accountNumber: '', accountType: 'CHECKING', currency: selected.defaultCurrency || 'PHP', isPrimary: false });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '16px' }} data-testid="settings-company-management">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.12rem' }}>Registered Contractor Companies</h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#94a3b8' }}>
            Independent legal entities operating within OneSystemsERP. Each company maintains separate projects, financials, bank accounts, tax rules, and numbering.
          </p>
        </div>
        {isGlobalSuperAdmin && (
          <button
            type="button"
            className="erp-btn erp-btn-primary erp-btn-sm"
            data-testid="btn-register-company"
            onClick={() => setShowRegister((v) => !v)}
          >
            {showRegister ? 'Close Registration Form' : '+ Register Contractor Company'}
          </button>
        )}
      </div>

      <ErpKpiStrip
        items={[
          { label: 'Registered Companies', value: String(companies.length), sublabel: `${activeCount} active legal entities`, accent: 'cyan' },
          { label: 'Owned Projects', value: String(totalProjects), sublabel: 'Explicitly attributed to contractor companies', accent: 'blue' },
          { label: 'Restricted Bank Accounts', value: canViewBankAccounts ? String(totalBanks) : 'Restricted', sublabel: 'Finance & Company Admin RLS enforced', accent: 'green' },
        ]}
      />

      {/* Register Company Form */}
      {showRegister && isGlobalSuperAdmin && (
        <form onSubmit={handleRegister} className="erp-card" data-testid="register-company-form" style={{ display: 'grid', gap: '14px' }}>
          <h3 style={{ margin: 0, color: '#22d3ee', fontSize: '0.96rem' }}>Register New Contractor Company</h3>
          <div className="erp-form-grid-2">
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-code">Company Code *</label>
              <input id="reg-code" className="erp-input" required placeholder="e.g., APEXBUILD" value={regForm.code} onChange={(e) => setRegForm({ ...regForm, code: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-legal">Registered Legal Name *</label>
              <input id="reg-legal" className="erp-input" required placeholder="e.g., Apex Builders Corporation" value={regForm.legalName} onChange={(e) => setRegForm({ ...regForm, legalName: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-trade">Trade / Brand Name</label>
              <input id="reg-trade" className="erp-input" value={regForm.tradeName} onChange={(e) => setRegForm({ ...regForm, tradeName: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-sec">SEC Registration Number</label>
              <input id="reg-sec" className="erp-input" placeholder="e.g., CS2026-000123" value={regForm.secRegistrationNumber} onChange={(e) => setRegForm({ ...regForm, secRegistrationNumber: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-tin">TIN</label>
              <input id="reg-tin" className="erp-input" placeholder="000-000-000-000" value={regForm.tin} onChange={(e) => setRegForm({ ...regForm, tin: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-tax-type">Tax Registration</label>
              <select id="reg-tax-type" className="erp-select" value={regForm.taxRegistrationType} onChange={(e) => setRegForm({ ...regForm, taxRegistrationType: e.target.value })}>
                <option value="VAT">VAT Registered (12%)</option>
                <option value="NON_VAT">Non-VAT</option>
                <option value="ZERO_RATED">Zero-Rated</option>
              </select>
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-addr">Registered Address</label>
              <input id="reg-addr" className="erp-input" value={regForm.registeredAddress} onChange={(e) => setRegForm({ ...regForm, registeredAddress: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-baddr">Business Address</label>
              <input id="reg-baddr" className="erp-input" value={regForm.businessAddress} onChange={(e) => setRegForm({ ...regForm, businessAddress: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-email">Contact Email</label>
              <input id="reg-email" type="email" className="erp-input" value={regForm.contactEmail} onChange={(e) => setRegForm({ ...regForm, contactEmail: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-phone">Contact Phone</label>
              <input id="reg-phone" className="erp-input" value={regForm.contactPhone} onChange={(e) => setRegForm({ ...regForm, contactPhone: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-fy">Fiscal Year Start Month</label>
              <select id="reg-fy" className="erp-select" value={regForm.fiscalYearStartMonth} onChange={(e) => setRegForm({ ...regForm, fiscalYearStartMonth: Number(e.target.value) })}>
                {MONTHS.map((m, idx) => <option key={m} value={idx + 1}>{m}</option>)}
              </select>
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-curr">Default Currency</label>
              <select id="reg-curr" className="erp-select" value={regForm.defaultCurrency} onChange={(e) => setRegForm({ ...regForm, defaultCurrency: e.target.value })}>
                <option value="PHP">PHP (Philippine Peso)</option>
                <option value="USD">USD (US Dollar)</option>
              </select>
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-rep">Authorized Representative</label>
              <input id="reg-rep" className="erp-input" placeholder="Full Name" value={regForm.repName} onChange={(e) => setRegForm({ ...regForm, repName: e.target.value })} />
            </div>
            <div className="erp-form-field">
              <label className="erp-form-label" htmlFor="reg-rep-title">Representative Title</label>
              <input id="reg-rep-title" className="erp-input" placeholder="President / Managing Director" value={regForm.repTitle} onChange={(e) => setRegForm({ ...regForm, repTitle: e.target.value })} />
            </div>
          </div>
          <div className="erp-form-actions">
            <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={() => setShowRegister(false)} disabled={busy}>Cancel</button>
            <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" data-testid="btn-submit-register-company" disabled={busy}>
              {busy ? 'Registering…' : 'Register Company'}
            </button>
          </div>
        </form>
      )}

      {/* Company Directory Table */}
      <div className="erp-table-wrap" data-testid="company-directory-table">
        <div className="erp-table-scroll">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Code</th>
                <th>TIN / SEC</th>
                <th>Fiscal / Currency</th>
                <th style={{ textAlign: 'center' }}>Projects</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => {
                const isSelected = selected?.id === c.id;
                return (
                  <tr
                    key={c.id}
                    data-testid={`company-row-${c.code}`}
                    style={isSelected ? { background: 'rgba(34, 211, 238, 0.08)' } : undefined}
                  >
                    <td>
                      <button
                        type="button"
                        className="erp-btn erp-btn-ghost erp-btn-xs"
                        style={{ padding: 0, fontWeight: 700, color: '#f8fafc', textAlign: 'left' }}
                        onClick={() => { setSelectedId(c.id); setEditingCompanyId(null); }}
                      >
                        {c.legalName}
                      </button>
                      {c.isDefault && <span style={{ marginLeft: '6px', fontSize: '0.68rem', color: '#38bdf8' }}>DEFAULT</span>}
                    </td>
                    <td><strong>{c.code}</strong></td>
                    <td style={{ fontSize: '0.78rem', color: '#cbd5e1' }}>
                      <div>TIN: {c.tin || 'Not set'}</div>
                      <div style={{ color: '#94a3b8' }}>SEC: {c.secRegistrationNumber || 'Not set'}</div>
                    </td>
                    <td style={{ fontSize: '0.78rem', color: '#cbd5e1' }}>
                      {MONTHS[(c.fiscalYearStartMonth || 1) - 1]} · {c.defaultCurrency}
                    </td>
                    <td style={{ textAlign: 'center', fontWeight: 700 }}>{c.projects.length}</td>
                    <td>
                      <ErpStatusBadge
                        label={c.status}
                        tone={c.status === 'ACTIVE' ? 'success' : c.status === 'INACTIVE' ? 'warning' : 'neutral'}
                        size="xs"
                      />
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="erp-btn erp-btn-secondary erp-btn-xs"
                          onClick={() => { setSelectedId(c.id); setEditingCompanyId(null); }}
                        >
                          Manage
                        </button>
                        <button
                          type="button"
                          className="erp-btn erp-btn-secondary erp-btn-xs"
                          onClick={() => { setSelectedId(c.id); setDetailTab('PROFILE'); startEdit(c); }}
                        >
                          Edit
                        </button>
                        {isGlobalSuperAdmin && c.status === 'ACTIVE' && (
                          <button
                            type="button"
                            className="erp-btn erp-btn-ghost erp-btn-xs"
                            disabled={busy}
                            onClick={() => handleStatusChange(c, 'INACTIVE')}
                          >
                            Deactivate
                          </button>
                        )}
                        {isGlobalSuperAdmin && c.status !== 'ACTIVE' && (
                          <button
                            type="button"
                            className="erp-btn erp-btn-primary erp-btn-xs"
                            disabled={busy}
                            onClick={() => handleStatusChange(c, 'ACTIVE')}
                          >
                            Activate
                          </button>
                        )}
                        {isGlobalSuperAdmin && c.status !== 'ARCHIVED' && c.projects.length === 0 && (
                          <button
                            type="button"
                            className="erp-btn erp-btn-danger erp-btn-xs"
                            disabled={busy}
                            onClick={() => handleStatusChange(c, 'ARCHIVED')}
                          >
                            Archive
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Company Detail Panel */}
      {selected && (
        <div className="erp-card" data-testid={`company-detail-${selected.code}`} style={{ display: 'grid', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>
                {selected.legalName} <span style={{ color: '#38bdf8', fontSize: '0.85rem' }}>({selected.code})</span>
              </h3>
              <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '2px' }}>
                {selected.registeredAddress || 'Address not set'} · {selected.contactEmail || 'No contact email'} · {selected.contactPhone || 'No contact phone'}
              </div>
            </div>
            <div className="erp-tabs" style={{ marginBottom: 0 }}>
              {(['PROFILE', 'PROJECTS', 'ADMINS', 'BANKS'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`erp-tab ${detailTab === t ? 'active' : ''}`}
                  onClick={() => setDetailTab(t)}
                >
                  {t === 'PROFILE' ? 'Profile & Policies' : t === 'PROJECTS' ? `Projects (${selected.projects.length})` : t === 'ADMINS' ? `Company Users (${selected.userAssignments.length})` : `Bank Accounts (${selected.bankAccounts.length})`}
                </button>
              ))}
            </div>
          </div>

          {detailTab === 'PROFILE' && editingCompanyId === selected.id ? (
            <form onSubmit={handleSaveEdit} style={{ display: 'grid', gap: '12px' }}>
              <div className="erp-form-grid-2">
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-legal">Registered Legal Name *</label>
                  <input id="edit-legal" className="erp-input" required value={editForm.legalName} onChange={(e) => setEditForm({ ...editForm, legalName: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-trade">Trade Name</label>
                  <input id="edit-trade" className="erp-input" value={editForm.tradeName} onChange={(e) => setEditForm({ ...editForm, tradeName: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-sec">SEC Registration No.</label>
                  <input id="edit-sec" className="erp-input" value={editForm.secRegistrationNumber} onChange={(e) => setEditForm({ ...editForm, secRegistrationNumber: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-tin">TIN</label>
                  <input id="edit-tin" className="erp-input" value={editForm.tin} onChange={(e) => setEditForm({ ...editForm, tin: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-logo">Company Logo URL</label>
                  <input id="edit-logo" className="erp-input" placeholder="https://…" value={editForm.logoUrl} onChange={(e) => setEditForm({ ...editForm, logoUrl: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-tax-type">Tax Registration Type</label>
                  <select id="edit-tax-type" className="erp-select" value={editForm.taxRegistrationType} onChange={(e) => setEditForm({ ...editForm, taxRegistrationType: e.target.value })}>
                    <option value="VAT">VAT</option>
                    <option value="NON_VAT">Non-VAT</option>
                    <option value="ZERO_RATED">Zero-Rated</option>
                  </select>
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-raddr">Registered Address</label>
                  <input id="edit-raddr" className="erp-input" value={editForm.registeredAddress} onChange={(e) => setEditForm({ ...editForm, registeredAddress: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-baddr">Business Address</label>
                  <input id="edit-baddr" className="erp-input" value={editForm.businessAddress} onChange={(e) => setEditForm({ ...editForm, businessAddress: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-email">Contact Email</label>
                  <input id="edit-email" className="erp-input" value={editForm.contactEmail} onChange={(e) => setEditForm({ ...editForm, contactEmail: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-phone">Contact Phone</label>
                  <input id="edit-phone" className="erp-input" value={editForm.contactPhone} onChange={(e) => setEditForm({ ...editForm, contactPhone: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-mr-pre">MR Prefix</label>
                  <input id="edit-mr-pre" className="erp-input" value={editForm.mrPrefix} onChange={(e) => setEditForm({ ...editForm, mrPrefix: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-po-pre">PO Prefix</label>
                  <input id="edit-po-pre" className="erp-input" value={editForm.poPrefix} onChange={(e) => setEditForm({ ...editForm, poPrefix: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-pb-pre">Billing Prefix</label>
                  <input id="edit-pb-pre" className="erp-input" value={editForm.billingPrefix} onChange={(e) => setEditForm({ ...editForm, billingPrefix: e.target.value })} />
                </div>
                <div className="erp-form-field">
                  <label className="erp-form-label" htmlFor="edit-po-thr">PO Director Approval Threshold (PHP)</label>
                  <input id="edit-po-thr" type="number" className="erp-input" value={editForm.poDirectorApprovalThreshold} onChange={(e) => setEditForm({ ...editForm, poDirectorApprovalThreshold: Number(e.target.value) })} />
                </div>
              </div>
              <div className="erp-form-actions">
                <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={() => setEditingCompanyId(null)} disabled={busy}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
              </div>
            </form>
          ) : detailTab === 'PROFILE' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px' }}>
              <div className="erp-form-section">
                <div style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase' }}>Legal &amp; Tax Registration</div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>SEC Reg: <strong>{selected.secRegistrationNumber || 'Not specified'}</strong></div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>TIN: <strong>{selected.tin || 'Not specified'}</strong> ({selected.taxRegistrationType})</div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>VAT {selected.taxConfigJson?.vatRatePct ?? 12}% · EWT {selected.taxConfigJson?.ewtRatePct ?? 2}% · Retention {selected.taxConfigJson?.retentionRatePct ?? 10}%</div>
              </div>
              <div className="erp-form-section">
                <div style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase' }}>Fiscal Year &amp; Document Numbering</div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>Fiscal Year Start: <strong>{MONTHS[(selected.fiscalYearStartMonth || 1) - 1]}</strong> · Currency: <strong>{selected.defaultCurrency}</strong></div>
                <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                  MR: <code>{selected.documentNumberingConfigJson?.mrPrefix || `${selected.code}-MR`}</code> · PO: <code>{selected.documentNumberingConfigJson?.poPrefix || `${selected.code}-PO`}</code> · PB: <code>{selected.documentNumberingConfigJson?.billingPrefix || `${selected.code}-PB`}</code>
                </div>
              </div>
              <div className="erp-form-section">
                <div style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase' }}>Approval Policies</div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>Dual-Control Lifecycle: <strong>{selected.approvalPoliciesJson?.requireDualControl !== false ? 'Enforced' : 'Standard'}</strong></div>
                <div style={{ fontSize: '0.84rem', color: '#e2e8f0' }}>PO Director Threshold: <strong>{formatPhp(Number(selected.approvalPoliciesJson?.poDirectorApprovalThreshold ?? 100000))}</strong></div>
              </div>
            </div>
          ) : null}

          {detailTab === 'PROJECTS' && (
            <div className="erp-table-wrap">
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Project Name</th>
                      <th>Contract Ref</th>
                      <th style={{ textAlign: 'right' }}>Awarded Contract</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Workspace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.projects.length === 0 ? (
                      <tr><td colSpan={5} className="erp-table-empty">No projects assigned to {selected.legalName} yet.</td></tr>
                    ) : selected.projects.map((p) => (
                      <tr key={p.id}>
                        <td><strong style={{ color: '#f8fafc' }}>{p.name}</strong></td>
                        <td>{p.contractNumber || '—'}</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(p.contractAmount)}</td>
                        <td><ErpStatusBadge label={p.status} size="xs" /></td>
                        <td style={{ textAlign: 'right' }}>
                          <Link href={`/projects/${p.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">Open →</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {detailTab === 'ADMINS' && (
            <div style={{ display: 'grid', gap: '12px' }}>
              <form onSubmit={handleAssignCompanyUser} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div className="erp-form-field" style={{ flex: '1 1 240px' }}>
                  <label className="erp-form-label" htmlFor="cmp-assign-user">User</label>
                  <select id="cmp-assign-user" className="erp-select" value={assignUserId} onChange={(e) => setAssignUserId(e.target.value)} required>
                    <option value="">-- Select user --</option>
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.id}>{u.name || u.email} ({u.role})</option>
                    ))}
                  </select>
                </div>
                <div className="erp-form-field" style={{ flex: '0 1 210px' }}>
                  <label className="erp-form-label" htmlFor="cmp-assign-role">Company Role</label>
                  <select id="cmp-assign-role" className="erp-select" value={assignRole} onChange={(e) => setAssignRole(e.target.value as any)}>
                    <option value="COMPANY_ADMIN">Company Administrator</option>
                    <option value="COMPANY_DIRECTOR">Company Director</option>
                    <option value="COMPANY_MANAGER">Company Manager</option>
                    <option value="COMPANY_STAFF">Company Staff</option>
                    <option value="COMPANY_VIEWER">Company Viewer</option>
                  </select>
                </div>
                <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={busy}>
                  Assign to {selected.code}
                </button>
              </form>

              <div className="erp-table-wrap">
                <div className="erp-table-scroll">
                  <table className="erp-table">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>System Role</th>
                        <th>Company Role</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.userAssignments.length === 0 ? (
                        <tr><td colSpan={4} className="erp-table-empty">No explicit company user memberships assigned yet.</td></tr>
                      ) : selected.userAssignments.map((ua) => (
                        <tr key={ua.id}>
                          <td>
                            <strong style={{ color: '#f8fafc' }}>{ua.user.name || ua.user.email}</strong>
                            <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{ua.user.email}</div>
                          </td>
                          <td>{ua.user.role}</td>
                          <td>{ua.companyRole.replace(/_/g, ' ')}</td>
                          <td><ErpStatusBadge label={ua.status} tone={ua.status === 'ACTIVE' ? 'success' : 'danger'} size="xs" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {detailTab === 'BANKS' && (
            <div style={{ display: 'grid', gap: '12px' }}>
              {!canViewBankAccounts ? (
                <div className="erp-alert erp-alert-warning">
                  Company bank accounts are restricted to authorized Finance Officers, Project Directors, Company Administrators, and Super Administrators under database FORCE RLS.
                </div>
              ) : (
                <>
                  <form onSubmit={handleAddBank} className="erp-form-section" style={{ display: 'grid', gap: '10px' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#38bdf8' }}>Add Restricted Company Bank Account (Masked Custody)</div>
                    <div className="erp-form-grid-2">
                      <div className="erp-form-field">
                        <label className="erp-form-label" htmlFor="bk-bank">Bank Name *</label>
                        <input id="bk-bank" className="erp-input" required placeholder="e.g., BDO Unibank" value={bankForm.bankName} onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })} />
                      </div>
                      <div className="erp-form-field">
                        <label className="erp-form-label" htmlFor="bk-branch">Branch</label>
                        <input id="bk-branch" className="erp-input" placeholder="e.g., Makati Paseo" value={bankForm.branchName} onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })} />
                      </div>
                      <div className="erp-form-field">
                        <label className="erp-form-label" htmlFor="bk-name">Account Name *</label>
                        <input id="bk-name" className="erp-input" required placeholder={selected.legalName} value={bankForm.accountName} onChange={(e) => setBankForm({ ...bankForm, accountName: e.target.value })} />
                      </div>
                      <div className="erp-form-field">
                        <label className="erp-form-label" htmlFor="bk-num">Account Number (stored masked) *</label>
                        <input id="bk-num" className="erp-input" required placeholder="0012-3456-7890" value={bankForm.accountNumber} onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })} />
                      </div>
                    </div>
                    <div className="erp-form-actions">
                      <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={busy}>+ Add Bank Account</button>
                    </div>
                  </form>

                  <div className="erp-table-wrap">
                    <div className="erp-table-scroll">
                      <table className="erp-table">
                        <thead>
                          <tr>
                            <th>Bank &amp; Branch</th>
                            <th>Account Name</th>
                            <th>Masked Account No.</th>
                            <th>Type</th>
                            <th>Status</th>
                            <th style={{ textAlign: 'right' }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selected.bankAccounts.length === 0 ? (
                            <tr><td colSpan={6} className="erp-table-empty">No bank accounts registered for {selected.code}.</td></tr>
                          ) : selected.bankAccounts.map((b) => (
                            <tr key={b.id}>
                              <td>
                                <strong>{b.bankName}</strong>
                                {b.branchName && <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{b.branchName}</div>}
                              </td>
                              <td>{b.accountName}</td>
                              <td><code>{b.accountNumberMasked}</code></td>
                              <td>{b.accountType} ({b.currency})</td>
                              <td><ErpStatusBadge label={b.isActive ? 'ACTIVE' : 'INACTIVE'} tone={b.isActive ? 'success' : 'neutral'} size="xs" /></td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="erp-btn erp-btn-secondary erp-btn-xs"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    const res = await toggleCompanyBankAccountAction(b.id, selected.id, !b.isActive);
                                    setBusy(false);
                                    if (!res.success) toast.error(res.error || 'Update failed');
                                    else { toast.success('Bank account status updated.'); router.refresh(); }
                                  }}
                                >
                                  {b.isActive ? 'Deactivate' : 'Activate'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
