import type { PrismaClient } from '@prisma/client';
import {
  isGlobalTenantAdminRole,
  mintSignedRlsProof,
  withUboqRlsContext,
} from './project-ownership';

export const PROJECT_DISCOVERY_PROOF_SCOPE = '__PROJECT_DISCOVERY__';

export type ProjectDiscoveryStatus =
  | 'OK'
  | 'UNAUTHORIZED'
  | 'DISCOVERY_RPC_UNAVAILABLE'
  | 'ERROR';

export interface ProjectDiscoveryResult<T> {
  readonly status: ProjectDiscoveryStatus;
  readonly projects: T[];
  readonly isGlobalAdmin: boolean;
  readonly realRole: string;
  readonly diagnosticCode?: string;
  readonly message?: string;
}

export interface ProjectDiscoveryActor {
  readonly userId: string;
  readonly sessionVersion?: number;
}

function classifyPgCode(err: unknown): string {
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown } | null;
  const code = String(e?.code ?? e?.meta?.code ?? '');
  if (code) return code;
  const msg = String(e?.message ?? '');
  const m = /\b(42883|42501|22023|P0001|P2025)\b/.exec(msg);
  return m ? m[1] : '';
}

function isUndefinedOrDeniedDiscoveryRpc(err: unknown): boolean {
  const code = classifyPgCode(err);
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    code === '42883' ||
    /phase9_list_authorized_project_ids.*does not exist/i.test(msg) ||
    /permission denied for function phase9_list_authorized_project_ids/i.test(msg)
  );
}

/**
 * Discovers the authorized project IDs for an authenticated operational actor independently of
 * any activeProjectId cookie or simulatedRole cookie.
 *
 * Security invariants:
 * - Always resolves the authoritative persisted User record from DB (never trusts simulatedRole).
 * - Under PostgreSQL FORCE RLS (`oserp_compat_app` / `oserp_preview_runtime_app`), invokes the
 *   signed `SECURITY DEFINER` RPC `phase9_list_authorized_project_ids(userId, sessionVersion, proof)`.
 * - Distinguishes verified empty lists (`OK`, `projects: []`) from missing DB discovery RPC
 *   (`DISCOVERY_RPC_UNAVAILABLE`), unauthorized sessions (`UNAUTHORIZED`), and query errors (`ERROR`)
 *   so UI screens NEVER display a false "No projects yet." when discovery fails.
 */
export async function discoverAuthorizedProjectIds(
  dbInput: unknown,
  actor: ProjectDiscoveryActor
): Promise<{
  readonly status: ProjectDiscoveryStatus;
  readonly projectIds: string[];
  readonly isGlobalAdmin: boolean;
  readonly realRole: string;
  readonly usedDiscoveryRpc: boolean;
  readonly diagnosticCode?: string;
  readonly message?: string;
}> {
  const db = dbInput as PrismaClient;
  const userId = (actor.userId || '').trim();
  const sessionVersion = actor.sessionVersion ?? 0;

  if (!userId) {
    return {
      status: 'UNAUTHORIZED',
      projectIds: [],
      isGlobalAdmin: false,
      realRole: '',
      usedDiscoveryRpc: false,
      diagnosticCode: 'PROJECT_DISCOVERY_UNAUTHORIZED',
      message: 'Active authenticated session is required to load projects.',
    };
  }

  try {
    const dbUser = await db.user.findUnique({
      where: { id: userId },
    });
    if (!dbUser) {
      return {
        status: 'UNAUTHORIZED',
        projectIds: [],
        isGlobalAdmin: false,
        realRole: '',
        usedDiscoveryRpc: false,
        diagnosticCode: 'PROJECT_DISCOVERY_USER_NOT_FOUND',
        message: 'Authenticated user account could not be verified.',
      };
    }

    const userStatus = typeof dbUser.status === 'string' ? dbUser.status.toUpperCase() : 'ACTIVE';
    const isLocked = dbUser.lockedUntil instanceof Date && dbUser.lockedUntil.getTime() > Date.now();
    if (userStatus !== 'ACTIVE' || isLocked || dbUser.mustChangePassword === true) {
      return {
        status: 'UNAUTHORIZED',
        projectIds: [],
        isGlobalAdmin: false,
        realRole: dbUser.role || '',
        usedDiscoveryRpc: false,
        diagnosticCode: 'PROJECT_DISCOVERY_ACCOUNT_RESTRICTED',
        message: 'Your account is inactive, locked, or requires a password update.',
      };
    }

    const realRole = dbUser.role || '';
    const effectiveSessionVersion =
      typeof dbUser.sessionVersion === 'number' ? dbUser.sessionVersion : sessionVersion;
    const isGlobalAdmin = isGlobalTenantAdminRole(realRole);

    if (typeof db.$queryRaw === 'function') {
      const proof = mintSignedRlsProof({
        projectId: PROJECT_DISCOVERY_PROOF_SCOPE,
        userId,
        sessionVersion: effectiveSessionVersion,
      });

      if (proof) {
        try {
          const rows = await db.$queryRaw<Array<{ project_id: string }>>`
            SELECT project_id
            FROM public.phase9_list_authorized_project_ids(
              ${userId}::text,
              ${String(effectiveSessionVersion)}::text,
              ${proof}::text
            )
          `;
          return {
            status: 'OK',
            projectIds: rows.map((r) => r.project_id).filter(Boolean),
            isGlobalAdmin,
            realRole,
            usedDiscoveryRpc: true,
          };
        } catch (rpcErr) {
          if (isUndefinedOrDeniedDiscoveryRpc(rpcErr)) {
            // Check whether current DB runtime role is subject to single-project FORCE RLS (oserp_compat_app).
            // If so, bare `Project.findMany()` is guaranteed to return 0 rows and MUST NOT be misrepresented as "No projects yet."
            try {
              const roleRows = await db.$queryRaw<Array<{ is_compat_rls: boolean }>>`
                SELECT (
                  pg_has_role(current_user, 'oserp_compat_app', 'MEMBER')
                  OR pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
                  OR pg_has_role(current_user, 'oserp_legacy_app', 'MEMBER')
                ) AS is_compat_rls
              `;
              if (roleRows[0]?.is_compat_rls === true) {
                return {
                  status: 'DISCOVERY_RPC_UNAVAILABLE',
                  projectIds: [],
                  isGlobalAdmin,
                  realRole,
                  usedDiscoveryRpc: false,
                  diagnosticCode: 'PROJECT_DISCOVERY_RPC_UNAVAILABLE',
                  message:
                    'Multi-project discovery requires the authorized database function phase9_list_authorized_project_ids, which has not yet been applied in this environment. Existing projects and documents are preserved.',
                };
              }
            } catch {
              return {
                status: 'DISCOVERY_RPC_UNAVAILABLE',
                projectIds: [],
                isGlobalAdmin,
                realRole,
                usedDiscoveryRpc: false,
                diagnosticCode: 'PROJECT_DISCOVERY_RPC_UNAVAILABLE',
                message:
                  'Multi-project discovery requires the authorized database function phase9_list_authorized_project_ids. Existing projects and documents are preserved.',
              };
            }
          } else {
            const code = classifyPgCode(rpcErr);
            if (code === '42501') {
              return {
                status: 'UNAUTHORIZED',
                projectIds: [],
                isGlobalAdmin,
                realRole,
                usedDiscoveryRpc: false,
                diagnosticCode: 'PROJECT_DISCOVERY_PROOF_REJECTED',
                message: 'Project discovery authorization check failed. Please sign out and sign back in.',
              };
            }
            return {
              status: 'ERROR',
              projectIds: [],
              isGlobalAdmin,
              realRole,
              usedDiscoveryRpc: false,
              diagnosticCode: 'PROJECT_DISCOVERY_QUERY_FAILED',
              message: 'Unable to load authorized projects right now. Existing projects were not modified.',
            };
          }
        }
      }
    }

    // Non-RLS / local dev / unit-test fallback path (never reaches here under oserp_compat_app FORCE RLS)
    return {
      status: 'OK',
      projectIds: [],
      isGlobalAdmin,
      realRole,
      usedDiscoveryRpc: false,
    };
  } catch {
    return {
      status: 'ERROR',
      projectIds: [],
      isGlobalAdmin: false,
      realRole: '',
      usedDiscoveryRpc: false,
      diagnosticCode: 'PROJECT_DISCOVERY_QUERY_FAILED',
      message: 'Unable to load authorized projects due to a database connection error. Existing projects were not modified.',
    };
  }
}

/**
 * Runs a per-project RLS-scoped query over all discovered authorized project IDs in bounded
 * concurrent batches, preserving strict PostgreSQL FORCE RLS on every table read.
 */
async function loadProjectsPerIdWithRls<T>(
  projectIds: ReadonlyArray<string>,
  actor: { userId: string; sessionVersion: number },
  fetcher: (projectId: string) => Promise<T | null>
): Promise<T[]> {
  const results: Array<T | null> = new Array(projectIds.length).fill(null);
  const concurrency = 6;
  let cursor = 0;

  const worker = async () => {
    while (cursor < projectIds.length) {
      const idx = cursor++;
      const pid = projectIds[idx];
      results[idx] = await withUboqRlsContext(
        { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid },
        () => fetcher(pid)
      );
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, projectIds.length) }, () => worker())
  );

  return results.filter((item): item is T => item !== null);
}

/**
 * Unified, RLS-safe project listing across Projects page, Topbar, Executive Dashboard, and module selectors.
 * - Uses `phase9_list_authorized_project_ids` + per-project signed `withUboqRlsContext` when RLS is active.
 * - Optional `fallbackActiveProjectId` is used ONLY by Topbar when the discovery RPC is pending DBA deployment,
 *   so an already-selected active project remains visible without claiming the full list is empty.
 */
export async function listAuthorizedProjects<T>(
  dbInput: unknown,
  actor: ProjectDiscoveryActor,
  options: {
    readonly fetchById: (projectId: string) => Promise<T | null>;
    readonly fetchAllNonRls: (isGlobalAdmin: boolean) => Promise<T[]>;
    readonly fallbackActiveProjectId?: string | null;
    readonly previewRecent?: boolean;
  }
): Promise<ProjectDiscoveryResult<T>> {
  const db = dbInput as PrismaClient;
  const discovery = await discoverAuthorizedProjectIds(db, actor);

  if (discovery.status === 'UNAUTHORIZED' || discovery.status === 'ERROR') {
    return {
      status: discovery.status,
      projects: [],
      isGlobalAdmin: discovery.isGlobalAdmin,
      realRole: discovery.realRole,
      diagnosticCode: discovery.diagnosticCode,
      message: discovery.message,
    };
  }

  // Resolve exact sessionVersion from DB user if available for signed per-project RLS proofs
  let sv = actor.sessionVersion ?? 0;
  if (typeof db.user?.findUnique === 'function' && discovery.usedDiscoveryRpc) {
    try {
      const u = await db.user.findUnique({ where: { id: actor.userId }, select: { sessionVersion: true } });
      if (typeof u?.sessionVersion === 'number') sv = u.sessionVersion;
    } catch {
      /* keep actor.sessionVersion */
    }
  }

  if (discovery.status === 'DISCOVERY_RPC_UNAVAILABLE') {
    let fallbackProjects: T[] = [];
    const activePid = (options.fallbackActiveProjectId || '').trim();
    if (activePid && !['ALL', 'ALL_ASSIGNED', 'ALL_COMPANY'].includes(activePid.toUpperCase())) {
      try {
        const one = await withUboqRlsContext(
          { userId: actor.userId, sessionVersion: sv, projectId: activePid },
          () => options.fetchById(activePid)
        );
        if (one) fallbackProjects = [one];
      } catch {
        fallbackProjects = [];
      }
    }
    // This is a partial list. History supplies candidates only, never authority.
    if (options.previewRecent && process.env.VERCEL_ENV === 'preview' &&
        ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(discovery.realRole) && actor.sessionVersion !== undefined) {
      const proof = mintSignedRlsProof({
        projectId: PROJECT_DISCOVERY_PROOF_SCOPE, userId: actor.userId, sessionVersion: sv,
      });
      if (proof) {
        try {
          const hints = await db.$queryRaw<Array<{ project_id: string }>>`
            SELECT project_id FROM public.phase9_recent_project_ids(
              ${actor.userId}::text, ${String(sv)}::text, ${proof}::text
            )
          `;
          const ids = [...new Set(hints.map(row => row.project_id).filter(id =>
            Boolean(id) && (!fallbackProjects.length || id !== activePid)))].slice(0, 12);
          const recent = await loadProjectsPerIdWithRls(
            ids, { userId: actor.userId, sessionVersion: sv }, options.fetchById
          );
          fallbackProjects.push(...recent);
        } catch {
          // Rollback or failed verification must leave the existing unavailable state intact.
        }
      }
    }
    return {
      status: 'DISCOVERY_RPC_UNAVAILABLE',
      projects: fallbackProjects,
      isGlobalAdmin: discovery.isGlobalAdmin,
      realRole: discovery.realRole,
      diagnosticCode: discovery.diagnosticCode,
      message: discovery.message,
    };
  }

  try {
    if (discovery.usedDiscoveryRpc) {
      const projects = await loadProjectsPerIdWithRls(
        discovery.projectIds,
        { userId: actor.userId, sessionVersion: sv },
        options.fetchById
      );
      return {
        status: 'OK',
        projects,
        isGlobalAdmin: discovery.isGlobalAdmin,
        realRole: discovery.realRole,
      };
    }

    const projects = await options.fetchAllNonRls(discovery.isGlobalAdmin);
    return {
      status: 'OK',
      projects,
      isGlobalAdmin: discovery.isGlobalAdmin,
      realRole: discovery.realRole,
    };
  } catch {
    return {
      status: 'ERROR',
      projects: [],
      isGlobalAdmin: discovery.isGlobalAdmin,
      realRole: discovery.realRole,
      diagnosticCode: 'PROJECT_DISCOVERY_FETCH_FAILED',
      message: 'Authorized project IDs were resolved, but project details could not be loaded. Please refresh and try again.',
    };
  }
}

/**
 * Convenience helper for module project dropdowns (`id`, `name`, `status`, `startDate`, `endDate`, `contractAmount`).
 */
export async function listAuthorizedProjectsBasic(
  dbInput: unknown,
  actor: ProjectDiscoveryActor,
  options?: {
    readonly fallbackActiveProjectId?: string | null;
    readonly previewRecent?: boolean;
    readonly orderByName?: boolean;
  }
): Promise<
  ProjectDiscoveryResult<{
    id: string;
    name: string;
    status: string;
    companyId: string | null;
    location: string | null;
    contractAmount: number;
    originalContractDuration: number | null;
    startDate: Date | null;
    endDate: Date | null;
  }>
> {
  const db = dbInput as PrismaClient;
  const select = {
    id: true,
    name: true,
    status: true,
    companyId: true,
    location: true,
    contractAmount: true,
    originalContractDuration: true,
    startDate: true,
    endDate: true,
  } as const;

  const res = await listAuthorizedProjects(db, actor, {
    fallbackActiveProjectId: options?.fallbackActiveProjectId ?? null,
    previewRecent: options?.previewRecent,
    fetchById: (projectId) =>
      db.project.findUnique({ where: { id: projectId }, select }),
    fetchAllNonRls: (isGlobalAdmin) =>
      db.project.findMany({
        where: isGlobalAdmin
          ? {}
          : {
              OR: [
                { managerId: actor.userId },
                {
                  userAssignments: {
                    some: { userId: actor.userId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
                  },
                },
              ],
            },
        select,
        orderBy: options?.orderByName ? { name: 'asc' } : { createdAt: 'desc' },
      }),
  });

  if (options?.orderByName && res.projects.length > 1) {
    res.projects.sort((a, b) => a.name.localeCompare(b.name));
  }
  return res;
}
