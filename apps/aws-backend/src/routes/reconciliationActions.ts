// @ts-nocheck
import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';
import { assertAuthorizedProjectAccess, handleModuleRouteError, resolveVerifiedBackendActor } from '../lib/erpModuleScope';

const router = Router();

router.post('/reconcileBatch', async (req, res) => {
  try {
    const { batchId, results } = req.body ?? {};
    const actor = await resolveVerifiedBackendActor(req, {
      moduleName: 'PAYROLL',
      permissionAction: 'canReleasePayment',
    });

    if (!batchId || !Array.isArray(results) || results.length === 0) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const batch = await prisma.paymentBatch.findUnique({
      where: { id: batchId },
      include: { rows: true, payrollPeriod: true, payrollBankAccount: true },
    });

    if (!batch) {
      return res.status(404).json({ success: false, error: 'Batch not found' });
    }
    if (batch.payrollPeriod?.projectId) {
      assertAuthorizedProjectAccess(actor, batch.payrollPeriod.projectId);
    }
    if (batch.status === 'RELEASED') {
      return res.status(409).json({ success: false, error: 'PAYMENT_BATCH_ALREADY_RELEASED: Batch has already been reconciled and released.' });
    }

    let settledAmount = 0;
    let failedAmount = 0;

    await prisma.$transaction(async (tx) => {
      const payrollReconcileUpdates: Array<{ payrollId: string; status: string; reference: string | null }> = [];
      for (const result of results) {
        const row = batch.rows.find((r) => r.payrollId === result.payslipId || r.payrollId.startsWith(result.payslipId));
        if (row && row.status === 'PENDING') {
          await tx.paymentBatchRow.update({
            where: { id: row.id },
            data: {
              status: result.status,
              transactionReference: result.reference || null,
              reconciledAt: new Date(),
            },
          });

          payrollReconcileUpdates.push({
            payrollId: row.payrollId,
            status: result.status,
            reference: result.reference || null,
          });

          if (result.status === 'SUCCESSFUL') settledAmount += Number(row.amount || 0);
          else failedAmount += Number(row.amount || 0);
        }
      }

      if (payrollReconcileUpdates.length > 0) {
        const updatesJson = JSON.stringify(payrollReconcileUpdates);
        await tx.$queryRaw`SELECT public.phase9_settle_payroll_batch_rows(${batchId}::text, 'RECONCILE_ROWS'::text, ${updatesJson}::jsonb)`;
      }

      const updatedRows = await tx.paymentBatchRow.findMany({ where: { paymentBatchId: batchId } });
      const allProcessed = updatedRows.every((r) => r.status === 'SUCCESSFUL' || r.status === 'FAILED');

      if (settledAmount > 0 || failedAmount > 0) {
        const totalReleasedReserve = Number((settledAmount + failedAmount).toFixed(2));
        const updatedAcc = await tx.payrollBankAccount.update({
          where: { id: batch.payrollBankAccountId },
          data: {
            reservedPayrollBalance: { decrement: totalReleasedReserve },
            ...(failedAmount > 0 ? { currentAvailableBalance: { increment: failedAmount } } : {}),
          },
        });
        if (settledAmount > 0) {
          await tx.payrollBankLedger.create({
            data: {
              payrollBankAccountId: batch.payrollBankAccountId,
              transactionType: 'DISBURSEMENT',
              amount: settledAmount,
              balanceAfter: updatedAcc.currentAvailableBalance,
              referenceId: batch.batchNumber,
              remarks: `Payroll batch settlement ${batch.batchNumber}`,
              createdById: actor.userId,
            },
          });
          if (batch.payrollPeriod?.projectId) {
            await tx.projectCostLedger.create({
              data: {
                projectId: batch.payrollPeriod.projectId,
                costDate: new Date(),
                costCategory: 'LABOR_PAYROLL',
                costType: 'DIRECT',
                directIndirect: 'DIRECT',
                referenceDocumentType: 'PAYMENT_BATCH',
                referenceDocumentNo: batch.batchNumber,
                quantity: batch.totalWorkers,
                unitCost: batch.totalWorkers > 0 ? Number((settledAmount / batch.totalWorkers).toFixed(2)) : settledAmount,
                grossAmount: settledAmount,
                vatAmount: 0,
                withholdingTaxAmount: 0,
                netAmount: settledAmount,
                paidAmount: settledAmount,
                unpaidBalance: 0,
                paymentStatus: 'PAID',
                approvalStatus: 'APPROVED',
                encodedById: actor.userId,
                approvedById: actor.userId,
              },
            });
          }
        }
      }

      if (allProcessed) {
        await tx.paymentBatch.update({
          where: { id: batchId },
          data: { status: 'RELEASED', dateReleased: new Date(), releasedById: actor.userId },
        });
      }

      await tx.auditLog.create({
        data: {
          actionType: 'PAYMENT_BATCH_RECONCILED',
          moduleName: 'PAYROLL',
          transactionId: batchId,
          userId: actor.userId,
          newValue: JSON.stringify({ batchNumber: batch.batchNumber, settledAmount, failedAmount, allProcessed }),
        },
      });
    });

    res.json({ success: true, settledAmount, failedAmount });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

export default router;
