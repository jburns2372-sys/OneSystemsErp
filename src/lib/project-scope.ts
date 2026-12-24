import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';

type VerifiedOperationalActor = NonNullable<Awaited<ReturnType<typeof verifyOperationalSession>>>;
import {
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import {
  discoverAuthorizedProjectIds,
  listAuthorizedProjects,
} from '@/lib/uboq/project-discovery';
import {
  ALL_COMPANIES_SCOPE,
  resolveAuthoritativeCompanyScope,
  type AuthoritativeCompanyScope,
  type CompanyOptionSummary,
} from '@/lib/company-scope';
import {
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  consolidatedScopeLabel,
  isConsolidatedScopeValue,
  type ProjectOptionSummary,
  type ProjectScopeMode,
} from './project-scope-constants';

export interface AuthoritativeProjectScope {
  readonly actor: VerifiedOperationalActor | null;
  readonly mode: ProjectScopeMode;
  readonly scopeValue: string;
  readonly scopeLabel: string;
  readonly isConsolidated: boolean;
  readonly isGlobalAdmin: boolean;
  readonly activeProjectId: string | null;
  readonly activeProject: ProjectOptionSummary | null;
  readonly authorizedProjectIds: string[];
  readonly authorizedProjects: ProjectOptionSummary[];
  /** Unfiltered authorized projects across all authorized companies (used for URL navigation validation). */
  readonly allCompanyAuthorizedProjects: ProjectOptionSummary[];
  readonly companyScope: AuthoritativeCompanyScope;
  readonly activeCompanyId: string | null;
  readonly activeCompany: CompanyOptionSummary | null;
  readonly authorizedCompanies: CompanyOptionSummary[];
  readonly discoveryStatus: 'OK' | 'UNAUTHORIZED' | 'DISCOVERY_RPC_UNAVAILABLE' | 'ERROR';
  readonly staleCookieDetected: boolean;
  readonly unauthorizedRequestedProjectId: string | null;
  readonly conflictError: string | null;
}

const EMPTY_COMPANY_SCOPE: AuthoritativeCompanyScope = {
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

/**
 * Single authoritative server-side Company + Project Scope resolver for OneSystemsERP.
 * Reconciles `activeCompanyId`, `activeProjectId`, and legacy `executive_projectId` cookies against
 * PostgreSQL-signed authorized company & project discovery (`phase9_list_authorized_company_ids`
 * and `phase9_list_authorized_project_ids`).
 *
 * Security invariants:
 * - Never trusts cookies, URL params, or `simulatedRole` to expand company or project scope.
 * - Never treats `ALL` / `ALL_COMPANY` / `ALL_ASSIGNED` / `ALL_COMPANIES` as a database ID.
 * - Automatically scopes authorizedProjects & authorizedProjectIds to the selected Contractor Company.
 * - Immediately rejects stale, revoked, unauthorized, cross-company, or conflicting selections.
 */
async function _resolveAuthoritativeProjectScopeImpl(options?: {
  urlProjectId?: string | null;
  urlCompanyId?: string | null;
  submittedProjectId?: string | null;
  originatingProjectId?: string | null;
  includeArchived?: boolean;
}): Promise<AuthoritativeProjectScope> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return {
      actor: null,
      mode: 'ALL_ASSIGNED',
      scopeValue: CONSOLIDATED_ASSIGNED_SCOPE,
      scopeLabel: 'Sign in required',
      isConsolidated: true,
      isGlobalAdmin: false,
      activeProjectId: null,
      activeProject: null,
      authorizedProjectIds: [],
      authorizedProjects: [],
      allCompanyAuthorizedProjects: [],
      companyScope: EMPTY_COMPANY_SCOPE,
      activeCompanyId: null,
      activeCompany: null,
      authorizedCompanies: [],
      discoveryStatus: 'UNAUTHORIZED',
      staleCookieDetected: false,
      unauthorizedRequestedProjectId: null,
      conflictError: null,
    };
  }

  const cookieStore = await cookies();
  const rawActiveCookie = (cookieStore.get('activeProjectId')?.value || '').trim();
  const rawScopeModeCookie = (cookieStore.get('projectScopeMode')?.value || '').trim().toUpperCase();
  const rawExecCookie = (cookieStore.get('executive_projectId')?.value || '').trim();
  const rawCookie =
    rawActiveCookie ||
    (rawScopeModeCookie && isConsolidatedScopeValue(rawScopeModeCookie)
      ? rawScopeModeCookie
      : rawExecCookie);

  const isGlobalAdmin = isGlobalTenantAdminRole(actor.role);
  const defaultConsolidated: ProjectScopeMode = isGlobalAdmin
    ? CONSOLIDATED_COMPANY_SCOPE
    : CONSOLIDATED_ASSIGNED_SCOPE;

  const selectFields = {
    id: true,
    name: true,
    status: true,
    companyId: true,
    contractNumber: true,
    location: true,
    contractAmount: true,
    originalContractDuration: true,
    startDate: true,
    endDate: true,
  } as const;

  const fallbackPid = !isConsolidatedScopeValue(options?.urlProjectId)
    ? (options?.urlProjectId || '').trim()
    : !isConsolidatedScopeValue(rawCookie)
      ? rawCookie
      : null;

  const [companyScope, discovered] = await Promise.all([
    resolveAuthoritativeCompanyScope({
      urlCompanyId: options?.urlCompanyId,
      includeArchived: options?.includeArchived,
    }),
    listAuthorizedProjects(
      prisma,
      { userId: actor.userId, sessionVersion: actor.sessionVersion },
      {
        previewRecent: true,
        fallbackActiveProjectId: fallbackPid,
        fetchById: (pid) => prisma.project.findUnique({ where: { id: pid }, select: selectFields }),
        fetchAllNonRls: (globalAdmin) =>
          prisma.project.findMany({
            where: globalAdmin
              ? {}
              : {
                  OR: [
                    { managerId: actor.userId },
                    {
                      userAssignments: {
                        some: {
                          userId: actor.userId,
                          assignmentStatus: { in: ['active', 'ACTIVE'] },
                        },
                      },
                    },
                  ],
                },
            select: selectFields,
            orderBy: { name: 'asc' },
          }),
      }
    ),
  ]);

  const companyLookup = new Map(companyScope.authorizedCompanies.map((c) => [c.id, c]));

  const allAuthorized: ProjectOptionSummary[] = [...discovered.projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => {
      const comp = p.companyId ? companyLookup.get(p.companyId) : undefined;
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        companyId: p.companyId ?? null,
        companyCode: comp?.code ?? null,
        companyName: comp?.legalName ?? null,
        contractNumber: p.contractNumber ?? null,
        location: p.location ?? null,
        contractAmount: p.contractAmount ?? 0,
        originalContractDuration: p.originalContractDuration ?? null,
        startDate: p.startDate ?? null,
        endDate: p.endDate ?? null,
      };
    });

  const visibleAllCompanies = options?.includeArchived
    ? allAuthorized
    : allAuthorized.filter((p) => String(p.status || '').toUpperCase() !== 'ARCHIVED');

  // Filter authorized projects strictly to the active Contractor Company when a concrete company is selected
  const companyFilteredProjects = companyScope.activeCompanyId
    ? visibleAllCompanies.filter((p) => p.companyId === companyScope.activeCompanyId)
    : visibleAllCompanies;

  const authorizedIdSet = new Set(allAuthorized.map((p) => p.id));
  const authorizedProjectIds = companyFilteredProjects.map((p) => p.id);

  // Check for explicit conflicts among URL / submitted / originating project IDs
  const cleanUrlPid = !isConsolidatedScopeValue(options?.urlProjectId)
    ? (options?.urlProjectId || '').trim()
    : null;
  const cleanSubmittedPid = !isConsolidatedScopeValue(options?.submittedProjectId)
    ? (options?.submittedProjectId || '').trim()
    : null;
  const cleanOrigPid = !isConsolidatedScopeValue(options?.originatingProjectId)
    ? (options?.originatingProjectId || '').trim()
    : null;

  let conflictError: string | null = null;
  if (cleanOrigPid && cleanSubmittedPid && cleanOrigPid !== cleanSubmittedPid) {
    conflictError =
      'PROJECT_SCOPE_CONFLICT: Submitted project does not match the originating transaction project.';
  } else if (cleanUrlPid && cleanSubmittedPid && cleanUrlPid !== cleanSubmittedPid) {
    conflictError =
      'PROJECT_SCOPE_CONFLICT: Submitted project does not match the page URL project context.';
  }

  const explicitTarget = cleanOrigPid || cleanSubmittedPid || cleanUrlPid;
  let unauthorizedRequestedProjectId: string | null = null;
  let staleCookieDetected = companyScope.staleCompanyCookieDetected;

  if (explicitTarget) {
    if (!authorizedIdSet.has(explicitTarget)) {
      unauthorizedRequestedProjectId = explicitTarget;
      return {
        actor,
        mode: defaultConsolidated,
        scopeValue: defaultConsolidated,
        scopeLabel: companyScope.activeCompany
          ? `${companyScope.activeCompany.legalName} · All Projects`
          : consolidatedScopeLabel(isGlobalAdmin, defaultConsolidated),
        isConsolidated: true,
        isGlobalAdmin,
        activeProjectId: null,
        activeProject: null,
        authorizedProjectIds,
        authorizedProjects: companyFilteredProjects,
        allCompanyAuthorizedProjects: visibleAllCompanies,
        companyScope,
        activeCompanyId: companyScope.activeCompanyId,
        activeCompany: companyScope.activeCompany,
        authorizedCompanies: companyScope.authorizedCompanies,
        discoveryStatus: discovered.status,
        staleCookieDetected: false,
        unauthorizedRequestedProjectId,
        conflictError: conflictError || 'UNAUTHORIZED_PROJECT_ACCESS',
      };
    }

    const activeProject = allAuthorized.find((p) => p.id === explicitTarget) || null;
    const effectiveCompany =
      (activeProject?.companyId ? companyLookup.get(activeProject.companyId) : null) || companyScope.activeCompany;
    const effectiveCompanyProjects = effectiveCompany
      ? visibleAllCompanies.filter((p) => p.companyId === effectiveCompany.id)
      : companyFilteredProjects;

    return {
      actor,
      mode: 'PROJECT',
      scopeValue: explicitTarget,
      scopeLabel: activeProject?.name || explicitTarget,
      isConsolidated: false,
      isGlobalAdmin,
      activeProjectId: explicitTarget,
      activeProject,
      authorizedProjectIds: effectiveCompanyProjects.map((p) => p.id),
      authorizedProjects: effectiveCompanyProjects,
      allCompanyAuthorizedProjects: visibleAllCompanies,
      companyScope,
      activeCompanyId: effectiveCompany?.id ?? companyScope.activeCompanyId,
      activeCompany: effectiveCompany ?? companyScope.activeCompany,
      authorizedCompanies: companyScope.authorizedCompanies,
      discoveryStatus: discovered.status,
      staleCookieDetected: false,
      unauthorizedRequestedProjectId: null,
      conflictError,
    };
  }

  // No explicit target -> evaluate persisted cookie strictly against authorizedIdSet AND activeCompanyId
  if (rawCookie && !isConsolidatedScopeValue(rawCookie)) {
    const activeProject = allAuthorized.find((p) => p.id === rawCookie) || null;
    const matchesCompany =
      !companyScope.activeCompanyId || activeProject?.companyId === companyScope.activeCompanyId;
    if (activeProject && matchesCompany) {
      return {
        actor,
        mode: 'PROJECT',
        scopeValue: rawCookie,
        scopeLabel: activeProject.name,
        isConsolidated: false,
        isGlobalAdmin,
        activeProjectId: rawCookie,
        activeProject,
        authorizedProjectIds,
        authorizedProjects: companyFilteredProjects,
        allCompanyAuthorizedProjects: visibleAllCompanies,
        companyScope,
        activeCompanyId: activeProject.companyId ?? companyScope.activeCompanyId,
        activeCompany:
          (activeProject.companyId ? companyLookup.get(activeProject.companyId) : null) ??
          companyScope.activeCompany,
        authorizedCompanies: companyScope.authorizedCompanies,
        discoveryStatus: discovered.status,
        staleCookieDetected: false,
        unauthorizedRequestedProjectId: null,
        conflictError: null,
      };
    }
    // Cookie pointed to a revoked, deleted, unauthorized, or other-company project -> fail closed
    staleCookieDetected = true;
  }

  const mode: ProjectScopeMode =
    rawScopeModeCookie === CONSOLIDATED_ASSIGNED_SCOPE ||
    rawCookie.toUpperCase() === CONSOLIDATED_ASSIGNED_SCOPE
      ? CONSOLIDATED_ASSIGNED_SCOPE
      : defaultConsolidated;

  const scopeLabel = companyScope.activeCompany
    ? `${companyScope.activeCompany.legalName} · All Projects`
    : companyScope.canViewAllCompaniesOption
      ? 'All Authorized Companies · All Projects'
      : consolidatedScopeLabel(isGlobalAdmin, mode);

  return {
    actor,
    mode,
    scopeValue: mode,
    scopeLabel,
    isConsolidated: true,
    isGlobalAdmin,
    activeProjectId: null,
    activeProject: null,
    authorizedProjectIds,
    authorizedProjects: companyFilteredProjects,
    allCompanyAuthorizedProjects: visibleAllCompanies,
    companyScope,
    activeCompanyId: companyScope.activeCompanyId,
    activeCompany: companyScope.activeCompany,
    authorizedCompanies: companyScope.authorizedCompanies,
    discoveryStatus: discovered.status,
    staleCookieDetected,
    unauthorizedRequestedProjectId: null,
    conflictError: null,
  };
}

const _resolveDefaultScopeCached = cache(() => _resolveAuthoritativeProjectScopeImpl());

export async function resolveAuthoritativeProjectScope(options?: {
  urlProjectId?: string | null;
  urlCompanyId?: string | null;
  submittedProjectId?: string | null;
  originatingProjectId?: string | null;
  includeArchived?: boolean;
}): Promise<AuthoritativeProjectScope> {
  if (
    !options ||
    (!options.urlProjectId &&
      !options.urlCompanyId &&
      !options.submittedProjectId &&
      !options.originatingProjectId &&
      !options.includeArchived)
  ) {
    return _resolveDefaultScopeCached();
  }
  return _resolveAuthoritativeProjectScopeImpl(options);
}

/**
 * Server-side mutation guard enforcing Multi-Company + Project Context Inheritance:
 * verifies actor authorization, rejects ALL/consolidated tokens, verifies the project belongs
 * to the active company (when a concrete company is selected), and rejects any mismatch between
 * active project cookie, URL parameter, originating transaction, and submitted projectId.
 */
export async function assertProjectMutationContext(params: {
  submittedProjectId: string | null | undefined;
  submittedCompanyId?: string | null;
  expectedActiveProjectId?: string | null;
  originatingProjectId?: string | null;
  allowSwitchFromConsolidated?: boolean;
}): Promise<{
  actor: VerifiedOperationalActor;
  projectId: string;
  companyId: string | null;
}> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    throw new Error('UNAUTHORIZED: Active authenticated session required.');
  }

  const submitted = (params.submittedProjectId || '').trim();
  if (!submitted || isConsolidatedScopeValue(submitted)) {
    throw new Error(
      'PROJECT_SCOPE_REQUIRED: Consolidated company or portfolio scope cannot be used to create or mutate transactions. Select one specific Contractor Company and Project.'
    );
  }

  const originating = (params.originatingProjectId || '').trim();
  if (originating && originating !== submitted) {
    throw new Error(
      'PROJECT_SCOPE_CONFLICT: Submitted project does not match the originating approved transaction.'
    );
  }

  const cookieStore = await cookies();
  const cookiePid = (cookieStore.get('activeProjectId')?.value || '').trim();
  const cookieCid = (cookieStore.get('activeCompanyId')?.value || '').trim();
  const expectedActive = (params.expectedActiveProjectId || '').trim();

  if (expectedActive && !isConsolidatedScopeValue(expectedActive) && expectedActive !== submitted) {
    throw new Error(
      'PROJECT_SCOPE_CONFLICT: Form project context changed before submission. Refresh and retry on the intended project.'
    );
  }

  if (
    !originating &&
    cookiePid &&
    !isConsolidatedScopeValue(cookiePid) &&
    cookiePid !== submitted &&
    !params.allowSwitchFromConsolidated
  ) {
    throw new Error(
      'PROJECT_SCOPE_CONFLICT: Active project was changed in another tab or window. Refresh the form before submitting.'
    );
  }

  // Verify DB-level authorization for `submitted`
  const disc = await discoverAuthorizedProjectIds(prisma, {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion,
  });
  if (disc.status === 'OK' && disc.usedDiscoveryRpc && !disc.projectIds.includes(submitted)) {
    throw new Error('UNAUTHORIZED_PROJECT_ACCESS: You do not have active access to the target project.');
  }

  const resolvedCompanyId = await withUboqRlsContext(
    { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: submitted },
    async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: submitted,
      });
      const proj = await prisma.project.findUnique({
        where: { id: submitted },
        select: { companyId: true },
      });
      return proj?.companyId ?? null;
    }
  );

  // Enforce strict company ownership match when explicit company was submitted or active company cookie is concrete
  const submittedCid = (params.submittedCompanyId || '').trim();
  if (submittedCid && resolvedCompanyId && submittedCid !== resolvedCompanyId) {
    throw new Error(
      'CROSS_COMPANY_MUTATION_BLOCKED: Selected project does not belong to the specified contractor company.'
    );
  }
  if (
    !originating &&
    cookieCid &&
    !['ALL', 'ALL_COMPANIES'].includes(cookieCid.toUpperCase()) &&
    resolvedCompanyId &&
    cookieCid !== resolvedCompanyId &&
    !params.allowSwitchFromConsolidated
  ) {
    throw new Error(
      'CROSS_COMPANY_SCOPE_CONFLICT: Active contractor company differs from the target project owner. Switch company scope before submitting.'
    );
  }

  return { actor, projectId: submitted, companyId: resolvedCompanyId };
}
