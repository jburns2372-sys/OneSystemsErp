'use client';

import React, { useEffect } from 'react';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export default function GlobalAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Application route error boundary triggered:', error?.digest || 'unexpected');
  }, [error]);

  return (
    <div style={{ padding: '24px', maxWidth: '720px', margin: '0 auto' }}>
      <AccessRestrictedScreen
        title="SCREEN UNAVAILABLE"
        message="An unexpected error occurred while loading this page. Your saved data is unchanged. Return to the previous screen or retry."
        variant="dark"
        fallbackHref="/"
        fallbackLabel="Main ERP"
      />
      <div style={{ textAlign: 'center', marginTop: '12px' }}>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            minHeight: '44px',
            padding: '8px 16px',
            borderRadius: '8px',
            border: '1px solid var(--glass-border)',
            backgroundColor: 'transparent',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            fontWeight: 600,
          }}
        >
          Retry Loading Page
        </button>
      </div>
    </div>
  );
}
