// @ts-nocheck
import { Router } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';

const prisma = backendPrisma;
const router = Router();

router.post('/getProjectCostLedger', async (req, res) => {
  try {
    const userId = String((req as any).user?.id || req.headers['x-user-session'] || '').trim();
    const userRole = String((req as any).user?.role || '').trim();
    if (!userId) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED: Authenticated actor session is required.' });
    }

    const { projectId } = req.body || {};
    if (typeof projectId !== 'string' || projectId.trim() === '') {
      return res.status(400).json({ success: false, error: 'projectId is required and must be a non-empty string.' });
    }

    await assertBackendProjectAccess(prisma, userId, userRole, projectId);

    const entries = await prisma.projectCostLedger.findMany({
      where: { projectId },
      orderBy: { costDate: 'desc' },
    });

    return res.json({ success: true, data: entries });
  } catch (error: any) {
    console.error('AWS Backend: Failed to fetch project cost ledger:', error);
    const msg = error?.message || 'Internal Server Error';
    const status = /UBOQ_PBAC|FORBIDDEN|DENIED/i.test(msg) ? 403 : /UNAUTHORIZED/i.test(msg) ? 401 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

export default router;
