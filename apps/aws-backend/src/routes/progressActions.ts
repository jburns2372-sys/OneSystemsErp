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
    where: { id, status: { in: ['FOR_REVIEW', 'PENDING', 'SUBMITTED'] } },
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
    where: { id, status: { in: ['DRAFT', 'PENDING'] } },
    data: { status: 'SUBMITTED_TO_PM' },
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
    where: { id, status: 'SUBMITTED_TO_PM' },
    data: { status: 'ENDORSED_TO_PD' },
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

  const updated = await prisma.subcontractBilling.updateMany({
    where: { id, status: 'ENDORSED_TO_PD' },
    data: { status: 'APPROVED_BY_PD' },
  });
  if (updated.count !== 1) {
    throw Object.assign(new Error(`INVALID_TRANSITION: Cannot approve payment request from status ${billing.status}`), { statusCode: 409 });
  }
  const result = await prisma.subcontractBilling.findUnique({ where: { id } });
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

  const cleanRef = String(paymentData.paymentRef || '').trim() || null;
  const amount = Number(paymentData.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('Positive payment amount is required'), { statusCode: 400 });
  }

  const newPayment = await prisma.$transaction(async (tx) => {
    const claimed = await tx.subcontractBilling.updateMany({
      where: { id: billingId, status: 'APPROVED_BY_PD' },
      data: { status: 'ENDORSED_FOR_PAYMENT' },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Billing must be APPROVED_BY_PD to endorse payment (current: ${billing.status})`),
        { statusCode: 409 }
      );
    }

    if (cleanRef) {
      const existingRef = await tx.subcontractPayment.findFirst({
        where: { billingId, paymentRef: cleanRef },
        select: { id: true },
      });
      if (existingRef) {
        throw Object.assign(
          new Error(`DUPLICATE_SUBCONTRACT_PAYMENT: Payment reference "${cleanRef}" already exists for this billing`),
          { statusCode: 409 }
        );
      }
    }

    return await tx.subcontractPayment.create({
      data: {
        ...paymentData,
        amount,
        paymentRef: cleanRef,
        billingId,
        status: 'ENDORSED_BY_FINANCE',
      },
    });
  });

  return res.json({ success: true, data: newPayment });
}));

// Atomic replay-protected payment approval
router.post('/approveSubcontractPayment', asyncHandler(async (req, res) => {
  const { userId, userRole } = requireActor(req);
  const { billingId } = req.body || {};
  if (!billingId) throw Object.assign(new Error('Billing ID is required'), { statusCode: 400 });
  const { billing, projectId } = await resolveProjectForBilling(billingId);
  await assertBackendProjectAccess(prisma, userId, userRole, projectId);

  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.subcontractBilling.updateMany({
      where: { id: billingId, status: 'ENDORSED_FOR_PAYMENT' },
      data: { status: 'APPROVED_FOR_PAYMENT' },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`SUBCONTRACT_PAYMENT_REPLAY_BLOCKED: Billing must be ENDORSED_FOR_PAYMENT to approve (current: ${billing.status})`),
        { statusCode: 409 }
      );
    }
    await tx.subcontractPayment.updateMany({
      where: { billingId, status: 'ENDORSED_BY_FINANCE' },
      data: { status: 'APPROVED_BY_MANAGEMENT' },
    });
    return await tx.subcontractBilling.findUnique({ where: { id: billingId } });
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
      where: { id: billingId, status: 'ENDORSED_FOR_PAYMENT' },
      data: { status: 'REJECTED_PAYMENT' },
    });
    if (claimed.count !== 1) {
      throw Object.assign(
        new Error(`INVALID_TRANSITION: Cannot reject payment from status ${billing.status}`),
        { statusCode: 409 }
      );
    }
    await tx.subcontractPayment.updateMany({
      where: { billingId, status: 'ENDORSED_BY_FINANCE' },
      data: { status: 'REJECTED_BY_MANAGEMENT' },
    });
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
    where: { id: billingId, status: 'APPROVED_FOR_PAYMENT' },
    data: { status: 'PAID' },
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
