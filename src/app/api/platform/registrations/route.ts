import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { isGlobalTenantAdminRole } from '@/lib/uboq/project-ownership';
import { prisma } from '@/lib/prisma';
import { runIdempotentTenantProvisioning } from '@/lib/sec63/provisioning';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor || !isGlobalTenantAdminRole(actor.role)) {
    return NextResponse.json({ success: false, error: 'PLATFORM_ADMIN_REQUIRED' }, { status: 403 });
  }

  const [registrations, tenants, provisioningRuns] = await Promise.all([
    prisma.contractorRegistration.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        companyLegalName: true,
        tradeName: true,
        authorizedRepName: true,
        authorizedRepTitle: true,
        businessEmail: true,
        mobileNumber: true,
        emailVerifiedAt: true,
        corpVerificationStatus: true,
        approvalStatus: true,
        provisionedTenantId: true,
        createdAt: true,
      },
    }),
    prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        slug: true,
        displayName: true,
        status: true,
        verificationStatus: true,
        securityStatus: true,
        setupStatus: true,
        isSandbox: true,
        createdAt: true,
      },
    }),
    prisma.tenantProvisioningRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: 50,
    }),
  ]);

  return NextResponse.json(
    { success: true, registrations, tenants, provisioningRuns },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor || !isGlobalTenantAdminRole(actor.role)) {
    return NextResponse.json({ success: false, error: 'PLATFORM_ADMIN_REQUIRED' }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    registrationId?: string;
    action?: 'APPROVE_AND_PROVISION' | 'REJECT';
    rejectionReason?: string;
  } | null;

  const registrationId = String(body?.registrationId || '').trim();
  const action = body?.action;
  if (!registrationId || !action) {
    return NextResponse.json({ success: false, error: 'registrationId and action are required' }, { status: 400 });
  }

  const reg = await prisma.contractorRegistration.findUnique({ where: { id: registrationId } });
  if (!reg) {
    return NextResponse.json({ success: false, error: 'Registration not found' }, { status: 404 });
  }

  if (action === 'REJECT') {
    const updated = await prisma.contractorRegistration.update({
      where: { id: reg.id },
      data: {
        approvalStatus: 'REJECTED',
        corpVerificationStatus: 'REJECTED',
        reviewedById: actor.userId,
        reviewedAt: new Date(),
        rejectionReason: String(body?.rejectionReason || 'Rejected by OSIPI review').trim(),
      },
    });
    return NextResponse.json({ success: true, registration: updated });
  }

  if (!reg.emailVerifiedAt) {
    return NextResponse.json(
      { success: false, error: 'Cannot approve registration before business email verification.' },
      { status: 409 }
    );
  }

  await prisma.contractorRegistration.update({
    where: { id: reg.id },
    data: {
      approvalStatus: 'APPROVED',
      corpVerificationStatus: 'VERIFIED',
      reviewedById: actor.userId,
      reviewedAt: new Date(),
    },
  });

  const provisioning = await runIdempotentTenantProvisioning({
    idempotencyKey: `prov_reg_${reg.id}`,
    registrationId: reg.id,
    companyLegalName: reg.companyLegalName,
    tradeName: reg.tradeName,
    adminEmail: reg.businessEmail,
    adminName: reg.authorizedRepName,
    adminPasswordHash: reg.passwordHash,
    startedById: actor.userId,
    isSandbox: false,
  });

  return NextResponse.json({ success: true, provisioning }, { status: 201 });
}
