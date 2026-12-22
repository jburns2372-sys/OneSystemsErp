// @ts-nocheck
import { Router, Request, Response } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';
import {
  buildVariationOrderBridgeItems,
  computeCanonicalProjectProfitability,
  DEFAULT_OSIPI_PROFITABILITY_POLICY,
  evaluateProfitabilityHealthTier,
  isNonMaterialWorkActivityLabel,
  resolveEffectivePolicy,
  round2,
  stripVat,
} from '../lib/uboq/costIntegrityEngine';

const prisma = backendPrisma;
const router = Router();

const EXECUTIVE_TARGET_BUDGET_ROLES = new Set([
  'SUPER_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'FINANCE_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'COMMERCIAL_DIRECTOR',
  'CHIEF_ESTIMATOR',
  'PROJECT_DIRECTOR',
  'FINANCE_OFFICER',
]);

router.post('/getProjectProfitability', async (req: Request, res: Response) => {
  try {
    const userId = String((req as any).user?.id || req.headers['x-user-session'] || '').trim();
    const userRole = String((req as any).user?.role || '').trim().toUpperCase();
    if (!userId) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED: Authenticated actor session is required.' });
    }

    const { projectId } = req.body || {};
    if (!projectId) {
      return res.status(400).json({ success: false, error: 'projectId is required.' });
    }

    await assertBackendProjectAccess(prisma, userId, userRole, projectId);

    const [
      actorUserRow,
      project,
      awardedItemsRaw,
      agencyBaselines,
      contractorTargetRows,
      canonicalAccounts,
      benchmarkItems,
      costLedger,
      approvedExpenses,
      pettyCashExpenses,
      payrollRows,
      subcontractPackages,
      subcontractBillings,
      openPurchaseOrders,
      accomplishments,
      billings,
      payments,
      commitmentLedger,
      policyRows,
      scenarioRows,
    ] = await Promise.all([
      prisma.user
        .findUnique({ where: { id: userId }, select: { role: true } })
        .catch(() => null),
      prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        include: {
          variationOrders: {
            where: { currentStatus: 'APPROVED' },
            include: { items: true },
          },
        },
      }),
      prisma.awardedBOQItem.findMany({
        where: { projectId },
        orderBy: { itemCode: 'asc' },
      }),
      prisma.uboqAgencyEstimateBaseline
        .findMany({
          where: { projectId },
          include: { phaseLine: { select: { itemCode: true, awardedBoqItemId: true } } },
        })
        .catch(() => []),
      prisma.uboqContractorTargetBudget
        .findMany({
          where: { projectId },
          include: { phaseLine: { select: { itemCode: true, awardedBoqItemId: true } } },
        })
        .catch(() => []),
      prisma.uboqCanonicalResourceAccount
        .findMany({
          where: { projectId },
          include: {
            prrVersions: {
              orderBy: { versionNumber: 'asc' },
              include: {
                workItemAllocations: {
                  include: {
                    phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
                  },
                },
              },
            },
          },
        })
        .catch(() => []),
      prisma.procurementBenchmarkItem
        .findMany({
          where: { projectId },
          select: { id: true, totalCost: true },
        })
        .catch(() => []),
      prisma.projectCostLedger.findMany({
        where: { projectId, approvalStatus: 'APPROVED' },
      }),
      prisma.expense.findMany({
        where: {
          projectId,
          OR: [{ status: 'APPROVED' }, { receiptRef: { startsWith: 'PC-' } }],
        },
        select: { id: true, netAmount: true, amount: true, category: true, description: true, receiptRef: true, status: true },
      }),
      prisma.pettyCashExpense
        .findMany({
          where: { account: { projectId }, status: { in: ['APPROVED', 'LIQUIDATED'] } },
          select: { id: true, amount: true, expenseId: true },
        })
        .catch(() => []),
      prisma.payroll
        .findMany({
          where: {
            OR: [{ projectId }, { payrollPeriod: { projectId } }],
            AND: [
              {
                OR: [
                  { paymentStatus: { in: ['APPROVED', 'PAID'] } },
                  { payrollPeriod: { status: { in: ['APPROVED', 'PAID', 'POSTED'] } } },
                ],
              },
            ],
          },
          select: { id: true, grossPay: true, netPay: true },
        })
        .catch(() => []),
      prisma.subcontractPackage
        .findMany({
          where: { projectId, status: { in: ['APPROVED', 'ACTIVE', 'COMPLETED'] } },
          select: { id: true, contractAmount: true },
        })
        .catch(() => []),
      prisma.subcontractBilling
        .findMany({
          where: {
            projectId,
            OR: [
              { approvalStatus: 'APPROVED' },
              { status: { in: ['APPROVED_FOR_PAYMENT', 'PAID'] } },
            ],
          },
          select: { id: true, currentGross: true, retentionDeduction: true, netPayable: true, billingNumber: true },
        })
        .catch(() => []),
      prisma.purchaseOrder.findMany({
        where: {
          status: { in: ['APPROVED', 'ISSUED', 'PARTIAL_DELIVERY'] },
          OR: [{ mr: { projectId } }, { canvassForm: { projectId } }],
        },
        include: { items: { select: { quantity: true, deliveredApprovedQty: true, unitCost: true } } },
      }),
      prisma.accomplishment
        .findMany({
          where: { projectId, status: 'APPROVED' },
          select: { approvedAmount: true },
        })
        .catch(() => []),
      prisma.billing.findMany({
        where: {
          projectId,
          status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] },
        },
        include: { deductions: true },
      }),
      prisma.payment.findMany({
        where: {
          billing: { projectId },
          paymentStatus: { in: ['CLEARED', 'PAID'] },
        },
      }),
      prisma.commitmentLedger.findMany({
        where: { projectId, status: 'ACTIVE' },
      }),
      prisma
        .$transaction(async (tx: any) =>
          tx.$queryRaw`
            SELECT id, "projectId", "policyScope", "policyName",
                   "minTargetMarginPct"::float8 AS "minTargetMarginPct",
                   "maxTotalCostRatioPct"::float8 AS "maxTotalCostRatioPct",
                   "greenThresholdPct"::float8 AS "greenThresholdPct",
                   "amberThresholdPct"::float8 AS "amberThresholdPct",
                   "orangeThresholdPct"::float8 AS "orangeThresholdPct",
                   "redThresholdPct"::float8 AS "redThresholdPct",
                   "taxMode",
                   "applicableVatRatePct"::float8 AS "applicableVatRatePct",
                   "profitDefinition",
                   "indirectOverheadPctRef"::float8 AS "indirectOverheadPctRef",
                   "adminAllocationPctRef"::float8 AS "adminAllocationPctRef",
                   "contingencyPctRef"::float8 AS "contingencyPctRef"
            FROM public."ProjectProfitabilityPolicy"
            WHERE "isActive" = true
              AND ("projectId" = ${projectId} OR ("projectId" IS NULL AND "policyScope" = 'COMPANY_DEFAULT'))
            ORDER BY "updatedAt" DESC
          `
        )
        .catch(() => []),
      prisma
        .$transaction(async (tx: any) =>
          tx.$queryRaw`
            SELECT id, "projectId", "scenarioCode", "scenarioName", "scenarioType", "isSynthetic",
                   "versionNumber", status,
                   "netRevenueBasis"::float8 AS "netRevenueBasis",
                   "materialsBudget"::float8 AS "materialsBudget",
                   "directLaborBudget"::float8 AS "directLaborBudget",
                   "equipmentBudget"::float8 AS "equipmentBudget",
                   "subcontractBudget"::float8 AS "subcontractBudget",
                   "otherDirectBudget"::float8 AS "otherDirectBudget",
                   "totalDirectCost"::float8 AS "totalDirectCost",
                   "projectOverheadBudget"::float8 AS "projectOverheadBudget",
                   "administrationBudget"::float8 AS "administrationBudget",
                   "contingencyBudget"::float8 AS "contingencyBudget",
                   "otherIndirectBudget"::float8 AS "otherIndirectBudget",
                   "totalIndirectCost"::float8 AS "totalIndirectCost",
                   "totalBudgetedCost"::float8 AS "totalBudgetedCost",
                   "targetProfit"::float8 AS "targetProfit",
                   "targetMarginPct"::float8 AS "targetMarginPct",
                   "targetMarkupPct"::float8 AS "targetMarkupPct",
                   "assumptionsJson"
            FROM public."ProjectCostScenario"
            WHERE "projectId" = ${projectId} AND status = 'ACTIVE_SCENARIO'
            ORDER BY "versionNumber" DESC, "createdAt" DESC
          `
        )
        .catch(() => []),
    ]);

    const approvedAwarded = awardedItemsRaw.filter((i) => i.status === 'APPROVED');
    const activeAwardedItems = approvedAwarded.length > 0 ? approvedAwarded : awardedItemsRaw;

    const vatRatePct = Number(project.vatRate ?? 12);
    const originalContractGross = Number(
      project.contractAmount || activeAwardedItems.reduce((s, i) => s + Number(i.totalCost || 0), 0)
    );
    const approvedVoAdditiveGross = project.variationOrders.reduce((s, v) => s + Number(v.additionalAmount || 0), 0);
    const approvedVoDeductiveGross = project.variationOrders.reduce((s, v) => s + Number(v.deductiveAmount || 0), 0);

    // Layer B — Agency Direct Estimate
    const agencyMaterialsCost = agencyBaselines.reduce((s, b) => s + Number(b.estimateMaterialCost || 0), 0);
    const agencyLaborCost = agencyBaselines.reduce((s, b) => s + Number(b.estimateLaborCost || 0), 0);
    const agencyEquipmentCost = agencyBaselines.reduce((s, b) => s + Number(b.estimateEquipmentCost || 0), 0);
    const agencyDirectEstimateTotal = agencyBaselines.reduce((s, b) => s + Number(b.estimatedDirectCost || 0), 0);
    const materialBearingWbsCount = agencyBaselines.filter((b) => Number(b.estimateMaterialCost || 0) > 0).length;

    // Layer C — Contractor Target Budget (latest non-superseded revision per phaseLine or project)
    const supersededTargetIds = new Set(
      contractorTargetRows.map((t) => t.supersedesId).filter(Boolean)
    );
    const activeTargetRows = contractorTargetRows.filter((t) => !supersededTargetIds.has(t.id));
    const resolvedActorRole = String(actorUserRow?.role || userRole || '').trim().toUpperCase();
    const isExecutiveActor = EXECUTIVE_TARGET_BUDGET_ROLES.has(resolvedActorRole);
    const contractorTargetDirectCost = isExecutiveActor
      ? activeTargetRows.reduce((s, t) => s + Number(t.targetDirectCostAmt || 0), 0)
      : 0;
    const contractorTargetTotalCost = isExecutiveActor
      ? activeTargetRows.reduce((s, t) => s + Number(t.targetTotalCost || 0), 0)
      : 0;
    const contractorTargetRestrictedByRole = !isExecutiveActor;

    // Resolve active Profitability Policy (project override -> company default -> OSIPI 20% fallback)
    const projectPolicyRow = (policyRows || []).find((p: any) => p.projectId === projectId);
    const companyPolicyRow = (policyRows || []).find((p: any) => p.projectId === null && p.policyScope === 'COMPANY_DEFAULT');
    const selectedPolicyRow = projectPolicyRow || companyPolicyRow || null;
    const effectivePolicy = resolveEffectivePolicy(
      selectedPolicyRow
        ? {
            policyName: selectedPolicyRow.policyName,
            policyScope: selectedPolicyRow.policyScope,
            minTargetMarginPct: Number(selectedPolicyRow.minTargetMarginPct),
            maxTotalCostRatioPct: Number(selectedPolicyRow.maxTotalCostRatioPct),
            greenThresholdPct: Number(selectedPolicyRow.greenThresholdPct),
            amberThresholdPct: Number(selectedPolicyRow.amberThresholdPct),
            orangeThresholdPct: Number(selectedPolicyRow.orangeThresholdPct),
            redThresholdPct: Number(selectedPolicyRow.redThresholdPct),
            taxMode: selectedPolicyRow.taxMode,
            applicableVatRatePct:
              selectedPolicyRow.applicableVatRatePct !== null && selectedPolicyRow.applicableVatRatePct !== undefined
                ? Number(selectedPolicyRow.applicableVatRatePct)
                : vatRatePct,
            profitDefinition: selectedPolicyRow.profitDefinition,
            indirectOverheadPctRef: Number(selectedPolicyRow.indirectOverheadPctRef),
            adminAllocationPctRef: Number(selectedPolicyRow.adminAllocationPctRef),
            contingencyPctRef: Number(selectedPolicyRow.contingencyPctRef),
          }
        : DEFAULT_OSIPI_PROFITABILITY_POLICY,
      vatRatePct
    );

    // Independent Variation Order Cost Bridge (executive-only; reconstructed from explicit VO cost fields or PRR v1->v2 + DUPA)
    const voBridgeItems = isExecutiveActor
      ? buildVariationOrderBridgeItems({
          approvedVariationOrders: project.variationOrders || [],
          awardedItems: activeAwardedItems,
          agencyBaselines,
          canonicalAccounts,
        })
      : [];

    // Separately Versioned Training / Recovery Scenarios (strictly executive-only — stripped completely for non-exec!)
    const mappedScenarios = isExecutiveActor
      ? (scenarioRows || []).map((sc: any) => {
          const marginPct = Number(sc.targetMarginPct || 0);
          return {
            id: sc.id,
            scenarioCode: sc.scenarioCode,
            scenarioName: sc.scenarioName,
            scenarioType: sc.scenarioType,
            isSynthetic: Boolean(sc.isSynthetic),
            versionNumber: Number(sc.versionNumber || 1),
            status: sc.status,
            netRevenueBasis: Number(sc.netRevenueBasis || 0),
            materialsBudget: Number(sc.materialsBudget || 0),
            directLaborBudget: Number(sc.directLaborBudget || 0),
            equipmentBudget: Number(sc.equipmentBudget || 0),
            subcontractBudget: Number(sc.subcontractBudget || 0),
            otherDirectBudget: Number(sc.otherDirectBudget || 0),
            totalDirectCost: Number(sc.totalDirectCost || 0),
            projectOverheadBudget: Number(sc.projectOverheadBudget || 0),
            administrationBudget: Number(sc.administrationBudget || 0),
            contingencyBudget: Number(sc.contingencyBudget || 0),
            otherIndirectBudget: Number(sc.otherIndirectBudget || 0),
            totalIndirectCost: Number(sc.totalIndirectCost || 0),
            totalBudgetedCost: Number(sc.totalBudgetedCost || 0),
            targetProfit: Number(sc.targetProfit || 0),
            targetMarginPct: marginPct,
            targetMarkupPct: Number(sc.targetMarkupPct || 0),
            healthTier: evaluateProfitabilityHealthTier(marginPct, effectivePolicy, 'COMPLETE'),
            assumptions: sc.assumptionsJson && typeof sc.assumptionsJson === 'object' ? sc.assumptionsJson : undefined,
          };
        })
      : [];

    // Layer D & E — Master Materials List & Consumption vs Warehouse Inventory Asset
    let masterMaterialsOriginalAgency = 0;
    let masterMaterialsRevisedAgency = 0;
    let masterMaterialsOriginalTarget = 0;
    let masterMaterialsRevisedTarget = 0;
    let uboqMaterialsConsumedCost = 0;
    let uboqMaterialsDeliveredGross = 0;
    let uboqWarehouseInventoryAsset = 0;
    const suspectedWorkActivityNamesInMml: string[] = [];

    for (const acct of canonicalAccounts) {
      const sorted = [...(acct.prrVersions || [])].sort((a, b) => a.versionNumber - b.versionNumber);
      const v1 = sorted.find((p) => p.versionNumber === 1) || sorted[0];
      const active =
        sorted.find((p) => p.id === acct.activeApprovedPrId) ||
        [...sorted].reverse().find((p) => p.status === 'APPROVED') ||
        sorted[sorted.length - 1];
      const origQty = Number(v1?.requiredQty ?? acct.activeApprovedQty ?? 0);
      const revQty = Number(active?.requiredQty ?? acct.activeApprovedQty ?? 0);
      const agencyRate = Number(active?.benchmarkUnitCost ?? v1?.benchmarkUnitCost ?? 0);
      const targetRate = Number(acct.targetResourceUnitCost || agencyRate);

      masterMaterialsOriginalAgency += origQty * agencyRate;
      masterMaterialsRevisedAgency += revQty * agencyRate;
      masterMaterialsOriginalTarget += origQty * targetRate;
      masterMaterialsRevisedTarget += revQty * targetRate;

      uboqMaterialsConsumedCost += Number(acct.consumedIssuedQty || 0) * targetRate;
      uboqMaterialsDeliveredGross += Number(acct.deliveredReceivedQty || 0) * targetRate;
      uboqWarehouseInventoryAsset += Number(acct.availablePhysicalStockQty || 0) * targetRate;

      if (isNonMaterialWorkActivityLabel(acct.resourceDescription)) {
        suspectedWorkActivityNamesInMml.push(acct.resourceDescription);
      }
    }

    const procurementBenchmarkTotal = benchmarkItems.reduce((s, b) => s + Number(b.totalCost || 0), 0);

    // Layer F — Recognized Actual Cost (Zero Double-Counting!)
    const ledgerByCat = (cat: string) =>
      costLedger
        .filter((e) => String(e.costCategory || '').toUpperCase() === cat)
        .reduce((s, e) => s + Number(e.netAmount || 0), 0);

    const ledgerMaterials = ledgerByCat('MATERIALS');
    const ledgerLabor = ledgerByCat('LABOR_PAYROLL');
    const ledgerSubcontract = ledgerByCat('SUBCONTRACT');
    const ledgerEquipment = ledgerByCat('EQUIPMENT') + ledgerByCat('EQUIPMENT_MAINTENANCE');

    // Consumption-based material cost on UBOQ projects; fallback to ledger deliveries only on non-UBOQ projects
    const materialsConsumedCost =
      canonicalAccounts.length > 0 ? round2(uboqMaterialsConsumedCost) : round2(ledgerMaterials);
    const materialsDeliveredGross =
      canonicalAccounts.length > 0 ? round2(uboqMaterialsDeliveredGross) : round2(ledgerMaterials);
    const warehouseInventoryAsset =
      canonicalAccounts.length > 0 ? round2(uboqWarehouseInventoryAsset) : 0;

    // Payroll: gross payroll (deduplicated against ProjectCostLedger LABOR_PAYROLL)
    const payrollGrossTotal = payrollRows.reduce((s, p) => s + Number(p.grossPay || p.netPay || 0), 0);
    const laborPayrollCost = round2(Math.max(payrollGrossTotal, ledgerLabor));

    // Subcontracting: certified gross (deduplicated against ProjectCostLedger SUBCONTRACT & Expense SUBCONTRACT_PAYMENT)
    const subconBillingGross = subcontractBillings.reduce((s, sb) => s + Number(sb.currentGross || 0), 0);
    const subcontractRetentionPayable = subcontractBillings.reduce(
      (s, sb) => s + Number(sb.retentionDeduction || 0),
      0
    );
    const subcontractCertifiedGross = round2(
      subconBillingGross > 0 ? subconBillingGross : ledgerSubcontract
    );

    // Equipment: utilization + maintenance
    const equipmentCost = round2(ledgerEquipment);

    // Petty cash liquidated (deduplicated against Expense by expenseId; replenishments excluded!)
    const linkedPettyCashExpenseIds = new Set(
      pettyCashExpenses.map((pc) => pc.expenseId).filter(Boolean)
    );
    const pettyCashLiquidatedCost = round2(
      pettyCashExpenses.reduce((s, pc) => s + Number(pc.amount || 0), 0)
    );

    // Direct approved expenses strictly excluding mirrored PO/Subcontract/Payroll/PettyCash settlements
    const isMirroredSettlementExpense = (exp: {
      id: string;
      category?: string | null;
      description?: string | null;
      receiptRef?: string | null;
    }): boolean => {
      if (linkedPettyCashExpenseIds.has(exp.id)) return true;
      const cat = String(exp.category || '').toUpperCase();
      const desc = String(exp.description || '');
      const ref = String(exp.receiptRef || '').toUpperCase();
      if (cat === 'SUBCONTRACT_PAYMENT' || cat === 'JOB_ORDER_PAYMENT') {
        return subcontractCertifiedGross > 0 || ledgerSubcontract > 0;
      }
      if (
        cat === 'MATERIALS' &&
        (desc.includes(' for PO: ') || ref.startsWith('PV-') || desc.startsWith('Payment to ') || desc.startsWith('Simulated Release to '))
      ) {
        return materialsDeliveredGross > 0 || ledgerMaterials > 0;
      }
      if (cat === 'PAYROLL' && (desc.startsWith('Payroll Funding Request ') || laborPayrollCost > 0)) {
        return true;
      }
      if (cat === 'PETTY_CASH_REPLENISHMENT' || /replenishment/i.test(desc)) {
        return true;
      }
      return false;
    };

    const otherDirectExpenses = round2(
      approvedExpenses
        .filter((e) => !isMirroredSettlementExpense(e))
        .reduce((s, e) => s + Number(e.netAmount || e.amount || 0), 0)
    );

    // Open Commitments (Undelivered POs + Uncertified Subcontract Package Balances)
    const openPoCommitment = round2(
      openPurchaseOrders.reduce(
        (sum, po) =>
          sum +
          po.items.reduce(
            (lineSum, it) =>
              lineSum +
              Math.max(0, Number(it.quantity || 0) - Number(it.deliveredApprovedQty || 0)) *
                Number(it.unitCost || 0),
            0
          ),
        0
      )
    );
    const totalSubcontractContractAmt = subcontractPackages.reduce(
      (s, sp) => s + Number(sp.contractAmount || 0),
      0
    );
    const openSubcontractCommitment = round2(
      Math.max(0, totalSubcontractContractAmt - subcontractCertifiedGross)
    );

    // Billing, Collections, Retention & CWT
    const totalBilledGross = round2(
      billings.reduce((acc, b) => acc + Number(b.currentBillingAmount || 0), 0)
    );
    const totalBilledNetReceivable = round2(
      billings.reduce(
        (acc, b) => acc + Number(b.deductions?.[0]?.netAmountDue ?? b.currentBillingAmount ?? 0),
        0
      )
    );
    const clientRetentionReceivable = round2(
      billings.reduce((acc, b) => acc + Number(b.deductions?.[0]?.retention ?? 0), 0)
    );
    const clientWithholdingTaxCredit = round2(
      billings.reduce((acc, b) => acc + Number(b.deductions?.[0]?.withholdingTax ?? 0), 0)
    );
    const totalCollectedCash = round2(
      payments.reduce((acc, p) => acc + Number(p.amountPaid || 0), 0)
    );
    const earnedAccomplishmentGross = round2(
      accomplishments.reduce((s, a) => s + Number(a.approvedAmount || 0), 0)
    );

    const result = computeCanonicalProjectProfitability({
      projectId,
      uboqGovernanceEnabled: Boolean(project.uboqGovernanceEnabled),
      vatRatePct: effectivePolicy.applicableVatRatePct,
      taxMode: effectivePolicy.taxMode,
      policy: effectivePolicy,
      originalContractGross,
      approvedVoAdditiveGross,
      approvedVoDeductiveGross,
      earnedAccomplishmentGross,
      agencyMaterialsCost,
      agencyLaborCost,
      agencyEquipmentCost,
      agencyDirectEstimateTotal,
      agencyBaselineRowCount: agencyBaselines.length,
      contractorTargetDirectCost,
      contractorTargetTotalCost,
      contractorTargetRowCount: isExecutiveActor ? activeTargetRows.length : 0,
      contractorTargetRestrictedByRole,
      voBridgeItems,
      voCostsAlreadyBakedInTarget: false,
      scenarios: mappedScenarios,
      masterMaterialsOriginalAgency,
      masterMaterialsRevisedAgency,
      masterMaterialsOriginalTarget,
      masterMaterialsRevisedTarget,
      canonicalMaterialCount: canonicalAccounts.length,
      materialBearingWbsCount,
      procurementBenchmarkCount: benchmarkItems.length,
      procurementBenchmarkTotal,
      actualCosts: {
        materialsConsumedCost,
        materialsDeliveredGross,
        warehouseInventoryAsset,
        laborPayrollCost,
        subcontractCertifiedGross,
        subcontractRetentionPayable,
        equipmentCost,
        pettyCashLiquidatedCost,
        otherDirectExpenses,
      },
      openPoCommitment,
      openSubcontractCommitment,
      totalBilledGross,
      totalBilledNetReceivable,
      totalCollectedCash,
      clientRetentionReceivable,
      clientWithholdingTaxCredit,
      suspectedWorkActivityNamesInMml,
    });

    // Strict Section 14 Confidentiality Stripping: non-executive payloads MUST contain ZERO target cost/profit/markup/scenario values!
    const sanitizedResult = isExecutiveActor
      ? result
      : {
          ...result,
          contractorTargetBudget: {
            directCost: 0,
            indirectAndOverhead: 0,
            fullCostTarget: null,
            available: false,
            restrictedByRole: true,
          },
          variationOrderBridge: null,
          scenarios: [],
          targetProfit: null,
          targetMarginPct: null,
          targetMarkupPct: null,
          forecastProfit: null,
          forecastMarginPct: null,
          forecastMarkupPct: null,
          staticBaselineEac: null,
          staticBaselineProfit: null,
          staticBaselineMarginPct: null,
          estimateAtCompletionEac: null,
          uncommittedEtc: null,
          executionVarianceVsTarget: null,
          budgetRemainingVsTarget: null,
          targetExecutionCost: 0,
          targetProfitMargin: 0,
          veSavings: 0,
          policyMetrics: {
            maxAllowableTotalCost: null,
            minRequiredTargetProfit: null,
            forecastMarginPct: null,
            forecastMarkupPct: null,
            targetMarginPct: null,
            targetMarkupPct: null,
            forecastCostRatioPct: null,
            profitShortfall: null,
            requiredCostRecovery: null,
            meetsMarginPolicy: null,
            availableContingency: null,
            remainingSpendingCapacity: null,
          },
        };

    // Per-WBS / BOQ-Level Profitability (Consistent Ex-VAT Basis + ADE & Contractor Target breakdown!)
    const adeByAwardedId = new Map<string, number>();
    for (const b of agencyBaselines) {
      const aid = b.phaseLine?.awardedBoqItemId;
      if (aid) adeByAwardedId.set(aid, (adeByAwardedId.get(aid) || 0) + Number(b.estimatedDirectCost || 0));
    }
    const targetByAwardedId = new Map<string, number>();
    if (isExecutiveActor) {
      for (const t of activeTargetRows) {
        const aid = t.phaseLine?.awardedBoqItemId;
        if (aid) targetByAwardedId.set(aid, (targetByAwardedId.get(aid) || 0) + Number(t.targetTotalCost || 0));
      }
    }

    const boqLevelDetails = activeAwardedItems.map((item) => {
      const itemActualCost = costLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.netAmount || 0), 0);
      const itemCommittedCost = commitmentLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.remainingCommitment || 0), 0);

      const awardedGross = Number(
        item.revisedContractAmount !== null && item.revisedContractAmount !== undefined && Number(item.approvedClientVoQuantity || 0) !== 0
          ? item.revisedContractAmount
          : item.revisedContractAmount || item.totalCost || 0
      );
      const awardedExVat = stripVat(awardedGross, effectivePolicy.applicableVatRatePct);
      const itemAde = round2(adeByAwardedId.get(item.id) || 0);
      const itemTarget = isExecutiveActor && targetByAwardedId.has(item.id) ? round2(targetByAwardedId.get(item.id)!) : null;
      const eacItem = itemTarget !== null ? round2(Math.max(itemTarget, itemActualCost + itemCommittedCost)) : null;
      const forecastVariance = isExecutiveActor
        ? eacItem !== null
          ? round2(awardedExVat - eacItem)
          : round2(awardedExVat - (itemActualCost + itemCommittedCost))
        : null;

      return {
        id: item.id,
        itemCode: item.itemCode,
        description: item.description,
        awardedGross,
        awardedAmount: awardedExVat,
        agencyDirectEstimate: itemAde,
        contractorTargetCost: itemTarget,
        actualCost: round2(itemActualCost + itemCommittedCost),
        variance: forecastVariance,
        status: !isExecutiveActor ? 'ROLE_SCOPED' : (forecastVariance ?? 0) >= 0 ? 'PROFITABLE' : 'OVERRUN',
      };
    });

    return res.json({
      success: true,
      data: {
        ...sanitizedResult,
        boqLevelDetails,
      },
    });
  } catch (error: any) {
    console.error('Profitability fetch error (AWS):', error);
    const msg = error?.message || 'An unexpected error occurred.';
    const status = /UBOQ_PBAC|FORBIDDEN|DENIED/i.test(msg) ? 403 : /UNAUTHORIZED/i.test(msg) ? 401 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

export default router;
