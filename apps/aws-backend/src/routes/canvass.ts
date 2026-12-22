// @ts-nocheck
import crypto from 'crypto';
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
import { hasPermission, requirePermission } from '../lib/permissions';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';

const router = Router();
const prisma = backendPrisma;

function isAuthErrorMessage(msg: string): boolean {
  return /UBOQ_PBAC|UBOQ_SOD|Unauthorized Action|Access Denied|UNAUTHORIZED|FORBIDDEN/i.test(msg);
}

function sanitizeOptionalText(val: unknown, maxLen = 80): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

async function resolveCanvassActorLineage(tx: any, canvassId: string) {
  const logs = await tx.auditLog.findMany({
    where: {
      moduleName: 'PROCUREMENT',
      transactionId: canvassId,
      actionType: {
        in: [
          'CANVASS_COMPARE_AND_RECOMMEND',
          'CANVASS_QUOTATION_UPDATED',
          'CANVASS_ENDORSED',
          'CANVASS_APPROVED',
          'CANVASS_RETURNED',
        ],
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const latestReset = logs.find(
    (l: any) => l.actionType === 'CANVASS_QUOTATION_UPDATED' || l.actionType === 'CANVASS_RETURNED'
  );
  const resetAtMs = latestReset ? new Date(latestReset.createdAt).getTime() : 0;

  const latestRecommend = logs.find(
    (l: any) =>
      l.actionType === 'CANVASS_COMPARE_AND_RECOMMEND' &&
      new Date(l.createdAt).getTime() >= resetAtMs
  );
  const recAtMs = latestRecommend ? new Date(latestRecommend.createdAt).getTime() : resetAtMs;

  const latestEndorse = logs.find(
    (l: any) =>
      l.actionType === 'CANVASS_ENDORSED' &&
      new Date(l.createdAt).getTime() >= recAtMs
  );
  const endAtMs = latestEndorse ? new Date(latestEndorse.createdAt).getTime() : recAtMs;

  const latestApprove = logs.find(
    (l: any) =>
      l.actionType === 'CANVASS_APPROVED' &&
      new Date(l.createdAt).getTime() >= endAtMs
  );

  return {
    recommendedById: latestRecommend?.userId || null,
    recommendedRole: latestRecommend?.userRole || null,
    endorsedById: latestEndorse?.userId || null,
    endorsedRole: latestEndorse?.userRole || null,
    approvedById: latestApprove?.userId || null,
    approvedRole: latestApprove?.userRole || null,
  };
}

function getPbacContext(req: any) {
  return {
    userId: (req.user?.id || req.headers['x-user-session']) as string | undefined,
    userRole: req.user?.role as string | undefined,
    activeProjectId: req.headers['x-active-project-id'] as string | undefined,
    simulatedRole: req.headers['x-simulated-role'] as string | undefined,
  };
}

// Create Canvass Form
router.post('/', async (req, res) => {
  try {
    const { mrId } = req.body;
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canCreate', simulatedRole);

    const mr = await prisma.materialRequest.findUnique({
      where: { id: mrId },
      include: { items: true, project: true }
    });

    if (!mr) return res.status(404).json({ success: false, error: 'Material request not found' });

    await assertBackendProjectAccess(prisma, userId, userRole, mr.projectId);

    const hasGovernedItems =
      Boolean(mr.project?.uboqGovernanceEnabled) || mr.items.some((i) => Boolean(i.canonicalResourceId));
    if (hasGovernedItems && mr.status !== 'APPROVED') {
      return res.status(409).json({
        success: false,
        error: `UBOQ_CANVASS_REQUIRES_APPROVED_MRF: Governed MaterialRequest ${mr.mrNumber} must be APPROVED before canvassing`,
      });
    }

    const existingCanvass = await prisma.canvassForm.findFirst({
      where: { mrId: mrId }
    });

    if (existingCanvass) {
      return res.json({ success: true, canvassId: existingCanvass.id });
    }

    const currentYear = new Date().getFullYear();
    const prefix = `CANV-${currentYear}-`;
    const lastCanvass = await prisma.canvassForm.findFirst({
      where: { canvassNumber: { startsWith: prefix } },
      orderBy: { canvassNumber: 'desc' },
      select: { canvassNumber: true }
    });

    let nextNumber = 1;
    if (lastCanvass && lastCanvass.canvassNumber) {
      const lastInt = parseInt(lastCanvass.canvassNumber.substring(prefix.length), 10);
      if (!isNaN(lastInt)) nextNumber = lastInt + 1;
    }
    const canvassNumber = `${prefix}${String(nextNumber).padStart(4, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const canvass = await prisma.canvassForm.create({
      data: {
        canvassNumber,
        mrId: mr.id,
        projectId: mr.projectId,
        preparedById: userId,
        status: 'DRAFT',
        items: {
          create: mr.items.map(item => ({
            quantityRequired: item.approvedQuantity || item.quantity,
            consolidatedBoqItemId: item.consolidatedBoqItemId,
            canonicalResourceId: item.canonicalResourceId || null,
            uboqResourceRequirementId: item.uboqResourceRequirementId || null,
            resourceUnit: item.resourceUnit || null,
            mrItemId: item.id,
          }))
        }
      }
    });

    res.json({ success: true, canvassId: canvass.id });
  } catch (error: any) {
    console.error('Error creating canvass:', error);
    const msg = String(error?.message || 'Failed to create canvass form');
    const status = /UBOQ_PBAC|Access Denied|UNAUTHORIZED|FORBIDDEN/i.test(msg) ? 403 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Add Supplier Quotation
router.post('/:id/quotations', async (req, res) => {
  try {
    const { id } = req.params;
    const { supplierId, items, deliveryPeriod, paymentTerms } = req.body;
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canCreate', simulatedRole);
    const canvass = await prisma.canvassForm.findUnique({
      where: { id },
      include: { items: true, quotations: { select: { id: true, supplierId: true } } },
    });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);
    if (canvass.status !== 'DRAFT') {
      return res.status(409).json({ success: false, error: 'Quotations can only be added while the canvass is in DRAFT status.' });
    }
    if (!supplierId) {
      return res.status(400).json({ success: false, error: 'Select a supplier before saving a quotation.' });
    }
    if (canvass.quotations.some((q) => q.supplierId === supplierId)) {
      return res.status(409).json({ success: false, error: 'A quotation for this supplier already exists on this canvass. Use Edit to update it.' });
    }

    const ciMap = new Map(canvass.items.map((ci) => [ci.id, ci]));

    if (!Array.isArray(items) || !items.length || items.some(i => !ciMap.has(i.canvassItemId) || !Number.isFinite(i.unitCost) || i.unitCost <= 0 || !Number.isFinite(i.quantityAvailable) || i.quantityAvailable <= 0)) {
      return res.status(400).json({ success: false, error: 'Invalid quotation lines: enter positive unit costs and quantities for canvassed items.' });
    }
    const cleanDelivery = sanitizeOptionalText(deliveryPeriod, 80);
    const cleanPayment = sanitizeOptionalText(paymentTerms, 80);

    const quotation = await prisma.$transaction(async tx => {
      await tx.canvassForm.update({ where: { id, status: 'DRAFT', updatedAt: canvass.updatedAt }, data: { aiSummary: null, recommendedSupplierId: null } });
      await tx.supplierQuotation.updateMany({ where: { canvassFormId: id }, data: { isRecommended: false, aiRank: null, aiRationale: null } });
      const created = await tx.supplierQuotation.create({
        data: {
          canvassFormId: id,
          supplierId: supplierId,
          status: 'RECEIVED',
          deliveryPeriod: cleanDelivery,
          paymentTerms: cleanPayment,
          totalAmount: items.reduce((acc: number, item: any) => acc + (item.unitCost * item.quantityAvailable), 0),
          items: {
            create: items.map((item: any) => {
              const ci = ciMap.get(item.canvassItemId);
              return {
                canvassItemId: item.canvassItemId,
                unitCost: item.unitCost,
                quantityAvailable: item.quantityAvailable,
                totalCost: item.unitCost * item.quantityAvailable,
                brand: item.brand,
                remarks: item.remarks,
                resourceUnit: item.resourceUnit || ci?.resourceUnit || null,
              };
            })
          }
        }
      });
      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'PURCHASING_OFFICER',
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: 'CANVASS_QUOTATION_UPDATED',
          newValue: JSON.stringify({ quotationId: created.id, supplierId, totalAmount: created.totalAmount, deliveryPeriod: cleanDelivery, paymentTerms: cleanPayment }),
          remarks: `Added supplier quotation on ${canvass.canvassNumber}; prior comparison cleared if any.`,
        },
      });
      return created;
    });

    res.json({ success: true, quotationId: quotation.id });
  } catch (error: any) {
    console.error('Error adding quotation:', error);
    const msg = String(error?.message || 'Failed to add quotation');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Update Supplier Quotation
router.put('/:id/quotations/:quotationId', async (req, res) => {
  try {
    const { id, quotationId } = req.params;
    const { supplierId, items, deliveryPeriod, paymentTerms } = req.body;
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canEditDraft', simulatedRole);

    const canvass = await prisma.canvassForm.findUnique({
      where: { id },
      include: { items: true, quotations: { select: { id: true, supplierId: true } } },
    });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);
    if (canvass.status !== 'DRAFT') {
      return res.status(409).json({ success: false, error: 'Quotations can only be edited while the canvass is in DRAFT status.' });
    }
    if (!supplierId) {
      return res.status(400).json({ success: false, error: 'Select a supplier before saving a quotation.' });
    }
    if (canvass.quotations.some((q) => q.supplierId === supplierId && q.id !== quotationId)) {
      return res.status(409).json({ success: false, error: 'Another quotation for this supplier already exists on this canvass.' });
    }
    const ciMap = new Map(canvass.items.map((ci) => [ci.id, ci]));

    if (!Array.isArray(items) || !items.length || items.some(i => !ciMap.has(i.canvassItemId) || !Number.isFinite(i.unitCost) || i.unitCost <= 0 || !Number.isFinite(i.quantityAvailable) || i.quantityAvailable <= 0)) {
      return res.status(400).json({ success: false, error: 'Invalid quotation lines: enter positive unit costs and quantities for canvassed items.' });
    }
    const cleanDelivery = deliveryPeriod !== undefined ? sanitizeOptionalText(deliveryPeriod, 80) : undefined;
    const cleanPayment = paymentTerms !== undefined ? sanitizeOptionalText(paymentTerms, 80) : undefined;

    await prisma.$transaction(async tx => {
      await tx.canvassForm.update({ where: { id, status: 'DRAFT', updatedAt: canvass.updatedAt }, data: { aiSummary: null, recommendedSupplierId: null } });
      await tx.supplierQuotation.updateMany({ where: { canvassFormId: id }, data: { isRecommended: false, aiRank: null, aiRationale: null } });

      const totalAmount = items.reduce((acc: number, item: any) => acc + (item.unitCost * item.quantityAvailable), 0);
      const updateData: any = {
        supplierId,
        totalAmount,
        items: {
          deleteMany: {},
          create: items.map((item: any) => {
            const ci = ciMap.get(item.canvassItemId);
            return {
              canvassItemId: item.canvassItemId,
              unitCost: item.unitCost,
              quantityAvailable: item.quantityAvailable,
              totalCost: item.unitCost * item.quantityAvailable,
              brand: item.brand,
              remarks: item.remarks,
              resourceUnit: item.resourceUnit || ci?.resourceUnit || null,
            };
          })
        }
      };
      if (cleanDelivery !== undefined) updateData.deliveryPeriod = cleanDelivery;
      if (cleanPayment !== undefined) updateData.paymentTerms = cleanPayment;

      const updated = await tx.supplierQuotation.update({
        where: { id: quotationId, canvassFormId: id },
        data: updateData,
      });

      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'PURCHASING_OFFICER',
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: 'CANVASS_QUOTATION_UPDATED',
          newValue: JSON.stringify({ quotationId, supplierId, totalAmount, deliveryPeriod: cleanDelivery, paymentTerms: cleanPayment }),
          remarks: `Updated supplier quotation on ${canvass.canvassNumber}; prior comparison cleared for re-tabulation.`,
        },
      });
      return updated;
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Error updating quotation:', error);
    const msg = String(error?.message || 'Failed to update quotation');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Auto Generate PO (Class A commitment origination — requires active APPROVED PRR per Correction 1)
router.post('/:id/generate-po', async (req, res) => {
  try {
    const { id } = req.params;
    const { supplierId } = req.body;
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PURCHASE_ORDER', 'canCreate', simulatedRole);

    const canvass = await prisma.canvassForm.findUnique({
      where: { id },
      include: { mr: true }
    });

    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);

    const existingPo = await prisma.purchaseOrder.findFirst({
      where: { canvassFormId: id, status: { not: 'CANCELLED' } },
      select: { id: true, poNumber: true, status: true },
    });
    if (existingPo) {
      return res.status(409).json({
        success: false,
        error: `A Purchase Order (${existingPo.poNumber}) has already been generated for this canvass.`,
        poId: existingPo.id,
        poNumber: existingPo.poNumber,
      });
    }

    if (canvass.status !== 'APPROVED' || !supplierId || supplierId !== canvass.recommendedSupplierId) {
      return res.status(409).json({ success: false, error: 'Approved canvass recommendation is required before generating a Purchase Order.' });
    }
    const quotation = await prisma.supplierQuotation.findFirst({
      where: { canvassFormId: id, supplierId: supplierId },
      include: {
        items: {
          include: {
            canvassItem: {
              include: {
                canonicalResource: true,
                uboqResourceRequirement: true,
                mrItem: true,
              },
            },
          },
        },
      },
    });

    if (!quotation) return res.status(404).json({ success: false, error: 'Quotation not found' });

    for (const qi of quotation.items) {
      const ci = qi.canvassItem;
      if (ci.canonicalResourceId) {
        if (
          !ci.uboqResourceRequirement ||
          ci.uboqResourceRequirement.status !== 'APPROVED' ||
          ci.canonicalResource?.activeApprovedPrId !== ci.uboqResourceRequirementId
        ) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_INACTIVE_PRR_FOR_NEW_COMMITMENT: Cannot generate PO against non-active PRR ${ci.uboqResourceRequirementId}`,
          });
        }
        const poQty = qi.quantityAvailable || ci.quantityRequired;
        if (poQty > ci.quantityRequired + 0.0001) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_PO_EXCEEDS_CANVASS_QTY: PO qty (${poQty}) exceeds canvassed MRF qty (${ci.quantityRequired})`,
          });
        }
      }
    }

    const currentYear = new Date().getFullYear();
    const prefix = `PO-${currentYear}-`;
    const lastPO = await prisma.purchaseOrder.findFirst({
      where: { poNumber: { startsWith: prefix } },
      orderBy: { poNumber: 'desc' },
      select: { poNumber: true }
    });

    let nextNumber = 1;
    if (lastPO && lastPO.poNumber) {
      const lastInt = parseInt(lastPO.poNumber.substring(prefix.length), 10);
      if (!isNaN(lastInt)) nextNumber = lastInt + 1;
    }
    const poNumber = `${prefix}${String(nextNumber).padStart(4, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const po = await prisma.$transaction(async (tx) => {
      const createdPo = await tx.purchaseOrder.create({
        data: {
          poNumber,
          supplierId,
          mrId: canvass.mrId,
          canvassFormId: canvass.id,
          preparerId: userId,
          status: 'DRAFT',
          totalAmount: quotation.totalAmount,
          netAmount: quotation.totalAmount,
          items: {
            create: quotation.items.map(qi => {
              const ci = qi.canvassItem;
              const poQty = qi.quantityAvailable || ci.quantityRequired;
              return {
                quantity: poQty,
                unitCost: qi.unitCost,
                consolidatedBoqItemId: ci.consolidatedBoqItemId,
                canonicalResourceId: ci.canonicalResourceId || null,
                uboqResourceRequirementId: ci.uboqResourceRequirementId || null,
                resourceUnit: ci.resourceUnit || null,
                mrItemId: ci.mrItemId || null,
                canvassItemId: ci.id,
              };
            })
          }
        }
      });

      await tx.canvassForm.update({
        where: { id, status: 'APPROVED', recommendedSupplierId: supplierId },
        data: { status: 'COMPLETED' }
      });

      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'PURCHASING_OFFICER',
          moduleName: 'PURCHASE_ORDER',
          transactionId: createdPo.id,
          actionType: 'PO_GENERATED_FROM_CANVASS',
          newValue: JSON.stringify({ poId: createdPo.id, poNumber: createdPo.poNumber, canvassId: id, supplierId, totalAmount: createdPo.totalAmount }),
          remarks: `Generated draft PO ${createdPo.poNumber} from approved canvass ${canvass.canvassNumber}.`,
        },
      });

      return createdPo;
    });

    res.json({ success: true, poId: po.id, poNumber: po.poNumber });
  } catch (error: any) {
    console.error('Error generating PO:', error);
    const msg = String(error?.message || 'Failed to generate PO');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Send Canvass Email
router.post('/:id/email', async (req, res) => {
  try {
    const { id } = req.params;
    const { supplierIds } = req.body;

    const canvass = await prisma.canvassForm.findUnique({
      where: { id },
      include: { mr: true }
    });

    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });

    const suppliers = await prisma.supplier.findMany({
      where: { id: { in: supplierIds } }
    });

    res.json({ 
      success: true, 
      message: `Preview only. ${suppliers.length} supplier(s) selected. No messages sent.` 
    });
  } catch (error: any) {
    console.error('Error sending canvass email:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to send emails' });
  }
});

// Approve Recommendation (Independent Approver — PROCUREMENT.canApprove + strict persisted actor SoD)
router.post('/:id/approve', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userRole, simulatedRole } = getPbacContext(req);
    
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canApprove', simulatedRole);

    const canvass = await prisma.canvassForm.findUnique({ where: { id } });

    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);
    if (!canvass.recommendedSupplierId) {
      return res.status(400).json({ success: false, error: 'No recommended supplier to approve.' });
    }

    if (canvass.status !== 'ENDORSED' || !canvass.aiSummary) {
      return res.status(409).json({ success: false, error: 'Canvass must be ENDORSED with a current comparison before approval. Refresh the form.' });
    }

    const lineage = await resolveCanvassActorLineage(prisma, id);
    if (!lineage.recommendedById || !lineage.endorsedById) {
      return res.status(409).json({
        success: false,
        error: 'Persisted recommender or endorser identity could not be verified. Return this canvass to draft and complete independent recommendation and endorsement before approval.',
      });
    }

    if (
      canvass.preparedById === userId ||
      lineage.recommendedById === userId ||
      lineage.endorsedById === userId
    ) {
      return res.status(403).json({
        success: false,
        error: 'UBOQ_SOD_VIOLATION: Segregation of Duties — you cannot approve a canvass that you prepared, recommended, or endorsed. An independent approver is required.',
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.canvassForm.update({
        where: { id, status: 'ENDORSED', updatedAt: canvass.updatedAt },
        data: { status: 'APPROVED' }
      });
      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'PROJECT_DIRECTOR',
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: 'CANVASS_APPROVED',
          oldValue: 'ENDORSED',
          newValue: 'APPROVED',
          remarks: `Independent approval recorded for ${canvass.canvassNumber} (recommendedSupplierId=${canvass.recommendedSupplierId}).`,
        },
      });
    });

    res.json({ success: true, message: 'Canvass recommendation approved. Purchasing may now generate the Purchase Order.' });
  } catch (error: any) {
    console.error('Error approving canvass recommendation:', error);
    const msg = String(error?.message || 'Failed to approve recommendation');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Endorse Recommendation (Independent Endorser — PROCUREMENT.canReview + strict persisted actor SoD)
router.post('/:id/endorse', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userRole, simulatedRole } = getPbacContext(req);
    
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canReview', simulatedRole);

    const canvass = await prisma.canvassForm.findUnique({ where: { id } });

    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);
    if (!canvass.recommendedSupplierId) {
      return res.status(400).json({ success: false, error: 'No recommended supplier to endorse. Run AI Comparison first.' });
    }

    if (canvass.status !== 'DRAFT' || !canvass.aiSummary) {
      return res.status(409).json({ success: false, error: 'Canvass must be in DRAFT status with a current AI comparison before endorsement. Refresh the form.' });
    }

    const lineage = await resolveCanvassActorLineage(prisma, id);
    if (!lineage.recommendedById) {
      return res.status(409).json({
        success: false,
        error: 'Recommender actor identity could not be verified from persisted audit records. Have an authorized Purchasing Officer re-run AI Comparison before endorsement.',
      });
    }

    if (canvass.preparedById === userId || lineage.recommendedById === userId) {
      return res.status(403).json({
        success: false,
        error: 'UBOQ_SOD_VIOLATION: Segregation of Duties — you cannot endorse a canvass or supplier recommendation that you prepared or generated. An independent Project Manager or reviewer must endorse it.',
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.canvassForm.update({
        where: { id, status: 'DRAFT', updatedAt: canvass.updatedAt },
        data: { status: 'ENDORSED' }
      });
      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'PROJECT_MANAGER',
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: 'CANVASS_ENDORSED',
          oldValue: 'DRAFT',
          newValue: 'ENDORSED',
          remarks: `Independent endorsement recorded for ${canvass.canvassNumber} (recommendedSupplierId=${canvass.recommendedSupplierId}); awaiting independent approval.`,
        },
      });
    });

    res.json({ success: true, message: 'Recommendation endorsed. Awaiting independent Project Director approval.' });
  } catch (error: any) {
    console.error('Error endorsing canvass recommendation:', error);
    const msg = String(error?.message || 'Failed to endorse recommendation');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Return Canvass Recommendation for Revision (Independent Reviewer on DRAFT or Independent Approver on ENDORSED)
router.post('/:id/return', async (req, res) => {
  try {
    const { id } = req.params;
    const reason = sanitizeOptionalText(req.body?.reason, 500);
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    if (!reason) {
      return res.status(400).json({ success: false, error: 'Provide a clear revision reason when returning a canvass.' });
    }

    const canvass = await prisma.canvassForm.findUnique({ where: { id } });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);

    const lineage = await resolveCanvassActorLineage(prisma, id);

    if (canvass.status === 'DRAFT') {
      await requirePermission(userId, 'PROCUREMENT', 'canReview', simulatedRole);
      if (!canvass.aiSummary && !canvass.recommendedSupplierId) {
        return res.status(409).json({ success: false, error: 'No active recommendation to return on this draft.' });
      }
      if (canvass.preparedById === userId || lineage.recommendedById === userId) {
        return res.status(403).json({
          success: false,
          error: 'UBOQ_SOD_VIOLATION: Preparers and recommenders may edit quotations directly instead of returning their own proposal.',
        });
      }
    } else if (canvass.status === 'ENDORSED') {
      const canApprove = await hasPermission(userId, 'PROCUREMENT', 'canApprove', simulatedRole);
      const canReturn = await hasPermission(userId, 'PROCUREMENT', 'canReturnForCorrection', simulatedRole);
      if (!canApprove && !canReturn) {
        return res.status(403).json({ success: false, error: 'Unauthorized Action: You do not have permission to return an endorsed canvass.' });
      }
      if (canvass.preparedById === userId || lineage.endorsedById === userId) {
        return res.status(403).json({
          success: false,
          error: 'UBOQ_SOD_VIOLATION: Segregation of Duties — an independent reviewer or approver must return this endorsed canvass.',
        });
      }
    } else {
      return res.status(409).json({ success: false, error: 'Only DRAFT (with recommendation) or ENDORSED canvass forms can be returned for revision.' });
    }

    const previousStatus = canvass.status;
    await prisma.$transaction(async (tx) => {
      await tx.canvassForm.update({
        where: { id, status: previousStatus, updatedAt: canvass.updatedAt },
        data: { status: 'DRAFT', aiSummary: null, recommendedSupplierId: null },
      });
      await tx.supplierQuotation.updateMany({
        where: { canvassFormId: id },
        data: { isRecommended: false, aiRank: null, aiRationale: null },
      });
      await tx.auditLog.create({
        data: {
          userId,
          userRole: userRole || 'REVIEWER',
          moduleName: 'PROCUREMENT',
          transactionId: id,
          actionType: 'CANVASS_RETURNED',
          oldValue: previousStatus,
          newValue: 'DRAFT',
          remarks: `Returned ${canvass.canvassNumber} for revision: ${reason}`,
        },
      });
    });

    res.json({ success: true, message: 'Canvass returned to DRAFT for Purchasing revision.' });
  } catch (error: any) {
    console.error('Error returning canvass:', error);
    const msg = String(error?.message || 'Failed to return canvass');
    const status = isAuthErrorMessage(msg) ? 403 : error?.code === 'P2025' ? 409 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Delete Canvass (H2 fix: never allow simulatedRole header to escalate to SUPER_ADMIN)
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = getPbacContext(req);
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    if (user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, error: 'Unauthorized: Only actual SUPER_ADMIN can delete canvass forms' });
    }

    const linkedGovPos = await prisma.purchaseOrder.count({
      where: {
        canvassFormId: id,
        items: { some: { canonicalResourceId: { not: null } } },
      },
    });
    if (linkedGovPos > 0) {
      return res.status(409).json({
        success: false,
        error: 'UBOQ_CANVASS_DELETE_BLOCKED: Cannot delete canvass form linked to resource-governed PurchaseOrder',
      });
    }

    await prisma.canvassForm.delete({ where: { id } });
    
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error deleting canvass:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete canvass' });
  }
});

export default router;

