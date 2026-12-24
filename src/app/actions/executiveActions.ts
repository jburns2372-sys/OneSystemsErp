'use server';
import { verifySession } from '@/lib/dal/auth';

import { cookies } from 'next/headers';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

const PUBLIC_EXECUTIVE_AUTH_ERRORS = new Set([
  'Unauthorized: Session token missing',
  'Unauthorized: User not found',
  'Unauthorized: Account inactive',
  'Unauthorized: Executive access required',
]);

function toPublicExecutiveError(error: unknown, fallbackMessage: string): Error {
  const msg = error instanceof Error ? error.message : '';
  if (PUBLIC_EXECUTIVE_AUTH_ERRORS.has(msg)) {
    return new Error(msg);
  }
  return new Error(fallbackMessage);
}

async function _getAccessDetails() {
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionToken = __session?.id || '';
  const simulatedRoleFromRequest = cookieStore.get('simulatedRole')?.value;

  const userId = sessionToken || ''; 

  if (!userId) {
    throw new Error('Unauthorized: Session token missing');
  }

  // Disabled requirePermission for NextJS server action to prevent dependency cycle
  // await requirePermission(userId, 'PROJECT_MANAGEMENT', 'canView'); 
  
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error('Unauthorized: User not found');
  if ((user as any).status && (user as any).status !== 'ACTIVE') {
    throw new Error('Unauthorized: Account inactive');
  }
  if ((user as any).lockedUntil && (user as any).lockedUntil > new Date()) {
    throw new Error('Unauthorized: Account inactive');
  }

  const GUEST_ROLE_ALIASES = new Set(['GUEST_USER', 'GUEST USER']);
  let primaryRoleRecord = await prisma.role.findFirst({
    where: { OR: [{ roleCode: user.role }, { roleName: user.role }] },
    include: { rolePermissions: true },
  });
  if (!primaryRoleRecord && user.role === 'SYSTEM_ADMIN') {
    primaryRoleRecord = await prisma.role.findFirst({
      where: { OR: [{ roleCode: 'SUPER_ADMIN' }, { roleName: 'SUPER_ADMIN' }] },
      include: { rolePermissions: true },
    });
  }
  const assignedRoles = await prisma.userRole.findMany({
    where: { userId },
    include: { role: { include: { rolePermissions: true } } },
  });

  if (!primaryRoleRecord?.isActive) {
    throw new Error('Unauthorized: Executive access required');
  }

  const isGuestActor =
    GUEST_ROLE_ALIASES.has(user.role) ||
    GUEST_ROLE_ALIASES.has(primaryRoleRecord.roleCode) ||
    GUEST_ROLE_ALIASES.has(primaryRoleRecord.roleName) ||
    assignedRoles.some(
      ({ role }: any) =>
        role?.isActive && (GUEST_ROLE_ALIASES.has(role.roleCode) || GUEST_ROLE_ALIASES.has(role.roleName))
    );
  if (isGuestActor) {
    throw new Error('Unauthorized: Executive access required');
  }

  const isRealSystemAdmin =
    (user.role === 'SUPER_ADMIN' || user.role === 'SYSTEM_ADMIN') &&
    primaryRoleRecord.isActive === true;

  const hasModuleView = (roleObj: any) =>
    Boolean(
      roleObj?.isActive &&
        roleObj.rolePermissions?.some(
          (rp: any) => rp.moduleName === 'PROJECT_MANAGEMENT' && rp.canView === true
        )
    );

  const realCanViewProjects =
    hasModuleView(primaryRoleRecord) ||
    assignedRoles.some(({ role }: any) => hasModuleView(role));
  if (!realCanViewProjects) {
    throw new Error('Unauthorized: Executive access required');
  }

  const effectiveRole = (simulatedRoleFromRequest && isRealSystemAdmin)
    ? simulatedRoleFromRequest
    : (user.role || 'GUEST_USER');

  const allowedRoles = [
    'SYSTEM_ADMIN',
    'SUPER_ADMIN',
    'PROJECT_DIRECTOR',
    'DIRECTORS',
    'PROJECT_MANAGER',
    'ADMINISTRATOR',
    'ADMIN'
  ];

  if (!allowedRoles.includes(effectiveRole)) {
    throw new Error('Unauthorized: Executive access required');
  }

  if (simulatedRoleFromRequest && isRealSystemAdmin) {
    let simRoleRecord = await prisma.role.findFirst({
      where: { OR: [{ roleCode: simulatedRoleFromRequest }, { roleName: simulatedRoleFromRequest }] },
      include: { rolePermissions: true },
    });
    if (!simRoleRecord && simulatedRoleFromRequest === 'SYSTEM_ADMIN') {
      simRoleRecord = await prisma.role.findFirst({
        where: { OR: [{ roleCode: 'SUPER_ADMIN' }, { roleName: 'SUPER_ADMIN' }] },
        include: { rolePermissions: true },
      });
    }
    if (
      !simRoleRecord?.isActive ||
      GUEST_ROLE_ALIASES.has(simulatedRoleFromRequest) ||
      GUEST_ROLE_ALIASES.has(simRoleRecord.roleCode) ||
      GUEST_ROLE_ALIASES.has(simRoleRecord.roleName) ||
      !hasModuleView(simRoleRecord)
    ) {
      throw new Error('Unauthorized: Executive access required');
    }
  }

  return { user, effectiveRole, isRealSystemAdmin };
}

import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';

export async function getPreviewCoverage(projectId: string) {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  const { user, effectiveRole, isRealSystemAdmin } = await _getAccessDetails();
  if (!isRealSystemAdmin || !['SUPER_ADMIN','SYSTEM_ADMIN'].includes(effectiveRole)) return null;
  const { listAuthorizedProjectsBasic } = await import('@/lib/uboq/project-discovery');
  const active = (await cookies()).get('activeProjectId')?.value;
  const isAll = isConsolidatedScopeValue(projectId);
  const result = await listAuthorizedProjectsBasic(prisma, {userId:user.id,sessionVersion:user.sessionVersion ?? 0},
    { previewRecent:true, fallbackActiveProjectId:isAll ? (isConsolidatedScopeValue(active) ? null : active) : projectId });
  if (!['DISCOVERY_RPC_UNAVAILABLE','OK'].includes(result.status)) return null;
  return {partial: result.status !== 'OK', projects: result.projects
    .filter(p=>isAll || p.id === projectId)
    .map(({id,name,status,contractAmount,startDate,endDate})=>({id,name,status,contractAmount,
      start:startDate?.toISOString().slice(0,10),target:endDate?.toISOString().slice(0,10)}))};
}

import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { computeReceivablesSummary } from '@/lib/financial/receivables';
import {
  buildVariationOrderBridgeItems,
  computeNetContractRevenue,
  computeVariationOrderCostBridge,
  computeWeightedPortfolioProfitability,
  DEFAULT_OSIPI_PROFITABILITY_POLICY,
  evaluateProfitabilityHealthTier,
  resolveEffectivePolicy,
  round2,
} from '@/lib/uboq/cost-integrity-engine';

const EXECUTIVE_PROFITABILITY_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'FINANCE_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'COMMERCIAL_DIRECTOR',
  'CHIEF_ESTIMATOR',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'FINANCE_OFFICER',
]);

/**
 * Retrieves the high-level company overview KPIs for the Executive Home Dashboard
 */
export async function getCompanyOverview(projectId?: string) {
  try {
    const { user, effectiveRole, isRealSystemAdmin } = await _getAccessDetails();
    const isSuperAdmin = isRealSystemAdmin && (effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'SYSTEM_ADMIN');
    const canViewExecutiveProfitability = EXECUTIVE_PROFITABILITY_ROLES.has(String(effectiveRole || '').toUpperCase());

    const overviewSelect = {
      id: true,
      companyId: true,
      status: true,
      contractAmount: true,
      vatRate: true,
      variationOrders: {
        where: { currentStatus: 'APPROVED' },
        select: {
          voNumber: true,
          additionalAmount: true,
          deductiveAmount: true,
          netVariationAmount: true,
          items: {
            select: {
              voItemNumber: true,
              itemClassification: true,
              description: true,
              originalQuantity: true,
              revisedQuantity: true,
              netAmount: true,
              originalBoqItemId: true,
              materialCost: true,
              laborCost: true,
              equipmentCost: true,
              subcontractCost: true,
              overhead: true,
            },
          },
        },
      },
      awardedBoqItems: {
        select: { id: true, itemCode: true, quantity: true },
      },
      billings: {
        where: { status: { in: ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] } },
        select: {
          billingType: true,
          currentBillingAmount: true,
          deductions: {
            select: {
              netAmountDue: true,
              retention: true,
              withholdingTax: true,
              vat: true,
              mobilizationAdvanceRecoupment: true,
              liquidatedDamages: true,
              backCharges: true,
              otherDeductions: true,
            },
          },
          payments: { select: { amountPaid: true, paymentStatus: true } },
        },
      },
      expenses: {
        where: { OR: [{ status: 'APPROVED' }, { receiptRef: { startsWith: 'PC-' } }] },
        select: { id: true, netAmount: true, amount: true, category: true, description: true, receiptRef: true },
      },
      pettyCashAccounts: {
        select: {
          expenses: {
            where: { status: { in: ['APPROVED', 'LIQUIDATED'] } },
            select: { id: true, amount: true, expenseId: true },
          },
        },
      },
      payrollPeriods: {
        where: { status: { in: ['APPROVED', 'PAID', 'POSTED'] } },
        select: {
          payrolls: {
            select: { id: true, grossPay: true, netPay: true },
          },
        },
      },
      payrolls: {
        where: { paymentStatus: { in: ['APPROVED', 'PAID'] } },
        select: { id: true, grossPay: true, netPay: true },
      },
      projectCostLedgers: {
        where: { approvalStatus: 'APPROVED' },
        select: { costCategory: true, netAmount: true },
      },
      subcontractBillings: {
        where: { OR: [{ approvalStatus: 'APPROVED' }, { status: { in: ['APPROVED_FOR_PAYMENT', 'PAID'] } }] },
        select: { currentGross: true, remainingBalance: true, packageId: true, jobOrderId: true },
      },
      uboqCanonicalResourceAccounts: {
        select: {
          activeApprovedPrId: true,
          activeApprovedQty: true,
          consumedIssuedQty: true,
          deliveredReceivedQty: true,
          targetResourceUnitCost: true,
          prrVersions: {
            orderBy: { versionNumber: 'asc' },
            select: {
              id: true,
              versionNumber: true,
              status: true,
              requiredQty: true,
              benchmarkUnitCost: true,
              workItemAllocations: {
                select: {
                  allocatedQty: true,
                  awardedBoqItemId: true,
                  phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
                },
              },
            },
          },
        },
      },
      uboqAgencyEstimateBaselines: {
        select: {
          estimateMaterialCost: true,
          estimateLaborCost: true,
          estimateEquipmentCost: true,
          phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
        },
      },
      uboqContractorTargetBudgets: {
        select: { id: true, supersedesId: true, targetTotalCost: true },
      },
      profitabilityPolicies: {
        where: { isActive: true },
        orderBy: { updatedAt: 'desc' },
        take: 1,
      },
      materialRequests: {
        select: {
          purchaseOrders: {
            select: {
              payables: {
                where: { status: { not: 'PAID' } },
                select: { amount: true, paidAmount: true, status: true },
              },
            },
          },
        },
      },
      _count: {
        select: {
          projectValidations: {
            where: { riskLevel: { in: ['HIGH', 'CRITICAL'] } },
          },
        },
      },
    } satisfies Prisma.ProjectSelect;

    const ACTIVE_EXEC_STATUSES = ['ACTIVE', 'ONGOING', 'STARTED', 'PLANNING'];
    const isAllScope = isConsolidatedScopeValue(projectId);
    const rawActiveCompanyId = ((await cookies()).get('activeCompanyId')?.value || '').trim();
    const activeCompanyId =
      rawActiveCompanyId && !['ALL', 'ALL_COMPANIES'].includes(rawActiveCompanyId.toUpperCase())
        ? rawActiveCompanyId
        : null;
    const projectFilter: any = { status: { in: ACTIVE_EXEC_STATUSES } };
    if (!isAllScope && projectId) {
      projectFilter.id = projectId;
    } else if (activeCompanyId) {
      projectFilter.companyId = activeCompanyId;
    }
    if (!isSuperAdmin) {
      projectFilter.userAssignments = {
        some: {
          userId: user.id,
          assignmentStatus: { in: ['active', 'ACTIVE'] },
        },
      };
    }

    const companyPolicyRow = await prisma.projectProfitabilityPolicy
      .findFirst({
        where: { projectId: null, policyScope: 'COMPANY_DEFAULT', isActive: true },
        orderBy: { updatedAt: 'desc' },
      })
      .catch(() => null);

    const discovered = await listAuthorizedProjects(
      prisma,
      { userId: user.id, sessionVersion: user.sessionVersion ?? 0 },
      {
        previewRecent: true,
        fallbackActiveProjectId: !isAllScope && projectId ? projectId : null,
        fetchById: async (pid) => {
          if (!isAllScope && projectId && pid !== projectId) return null;
          const row = await prisma.project.findUnique({ where: { id: pid }, select: overviewSelect });
          if (!row) return null;
          // In consolidated scope, exclude ARCHIVED projects & respect activeCompanyId filter
          if (isAllScope && !ACTIVE_EXEC_STATUSES.includes(String(row.status || '').toUpperCase())) return null;
          if (isAllScope && activeCompanyId && row.companyId !== activeCompanyId) return null;
          return row;
        },
        fetchAllNonRls: () =>
          prisma.project.findMany({
            where: projectFilter,
            select: overviewSelect,
          }),
      }
    );
    if (discovered.status !== 'OK') throw new Error('Incomplete project directory');
    const activeProjects = discovered.projects;

    let totalContractAmount = 0;
    let totalApprovedVOs = 0;
    let totalBilledAmount = 0;
    let totalRetentionHeld = 0;
    let totalWithholdingTax = 0;
    let totalOtherBillingDeductions = 0;
    let totalBillingDeductions = 0;
    let totalNetBilledAmount = 0;
    let totalCollectedAmount = 0;
    let totalOutstandingReceivables = 0;
    let totalActualCost = 0;
    let totalSubcontractPayables = 0;
    let totalJobOrderPayables = 0;
    let totalSupplierPayables = 0;
    let totalCriticalRisks = 0;
    let totalMaterialsBudgetTarget = 0;
    const weightedInputs: Array<{
      projectId: string;
      revisedNetRevenueExVat: number;
      forecastEac: number | null;
      actualCostIncurred: number;
      completenessStatus: 'COMPLETE' | 'PROVISIONAL_MISSING_TARGET_BUDGET' | 'PROVISIONAL_ROLE_RESTRICTED';
    }> = [];

    const companyPolicy = resolveEffectivePolicy(
      companyPolicyRow
        ? {
            policyName: companyPolicyRow.policyName,
            policyScope: 'COMPANY_DEFAULT',
            minTargetMarginPct: Number(companyPolicyRow.minTargetMarginPct),
            maxTotalCostRatioPct: Number(companyPolicyRow.maxTotalCostRatioPct),
            greenThresholdPct: Number(companyPolicyRow.greenThresholdPct),
            amberThresholdPct: Number(companyPolicyRow.amberThresholdPct),
            orangeThresholdPct: Number(companyPolicyRow.orangeThresholdPct),
            redThresholdPct: Number(companyPolicyRow.redThresholdPct),
            taxMode: companyPolicyRow.taxMode as any,
            applicableVatRatePct: companyPolicyRow.applicableVatRatePct != null ? Number(companyPolicyRow.applicableVatRatePct) : 12,
          }
        : DEFAULT_OSIPI_PROFITABILITY_POLICY,
      12
    );

    activeProjects.forEach((p: any) => {
      // Contract & VOs
      totalContractAmount += Number(p.contractAmount || 0);
      const projectVOs = (p.variationOrders || []).reduce((sum: number, vo: any) => sum + Number(vo.netVariationAmount || 0), 0);
      totalApprovedVOs += projectVOs;
      const revisedGross = Number(p.contractAmount || 0) + projectVOs;
      const vatRate = Number(p.vatRate ?? 12);
      const projPolRow = p.profitabilityPolicies?.[0] || companyPolicyRow;
      const projPolicy = resolveEffectivePolicy(
        projPolRow
          ? {
              policyName: projPolRow.policyName,
              policyScope: projPolRow.policyScope,
              minTargetMarginPct: Number(projPolRow.minTargetMarginPct),
              maxTotalCostRatioPct: Number(projPolRow.maxTotalCostRatioPct),
              greenThresholdPct: Number(projPolRow.greenThresholdPct),
              amberThresholdPct: Number(projPolRow.amberThresholdPct),
              orangeThresholdPct: Number(projPolRow.orangeThresholdPct),
              redThresholdPct: Number(projPolRow.redThresholdPct),
              taxMode: projPolRow.taxMode,
              applicableVatRatePct: projPolRow.applicableVatRatePct != null ? Number(projPolRow.applicableVatRatePct) : vatRate,
            }
          : DEFAULT_OSIPI_PROFITABILITY_POLICY,
        vatRate
      );
      const revNetCalc = computeNetContractRevenue(revisedGross, projPolicy.taxMode, projPolicy.applicableVatRatePct);
      const origNetCalc = computeNetContractRevenue(Number(p.contractAmount || 0), projPolicy.taxMode, projPolicy.applicableVatRatePct);

      // Billings & Collections (Shared Authoritative Receivables Service — V5.0 Decision 3)
      const projectAr = computeReceivablesSummary(p.billings || []);
      totalBilledAmount += projectAr.grossBilled;
      totalRetentionHeld += projectAr.retentionHeld;
      totalWithholdingTax += projectAr.withholdingTax;
      totalOtherBillingDeductions +=
        projectAr.advanceRecoupment +
        projectAr.liquidatedDamages +
        projectAr.backCharges +
        projectAr.otherDeductions;
      totalBillingDeductions += projectAr.totalDeductions;
      totalNetBilledAmount += projectAr.netBilled;
      totalCollectedAmount += projectAr.collected;
      totalOutstandingReceivables += projectAr.netCollectibleReceivables;

      // Deduplicated Consumption-Based Actual Cost (identical to Profitability Center!)
      const canonicalAccts = p.uboqCanonicalResourceAccounts || [];
      const ledgers = p.projectCostLedgers || [];
      const ledgerByCat = (cat: string) =>
        ledgers
          .filter((l: any) => String(l.costCategory || '').toUpperCase() === cat)
          .reduce((s: number, l: any) => s + Number(l.netAmount || 0), 0);

      const materialsConsumed =
        canonicalAccts.length > 0
          ? canonicalAccts.reduce((s: number, a: any) => s + Number(a.consumedIssuedQty || 0) * Number(a.targetResourceUnitCost || 0), 0)
          : ledgerByCat('MATERIALS');
      const materialsTargetRev = canonicalAccts.reduce(
        (s: number, a: any) => s + Number(a.activeApprovedQty || 0) * Number(a.targetResourceUnitCost || 0),
        0
      );
      totalMaterialsBudgetTarget += materialsTargetRev;

      const payrollById = new Map<string, number>();
      for (const pr of p.payrolls || []) payrollById.set(pr.id, Number(pr.grossPay || pr.netPay || 0));
      for (const pp of p.payrollPeriods || []) {
        for (const pr of pp.payrolls || []) payrollById.set(pr.id, Number(pr.grossPay || pr.netPay || 0));
      }
      const payrollGross = Array.from(payrollById.values()).reduce((s, v) => s + v, 0);
      const projectPayroll = Math.max(payrollGross, ledgerByCat('LABOR_PAYROLL'));

      const subconGross = (p.subcontractBillings || []).reduce((s: number, sb: any) => s + Number(sb.currentGross || 0), 0);
      const projectSubcontract = subconGross > 0 ? subconGross : ledgerByCat('SUBCONTRACT');
      const projectEquipment = ledgerByCat('EQUIPMENT') + ledgerByCat('EQUIPMENT_MAINTENANCE');

      const pcExpenses = (p.pettyCashAccounts || []).flatMap((a: any) => a.expenses || []);
      const linkedPcExpenseIds = new Set(pcExpenses.map((pc: any) => pc.expenseId).filter(Boolean));
      const projectPettyCash = pcExpenses.reduce((s: number, pc: any) => s + Number(pc.amount || 0), 0);
      const nonMirroredDirectExp = (p.expenses || [])
        .filter((e: any) => {
          if (linkedPcExpenseIds.has(e.id)) return false;
          const cat = String(e.category || '').toUpperCase();
          const desc = String(e.description || '');
          const ref = String(e.receiptRef || '').toUpperCase();
          if ((cat === 'SUBCONTRACT_PAYMENT' || cat === 'JOB_ORDER_PAYMENT') && projectSubcontract > 0) return false;
          if (cat === 'MATERIALS' && (desc.includes(' for PO: ') || ref.startsWith('PV-') || desc.startsWith('Payment to ') || desc.startsWith('Simulated Release to '))) return false;
          if (cat === 'PAYROLL' && (desc.startsWith('Payroll Funding Request ') || projectPayroll > 0)) return false;
          if (cat === 'PETTY_CASH_REPLENISHMENT' || /replenishment/i.test(desc)) return false;
          return true;
        })
        .reduce((s: number, e: any) => s + Number(e.netAmount || e.amount || 0), 0);

      const projectActualCost = round2(materialsConsumed + projectPayroll + projectSubcontract + projectEquipment + projectPettyCash + nonMirroredDirectExp);
      totalActualCost += projectActualCost;

      // Weighted Forecast EAC (Executive roles only; strictly preserves zero leakage for PM!)
      if (canViewExecutiveProfitability) {
        const targets = p.uboqContractorTargetBudgets || [];
        const supersededIds = new Set(targets.map((t: any) => t.supersedesId).filter(Boolean));
        const activeTargets = targets.filter((t: any) => !supersededIds.has(t.id));
        const staticTarget = activeTargets.length > 0 ? activeTargets.reduce((s: number, t: any) => s + Number(t.targetTotalCost || 0), 0) : null;
        if (staticTarget !== null) {
          const bridgeItems = buildVariationOrderBridgeItems({
            approvedVariationOrders: p.variationOrders || [],
            awardedItems: p.awardedBoqItems || [],
            agencyBaselines: (p.uboqAgencyEstimateBaselines || []).map((b: any) => ({
              estimateMaterialCost: Number(b.estimateMaterialCost || 0),
              estimateLaborCost: Number(b.estimateLaborCost || 0),
              estimateEquipmentCost: Number(b.estimateEquipmentCost || 0),
              phaseLine: b.phaseLine,
            })),
            canonicalAccounts: canonicalAccts.map((a: any) => ({
              activeApprovedPrId: a.activeApprovedPrId,
              targetResourceUnitCost: Number(a.targetResourceUnitCost || 0),
              prrVersions: (a.prrVersions || []).map((pr: any) => ({
                id: pr.id,
                versionNumber: pr.versionNumber,
                status: pr.status,
                requiredQty: Number(pr.requiredQty || 0),
                benchmarkUnitCost: Number(pr.benchmarkUnitCost || 0),
                workItemAllocations: (pr.workItemAllocations || []).map((al: any) => ({
                  allocatedQty: Number(al.allocatedQty || 0),
                  awardedBoqItemId: al.awardedBoqItemId,
                  phaseLine: al.phaseLine,
                })),
              })),
            })),
          });
          const bridge =
            bridgeItems.length > 0
              ? computeVariationOrderCostBridge({
                  originalRevenueExVat: origNetCalc.netRevenue,
                  originalCostForecast: staticTarget,
                  taxMode: projPolicy.taxMode,
                  vatRatePct: projPolicy.applicableVatRatePct,
                  items: bridgeItems,
                })
              : null;
          const reconciledEac = round2(Math.max(staticTarget + (bridge ? bridge.voNetCostDelta : 0), projectActualCost));
          weightedInputs.push({
            projectId: p.id,
            revisedNetRevenueExVat: revNetCalc.netRevenue,
            forecastEac: reconciledEac,
            actualCostIncurred: projectActualCost,
            completenessStatus: 'COMPLETE',
          });
        } else {
          weightedInputs.push({
            projectId: p.id,
            revisedNetRevenueExVat: revNetCalc.netRevenue,
            forecastEac: null,
            actualCostIncurred: projectActualCost,
            completenessStatus: 'PROVISIONAL_MISSING_TARGET_BUDGET',
          });
        }
      }

      // Payables
      (p.subcontractBillings || []).forEach((sb: any) => {
        if (sb.packageId) totalSubcontractPayables += Number(sb.remainingBalance || 0);
        if (sb.jobOrderId) totalJobOrderPayables += Number(sb.remainingBalance || 0);
      });

      (p.materialRequests || []).forEach((mr: any) => {
        (mr.purchaseOrders || []).forEach((po: any) => {
          (po.payables || []).forEach((payable: any) => {
            if (payable.status === 'ACCRUED') {
              totalSupplierPayables += Number(payable.amount || 0);
            } else {
              totalSupplierPayables += Number(payable.amount || 0) - Number(payable.paidAmount || 0);
            }
          });
        });
      });

      // Risks
      totalCriticalRisks += p._count.projectValidations;
    });

    const weightedPortfolio = canViewExecutiveProfitability
      ? computeWeightedPortfolioProfitability(weightedInputs, companyPolicy)
      : null;

    const result = {
      activeProjectsCount: activeProjects.length,
      totalContractAmount: round2(totalContractAmount),
      totalApprovedVOs: round2(totalApprovedVOs),
      revisedContractAmount: round2(totalContractAmount + totalApprovedVOs),
      totalBilledAmount: round2(totalBilledAmount),
      totalRetentionHeld: round2(totalRetentionHeld),
      totalWithholdingTax: round2(totalWithholdingTax),
      totalOtherBillingDeductions: round2(totalOtherBillingDeductions),
      totalBillingDeductions: round2(totalBillingDeductions),
      totalNetBilledAmount: round2(totalNetBilledAmount),
      totalCollectedAmount: round2(totalCollectedAmount),
      totalOutstandingReceivables: round2(totalOutstandingReceivables),
      totalActualCost: round2(totalActualCost),
      totalMaterialsBudgetTarget: round2(totalMaterialsBudgetTarget),
      totalSubcontractPayables: round2(totalSubcontractPayables),
      totalJobOrderPayables: round2(totalJobOrderPayables),
      totalSupplierPayables: round2(totalSupplierPayables),
      totalOutstandingPayables: round2(totalSubcontractPayables + totalJobOrderPayables + totalSupplierPayables),
      totalProjectExpensesToDate: round2(totalSubcontractPayables + totalJobOrderPayables + totalSupplierPayables),
      totalCriticalRisks,

      // Weighted Consolidated Portfolio Profitability (strictly executive-scoped — null for PM!)
      canViewExecutiveProfitability,
      portfolioProfitability: weightedPortfolio
        ? {
            policyName: companyPolicy.policyName,
            minTargetMarginPct: companyPolicy.minTargetMarginPct,
            maxTotalCostRatioPct: companyPolicy.maxTotalCostRatioPct,
            ...weightedPortfolio,
          }
        : null,

      // Derived Metrics (uses revisedContractAmount consistently with Project Collections & Portfolio)
      overallProgressPercentage: (totalContractAmount + totalApprovedVOs) > 0 ? (totalBilledAmount / (totalContractAmount + totalApprovedVOs)) * 100 : 0,
      costToDateRatio: (totalContractAmount + totalApprovedVOs) > 0 ? (totalActualCost / (totalContractAmount + totalApprovedVOs)) * 100 : 0,
    };

    return result;
  } catch (error: any) {
    const publicErr = toPublicExecutiveError(error, 'Failed to get company overview');
    console.error('Error in getCompanyOverview');
    throw publicErr;
  }
}

/**
 * Retrieves the project portfolio list for the executive dashboard
 */
export async function getProjectPortfolio() {
  try {
    const { user, effectiveRole, isRealSystemAdmin } = await _getAccessDetails();
    const isSuperAdmin = isRealSystemAdmin && (effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'SYSTEM_ADMIN');
    const canViewExecutiveProfitability = EXECUTIVE_PROFITABILITY_ROLES.has(String(effectiveRole || '').toUpperCase());

    const portfolioSelect = {
      id: true,
      name: true,
      companyId: true,
      company: { select: { id: true, code: true, legalName: true } },
      contractNumber: true,
      client: true,
      status: true,
      contractAmount: true,
      vatRate: true,
      startDate: true,
      revisedCompletionDate: true,
      originalCompletionDate: true,
      projectValidationScore: true, // Fetch AI risk score
      variationOrders: {
        where: { currentStatus: 'APPROVED' },
        select: {
          voNumber: true,
          netVariationAmount: true,
          items: {
            select: {
              voItemNumber: true,
              itemClassification: true,
              description: true,
              originalQuantity: true,
              revisedQuantity: true,
              netAmount: true,
              originalBoqItemId: true,
              materialCost: true,
              laborCost: true,
              equipmentCost: true,
              subcontractCost: true,
              overhead: true,
            },
          },
        },
      },
      awardedBoqItems: {
        select: { id: true, itemCode: true, quantity: true },
      },
      billings: {
        where: { status: { in: ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] } },
        select: {
          billingType: true,
          currentBillingAmount: true,
          deductions: {
            select: {
              netAmountDue: true,
              retention: true,
              withholdingTax: true,
              vat: true,
              mobilizationAdvanceRecoupment: true,
              liquidatedDamages: true,
              backCharges: true,
              otherDeductions: true,
            },
          },
          payments: { select: { amountPaid: true, paymentStatus: true } },
        },
      },
      uboqCanonicalResourceAccounts: {
        select: {
          activeApprovedPrId: true,
          activeApprovedQty: true,
          targetResourceUnitCost: true,
          prrVersions: {
            orderBy: { versionNumber: 'asc' },
            select: {
              id: true,
              versionNumber: true,
              status: true,
              requiredQty: true,
              benchmarkUnitCost: true,
              workItemAllocations: {
                select: {
                  allocatedQty: true,
                  awardedBoqItemId: true,
                  phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
                },
              },
            },
          },
        },
      },
      uboqAgencyEstimateBaselines: {
        select: {
          estimateMaterialCost: true,
          estimateLaborCost: true,
          estimateEquipmentCost: true,
          phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
        },
      },
      uboqContractorTargetBudgets: {
        select: { id: true, supersedesId: true, targetTotalCost: true },
      },
      profitabilityPolicies: {
        where: { isActive: true },
        orderBy: { updatedAt: 'desc' },
        take: 1,
      },
      procurementBenchmarkItems: {
        select: { totalCost: true },
      },
      consolidatedBoqItems: {
        select: { totalCost: true },
      },
    } satisfies Prisma.ProjectSelect;

    const discoveredPortfolio = await listAuthorizedProjects(
      prisma,
      { userId: user.id, sessionVersion: user.sessionVersion ?? 0 },
      {
        previewRecent: true,
        fetchById: (pid) => prisma.project.findUnique({ where: { id: pid }, select: portfolioSelect }),
        fetchAllNonRls: () =>
          prisma.project.findMany({
            where: isSuperAdmin
              ? undefined
              : {
                  userAssignments: {
                    some: {
                      userId: user.id,
                      assignmentStatus: { in: ['active', 'ACTIVE'] },
                    },
                  },
                },
            orderBy: { contractAmount: 'desc' },
            select: portfolioSelect,
          }),
      }
    );
    const rawPortfolioCid = ((await cookies()).get('activeCompanyId')?.value || '').trim();
    const activePortfolioCid =
      rawPortfolioCid && !['ALL', 'ALL_COMPANIES'].includes(rawPortfolioCid.toUpperCase())
        ? rawPortfolioCid
        : null;
    const projects = [...discoveredPortfolio.projects]
      .filter((p: any) => !activePortfolioCid || p.companyId === activePortfolioCid)
      .sort((a, b) => (b.contractAmount || 0) - (a.contractAmount || 0));

    const result = projects.map((p: any) => {
      const totalVOs = (p.variationOrders || []).reduce((sum: number, vo: any) => sum + Number(vo.netVariationAmount || 0), 0);
      const revisedAmount = round2(Number(p.contractAmount || 0) + totalVOs);
      const vatRate = Number(p.vatRate ?? 12);
      const projPolRow = p.profitabilityPolicies?.[0] || null;
      const projPolicy = resolveEffectivePolicy(
        projPolRow
          ? {
              minTargetMarginPct: Number(projPolRow.minTargetMarginPct),
              maxTotalCostRatioPct: Number(projPolRow.maxTotalCostRatioPct),
              greenThresholdPct: Number(projPolRow.greenThresholdPct),
              amberThresholdPct: Number(projPolRow.amberThresholdPct),
              orangeThresholdPct: Number(projPolRow.orangeThresholdPct),
              redThresholdPct: Number(projPolRow.redThresholdPct),
              taxMode: projPolRow.taxMode,
              applicableVatRatePct: projPolRow.applicableVatRatePct != null ? Number(projPolRow.applicableVatRatePct) : vatRate,
            }
          : DEFAULT_OSIPI_PROFITABILITY_POLICY,
        vatRate
      );
      const revNetCalc = computeNetContractRevenue(revisedAmount, projPolicy.taxMode, projPolicy.applicableVatRatePct);
      const origNetCalc = computeNetContractRevenue(Number(p.contractAmount || 0), projPolicy.taxMode, projPolicy.applicableVatRatePct);

      const totalBilled = (p.billings || []).reduce((sum: number, b: any) => {
        const bType = String(b.billingType || 'PROGRESS').trim().toUpperCase().replace(/[\s-]+/g, '_');
        if (['DOWNPAYMENT', 'DOWN_PAYMENT', 'MOBILIZATION_ADVANCE', 'MOBILIZATION', 'ADVANCE_PAYMENT', 'RETENTION_RELEASE', 'RETENTION'].includes(bType)) {
          return sum;
        }
        return sum + Number(b.currentBillingAmount || 0);
      }, 0);
      const progress = revisedAmount > 0 ? (totalBilled / revisedAmount) * 100 : 0;

      // Authoritative Physical Materials Sub-Budget (NEVER display Awarded BOQ selling price as Materials!)
      const canonicalAccts = p.uboqCanonicalResourceAccounts || [];
      const decomposedMaterialsCost =
        canonicalAccts.length > 0
          ? round2(canonicalAccts.reduce((sum: number, a: any) => sum + Number(a.activeApprovedQty || 0) * Number(a.targetResourceUnitCost || 0), 0))
          : (p.procurementBenchmarkItems || []).length > 0
            ? round2((p.procurementBenchmarkItems || []).reduce((sum: number, b: any) => sum + Number(b.totalCost || 0), 0))
            : null;

      let forecastEac: number | null = null;
      let forecastProfit: number | null = null;
      let forecastMarginPct: number | null = null;
      let profitabilityHealthTier: string = canViewExecutiveProfitability ? 'INCOMPLETE' : 'RESTRICTED';

      if (canViewExecutiveProfitability) {
        const targets = p.uboqContractorTargetBudgets || [];
        const supersededIds = new Set(targets.map((t: any) => t.supersedesId).filter(Boolean));
        const activeTargets = targets.filter((t: any) => !supersededIds.has(t.id));
        const staticTarget = activeTargets.length > 0 ? activeTargets.reduce((s: number, t: any) => s + Number(t.targetTotalCost || 0), 0) : null;
        if (staticTarget !== null) {
          const bridgeItems = buildVariationOrderBridgeItems({
            approvedVariationOrders: p.variationOrders || [],
            awardedItems: p.awardedBoqItems || [],
            agencyBaselines: (p.uboqAgencyEstimateBaselines || []).map((b: any) => ({
              estimateMaterialCost: Number(b.estimateMaterialCost || 0),
              estimateLaborCost: Number(b.estimateLaborCost || 0),
              estimateEquipmentCost: Number(b.estimateEquipmentCost || 0),
              phaseLine: b.phaseLine,
            })),
            canonicalAccounts: canonicalAccts.map((a: any) => ({
              activeApprovedPrId: a.activeApprovedPrId,
              targetResourceUnitCost: Number(a.targetResourceUnitCost || 0),
              prrVersions: (a.prrVersions || []).map((pr: any) => ({
                id: pr.id,
                versionNumber: pr.versionNumber,
                status: pr.status,
                requiredQty: Number(pr.requiredQty || 0),
                benchmarkUnitCost: Number(pr.benchmarkUnitCost || 0),
                workItemAllocations: (pr.workItemAllocations || []).map((al: any) => ({
                  allocatedQty: Number(al.allocatedQty || 0),
                  awardedBoqItemId: al.awardedBoqItemId,
                  phaseLine: al.phaseLine,
                })),
              })),
            })),
          });
          const bridge =
            bridgeItems.length > 0
              ? computeVariationOrderCostBridge({
                  originalRevenueExVat: origNetCalc.netRevenue,
                  originalCostForecast: staticTarget,
                  taxMode: projPolicy.taxMode,
                  vatRatePct: projPolicy.applicableVatRatePct,
                  items: bridgeItems,
                })
              : null;
          forecastEac = round2(staticTarget + (bridge ? bridge.voNetCostDelta : 0));
          forecastProfit = round2(revNetCalc.netRevenue - forecastEac);
          forecastMarginPct = revNetCalc.netRevenue > 0 ? round2((forecastProfit / revNetCalc.netRevenue) * 100) : null;
          profitabilityHealthTier = evaluateProfitabilityHealthTier(forecastMarginPct, projPolicy, 'COMPLETE');
        }
      }

      // Omit raw executive target rows from returned portfolio DTO so PM payload never leaks them!
      const { uboqContractorTargetBudgets: _omitTargets, uboqAgencyEstimateBaselines: _omitAde, uboqCanonicalResourceAccounts: _omitCanon, ...safeProject } = p;
      return {
        ...safeProject,
        totalVOs: round2(totalVOs),
        revisedAmount,
        revisedNetRevenueExVat: revNetCalc.netRevenue,
        totalBilled: round2(totalBilled),
        progressPercentage: progress,
        consolidatedCost: decomposedMaterialsCost,
        hasDecomposedMaterials: decomposedMaterialsCost !== null,
        forecastEac,
        forecastProfit,
        forecastMarginPct,
        profitabilityHealthTier,
        // Default to GRAY risk if no score exists yet
        riskLevel: (p as any).projectValidationScore?.riskLevel || 'GRAY',
        validationConfidenceScore: (p as any).projectValidationScore?.validationConfidenceScore || 0,
      };
    });

    return result;
  } catch (error: any) {
    const publicErr = toPublicExecutiveError(error, 'Failed to get project portfolio');
    console.error('Error in getProjectPortfolio');
    throw publicErr;
  }
}
