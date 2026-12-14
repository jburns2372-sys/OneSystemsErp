// @ts-nocheck
import { Router } from 'express';
import { requirePermission } from '../lib/permissions';
import { backendPrisma as prisma } from '../lib/prismaRls';

const router = Router();

function getPbacContext(req: any) {
  return {
    userId:
      (typeof req.user?.id === 'string' && req.user.id) ||
      (req.headers['x-user-session'] as string | undefined),
    activeProjectId:
      (typeof req.pbacContext?.activeProjectId === 'string' && req.pbacContext.activeProjectId) ||
      (req.headers['x-active-project-id'] as string | undefined),
    simulatedRole:
      (typeof req.pbacContext?.simulatedRole === 'string' && req.pbacContext.simulatedRole) ||
      (req.headers['x-simulated-role'] as string | undefined),
  };
}

router.delete('/:projectId', async (req, res) => {
  try {
    const { userId, simulatedRole } = getPbacContext(req);
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'SCHEDULING', 'canDelete', simulatedRole);

    const { projectId } = req.params;
    const schedule = await prisma.projectSchedule.findFirst({
      where: {
        projectId,
        workflowStatus: { in: ['AI_GENERATED_DRAFT', 'INVALID_GENERATED_DRAFT'] },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!schedule) {
      return res.status(404).json({
        success: false,
        error: 'No removable draft schedule found (approved baselines are protected).',
      });
    }

    // Archive draft cleanly without bypassing Gate 9D baseline immutability or UBOQ DELETE RLS
    await prisma.projectSchedule.update({
      where: { id: schedule.id },
      data: { status: 'ARCHIVED', workflowStatus: 'ARCHIVED_BASELINE' },
    });

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
