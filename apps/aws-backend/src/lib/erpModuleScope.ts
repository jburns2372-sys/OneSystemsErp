import { backendPrisma } from './prismaRls';
import { requirePermission } from './permissions';

const GLOBAL_SCOPE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMIN',
  'DIRECTOR',
  'DIRECTORS',
  'PROJECT_DIRECTOR',
  'EXECUTIVE',
  'PRESIDENT',
]);

export class BackendModuleAccessError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string
  ) {
    super(message || code);
  }
}

export interface VerifiedBackendActor {
  readonly userId: string;
  readonly role: string;
  readonly isGlobalScope: boolean;
  readonly authorizedProjectIds: readonly string[];
  readonly authorizedProjectSet: ReadonlySet<string>;
}

/**
 * Resolves the authenticated actor strictly from server-verified request identity
 * (`req.user.id` or `x-user-session`), IGNORING client-supplied `x-simulated-role`
 * and rejecting mismatched body actor/session claims.
 */
export async function resolveVerifiedBackendActor(
  req: any,
  options?: {
    readonly moduleName?: string;
    readonly permissionAction?: string;
    readonly bodyActorField?: string;
  }
): Promise<VerifiedBackendActor> {
  const verifiedUserId =
    (typeof req.user?.id === 'string' && req.user.id.trim()) ||
    (typeof req.headers?.['x-user-session'] === 'string' && req.headers['x-user-session'].trim()) ||
    '';

  if (!verifiedUserId) {
    throw new BackendModuleAccessError(401, 'UNAUTHORIZED', 'Unauthorized: Authenticated session required');
  }

  const bodySessionToken = typeof req.body?.sessionToken === 'string' ? req.body.sessionToken.trim() : '';
  if (bodySessionToken && bodySessionToken !== verifiedUserId) {
    throw new BackendModuleAccessError(403, 'FORBIDDEN_ACTOR_MISMATCH', 'Forbidden: Session token does not match authenticated user');
  }

  if (options?.bodyActorField) {
    const claimed = typeof req.body?.[options.bodyActorField] === 'string' ? req.body[options.bodyActorField].trim() : '';
    if (claimed && claimed !== verifiedUserId) {
      throw new BackendModuleAccessError(
        403,
        'FORBIDDEN_ACTOR_MISMATCH',
        `Forbidden: Body ${options.bodyActorField} does not match authenticated user`
      );
    }
  }

  const user = await backendPrisma.user.findUnique({
    where: { id: verifiedUserId },
    select: { id: true, role: true, status: true, lockedUntil: true },
  });
  if (!user) {
    throw new BackendModuleAccessError(401, 'UNAUTHORIZED', 'Unauthorized: User not found');
  }
  if ((user.status && user.status !== 'ACTIVE') || (user.lockedUntil && user.lockedUntil > new Date())) {
    throw new BackendModuleAccessError(403, 'ACCOUNT_INACTIVE', 'Forbidden: Account is inactive or locked');
  }

  // Enforce module PBAC strictly from authoritative DB role — NEVER passing x-simulated-role!
  if (options?.moduleName && options?.permissionAction) {
    try {
      await requirePermission(user.id, options.moduleName, options.permissionAction, undefined);
    } catch (err: any) {
      throw new BackendModuleAccessError(403, 'PERMISSION_DENIED', err?.message || 'Permission denied');
    }
  }

  const upperRole = String(user.role || '').toUpperCase();
  const isGlobalScope = GLOBAL_SCOPE_ROLES.has(upperRole);
  if (isGlobalScope) {
    return {
      userId: user.id,
      role: user.role,
      isGlobalScope: true,
      authorizedProjectIds: [],
      authorizedProjectSet: new Set<string>(),
    };
  }

  const projects = await backendPrisma.project.findMany({
    where: {
      OR: [
        { managerId: user.id },
        {
          userAssignments: {
            some: {
              userId: user.id,
              assignmentStatus: { in: ['ACTIVE', 'active'] },
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  const ids = projects.map((p) => p.id);
  return {
    userId: user.id,
    role: user.role,
    isGlobalScope: false,
    authorizedProjectIds: ids,
    authorizedProjectSet: new Set<string>(ids),
  };
}

export function assertAuthorizedProjectAccess(
  actor: VerifiedBackendActor,
  projectId: string | null | undefined,
  allowUnassignedGlobal = false
): void {
  if (actor.isGlobalScope) return;
  if (!projectId) {
    if (allowUnassignedGlobal) return;
    throw new BackendModuleAccessError(403, 'PROJECT_SCOPE_REQUIRED', 'Forbidden: Authorized projectId is required');
  }
  if (!actor.authorizedProjectSet.has(projectId)) {
    throw new BackendModuleAccessError(403, 'PROJECT_ACCESS_DENIED', 'Forbidden: Cross-project access denied');
  }
}

export function handleModuleRouteError(res: any, error: any) {
  if (error instanceof BackendModuleAccessError) {
    return res.status(error.status).json({ success: false, error: error.message, code: error.code });
  }
  const msg = String(error?.message || 'Internal error');
  if (/unauthorized/i.test(msg)) {
    return res.status(401).json({ success: false, error: msg });
  }
  if (/forbidden|denied|permission/i.test(msg)) {
    return res.status(403).json({ success: false, error: msg });
  }
  return res.status(500).json({ success: false, error: msg });
}
