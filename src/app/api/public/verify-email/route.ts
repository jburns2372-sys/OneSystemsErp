import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { token?: string } | null;
  const rawToken = String(body?.token || '').trim();
  if (!rawToken || rawToken.length < 16) {
    return NextResponse.json({ success: false, error: 'Invalid verification token.' }, { status: 400 });
  }

  const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
  const reg = await prisma.contractorRegistration.findFirst({
    where: {
      emailVerificationTokenHash: tokenHash,
      approvalStatus: 'PENDING_EMAIL',
    },
  });

  if (!reg) {
    return NextResponse.json(
      { success: false, error: 'Verification token is invalid or already used.' },
      { status: 404 }
    );
  }

  if (reg.emailVerificationExpiresAt && reg.emailVerificationExpiresAt <= new Date()) {
    return NextResponse.json(
      { success: false, error: 'Verification token has expired. Request a new verification link.' },
      { status: 410 }
    );
  }

  await prisma.contractorRegistration.update({
    where: { id: reg.id },
    data: {
      emailVerifiedAt: new Date(),
      emailVerificationTokenHash: null,
      approvalStatus: 'PENDING_REVIEW',
    },
  });

  return NextResponse.json({
    success: true,
    message: 'Business email verified. Your application is now queued for OSIPI corporate verification and approval.',
  });
}
