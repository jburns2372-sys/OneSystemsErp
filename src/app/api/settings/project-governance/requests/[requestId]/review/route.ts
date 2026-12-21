import { NextResponse } from 'next/server';
import { GovernanceError, reviewOrExecuteLifecycleRequest } from '@/lib/project-governance/lifecycle-service';

export async function POST(req: Request, context: { params: Promise<{ requestId: string }> }) {
  try {
    const { requestId } = await context.params;
    const body = await req.json().catch(() => ({}));
    const projectId = String(body?.projectId || '').trim();
    const decision = String(body?.decision || '').trim();
    if (!projectId || !['APPROVE_EXECUTE', 'REJECT', 'RETURN'].includes(decision)) {
      return NextResponse.json({ success: false, code: 'INVALID_PARAMS', error: 'Valid projectId and decision (APPROVE_EXECUTE, REJECT, RETURN) are required.' }, { status: 400 });
    }
    const result = await reviewOrExecuteLifecycleRequest({
      requestId,
      projectId,
      decision: decision as 'APPROVE_EXECUTE' | 'REJECT' | 'RETURN',
      reviewComment: body?.reviewComment,
      stepUpPassword: body?.stepUpPassword,
      confirmationPhrase: body?.confirmationPhrase,
      expectedManifestHash: body?.expectedManifestHash,
      idempotencyKey: body?.idempotencyKey,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    if (err instanceof GovernanceError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message, details: err.details }, { status: err.httpStatus });
    }
    return NextResponse.json({ success: false, error: err?.message || 'Failed to process governance review' }, { status: 500 });
  }
}
