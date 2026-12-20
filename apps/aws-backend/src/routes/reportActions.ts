// @ts-nocheck
import { Router } from 'express';
import { backendPrisma } from '../lib/prismaRls';
const prisma = backendPrisma;

const router = Router();
const GLOBAL_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS']);

function requireVerifiedActor(req: any) {
  const userId = String(req.user?.id || req.headers['x-user-session'] || '').trim();
  if (!userId) {
    throw Object.assign(new Error('UNAUTHORIZED: Authenticated actor session is required'), { statusCode: 401 });
  }
  return userId;
}

async function getUserAuthDetails(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true },
  });
  if (!user || String(user.status || '').toUpperCase() !== 'ACTIVE') {
    throw Object.assign(new Error('UNAUTHORIZED: Active user session required'), { statusCode: 401 });
  }
  const isSuperAdmin = GLOBAL_ADMIN_ROLES.has(String(user.role || '').toUpperCase());
  return { user, isSuperAdmin };
}

function getProjectFilter(isSuperAdmin: boolean, userId: string, activeProjectId: string | null) {
  const filter: any = {};
  if (!isSuperAdmin) {
    filter.OR = [
      { managerId: userId },
      { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
    ];
  }
  if (activeProjectId) {
    filter.id = activeProjectId;
  }
  return filter;
}

// AWS Express endpoint for getFinancialReport (P0 hardened: verified actor only, project-scoped payables)
router.post('/getFinancialReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;

    const { isSuperAdmin } = await getUserAuthDetails(userId);
    const projectFilter = getProjectFilter(isSuperAdmin, userId, activeProjectId);

    const projects = await prisma.project.findMany({
      where: projectFilter,
      select: {
        id: true,
        name: true,
        contractAmount: true,
        status: true,
        expenses: { where: { status: 'APPROVED' }, select: { amount: true, netAmount: true, category: true } },
        projectCostLedgers: {
          where: { approvalStatus: 'APPROVED' },
          select: { netAmount: true, costCategory: true },
        },
      },
    });

    const allowedProjectIds = projects.map((p) => p.id);

    // Strictly scope unpaid AccountsPayable balances to the actor's accessible projects (NEVER sum completed/paid POs!)
    const openPayables = allowedProjectIds.length > 0
      ? await prisma.accountsPayable.findMany({
          where: {
            status: { in: ['PENDING', 'PARTIALLY_PAID', 'ACCRUED'] },
            po: {
              OR: [
                { mr: { projectId: { in: allowedProjectIds } } },
                { canvassForm: { projectId: { in: allowedProjectIds } } },
              ],
            },
          },
          select: { amount: true, paidAmount: true },
        })
      : [];
    const globalOutstandingPayables = openPayables.reduce(
      (sum, ap) => sum + Math.max(0, Number(ap.amount || 0) - Number(ap.paidAmount || 0)),
      0
    );

    const report = projects.map((p) => {
      const ledgerRows = p.projectCostLedgers || [];
      const ledgerTotal = ledgerRows.reduce((sum, l) => sum + Number(l.netAmount || 0), 0);
      const ledgerCategories = new Set(ledgerRows.map((l) => String(l.costCategory || '').toUpperCase()));
      const isMirroredByLedger = (expCategory: string): boolean => {
        const cat = String(expCategory || '').toUpperCase();
        if (cat === 'MATERIALS' && ledgerCategories.has('MATERIALS')) return true;
        if ((cat === 'SUBCONTRACT_PAYMENT' || cat === 'SUBCONTRACT') && ledgerCategories.has('SUBCONTRACT')) return true;
        if ((cat === 'LABOR_PAYROLL' || cat === 'PAYROLL') && ledgerCategories.has('LABOR_PAYROLL')) return true;
        if (
          (cat === 'EQUIPMENT' || cat === 'EQUIPMENT_MAINTENANCE') &&
          (ledgerCategories.has('EQUIPMENT') || ledgerCategories.has('EQUIPMENT_MAINTENANCE'))
        ) {
          return true;
        }
        return false;
      };
      const nonMirroredExpenseTotal = (p.expenses || [])
        .filter((exp) => !isMirroredByLedger(exp.category))
        .reduce((sum, exp) => sum + Number(exp.netAmount || exp.amount || 0), 0);
      const allExpenseTotal = (p.expenses || []).reduce((sum, exp) => sum + Number(exp.amount || 0), 0);
      // Avoid double counting PO materials, subcontract payments, payroll, and equipment already in ProjectCostLedger
      const totalActualCost = ledgerTotal > 0 ? ledgerTotal + nonMirroredExpenseTotal : allExpenseTotal;
      return {
        projectId: p.id,
        projectName: p.name,
        status: p.status,
        budget: p.contractAmount || 0,
        expenses: totalActualCost,
        balance: (p.contractAmount || 0) - totalActualCost,
      };
    });

    res.json({
      success: true,
      projectFinancials: report,
      globalOutstandingPayables,
    });
  } catch (error: any) {
    console.error('Error in getFinancialReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

// AWS Express endpoint for getProjectReport (P0 hardened: verified actor only)
router.post('/getProjectReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;

    const { isSuperAdmin } = await getUserAuthDetails(userId);
    const projectFilter = getProjectFilter(isSuperAdmin, userId, activeProjectId);

    const projects = await prisma.project.findMany({
      where: projectFilter,
      select: {
        id: true,
        name: true,
        status: true,
        startDate: true,
        endDate: true,
        awardedBoqItems: {
          select: { percentageAccomplished: true, totalCost: true, amountAccomplished: true },
        },
      },
    });

    const report = projects.map((p) => {
      let avgAccomplishment = 0;
      const totalContract = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.totalCost || 0), 0);
      const totalEarned = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.amountAccomplished || 0), 0);
      if (totalContract > 0 && totalEarned > 0) {
        avgAccomplishment = (totalEarned / totalContract) * 100;
      } else if (p.awardedBoqItems.length > 0) {
        const sum = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.percentageAccomplished || 0), 0);
        avgAccomplishment = sum / p.awardedBoqItems.length;
      }

      return {
        projectId: p.id,
        projectName: p.name,
        status: p.status,
        startDate: p.startDate,
        endDate: p.endDate,
        accomplishment: avgAccomplishment,
      };
    });

    res.json({ success: true, data: report });
  } catch (error: any) {
    console.error('Error in getProjectReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

// AWS Express endpoint for getInventoryReport (P0 hardened: verified actor only + STK-UI-01 stock ledger)
router.post('/getInventoryReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;
    const { isSuperAdmin } = await getUserAuthDetails(userId);

    const baseWhere: any = {};
    if (!isSuperAdmin) {
      baseWhere.project = {
        OR: [
          { managerId: userId },
          { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
        ],
      };
    }
    if (activeProjectId) {
      baseWhere.projectId = activeProjectId;
    }

    const items = await prisma.consolidatedBOQItem.findMany({
      where: baseWhere,
      include: {
        uboqCanonicalAccounts: true,
      },
    });

    const report: any[] = [];
    for (const item of items) {
      if (item.isUboqResourceGoverned || item.uboqCanonicalAccounts.length > 0) {
        for (const acct of item.uboqCanonicalAccounts) {
          const qoh = Number(acct.availablePhysicalStockQty);
          if (qoh > 0 || Number(acct.damagedReturnedQty) > 0) {
            const unitCost = Number(acct.targetResourceUnitCost);
            report.push({
              stockId: acct.id,
              consolidatedBoqItemId: item.id,
              isUboqResourceGoverned: true,
              projectId: item.projectId,
              itemCode: acct.resourceCode,
              description: acct.resourceDescription,
              unit: acct.resourceUomNormalized,
              deliveredQty: Number(acct.deliveredReceivedQty),
              openingStockQty: Number(acct.allocatedUsableStockQty),
              consumedQty: Number(acct.consumedIssuedQty),
              damagedQty: Number(acct.damagedReturnedQty),
              quantityOnHand: qoh,
              unitCost,
              totalValue: qoh * unitCost,
            });
          }
        }
      } else {
        const qoh = item.deliveredQty - item.consumedQty;
        if (qoh > 0) {
          report.push({
            stockId: item.id,
            consolidatedBoqItemId: item.id,
            isUboqResourceGoverned: false,
            projectId: item.projectId,
            itemCode: item.itemCode,
            description: item.description,
            unit: item.unit,
            deliveredQty: item.deliveredQty,
            openingStockQty: 0,
            consumedQty: item.consumedQty,
            damagedQty: 0,
            quantityOnHand: qoh,
            unitCost: item.unitCost,
            totalValue: qoh * item.unitCost,
          });
        }
      }
    }

    res.json({ success: true, data: report });
  } catch (error: any) {
    console.error('Error in getInventoryReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

export default router;
