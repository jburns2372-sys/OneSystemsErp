import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { startTechnicalReview } from '@/lib/services/schedule-workflow.service';
import { getSessionActor, checkSchedulingAccess } from '@/lib/scheduling/authUtils';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

async function _rls_POST(req: Request, { params }: { params: Promise<{ id: string, scheduleId: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const _authParams = await params;
  const access = await checkUserAccess(session.id, _authParams.id, 'Scheduling', 'REVIEW');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    const { id: projectId, scheduleId } = await params;
    const body = await req.json();
    const { expectedRowVersion } = body;

    const actor = await getSessionActor();
    const access = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canReview');

    if (!access.allowed) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const user = await import('@/lib/prisma').then(m => m.prisma.user.findUnique({ where: { id: actor.id } }));
    const opSession = {
      userId: user!.id,
      email: user!.email || '',
      sessionVersion: user!.sessionVersion ?? 0,
      accountActive: user!.status === 'ACTIVE',
      accountLocked: false,
      mustChangePassword: user!.mustChangePassword || false
    };
    const idempotencyKey = `START_TECHNICAL_REVIEW:${scheduleId}:${expectedRowVersion}:${actor.id}`;

    const result = await startTechnicalReview(
      projectId,
      scheduleId,
      expectedRowVersion,
      idempotencyKey,
      opSession
    );

    return NextResponse.json({ success: true, schedule: result.transition });

  } catch (error: any) {
    if (error.name === 'AuthorizationError' || String(error.message || '').includes('not authorized')) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error.message === 'SCHEDULE_VERSION_CONFLICT') {
      return NextResponse.json({ error: 'SCHEDULE_VERSION_CONFLICT' }, { status: 409 });
    }
    console.error('Error starting review:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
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
