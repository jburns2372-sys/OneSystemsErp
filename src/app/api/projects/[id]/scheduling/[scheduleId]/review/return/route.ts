import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { NextResponse } from 'next/server';
import { returnScheduleForRevision } from '@/lib/scheduling/scheduleWorkflow';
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
      { projectId, actorUserId: session.id, actorSessionVersion: session.sessionVersion, action: 'RETURN_FOR_CORRECTION' },
      async () => {
        const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'RETURN_FOR_CORRECTION');
        if (!access.allowed) {
          return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
        }

        const body = await req.json();
        const { expectedRowVersion, reason } = body;

        const actor = await getSessionActor();
        const pbac = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canReturnForCorrection');
        if (!pbac.allowed) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const result = await returnScheduleForRevision({
          projectId,
          scheduleId,
          actorId: actor.id,
          actorRoleSnapshot: pbac.projectRole,
          reason,
          expectedRowVersion,
        });

        return NextResponse.json({ success: true, schedule: result });
      }
    );
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('Unauthorized') || msg.includes('DENIED') || msg.includes('Access Denied')) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg === 'REASON_REQUIRED') {
      return NextResponse.json({ error: 'A clear reason is required to return the schedule for correction.' }, { status: 400 });
    }
    if (msg === 'SCHEDULE_VERSION_CONFLICT' || msg.includes('INVALID_WORKFLOW_TRANSITION')) {
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    return NextResponse.json({ error: msg || 'Failed to return schedule' }, { status: 500 });
  }
}
