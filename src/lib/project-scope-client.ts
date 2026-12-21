'use client';

import { useEffect, useState } from 'react';

const SCOPE_STORAGE_KEY = 'oserp_active_project_scope_v1';
const SCOPE_CHANNEL_NAME = 'oserp-project-scope-sync';

const dirtyForms = new Map<string, string>();

/**
 * Registers a transaction form as having unsaved edits so switching active project
 * in Topbar or Executive selector warns the user before discarding unsaved work.
 */
export function setDirtyProjectForm(formKey: string, isDirty: boolean, label?: string): void {
  if (isDirty) {
    dirtyForms.set(formKey, label || 'an open transaction form');
  } else {
    dirtyForms.delete(formKey);
  }
}

export function getDirtyProjectFormLabels(): string[] {
  return Array.from(dirtyForms.values());
}

export function confirmProjectScopeSwitchIfDirty(): boolean {
  if (typeof window === 'undefined') return true;
  if (dirtyForms.size === 0) return true;
  const labels = Array.from(dirtyForms.values()).join(', ');
  return window.confirm(
    `You have unsaved changes in ${labels}. Switching the active project scope may discard your unsaved transaction data. Continue?`
  );
}

/**
 * Broadcasts an authorized project scope change across all open browser tabs.
 */
export function broadcastProjectScopeChange(nextScope: string): void {
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify({ scope: nextScope, ts: Date.now() });
  try {
    window.localStorage.setItem(SCOPE_STORAGE_KEY, payload);
  } catch {
    // Ignore restricted storage contexts
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SCOPE_CHANNEL_NAME);
      ch.postMessage({ scope: nextScope, ts: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore browsers without BroadcastChannel
  }
}

/**
 * Multi-tab & stale-form guard hook for project-bound transaction creation forms.
 * Detects if another tab or navigation switches away from `boundProjectId` and
 * flags `scopeDrifted = true` so the form blocks submission to the wrong project.
 */
export function useProjectScopeGuard(
  boundProjectId: string | null | undefined,
  options?: { formKey?: string; formLabel?: string; isDirty?: boolean }
): { scopeDrifted: boolean; newScopeValue: string | null } {
  const [driftedTo, setDriftedTo] = useState<string | null>(null);

  useEffect(() => {
    if (!options?.formKey) return;
    setDirtyProjectForm(options.formKey, Boolean(options.isDirty), options.formLabel);
    return () => {
      setDirtyProjectForm(options.formKey!, false);
    };
  }, [options?.formKey, options?.formLabel, options?.isDirty]);

  useEffect(() => {
    if (!boundProjectId || typeof window === 'undefined') return;

    const handleIncomingScope = (incomingScope: string) => {
      if (incomingScope && incomingScope !== boundProjectId) {
        setDriftedTo(incomingScope);
      } else if (incomingScope === boundProjectId) {
        setDriftedTo(null);
      }
    };

    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== SCOPE_STORAGE_KEY || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue);
        if (typeof parsed?.scope === 'string') {
          handleIncomingScope(parsed.scope);
        }
      } catch {
        // ignore malformed event
      }
    };

    window.addEventListener('storage', onStorage);
    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(SCOPE_CHANNEL_NAME);
        ch.onmessage = (ev) => {
          if (typeof ev.data?.scope === 'string') {
            handleIncomingScope(ev.data.scope);
          }
        };
      }
    } catch {
      ch = null;
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      if (ch) ch.close();
    };
  }, [boundProjectId]);

  return { scopeDrifted: driftedTo !== null, newScopeValue: driftedTo };
}
