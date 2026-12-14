import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyApiSession } from '@/lib/dal/auth';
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
    syncedAt: new Date().toISOString(),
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
