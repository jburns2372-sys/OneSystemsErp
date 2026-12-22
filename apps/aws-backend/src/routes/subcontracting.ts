// @ts-nocheck
import { invokeH02ProjectMutation } from '../lib/h02ProjectMutation';
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
import { requirePermission } from '../lib/permissions';

const router = Router();
const prisma = backendPrisma;

function getPbacContext(req: any) {
  return {
    userId: req.headers['x-user-session'] as string | undefined,
    activeProjectId: req.headers['x-active-project-id'] as string | undefined,
    simulatedRole: req.headers['x-simulated-role'] as string | undefined,
  };
}

// ---------------------------------------------------------
// JOB ORDERS
// ---------------------------------------------------------

router.post('/job-orders', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    const data = req.body;

    if (!data.jobNumber) data.jobNumber = 'JO-' + Date.now();
    const existing = await backendPrisma.jobOrder.findUnique({ where: { jobNumber: data.jobNumber } });
    if (existing) throw new Error(`A Job Order with number "${data.jobNumber}" already exists.`);
    
    if (data.startDate) data.startDate = new Date(data.startDate);
    if (data.completionDate) data.completionDate = new Date(data.completionDate);
    
    if (data.contractAmount > 250000) {
      data.isThresholdExceeded = true;
      data.thresholdWarning = "This Job Order amount exceeds the standard Job Order limit. Consider converting this to a full subcontract.";
    }

    const boqReferenceIds = data.boqReferenceIds || [];
    if (boqReferenceIds.length > 0) {
      const pureBoqIds = boqReferenceIds.filter((id: string) => id !== '1_LOT');
      if (pureBoqIds.length > 0) {
        const existingSubcontract = await prisma.subcontractorBOQItem.findFirst({
          where: { awardedBoqItemId: { in: pureBoqIds } }
        });
        if (existingSubcontract) throw new Error(`Conflict Error: One or more selected BOQ items are already assigned to an active Subcontract Package.`);
      }
    }

    const existingJOs = await backendPrisma.jobOrder.findMany({
      where: { projectId: data.projectId, subcontractorId: data.subcontractorId }
    });

    const isDuplicate = existingJOs.some(jo => {
      const existingIds = Array.isArray(jo.boqReferenceIds) ? jo.boqReferenceIds : [];
      if (existingIds.length === boqReferenceIds.length && existingIds.length > 0) {
        const sortedExisting = [...existingIds].sort();
        const sortedIncoming = [...boqReferenceIds].sort();
        return sortedExisting.every((val, index) => val === sortedIncoming[index]);
      }
      return false;
    });

    if (isDuplicate) throw new Error("Duplicate Error: A Job Order for this Subcontractor with the exact same BOQ scope already exists.");

    const { durationDays, boqReferenceIds: _, jobOrderType, ...prismaData } = data;
    prismaData.boqReferenceId = boqReferenceIds;

    const result = await backendPrisma.jobOrder.create({ data: prismaData });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/job-orders/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canEdit', simulatedRole);
    const { id } = req.params;
    const data = req.body;

    if (data.startDate) data.startDate = new Date(data.startDate);
    if (data.completionDate) data.completionDate = new Date(data.completionDate);
    
    if (data.contractAmount > 250000) {
      data.isThresholdExceeded = true;
      data.thresholdWarning = "This Job Order amount exceeds the standard Job Order limit. Consider converting this to a full subcontract.";
    } else {
      data.isThresholdExceeded = false;
      data.thresholdWarning = null;
    }

    const existing = await backendPrisma.jobOrder.findUnique({
      where: { id },
      include: { subcontractAccomplishments: true, subcontractBillings: true }
    });
    
    if (existing) {
      const isLocked = existing.subcontractAccomplishments.some((a: any) => a.status === 'APPROVED') || 
                       existing.subcontractBillings.some((b: any) => b.status === 'APPROVED_FOR_PAYMENT' || b.paymentStatus === 'PAID');
      if (isLocked) throw new Error("Job Order is locked and cannot be edited because accomplishments or payments have been processed.");
    }

    const boqReferenceId = data.boqReferenceIds || [];
    const { durationDays, project, subcontractor, subcontractAccomplishments, subcontractBillings, boqReferenceIds: _, jobOrderType, ...prismaData } = data;
    prismaData.boqReferenceId = boqReferenceId;

    const result = await backendPrisma.jobOrder.update({ where: { id }, data: prismaData });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.delete('/job-orders/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canDelete', simulatedRole);
    await invokeH02ProjectMutation(req, 'DELETE_JOB_ORDER', req.params.id);
    res.json({ success: true });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/job-orders/:id/status', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    const { id } = req.params;
    const { newStatus } = req.body;
    const reqPerm = ['APPROVED', 'ACTIVE', 'REJECTED'].includes(String(newStatus || '').toUpperCase())
      ? 'canApprove'
      : 'canEdit';
    await requirePermission(userId!, 'SUBCONTRACTING', reqPerm, simulatedRole);

    const jo = await backendPrisma.jobOrder.findUnique({ where: { id }, include: { project: true, subcontractor: true } });
    if (!jo) throw new Error("Job order not found");

    const result = await backendPrisma.jobOrder.update({ where: { id }, data: { status: newStatus } });

    const isApproved = newStatus === 'APPROVED';
    if (isApproved && jo.status !== 'APPROVED' && jo.consolidatedBoqItemId) {
      await prisma.commitmentLedger.create({
        data: {
          projectId: jo.projectId,
          consolidatedBoqItemId: jo.consolidatedBoqItemId,
          commitmentType: 'SUBCONTRACT',
          subcontractorName: jo.subcontractor?.name || '',
          approvedAmount: jo.contractAmount,
          remainingCommitment: jo.contractAmount,
          status: 'ACTIVE'
        }
      });
      await prisma.consolidatedBOQItem.update({
        where: { id: jo.consolidatedBoqItemId },
        data: { committedCost: { increment: jo.contractAmount } }
      });
    }

    res.json({ success: true, data: result });
  } catch (error: any) {
    const msg = String(error?.message || 'Failed to update job order status');
    const code = /Unauthorized Action|UBOQ_PBAC|FORBIDDEN|Access Denied/i.test(msg) ? 403 : 500;
    res.status(code).json({ success: false, error: msg });
  }
});

router.put('/job-orders/:id/unlock', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canEdit', simulatedRole);
    const result = await backendPrisma.jobOrder.update({ where: { id: req.params.id }, data: { status: 'FOR_FINANCIAL_REVIEW' } });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

// ---------------------------------------------------------
// SUBCONTRACTING
// ---------------------------------------------------------

router.post('/subcontractors', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    const result = await prisma.subcontractor.create({ data: req.body });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/subcontractors/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canEdit', simulatedRole);
    const result = await prisma.subcontractor.update({ where: { id: req.params.id }, data: req.body });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.delete('/subcontractors/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canDelete', simulatedRole);
    await prisma.subcontractor.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.post('/packages', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    const data = { ...(req.body || {}) };
    if (!data.packageNumber) data.packageNumber = 'SP-' + Date.now();
    const result = await backendPrisma.$transaction(async (tx) => {
      const rpcRows: any = await tx.$queryRaw`
        SELECT public.phase9_create_governed_subcontract_package(
          ${JSON.stringify(data)}::jsonb,
          '[]'::jsonb,
          NULL::jsonb
        ) AS created
      `;
      const createdId = rpcRows?.[0]?.created?.id;
      return tx.subcontractPackage.findUnique({ where: { id: createdId } });
    });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/packages/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canEdit', simulatedRole);
    const result = await backendPrisma.subcontractPackage.update({ where: { id: req.params.id }, data: req.body });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.post('/accomplishments', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    const data = req.body;
    if (data.cumulativePercent > 100) throw new Error("Cumulative accomplishment cannot exceed 100%");
    const result = await prisma.subcontractAccomplishment.create({ data });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.post('/billings', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    const data = req.body;
    if (!data.billingNumber) data.billingNumber = 'BILL-' + Date.now();
    const result = await prisma.subcontractBilling.create({ data });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.post('/packages/full', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canCreate', simulatedRole);
    let { packageData, boqItems, powData } = req.body;

    if (boqItems && boqItems.length > 0) {
      const awardedBoqIds = boqItems.map((item: any) => item.id).filter(Boolean);
      if (awardedBoqIds.length > 0) {
        const conflictingJO = await backendPrisma.jobOrder.findFirst({
          where: { boqReferenceId: { in: awardedBoqIds } }
        });
        if (conflictingJO) throw new Error(`Conflict Error: BOQ item is already assigned to active Job Order (${conflictingJO.jobNumber}).`);
      }
    }

    const result = await backendPrisma.$transaction(async (tx) => {
      const pkgPayload = { ...(packageData || {}) };
      if (!pkgPayload.packageNumber) pkgPayload.packageNumber = 'SP-' + Date.now();
      const normalizedBoq = Array.isArray(boqItems) ? boqItems : [];
      const normalizedPow = powData && typeof powData === 'object' ? powData : null;

      const rpcRows: any = await tx.$queryRaw`
        SELECT public.phase9_create_governed_subcontract_package(
          ${JSON.stringify(pkgPayload)}::jsonb,
          ${JSON.stringify(normalizedBoq)}::jsonb,
          ${normalizedPow ? JSON.stringify(normalizedPow) : null}::jsonb
        ) AS created
      `;
      const createdId = rpcRows?.[0]?.created?.id;
      return tx.subcontractPackage.findUnique({ where: { id: createdId } });
    });

    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/packages/full/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canEdit', simulatedRole);
    let { packageData, boqItems, powData } = req.body;
    const { id } = req.params;

    const result = await backendPrisma.$transaction(async (tx) => {
      if (packageData.startDate) packageData.startDate = new Date(packageData.startDate);
      if (packageData.targetCompletion) packageData.targetCompletion = new Date(packageData.targetCompletion);

      const { project, subcontractor, programOfWorks, accomplishments, billings, jobOrders, ...cleanData } = packageData;
      const updatedPackage = await tx.subcontractPackage.update({ where: { id }, data: cleanData });

      if (powData) {
        if (powData.startDate) powData.startDate = new Date(powData.startDate);
        if (powData.endDate) powData.endDate = new Date(powData.endDate);

        const existingPow = await tx.programOfWorks.findFirst({ where: { packageId: id } });
        if (existingPow) {
          await tx.programOfWorks.update({ where: { id: existingPow.id }, data: powData });
        } else {
          await tx.programOfWorks.create({ data: { ...powData, packageId: id } });
        }
      }

      return updatedPackage;
    });

    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.delete('/packages/:id', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'SUBCONTRACTING', 'canDelete', simulatedRole);
    const { id } = req.params;
    await invokeH02ProjectMutation(req, 'DELETE_PACKAGE', id);
    res.json({ success: true });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

router.put('/packages/:id/status', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    const { id } = req.params;
    const { status } = req.body;
    const reqPerm = ['APPROVED', 'ACTIVE', 'REJECTED'].includes(String(status || '').toUpperCase())
      ? 'canApprove'
      : 'canEdit';
    await requirePermission(userId!, 'SUBCONTRACTING', reqPerm, simulatedRole);
    const isApproved = status === 'APPROVED';
    
    const pkg = await backendPrisma.subcontractPackage.findUnique({ where: { id }, include: { project: true, subcontractor: true } });
    if (!pkg) throw new Error("Package not found");

    const result = await backendPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT public.phase9_transition_subcontract_package(${String(id)}::text, ${String(status)}::text)`;
      return tx.subcontractPackage.findUnique({ where: { id } });
    });

    if (isApproved && pkg.status !== 'APPROVED' && pkg.consolidatedBoqItemId) {
      await prisma.commitmentLedger.create({
        data: {
          projectId: pkg.projectId,
          consolidatedBoqItemId: pkg.consolidatedBoqItemId,
          commitmentType: 'SUBCONTRACT',
          subcontractorName: pkg.subcontractor?.name || '',
          approvedAmount: pkg.contractAmount,
          remainingCommitment: pkg.contractAmount,
          status: 'ACTIVE'
        }
      });
      await prisma.consolidatedBOQItem.update({
        where: { id: pkg.consolidatedBoqItemId },
        data: { committedCost: { increment: pkg.contractAmount } }
      });
    }
    
    res.json({ success: true, data: result });
  } catch (error: any) {
    const msg = String(error?.message || 'Failed to update package status');
    const isSelfApproval = /H02_SUBCONTRACT_SELF_APPROVAL_DENIED/i.test(msg);
    const isAuthOrSod =
      isSelfApproval ||
      /Unauthorized Action|UBOQ_PBAC|FORBIDDEN|Access Denied|H02_SUBCONTRACT_.*DENIED|SOD_VIOLATION/i.test(msg);
    if (isSelfApproval) {
      return res.status(403).json({
        success: false,
        code: 'H02_SUBCONTRACT_SELF_APPROVAL_DENIED',
        error: 'Maker-Checker Separation of Duties: the creator of a governed subcontract package cannot self-approve it. An independent authorized approver is required.',
      });
    }
    res.status(isAuthOrSod ? 403 : 500).json({ success: false, error: msg });
  }
});

router.put('/packages/:id/unlock', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    // Explicit permission enforcement for unlocking is checked below
    const { id } = req.params;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { userRoles: { include: { role: true } } }
    });

    const packageBillings = await prisma.subcontractBilling.findMany({
      where: { packageId: id, status: { in: ['APPROVED_FOR_PAYMENT', 'PAID'] } }
    });

    const hasCompletedPayments = packageBillings.length > 0;
    let isAuthorized = false;
    
    if (hasCompletedPayments) {
      isAuthorized = user?.email === 'pd@gmail.com' || user?.role === 'PROJECT_DIRECTOR' || user?.role === 'SUPER_ADMIN' || user?.userRoles?.some(ur => ['SUPER_ADMIN', 'PROJECT_DIRECTOR'].includes(ur.role.roleCode));
    } else {
      isAuthorized = user?.email === 'pd@gmail.com' || user?.role === 'PROJECT_DIRECTOR' || user?.role === 'PROJECT_MANAGER' || user?.role === 'SUPER_ADMIN' || user?.userRoles?.some(ur => ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PROJECT_MANAGER'].includes(ur.role.roleCode));
    }

    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: hasCompletedPayments ? 'Unauthorized: Since payment has been approved/completed, only the Project Director can unlock this package.' : 'Unauthorized: Only Project Managers or Project Directors can unlock packages.' });
    }

    const result = await backendPrisma.subcontractPackage.update({ where: { id }, data: { isLocked: false } });
    res.json({ success: true, data: result });
  } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

export default router;
