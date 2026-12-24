'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ErpModuleShell, ErpStatusBadge, type ErpTabItem } from '@/components/erp';
import { saveSystemConfigurationAction } from '@/app/actions/companyActions';
import CompanyManagementSection, {
  type AssignableUserOption,
  type CompanyWorkspaceRecord,
} from './CompanyManagementSection';
import ProjectGovernancePanel from './ProjectGovernancePanel';

export type SettingsSectionId =
  | 'companies'
  | 'general'
  | 'business'
  | 'lifecycle'
  | 'backup'
  | 'notifications';

export interface SystemConfigRow {
  id: string;
  scopeType: 'SYSTEM_WIDE' | 'COMPANY';
  companyId: string | null;
  sectionKey: 'GENERAL' | 'BUSINESS' | 'BACKUP_RECOVERY' | 'NOTIFICATIONS';
  configJson: Record<string, any>;
}

export default function SettingsWorkspaceClient({
  initialSection = 'companies',
  initialProjectId = null,
  initialOperation = null,
  companies,
  assignableUsers,
  configs,
  isGlobalSuperAdmin,
  canViewBankAccounts,
  scopeLabel,
}: {
  initialSection?: SettingsSectionId;
  initialProjectId?: string | null;
  initialOperation?: 'RESET_TRANSACTIONS' | 'DELETE_PROJECT' | 'ARCHIVE_PROJECT' | 'RECOVER_PROJECT' | null;
  companies: CompanyWorkspaceRecord[];
  assignableUsers: AssignableUserOption[];
  configs: SystemConfigRow[];
  isGlobalSuperAdmin: boolean;
  canViewBankAccounts: boolean;
  scopeLabel: string;
}) {
  const router = useRouter();
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [configScope, setConfigScope] = useState<'SYSTEM_WIDE' | 'COMPANY'>(
    isGlobalSuperAdmin ? 'SYSTEM_WIDE' : 'COMPANY'
  );
  const [configCompanyId, setConfigCompanyId] = useState<string>(companies[0]?.id || '');
  const [saving, setSaving] = useState(false);

  const findConfig = (
    sectionKey: 'GENERAL' | 'BUSINESS' | 'BACKUP_RECOVERY' | 'NOTIFICATIONS',
    scopeType: 'SYSTEM_WIDE' | 'COMPANY',
    companyId: string | null
  ) => {
    const exact = configs.find(
      (c) =>
        c.sectionKey === sectionKey &&
        c.scopeType === scopeType &&
        (scopeType === 'SYSTEM_WIDE' ? c.companyId === null : c.companyId === companyId)
    );
    if (exact) return exact.configJson || {};
    const fallback = configs.find((c) => c.sectionKey === sectionKey && c.scopeType === 'SYSTEM_WIDE');
    return fallback?.configJson || {};
  };

  const activeGeneral = useMemo(
    () => findConfig('GENERAL', configScope, configScope === 'COMPANY' ? configCompanyId : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configs, configScope, configCompanyId]
  );
  const activeBusiness = useMemo(
    () => findConfig('BUSINESS', configScope, configScope === 'COMPANY' ? configCompanyId : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configs, configScope, configCompanyId]
  );
  const activeBackup = useMemo(
    () => findConfig('BACKUP_RECOVERY', 'SYSTEM_WIDE', null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configs]
  );
  const activeNotif = useMemo(
    () => findConfig('NOTIFICATIONS', configScope, configScope === 'COMPANY' ? configCompanyId : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configs, configScope, configCompanyId]
  );

  // Local editable states synced on save
  const [genForm, setGenForm] = useState({
    platformName: String(activeGeneral.platformName ?? 'OneSystemsERP'),
    defaultTimezone: String(activeGeneral.defaultTimezone ?? 'Asia/Manila'),
    dateFormat: String(activeGeneral.dateFormat ?? 'MMM DD, YYYY'),
    currencyDisplay: String(activeGeneral.currencyDisplay ?? 'PHP (₱)'),
    sessionTimeoutMinutes: Number(activeGeneral.sessionTimeoutMinutes ?? 480),
  });

  const [bizForm, setBizForm] = useState({
    defaultVatRatePct: Number(activeBusiness.defaultVatRatePct ?? 12),
    defaultEwtRatePct: Number(activeBusiness.defaultEwtRatePct ?? 2),
    defaultRetentionRatePct: Number(activeBusiness.defaultRetentionRatePct ?? 10),
    enforceProcurementBenchmarkLock: Boolean(activeBusiness.enforceProcurementBenchmarkLock ?? true),
    enforceMultiCompanyIsolation: Boolean(activeBusiness.enforceMultiCompanyIsolation ?? true),
  });

  const [backupForm, setBackupForm] = useState({
    encryptionCipher: String(activeBackup.encryptionCipher ?? 'AES-256-GCM'),
    requireVerifiedSnapshotBeforeLifecycleMutation: Boolean(
      activeBackup.requireVerifiedSnapshotBeforeLifecycleMutation ?? true
    ),
    retentionDays: Number(activeBackup.retentionDays ?? 365),
  });

  const [notifForm, setNotifForm] = useState({
    approvalAlertsEnabled: Boolean(activeNotif.approvalAlertsEnabled ?? true),
    scheduleRiskAlertsEnabled: Boolean(activeNotif.scheduleRiskAlertsEnabled ?? true),
    budgetOverrunThresholdPct: Number(activeNotif.budgetOverrunThresholdPct ?? 85),
    lifecycleGovernanceAlertsEnabled: Boolean(activeNotif.lifecycleGovernanceAlertsEnabled ?? true),
  });

  const saveSection = async (
    sectionKey: 'GENERAL' | 'BUSINESS' | 'BACKUP_RECOVERY' | 'NOTIFICATIONS',
    payload: Record<string, unknown>,
    forceSystemWide = false
  ) => {
    setSaving(true);
    try {
      const effScope = forceSystemWide ? 'SYSTEM_WIDE' : configScope;
      const res = await saveSystemConfigurationAction({
        scopeType: effScope,
        companyId: effScope === 'COMPANY' ? configCompanyId : null,
        sectionKey,
        configJson: payload,
      });
      if (!res.success) {
        toast.error(res.error || 'Failed to save configuration.');
      } else {
        toast.success(`${sectionKey.replace(/_/g, ' ')} configuration saved (${effScope === 'SYSTEM_WIDE' ? 'System-Wide' : 'Company-Specific'}).`);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  // Exact 6 Primary Settings Sections (Section 62.19 §8 — redundant Users/SOC/Reports shortcut cards removed)
  const tabs: ErpTabItem[] = [
    { id: 'companies', label: '1. Company Management', badge: companies.length },
    { id: 'general', label: '2. General Configuration' },
    { id: 'business', label: '3. Business Configuration' },
    { id: 'lifecycle', label: '4. Project Lifecycle Management' },
    { id: 'backup', label: '5. Backup & Recovery' },
    { id: 'notifications', label: '6. Notifications' },
  ];

  const renderScopeSelectorBar = () => (
    <div
      className="erp-card"
      data-testid="settings-scope-switcher"
      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '12px 16px' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
          Configuration Scope:
        </span>
        {isGlobalSuperAdmin && (
          <button
            type="button"
            className={`erp-btn erp-btn-xs ${configScope === 'SYSTEM_WIDE' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}
            onClick={() => setConfigScope('SYSTEM_WIDE')}
          >
            System-Wide Default
          </button>
        )}
        <button
          type="button"
          className={`erp-btn erp-btn-xs ${configScope === 'COMPANY' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}
          onClick={() => setConfigScope('COMPANY')}
        >
          Company-Specific Override
        </button>
      </div>
      {configScope === 'COMPANY' && (
        <select
          aria-label="Select Company for Configuration Override"
          className="erp-select"
          style={{ minWidth: '240px', maxWidth: '320px' }}
          value={configCompanyId}
          onChange={(e) => setConfigCompanyId(e.target.value)}
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.legalName} ({c.code})</option>
          ))}
        </select>
      )}
    </div>
  );

  return (
    <ErpModuleShell
      title="System & Multi-Company Settings"
      subtitle="Centralized company registration, system-wide vs company-specific configuration, governed project lifecycle management, encrypted backup posture, and operational alerts."
      scopeLabel={scopeLabel}
      scopeMode={isGlobalSuperAdmin ? 'Multi-Company Admin' : 'Scoped'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Settings' }]}
      tabs={tabs}
      activeTab={section}
      onTabChange={(id) => setSection(id as SettingsSectionId)}
      testId="settings-six-section-hub"
    >
      {/* 1. COMPANY MANAGEMENT */}
      {section === 'companies' && (
        <CompanyManagementSection
          companies={companies}
          assignableUsers={assignableUsers}
          isGlobalSuperAdmin={isGlobalSuperAdmin}
          canViewBankAccounts={canViewBankAccounts}
        />
      )}

      {/* 2. GENERAL CONFIGURATION */}
      {section === 'general' && (
        <div style={{ display: 'grid', gap: '14px' }} data-testid="settings-general-section">
          {renderScopeSelectorBar()}
          <form
            className="erp-card"
            style={{ display: 'grid', gap: '14px' }}
            onSubmit={(e) => {
              e.preventDefault();
              void saveSection('GENERAL', genForm);
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>General Platform Configuration</h2>
              <ErpStatusBadge label={configScope === 'SYSTEM_WIDE' ? 'System-Wide' : 'Company Override'} tone="info" size="xs" />
            </div>
            <div className="erp-form-grid-2">
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="cfg-platform">Platform Display Name</label>
                <input id="cfg-platform" className="erp-input" value={genForm.platformName} onChange={(e) => setGenForm({ ...genForm, platformName: e.target.value })} />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="cfg-tz">Operational Timezone</label>
                <select id="cfg-tz" className="erp-select" value={genForm.defaultTimezone} onChange={(e) => setGenForm({ ...genForm, defaultTimezone: e.target.value })}>
                  <option value="Asia/Manila">Asia/Manila (UTC+08:00)</option>
                  <option value="UTC">UTC</option>
                </select>
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="cfg-date">Date Display Format</label>
                <select id="cfg-date" className="erp-select" value={genForm.dateFormat} onChange={(e) => setGenForm({ ...genForm, dateFormat: e.target.value })}>
                  <option value="MMM DD, YYYY">MMM DD, YYYY (e.g., Dec 24, 2026)</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                </select>
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="cfg-sess">Session Timeout (Minutes)</label>
                <input id="cfg-sess" type="number" min={30} max={1440} className="erp-input" value={genForm.sessionTimeoutMinutes} onChange={(e) => setGenForm({ ...genForm, sessionTimeoutMinutes: Number(e.target.value) })} />
              </div>
            </div>
            <div className="erp-form-actions">
              <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={saving}>
                {saving ? 'Saving…' : 'Save General Configuration'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3. BUSINESS CONFIGURATION */}
      {section === 'business' && (
        <div style={{ display: 'grid', gap: '14px' }} data-testid="settings-business-section">
          {renderScopeSelectorBar()}
          <form
            className="erp-card"
            style={{ display: 'grid', gap: '14px' }}
            onSubmit={(e) => {
              e.preventDefault();
              void saveSection('BUSINESS', bizForm);
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>Tax, Costing &amp; Governance Business Rules</h2>
              <ErpStatusBadge label={configScope === 'SYSTEM_WIDE' ? 'System-Wide' : 'Company Override'} tone="info" size="xs" />
            </div>
            <div className="erp-form-grid-2">
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="biz-vat">Default VAT Rate (%)</label>
                <input id="biz-vat" type="number" step="0.01" className="erp-input" value={bizForm.defaultVatRatePct} onChange={(e) => setBizForm({ ...bizForm, defaultVatRatePct: Number(e.target.value) })} />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="biz-ewt">Default Withholding Tax (EWT %)</label>
                <input id="biz-ewt" type="number" step="0.01" className="erp-input" value={bizForm.defaultEwtRatePct} onChange={(e) => setBizForm({ ...bizForm, defaultEwtRatePct: Number(e.target.value) })} />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="biz-ret">Default Progress Billing Retention (%)</label>
                <input id="biz-ret" type="number" step="0.01" className="erp-input" value={bizForm.defaultRetentionRatePct} onChange={(e) => setBizForm({ ...bizForm, defaultRetentionRatePct: Number(e.target.value) })} />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="biz-lock">Procurement Benchmark Enforcement</label>
                <select
                  id="biz-lock"
                  className="erp-select"
                  value={bizForm.enforceProcurementBenchmarkLock ? 'ENFORCED' : 'ADVISORY'}
                  onChange={(e) => setBizForm({ ...bizForm, enforceProcurementBenchmarkLock: e.target.value === 'ENFORCED' })}
                >
                  <option value="ENFORCED">Strict Lock Required Before MRF/PO</option>
                  <option value="ADVISORY">Advisory Only</option>
                </select>
              </div>
            </div>
            <div className="erp-form-actions">
              <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={saving}>
                {saving ? 'Saving…' : 'Save Business Configuration'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4. PROJECT LIFECYCLE MANAGEMENT */}
      {section === 'lifecycle' && (
        <div data-testid="settings-lifecycle-section">
          <ProjectGovernancePanel
            initialProjectId={initialProjectId}
            initialOperation={initialOperation}
          />
        </div>
      )}

      {/* 5. BACKUP AND RECOVERY */}
      {section === 'backup' && (
        <div style={{ display: 'grid', gap: '14px' }} data-testid="settings-backup-section">
          <div className="erp-alert erp-alert-info">
            <strong>Legacy System-Wide Master Reset Retired:</strong> Direct database-wide resets are permanently disabled. All project resets, deletions, archives, and recoveries execute exclusively through Project Lifecycle Management with mandatory AES-256-GCM encrypted backup custody and SHA-256 read-back verification.
          </div>
          <form
            className="erp-card"
            style={{ display: 'grid', gap: '14px' }}
            onSubmit={(e) => {
              e.preventDefault();
              void saveSection('BACKUP_RECOVERY', backupForm, true);
            }}
          >
            <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>Encrypted Recovery Vault Policy</h2>
            <div className="erp-form-grid-2">
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="bk-cipher">Vault Encryption Standard</label>
                <input id="bk-cipher" className="erp-input" value={backupForm.encryptionCipher} disabled />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="bk-days">Snapshot Retention Window (Days)</label>
                <input id="bk-days" type="number" min={30} max={3650} className="erp-input" value={backupForm.retentionDays} onChange={(e) => setBackupForm({ ...backupForm, retentionDays: Number(e.target.value) })} />
              </div>
            </div>
            <div className="erp-form-actions">
              <button
                type="button"
                className="erp-btn erp-btn-secondary erp-btn-sm"
                onClick={() => setSection('lifecycle')}
              >
                Open Project Recovery Snapshots →
              </button>
              {isGlobalSuperAdmin && (
                <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Retention Policy'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* 6. NOTIFICATIONS */}
      {section === 'notifications' && (
        <div style={{ display: 'grid', gap: '14px' }} data-testid="settings-notifications-section">
          {renderScopeSelectorBar()}
          <form
            className="erp-card"
            style={{ display: 'grid', gap: '14px' }}
            onSubmit={(e) => {
              e.preventDefault();
              void saveSection('NOTIFICATIONS', notifForm);
            }}
          >
            <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>Operational &amp; Governance Notifications</h2>
            <div className="erp-form-grid-2">
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="nt-approval">Approval Queue Alerts</label>
                <select id="nt-approval" className="erp-select" value={notifForm.approvalAlertsEnabled ? 'ON' : 'OFF'} onChange={(e) => setNotifForm({ ...notifForm, approvalAlertsEnabled: e.target.value === 'ON' })}>
                  <option value="ON">Enabled</option>
                  <option value="OFF">Disabled</option>
                </select>
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="nt-sched">Schedule Slippage &amp; Delay Alerts</label>
                <select id="nt-sched" className="erp-select" value={notifForm.scheduleRiskAlertsEnabled ? 'ON' : 'OFF'} onChange={(e) => setNotifForm({ ...notifForm, scheduleRiskAlertsEnabled: e.target.value === 'ON' })}>
                  <option value="ON">Enabled</option>
                  <option value="OFF">Disabled</option>
                </select>
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="nt-budget">Budget Utilization Alert Threshold (%)</label>
                <input id="nt-budget" type="number" min={50} max={100} className="erp-input" value={notifForm.budgetOverrunThresholdPct} onChange={(e) => setNotifForm({ ...notifForm, budgetOverrunThresholdPct: Number(e.target.value) })} />
              </div>
              <div className="erp-form-field">
                <label className="erp-form-label" htmlFor="nt-gov">Project Lifecycle Governance Alerts</label>
                <select id="nt-gov" className="erp-select" value={notifForm.lifecycleGovernanceAlertsEnabled ? 'ON' : 'OFF'} onChange={(e) => setNotifForm({ ...notifForm, lifecycleGovernanceAlertsEnabled: e.target.value === 'ON' })}>
                  <option value="ON">Enabled (Recommended)</option>
                  <option value="OFF">Disabled</option>
                </select>
              </div>
            </div>
            <div className="erp-form-actions">
              <button type="submit" className="erp-btn erp-btn-primary erp-btn-sm" disabled={saving}>
                {saving ? 'Saving…' : 'Save Notification Settings'}
              </button>
            </div>
          </form>
        </div>
      )}
    </ErpModuleShell>
  );
}
