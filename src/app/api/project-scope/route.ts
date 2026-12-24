import { NextResponse } from 'next/server';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';

export const dynamic = 'force-dynamic';

/**
 * GET /api/project-scope
 * Returns the server-validated authoritative Project Scope for the authenticated actor.
 * Used by client-side transaction modals and creation forms to inherit the active project
 * without duplicating authorization logic or trusting cookies directly.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const urlProjectId = url.searchParams.get('projectId');
    const includeArchived = url.searchParams.get('includeArchived') === '1';

    const scope = await resolveAuthoritativeProjectScope({
      urlProjectId,
      includeArchived,
    });

    if (!scope.actor) {
      return NextResponse.json(
        { success: false, error: 'UNAUTHORIZED' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (scope.unauthorizedRequestedProjectId) {
      return NextResponse.json(
        {
          success: false,
          error: 'UNAUTHORIZED_PROJECT_ACCESS',
          unauthorizedRequestedProjectId: scope.unauthorizedRequestedProjectId,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        mode: scope.mode,
        scopeValue: scope.scopeValue,
        scopeLabel: scope.scopeLabel,
        isConsolidated: scope.isConsolidated,
        isGlobalAdmin: scope.isGlobalAdmin,
        activeProjectId: scope.activeProjectId,
        activeProject: scope.activeProject,
        authorizedProjects: scope.authorizedProjects,
        activeCompanyId: scope.activeCompanyId,
        activeCompany: scope.activeCompany,
        authorizedCompanies: scope.authorizedCompanies,
        companyScopeMode: scope.companyScope.mode,
        companyScopeValue: scope.companyScope.scopeValue,
        staleCookieDetected: scope.staleCookieDetected,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to resolve project scope' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
