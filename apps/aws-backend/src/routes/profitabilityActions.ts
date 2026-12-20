// @ts-nocheck
import { Router, Request, Response } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';

const prisma = backendPrisma;
const router = Router();

router.post('/getProjectProfitability', async (req: Request, res: Response) => {
  try {
    const userId = String((req as any).user?.id || req.headers['x-user-session'] || '').trim();
    const userRole = String((req as any).user?.role || '').trim();
    if (!userId) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED: Authenticated actor session is required.' });
    }

    const { projectId } = req.body || {};
    if (!projectId) {
      return res.status(400).json({ success: false, error: 'projectId is required.' });
    }

    await assertBackendProjectAccess(prisma, userId, userRole, projectId);

    // 1. Awarded BOQ items -> Contract Revenue
    const awardedItems = await prisma.awardedBOQItem.findMany({
      where: { projectId, status: 'APPROVED' },
    });
    const activeAwardedItems =
      awardedItems.length > 0 ? awardedItems : await prisma.awardedBOQItem.findMany({ where: { projectId } });

    const project = await prisma.project.findUniqueOrThrow({where:{id:projectId},include:{
      variationOrders:{where:{currentStatus:'APPROVED'}},
      procurementBenchmarkItems:{select:{totalCost:true}}
    }});
    const contractRevenue = project.contractAmount ? project.variationOrders.reduce((sum,v)=>
      sum+Number(v.additionalAmount || 0)-Number(v.deductiveAmount || 0),Number(project.contractAmount)) : activeAwardedItems.reduce((acc, item) => acc + Number(item.revisedContractAmount || item.totalCost || 0), 0);

    // 2. Procurement Benchmark BOQ -> Target Execution Cost
    const benchmarkItems = await prisma.consolidatedBOQItem.findMany({
      where: { projectId },
    });
    const targetExecutionCost = project.procurementBenchmarkItems.length ? project.procurementBenchmarkItems.reduce((sum,b)=>sum+Number(b.totalCost),0) : benchmarkItems.reduce((acc, item) => acc + Number(item.revisedTotalCost || item.totalCost || 0), 0);

    // 3. Actual Cost from ProjectCostLedger (approved entries) + approved direct/petty-cash expenses NOT mirrored in ProjectCostLedger
    const costLedger = await prisma.projectCostLedger.findMany({
      where: { projectId, approvalStatus: 'APPROVED' },
    });
    const ledgerCategories = new Set(costLedger.map((entry) => String(entry.costCategory || '').toUpperCase()));
    const approvedExpenses = await prisma.expense.findMany({
      where: { projectId, status: 'APPROVED' },
      select: { netAmount: true, amount: true, category: true, description: true },
    });
    const isMirroredSettlementExpense = (exp: { category?: string | null; description?: string | null }): boolean => {
      const cat = String(exp.category || '').toUpperCase();
      const desc = String(exp.description || '');
      if ((cat === 'SUBCONTRACT_PAYMENT' || cat === 'JOB_ORDER_PAYMENT') && ledgerCategories.has('SUBCONTRACT')) return true;
      if (cat === 'MATERIALS' && ledgerCategories.has('MATERIALS') && desc.startsWith('Payment to ') && desc.includes(' for PO: ')) {
        return true;
      }
      if (cat === 'PAYROLL' && ledgerCategories.has('LABOR_PAYROLL') && desc.startsWith('Payroll Funding Request ')) {
        return true;
      }
      return false;
    };
    const ledgerActualCost = costLedger.reduce((acc, entry) => acc + Number(entry.netAmount || 0), 0);
    const directExpenseCost = approvedExpenses
      .filter((e) => !isMirroredSettlementExpense(e))
      .reduce((acc, e) => acc + Number(e.netAmount || e.amount || 0), 0);
    const actualCostIncurred = ledgerActualCost + directExpenseCost;

    // 4. Open Committed Cost from CommitmentLedger NET of already-delivered approved ledger entries (zero double-counting!)
    const commitmentLedger = await prisma.commitmentLedger.findMany({
      where: { projectId, status: 'ACTIVE' },
    });
    const rawCommitted = commitmentLedger.reduce((acc, entry) => acc + Number(entry.remainingCommitment || 0), 0);
    const openPurchaseOrders = await prisma.purchaseOrder.findMany({
      where: {
        status: { in: ['APPROVED', 'ISSUED', 'PARTIAL_DELIVERY'] },
        OR: [{ mr: { projectId } }, { canvassForm: { projectId } }],
      },
      include: { items: { select: { quantity: true, deliveredApprovedQty: true, unitCost: true } } },
    });
    const openPoCommitment = openPurchaseOrders.reduce(
      (sum, po) =>
        sum +
        po.items.reduce(
          (lineSum, it) => lineSum + Math.max(0, Number(it.quantity || 0) - Number(it.deliveredApprovedQty || 0)) * Number(it.unitCost || 0),
          0
        ),
      0
    );
    // Avoid 200% double-counting: open commitments cannot exceed undelivered PO balance + non-PO commitments
    const committedCost = openPurchaseOrders.length > 0 ? openPoCommitment : Math.max(0, rawCommitted - ledgerActualCost);

    // 5. Metrics
    const targetProfit = contractRevenue - targetExecutionCost;
    const executionVariance = targetExecutionCost - actualCostIncurred;
    const realizedProfit = contractRevenue - actualCostIncurred;

    const totalExecutionCost = actualCostIncurred + committedCost;
    const veSavings = targetExecutionCost - totalExecutionCost;
    const isOverrun = veSavings < 0;

    const targetProfitMargin = contractRevenue > 0 ? (targetProfit / contractRevenue) * 100 : 0;
    const realizedProfitMargin = contractRevenue > 0 ? (realizedProfit / contractRevenue) * 100 : 0;

    // 6. Cash Flow Calculations (reconciled statuses: APPROVED + PARTIALLY_PAID + PAID billings; CLEARED + PAID payments!)
    const billings = await prisma.billing.findMany({
      where: {
        projectId,
        status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] },
      },
      include: { deductions: true },
    });
    const totalBilled = billings.reduce(
      (acc, b) => acc + Number(b.deductions?.[0]?.netAmountDue ?? b.currentBillingAmount ?? 0),
      0
    );

    const payments = await prisma.payment.findMany({
      where: {
        billing: { projectId },
        paymentStatus: { in: ['CLEARED', 'PAID'] },
      },
    });
    const totalCollected = payments.reduce((acc, p) => acc + Number(p.amountPaid || 0), 0);

    const uncollectedBilling = Math.max(0, totalBilled - totalCollected);
    const totalPayables = committedCost;
    const cashSurplus = totalCollected - actualCostIncurred;

    // 7. BOQ-Level Profitability
    const boqLevelDetails = activeAwardedItems.map((item) => {
      const itemActualCost = costLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.netAmount || 0), 0);

      const itemCommittedCost = commitmentLedger
        .filter((entry) => entry.awardedBoqItemId === item.id)
        .reduce((sum, entry) => sum + Number(entry.remainingCommitment || 0), 0);

      const totalItemExecutionCost = itemActualCost + itemCommittedCost;
      const awardedAmt = Number(item.revisedContractAmount || item.totalCost || 0);
      const itemProfit = awardedAmt - totalItemExecutionCost;

      return {
        id: item.id,
        itemCode: item.itemCode,
        description: item.description,
        awardedAmount: awardedAmt,
        actualCost: totalItemExecutionCost,
        variance: itemProfit,
        status: itemProfit >= 0 ? 'PROFITABLE' : 'OVERRUN',
      };
    });

    return res.json({
      success: true,
      data: {
        contractRevenue,
        targetExecutionCost,
        actualCostIncurred,
        committedCost,
        totalExecutionCost,
        targetProfit,
        executionVariance,
        realizedProfit,
        veSavings,
        isOverrun,
        targetProfitMargin,
        realizedProfitMargin,
        cashFlow: {
          totalBilled,
          totalCollected,
          uncollectedBilling,
          totalPayables,
          cashSurplus,
        },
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
