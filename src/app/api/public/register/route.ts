import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const ipHits = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = ipHits.get(ip);
  if (!entry || entry.resetAt <= now) {
    ipHits.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count += 1;
  return true;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { success: false, code: 'RATE_LIMITED', error: 'Too many registration attempts. Please try again later.' },
      { status: 429 }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  if (!body) {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  const companyLegalName = String(body.companyLegalName || '').trim();
  const tradeName = String(body.tradeName || '').trim() || null;
  const authorizedRepName = String(body.authorizedRepName || '').trim();
  const authorizedRepTitle = String(body.authorizedRepTitle || '').trim();
  const businessEmail = String(body.businessEmail || '').trim().toLowerCase();
  const mobileNumber = String(body.mobileNumber || '').trim();
  const password = String(body.password || '');

  if (
    companyLegalName.length < 3 ||
    authorizedRepName.length < 2 ||
    authorizedRepTitle.length < 2 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail) ||
    mobileNumber.length < 7 ||
    password.length < 12
  ) {
    return NextResponse.json(
      {
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'Complete all required corporate registration fields (password must be at least 12 characters).',
      },
      { status: 400 }
    );
  }

  if (!body.acceptTerms || !body.acceptPrivacy || !body.acknowledgeDpo) {
    return NextResponse.json(
      {
        success: false,
        code: 'CONSENT_REQUIRED',
        error: 'Terms of Service, Privacy Notice (RA 10173), and DPO acknowledgement are required.',
      },
      { status: 400 }
    );
  }

  // Duplicate detection (business email or legal name)
  const existing = await prisma.contractorRegistration.findFirst({
    where: {
      OR: [
        { businessEmail: { equals: businessEmail, mode: 'insensitive' } },
        { companyLegalName: { equals: companyLegalName, mode: 'insensitive' } },
      ],
      approvalStatus: { in: ['PENDING_EMAIL', 'PENDING_REVIEW', 'APPROVED', 'PROVISIONED'] },
    },
    select: { id: true, approvalStatus: true },
  });

  if (existing) {
    return NextResponse.json(
      {
        success: false,
        code: 'DUPLICATE_REGISTRATION',
        error: 'A registration for this company or business email already exists.',
      },
      { status: 409 }
    );
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
  const passwordHash = await bcrypt.hash(password, 12);
  const now = new Date();

  const reg = await prisma.contractorRegistration.create({
    data: {
      companyLegalName,
      tradeName,
      authorizedRepName,
      authorizedRepTitle,
      businessEmail,
      mobileNumber,
      passwordHash,
      acceptedTermsAt: now,
      acceptedPrivacyAt: now,
      acknowledgedDpoAt: now,
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      approvalStatus: 'PENDING_EMAIL',
      requestIp: ip,
    },
    select: {
      id: true,
      companyLegalName: true,
      businessEmail: true,
      approvalStatus: true,
      createdAt: true,
    },
  });

  return NextResponse.json(
    {
      success: true,
      registration: reg,
      message: 'Registration received. Verify your business email to submit for OSIPI review.',
    },
    { status: 201 }
  );
}
