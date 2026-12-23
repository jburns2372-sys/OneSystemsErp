// @ts-nocheck
import { invokeH02ProjectMutation } from '../lib/h02ProjectMutation';
import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma, backendPrismaRaw, backendRlsStorage, mintBackendSignedRlsProof } from '../lib/prismaRls';
const prisma = backendPrisma;

const router = Router();

// Helper for consistent error handling
const handleError = (res: Response, error: any, message: string) => {
  console.error(message, error);
  res.status(500).json({ success: false, error: error.message || 'An unexpected error occurred' });
};

// --- SUBCONTRACTOR READ --- 

router.post('/getSubcontractors', async (req: Request, res: Response) => {
  try {
    const userId = String((req as any).user?.id || req.headers['x-user-session'] || '').trim();
    const canUseRls =
      Boolean(userId) &&
      typeof (backendPrismaRaw as any)?.$queryRaw === 'function' &&
      Boolean((process.env.UBOQ_RLS_CONTEXT_SECRET || '').trim());

    if (canUseRls) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, sessionVersion: true, status: true },
      });
      if (user && String(user.status || '').toUpperCase() === 'ACTIVE') {
        const sv = typeof user.sessionVersion === 'number' ? user.sessionVersion : 0;
        const proof = mintBackendSignedRlsProof({
          projectId: '__PROJECT_DISCOVERY__',
          userId: user.id,
          sessionVersion: sv,
        });
        if (proof) {
          const rows = (await backendPrismaRaw.$queryRaw`
            SELECT project_id
            FROM public.phase9_list_authorized_project_ids(
              ${user.id}::text,
              ${String(sv)}::text,
              ${proof}::text
            )
          `) as Array<{ project_id: string | null }>;
          const authorizedPids = rows.map((r) => r.project_id).filter((id): id is string => Boolean(id));
          if (authorizedPids.length > 0) {
            const perProj = await Promise.all(
              authorizedPids.map((pid) =>
                backendRlsStorage
                  .run({ userId: user.id, sessionVersion: sv, projectId: pid }, async () =>
                    await prisma.subcontractor.findMany({ orderBy: { createdAt: 'desc' } })
                  )
                  .catch(() => [])
              )
            );
            const seen = new Map<string, any>();
            for (const sub of perProj.flat()) {
              if (sub?.id && !seen.has(sub.id)) {
                seen.set(sub.id, sub);
              }
            }
            const merged = Array.from(seen.values()).sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            return res.json({ success: true, data: merged });
          }
        }
      }
    }

    const subcontractors = await prisma.subcontractor.findMany({
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: subcontractors });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getSubcontractors:');
  }
});

router.post('/getSubcontractorById', async (req: Request, res: Response) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontractor ID is required' });
    const subcontractor = await prisma.subcontractor.findUnique({
      where: { id },
      include: {
        packages: true,
        jobOrders: true,
        subcontractBillings: true,
        backCharges: true
      }
    });
    res.json({ success: true, data: subcontractor });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getSubcontractorById:');
  }
});

router.post('/getSubcontractPackages', async (req: Request, res: Response) => {
  try {
    const { projectId } = req.body;
    const pkgFilter: any = {};
    if (projectId) pkgFilter.projectId = projectId;
  
    const packages = await backendPrisma.subcontractPackage.findMany({
      where: pkgFilter,
      include: {
        subcontractor: {
          include: { subcontractorBOQItems: true }
        },
        project: true,
        accomplishments: true,
        billings: true
      },
      orderBy: { createdAt: 'desc' }
    });
    
    // Preserve original serialization behavior for consistency
    res.json({ success: true, data: JSON.parse(JSON.stringify(packages)) });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getSubcontractPackages:');
  }
});

router.post('/getAccomplishments', async (req: Request, res: Response) => {
  try {
    const { packageId } = req.body;
    const accomplishments = await prisma.subcontractAccomplishment.findMany({
      where: packageId ? { packageId } : undefined,
      include: {
        package: {
          include: { subcontractor: true, project: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: accomplishments });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getAccomplishments:');
  }
});

router.post('/getBillings', async (req: Request, res: Response) => {
  try {
    const { packageId } = req.body;
    const billings = await prisma.subcontractBilling.findMany({
      where: packageId ? { packageId } : undefined,
      include: {
        subcontractor: true,
        package: true,
        jobOrder: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: billings });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getBillings:');
  }
});

router.post('/getAwardedBoqItemsByProjectId', async (req: Request, res: Response) => {
  try {
    const { projectId } = req.body;
    if (!projectId) return res.status(400).json({ success: false, error: 'Project ID is required' });
    const items = await prisma.awardedBOQItem.findMany({
      where: { projectId },
      select: { id: true, itemCode: true, category: true, description: true, unit: true, quantity: true, totalCost: true, combinedUnitCost: true }
    });
    res.json({ success: true, items });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getAwardedBoqItemsByProjectId:');
  }
});

router.post('/getSubcontractPackageById', async (req: Request, res: Response) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    const pkg = await backendPrisma.subcontractPackage.findUnique({
      where: { id },
      include: {
        project: true,
        subcontractor: {
          include: { subcontractorBOQItems: { include: { awardedBoqItem: true } } }
        },
        programOfWorks: true,
        accomplishments: true,
        billings: true,
        jobOrders: true,
      }
    });
    res.json({ success: true, data: pkg });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in getSubcontractPackageById:');
  }
});

// --- MUTATIONS ---

function sanitizeSubcontractorInput(raw: any) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedKeys = [
    'name', 'businessName', 'businessType', 'address', 'contactPerson',
    'contactNumber', 'email', 'tin', 'birReg', 'dtiSecReg', 'mayorPermit',
    'pcabLicense', 'bankName', 'bankAccountName', 'bankAccountNumber',
    'contractType', 'accreditation', 'requiredDocs', 'docExpiries',
    'safetyRecords', 'evaluationRating', 'remarks',
  ];
  const out: any = {};
  for (const k of allowedKeys) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  const extraSpec: any = src.specialization && typeof src.specialization === 'object' ? { ...src.specialization } : {};
  if (src.tradeCategory !== undefined) extraSpec.tradeCategory = src.tradeCategory;
  if (src.vatStatus !== undefined) extraSpec.vatStatus = src.vatStatus;
  if (src.gcashNumber !== undefined) extraSpec.gcashNumber = src.gcashNumber;
  if (Object.keys(extraSpec).length > 0) out.specialization = extraSpec;
  return out;
}

router.post('/createSubcontractor', async (req: Request, res: Response) => {
  try {
    const { data } = req.body;
    const result = await prisma.subcontractor.create({ data: sanitizeSubcontractorInput(data) });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in createSubcontractor:');
  }
});

router.post('/updateSubcontractor', async (req: Request, res: Response) => {
  try {
    const { id, data } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontractor ID is required' });
    const result = await prisma.subcontractor.update({ where: { id }, data: sanitizeSubcontractorInput(data) });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in updateSubcontractor:');
  }
});

router.post('/deleteSubcontractor', async (req: Request, res: Response) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontractor ID is required' });
    await prisma.subcontractor.delete({ where: { id } });
    res.json({ success: true, message: 'Subcontractor deleted successfully' });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in deleteSubcontractor:');
  }
});

router.post('/createSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { data } = req.body;
    const result = await backendPrisma.$transaction(async (tx) => {
      const rpcRows: any = await tx.$queryRaw`
        SELECT public.phase9_create_governed_subcontract_package(
          ${JSON.stringify(data || {})}::jsonb,
          '[]'::jsonb,
          NULL::jsonb
        ) AS created
      `;
      const createdId = rpcRows?.[0]?.created?.id;
      return tx.subcontractPackage.findUnique({ where: { id: createdId } });
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in createSubcontractPackage:');
  }
});

router.post('/updateSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { id, data } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    const result = await backendPrisma.subcontractPackage.update({ where: { id }, data });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in updateSubcontractPackage:');
  }
});

router.post('/createAccomplishment', async (req: Request, res: Response) => {
  try {
    const { data } = req.body;
    const result = await prisma.subcontractAccomplishment.create({ data });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in createAccomplishment:');
  }
});

router.post('/createBilling', async (req: Request, res: Response) => {
  try {
    const { data } = req.body;
    const result = await prisma.subcontractBilling.create({ data });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in createBilling:');
  }
});

router.post('/createFullSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { packageData, boqItems, powData } = req.body;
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
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in createFullSubcontractPackage:');
  }
});

router.post('/deleteSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    await invokeH02ProjectMutation(req, 'DELETE_PACKAGE', id);
    res.json({ success: true, message: 'Subcontract package deleted successfully' });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in deleteSubcontractPackage:');
  }
});

router.post('/updateFullSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { id, packageData, boqItems, powData } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    const result = await backendPrisma.$transaction(async (tx) => {
      if (packageData.startDate) packageData.startDate = new Date(packageData.startDate);
      if (packageData.targetCompletion) packageData.targetCompletion = new Date(packageData.targetCompletion);

      const updatedPackage = await tx.subcontractPackage.update({ where: { id }, data: packageData });

      if (boqItems && boqItems.length > 0) {
        // Find existing BOQ items for this subcontractor and delete those that are replaced
        const boqData = boqItems.map((item: any) => ({
          subcontractorId: updatedPackage.subcontractorId,
          awardedBoqItemId: item.id,
          quantity: parseFloat(item.subcontractorQuantity) || 0,
          unitCost: parseFloat(item.subcontractorUnitCost) || 0,
          totalCost: (parseFloat(item.subcontractorQuantity) || 0) * (parseFloat(item.subcontractorUnitCost) || 0),
        }));
        // Basic sync approach: clear existing mapping for this package's subcontractor and reinsert
        await tx.subcontractorBOQItem.deleteMany({ 
          where: { 
            subcontractorId: updatedPackage.subcontractorId,
            awardedBoqItemId: { in: boqItems.map((i: any) => i.id) }
          }
        });
        await tx.subcontractorBOQItem.createMany({ data: boqData });
      }

      if (powData) {
        if (powData.startDate) powData.startDate = new Date(powData.startDate);
        if (powData.endDate) powData.endDate = new Date(powData.endDate);
        
        const existingPow = await tx.programOfWorks.findFirst({ where: { packageId: id } });
        if (existingPow) {
          await tx.programOfWorks.update({ 
            where: { id: existingPow.id }, 
            data: powData 
          });
        } else {
          await tx.programOfWorks.create({ 
            data: { ...powData, packageId: id } 
          });
        }
      }

      return updatedPackage;
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in updateFullSubcontractPackage:');
  }
});

router.post('/updateSubcontractPackageStatus', async (req: Request, res: Response) => {
  try {
    const { id, status } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    if (!status) return res.status(400).json({ success: false, error: 'Status is required' });
    const result = await backendPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT public.phase9_transition_subcontract_package(${String(id)}::text, ${String(status)}::text)`;
      return tx.subcontractPackage.findUnique({ where: { id } });
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in updateSubcontractPackageStatus:');
  }
});

router.post('/unlockSubcontractPackage', async (req: Request, res: Response) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Subcontract Package ID is required' });
    const result = await backendPrisma.subcontractPackage.update({ where: { id }, data: { isLocked: false } }); // Assuming 'isLocked' field exists
    res.json({ success: true, data: result });
  } catch (error: any) {
    handleError(res, error, 'Prisma Error in unlockSubcontractPackage:');
  }
});

export default router;
