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
  'DIRECTORS',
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
  if (READ_ONLY_ASSIGNMENT_LEVELS.has(actor.role.toUpperCase())) {
    throw new Error('FORBIDDEN: Read-only roles cannot create or approve progress billings.');
  }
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
  readonly advanceRecoveryAmount?: number | null;
  readonly liquidatedDamages?: number | null;
  readonly backCharges?: number | null;
  readonly otherDeductions?: number | null;
  readonly vatAmount?: number | null;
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
            mobilizationAdvanceAmount: true,
            advanceRecoupmentMethod: true,
            otherDeductions: true,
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

        const [allBoqRows, priorBillings] = await Promise.all([
          tx.awardedBOQItem.findMany({
            where: { projectId },
            select: { revisedContractAmount: true, totalCost: true },
          }),
          tx.billing.findMany({
            where: {
              projectId,
              status: { notIn: ['REJECTED', 'CANCELLED', 'VOID'] },
            },
            include: { deductions: { select: { mobilizationAdvanceRecoupment: true } } },
          }),
        ]);

        const totalPreviousBilling = priorBillings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0);
        const totalPriorAdvanceRecovered = priorBillings.reduce(
          (s, b) => s + Number(b.deductions[0]?.mobilizationAdvanceRecoupment || 0),
          0
        );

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

        const contractAmount = Number(project.contractAmount || 0);
        const boqRevisedTotal = Number(
          allBoqRows.reduce((s, r) => s + Number(r.revisedContractAmount || r.totalCost || 0), 0).toFixed(2)
        );
        const revisedContractAmount = boqRevisedTotal > 0 ? boqRevisedTotal : contractAmount;

        const grossBilling = Number(currentBillingAmount.toFixed(2));
        const retentionPct = Number(project.retentionPercentage || 0);
        const whtPct = Number(project.withholdingTaxPercentage || 0);
        const retention = Number(((grossBilling * retentionPct) / 100).toFixed(2));
        const withholdingTax = Number(((grossBilling * whtPct) / 100).toFixed(2));

        // Advance recovery: explicit override OR pro-rata capped at remaining unrecovered mobilization advance
        const remainingAdvance = Math.max(0, Number(project.mobilizationAdvanceAmount || 0) - totalPriorAdvanceRecovered);
        let advanceRecovery = 0;
        if (input.advanceRecoveryAmount !== null && input.advanceRecoveryAmount !== undefined) {
          const reqAdv = Math.max(0, Number(input.advanceRecoveryAmount));
          advanceRecovery = Number(Math.min(reqAdv, remainingAdvance > 0 ? remainingAdvance : reqAdv).toFixed(2));
        } else if (remainingAdvance > 0 && revisedContractAmount > 0) {
          const proRata = (Number(project.mobilizationAdvanceAmount || 0) * (grossBilling / revisedContractAmount));
          advanceRecovery = Number(Math.min(remainingAdvance, proRata).toFixed(2));
        }

        const liquidatedDamages = Math.max(0, Number(input.liquidatedDamages || 0));
        const backCharges = Math.max(0, Number(input.backCharges || 0));
        const otherDeductions = Math.max(0, Number(input.otherDeductions || 0));
        const vatAmount = Math.max(0, Number(input.vatAmount || 0));

        const totalDeductions = retention + withholdingTax + advanceRecovery + liquidatedDamages + backCharges + otherDeductions;
        const netAmountDue = Number(Math.max(0, grossBilling + vatAmount - totalDeductions).toFixed(2));

        const totalBillingToDate = Number((totalPreviousBilling + grossBilling).toFixed(2));
        const balanceContractAmount = Math.max(0, Number((revisedContractAmount - totalBillingToDate).toFixed(2)));

        const seq = priorBillings.length + 1;
        const suffix = `${Date.now().toString().slice(-4)}${Math.floor(Math.random() * 90 + 10)}`;
        const billingNumber = `PB-${billingDate.getFullYear()}-${String(seq).padStart(3, '0')}-${suffix.slice(0, 4)}`;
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
            revisedContractAmount,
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
                vat: vatAmount,
                mobilizationAdvanceRecoupment: advanceRecovery,
                previousOverpayment: 0,
                liquidatedDamages,
                backCharges,
                otherDeductions,
                netAmountDue,
              },
            },
          },
          include: { deductions: true, items: true },
        });

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'PROGRESS_BILLING',
            transactionId: billing.id,
            actionType: 'PROGRESS_BILLING_CREATED',
            oldValue: null,
            newValue: JSON.stringify({
              billingNumber,
              projectId,
              accomplishmentIds: accIds,
              grossBilling,
              retention,
              withholdingTax,
              advanceRecovery,
              otherDeductions,
              netAmountDue,
            }),
            remarks: `Generated Progress Billing ${billingNumber} from ${accIds.length} approved accomplishment(s): Gross PHP ${grossBilling.toFixed(2)}, Net Due PHP ${netAmountDue.toFixed(2)}.`,
          },
        });

        return billing;
      }, { maxWait: 10000, timeout: 20000 });
    });

    revalidatePath('/accomplishments');
    revalidatePath('/progress-billings');
    revalidatePath(`/progress-billings/${projectId}/generate`);
    revalidatePath('/collections');
    revalidatePath(`/projects/${projectId}`);

    return {
      success: true as const,
      billingId: created.id,
      billingNumber: created.billingNumber,
      grossBilling: created.currentBillingAmount,
      retention: created.deductions[0]?.retention ?? 0,
      withholdingTax: created.deductions[0]?.withholdingTax ?? 0,
      advanceRecovery: created.deductions[0]?.mobilizationAdvanceRecoupment ?? 0,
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
        const raw = String(cookieStore.get('activeProjectId')?.value || '').trim();
        resolvedProjectId = raw && !['ALL', 'ALL_COMPANY', 'ALL_ASSIGNED'].includes(raw.toUpperCase()) ? raw : null;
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

      await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);
        const existing = await tx.billing.findUnique({
          where: { id: billingId },
          select: { id: true, billingNumber: true, status: true, preparedById: true, currentBillingAmount: true },
        });
        if (!existing) throw new Error('Billing record not found.');
        if (existing.preparedById && existing.preparedById === actor.userId) {
          throw new Error('UBOQ_SOD_VIOLATION: Billing preparer cannot self-approve their own progress billing.');
        }

        const updated = await tx.billing.updateMany({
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

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'PROGRESS_BILLING',
            transactionId: billingId,
            actionType: 'PROGRESS_BILLING_APPROVED',
            oldValue: existing.status,
            newValue: 'APPROVED',
            remarks: `Approved Progress Billing ${existing.billingNumber} (Gross PHP ${Number(existing.currentBillingAmount || 0).toFixed(2)}) for client collection.`,
          },
        });
      });
    });

    revalidatePath('/accomplishments');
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
