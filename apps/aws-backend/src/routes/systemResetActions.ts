import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';

const router = Router();

/**
 * PERMANENTLY RETIRED — Legacy Unrestricted System-Wide Master Reset Backend Route.
 * All unrestricted deleteMany calls, sample seeding, and default password overwrites
 * have been removed. Project-specific reset, deletion, archive, and recovery are
 * exclusively served through governed dual-control endpoints under
 * /api/settings/project-governance/**.
 */
router.post('/resetTransactionData', async (req: any, res) => {
  const actorId = req.user?.id || null;
  const actorRole = req.user?.role || 'UNKNOWN';
  const ipAddress =
    String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
  if (actorId) {
    try {
      await prisma.auditLog.create({
        data: {
          userId: actorId,
          userRole: actorRole,
          moduleName: 'SYSTEM_SETTINGS',
          actionType: 'LEGACY_MASTER_RESET_BLOCKED',
          remarks: 'Blocked direct backend invocation of retired /api/systemResetActions/resetTransactionData.',
        },
      });
    } catch {
      // Best-effort audit record; always fail closed
    }
  }
  try {
    await prisma.securityEvent.createMany({
      data: [{
        category: 'GOVERNANCE_POLICY_VIOLATION',
        threatType: 'LEGACY_SYSTEM_RESET_BLOCKED',
        severity: 'HIGH',
        riskScore: 80,
        sourceIp: ipAddress,
        userId: actorId,
        userEmail: req.user?.email || null,
        userRole: actorRole,
        module: 'SYSTEM_SETTINGS',
        endpoint: '/api/systemResetActions/resetTransactionData',
        method: 'POST',
        actionAttempted: 'LEGACY_SYSTEM_RESET_BLOCKED',
        status: 'BLOCKED',
        blocked: true,
        message: 'Blocked direct backend invocation of permanently retired system-wide Master Reset route.',
      }],
    });
  } catch {
    // Best-effort SOC telemetry; always fail closed
  }
  return res.status(410).json({
    success: false,
    code: 'LEGACY_SYSTEM_RESET_RETIRED',
    error:
      'Legacy system-wide Master Reset has been permanently retired. Use Settings -> Project Reset, Deletion & Recovery Management.',
  });
});

export default router;
