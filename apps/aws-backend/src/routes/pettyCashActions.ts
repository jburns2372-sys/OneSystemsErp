// @ts-nocheck
import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';
import { validateTransactionWithAI } from '../lib/aiValidation';
import {
  assertAuthorizedProjectAccess,
  handleModuleRouteError,
  resolveVerifiedBackendActor,
} from '../lib/erpModuleScope';

const router = Router();

// Helper to convert ISO strings back to Date objects for specific fields if needed
// Prisma often handles this automatically, but explicitly converting can prevent issues
function convertDatesInBody(body: any, dateFields: string[]) {
  const newBody = { ...body };
  for (const field of dateFields) {
    if (newBody[field] && typeof newBody[field] === 'string') {
      newBody[field] = new Date(newBody[field]);
    }
  }
  return newBody;
}

router.post('/createPettyCashAccount', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canCreate' });
    const data = req.body;
    assertAuthorizedProjectAccess(actor, data.projectId);
    const account = await prisma.pettyCashAccount.create({
      data: {
        accountName: data.accountName,
        department: data.department || null,
        fundLimit: data.fundLimit,
        replenishmentTrigger: data.replenishmentTrigger || null,
        currentBalance: data.fundLimit, // Initial balance is the full limit
        projectId: data.projectId || null,
        custodianId: data.custodianId,
        approverId: data.approverId || null,
        reviewerId: data.reviewerId || null,
      }
    });
    return res.json({ success: true, account });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/updatePettyCashAccount', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canEdit' });
    const { id, data } = req.body;
    const existing = await prisma.pettyCashAccount.findUnique({ where: { id }, select: { projectId: true } });
    if (!existing) return res.status(404).json({ success: false, error: 'Account not found' });
    assertAuthorizedProjectAccess(actor, existing.projectId);
    if (data?.projectId) assertAuthorizedProjectAccess(actor, data.projectId);
    const account = await prisma.pettyCashAccount.update({
      where: { id },
      data: {
        accountName: data.accountName,
        fundLimit: data.fundLimit,
        projectId: data.projectId || null,
        custodianId: data.custodianId,
      }
    });
    return res.json({ success: true, account });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/logPettyCashExpense', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canCreate' });
    const rawData = req.body;
    const data = convertDatesInBody(rawData, ['date']); // Ensure date is a Date object
    if (!data.accountId || !data.date || Number.isNaN(new Date(data.date).getTime()) || !data.payee || !data.purpose || !data.category || !Number.isFinite(Number(data.amount)) || Number(data.amount) <= 0) {
      return res.status(400).json({ success: false, error: 'Valid accountId, date, payee, purpose, category, and positive amount are required.' });
    }
    const targetAcc = await prisma.pettyCashAccount.findUnique({ where: { id: data.accountId }, select: { projectId: true } });
    if (!targetAcc) return res.status(404).json({ success: false, error: 'Account not found' });
    assertAuthorizedProjectAccess(actor, targetAcc.projectId ?? data.projectId);

    // === AI VALIDATION INTERCEPTOR ===
    const validation = await validateTransactionWithAI(
      'Expense Ledger', // using Expense Ledger since policies usually cover all expenses
      {
        action: 'Log Petty Cash Expense',
        payee: data.payee,
        purpose: data.purpose,
        category: data.category,
        amount: data.amount,
        hasReceipt: !data.isNoReceipt
      },
      data.issuedById || 'unknown',
      'USER' // Default role for now
    );

    if (validation.validationStatus === 'BLOCKING ISSUE') {
      return res.status(403).json({ 
        success: false, 
        error: `AI Blocked Transaction: ${validation.findings}`,
        validationLogId: validation.validationLogId 
      });
    }
    // =================================

    let createdExpenseId = '';
    await prisma.$transaction(async (tx) => {
      // 1. Get the account and check balance
      const account = await tx.pettyCashAccount.findUnique({ where: { id: data.accountId } });
      if (!account) throw new Error('Account not found');
      if (account.currentBalance < data.amount) throw new Error('Insufficient petty cash balance');

      // 2. Optional: Create General Expense entry if billable to project
      let generalExpenseId = null;
      if (data.createGeneralExpense && data.projectId && data.issuedById) {
        const genExp = await tx.expense.create({
          data: {
            project: { connect: { id: data.projectId } },
            receiptRef: `PC-${Date.now()}`,
            date: data.date,
            category: data.category,
            description: data.purpose,
            loggedBy: { connect: { id: data.issuedById } },
            supplierName: data.payee,
            netAmount: data.netAmount,
            vatAmount: data.vatAmount,
            amount: data.amount,
            isAccrued: false,
            breakdownItems: {
              create: [{
                description: data.purpose,
                quantity: 1,
                unit: 'lot',
                unitCost: data.netAmount,
                totalCost: data.netAmount,
                supplierName: data.payee
              }]
            }
          }
        });
        generalExpenseId = genExp.id;
      }

      // 3. Create Petty Cash Expense
      const pcExpense = await tx.pettyCashExpense.create({
        data: {
          account: { connect: { id: data.accountId } },
          date: data.date,
          payee: data.payee,
          purpose: data.purpose,
          category: data.category,
          amount: data.amount,
          isVat: Boolean(data.isVat),
          netAmount: Number(data.netAmount ?? data.amount),
          vatAmount: Number(data.vatAmount ?? 0),
          billingEligibility: data.billingEligibility || 'NON_BILLABLE',
          receiptNumber: data.receiptNumber || null,
          attachmentUrl: data.attachmentUrl || null,
          isNoReceipt: Boolean(data.isNoReceipt),
          remarks: data.remarks || null,
          status: 'PENDING',
          ...(generalExpenseId ? { expense: { connect: { id: generalExpenseId } } } : {})
        }
      });
      createdExpenseId = pcExpense.id;

      // 4. Update Account Balance
      await tx.pettyCashAccount.update({
        where: { id: data.accountId },
        data: { currentBalance: { decrement: data.amount } }
      });
    });

    return res.json({ success: true, id: createdExpenseId });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/createPettyCashReplenishment', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canCreate' });
    const { accountId, expenseIds } = req.body;
    const result = await prisma.$transaction(async (tx) => {
      const account = await tx.pettyCashAccount.findUnique({ where: { id: accountId } });
      if (!account) throw new Error('Account not found');
      assertAuthorizedProjectAccess(actor, account.projectId);

      // Verify all expenses are valid and PENDING
      const expenses = await tx.pettyCashExpense.findMany({
        where: {
          id: { in: expenseIds },
          accountId: accountId,
          status: 'PENDING',
          replenishmentId: null
        }
      });

      if (expenses.length !== expenseIds.length) {
        throw new Error('Some expenses are invalid or already replenished.');
      }

      const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);

      // Create the Replenishment Request
      const req = await tx.pettyCashReplenishment.create({
        data: {
          accountId,
          requestNumber: `PCR-${Date.now()}`,
          status: 'DRAFT',
          fundLimit: account.fundLimit,
          beginningBalance: account.fundLimit, // Typically it's replenished back to fund limit
          totalExpenses: totalExpenses,
          cashOnHand: account.currentBalance,
          amountRequested: totalExpenses, // Usually request exactly what was spent
        }
      });

      // Link expenses to this replenishment
      await tx.pettyCashExpense.updateMany({
        where: { id: { in: expenseIds } },
        data: { replenishmentId: req.id }
      });

      return { success: true, req };
    });
    return res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/submitPettyCashReplenishment', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canEdit' });
    const { id } = req.body;
    const existing = await prisma.pettyCashReplenishment.findUnique({ where: { id }, include: { account: { select: { projectId: true } } } });
    if (!existing) return res.status(404).json({ success: false, error: 'Request not found' });
    assertAuthorizedProjectAccess(actor, existing.account?.projectId);
    await prisma.pettyCashReplenishment.update({
      where: { id },
      data: { status: 'SUBMITTED' }
    });
    return res.json({ success: true });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/processPettyCashReplenishment', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canApprove' });
    const { id, action, reviewerRemarks } = req.body;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ success: false, error: 'Replenishment request id is required.' });
    }
    const result = await prisma.$transaction(async (tx) => {
      const reqRow = await tx.pettyCashReplenishment.findUnique({ where: { id }, include: { account: { select: { projectId: true } } } });
      if (!reqRow) {
        return { notFound: true as const };
      }
      assertAuthorizedProjectAccess(actor, reqRow.account?.projectId);

      const status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      
      const updated = await tx.pettyCashReplenishment.update({
        where: { id },
        data: {
          status,
          reviewerAction: action,
          reviewerRemarks: reviewerRemarks || null,
          approverId: actor.userId,
          approvalDate: action === 'APPROVE' ? new Date() : null,
        }
      });

      // If rejected, unlink the expenses so they can be grouped again
      if (action === 'REJECT') {
        await tx.pettyCashExpense.updateMany({
          where: { replenishmentId: id },
          data: { replenishmentId: null, status: 'PENDING' }
        });
      }

      return { notFound: false as const, success: true, req: updated };
    });
    if (result.notFound) {
      return res.status(404).json({
        success: false,
        code: 'PETTY_CASH_REQUEST_NOT_FOUND_OR_UNAUTHORIZED',
        error: 'Petty cash replenishment request not found or outside your Petty Cash RLS scope.',
      });
    }
    return res.json({ success: result.success, req: result.req });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/releasePettyCashReplenishment', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canApprove' });
    const { id, releaseMode, releaseRefNo, receiverId } = req.body;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ success: false, error: 'Replenishment request id is required.' });
    }
    const result = await prisma.$transaction(async (tx) => {
      const reqRow = await tx.pettyCashReplenishment.findUnique({ 
        where: { id },
        include: { account: true, expenses: true }
      });
      if (!reqRow) {
        return { errStatus: 404 as const, code: 'PETTY_CASH_REQUEST_NOT_FOUND_OR_UNAUTHORIZED', error: 'Petty cash replenishment request not found or outside your Petty Cash RLS scope.' };
      }
      if (reqRow.status !== 'APPROVED') {
        return { errStatus: 409 as const, code: 'PETTY_CASH_REQUEST_NOT_APPROVED', error: `Replenishment request must be APPROVED before release (current status: ${reqRow.status}).` };
      }
      assertAuthorizedProjectAccess(actor, reqRow.account?.projectId);

      // Update request to RELEASED and CLOSED
      const updated = await tx.pettyCashReplenishment.update({
        where: { id },
        data: {
          status: 'CLOSED',
          releaseDate: new Date(),
          releaseMode,
          releaseRefNo,
          receiverId: receiverId || actor.userId
        }
      });

      // Mark all expenses as LIQUIDATED
      await tx.pettyCashExpense.updateMany({
        where: { replenishmentId: id },
        data: { status: 'LIQUIDATED' }
      });

      // Restore Account Balance
      await tx.pettyCashAccount.update({
        where: { id: reqRow.accountId },
        data: { currentBalance: { increment: reqRow.amountRequested } }
      });

      return { errStatus: null, success: true, req: updated };
    });
    if (result.errStatus) {
      return res.status(result.errStatus).json({ success: false, code: result.code, error: result.error });
    }
    return res.json({ success: result.success, req: result.req });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

export default router;
