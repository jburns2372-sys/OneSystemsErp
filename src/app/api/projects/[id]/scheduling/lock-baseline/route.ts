import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

async function _rls_POST() {
  return NextResponse.json({
    error: 'LEGACY_BASELINE_ROUTE_REMOVED',
    message: 'Direct baseline locking is no longer supported.'
  }, { status: 410 });
}


export async function POST(req: any, context: any) {
  const __rlsSession = await verifyApiSession();
  if (!__rlsSession) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const __rlsParams = await context.params;
  if (!__rlsParams?.id) {
    return _rls_POST();
  }
  return withUboqRlsContext(
    { userId: __rlsSession.id, sessionVersion: __rlsSession.sessionVersion, projectId: __rlsParams.id },
    () => _rls_POST()
  );
}
