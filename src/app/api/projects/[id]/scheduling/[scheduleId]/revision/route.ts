import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { NextResponse } from 'next/server';
import { createNewScheduleRevision } from '@/lib/scheduling/scheduleRevision';
import { getSessionActor, checkSchedulingAccess } from '@/lib/scheduling/authUtils';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

export async function POST(req: Request, context: { params: Promise<{ id: string; scheduleId: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id: projectId, scheduleId } = await context.params;

  try {
    return await executeAuthorizedGate9dScheduleMutation(
      { projectId, actorUserId: session.id, actorSessionVersion: session.sessionVersion, action: 'CREATE' },
      async () => {
        const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'EDIT');
        if (!access.allowed) {
          return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
        }

        const body = await req.json();
        const { expectedRowVersion, reason } = body;

        const actor = await getSessionActor();
        const pbac = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canRevise');
        if (!pbac.allowed) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const newSchedule = await createNewScheduleRevision({
          projectId,
          parentScheduleId: scheduleId,
          actorId: actor.id,
          reason,
          expectedRowVersion,
        });

        return NextResponse.json({ success: true, scheduleId: newSchedule.id });
      }
    );
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('Access Denied') || msg.includes('DENIED') || msg.includes('Unauthorized')) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg === 'SCHEDULE_VERSION_CONFLICT') {
      return NextResponse.json({ error: 'SCHEDULE_VERSION_CONFLICT' }, { status: 409 });
    }
    if (msg === 'REVISION_REASON_REQUIRED') {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    return NextResponse.json({ error: msg || 'Failed to create schedule revision' }, { status: 500 });
  }
}
