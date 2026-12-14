'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';

const BILLING_CREATOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'COST_ENGINEER',
  'BILLING_ENGINEER',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'SITE_ADMIN',
  'PROJECT_ENGINEER',
]);

const BILLING_APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
]);

const READ_ONLY_ASSIGNMENT_LEVELS = new Set([
  'VIEWER',
  'VIEW_ONLY',
  'READ_ONLY',
  'OBSERVER',
  'GUEST',
]);

async function assertNotReadOnlyProjectAssignment(
  actor: { userId: string; role: string },
  projectId: string
): Promise<void> {
  if (isGlobalTenantAdminRole(actor.role)) return;
  if (typeof prisma.projectUserAssignment?.findFirst !== 'function') return;

  const assignment = await prisma.projectUserAssignment.findFirst({
    where: {
      userId: actor.userId,
      projectId,
      assignmentStatus: { in: ['active', 'ACTIVE'] },
    },
    select: { projectRole: true, accessLevel: true },
  });
  if (!assignment) return;

  const accessNorm = String(assignment.accessLevel || '').trim().toUpperCase();
  const roleNorm = String(assignment.projectRole || '').trim().toUpperCase();
  if (READ_ONLY_ASSIGNMENT_LEVELS.has(accessNorm) || READ_ONLY_ASSIGNMENT_LEVELS.has(roleNorm)) {
    throw new Error('FORBIDDEN: Read-only project assignments cannot create or approve progress billings.');
  }
}

async function assertBillingCreationAuthority(actor: { userId: string; role: string }): Promise<void> {
  const roleUpper = actor.role.toUpperCase();
  if (BILLING_CREATOR_ROLES.has(roleUpper)) return;

  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['BILLING', 'PROGRESS_BILLING', 'FINANCE', 'PROJECT_MANAGEMENT'] },
        canCreate: true,
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }

  throw new Error('FORBIDDEN: Your role does not have progress billing preparation/creation authority.');
}

export interface GenerateProgressBillingInput {
  readonly projectId: string;
  readonly accomplishmentIds: ReadonlyArray<string>;
  readonly billingType?: string;
  readonly billingDate?: string;
}

export async function generateProgressBillingAction(input: GenerateProgressBillingInput) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    await assertBillingCreationAuthority(actor);

    const projectId = String(input.projectId || '').trim();
    const accIds = [...new Set((input.accomplishmentIds || []).map((s) => String(s || '').trim()).filter(Boolean))];
    if (!projectId || accIds.length === 0) {
      return { success: false as const, error: 'Select at least one approved accomplishment to bill.' };
    }

    const billingDate = input.billingDate ? new Date(input.billingDate) : new Date();
    if (Number.isNaN(billingDate.getTime())) {
      return { success: false as const, error: 'Invalid billing date.' };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

    const created = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });
      await assertNotReadOnlyProjectAssignment(actor, projectId);

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        // Serialize concurrent billing generation for the same project
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."Project" WHERE id = ${projectId} FOR UPDATE`;
        }

        const project = await tx.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            contractAmount: true,
            retentionPercentage: true,
            withholdingTaxPercentage: true,
          },
        });
        if (!project) throw new Error('Project not found.');

        // Atomically claim ONLY APPROVED accomplishments belonging to this project (prevents double-billing!)
        const claimed = await tx.accomplishment.updateMany({
          where: {
            id: { in: accIds },
            projectId,
            status: 'APPROVED',
          },
          data: { status: 'BILLED' },
        });
        if (claimed.count !== accIds.length) {
          throw new Error(
            'BILLING_DUPLICATE_OR_UNAPPROVED: One or more selected accomplishments are not APPROVED or have already been billed.'
          );
        }

        const accomplishments = await tx.accomplishment.findMany({
          where: { id: { in: accIds }, projectId },
          include: {
            items: {
              include: { boqItem: true },
            },
          },
          orderBy: { accomplishmentDate: 'asc' },
        });

        // Aggregate billable quantities per AwardedBOQItem across the selected approved accomplishments
        const qtyByBoqId = new Map<string, { boq: (typeof accomplishments)[0]['items'][0]['boqItem']; qty: number }>();
        for (const acc of accomplishments) {
          for (const line of acc.items) {
            const qty = Number(line.approvedQuantity ?? line.currentQuantityClaimed ?? 0);
            if (qty <= 0) continue;
            const prev = qtyByBoqId.get(line.boqItemId);
            if (prev) {
              prev.qty += qty;
            } else {
              qtyByBoqId.set(line.boqItemId, { boq: line.boqItem, qty });
            }
          }
        }

        if (qtyByBoqId.size === 0) {
          throw new Error('Selected accomplishments contain no billable quantities.');
        }

        const priorBillings = await tx.billing.findMany({
          where: {
            projectId,
            status: { notIn: ['REJECTED', 'CANCELLED'] },
          },
          select: { currentBillingAmount: true },
        });
        const totalPreviousBilling = priorBillings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0);

        let currentBillingAmount = 0;
        const billingItemsCreate: Array<{
          contractQuantity: number;
          unitCost: number;
          contractAmount: number;
          previousQuantityBilled: number;
          currentQuantityForBilling: number;
          totalQuantityBilledToDate: number;
          previousAmountBilled: number;
          currentAmount: number;
          totalAmountToDate: number;
          balanceQuantity: number;
          balanceAmount: number;
          percentageAccomplished: number;
          boqItemId: string;
        }> = [];

        for (const [boqId, entry] of qtyByBoqId.entries()) {
          const boq = entry.boq;
          const contractQty = Number(boq.revisedContractQuantity || boq.quantity || 0);
          const contractAmt = Number(boq.revisedContractAmount || boq.totalCost || 0);
          const unitCost =
            contractQty > 0 && contractAmt > 0 ? contractAmt / contractQty : Number(boq.combinedUnitCost || 0);
          const prevQtyBilled = Number(boq.totalBilledQuantity || 0);
          const currQty = Number(entry.qty);
          const totalQtyBilled = prevQtyBilled + currQty;

          if (contractQty > 0 && totalQtyBilled > contractQty + 0.0001) {
            throw new Error(
              `OVERBILLING_BLOCKED: Billing for ${boq.itemCode} exceeds contract quantity (${totalQtyBilled.toFixed(2)} > ${contractQty.toFixed(2)}).`
            );
          }

          const prevAmtBilled = Number((prevQtyBilled * unitCost).toFixed(2));
          const currAmt = Number((currQty * unitCost).toFixed(2));
          const totalAmtToDate = Number((totalQtyBilled * unitCost).toFixed(2));
          const balQty = Math.max(0, contractQty - totalQtyBilled);
          const balAmt = Math.max(0, contractAmt - totalAmtToDate);
          const pct = contractQty > 0 ? Number(((totalQtyBilled / contractQty) * 100).toFixed(2)) : 0;

          currentBillingAmount += currAmt;
          billingItemsCreate.push({
            contractQuantity: contractQty,
            unitCost,
            contractAmount: contractAmt,
            previousQuantityBilled: prevQtyBilled,
            currentQuantityForBilling: currQty,
            totalQuantityBilledToDate: totalQtyBilled,
            previousAmountBilled: prevAmtBilled,
            currentAmount: currAmt,
            totalAmountToDate: totalAmtToDate,
            balanceQuantity: balQty,
            balanceAmount: balAmt,
            percentageAccomplished: pct,
            boqItemId: boqId,
          });

          await tx.awardedBOQItem.update({
            where: { id: boqId },
            data: {
              previousBilledQuantity: prevQtyBilled,
              currentBillingQuantity: currQty,
              totalBilledQuantity: totalQtyBilled,
              revenueRecognized: totalAmtToDate,
            },
          });
        }

        const grossBilling = Number(currentBillingAmount.toFixed(2));
        const retentionPct = Number(project.retentionPercentage || 0);
        const whtPct = Number(project.withholdingTaxPercentage || 0);
        const retention = Number(((grossBilling * retentionPct) / 100).toFixed(2));
        const withholdingTax = Number(((grossBilling * whtPct) / 100).toFixed(2));
        const netAmountDue = Number(Math.max(0, grossBilling - retention - withholdingTax).toFixed(2));

        const contractAmount = Number(project.contractAmount || 0);
        const totalBillingToDate = Number((totalPreviousBilling + grossBilling).toFixed(2));
        const balanceContractAmount = Math.max(0, Number((contractAmount - totalBillingToDate).toFixed(2)));

        const seq = priorBillings.length + 1;
        const billingNumber = `PB-${billingDate.getFullYear()}-${String(seq).padStart(3, '0')}-${Date.now().toString().slice(-4)}`;
        const periodFrom = accomplishments[0]?.accomplishmentDate ?? billingDate;
        const periodTo = accomplishments[accomplishments.length - 1]?.accomplishmentDate ?? billingDate;

        const billing = await tx.billing.create({
          data: {
            projectId,
            billingNumber,
            billingPeriodFrom: periodFrom,
            billingPeriodTo: periodTo,
            billingDate,
            billingType: input.billingType || 'PROGRESS_BILLING',
            contractAmount,
            revisedContractAmount: contractAmount,
            totalPreviousBilling: Number(totalPreviousBilling.toFixed(2)),
            currentBillingAmount: grossBilling,
            totalBillingToDate,
            balanceContractAmount,
            status: 'SUBMITTED',
            preparedById: actor.userId,
            items: { create: billingItemsCreate },
            deductions: {
              create: {
                grossBilling,
                retention,
                withholdingTax,
                vat: 0,
                mobilizationAdvanceRecoupment: 0,
                previousOverpayment: 0,
                liquidatedDamages: 0,
                backCharges: 0,
                otherDeductions: 0,
                netAmountDue,
              },
            },
          },
          include: { deductions: true, items: true },
        });

        return billing;
      }, { maxWait: 10000, timeout: 20000 });
    });

    revalidatePath('/progress-billings');
    revalidatePath(`/progress-billings/${projectId}/generate`);
    revalidatePath('/collections');
    revalidatePath(`/projects/${projectId}`);

    return {
      success: true as const,
      billingId: created.id,
      billingNumber: created.billingNumber,
      grossBilling: created.currentBillingAmount,
      netAmountDue: created.deductions[0]?.netAmountDue ?? created.currentBillingAmount,
      status: created.status,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to generate progress billing.';
    console.error('generateProgressBillingAction error:', error);
    return { success: false as const, error: message };
  }
}

export async function approveProgressBillingAction(billingId: string, projectId?: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    const roleUpper = actor.role.toUpperCase();
    let mayApprove = BILLING_APPROVER_ROLES.has(roleUpper);
    if (!mayApprove) {
      const grant = await prisma.rolePermission.findFirst({
        where: {
          moduleName: { in: ['BILLING', 'FINANCE', 'PROJECT_MANAGEMENT'] },
          canApprove: true,
          role: { roleCode: actor.role, isActive: true },
        },
        select: { id: true },
      });
      mayApprove = Boolean(grant);
    }
    if (!mayApprove) {
      return { success: false as const, error: 'Forbidden: Your role cannot approve progress billings.' };
    }

    let resolvedProjectId = String(projectId || '').trim() || null;
    if (!resolvedProjectId) {
      try {
        const cookieStore = await cookies();
        resolvedProjectId = String(cookieStore.get('activeProjectId')?.value || '').trim() || null;
      } catch {
        resolvedProjectId = null;
      }
    }
    if (!resolvedProjectId) {
      const header = await prisma.billing.findUnique({
        where: { id: billingId },
        select: { id: true, projectId: true },
      });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) {
      return { success: false as const, error: 'Billing record not found.' };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };

    await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: resolvedProjectId!,
      });
      await assertNotReadOnlyProjectAssignment(actor, resolvedProjectId!);

      const updated = await prisma.billing.updateMany({
        where: {
          id: billingId,
          projectId: resolvedProjectId!,
          status: { in: ['DRAFT', 'SUBMITTED'] },
        },
        data: {
          status: 'APPROVED',
          approvedById: actor.userId,
        },
      });
      if (updated.count !== 1) {
        throw new Error('BILLING_ALREADY_PROCESSED: Billing is already approved, paid, or rejected.');
      }
    });

    revalidatePath('/progress-billings');
    revalidatePath('/collections');
    revalidatePath(`/projects/${resolvedProjectId}`);
    return { success: true as const, billingId };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to approve progress billing.';
    console.error('approveProgressBillingAction error:', error);
    return { success: false as const, error: message };
  }
}
