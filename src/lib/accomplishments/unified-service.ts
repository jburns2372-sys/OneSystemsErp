import 'server-only';
import { prisma } from '@/lib/prisma';
import {
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import type { AuthoritativeProjectScope } from '@/lib/project-scope';
import type {
  AttentionAlertItem,
  MeasurementMethod,
  PortfolioAccomplishmentRow,
  RoleAccomplishmentCapabilities,
  UnifiedAccomplishmentRow,
  UnifiedAccomplishmentsWorkspaceData,
  UnifiedBillingRow,
  UnifiedBoqProgressRow,
  UnifiedProjectAccomplishmentSnapshot,
} from './unified-types';

const INELIGIBLE_PAYMENT_STATUSES = new Set([
  'REVERSED',
  'VOID',
  'VOIDED',
  'CANCELLED',
  'BOUNCED',
  'REJECTED',
  'DRAFT',
  'FOR_VERIFICATION',
]);

const ACTIVE_BILLING_STATUSES = new Set([
  'APPROVED',
  'APPROVED_FOR_PAYMENT',
  'PARTIALLY_PAID',
  'PAID',
]);

const NON_CANCELLED_BILLING_EXCLUDES = new Set(['REJECTED', 'CANCELLED', 'VOID']);

const READ_ONLY_LEVELS = new Set(['VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST']);

const APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
]);

const ENDORSER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
]);

const INSPECTOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'QA_QC_ENGINEER',
  'QA_QC',
  'INSPECTOR',
  'SITE_ENGINEER',
  'PROJECT_ENGINEER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
]);

const CREATOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'PROJECT_ENGINEER',
  'SITE_ENGINEER',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
]);

const BILLING_PREP_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'SITE_ADMIN',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'BILLING_ENGINEER',
]);

const BILLING_APPROVE_ROLES = new Set([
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

const COLLECTION_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PROJECT_DIRECTOR',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
]);

const COSTING_EVM_ROLES = new Set([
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
  'ACCOUNTANT',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'COST_ENGINEER',
]);

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function inferMeasurementMethod(unit: string): MeasurementMethod {
  const u = String(unit || '').trim().toLowerCase();
  if (['ls', 'l.s.', 'l.s', 'lot', 'lump sum', 'lumpsum'].includes(u)) {
    return 'LUMP_SUM_PCT';
  }
  return 'UNIT_RATE';
}

function mapCanonicalStageLabel(status: string, allInspected: boolean, hasEndorsement: boolean): string {
  const s = String(status || 'DRAFT').toUpperCase();
  if (s === 'DRAFT') return 'Draft';
  if (s === 'SUBMITTED') return allInspected ? 'Inspected / Verified' : 'Submitted for Inspection';
  if (s === 'FOR_REVIEW') return hasEndorsement ? 'Endorsed — Awaiting Final Approval' : 'Inspected — PM Review';
  if (s === 'APPROVED') return 'Approved (Unbilled)';
  if (s === 'BILLED') return 'Billed';
  if (s === 'REJECTED') return 'Returned / Rejected';
  return s;
}

export async function resolveAccomplishmentCapabilities(
  actor: { userId: string; role: string },
  projectId: string | null
): Promise<RoleAccomplishmentCapabilities> {
  const roleUpper = String(actor.role || '').trim().toUpperCase();
  const isGlobal = isGlobalTenantAdminRole(actor.role);

  let isReadOnly = READ_ONLY_LEVELS.has(roleUpper);
  if (!isGlobal && !isReadOnly && projectId) {
    try {
      const assignment = await prisma.projectUserAssignment.findFirst({
        where: {
          userId: actor.userId,
          projectId,
          assignmentStatus: { in: ['active', 'ACTIVE'] },
        },
        select: { projectRole: true, accessLevel: true },
      });
      if (assignment) {
        const lvl = String(assignment.accessLevel || '').trim().toUpperCase();
        const pr = String(assignment.projectRole || '').trim().toUpperCase();
        if (READ_ONLY_LEVELS.has(lvl) || READ_ONLY_LEVELS.has(pr)) {
          isReadOnly = true;
        }
      }
    } catch {
      // ignore if outside project context
    }
  }

  let dbAccGrants: Array<{ moduleName: string; canCreate: boolean; canReview: boolean; canApprove: boolean }> = [];
  try {
    dbAccGrants = await prisma.rolePermission.findMany({
      where: {
        moduleName: { in: ['ACCOMPLISHMENTS', 'BILLING', 'PROGRESS_BILLING', 'FINANCE', 'INSPECTIONS', 'PROJECT_MANAGEMENT'] },
        role: { roleCode: actor.role, isActive: true },
      },
      select: { moduleName: true, canCreate: true, canReview: true, canApprove: true },
    });
  } catch {
    dbAccGrants = [];
  }

  const hasGrant = (mods: string[], field: 'canCreate' | 'canReview' | 'canApprove') =>
    dbAccGrants.some((g) => mods.includes(g.moduleName) && Boolean(g[field]));

  const canCreateAccomplishment =
    !isReadOnly &&
    (CREATOR_ROLES.has(roleUpper) || hasGrant(['ACCOMPLISHMENTS'], 'canCreate'));
  const canInspect =
    !isReadOnly &&
    (INSPECTOR_ROLES.has(roleUpper) || hasGrant(['ACCOMPLISHMENTS', 'INSPECTIONS'], 'canReview'));
  const canEndorse =
    !isReadOnly &&
    (ENDORSER_ROLES.has(roleUpper) || hasGrant(['ACCOMPLISHMENTS'], 'canReview'));
  const canApproveAccomplishment =
    !isReadOnly &&
    (APPROVER_ROLES.has(roleUpper) || hasGrant(['ACCOMPLISHMENTS'], 'canApprove'));
  const canGenerateBilling =
    !isReadOnly &&
    (BILLING_PREP_ROLES.has(roleUpper) || hasGrant(['BILLING', 'PROGRESS_BILLING', 'FINANCE'], 'canCreate'));
  const canApproveBilling =
    !isReadOnly &&
    (BILLING_APPROVE_ROLES.has(roleUpper) || hasGrant(['BILLING', 'PROGRESS_BILLING', 'FINANCE'], 'canApprove'));
  const canRecordCollection =
    !isReadOnly &&
    (COLLECTION_ROLES.has(roleUpper) || hasGrant(['FINANCE'], 'canCreate'));
  const canViewCostingAndEvm = COSTING_EVM_ROLES.has(roleUpper);
  const canViewContractRates = !['WAREHOUSEMAN', 'SITE_WAREHOUSEMAN', 'EQUIPMENT_OFFICER', 'PAYROLL_OFFICER'].includes(roleUpper);
  const canManageTemplates =
    !isReadOnly && (canCreateAccomplishment || canGenerateBilling || isGlobal);

  return {
    role: actor.role,
    isReadOnly,
    canCreateAccomplishment,
    canInspect,
    canEndorse,
    canApproveAccomplishment,
    canGenerateBilling,
    canApproveBilling,
    canRecordCollection,
    canViewContractRates,
    canViewCostingAndEvm,
    canManageTemplates,
  };
}

export async function loadProjectAccomplishmentSnapshot(
  actor: { userId: string; role: string; sessionVersion: number },
  projectId: string,
  capabilities: RoleAccomplishmentCapabilities
): Promise<UnifiedProjectAccomplishmentSnapshot | null> {
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

  return withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        contractNumber: true,
        location: true,
        status: true,
        projectCategory: true,
        contractAmount: true,
        retentionPercentage: true,
        withholdingTaxPercentage: true,
        vatRate: true,
        contractAmountVATInclusive: true,
        mobilizationAdvanceAmount: true,
        advanceRecoupmentMethod: true,
        startDate: true,
        endDate: true,
      },
    });
    if (!project) return null;

    const [
      boqRows,
      accomplishments,
      billings,
      variationOrders,
      schedules,
      targetBudgets,
      subcontracts,
      jobOrdersCount,
      openMrCount,
      approvedPoCount,
      deliveriesCount,
      issuancesCount,
      payrollAgg,
      equipmentAgg,
      expensesAgg,
      committedAgg,
      sourceDocs,
      legacyFiles,
    ] = await Promise.all([
      prisma.awardedBOQItem.findMany({
        where: { projectId },
        include: {
          scheduleAllocations: {
            include: { activity: { select: { name: true, activityCode: true } } },
            take: 1,
          },
        },
        orderBy: { itemCode: 'asc' },
      }),
      prisma.accomplishment.findMany({
        where: { projectId },
        include: {
          evidenceFiles: { select: { id: true } },
          items: {
            include: {
              boqItem: { select: { id: true, itemCode: true, unit: true, category: true } },
              inspections: { orderBy: { createdAt: 'desc' } },
            },
            orderBy: { id: 'asc' },
          },
        },
        orderBy: [{ accomplishmentDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.billing.findMany({
        where: { projectId },
        include: {
          deductions: true,
          payments: { orderBy: { paymentDate: 'desc' } },
          _count: { select: { items: true } },
        },
        orderBy: [{ billingDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.variationOrder.findMany({
        where: { projectId },
        select: {
          id: true,
          voNumber: true,
          currentStatus: true,
          netVariationAmount: true,
          approvedForBilling: true,
        },
      }),
      prisma.projectSchedule.findMany({
        where: { projectId },
        include: {
          activities: {
            select: {
              id: true,
              name: true,
              status: true,
              criticalPath: true,
              plannedWeight: true,
              actualProgressPercent: true,
              plannedStartDate: true,
              plannedFinishDate: true,
              baselineStartDate: true,
              baselineFinishDate: true,
              allocatedAmount: true,
            },
          },
        },
        orderBy: [{ baselineRevision: 'desc' }, { updatedAt: 'desc' }],
        take: 1,
      }),
      prisma.uboqContractorTargetBudget.findMany({
        where: { projectId },
        select: { targetDirectCostAmt: true, targetTotalCost: true, revisionNumber: true },
        orderBy: { revisionNumber: 'desc' },
      }),
      prisma.subcontractPackage.findMany({
        where: { projectId },
        include: {
          accomplishments: {
            select: { id: true, status: true, currentPercent: true },
          },
          billings: {
            select: { id: true, currentGross: true, status: true },
          },
        },
      }).catch(() => []),
      prisma.jobOrder.count({ where: { projectId } }).catch(() => 0),
      prisma.materialRequest.count({
        where: { projectId, status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'APPROVED'] } },
      }).catch(() => 0),
      prisma.purchaseOrder.count({
        where: {
          status: { in: ['APPROVED', 'ISSUED', 'PARTIAL_DELIVERY', 'COMPLETED'] },
          OR: [{ mr: { projectId } }, { canvassForm: { projectId } }],
        },
      }).catch(() => 0),
      prisma.delivery.count({
        where: { po: { OR: [{ mr: { projectId } }, { canvassForm: { projectId } }] } },
      }).catch(() => 0),
      prisma.materialIssuance.count({ where: { projectId } }).catch(() => 0),
      prisma.payroll.aggregate({
        where: {
          payrollPeriod: { status: { in: ['APPROVED', 'LOCKED', 'POSTED', 'PAID'] } },
          OR: [
            { projectId },
            { payrollPeriod: { projectId } },
            { projectId: null, payrollPeriod: { projectId: null }, worker: { projectId } },
          ],
        },
        _sum: { grossPay: true },
      }).catch(() => ({ _sum: { grossPay: 0 } })),
      prisma.equipmentMaintenance.aggregate({
        where: { equipment: { deployments: { some: { projectId } } } },
        _sum: { cost: true },
      }).catch(() => ({ _sum: { cost: 0 } })),
      prisma.expense.aggregate({
        where: {
          projectId,
          status: { in: ['APPROVED', 'PAID', 'POSTED'] },
          // Exclude auto-posted subcontract & payroll disbursement expenses so EVM AC never double-counts them
          category: { notIn: ['SUBCONTRACT_PAYMENT', 'PAYROLL', 'PAYROLL_DISBURSEMENT'] },
        },
        _sum: { amount: true },
      }).catch(() => ({ _sum: { amount: 0 } })),
      prisma.commitmentLedger.aggregate({
        where: { projectId, status: 'ACTIVE' },
        _sum: { approvedAmount: true },
      }).catch(() => ({ _sum: { approvedAmount: 0 } })),
      prisma.uboqSourceDocument.findMany({
        where: { projectId },
        select: { id: true, fileName: true, documentRole: true, isLockedImmutable: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }).catch(() => []),
      prisma.projectAccomplishmentFile.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Fetch audit history for accomplishments & billings in this project
    const txIds = [
      ...accomplishments.map((a) => a.id),
      ...billings.map((b) => b.id),
    ];
    const auditLogs = txIds.length
      ? await prisma.auditLog.findMany({
          where: { transactionId: { in: txIds } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }).catch(() => [])
      : [];

    const userIds = new Set<string>();
    for (const a of accomplishments) {
      if (a.preparedById) userIds.add(a.preparedById);
    }
    for (const l of auditLogs) {
      if (l.userId) userIds.add(l.userId);
    }
    const users = userIds.size
      ? await prisma.user.findMany({
          where: { id: { in: [...userIds] } },
          select: { id: true, name: true, email: true },
        }).catch(() => [])
      : [];
    const userLabelById = new Map(users.map((u) => [u.id, u.name || u.email || u.id]));

    // Calculate pending claim quantities per BOQ item (across DRAFT / SUBMITTED / FOR_REVIEW accomplishments)
    const pendingQtyByBoqId = new Map<string, number>();
    for (const acc of accomplishments) {
      if (!['DRAFT', 'SUBMITTED', 'FOR_REVIEW'].includes(String(acc.status).toUpperCase())) continue;
      for (const line of acc.items) {
        const curr = Number(line.currentQuantityClaimed || 0);
        pendingQtyByBoqId.set(line.boqItemId, (pendingQtyByBoqId.get(line.boqItemId) || 0) + curr);
      }
    }

    // Build BOQ rows & compute contract totals
    const origContractAmt = Number(project.contractAmount || 0);
    const approvedVos = variationOrders.filter((v) => String(v.currentStatus || '').toUpperCase() === 'APPROVED');
    const pendingVos = variationOrders.filter((v) =>
      ['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'PENDING'].includes(String(v.currentStatus || '').toUpperCase())
    );
    const netApprovedVoAmt = round2(approvedVos.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0));

    const boqRevisedSum = round2(
      boqRows.reduce((s, b) => s + Number(b.revisedContractAmount || b.totalCost || 0), 0)
    );
    const revisedContractAmount =
      boqRevisedSum > 0 ? boqRevisedSum : round2(origContractAmt + netApprovedVoAmt);

    const measurementMethods = new Set<MeasurementMethod>();
    let totalWeightedPhysicalProgressNum = 0;
    let totalWeightedPhysicalProgressDen = 0;

    const boqItems: UnifiedBoqProgressRow[] = boqRows.map((b) => {
      const method = inferMeasurementMethod(b.unit);
      measurementMethods.add(method);
      const origQty = Number(b.quantity || 0);
      const revQty = Number(b.revisedContractQuantity || b.quantity || 0);
      const voQty = Number(b.approvedClientVoQuantity || revQty - origQty);
      const prevApproved = Number(b.totalQuantityAccomplished || 0);
      const pendingQty = round2(pendingQtyByBoqId.get(b.id) || 0);
      const remainingEligible = Math.max(0, round2(revQty - prevApproved - pendingQty));
      const scopeBelowApprovedException = revQty > 0 && prevApproved > revQty + 0.0001;
      const revAmt = Number(b.revisedContractAmount || b.totalCost || 0);
      const unitRate = revQty > 0 && revAmt > 0 ? revAmt / revQty : Number(b.combinedUnitCost || 0);
      const pct = revQty > 0 ? Math.min(100, round2((prevApproved / revQty) * 100)) : 0;
      const amtToDate = Number(b.amountAccomplished || round2(prevApproved * unitRate));

      if (revAmt > 0) {
        totalWeightedPhysicalProgressDen += revAmt;
        totalWeightedPhysicalProgressNum += revAmt * (pct / 100);
      }

      const schedAlloc = b.scheduleAllocations?.[0]?.activity;
      return {
        id: b.id,
        itemCode: b.itemCode,
        category: b.category || 'General Works',
        description: b.description,
        unit: b.unit,
        measurementMethod: method,
        originalQuantity: origQty,
        approvedVoQuantity: voQty,
        revisedContractQuantity: revQty,
        previousApprovedQuantity: prevApproved,
        pendingClaimQuantity: pendingQty,
        remainingEligibleQuantity: remainingEligible,
        cumulativePercentage: pct,
        unitRate: capabilities.canViewContractRates ? round2(unitRate) : null,
        originalContractAmount: capabilities.canViewContractRates ? round2(Number(b.totalCost || 0)) : null,
        revisedContractAmount: capabilities.canViewContractRates ? round2(revAmt) : null,
        approvedAmountToDate: capabilities.canViewContractRates ? round2(amtToDate) : null,
        billedQuantity: Number(b.totalBilledQuantity || 0),
        scopeBelowApprovedException,
        scheduleActivityName: schedAlloc
          ? `${schedAlloc.activityCode ? schedAlloc.activityCode + ' — ' : ''}${schedAlloc.name}`
          : null,
      };
    });

    const contractMeasurementLabel =
      measurementMethods.size === 0
        ? 'Contract BOQ Pending'
        : measurementMethods.size === 1
        ? measurementMethods.has('LUMP_SUM_PCT')
          ? 'Lump Sum'
          : 'Unit Rate'
        : 'Mixed (Lump Sum & Unit Rate)';

    // Map accomplishments
    const mappedAccomplishments: UnifiedAccomplishmentRow[] = accomplishments.map((acc) => {
      const accLogs = auditLogs.filter((l) => l.transactionId === acc.id);
      const endorseLog = accLogs.find((l) => l.actionType === 'ACCOMPLISHMENT_ENDORSED');
      const approveLog = accLogs.find((l) => l.actionType === 'ACCOMPLISHMENT_APPROVED');

      let verifiedItemCount = 0;
      let claimedSum = 0;
      const lines = acc.items.map((it) => {
        const latestIns = it.inspections[0] || null;
        const verifiedIns = it.inspections.find(
          (ins) =>
            ['APPROVED', 'VERIFIED'].includes(String(ins.approvalStatus || '').toUpperCase()) &&
            Number(ins.actualQuantityVerified || 0) > 0 &&
            Boolean(ins.dateInspected) &&
            Boolean(String(ins.inspectorName || '').trim())
        );
        if (verifiedIns) verifiedItemCount++;

        const claimed = Number(it.currentQuantityClaimed || 0);
        const verified = verifiedIns ? Number(verifiedIns.actualQuantityVerified || 0) : latestIns ? Number(latestIns.actualQuantityVerified || 0) : null;
        const approved = it.approvedQuantity !== null && it.approvedQuantity !== undefined ? Number(it.approvedQuantity) : null;
        const rejectedOrDeferred =
          verified !== null ? Math.max(0, round2(claimed - verified)) : 0;
        const lineAmt = Number(it.currentAccomplishmentAmount || 0);
        claimedSum += lineAmt;

        return {
          id: it.id,
          boqItemId: it.boqItemId,
          itemCode: it.boqItem?.itemCode || it.boqItemId.slice(0, 8),
          description: it.descriptionOfWork || it.boqItem?.itemCode || 'Work Item',
          unit: it.boqItem?.unit || '',
          workCategory: it.workCategory || it.boqItem?.category || 'General',
          contractQuantity: Number(it.contractQuantity || 0),
          previousQuantity: Number(it.previousQuantity || 0),
          claimedQuantity: claimed,
          verifiedQuantity: verified,
          approvedQuantity: approved,
          rejectedOrDeferredQuantity: rejectedOrDeferred,
          unitCost: capabilities.canViewContractRates ? Number(it.unitCost || 0) : null,
          currentAmount: capabilities.canViewContractRates ? round2(lineAmt) : null,
          percentageAccomplished: Number(it.percentageAccomplished || 0),
          inspectionStatus: it.inspectionStatus,
          approvalStatus: it.approvalStatus,
          inspectorName: verifiedIns?.inspectorName || latestIns?.inspectorName || null,
          dateInspected: (verifiedIns?.dateInspected || latestIns?.dateInspected)?.toISOString() || null,
          inspectionFindings: verifiedIns?.inspectionFindings || latestIns?.inspectionFindings || null,
          remarks: it.remarks || latestIns?.remarks || null,
        };
      });

      const allItemsInspected = acc.items.length > 0 && verifiedItemCount === acc.items.length;

      return {
        id: acc.id,
        projectId: acc.projectId,
        billingPeriod: acc.billingPeriod,
        accomplishmentDate: acc.accomplishmentDate.toISOString(),
        status: acc.status,
        canonicalStageLabel: mapCanonicalStageLabel(acc.status, allItemsInspected, Boolean(endorseLog)),
        preparedById: acc.preparedById,
        preparedByName: acc.preparedById ? userLabelById.get(acc.preparedById) || acc.preparedById : null,
        remarks: acc.remarks,
        claimedAmount: capabilities.canViewContractRates ? round2(claimedSum || Number(acc.approvedAmount || 0)) : null,
        approvedAmount: capabilities.canViewContractRates && acc.approvedAmount !== null ? round2(Number(acc.approvedAmount)) : null,
        itemCount: acc.items.length,
        verifiedItemCount,
        allItemsInspected,
        evidenceCount: acc.evidenceFiles.length,
        endorsedById: endorseLog?.userId || null,
        endorsedByName: endorseLog?.userId ? userLabelById.get(endorseLog.userId) || endorseLog.userId : null,
        endorsedAt: endorseLog?.createdAt ? endorseLog.createdAt.toISOString() : null,
        approvedById: approveLog?.userId || null,
        approvedByName: approveLog?.userId ? userLabelById.get(approveLog.userId) || approveLog.userId : null,
        approvedAt: approveLog?.createdAt ? approveLog.createdAt.toISOString() : null,
        createdAt: acc.createdAt.toISOString(),
        updatedAt: acc.updatedAt.toISOString(),
        items: lines,
      };
    });

    // Map billings & reconcile collections
    let grossBilledAmount = 0;
    let totalNetDueAll = 0;
    let totalNetDueActive = 0;
    let totalCollected = 0;
    let retentionHeld = 0;
    let totalAdvanceRecovered = 0;

    const mappedBillings: UnifiedBillingRow[] = billings.map((b) => {
      const ded = b.deductions[0];
      const gross = Number(b.currentBillingAmount || 0);
      const retention = Number(ded?.retention || 0);
      const wht = Number(ded?.withholdingTax || 0);
      const vat = Number(ded?.vat || 0);
      const advRec = Number(ded?.mobilizationAdvanceRecoupment || 0);
      const ld = Number(ded?.liquidatedDamages || 0);
      const bc = Number(ded?.backCharges || 0);
      const otherDed = Number(ded?.otherDeductions || 0);
      const netDue = Number(ded?.netAmountDue ?? gross);

      const mappedPayments = b.payments.map((p) => {
        const st = String(p.paymentStatus || '').toUpperCase();
        const eligible = !INELIGIBLE_PAYMENT_STATUSES.has(st);
        return {
          id: p.id,
          paymentDate: p.paymentDate.toISOString(),
          amountPaid: round2(Number(p.amountPaid || 0)),
          paymentReferenceNumber: p.paymentReferenceNumber,
          orNumber: p.orNumber,
          paymentStatus: p.paymentStatus,
          eligibleRecognized: eligible,
          remarks: p.remarks,
        };
      });

      const paid = round2(
        mappedPayments.filter((p) => p.eligibleRecognized).reduce((s, p) => s + p.amountPaid, 0)
      );
      const balance = Math.max(0, round2(netDue - paid));

      const bStat = String(b.status || '').toUpperCase();
      if (!NON_CANCELLED_BILLING_EXCLUDES.has(bStat)) {
        grossBilledAmount += gross;
        totalNetDueAll += netDue;
        retentionHeld += retention;
        totalAdvanceRecovered += advRec;
      }
      if (ACTIVE_BILLING_STATUSES.has(bStat)) {
        totalNetDueActive += netDue;
        totalCollected += paid;
      }

      return {
        id: b.id,
        projectId: b.projectId,
        billingNumber: b.billingNumber,
        billingType: b.billingType,
        billingDate: b.billingDate.toISOString(),
        periodFrom: b.billingPeriodFrom.toISOString(),
        periodTo: b.billingPeriodTo.toISOString(),
        status: b.status,
        contractAmount: round2(Number(b.contractAmount || origContractAmt)),
        revisedContractAmount: round2(Number(b.revisedContractAmount || revisedContractAmount)),
        previousBillingAmount: round2(Number(b.totalPreviousBilling || 0)),
        grossBillingAmount: round2(gross),
        cumulativeBillingAmount: round2(Number(b.totalBillingToDate || 0)),
        retentionAmount: round2(retention),
        withholdingTaxAmount: round2(wht),
        vatAmount: round2(vat),
        advanceRecoveryAmount: round2(advRec),
        liquidatedDamagesAmount: round2(ld),
        backChargesAmount: round2(bc),
        otherDeductionsAmount: round2(otherDed),
        netAmountDue: round2(netDue),
        collectedAmount: paid,
        outstandingBalance: balance,
        preparedById: b.preparedById,
        approvedById: b.approvedById,
        itemCount: b._count.items,
        payments: mappedPayments,
      };
    });

    const approvedAccomplishments = accomplishments.filter((a) =>
      ['APPROVED', 'BILLED'].includes(String(a.status).toUpperCase())
    );
    const approvedUnbilled = accomplishments.filter(
      (a) => String(a.status).toUpperCase() === 'APPROVED'
    );
    const approvedAccomplishmentValue = round2(
      approvedAccomplishments.reduce((s, a) => s + Number(a.approvedAmount || 0), 0)
    );
    const approvedUnbilledAmount = round2(
      approvedUnbilled.reduce((s, a) => s + Number(a.approvedAmount || 0), 0)
    );

    const actualVerifiedPhysicalProgressPct =
      totalWeightedPhysicalProgressDen > 0
        ? round2((totalWeightedPhysicalProgressNum / totalWeightedPhysicalProgressDen) * 100)
        : revisedContractAmount > 0
        ? round2((approvedAccomplishmentValue / revisedContractAmount) * 100)
        : 0;

    const approvedFinancialProgressPct =
      revisedContractAmount > 0
        ? round2((approvedAccomplishmentValue / revisedContractAmount) * 100)
        : 0;

    const billedFinancialProgressPct =
      revisedContractAmount > 0
        ? round2((grossBilledAmount / revisedContractAmount) * 100)
        : 0;

    // Schedule & Cost-Based Earned Value Management (NEVER uses client selling price for EV!)
    const activeSchedule = schedules[0] || null;
    const now = new Date();
    let plannedPhysicalProgressPct: number | null = null;
    let delayedActivitiesCount = 0;
    let criticalDelayedCount = 0;
    const totalActivitiesCount = activeSchedule?.activities?.length || 0;

    if (activeSchedule && totalActivitiesCount > 0) {
      let weightSum = 0;
      let plannedWeighted = 0;
      for (const act of activeSchedule.activities) {
        const w = Number(act.plannedWeight || 0) || Number(act.allocatedAmount || 0) || 1;
        const start = act.baselineStartDate || act.plannedStartDate;
        const finish = act.baselineFinishDate || act.plannedFinishDate;
        let plannedActPct = 0;
        if (start && finish && finish.getTime() > start.getTime()) {
          if (now.getTime() >= finish.getTime()) plannedActPct = 100;
          else if (now.getTime() > start.getTime()) {
            plannedActPct = ((now.getTime() - start.getTime()) / (finish.getTime() - start.getTime())) * 100;
          }
        }
        weightSum += w;
        plannedWeighted += w * plannedActPct;

        const isDelayed =
          String(act.status).toUpperCase() === 'DELAYED' ||
          (finish && finish.getTime() < now.getTime() && Number(act.actualProgressPercent || 0) < 99.9);
        if (isDelayed) {
          delayedActivitiesCount++;
          if (act.criticalPath) criticalDelayedCount++;
        }
      }
      if (weightSum > 0) {
        plannedPhysicalProgressPct = round2(plannedWeighted / weightSum);
      }
    }

    const scheduleVariancePct =
      plannedPhysicalProgressPct !== null
        ? round2(actualVerifiedPhysicalProgressPct - plannedPhysicalProgressPct)
        : null;

    // Strictly Cost-Based EVM using UboqContractorTargetBudget (never client selling price!)
    const latestTargetRevision = targetBudgets[0]?.revisionNumber ?? null;
    const activeTargets =
      latestTargetRevision !== null
        ? targetBudgets.filter((t) => t.revisionNumber === latestTargetRevision)
        : [];
    const targetDirectCostBudget = round2(
      activeTargets.reduce((s, t) => s + Number(t.targetDirectCostAmt || 0), 0)
    );
    const targetTotalCostBudget = round2(
      activeTargets.reduce((s, t) => s + Number(t.targetTotalCost || 0), 0)
    );
    const payrollCostTotal = round2(Number(payrollAgg._sum?.grossPay || 0));
    const equipmentCostTotal = round2(Number(equipmentAgg._sum?.cost || 0));
    const directExpensesTotal = round2(Number(expensesAgg._sum?.amount || 0));
    const committedCost = round2(Number(committedAgg._sum?.approvedAmount || 0));
    const subApprovedTotal = round2(
      subcontracts.reduce((sum, sp: any) => {
        const spBillSum = (sp.billings || [])
          .filter((sb: any) => !['REJECTED', 'CANCELLED', 'VOID'].includes(String(sb.status || '').toUpperCase()))
          .reduce((a: number, sb: any) => a + Number(sb.currentGross || 0), 0);
        if (spBillSum > 0) return sum + spBillSum;
        const spAccPct = (sp.accomplishments || [])
          .filter((sa: any) => ['APPROVED', 'BILLED', 'CERTIFIED'].includes(String(sa.status || '').toUpperCase()))
          .reduce((a: number, sa: any) => a + Number(sa.currentPercent || 0), 0);
        return sum + round2((Number(sp.contractAmount || 0) * Math.min(100, spAccPct)) / 100);
      }, 0)
    );
    const actualIncurredCost = round2(payrollCostTotal + equipmentCostTotal + directExpensesTotal + subApprovedTotal);

    const bacCost = targetTotalCostBudget > 0 ? targetTotalCostBudget : targetDirectCostBudget;
    const costEvmAvailable = bacCost > 0;
    const scheduleEvmAvailable = bacCost > 0 && plannedPhysicalProgressPct !== null;
    const evmAvailable = costEvmAvailable;
    const pv = scheduleEvmAvailable ? round2(bacCost * (plannedPhysicalProgressPct! / 100)) : null;
    const ev = costEvmAvailable ? round2(bacCost * (actualVerifiedPhysicalProgressPct / 100)) : null;
    const ac = costEvmAvailable ? actualIncurredCost : null;
    const sv = ev !== null && pv !== null ? round2(ev - pv) : null;
    const cv = ev !== null && ac !== null ? round2(ev - ac) : null;
    const spi = ev !== null && pv !== null && pv > 0 ? round2(ev / pv) : null;
    const cpi = ev !== null && ac !== null && ac > 0 ? round2(ev / ac) : null;
    const eac = costEvmAvailable && cpi !== null && cpi > 0 ? round2(bacCost / cpi) : null;

    const pendingInspectionsCount = mappedAccomplishments.filter(
      (a) => ['DRAFT', 'SUBMITTED'].includes(String(a.status).toUpperCase()) && !a.allItemsInspected
    ).length;
    const pendingApprovalsCount = mappedAccomplishments.filter(
      (a) => ['SUBMITTED', 'FOR_REVIEW'].includes(String(a.status).toUpperCase()) && a.allItemsInspected
    ).length;
    const outstandingReceivables = Math.max(0, round2(totalNetDueActive - totalCollected));
    const outstandingAdvanceRecovery = Math.max(
      0,
      round2(Number(project.mobilizationAdvanceAmount || 0) - totalAdvanceRecovered)
    );

    // Build actionable "What Needs Attention" items
    const attentionAlerts: AttentionAlertItem[] = [];
    if (pendingInspectionsCount > 0) {
      attentionAlerts.push({
        id: 'pending-inspections',
        severity: 'action',
        title: `${pendingInspectionsCount} accomplishment submission${pendingInspectionsCount > 1 ? 's' : ''} awaiting field inspection`,
        detail: 'Verify site quantities and record inspection evidence before approval.',
        targetTab: 'inspection',
        actionLabel: 'Inspect Now',
      });
    }
    if (pendingApprovalsCount > 0) {
      attentionAlerts.push({
        id: 'pending-approvals',
        severity: 'action',
        title: `${pendingApprovalsCount} verified claim${pendingApprovalsCount > 1 ? 's' : ''} awaiting Project Director approval`,
        detail: 'Field inspection is complete; independent approval updates BOQ earned progress.',
        targetTab: 'inspection',
        actionLabel: 'Review & Approve',
      });
    }
    if (approvedUnbilledAmount > 0.009) {
      attentionAlerts.push({
        id: 'ready-for-billing',
        severity: 'action',
        title: `PHP ${approvedUnbilledAmount.toLocaleString('en-PH', { minimumFractionDigits: 2 })} approved and ready for progress billing`,
        detail: `${approvedUnbilled.length} approved unbilled accomplishment(s) eligible for client billing.`,
        targetTab: 'billings',
        href: `/progress-billings/${projectId}/generate`,
        actionLabel: 'Generate Billing',
      });
    }
    const partiallyPaidCount = mappedBillings.filter((b) => String(b.status).toUpperCase() === 'PARTIALLY_PAID').length;
    if (partiallyPaidCount > 0) {
      attentionAlerts.push({
        id: 'partially-paid-billings',
        severity: 'info',
        title: `${partiallyPaidCount} partially paid billing${partiallyPaidCount > 1 ? 's' : ''} (PHP ${outstandingReceivables.toLocaleString('en-PH', { minimumFractionDigits: 2 })} outstanding)`,
        detail: 'Track and post client collections inside Finance → Collections.',
        targetTab: 'billings',
        href: `/collections?projectId=${projectId}`,
        actionLabel: 'Open Collections',
      });
    }
    const pendingBillingApprovalCount = mappedBillings.filter((b) =>
      ['DRAFT', 'SUBMITTED'].includes(String(b.status).toUpperCase())
    ).length;
    if (pendingBillingApprovalCount > 0) {
      attentionAlerts.push({
        id: 'pending-billing-approval',
        severity: 'warning',
        title: `${pendingBillingApprovalCount} progress billing${pendingBillingApprovalCount > 1 ? 's' : ''} awaiting billing approval`,
        detail: 'Approve submitted progress billings before receiving collections.',
        targetTab: 'billings',
        actionLabel: 'Review Billings',
      });
    }
    if (delayedActivitiesCount > 0) {
      attentionAlerts.push({
        id: 'delayed-activities',
        severity: 'warning',
        title: `${delayedActivitiesCount} schedule activit${delayedActivitiesCount > 1 ? 'ies' : 'y'} behind planned finish`,
        detail: `${criticalDelayedCount} on critical path. Review schedule alignment in Project Scheduling.`,
        targetTab: 'overview',
        href: `/scheduling?projectId=${projectId}`,
        actionLabel: 'View Schedule',
      });
    }
    const scopeExceptions = boqItems.filter((b) => b.scopeBelowApprovedException);
    if (scopeExceptions.length > 0) {
      attentionAlerts.push({
        id: 'scope-reconciliation-exception',
        severity: 'warning',
        title: `${scopeExceptions.length} BOQ line${scopeExceptions.length > 1 ? 's' : ''} require scope reconciliation`,
        detail: 'Deductive revision reduced scope below previously approved quantities. Historical claims remain preserved.',
        targetTab: 'record',
        actionLabel: 'Inspect BOQ',
      });
    }

    return {
      project: {
        id: project.id,
        name: project.name,
        contractNumber: project.contractNumber,
        location: project.location,
        status: project.status,
        projectCategory: project.projectCategory,
        contractMeasurementLabel,
        originalContractAmount: round2(origContractAmt),
        revisedContractAmount: round2(revisedContractAmount),
        retentionPercentage: Number(project.retentionPercentage || 0),
        withholdingTaxPercentage: Number(project.withholdingTaxPercentage || 0),
        vatRate: Number(project.vatRate || 12),
        contractAmountVATInclusive: Boolean(project.contractAmountVATInclusive),
        mobilizationAdvanceAmount: Number(project.mobilizationAdvanceAmount || 0),
        advanceRecoupmentMethod: project.advanceRecoupmentMethod || 'PRO_RATA',
        startDate: project.startDate ? project.startDate.toISOString() : null,
        endDate: project.endDate ? project.endDate.toISOString() : null,
      },
      kpis: {
        originalContractAmount: round2(origContractAmt),
        revisedApprovedContractAmount: round2(revisedContractAmount),
        plannedPhysicalProgressPct,
        actualVerifiedPhysicalProgressPct,
        approvedFinancialProgressPct,
        billedFinancialProgressPct,
        scheduleVariancePct,
        approvedAccomplishmentValue,
        approvedUnbilledAmount,
        grossBilledAmount: round2(grossBilledAmount),
        netAmountDue: round2(totalNetDueAll),
        totalCollected: round2(totalCollected),
        outstandingReceivables,
        retentionHeld: round2(retentionHeld),
        totalAdvanceRecovered: round2(totalAdvanceRecovered),
        outstandingAdvanceRecovery,
        pendingInspectionsCount,
        pendingApprovalsCount,
        approvedUnbilledClaimsCount: approvedUnbilled.length,
      },
      attentionAlerts,
      boqItems,
      accomplishments: mappedAccomplishments,
      billings: mappedBillings,
      evmSchedule: {
        hasBaseline: Boolean(activeSchedule && totalActivitiesCount > 0),
        scheduleName: activeSchedule?.name || null,
        scheduleStatus: activeSchedule?.status || null,
        baselineRevision: activeSchedule?.baselineRevision || 0,
        effectiveCutoffDate: now.toISOString().slice(0, 10),
        plannedPhysicalProgressPct,
        actualVerifiedPhysicalProgressPct,
        scheduleVariancePct,
        delayedActivitiesCount,
        totalActivitiesCount,
        criticalDelayedCount,
        evmAvailable: capabilities.canViewCostingAndEvm && evmAvailable,
        costEvmAvailable: capabilities.canViewCostingAndEvm && costEvmAvailable,
        scheduleEvmAvailable: capabilities.canViewCostingAndEvm && scheduleEvmAvailable,
        evmStatusLabel: !capabilities.canViewCostingAndEvm
          ? 'Restricted to Authorized Cost/Management Roles'
          : scheduleEvmAvailable
          ? 'Cost-Loaded & Schedule Baseline Active'
          : costEvmAvailable
          ? 'Cost Baseline Active (Schedule Baseline Pending)'
          : 'Insufficient baseline data',
        basisNote:
          'Cost-based EVM uses approved Contractor Target Cost Budget (BAC) and eligible actual incurred costs — never client selling price or gross billing.',
        bac: capabilities.canViewCostingAndEvm && costEvmAvailable ? bacCost : null,
        pv: capabilities.canViewCostingAndEvm ? pv : null,
        ev: capabilities.canViewCostingAndEvm ? ev : null,
        ac: capabilities.canViewCostingAndEvm ? ac : null,
        sv: capabilities.canViewCostingAndEvm ? sv : null,
        cv: capabilities.canViewCostingAndEvm ? cv : null,
        spi: capabilities.canViewCostingAndEvm ? spi : null,
        cpi: capabilities.canViewCostingAndEvm ? cpi : null,
        eac: capabilities.canViewCostingAndEvm ? eac : null,
        targetDirectCostBudget: capabilities.canViewCostingAndEvm ? targetDirectCostBudget : null,
        targetTotalCostBudget: capabilities.canViewCostingAndEvm ? targetTotalCostBudget : null,
        committedCost: capabilities.canViewCostingAndEvm ? committedCost : null,
        actualIncurredCost: capabilities.canViewCostingAndEvm ? actualIncurredCost : null,
      },
      crossModule: {
        approvedVariationOrdersCount: approvedVos.length,
        netApprovedVariationAmount: netApprovedVoAmt,
        pendingVariationOrdersCount: pendingVos.length,
        subcontractPackagesCount: subcontracts.length,
        subcontractApprovedContractTotal: round2(
          subcontracts
            .filter((sp: any) => ['APPROVED', 'ACTIVE', 'COMPLETED'].includes(String(sp.status || '').toUpperCase()))
            .reduce((s: number, sp: any) => s + Number(sp.contractAmount || 0), 0)
        ),
        subcontractApprovedAccomplishmentTotal: subApprovedTotal,
        jobOrdersCount,
        openMaterialRequestsCount: openMrCount,
        approvedPurchaseOrdersCount: approvedPoCount,
        deliveriesReceivedCount: deliveriesCount,
        materialIssuancesCount: issuancesCount,
        payrollCostTotal: capabilities.canViewCostingAndEvm ? payrollCostTotal : null,
        equipmentCostTotal: capabilities.canViewCostingAndEvm ? equipmentCostTotal : null,
        directExpensesTotal: capabilities.canViewCostingAndEvm ? directExpensesTotal : null,
        sourceDocumentsCount: sourceDocs.length,
      },
      sourceDocuments: sourceDocs.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        documentRole: d.documentRole,
        status: d.isLockedImmutable ? 'LOCKED_VAULT' : 'ACTIVE',
        uploadedAt: d.createdAt.toISOString(),
      })),
      legacyFiles: legacyFiles.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        fileSize: f.fileSize,
        status: f.status,
        isLockedOriginal: f.isLockedOriginal,
        originalFilePath: f.originalFilePath,
        createdAt: f.createdAt.toISOString(),
      })),
      recentAuditHistory: auditLogs.slice(0, 20).map((l) => ({
        id: l.id,
        actionType: l.actionType,
        moduleName: l.moduleName,
        transactionId: l.transactionId || '',
        actorName: l.userId ? userLabelById.get(l.userId) || l.userId : 'System',
        remarks: l.remarks,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  });
}

export async function loadUnifiedAccomplishmentsWorkspace(
  scope: AuthoritativeProjectScope
): Promise<UnifiedAccomplishmentsWorkspaceData> {
  const actor = scope.actor!;
  const capabilities = await resolveAccomplishmentCapabilities(
    { userId: actor.userId, role: actor.role },
    scope.activeProjectId
  );

  // Single-project mode: load ONLY the selected authorized project (zero duplicate cards/tables!)
  if (!scope.isConsolidated && scope.activeProjectId) {
    const snapshot = await loadProjectAccomplishmentSnapshot(
      { userId: actor.userId, role: actor.role, sessionVersion: actor.sessionVersion },
      scope.activeProjectId,
      capabilities
    );
    return {
      mode: 'SINGLE_PROJECT',
      scopeLabel: scope.scopeLabel,
      isGlobalAdmin: scope.isGlobalAdmin,
      actorUserId: actor.userId,
      capabilities,
      selectedProject: snapshot,
      portfolioRows: [],
      portfolioTotals: {
        projectCount: snapshot ? 1 : 0,
        originalContractTotal: snapshot?.kpis.originalContractAmount || 0,
        revisedContractTotal: snapshot?.kpis.revisedApprovedContractAmount || 0,
        approvedAccomplishmentTotal: snapshot?.kpis.approvedAccomplishmentValue || 0,
        approvedUnbilledTotal: snapshot?.kpis.approvedUnbilledAmount || 0,
        grossBilledTotal: snapshot?.kpis.grossBilledAmount || 0,
        netAmountDueTotal: snapshot?.kpis.netAmountDue || 0,
        totalCollected: snapshot?.kpis.totalCollected || 0,
        outstandingReceivables: snapshot?.kpis.outstandingReceivables || 0,
        pendingInspectionsCount: snapshot?.kpis.pendingInspectionsCount || 0,
        pendingApprovalsCount: snapshot?.kpis.pendingApprovalsCount || 0,
      },
      unauthorizedRequestedProjectId: scope.unauthorizedRequestedProjectId,
    };
  }

  // If an ordinary user only has 1 authorized project, show it directly even when scope defaults to ALL_ASSIGNED!
  if (scope.authorizedProjectIds.length === 1) {
    const onlyPid = scope.authorizedProjectIds[0];
    const singleCaps = await resolveAccomplishmentCapabilities(
      { userId: actor.userId, role: actor.role },
      onlyPid
    );
    const snapshot = await loadProjectAccomplishmentSnapshot(
      { userId: actor.userId, role: actor.role, sessionVersion: actor.sessionVersion },
      onlyPid,
      singleCaps
    );
    return {
      mode: 'SINGLE_PROJECT',
      scopeLabel: snapshot?.project.name || scope.scopeLabel,
      isGlobalAdmin: scope.isGlobalAdmin,
      actorUserId: actor.userId,
      capabilities: singleCaps,
      selectedProject: snapshot,
      portfolioRows: [],
      portfolioTotals: {
        projectCount: snapshot ? 1 : 0,
        originalContractTotal: snapshot?.kpis.originalContractAmount || 0,
        revisedContractTotal: snapshot?.kpis.revisedApprovedContractAmount || 0,
        approvedAccomplishmentTotal: snapshot?.kpis.approvedAccomplishmentValue || 0,
        approvedUnbilledTotal: snapshot?.kpis.approvedUnbilledAmount || 0,
        grossBilledTotal: snapshot?.kpis.grossBilledAmount || 0,
        netAmountDueTotal: snapshot?.kpis.netAmountDue || 0,
        totalCollected: snapshot?.kpis.totalCollected || 0,
        outstandingReceivables: snapshot?.kpis.outstandingReceivables || 0,
        pendingInspectionsCount: snapshot?.kpis.pendingInspectionsCount || 0,
        pendingApprovalsCount: snapshot?.kpis.pendingApprovalsCount || 0,
      },
      unauthorizedRequestedProjectId: scope.unauthorizedRequestedProjectId,
    };
  }

  // Authorized Consolidated Portfolio mode (compact per-project summary + drill-down, never combining editable transactions!)
  const portfolioRows: PortfolioAccomplishmentRow[] = [];
  for (const pid of scope.authorizedProjectIds) {
    try {
      const snap = await loadProjectAccomplishmentSnapshot(
        { userId: actor.userId, role: actor.role, sessionVersion: actor.sessionVersion },
        pid,
        capabilities
      );
      if (!snap) continue;
      portfolioRows.push({
        projectId: snap.project.id,
        name: snap.project.name,
        contractNumber: snap.project.contractNumber,
        status: snap.project.status,
        originalContractAmount: snap.kpis.originalContractAmount,
        revisedContractAmount: snap.kpis.revisedApprovedContractAmount,
        actualPhysicalProgressPct: snap.kpis.actualVerifiedPhysicalProgressPct,
        approvedFinancialProgressPct: snap.kpis.approvedFinancialProgressPct,
        approvedAccomplishmentValue: snap.kpis.approvedAccomplishmentValue,
        approvedUnbilledAmount: snap.kpis.approvedUnbilledAmount,
        grossBilledAmount: snap.kpis.grossBilledAmount,
        netAmountDue: snap.kpis.netAmountDue,
        totalCollected: snap.kpis.totalCollected,
        outstandingReceivables: snap.kpis.outstandingReceivables,
        pendingInspectionsCount: snap.kpis.pendingInspectionsCount,
        pendingApprovalsCount: snap.kpis.pendingApprovalsCount,
        accomplishmentCount: snap.accomplishments.length,
        billingCount: snap.billings.length,
      });
    } catch {
      // fail closed for any inaccessible project
    }
  }

  const portfolioTotals = {
    projectCount: portfolioRows.length,
    originalContractTotal: round2(portfolioRows.reduce((s, r) => s + r.originalContractAmount, 0)),
    revisedContractTotal: round2(portfolioRows.reduce((s, r) => s + r.revisedContractAmount, 0)),
    approvedAccomplishmentTotal: round2(portfolioRows.reduce((s, r) => s + r.approvedAccomplishmentValue, 0)),
    approvedUnbilledTotal: round2(portfolioRows.reduce((s, r) => s + r.approvedUnbilledAmount, 0)),
    grossBilledTotal: round2(portfolioRows.reduce((s, r) => s + r.grossBilledAmount, 0)),
    netAmountDueTotal: round2(portfolioRows.reduce((s, r) => s + r.netAmountDue, 0)),
    totalCollected: round2(portfolioRows.reduce((s, r) => s + r.totalCollected, 0)),
    outstandingReceivables: round2(portfolioRows.reduce((s, r) => s + r.outstandingReceivables, 0)),
    pendingInspectionsCount: portfolioRows.reduce((s, r) => s + r.pendingInspectionsCount, 0),
    pendingApprovalsCount: portfolioRows.reduce((s, r) => s + r.pendingApprovalsCount, 0),
  };

  return {
    mode: 'PORTFOLIO',
    scopeLabel: scope.scopeLabel,
    isGlobalAdmin: scope.isGlobalAdmin,
    actorUserId: actor.userId,
    capabilities,
    selectedProject: null,
    portfolioRows,
    portfolioTotals,
    unauthorizedRequestedProjectId: scope.unauthorizedRequestedProjectId,
  };
}
