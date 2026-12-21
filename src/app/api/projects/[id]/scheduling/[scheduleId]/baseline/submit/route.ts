import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { executeFinalBaselineRecommendationMutation } from '@/lib/services/schedule-gateway';
import { getSessionActor, checkSchedulingAccess } from '@/lib/scheduling/authUtils';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

async function _rls_POST(req: Request, { params }: { params: Promise<{ id: string, scheduleId: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const _authParams = await params;
  const access = await checkUserAccess(session.id, _authParams.id, 'Scheduling', 'APPROVE');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    const { id: projectId, scheduleId } = await params;
    const body = await req.json();
    const { expectedRowVersion } = body;

    const actor = await getSessionActor();
    const pbac = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canApprove');

    if (!pbac.allowed) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const result = await executeFinalBaselineRecommendationMutation({
      projectId,
      scheduleId,
      expectedRowVersion,
      actorUserId: actor.id,
      actorRoleSnapshot: pbac.projectRole || '',
      actorNameSnapshot: actor.name || 'Unknown'
    });

    return NextResponse.json({ success: true, schedule: result });

  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('Unauthorized') || msg.includes('SELF_APPROVAL_DENIED')) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg === 'SCHEDULE_VERSION_CONFLICT' || msg.includes('Concurrency') || msg.includes('Missing prerequisite approvals') || msg.includes('Invalid status')) {
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    console.error('Error submitting for baseline approval:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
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
  return withUboqRlsContext(
    { userId: __rlsSession.id, sessionVersion: __rlsSession.sessionVersion, projectId: __rlsParams.id },
    () => _rls_POST(req, context)
  );
}
