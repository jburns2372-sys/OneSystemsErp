import { NextResponse } from 'next/server';
import { GovernanceError, assessProjectGovernanceImpact } from '@/lib/project-governance/lifecycle-service';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const projectId = String(body?.projectId || '').trim();
    const operationType = String(body?.operationType || '').trim();
    const targetRecoverySnapshotId = body?.targetRecoverySnapshotId ? String(body.targetRecoverySnapshotId).trim() : null;
    if (!projectId || !operationType) {
      return NextResponse.json({ success: false, code: 'MISSING_PARAMS', error: 'projectId and operationType are required.' }, { status: 400 });
    }
    const impact = await assessProjectGovernanceImpact({
      projectId,
      operationType: operationType as any,
      targetRecoverySnapshotId,
    });
    return NextResponse.json({ success: true, impact });
  } catch (err: any) {
    if (err instanceof GovernanceError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message, details: err.details }, { status: err.httpStatus });
    }
    return NextResponse.json({ success: false, error: err?.message || 'Impact assessment failed' }, { status: 500 });
  }
}
