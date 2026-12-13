import 'server-only';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';

export interface ActiveProjectScope {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion: number;
  readonly projectId: string;
  run<T>(task: () => Promise<T>): Promise<T>;
}

/**
 * Resolves the authenticated operational actor and active project (from explicit param or activeProjectId cookie),
 * returning a signed RLS runner that verifies project ownership before executing any FORCE-RLS Prisma query.
 */
export async function getActiveProjectScope(explicitProjectId?: string | null): Promise<ActiveProjectScope | null> {
  const actor = await verifyOperationalSession();
  if (!actor) return null;

  const cookieProject = (await cookies()).get('activeProjectId')?.value;
  let projectId = (explicitProjectId || cookieProject || '').trim();
  if (!projectId || projectId.toUpperCase() === 'ALL') {
    const discovered = await listAuthorizedProjectsBasic(prisma, {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion,
    });
    projectId = discovered.projects[0]?.id ?? '';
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
 * Runs a task across either the active selected project (when cookie != 'ALL') or across all
 * authorized projects discovered for the signed-in actor, merging array results safely under FORCE RLS.
 */
export async function runAcrossAuthorizedProjectScope<T>(
  task: (projectId: string, scope: ActiveProjectScope) => Promise<T[]>,
  explicitProjectId?: string | null
): Promise<{ items: T[]; projectIds: string[]; actor: { userId: string; role: string; sessionVersion: number } | null }> {
  const actor = await verifyOperationalSession();
  if (!actor) return { items: [], projectIds: [], actor: null };

  const cookieProject = (await cookies()).get('activeProjectId')?.value;
  const preferred = (explicitProjectId || cookieProject || '').trim();

  let projectIds: string[] = [];
  if (preferred && preferred.toUpperCase() !== 'ALL') {
    projectIds = [preferred];
  } else {
    const discovered = await listAuthorizedProjectsBasic(prisma, {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion,
    });
    projectIds = discovered.projects.map((p) => p.id);
  }

  const allItems: T[] = [];
  for (const pid of projectIds) {
    try {
      const scope: ActiveProjectScope = {
        userId: actor.userId,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
        projectId: pid,
        run: <R>(fn: () => Promise<R>) =>
          withUboqRlsContext({ userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid }, async () => {
            await assertProjectGraphOwnership(prisma, {
              userId: actor.userId,
              userRole: actor.role,
              projectId: pid,
            });
            return fn();
          }),
      };
      const rows = await scope.run(() => task(pid, scope));
      if (Array.isArray(rows)) allItems.push(...rows);
    } catch {
      // Skip unauthorized or inaccessible project cleanly
    }
  }

  return { items: allItems, projectIds, actor };
}
