import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  assertActorAuthorizedForTenant,
  resolveAuthoritativeTenantScope,
} from '@/lib/tenant-scope';
import {
  getActiveSupportGrants,
  grantTemporarySupportAccess,
  revokeTemporarySupportAccess,
} from '@/lib/sec63/break-glass';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const scope = await resolveAuthoritativeTenantScope();
  if (!scope.activeTenantId) {
    return NextResponse.json({ success: true, activeGrants: [] }, { status: 200 });
  }
  const activeGrants = await getActiveSupportGrants(actor, scope.activeTenantId);
  return NextResponse.json(
    { success: true, tenantId: scope.activeTenantId, activeGrants },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  const scope = await resolveAuthoritativeTenantScope({
    requestedTenantId: typeof body?.tenantId === 'string' ? body.tenantId : undefined,
  });
  const tenantId = scope.activeTenantId;
  if (!tenantId) {
    return NextResponse.json({ success: false, error: 'Active tenant required.' }, { status: 400 });
  }
  const authz = await assertActorAuthorizedForTenant(actor, tenantId, {
    requireAdmin: true,
    requireActive: true,
  });
  if (!authz.ok) {
    return NextResponse.json({ success: false, code: authz.code, error: authz.error }, { status: 403 });
  }

  try {
    const grant = await grantTemporarySupportAccess({
      tenantId,
      companyId: typeof body?.companyId === 'string' ? body.companyId : null,
      authorizedByUserId: actor.userId,
      authorizedByRole: actor.role,
      sessionVersion: actor.sessionVersion,
      supportUserId: typeof body?.supportUserId === 'string' ? body.supportUserId : null,
      reasonCode: String(body?.reasonCode || ''),
      reasonDetail: String(body?.reasonDetail || ''),
      ttlHours: Number(body?.ttlHours ?? 4),
      scopeType: body?.scopeType === 'ELEVATED_WRITE' ? 'ELEVATED_WRITE' : 'READ_ONLY',
      elevationApprovedById:
        typeof body?.elevationApprovedById === 'string' ? body.elevationApprovedById : null,
    });
    return NextResponse.json({ success: true, grant }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to grant support access' }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { grantId?: string; tenantId?: string; reason?: string } | null;
  const grantId = (body?.grantId || '').trim();
  if (!grantId) {
    return NextResponse.json({ success: false, error: 'grantId is required' }, { status: 400 });
  }
  const scope = await resolveAuthoritativeTenantScope({ requestedTenantId: body?.tenantId });
  if (!scope.activeTenantId) {
    return NextResponse.json({ success: false, error: 'Active tenant required' }, { status: 400 });
  }
  const authz = await assertActorAuthorizedForTenant(actor, scope.activeTenantId, {
    requireAdmin: true,
  });
  if (!authz.ok) {
    return NextResponse.json({ success: false, code: authz.code, error: authz.error }, { status: 403 });
  }

  const revoked = await revokeTemporarySupportAccess({
    grantId,
    tenantId: scope.activeTenantId,
    revokedByUserId: actor.userId,
    revokedByRole: actor.role,
    sessionVersion: actor.sessionVersion,
    reason: body?.reason,
  });
  return NextResponse.json({ success: true, grant: revoked }, { status: 200 });
}
