import { NextRequest, NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  approveProjectAccomplishmentAction,
  checkAccomplishmentValidationAction,
  endorseProjectAccomplishmentAction,
  recordAccomplishmentInspectionAction,
  rejectProjectAccomplishmentAction,
  submitDraftAccomplishmentAction,
  submitProjectAccomplishmentAction,
} from '@/app/actions/projectAccomplishmentActions';
import {
  approveProgressBillingAction,
  generateProgressBillingAction,
} from '@/app/actions/progressBillingActions';

export const dynamic = 'force-dynamic';

function mapStatus(errorMsg?: string): number {
  const m = String(errorMsg || '');
  if (/UNAUTHORIZED|sign in/i.test(m)) return 401;
  if (/FORBIDDEN|UBOQ_SOD|CROSS_PROJECT|ACCESS_DENIED|UBOQ_PBAC|UBOQ_PROJECT_NOT_FOUND/i.test(m)) return 403;
  if (/ALREADY_PROCESSED|DUPLICATE|CONFLICT|OVERBILLING|EXCESS|INSPECTION_EVIDENCE|SCOPE_BELOW/i.test(m)) return 409;
  if (/AUDIT_PERSISTENCE_FAILED/i.test(m)) return 500;
  return 400;
}

export async function POST(req: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ success: false, error: 'Unauthorized: active session required.' }, { status: 401 });
    }

    const body = await req.json();
    const action = String(body?.action || '').trim().toUpperCase();

    switch (action) {
      case 'CHECK': {
        const res = await checkAccomplishmentValidationAction(body.input);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'SAVE_OR_SUBMIT': {
        const res = await submitProjectAccomplishmentAction(body.input);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'SUBMIT_DRAFT': {
        const res = await submitDraftAccomplishmentAction(body.accomplishmentId, body.projectId);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'INSPECT': {
        const res = await recordAccomplishmentInspectionAction(body.input);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'ENDORSE': {
        const res = await endorseProjectAccomplishmentAction(body.accomplishmentId, body.projectId, body.remarks);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'APPROVE': {
        const simRollback =
          req.headers.get('x-qa-simulate-audit-failure') === '1' &&
          process.env.VERCEL_GIT_COMMIT_REF === 'qa-e2e-v11-verify';
        const res = await approveProjectAccomplishmentAction(
          body.accomplishmentId,
          body.projectId,
          simRollback ? { simulateAuditFailure: true } : undefined
        );
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'REJECT': {
        const res = await rejectProjectAccomplishmentAction(body.accomplishmentId, body.reason, body.projectId);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'GENERATE_BILLING': {
        const res = await generateProgressBillingAction(body.input);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      case 'APPROVE_BILLING': {
        const res = await approveProgressBillingAction(body.billingId, body.projectId);
        return NextResponse.json(res, { status: res.success ? 200 : mapStatus(res.error) });
      }
      default:
        return NextResponse.json({ success: false, error: `Unsupported workflow action: ${action}` }, { status: 400 });
    }
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Workflow action failed.' },
      { status: 500 }
    );
  }
}
