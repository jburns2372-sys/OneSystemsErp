import { NextResponse } from 'next/server';
import { GovernanceError, cancelLifecycleRequest } from '@/lib/project-governance/lifecycle-service';

export async function POST(req: Request, context: { params: Promise<{ requestId: string }> }) {
  try {
    const { requestId } = await context.params;
    const body = await req.json().catch(() => ({}));
    const projectId = String(body?.projectId || '').trim();
    if (!projectId) {
      return NextResponse.json({ success: false, code: 'PROJECT_REQUIRED', error: 'projectId is required.' }, { status: 400 });
    }
    const request = await cancelLifecycleRequest({
      requestId,
      projectId,
      reason: body?.reason,
    });
    return NextResponse.json({ success: true, request });
  } catch (err: any) {
    if (err instanceof GovernanceError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message, details: err.details }, { status: err.httpStatus });
    }
    return NextResponse.json({ success: false, error: err?.message || 'Failed to cancel governance request' }, { status: 500 });
  }
}
