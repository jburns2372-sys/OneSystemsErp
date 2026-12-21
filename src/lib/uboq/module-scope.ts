import 'server-only';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { discoverAuthorizedProjectIds, listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';

export interface ActiveProjectScope {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion: number;
  readonly projectId: string;
  run<T>(task: () => Promise<T>): Promise<T>;
}

/**
 * Resolves the authenticated operational actor and active specific project (from explicit param
 * or canonical `activeProjectId` cookie), returning a signed RLS runner that verifies project
 * ownership before executing any FORCE-RLS Prisma query.
 *
 * Security & UX invariant:
 * - NEVER silently substitutes projects[0] when the user is in consolidated `ALL_COMPANY` / `ALL_ASSIGNED`
 *   scope. Returns `null` when no specific authorized project is selected so callers display an
 *   explicit project-selection instruction rather than creating records in an arbitrary project.
 * - Rejects stale/revoked/unauthorized cookie project IDs cleanly (returns `null`).
 */
export async function getActiveProjectScope(
  explicitProjectId?: string | null,
  options?: { requireSpecificProject?: boolean }
): Promise<ActiveProjectScope | null> {
  const actor = await verifyOperationalSession();
  if (!actor) return null;

  const cookieStore = await cookies();
  const cookieProject =
    cookieStore.get('activeProjectId')?.value || cookieStore.get('executive_projectId')?.value || '';
  const candidate = (explicitProjectId || cookieProject || '').trim();
  const hasConcreteCandidate = Boolean(candidate) && !isConsolidatedScopeValue(candidate);

  // Revalidate project membership / authorization before binding scope
  const disc = await discoverAuthorizedProjectIds(prisma, {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion,
  });
  if (disc.status === 'UNAUTHORIZED' || disc.status === 'ERROR') {
    return null;
  }

  let projectId: string | null = null;
  if (hasConcreteCandidate) {
    if (disc.status === 'OK' && disc.usedDiscoveryRpc && !disc.projectIds.includes(candidate)) {
      return null;
    }
    projectId = candidate;
  } else if (options?.requireSpecificProject) {
    // Strict mutation / project-specific mode: NEVER substitute projects[0] under consolidated scope
    return null;
  } else {
    // Read-only company/detail table fallback: establish a valid signed RLS session context
    const discovered = await listAuthorizedProjectsBasic(prisma, {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion,
    });
    projectId = discovered.projects[0]?.id || null;
  }

  if (!projectId) return null;
  const run = <T>(task: () => Promise<T>) =>
    withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        return task();
      }
    );

  return {
    userId: actor.userId,
    role: actor.role,
    sessionVersion: actor.sessionVersion,
    projectId,
    run,
  };
}

/**
 * Runs a task across either the active selected specific project (validated against authorized
 * project discovery) or across all authorized projects discovered for the signed-in actor
 * when in consolidated `ALL_COMPANY` / `ALL_ASSIGNED` scope, merging results safely under FORCE RLS.
 */
export async function runAcrossAuthorizedProjectScope<T>(
  task: (projectId: string, scope: ActiveProjectScope) => Promise<T[]>,
  explicitProjectId?: string | null
): Promise<{
  items: T[];
  projectIds: string[];
  isConsolidated: boolean;
  actor: { userId: string; role: string; sessionVersion: number } | null;
}> {
  const actor = await verifyOperationalSession();
  if (!actor) return { items: [], projectIds: [], isConsolidated: true, actor: null };

  const cookieStore = await cookies();
  const cookieProject =
    cookieStore.get('activeProjectId')?.value || cookieStore.get('executive_projectId')?.value || '';
  const preferred = (explicitProjectId || cookieProject || '').trim();

  const discovered = await listAuthorizedProjectsBasic(prisma, {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion,
  });
  const authorizedIds = discovered.projects
    .filter((p) => String(p.status || '').toUpperCase() !== 'ARCHIVED')
    .map((p) => p.id);
  const allAuthorizedSet = new Set(discovered.projects.map((p) => p.id));

  let projectIds: string[] = [];
  let isConsolidated = true;
  if (preferred && !isConsolidatedScopeValue(preferred)) {
    if (allAuthorizedSet.has(preferred)) {
      projectIds = [preferred];
      isConsolidated = false;
    } else if (explicitProjectId) {
      // Explicit URL/API request for an unauthorized project -> fail closed with 0 items
      return { items: [], projectIds: [], isConsolidated: false, actor };
    } else {
      // Stale cookie -> fall back safely to authorized consolidated projects
      projectIds = authorizedIds;
      isConsolidated = true;
    }
  } else {
    projectIds = authorizedIds;
    isConsolidated = true;
  }

  const allItems: T[] = [];
  const concurrency = 6;
  let cursor = 0;

  const worker = async () => {
    while (cursor < projectIds.length) {
      const pid = projectIds[cursor++];
      try {
        const scope: ActiveProjectScope = {
          userId: actor.userId,
          role: actor.role,
          sessionVersion: actor.sessionVersion,
          projectId: pid,
          run: <R>(fn: () => Promise<R>) =>
            withUboqRlsContext(
              { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid },
              async () => {
                await assertProjectGraphOwnership(prisma, {
                  userId: actor.userId,
                  userRole: actor.role,
                  projectId: pid,
                });
                return fn();
              }
            ),
        };
        const rows = await scope.run(() => task(pid, scope));
        if (Array.isArray(rows)) allItems.push(...rows);
      } catch {
        // Skip unauthorized or inaccessible project cleanly
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, projectIds.length) }, () => worker())
  );

  return { items: allItems, projectIds, isConsolidated, actor };
}
