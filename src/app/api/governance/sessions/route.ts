import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { isMfaRequiredForRole } from '@/lib/sec63/access-governance';

export const dynamic = 'force-dynamic';

/**
 * GET /api/governance/sessions — Self-service active sessions & MFA status (Section 9.7).
 */
export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const [user, recentLogins] = await Promise.all([
    prisma.user.findUnique({
      where: { id: actor.userId },
      select: { id: true, email: true, role: true, sessionVersion: true, mfaEnabled: true, mfaEnrolledAt: true },
    }),
    prisma.userLoginLog.findMany({
      where: { userId: actor.userId },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: { id: true, ipAddress: true, deviceInfo: true, status: true, createdAt: true },
    }),
  ]);

  return NextResponse.json(
    {
      success: true,
      sessionVersion: user?.sessionVersion ?? actor.sessionVersion,
      mfaRequired: isMfaRequiredForRole(actor.role),
      mfaEnabled: Boolean(user?.mfaEnabled),
      mfaEnrolledAt: user?.mfaEnrolledAt ?? null,
      recentSessions: recentLogins,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * DELETE /api/governance/sessions — Immediate self-service revocation of all active sessions
 * by atomically incrementing `User.sessionVersion`.
 */
export async function DELETE() {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const updated = await prisma.user.update({
    where: { id: actor.userId },
    data: { sessionVersion: { increment: 1 } },
    select: { id: true, sessionVersion: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: actor.userId,
      userRole: actor.role,
      moduleName: 'SESSION_SECURITY',
      transactionId: actor.userId,
      actionType: 'REVOKE_ALL_ACTIVE_SESSIONS',
      newValue: JSON.stringify({ sessionVersion: updated.sessionVersion }),
      remarks: 'Self-service immediate active session revocation',
    },
  });

  return NextResponse.json({
    success: true,
    revoked: true,
    newSessionVersion: updated.sessionVersion,
  });
}
