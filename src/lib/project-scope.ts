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
  readonly discoveryStatus: 'OK' | 'UNAUTHORIZED' | 'DISCOVERY_RPC_UNAVAILABLE' | 'ERROR';
  readonly staleCookieDetected: boolean;
  readonly unauthorizedRequestedProjectId: string | null;
  readonly conflictError: string | null;
}

/**
 * Single authoritative server-side Project Scope resolver for OneSystemsERP.
 * Reconciles `activeProjectId` and legacy `executive_projectId` cookies against
 * PostgreSQL-signed authorized project discovery (`phase9_list_authorized_project_ids`).
 *
 * Security invariants:
 * - Never trusts cookies, URL params, or `simulatedRole` to expand project scope.
 * - Never treats `ALL` / `ALL_COMPANY` / `ALL_ASSIGNED` as a database project ID.
 * - Immediately rejects stale, revoked, unauthorized, or conflicting project selections.
 */
async function _resolveAuthoritativeProjectScopeImpl(options?: {
  urlProjectId?: string | null;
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

  const discovered = await listAuthorizedProjects(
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
  );

  const allAuthorized = [...discovered.projects].sort((a, b) => a.name.localeCompare(b.name));
  const visibleAuthorized = options?.includeArchived
    ? allAuthorized
    : allAuthorized.filter((p) => String(p.status || '').toUpperCase() !== 'ARCHIVED');

  const authorizedIdSet = new Set(allAuthorized.map((p) => p.id));
  const authorizedProjectIds = visibleAuthorized.map((p) => p.id);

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
  let staleCookieDetected = false;

  if (explicitTarget) {
    if (!authorizedIdSet.has(explicitTarget)) {
      unauthorizedRequestedProjectId = explicitTarget;
      return {
        actor,
        mode: defaultConsolidated,
        scopeValue: defaultConsolidated,
        scopeLabel: consolidatedScopeLabel(isGlobalAdmin, defaultConsolidated),
        isConsolidated: true,
        isGlobalAdmin,
        activeProjectId: null,
        activeProject: null,
        authorizedProjectIds,
        authorizedProjects: visibleAuthorized,
        discoveryStatus: discovered.status,
        staleCookieDetected: false,
        unauthorizedRequestedProjectId,
        conflictError: conflictError || 'UNAUTHORIZED_PROJECT_ACCESS',
      };
    }

    const activeProject = allAuthorized.find((p) => p.id === explicitTarget) || null;
    return {
      actor,
      mode: 'PROJECT',
      scopeValue: explicitTarget,
      scopeLabel: activeProject?.name || explicitTarget,
      isConsolidated: false,
      isGlobalAdmin,
      activeProjectId: explicitTarget,
      activeProject,
      authorizedProjectIds,
      authorizedProjects: visibleAuthorized,
      discoveryStatus: discovered.status,
      staleCookieDetected: false,
      unauthorizedRequestedProjectId: null,
      conflictError,
    };
  }

  // No explicit target -> evaluate persisted cookie strictly against authorizedIdSet
  if (rawCookie && !isConsolidatedScopeValue(rawCookie)) {
    if (authorizedIdSet.has(rawCookie)) {
      const activeProject = allAuthorized.find((p) => p.id === rawCookie) || null;
      return {
        actor,
        mode: 'PROJECT',
        scopeValue: rawCookie,
        scopeLabel: activeProject?.name || rawCookie,
        isConsolidated: false,
        isGlobalAdmin,
        activeProjectId: rawCookie,
        activeProject,
        authorizedProjectIds,
        authorizedProjects: visibleAuthorized,
        discoveryStatus: discovered.status,
        staleCookieDetected: false,
        unauthorizedRequestedProjectId: null,
        conflictError: null,
      };
    }
    // Cookie pointed to a revoked, deleted, or unauthorized project -> fail closed back to consolidated scope
    staleCookieDetected = true;
  }

  const mode: ProjectScopeMode =
    rawScopeModeCookie === CONSOLIDATED_ASSIGNED_SCOPE ||
    rawCookie.toUpperCase() === CONSOLIDATED_ASSIGNED_SCOPE
      ? CONSOLIDATED_ASSIGNED_SCOPE
      : defaultConsolidated;

  return {
    actor,
    mode,
    scopeValue: mode,
    scopeLabel: consolidatedScopeLabel(isGlobalAdmin, mode),
    isConsolidated: true,
    isGlobalAdmin,
    activeProjectId: null,
    activeProject: null,
    authorizedProjectIds,
    authorizedProjects: visibleAuthorized,
    discoveryStatus: discovered.status,
    staleCookieDetected,
    unauthorizedRequestedProjectId: null,
    conflictError: null,
  };
}

const _resolveDefaultScopeCached = cache(() => _resolveAuthoritativeProjectScopeImpl());

export async function resolveAuthoritativeProjectScope(options?: {
  urlProjectId?: string | null;
  submittedProjectId?: string | null;
  originatingProjectId?: string | null;
  includeArchived?: boolean;
}): Promise<AuthoritativeProjectScope> {
  if (
    !options ||
    (!options.urlProjectId &&
      !options.submittedProjectId &&
      !options.originatingProjectId &&
      !options.includeArchived)
  ) {
    return _resolveDefaultScopeCached();
  }
  return _resolveAuthoritativeProjectScopeImpl(options);
}

/**
 * Server-side mutation guard enforcing Project Context Inheritance:
 * verifies actor authorization, rejects ALL/consolidated tokens, and rejects any mismatch
 * between active project cookie, URL parameter, originating transaction, and submitted projectId.
 */
export async function assertProjectMutationContext(params: {
  submittedProjectId: string | null | undefined;
  expectedActiveProjectId?: string | null;
  originatingProjectId?: string | null;
  allowSwitchFromConsolidated?: boolean;
}): Promise<{
  actor: VerifiedOperationalActor;
  projectId: string;
}> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    throw new Error('UNAUTHORIZED: Active authenticated session required.');
  }

  const submitted = (params.submittedProjectId || '').trim();
  if (!submitted || isConsolidatedScopeValue(submitted)) {
    throw new Error(
      'PROJECT_SCOPE_REQUIRED: Consolidated scope cannot be used to create or mutate transactions. Select one specific authorized project.'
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

  await withUboqRlsContext(
    { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: submitted },
    async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: submitted,
      });
    }
  );

  return { actor, projectId: submitted };
}
