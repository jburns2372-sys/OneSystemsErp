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
    <div className="space-y-1">
      {isSandbox && (
        <div
          role="status"
          className="flex items-center justify-between bg-amber-500/15 border-b border-amber-500/40 px-4 py-1.5 text-xs text-amber-200"
        >
          <span className="font-semibold">
            DEMO MODE SANDBOX — Synthetic training workspace isolated from live contractor ledgers &amp; numbering.
          </span>
        </div>
      )}
      {grants.map((g) => (
        <div
          key={g.id}
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 bg-rose-500/15 border-b border-rose-500/40 px-4 py-1.5 text-xs text-rose-200"
        >
          <span>
            <strong>TEMPORARY SUPPORT ACCESS ACTIVE ({g.scopeType})</strong> · Reason: {g.reasonCode} · Expires:{' '}
            {new Date(g.expiresAt).toLocaleString()}
          </span>
          <a href="/settings" className="underline hover:text-white">
            Manage / Revoke
          </a>
        </div>
      ))}
    </div>
  );
}
