'use client';

import { useEffect, useState } from 'react';

interface ActiveGrant {
  id: string;
  reasonCode: string;
  scopeType: string;
  expiresAt: string;
}

export function BreakGlassBanner({ isSandbox = false }: { isSandbox?: boolean }) {
  const [grants, setGrants] = useState<ActiveGrant[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/api/security/break-glass', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.success && Array.isArray(data.activeGrants)) {
          setGrants(data.activeGrants);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!isSandbox && grants.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {isSandbox && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'rgba(245,158,11,0.16)',
            borderBottom: '1px solid rgba(245,158,11,0.45)',
            padding: '6px 16px',
            fontSize: '0.78rem',
            color: '#fde68a',
            fontWeight: 600,
          }}
        >
          <span>
            DEMO MODE SANDBOX — Synthetic training workspace isolated from live contractor ledgers &amp; numbering.
          </span>
        </div>
      )}
      {grants.map((g) => (
        <div
          key={g.id}
          role="alert"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            backgroundColor: 'rgba(244,63,94,0.16)',
            borderBottom: '1px solid rgba(244,63,94,0.45)',
            padding: '6px 16px',
            fontSize: '0.78rem',
            color: '#fecdd3',
          }}
        >
          <span>
            <strong>TEMPORARY SUPPORT ACCESS ACTIVE ({g.scopeType})</strong> · Reason: {g.reasonCode} · Expires:{' '}
            {new Date(g.expiresAt).toLocaleString()}
          </span>
          <a href="/settings" style={{ color: '#ffffff', textDecoration: 'underline' }}>
            Manage / Revoke
          </a>
        </div>
      ))}
    </div>
  );
}
