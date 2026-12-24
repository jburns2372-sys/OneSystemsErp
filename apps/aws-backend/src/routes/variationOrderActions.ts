// @ts-nocheck
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma, backendPrismaRaw, backendRlsStorage, mintBackendSignedRlsProof } from '../lib/prismaRls';
const prisma = backendPrisma;
const CONSOLIDATED_VO_SCOPE_TOKENS = new Set(['', 'ALL', 'ALL_COMPANY', 'ALL_ASSIGNED']);
function normalizeConcreteVoProjectId(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || CONSOLIDATED_VO_SCOPE_TOKENS.has(s.toUpperCase())) return null;
  return s;
}

// ---------------------------------------------------------------------------
// Variation Order authorization, allowlist & workflow helpers
// ---------------------------------------------------------------------------
const GLOBAL_VO_ADMIN_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
]);
const VO_SOD_OVERRIDE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
]);
const VO_FINAL_APPROVAL_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'EXECUTIVE',
  'PROJECT_DIRECTOR',
]);
const VO_MUTATION_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'EXECUTIVE',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'PROJECT_ENGINEER',
  'SITE_ENGINEER',
  'COST_ENGINEER',
  'QUANTITY_SURVEYOR',
  'PROCUREMENT_MANAGER',
  'PURCHASING_OFFICER',
]);
const VO_DELETE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
]);
const VO_STAGE_ALLOWED_ROLES: Record<string, ReadonlySet<string>> = {
  TECHNICAL_REVIEW: new Set([
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS',
    'PROJECT_DIRECTOR', 'PROJECT_MANAGER', 'PROJECT_ENGINEER', 'SITE_ENGINEER', 'QA_QC_ENGINEER',
  ]),
  COST_REVIEW: new Set([
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS',
    'PROJECT_DIRECTOR', 'PROJECT_MANAGER', 'COST_ENGINEER', 'QUANTITY_SURVEYOR',
    'FINANCE_DIRECTOR', 'FINANCE_MANAGER', 'ACCOUNTANT',
  ]),
  PM_REVIEW: new Set([
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS',
    'PROJECT_DIRECTOR', 'PROJECT_MANAGER',
  ]),
  FINANCE_REVIEW: new Set([
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS',
    'PROJECT_DIRECTOR', 'FINANCE_DIRECTOR', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ACCOUNTANT',
  ]),
  PD_APPROVAL: VO_FINAL_APPROVAL_ROLES,
};
const VO_STAGE_EXPECTED_STATUS: Record<string, string> = {
  TECHNICAL_REVIEW: 'SUBMITTED',
  COST_REVIEW: 'FOR_COSTING',
  PM_REVIEW: 'FOR_PM_REVIEW',
  FINANCE_REVIEW: 'FOR_FINANCE_REVIEW',
  PD_APPROVAL: 'FOR_PD_APPROVAL',
};
const VO_EDITABLE_STATUSES = new Set(['DRAFT', 'FOR_REVISION']);

class VoAccessError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

interface VerifiedVoActor {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion: number;
  readonly isSimulating: boolean;
  readonly isGlobalAdmin: boolean;
}

function requireVerifiedVoActor(req: any, opts: { requireWrite?: boolean } = {}): VerifiedVoActor {
  const userId = req?.user?.id;
  const rawRole = String(req?.user?.role || '').trim().toUpperCase();
  const simulatedRole = String(req?.pbacContext?.simulatedRole || '').trim().toUpperCase();
  if (!userId) throw new VoAccessError('VO_UNAUTHORIZED', 401);
  const isSimulating = Boolean(simulatedRole && simulatedRole !== rawRole);
  if (opts.requireWrite && isSimulating) {
    throw new VoAccessError('SIMULATION_WRITE_BLOCKED: Variation order mutations are blocked during role simulation', 403);
  }
  const effectiveRole = isSimulating ? simulatedRole : rawRole;
  return {
    userId,
    role: effectiveRole,
    sessionVersion: typeof req?.user?.sessionVersion === 'number' ? req.user.sessionVersion : 0,
    isSimulating,
    isGlobalAdmin: GLOBAL_VO_ADMIN_ROLES.has(effectiveRole) && !isSimulating,
  };
}

function normalizeConcreteVoCompanyId(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || ['ALL', 'ALL_COMPANIES'].includes(s.toUpperCase())) return null;
  return s;
}

async function resolveAuthorizedVoProjectIds(
  actor: VerifiedVoActor,
  requestedProjectId?: string | null,
  requestedCompanyId?: string | null
): Promise<string[]> {
  const concretePid = normalizeConcreteVoProjectId(requestedProjectId);
  const concreteCid = normalizeConcreteVoCompanyId(requestedCompanyId);
  if (concretePid) {
    await assertBackendProjectAccess(prisma, actor.userId, actor.role, concretePid);
    return [concretePid];
  }
  let discoveredIds: string[] = [];
  const discoveryProof = mintBackendSignedRlsProof({
    projectId: '__PROJECT_DISCOVERY__',
    userId: actor.userId,
    sessionVersion: actor.sessionVersion,
  });
  if (discoveryProof) {
    try {
      const rows = (await backendPrismaRaw.$queryRaw`
        SELECT project_id
        FROM public.phase9_list_authorized_project_ids(
          ${actor.userId}::text,
          ${String(actor.sessionVersion)}::text,
          ${discoveryProof}::text
        )
      `) as Array<{ project_id: string | null }>;
      discoveredIds = rows.map((r) => r.project_id).filter((id): id is string => Boolean(id));
    } catch (err) {
      console.error('variationOrderActions discovery RPC failed:', err);
      return [];
    }
  } else if (actor.isGlobalAdmin) {
    const all = await prisma.project.findMany({ select: { id: true } });
    discoveredIds = all.map((p) => p.id);
  } else {
    const [managed, assigned] = await Promise.all([
      prisma.project.findMany({ where: { managerId: actor.userId }, select: { id: true } }),
      prisma.projectUserAssignment.findMany({
        where: { userId: actor.userId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
        select: { projectId: true },
      }),
    ]);
    discoveredIds = Array.from(new Set([...managed.map((p) => p.id), ...assigned.map((a) => a.projectId)]));
  }

  if (!concreteCid || discoveredIds.length === 0) {
    return discoveredIds;
  }

  // Strictly filter discovered projects to the active Contractor Company under signed RLS
  const matched = await Promise.all(
    discoveredIds.map((pid) =>
      backendRlsStorage
        .run(
          { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid, inInteractiveTx: false },
          async () => {
            const p = await prisma.project.findUnique({ where: { id: pid }, select: { id: true, companyId: true } });
            return p && p.companyId === concreteCid ? pid : null;
          }
        )
        .catch(() => null)
    )
  );
  return matched.filter((id): id is string => Boolean(id));
}

async function resolveAuthorizedProjectScopeForRead(
  actor: VerifiedVoActor,
  requestedProjectId?: string | null
): Promise<Record<string, unknown>> {
  const pid = normalizeConcreteVoProjectId(requestedProjectId);
  if (pid) {
    await assertBackendProjectAccess(prisma, actor.userId, actor.role, pid);
    return { projectId: pid };
  }
  if (actor.isGlobalAdmin) return {};
  const [managed, assigned] = await Promise.all([
    prisma.project.findMany({ where: { managerId: actor.userId }, select: { id: true } }),
    prisma.projectUserAssignment.findMany({
      where: { userId: actor.userId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
      select: { projectId: true },
    }),
  ]);
  const allowedIds = Array.from(new Set([...managed.map((p) => p.id), ...assigned.map((a) => a.projectId)]));
  return { projectId: { in: allowedIds } };
}

async function assertVoProjectAccessForActor(actor: VerifiedVoActor, voId: string) {
  if (!voId || typeof voId !== 'string') throw new VoAccessError('VO_ID_REQUIRED', 400);
  const vo = await prisma.variationOrder.findUnique({
    where: { id: voId },
    select: { id: true, projectId: true, currentStatus: true, requestedById: true, variationCategory: true },
  });
  if (!vo) throw new VoAccessError('VO_NOT_FOUND', 404);
  await assertBackendProjectAccess(prisma, actor.userId, actor.role, vo.projectId);
  return vo;
}

async function assertEditableVoForActor(actor: VerifiedVoActor, voId: string) {
  const vo = await assertVoProjectAccessForActor(actor, voId);
  if (!VO_EDITABLE_STATUSES.has(String(vo.currentStatus))) {
    throw new VoAccessError(`VO_NOT_EDITABLE: Variation order in status ${vo.currentStatus} cannot be modified`, 409);
  }
  return vo;
}

function asOptionalString(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  return typeof v === 'string' ? v : String(v);
}

function asOptionalNumber(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function pickVoHeaderCreateInput(raw: Record<string, unknown>) {
  return {
    variationType: typeof raw.variationType === 'string' && raw.variationType.trim() ? raw.variationType.trim() : 'Change Order',
    variationCategory: asOptionalString(raw.variationCategory) ?? 'MAIN_CONTRACT',
    requestingDepartment: asOptionalString(raw.requestingDepartment) ?? undefined,
    sourceOfVariation: asOptionalString(raw.sourceOfVariation) ?? undefined,
    reasonForVariation: asOptionalString(raw.reasonForVariation) ?? undefined,
    detailedDescription: asOptionalString(raw.detailedDescription) ?? undefined,
    affectedLocation: asOptionalString(raw.affectedLocation) ?? undefined,
    affectedFloorZone: asOptionalString(raw.affectedFloorZone) ?? undefined,
    timeImpact: typeof raw.timeImpact === 'string' && raw.timeImpact.trim() ? raw.timeImpact.trim() : 'TO_BE_EVALUATED',
    additionalCalendarDaysRequested: Math.max(0, Math.trunc(asOptionalNumber(raw.additionalCalendarDaysRequested) ?? 0)),
    technicalJustification: asOptionalString(raw.technicalJustification) ?? undefined,
  };
}

function pickVoHeaderUpdateInput(raw: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  const strFields = [
    'variationType',
    'requestingDepartment',
    'sourceOfVariation',
    'reasonForVariation',
    'detailedDescription',
    'affectedLocation',
    'affectedFloorZone',
    'timeImpact',
    'technicalJustification',
  ] as const;
  for (const k of strFields) {
    const val = asOptionalString(raw[k]);
    if (val !== undefined) out[k] = val;
  }
  const days = asOptionalNumber(raw.additionalCalendarDaysRequested);
  if (days !== undefined) out.additionalCalendarDaysRequested = Math.max(0, Math.trunc(days));
  return out;
}

function pickVoItemCreateInput(raw: Record<string, unknown>) {
  const num = (k: string, fallback = 0) => asOptionalNumber(raw[k]) ?? fallback;
  const rawClass =
    typeof raw.itemClassification === 'string' && raw.itemClassification.trim()
      ? raw.itemClassification.trim()
      : typeof raw.itemType === 'string' && raw.itemType.trim()
        ? raw.itemType.trim().toUpperCase() === 'DEDUCTIVE'
          ? 'DEDUCTIVE_WORK'
          : 'ADDITIONAL_WORKS'
        : 'ADDITIONAL_WORKS';
  const origQty = num('originalQuantity', 0);
  const propQty = num('currentProposedQuantity', num('proposedQuantity', 0));
  const revQty = num('revisedQuantity', origQty + propQty);
  const propRate = num('proposedUnitCost', 0);
  const appRate = num('approvedUnitCost', propRate);
  let addAmt = Math.max(0, num('additionalAmount', 0));
  let dedAmt = Math.max(0, num('deductiveAmount', 0));
  let netAmt = num('netAmount', 0);
  if (addAmt === 0 && dedAmt === 0 && propQty !== 0 && propRate > 0) {
    const isDeductive = /DEDUCT/i.test(rawClass) || propQty < 0;
    const computedAbs = Number((Math.abs(propQty) * propRate).toFixed(2));
    if (isDeductive) {
      dedAmt = computedAbs;
      netAmt = -computedAbs;
    } else {
      addAmt = computedAbs;
      netAmt = computedAbs;
    }
  } else if (netAmt === 0 && (addAmt !== 0 || dedAmt !== 0)) {
    netAmt = Number((addAmt - dedAmt).toFixed(2));
  }
  return {
    voItemNumber:
      typeof raw.voItemNumber === 'string' && raw.voItemNumber.trim()
        ? raw.voItemNumber.trim()
        : 'VO-ITEM',
    itemClassification: rawClass,
    workCategory: asOptionalString(raw.workCategory) ?? null,
    location: asOptionalString(raw.location) ?? null,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : 'New Work Item',
    unit: typeof raw.unit === 'string' && raw.unit.trim() ? raw.unit.trim() : 'lot',
    originalQuantity: origQty,
    previouslyApprovedQuantity: num('previouslyApprovedQuantity', 0),
    currentProposedQuantity: propQty,
    revisedQuantity: revQty,
    originalUnitCost: num('originalUnitCost', 0),
    proposedUnitCost: propRate,
    approvedUnitCost: appRate,
    originalAmount: num('originalAmount', 0),
    additionalAmount: addAmt,
    deductiveAmount: dedAmt,
    netAmount: netAmt,
    costSource: asOptionalString(raw.costSource) ?? null,
    pricingBasis: asOptionalString(raw.pricingBasis) ?? null,
    originalBoqItemId:
      typeof raw.originalBoqItemId === 'string' && raw.originalBoqItemId.trim()
        ? raw.originalBoqItemId.trim()
        : null,
    materialCost: num('materialCost', 0),
    laborCost: num('laborCost', 0),
    equipmentCost: num('equipmentCost', 0),
    subcontractCost: num('subcontractCost', 0),
    transportationCost: num('transportationCost', 0),
    consumables: num('consumables', 0),
    overhead: num('overhead', 0),
    profitMarkup: num('profitMarkup', num('profit', 0)),
    tax: num('tax', num('vat', 0)),
    otherDirectCost: num('otherDirectCost', 0),
  };
}

function voErrorStatus(error: any): number {
  if (error instanceof VoAccessError) return error.status;
  const msg = String(error?.message || '');
  if (/UBOQ_PBAC_UNAUTHORIZED|UBOQ_PBAC_PROJECT_ACCESS_DENIED|ACCESS_DENIED|not assigned|forbidden/i.test(msg)) return 403;
  if (/UBOQ_PROJECT_NOT_FOUND|not found/i.test(msg)) return 404;
  return 500;
}
import {
  VariationOrder,
  VariationOrderItem,
  SubcontractPackage,
  ConsolidatedBOQItem,
  MaterialRequest,
  AwardedBOQItem,
  ScheduleWBS,
  ProjectSchedule,
  ScheduleActivity,
  ScheduleBOQMapping,
  CommitmentLedger
} from '@prisma/client';

import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';
import { normalizeBackendUom } from '../lib/uboq/backendResourceGuard';
import { uploadFileToS3 } from '../services/s3.service';
import path from 'node:path';

const router = Router();

async function recalculateVariationOrderTotals(voId: string) {
  try {
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true, project: true }
    });
    if (!vo) return;

    let totalAdditional = 0;
    let totalDeductive = 0;

    vo.items.forEach((item: VariationOrderItem) => {
      totalAdditional += item.additionalAmount;
      totalDeductive += item.deductiveAmount;
    });

    const netAmount = totalAdditional - totalDeductive;

    const approvedVosWhere: any = {
      projectId: vo.projectId,
      currentStatus: 'APPROVED'
    };
    if (vo.variationCategory === 'SUBCONTRACTOR' && vo.subcontractPackageId) {
      approvedVosWhere.subcontractPackageId = vo.subcontractPackageId;
    } else {
      approvedVosWhere.variationCategory = { not: 'SUBCONTRACTOR' };
    }

    const approvedVos = await prisma.variationOrder.findMany({
      where: approvedVosWhere
    });

    let prevAdditive = 0;
    let prevDeductive = 0;
    approvedVos.forEach((v) => {
      prevAdditive += v.additionalAmount;
      prevDeductive += v.deductiveAmount;
    });

    const revisedContractAmount = vo.originalContractAmount + prevAdditive - prevDeductive + netAmount;
    const percentageImpact = vo.originalContractAmount > 0 ? (netAmount / vo.originalContractAmount) * 100 : 0;

    await prisma.variationOrder.update({
      where: { id: voId },
      data: {
        additionalAmount: totalAdditional,
        deductiveAmount: totalDeductive,
        netVariationAmount: netAmount,
        totalPreviouslyApprovedAdditive: prevAdditive,
        totalPreviouslyApprovedDeductive: prevDeductive,
        currentRevisedContractAmount: revisedContractAmount,
        percentageImpact
      }
    });
  } catch (error: any) {
    console.error('Failed to recalculate VO totals:', error.message);
    throw new Error('Failed to recalculate VO totals: ' + error.message);
  }
}

async function applyVariationOrderToSubcontractPackage(voId: string) {
  try {
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId }
    });
    if (!vo || !vo.subcontractPackageId) return;

    const pkg = await prisma.subcontractPackage.findUnique({
      where: { id: vo.subcontractPackageId }
    });
    if (!pkg) return;

    const newContractAmount = pkg.contractAmount + (vo.netVariationAmount || 0);

    await prisma.subcontractPackage.update({
      where: { id: vo.subcontractPackageId },
      data: {
        contractAmount: newContractAmount
      }
    });

    if (pkg.consolidatedBoqItemId && (vo.netVariationAmount || 0) !== 0) {
      await prisma.commitmentLedger.create({
        data: {
          projectId: vo.projectId,
          consolidatedBoqItemId: pkg.consolidatedBoqItemId,
          commitmentType: 'SUBCONTRACT',
          approvedAmount: vo.netVariationAmount || 0,
          remainingCommitment: vo.netVariationAmount || 0,
          status: 'ACTIVE'
        }
      });

      await prisma.consolidatedBOQItem.update({
        where: { id: pkg.consolidatedBoqItemId },
        data: {
          committedCost: { increment: vo.netVariationAmount || 0 }
        }
      });
    }
  } catch (error: any) {
    console.error('Failed to apply VO to Subcontract Package:', error.message);
    throw new Error('Failed to apply VO to Subcontract Package: ' + error.message);
  }
}

async function applyVariationOrderToConsolidatedBOQ(voId: string) {
  try {
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true, project: true }
    });
    if (!vo) return;

    // Section 62.18 Financial Integrity Guard:
    // On UBOQ-governed projects, ConsolidatedBOQItem rows hold phase-level work-activity scopes
    // while physical materials live in UboqCanonicalResourceAccount + versioned PRRs.
    // NEVER copy client-facing VO selling prices directly into ConsolidatedBOQItem as a fake materials budget!
    const hasGovernedResources =
      Boolean(vo.project?.uboqGovernanceEnabled) ||
      (await prisma.consolidatedBOQItem.count({
        where: { projectId: vo.projectId, isUboqResourceGoverned: true },
      })) > 0;
    if (hasGovernedResources) {
      return;
    }

    for (const item of vo.items) {
      if (item.itemClassification === 'ADDITIONAL_WORK' || item.itemClassification === 'NEW_ITEM') {
        const itemCount = await prisma.consolidatedBOQItem.count({ where: { projectId: vo.projectId } });
        const newItemCode = `VO-${String(itemCount + 1).padStart(3, '0')}`;

        await prisma.consolidatedBOQItem.create({
          data: {
            itemCode: newItemCode,
            category: item.workCategory || 'Variation Order',
            description: item.description,
            unit: item.unit,
            quantity: 0,
            unitCost: item.approvedUnitCost,
            totalCost: 0,
            voAdditiveQty: item.revisedQuantity,
            voDeductiveQty: 0,
            revisedQuantity: item.revisedQuantity,
            voAdditiveCost: item.additionalAmount,
            voDeductiveCost: 0,
            revisedTotalCost: item.additionalAmount,
            isVariationItem: true,
            sourceVoNumber: vo.voNumber,
            status: 'PENDING',
            projectId: vo.projectId
          }
        });
      } else {
        const matchingItem = await prisma.consolidatedBOQItem.findFirst({
          where: {
            projectId: vo.projectId,
            description: { contains: item.description.trim().substring(0, 30) }
          }
        });

        if (matchingItem) {
          const addQty = item.additionalAmount > 0 ? (item.revisedQuantity - item.originalQuantity) : 0;
          const dedQty = item.deductiveAmount > 0 ? (item.originalQuantity - item.revisedQuantity) : 0;

          const newAdditiveQty = matchingItem.voAdditiveQty + Math.max(0, addQty);
          const newDeductiveQty = matchingItem.voDeductiveQty + Math.max(0, dedQty);
          const revisedQty = matchingItem.quantity + newAdditiveQty - newDeductiveQty;
          const revisedCost = revisedQty * matchingItem.unitCost;

          await prisma.consolidatedBOQItem.update({
            where: { id: matchingItem.id },
            data: {
              voAdditiveQty: newAdditiveQty,
              voDeductiveQty: newDeductiveQty,
              revisedQuantity: revisedQty,
              voAdditiveCost: matchingItem.voAdditiveCost + Math.max(0, item.additionalAmount),
              voDeductiveCost: matchingItem.voDeductiveCost + Math.max(0, item.deductiveAmount),
              revisedTotalCost: revisedCost,
              sourceVoNumber: matchingItem.sourceVoNumber
                ? `${matchingItem.sourceVoNumber}, ${vo.voNumber}`
                : vo.voNumber
            }
          });
        } else {
          const itemCount = await prisma.consolidatedBOQItem.count({ where: { projectId: vo.projectId } });
          const newItemCode = `VO-${String(itemCount + 1).padStart(3, '0')}`;

          const addQty = Math.max(0, item.revisedQuantity - item.originalQuantity);
          const dedQty = Math.max(0, item.originalQuantity - item.revisedQuantity);

          await prisma.consolidatedBOQItem.create({
            data: {
              itemCode: newItemCode,
              category: item.workCategory || 'Variation Order',
              description: item.description,
              unit: item.unit,
              quantity: item.originalQuantity,
              unitCost: item.approvedUnitCost,
              totalCost: item.originalAmount,
              voAdditiveQty: addQty,
              voDeductiveQty: dedQty,
              revisedQuantity: item.revisedQuantity,
              voAdditiveCost: item.additionalAmount,
              voDeductiveCost: item.deductiveAmount,
              revisedTotalCost: item.netAmount,
              isVariationItem: true,
              sourceVoNumber: vo.voNumber,
              status: 'PENDING',
              projectId: vo.projectId
            }
          });
        }
      }
    }
  } catch (error: any) {
    console.error('Failed to apply VO to Consolidated BOQ:', error.message);
    throw new Error('Failed to apply VO to Consolidated BOQ: ' + error.message);
  }
}

async function applyVariationOrderToSchedule(voId: string) {
  try {
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true }
    });
    if (!vo) return;

    const schedule = await prisma.projectSchedule.findUnique({
      where: { projectId: vo.projectId }
    });
    if (!schedule) return;

    let voWbs = await prisma.scheduleWBS.findFirst({
      where: { scheduleId: schedule.id, name: 'Client Variation Orders' }
    });

    if (!voWbs) {
      const constPhase = await prisma.scheduleWBS.findFirst({
        where: { scheduleId: schedule.id, code: 'CONST' }
      });

      const wbsCount = await prisma.scheduleWBS.count({ where: { scheduleId: schedule.id, parentId: constPhase?.id || null } });
      voWbs = await prisma.scheduleWBS.create({
        data: {
          scheduleId: schedule.id,
          parentId: constPhase?.id || null,
          code: `VO-PHASE`,
          name: 'Client Variation Orders',
          level: constPhase ? constPhase.level + 1 : 1,
          orderIndex: wbsCount + 1
        }
      });
    }

    for (const item of vo.items) {
      if (item.itemClassification === 'ADDITIONAL_WORK' || item.itemClassification === 'NEW_ITEM') {
        const newActivity = await prisma.scheduleActivity.create({
          data: {
            scheduleId: schedule.id,
            wbsId: voWbs.id,
            activityCode: `VO-${item.voItemNumber}`,
            name: item.description.substring(0, 100),
            description: item.description,
            plannedQuantity: item.revisedQuantity,
            unit: item.unit,
            status: 'NOT_STARTED'
          }
        });

        const newAwardedBoqItem = await prisma.awardedBOQItem.findFirst({
          where: {
            itemCode: `VO-${item.voItemNumber}`,
          }
        });

        if (newAwardedBoqItem) {
          await prisma.scheduleBOQMapping.create({
            data: {
              activityId: newActivity.id,
              awardedBoqItemId: newAwardedBoqItem.id,
              mappedQuantity: item.revisedQuantity,
              mappedWeight: 0
            }
          });
        }
      } else {
        const matchingActivity = await prisma.scheduleActivity.findFirst({
          where: {
            scheduleId: schedule.id,
            name: { contains: item.description.trim().substring(0, 30) }
          }
        });

        if (matchingActivity) {
          const addQty = item.additionalAmount > 0 ? (item.revisedQuantity - item.originalQuantity) : 0;
          const dedQty = item.deductiveAmount > 0 ? (item.originalQuantity - item.revisedQuantity) : 0;
          const newPlannedQty = Math.max(0, matchingActivity.plannedQuantity + addQty - dedQty);

          await prisma.scheduleActivity.update({
            where: { id: matchingActivity.id },
            data: {
              plannedQuantity: newPlannedQty
            }
          });
        }
      }
    }
  } catch (error: any) {
    console.error('Failed to apply VO to Schedule:', error.message);
    throw new Error('Failed to apply VO to Schedule: ' + error.message);
  }
}

async function applyVariationOrderToAwardedBOQ(voId: string) {
  try {
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true, project: true }
    });
    if (!vo) return;

    for (const item of vo.items) {
      if (item.itemClassification === 'ADDITIONAL_WORK' || item.itemClassification === 'NEW_ITEM') {
        await prisma.awardedBOQItem.create({
          data: {
            itemCode: `VO-${item.voItemNumber}`,
            category: item.workCategory || 'Variation Order',
            description: `${item.description} (VO)`,
            unit: item.unit || 'lot',
            quantity: 0,
            directCost: 0,
            indirectCost: 0,
            combinedUnitCost: item.approvedUnitCost,
            totalCost: 0,
            revisedContractQuantity: item.revisedQuantity,
            revisedContractUnitPrice: item.approvedUnitCost,
            revisedContractAmount: item.additionalAmount,
            approvedClientVoQuantity: item.revisedQuantity,
            projectId: vo.projectId
          }
        });
      } else {
        const matchingItem = await prisma.awardedBOQItem.findFirst({
          where: {
            projectId: vo.projectId,
            description: { contains: item.description.trim().substring(0, 30) }
          }
        });

        if (matchingItem) {
          const addQty = item.additionalAmount > 0 ? (item.revisedQuantity - item.originalQuantity) : 0;
          const dedQty = item.deductiveAmount > 0 ? (item.originalQuantity - item.revisedQuantity) : 0;

          const netVoQty = addQty - dedQty;
          const newApprovedVoQty = matchingItem.approvedClientVoQuantity + netVoQty;

          const revisedQty = matchingItem.quantity + newApprovedVoQty;
          const revisedAmount = revisedQty * (matchingItem.combinedUnitCost > 0 ? matchingItem.combinedUnitCost : item.approvedUnitCost);

          await prisma.awardedBOQItem.update({
            where: { id: matchingItem.id },
            data: {
              approvedClientVoQuantity: newApprovedVoQty,
              revisedContractQuantity: revisedQty,
              revisedContractAmount: revisedAmount,
              revisedContractUnitPrice: matchingItem.combinedUnitCost > 0 ? matchingItem.combinedUnitCost : item.approvedUnitCost
            }
          });
        }
      }
    }
  } catch (error: any) {
    console.error('Failed to apply VO to Awarded BOQ:', error.message);
    throw new Error('Failed to apply VO to Awarded BOQ: ' + error.message);
  }
}

router.post('/getAllVariationOrders', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const scope = await resolveAuthorizedProjectScopeForRead(actor, req.body?.projectId ?? req.body?.activeProjectId);
    const vos = await prisma.variationOrder.findMany({
      where: scope,
      include: {
        items: true,
        project: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: vos });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/getAllClientVariationOrders', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const { activeProjectId, activeCompanyId } = req.body ?? {};
    const projectIds = await resolveAuthorizedVoProjectIds(actor, activeProjectId, activeCompanyId);
    const groups = await Promise.all(
      projectIds.map((pid) =>
        backendRlsStorage.run(
          { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid, inInteractiveTx: false },
          async () =>
            await prisma.variationOrder.findMany({
              where: {
                projectId: pid,
                OR: [
                  { variationCategory: null },
                  { variationCategory: '' },
                  { variationCategory: 'MAIN_CONTRACT' },
                  { variationCategory: 'CLIENT' },
                ],
              },
              include: {
                items: true,
                project: true,
              },
              orderBy: { createdAt: 'desc' },
            })
        )
      )
    );
    const vos = groups
      .flat()
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, data: vos });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/getAllSubcontractorVariationOrders', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const { projectId, activeProjectId, activeCompanyId } = req.body ?? {};
    const projectIds = await resolveAuthorizedVoProjectIds(actor, projectId || activeProjectId, activeCompanyId);
    const groups = await Promise.all(
      projectIds.map((pid) =>
        backendRlsStorage.run(
          { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: pid, inInteractiveTx: false },
          async () =>
            await prisma.variationOrder.findMany({
              where: {
                variationCategory: 'SUBCONTRACTOR',
                projectId: pid,
              },
              include: {
                items: true,
                project: true,
              },
              orderBy: { createdAt: 'desc' },
            })
        )
      )
    );
    const vos = groups
      .flat()
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, data: vos });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/getVariationOrders', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const { projectId } = req.body ?? {};
    const scope = await resolveAuthorizedProjectScopeForRead(actor, projectId);
    const vos = await prisma.variationOrder.findMany({
      where: scope,
      include: {
        items: true,
        documents: true,
        approvals: true,
        aiValidations: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: vos });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/getVariationOrderById', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const { id } = req.body ?? {};
    await assertVoProjectAccessForActor(actor, id);
    const vo = await prisma.variationOrder.findUnique({
      where: { id },
      include: {
        items: true,
        documents: true,
        approvals: true,
        aiValidations: true,
        project: true
      }
    });
    res.json({ success: true, data: vo });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/getProjectAwardedBOQItems', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req);
    const { projectId } = req.body ?? {};
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ success: false, error: 'VO_PROJECT_REQUIRED' });
    }
    await assertBackendProjectAccess(prisma, actor.userId, actor.role, projectId);
    const items = await prisma.awardedBOQItem.findMany({
      where: { projectId },
      orderBy: { itemCode: 'asc' }
    });
    res.json({ success: true, data: items });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/createVariationOrder', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_CREATE_FORBIDDEN' });
    }
    const rawData = (req.body?.data ?? {}) as Record<string, unknown>;
    const projectId = typeof rawData.projectId === 'string' ? rawData.projectId.trim() : '';
    if (!projectId) {
      return res.status(400).json({ success: false, error: 'VO_PROJECT_REQUIRED' });
    }
    await assertBackendProjectAccess(prisma, actor.userId, actor.role, projectId);

    const safeHeader = pickVoHeaderCreateInput(rawData);
    const subcontractPackageId =
      safeHeader.variationCategory === 'SUBCONTRACTOR' &&
      typeof rawData.subcontractPackageId === 'string' &&
      rawData.subcontractPackageId.trim()
        ? rawData.subcontractPackageId.trim()
        : null;

    if (subcontractPackageId) {
      const pkg = await prisma.subcontractPackage.findUnique({ where: { id: subcontractPackageId } });
      if (!pkg) return res.status(404).json({ success: false, error: 'VO_SUBCONTRACT_PACKAGE_NOT_FOUND' });
      if (pkg.projectId !== projectId) {
        return res.status(403).json({ success: false, error: 'VO_CROSS_PROJECT_SUBCONTRACT_PACKAGE' });
      }
      const existingActiveVO = await prisma.variationOrder.findFirst({
        where: {
          projectId,
          subcontractPackageId,
          currentStatus: { notIn: ['APPROVED', 'REJECTED'] }
        }
      });
      if (existingActiveVO) {
        return res.status(409).json({
          success: false,
          error: `Package already has an active variation order (${existingActiveVO.voNumber}) that is currently ${existingActiveVO.currentStatus}. Please finalize it before creating a new one.`
        });
      }
    }

    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return res.status(404).json({ success: false, error: 'Project not found' });

    const count = await prisma.variationOrder.count({
      where: { projectId, createdAt: { gte: new Date(new Date().getFullYear(), 0, 1) } }
    });

    let originalContractAmount = project.contractAmount || 0;
    if (subcontractPackageId) {
      const pkg = await prisma.subcontractPackage.findUnique({ where: { id: subcontractPackageId } });
      if (pkg && pkg.projectId === projectId) originalContractAmount = pkg.contractAmount;
    }

    const year = new Date().getFullYear();
    const sequence = String(count + 1).padStart(4, '0');
    let prefix = 'VO';

    switch (safeHeader.variationType) {
      case 'Change Order': prefix = 'CO'; break;
      case 'Extra Work Order': prefix = 'EWO'; break;
      case 'Deductive Variation': prefix = 'DVO'; break;
      case 'Emergency Variation': prefix = 'EVO'; break;
      case 'Internal Cost Variation': prefix = 'ICV'; break;
    }

    const voNumber = `${prefix}-${project.contractNumber || 'PROJ'}-${year}-${sequence}`;

    const newVo = await prisma.variationOrder.create({
      data: {
        ...safeHeader,
        projectId,
        subcontractPackageId,
        requestedById: actor.userId,
        currentStatus: 'DRAFT',
        voNumber,
        originalContractAmount,
        currentRevisedContractAmount: originalContractAmount,
        additionalAmount: 0,
        deductiveAmount: 0,
        netVariationAmount: 0,
        percentageImpact: 0,
      }
    });
    res.json({ success: true, data: newVo });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/addVariationOrderItem', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_EDIT_FORBIDDEN' });
    }
    const { voId, data } = req.body ?? {};
    const vo = await assertEditableVoForActor(actor, voId);
    const safeItem = pickVoItemCreateInput((data ?? {}) as Record<string, unknown>);
    if (safeItem.originalBoqItemId) {
      const [awardedRef, consRef] = await Promise.all([
        prisma.awardedBOQItem.findFirst({ where: { id: safeItem.originalBoqItemId, projectId: vo.projectId }, select: { id: true } }),
        prisma.consolidatedBOQItem.findFirst({ where: { id: safeItem.originalBoqItemId, projectId: vo.projectId }, select: { id: true } }),
      ]);
      if (!awardedRef && !consRef) {
        return res.status(403).json({ success: false, error: 'VO_CROSS_PROJECT_BOQ_ITEM' });
      }
    }
    const item = await prisma.variationOrderItem.create({
      data: {
        ...safeItem,
        variationOrderId: voId
      }
    });
    await recalculateVariationOrderTotals(voId);
    res.json({ success: true, data: item });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/deleteVariationOrderItem', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_EDIT_FORBIDDEN' });
    }
    const { itemId, voId } = req.body ?? {};
    await assertEditableVoForActor(actor, voId);
    const existing = await prisma.variationOrderItem.findFirst({ where: { id: itemId, variationOrderId: voId }, select: { id: true } });
    if (!existing) return res.status(404).json({ success: false, error: 'VO_ITEM_NOT_FOUND' });
    await prisma.variationOrderItem.delete({
      where: { id: itemId }
    });
    await recalculateVariationOrderTotals(voId);
    res.json({ success: true });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/recalculateVariationOrderTotals', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    const { voId } = req.body ?? {};
    await assertEditableVoForActor(actor, voId);
    await recalculateVariationOrderTotals(voId);
    res.json({ success: true });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/submitVariationOrder', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_SUBMIT_FORBIDDEN' });
    }
    const { id } = req.body ?? {};
    const current = await assertEditableVoForActor(actor, id);
    const claimed = await prisma.variationOrder.updateMany({
      where: { id, currentStatus: current.currentStatus },
      data: { currentStatus: 'SUBMITTED' }
    });
    if (claimed.count !== 1) {
      return res.status(409).json({ success: false, error: 'VO_CONCURRENT_STATE_CONFLICT' });
    }
    const updated = await prisma.variationOrder.findUnique({ where: { id } });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/approveVariationOrderStage', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    const { voId, stage, action, remarks } = req.body ?? {};
    const current = await assertVoProjectAccessForActor(actor, voId);
    const stageKey = String(stage || '');
    const actionKey = String(action || '');
    const expectedStatus = VO_STAGE_EXPECTED_STATUS[stageKey];
    if (!expectedStatus) {
      return res.status(400).json({ success: false, error: 'VO_INVALID_STAGE' });
    }
    if (!['APPROVED', 'REJECTED', 'RETURNED'].includes(actionKey)) {
      return res.status(400).json({ success: false, error: 'VO_INVALID_ACTION' });
    }
    const allowedStageRoles = VO_STAGE_ALLOWED_ROLES[stageKey];
    if (!allowedStageRoles || !allowedStageRoles.has(actor.role)) {
      return res.status(403).json({
        success: false,
        error: stageKey === 'PD_APPROVAL' ? 'VO_FINAL_APPROVAL_FORBIDDEN' : 'VO_STAGE_ROLE_FORBIDDEN',
      });
    }
    if (
      stageKey === 'PD_APPROVAL' &&
      actionKey === 'APPROVED' &&
      current.requestedById &&
      current.requestedById === actor.userId &&
      !VO_SOD_OVERRIDE_ROLES.has(actor.role)
    ) {
      return res.status(403).json({
        success: false,
        error: 'VO_SELF_APPROVAL_FORBIDDEN: Final approver must be distinct from requester',
      });
    }
    if (current.currentStatus !== expectedStatus) {
      return res.status(409).json({
        success: false,
        error: `VO_STAGE_OUT_OF_SEQUENCE: ${stageKey} requires status ${expectedStatus}, found ${current.currentStatus}`,
      });
    }

    let nextStatus = 'PENDING';
    if (stageKey === 'TECHNICAL_REVIEW' && actionKey === 'APPROVED') nextStatus = 'FOR_COSTING';
    if (stageKey === 'COST_REVIEW' && actionKey === 'APPROVED') nextStatus = 'FOR_PM_REVIEW';
    if (stageKey === 'PM_REVIEW' && actionKey === 'APPROVED') nextStatus = 'FOR_FINANCE_REVIEW';
    if (stageKey === 'FINANCE_REVIEW' && actionKey === 'APPROVED') nextStatus = 'FOR_PD_APPROVAL';
    if (stageKey === 'PD_APPROVAL' && actionKey === 'APPROVED') nextStatus = 'APPROVED';
    if (actionKey === 'REJECTED') nextStatus = 'REJECTED';
    if (actionKey === 'RETURNED') nextStatus = 'FOR_REVISION';

    const updateData: any = { currentStatus: nextStatus };
    if (nextStatus === 'APPROVED') {
      updateData.approvedForImplementation = true;
      updateData.approvedForProcurement = true;
      updateData.approvedForSubcontracting = true;
      updateData.approvedForJobOrder = true;
      updateData.approvedForBilling = true;
    }

    // Atomic compare-and-swap claim prevents concurrent double-approval races.
    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.variationOrder.updateMany({
        where: { id: voId, currentStatus: expectedStatus },
        data: updateData,
      });
      if (claimed.count !== 1) {
        throw new VoAccessError('VO_CONCURRENT_STAGE_CONFLICT: Variation order stage was already processed', 409);
      }
      await tx.variationOrderApproval.create({
        data: {
          variationOrderId: voId,
          stage: stageKey,
          action: actionKey,
          actionById: actor.userId,
          remarks: typeof remarks === 'string' ? remarks.slice(0, 1000) : null,
        }
      });
      return tx.variationOrder.findUnique({ where: { id: voId } });
    });

    if (nextStatus === 'APPROVED') {
      await recalculateVariationOrderTotals(voId);
      const vo = await prisma.variationOrder.findUnique({ where: { id: voId } });
      if (vo?.variationCategory === 'SUBCONTRACTOR') {
        await applyVariationOrderToSubcontractPackage(voId);
        await applyVariationOrderToConsolidatedBOQ(voId);
      } else {
        await applyVariationOrderToConsolidatedBOQ(voId);
        await applyVariationOrderToAwardedBOQ(voId);
        await applyVariationOrderToSchedule(voId);
      }
    }
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/createMRFFromVO', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_MRF_CREATE_FORBIDDEN' });
    }
    const { voId, itemIds, resourceSelections } = req.body ?? {};
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true, project: true }
    });
    if (!vo) return res.status(404).json({ success: false, error: 'VO not found' });

    await assertBackendProjectAccess(prisma, actor.userId, actor.role, vo.projectId);
    if (!vo.approvedForProcurement) {
      return res.status(400).json({ success: false, error: 'VO is not approved for procurement' });
    }

    const selectedVoItems = vo.items.filter((i: any) => Array.isArray(itemIds) && itemIds.includes(i.id));
    if (selectedVoItems.length === 0) {
      return res.status(400).json({ success: false, error: 'No Variation Order items selected' });
    }

    const createLines: any[] = [];
    if (vo.project?.uboqGovernanceEnabled) {
      if (!Array.isArray(resourceSelections) || resourceSelections.length === 0) {
        return res.status(409).json({
          success: false,
          code: 'UBOQ_VO_REQUIRES_APPROVED_PRR',
          error: 'UBOQ-governed Variation Order MRF origination requires resourceSelections bound to an active APPROVED PRR (cannot request raw work-item quantities).'
        });
      }
      for (const sel of resourceSelections) {
        const acct = await prisma.uboqCanonicalResourceAccount.findUnique({
          where: { id: sel.canonicalResourceId },
          include: { activeApprovedPr: true }
        });
        if (!acct || acct.projectId !== vo.projectId) {
          return res.status(400).json({ success: false, code: 'UBOQ_INVALID_VO_RESOURCE', error: 'Invalid canonicalResourceId for project' });
        }
        const prrId = sel.uboqResourceRequirementId || acct.activeApprovedPrId;
        if (!prrId || !acct.activeApprovedPr || acct.activeApprovedPrId !== prrId || acct.activeApprovedPr.status !== 'APPROVED') {
          return res.status(409).json({
            success: false,
            code: 'UBOQ_INACTIVE_PRR_FOR_NEW_COMMITMENT',
            error: `VO MRF origination requires active APPROVED PRR on resource ${acct.resourceCode}`
          });
        }
        const normUom = normalizeBackendUom(sel.resourceUnit || acct.resourceUomNormalized);
        if (normUom !== acct.resourceUomNormalized) {
          return res.status(400).json({ success: false, code: 'UBOQ_UOM_MISMATCH', error: `Resource unit mismatch on ${acct.resourceCode}` });
        }
        const reqQty = Number(sel.quantity);
        if (!(reqQty > 0) || reqQty > Number(acct.remainingProcurementQty) + 0.0001) {
          return res.status(409).json({
            success: false,
            code: 'UBOQ_CEILING_EXCEEDED',
            error: `Requested VO resource qty (${reqQty}) exceeds remainingProcurementQty (${acct.remainingProcurementQty})`
          });
        }
        createLines.push({
          consolidatedBoqItemId: acct.consolidatedBoqItemId,
          canonicalResourceId: acct.id,
          uboqResourceRequirementId: prrId,
          resourceUnit: acct.resourceUomNormalized,
          quantity: reqQty
        });
      }
    } else {
      for (const item of selectedVoItems) {
        let consId = item.originalBoqItemId || '';
        if (consId) {
          const directCons = await prisma.consolidatedBOQItem.findFirst({
            where: { id: consId, projectId: vo.projectId },
            select: { id: true }
          });
          if (!directCons) {
            const mapping = await prisma.bOQMapping.findFirst({
              where: { awardedBoqItemId: consId, awardedBoqItem: { projectId: vo.projectId } },
              select: { consolidatedBoqItemId: true }
            });
            consId = mapping ? mapping.consolidatedBoqItemId : '';
          }
        }
        createLines.push({
          quantity: item.revisedQuantity,
          consolidatedBoqItemId: consId
        });
      }
    }

    const count = await prisma.materialRequest.count();
    const mrNumber = `MRF-${vo.project.contractNumber || 'PROJ'}-${String(count + 1).padStart(4, '0')}`;

    const mr = await prisma.materialRequest.create({
      data: {
        mrNumber,
        projectId: vo.projectId,
        requesterId: actor.userId,
        status: 'DRAFT',
        purpose: `Materials for Variation Order: ${vo.voNumber}`,
        remarks: 'Auto-generated from Approved Variation Order',
        items: { create: createLines }
      },
      include: { items: true }
    });
    res.json({ success: true, data: mr });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/createSubcontractFromVO', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_SUBCONTRACT_CREATE_FORBIDDEN' });
    }
    const { voId, itemIds } = req.body ?? {};
    const vo = await prisma.variationOrder.findUnique({
      where: { id: voId },
      include: { items: true, project: true }
    });
    if (!vo) return res.status(404).json({ success: false, error: 'VO not found' });
    await assertBackendProjectAccess(prisma, actor.userId, actor.role, vo.projectId);
    if (!vo.approvedForSubcontracting) {
      return res.status(400).json({ success: false, error: 'VO is not approved for subcontracting' });
    }

    const pkg = await prisma.subcontractPackage.create({
      data: {
        packageNumber: `VO-${vo.voNumber}`,
        projectId: vo.projectId,
        contractAmount: vo.items.filter((i: any) => Array.isArray(itemIds) && itemIds.includes(i.id)).reduce((acc: number, i: any) => acc + i.subcontractCost, 0),
        status: 'DRAFT',
        scopeOfWork: 'Auto-generated from Variation Order'
      } as any
    });
    res.json({ success: true, data: pkg });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/deleteVariationOrder', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_DELETE_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_DELETE_FORBIDDEN' });
    }
    const { id } = req.body ?? {};
    const vo = await prisma.variationOrder.findUnique({
      where: { id },
      include: { items: true, project: { select: { id: true, uboqGovernanceEnabled: true } } }
    });
    if (!vo) return res.status(404).json({ success: false, error: 'Variation Order not found' });

    await assertBackendProjectAccess(prisma, actor.userId, actor.role, vo.projectId);
    // Preserve immutable approval history: APPROVED variation orders cannot be destructively deleted.
    if (vo.currentStatus === 'APPROVED') {
      return res.status(409).json({
        success: false,
        code: 'VO_APPROVED_DELETE_BLOCKED',
        error: 'Approved Variation Orders cannot be destructively deleted; issue a deductive Variation Order instead.'
      });
    }

    await prisma.variationOrderItem.deleteMany({ where: { variationOrderId: id } });
    try { await prisma.variationOrderApproval.deleteMany({ where: { variationOrderId: id } }); } catch (e) {}
    try { await prisma.variationOrderDocument.deleteMany({ where: { variationOrderId: id } }); } catch (e) {}
    try { await (prisma as any).aIValidationResult?.deleteMany({ where: { variationOrderId: id } }); } catch (e) {}

    await prisma.variationOrder.delete({
      where: { id }
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

router.post('/updateVariationOrderDetails', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_UPDATE_FORBIDDEN' });
    }
    const { id, data } = req.body ?? {};
    await assertEditableVoForActor(actor, id);
    const safeUpdate = pickVoHeaderUpdateInput((data ?? {}) as Record<string, unknown>);
    if (Object.keys(safeUpdate).length === 0) {
      return res.status(400).json({ success: false, error: 'VO_NO_EDITABLE_FIELDS' });
    }
    const updated = await prisma.variationOrder.update({
      where: { id },
      data: safeUpdate
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

const VO_DOC_EXT_BY_MIME: Record<string, ReadonlySet<string>> = {
  'application/pdf': new Set(['.pdf']),
  'image/png': new Set(['.png']),
  'image/jpeg': new Set(['.jpg', '.jpeg']),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': new Set(['.xlsx']),
};
const DANGEROUS_ZIP_ENTRY_RE = /(^|\/)\.\.(\/|$)|^\/|vbaProject\.bin|\.(exe|dll|sh|bat|cmd|ps1|jar|apk|zip|xlsm|js|vbs|html|htm|svg)$/i;

function inspectSafeOoxmlXlsxZip(buf: Buffer): { ok: boolean; reason?: string } {
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    return { ok: false, reason: 'INVALID_ZIP_HEADER' };
  }
  // Locate End-of-Central-Directory (EOCD) signature 0x06054b50 from tail
  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return { ok: false, reason: 'MISSING_ZIP_EOCD' };
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0 || totalEntries > 500 || cdOffset + cdSize > buf.length) {
    return { ok: false, reason: 'UNSAFE_ZIP_DIRECTORY' };
  }
  let pos = cdOffset;
  let totalUncompressed = 0;
  let hasContentTypes = false;
  let hasXlDir = false;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      return { ok: false, reason: 'CORRUPT_ZIP_CENTRAL_DIR' };
    }
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    if (pos + 46 + nameLen > buf.length) return { ok: false, reason: 'TRUNCATED_ZIP_ENTRY' };
    const entryName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    if (DANGEROUS_ZIP_ENTRY_RE.test(entryName)) {
      return { ok: false, reason: 'DISALLOWED_ZIP_ENTRY' };
    }
    if (compSize > 0 && uncompSize / compSize > 100) {
      return { ok: false, reason: 'ZIP_BOMB_RATIO_EXCEEDED' };
    }
    totalUncompressed += uncompSize;
    if (totalUncompressed > 25 * 1024 * 1024) {
      return { ok: false, reason: 'ZIP_UNCOMPRESSED_LIMIT_EXCEEDED' };
    }
    if (entryName === '[Content_Types].xml') hasContentTypes = true;
    if (entryName.startsWith('xl/')) hasXlDir = true;
    pos += 46 + nameLen + extraLen + commentLen;
  }
  if (!hasContentTypes || !hasXlDir) {
    return { ok: false, reason: 'NOT_A_VALID_OOXML_WORKBOOK' };
  }
  return { ok: true };
}

function hasValidVoDocMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === 'application/pdf') return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mimeType === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mimeType === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    return inspectSafeOoxmlXlsxZip(buf).ok;
  }
  return false;
}

router.post('/uploadVariationOrderDocument', async (req, res) => {
  try {
    const actor = requireVerifiedVoActor(req, { requireWrite: true });
    if (!VO_MUTATION_ROLES.has(actor.role)) {
      return res.status(403).json({ success: false, error: 'VO_DOCUMENT_UPLOAD_FORBIDDEN' });
    }
    const { voId, projectId, fileName, mimeType, contentBase64, documentCategory, remarks } = req.body ?? {};
    const vo = await assertVoProjectAccessForActor(actor, voId);
    if (projectId && projectId !== vo.projectId) {
      return res.status(403).json({ success: false, error: 'VO_DOCUMENT_PROJECT_MISMATCH' });
    }
    if (['REJECTED', 'CANCELLED'].includes(String(vo.currentStatus || '').toUpperCase())) {
      return res.status(409).json({ success: false, error: 'VO_DOCUMENT_STATUS_BLOCKED: Cannot attach documents to rejected or cancelled variation orders.' });
    }
    const cleanMime = String(mimeType || '').trim().toLowerCase();
    const allowedExts = VO_DOC_EXT_BY_MIME[cleanMime];
    if (!allowedExts) {
      return res.status(400).json({ success: false, error: 'VO_DOCUMENT_UNSUPPORTED_TYPE: Only PDF, PNG, JPEG, or XLSX supporting documents are permitted.' });
    }
    const rawBaseName = path.basename(String(fileName || '')).replace(/\.\.+/g, '.').replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(rawBaseName).toLowerCase();
    if (!rawBaseName || !allowedExts.has(ext)) {
      return res.status(400).json({ success: false, error: 'VO_DOCUMENT_EXTENSION_MISMATCH: File extension must match declared MIME type.' });
    }
    if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
      return res.status(400).json({ success: false, error: 'VO_DOCUMENT_CONTENT_REQUIRED' });
    }
    const rawBase64 = contentBase64.includes(',') ? contentBase64.split(',').pop()! : contentBase64;
    // Reject oversized payloads BEFORE decoding into a Buffer
    if (rawBase64.length > Math.ceil((5 * 1024 * 1024 * 4) / 3) + 256) {
      return res.status(413).json({ success: false, error: 'VO_DOCUMENT_INVALID_SIZE: File exceeds 5 MB maximum limit.' });
    }
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: 'VO_DOCUMENT_INVALID_SIZE: File must be between 1 byte and 5 MB.' });
    }
    if (!hasValidVoDocMagicBytes(buffer, cleanMime)) {
      return res.status(422).json({ success: false, error: 'VO_DOCUMENT_MAGIC_BYTE_MISMATCH: File contents failed magic-byte or OOXML security verification.' });
    }
    const stem = rawBaseName.slice(0, rawBaseName.length - ext.length).slice(0, Math.max(1, 120 - ext.length));
    const safeName = `${stem}${ext}`;
    const storageKey = `vo-documents/${vo.projectId}/${vo.id}/${Date.now()}-${safeName}`;
    await uploadFileToS3(buffer, storageKey, cleanMime);

    const doc = await prisma.variationOrderDocument.create({
      data: {
        variationOrderId: vo.id,
        fileName: safeName,
        fileType: cleanMime,
        fileUrl: storageKey,
        documentCategory: typeof documentCategory === 'string' && documentCategory.trim() ? documentCategory.trim().slice(0, 80) : 'SIGNED_VO_INSTRUCTION',
        remarks: typeof remarks === 'string' && remarks.trim() ? remarks.trim().slice(0, 500) : null,
        uploadedById: actor.userId,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        userRole: actor.role,
        moduleName: 'VARIATION_ORDERS',
        transactionId: vo.id,
        actionType: 'VO_DOCUMENT_UPLOADED',
        newValue: JSON.stringify({ documentId: doc.id, fileName: doc.fileName, fileType: doc.fileType, category: doc.documentCategory }),
      },
    }).catch(() => {});

    res.json({ success: true, data: doc });
  } catch (error: any) {
    res.status(voErrorStatus(error)).json({ success: false, error: error.message });
  }
});

export default router;
