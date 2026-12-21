import { NextResponse } from 'next/server';
import { GovernanceError, getGovernanceWorkspaceContext } from '@/lib/project-governance/lifecycle-service';

export async function GET() {
  try {
    const data = await getGovernanceWorkspaceContext();
    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    if (err instanceof GovernanceError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message, details: err.details }, { status: err.httpStatus });
    }
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load governance context' }, { status: 500 });
  }
}
