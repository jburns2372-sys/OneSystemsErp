import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import type { prisma } from '@/lib/prisma';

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
  sourceDigest?: string;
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

type Store = Pick<typeof prisma, 'auditLog'>;
const moduleName = 'LIVE_SCHEDULE_SYNC';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function staleSchedule(): ProjectScheduleFreshnessState {
  return { status: 'STALE', lastImpactEvent: null, lastImpactSourceId: null,
    lastImpactAt: null, lastSyncedAt: null, pendingEventCount: 0, recentEvents: [] };
}

// Notifications are hints. The worker always scans authoritative inputs, including
// commits whose request died before this post-commit hook could run.
export async function notifyProjectScheduleImpact(input: ScheduleImpactEventInput,
  options?: { skipRevalidate?: boolean; store?: Store }) {
  const freshness = staleSchedule();
  let accepted = false;
  let duplicate = false;
  const projectId = input.projectId.trim();
  if (!projectId || !input.sourceId) return { accepted, duplicate, freshness };
  try {
    const db = options?.store ?? (await import('@/lib/prisma')).prisma;
    const key = digest([projectId, input.eventType, input.sourceId, input.idempotencyKey ?? input.occurredAt]);
    await db.auditLog.create({ data: {
      id: 'impact-' + key, moduleName, transactionId: projectId, actionType: 'IMPACT',
      newValue: JSON.stringify({ eventType: input.eventType, sourceId: input.sourceId }),
    } });
    accepted = true;
    freshness.lastImpactEvent = input.eventType;
    freshness.pendingEventCount = 1;
  } catch (e) {
    duplicate = (e as { code?: string })?.code === 'P2002';
  }
  if (!options?.skipRevalidate) {
    try {
      revalidatePath('/projects/' + projectId + '/scheduling');
      revalidatePath('/projects/' + projectId);
    } catch { /* periodic reconciliation is independent of Next's request cache */ }
  }
  return { accepted, duplicate, freshness };
}

// Only a completed worker calculation publishes an append-only receipt. A page
// read must match its own authorized source snapshot, schedule and reporting day.
export async function verifyProjection(db: Store, projectId: string, scheduleId: string,
  inputs: unknown, workerId?: string): Promise<ProjectScheduleFreshnessState> {
  const where = { moduleName, transactionId: projectId };
  const state = staleSchedule();
  const impacts = await db.auditLog.findMany({
    where: { ...where, actionType: 'IMPACT' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 10, select: { id: true, newValue: true, createdAt: true },
  });
  state.recentEvents = impacts.map(row => {
    const { eventType, sourceId } = JSON.parse(row.newValue ?? '{}');
    return { idempotencyKey: row.id, eventType, sourceId, occurredAt: row.createdAt.toISOString() };
  });
  const last = state.recentEvents[0];
  state.lastImpactEvent = last?.eventType ?? null;
  state.lastImpactSourceId = last?.sourceId ?? null;
  state.lastImpactAt = last?.occurredAt ?? null;
  const actionType = 'VERIFIED:' + scheduleId;
  const previous = await db.auditLog.findFirst({
    where: { ...where, actionType }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, createdAt: true, newValue: true },
  });
  state.sourceDigest = digest([inputs, impacts.map(row => row.id)]);
  let receipt = previous;
  if (workerId && previous?.newValue !== state.sourceDigest) {
    receipt = await db.auditLog.create({ data: {
      ...where, actionType, userId: workerId, newValue: state.sourceDigest,
      id: 'projection-' + digest([projectId, scheduleId, previous?.id, state.sourceDigest]),
    } });
  }
  state.lastSyncedAt = receipt?.createdAt.toISOString() ?? null;
  if (receipt && receipt.newValue === state.sourceDigest) state.status = 'FRESH';
  else state.pendingEventCount = await db.auditLog.count({
    where: { ...where, actionType: 'IMPACT', ...(previous && { createdAt: { gt: previous.createdAt } }) },
  });
  return state;
}
