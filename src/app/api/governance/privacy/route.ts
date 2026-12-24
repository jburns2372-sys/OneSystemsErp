import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeTenantScope, withTenantRlsContext } from '@/lib/tenant-scope';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  const scope = await resolveAuthoritativeTenantScope();
  const tenantId = scope.activeTenantId;
  if (!tenantId) {
    return NextResponse.json({ success: true, retentionPolicies: [], dataSubjectRequests: [] });
  }

  const [retentionPolicies, dataSubjectRequests] = await withTenantRlsContext(actor, tenantId, () =>
    Promise.all([
      prisma.retentionPolicyRule.findMany({
        where: { OR: [{ tenantId: null }, { tenantId }] },
        orderBy: { recordCategory: 'asc' },
      }),
      prisma.dataSubjectRequest.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ])
  );

  return NextResponse.json({ success: true, retentionPolicies, dataSubjectRequests });
}

export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  const scope = await resolveAuthoritativeTenantScope();
  if (!scope.activeTenantId) {
    return NextResponse.json({ success: false, error: 'Active tenant required' }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  const requestType = String(body?.requestType || 'ACCESS').toUpperCase();
  const requesterEmail = String(body?.requesterEmail || '').trim().toLowerCase();
  if (!requesterEmail) {
    return NextResponse.json({ success: false, error: 'requesterEmail required' }, { status: 400 });
  }

  // Reconcile RA 10173 erasure with BIR 10-year statutory retention lock
  const statutoryRetentionHold = requestType === 'ERASURE';

  const created = await withTenantRlsContext(actor, scope.activeTenantId, () =>
    prisma.dataSubjectRequest.create({
      data: {
        tenantId: scope.activeTenantId!,
        requesterEmail,
        requestType,
        lawfulBasis: String(body?.lawfulBasis || 'LEGAL_OBLIGATION'),
        status: statutoryRetentionHold ? 'DEFERRED_STATUTORY_HOLD' : 'OPEN',
        statutoryRetentionHold,
        notes: statutoryRetentionHold
          ? 'Financial ledgers, tax invoices, and audit trails remain locked under BIR 10-year statutory retention; non-statutory personal fields queued for governed anonymization.'
          : String(body?.notes || ''),
      },
    })
  );

  return NextResponse.json({ success: true, dataSubjectRequest: created }, { status: 201 });
}
