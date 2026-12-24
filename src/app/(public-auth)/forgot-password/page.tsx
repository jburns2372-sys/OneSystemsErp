'use client';

import { useState } from 'react';
import Link from 'next/link';
import { requestPasswordReset } from '@/app/actions/recovery';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage('');
    setIsError(false);

    const res = await requestPasswordReset(email);
    if ('message' in res && typeof res.message === 'string') {
      setMessage(res.message);
      setIsError(!res.success);
    } else if ('code' in res && typeof res.code === 'string') {
      setMessage(res.code);
      setIsError(true);
    } else {
      setMessage('An unexpected error occurred.');
      setIsError(true);
    }
    setLoading(false);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        background: 'radial-gradient(circle at top, #111b33 0%, #070b14 65%)',
      }}
    >
      <div
        className="erp-form-section"
        style={{
          width: '100%',
          maxWidth: '440px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div className="erp-form-section-header">
          <div>
            <h1 className="erp-form-section-title" style={{ fontSize: '1.3rem' }}>
              Forgot Password
            </h1>
            <p className="erp-form-section-subtitle">
              Enter your registered email address to request a single-use password reset link.
            </p>
          </div>
        </div>

        {message && (
          <div className={`erp-alert ${isError ? 'erp-alert-error' : 'erp-alert-info'}`} role="alert">
            <span>{message}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="erp-form-field">
            <label htmlFor="recovery-email" className="erp-form-label">
              <span>Email Address</span>
              <span className="erp-form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="recovery-email"
              type="email"
              required
              className="erp-form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@onesystemserp.com"
              autoComplete="email"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="erp-btn erp-btn-primary"
            style={{ width: '100%', padding: '10px 16px' }}
          >
            {loading ? 'Sending...' : 'Request Reset Link'}
          </button>
        </form>

        <div style={{ textAlign: 'center', paddingTop: '6px' }}>
          <Link href="/login" style={{ fontSize: '0.85rem', color: 'var(--accent-color)', textDecoration: 'none', fontWeight: 600 }}>
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
