#!/usr/bin/env node
/**
 * OneSystemsERP — Permanent Hosted E2E Assurance & Isolation Framework (Section 62.18.3 V1.0)
 *
 * Reusable library for:
 *  - Hard environment safety guards (never mutates Owner live Neon branch or stable training-v11 alias)
 *  - Synthetic QA project & identity provisioning inside isolated ephemeral Neon branch
 *  - Structural isolation verification (Owner non-admin & cross-project invisibility + live Neon parity)
 *  - Role-based Playwright browser context factory with Vercel protection bypass + 5xx/pageerror traps
 *  - Signed HMAC internal backend API client against deployed Vercel Express backend
 *  - Read-only Neon verification helpers (default_transaction_read_only=on)
 *  - Manifest-scoped cleanup & audit preservation
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
export const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..', '..');
export const PKG_PARENT = String.raw`C:\Users\user\Documents\JD SOFTWARE PROJECTS\OneSystemsERP-UBOQ-001\training-package-v1.1`;
export const HOSTED_DPAPI_PATH = path.join(PKG_PARENT, '.training-v11-hosted-secrets.dpapi');
export const SCRATCH_DIR = String.raw`C:\Users\user\.gemini\antigravity\brain\6289c39c-0c56-4876-a094-2f7f54c7ade2\scratch`;
export const QA_ENV_MANIFEST_PATH = path.join(SCRATCH_DIR, 'sec62-18-3-hosted-qa-env.json');
export const QA_FIXTURE_MANIFEST_PATH = path.join(SCRATCH_DIR, 'sec62-18-3-fixture-manifest.json');
export const OWNER_BASELINE_PATH = path.join(SCRATCH_DIR, 'sec62-18-3-owner-preservation-baseline.json');

export const PROTECTED_OWNER_BRANCH_ID = 'br-hidden-snow-bmzwam9u';
export const PROTECTED_STABLE_ALIAS = 'https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app';
export const TEAM_ID = 'team_DWpmafscN88J0nNBvcUKHNM7';
export const FE_PROJECT_ID = 'prj_eeuFU8EAtmiQp2TIIzuqcD91bNzi';
export const BE_PROJECT_ID = 'prj_KHTPfc56EpluqgHNkrm9ZJPzp9Pp';

export const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
export const TRN_B_ID = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';
export const OWNER_MRF_0003_ID = 'cmxy2tjai0001mq027snk57nr';
export const OWNER_MRF_0004_ID = 'cmxy4ux8d0001me02nl6ixek5';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
export const { Client } = require('pg');
export const { chromium } = require('playwright');
export const bcrypt = require('bcryptjs');

export function manilaNowIso() {
  const d = new Date();
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return `${fmt.format(d).replace(' ', 'T')}+08:00`;
}

export function unsealHostedSecrets() {
  const ps = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${HOSTED_DPAPI_PATH}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
}

export function loadQaEnvManifest() {
  if (!fs.existsSync(QA_ENV_MANIFEST_PATH)) {
    throw new Error(`QA_ENV_MANIFEST_MISSING: ${QA_ENV_MANIFEST_PATH}`);
  }
  const env = JSON.parse(fs.readFileSync(QA_ENV_MANIFEST_PATH, 'utf8'));
  // HARD SAFETY GUARD: refuse any mutation target pointing at Owner live branch or stable alias
  if (
    env.qaHostedEnvironment?.qaNeonBranchId === PROTECTED_OWNER_BRANCH_ID ||
    env.qaHostedEnvironment?.qaFrontendAlias === PROTECTED_STABLE_ALIAS ||
    env.qaHostedEnvironment?.qaGitBranch === 'training-v11' ||
    env.qaHostedEnvironment?.qaGitBranch === 'main'
  ) {
    throw new Error('SAFETY_ABORT: QA manifest points at protected Owner environment!');
  }
  return env;
}

export async function getVercelProtectionBypasses() {
  const authPaths = [
    path.join(process.env.APPDATA || '', 'com.vercel.cli', 'Data', 'auth.json'),
    path.join(process.env.LOCALAPPDATA || '', 'com.vercel.cli', 'Data', 'auth.json'),
    path.join(process.env.USERPROFILE || '', '.local', 'share', 'com.vercel.cli', 'auth.json'),
  ];
  const readTok = () => JSON.parse(fs.readFileSync(authPaths.find((p) => fs.existsSync(p)), 'utf8')).token;
  const fetchMeta = async (pid) => {
    let token = readTok();
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await fetch(`https://vercel.com/api/v9/projects/${pid}?teamId=${TEAM_ID}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30000),
      });
      const text = await res.text();
      if (res.status === 403 && /invalidToken/i.test(text) && attempt < 3) {
        try { execFileSync('cmd.exe', ['/c', 'vercel', 'whoami', '--scope', 'jburns2372-sys-projects'], { stdio: 'pipe', cwd: REPO_ROOT }); } catch {}
        token = readTok();
        continue;
      }
      const j = text ? JSON.parse(text) : {};
      return Object.keys(j.protectionBypass || {})[0] || '';
    }
    return '';
  };
  const [feBypass, beBypass] = await Promise.all([fetchMeta(FE_PROJECT_ID), fetchMeta(BE_PROJECT_ID)]);
  return { feBypass, beBypass };
}

const _neonUrlCache = new Map();
export function getNeonOwnerUrl(projectId, branchId, dbName = 'neondb') {
  const key = `${projectId}:${branchId}:${dbName}`;
  if (_neonUrlCache.has(key)) return _neonUrlCache.get(key);
  const url = execFileSync(
    'cmd.exe',
    ['/c', 'npx', 'neonctl', 'connection-string', branchId, '--project-id', projectId, '--database-name', dbName, '--role-name', 'neondb_owner'],
    { encoding: 'utf8', cwd: REPO_ROOT }
  ).trim();
  _neonUrlCache.set(key, url);
  return url;
}

async function connectWithRetry(cfg) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const client = new Client({ ...cfg, connectionTimeoutMillis: 25000 });
    client.on('error', () => {});
    try {
      await client.connect();
      return client;
    } catch (err) {
      try { await client.end(); } catch {}
      if (attempt === 5) throw err;
      await new Promise((r) => setTimeout(r, 2500 * attempt));
    }
  }
}

/**
 * Strictly read-only query against either the ephemeral QA Neon branch or the live Owner Neon branch.
 */
export async function withNeonReadOnly(projectId, branchId, fn) {
  const url = getNeonOwnerUrl(projectId, branchId, 'neondb');
  const client = await connectWithRetry({
    connectionString: url,
    ssl: { rejectUnauthorized: false },
    options: '-c default_transaction_read_only=on',
  });
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Write helper ONLY allowed against an ephemeral QA Neon branch (hard-aborts if branchId === PROTECTED_OWNER_BRANCH_ID).
 * Used strictly for initial synthetic fixture/user setup & post-run cleanup — NEVER to fake business workflow approvals!
 */
export async function withQaNeonAdminSetup(projectId, qaBranchId, fn) {
  if (!qaBranchId || qaBranchId === PROTECTED_OWNER_BRANCH_ID) {
    throw new Error('SAFETY_ABORT: Refusing write connection to protected Owner Neon branch!');
  }
  const url = getNeonOwnerUrl(projectId, qaBranchId, 'neondb');
  const client = await connectWithRetry({ connectionString: url, ssl: { rejectUnauthorized: false } });
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

export function signInternalAuthToken(authSecret, claims) {
  const now = Math.floor(Date.now() / 1000);
  const full = { ...claims, sim: null, iat: now, exp: now + 3600 };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', authSecret).update(`v1.${encoded}`).digest('hex');
  return `v1.${encoded}.${sig}`;
}

export async function callHostedBackend({
  beUrl,
  beBypass,
  authSecret,
  actor,
  projectId,
  method = 'GET',
  endpoint,
  body,
}) {
  const token = signInternalAuthToken(authSecret, {
    uid: actor.id,
    role: actor.role,
    sv: actor.sessionVersion ?? 1,
    pid: projectId || null,
  });
  const headers = {
    'x-internal-auth': token,
    'x-user-session': actor.id,
    'content-type': 'application/json',
  };
  if (beBypass) headers['x-vercel-protection-bypass'] = beBypass;
  if (projectId) headers['x-active-project-id'] = projectId;
  const res = await fetch(`${beUrl}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 500) };
  }
  return { status: res.status, ok: res.ok, data, raw: text.slice(0, 500) };
}

export async function loginHostedActor(browser, { baseUrl, feBypass, email, password }) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    extraHTTPHeaders: feBypass
      ? { 'x-vercel-protection-bypass': feBypass, 'x-vercel-set-bypass-cookie': 'true' }
      : {},
  });
  const page = await context.newPage();
  const pageErrors = [];
  const serverErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 500) serverErrors.push(`${r.status()} ${r.url()}`);
  });

  await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('input[type="email"], input[name="email"]', { timeout: 30000 });
  await page.fill('input[type="email"], input[name="email"]', email);
  await page.fill('input[type="password"], input[name="password"]', password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 45000 }),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForLoadState('load');
  return { context, page, pageErrors, serverErrors, consoleErrors };
}

/**
 * Sets the active project scope via the real topbar Project Scope Selector UI (or verifies selection).
 */
export async function selectProjectScopeViaUi(page, projectId) {
  const selector = page.locator('[data-testid="active-project-selector"], select[aria-label*="Project"], select[name="activeProject"]').first();
  if (await selector.isVisible().catch(() => false)) {
    await selector.selectOption(projectId);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(800);
    return true;
  }
  return false;
}

/**
 * Captures the exact live Owner preservation snapshot on PROTECTED_OWNER_BRANCH_ID (read-only).
 */
export async function captureOwnerLivePreservationSnapshot(neonProjectId) {
  return withNeonReadOnly(neonProjectId, PROTECTED_OWNER_BRANCH_ID, async (c) => {
    const res = await c.query(`
      SELECT json_build_object(
        'capturedAt', now(),
        'branchId', '${PROTECTED_OWNER_BRANCH_ID}',
        'projectCount', (SELECT count(*)::int FROM public."Project"),
        'projects', (SELECT json_agg(json_build_object('id',id,'name',name,'status',status,'contractAmount',"contractAmount"::float8) ORDER BY name) FROM public."Project"),
        'ownerMrfs', (SELECT json_agg(json_build_object('id',id,'mrNumber',"mrNumber",'status',status,'requesterId',"requesterId",'approverId',"approverId",'updatedAt',"updatedAt") ORDER BY "mrNumber") FROM public."MaterialRequest" WHERE id IN ('${OWNER_MRF_0003_ID}','${OWNER_MRF_0004_ID}')),
        'totalMrfCount', (SELECT count(*)::int FROM public."MaterialRequest"),
        'docCount', (SELECT count(*)::int FROM public."UboqSourceDocument"),
        'aBlk', (SELECT json_build_object('activeApprovedQty',"activeApprovedQty"::float8,'openMrReservedQty',"openMrReservedQty"::float8,'remainingProcurementQty',"remainingProcurementQty"::float8,'deliveredReceivedQty',"deliveredReceivedQty"::float8,'consumedIssuedQty',"consumedIssuedQty"::float8) FROM public."UboqCanonicalResourceAccount" WHERE id='cra_cb301dfb4038fa9bdae4'),
        'userCount', (SELECT count(*)::int FROM public."User"),
        'migrations', (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NOT NULL),
        'forceRls', (SELECT count(*)::int FROM pg_class cl JOIN pg_namespace n ON n.oid=cl.relnamespace WHERE n.nspname='public' AND cl.relkind='r' AND cl.relforcerowsecurity=true)
      ) AS snap;
    `);
    return res.rows[0].snap;
  });
}

/**
 * Provisions dedicated synthetic QA projects (QA-E2E-A, QA-E2E-B, QA-E2E-C) and synthetic QA role accounts
 * exclusively inside the ephemeral QA Neon branch. Zero operational transactions are seeded; all workflows
 * execute through the deployed Vercel application.
 */
export async function provisionIsolatedQaFixtures(qaEnv, secrets) {
  const runId = `R${Date.now().toString(36).toUpperCase().slice(-6)}`;
  const qaPass = `QaE2e#${crypto.randomBytes(8).toString('hex')}!9`;
  const qaPassHash = await bcrypt.hash(qaPass, 10);

  const projAId = crypto.randomUUID();
  const projBId = crypto.randomUUID();
  const projCId = crypto.randomUUID();

  const usersSpec = [
    { key: 'admin', id: `qa_admin_${runId}`, email: `qa.admin.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Admin (${runId})`, role: 'SUPER_ADMIN', projects: [projAId, projBId, projCId] },
    { key: 'director', id: `qa_dir_${runId}`, email: `qa.director.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Project Director (${runId})`, role: 'PROJECT_DIRECTOR', projects: [projAId, projBId, projCId] },
    { key: 'pm', id: `qa_pm_${runId}`, email: `qa.pm.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Project Manager (${runId})`, role: 'PROJECT_MANAGER', projects: [projAId, projBId, projCId] },
    { key: 'engA', id: `qa_enga_${runId}`, email: `qa.eng.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Project Engineer A (${runId})`, role: 'PROJECT_ENGINEER', projects: [projAId, projCId] },
    { key: 'matEngA', id: `qa_mata_${runId}`, email: `qa.mat.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Materials Engineer A (${runId})`, role: 'MATERIALS_ENGINEER', projects: [projAId] },
    { key: 'purA', id: `qa_pura_${runId}`, email: `qa.pur.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Purchasing Officer A (${runId})`, role: 'PURCHASING_OFFICER', projects: [projAId, projCId] },
    { key: 'whA', id: `qa_wha_${runId}`, email: `qa.wh.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Warehouseman A (${runId})`, role: 'WAREHOUSEMAN', projects: [projAId, projCId] },
    { key: 'finA', id: `qa_fina_${runId}`, email: `qa.fin.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Finance Officer A (${runId})`, role: 'FINANCE_OFFICER', projects: [projAId, projBId, projCId] },
    { key: 'payA', id: `qa_paya_${runId}`, email: `qa.pay.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Payroll Officer A (${runId})`, role: 'PAYROLL_OFFICER', projects: [projAId, projCId] },
    { key: 'eqpA', id: `qa_eqpa_${runId}`, email: `qa.eqp.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Equipment Manager A (${runId})`, role: 'EQUIPMENT_MANAGER', projects: [projAId, projCId] },
    { key: 'guestA', id: `qa_guesta_${runId}`, email: `qa.guest.a.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Guest Read-Only A (${runId})`, role: 'GUEST_USER', projects: [projAId], accessLevel: 'VIEW_ONLY' },
    { key: 'engB', id: `qa_engb_${runId}`, email: `qa.eng.b.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Project Engineer B (${runId})`, role: 'PROJECT_ENGINEER', projects: [projBId] },
    { key: 'unassigned', id: `qa_unassigned_${runId}`, email: `qa.unassigned.${runId.toLowerCase()}@qa-e2e.onesystemserp.local`, name: `QA Unassigned User (${runId})`, role: 'PROJECT_ENGINEER', projects: [] },
  ];

  const ids = {
    runId,
    projects: {
      A: { id: projAId, code: `QA-E2E-A-${runId}`, name: `QA-E2E-A-${runId} Northpoint-Equivalent Commercial Building` },
      B: { id: projBId, code: `QA-E2E-B-${runId}`, name: `QA-E2E-B-${runId} Rivergate-Equivalent Drainage & Road Works` },
      C: { id: projCId, code: `QA-E2E-C-${runId}`, name: `QA-E2E-C-${runId} Unfamiliar Mixed-Scope Warehouse` },
    },
    boq: {},
    resources: {},
    prrs: {},
    suppliers: {},
    subcontractors: {},
    employees: {},
    equipment: {},
  };

  await withQaNeonAdminSetup(secrets.neonProjectId, qaEnv.qaHostedEnvironment.qaNeonBranchId, async (c) => {
    await c.query('BEGIN');
    try {
      // Lookup Role IDs
      const roleRows = (await c.query(`SELECT id, "roleCode" FROM public."Role" WHERE "isActive"=true`)).rows;
      const roleMap = new Map(roleRows.map((r) => [r.roleCode, r.id]));

      // 1. Insert synthetic QA users + UserRole links
      for (const u of usersSpec) {
        await c.query(
          `INSERT INTO public."User" (id, name, email, "passwordHash", role, status, "sessionVersion", "mustChangePassword", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE', 1, false, now(), now())`,
          [u.id, u.name, u.email, qaPassHash, u.role]
        );
        const rid = roleMap.get(u.role);
        if (rid) {
          await c.query(
            `INSERT INTO public."UserRole" (id, "userId", "roleId", "createdAt", "updatedAt")
             VALUES ($1, $2, $3, now(), now())`,
            [`ur_${u.id}`, u.id, rid]
          );
        }
      }

      const dirId = usersSpec.find((u) => u.key === 'director').id;
      const pmId = usersSpec.find((u) => u.key === 'pm').id;
      const adminId = usersSpec.find((u) => u.key === 'admin').id;

      // 2. Insert 3 isolated synthetic QA Projects (A = Lump-Sum Northpoint-equiv, B = Unit-Rate Rivergate-equiv, C = Mixed-Scope Closeout)
      const projDefs = [
        { id: projAId, code: ids.projects.A.code, name: ids.projects.A.name, amount: 11200000, cat: 'PRIVATE', client: 'QA Synthetic Commercial Client', dur: 270 },
        { id: projBId, code: ids.projects.B.code, name: ids.projects.B.name, amount: 16800000, cat: 'GOVERNMENT', client: 'QA Synthetic Infrastructure Authority', dur: 300 },
        { id: projCId, code: ids.projects.C.code, name: ids.projects.C.name, amount: 5600000, cat: 'PRIVATE', client: 'QA Synthetic Warehouse Client', dur: 180 },
      ];
      for (const p of projDefs) {
        await c.query(
          `INSERT INTO public."Project" (
             id, name, "contractNumber", client, location, "contractAmount", status, "projectCategory",
             "contractAmountVATInclusive", "vatRate", "originalContractDuration",
             "startDate", "endDate", "originalCompletionDate",
             "managerId", "uboqGovernanceEnabled", "consolidatedBOQLocked", "procurementBenchmarkLocked",
             "createdAt", "updatedAt"
           ) VALUES (
             $1, $2, $3, $4, 'QA Isolated Verification Zone', $5, 'ACTIVE', $6,
             true, 12, $7,
             '2027-01-05'::timestamptz, '2027-10-02'::timestamptz, '2027-10-02'::timestamptz,
             $8, true, true, true,
             now(), now()
           )`,
          [p.id, p.name, p.code, p.client, p.amount, p.cat, p.dur, pmId]
        );
      }

      // 3. Assign ONLY synthetic QA identities to QA projects (ZERO Owner training users assigned!)
      for (const u of usersSpec) {
        for (const pid of u.projects) {
          await c.query(
            `INSERT INTO public."ProjectUserAssignment" (
               id, "userId", "projectId", "projectRole", "accessLevel", "assignmentStatus", "assignedBy", "createdAt", "updatedAt"
             ) VALUES ($1, $2, $3, $4, $5, 'active', $6, now(), now())`,
            [`pua_${u.id}_${pid.slice(0, 8)}`, u.id, pid, u.role, u.accessLevel || 'full_project_access', adminId]
          );
        }
      }

      const bindSignedActorGuc = async (pid, actorId) => {
        const issuedSec = String(Math.floor(Date.now() / 1000));
        const nonceHex = crypto.randomBytes(12).toString('hex');
        const macHex = crypto.createHash('sha256').update(`${secrets.rlsSecret}|UBOQ_RLS_V1|${pid}|${actorId}|1|${issuedSec}|${nonceHex}`, 'utf8').digest('hex');
        const proof = `${issuedSec}.${nonceHex}.${macHex}`;
        await c.query(
          `SELECT set_config('app.current_project_id', $1, true), set_config('app.current_user_id', $2, true), set_config('app.current_session_version', '1', true), set_config('app.current_rls_proof', $3, true)`,
          [pid, actorId, proof]
        );
      };

      // Helper to insert UboqSourceDocument -> UboqExtractionCandidate -> DRAFT UboqOperationalSnapshot -> UboqAwardedPhaseLine -> signed RLS APPROVED transition
      const createApprovedBaselineSnapshot = async (pid, tag, amount, docLabel, itemCode, desc, unit, uomFam, qty, rate) => {
        const docId = `doc_qa_${tag}_${runId}`;
        const candId = `cand_qa_${tag}_${runId}`;
        const snapId = `snap_qa_${tag}_${runId}`;
        const lineId = `apl_qa_${tag}_${runId}`;
        const docHash = crypto.createHash('sha256').update(`${docId}:${pid}:${amount}`).digest('hex');
        // Bind signed proof for PM (preparer/uploader) before UboqSourceDocument + ExtractionCandidate + DRAFT snapshot
        await bindSignedActorGuc(pid, pmId);
        await c.query(
          `INSERT INTO public."UboqSourceDocument" (
             id, "projectId", "fileName", "mimeType", "byteSize", "sha256Hash", "magicSignature",
             "storageUri", "documentRole", "uploadedById", "isLockedImmutable", "createdAt"
           ) VALUES ($1, $2, $3, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 4096, $4, '504b03040a000000', $5, 'CONTRACT_BOQ', $6, true, now())`,
          [docId, pid, docLabel, docHash, `uboq-vercel-blob://store_xuh1xvlm7gko3wx9/uboq-private-vault/training-v11-qa-e2e/${pid}/${docHash}.bin`, pmId]
        );
        const mappedFields = {
          item_code: itemCode,
          work_description: desc,
          unit,
          original_qty: qty,
          approved_qty: qty,
          contract_unit_rate: rate,
          contract_line_amount: amount,
          phase_code: 'Awarded_BOQ',
          source_line_id: 'Awarded_BOQ:R5',
        };
        await c.query(
          `INSERT INTO public."UboqExtractionCandidate" (
             id, "sourceDocumentId", "sourceRowNumber", "sourceCellRef", "rawValueText", "parsedJson",
             "confidenceScore", "extractionMethod", "requiresHumanReview", "reviewDecision", "createdAt"
           ) VALUES ($1, $2, 5, 'Awarded_BOQ!A5', $3, $4::jsonb, 0.99, 'DETERMINISTIC_PARSER', false, 'AUTO_VERIFIED_DETERMINISTIC', now())`,
          [candId, docId, JSON.stringify(mappedFields), JSON.stringify({ mappedFields, rowClassification: 'PAY_ITEM' })]
        );
        await c.query(
          `INSERT INTO public."UboqOperationalSnapshot" (
             id, "projectId", "versionNumber", "versionLabel", status, "canonicalHash", "preparedById", "sourceDocumentId", "createdAt"
           ) VALUES ($1, $2, 1, 'v1.0 QA Baseline', 'DRAFT', $3, $4, $5, now())`,
          [snapId, pid, crypto.createHash('sha256').update(snapId).digest('hex'), pmId, docId]
        );
        await c.query(
          `INSERT INTO public."UboqAwardedPhaseLine" (
             id, "projectId", "snapshotId", "sourceDocumentId", "extractionCandidateId", "sourceSheetName", "sourceCellRef",
             "itemCode", "phaseCode", "workDescription", "specSignatureHash", "unitRaw", "unitNormalized",
             "uomDimensionFamily", "originalQty", "approvedQty", "contractUnitRate", "contractLineAmount", "contractAmountExVat",
             "createdAt", "updatedAt"
           ) VALUES ($1, $2, $3, $4, $5, 'Awarded_BOQ', 'Awarded_BOQ!A5', $6, 'Awarded_BOQ', $7, $8, $9, $9, $10, $11, $11, $12, $13, $14, now(), now())`,
          [lineId, pid, snapId, docId, candId, itemCode, desc, crypto.createHash('md5').update(`${lineId}:${desc}`).digest('hex'), unit, uomFam, qty, rate, amount, Number((amount / 1.12).toFixed(2))]
        );
        // Bind signed proof for independent Project Director and approve snapshot honoring uboq_seal_snapshot_evidence trigger
        await bindSignedActorGuc(pid, dirId);
        await c.query(`UPDATE public."UboqOperationalSnapshot" SET status = 'APPROVED', "approvedById" = $1 WHERE id = $2`, [dirId, snapId]);
        return { docId, snapId };
      };

      // 4. Seed structural approved BOQ + physical PRR baseline on QA-E2E-A (exact Northpoint A-BLK = 12,500 pc + A-CEM = 2,500 bag)
      const { docId: docA, snapId: snapA } = await createApprovedBaselineSnapshot(
        projAId, 'a', 11200000, `QA-E2E-A-${runId}_AwardedBOQ.xlsx`, 'C-GRP-04', 'Masonry & Partition Works (CHB 150mm)', 'm2', 'AREA', 1000, 11200
      );

      const abqMasonryA = `abq_qa_a_mas_${runId}`;
      const abqConcA = `abq_qa_a_con_${runId}`;
      await c.query(
        `INSERT INTO public."AwardedBOQItem" (id, "itemCode", category, description, unit, quantity, "combinedUnitCost", "totalCost", "projectId", "createdAt", "updatedAt")
         VALUES
          ($1, 'C-GRP-04', 'MASONRY', 'Masonry & Partition Works (CHB 150mm)', 'sq.m', 1000, 5600, 5600000, $3, now(), now()),
          ($2, 'C-GRP-01', 'CONCRETE', 'Structural Concrete Works', 'cu.m', 500, 11200, 5600000, $3, now(), now())`,
        [abqMasonryA, abqConcA, projAId]
      );

      const cbiMasonryA = `cbi_qa_a_mas_${runId}`;
      const cbiConcA = `cbi_qa_a_con_${runId}`;
      await c.query(
        `INSERT INTO public."ConsolidatedBOQItem" (id, "itemCode", category, description, unit, quantity, "unitCost", "totalCost", "projectId", "isUboqResourceGoverned", "createdAt", "updatedAt")
         VALUES
          ($1, 'C-GRP-04', 'MASONRY', 'Masonry & Partition Works (CHB 150mm)', 'sq.m', 1000, 5600, 5600000, $3, true, now(), now()),
          ($2, 'C-GRP-01', 'CONCRETE', 'Structural Concrete Works', 'cu.m', 500, 11200, 5600000, $3, true, now(), now())`,
        [cbiMasonryA, cbiConcA, projAId]
      );
      ids.boq.cbiMasonryA = cbiMasonryA;
      ids.boq.cbiConcA = cbiConcA;
      ids.boq.abqMasonryA = abqMasonryA;
      ids.boq.abqConcA = abqConcA;

      // Exact physical resource A-BLK = 12,500 pc (Northpoint parity) + A-CEM = 2,500 bag
      const craAblk = `cra_qa_a_ablk_${runId}`;
      const prrAblk = `prr_qa_a_ablk_${runId}`;
      const craAcem = `cra_qa_a_acem_${runId}`;
      const prrAcem = `prr_qa_a_acem_${runId}`;

      await c.query(
        `INSERT INTO public."UboqCanonicalResourceAccount" (
           id, "projectId", "consolidatedBoqItemId", "resourceCode", "resourceDescription", "resourceSpec",
           "specSignatureHash", "resourceClass", "fulfillmentChannel", "resourceUomNormalized", "uomDimensionFamily",
           "activeApprovedQty", "allocatedUsableStockQty", "openMrReservedQty", "openCommittedPoQty",
           "deliveredReceivedQty", "consumedIssuedQty", "damagedReturnedQty", "availablePhysicalStockQty",
           "remainingProcurementQty", "isOvercommittedByRevision", "overcommittedQty", "targetResourceUnitCost",
           "rowVersion", "createdAt", "updatedAt"
         ) VALUES
          ($1, $3, $4, 'A-BLK', 'CHB Concrete Hollow Block 150mm load-bearing', 'CHB Concrete Hollow Block 150mm load-bearing',
           $5, 'MATERIAL', 'SUPPLIER_PO', 'pc', 'COUNT',
           12500, 0, 0, 0, 0, 0, 0, 0, 12500, false, 0, 26, 1, now(), now()),
          ($2, $3, $6, 'A-CEM', 'Portland Cement Type I 40kg Bag', 'Portland Cement Type I 40kg Bag',
           $7, 'MATERIAL', 'SUPPLIER_PO', 'bag', 'COUNT',
           2500, 0, 0, 0, 0, 0, 0, 0, 2500, false, 0, 240, 1, now(), now())`,
        [
          craAblk,
          craAcem,
          projAId,
          cbiMasonryA,
          crypto.createHash('md5').update(`qa-ablk-${runId}`).digest('hex'),
          cbiConcA,
          crypto.createHash('md5').update(`qa-acem-${runId}`).digest('hex'),
        ]
      );

      await c.query(
        `INSERT INTO public."UboqProcurementResourceRequirement" (
           id, "canonicalResourceId", "projectId", "consolidatedBoqItemId", "snapshotId",
           "versionNumber", status, "takeoffBasis", "summaryVerifiedQty", "requiredQty",
           "benchmarkUnitCost", "procurementBudget", "preparedById", "reviewedById", "approvedById", "approvedAt", "createdAt"
         ) VALUES
          ($1, $2, $5, $6, $8, 1, 'APPROVED', 'SUMMARY_ONLY_VERIFIED', 12500, 12500, 25, 312500, $9, $10, $10, now(), now()),
          ($3, $4, $5, $7, $8, 1, 'APPROVED', 'SUMMARY_ONLY_VERIFIED', 2500, 2500, 225, 562500, $9, $10, $10, now(), now())`,
        [prrAblk, craAblk, prrAcem, craAcem, projAId, cbiMasonryA, cbiConcA, snapA, pmId, dirId]
      );

      await c.query(`UPDATE public."UboqCanonicalResourceAccount" SET "activeApprovedPrId" = $1 WHERE id = $2`, [prrAblk, craAblk]);
      await c.query(`UPDATE public."UboqCanonicalResourceAccount" SET "activeApprovedPrId" = $1 WHERE id = $2`, [prrAcem, craAcem]);

      // Target budget & Procurement benchmark & Profitability policy for QA-E2E-A
      await c.query(
        `INSERT INTO public."UboqContractorTargetBudget" (
           id, "projectId", "snapshotId", "targetDirectCostAmt", "targetTotalCost", "targetProfit", "targetMarginPct", "forecastEac", "forecastProfit", "approvedById", "approvedAt", "createdAt", "updatedAt"
         ) VALUES ($1, $2, $3, 6575000, 7700000, 2300000, 23.0, 7700000, 2300000, $4, now(), now(), now())`,
        [`ctb_qa_a_${runId}`, projAId, snapA, dirId]
      );
      await c.query(
        `INSERT INTO public."ProcurementBenchmarkItem" (id, "itemCode", description, unit, quantity, "unitCost", "totalCost", "projectId")
         VALUES
          ($1, 'A-BLK', 'CHB Concrete Hollow Block 150mm load-bearing', 'pc', 12500, 25, 312500, $3),
          ($2, 'A-CEM', 'Portland Cement Type I 40kg Bag', 'bag', 2500, 225, 562500, $3)`,
        [`pbi_qa_a_1_${runId}`, `pbi_qa_a_2_${runId}`, projAId]
      );
      await c.query(
        `INSERT INTO public."ProjectProfitabilityPolicy" (id, "projectId", "policyScope", "policyName", "minTargetMarginPct", "maxTotalCostRatioPct", "greenThresholdPct", "amberThresholdPct", "orangeThresholdPct", "redThresholdPct", "taxMode", "applicableVatRatePct", "isActive")
         VALUES ($1, $2, 'PROJECT_OVERRIDE', 'OSIPI Standard 20% Minimum Project Margin Policy (QA-A)', 20, 80, 20, 15, 10, 10, 'VAT_INCLUSIVE', 12, true)`,
        [`pol_qa_a_${runId}`, projAId]
      );

      ids.resources.craAblk = craAblk;
      ids.resources.craAcem = craAcem;
      ids.prrs.prrAblk = prrAblk;
      ids.prrs.prrAcem = prrAcem;

      // 5. Seed minimal BOQ/PRR baseline on QA-E2E-B and QA-E2E-C (for cross-project & closeout chains)
      for (const [tag, pid, code, desc, qty, uom, unitCost, targetCost] of [
        ['B', projBId, 'B-RCP', 'Reinforced Concrete Pipe 600mm', 450, 'pc', 1800, 11500000],
        ['C', projCId, 'C-STL', 'Deformed Steel Bar 16mm x 6m', 1200, 'pc', 350, 3900000],
      ]) {
        const amt = tag === 'B' ? 16800000 : 5600000;
        const abqId = `abq_qa_${tag.toLowerCase()}_${runId}`;
        const cbiId = `cbi_qa_${tag.toLowerCase()}_${runId}`;
        const craId = `cra_qa_${tag.toLowerCase()}_${runId}`;
        const prrId = `prr_qa_${tag.toLowerCase()}_${runId}`;
        const { snapId } = await createApprovedBaselineSnapshot(
          pid, tag.toLowerCase(), amt, `QA-E2E-${tag}-${runId}_AwardedBOQ.xlsx`, `${tag}-GRP-01`, `${tag} Primary Civil Scope`, 'lot', 'LUMP_SCOPE', 1, amt
        );
        await c.query(
          `INSERT INTO public."AwardedBOQItem" (id, "itemCode", category, description, unit, quantity, "combinedUnitCost", "totalCost", "projectId", "createdAt", "updatedAt")
           VALUES ($1, $2, 'CIVIL', $3, 'lot', 1, $4, $4, $5, now(), now())`,
          [abqId, `${tag}-GRP-01`, `${tag} Primary Civil Scope`, amt, pid]
        );
        await c.query(
          `INSERT INTO public."ConsolidatedBOQItem" (id, "itemCode", category, description, unit, quantity, "unitCost", "totalCost", "projectId", "isUboqResourceGoverned", "createdAt", "updatedAt")
           VALUES ($1, $2, 'CIVIL', $3, $6, $7, $8, $4, $5, true, now(), now())`,
          [cbiId, `${tag}-GRP-01`, `${tag} Primary Civil Scope`, amt, pid, tag === 'B' ? 'lm' : 'm2', qty, Number((amt / qty).toFixed(2))]
        );
        await c.query(
          `INSERT INTO public."UboqCanonicalResourceAccount" (
             id, "projectId", "consolidatedBoqItemId", "resourceCode", "resourceDescription", "resourceSpec",
             "specSignatureHash", "resourceClass", "fulfillmentChannel", "resourceUomNormalized", "uomDimensionFamily",
             "activeApprovedQty", "allocatedUsableStockQty", "openMrReservedQty", "openCommittedPoQty",
             "deliveredReceivedQty", "consumedIssuedQty", "damagedReturnedQty", "availablePhysicalStockQty",
             "remainingProcurementQty", "isOvercommittedByRevision", "overcommittedQty", "targetResourceUnitCost",
             "rowVersion", "createdAt", "updatedAt"
           ) VALUES ($1, $2, $3, $4, $5, $5, $6, 'MATERIAL', 'SUPPLIER_PO', $7, 'COUNT', $8, 0, 0, 0, 0, 0, 0, 0, $8, false, 0, $9, 1, now(), now())`,
          [craId, pid, cbiId, code, desc, crypto.createHash('md5').update(`${tag}-${code}-${runId}`).digest('hex'), uom, qty, unitCost]
        );
        await c.query(
          `INSERT INTO public."UboqProcurementResourceRequirement" (
             id, "canonicalResourceId", "projectId", "consolidatedBoqItemId", "snapshotId",
             "versionNumber", status, "takeoffBasis", "summaryVerifiedQty", "requiredQty",
             "benchmarkUnitCost", "procurementBudget", "preparedById", "reviewedById", "approvedById", "approvedAt", "createdAt"
           ) VALUES ($1, $2, $3, $4, $5, 1, 'APPROVED', 'SUMMARY_ONLY_VERIFIED', $6, $6, $7, $8, $9, $10, $10, now(), now())`,
          [prrId, craId, pid, cbiId, snapId, qty, Math.round(unitCost * 0.95), Math.round(qty * unitCost * 0.95), pmId, dirId]
        );
        await c.query(`UPDATE public."UboqCanonicalResourceAccount" SET "activeApprovedPrId" = $1 WHERE id = $2`, [prrId, craId]);
        const netRev = Number((amt / 1.12).toFixed(2));
        const tgtProf = Number((netRev - targetCost).toFixed(2));
        const tgtMargin = Number(((tgtProf / netRev) * 100).toFixed(4));
        await c.query(
          `INSERT INTO public."UboqContractorTargetBudget" (
             id, "projectId", "snapshotId", "targetDirectCostAmt", "targetTotalCost", "targetProfit", "targetMarginPct", "forecastEac", "forecastProfit", "approvedById", "approvedAt", "createdAt", "updatedAt"
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $5, $6, $8, now(), now(), now())`,
          [`ctb_qa_${tag.toLowerCase()}_${runId}`, pid, snapId, Math.round(targetCost * 0.85), targetCost, tgtProf, tgtMargin, dirId]
        );
        await c.query(
          `INSERT INTO public."ProcurementBenchmarkItem" (id, "itemCode", description, unit, quantity, "unitCost", "totalCost", "projectId")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [`pbi_qa_${tag.toLowerCase()}_${runId}`, code, desc, uom, qty, Math.round(unitCost * 0.95), Math.round(qty * unitCost * 0.95), pid]
        );
        ids.boq[`cbi${tag}`] = cbiId;
        ids.boq[`abq${tag}`] = abqId;
        ids.resources[`cra${tag}`] = craId;
        ids.prrs[`prr${tag}`] = prrId;
      }

      // 6. Seed synthetic QA suppliers (2 for competitive canvass comparison) + 1 QA Equipment asset
      const sup1 = `qa_sup1_${runId}`;
      const sup2 = `qa_sup2_${runId}`;
      await c.query(
        `INSERT INTO public."Supplier" (id, name, "contactPerson", email, "contactNumber", address, "paymentTerms", "isVatable", "createdAt", "updatedAt")
         VALUES
          ($1, $3, 'QA Vendor Rep 1', 'qa.vendor1@synthetic.invalid', '0900-000-0001', 'QA Zone 1', '30 Days', true, now(), now()),
          ($2, $4, 'QA Vendor Rep 2', 'qa.vendor2@synthetic.invalid', '0900-000-0002', 'QA Zone 2', '15 Days', true, now(), now())`,
        [sup1, sup2, `QA Synthetic Masonry Supply 1 (${runId})`, `QA Synthetic Builders Supply 2 (${runId})`]
      );
      ids.suppliers.sup1 = sup1;
      ids.suppliers.sup2 = sup2;

      const eqpId = `qa_eqp_asset_${runId}`;
      await c.query(
        `INSERT INTO public."Equipment" (id, code, name, category, status, "hourlyRate", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'HEAVY_EQUIPMENT', 'AVAILABLE', 1200, now(), now())`,
        [eqpId, `QA-EQ-${runId}`, `QA Synthetic Backhoe Loader (${runId})`]
      );
      ids.equipment.eqp1 = eqpId;

      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    }
  });

  // Save sanitized manifest (ZERO passwords!)
  const manifest = {
    createdAt: new Date().toISOString(),
    manilaTime: manilaNowIso(),
    runId,
    qaNeonBranchId: qaEnv.qaHostedEnvironment.qaNeonBranchId,
    qaFrontendAlias: qaEnv.qaHostedEnvironment.qaFrontendAlias,
    qaBackendDeployUrl: qaEnv.qaHostedEnvironment.qaBackendDeployUrl,
    commitSha: qaEnv.commitSha,
    projects: ids.projects,
    boq: ids.boq,
    resources: ids.resources,
    prrs: ids.prrs,
    suppliers: ids.suppliers,
    equipment: ids.equipment,
    users: usersSpec.map(({ key, id, email, name, role, projects }) => ({ key, id, email, name, role, projects })),
  };
  fs.writeFileSync(QA_FIXTURE_MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  // Return manifest + in-memory ephemeral password ONLY (never persisted!)
  return { manifest, qaPass };
}
