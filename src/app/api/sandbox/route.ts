import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertActorAuthorizedForTenant, resolveAuthoritativeTenantScope } from '@/lib/tenant-scope';
import {
  purgeDemoSandboxTenant,
  runIdempotentTenantProvisioning,
} from '@/lib/sec63/provisioning';

export const dynamic = 'force-dynamic';

/**
 * POST /api/sandbox — Creates an isolated disposable Demo Sandbox tenant for exploration.
 */
export async function POST() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const sandboxKey = `sandbox_${actor.userId}_${Date.now()}`;
  const tempHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);

  const result = await runIdempotentTenantProvisioning({
    idempotencyKey: sandboxKey,
    companyLegalName: `Demo Sandbox (${actor.email || actor.userId.slice(0, 6)})`,
    tradeName: 'DEMO MODE Sandbox',
    adminEmail: actor.email || `sandbox-${actor.userId}@onesystemserp.local`,
    adminName: actor.email || 'Sandbox Admin',
    adminPasswordHash: tempHash,
    startedById: actor.userId,
    isSandbox: true,
  });

  return NextResponse.json({ success: true, sandbox: result }, { status: 201 });
}

/**
 * DELETE /api/sandbox — Cleanly purges a disposable Demo Sandbox without touching live records.
 */
export async function DELETE(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { sandboxTenantId?: string } | null;
  const scope = await resolveAuthoritativeTenantScope({
    requestedTenantId: body?.sandboxTenantId,
  });
  const targetId = body?.sandboxTenantId || scope.activeTenantId;
  if (!targetId) {
    return NextResponse.json({ success: false, error: 'sandboxTenantId is required' }, { status: 400 });
  }
  const authz = await assertActorAuthorizedForTenant(actor, targetId, { requireAdmin: true });
  if (!authz.ok) {
    return NextResponse.json({ success: false, code: authz.code, error: authz.error }, { status: 403 });
  }

  try {
    const receipt = await purgeDemoSandboxTenant({
      sandboxTenantId: targetId,
      actorUserId: actor.userId,
      actorRole: actor.role,
    });
    return NextResponse.json({ success: true, receipt });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Sandbox purge failed' }, { status: 400 });
  }
}
