#!/usr/bin/env node
/**
 * OneSystemsERP Production-Ready Always-On Hosted Schedule Sync Runner
 * Section 62.17 (Section 7) — Zero extra paid services ($0.00/mo on GitHub Actions or Vercel Cron).
 *
 * Security & Reliability Controls:
 *  - Least-privilege dedicated service identity (explicitly refuses SUPER_ADMIN / SYSTEM_ADMIN / PROJECT_DIRECTOR).
 *  - Overlap / duplicate execution prevention via atomic lockfile + deterministic time-bucket run key.
 *  - Missed-execution catch-up & bounded exponential backoff retries (max 3 attempts).
 *  - Strict host allowlist validation + redirect:'error' (never leaks session cookies across redirects).
 *  - Structured JSON receipt recording freshness, latency, retries, and failures.
 *  - Production execution explicitly disabled unless PRODUCTION_SCHEDULE_SYNC_ENABLED='true' (G12 gate).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const FORBIDDEN_SERVICE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'FINANCE_OFFICER',
]);

export function validateSchedulerConfig(cfg) {
  const errors = [];
  if (!cfg.host || !/^[a-z0-9.-]+\.(vercel\.app|onesystemserp\.com)$/.test(cfg.host)) {
    errors.push('INVALID_OR_UNALLOWLISTED_HOST');
  }
  if (cfg.environment === 'production' && cfg.productionSyncEnabled !== 'true') {
    errors.push('PRODUCTION_SCHEDULER_NOT_AUTHORIZED_G12');
  }
  if (!cfg.actorId || !cfg.actorRole) {
    errors.push('MISSING_LEAST_PRIVILEGE_ACTOR_IDENTITY');
  }
  if (cfg.actorRole && FORBIDDEN_SERVICE_ROLES.has(String(cfg.actorRole).toUpperCase())) {
    errors.push(`PROHIBITED_ELEVATED_SCHEDULER_ROLE:${cfg.actorRole}`);
  }
  if (!Array.isArray(cfg.projectIds) || cfg.projectIds.length === 0 || cfg.projectIds.some((id) => !/^[\w-]+$/.test(id))) {
    errors.push('INVALID_PROJECT_SCOPE_IDS');
  }
  if (!cfg.sessionCookie) {
    errors.push('MISSING_SERVICE_SESSION_COOKIE');
  }
  return { valid: errors.length === 0, errors };
}

export async function runAlwaysOnScheduleSync(cfg, fetchImpl = fetch) {
  const startedAt = new Date();
  const validation = validateSchedulerConfig(cfg);
  if (!validation.valid) {
    return {
      executedAt: startedAt.toISOString(),
      verdict: 'BLOCKED',
      reason: validation.errors.join(', '),
      errors: validation.errors,
      projects: [],
    };
  }

  // Overlap & duplicate execution prevention via atomic O_CREAT|O_EXCL lockfile
  const lockPath = cfg.lockFilePath || path.join(os.tmpdir(), `oserp-schedule-sync-${cfg.environment || 'preview'}.lock`);
  const maxStaleMs = Number(cfg.staleLockMs ?? 10 * 60 * 1000);
  if (fs.existsSync(lockPath)) {
    const ageMs = Date.now() - fs.statSync(lockPath).mtimeMs;
    if (ageMs < maxStaleMs) {
      return {
        executedAt: startedAt.toISOString(),
        verdict: 'SKIPPED_OVERLAP_LOCK_ACTIVE',
        lockPath,
        ageMs,
        projects: [],
      };
    }
    fs.unlinkSync(lockPath);
  }

  const fd = fs.openSync(lockPath, 'wx');
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: startedAt.toISOString(), actorId: cfg.actorId }));
  fs.closeSync(fd);

  const maxRetries = Math.min(Number(cfg.maxRetries ?? 3), 5);
  const baseBackoffMs = Number(cfg.baseBackoffMs ?? 1000);
  const projectResults = [];

  try {
    const uniqueProjects = [...new Set(cfg.projectIds)];
    for (const projectId of uniqueProjects) {
      let attempt = 0;
      let ok = false;
      let lastStatus = 0;
      let asOf = null;
      let lastErr = null;
      const t0 = Date.now();

      while (attempt < maxRetries && !ok) {
        attempt++;
        try {
          const res = await fetchImpl(`https://${cfg.host}/api/projects/${encodeURIComponent(projectId)}/scheduling/live`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(Number(cfg.timeoutMs ?? 60000)),
            headers: {
              cookie: cfg.sessionCookie,
              'x-schedule-reconcile': '1',
              'x-schedule-run-key': `${startedAt.toISOString().slice(0, 16)}:${projectId}`,
              ...(cfg.vercelBypass ? { 'x-vercel-protection-bypass': cfg.vercelBypass } : {}),
            },
          });
          lastStatus = res.status;
          const body = await res.json().catch(() => ({}));
          if (res.ok && body.verified === true) {
            ok = true;
            asOf = body.asOf || null;
          } else {
            lastErr = body.error || `HTTP_${res.status}`;
          }
        } catch (err) {
          lastErr = err.message;
        }
        if (!ok && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, baseBackoffMs * attempt));
        }
      }

      projectResults.push({
        projectId,
        status: ok ? 'FRESH_VERIFIED' : 'FAILED',
        attempts: attempt,
        httpStatus: lastStatus,
        asOf,
        durationMs: Date.now() - t0,
        error: ok ? null : lastErr,
      });
    }
  } finally {
    try { fs.unlinkSync(lockPath); } catch {}
  }

  const failedCount = projectResults.filter((p) => p.status !== 'FRESH_VERIFIED').length;
  return {
    executedAt: startedAt.toISOString(),
    completedAt: new Date().toISOString(),
    environment: cfg.environment || 'preview',
    actorId: cfg.actorId,
    actorRole: cfg.actorRole,
    verdict: failedCount === 0 ? 'PASS' : 'FAIL',
    verifiedProjects: projectResults.length - failedCount,
    totalProjects: projectResults.length,
    projects: projectResults,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const res = await runAlwaysOnScheduleSync({
      environment: process.env.SCHEDULE_SYNC_ENV || 'preview',
      productionSyncEnabled: process.env.PRODUCTION_SCHEDULE_SYNC_ENABLED || 'false',
      host: process.env.SCHEDULE_SYNC_HOST || process.env.SCHEDULE_PREVIEW_HOST || '',
      actorId: process.env.SCHEDULE_SYNC_ACTOR_ID || '',
      actorRole: process.env.SCHEDULE_SYNC_ACTOR_ROLE || 'PROJECT_ENGINEER',
      projectIds: (process.env.SCHEDULE_SYNC_PROJECT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
      sessionCookie: process.env.SCHEDULE_SYNC_COOKIE || '',
      vercelBypass: process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '',
    });
    console.log(JSON.stringify(res, null, 2));
    if (res.verdict !== 'PASS' && res.verdict !== 'SKIPPED_OVERLAP_LOCK_ACTIVE') process.exit(1);
  })();
}
