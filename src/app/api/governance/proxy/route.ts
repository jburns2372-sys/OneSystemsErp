import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeTenantScope, withTenantRlsContext } from '@/lib/tenant-scope';
import { resolveAuthoritativeCompanyScope } from '@/lib/company-scope';
import { prisma } from '@/lib/prisma';
import { validateProxyDelegation } from '@/lib/sec63/access-governance';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  const tenantScope = await resolveAuthoritativeTenantScope();
  if (!tenantScope.activeTenantId) {
    return NextResponse.json({ success: true, delegations: [] });
  }
  const delegations = await withTenantRlsContext(actor, tenantScope.activeTenantId, () =>
    prisma.approvalProxyDelegation.findMany({
      where: { tenantId: tenantScope.activeTenantId! },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
  );
  return NextResponse.json({ success: true, delegations }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  const [tenantScope, companyScope] = await Promise.all([
    resolveAuthoritativeTenantScope(),
    resolveAuthoritativeCompanyScope(),
  ]);
  const tenantId = tenantScope.activeTenantId;
  const companyId = companyScope.activeCompanyId || companyScope.authorizedCompanies[0]?.id;
  if (!tenantId || !companyId) {
    return NextResponse.json({ success: false, error: 'Active tenant and company required.' }, { status: 400 });
  }

  const proxyUserId = String(body?.proxyUserId || '').trim();
  const requestedLimit = Number(body?.maxApprovalAmount ?? 0);
  const delegatorMaxLimit = Number(body?.delegatorMaxLimit ?? 1_000_000);
  const validFrom = new Date(body?.validFrom || Date.now());
  const validTo = new Date(body?.validTo || Date.now() + 7 * 86400 * 1000);

  const reverse = await withTenantRlsContext(actor, tenantId, () =>
    prisma.approvalProxyDelegation.findFirst({
      where: {
        tenantId,
        delegatorUserId: proxyUserId,
        proxyUserId: actor.userId,
        status: 'ACTIVE',
        validTo: { gt: new Date() },
      },
      select: { id: true },
    })
  );

  const check = validateProxyDelegation({
    delegatorUserId: actor.userId,
    proxyUserId,
    delegatorMaxLimit,
    requestedLimit,
    validFrom,
    validTo,
    existingReverseDelegation: Boolean(reverse),
  });
  if (!check.ok) {
    return NextResponse.json({ success: false, code: check.code, error: check.error }, { status: 400 });
  }

  const delegation = await withTenantRlsContext(actor, tenantId, () =>
    prisma.approvalProxyDelegation.create({
      data: {
        tenantId,
        companyId,
        projectId: typeof body?.projectId === 'string' ? body.projectId : null,
        delegatorUserId: actor.userId,
        proxyUserId,
        moduleScopeJson: Array.isArray(body?.moduleScope) ? body.moduleScope : ['MRF', 'CANVASS', 'PO', 'BILLING'],
        maxApprovalAmount: requestedLimit,
        reason: String(body?.reason || 'Out-of-office delegation').trim(),
        validFrom,
        validTo,
        status: 'ACTIVE',
      },
    })
  );

  return NextResponse.json({ success: true, delegation }, { status: 201 });
}

export async function DELETE(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { delegationId?: string } | null;
  const tenantScope = await resolveAuthoritativeTenantScope();
  if (!tenantScope.activeTenantId || !body?.delegationId) {
    return NextResponse.json({ success: false, error: 'delegationId required' }, { status: 400 });
  }
  const revoked = await withTenantRlsContext(actor, tenantScope.activeTenantId, () =>
    prisma.approvalProxyDelegation.update({
      where: { id: body.delegationId! },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: actor.userId },
    })
  );
  return NextResponse.json({ success: true, delegation: revoked });
}
