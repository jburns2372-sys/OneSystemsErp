import { prisma } from '@/lib/prisma';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';

const COLLECTION_POSTING_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'FINANCE',
  'FINANCE_OFFICER',
  'ACCOUNTANT',
  'SITE_ACCOUNTANT',
]);

export interface CollectionActorContext {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion?: number;
  readonly activeProjectId?: string | null;
}

export async function assertCollectionPostingAuthority(actor: CollectionActorContext): Promise<void> {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required.');
  }
  const roleUpper = actor.role.toUpperCase();
  if (COLLECTION_POSTING_ROLES.has(roleUpper)) return;
  const grant = await prisma.rolePermission.findFirst({
    where: {
      moduleName: { in: ['FINANCE', 'COLLECTIONS', 'BILLING'] },
      OR: [{ canCreate: true }, { canApprove: true }],
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!grant) {
    throw new Error('FORBIDDEN: Your role does not have collection posting authority.');
  }
}

export async function fetchOutstandingReceivables(actor?: CollectionActorContext | null) {
  if (!actor?.userId) return [];

  const isGlobal = isGlobalTenantAdminRole(actor.role);
  const sessionVersion = actor.sessionVersion ?? 0;
  const preferred = actor.activeProjectId && actor.activeProjectId !== 'ALL' ? actor.activeProjectId : null;

  let projectIds: string[] = [];
  if (preferred) {
    projectIds = [preferred];
  } else {
    const discovered = await listAuthorizedProjectsBasic(
      prisma,
      { userId: actor.userId, sessionVersion },
      { previewRecent: true }
    );
    projectIds = discovered.projects.map((p) => p.id);
  }

  const results: Array<Awaited<ReturnType<typeof prisma.billing.findMany>>[number] & { project: { id: string; name: string }; payments: any[]; deductions: any[] }> = [];
  for (const pid of projectIds) {
    try {
      const rows = await withUboqRlsContext(
        { projectId: pid, userId: actor.userId, sessionVersion },
        async () => {
          await assertProjectGraphOwnership(prisma, {
            userId: actor.userId,
            userRole: actor.role,
            projectId: pid,
          });
          return prisma.billing.findMany({
            where: {
              projectId: pid,
              status: { in: ['APPROVED', 'PARTIALLY_PAID'] },
              ...(isGlobal
                ? {}
                : {
                    project: {
                      OR: [
                        { managerId: actor.userId },
                        {
                          userAssignments: {
                            some: {
                              userId: actor.userId,
                              assignmentStatus: { in: ['active', 'ACTIVE'] },
                            },
                          },
                        },
                      ],
                    },
                  }),
            },
            include: {
              project: { select: { id: true, name: true } },
              payments: true,
              deductions: true,
            },
            orderBy: { billingDate: 'desc' },
          });
        }
      );
      results.push(...(rows as any));
    } catch {
      // Skip inaccessible project
    }
  }

  return results.sort((a, b) => new Date(b.billingDate).getTime() - new Date(a.billingDate).getTime());
}

export async function recordCollection(
  billingId: string,
  amountPaid: number,
  paymentDate: Date | string,
  paymentReferenceNumber: string | null,
  bankOrCheckNumber: string | null,
  orNumber: string | null,
  ewtCertificateReference: string | null,
  remarks: string | null,
  actor?: CollectionActorContext
) {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required to record collections.');
  }
  if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
    throw new Error('Payment amount must be a positive number.');
  }
  const normalizedPaymentDate =
    paymentDate instanceof Date
      ? paymentDate
      : typeof (paymentDate as unknown as { getTime?: unknown })?.getTime === 'function'
        ? new Date((paymentDate as unknown as { getTime: () => number }).getTime())
        : typeof paymentDate === 'string'
          ? new Date(paymentDate)
          : new Date(NaN);
  if (Number.isNaN(normalizedPaymentDate.getTime())) {
    throw new Error('Valid payment date is required.');
  }

  await assertCollectionPostingAuthority(actor);

  // Locate billing projectId under signed RLS context (FORCE RLS blocks unscoped Billing reads)
  const sessionVersion = actor.sessionVersion ?? 0;
  let billingHeader: { id: string; projectId: string } | null = null;
  const candidateProjects: string[] = [];
  if (actor.activeProjectId && actor.activeProjectId !== 'ALL') {
    candidateProjects.push(actor.activeProjectId);
  } else {
    const discovered = await listAuthorizedProjectsBasic(
      prisma,
      { userId: actor.userId, sessionVersion },
      { previewRecent: true }
    );
    candidateProjects.push(...discovered.projects.map((p) => p.id));
  }
  for (const pid of candidateProjects) {
    try {
      const found = await withUboqRlsContext(
        { userId: actor.userId, sessionVersion, projectId: pid },
        () => prisma.billing.findUnique({ where: { id: billingId }, select: { id: true, projectId: true } })
      );
      if (found) {
        billingHeader = found;
        break;
      }
    } catch {
      /* continue */
    }
  }
  if (!billingHeader) {
    billingHeader = await prisma.billing.findUnique({
      where: { id: billingId },
      select: { id: true, projectId: true },
    });
  }
  if (!billingHeader) throw new Error('Billing not found');

  const rlsCtx = {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion ?? 0,
    projectId: billingHeader.projectId,
  };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId: billingHeader.projectId,
    });

    const cleanRef = paymentReferenceNumber?.trim() || null;
    const cleanOr = orNumber?.trim() || null;

    // Atomic locked transaction: serializes concurrent collection postings on the same billing
    return await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);

      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM public."Billing" WHERE id = ${billingId} FOR UPDATE`;
      }

      const billing = await tx.billing.findUnique({
        where: { id: billingId },
        include: { payments: true, deductions: true },
      });
      if (!billing || billing.projectId !== billingHeader.projectId) {
        throw new Error('Billing not found for authorized project');
      }

      if (!['APPROVED', 'PARTIALLY_PAID'].includes(billing.status)) {
        throw new Error(
          `INVALID_BILLING_STATUS: Cannot record payment on billing with status ${billing.status}. Billing must be APPROVED or PARTIALLY_PAID.`
        );
      }

      // Duplicate-posting / idempotency guard on paymentReferenceNumber & OR Number
      if (cleanRef) {
        const dupRef = billing.payments.find(
          (p) => p.paymentReferenceNumber && p.paymentReferenceNumber.trim().toLowerCase() === cleanRef.toLowerCase()
        );
        if (dupRef) {
          throw new Error(`DUPLICATE_COLLECTION_POSTING: Payment reference "${cleanRef}" has already been recorded for this billing.`);
        }
      }
      if (cleanOr) {
        const dupOr = billing.payments.find(
          (p) => p.orNumber && p.orNumber.trim().toLowerCase() === cleanOr.toLowerCase()
        );
        if (dupOr) {
          throw new Error(`DUPLICATE_COLLECTION_POSTING: Official Receipt "${cleanOr}" has already been recorded for this billing.`);
        }
      }

      const netAmountDue = billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount;
      const currentTotalPaid = billing.payments.reduce((sum, p) => sum + Number(p.amountPaid || 0), 0);

      if (currentTotalPaid + amountPaid > netAmountDue + 0.01) {
        const remaining = Math.max(0, netAmountDue - currentTotalPaid);
        throw new Error(`Payment exceeds the net amount due. Remaining balance is ${remaining.toFixed(2)}`);
      }

      const payment = await tx.payment.create({
        data: {
          billingId,
          billingAmount: billing.currentBillingAmount,
          approvedAmount: billing.currentBillingAmount,
          netAmountDue,
          amountPaid,
          paymentDate: normalizedPaymentDate,
          paymentReferenceNumber: cleanRef,
          bankOrCheckNumber: bankOrCheckNumber?.trim() || null,
          orNumber: cleanOr,
          ewtCertificateReference: ewtCertificateReference?.trim() || null,
          paymentStatus: 'PAID',
          remarks: remarks?.trim() || null,
        },
      });

      const newTotalPaid = currentTotalPaid + amountPaid;
      const newStatus = Math.abs(newTotalPaid - netAmountDue) < 0.01 || newTotalPaid >= netAmountDue
        ? 'PAID'
        : 'PARTIALLY_PAID';

      await tx.billing.update({
        where: { id: billingId },
        data: { status: newStatus },
      });

      return payment;
    }, { maxWait: 10000, timeout: 20000 });
  });
}
