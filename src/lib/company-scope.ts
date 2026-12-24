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

export const COMPANY_SCOPE_RLS_ID = '__COMPANY_SCOPE__';
export const ALL_COMPANIES_SCOPE = 'ALL_COMPANIES' as const;

export type CompanyScopeMode = 'ALL_COMPANIES' | 'COMPANY';

export interface CompanyOptionSummary {
  readonly id: string;
  readonly code: string;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly status: string;
  readonly isDefault: boolean;
  readonly defaultCurrency: string;
  readonly fiscalYearStartMonth: number;
  readonly companyRole: string | null;
}

export interface AuthoritativeCompanyScope {
  readonly mode: CompanyScopeMode;
  readonly scopeValue: string;
  readonly scopeLabel: string;
  readonly isAllCompanies: boolean;
  readonly activeCompanyId: string | null;
  readonly activeCompany: CompanyOptionSummary | null;
  readonly authorizedCompanies: CompanyOptionSummary[];
  readonly authorizedCompanyIds: string[];
  readonly isGlobalAdmin: boolean;
  readonly canViewAllCompaniesOption: boolean;
  readonly staleCompanyCookieDetected: boolean;
}

export function isAllCompaniesToken(raw?: string | null): boolean {
  const s = (raw ?? '').trim().toUpperCase();
  return s === '' || s === 'ALL' || s === ALL_COMPANIES_SCOPE;
}

export function withCompanyRlsContext<T>(
  actor: { userId: string; sessionVersion?: number },
  fn: () => Promise<T>
): Promise<T> {
  return withUboqRlsContext(
    {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion ?? 0,
      projectId: COMPANY_SCOPE_RLS_ID,
    },
    fn
  );
}

/**
 * Discovers authorized contractor companies for an authenticated operational actor
 * using the Neon/PG18 signed SECURITY DEFINER RPC `phase9_list_authorized_company_ids`
 * with fail-closed behavior under FORCE RLS.
 */
export async function listAuthorizedCompanies(actor: {
  userId: string;
  role: string;
  sessionVersion?: number;
}): Promise<{
  companies: CompanyOptionSummary[];
  isGlobalAdmin: boolean;
  usedDiscoveryRpc: boolean;
}> {
  const userId = (actor.userId || '').trim();
  if (!userId) {
    return { companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false };
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, sessionVersion: true, lockedUntil: true, mustChangePassword: true },
  });
  if (
    !dbUser ||
    String(dbUser.status || '').toUpperCase() !== 'ACTIVE' ||
    (dbUser.lockedUntil && dbUser.lockedUntil > new Date()) ||
    dbUser.mustChangePassword === true
  ) {
    return { companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false };
  }

  const sv = typeof dbUser.sessionVersion === 'number' ? dbUser.sessionVersion : (actor.sessionVersion ?? 0);
  const isGlobalAdmin = isGlobalTenantAdminRole(dbUser.role);
  const proof = mintSignedRlsProof({
    projectId: PROJECT_DISCOVERY_PROOF_SCOPE,
    userId: dbUser.id,
    sessionVersion: sv,
  });

  let authorizedIds: string[] | null = null;
  let usedDiscoveryRpc = false;

  if (proof && typeof prisma.$queryRaw === 'function') {
    try {
      const rows = await prisma.$queryRaw<Array<{ company_id: string }>>`
        SELECT company_id
        FROM public.phase9_list_authorized_company_ids(
          ${dbUser.id}::text,
          ${String(sv)}::text,
          ${proof}::text
        )
      `;
      authorizedIds = rows.map((r) => r.company_id).filter(Boolean);
      usedDiscoveryRpc = true;
    } catch {
      // If migration #63 RPC is not yet present on an older DB, fail closed safely without crashing.
      authorizedIds = null;
    }
  }

  try {
    const rows = await withCompanyRlsContext({ userId: dbUser.id, sessionVersion: sv }, async () => {
      const whereClause =
        authorizedIds !== null
          ? { id: { in: authorizedIds } }
          : isGlobalAdmin
            ? {}
            : {
                OR: [
                  { userAssignments: { some: { userId: dbUser.id, status: 'ACTIVE' } } },
                  {
                    projects: {
                      some: {
                        OR: [
                          { managerId: dbUser.id },
                          { userAssignments: { some: { userId: dbUser.id, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
                        ],
                      },
                    },
                  },
                ],
              };

      return prisma.company.findMany({
        where: whereClause,
        select: {
          id: true,
          code: true,
          legalName: true,
          tradeName: true,
          status: true,
          isDefault: true,
          defaultCurrency: true,
          fiscalYearStartMonth: true,
          userAssignments: {
            where: { userId: dbUser.id },
            select: { companyRole: true, status: true },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { legalName: 'asc' }],
      });
    });

    const summaries: CompanyOptionSummary[] = rows.map((c) => ({
      id: c.id,
      code: c.code,
      legalName: c.legalName,
      tradeName: c.tradeName ?? null,
      status: c.status,
      isDefault: Boolean(c.isDefault),
      defaultCurrency: c.defaultCurrency || 'PHP',
      fiscalYearStartMonth: c.fiscalYearStartMonth || 1,
      companyRole: c.userAssignments?.[0]?.status === 'ACTIVE' ? c.userAssignments[0].companyRole : null,
    }));

    return { companies: summaries, isGlobalAdmin, usedDiscoveryRpc };
  } catch {
    return { companies: [], isGlobalAdmin, usedDiscoveryRpc };
  }
}

async function _resolveAuthoritativeCompanyScopeImpl(options?: {
  urlCompanyId?: string | null;
  includeArchived?: boolean;
}): Promise<AuthoritativeCompanyScope> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return {
      mode: 'ALL_COMPANIES',
      scopeValue: ALL_COMPANIES_SCOPE,
      scopeLabel: 'Sign in required',
      isAllCompanies: true,
      activeCompanyId: null,
      activeCompany: null,
      authorizedCompanies: [],
      authorizedCompanyIds: [],
      isGlobalAdmin: false,
      canViewAllCompaniesOption: false,
      staleCompanyCookieDetected: false,
    };
  }

  const { companies: allAuthorized, isGlobalAdmin } = await listAuthorizedCompanies(actor);
  const visible = options?.includeArchived
    ? allAuthorized
    : allAuthorized.filter((c) => String(c.status || '').toUpperCase() !== 'ARCHIVED');

  const authorizedMap = new Map(allAuthorized.map((c) => [c.id, c]));
  const canViewAllCompaniesOption = isGlobalAdmin || visible.length > 1;

  const cookieStore = await cookies();
  const rawUrl = (options?.urlCompanyId ?? '').trim();
  const rawCookie = (cookieStore.get('activeCompanyId')?.value ?? '').trim();
  const rawModeCookie = (cookieStore.get('companyScopeMode')?.value ?? '').trim().toUpperCase();

  const requested = !isAllCompaniesToken(rawUrl)
    ? rawUrl
    : !isAllCompaniesToken(rawCookie)
      ? rawCookie
      : null;

  if (requested) {
    const match = authorizedMap.get(requested) || null;
    if (match) {
      return {
        mode: 'COMPANY',
        scopeValue: match.id,
        scopeLabel: match.legalName,
        isAllCompanies: false,
        activeCompanyId: match.id,
        activeCompany: match,
        authorizedCompanies: visible,
        authorizedCompanyIds: visible.map((c) => c.id),
        isGlobalAdmin,
        canViewAllCompaniesOption,
        staleCompanyCookieDetected: false,
      };
    }
    // Fail closed if cookie pointed to an unauthorized or deleted company
    const fallbackSingle = !canViewAllCompaniesOption && visible.length === 1 ? visible[0] : null;
    if (fallbackSingle) {
      return {
        mode: 'COMPANY',
        scopeValue: fallbackSingle.id,
        scopeLabel: fallbackSingle.legalName,
        isAllCompanies: false,
        activeCompanyId: fallbackSingle.id,
        activeCompany: fallbackSingle,
        authorizedCompanies: visible,
        authorizedCompanyIds: visible.map((c) => c.id),
        isGlobalAdmin,
        canViewAllCompaniesOption,
        staleCompanyCookieDetected: Boolean(rawCookie),
      };
    }
    return {
      mode: 'ALL_COMPANIES',
      scopeValue: ALL_COMPANIES_SCOPE,
      scopeLabel: 'All Authorized Companies',
      isAllCompanies: true,
      activeCompanyId: null,
      activeCompany: null,
      authorizedCompanies: visible,
      authorizedCompanyIds: visible.map((c) => c.id),
      isGlobalAdmin,
      canViewAllCompaniesOption,
      staleCompanyCookieDetected: Boolean(rawCookie),
    };
  }

  // If user belongs to exactly one company and is not a global multi-company admin, bind directly to that company
  if (!isGlobalAdmin && visible.length === 1 && rawModeCookie !== ALL_COMPANIES_SCOPE) {
    const only = visible[0];
    return {
      mode: 'COMPANY',
      scopeValue: only.id,
      scopeLabel: only.legalName,
      isAllCompanies: false,
      activeCompanyId: only.id,
      activeCompany: only,
      authorizedCompanies: visible,
      authorizedCompanyIds: [only.id],
      isGlobalAdmin,
      canViewAllCompaniesOption: false,
      staleCompanyCookieDetected: false,
    };
  }

  return {
    mode: 'ALL_COMPANIES',
    scopeValue: ALL_COMPANIES_SCOPE,
    scopeLabel: isGlobalAdmin ? 'All Authorized Companies' : 'All My Companies',
    isAllCompanies: true,
    activeCompanyId: null,
    activeCompany: null,
    authorizedCompanies: visible,
    authorizedCompanyIds: visible.map((c) => c.id),
    isGlobalAdmin,
    canViewAllCompaniesOption,
    staleCompanyCookieDetected: false,
  };
}

const resolveAuthoritativeCompanyScopeCached = cache(() => _resolveAuthoritativeCompanyScopeImpl());

export async function resolveAuthoritativeCompanyScope(options?: {
  urlCompanyId?: string | null;
  includeArchived?: boolean;
}): Promise<AuthoritativeCompanyScope> {
  if (!options) {
    return resolveAuthoritativeCompanyScopeCached();
  }
  return _resolveAuthoritativeCompanyScopeImpl(options);
}

/**
 * Verifies whether an actor is authorized for a given company (and optionally admin / active status).
 */
export async function assertActorAuthorizedForCompany(
  actor: { userId: string; role: string; sessionVersion?: number },
  companyId: string,
  opts?: { requireAdmin?: boolean; requireActive?: boolean }
): Promise<{
  ok: true;
  company: CompanyOptionSummary;
  isGlobalAdmin: boolean;
  isCompanyAdmin: boolean;
} | { ok: false; error: string; code: string }> {
  const cid = (companyId || '').trim();
  if (!cid) {
    return { ok: false, error: 'Contractor company is required.', code: 'COMPANY_REQUIRED' };
  }
  const { companies, isGlobalAdmin } = await listAuthorizedCompanies(actor);
  const company = companies.find((c) => c.id === cid);
  if (!company) {
    return {
      ok: false,
      error: 'You are not authorized to access or create records under the selected contractor company.',
      code: 'UNAUTHORIZED_COMPANY_ACCESS',
    };
  }
  if (opts?.requireActive && String(company.status || '').toUpperCase() !== 'ACTIVE') {
    return {
      ok: false,
      error: `Contractor company "${company.legalName}" is currently ${company.status} and cannot accept new active transactions.`,
      code: 'COMPANY_NOT_ACTIVE',
    };
  }
  const isCompanyAdmin =
    ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(String(actor.role || '').toUpperCase()) ||
    company.companyRole === 'COMPANY_ADMIN';
  if (opts?.requireAdmin && !isCompanyAdmin) {
    return {
      ok: false,
      error: 'Company Administrator or Super Administrator authority is required for this company operation.',
      code: 'COMPANY_ADMIN_REQUIRED',
    };
  }
  return { ok: true, company, isGlobalAdmin, isCompanyAdmin };
}
