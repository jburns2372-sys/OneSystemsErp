import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyApiSession, verifyOperationalSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { computeLiveWorkingScheduleForProject } from '@/lib/scheduling/live-schedule-engine';
import { studyProjectDocumentsForScheduling } from '@/lib/scheduling/document-intelligence-study';

async function handleLive(req: Request, projectId: string, session: { id: string; sessionVersion: number }) {
  const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'VIEW');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  const url = new URL(req.url);
  const scheduleId = url.searchParams.get('scheduleId') || undefined;
  const reportingDateParam = url.searchParams.get('reportingDate');
  const reportingDate = reportingDateParam ? new Date(reportingDateParam) : new Date();
  if (Number.isNaN(reportingDate.getTime())) {
    return NextResponse.json({ error: 'Invalid reportingDate parameter.' }, { status: 400 });
  }

  const [study, live] = await Promise.all([
    studyProjectDocumentsForScheduling(prisma, projectId),
    computeLiveWorkingScheduleForProject(prisma, projectId, scheduleId, reportingDate),
  ]);

  return NextResponse.json({
    success: true,
    study,
    live,
    syncedAt: live?.lastSyncedAt ?? null,
  });
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const session = await verifyApiSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id: projectId } = await context.params;
  try {
    return await withUboqRlsContext(
      { userId: session.id, sessionVersion: session.sessionVersion, projectId },
      () => handleLive(req, projectId, session)
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to compute live schedule' }, { status: 500 });
  }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  if (req.headers.get('x-schedule-reconcile') === '1') {
    const actor = await verifyOperationalSession();
    const allowReconcileEnv =
      process.env.VERCEL_ENV === 'preview' ||
      (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_TRAINING_MODE === 'true');
    if (!actor || !allowReconcileEnv ||
        actor.userId !== process.env.SCHEDULE_SYNC_ACTOR_ID ||
        (await cookies()).get('simulatedRole')?.value) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const { id: projectId } = await context.params;
    try {
      return await withUboqRlsContext(
        { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
        async () => {
          const access = await checkUserAccess(actor.userId, projectId, 'Scheduling', 'VIEW');
          if (!access.allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
          const baseline = await prisma.projectSchedule.findFirst({
            where: { projectId, workflowStatus: 'ACTIVE_BASELINE' },
            orderBy: { revisionNumber: 'desc' }, select: { id: true },
          });
          const current = await computeLiveWorkingScheduleForProject(prisma, projectId, undefined, new Date(), actor.userId);
          const active = baseline && current?.scheduleId !== baseline.id
            ? await computeLiveWorkingScheduleForProject(prisma, projectId, baseline.id, new Date(), actor.userId)
            : current;
          if (!current || !active || [current, active].some(p => p.freshness.status !== 'FRESH')) {
            throw new Error('Incomplete snapshot');
          }
          return NextResponse.json({ verified: true, asOf: current.lastSyncedAt });
        }
      );
    } catch {
      return NextResponse.json({ error: 'Reconciliation pending' }, { status: 503 });
    }
  }
  const session = await verifyApiSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id: projectId } = await context.params;
  try {
    return await withUboqRlsContext(
      { userId: session.id, sessionVersion: session.sessionVersion, projectId },
      () => handleLive(req, projectId, session)
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to refresh live schedule' }, { status: 500 });
  }
}
