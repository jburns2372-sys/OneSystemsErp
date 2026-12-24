import 'server-only';
import { prisma } from '@/lib/prisma';
import { withTenantRlsContext } from '@/lib/tenant-scope';

export const MIN_BREAK_GLASS_TTL_HOURS = 1;
export const MAX_BREAK_GLASS_TTL_HOURS = 24;

export interface BreakGlassGrantInput {
  tenantId: string;
  companyId?: string | null;
  authorizedByUserId: string;
  authorizedByRole: string;
  sessionVersion?: number;
  supportUserId?: string | null;
  reasonCode: string;
  reasonDetail: string;
  ttlHours: number;
  scopeType?: 'READ_ONLY' | 'ELEVATED_WRITE';
  elevationApprovedById?: string | null;
}

export function validateBreakGlassTtl(ttlHours: number): number {
  const parsed = Math.floor(Number(ttlHours));
  if (!Number.isFinite(parsed) || parsed < MIN_BREAK_GLASS_TTL_HOURS || parsed > MAX_BREAK_GLASS_TTL_HOURS) {
    throw new Error(
      `SEC63_BREAK_GLASS_INVALID_TTL: Temporary support access TTL must be between ${MIN_BREAK_GLASS_TTL_HOURS} and ${MAX_BREAK_GLASS_TTL_HOURS} hours.`
    );
  }
  return parsed;
}

/**
 * Grants time-bound temporary OSIPI support access (denied by default, read-only default,
 * 1-24 hour TTL, immutable audit trail).
 */
export async function grantTemporarySupportAccess(input: BreakGlassGrantInput) {
  const ttlHours = validateBreakGlassTtl(input.ttlHours);
  const reasonCode = input.reasonCode.trim().toUpperCase();
  const reasonDetail = input.reasonDetail.trim();
  if (!reasonCode || reasonDetail.length < 10) {
    throw new Error('SEC63_BREAK_GLASS_REASON_REQUIRED: Provide a valid reason code and detailed justification (min 10 chars).');
  }

  const scopeType = input.scopeType === 'ELEVATED_WRITE' ? 'ELEVATED_WRITE' : 'READ_ONLY';
  if (scopeType === 'ELEVATED_WRITE' && !input.elevationApprovedById) {
    throw new Error('SEC63_BREAK_GLASS_ELEVATION_REQUIRED: Elevated write support access requires separate explicit authorization.');
  }

  const startsAt = new Date();
  const expiresAt = new Date(startsAt.getTime() + ttlHours * 60 * 60 * 1000);

  return withTenantRlsContext(
    { userId: input.authorizedByUserId, sessionVersion: input.sessionVersion ?? 0 },
    input.tenantId,
    async () => {
      const grant = await prisma.supportAccessGrant.create({
        data: {
          tenantId: input.tenantId,
          companyId: input.companyId ?? null,
          authorizedByUserId: input.authorizedByUserId,
          supportUserId: input.supportUserId ?? null,
          reasonCode,
          reasonDetail,
          scopeType,
          elevationApprovedById: input.elevationApprovedById ?? null,
          ttlHours,
          status: 'ACTIVE',
          startsAt,
          expiresAt,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: input.authorizedByUserId,
          userRole: input.authorizedByRole,
          moduleName: 'BREAK_GLASS_SUPPORT',
          transactionId: grant.id,
          actionType: 'GRANT_TEMPORARY_SUPPORT_ACCESS',
          newValue: JSON.stringify({
            tenantId: input.tenantId,
            scopeType,
            ttlHours,
            reasonCode,
            expiresAt: expiresAt.toISOString(),
          }),
          remarks: reasonDetail,
        },
      });

      return grant;
    }
  );
}

/**
 * Returns active unexpired break-glass support grants for a tenant and auto-expires stale ones.
 */
export async function getActiveSupportGrants(
  actor: { userId: string; sessionVersion?: number },
  tenantId: string
) {
  const now = new Date();
  return withTenantRlsContext(actor, tenantId, async () => {
    await prisma.supportAccessGrant.updateMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        expiresAt: { lte: now },
      },
      data: { status: 'EXPIRED' },
    });

    return prisma.supportAccessGrant.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'asc' },
    });
  });
}

/**
 * Immediately revokes an active temporary support access grant with immutable audit entry.
 */
export async function revokeTemporarySupportAccess(params: {
  grantId: string;
  tenantId: string;
  revokedByUserId: string;
  revokedByRole: string;
  sessionVersion?: number;
  reason?: string;
}) {
  return withTenantRlsContext(
    { userId: params.revokedByUserId, sessionVersion: params.sessionVersion ?? 0 },
    params.tenantId,
    async () => {
      const updated = await prisma.supportAccessGrant.update({
        where: { id: params.grantId },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
          revokedByUserId: params.revokedByUserId,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: params.revokedByUserId,
          userRole: params.revokedByRole,
          moduleName: 'BREAK_GLASS_SUPPORT',
          transactionId: updated.id,
          actionType: 'REVOKE_TEMPORARY_SUPPORT_ACCESS',
          oldValue: JSON.stringify({ status: 'ACTIVE' }),
          newValue: JSON.stringify({ status: 'REVOKED', revokedAt: updated.revokedAt }),
          remarks: params.reason || 'Manually revoked by Contractor Admin',
        },
      });

      return updated;
    }
  );
}
