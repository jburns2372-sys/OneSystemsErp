import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * GET /api/portal/[token]
 * Scoped, expiring, watermarked Subcontractor/Client external view (Section 14).
 * Never grants internal ERP roles or exposes unrelated contractor records.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const raw = String(token || '').trim();
  if (!raw || raw.length < 16) {
    return NextResponse.json({ success: false, error: 'Invalid portal link.' }, { status: 400 });
  }

  const tokenHash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  const grant = await prisma.externalPortalToken.findUnique({
    where: { tokenHash },
  });

  if (!grant || grant.revokedAt) {
    return NextResponse.json({ success: false, error: 'Portal link is invalid or revoked.' }, { status: 404 });
  }
  if (grant.expiresAt <= new Date()) {
    return NextResponse.json({ success: false, error: 'Portal link has expired.' }, { status: 410 });
  }

  await prisma.externalPortalToken.update({
    where: { id: grant.id },
    data: { accessCount: { increment: 1 }, lastAccessedAt: new Date() },
  });

  return NextResponse.json(
    {
      success: true,
      portalType: grant.portalType,
      entityType: grant.entityType,
      entityId: grant.entityId,
      projectId: grant.projectId,
      watermark: grant.watermarkText,
      expiresAt: grant.expiresAt,
      readOnlyNotice:
        'Scoped external collaboration view. Formal sign-off or approval actions require verified recipient identity.',
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
