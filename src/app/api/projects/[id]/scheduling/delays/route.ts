import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

async function _rls_GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const _authParams = await params;
  const access = await checkUserAccess(session.id, _authParams.id, 'Scheduling', 'READ');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    const { id: projectId } = await params;
    const schedule = await prisma.projectSchedule.findFirst({
      where: { projectId },
      include: {
        delayRecords: {
          include: {
            activity: { select: { name: true, activityCode: true } }
          },
          orderBy: { createdAt: 'desc' }
        }
      }
    });

    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    }

    return NextResponse.json({ delays: schedule.delayRecords });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

async function _rls_POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const _authParams = await params;
  const access = await checkUserAccess(session.id, _authParams.id, 'Scheduling', 'EDIT');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    const { id: projectId } = await params;
    const body = await req.json();
    const { activityId, delayStartDate, delayEndDate, delayDays, category, cause, impactToCriticalPath } = body;

    const schedule = await prisma.projectSchedule.findFirst({
      where: { projectId }
    });

    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    }

    const delayRecord = await prisma.scheduleDelayRecord.create({
      data: {
        scheduleId: schedule.id,
        activityId,
        delayStartDate: new Date(delayStartDate),
        delayEndDate: delayEndDate ? new Date(delayEndDate) : null,
        delayDays: delayDays || 0,
        category,
        cause,
        impactToCriticalPath: impactToCriticalPath || false,
        approvalStatus: 'PENDING'
      },
      include: {
        activity: { select: { name: true, activityCode: true } }
      }
    });

    return NextResponse.json({ success: true, delayRecord });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}


export async function GET(req: any, context: any) {
  const __rlsSession = await verifyApiSession();
  if (!__rlsSession) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const __rlsParams = await context.params;
  if (!__rlsParams?.id) {
    return _rls_GET(req, context);
  }
  return withUboqRlsContext(
    { userId: __rlsSession.id, sessionVersion: __rlsSession.sessionVersion, projectId: __rlsParams.id },
    () => _rls_GET(req, context)
  );
}

export async function POST(req: any, context: any) {
  const __rlsSession = await verifyApiSession();
  if (!__rlsSession) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const __rlsParams = await context.params;
  if (!__rlsParams?.id) {
    return _rls_POST(req, context);
  }
  try {
    return await executeAuthorizedGate9dScheduleMutation(
      { projectId: __rlsParams.id, actorUserId: __rlsSession.id, actorSessionVersion: __rlsSession.sessionVersion, action: 'CREATE' },
      () => _rls_POST(req, context)
    );
  } catch (err: any) {
    if (String(err?.message || '').includes('Access Denied') || String(err?.message || '').includes('SCHEDULING_ACCESS_DENIED')) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    throw err;
  }
}
