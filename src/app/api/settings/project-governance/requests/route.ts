import { NextResponse } from 'next/server';
import { GovernanceError, createOrResubmitLifecycleRequest } from '@/lib/project-governance/lifecycle-service';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const projectId = String(body?.projectId || '').trim();
    if (!projectId) {
      return NextResponse.json({ success: false, code: 'PROJECT_REQUIRED', error: 'Selected project is required.' }, { status: 400 });
    }
    const res = await createOrResubmitLifecycleRequest({
      requestId: body?.requestId ? String(body.requestId).trim() : undefined,
      projectId,
      operationType: body?.operationType,
      reasonCategory: body?.reasonCategory,
      justification: body?.justification,
      supportingDocumentIds: body?.supportingDocumentIds,
      targetRecoverySnapshotId: body?.targetRecoverySnapshotId ? String(body.targetRecoverySnapshotId).trim() : null,
    });
    return NextResponse.json({ success: true, ...res }, { status: 201 });
  } catch (err: any) {
    if (err instanceof GovernanceError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message, details: err.details }, { status: err.httpStatus });
    }
    return NextResponse.json({ success: false, error: err?.message || 'Failed to create governance request' }, { status: 500 });
  }
}
