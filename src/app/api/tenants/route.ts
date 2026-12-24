import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  ACTIVE_TENANT_COOKIE,
  assertActorAuthorizedForTenant,
  resolveAuthoritativeTenantScope,
} from '@/lib/tenant-scope';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tenants
 * Returns only tenants the authenticated operational actor is authorized to access.
 */
export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const scope = await resolveAuthoritativeTenantScope();
  return NextResponse.json(
    {
      success: true,
      activeTenantId: scope.activeTenantId,
      activeTenant: scope.activeTenant,
      requiresWorkspaceSelection: scope.requiresWorkspaceSelection,
      tenants: scope.authorizedTenants,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * POST /api/tenants
 * Validates membership server-side before switching the active tenant workspace cookie.
 */
export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const body = (await request.json().catch(() => null)) as { tenantId?: unknown } | null;
  const tenantId = typeof body?.tenantId === 'string' ? body.tenantId.trim() : '';

  const check = await assertActorAuthorizedForTenant(actor, tenantId, {
    requireActive: true,
  });
  if (!check.ok) {
    return NextResponse.json(
      { success: false, code: check.code, error: check.error },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const res = NextResponse.json(
    { success: true, activeTenant: check.tenant },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
  res.cookies.set(ACTIVE_TENANT_COOKIE, check.tenant.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
  return res;
}
