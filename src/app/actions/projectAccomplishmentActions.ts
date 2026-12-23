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
import {
  runDeterministicAccomplishmentCheck,
  type AccomplishmentValidationResult,
} from '@/lib/accomplishments/validation-engine';

const ACCOMPLISHMENT_APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'PROJECT_MANAGER',
]);

const ACCOMPLISHMENT_ENDORSER_ROLES = new Set([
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

const ACCOMPLISHMENT_CREATOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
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
  if (READ_ONLY_ASSIGNMENT_LEVELS.has(actor.role.toUpperCase())) {
    throw new Error('FORBIDDEN: Read-only roles cannot mutate accomplishments.');
  }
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

async function assertAccomplishmentCreationAuthority(actor: { userId: string; role: string }): Promise<void> {
  const roleUpper = actor.role.toUpperCase();
  if (ACCOMPLISHMENT_CREATOR_ROLES.has(roleUpper)) return;

  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['ACCOMPLISHMENTS', 'PROJECT_MANAGEMENT'] },
        canCreate: true,
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }

  throw new Error('FORBIDDEN: Your role does not have accomplishment preparation authority.');
}

async function assertAccomplishmentEndorsementAuthority(actor: { userId: string; role: string }): Promise<void> {
  const roleUpper = actor.role.toUpperCase();
  if (ACCOMPLISHMENT_ENDORSER_ROLES.has(roleUpper)) return;

  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['ACCOMPLISHMENTS', 'PROJECT_MANAGEMENT'] },
        OR: [{ canReview: true }, { canApprove: true }],
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }

  throw new Error('FORBIDDEN: Your role does not have accomplishment review/endorsement authority.');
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

async function resolveScopedProjectId(explicitProjectId?: string | null): Promise<string | null> {
  const direct = String(explicitProjectId || '').trim();
  if (direct) return direct;
  try {
    const cookieStore = await cookies();
    const active = String(cookieStore.get('activeProjectId')?.value || '').trim();
    return active && !['ALL', 'ALL_COMPANY', 'ALL_ASSIGNED'].includes(active.toUpperCase()) ? active : null;
  } catch {
    return null;
  }
}

export interface SubmitAccomplishmentInput {
  readonly projectId: string;
  readonly billingPeriod: string;
  readonly accomplishmentDate: string;
  readonly remarks?: string | null;
  readonly workZone?: string | null;
  readonly mode?: 'DRAFT' | 'SUBMITTED';
  readonly draftId?: string | null;
  readonly allowSamePeriodClaim?: boolean;
  readonly items: ReadonlyArray<{
    readonly boqItemId: string;
    readonly currentQuantityClaimed: number;
    readonly remarks?: string | null;
  }>;
}

export async function checkAccomplishmentValidationAction(
  input: SubmitAccomplishmentInput
): Promise<{ success: true; validation: AccomplishmentValidationResult } | { success: false; error: string }> {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return { success: false, error: 'Unauthorized: Please sign in again.' };

    const projectId = String(input.projectId || '').trim();
    if (!projectId) return { success: false, error: 'Project ID is required.' };

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

    const validation = await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });

      const [boqRows, openClaims, samePeriodCount, pendingVoCount, issuances, subcontracts, targets] =
        await Promise.all([
          prisma.awardedBOQItem.findMany({ where: { projectId } }),
          prisma.accomplishment.findMany({
            where: {
              projectId,
              status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
              ...(input.draftId ? { id: { not: input.draftId } } : {}),
            },
            include: { items: true },
          }),
          prisma.accomplishment.count({
            where: {
              projectId,
              billingPeriod: String(input.billingPeriod || '').trim(),
              status: { not: 'REJECTED' },
              ...(input.draftId ? { id: { not: input.draftId } } : {}),
            },
          }),
          prisma.variationOrder.count({
            where: {
              projectId,
              currentStatus: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'PENDING'] },
            },
          }),
          prisma.issuanceItem.findMany({
            where: { issuance: { projectId } },
            select: { releasedQty: true },
          }).catch(() => [] as Array<{ releasedQty: number }>),
          prisma.subcontractPackage.findMany({
            where: { projectId },
            select: { contractAmount: true, status: true },
          }).catch(() => []),
          prisma.uboqContractorTargetBudget.count({ where: { projectId } }).catch(() => 0),
        ]);

      const boqById = new Map(boqRows.map((b) => [b.id, b]));
      const pendingByBoq = new Map<string, number>();
      for (const c of openClaims) {
        for (const it of c.items) {
          pendingByBoq.set(it.boqItemId, (pendingByBoq.get(it.boqItemId) || 0) + Number(it.currentQuantityClaimed || 0));
        }
      }

      const issuedTotal = issuances.reduce((s, i) => s + Number(i.releasedQty || 0), 0);
      const subTotal = subcontracts
        .filter((s) => ['APPROVED', 'ACTIVE', 'COMPLETED'].includes(String(s.status || '').toUpperCase()))
        .reduce((s, p) => s + Number(p.contractAmount || 0), 0);
      const projectApprovedTotal = boqRows.reduce((s, b) => s + Number(b.amountAccomplished || 0), 0);

      const lines = (input.items || [])
        .filter((i) => i.boqItemId && Number(i.currentQuantityClaimed) > 0)
        .map((i) => {
          const boq = boqById.get(i.boqItemId);
          const revQty = Number(boq?.revisedContractQuantity || boq?.quantity || 0);
          const revAmt = Number(boq?.revisedContractAmount || boq?.totalCost || 0);
          const rate = revQty > 0 && revAmt > 0 ? revAmt / revQty : Number(boq?.combinedUnitCost || 0);
          return {
            boqItemId: i.boqItemId,
            itemCode: boq?.itemCode || i.boqItemId.slice(0, 8),
            description: boq?.description || 'Unknown BOQ item',
            unit: boq?.unit || '',
            originalContractQty: Number(boq?.quantity || 0),
            revisedContractQty: revQty,
            previousApprovedQty: Number(boq?.totalQuantityAccomplished || 0),
            otherPendingClaimQty: pendingByBoq.get(i.boqItemId) || 0,
            totalBilledQty: Number(boq?.totalBilledQuantity || 0),
            currentClaimedQty: Number(i.currentQuantityClaimed),
            unitRate: rate,
            materialIssuedQty: issuedTotal > 0 ? issuedTotal : null,
          };
        });

      return runDeterministicAccomplishmentCheck({
        billingPeriod: String(input.billingPeriod || '').trim(),
        hasExistingSamePeriodClaim: samePeriodCount > 0,
        hasUnapprovedVariationOrders: pendingVoCount > 0,
        subcontractApprovedTotal: subTotal,
        projectApprovedTotal,
        scheduleVariancePct: null,
        hasCostBaseline: targets > 0,
        costPerformanceIndex: null,
        lines,
      });
    });

    return { success: true, validation };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Validation check failed.' };
  }
}

export async function submitProjectAccomplishmentAction(input: SubmitAccomplishmentInput) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false as const, error: 'Unauthorized: Please sign in again.' };
    }

    await assertAccomplishmentCreationAuthority(actor);

    const projectId = String(input.projectId || '').trim();
    const billingPeriod = String(input.billingPeriod || '').trim();
    const accomplishmentDate = new Date(input.accomplishmentDate);
    const targetMode: 'DRAFT' | 'SUBMITTED' = input.mode === 'DRAFT' ? 'DRAFT' : 'SUBMITTED';
    const draftId = input.draftId ? String(input.draftId).trim() : null;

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

    const zonePrefix = input.workZone?.trim() ? `[Zone: ${input.workZone.trim()}] ` : '';
    const mergedRemarks = `${zonePrefix}${input.remarks?.trim() || ''}`.trim() || null;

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

        const sortedBoqIds = [...seenBoqIds].sort();
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."AwardedBOQItem" WHERE "projectId" = ${projectId} AND id = ANY(${sortedBoqIds}::text[]) ORDER BY id ASC FOR UPDATE`;
        }

        // Prevent accidental duplicate claim reference unless explicitly confirmed for separate zone/scope
        if (!input.allowSamePeriodClaim) {
          const dupPeriod = await tx.accomplishment.findFirst({
            where: {
              projectId,
              billingPeriod,
              status: { not: 'REJECTED' },
              ...(draftId ? { id: { not: draftId } } : {}),
            },
            select: { id: true, status: true },
          });
          if (dupPeriod) {
            throw new Error(
              `DUPLICATE_CLAIM_PERIOD: An active accomplishment for "${billingPeriod}" (${dupPeriod.status}) already exists. Use a distinct period/zone label or update the existing draft.`
            );
          }
        }

        // Check pending quantities across other open claims so overlapping claims cannot exceed remaining scope
        const otherOpenClaims = await tx.accomplishment.findMany({
          where: {
            projectId,
            status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
            ...(draftId ? { id: { not: draftId } } : {}),
          },
          include: { items: { select: { boqItemId: true, currentQuantityClaimed: true } } },
        });
        const otherPendingByBoq = new Map<string, number>();
        for (const oc of otherOpenClaims) {
          for (const oi of oc.items) {
            otherPendingByBoq.set(
              oi.boqItemId,
              (otherPendingByBoq.get(oi.boqItemId) || 0) + Number(oi.currentQuantityClaimed || 0)
            );
          }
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
          const otherPending = otherPendingByBoq.get(boq.id) || 0;
          const currQty = Number(claim.currentQuantityClaimed);
          const newTotalQty = prevQty + currQty;

          if (contractQty > 0 && prevQty > contractQty + 0.0001) {
            throw new Error(
              `SCOPE_BELOW_APPROVED_RECONCILIATION: Deductive revision reduced ${boq.itemCode} scope (${contractQty}) below previously approved quantity (${prevQty}).`
            );
          }

          if (contractQty > 0 && newTotalQty > contractQty + 0.0001) {
            throw new Error(
              `EXCESS_CONTRACT_QUANTITY: Accomplishment for ${boq.itemCode} exceeds 100% of contract quantity (${newTotalQty.toFixed(2)} > ${contractQty.toFixed(2)}).`
            );
          }

          if (contractQty > 0 && prevQty + otherPending + currQty > contractQty + 0.0001) {
            throw new Error(
              `PENDING_QUANTITY_CONFLICT: Claiming ${currQty.toFixed(2)} on ${boq.itemCode} overlaps with ${otherPending.toFixed(2)} already pending in another open claim (revised ceiling ${contractQty.toFixed(2)}).`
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
            aiValidationStatus: targetMode,
            inspectionStatus: 'PENDING',
            approvalStatus: 'PENDING',
            remarks: claim.remarks?.trim() || null,
            boqItemId: boq.id,
          });
        }

        let accomplishment;
        if (draftId) {
          const existingDraft = await tx.accomplishment.findUnique({
            where: { id: draftId },
            select: { id: true, projectId: true, status: true, preparedById: true },
          });
          if (!existingDraft || existingDraft.projectId !== projectId) {
            throw new Error('Draft accomplishment not found.');
          }
          if (!['DRAFT', 'REJECTED'].includes(existingDraft.status)) {
            throw new Error(`Cannot edit accomplishment in ${existingDraft.status} status.`);
          }
          await tx.accomplishmentItem.deleteMany({ where: { accomplishmentId: draftId } });
          accomplishment = await tx.accomplishment.update({
            where: { id: draftId },
            data: {
              billingPeriod,
              accomplishmentDate,
              remarks: mergedRemarks,
              status: targetMode,
              approvedAmount: Number(totalCurrentAmount.toFixed(2)),
              items: { create: itemCreates },
            },
            include: { items: true },
          });
        } else {
          accomplishment = await tx.accomplishment.create({
            data: {
              projectId,
              billingPeriod,
              accomplishmentDate,
              remarks: mergedRemarks,
              preparedById: actor.userId,
              status: targetMode,
              approvedAmount: Number(totalCurrentAmount.toFixed(2)),
              items: { create: itemCreates },
            },
            include: { items: true },
          });
        }

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishment.id,
            actionType: targetMode === 'DRAFT' ? 'ACCOMPLISHMENT_DRAFT_SAVED' : 'ACCOMPLISHMENT_SUBMITTED',
            oldValue: draftId ? 'DRAFT_OR_REJECTED' : null,
            newValue: JSON.stringify({
              projectId,
              billingPeriod,
              status: targetMode,
              itemCount: accomplishment.items.length,
              totalClaimedAmount: accomplishment.approvedAmount,
            }),
            remarks: `${targetMode === 'DRAFT' ? 'Saved draft' : 'Submitted'} accomplishment "${billingPeriod}" (${accomplishment.items.length} item(s), PHP ${Number(accomplishment.approvedAmount || 0).toFixed(2)}).`,
          },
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

export async function submitDraftAccomplishmentAction(accomplishmentId: string, projectId?: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return { success: false as const, error: 'Unauthorized: Please sign in again.' };

    await assertAccomplishmentCreationAuthority(actor);

    let resolvedProjectId = await resolveScopedProjectId(projectId);
    if (!resolvedProjectId) {
      const header = await prisma.accomplishment.findUnique({ where: { id: accomplishmentId }, select: { projectId: true } });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) return { success: false as const, error: 'Accomplishment record not found.' };

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };
    await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId: resolvedProjectId! });
      await assertNotReadOnlyProjectAssignment(prisma, actor, resolvedProjectId!);

      await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);
        const updated = await tx.accomplishment.updateMany({
          where: { id: accomplishmentId, projectId: resolvedProjectId!, status: { in: ['DRAFT', 'REJECTED'] } },
          data: { status: 'SUBMITTED' },
        });
        if (updated.count !== 1) {
          throw new Error('Only DRAFT or REJECTED accomplishments can be submitted for inspection.');
        }
        await tx.accomplishmentItem.updateMany({
          where: { accomplishmentId },
          data: { approvalStatus: 'PENDING', inspectionStatus: 'PENDING' },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishmentId,
            actionType: 'ACCOMPLISHMENT_SUBMITTED',
            oldValue: 'DRAFT',
            newValue: 'SUBMITTED',
            remarks: `Submitted accomplishment ${accomplishmentId} for independent field inspection.`,
          },
        });
      });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${resolvedProjectId}`);
    return { success: true as const };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Failed to submit draft.' };
  }
}

export interface RecordAccomplishmentInspectionInput {
  readonly accomplishmentId: string;
  readonly projectId?: string;
  readonly inspectorName?: string;
  readonly inspectionFindings?: string;
  readonly deficiencies?: string;
  readonly dateInspected?: string;
  readonly itemVerifications?: ReadonlyArray<{
    readonly accomplishmentItemId: string;
    readonly actualQuantityVerified: number;
    readonly remarks?: string;
  }>;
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
        let partialCount = 0;
        for (const item of acc.items) {
          const override = overrideByItemId.get(item.id);
          const claimedQty = Number(item.currentQuantityClaimed || 0);
          const verifiedQty = override ? Number(override.actualQuantityVerified) : claimedQty;
          if (!Number.isFinite(verifiedQty) || verifiedQty < 0) {
            throw new Error(`Verified inspection quantity for item ${item.id} must be zero or positive.`);
          }
          if (verifiedQty > claimedQty + 0.0001) {
            throw new Error(`Verified inspection quantity (${verifiedQty}) cannot exceed claimed quantity (${claimedQty}).`);
          }
          if (verifiedQty < claimedQty - 0.0001) {
            partialCount++;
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
              deficiencies: input.deficiencies?.trim() || null,
              inspectorName,
              dateInspected: inspectedAt,
              approvalStatus: verifiedQty > 0 ? 'APPROVED' : 'REJECTED',
              remarks: override?.remarks?.trim() || null,
            },
          });

          await tx.accomplishmentItem.update({
            where: { id: item.id },
            data: {
              inspectionStatus: verifiedQty <= 0 ? 'REJECTED' : verifiedQty < claimedQty - 0.0001 ? 'PARTIALLY_VERIFIED' : 'VERIFIED',
            },
          });
          inspectedCount++;
        }

        if (acc.status === 'DRAFT' || acc.status === 'SUBMITTED') {
          await tx.accomplishment.update({
            where: { id: accomplishmentId },
            data: { status: 'FOR_REVIEW' },
          });
        }

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishmentId,
            actionType: 'ACCOMPLISHMENT_INSPECTED',
            oldValue: acc.status,
            newValue: JSON.stringify({ status: 'FOR_REVIEW', inspectedCount, partialCount, inspectorName }),
            remarks: `Field inspection recorded by ${inspectorName} for ${inspectedCount} item(s)${partialCount > 0 ? ` (${partialCount} partial/adjusted)` : ''}. Findings: ${findings}`,
          },
        });

        return { accomplishmentId, projectId: resolvedProjectId!, inspectedCount, partialCount, inspectorName };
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

export async function endorseProjectAccomplishmentAction(
  accomplishmentId: string,
  projectId?: string,
  remarks?: string
) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return { success: false as const, error: 'Unauthorized: Please sign in again.' };

    await assertAccomplishmentEndorsementAuthority(actor);

    let resolvedProjectId = await resolveScopedProjectId(projectId);
    if (!resolvedProjectId) {
      const header = await prisma.accomplishment.findUnique({ where: { id: accomplishmentId }, select: { projectId: true } });
      resolvedProjectId = header?.projectId ?? null;
    }
    if (!resolvedProjectId) return { success: false as const, error: 'Accomplishment record not found.' };

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: resolvedProjectId };
    await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId: resolvedProjectId! });
      await assertNotReadOnlyProjectAssignment(prisma, actor, resolvedProjectId!);

      await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);
        const acc = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          include: { items: { include: { inspections: true } } },
        });
        if (!acc || acc.projectId !== resolvedProjectId) throw new Error('Accomplishment record not found.');
        if (!['SUBMITTED', 'FOR_REVIEW'].includes(acc.status)) {
          throw new Error(`Accomplishment in ${acc.status} status cannot be endorsed.`);
        }
        if (acc.preparedById && acc.preparedById === actor.userId) {
          throw new Error('UBOQ_SOD_VIOLATION: Preparer cannot endorse their own accomplishment claim.');
        }

        if (acc.status === 'SUBMITTED') {
          await tx.accomplishment.update({ where: { id: accomplishmentId }, data: { status: 'FOR_REVIEW' } });
        }

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishmentId,
            actionType: 'ACCOMPLISHMENT_ENDORSED',
            oldValue: acc.status,
            newValue: 'FOR_REVIEW_ENDORSED',
            remarks: remarks?.trim() || `Project Manager endorsed accomplishment ${acc.billingPeriod} for final Project Director approval.`,
          },
        });
      });
    });

    revalidatePath('/accomplishments');
    revalidatePath(`/projects/${resolvedProjectId}`);
    return { success: true as const };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Endorsement failed.' };
  }
}

export async function approveProjectAccomplishmentAction(
  accomplishmentId: string,
  projectId?: string,
  options?: { simulateAuditFailure?: boolean }
) {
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

        const preCheck = await tx.accomplishment.findUnique({
          where: { id: accomplishmentId },
          select: { id: true, projectId: true, status: true, preparedById: true, billingPeriod: true },
        });
        if (!preCheck || preCheck.projectId !== resolvedProjectId) {
          throw new Error('Accomplishment record not found.');
        }

        // Strict SoD: NEVER allow self-approval, including for SUPER_ADMIN (§12)
        if (preCheck.preparedById && preCheck.preparedById === actor.userId) {
          throw new Error(
            'UBOQ_SOD_VIOLATION: Segregation of Duties — preparer cannot self-approve their own accomplishment claim. An independent approver is required.'
          );
        }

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

        const boqIdsInClaim = new Set<string>();
        for (const item of acc.items) {
          if (boqIdsInClaim.has(item.boqItemId)) {
            throw new Error(`DUPLICATE_BOQ_ITEM_CLAIM: Accomplishment contains duplicate BOQ item ${item.boqItemId}.`);
          }
          boqIdsInClaim.add(item.boqItemId);
        }

        const sortedBoqIds = [...boqIdsInClaim].sort();
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."AwardedBOQItem" WHERE "projectId" = ${resolvedProjectId!} AND id = ANY(${sortedBoqIds}::text[]) ORDER BY id ASC FOR UPDATE`;
        }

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

          // Require genuine supporting Inspection evidence — supports partial verification (verifiedQty <= claimedQty)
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
          const approvedQty = Math.min(claimedQty, verifiedQty);
          const contractQty = Number(boq.revisedContractQuantity || boq.quantity || 0);
          const prevQty = Number(boq.totalQuantityAccomplished || 0);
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
              inspectionStatus: approvedQty < claimedQty - 0.0001 ? 'PARTIALLY_VERIFIED' : 'VERIFIED',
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

        // Synchronize linked ScheduleActivity actual progress from updated AwardedBOQItems
        // STRICTLY preserves baselineStartDate, baselineFinishDate, planned dates/weights, and baselineRevision.
        if (typeof tx.scheduleBOQAllocation?.findMany === 'function') {
          const linkedAllocs = await tx.scheduleBOQAllocation.findMany({
            where: { awardedBoqItemId: { in: sortedBoqIds } },
            select: { activityId: true },
          });
          const activityIds = [...new Set(linkedAllocs.map((a) => a.activityId).filter(Boolean))];
          for (const activityId of activityIds) {
            const actAllocs = await tx.scheduleBOQAllocation.findMany({
              where: { activityId },
              include: {
                awardedBoqItem: {
                  select: {
                    quantity: true,
                    revisedContractQuantity: true,
                    totalCost: true,
                    revisedContractAmount: true,
                    totalQuantityAccomplished: true,
                    percentageAccomplished: true,
                  },
                },
              },
            });
            if (actAllocs.length === 0) continue;
            let weightSum = 0;
            let weightedPct = 0;
            let totalActQty = 0;
            for (const al of actAllocs) {
              const boqRow = al.awardedBoqItem;
              if (!boqRow) continue;
              const boqPct = Math.min(100, Math.max(0, Number(boqRow.percentageAccomplished || 0)));
              const weight =
                Number(al.allocatedAmount || 0) ||
                Number(al.mappedWeight || 0) ||
                Number(boqRow.revisedContractAmount || boqRow.totalCost || 0) ||
                1;
              weightSum += weight;
              weightedPct += weight * boqPct;
              totalActQty += Number(boqRow.totalQuantityAccomplished || 0);
            }
            if (weightSum > 0 && typeof tx.scheduleActivity?.findUnique === 'function') {
              const newActPct = Number(Math.min(100, weightedPct / weightSum).toFixed(2));
              const existingAct = await tx.scheduleActivity.findUnique({
                where: { id: activityId },
                select: { id: true, status: true, actualStartDate: true, actualFinishDate: true },
              });
              if (existingAct) {
                const nextStatus =
                  newActPct >= 99.99 ? 'COMPLETED' : newActPct > 0 ? 'IN_PROGRESS' : existingAct.status;
                await tx.scheduleActivity.update({
                  where: { id: activityId },
                  data: {
                    actualProgressPercent: newActPct,
                    actualQuantity: Number(totalActQty.toFixed(4)),
                    status: nextStatus,
                    ...(newActPct > 0 && !existingAct.actualStartDate ? { actualStartDate: new Date() } : {}),
                    ...(newActPct >= 99.99 && !existingAct.actualFinishDate ? { actualFinishDate: new Date() } : {}),
                  },
                });
              }
            }
          }
        }

        await tx.accomplishment.update({
          where: { id: accomplishmentId },
          data: { approvedAmount: Number(totalApprovedAmount.toFixed(2)) },
        });

        const allowQaRollback =
          options?.simulateAuditFailure === true &&
          (process.env.VERCEL_GIT_COMMIT_REF === 'qa-e2e-v11-verify' || process.env.NODE_ENV !== 'production');
        if (allowQaRollback) {
          throw new Error('AUDIT_PERSISTENCE_FAILED: Simulated audit persistence error for atomic rollback test.');
        }

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishmentId,
            actionType: 'ACCOMPLISHMENT_APPROVED',
            oldValue: preCheck.status,
            newValue: JSON.stringify({
              status: 'APPROVED',
              billingPeriod: preCheck.billingPeriod,
              approvedAmount: Number(totalApprovedAmount.toFixed(2)),
              itemCount: sortedItems.length,
            }),
            remarks: `Approved accomplishment "${preCheck.billingPeriod}" (PHP ${totalApprovedAmount.toFixed(2)}) and synchronized BOQ progress atomically.`,
          },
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

    await assertAccomplishmentEndorsementAuthority(actor);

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
          select: { id: true, projectId: true, remarks: true, status: true, billingPeriod: true, preparedById: true },
        });
        if (!existing || existing.projectId !== resolvedProjectId) {
          throw new Error('Accomplishment record not found.');
        }
        if (existing.preparedById && existing.preparedById === actor.userId) {
          throw new Error('UBOQ_SOD_VIOLATION: Preparer cannot formally return/reject their own submission.');
        }

        const updated = await tx.accomplishment.updateMany({
          where: {
            id: accomplishmentId,
            projectId: resolvedProjectId!,
            status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW'] },
          },
          data: {
            status: 'REJECTED',
            remarks: reason?.trim() ? `${existing.remarks ? existing.remarks + ' | ' : ''}Returned/Rejected: ${reason.trim()}` : existing.remarks,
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

        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'ACCOMPLISHMENTS',
            transactionId: accomplishmentId,
            actionType: 'ACCOMPLISHMENT_RETURNED_REJECTED',
            oldValue: existing.status,
            newValue: 'REJECTED',
            remarks: reason?.trim() || `Returned/rejected accomplishment "${existing.billingPeriod}" for revision.`,
          },
        });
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
