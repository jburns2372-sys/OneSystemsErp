// @ts-nocheck
import { Router } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { validateTransactionWithAI } from '../lib/aiValidation';
import {
  assertBackendProjectAccess,
  postBackendResourceLedgerDelta,
  withBackendLockedAccountsTx,
} from '../lib/uboq/backendResourceGuard';

const router = Router();
const prisma = backendPrisma;

const ISSUANCE_APPROVER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'FINANCE',
  'FINANCE_OFFICER',
  'ACCOUNTANT',
  'SITE_ACCOUNTANT',
  'SITE_ADMIN',
]);

function requireAuthenticatedActor(req: any) {
  const userId = String(req.user?.id || req.headers['x-user-session'] || '').trim();
  const userRole = String(req.user?.role || '').trim();
  if (!userId) {
    throw new Error('UBOQ_UNAUTHORIZED: Authenticated actor session is required');
  }
  return { userId, userRole };
}

async function assertIssuanceApprovalAuthority(userId: string) {
  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true },
  });
  if (!dbUser || String(dbUser.status || '').toUpperCase() !== 'ACTIVE') {
    throw new Error('UBOQ_UNAUTHORIZED: Actor is inactive or not found');
  }
  const roleUpper = String(dbUser.role || '').toUpperCase();
  if (ISSUANCE_APPROVER_ROLES.has(roleUpper)) return dbUser;
  const grant = await prisma.rolePermission.findFirst({
    where: {
      moduleName: { in: ['MATERIAL_ISSUANCE', 'INVENTORY', 'FINANCE'] },
      canApprove: true,
      role: { roleCode: dbUser.role, isActive: true },
    },
    select: { id: true },
  });
  if (!grant) {
    throw new Error(`UBOQ_PBAC_APPROVAL_DENIED: Role ${dbUser.role} lacks Material Issuance approval authority`);
  }
  return dbUser;
}

function resolveErrorStatus(msg: string): number {
  if (/UBOQ_UNAUTHORIZED/i.test(msg)) return 401;
  if (/UBOQ_PBAC|FORBIDDEN|DENIED|CROSS_SLIP|CROSS_PROJECT/i.test(msg)) return 403;
  if (/NOT_FOUND|not found/i.test(msg)) return 404;
  if (/UBOQ_|CONFLICT|INVALID_TRANSITION|ALREADY|EXCEEDS|Not enough inventory/i.test(msg)) return 409;
  return 400;
}

router.get('/consolidated-items/:projectId', async (req, res) => {
  try {
    const { projectId } = req.params;
    const { userId, userRole } = requireAuthenticatedActor(req);
    await assertBackendProjectAccess(prisma, userId, userRole, projectId);

    const items = await prisma.consolidatedBOQItem.findMany({
      where: { projectId },
      include: {
        uboqCanonicalAccounts: {
          include: { stockLots: { where: { conditionCode: 'GOOD' } } },
        },
      },
      orderBy: { description: 'asc' },
    });

    const availableItems: any[] = [];
    for (const item of items) {
      if (item.isUboqResourceGoverned || item.uboqCanonicalAccounts.length > 0) {
        for (const acct of item.uboqCanonicalAccounts) {
          if (Number(acct.availablePhysicalStockQty) > 0) {
            availableItems.push({
              ...item,
              canonicalResourceId: acct.id,
              uboqResourceRequirementId: acct.activeApprovedPrId,
              resourceCode: acct.resourceCode,
              resourceDescription: acct.resourceDescription,
              resourceSpec: acct.resourceSpec,
              resourceUnit: acct.resourceUomNormalized,
              availablePhysicalStockQty: Number(acct.availablePhysicalStockQty),
              allocatedUsableStockQty: Number(acct.allocatedUsableStockQty),
              deliveredReceivedQty: Number(acct.deliveredReceivedQty),
              consumedIssuedQty: Number(acct.consumedIssuedQty),
              stockLots: acct.stockLots,
            });
          }
        }
      } else if (item.deliveredQty > item.consumedQty) {
        availableItems.push(item);
      }
    }

    res.json({ success: true, data: availableItems });
  } catch (error: any) {
    console.error('Error fetching consolidated items:', error);
    const msg = error?.message || 'Failed to fetch items';
    res.status(resolveErrorStatus(msg)).json({ success: false, error: msg });
  }
});

// Safeguard I-01 + P0 Hardening: Mandatory auth/PBAC + strict project binding on all BOQ items
router.post('/create', async (req, res) => {
  try {
    const data = req.body || {};
    const { userId, userRole } = requireAuthenticatedActor(req);
    if (!data.projectId || !Array.isArray(data.items) || data.items.length === 0) {
      return res.status(400).json({ success: false, error: 'Project ID and at least one issuance item are required' });
    }

    await assertBackendProjectAccess(prisma, userId, userRole, data.projectId);

    const boqIds = data.items.map((i: any) => i.consolidatedBoqItemId).filter(Boolean);
    const boqRows = await prisma.consolidatedBOQItem.findMany({
      where: { id: { in: boqIds }, projectId: data.projectId },
    });
    const boqMap = new Map(boqRows.map((b) => [b.id, b]));
    for (const item of data.items) {
      if (!boqMap.has(item.consolidatedBoqItemId)) {
        return res.status(403).json({
          success: false,
          error: `CROSS_PROJECT_BOQ_ITEM_DENIED: ConsolidatedBOQItem ${item.consolidatedBoqItemId} does not belong to project ${data.projectId}`,
        });
      }
      if (!Number.isFinite(Number(item.requestedQty)) || Number(item.requestedQty) <= 0) {
        return res.status(400).json({ success: false, error: 'Requested quantity must be positive' });
      }
    }

    const hasGovernedItems = data.items.some(
      (i: any) => Boolean(i.canonicalResourceId) || Boolean(boqMap.get(i.consolidatedBoqItemId)?.isUboqResourceGoverned)
    );

    const createLines: any[] = [];
    if (hasGovernedItems) {
      for (const item of data.items) {
        if (!item.canonicalResourceId) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_ISSUANCE_MISSING_RESOURCE: Governed item ${item.consolidatedBoqItemId} requires canonicalResourceId`,
          });
        }
        const acct = await prisma.uboqCanonicalResourceAccount.findUnique({
          where: { id: item.canonicalResourceId },
        });
        if (!acct || acct.projectId !== data.projectId || acct.consolidatedBoqItemId !== item.consolidatedBoqItemId) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_ISSUANCE_INVALID_RESOURCE: CanonicalResourceAccount ${item.canonicalResourceId} invalid for project/BOQ item`,
          });
        }
        const prrId = item.uboqResourceRequirementId || acct.activeApprovedPrId;
        if (!prrId) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_ISSUANCE_NO_APPROVED_PRR: Resource ${acct.resourceCode} lacks approved PRR lineage`,
          });
        }
        if (item.resourceUnit && item.resourceUnit !== acct.resourceUomNormalized) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_RESOURCE_UOM_MISMATCH: Issuance unit (${item.resourceUnit}) != ${acct.resourceUomNormalized}`,
          });
        }
        if (item.requestedQty <= 0 || item.requestedQty > Number(acct.availablePhysicalStockQty) + 0.0001) {
          return res.status(409).json({
            success: false,
            error: `UBOQ_ISSUANCE_EXCEEDS_PHYSICAL_STOCK: Requested ${item.requestedQty} ${acct.resourceUomNormalized} exceeds available physical stock (${Number(acct.availablePhysicalStockQty)})`,
          });
        }
        if (item.stockLotEvidenceId) {
          const lot = await prisma.uboqStockLotEvidence.findUnique({ where: { id: item.stockLotEvidenceId } });
          if (
            !lot ||
            lot.canonicalResourceId !== acct.id ||
            lot.conditionCode !== 'GOOD' ||
            Number(lot.allocatedQty) - Number(lot.issuedQty) < item.requestedQty - 0.0001
          ) {
            return res.status(409).json({
              success: false,
              error: `UBOQ_ISSUANCE_UNUSABLE_STOCK_LOT: Stock lot ${item.stockLotEvidenceId} is missing, non-GOOD, or insufficient`,
            });
          }
        }
        createLines.push({
          consolidatedBoqItemId: item.consolidatedBoqItemId,
          requestedQty: Number(item.requestedQty),
          canonicalResourceId: acct.id,
          uboqResourceRequirementId: prrId,
          resourceUnit: acct.resourceUomNormalized,
          warehouseLocationId: item.warehouseLocationId || 'WH-MAIN',
          stockLotEvidenceId: item.stockLotEvidenceId || null,
        });
      }
    } else {
      const validation = await validateTransactionWithAI(
        'Material Issuance',
        {
          action: 'Create Material Issuance Slip',
          projectId: data.projectId,
          activity: data.activity,
          itemsRequested: data.items,
        },
        userId,
        'USER'
      );

      if (validation.validationStatus === 'BLOCKING ISSUE') {
        return res.json({
          success: false,
          error: `AI Blocked Transaction: ${validation.findings}`,
          validationLogId: validation.validationLogId,
        });
      }

      for (const item of data.items) {
        createLines.push({
          consolidatedBoqItemId: item.consolidatedBoqItemId,
          requestedQty: Number(item.requestedQty),
        });
      }
    }

    const count = await prisma.materialIssuance.count({ where: { projectId: data.projectId } });
    const misNumber = `MIS-${new Date().getFullYear()}-${String(count + 1).padStart(4, '0')}-${Date.now().toString().slice(-4)}`;

    const activityText = String(data.activity || data.purpose || '').trim();
    if (!activityText) {
      return res.status(400).json({ success: false, error: 'Activity / purpose is required to create a Material Issuance Slip.' });
    }

    const issuance = await prisma.materialIssuance.create({
      data: {
        misNumber,
        projectId: data.projectId,
        foremanId: userId,
        activity: activityText,
        items: { create: createLines },
      },
      include: { items: true },
    });

    res.json({ success: true, issuance });
  } catch (error: any) {
    console.error('Error creating issuance slip:', error);
    const msg = error?.message || 'Failed to create issuance slip';
    res.status(resolveErrorStatus(msg)).json({ success: false, error: msg });
  }
});

router.post('/:id/process', async (req, res) => {
  try {
    const { id } = req.params;
    const { itemsData } = req.body || {};
    const { userId, userRole } = requireAuthenticatedActor(req);

    const slip = await prisma.materialIssuance.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!slip) return res.status(404).json({ success: false, error: 'Slip not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, slip.projectId);

    if (slip.status !== 'PENDING') {
      return res.status(409).json({
        success: false,
        error: `INVALID_TRANSITION: Only PENDING slips can be processed (current status: ${slip.status})`,
      });
    }
    if (!Array.isArray(itemsData) || itemsData.length === 0) {
      return res.status(400).json({ success: false, error: 'itemsData is required' });
    }

    const validItemMap = new Map(slip.items.map((it) => [it.id, it]));
    for (const item of itemsData) {
      const existingLine = validItemMap.get(item.id);
      if (!existingLine) {
        return res.status(403).json({
          success: false,
          error: `CROSS_SLIP_ITEM_DENIED: IssuanceItem ${item.id} does not belong to slip ${id}`,
        });
      }
      const qty = Number(item.releasedQty);
      if (!Number.isFinite(qty) || qty < 0 || qty > Number(existingLine.requestedQty) + 0.0001) {
        return res.status(409).json({
          success: false,
          error: `UBOQ_ISSUANCE_QTY_INVALID: Released quantity (${qty}) must be between 0 and requested quantity (${existingLine.requestedQty})`,
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      const transitioned = await tx.materialIssuance.updateMany({
        where: { id, projectId: slip.projectId, status: 'PENDING' },
        data: { status: 'PROCESSED', warehousemanId: userId },
      });
      if (transitioned.count !== 1) {
        throw new Error('INVALID_TRANSITION: Slip is no longer PENDING');
      }

      for (const item of itemsData) {
        const updatedLine = await tx.issuanceItem.updateMany({
          where: { id: item.id, issuanceId: id },
          data: {
            releasedQty: Number(item.releasedQty),
            ...(item.warehouseLocationId ? { warehouseLocationId: item.warehouseLocationId } : {}),
            ...(item.stockLotEvidenceId ? { stockLotEvidenceId: item.stockLotEvidenceId } : {}),
          },
        });
        if (updatedLine.count !== 1) {
          throw new Error(`CROSS_SLIP_ITEM_DENIED: IssuanceItem ${item.id} does not belong to slip ${id}`);
        }
      }
    });

    res.json({ success: true, projectId: slip.projectId });
  } catch (error: any) {
    console.error('Error processing issuance:', error);
    const msg = error?.message || 'Failed to process issuance';
    res.status(resolveErrorStatus(msg)).json({ success: false, error: msg });
  }
});

// Safeguard I-01 + P0 Hardening: Verified approver actor + atomic PROCESSED -> RELEASED lock (zero double consumption)
router.post('/:id/approve', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userRole } = requireAuthenticatedActor(req);

    const preSlip = await prisma.materialIssuance.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!preSlip) return res.status(404).json({ success: false, error: 'Slip not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, preSlip.projectId);
    await assertIssuanceApprovalAuthority(userId);

    if (preSlip.status !== 'PROCESSED') {
      return res.status(409).json({
        success: false,
        error: `INVALID_TRANSITION: Slip must be PROCESSED before approval (current status: ${preSlip.status})`,
      });
    }

    const govResourceIds = preSlip.items
      .map((i) => i.canonicalResourceId)
      .filter((x): x is string => Boolean(x));

    if (govResourceIds.length > 0) {
      await withBackendLockedAccountsTx(prisma, govResourceIds, async ({ tx, txId, lockedAccounts }) => {
        const slip = await tx.materialIssuance.findUnique({
          where: { id },
          include: { items: true },
        });
        if (!slip || slip.status !== 'PROCESSED') {
          throw new Error('INVALID_TRANSITION: Slip must be PROCESSED before approval');
        }

        for (const item of slip.items) {
          if (!item.canonicalResourceId) continue;
          const acct = lockedAccounts.get(item.canonicalResourceId);
          if (!acct || acct.projectId !== slip.projectId) throw new Error('UBOQ_ACCOUNT_NOT_FOUND');

          if (item.releasedQty <= 0 || item.releasedQty > acct.availablePhysicalStockQty + 0.0001) {
            throw new Error(
              `UBOQ_ISSUANCE_EXCEEDS_PHYSICAL_STOCK: Requested release (${item.releasedQty} ${acct.resourceUomNormalized}) exceeds available physical stock (${acct.availablePhysicalStockQty} ${acct.resourceUomNormalized})`
            );
          }

          if (item.stockLotEvidenceId) {
            const lot = await tx.uboqStockLotEvidence.findUnique({ where: { id: item.stockLotEvidenceId } });
            if (
              !lot ||
              lot.canonicalResourceId !== acct.id ||
              lot.conditionCode !== 'GOOD' ||
              Number(lot.allocatedQty) - Number(lot.issuedQty) < item.releasedQty - 0.0001
            ) {
              throw new Error(`UBOQ_ISSUANCE_INVALID_STOCK_LOT: Lot ${item.stockLotEvidenceId} lacks usable GOOD stock`);
            }
            await tx.uboqStockLotEvidence.update({
              where: { id: lot.id },
              data: { issuedQty: { increment: item.releasedQty } },
            });
          }

          const nextAcct = await postBackendResourceLedgerDelta(tx, txId, acct, {
            prrSnapshotId: item.uboqResourceRequirementId,
            eventType: 'ISSUANCE_CONSUME',
            sourceModule: 'MATERIAL_ISSUANCE',
            sourceHeaderId: slip.id,
            sourceLineId: item.id,
            warehouseLocationId: item.warehouseLocationId || 'WH-MAIN',
            conditionCode: 'GOOD',
            idempotencyKey: `ISSUANCE_CONSUME:${slip.id}:${item.id}`,
            qtyDeltaConsumed: Number(item.releasedQty),
            actorUserId: userId,
            remarks: `Released ${item.releasedQty} ${acct.resourceUomNormalized} on ${slip.misNumber}`,
          });
          lockedAccounts.set(acct.id, nextAcct);

          if (item.consolidatedBoqItemId) {
            await tx.consolidatedBOQItem.update({
              where: { id: item.consolidatedBoqItemId },
              data: { consumedQty: { increment: Number(item.releasedQty) } },
            });
          }
        }

        const transitioned = await tx.materialIssuance.updateMany({
          where: { id, projectId: slip.projectId, status: 'PROCESSED' },
          data: {
            status: 'RELEASED',
            accountantId: userId,
            releaseDate: new Date(),
            releasedById: userId,
          },
        });
        if (transitioned.count !== 1) {
          throw new Error('INVALID_TRANSITION: Slip was already released concurrently');
        }
      });

      return res.json({ success: true, projectId: preSlip.projectId });
    }

    await prisma.$transaction(async (tx) => {
      // Atomic transition lock prevents concurrent double consumption on legacy slips
      const transitioned = await tx.materialIssuance.updateMany({
        where: { id, projectId: preSlip.projectId, status: 'PROCESSED' },
        data: {
          status: 'RELEASED',
          accountantId: userId,
          releaseDate: new Date(),
          releasedById: userId,
        },
      });
      if (transitioned.count !== 1) {
        throw new Error('INVALID_TRANSITION: Slip is not PROCESSED or was already released');
      }

      const slip = await tx.materialIssuance.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!slip) throw new Error('Slip not found');

      for (const item of slip.items) {
        const boqItem = await tx.consolidatedBOQItem.findFirst({
          where: { id: item.consolidatedBoqItemId, projectId: slip.projectId },
        });
        if (!boqItem) throw new Error('CROSS_PROJECT_BOQ_ITEM_DENIED: BOQ Item not found for project');

        const available = boqItem.deliveredQty - boqItem.consumedQty;
        if (Number(item.releasedQty) > available + 0.0001) {
          throw new Error(`Not enough inventory for ${boqItem.description}. Available: ${available}, Requested: ${item.releasedQty}`);
        }

        await tx.consolidatedBOQItem.update({
          where: { id: boqItem.id },
          data: { consumedQty: { increment: Number(item.releasedQty) } },
        });
      }
    });

    res.json({ success: true, projectId: preSlip.projectId });
  } catch (error: any) {
    console.error('Error approving issuance:', error);
    const msg = error?.message || 'Failed to approve issuance';
    res.status(resolveErrorStatus(msg)).json({ success: false, error: msg });
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userRole } = requireAuthenticatedActor(req);

    const slip = await prisma.materialIssuance.findUnique({ where: { id } });
    if (!slip) return res.status(404).json({ success: false, error: 'Slip not found' });
    await assertBackendProjectAccess(prisma, userId, userRole, slip.projectId);
    await assertIssuanceApprovalAuthority(userId);

    const rejected = await prisma.materialIssuance.updateMany({
      where: { id, projectId: slip.projectId, status: { in: ['PENDING', 'PROCESSED'] } },
      data: { status: 'REJECTED' },
    });
    if (rejected.count !== 1) {
      return res.status(409).json({
        success: false,
        error: `INVALID_TRANSITION: Cannot reject slip in status ${slip.status}`,
      });
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error('Error rejecting issuance:', error);
    const msg = error?.message || 'Failed to reject';
    res.status(resolveErrorStatus(msg)).json({ success: false, error: msg });
  }
});

export default router;
