'use client';

import React from 'react';
import Link from 'next/link';
import UniversalBackButton from './UniversalBackButton';

interface Props {
  title?: string;
  message?: string;
  variant?: 'dark' | 'light';
  fallbackHref?: string;
  fallbackLabel?: string;
  showSignIn?: boolean;
}

export default function AccessRestrictedScreen({
  title = 'ACCESS RESTRICTED',
  message = 'Your current role does not have permission to access this module.',
  variant = 'dark',
  fallbackHref = '/',
  fallbackLabel = 'Main ERP',
  showSignIn = false,
}: Props) {
  const isLight = variant === 'light';

  return (
    <section
      role="alert"
      data-testid="access-restricted-screen"
      style={{
        maxWidth: '640px',
        margin: '32px auto',
        padding: '28px',
        borderRadius: '12px',
        backgroundColor: isLight ? '#ffffff' : 'rgba(15, 23, 42, 0.85)',
        border: isLight ? '1px solid #fca5a5' : '1px solid rgba(239, 68, 68, 0.45)',
        boxShadow: isLight ? '0 4px 16px rgba(15, 23, 42, 0.08)' : '0 8px 30px rgba(0, 0, 0, 0.35)',
        color: isLight ? '#0f172a' : '#f8fafc',
      }}
    >
      <div style={{ fontSize: '0.8rem', fontWeight: 700, letterSpacing: '0.08em', color: '#dc2626', marginBottom: '6px' }}>
        {title}
      </div>
      <h2 style={{ margin: '0 0 10px 0', fontSize: '1.3rem', color: isLight ? '#0f172a' : '#ffffff' }}>
        {title}
      </h2>
      <p style={{ margin: '0 0 22px 0', fontSize: '0.95rem', lineHeight: 1.55, color: isLight ? '#475569' : '#cbd5e1' }}>
        {message}
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
        <UniversalBackButton
          fallbackHref={fallbackHref}
          fallbackLabel="Previous Screen"
          variant={variant}
          testId="restricted-back-previous-btn"
        />
        <Link
          href="/"
          data-testid="restricted-return-main-erp"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            minHeight: '44px',
            padding: '8px 16px',
            borderRadius: '8px',
            backgroundColor: '#2563eb',
            color: '#ffffff',
            textDecoration: 'none',
            fontWeight: 600,
            fontSize: '0.88rem',
          }}
        >
          Return to {fallbackLabel}
        </Link>
        {showSignIn && (
          <Link
            href="/login"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minHeight: '44px',
              padding: '8px 16px',
              borderRadius: '8px',
              border: '1px solid #64748b',
              color: isLight ? '#0f172a' : '#e2e8f0',
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: '0.88rem',
            }}
          >
            Sign In Again
          </Link>
        )}
      </div>
    </section>
  );
}
