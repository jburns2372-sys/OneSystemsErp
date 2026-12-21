#!/usr/bin/env node
/**
 * OneSystemsERP Intelligent Change Impact Analysis & Deterministic Functional Health Monitor
 * Directive V1.0 Sections 5, 6, 14 & 17 (Zero paid AI, zero new cloud spend, non-destructive).
 *
 * Usage:
 *   node scripts/assurance/change-impact-and-health.mjs --base <sha> [--head HEAD] [--health] [--db-container oserp-training-v11-pg18 --db-name oserp_training_v11_reference] [--base-url http://127.0.0.1:3100]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const REGISTER_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'master-functional-assurance-register.json');
const LEDGER_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'phase9-accepted-baseline-ledger.json');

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
const baseUrl = getArg('--base-url', 'http://127.0.0.1:3100');

const register = JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8'));
const baselineLedger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
const frozenSet = new Set((baselineLedger.acceptedSources || []).map((f) => f.path.replace(/\\/g, '/')));

// 1. Intelligent Change Impact Analysis (Section 5)
const changedRaw = execFileSync('git', ['diff', '--name-only', `${baseRef}..${headRef}`], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
}).trim();
const workingDirtyRaw = execFileSync('git', ['status', '--porcelain'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
});
const dirtyFiles = workingDirtyRaw
  ? workingDirtyRaw
      .split(/\r?\n/)
      .filter((l) => l.length > 3)
      .map((l) => l.slice(3).trim().replace(/\\/g, '/'))
      .filter(Boolean)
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
  if (frozenSet.has(file)) {
    affectedFrozenFiles.push(file);
  }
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
    for (const t of fn.automatedTestRef || []) {
      selectedRegressionTests.add(t);
    }
  }
}

// 2. Frozen Baseline Check (Section 2)
let frozenOk = 0;
let frozenFail = 0;
const frozenMismatches = [];
for (const entry of baselineLedger.acceptedSources || []) {
  const full = path.join(REPO_ROOT, entry.path);
  const actual = fs.existsSync(full)
    ? crypto.createHash('sha256').update(fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex')
    : 'MISSING';
  if (actual === entry.expectedSha256) frozenOk++;
  else {
    frozenFail++;
    frozenMismatches.push(entry.path);
  }
}

// 3. Optional Deterministic Runtime Drift & Functional Health Check (Sections 14 & 17)
let healthReport = null;
if (runHealth) {
  healthReport = { checkedAt: new Date().toISOString(), checks: [] };

  // 3a. Application availability
  try {
    const r = await fetch(`${baseUrl}/api/health`);
    healthReport.checks.push({
      check: 'APP_AVAILABILITY',
      status: r.ok ? 'PASS' : 'FAIL',
      detail: `GET ${baseUrl}/api/health -> HTTP ${r.status}`,
    });
  } catch (err) {
    healthReport.checks.push({
      check: 'APP_AVAILABILITY',
      status: 'WARN_OFFLINE',
      detail: `Server at ${baseUrl} not listening (${err.message})`,
    });
  }

  // 3b. Database RLS, Migrations, Least-Privilege Grants, Financial & Inventory Invariants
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
        'negativeStockRows', (SELECT count(*) FROM public."ConsolidatedBOQItem" WHERE COALESCE("deliveredQty",0) - COALESCE("consumedQty",0) < 0),
        'overpaidApVouchers', (SELECT count(*) FROM public."AccountsPayable" WHERE COALESCE("paidAmount",0) > COALESCE(amount,0) + 0.01),
        'vaultDocsCount', (SELECT count(*) FROM public."UboqSourceDocument" WHERE "documentRole" NOT LIKE '%:REVIEW_REVISION:%'),
        'auditLogCount', (SELECT count(*) FROM public."AuditLog"),
        'securityEventCount', (SELECT count(*) FROM public."SecurityEvent")
      );
    `;
    const raw = execFileSync(
      'docker',
      ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-t', '-A', '-d', dbName],
      { input: sql, encoding: 'utf8' }
    ).trim();
    const metrics = JSON.parse(raw);

    healthReport.checks.push(
      { check: 'DB_MIGRATIONS_PARITY', status: metrics.migrations === 55 ? 'PASS' : 'FAIL', detail: `${metrics.migrations}/55 migrations` },
      { check: 'DB_FORCE_RLS_PARITY', status: metrics.forceRlsTables >= 181 ? 'PASS' : 'FAIL', detail: `${metrics.forceRlsTables} FORCE RLS tables, ${metrics.rlsPolicies} policies, ${metrics.validatedFks} FKs` },
      { check: 'DB_LEAST_PRIVILEGE_INTERNAL_LOCK', status: metrics.internalTablesRuntimeReadable === 0 ? 'PASS' : 'FAIL', detail: `${metrics.internalTablesRuntimeReadable}/9 internal tables readable by runtime role (expected 0)` },
      { check: 'INVENTORY_NON_NEGATIVE_INVARIANT', status: metrics.negativeStockRows === 0 ? 'PASS' : 'FAIL', detail: `${metrics.negativeStockRows} negative stock rows` },
      { check: 'FINANCE_NO_OVERPAID_AP_INVARIANT', status: metrics.overpaidApVouchers === 0 ? 'PASS' : 'FAIL', detail: `${metrics.overpaidApVouchers} overpaid AP vouchers` },
      { check: 'VAULT_AND_AUDIT_INTEGRITY', status: metrics.vaultDocsCount > 0 && metrics.auditLogCount > 0 ? 'PASS' : 'WARN', detail: `${metrics.vaultDocsCount} vault docs, ${metrics.auditLogCount} audit logs, ${metrics.securityEventCount} security events` }
    );
  } catch (err) {
    healthReport.checks.push({
      check: 'DB_RUNTIME_DRIFT_CHECK',
      status: 'FAIL',
      detail: err.message,
    });
  }
}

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
  frozenBaselineIntegrity: {
    ok: frozenOk,
    fail: frozenFail,
    mismatches: frozenMismatches,
  },
  healthMonitor: healthReport,
};

console.log(JSON.stringify(report, null, 2));
if (frozenFail > 0 || affectedFrozenFiles.length > 0) {
  process.exit(2);
}
if (healthReport && healthReport.checks.some((c) => c.status === 'FAIL')) {
  process.exit(1);
}
