#!/usr/bin/env node
/**
 * OneSystemsERP Intelligent Change Impact Analysis & Continuous Functional Health Monitor
 * Directive V1.0 Sections 5, 6, 14, 17 + Section 62.16 (Section 9)
 * Deterministic, read-only, zero paid AI, zero extra cloud spend.
 *
 * Usage:
 *   node scripts/assurance/change-impact-and-health.mjs --base <sha> [--head HEAD] [--health]
 *     [--db-container oserp-training-v11-pg18 --db-name oserp_training_v11_reference]
 *     [--base-url http://127.0.0.1:3100] [--backend-url http://127.0.0.1:4100]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reconcileFinancialAndInventory } from './financial-and-inventory-reconciler.mjs';
import { verifyNextActions } from './next-action-verifier.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const REGISTER_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'master-functional-assurance-register.json');
const LEDGER_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'phase9-accepted-baseline-ledger.json');
const QUAL_RECEIPT_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-16-qualification-receipt.json');

export function verifyFrozenBaseline(repoRoot = REPO_ROOT, ledgerPath = LEDGER_PATH) {
  const baselineLedger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  let ok = 0;
  let fail = 0;
  const mismatches = [];
  for (const entry of baselineLedger.acceptedSources || []) {
    const full = path.join(repoRoot, entry.path);
    const actual = fs.existsSync(full)
      ? crypto.createHash('sha256').update(fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex')
      : 'MISSING';
    if (actual === entry.expectedSha256) ok++;
    else {
      fail++;
      mismatches.push({ path: entry.path, expected: entry.expectedSha256, actual });
    }
  }
  return { ok, fail, total: (baselineLedger.acceptedSources || []).length, mismatches };
}

export async function runContinuousHealthCheck({
  dbContainer = 'oserp-training-v11-pg18',
  dbName = 'oserp_training_v11_reference',
  baseUrl = null,
  backendUrl = null,
  repoRoot = REPO_ROOT,
} = {}) {
  const checks = [];

  // 1. Optional Application & Backend Availability (skipped cleanly when offline local check is intentional)
  if (baseUrl) {
    try {
      const r = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
      checks.push({ check: 'FRONTEND_AVAILABILITY', status: r.ok ? 'PASS' : 'FAIL', detail: `GET ${baseUrl}/api/health -> HTTP ${r.status}` });
    } catch (err) {
      checks.push({ check: 'FRONTEND_AVAILABILITY', status: 'WARN_OFFLINE', detail: `${baseUrl} offline (${err.message})` });
    }
  }
  if (backendUrl) {
    try {
      const r = await fetch(`${backendUrl}/health`, { signal: AbortSignal.timeout(5000) });
      checks.push({ check: 'BACKEND_AVAILABILITY', status: r.ok ? 'PASS' : 'FAIL', detail: `GET ${backendUrl}/health -> HTTP ${r.status}` });
    } catch (err) {
      checks.push({ check: 'BACKEND_AVAILABILITY', status: 'WARN_OFFLINE', detail: `${backendUrl} offline (${err.message})` });
    }
  }

  // 2. Database Runtime Integrity, RLS, Internal Lock, Permission Drift (OBS-PERM-01..04) & Document Storage Availability
  try {
    const sql = `
      SELECT json_build_object(
        'migrations', (SELECT count(*) FROM public._prisma_migrations),
        'forceRlsTables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity),
        'rlsPolicies', (SELECT count(*) FROM pg_policies WHERE schemaname='public'),
        'validatedFks', (SELECT count(*) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace),
        'internalTablesRuntimeReadable', (
          SELECT count(*) FROM unnest(ARRAY[
            'Employer','EmployerPayrollAuthority','PasswordRecoveryRateLimit','PasswordRecoveryToken',
            '_company_payroll_commands','_company_payroll_trust_anchor','_prisma_migrations',
            '_uboq_rls_trust_anchor','_uboq_h02_workflow_gate'
          ]) t(tbl)
          WHERE has_table_privilege('oserp_preview_runtime_app', format('public.%I', t.tbl), 'SELECT')
             OR has_table_privilege('oserp_preview_runtime_app', format('public.%I', t.tbl), 'INSERT')
        ),
        'activeProjects', (SELECT count(*) FROM public."Project"),
        'activeAssignments', (SELECT count(*) FROM public."ProjectUserAssignment" WHERE UPPER("assignmentStatus") = 'ACTIVE'),
        'vaultDocsCount', (SELECT count(*) FROM public."UboqSourceDocument" WHERE "documentRole" NOT LIKE '%:REVIEW_REVISION:%'),
        'brokenVaultDocs', (SELECT count(*) FROM public."UboqSourceDocument" WHERE "storageUri" IS NULL OR "storageUri" = '' OR "sha256Hash" IS NULL OR "sha256Hash" = ''),
        'auditLogCount', (SELECT count(*) FROM public."AuditLog"),
        'securityEventCount', (SELECT count(*) FROM public."SecurityEvent"),
        'activeBaselineSchedules', (SELECT count(*) FROM public."ProjectSchedule" WHERE status = 'BASELINE' AND "lockedBOQChecksum" IS NOT NULL),
        'permDriftViolations', (
          (SELECT count(*) FROM public."RolePermission" rp JOIN public."Role" r ON r.id=rp."roleId" WHERE r."roleCode"='FINANCE_OFFICER' AND rp."moduleName"='PAYMENT_ISSUANCE' AND (rp."canApprove"=true OR rp."canReleasePayment"=true)) +
          (SELECT count(*) FROM public."RolePermission" rp JOIN public."Role" r ON r.id=rp."roleId" WHERE r."roleCode"='PAYROLL_OFFICER' AND rp."moduleName"='WORKER_DATABASE' AND rp."canReleasePayment"=true) +
          (SELECT count(*) FROM public."RolePermission" rp JOIN public."Role" r ON r.id=rp."roleId" WHERE r."roleCode"='PROJECT_ENGINEER' AND rp."moduleName"='MATERIAL_REQUEST' AND rp."canCreate"=false) +
          (SELECT count(*) FROM public."RolePermission" rp JOIN public."Role" r ON r.id=rp."roleId" WHERE r."roleCode"='GUEST_USER' AND rp."moduleName"='DOCUMENTS' AND rp."canDownloadAttachment"=true)
        )
      );
    `;
    const raw = execFileSync(
      'docker',
      ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', dbName],
      { input: sql, encoding: 'utf8' }
    ).trim();
    const m = JSON.parse(raw);

    checks.push(
      { check: 'DB_MIGRATIONS_PARITY', status: m.migrations >= 62 ? 'PASS' : 'FAIL', detail: `${m.migrations}/62 migrations` },
      { check: 'DB_FORCE_RLS_PARITY', status: m.forceRlsTables >= 184 ? 'PASS' : 'FAIL', detail: `${m.forceRlsTables} FORCE RLS tables, ${m.rlsPolicies} policies, ${m.validatedFks} FKs` },
      { check: 'DB_LEAST_PRIVILEGE_INTERNAL_LOCK', status: m.internalTablesRuntimeReadable === 0 ? 'PASS' : 'FAIL', detail: `${m.internalTablesRuntimeReadable}/9 internal tables readable by runtime role` },
      { check: 'PROJECT_DISCOVERY_AND_VISIBILITY', status: m.activeProjects > 0 && m.activeAssignments > 0 ? 'PASS' : 'FAIL', detail: `${m.activeProjects} projects, ${m.activeAssignments} active assignments` },
      { check: 'DOCUMENT_STORAGE_AVAILABILITY', status: m.vaultDocsCount > 0 && m.brokenVaultDocs === 0 ? 'PASS' : 'FAIL', detail: `${m.vaultDocsCount} vault docs, ${m.brokenVaultDocs} broken URIs/hashes` },
      { check: 'ROLE_AND_PERMISSION_DRIFT_GUARD', status: m.permDriftViolations === 0 ? 'PASS' : 'FAIL', detail: `${m.permDriftViolations} OBS-PERM-01..04 policy drift violations` },
      { check: 'SCHEDULING_BASELINE_INTEGRITY', status: m.activeBaselineSchedules >= m.activeProjects ? 'PASS' : 'FAIL', detail: `${m.activeBaselineSchedules}/${m.activeProjects} projects with locked baseline schedules` },
      { check: 'SECURITY_AND_AUDIT_PRESERVATION', status: m.auditLogCount > 0 && m.securityEventCount > 0 ? 'PASS' : 'FAIL', detail: `${m.auditLogCount} audit logs, ${m.securityEventCount} security events` }
    );
  } catch (err) {
    checks.push({ check: 'DB_RUNTIME_DRIFT_CHECK', status: 'FAIL', detail: err.message });
  }

  // 3. Independent Financial & Inventory Control Reconciliation (Section 6)
  const finRecon = reconcileFinancialAndInventory({ dbContainer, dbName });
  checks.push({
    check: 'FINANCIAL_AND_INVENTORY_RECONCILIATION',
    status: finRecon.verdict === 'PASS' ? 'PASS' : 'FAIL',
    detail: `${finRecon.passedChecks}/${finRecon.totalChecks} checks, findings=${finRecon.findingCount}, unexplainedVariance=PHP ${finRecon.totalUnexplainedVariancePhp}`,
  });

  // 4. Mandatory Next-Action & Stalled-Workflow Handoff Readiness (Section 5)
  const nextAct = verifyNextActions({ dbContainer, dbName });
  checks.push({
    check: 'TRANSACTION_HANDOFF_AND_STALLED_WORKFLOWS',
    status: nextAct.verdict === 'PASS' ? 'PASS' : 'FAIL',
    detail: `${nextAct.transitionsEvaluated} transitions (${nextAct.terminalCount} terminal, ${nextAct.validWaitingCount} valid waiting, ${nextAct.stalledOrBrokenCount} stalled/broken)`,
  });

  // 5. Acceptance Evidence & Frozen Baseline Validity
  const frozen = verifyFrozenBaseline(repoRoot);
  const regExists = fs.existsSync(path.join(repoRoot, 'docs', 'uboq', 'master-functional-assurance-register.json'));
  const qualExists = fs.existsSync(QUAL_RECEIPT_PATH);
  checks.push({
    check: 'ACCEPTANCE_EVIDENCE_AND_FROZEN_BASELINE',
    status: frozen.fail === 0 && regExists ? 'PASS' : 'FAIL',
    detail: `frozen=${frozen.ok}/${frozen.total}, registerPresent=${regExists}, qualificationReceiptPresent=${qualExists}`,
  });

  const failed = checks.filter((c) => c.status === 'FAIL').length;
  return {
    checkedAt: new Date().toISOString(),
    verdict: failed === 0 ? 'PASS' : 'FAIL',
    passed: checks.filter((c) => c.status === 'PASS').length,
    failed,
    total: checks.length,
    checks,
    financialReconciliation: finRecon,
    nextActionVerification: nextAct,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const args = process.argv.slice(2);
    function getArg(flag, fallback = null) {
      const i = args.indexOf(flag);
      return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
    }

    const baseRef = getArg('--base', '4923d124cc9f7867617d0843e2a8ba0c21c18d02');
    const headRef = getArg('--head', 'HEAD');
    const runHealth = args.includes('--health');
    const dbContainer = getArg('--db-container', 'oserp-training-v11-pg18');
    const dbName = getArg('--db-name', 'oserp_training_v11_reference');
    const baseUrl = getArg('--base-url', null);
    const backendUrl = getArg('--backend-url', null);

    const register = JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8'));
    const baselineLedger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    const frozenSet = new Set((baselineLedger.acceptedSources || []).map((f) => f.path.replace(/\\/g, '/')));

    const changedRaw = execFileSync('git', ['diff', '--name-only', `${baseRef}..${headRef}`], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    const workingDirtyRaw = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const dirtyFiles = workingDirtyRaw
      ? workingDirtyRaw.split(/\r?\n/).filter((l) => l.length > 3).map((l) => l.slice(3).trim().replace(/\\/g, '/')).filter(Boolean)
      : [];
    const changedFiles = Array.from(
      new Set([
        ...(changedRaw ? changedRaw.split(/\r?\n/).map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean) : []),
        ...dirtyFiles,
      ])
    ).sort();

    const affectedFunctions = [];
    const affectedFrozenFiles = [];
    const selectedRegressionTests = new Set();

    for (const file of changedFiles) {
      if (frozenSet.has(file)) affectedFrozenFiles.push(file);
    }
    for (const fn of register.functions) {
      const matchedFiles = changedFiles.filter((cf) =>
        (fn.watchedPaths || []).some((wp) => {
          const cleanWp = wp.replace(/\\/g, '/');
          return cleanWp.endsWith('/') ? cf.startsWith(cleanWp) : cf === cleanWp;
        })
      );
      if (matchedFiles.length > 0) {
        affectedFunctions.push({
          functionId: fn.functionId,
          module: fn.module,
          submodule: fn.submodule,
          frozenStatus: fn.frozenStatus,
          matchedFiles,
          downstreamDependencies: fn.downstreamDependencies,
        });
        for (const t of fn.automatedTestRef || []) selectedRegressionTests.add(t);
      }
    }

    const frozenBaselineIntegrity = verifyFrozenBaseline(REPO_ROOT, LEDGER_PATH);
    const healthMonitor = runHealth
      ? await runContinuousHealthCheck({ dbContainer, dbName, baseUrl, backendUrl })
      : null;

    const report = {
      generatedAt: new Date().toISOString(),
      changeImpactAnalysis: {
        baseRef,
        headRef,
        changedFileCount: changedFiles.length,
        changedFiles,
        affectedFrozenFilesCount: affectedFrozenFiles.length,
        affectedFrozenFiles,
        affectedFunctionsCount: affectedFunctions.length,
        affectedFunctions,
        minimumSelectedRegressionTests: Array.from(selectedRegressionTests).sort(),
      },
      frozenBaselineIntegrity,
      healthMonitor,
    };

    console.log(JSON.stringify(report, null, 2));
    if (frozenBaselineIntegrity.fail > 0 || affectedFrozenFiles.length > 0) process.exit(2);
    if (healthMonitor && healthMonitor.failed > 0) process.exit(1);
  })();
}
