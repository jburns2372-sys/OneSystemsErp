'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';

const ACCOMPLISHMENT_APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
]);

export interface SubmitAccomplishmentInput {
  readonly projectId: string;
  readonly billingPeriod: string;
  readonly accomplishmentDate: string;
  readonly remarks?: string | null;
  readonly items: ReadonlyArray<{
    readonly boqItemId: string;
    readonly currentQuantityClaimed: number;
    readonly remarks?: string | null;
  }>;
}

export async function submitProjectAccomplishmentAction(input: SubmitAccomplishmentInput) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    const projectId = String(input.projectId || '').trim();
    const billingPeriod = String(input.billingPeriod || '').trim();
    const accomplishmentDate = new Date(input.accomplishmentDate);

    if (!projectId || !billingPeriod || Number.isNaN(accomplishmentDate.getTime())) {
      return { success: false as const, error: 'Project, billing period, and valid date are required.' };
    }

    const claimedItems = (input.items || []).filter(
      (i) => i.boqItemId && Number.isFinite(Number(i.currentQuantityClaimed)) && Number(i.currentQuantityClaimed) > 0
    );
    if (claimedItems.length === 0) {
      return { success: false as const, error: 'Enter at least one positive accomplishment quantity.' };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

    const created = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        const boqIds = claimedItems.map((i) => i.boqItemId);
        const boqRows = await tx.awardedBOQItem.findMany({
          where: { id: { in: boqIds }, projectId },
        });
        const boqById = new Map(boqRows.map((b) => [b.id, b]));

        let totalCurrentAmount = 0;
        const itemCreates: Array<{
          workCategory: string | null;
          descriptionOfWork: string;
          previousQuantity: number;
          currentQuantityClaimed: number;
          totalQuantityToDate: number;
          contractQuantity: number;
          remainingQuantity: number;
          unitCost: number;
          currentAccomplishmentAmount: number;
          totalAccomplishmentAmount: number;
          percentageAccomplished: number;
          aiValidationStatus: string;
          inspectionStatus: string;
          approvalStatus: string;
          remarks: string | null;
          boqItemId: string;
        }> = [];

        for (const claim of claimedItems) {
          const boq = boqById.get(claim.boqItemId);
          if (!boq) {
            throw new Error(`CROSS_PROJECT_BOQ_ITEM_DENIED: BOQ item ${claim.boqItemId} does not belong to this project.`);
          }
          const contractQty = Number(boq.revisedContractQuantity || boq.quantity || 0);
          const prevQty = Number(boq.totalQuantityAccomplished || 0);
          const currQty = Number(claim.currentQuantityClaimed);
          const newTotalQty = prevQty + currQty;

          if (contractQty > 0 && newTotalQty > contractQty + 0.0001) {
            throw new Error(
              `Accomplishment for ${boq.itemCode} exceeds 100% of contract quantity (${newTotalQty.toFixed(2)} > ${contractQty.toFixed(2)}).`
            );
          }

          const effectiveContractAmt = Number(boq.revisedContractAmount || boq.totalCost || 0);
          const unitCost =
            contractQty > 0 && effectiveContractAmt > 0
              ? effectiveContractAmt / contractQty
              : Number(boq.combinedUnitCost || 0);
          const currentAmount = Number((currQty * unitCost).toFixed(2));
          const totalAmount = Number((newTotalQty * unitCost).toFixed(2));
          const remainingQty = Math.max(0, contractQty - newTotalQty);
          const pct = contractQty > 0 ? Number(((newTotalQty / contractQty) * 100).toFixed(2)) : 0;

          totalCurrentAmount += currentAmount;
          itemCreates.push({
            workCategory: boq.category || null,
            descriptionOfWork: boq.description,
            previousQuantity: prevQty,
            currentQuantityClaimed: currQty,
            totalQuantityToDate: newTotalQty,
            contractQuantity: contractQty,
            remainingQuantity: remainingQty,
            unitCost,
            currentAccomplishmentAmount: currentAmount,
            totalAccomplishmentAmount: totalAmount,
            percentageAccomplished: pct,
            aiValidationStatus: 'SUBMITTED',
            inspectionStatus: 'PENDING',
            approvalStatus: 'PENDING',
            remarks: claim.remarks?.trim() || null,
            boqItemId: boq.id,
          });
        }

        const accomplishment = await tx.accomplishment.create({
          data: {
            projectId,
            billingPeriod,
            accomplishmentDate,
            remarks: input.remarks?.trim() || null,
            preparedById: actor.userId,
            status: 'SUBMITTED',
            approvedAmount: Number(totalCurrentAmount.toFixed(2)),
            items: { create: itemCreates },
          },
          include: { items: true },
        });

        return accomplishment;
      });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/progress-billings/${projectId}/generate`);

    return {
      success: true as const,
      accomplishmentId: created.id,
      status: created.status,
      totalClaimedAmount: created.approvedAmount ?? 0,
      itemCount: created.items.length,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save accomplishment.';
    console.error('submitProjectAccomplishmentAction error:', error);
    return { success: false as const, error: message };
  }
}

export async function approveProjectAccomplishmentAction(accomplishmentId: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    const roleUpper = actor.role.toUpperCase();
    let mayApprove = ACCOMPLISHMENT_APPROVER_ROLES.has(roleUpper);
    if (!mayApprove) {
      const grant = await prisma.rolePermission.findFirst({
        where: {
          moduleName: { in: ['ACCOMPLISHMENTS', 'PROJECT_MANAGEMENT'] },
          canApprove: true,
          role: { roleCode: actor.role, isActive: true },
        },
        select: { id: true },
      });
      mayApprove = Boolean(grant);
    }
    if (!mayApprove) {
      return { success: false as const, error: 'Forbidden: Your role cannot approve project accomplishments.' };
    }

    const header = await prisma.accomplishment.findUnique({
      where: { id: accomplishmentId },
      select: { id: true, projectId: true },
    });
    if (!header) {
      return { success: false as const, error: 'Accomplishment record not found.' };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: header.projectId };

    const approved = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: header.projectId,
      });

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        // Atomic transition guard prevents double-approval & double-incrementing AwardedBOQItem quantities
        const claimed = await tx.accomplishment.updateMany({
          where: {
            id: accomplishmentId,
            projectId: header.projectId,
            status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
          },
          data: { status: 'APPROVED' },
        });
        if (claimed.count !== 1) {
          throw new Error('ACCOMPLISHMENT_ALREADY_PROCESSED: Accomplishment has already been approved, billed, or rejected.');
        }

        const acc = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          include: { items: { include: { boqItem: true } } },
        });
        if (!acc) throw new Error('Accomplishment not found.');

        let totalApprovedAmount = 0;

        for (const item of acc.items) {
          const boq = item.boqItem;
          if (!boq || boq.projectId !== header.projectId) {
            throw new Error('CROSS_PROJECT_BOQ_ITEM_DENIED');
          }
          const contractQty = Number(boq.revisedContractQuantity || boq.quantity || 0);
          const prevQty = Number(boq.totalQuantityAccomplished || 0);
          const approvedQty = Number(item.currentQuantityClaimed || 0);
          const newTotalQty = prevQty + approvedQty;

          if (contractQty > 0 && newTotalQty > contractQty + 0.0001) {
            throw new Error(
              `Approving ${boq.itemCode} would exceed 100% contract quantity (${newTotalQty.toFixed(2)} > ${contractQty.toFixed(2)}).`
            );
          }

          const effectiveContractAmt = Number(boq.revisedContractAmount || boq.totalCost || 0);
          const unitCost =
            contractQty > 0 && effectiveContractAmt > 0
              ? effectiveContractAmt / contractQty
              : Number(item.unitCost || boq.combinedUnitCost || 0);
          const approvedLineAmt = Number((approvedQty * unitCost).toFixed(2));
          const cumulativeAmt = Number((newTotalQty * unitCost).toFixed(2));
          const remainingQty = Math.max(0, contractQty - newTotalQty);
          const balanceAmt = Math.max(0, effectiveContractAmt - cumulativeAmt);
          const pct = contractQty > 0 ? Number(((newTotalQty / contractQty) * 100).toFixed(2)) : 0;

          totalApprovedAmount += approvedLineAmt;

          await tx.accomplishmentItem.update({
            where: { id: item.id },
            data: {
              approvedQuantity: approvedQty,
              previousQuantity: prevQty,
              totalQuantityToDate: newTotalQty,
              remainingQuantity: remainingQty,
              currentAccomplishmentAmount: approvedLineAmt,
              totalAccomplishmentAmount: cumulativeAmt,
              percentageAccomplished: pct,
              inspectionStatus: 'VERIFIED',
              approvalStatus: 'APPROVED',
            },
          });

          await tx.awardedBOQItem.update({
            where: { id: boq.id },
            data: {
              previousQuantityAccomplished: prevQty,
              currentQuantityAccomplished: approvedQty,
              totalQuantityAccomplished: newTotalQty,
              remainingQuantity: remainingQty,
              percentageAccomplished: pct,
              amountAccomplished: cumulativeAmt,
              balanceAmount: balanceAmt,
            },
          });
        }

        await tx.accomplishment.update({
          where: { id: accomplishmentId },
          data: { approvedAmount: Number(totalApprovedAmount.toFixed(2)) },
        });

        return { id: accomplishmentId, projectId: header.projectId, approvedAmount: Number(totalApprovedAmount.toFixed(2)) };
      });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${approved.projectId}`);
    revalidatePath(`/progress-billings/${approved.projectId}/generate`);

    return { success: true as const, data: approved };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to approve accomplishment.';
    console.error('approveProjectAccomplishmentAction error:', error);
    return { success: false as const, error: message };
  }
}

export async function rejectProjectAccomplishmentAction(accomplishmentId: string, reason?: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return { success: false as const, error: 'Unauthorized: Please sign in again.' };

    const header = await prisma.accomplishment.findUnique({
      where: { id: accomplishmentId },
      select: { id: true, projectId: true, remarks: true },
    });
    if (!header) return { success: false as const, error: 'Accomplishment record not found.' };

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: header.projectId };

    await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: header.projectId,
      });

      const updated = await prisma.accomplishment.updateMany({
        where: {
          id: accomplishmentId,
          projectId: header.projectId,
          status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
        },
        data: {
          status: 'REJECTED',
          remarks: reason?.trim() ? `${header.remarks ? header.remarks + ' | ' : ''}Rejected: ${reason.trim()}` : header.remarks,
        },
      });
      if (updated.count !== 1) {
        throw new Error('Cannot reject an accomplishment that is already approved, billed, or rejected.');
      }
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${header.projectId}`);
    return { success: true as const };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to reject accomplishment.';
    return { success: false as const, error: message };
  }
}
