'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { executePasswordReset } from '@/app/actions/recovery';

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams?.get('token');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      setMessage('Missing recovery token.');
      return;
    }

    if (password !== confirmPassword) {
      setMessage('Passwords do not match.');
      return;
    }

    setLoading(true);
    setMessage('');

    const res = await executePasswordReset(token, password);
    if (res.success) {
      setSuccess(true);
      setMessage('Password successfully reset. You can now sign in with your new password.');
    } else {
      setMessage(res.error || 'Password reset failed.');
    }
    setLoading(false);
  };

  if (!token) {
    return (
      <div className="erp-form-section" style={{ width: '100%', maxWidth: '440px' }}>
        <div className="erp-alert erp-alert-error" role="alert">
          <span>Invalid or expired recovery link. No token was provided.</span>
        </div>
        <div style={{ textAlign: 'center' }}>
          <Link href="/forgot-password" className="erp-btn erp-btn-secondary erp-btn-sm">
            Request a New Reset Link
          </Link>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="erp-form-section" style={{ width: '100%', maxWidth: '440px' }}>
        <div className="erp-form-section-header">
          <div>
            <h1 className="erp-form-section-title" style={{ fontSize: '1.3rem', color: '#34d399' }}>
              Password Updated
            </h1>
            <p className="erp-form-section-subtitle">Your OneSystemsERP account credentials have been updated.</p>
          </div>
        </div>
        <div className="erp-alert erp-alert-success">
          <span>{message}</span>
        </div>
        <Link href="/login" className="erp-btn erp-btn-primary" style={{ width: '100%', padding: '10px 16px' }}>
          Proceed to Sign In
        </Link>
      </div>
    );
  }

  return (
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
            Reset Password
          </h1>
          <p className="erp-form-section-subtitle">
            Enter and confirm a strong new password for your account.
          </p>
        </div>
      </div>

      {message && (
        <div className="erp-alert erp-alert-error" role="alert">
          <span>{message}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div className="erp-form-field">
          <label htmlFor="reset-password" className="erp-form-label">
            <span>New Password</span>
            <span className="erp-form-required" aria-hidden="true">*</span>
          </label>
          <input
            id="reset-password"
            type="password"
            required
            className="erp-form-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
        </div>

        <div className="erp-form-field">
          <label htmlFor="reset-confirm-password" className="erp-form-label">
            <span>Confirm Password</span>
            <span className="erp-form-required" aria-hidden="true">*</span>
          </label>
          <input
            id="reset-confirm-password"
            type="password"
            required
            className="erp-form-input"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="erp-btn erp-btn-primary"
          style={{ width: '100%', padding: '10px 16px' }}
        >
          {loading ? 'Processing...' : 'Reset Password'}
        </button>
      </form>
    </div>
  );
}

export default function ResetPasswordPage() {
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
      <Suspense fallback={<div style={{ color: '#94a3b8' }}>Loading recovery form...</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
