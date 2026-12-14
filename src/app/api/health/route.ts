import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getUboqFeatureFlags } from '@/lib/uboq/feature-flags';
import {
  checkOcrWorkerRuntimeDependencies,
  resolveOfflineTesseractLangPath,
  resolveTesseractWorkerScript,
  verifyOcrWorkerRuntimeSelfTest,
  type OcrWorkerDependencyCheckResult,
  type OcrWorkerSelfTestResult,
} from '@/lib/uboq/intake/ocr-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_CACHE = { 'Cache-Control': 'no-store, max-age=0' };

const REQUIRED_PHASE9_FUNCTIONS = [
  'public.phase9_create_project_profile(text,text,text,text,text,text,text)',
  'public.uboq_check_tenant_rls(text)',
] as const;

function checkOcrRuntimeReadiness(): {
  status: 'ready' | 'missing';
  traineddata: boolean;
  workerScript: boolean;
  workerDependencies: OcrWorkerDependencyCheckResult;
  selfTest?: OcrWorkerSelfTestResult;
} {
  let traineddata = false;
  let workerScript = false;
  try {
    resolveOfflineTesseractLangPath();
    traineddata = true;
  } catch {
    traineddata = false;
  }
  try {
    resolveTesseractWorkerScript();
    workerScript = true;
  } catch {
    workerScript = false;
  }
  const workerDependencies = checkOcrWorkerRuntimeDependencies();
  return {
    status: traineddata && workerScript && workerDependencies.ok ? 'ready' : 'missing',
    traineddata,
    workerScript,
    workerDependencies,
  };
}

/**
 * Application Readiness, Phase 9 DB Compatibility Preflight & OCR Runtime Health Check
 * (Directive V1.2.2 Item 7 + Urgent Preview DB Compatibility Gate + Hosted OCR Worker Verification).
 * Verifies process liveness, database connectivity, required Phase 9 DB functions & EXECUTE
 * privileges, complete OCR worker transitive dependency chain (and optional ?ocrSelfTest=1
 * actual worker initialization & controlled PNG recognition), runtime feature flags, and immutable
 * commit SHA without exposing any secrets, connection strings, filesystem paths, or PII.
 */
export async function GET(request?: NextRequest) {
  const startedAt = Date.now();
  const flags = getUboqFeatureFlags();
  const commitSha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_GIT_SHA ||
    process.env.GIT_COMMIT_SHA ||
    'unknown';
  const environment = process.env.VERCEL_ENV || process.env.NODE_ENV || 'development';
  const runOcrSelfTest =
    request?.nextUrl?.searchParams?.get('ocrSelfTest') === '1' ||
    request?.nextUrl?.searchParams?.get('ocrSelfTest') === 'true';

  const ocrRuntime = checkOcrRuntimeReadiness();
  if (runOcrSelfTest) {
    const selfTest = await verifyOcrWorkerRuntimeSelfTest();
    ocrRuntime.selfTest = selfTest;
    if (selfTest.status !== 'verified') {
      ocrRuntime.status = 'missing';
    }
  }

  try {
    const compatRows = await prisma.$queryRaw<
      Array<{
        has_create_project_profile: boolean;
        can_exec_create_project_profile: boolean;
        has_tenant_rls: boolean;
        can_exec_tenant_rls: boolean;
        has_project_discovery: boolean;
        can_exec_project_discovery: boolean;
      }>
    >`
      SELECT
        (to_regprocedure('public.phase9_create_project_profile(text,text,text,text,text,text,text)') IS NOT NULL) AS has_create_project_profile,
        CASE
          WHEN to_regprocedure('public.phase9_create_project_profile(text,text,text,text,text,text,text)') IS NOT NULL
          THEN has_function_privilege(current_user, 'public.phase9_create_project_profile(text,text,text,text,text,text,text)', 'EXECUTE')
          ELSE false
        END AS can_exec_create_project_profile,
        (to_regprocedure('public.uboq_check_tenant_rls(text)') IS NOT NULL) AS has_tenant_rls,
        CASE
          WHEN to_regprocedure('public.uboq_check_tenant_rls(text)') IS NOT NULL
          THEN has_function_privilege(current_user, 'public.uboq_check_tenant_rls(text)', 'EXECUTE')
          ELSE false
        END AS can_exec_tenant_rls,
        (to_regprocedure('public.phase9_list_authorized_project_ids(text,text,text)') IS NOT NULL) AS has_project_discovery,
        CASE
          WHEN to_regprocedure('public.phase9_list_authorized_project_ids(text,text,text)') IS NOT NULL
          THEN has_function_privilege(current_user, 'public.phase9_list_authorized_project_ids(text,text,text)', 'EXECUTE')
          ELSE false
        END AS can_exec_project_discovery
    `;
    const dbLatencyMs = Date.now() - startedAt;
    const row = compatRows[0];
    const missingOrUnauthorized: string[] = [];
    if (!row?.has_create_project_profile || !row?.can_exec_create_project_profile) {
      missingOrUnauthorized.push(REQUIRED_PHASE9_FUNCTIONS[0]);
    }
    if (!row?.has_tenant_rls || !row?.can_exec_tenant_rls) {
      missingOrUnauthorized.push(REQUIRED_PHASE9_FUNCTIONS[1]);
    }

    const dbCompatible = missingOrUnauthorized.length === 0;
    const ocrSelfTestPassed = !runOcrSelfTest || ocrRuntime.selfTest?.status === 'verified';
    const overallOk = dbCompatible && ocrSelfTestPassed;
    const compatibilityCode = !dbCompatible
      ? 'PHASE9_DB_COMPATIBILITY_MISMATCH'
      : !ocrSelfTestPassed
        ? 'OCR_WORKER_SELF_TEST_FAILED'
        : undefined;

    return NextResponse.json(
      {
        status: overallOk ? 'ok' : 'degraded',
        ...(compatibilityCode ? { compatibilityCode } : {}),
        service: 'onesystemserp-frontend',
        environment,
        commitSha: commitSha.slice(0, 40),
        timestamp: new Date().toISOString(),
        checks: {
          database: { status: 'up', latencyMs: dbLatencyMs },
          phase9DbCompatibility: {
            status: dbCompatible ? 'compatible' : 'incompatible',
            requiredFunctionsChecked: REQUIRED_PHASE9_FUNCTIONS.length,
            missingOrUnauthorizedCount: missingOrUnauthorized.length,
          },
          phase9ProjectDiscovery: {
            status:
              row?.has_project_discovery && row?.can_exec_project_discovery
                ? 'ready'
                : 'pending_dba_migration',
            functionName: 'public.phase9_list_authorized_project_ids(text,text,text)',
          },
          ocrRuntime,
        },
        featureFlags: flags,
      },
      { status: overallOk ? 200 : 503, headers: NO_CACHE }
    );
  } catch {
    const dbLatencyMs = Date.now() - startedAt;
    return NextResponse.json(
      {
        status: 'degraded',
        compatibilityCode: 'DATABASE_UNREACHABLE',
        service: 'onesystemserp-frontend',
        environment,
        commitSha: commitSha.slice(0, 40),
        timestamp: new Date().toISOString(),
        checks: {
          database: { status: 'down', latencyMs: dbLatencyMs },
          phase9DbCompatibility: {
            status: 'unknown',
            requiredFunctionsChecked: REQUIRED_PHASE9_FUNCTIONS.length,
            missingOrUnauthorizedCount: REQUIRED_PHASE9_FUNCTIONS.length,
          },
          ocrRuntime,
        },
        featureFlags: flags,
      },
      { status: 503, headers: NO_CACHE }
    );
  }
}
