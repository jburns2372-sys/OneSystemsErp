// @ts-nocheck
import crypto from 'crypto';
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
import { hasPermission, requirePermission } from '../lib/permissions';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';
import { parseDeliveryPeriod, parsePaymentTerms, evaluateWeightedQuotations } from '../lib/commercialTerms';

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
    if (cleanDelivery) {
      const pd = parseDeliveryPeriod(cleanDelivery);
      if (!pd.valid) return res.status(400).json({ success: false, code: 'INVALID_DELIVERY_PERIOD', error: pd.reason });
    }
    if (cleanPayment) {
      const pp = parsePaymentTerms(cleanPayment);
      if (!pp.valid) return res.status(400).json({ success: false, code: 'INVALID_PAYMENT_TERMS', error: pp.reason });
    }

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
    if (cleanDelivery) {
      const pd = parseDeliveryPeriod(cleanDelivery);
      if (!pd.valid) return res.status(400).json({ success: false, code: 'INVALID_DELIVERY_PERIOD', error: pd.reason });
    }
    if (cleanPayment) {
      const pp = parsePaymentTerms(cleanPayment);
      if (!pp.valid) return res.status(400).json({ success: false, code: 'INVALID_PAYMENT_TERMS', error: pp.reason });
    }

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

    const supplierRecord = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { isVatable: true } });
    const parsedPay = parsePaymentTerms(quotation.paymentTerms);
    const totalAmount = Number(quotation.totalAmount);
    const isVatable = Boolean(supplierRecord?.isVatable);
    const netAmount = isVatable ? Number((totalAmount / 1.12).toFixed(2)) : totalAmount;
    const vatAmount = isVatable ? Number((totalAmount - netAmount).toFixed(2)) : 0;

    const po = await prisma.$transaction(async (tx) => {
      const createdPo = await tx.purchaseOrder.create({
        data: {
          poNumber,
          supplierId,
          mrId: canvass.mrId,
          canvassFormId: canvass.id,
          preparerId: userId,
          status: 'DRAFT',
          totalAmount,
          netAmount,
          vatAmount,
          paymentTermsDays: parsedPay.valid ? parsedPay.paymentTermsDays : null,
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

// Non-Destructive Versioned Commercial Terms Supplement for Completed/Approved Canvasses (Section 62.18.5 §6 & §7)
// Preserves original SupplierQuotation rows, historical AI summary, and completed status untouched.
router.post('/:id/commercial-supplement', async (req, res) => {
  try {
    const { id } = req.params;
    const { quotations: supQuotes, sourceDocument, evidenceRef, reason, verificationStatus } = req.body || {};
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const canEdit = await hasPermission(userId, 'PROCUREMENT', 'canEditDraft', simulatedRole);
    const canCreate = await hasPermission(userId, 'PROCUREMENT', 'canCreate', simulatedRole);
    if (!canEdit && !canCreate) {
      return res.status(403).json({ success: false, error: 'Unauthorized Action: Procurement edit permission required to record a commercial supplement.' });
    }

    const cleanReason = sanitizeOptionalText(reason, 400);
    const cleanEvidence = sanitizeOptionalText(evidenceRef || sourceDocument, 300);
    if (!cleanReason || !cleanEvidence) {
      return res.status(400).json({ success: false, error: 'Both a correction reason and supporting source/evidence reference are required.' });
    }

    const canvass = await prisma.canvassForm.findUnique({
      where: { id },
      include: {
        quotations: { include: { supplier: { select: { id: true, name: true } } }, orderBy: { aiRank: 'asc' } },
      },
    });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);

    if (!Array.isArray(supQuotes) || supQuotes.length === 0) {
      return res.status(400).json({ success: false, error: 'Provide commercial term entries for the canvass quotations.' });
    }

    const quoteMap = new Map(canvass.quotations.map((q: any) => [q.supplierId, q]));
    const normalizedEntries: any[] = [];
    for (const q of canvass.quotations) {
      const match = supQuotes.find((s: any) => s.supplierId === q.supplierId || s.quotationId === q.id);
      const delivVal = match?.deliveryPeriod ?? q.deliveryPeriod;
      const payVal = match?.paymentTerms ?? q.paymentTerms;
      const pd = parseDeliveryPeriod(delivVal);
      const pp = parsePaymentTerms(payVal);
      if (!pd.valid || !pp.valid) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_COMMERCIAL_TERMS',
          error: `Invalid commercial terms for ${q.supplier.name}: ${[pd.reason, pp.reason].filter(Boolean).join(' ')}`,
        });
      }
      normalizedEntries.push({
        quotationId: q.id,
        supplierId: q.supplierId,
        supplierName: q.supplier.name,
        totalAmount: q.totalAmount,
        originalDeliveryPeriod: q.deliveryPeriod,
        originalPaymentTerms: q.paymentTerms,
        deliveryPeriod: pd.normalized || pd.raw,
        paymentTerms: pp.normalized || pp.raw,
        paymentTermsDays: pp.paymentTermsDays,
        paymentTrigger: pp.trigger,
      });
    }

    // Isolated non-mutating sensitivity comparison (NEVER mutates CanvassForm or SupplierQuotation!)
    const sensitivity = evaluateWeightedQuotations(normalizedEntries);
    const originalRanking = canvass.quotations
      .slice()
      .sort((a: any, b: any) => (a.aiRank ?? 99) - (b.aiRank ?? 99))
      .map((q: any) => q.supplierId);
    const newRanking = sensitivity.ranked.map((r: any) => r.supplierId);
    const rankingChanged = JSON.stringify(originalRanking) !== JSON.stringify(newRanking);
    const winnerChanged = sensitivity.recommendedSupplierId !== canvass.recommendedSupplierId;
    const commercialReviewRequired = Boolean(rankingChanged || winnerChanged || sensitivity.tied);

    const prevCount = await prisma.auditLog.count({
      where: { moduleName: 'PROCUREMENT', transactionId: id, actionType: 'CANVASS_COMMERCIAL_SUPPLEMENT' },
    });
    const revisionNumber = prevCount + 1;

    const payload = {
      originalTransactionId: id,
      canvassNumber: canvass.canvassNumber,
      revisionNumber,
      sourceDocument: sanitizeOptionalText(sourceDocument, 200) || null,
      evidenceRef: cleanEvidence,
      verificationStatus: sanitizeOptionalText(verificationStatus, 60) || 'SUPPLIER_CONFIRMED',
      reason: cleanReason,
      originalRecommendedSupplierId: canvass.recommendedSupplierId,
      originalRanking,
      supplementedRecommendedSupplierId: sensitivity.recommendedSupplierId,
      supplementedRanking: newRanking,
      rankingChanged,
      winnerChanged,
      tied: sensitivity.tied,
      commercialReviewRequired,
      statusFlag: commercialReviewRequired ? 'COMMERCIAL_REVIEW_REQUIRED' : 'RANKING_PRESERVED',
      quotations: normalizedEntries,
      scoredComparison: sensitivity.ranked.map((r: any) => ({
        rank: r.rank,
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        totalAmount: r.totalAmount,
        totalScore: Number(r.totalScore.toFixed(2)),
        priceScore: Number(r.priceScore.toFixed(2)),
        deliveryScore: r.deliveryScore,
        paymentScore: r.paymentScore,
      })),
    };

    const audit = await prisma.auditLog.create({
      data: {
        userId,
        userRole: userRole || 'PURCHASING_OFFICER',
        moduleName: 'PROCUREMENT',
        transactionId: id,
        actionType: 'CANVASS_COMMERCIAL_SUPPLEMENT',
        oldValue: JSON.stringify({ originalRecommendedSupplierId: canvass.recommendedSupplierId, originalRanking }),
        newValue: JSON.stringify(payload),
        remarks: `Non-destructive commercial terms supplement rev ${revisionNumber} on ${canvass.canvassNumber} (${payload.statusFlag}). Evidence: ${cleanEvidence}. Reason: ${cleanReason}`,
      },
    });

    res.json({
      success: true,
      auditId: audit.id,
      revisionNumber,
      rankingChanged,
      winnerChanged,
      commercialReviewRequired,
      statusFlag: payload.statusFlag,
      scoredComparison: payload.scoredComparison,
    });
  } catch (error: any) {
    console.error('Error recording commercial supplement:', error);
    const msg = String(error?.message || 'Failed to record commercial supplement');
    const status = isAuthErrorMessage(msg) ? 403 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Independent Review Clearance for COMMERCIAL_REVIEW_REQUIRED Supplements
router.post('/:id/commercial-review', async (req, res) => {
  try {
    const { id } = req.params;
    const { decision, reason } = req.body || {};
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canApprove', simulatedRole);

    const cleanReason = sanitizeOptionalText(reason, 400);
    if (!cleanReason) {
      return res.status(400).json({ success: false, error: 'Provide documented rationale for independent commercial review.' });
    }

    const canvass = await prisma.canvassForm.findUnique({ where: { id } });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);

    const latestSup = await prisma.auditLog.findFirst({
      where: { moduleName: 'PROCUREMENT', transactionId: id, actionType: 'CANVASS_COMMERCIAL_SUPPLEMENT' },
      orderBy: { createdAt: 'desc' },
    });
    if (!latestSup) {
      return res.status(409).json({ success: false, error: 'No commercial supplement exists on this canvass to review.' });
    }
    if (latestSup.userId === userId || canvass.preparedById === userId) {
      return res.status(403).json({
        success: false,
        error: 'UBOQ_SOD_VIOLATION: Independent reviewer required (cannot clear own commercial supplement or prepared canvass).',
      });
    }

    const cleanDecision = String(decision || 'CLEAR_KEEP_SUPPLIER').toUpperCase();
    const actionType =
      cleanDecision === 'REOPEN_REQUIRED' ? 'CANVASS_COMMERCIAL_REOPEN_REQUESTED' : 'CANVASS_COMMERCIAL_REVIEW_CLEARED';

    const audit = await prisma.auditLog.create({
      data: {
        userId,
        userRole: userRole || 'PROJECT_DIRECTOR',
        moduleName: 'PROCUREMENT',
        transactionId: id,
        actionType,
        newValue: JSON.stringify({ supplementAuditId: latestSup.id, decision: cleanDecision, reason: cleanReason }),
        remarks: `Independent commercial review (${cleanDecision}) on ${canvass.canvassNumber}: ${cleanReason}`,
      },
    });

    res.json({ success: true, auditId: audit.id, decision: cleanDecision });
  } catch (error: any) {
    console.error('Error recording commercial review:', error);
    const msg = String(error?.message || 'Failed to record commercial review');
    const status = isAuthErrorMessage(msg) ? 403 : 500;
    res.status(status).json({ success: false, error: msg });
  }
});

// Controlled Present-Day Independent Ratification for Legacy Canvasses with Unavailable Historical Approval Audit (Section 62.18.5 §8)
// NEVER fabricates historical timestamps or alters historical records.
router.post('/:id/ratify-legacy-approval', async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const { userId, userRole, simulatedRole } = getPbacContext(req);

    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canApprove', simulatedRole);

    const cleanReason = sanitizeOptionalText(reason, 500);
    if (!cleanReason) {
      return res.status(400).json({ success: false, error: 'Provide a clear verification rationale for present-day independent ratification.' });
    }

    const canvass = await prisma.canvassForm.findUnique({ where: { id } });
    if (!canvass) return res.status(404).json({ success: false, error: 'Canvass not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, canvass.projectId);

    if (!['APPROVED', 'COMPLETED'].includes(canvass.status) || !canvass.recommendedSupplierId) {
      return res.status(409).json({ success: false, error: 'Only historical APPROVED or COMPLETED canvasses with a recommended supplier are eligible for legacy approval ratification.' });
    }

    if (canvass.preparedById === userId) {
      return res.status(403).json({
        success: false,
        error: 'UBOQ_SOD_VIOLATION: Segregation of Duties — preparer cannot ratify their own historical canvass.',
      });
    }

    const audit = await prisma.auditLog.create({
      data: {
        userId,
        userRole: userRole || 'PROJECT_DIRECTOR',
        moduleName: 'PROCUREMENT',
        transactionId: id,
        actionType: 'CANVASS_LEGACY_APPROVAL_RATIFIED',
        oldValue: 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE',
        newValue: JSON.stringify({
          canvassNumber: canvass.canvassNumber,
          ratifiedAt: new Date().toISOString(),
          ratifiedById: userId,
          distinctFromOriginalHistoricalEvent: true,
          recommendedSupplierId: canvass.recommendedSupplierId,
          reason: cleanReason,
        }),
        remarks: `Present-day independent ratification (distinct from unavailable original historical approval event) for ${canvass.canvassNumber}: ${cleanReason}`,
      },
    });

    res.json({
      success: true,
      auditId: audit.id,
      message: 'Present-day independent ratification recorded (distinct from unavailable historical approval record).',
    });
  } catch (error: any) {
    console.error('Error ratifying legacy canvass approval:', error);
    const msg = String(error?.message || 'Failed to ratify legacy canvass approval');
    const status = isAuthErrorMessage(msg) ? 403 : 500;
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

