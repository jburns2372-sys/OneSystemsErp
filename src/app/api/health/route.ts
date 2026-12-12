import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getUboqFeatureFlags } from '@/lib/uboq/feature-flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_CACHE = { 'Cache-Control': 'no-store, max-age=0' };

/**
 * Application Readiness & Health Check Endpoint (Directive V1.2.2 Item 7).
 * Verifies process liveness, database connectivity (SELECT 1), runtime feature flag posture,
 * and immutable deployment commit identity without exposing any secrets, URLs, or PII.
 */
export async function GET() {
  const startedAt = Date.now();
  const flags = getUboqFeatureFlags();
  const commitSha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_GIT_SHA ||
    process.env.GIT_COMMIT_SHA ||
    'unknown';
  const environment = process.env.VERCEL_ENV || process.env.NODE_ENV || 'development';

  try {
    await prisma.$queryRaw`SELECT 1 AS ok`;
    const dbLatencyMs = Date.now() - startedAt;
    return NextResponse.json(
      {
        status: 'ok',
        service: 'onesystemserp-frontend',
        environment,
        commitSha: commitSha.slice(0, 40),
        timestamp: new Date().toISOString(),
        checks: {
          database: { status: 'up', latencyMs: dbLatencyMs },
        },
        featureFlags: flags,
      },
      { status: 200, headers: NO_CACHE }
    );
  } catch {
    const dbLatencyMs = Date.now() - startedAt;
    return NextResponse.json(
      {
        status: 'degraded',
        service: 'onesystemserp-frontend',
        environment,
        commitSha: commitSha.slice(0, 40),
        timestamp: new Date().toISOString(),
        checks: {
          database: { status: 'down', latencyMs: dbLatencyMs },
        },
        featureFlags: flags,
      },
      { status: 503, headers: NO_CACHE }
    );
  }
}
