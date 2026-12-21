import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { NextResponse } from 'next/server';
import { rejectSchedule } from '@/lib/scheduling/scheduleWorkflow';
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
      { projectId, actorUserId: session.id, actorSessionVersion: session.sessionVersion, action: 'REJECT' },
      async () => {
        const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'REJECT');
        if (!access.allowed) {
          return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
        }

        const body = await req.json();
        const { expectedRowVersion, reason } = body;

        const actor = await getSessionActor();
        const pbac = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canReject');
        if (!pbac.allowed) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const result = await rejectSchedule({
          projectId,
          scheduleId,
          actorId: actor.id,
          reason,
          expectedRowVersion,
        });

        return NextResponse.json({ success: true, schedule: result });
      }
    );
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('Access Denied') || msg.includes('DENIED') || msg.includes('Unauthorized')) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg === 'SCHEDULE_VERSION_CONFLICT' || msg.includes('INVALID_WORKFLOW_TRANSITION')) {
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    return NextResponse.json({ error: msg || 'Failed to reject schedule' }, { status: 500 });
  }
}
