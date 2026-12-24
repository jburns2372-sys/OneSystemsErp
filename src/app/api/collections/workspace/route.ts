import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  approveProjectBilling,
  createSpecialBilling,
  loadCollectionsWorkspace,
  recordMultiBillingCollection,
  recordOrUpdateBir2307Certificate,
  reverseOrBounceCollection,
  updateBillingExpectedSchedule,
  upsertCollectionTaxRule,
  verifyAndPostCollection,
} from '@/services/collectionService';

export const dynamic = 'force-dynamic';

function mapErrorStatus(message: string): number {
  const upper = message.toUpperCase();
  if (upper.includes('UNAUTHORIZED')) return 401;
  if (upper.includes('FORBIDDEN') || upper.includes('ACCESS DENIED') || upper.includes('OWNERSHIP')) return 403;
  if (
    upper.includes('DUPLICATE_') ||
    upper.includes('ALREADY_POSTED') ||
    upper.includes('ALREADY_REVERSED') ||
    upper.includes('DUPLICATE_TAX_CREDIT') ||
    upper.includes('DUPLICATE_ALLOCATION')
  ) {
    return 409;
  }
  if (
    upper.includes('INVALID_') ||
    upper.includes('EXCESS_') ||
    upper.includes('EXCEEDS') ||
    upper.includes('REQUIRED') ||
    upper.includes('NOT FOUND') ||
    upper.includes('NOT_FOUND') ||
    upper.includes('CANNOT_') ||
    upper.includes('BLOCKED')
  ) {
    return 400;
  }
  return 500;
}

export async function GET(request: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'UNAUTHORIZED: Active user session required.' }, { status: 401 });
    }
    const { searchParams } = new URL(request.url);
    const scopeParam = (searchParams.get('scope') || '').toUpperCase();
    const projectIdParam = searchParams.get('projectId');
    const cookieStore = await cookies();
    const cookieProjectId = cookieStore.get('activeProjectId')?.value || null;
    const cookieCompanyId = cookieStore.get('activeCompanyId')?.value || null;

    const workspace = await loadCollectionsWorkspace(
      {
        userId: actor.userId,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
        activeProjectId: cookieProjectId,
        activeCompanyId: cookieCompanyId,
      },
      {
        projectId: projectIdParam,
        scope: scopeParam === 'COMPANY' ? 'COMPANY' : scopeParam === 'PROJECT' ? 'PROJECT' : undefined,
      }
    );

    return NextResponse.json(workspace, { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load Project Collections workspace.';
    return NextResponse.json({ error: message }, { status: mapErrorStatus(message) });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'UNAUTHORIZED: Active user session required.' }, { status: 401 });
    }
    const cookieStore = await cookies();
    const cookieProjectId = cookieStore.get('activeProjectId')?.value || null;
    const cookieCompanyId = cookieStore.get('activeCompanyId')?.value || null;
    const actorCtx = {
      userId: actor.userId,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
      activeProjectId: cookieProjectId,
      activeCompanyId: cookieCompanyId,
    };

    const body = (await request.json()) as Record<string, any>;
    const action = String(body?.action || '').trim().toUpperCase();

    let result: unknown;
    switch (action) {
      case 'CREATE_SPECIAL_BILLING':
        result = await createSpecialBilling(actorCtx, body.payload);
        break;
      case 'APPROVE_BILLING':
        result = await approveProjectBilling(actorCtx, String(body.projectId || ''), String(body.billingId || ''));
        break;
      case 'RECORD_COLLECTION':
        result = await recordMultiBillingCollection(actorCtx, body.payload);
        break;
      case 'VERIFY_COLLECTION':
        result = await verifyAndPostCollection(actorCtx, body.payload);
        break;
      case 'REVERSE_COLLECTION':
        result = await reverseOrBounceCollection(actorCtx, body.payload);
        break;
      case 'UPSERT_BIR_2307':
        result = await recordOrUpdateBir2307Certificate(actorCtx, body.payload);
        break;
      case 'UPDATE_BILLING_SCHEDULE':
        result = await updateBillingExpectedSchedule(actorCtx, body.payload);
        break;
      case 'UPSERT_TAX_RULE':
        result = await upsertCollectionTaxRule(actorCtx, body.payload);
        break;
      default:
        return NextResponse.json({ error: `INVALID_ACTION: Unsupported collections action "${action}".` }, { status: 400 });
    }

    revalidatePath('/collections');
    revalidatePath('/progress-billings');
    revalidatePath('/executive/home');
    if (body?.projectId || body?.payload?.projectId) {
      const pid = String(body.projectId || body.payload.projectId);
      revalidatePath(`/projects/${pid}`);
    }

    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Project Collections operation failed.';
    return NextResponse.json({ success: false, error: message }, { status: mapErrorStatus(message) });
  }
}
