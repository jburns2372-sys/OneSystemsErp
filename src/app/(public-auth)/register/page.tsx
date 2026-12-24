'use client';

import { useState } from 'react';
import Link from 'next/link';

export default function ContractorRegisterPage() {
  const [form, setForm] = useState({
    companyLegalName: '',
    tradeName: '',
    authorizedRepName: '',
    authorizedRepTitle: '',
    businessEmail: '',
    mobileNumber: '',
    password: '',
    acceptTerms: false,
    acceptPrivacy: false,
    acknowledgeDpo: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/public/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Registration failed.');
      } else {
        setSuccessMsg(data.message || 'Registration submitted.');
      }
    } catch {
      setError('Network error submitting registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#020617] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
        <div className="mb-6 border-b border-slate-800 pb-4">
          <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">
            OneSystemsERP · Official Contractor Portal
          </p>
          <h1 className="mt-1 text-2xl font-bold text-white">Register Contractor Organization</h1>
          <p className="mt-1 text-sm text-slate-400">
            One website. All standard ERP modules, universal 32-role access matrix, and independent tenant isolation upon OSIPI approval.
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 p-3 text-sm text-red-200">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="mb-4 rounded-lg border border-emerald-500/40 bg-emerald-950/50 p-3 text-sm text-emerald-200">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="text-slate-300">Registered Legal Company Name *</span>
              <input
                required
                value={form.companyLegalName}
                onChange={(e) => setForm({ ...form, companyLegalName: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                placeholder="ABC Builders Corporation"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Trade Name (Optional)</span>
              <input
                value={form.tradeName}
                onChange={(e) => setForm({ ...form, tradeName: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                placeholder="ABC Builders"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Authorized Representative *</span>
              <input
                required
                value={form.authorizedRepName}
                onChange={(e) => setForm({ ...form, authorizedRepName: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Designation / Position *</span>
              <input
                required
                value={form.authorizedRepTitle}
                onChange={(e) => setForm({ ...form, authorizedRepTitle: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                placeholder="President / General Manager"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Business Email *</span>
              <input
                required
                type="email"
                value={form.businessEmail}
                onChange={(e) => setForm({ ...form, businessEmail: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Mobile Number *</span>
              <input
                required
                value={form.mobileNumber}
                onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                placeholder="+63 9XX XXX XXXX"
              />
            </label>
          </div>

          <label className="block text-sm">
            <span className="text-slate-300">Initial Account Password (min 12 chars) *</span>
            <input
              required
              type="password"
              minLength={12}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>

          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={form.acceptTerms}
                onChange={(e) => setForm({ ...form, acceptTerms: e.target.checked })}
                className="mt-0.5"
              />
              <span>I accept the OneSystemsERP Terms of Service and multi-tenant acceptable use policy.</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={form.acceptPrivacy}
                onChange={(e) => setForm({ ...form, acceptPrivacy: e.target.checked })}
                className="mt-0.5"
              />
              <span>I acknowledge the Data Privacy Notice under the Philippine Data Privacy Act of 2012 (RA 10173).</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={form.acknowledgeDpo}
                onChange={(e) => setForm({ ...form, acknowledgeDpo: e.target.checked })}
                className="mt-0.5"
              />
              <span>I acknowledge OSIPI Data Protection Officer (DPO) contact governance and BIR statutory recordkeeping rules.</span>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2">
            <Link href="/login" className="text-sm text-slate-400 hover:text-cyan-400">
              Back to Sign In
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Contractor Registration'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
