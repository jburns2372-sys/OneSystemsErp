'use server';

import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { logFullSecurityEvent } from '@/lib/securityLogger';

/**
 * PERMANENTLY RETIRED — Legacy Unrestricted System-Wide Master Reset.
 * Replaced by governed project-specific Reset, Deletion, Archive & Recovery Management
 * (/settings -> /api/settings/project-governance/**) with Project Director request
 * authority, separate Super Administrator step-up approval, verified encrypted backups,
 * and Gate 9D / H02 / FORCE RLS compliance.
 */
export async function resetTransactionData(_confirmationText: string) {
  let actorId: string | undefined;
  let actorRole: string | undefined;
  let actorEmail: string | undefined;
  try {
    const session = await verifySession();
    if (session?.id) {
      const u = await prisma.user.findUnique({
        where: { id: session.id },
        select: { id: true, role: true, email: true },
      });
      actorId = u?.id;
      actorRole = u?.role;
      actorEmail = u?.email ?? undefined;
    }
  } catch {
    // Best-effort actor capture for security telemetry
  }

  await logFullSecurityEvent({
    userId: actorId,
    userEmail: actorEmail,
    userRole: actorRole,
    module: 'SYSTEM_SETTINGS',
    endpoint: 'serverAction:resetTransactionData',
    actionAttempted: 'LEGACY_SYSTEM_WIDE_MASTER_RESET',
    resourceType: 'SystemReset',
    status: 'BLOCKED',
    threatType: 'LEGACY_MASTER_RESET_ATTEMPT',
    severity: 'HIGH',
    category: 'AUTHORIZATION',
    message: 'Blocked direct invocation of retired legacy system-wide resetTransactionData server action.',
    simulated: false,
  });

  if (actorId) {
    try {
      await prisma.auditLog.create({
        data: {
          userId: actorId,
          userRole: actorRole || 'UNKNOWN',
          moduleName: 'SYSTEM_SETTINGS',
          actionType: 'LEGACY_MASTER_RESET_BLOCKED',
          remarks: 'Blocked invocation of retired system-wide Master Reset server action.',
        },
      });
    } catch {
      // Do not mask fail-closed denial
    }
  }

  return {
    success: false,
    code: 'LEGACY_SYSTEM_RESET_RETIRED',
    error:
      'Legacy system-wide Master Reset has been permanently retired. Use Settings -> Project Reset, Deletion & Recovery Management (Project Director request + separate Super Administrator step-up approval).',
  };
}

export async function getCurrentUserRole() {
  try {
    const session = await verifySession();
    const sessionId = session?.id || '';
    if (!sessionId) return null;

    const currentUser = await prisma.user.findUnique({
      where: { id: sessionId },
      select: { role: true, status: true, lockedUntil: true },
    });
    if (
      !currentUser ||
      String(currentUser.status || '').toUpperCase() !== 'ACTIVE' ||
      (currentUser.lockedUntil && currentUser.lockedUntil > new Date())
    ) {
      return null;
    }
    return currentUser.role;
  } catch {
    return null;
  }
}
