// @ts-nocheck
import { Router } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';

const prisma = backendPrisma;
const router = Router();

function requireActor(req: any) {
  const userId = String(req.user?.id || req.headers['x-user-session'] || '').trim();
  const userRole = String(req.user?.role || '').trim();
  if (!userId) {
    throw Object.assign(new Error('UBOQ_UNAUTHORIZED: Authenticated actor session is required'), { statusCode: 401 });
  }
  return { userId, userRole };
}

async function resolveProjectForBilling(billingId: string) {
  const b = await prisma.subcontractBilling.findUnique({
    where: { id: billingId },
    include: {
      package: { select: { projectId: true } },
      jobOrder: { select: { projectId: true } },
    },
  });
  if (!b) throw Object.assign(new Error('Billing not found'), { statusCode: 404 });
  const projectId = b.projectId || b.package?.projectId || b.jobOrder?.projectId;
  if (!projectId) throw Object.assign(new Error('Billing lacks project binding'), { statusCode: 400 });
  return { billing: b, projectId };
}

const asyncHandler = (fn: (req: any, res: any, next: any) => Promise<any>) => (req: any, res: any, next: any) =>
  Promise.resolve(fn(req, res, next)).catch((error: any) => {
    console.error(`Error in ${req.originalUrl}:`, error);
    const msg = error?.message || 'Internal Server Error';
    const status =
      error?.statusCode ||
      (/UBOQ_UNAUTHORIZED/i.test(msg)
        ? 401
        : /UBOQ_PBAC|FORBIDDEN|DENIED/i.test(msg)
          ? 403
          : /not found/i.test(msg)
            ? 404
            : /INVALID_TRANSITION|REPLAY|DUPLICATE|ALREADY/i.test(msg)
              ? 409
              : 500);
    res.status(status).json({ success: false, error: msg });
  });

router.post('/getPackageProgressHubData', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { packageId } = req.body || {};
  if (!packageId) throw Object.assign(new Error('Package ID is required'), { statusCode: 400 });

  const pkg = await prisma.subcontractPackage.findUnique({
    where: { id: packageId },
    include: {
      subcontractor: {
        include: { subcontractorBOQItems: { include: { awardedBoqItem: true } } },
      },
      accomplishments: { orderBy: { createdAt: 'desc' } },
      billings: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!pkg) throw Object.assign(new Error('Package not found'), { statusCode: 404 });
  await assertBackendProjectAccess(prisma, userId, userRole, pkg.projectId);
  return res.json({ success: true, data: pkg });
}));

router.post('/getJobOrderProgressHubData', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { jobOrderId } = req.body || {};
  if (!jobOrderId) throw Object.assign(new Error('Job Order ID is required'), { statusCode: 400 });

  const jo = await prisma.jobOrder.findUnique({
    where: { id: jobOrderId },
    include: {
      subcontractor: true,
      subcontractAccomplishments: { orderBy: { createdAt: 'desc' } },
      subcontractBillings: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!jo) throw Object.assign(new Error('Job Order not found'), { statusCode: 404 });
  await assertBackendProjectAccess(prisma, userId, userRole, jo.projectId);
  return res.json({ success: true, data: jo });
}));

router.post('/createAccomplishment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const data = req.body || {};
  let projectId: string | null = null;
  if (data.packageId) {
    const pkg = await prisma.subcontractPackage.findUnique({ where: { id: data.packageId }, select: { projectId: true } });
    if (!pkg) throw Object.assign(new Error('Package not found'), { statusCode: 404 });
    projectId = pkg.projectId;
  } else if (data.jobOrderId) {
    const jo = await prisma.jobOrder.findUnique({ where: { id: data.jobOrderId }, select: { projectId: true } });
    if (!jo) throw Object.assign(new Error('Job Order not found'), { statusCode: 404 });
    projectId = jo.projectId;
  } else {
    throw Object.assign(new Error('packageId or jobOrderId is required'), { statusCode: 400 });
  }
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const result = await prisma.subcontractAccomplishment.create({
    data: { ...data, status: 'FOR_REVIEW' },
  });
  return res.json({ success: true, data: result });
}));

router.post('/approveAccomplishment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { id } = req.body || {};
  if (!id) throw Object.assign(new Error('Accomplishment ID is required'), { statusCode: 400 });

  const existing = await prisma.subcontractAccomplishment.findUnique({
    where: { id },
    include: {
      package: { select: { projectId: true } },
      jobOrder: { select: { projectId: true } },
    },
  });
  if (!existing) throw Object.assign(new Error('Accomplishment not found'), { statusCode: 404 });
  const projectId = existing.package?.projectId || existing.jobOrder?.projectId;
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const updated = await prisma.subcontractAccomplishment.updateMany({
    where: { id, status: { in: ['FOR_REVIEW', 'DRAFT'] } },
    data: { status: 'APPROVED' },
  });
  if (updated.count !== 1) {
    throw Object.assign(new Error(`INVALID_TRANSITION: Accomplishment already in status ${existing.status}`), { statusCode: 409 });
  }
  const result = await prisma.subcontractAccomplishment.findUnique({ where: { id } });
  return res.json({ success: true, data: result });
}));

router.post('/createBilling', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const data = { ...(req.body || {}) };
  let projectId: string | null = data.projectId || null;
  if (data.packageId) {
    const pkg = await prisma.subcontractPackage.findUnique({ where: { id: data.packageId }, select: { projectId: true } });
    if (!pkg) throw Object.assign(new Error('Package not found'), { statusCode: 404 });
    projectId = pkg.projectId;
  } else if (data.jobOrderId) {
    const jo = await prisma.jobOrder.findUnique({ where: { id: data.jobOrderId }, select: { projectId: true } });
    if (!jo) throw Object.assign(new Error('Job Order not found'), { statusCode: 404 });
    projectId = jo.projectId;
  }
  if (!projectId) throw Object.assign(new Error('Project scope is required'), { statusCode: 400 });
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  if (!data.billingNumber) data.billingNumber = `INV-${Date.now()}`;
  const result = await prisma.subcontractBilling.create({
    data: { ...data, projectId, status: 'DRAFT' },
  });
  return res.json({ success: true, data: result });
}));

router.post('/submitBillingToPM', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { id } = req.body || {};
  if (!id) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(id);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const updated = await prisma.subcontractBilling.updateMany({
    where: { id, status: 'DRAFT' },
    data: { status: 'SUBMITTED', approvalStatus: 'SUBMITTED' },
  });
  if (updated.count !== 1) {
    throw Object.assign(new Error(`INVALID_TRANSITION: Cannot submit billing from status ${billing.status}`), { statusCode: 409 });
  }
  const result = await prisma.subcontractBilling.findUnique({ where: { id } });
  return res.json({ success: true, data: result });
}));

router.post('/endorseBillingToPD', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { id } = req.body || {};
  if (!id) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(id);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const updated = await prisma.subcontractBilling.updateMany({
    where: { id, status: 'SUBMITTED' },
    data: { status: 'FOR_VALIDATION', approvalStatus: 'FOR_ACCOUNTING_REVIEW' },
  });
  if (updated.count !== 1) {
    throw Object.assign(new Error(`INVALID_TRANSITION: Cannot endorse billing from status ${billing.status}`), { statusCode: 409 });
  }
  const result = await prisma.subcontractBilling.findUnique({ where: { id } });
  return res.json({ success: true, data: result });
}));

router.post('/approvePaymentRequest', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { id } = req.body || {};
  if (!id) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(id);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.subcontractBilling.updateMany({
      where: { id, status: 'FOR_VALIDATION' },
      data: { status: 'APPROVED_FOR_PAYMENT', approvalStatus: 'APPROVED' },
    });
    if (updated.count !== 1) {
      throw Object.assign(new Error(`INVALID_TRANSITION: Cannot approve payment request from status ${billing.status}`), { statusCode: 409 });
    }
    return await tx.subcontractBilling.findUnique({ where: { id } });
  });
  return res.json({ success: true, data: result });
}));

// Atomic replay-protected payment endorsement
router.post('/endorseSubcontractPayment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { billingId, paymentData } = req.body || {};
  if (!billingId || !paymentData) {
    throw Object.assign(new Error('Billing ID and payment data are required'), { statusCode: 400 });
  }
  const { billing, projectId } = await resolveProjectForBilling(billingId);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const cleanRef = String(paymentData.paymentRef || paymentData.referenceNumber || '').trim() || null;
  const amount = Number(paymentData.amount ?? billing.netPayable);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('Positive payment amount is required'), { statusCode: 400 });
  }
  const method = String(paymentData.paymentMethod || paymentData.method || 'BANK TRANSFER').trim();
  const paymentDate = paymentData.paidAt ? new Date(paymentData.paidAt) : new Date();

  const newPayment = await prisma.$transaction(async (tx) => {
    const existingPays = await tx.paymentRecord.findMany({
      where: { billingId },
      select: { amountPaid: true },
    });
    const priorPaid = Math.round(existingPays.reduce((s, p) => s + Number(p.amountPaid || 0), 0) * 100) / 100;
    const remainingBefore = Math.round((Number(billing.netPayable || 0) - priorPaid) * 100) / 100;
    if (remainingBefore <= 0.01) {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_ALREADY_SETTLED: Billing ${billing.billingNumber} has zero remaining balance`),
        { statusCode: 409 }
      );
    }
    if (amount > remainingBefore + 0.01) {
      throw Object.assign(
        new Error(`SUBCONTRACT_OVERPAYMENT_BLOCKED: Amount PHP ${amount} exceeds remaining payable PHP ${remainingBefore}`),
        { statusCode: 409 }
      );
    }

    const claimed = await tx.subcontractBilling.updateMany({
      where: {
        id: billingId,
        status: 'APPROVED_FOR_PAYMENT',
        paymentStatus: 'PENDING',
        approvalStatus: { not: 'FOR_APPROVAL' },
      },
      data: {
        approvalStatus: 'FOR_APPROVAL',
        accountingStatus: 'REVIEWED',
      },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Billing must be APPROVED_FOR_PAYMENT and not already endorsed (current: ${billing.status}/${billing.approvalStatus})`),
        { statusCode: 409 }
      );
    }

    if (cleanRef) {
      const existingRef = await tx.paymentRecord.findFirst({
        where: { billingId, referenceNumber: cleanRef },
        select: { id: true },
      });
      if (existingRef) {
        throw Object.assign(
          new Error(`DUPLICATE_SUBCONTRACT_PAYMENT: Payment reference "${cleanRef}" already exists for this billing`),
          { statusCode: 409 }
        );
      }
    }

    const rec = await tx.paymentRecord.create({
      data: {
        billingId,
        amountPaid: amount,
        paymentDate,
        method,
        referenceNumber: cleanRef,
      },
    });

    await tx.auditLog.create({
      data: {
        actionType: 'SUBCONTRACT_PAYMENT_ENDORSED',
        moduleName: 'SUBCONTRACTING',
        transactionId: billingId,
        userId,
        newValue: JSON.stringify({ paymentRecordId: rec.id, amountPaid: amount, remainingAfterEstimate: Math.max(0, Math.round((remainingBefore - amount) * 100) / 100), method, referenceNumber: cleanRef }),
      },
    });

    return rec;
  });

  return res.json({ success: true, data: newPayment });
}));

// Atomic replay-protected payment approval & financial posting
router.post('/approveSubcontractPayment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { billingId } = req.body || {};
  if (!billingId) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(billingId);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const result = await prisma.$transaction(async (tx) => {
    const preBilling = await tx.subcontractBilling.findUnique({
      where: { id: billingId },
      include: { subcontractor: true, package: true, jobOrder: true, payments: { orderBy: { createdAt: 'desc' } } },
    });
    if (!preBilling || preBilling.status !== 'APPROVED_FOR_PAYMENT' || preBilling.paymentStatus !== 'PENDING' || preBilling.approvalStatus !== 'FOR_APPROVAL') {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Billing must be endorsed for approval before release (current: ${billing.status}/${billing.approvalStatus}/${billing.paymentStatus})`),
        { statusCode: 409 }
      );
    }

    const latestPay = preBilling.payments?.[0];
    const paidAmount = Math.round(Number(latestPay?.amountPaid ?? preBilling.netPayable ?? 0) * 100) / 100;
    const totalPaid = Math.round(preBilling.payments.reduce((s, p) => s + Number(p.amountPaid || 0), 0) * 100) / 100;
    const remainingPayable = Math.max(0, Math.round((Number(preBilling.netPayable || 0) - totalPaid) * 100) / 100);
    const isFullyPaid = remainingPayable <= 0.01;

    const claimed = await tx.subcontractBilling.updateMany({
      where: {
        id: billingId,
        status: 'APPROVED_FOR_PAYMENT',
        paymentStatus: 'PENDING',
        approvalStatus: 'FOR_APPROVAL',
      },
      data: {
        status: isFullyPaid ? 'PAID' : 'APPROVED_FOR_PAYMENT',
        paymentStatus: isFullyPaid ? 'PAID' : 'PENDING',
        approvalStatus: 'APPROVED',
        remainingBalance: remainingPayable,
      },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Concurrent update detected on billing ${billingId}`),
        { statusCode: 409 }
      );
    }

    const fullBilling = await tx.subcontractBilling.findUnique({
      where: { id: billingId },
      include: { subcontractor: true, package: true, jobOrder: true, payments: { orderBy: { createdAt: 'desc' } } },
    });
    const expenseCategory = fullBilling?.jobOrderId ? 'JOB_ORDER_PAYMENT' : 'SUBCONTRACT_PAYMENT';
    const subName = fullBilling?.subcontractor?.name || 'Subcontractor';
    const refNo = latestPay?.referenceNumber || fullBilling?.billingNumber || billingId;

    await tx.expense.create({
      data: {
        projectId,
        amount: paidAmount,
        totalBreakdownAmount: paidAmount,
        date: latestPay?.paymentDate || new Date(),
        category: expenseCategory,
        description: `Subcontract ${isFullyPaid ? 'Final' : 'Partial'} Progress Payment for Invoice ${fullBilling?.billingNumber} - ${subName}`,
        receiptRef: refNo,
        supplierName: subName,
        isAccrued: false,
        netAmount: paidAmount,
        vatAmount: 0,
        billingEligibility: 'BILLABLE',
        status: 'APPROVED',
        loggedById: userId,
        costType: 'DIRECT',
        breakdownItems: {
          create: [{
            description: `${expenseCategory} Billing ${fullBilling?.billingNumber} (${refNo})`,
            quantity: 1,
            unit: 'lot',
            unitCost: paidAmount,
            totalCost: paidAmount,
            supplierName: subName,
          }],
        },
      },
    });

    // Upsert single canonical ProjectCostLedger row per SubcontractBilling (zero double-counting across partial payments!)
    const existingLedger = await tx.projectCostLedger.findFirst({
      where: {
        projectId,
        referenceDocumentType: 'SUBCONTRACT_BILLING',
        referenceDocumentNo: fullBilling?.billingNumber || billingId,
      },
    });
    if (existingLedger) {
      await tx.projectCostLedger.update({
        where: { id: existingLedger.id },
        data: {
          paidAmount: totalPaid,
          unpaidBalance: remainingPayable,
          paymentStatus: isFullyPaid ? 'PAID' : 'PARTIAL',
          approvedById: userId,
        },
      });
    } else {
      await tx.projectCostLedger.create({
        data: {
          projectId,
          costDate: latestPay?.paymentDate || new Date(),
          costCategory: 'SUBCONTRACT',
          costType: 'DIRECT',
          directIndirect: 'DIRECT',
          subcontractorName: subName,
          referenceDocumentType: 'SUBCONTRACT_BILLING',
          referenceDocumentNo: fullBilling?.billingNumber || billingId,
          quantity: 1,
          unitCost: fullBilling?.currentGross ?? paidAmount,
          grossAmount: fullBilling?.currentGross ?? paidAmount,
          vatAmount: 0,
          withholdingTaxAmount: fullBilling?.whtDeduction ?? 0,
          netAmount: fullBilling?.netPayable ?? paidAmount,
          paidAmount: totalPaid,
          unpaidBalance: remainingPayable,
          paymentStatus: isFullyPaid ? 'PAID' : 'PARTIAL',
          approvalStatus: 'APPROVED',
          encodedById: userId,
          approvedById: userId,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actionType: 'SUBCONTRACT_PAYMENT_APPROVED',
        moduleName: 'SUBCONTRACTING',
        transactionId: billingId,
        userId,
        newValue: JSON.stringify({
          billingNumber: fullBilling?.billingNumber,
          currentGross: fullBilling?.currentGross,
          retentionDeduction: fullBilling?.retentionDeduction,
          netPayable: fullBilling?.netPayable,
          tranchePaid: paidAmount,
          totalPaid,
          remainingPayable,
          paymentStatus: isFullyPaid ? 'PAID' : 'PARTIAL',
          referenceNumber: latestPay?.referenceNumber || null,
        }),
      },
    });

    return fullBilling;
  });

  return res.json({ success: true, data: result });
}));

router.post('/rejectSubcontractPayment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { billingId } = req.body || {};
  if (!billingId) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(billingId);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.subcontractBilling.updateMany({
      where: { id: billingId, status: 'APPROVED_FOR_PAYMENT', approvalStatus: 'FOR_APPROVAL' },
      data: { approvalStatus: 'REJECTED', paymentStatus: 'PENDING' },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`INVALID_TRANSITION: Cannot reject payment from status ${billing.status}/${billing.approvalStatus}`),
        { statusCode: 409 }
      );
    }
    return await tx.subcontractBilling.findUnique({ where: { id: billingId } });
  });

  return res.json({ success: true, data: result });
}));

// Atomic replay-protected final disbursement mark
router.post('/processPayment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { billingId } = req.body || {};
  if (!billingId) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(billingId);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const updated = await prisma.subcontractBilling.updateMany({
    where: { id: billingId, status: 'APPROVED_FOR_PAYMENT', paymentStatus: 'PENDING' },
    data: { status: 'PAID', paymentStatus: 'PAID' },
  });
  if (updated.count !== 1) {
    throw Object.assign(
      new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Billing must be APPROVED_FOR_PAYMENT before marking PAID (current: ${billing.status})`),
      { statusCode: 409 }
    );
  }
  const result = await prisma.subcontractBilling.findUnique({ where: { id: billingId } });
  return res.json({ success: true, data: result });
}));

export default router;
