'use server';
import { setActiveProjectCookie } from '@/app/actions/activeProject';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';

/**
 * Reconciled Executive Project Context setter — delegates strictly to the single
 * authoritative server-validated `setActiveProjectCookie` scope manager.
 */
export async function setExecutiveProjectContext(projectIdOrScope: string) {
  return setActiveProjectCookie(projectIdOrScope);
}

/**
 * Reconciled Executive Project directory & current scope loader — reads the single
 * authoritative project scope (`activeProjectId` / `executive_projectId`).
 */
export async function getGlobalProjectsAndContext() {
  const scope = await resolveAuthoritativeProjectScope();
  return {
    projects: scope.authorizedProjects.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      contractNumber: p.contractNumber ?? null,
      location: p.location ?? null,
      contractAmount: p.contractAmount ?? 0,
      startDate: p.startDate ?? null,
      endDate: p.endDate ?? null,
    })),
    currentProjectId: scope.isConsolidated ? scope.scopeValue : scope.activeProjectId || scope.scopeValue,
    scopeMode: scope.mode,
    scopeLabel: scope.scopeLabel,
    isGlobalAdmin: scope.isGlobalAdmin,
    discoveryStatus: scope.discoveryStatus,
    diagnosticCode: scope.conflictError ?? null,
  };
}
