'use client';

import { useEffect, useState } from 'react';

export function OfflineSyncIndicator({ pendingCount = 0 }: { pendingCount?: number }) {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  return (
    <span
      title={online ? 'Connected — background sync ready' : 'Offline — field drafts saved locally'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        borderRadius: 999,
        border: `1px solid ${online ? 'rgba(16,185,129,0.45)' : 'rgba(245,158,11,0.45)'}`,
        backgroundColor: online ? 'rgba(6,78,59,0.5)' : 'rgba(120,53,15,0.5)',
        color: online ? '#6ee7b7' : '#fde68a',
        padding: '3px 10px',
        fontSize: '0.72rem',
        fontWeight: 600,
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          backgroundColor: online ? '#34d399' : '#fbbf24',
        }}
      />
      {online ? 'Online' : 'Offline PWA'}
      {pendingCount > 0 ? ` · ${pendingCount} queued` : ''}
    </span>
  );
}
