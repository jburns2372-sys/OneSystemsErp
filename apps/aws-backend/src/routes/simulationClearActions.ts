import { Router } from 'express';

const router = Router();

/**
 * Legacy Express simulation-clear endpoints are permanently disabled (fail-closed).
 * All authorized SOC simulation cleanup must execute through Next.js Server Actions ->
 * public.phase9_soc_archive_and_cleanup_synthetic() with verified signed RLS sessions.
 */
router.post('/clearCurrentSimulationRun', (_req, res) => {
  return res.status(410).json({
    success: false,
    error: 'GONE: Legacy Express simulation cleanup is disabled. Use authorized SOC Maintenance workflow.',
  });
});

router.post('/clearAllSimulationData', (_req, res) => {
  return res.status(410).json({
    success: false,
    error: 'GONE: Legacy Express simulation cleanup is disabled. Use authorized SOC Maintenance workflow.',
  });
});

export default router;
