import 'server-only';
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { buildTenantStoragePrefix } from '@/lib/tenant-namespace';

export const PROVISIONING_STEPS = [
  'INIT',
  'TENANT_CREATED',
  'COMPANY_CREATED',
  'ADMIN_BOUND',
  'NUMBERING_READY',
  'STORAGE_READY',
  'SECURITY_INITIALIZED',
  'COMPLETED',
] as const;

export type ProvisioningStep = (typeof PROVISIONING_STEPS)[number];

export function slugifyTenantCode(raw: string): string {
  const base = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || `contractor-${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Durable, idempotent, resumable contractor tenant provisioning state machine (Section 7.2).
 * Workspace remains inaccessible (`securityStatus !== 'INITIALIZED'`) until all steps complete.
 */
export async function runIdempotentTenantProvisioning(params: {
  idempotencyKey: string;
  registrationId?: string | null;
  companyLegalName: string;
  tradeName?: string | null;
  adminEmail: string;
  adminName: string;
  adminPasswordHash: string;
  startedById: string;
  isSandbox?: boolean;
}) {
  const existingRun = await prisma.tenantProvisioningRun.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  });

  if (existingRun && existingRun.status === 'COMPLETED' && existingRun.tenantId) {
    return {
      resumed: true,
      alreadyCompleted: true,
      run: existingRun,
      tenantId: existingRun.tenantId,
    };
  }

  const run =
    existingRun ??
    (await prisma.tenantProvisioningRun.create({
      data: {
        idempotencyKey: params.idempotencyKey,
        registrationId: params.registrationId ?? null,
        currentStep: 'INIT',
        completedStepsJson: ['INIT'],
        status: 'IN_PROGRESS',
        startedById: params.startedById,
      },
    }));

  const completed = new Set<string>(
    Array.isArray(run.completedStepsJson) ? (run.completedStepsJson as string[]) : ['INIT']
  );

  const markStep = async (step: ProvisioningStep, tenantId?: string) => {
    completed.add(step);
    await prisma.tenantProvisioningRun.update({
      where: { id: run.id },
      data: {
        currentStep: step,
        completedStepsJson: Array.from(completed),
        ...(tenantId ? { tenantId } : {}),
        status: step === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS',
        completedAt: step === 'COMPLETED' ? new Date() : undefined,
        lastError: null,
      },
    });
  };

  try {
    let tenantId = run.tenantId;

    // Step 1: Create Tenant (inaccessible until SECURITY_INITIALIZED)
    if (!tenantId) {
      const slug = `${slugifyTenantCode(params.companyLegalName)}-${crypto.randomBytes(2).toString('hex')}`;
      const tenant = await prisma.tenant.create({
        data: {
          slug,
          displayName: params.companyLegalName.trim(),
          status: 'PROVISIONING',
          verificationStatus: 'VERIFIED',
          securityStatus: 'INITIALIZING',
          subscriptionStatus: 'STANDARD',
          setupStatus: 'NOT_STARTED',
          isSandbox: Boolean(params.isSandbox),
          createdById: params.startedById,
        },
      });
      tenantId = tenant.id;
      await markStep('TENANT_CREATED', tenantId);
    }

    // Step 2: Create default Legal Company record
    let company = await prisma.company.findFirst({
      where: { tenantId },
    });
    if (!company) {
      const code = `${params.companyLegalName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'CONT'}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      company = await prisma.company.create({
        data: {
          code,
          legalName: params.companyLegalName.trim(),
          tradeName: params.tradeName?.trim() || params.companyLegalName.trim(),
          tenantId,
          status: 'ACTIVE',
          isDefault: true,
          createdById: params.startedById,
        },
      });
      await markStep('COMPANY_CREATED', tenantId);
    }

    // Step 3: Bind Contractor Admin user + TenantMembership + CompanyUserAssignment
    let adminUser = await prisma.user.findFirst({
      where: { email: { equals: params.adminEmail.trim(), mode: 'insensitive' } },
    });
    if (!adminUser) {
      adminUser = await prisma.user.create({
        data: {
          email: params.adminEmail.trim().toLowerCase(),
          name: params.adminName.trim(),
          passwordHash: params.adminPasswordHash,
          role: 'PROJECT_DIRECTOR', // Contractor-eligible leadership role (never platform SUPER_ADMIN)
          status: 'ACTIVE',
          emailVerified: new Date(),
        },
      });
    }

    await prisma.tenantMembership.upsert({
      where: { tenantId_userId: { tenantId, userId: adminUser.id } },
      create: {
        tenantId,
        userId: adminUser.id,
        membershipRole: 'TENANT_OWNER',
        status: 'ACTIVE',
        invitedById: params.startedById,
      },
      update: { status: 'ACTIVE' },
    });

    await prisma.companyUserAssignment.upsert({
      where: { companyId_userId: { companyId: company.id, userId: adminUser.id } },
      create: {
        companyId: company.id,
        userId: adminUser.id,
        companyRole: 'COMPANY_ADMIN',
        accessLevel: 'FULL',
        status: 'ACTIVE',
        assignedById: params.startedById,
      },
      update: { status: 'ACTIVE', companyRole: 'COMPANY_ADMIN', accessLevel: 'FULL' },
    });
    await markStep('ADMIN_BOUND', tenantId);

    // Step 4: Initialize atomic numbering sequences for current fiscal year
    const fy = new Date().getFullYear();
    const docTypes: Array<[string, string]> = [
      ['MRF', `${company.code}-MR`],
      ['CANVASS', `${company.code}-CV`],
      ['PO', `${company.code}-PO`],
      ['DR', `${company.code}-DR`],
      ['MIS', `${company.code}-MIS`],
      ['VO', `${company.code}-VO`],
      ['BILLING', `${company.code}-PB`],
      ['OR', `${company.code}-OR`],
      ['SI', `${company.code}-SI`],
      ['PAYROLL', `${company.code}-PR`],
    ];
    for (const [docType, prefix] of docTypes) {
      await prisma.documentSequence.upsert({
        where: {
          tenantId_companyId_documentType_fiscalYear: {
            tenantId,
            companyId: company.id,
            documentType: docType,
            fiscalYear: fy,
          },
        },
        create: {
          tenantId,
          companyId: company.id,
          documentType: docType,
          fiscalYear: fy,
          prefix,
          lastNumber: 0,
          paddingLength: 5,
        },
        update: {},
      });
    }
    await markStep('NUMBERING_READY', tenantId);

    // Step 5: Assign tenant-specific storage namespace
    const storageNamespace = buildTenantStoragePrefix({
      tenantId,
      companyId: company.id,
      category: params.isSandbox ? 'sandbox' : 'documents',
    });
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { storageNamespace },
    });
    await markStep('STORAGE_READY', tenantId);

    // Step 6: Mark security initialized & activate workspace
    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        securityStatus: 'INITIALIZED',
        status: 'ACTIVE',
      },
    });
    await markStep('SECURITY_INITIALIZED', tenantId);

    if (params.registrationId) {
      await prisma.contractorRegistration.update({
        where: { id: params.registrationId },
        data: {
          approvalStatus: 'PROVISIONED',
          provisionedTenantId: tenantId,
        },
      });
    }

    await markStep('COMPLETED', tenantId);

    return {
      resumed: Boolean(existingRun),
      alreadyCompleted: false,
      tenantId,
      companyId: company.id,
      adminUserId: adminUser.id,
      storageNamespace,
    };
  } catch (err: any) {
    await prisma.tenantProvisioningRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        lastError: err?.message || 'Provisioning step failed',
      },
    });
    throw err;
  }
}

/**
 * Cleanly purges a disposable Demo Sandbox tenant without touching any live contractor ledgers
 * or audit sequences (Section 7.3).
 */
export async function purgeDemoSandboxTenant(params: {
  sandboxTenantId: string;
  actorUserId: string;
  actorRole: string;
}) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: params.sandboxTenantId },
    select: { id: true, isSandbox: true, displayName: true, status: true },
  });

  if (!tenant) {
    throw new Error('SEC63_SANDBOX_NOT_FOUND: Sandbox tenant does not exist.');
  }
  if (!tenant.isSandbox) {
    throw new Error('SEC63_SANDBOX_PURGE_BLOCKED: Refusing to purge a non-sandbox production/live tenant.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.tenantMembership.updateMany({
      where: { tenantId: tenant.id },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: params.actorUserId },
    });
    await tx.company.updateMany({
      where: { tenantId: tenant.id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });
    await tx.tenant.update({
      where: { id: tenant.id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        userId: params.actorUserId,
        userRole: params.actorRole,
        moduleName: 'DEMO_SANDBOX',
        transactionId: tenant.id,
        actionType: 'PURGE_DEMO_SANDBOX',
        newValue: JSON.stringify({ sandboxTenantId: tenant.id, purgedAt: new Date().toISOString() }),
        remarks: `Governed purge of disposable Demo Sandbox "${tenant.displayName}"`,
      },
    });
  });

  return { purged: true, sandboxTenantId: tenant.id };
}
