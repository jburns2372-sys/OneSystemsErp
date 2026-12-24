'use client';

import { useEffect, useState } from 'react';

interface RegistrationRow {
  id: string;
  companyLegalName: string;
  authorizedRepName: string;
  businessEmail: string;
  emailVerifiedAt: string | null;
  approvalStatus: string;
  createdAt: string;
}

interface TenantRow {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  verificationStatus: string;
  securityStatus: string;
  setupStatus: string;
  isSandbox: boolean;
}

const cardStyle: React.CSSProperties = {
  borderRadius: 12,
  border: '1px solid var(--glass-border, #1e293b)',
  backgroundColor: 'var(--bg-secondary, #0f172a)',
  padding: 20,
};

export default function OsipiPlatformControlCenterPage() {
  const [registrations, setRegistrations] = useState<RegistrationRow[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/platform/registrations', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success) {
        setRegistrations(data.registrations || []);
        setTenants(data.tenants || []);
      } else {
        setMessage(data.error || 'Platform administrator access required.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleAction = async (registrationId: string, action: 'APPROVE_AND_PROVISION' | 'REJECT') => {
    setMessage(null);
    const res = await fetch('/api/platform/registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId, action }),
    });
    const data = await res.json();
    setMessage(res.ok ? `Action ${action} completed.` : data.error || 'Action failed.');
    await load();
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#020617', padding: 24, color: '#f1f5f9' }}>
      <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid #1e293b', paddingBottom: 14 }}>
          <div>
            <p style={{ margin: 0, fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--accent-color, #22d3ee)' }}>
              OSIPI Platform Control Center · Section 63 V2.1
            </p>
            <h1 style={{ margin: '4px 0 0', fontSize: '1.5rem', fontWeight: 700, color: '#ffffff' }}>
              Contractor Directory, Provisioning &amp; Governance
            </h1>
          </div>
          <span style={{ borderRadius: 999, border: '1px solid rgba(16,185,129,0.45)', backgroundColor: 'rgba(6,78,59,0.4)', padding: '5px 12px', fontSize: '0.75rem', fontWeight: 600, color: '#6ee7b7' }}>
            Metering: OBSERVE_ONLY · Billing Disabled
          </span>
        </header>

        {message && (
          <div style={{ borderRadius: 8, border: '1px solid rgba(34,211,238,0.4)', backgroundColor: 'rgba(8,51,68,0.45)', padding: 12, fontSize: '0.85rem', color: '#a5f3fc' }}>
            {message}
          </div>
        )}

        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          <div style={cardStyle}>
            <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: '#94a3b8' }}>Active Tenants</div>
            <div style={{ marginTop: 4, fontSize: '1.6rem', fontWeight: 700, color: '#ffffff' }}>
              {tenants.filter((t) => t.status === 'ACTIVE' && !t.isSandbox).length}
            </div>
          </div>
          <div style={cardStyle}>
            <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: '#94a3b8' }}>Pending Reviews</div>
            <div style={{ marginTop: 4, fontSize: '1.6rem', fontWeight: 700, color: '#fbbf24' }}>
              {registrations.filter((r) => r.approvalStatus === 'PENDING_REVIEW').length}
            </div>
          </div>
          <div style={cardStyle}>
            <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: '#94a3b8' }}>Demo Sandboxes</div>
            <div style={{ marginTop: 4, fontSize: '1.6rem', fontWeight: 700, color: '#22d3ee' }}>
              {tenants.filter((t) => t.isSandbox && t.status === 'ACTIVE').length}
            </div>
          </div>
        </section>

        <section style={cardStyle}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem', fontWeight: 600, color: '#ffffff' }}>
            Registration Review &amp; Provisioning Queue
          </h2>
          {loading ? (
            <p style={{ fontSize: '0.85rem', color: '#94a3b8' }}>Loading applications...</p>
          ) : registrations.length === 0 ? (
            <p style={{ fontSize: '0.85rem', color: '#94a3b8' }}>No contractor registration applications yet.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #1e293b', color: '#94a3b8', fontSize: '0.74rem', textTransform: 'uppercase' }}>
                    <th style={{ padding: '8px 12px 8px 0' }}>Company</th>
                    <th style={{ padding: '8px 12px 8px 0' }}>Representative</th>
                    <th style={{ padding: '8px 12px 8px 0' }}>Email</th>
                    <th style={{ padding: '8px 12px 8px 0' }}>Status</th>
                    <th style={{ padding: '8px 0' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {registrations.map((r) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid #1e293b' }}>
                      <td style={{ padding: '10px 12px 10px 0', fontWeight: 600, color: '#ffffff' }}>{r.companyLegalName}</td>
                      <td style={{ padding: '10px 12px 10px 0', color: '#cbd5e1' }}>{r.authorizedRepName}</td>
                      <td style={{ padding: '10px 12px 10px 0', color: '#cbd5e1' }}>{r.businessEmail}</td>
                      <td style={{ padding: '10px 12px 10px 0', color: '#67e8f9' }}>{r.approvalStatus}</td>
                      <td style={{ padding: '10px 0', display: 'flex', gap: 8 }}>
                        {r.approvalStatus === 'PENDING_REVIEW' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleAction(r.id, 'APPROVE_AND_PROVISION')}
                              style={{ borderRadius: 6, border: 'none', backgroundColor: '#10b981', color: '#020617', padding: '5px 10px', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                              Approve &amp; Provision
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAction(r.id, 'REJECT')}
                              style={{ borderRadius: 6, border: 'none', backgroundColor: '#ef4444', color: '#ffffff', padding: '5px 10px', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section style={cardStyle}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem', fontWeight: 600, color: '#ffffff' }}>
            Registered Contractor Tenants
          </h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #1e293b', color: '#94a3b8', fontSize: '0.74rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '8px 12px 8px 0' }}>Tenant</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Lifecycle</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Security</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Onboarding</th>
                  <th style={{ padding: '8px 0' }}>Mode</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => (
                  <tr key={t.id} style={{ borderBottom: '1px solid #1e293b' }}>
                    <td style={{ padding: '10px 12px 10px 0', fontWeight: 600, color: '#ffffff' }}>{t.displayName}</td>
                    <td style={{ padding: '10px 12px 10px 0', color: '#cbd5e1' }}>{t.status}</td>
                    <td style={{ padding: '10px 12px 10px 0', color: '#6ee7b7' }}>{t.securityStatus}</td>
                    <td style={{ padding: '10px 12px 10px 0', color: '#cbd5e1' }}>{t.setupStatus}</td>
                    <td style={{ padding: '10px 0', color: t.isSandbox ? '#fbbf24' : '#94a3b8' }}>
                      {t.isSandbox ? 'DEMO MODE' : 'Live Tenant'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
