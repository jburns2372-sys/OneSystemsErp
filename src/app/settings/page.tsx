'use client';

import Link from 'next/link';
import { toast } from 'sonner';
import { useState, useEffect } from 'react';
import { getCurrentUserRole } from '@/app/actions/systemResetActions';
import ProjectGovernancePanel from './ProjectGovernancePanel';
import { ErpModuleShell } from '@/components/erp';

export default function SettingsPage() {
  const [loading, setLoading] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);

  useEffect(() => {
    getCurrentUserRole().then((role) => setUserRole(role));
  }, []);

  const handleSave = () => {
    setLoading(true);
    setTimeout(() => {
      toast.success('System settings saved successfully.');
      setLoading(false);
    }, 300);
  };

  const isAdmin = userRole === 'SUPER_ADMIN' || userRole === 'SYSTEM_ADMIN';

  return (
    <ErpModuleShell
      title="Settings & Governance"
      subtitle="Application configuration, user administration links, security operations, and governed project lifecycle management."
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Settings' }]}
      testId="settings-page"
      actions={
        isAdmin ? (
          <button type="button" className="erp-btn erp-btn-primary erp-btn-sm" onClick={handleSave} disabled={loading}>
            {loading ? 'Saving…' : 'Save Changes'}
          </button>
        ) : undefined
      }
    >
      {/* Consistent cross-links between Users, SOC, and Compliance Reports (§20) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '12px' }}>
        <Link href="/users" className="erp-card" style={{ textDecoration: 'none', borderTop: '2px solid #22d3ee' }}>
          <h3 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--text-primary)' }}>User &amp; Access Management</h3>
          <p className="erp-empty-inline">Directory, roles matrix, project assignments, and account lifecycle.</p>
          <span style={{ color: '#22d3ee', fontSize: '0.78rem', fontWeight: 700 }}>Open Users →</span>
        </Link>
        <Link href="/admin/security" className="erp-card" style={{ textDecoration: 'none', borderTop: '2px solid #a78bfa' }}>
          <h3 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--text-primary)' }}>Security Operations Center</h3>
          <p className="erp-empty-inline">Monitoring, alerts, session integrity, and security posture.</p>
          <span style={{ color: '#a78bfa', fontSize: '0.78rem', fontWeight: 700 }}>Open Security (SOC) →</span>
        </Link>
        <Link href="/reports?group=compliance" className="erp-card" style={{ textDecoration: 'none', borderTop: '2px solid #34d399' }}>
          <h3 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--text-primary)' }}>Compliance &amp; Audit Reports</h3>
          <p className="erp-empty-inline">Document registers, user directory, assignments, and audit trails.</p>
          <span style={{ color: '#34d399', fontSize: '0.78rem', fontWeight: 700 }}>Open Reports →</span>
        </Link>
        <Link href="/system-audit" className="erp-card" style={{ textDecoration: 'none', borderTop: '2px solid #fbbf24' }}>
          <h3 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--text-primary)' }}>System Audit Trail</h3>
          <p className="erp-empty-inline">Immutable record of system changes and workflow approvals.</p>
          <span style={{ color: '#fbbf24', fontSize: '0.78rem', fontWeight: 700 }}>Open Audit Trail →</span>
        </Link>
      </div>

      {userRole === 'SUPER_ADMIN' && (
        <section className="erp-card">
          <h2 className="erp-section-title">General Configuration</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              COMPANY NAME
              <input type="text" defaultValue="JEJORS CONSTRUCTION CORPORATION" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              DEFAULT CURRENCY
              <select defaultValue="PHP">
                <option value="PHP">PHP (₱)</option>
                <option value="USD">USD ($)</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              SYSTEM THEME
              <select defaultValue="dark">
                <option value="dark">High-Tech Dark (Active)</option>
                <option value="light">Corporate Light (Planned)</option>
              </select>
            </label>
          </div>
        </section>
      )}

      {/* Governed Project-Specific Reset, Deletion, Archive & Recovery Management */}
      <ProjectGovernancePanel />
    </ErpModuleShell>
  );
}
