import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { assertScheduleEditable } from '@/lib/scheduling/scheduleWorkflow';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

// GET: List all activities for a schedule
// POST: Create a new activity
async function _rls_GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await verifyApiSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: projectId } = await params;
    const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'READ');
    if (!access.allowed) {
      return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
    }

    const schedule = await prisma.projectSchedule.findFirst({
      where: { projectId },
      include: {
        activities: {
          include: {
            wbs: true,
            assignedTo: { select: { id: true, name: true, email: true } },
            boqAllocations: { include: { awardedBoqItem: { select: { id: true, itemCode: true, description: true } } } },
            predecessors: true,
            successors: true
          },
          orderBy: { createdAt: 'asc' }
        },
        wbsNodes: { orderBy: { orderIndex: 'asc' } },
        dependencies: true
      }
    });

    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    }

    return NextResponse.json({ schedule });
  } catch (error: any) {
    console.error('Error fetching activities:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

async function _rls_POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await verifyApiSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: projectId } = await params;
    const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'CREATE');
    if (!access.allowed) {
      return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
    }

    const body = await req.json();
    const { name, activityCode, description, wbsId, plannedDuration, plannedStartDate, plannedFinishDate, unit, plannedQuantity } = body;

    const schedule = await prisma.projectSchedule.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' }
    });

    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found for this project' }, { status: 404 });
    }

    assertScheduleEditable(schedule);

    const activity = await prisma.scheduleActivity.create({
      data: {
        scheduleId: schedule.id,
        name,
        activityCode: activityCode || null,
        description: description || null,
        wbsId: wbsId || null,
        plannedDuration: plannedDuration || 0,
        plannedStartDate: plannedStartDate ? new Date(plannedStartDate) : null,
        plannedFinishDate: plannedFinishDate ? new Date(plannedFinishDate) : null,
        unit: unit || null,
        plannedQuantity: plannedQuantity || 0,
        status: 'NOT_STARTED'
      },
      include: {
        wbs: true,
        predecessors: true,
        successors: true
      }
    });

    return NextResponse.json({ success: true, activity });
  } catch (error: any) {
    console.error('Error creating activity:', error);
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
