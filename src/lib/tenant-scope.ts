import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import {
  isGlobalTenantAdminRole,
  mintSignedRlsProof,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import { PROJECT_DISCOVERY_PROOF_SCOPE } from '@/lib/uboq/project-discovery';
import { COMPANY_SCOPE_RLS_ID } from '@/lib/company-scope';

export const ACTIVE_TENANT_COOKIE = 'activeTenantId';

export interface TenantOptionSummary {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly status: string;
  readonly verificationStatus: string;
  readonly securityStatus: string;
  readonly setupStatus: string;
  readonly isSandbox: boolean;
  readonly membershipRole: string | null;
}

export interface AuthoritativeTenantScope {
  readonly activeTenantId: string | null;
  readonly activeTenant: TenantOptionSummary | null;
  readonly authorizedTenants: TenantOptionSummary[];
  readonly authorizedTenantIds: string[];
  readonly isPlatformAdmin: boolean;
  readonly requiresWorkspaceSelection: boolean;
  readonly staleTenantCookieDetected: boolean;
}

/**
 * Runs a server operation inside an explicit transaction-local (SET LOCAL) RLS context
 * bound to the verified actor and tenant.
 */
export function withTenantRlsContext<T>(
  actor: { userId: string; sessionVersion?: number },
  tenantId: string,
  fn: () => Promise<T>,
  opts?: { companyId?: string; projectId?: string }
): Promise<T> {
  return withUboqRlsContext(
    {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion ?? 0,
      projectId: opts?.projectId ?? COMPANY_SCOPE_RLS_ID,
      tenantId,
      companyId: opts?.companyId,
    },
    fn
  );
}

/**
 * Discovers authorized contractor tenants for an authenticated operational actor
 * via the signed SECURITY DEFINER RPC `sec63_list_authorized_tenant_ids` with fail-closed behavior.
 */
export async function listAuthorizedTenants(actor: {
  userId: string;
  role: string;
  sessionVersion?: number;
}): Promise<{
  tenants: TenantOptionSummary[];
  isPlatformAdmin: boolean;
  usedDiscoveryRpc: boolean;
}> {
  const userId = (actor.userId || '').trim();
  if (!userId) {
    return { tenants: [], isPlatformAdmin: false, usedDiscoveryRpc: false };
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      status: true,
      sessionVersion: true,
      lockedUntil: true,
      mustChangePassword: true,
    },
  });

  if (
    !dbUser ||
    String(dbUser.status || '').toUpperCase() !== 'ACTIVE' ||
    (dbUser.lockedUntil && dbUser.lockedUntil > new Date()) ||
    dbUser.mustChangePassword === true
  ) {
    return { tenants: [], isPlatformAdmin: false, usedDiscoveryRpc: false };
  }

  const sv =
    typeof dbUser.sessionVersion === 'number'
      ? dbUser.sessionVersion
      : (actor.sessionVersion ?? 0);
  const isPlatformAdmin = isGlobalTenantAdminRole(dbUser.role);
  const proof = mintSignedRlsProof({
    projectId: PROJECT_DISCOVERY_PROOF_SCOPE,
    userId: dbUser.id,
    sessionVersion: sv,
  });

  let authorizedIds: string[] | null = null;
  let usedDiscoveryRpc = false;

  if (proof && typeof prisma.$queryRaw === 'function') {
    try {
      const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT tenant_id
        FROM public.sec63_list_authorized_tenant_ids(
          ${dbUser.id}::text,
          ${String(sv)}::text,
          ${proof}::text
        )
      `;
      authorizedIds = rows.map((r) => r.tenant_id).filter(Boolean);
      usedDiscoveryRpc = true;
    } catch {
      // Migration #64 RPC not yet applied on an older DB -> fail closed cleanly without crashing.
      authorizedIds = null;
    }
  }

  try {
    const rows = await withUboqRlsContext(
      { userId: dbUser.id, sessionVersion: sv, projectId: COMPANY_SCOPE_RLS_ID },
      async () => {
        const whereClause =
          authorizedIds !== null
            ? { id: { in: authorizedIds } }
            : isPlatformAdmin
              ? { status: { not: 'ARCHIVED' } }
              : {
                  status: { in: ['ACTIVE', 'PROVISIONING'] },
                  memberships: {
                    some: { userId: dbUser.id, status: 'ACTIVE' },
                  },
                };

        return prisma.tenant.findMany({
          where: whereClause,
          select: {
            id: true,
            slug: true,
            displayName: true,
            status: true,
            verificationStatus: true,
            securityStatus: true,
            setupStatus: true,
            isSandbox: true,
            memberships: {
              where: { userId: dbUser.id },
              select: { membershipRole: true, status: true },
            },
          },
          orderBy: [{ isSandbox: 'asc' }, { displayName: 'asc' }],
        });
      }
    );

    const tenants: TenantOptionSummary[] = rows.map((t) => ({
      id: t.id,
      slug: t.slug,
      displayName: t.displayName,
      status: t.status,
      verificationStatus: t.verificationStatus,
      securityStatus: t.securityStatus,
      setupStatus: t.setupStatus,
      isSandbox: Boolean(t.isSandbox),
      membershipRole:
        t.memberships?.[0]?.status === 'ACTIVE'
          ? t.memberships[0].membershipRole
          : null,
    }));

    return { tenants, isPlatformAdmin, usedDiscoveryRpc };
  } catch {
    return { tenants: [], isPlatformAdmin, usedDiscoveryRpc };
  }
}

async function _resolveAuthoritativeTenantScopeImpl(options?: {
  requestedTenantId?: string | null;
}): Promise<AuthoritativeTenantScope> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return {
      activeTenantId: null,
      activeTenant: null,
      authorizedTenants: [],
      authorizedTenantIds: [],
      isPlatformAdmin: false,
      requiresWorkspaceSelection: false,
      staleTenantCookieDetected: false,
    };
  }

  const { tenants, isPlatformAdmin } = await listAuthorizedTenants(actor);
  const authorizedMap = new Map(tenants.map((t) => [t.id, t]));
  const authorizedTenantIds = tenants.map((t) => t.id);

  const cookieStore = await cookies();
  const rawRequested = (options?.requestedTenantId ?? '').trim();
  const rawCookie = (cookieStore.get(ACTIVE_TENANT_COOKIE)?.value ?? '').trim();
  const candidate = rawRequested || rawCookie || null;

  if (candidate) {
    const match = authorizedMap.get(candidate) ?? null;
    if (match) {
      return {
        activeTenantId: match.id,
        activeTenant: match,
        authorizedTenants: tenants,
        authorizedTenantIds,
        isPlatformAdmin,
        requiresWorkspaceSelection: false,
        staleTenantCookieDetected: false,
      };
    }
    // Fail closed if cookie or requested tenant is unauthorized / revoked
    if (tenants.length === 1) {
      return {
        activeTenantId: tenants[0].id,
        activeTenant: tenants[0],
        authorizedTenants: tenants,
        authorizedTenantIds,
        isPlatformAdmin,
        requiresWorkspaceSelection: false,
        staleTenantCookieDetected: Boolean(rawCookie),
      };
    }
    return {
      activeTenantId: null,
      activeTenant: null,
      authorizedTenants: tenants,
      authorizedTenantIds,
      isPlatformAdmin,
      requiresWorkspaceSelection: tenants.length > 1,
      staleTenantCookieDetected: Boolean(rawCookie),
    };
  }

  // Single authorized membership routes directly to its workspace
  if (tenants.length === 1) {
    return {
      activeTenantId: tenants[0].id,
      activeTenant: tenants[0],
      authorizedTenants: tenants,
      authorizedTenantIds,
      isPlatformAdmin,
      requiresWorkspaceSelection: false,
      staleTenantCookieDetected: false,
    };
  }

  // Multiple authorized memberships permit secure selection
  return {
    activeTenantId: null,
    activeTenant: null,
    authorizedTenants: tenants,
    authorizedTenantIds,
    isPlatformAdmin,
    requiresWorkspaceSelection: tenants.length > 1,
    staleTenantCookieDetected: false,
  };
}

const _resolveAuthoritativeTenantScopeCached = cache(() =>
  _resolveAuthoritativeTenantScopeImpl()
);

export async function resolveAuthoritativeTenantScope(options?: {
  requestedTenantId?: string | null;
}): Promise<AuthoritativeTenantScope> {
  if (!options) {
    return _resolveAuthoritativeTenantScopeCached();
  }
  return _resolveAuthoritativeTenantScopeImpl(options);
}

/**
 * Verifies whether an actor is authorized to access or administer a specific tenant.
 * Never trusts client-supplied tenant identifiers without server validation.
 */
export async function assertActorAuthorizedForTenant(
  actor: { userId: string; role: string; sessionVersion?: number },
  tenantId: string,
  opts?: { requireAdmin?: boolean; requireActive?: boolean }
): Promise<
  | {
      ok: true;
      tenant: TenantOptionSummary;
      isPlatformAdmin: boolean;
      isTenantAdmin: boolean;
    }
  | { ok: false; code: string; error: string }
> {
  const tid = (tenantId || '').trim();
  if (!tid) {
    return { ok: false, code: 'TENANT_REQUIRED', error: 'Tenant identifier is required.' };
  }

  const { tenants, isPlatformAdmin } = await listAuthorizedTenants(actor);
  const tenant = tenants.find((t) => t.id === tid);
  if (!tenant) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_TENANT_ACCESS',
      error: 'You are not authorized to access the requested contractor tenant.',
    };
  }

  if (opts?.requireActive && String(tenant.status || '').toUpperCase() !== 'ACTIVE') {
    return {
      ok: false,
      code: 'TENANT_NOT_ACTIVE',
      error: `Contractor tenant "${tenant.displayName}" is currently ${tenant.status}.`,
    };
  }

  if (String(tenant.securityStatus || '').toUpperCase() !== 'INITIALIZED') {
    return {
      ok: false,
      code: 'TENANT_SECURITY_NOT_INITIALIZED',
      error: 'Workspace is inaccessible until tenant security initialization completes.',
    };
  }

  const isTenantAdmin =
    isPlatformAdmin ||
    tenant.membershipRole === 'TENANT_OWNER' ||
    tenant.membershipRole === 'TENANT_ADMIN';

  if (opts?.requireAdmin && !isTenantAdmin) {
    return {
      ok: false,
      code: 'TENANT_ADMIN_REQUIRED',
      error: 'Tenant Administrator authority is required for this operation.',
    };
  }

  return { ok: true, tenant, isPlatformAdmin, isTenantAdmin };
}
