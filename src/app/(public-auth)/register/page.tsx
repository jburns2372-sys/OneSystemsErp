'use client';

import { useState } from 'react';
import Link from 'next/link';

const inputStyle: React.CSSProperties = {
  width: '100%',
  marginTop: 4,
  padding: '9px 12px',
  borderRadius: 8,
  border: '1px solid var(--glass-border, #334155)',
  backgroundColor: '#020617',
  color: '#f8fafc',
  fontSize: '0.88rem',
  boxSizing: 'border-box',
};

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
      if (!res.ok) setError(data.error || 'Registration failed.');
      else setSuccessMsg(data.message || 'Registration submitted.');
    } catch {
      setError('Network error submitting registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main style={{ minHeight: '100vh', backgroundColor: '#020617', color: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ width: '100%', maxWidth: 680, borderRadius: 12, border: '1px solid var(--glass-border, #1e293b)', backgroundColor: 'var(--bg-secondary, #0f172a)', padding: 32 }}>
        <div style={{ marginBottom: 20, borderBottom: '1px solid var(--glass-border, #1e293b)', paddingBottom: 14 }}>
          <p style={{ margin: 0, fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--accent-color, #22d3ee)' }}>
            OneSystemsERP · Official Contractor Portal
          </p>
          <h1 style={{ margin: '6px 0 4px', fontSize: '1.5rem', fontWeight: 700, color: '#ffffff' }}>
            Register Contractor Organization
          </h1>
          <p style={{ margin: 0, fontSize: '0.86rem', color: '#94a3b8' }}>
            One website. All standard ERP modules, universal 32-role access matrix, and independent tenant isolation upon OSIPI approval.
          </p>
        </div>

        {error && (
          <div style={{ marginBottom: 14, borderRadius: 8, border: '1px solid rgba(239,68,68,0.45)', backgroundColor: 'rgba(127,29,29,0.4)', padding: 12, fontSize: '0.85rem', color: '#fecaca' }}>
            {error}
          </div>
        )}
        {successMsg && (
          <div style={{ marginBottom: 14, borderRadius: 8, border: '1px solid rgba(16,185,129,0.45)', backgroundColor: 'rgba(6,78,59,0.4)', padding: 12, fontSize: '0.85rem', color: '#a7f3d0' }}>
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Registered Legal Company Name *
              <input required value={form.companyLegalName} onChange={(e) => setForm({ ...form, companyLegalName: e.target.value })} style={inputStyle} placeholder="ABC Builders Corporation" />
            </label>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Trade Name (Optional)
              <input value={form.tradeName} onChange={(e) => setForm({ ...form, tradeName: e.target.value })} style={inputStyle} placeholder="ABC Builders" />
            </label>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Authorized Representative *
              <input required value={form.authorizedRepName} onChange={(e) => setForm({ ...form, authorizedRepName: e.target.value })} style={inputStyle} />
            </label>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Designation / Position *
              <input required value={form.authorizedRepTitle} onChange={(e) => setForm({ ...form, authorizedRepTitle: e.target.value })} style={inputStyle} placeholder="President / General Manager" />
            </label>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Business Email *
              <input required type="email" value={form.businessEmail} onChange={(e) => setForm({ ...form, businessEmail: e.target.value })} style={inputStyle} />
            </label>
            <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
              Mobile Number *
              <input required value={form.mobileNumber} onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })} style={inputStyle} placeholder="+63 9XX XXX XXXX" />
            </label>
          </div>

          <label style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
            Initial Account Password (min 12 chars) *
            <input required type="password" minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} style={inputStyle} />
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderRadius: 8, border: '1px solid #1e293b', backgroundColor: 'rgba(2,6,23,0.6)', padding: 14, fontSize: '0.8rem', color: '#cbd5e1' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={form.acceptTerms} onChange={(e) => setForm({ ...form, acceptTerms: e.target.checked })} />
              <span>I accept the OneSystemsERP Terms of Service and multi-tenant acceptable use policy.</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={form.acceptPrivacy} onChange={(e) => setForm({ ...form, acceptPrivacy: e.target.checked })} />
              <span>I acknowledge the Data Privacy Notice under the Philippine Data Privacy Act of 2012 (RA 10173).</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={form.acknowledgeDpo} onChange={(e) => setForm({ ...form, acknowledgeDpo: e.target.checked })} />
              <span>I acknowledge OSIPI Data Protection Officer (DPO) governance and BIR statutory recordkeeping rules.</span>
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8 }}>
            <Link href="/login" style={{ fontSize: '0.85rem', color: '#94a3b8', textDecoration: 'none' }}>
              Sign In
            </Link>
            <button
              type="submit"
              disabled={submitting}
              style={{
                borderRadius: 8,
                border: 'none',
                backgroundColor: 'var(--accent-color, #06b6d4)',
                color: '#020617',
                padding: '10px 18px',
                fontSize: '0.86rem',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.6 : 1,
              }}
            >
              {submitting ? 'Submitting...' : 'Submit Contractor Registration'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
