/**
 * Automatic Event-Driven Live Schedule Synchronization Orchestrator
 *
 * Provides transaction-aware, idempotent, project-concurrency-guarded schedule
 * recalculation and freshness tracking when operational ERP transactions commit:
 *  - Accomplishment approval / rejection / reversal
 *  - Variation Order approval
 *  - Project timeline updates
 *  - Purchase Order issuance, Delivery acceptance, Material Issuance & Returns
 *
 * Strictly NEVER mutates locked Original or Current Approved Baselines.
 * Stores freshness metadata cleanly in-process (per project) and triggers Next.js
 * cache revalidation so the Live Working Schedule reflects committed transactions
 * automatically without manual recalculation clicks.
 */

import { revalidatePath } from 'next/cache';

export type ScheduleImpactEventType =
  | 'ACCOMPLISHMENT_APPROVED'
  | 'ACCOMPLISHMENT_REJECTED'
  | 'VARIATION_ORDER_APPROVED'
  | 'PROJECT_TIMELINE_UPDATED'
  | 'PURCHASE_ORDER_COMMITTED'
  | 'DELIVERY_ACCEPTED'
  | 'MATERIAL_ISSUED'
  | 'MATERIAL_RETURNED'
  | 'EQUIPMENT_STATUS_UPDATED'
  | 'SCHEDULE_MANUAL_REFRESH';

export interface ScheduleImpactEventInput {
  projectId: string;
  eventType: ScheduleImpactEventType;
  sourceId: string;
  occurredAt?: Date | string;
  idempotencyKey?: string;
}

export interface ProjectScheduleFreshnessState {
  status: 'FRESH' | 'STALE';
  lastImpactEvent: ScheduleImpactEventType | null;
  lastImpactSourceId: string | null;
  lastImpactAt: string | null;
  lastSyncedAt: string | null;
  pendingEventCount: number;
  recentEvents: Array<{
    idempotencyKey: string;
    eventType: ScheduleImpactEventType;
    sourceId: string;
    occurredAt: string;
  }>;
}

interface InternalProjectSyncState {
  lastImpactEvent: ScheduleImpactEventType | null;
  lastImpactSourceId: string | null;
  lastImpactAtMs: number | null;
  lastSyncedAtMs: number | null;
  pendingEventCount: number;
  seenKeys: Set<string>;
  recentEvents: Array<{
    idempotencyKey: string;
    eventType: ScheduleImpactEventType;
    sourceId: string;
    occurredAt: string;
  }>;
  inFlight: Promise<void> | null;
}

const MAX_PROJECTS_TRACKED = 500;
const MAX_SEEN_KEYS_PER_PROJECT = 200;

const globalForScheduleSync = globalThis as unknown as {
  __oserpScheduleSyncState?: Map<string, InternalProjectSyncState>;
};

function getSyncMap(): Map<string, InternalProjectSyncState> {
  if (!globalForScheduleSync.__oserpScheduleSyncState) {
    globalForScheduleSync.__oserpScheduleSyncState = new Map<string, InternalProjectSyncState>();
  }
  return globalForScheduleSync.__oserpScheduleSyncState;
}

function getOrCreateState(projectId: string): InternalProjectSyncState {
  const map = getSyncMap();
  let state = map.get(projectId);
  if (!state) {
    if (map.size >= MAX_PROJECTS_TRACKED) {
      const oldestKey = map.keys().next().value;
      if (oldestKey) map.delete(oldestKey);
    }
    state = {
      lastImpactEvent: null,
      lastImpactSourceId: null,
      lastImpactAtMs: null,
      lastSyncedAtMs: null,
      pendingEventCount: 0,
      seenKeys: new Set<string>(),
      recentEvents: [],
      inFlight: null,
    };
    map.set(projectId, state);
  }
  return state;
}

/**
 * Records a committed operational impact event idempotently, queues a safe
 * concurrency-guarded cache revalidation for the project's Live Working Schedule,
 * and marks projection freshness cleanly. Never throws back into business transactions.
 */
export async function notifyProjectScheduleImpact(
  input: ScheduleImpactEventInput,
  options?: { skipRevalidate?: boolean; onSync?: () => Promise<void> }
): Promise<{ accepted: boolean; duplicate: boolean; freshness: ProjectScheduleFreshnessState }> {
  const projectId = String(input.projectId || '').trim();
  if (!projectId) {
    return {
      accepted: false,
      duplicate: false,
      freshness: {
        status: 'FRESH',
        lastImpactEvent: null,
        lastImpactSourceId: null,
        lastImpactAt: null,
        lastSyncedAt: null,
        pendingEventCount: 0,
        recentEvents: [],
      },
    };
  }

  const state = getOrCreateState(projectId);
  const occurredDate = input.occurredAt ? new Date(input.occurredAt) : new Date();
  const occurredMs = Number.isNaN(occurredDate.getTime()) ? Date.now() : occurredDate.getTime();
  const idempotencyKey =
    input.idempotencyKey || `${input.eventType}:${input.sourceId}:${Math.floor(occurredMs / 1000)}`;

  if (state.seenKeys.has(idempotencyKey)) {
    return {
      accepted: false,
      duplicate: true,
      freshness: getProjectScheduleFreshness(projectId),
    };
  }

  if (state.seenKeys.size >= MAX_SEEN_KEYS_PER_PROJECT) {
    const first = state.seenKeys.values().next().value;
    if (first) state.seenKeys.delete(first);
  }
  state.seenKeys.add(idempotencyKey);
  state.lastImpactEvent = input.eventType;
  state.lastImpactSourceId = input.sourceId;
  state.lastImpactAtMs = occurredMs;
  state.pendingEventCount += 1;
  state.recentEvents = [
    {
      idempotencyKey,
      eventType: input.eventType,
      sourceId: input.sourceId,
      occurredAt: new Date(occurredMs).toISOString(),
    },
    ...state.recentEvents,
  ].slice(0, 10);

  // Project-level concurrency guard: serialize async sync callbacks for the same project
  const runSync = async () => {
    try {
      if (options?.onSync) {
        await options.onSync();
        markProjectScheduleSynced(projectId);
      }
      if (!options?.skipRevalidate) {
        try {
          revalidatePath(`/projects/${projectId}/scheduling`);
          revalidatePath(`/projects/${projectId}`);
        } catch {
          // Non-Next test / CLI runtime — safe to ignore
        }
      }
    } catch {
      // Leave status as STALE so the UI surfaces the pending refresh transparently
    }
  };

  if (state.inFlight) {
    state.inFlight = state.inFlight.then(runSync).catch(() => {});
  } else {
    state.inFlight = runSync().finally(() => {
      if (state.inFlight) state.inFlight = null;
    });
  }

  await state.inFlight;
  return {
    accepted: true,
    duplicate: false,
    freshness: getProjectScheduleFreshness(projectId),
  };
}

/**
 * Called whenever Live Working Schedule recalculates cleanly from authoritative DB records.
 */
export function markProjectScheduleSynced(projectId: string, syncedAt: Date = new Date()): ProjectScheduleFreshnessState {
  const state = getOrCreateState(projectId);
  const nowMs = syncedAt.getTime();
  state.lastSyncedAtMs = nowMs;
  if (!state.lastImpactAtMs || nowMs >= state.lastImpactAtMs) {
    state.pendingEventCount = 0;
  }
  return getProjectScheduleFreshness(projectId);
}

/**
 * Returns the live freshness/staleness state for a project's schedule projection.
 */
export function getProjectScheduleFreshness(projectId: string): ProjectScheduleFreshnessState {
  const state = getSyncMap().get(projectId);
  if (!state) {
    return {
      status: 'FRESH',
      lastImpactEvent: null,
      lastImpactSourceId: null,
      lastImpactAt: null,
      lastSyncedAt: null,
      pendingEventCount: 0,
      recentEvents: [],
    };
  }
  const isStale =
    state.lastImpactAtMs !== null &&
    (state.lastSyncedAtMs === null || state.lastImpactAtMs > state.lastSyncedAtMs);

  return {
    status: isStale ? 'STALE' : 'FRESH',
    lastImpactEvent: state.lastImpactEvent,
    lastImpactSourceId: state.lastImpactSourceId,
    lastImpactAt: state.lastImpactAtMs ? new Date(state.lastImpactAtMs).toISOString() : null,
    lastSyncedAt: state.lastSyncedAtMs ? new Date(state.lastSyncedAtMs).toISOString() : null,
    pendingEventCount: isStale ? state.pendingEventCount : 0,
    recentEvents: state.recentEvents,
  };
}

/** Test-only helper to reset in-memory sync state deterministically */
export function resetProjectScheduleSyncStateForTests(projectId?: string): void {
  const map = getSyncMap();
  if (projectId) map.delete(projectId);
  else map.clear();
}
