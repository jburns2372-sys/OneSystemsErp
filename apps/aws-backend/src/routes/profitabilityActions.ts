// @ts-nocheck
import { Router, Request, Response } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';
import {
  computeCanonicalProjectProfitability,
  isNonMaterialWorkActivityLabel,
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
    ] = await Promise.all([
      prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        include: {
          variationOrders: { where: { currentStatus: 'APPROVED' } },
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
          include: { prrVersions: { orderBy: { versionNumber: 'asc' } } },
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
    const contractorTargetDirectCost = activeTargetRows.reduce((s, t) => s + Number(t.targetDirectCostAmt || 0), 0);
    const contractorTargetTotalCost = activeTargetRows.reduce((s, t) => s + Number(t.targetTotalCost || 0), 0);
    const contractorTargetRestrictedByRole =
      activeTargetRows.length === 0 && !EXECUTIVE_TARGET_BUDGET_ROLES.has(userRole);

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
      vatRatePct,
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
      contractorTargetRowCount: activeTargetRows.length,
      contractorTargetRestrictedByRole,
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

    // Per-WBS / BOQ-Level Profitability (Consistent Ex-VAT Basis + ADE & Contractor Target breakdown!)
    const adeByAwardedId = new Map<string, number>();
    for (const b of agencyBaselines) {
      const aid = b.phaseLine?.awardedBoqItemId;
      if (aid) adeByAwardedId.set(aid, (adeByAwardedId.get(aid) || 0) + Number(b.estimatedDirectCost || 0));
    }
    const targetByAwardedId = new Map<string, number>();
    for (const t of activeTargetRows) {
      const aid = t.phaseLine?.awardedBoqItemId;
      if (aid) targetByAwardedId.set(aid, (targetByAwardedId.get(aid) || 0) + Number(t.targetTotalCost || 0));
    }

    const boqLevelDetails = activeAwardedItems.map((item) => {
      const itemActualCost = costLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.netAmount || 0), 0);
      const itemCommittedCost = commitmentLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.remainingCommitment || 0), 0);

      const awardedGross = Number(item.revisedContractAmount || item.totalCost || 0);
      const awardedExVat = stripVat(awardedGross, vatRatePct);
      const itemAde = round2(adeByAwardedId.get(item.id) || 0);
      const itemTarget = targetByAwardedId.has(item.id) ? round2(targetByAwardedId.get(item.id)!) : null;
      const eacItem = itemTarget !== null ? round2(Math.max(itemTarget, itemActualCost + itemCommittedCost)) : null;
      const forecastVariance = eacItem !== null ? round2(awardedExVat - eacItem) : round2(awardedExVat - (itemActualCost + itemCommittedCost));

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
        status: forecastVariance >= 0 ? 'PROFITABLE' : 'OVERRUN',
      };
    });

    return res.json({
      success: true,
      data: {
        ...result,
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
