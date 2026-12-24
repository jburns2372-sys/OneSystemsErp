'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { isGlobalTenantAdminRole } from '@/lib/uboq/project-ownership';
import { discoverAuthorizedProjectIds } from '@/lib/uboq/project-discovery';
import {
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  isConsolidatedScopeValue,
  normalizeScopeToken,
} from '@/lib/project-scope-constants';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days across sessions

export async function setActiveProjectCookie(
  projectIdOrScope: string | null
): Promise<{ ok: boolean; scopeValue: string; error?: string }> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return { ok: false, scopeValue: CONSOLIDATED_ASSIGNED_SCOPE, error: 'UNAUTHORIZED' };
  }

  const isGlobalAdmin = isGlobalTenantAdminRole(actor.role);
  const normalized = normalizeScopeToken(projectIdOrScope, isGlobalAdmin);
  const cookieStore = await cookies();

  const isProd = process.env.NODE_ENV === 'production';
  const cookieOpts = {
    maxAge: COOKIE_MAX_AGE_SECONDS,
    path: '/',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
  };

  if (isConsolidatedScopeValue(normalized)) {
    const safeScope =
      normalized === CONSOLIDATED_COMPANY_SCOPE && isGlobalAdmin
        ? CONSOLIDATED_COMPANY_SCOPE
        : CONSOLIDATED_ASSIGNED_SCOPE;
    // Delete concrete activeProjectId so legacy modules never query projectId = 'ALL_COMPANY'
    cookieStore.delete('activeProjectId');
    cookieStore.set('projectScopeMode', safeScope, cookieOpts);
    // Reconcile legacy executive_projectId cookie cleanly
    cookieStore.set('executive_projectId', 'ALL', cookieOpts);
    revalidatePath('/', 'layout');
    revalidatePath('/executive', 'layout');
    return { ok: true, scopeValue: safeScope };
  }

  // Validate specific project selection strictly against server-signed authorized project discovery
  const disc = await discoverAuthorizedProjectIds(prisma, {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion,
  });
  if (disc.status !== 'OK' || (disc.usedDiscoveryRpc && !disc.projectIds.includes(normalized))) {
    return {
      ok: false,
      scopeValue: isGlobalAdmin ? CONSOLIDATED_COMPANY_SCOPE : CONSOLIDATED_ASSIGNED_SCOPE,
      error: 'UNAUTHORIZED_PROJECT_SCOPE',
    };
  }
  if (!disc.usedDiscoveryRpc) {
    const allowedNonRls = await prisma.project.findFirst({
      where: isGlobalAdmin
        ? { id: normalized }
        : {
            id: normalized,
            OR: [
              { managerId: actor.userId },
              { userAssignments: { some: { userId: actor.userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
            ],
          },
      select: { id: true },
    });
    if (!allowedNonRls) {
      return {
        ok: false,
        scopeValue: isGlobalAdmin ? CONSOLIDATED_COMPANY_SCOPE : CONSOLIDATED_ASSIGNED_SCOPE,
        error: 'UNAUTHORIZED_PROJECT_SCOPE',
      };
    }
  }

  // Persist synchronized httpOnly cookies for both Main ERP and Executive Command Center
  cookieStore.set('activeProjectId', normalized, cookieOpts);
  cookieStore.set('projectScopeMode', 'PROJECT', cookieOpts);
  cookieStore.set('executive_projectId', normalized, cookieOpts);

  // Automatically align activeCompanyId to the selected project's authoritative contractor company
  try {
    const { withUboqRlsContext } = await import('@/lib/uboq/project-ownership');
    const proj = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: normalized },
      () => prisma.project.findUnique({ where: { id: normalized }, select: { companyId: true } })
    );
    if (proj?.companyId) {
      cookieStore.set('activeCompanyId', proj.companyId, cookieOpts);
      cookieStore.set('companyScopeMode', 'COMPANY', cookieOpts);
    }
  } catch {
    // non-fatal fallback
  }

  revalidatePath('/', 'layout');
  revalidatePath('/executive', 'layout');
  return { ok: true, scopeValue: normalized };
}

export async function getActiveProjectCookie(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw =
    (cookieStore.get('activeProjectId')?.value ||
      cookieStore.get('executive_projectId')?.value ||
      '').trim();
  if (!raw || isConsolidatedScopeValue(raw)) {
    return null;
  }
  return raw;
}

export async function getActiveCompanyCookie(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = (cookieStore.get('activeCompanyId')?.value || '').trim();
  if (!raw || ['ALL', 'ALL_COMPANIES'].includes(raw.toUpperCase())) {
    return null;
  }
  return raw;
}

export async function requireActiveProject(): Promise<string> {
  const projectId = await getActiveProjectCookie();
  if (!projectId) {
    throw new Error(
      'No specific active project selected. Select a Contractor Company and one specific authorized project from the header scope selectors to perform this transaction.'
    );
  }
  return projectId;
}

export async function requireExplicitCompanyAndProject(): Promise<{ companyId: string; projectId: string }> {
  const [companyId, projectId] = await Promise.all([getActiveCompanyCookie(), getActiveProjectCookie()]);
  if (!companyId || !projectId) {
    throw new Error(
      'EXPLICIT_COMPANY_AND_PROJECT_REQUIRED: Consolidated reporting scope cannot create transactions. Select both a Contractor Company and a specific Project first.'
    );
  }
  return { companyId, projectId };
}
