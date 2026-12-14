'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { notifyProjectScheduleImpact } from '@/lib/scheduling/live-sync-orchestrator';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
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

const ACCOMPLISHMENT_INSPECTOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'QA_QC_ENGINEER',
  'QA_QC',
  'INSPECTOR',
  'PROJECT_ENGINEER',
  'SITE_ENGINEER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
]);

const READ_ONLY_ASSIGNMENT_LEVELS = new Set([
  'VIEWER',
  'VIEW_ONLY',
  'READ_ONLY',
  'OBSERVER',
  'GUEST',
]);

async function assertNotReadOnlyProjectAssignment(
  db: typeof prisma,
  actor: { userId: string; role: string },
  projectId: string
): Promise<void> {
  if (isGlobalTenantAdminRole(actor.role)) return;
  if (typeof db.projectUserAssignment?.findFirst !== 'function') return;

  const assignment = await db.projectUserAssignment.findFirst({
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
    throw new Error('FORBIDDEN: Read-only project assignments cannot mutate accomplishments.');
  }
}

async function assertAccomplishmentApprovalAuthority(actor: { userId: string; role: string }): Promise<void> {
  const roleUpper = actor.role.toUpperCase();
  if (ACCOMPLISHMENT_APPROVER_ROLES.has(roleUpper)) return;

  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['ACCOMPLISHMENTS', 'PROJECT_MANAGEMENT'] },
        canApprove: true,
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }

  throw new Error('FORBIDDEN: Your role does not have accomplishment approval/rejection authority.');
}

async function assertAccomplishmentInspectionAuthority(actor: { userId: string; role: string }): Promise<void> {
  const roleUpper = actor.role.toUpperCase();
  if (ACCOMPLISHMENT_INSPECTOR_ROLES.has(roleUpper)) return;

  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['ACCOMPLISHMENTS', 'INSPECTIONS', 'QA_QC', 'PROJECT_MANAGEMENT'] },
        OR: [{ canReview: true }, { canApprove: true }],
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }

  throw new Error('FORBIDDEN: Your role does not have field inspection verification authority.');
}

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

    const claimedItems = (input.items || [])
      .map((i) => ({
        boqItemId: String(i.boqItemId || '').trim(),
        currentQuantityClaimed: Number(i.currentQuantityClaimed),
        remarks: i.remarks,
      }))
      .filter((i) => i.boqItemId && Number.isFinite(i.currentQuantityClaimed) && i.currentQuantityClaimed > 0);

    if (claimedItems.length === 0) {
      return { success: false as const, error: 'Enter at least one positive accomplishment quantity.' };
    }

    // Explicitly reject duplicate boqItemId rows in a single submission so aggregate limits cannot be bypassed
    const seenBoqIds = new Set<string>();
    const duplicateBoqIds = new Set<string>();
    for (const item of claimedItems) {
      if (seenBoqIds.has(item.boqItemId)) {
        duplicateBoqIds.add(item.boqItemId);
      } else {
        seenBoqIds.add(item.boqItemId);
      }
    }
    if (duplicateBoqIds.size > 0) {
      return {
        success: false as const,
        error: `DUPLICATE_BOQ_ITEM_CLAIM: Duplicate BOQ item(s) submitted in the same accomplishment claim (${[...duplicateBoqIds].join(', ')}). Combine quantities into a single row per BOQ item.`,
      };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

    const created = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });
      await assertNotReadOnlyProjectAssignment(prisma, actor, projectId);

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        // Lock referenced AwardedBOQItem rows in deterministic sorted order to prevent concurrent over-claim races
        const sortedBoqIds = [...seenBoqIds].sort();
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."AwardedBOQItem" WHERE "projectId" = ${projectId} AND id = ANY(${sortedBoqIds}::text[]) ORDER BY id ASC FOR UPDATE`;
        }

        const boqRows = await tx.awardedBOQItem.findMany({
          where: { id: { in: sortedBoqIds }, projectId },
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
      }, { maxWait: 10000, timeout: 20000 });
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

export interface RecordAccomplishmentInspectionInput {
  readonly accomplishmentId: string;
  readonly projectId?: string;
  readonly inspectorName?: string;
  readonly inspectionFindings?: string;
  readonly dateInspected?: string;
  readonly itemVerifications?: ReadonlyArray<{
    readonly accomplishmentItemId: string;
    readonly actualQuantityVerified: number;
    readonly remarks?: string;
  }>;
}

async function resolveScopedProjectId(explicitProjectId?: string | null): Promise<string | null> {
  const direct = String(explicitProjectId || '').trim();
  if (direct) return direct;
  try {
    const cookieStore = await cookies();
    const active = String(cookieStore.get('activeProjectId')?.value || '').trim();
    return active || null;
  } catch {
    return null;
  }
}

export async function recordAccomplishmentInspectionAction(input: RecordAccomplishmentInspectionInput) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    await assertAccomplishmentInspectionAuthority(actor);

    const accomplishmentId = String(input.accomplishmentId || '').trim();
    if (!accomplishmentId) {
      return { success: false as const, error: 'Accomplishment ID is required.' };
    }

    let resolvedProjectId = await resolveScopedProjectId(input.projectId);
    if (!resolvedProjectId) {
      const header = await prisma.accomplishment.findUnique({
        where: { id: accomplishmentId },
        select: { id: true, projectId: true, status: true },
      });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) {
      return { success: false as const, error: 'Accomplishment record not found.' };
    }

    const inspectedAt = input.dateInspected ? new Date(input.dateInspected) : new Date();
    if (Number.isNaN(inspectedAt.getTime())) {
      return { success: false as const, error: 'Valid inspection date is required.' };
    }

    const inspectorName = (input.inspectorName || '').trim() || actor.email || actor.userId;
    const findings = (input.inspectionFindings || '').trim() || 'Field physical accomplishment verified on site.';
    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };

    const result = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: resolvedProjectId!,
      });
      await assertNotReadOnlyProjectAssignment(prisma, actor, resolvedProjectId!);

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        const acc = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          include: { items: true },
        });
        if (!acc || acc.projectId !== resolvedProjectId) {
          throw new Error('Accomplishment record not found.');
        }
        if (!['DRAFT', 'SUBMITTED', 'FOR_REVIEW'].includes(acc.status)) {
          throw new Error(`Cannot record inspection on accomplishment with status ${acc.status}.`);
        }

        const overrideByItemId = new Map(
          (input.itemVerifications || []).map((v) => [v.accomplishmentItemId, v])
        );

        let inspectedCount = 0;
        for (const item of acc.items) {
          const override = overrideByItemId.get(item.id);
          const verifiedQty = override ? Number(override.actualQuantityVerified) : Number(item.currentQuantityClaimed || 0);
          if (!Number.isFinite(verifiedQty) || verifiedQty <= 0) {
            throw new Error(`Verified inspection quantity for item ${item.id} must be positive.`);
          }
          if (verifiedQty > Number(item.currentQuantityClaimed || 0) + 0.0001) {
            throw new Error(`Verified inspection quantity (${verifiedQty}) cannot exceed claimed quantity (${item.currentQuantityClaimed}).`);
          }

          const approvedPct =
            Number(item.contractQuantity || 0) > 0
              ? Number((((Number(item.previousQuantity || 0) + verifiedQty) / Number(item.contractQuantity)) * 100).toFixed(2))
              : 0;

          await tx.inspection.create({
            data: {
              accomplishmentItemId: item.id,
              inspectionDateRequested: acc.accomplishmentDate,
              actualQuantityVerified: verifiedQty,
              approvedQuantity: verifiedQty,
              approvedPercentage: approvedPct,
              inspectionFindings: findings,
              inspectorName,
              dateInspected: inspectedAt,
              approvalStatus: 'APPROVED',
              remarks: override?.remarks?.trim() || null,
            },
          });

          await tx.accomplishmentItem.update({
            where: { id: item.id },
            data: { inspectionStatus: 'VERIFIED' },
          });
          inspectedCount++;
        }

        if (acc.status === 'DRAFT' || acc.status === 'SUBMITTED') {
          await tx.accomplishment.update({
            where: { id: accomplishmentId },
            data: { status: 'FOR_REVIEW' },
          });
        }

        return { accomplishmentId, projectId: resolvedProjectId!, inspectedCount, inspectorName };
      }, { maxWait: 10000, timeout: 20000 });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${result.projectId}`);
    return { success: true as const, data: result };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to record site inspection.';
    console.error('recordAccomplishmentInspectionAction error:', error);
    return { success: false as const, error: message };
  }
}

export async function approveProjectAccomplishmentAction(accomplishmentId: string, projectId?: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    await assertAccomplishmentApprovalAuthority(actor);

    let resolvedProjectId = await resolveScopedProjectId(projectId);
    if (!resolvedProjectId) {
      const header = await prisma.accomplishment.findUnique({
        where: { id: accomplishmentId },
        select: { id: true, projectId: true },
      });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) {
      return { success: false as const, error: 'Accomplishment record not found.' };
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };

    const approved = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: resolvedProjectId!,
      });
      await assertNotReadOnlyProjectAssignment(prisma, actor, resolvedProjectId!);

      return await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        // Atomic transition guard prevents double-approval & double-incrementing AwardedBOQItem quantities
        const claimed = await tx.accomplishment.updateMany({
          where: {
            id: accomplishmentId,
            projectId: resolvedProjectId!,
            status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
          },
          data: { status: 'APPROVED' },
        });
        if (claimed.count !== 1) {
          throw new Error('ACCOMPLISHMENT_ALREADY_PROCESSED: Accomplishment has already been approved, billed, or rejected.');
        }

        const acc = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          include: {
            items: {
              include: {
                boqItem: true,
                inspections: {
                  orderBy: { createdAt: 'desc' },
                },
              },
            },
          },
        });
        if (!acc || acc.items.length === 0) {
          throw new Error('Accomplishment has no items to approve.');
        }

        // Guard against duplicate boqItemId within the same accomplishment claim
        const boqIdsInClaim = new Set<string>();
        for (const item of acc.items) {
          if (boqIdsInClaim.has(item.boqItemId)) {
            throw new Error(`DUPLICATE_BOQ_ITEM_CLAIM: Accomplishment contains duplicate BOQ item ${item.boqItemId}.`);
          }
          boqIdsInClaim.add(item.boqItemId);
        }

        // Serialize concurrent approvals touching the same AwardedBOQItem rows in deterministic sorted order
        const sortedBoqIds = [...boqIdsInClaim].sort();
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."AwardedBOQItem" WHERE "projectId" = ${resolvedProjectId!} AND id = ANY(${sortedBoqIds}::text[]) ORDER BY id ASC FOR UPDATE`;
        }

        // Re-read locked AwardedBOQItem rows inside the transaction for fresh cumulative totals
        const lockedBoqRows =
          typeof tx.awardedBOQItem?.findMany === 'function'
            ? await tx.awardedBOQItem.findMany({
                where: { id: { in: sortedBoqIds }, projectId: resolvedProjectId! },
              })
            : acc.items.map((i) => i.boqItem).filter(Boolean);
        const lockedBoqById = new Map(lockedBoqRows.map((b) => [b.id, b]));

        const sortedItems = [...acc.items].sort((a, b) => a.boqItemId.localeCompare(b.boqItemId));
        let totalApprovedAmount = 0;

        for (const item of sortedItems) {
          const boq = lockedBoqById.get(item.boqItemId) ?? item.boqItem;
          if (!boq || boq.projectId !== resolvedProjectId) {
            throw new Error('CROSS_PROJECT_BOQ_ITEM_DENIED');
          }

          // Require genuine supporting Inspection evidence — never fabricate inspectionStatus='VERIFIED'
          const verifiedInspection = (item.inspections || []).find(
            (ins) =>
              ['APPROVED', 'VERIFIED'].includes(String(ins.approvalStatus || '').toUpperCase()) &&
              Number(ins.actualQuantityVerified || 0) > 0 &&
              Boolean(ins.dateInspected) &&
              Boolean(String(ins.inspectorName || '').trim())
          );
          if (!verifiedInspection) {
            throw new Error(
              `INSPECTION_EVIDENCE_REQUIRED: Item ${boq.itemCode} has no verified field inspection record. Record and verify site inspection before approval.`
            );
          }

          const claimedQty = Number(item.currentQuantityClaimed || 0);
          const verifiedQty = Number(verifiedInspection.actualQuantityVerified || 0);
          if (claimedQty > verifiedQty + 0.0001) {
            throw new Error(
              `INSPECTION_QUANTITY_EXCEEDED: Claimed quantity (${claimedQty}) for ${boq.itemCode} exceeds inspected verified quantity (${verifiedQty}).`
            );
          }

          const contractQty = Number(boq.revisedContractQuantity || boq.quantity || 0);
          const prevQty = Number(boq.totalQuantityAccomplished || 0);
          const approvedQty = Math.min(claimedQty, verifiedQty);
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

        return { id: accomplishmentId, projectId: resolvedProjectId!, approvedAmount: Number(totalApprovedAmount.toFixed(2)) };
      }, { maxWait: 10000, timeout: 20000 });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${approved.projectId}`);
    revalidatePath(`/progress-billings/${approved.projectId}/generate`);
    await notifyProjectScheduleImpact({
      projectId: approved.projectId,
      eventType: 'ACCOMPLISHMENT_APPROVED',
      sourceId: approved.id,
      idempotencyKey: `ACCOMPLISHMENT_APPROVED:${approved.id}`,
    });

    return { success: true as const, data: approved };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to approve accomplishment.';
    console.error('approveProjectAccomplishmentAction error:', error);
    return { success: false as const, error: message };
  }
}

export async function rejectProjectAccomplishmentAction(accomplishmentId: string, reason?: string, projectId?: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return { success: false as const, error: 'Unauthorized: Please sign in again.' };

    // Enforce the same approval/rejection capability required for approval
    await assertAccomplishmentApprovalAuthority(actor);

    let resolvedProjectId = await resolveScopedProjectId(projectId);
    if (!resolvedProjectId) {
      const header = await prisma.accomplishment.findUnique({
        where: { id: accomplishmentId },
        select: { id: true, projectId: true, remarks: true },
      });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) return { success: false as const, error: 'Accomplishment record not found.' };

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };

    await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId: resolvedProjectId!,
      });
      await assertNotReadOnlyProjectAssignment(prisma, actor, resolvedProjectId!);

      await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        const existing = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          select: { id: true, projectId: true, remarks: true },
        });
        if (!existing || existing.projectId !== resolvedProjectId) {
          throw new Error('Accomplishment record not found.');
        }

        const updated = await tx.accomplishment.updateMany({
          where: {
            id: accomplishmentId,
            projectId: resolvedProjectId!,
            status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
          },
          data: {
            status: 'REJECTED',
            remarks: reason?.trim() ? `${existing.remarks ? existing.remarks + ' | ' : ''}Rejected: ${reason.trim()}` : existing.remarks,
          },
        });
        if (updated.count !== 1) {
          throw new Error('Cannot reject an accomplishment that is already approved, billed, or rejected.');
        }

        if (typeof tx.accomplishmentItem?.updateMany === 'function') {
          await tx.accomplishmentItem.updateMany({
            where: { accomplishmentId },
            data: { approvalStatus: 'REJECTED' },
          });
        }
      }, { maxWait: 10000, timeout: 20000 });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${resolvedProjectId}`);
    await notifyProjectScheduleImpact({
      projectId: resolvedProjectId,
      eventType: 'ACCOMPLISHMENT_REJECTED',
      sourceId: accomplishmentId,
      idempotencyKey: `ACCOMPLISHMENT_REJECTED:${accomplishmentId}`,
    });
    return { success: true as const };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to reject accomplishment.';
    return { success: false as const, error: message };
  }
}
