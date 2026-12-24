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
    <div className="min-h-screen bg-[#020617] p-6 text-slate-100">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">
              OSIPI Platform Control Center · Section 63 V2.1
            </p>
            <h1 className="text-2xl font-bold text-white">Contractor Directory, Provisioning &amp; Governance</h1>
          </div>
          <span className="rounded-full border border-emerald-500/40 bg-emerald-950/50 px-3 py-1 text-xs font-medium text-emerald-300">
            Metering: OBSERVE_ONLY · Billing Disabled
          </span>
        </header>

        {message && (
          <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/40 p-3 text-sm text-cyan-200">
            {message}
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
            <div className="text-xs uppercase text-slate-400">Active Tenants</div>
            <div className="mt-1 text-2xl font-bold text-white">
              {tenants.filter((t) => t.status === 'ACTIVE' && !t.isSandbox).length}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
            <div className="text-xs uppercase text-slate-400">Pending Registration Reviews</div>
            <div className="mt-1 text-2xl font-bold text-amber-400">
              {registrations.filter((r) => r.approvalStatus === 'PENDING_REVIEW').length}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
            <div className="text-xs uppercase text-slate-400">Active Demo Sandboxes</div>
            <div className="mt-1 text-2xl font-bold text-cyan-400">
              {tenants.filter((t) => t.isSandbox && t.status === 'ACTIVE').length}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
          <h2 className="mb-3 text-lg font-semibold text-white">Registration Review &amp; Provisioning Queue</h2>
          {loading ? (
            <p className="text-sm text-slate-400">Loading applications...</p>
          ) : registrations.length === 0 ? (
            <p className="text-sm text-slate-400">No contractor registration applications yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Company</th>
                    <th className="py-2 pr-4">Representative</th>
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {registrations.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 pr-4 font-medium text-white">{r.companyLegalName}</td>
                      <td className="py-2.5 pr-4 text-slate-300">{r.authorizedRepName}</td>
                      <td className="py-2.5 pr-4 text-slate-300">{r.businessEmail}</td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-cyan-300">
                          {r.approvalStatus}
                        </span>
                      </td>
                      <td className="py-2.5 space-x-2">
                        {r.approvalStatus === 'PENDING_REVIEW' && (
                          <>
                            <button
                              onClick={() => handleAction(r.id, 'APPROVE_AND_PROVISION')}
                              className="rounded bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                            >
                              Approve &amp; Provision
                            </button>
                            <button
                              onClick={() => handleAction(r.id, 'REJECT')}
                              className="rounded bg-red-500/80 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500"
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

        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
          <h2 className="mb-3 text-lg font-semibold text-white">Registered Contractor Tenants</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Tenant</th>
                  <th className="py-2 pr-4">Lifecycle</th>
                  <th className="py-2 pr-4">Security</th>
                  <th className="py-2 pr-4">Onboarding</th>
                  <th className="py-2">Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {tenants.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 pr-4 font-medium text-white">{t.displayName}</td>
                    <td className="py-2.5 pr-4 text-slate-300">{t.status}</td>
                    <td className="py-2.5 pr-4 text-emerald-300">{t.securityStatus}</td>
                    <td className="py-2.5 pr-4 text-slate-300">{t.setupStatus}</td>
                    <td className="py-2.5">
                      {t.isSandbox ? (
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
                          DEMO MODE
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">Live Tenant</span>
                      )}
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
