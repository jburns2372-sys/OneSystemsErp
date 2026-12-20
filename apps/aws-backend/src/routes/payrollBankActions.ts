// @ts-nocheck
import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';
import { handleModuleRouteError, resolveVerifiedBackendActor } from '../lib/erpModuleScope';

const router = Router();

router.post('/createPayrollAccount', async (req, res) => {
  try {
    const { data } = req.body ?? {};
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'FINANCE', permissionAction: 'canCreate' });

    if (!data) {
      return res.status(400).json({ success: false, error: 'Missing account data' });
    }

    const account = await prisma.payrollBankAccount.create({
      data: {
        bankName: data.bankName,
        bankBranch: data.bankBranch,
        accountNumber: data.accountNumber,
        accountName: data.accountName,
        currency: data.currency || 'PHP',
        beginningBalance: Number(data.beginningBalance || 0),
        currentAvailableBalance: Number(data.beginningBalance || 0),
        createdById: actor.userId,
        status: 'ACTIVE'
      }
    });

    if (Number(data.beginningBalance || 0) > 0) {
      await prisma.payrollBankLedger.create({
        data: {
          payrollBankAccountId: account.id,
          transactionType: 'DEPOSIT',
          amount: Number(data.beginningBalance),
          balanceAfter: Number(data.beginningBalance),
          remarks: 'Opening Balance',
          createdById: actor.userId
        }
      });
    }

    res.json({ success: true, accountId: account.id });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

export default router;