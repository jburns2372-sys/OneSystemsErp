/**
 * Section 63 V2.1 — Workstream 63.9 Offline-Capable Mobile PWA Field Capture
 * Tenant- and user-isolated offline draft persistence with photo size caps,
 * conflict detection (never silent last-write-wins), and immediate logout/switch purge.
 */

export type OfflineDraftType =
  | 'ACCOMPLISHMENT'
  | 'MRF'
  | 'DELIVERY_RECEIPT'
  | 'INSPECTION_CHECKLIST';

export interface OfflineFieldPhoto {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly capturedAtIso: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly dataUrl: string;
}

export interface OfflineFieldDraft {
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly projectId: string;
  readonly draftType: OfflineDraftType;
  readonly baseVersion: number;
  readonly payload: Record<string, unknown>;
  readonly photos: OfflineFieldPhoto[];
  readonly createdAtIso: string;
  readonly syncStatus: 'PENDING' | 'SYNCING' | 'CONFLICT' | 'FAILED';
  readonly lastError?: string;
}

export const MAX_OFFLINE_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB post-compression limit
const STORAGE_PREFIX = 'sec63_offline_drafts:';

export function buildOfflineScopeKey(tenantId: string, userId: string): string {
  return `${STORAGE_PREFIX}${tenantId}:${userId}`;
}

export function validateOfflinePhotoSize(byteSize: number): { ok: boolean; error?: string } {
  if (!Number.isFinite(byteSize) || byteSize <= 0 || byteSize > MAX_OFFLINE_PHOTO_BYTES) {
    return {
      ok: false,
      error: `Compressed offline photo must be <= ${Math.round(MAX_OFFLINE_PHOTO_BYTES / (1024 * 1024))} MB.`,
    };
  }
  return { ok: true };
}

/**
 * Conflict detector: prevents silent last-write-wins overwrites of finalized or newer server records.
 */
export function evaluateOfflineSyncConflict(params: {
  draftBaseVersion: number;
  serverCurrentVersion: number;
  serverRecordFinalized: boolean;
}): { canSync: boolean; reason?: string } {
  if (params.serverRecordFinalized) {
    return {
      canSync: false,
      reason: 'CONFLICT_FINALIZED_RECORD: Server record is already finalized and cannot be overwritten by an offline draft.',
    };
  }
  if (params.serverCurrentVersion > params.draftBaseVersion) {
    return {
      canSync: false,
      reason: `CONFLICT_STALE_VERSION: Server version (${params.serverCurrentVersion}) is newer than offline draft base (${params.draftBaseVersion}).`,
    };
  }
  return { canSync: true };
}

export function listOfflineDrafts(tenantId: string, userId: string): OfflineFieldDraft[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(buildOfflineScopeKey(tenantId, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineDraft(draft: OfflineFieldDraft): OfflineFieldDraft[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const existing = listOfflineDrafts(draft.tenantId, draft.userId);
  const next = [
    ...existing.filter((d) => d.idempotencyKey !== draft.idempotencyKey),
    draft,
  ];
  window.localStorage.setItem(
    buildOfflineScopeKey(draft.tenantId, draft.userId),
    JSON.stringify(next)
  );
  return next;
}

/**
 * Immediately purges all tenant-scoped offline field drafts & local caches on logout,
 * session expiration, revocation, or unauthorized account switch (Section 17.5).
 */
export function purgeOfflineFieldDrafts(tenantId?: string, userId?: string): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  let removed = 0;
  if (tenantId && userId) {
    const key = buildOfflineScopeKey(tenantId, userId);
    if (window.localStorage.getItem(key) !== null) {
      window.localStorage.removeItem(key);
      removed += 1;
    }
    return removed;
  }
  const keysToRemove: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const k = window.localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) keysToRemove.push(k);
  }
  for (const k of keysToRemove) {
    window.localStorage.removeItem(k);
    removed += 1;
  }
  return removed;
}
