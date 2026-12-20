// @ts-nocheck
import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';
import { submitTransaction } from '../lib/workflow';
import {
  assertAuthorizedProjectAccess,
  handleModuleRouteError,
  resolveVerifiedBackendActor,
} from '../lib/erpModuleScope';

const router = Router();

router.post('/generatePaymentBatch', async (req, res) => {
  try {
    const { periodId, paymentMethodType, payrollBankAccountId } = req.body ?? {};
    if (!periodId || !paymentMethodType || !payrollBankAccountId) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    // Resolve actor strictly from verified request session (rejecting spoofed body.userId) & enforce PBAC without x-simulated-role
    const actor = await resolveVerifiedBackendActor(req, {
      moduleName: 'PAYROLL',
      permissionAction: 'canReleasePayment',
      bodyActorField: 'userId',
    });

    const period = await prisma.payrollPeriod.findUnique({
      where: { id: periodId },
      include: {
        payrolls: {
          where: {
            worker: {
              allowedPaymentMethod: paymentMethodType === 'GCASH' ? 'GCash Only' : 'Bank Transfer Only',
            },
            paymentStatus: { in: ['PENDING', 'UNPAID'] },
          },
          include: { worker: true },
        },
      },
    });

    if (!period) return res.status(404).json({ success: false, error: 'Payroll period not found' });
    if (period.projectId) {
      assertAuthorizedProjectAccess(actor, period.projectId);
    } else if (!actor.isGlobalScope) {
      return res.status(403).json({ success: false, error: 'Forbidden: Global payroll batch authority required for company-wide period' });
    }

    if (!period.isLocked) return res.status(400).json({ success: false, error: 'Payroll must be locked to generate batches' });
    if (period.payrolls.length === 0) {
      return res.status(400).json({ success: false, error: `No eligible unpaid payslips found for ${paymentMethodType}` });
    }

    const batchNumber = `BAT-${paymentMethodType}-${new Date().getFullYear()}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`;
    const totalAmount = period.payrolls.reduce((sum, p) => sum + p.netPay, 0);

    const account = await prisma.payrollBankAccount.findUnique({ where: { id: payrollBankAccountId } });
    if (!account) return res.status(404).json({ success: false, error: 'Funding account not found' });

    if (account.currentAvailableBalance < totalAmount) {
      const shortage = totalAmount - account.currentAvailableBalance;
      return res.json({ success: false, error: 'Insufficient funds', shortage });
    }

    const [batch] = await prisma.$transaction([
      prisma.paymentBatch.create({
        data: {
          batchNumber,
          payrollPeriodId: periodId,
          paymentMethodType,
          payrollBankAccountId,
          status: 'DRAFT',
          totalAmount,
          totalWorkers: period.payrolls.length,
          preparedById: actor.userId,
          rows: {
            create: period.payrolls.map((p) => ({
              payrollId: p.id,
              workerId: p.workerId,
              amount: p.netPay,
              status: 'PENDING',
            })),
          },
        },
      }),
      prisma.payrollBankAccount.update({
        where: { id: account.id },
        data: {
          currentAvailableBalance: { decrement: totalAmount },
          reservedPayrollBalance: { increment: totalAmount },
        },
      }),
    ]);

    const linkRowsJson = JSON.stringify(period.payrolls.map((p) => ({ payrollId: p.id })));
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT public.phase9_settle_payroll_batch_rows(${batch.id}::text, 'LINK_BATCH'::text, ${linkRowsJson}::jsonb)`;
    });

    await submitTransaction(actor.userId, actor.role || 'FINANCE_OFFICER', 'PAYROLL', batch.id);

    return res.json({ success: true, batchId: batch.id });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

export default router;
