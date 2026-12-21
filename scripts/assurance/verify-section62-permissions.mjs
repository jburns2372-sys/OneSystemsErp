#!/usr/bin/env node
/**
 * OneSystemsERP Section 62 Live Permission Policy (OBS-PERM-01..04) & Direct Transaction Document Traceability Suite
 * Executes genuine multi-session Playwright UI + signed backend API verification against the local isolated training environment.
 * Reads DPAPI-unsealed JSON on stdin (ZERO plaintext credentials in repo or outputs).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { Client } = require('pg');
const { chromium } = require('playwright');

const PKG_ROOT = 'C:\\Users\\user\\Documents\\JD SOFTWARE PROJECTS\\OneSystemsERP-UBOQ-001\\training-package-v1.1\\OneSystemsERP_Dual_Project_Training_v1.1';
const SHOT_DIR = path.join(PKG_ROOT, '05_UAT_Evidence', 'screenshots');
const OUT_PATH = path.join(PKG_ROOT, '05_UAT_Evidence', 'Section62_Permission_Acceptance_Receipt.json');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const BASE_URL = 'http://127.0.0.1:3100';
const BE_URL = 'http://127.0.0.1:4100';
const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const TRN_B_ID = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

const rawStdin = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim();
if (!rawStdin) throw new Error('Expected sealed training JSON on stdin');
const secrets = JSON.parse(rawStdin);
const UPASS = secrets.trainingUserPass;
const APASS = secrets.trainingAdminPass;

const db = new Client({
  host: secrets.dbHost || '127.0.0.1',
  port: secrets.dbPort || 55433,
  database: secrets.refDb || 'oserp_training_v11_reference',
  user: 'postgres',
  password: secrets.directPass,
});
await db.connect();

async function q(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

function signBackendToken({ uid, role, sv, pid }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = { uid, role, sv, pid: pid || null, sim: null, iat: nowSec, exp: nowSec + 120 };
  const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secrets.nextAuthSecret).update(`v1.${encoded}`).digest('hex');
  return `v1.${encoded}.${sig}`;
}

async function callBackendAs(email, pid, endpoint, { method = 'POST', body = null } = {}) {
  const [u] = await q(`SELECT id, role, "sessionVersion" FROM public."User" WHERE email = $1`, [email]);
  if (!u) throw new Error(`User not found: ${email}`);
  const token = signBackendToken({ uid: u.id, role: u.role, sv: Number(u.sessionVersion || 0), pid });
  const headers = {
    'x-internal-auth': token,
    'x-user-session': u.id,
    Authorization: `Bearer ${u.id}`,
    'Content-Type': 'application/json',
  };
  if (pid) headers['x-active-project-id'] = pid;
  const res = await fetch(`${BE_URL}${endpoint}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json, user: u };
}

const checks = [];
function record(num, policy, id, passed, detail) {
  checks.push({ checkNo: num, policy, id, status: passed ? 'PASS' : 'FAIL', detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] #${num} (${policy}) ${id}: ${detail}`);
}

async function uiLogin(browser, email, password, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(800);
  await page.fill('input[type="email"], input[name="email"]', email);
  await page.fill('input[type="password"], input[name="password"]', password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 45000 }),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
  return { ctx, page };
}

async function selectProject(page, projectId) {
  await page.context().addCookies([{ name: 'activeProjectId', value: projectId, url: BASE_URL }]);
}

async function fetchDownload(ctx, projectId, docId) {
  const res = await ctx.request.get(`${BASE_URL}/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(docId)}/download`, {
    maxRedirects: 0,
  });
  const buf = await res.body();
  const sha = res.status() === 200 ? crypto.createHash('sha256').update(buf).digest('hex') : null;
  return { status: res.status(), bytes: buf.length, sha, text: res.status() !== 200 ? buf.toString('utf8').slice(0, 200) : '' };
}

const browser = await chromium.launch({ headless: true });
const screenshots = [];

try {
  // =========================================================================
  // PART A: Complete V1.1 DR-A002 final 20-pack delivery on TRN-A open PO
  // =========================================================================
  const [trnAPo] = await q(
    `SELECT po.id, po."poNumber", po.status FROM public."PurchaseOrder" po
     JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
     WHERE mr."projectId" = $1 ORDER BY po."createdAt" ASC LIMIT 1`,
    [TRN_A_ID]
  );
  if (!trnAPo) throw new Error('TRN-A PO not found');

  let drA002 = (await q(`SELECT id, "receiptNumber", status FROM public."Delivery" WHERE "poId" = $1 AND "receiptNumber" = 'DR-A002'`, [trnAPo.id]))[0];
  if (!drA002) {
    const { ctx: siteCtx, page: sitePage } = await uiLogin(browser, 'site.a@training.onesystemserp.local', UPASS);
    const { ctx: dirCtx, page: dirPage } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS);
    try {
      await selectProject(sitePage, TRN_A_ID);
      await selectProject(dirPage, TRN_A_ID);
      await sitePage.goto(`${BASE_URL}/deliveries/new`, { waitUntil: 'networkidle', timeout: 60000 });
      await sitePage.locator('select:has(option:has-text("-- Select PO --"))').selectOption(trnAPo.id);
      await sitePage.fill('input[placeholder*="DR-2026"]', 'DR-A002');
      const podPath = path.join(PKG_ROOT, '02_TRN-A', '07_Delivery_Inventory', 'TRN-A_POD_Photo_DR-A001.png');
      await sitePage.locator('main input[type="file"]').first().setInputFiles(podPath);
      const nums = sitePage.locator('main table input[type="number"]');
      await nums.nth(0).fill('20');
      await nums.nth(1).fill('20');
      await Promise.all([
        sitePage.waitForURL(/\/deliveries\/(?!new)[^/?]+$/, { timeout: 45000 }),
        sitePage.locator('main button[type="submit"]').click(),
      ]);
      await sitePage.waitForLoadState('networkidle').catch(() => {});
      drA002 = (await q(`SELECT id, "receiptNumber", status FROM public."Delivery" WHERE "poId" = $1 AND "receiptNumber" = 'DR-A002'`, [trnAPo.id]))[0];
    } finally {
      await siteCtx.close();
      await dirCtx.close();
    }
  }
  if (drA002 && drA002.status !== 'APPROVED') {
    const { ctx: dirCtx, page: dirPage } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS);
    try {
      await selectProject(dirPage, TRN_A_ID);
      await dirPage.goto(`${BASE_URL}/deliveries/${drA002.id}`, { waitUntil: 'networkidle', timeout: 60000 });
      await dirPage.waitForSelector('button:has-text("Approve Delivery")', { timeout: 20000 });
      await dirPage.click('button:has-text("Approve Delivery")');
      await dirPage.waitForTimeout(4000);
      drA002 = (await q(`SELECT id, "receiptNumber", status FROM public."Delivery" WHERE id = $1`, [drA002.id]))[0];
    } finally {
      await dirCtx.close();
    }
  }
  const [apA002] = await q(`SELECT id, amount, "paidAmount", status, "voucherNumber" FROM public."AccountsPayable" WHERE "deliveryId" = $1`, [drA002.id]);
  if (!apA002) throw new Error('DR-A002 AccountsPayable was not created');
  console.log(`[INFO] DR-A002 ready: delivery=${drA002.id} (${drA002.status}), AP=${apA002.id} amount=${apA002.amount} status=${apA002.status}`);

  // =========================================================================
  // PART B: OBS-PERM-01 — PAYMENT_ISSUANCE (Checks #1 to #6)
  // =========================================================================
  {
    const [existingReleased] = await q(
      `SELECT id, status, amount, "paymentRef", remarks, "preparedById", "submittedById", "approvedById", "releasedById"
       FROM public."PaymentIssuanceRequest" WHERE "payableId" = $1 AND status = 'RELEASED' ORDER BY "createdAt" DESC LIMIT 1`,
      [apA002.id]
    );

    if (existingReleased && apA002.status === 'PAID') {
      const payAudits = await q(
        `SELECT "actionType" FROM public."AuditLog" WHERE "moduleName" = 'PAYMENT_ISSUANCE' AND "transactionId" = $1`,
        [existingReleased.id]
      );
      const auditSet = new Set(payAudits.map((a) => a.actionType));
      const finApproveApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests/${existingReleased.id}/approve`, { body: { payableId: apA002.id } });
      const finReleaseApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests/${existingReleased.id}/release`, { body: { payableId: apA002.id } });
      const finDirectIssueApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment/issue`, {
        body: { payableId: apA002.id, paymentData: { amount: 20000, paymentMethod: 'BANK TRANSFER', paymentRef: 'BYPASS-ATTEMPT', paidAt: '2026-12-22' } },
      });
      const dupDraftApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests`, {
        body: { payableId: apA002.id, amount: 100, paymentMethod: 'BANK TRANSFER', paymentRef: existingReleased.paymentRef, scheduledPayDate: '2026-12-22' },
      });
      const distinctActors =
        existingReleased.preparedById !== existingReleased.approvedById &&
        existingReleased.preparedById !== existingReleased.releasedById;
      record(1, 'OBS-PERM-01', 'finance_prepare_payment_draft', auditSet.has('PAYMENT_REQUEST_CREATED'), `req=${existingReleased.id} createdAudit=true apPaid=${apA002.paidAmount}`);
      record(2, 'OBS-PERM-01', 'finance_edit_draft_and_submit', auditSet.has('PAYMENT_REQUEST_UPDATED') && auditSet.has('PAYMENT_REQUEST_SUBMITTED'), `updatedAudit=${auditSet.has('PAYMENT_REQUEST_UPDATED')} submittedAudit=${auditSet.has('PAYMENT_REQUEST_SUBMITTED')}`);
      record(3, 'OBS-PERM-01', 'finance_self_approve_denied', finApproveApi.status === 403, `apiStatus=${finApproveApi.status}`);
      record(4, 'OBS-PERM-01', 'finance_release_and_direct_bypass_denied', finReleaseApi.status === 403 && finDirectIssueApi.status === 403, `releaseApi=${finReleaseApi.status} directIssueApi=${finDirectIssueApi.status}`);
      record(5, 'OBS-PERM-01', 'director_independent_approve', auditSet.has('PAYMENT_REQUEST_APPROVED') && distinctActors, `approvedAudit=true distinctActors=${distinctActors}`);
      record(6, 'OBS-PERM-01', 'director_release_posting_dup_audit', auditSet.has('PAYMENT_REQUEST_RELEASED') && apA002.status === 'PAID' && Number(apA002.paidAmount) === 20000 && [400, 409].includes(dupDraftApi.status), `req=${existingReleased.status} ap=PAID(${apA002.paidAmount}) dupGuard=${dupDraftApi.status} audits=${[...auditSet].join(',')}`);
      screenshots.push('31_finance_payment_request_workflow.png');
    } else {
      const { ctx: finCtx, page: finPage } = await uiLogin(browser, 'fin.a@training.onesystemserp.local', UPASS);
      const { ctx: dirCtx, page: dirPage } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS);
      try {
        await selectProject(finPage, TRN_A_ID);
        await selectProject(dirPage, TRN_A_ID);

        const expCountBefore = Number((await q(`SELECT count(*) AS c FROM public."Expense" WHERE "projectId" = $1`, [TRN_A_ID]))[0].c);
        const uniqueRef = `PV-TRN-A-S62-${Date.now().toString().slice(-5)}`;

        // Check #1: Finance Officer prepares payment request draft through UI
        await finPage.goto(`${BASE_URL}/supplier-payables/${apA002.id}`, { waitUntil: 'networkidle', timeout: 60000 });
        await finPage.fill('input[placeholder*="PV-TRN-A"]', uniqueRef);
        await finPage.fill('input[placeholder*="supporting remarks"]', 'Initial Finance draft for DR-A002 final 20 packs');
        await finPage.click('[data-testid="btn-save-payment-draft"]');
        await finPage.waitForSelector('[data-testid="payment-request-DRAFT"]', { timeout: 20000 });

        const [reqDraft] = await q(
          `SELECT id, status, amount, "paymentRef", "preparedById", "submittedById", "approvedById", "releasedById"
           FROM public."PaymentIssuanceRequest" WHERE "payableId" = $1 ORDER BY "createdAt" DESC LIMIT 1`,
          [apA002.id]
        );
        const [apAfterDraft] = await q(`SELECT status, "paidAmount" FROM public."AccountsPayable" WHERE id = $1`, [apA002.id]);
        const expCountAfterDraft = Number((await q(`SELECT count(*) AS c FROM public."Expense" WHERE "projectId" = $1`, [TRN_A_ID]))[0].c);

        record(
          1,
          'OBS-PERM-01',
          'finance_prepare_payment_draft',
          Boolean(reqDraft && reqDraft.status === 'DRAFT' && apAfterDraft.status !== 'PAID' && Number(apAfterDraft.paidAmount) === 0 && expCountAfterDraft === expCountBefore),
          `req=${reqDraft?.id} status=${reqDraft?.status} apStatus=${apAfterDraft.status} apPaid=${apAfterDraft.paidAmount} expensesDelta=${expCountAfterDraft - expCountBefore}`
        );

        // Check #2: Finance Officer edits draft & submits for independent approval
        await finPage.click('button:has-text("Edit Draft")');
        await finPage.fill('input[placeholder*="supporting remarks"]', 'Updated Finance draft — verified against DR-A002 & SI-A002');
        await finPage.click('[data-testid="btn-save-payment-draft"]');
        await finPage.waitForTimeout(1500);
        await finPage.click('[data-testid="btn-submit-payment-request"]');
        await finPage.waitForSelector('[data-testid="payment-request-SUBMITTED"]', { timeout: 20000 });

        const [reqSub] = await q(`SELECT id, status, remarks, "submittedById" FROM public."PaymentIssuanceRequest" WHERE id = $1`, [reqDraft.id]);
        const [apAfterSub] = await q(`SELECT status, "paidAmount" FROM public."AccountsPayable" WHERE id = $1`, [apA002.id]);
        record(
          2,
          'OBS-PERM-01',
          'finance_edit_draft_and_submit',
          Boolean(reqSub.status === 'SUBMITTED' && reqSub.remarks?.includes('Updated Finance draft') && apAfterSub.status !== 'PAID' && Number(apAfterSub.paidAmount) === 0),
          `status=${reqSub.status} remarksUpdated=${Boolean(reqSub.remarks?.includes('Updated Finance draft'))} apPaid=${apAfterSub.paidAmount}`
        );

        // Check #3: Finance Officer self-approval strictly blocked (UI & API 403)
        const finSeesApprove = (await finPage.locator('[data-testid="btn-approve-payment-request"]').count()) > 0;
        const finApproveApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests/${reqDraft.id}/approve`, { body: { payableId: apA002.id } });
        record(
          3,
          'OBS-PERM-01',
          'finance_self_approve_denied',
          !finSeesApprove && finApproveApi.status === 403,
          `uiApproveBtn=${finSeesApprove} apiStatus=${finApproveApi.status}`
        );

        // Check #4: Finance Officer release AND direct /payment/issue bypass strictly blocked (403)
        const finReleaseApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests/${reqDraft.id}/release`, { body: { payableId: apA002.id } });
        const finDirectIssueApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment/issue`, {
          body: { payableId: apA002.id, paymentData: { amount: 20000, paymentMethod: 'BANK TRANSFER', paymentRef: 'BYPASS-ATTEMPT', paidAt: '2026-12-22' } },
        });
        record(
          4,
          'OBS-PERM-01',
          'finance_release_and_direct_bypass_denied',
          finReleaseApi.status === 403 && finDirectIssueApi.status === 403,
          `releaseApi=${finReleaseApi.status} directIssueApi=${finDirectIssueApi.status}`
        );

        // Check #5: Independent Project Director reviews & approves payment request
        await dirPage.goto(`${BASE_URL}/supplier-payables/${apA002.id}`, { waitUntil: 'networkidle', timeout: 60000 });
        await dirPage.waitForSelector('[data-testid="btn-approve-payment-request"]', { timeout: 20000 });
        await dirPage.click('[data-testid="btn-approve-payment-request"]');
        await dirPage.waitForSelector('[data-testid="payment-request-APPROVED"]', { timeout: 20000 });

        const [reqAppr] = await q(`SELECT status, "preparedById", "approvedById" FROM public."PaymentIssuanceRequest" WHERE id = $1`, [reqDraft.id]);
        const [apAfterAppr] = await q(`SELECT status, "paidAmount" FROM public."AccountsPayable" WHERE id = $1`, [apA002.id]);
        record(
          5,
          'OBS-PERM-01',
          'director_independent_approve',
          reqAppr.status === 'APPROVED' && reqAppr.preparedById !== reqAppr.approvedById && apAfterAppr.status !== 'PAID',
          `status=${reqAppr.status} distinctActors=${reqAppr.preparedById !== reqAppr.approvedById} apStatusBeforeRelease=${apAfterAppr.status}`
        );

        await dirPage.screenshot({ path: path.join(SHOT_DIR, '31_finance_payment_request_workflow.png'), fullPage: true });
        screenshots.push('31_finance_payment_request_workflow.png');

        // Check #6: Independent Project Director authorizes simulated release -> AP PAID, Expense posted, duplicate blocked, AuditLog verified
        await dirPage.click('[data-testid="btn-release-payment-request"]');
        await dirPage.waitForSelector('[data-testid="payment-request-RELEASED"]', { timeout: 25000 });

        const [reqRel] = await q(`SELECT status, "preparedById", "approvedById", "releasedById" FROM public."PaymentIssuanceRequest" WHERE id = $1`, [reqDraft.id]);
        const [apAfterRel] = await q(`SELECT status, "paidAmount", "paymentRef" FROM public."AccountsPayable" WHERE id = $1`, [apA002.id]);
        const expCountAfterRel = Number((await q(`SELECT count(*) AS c FROM public."Expense" WHERE "projectId" = $1`, [TRN_A_ID]))[0].c);
        const dupDraftApi = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/finance/payment-requests`, {
          body: { payableId: apA002.id, amount: 100, paymentMethod: 'BANK TRANSFER', paymentRef: uniqueRef, scheduledPayDate: '2026-12-22' },
        });
        const payAudits = await q(
          `SELECT "actionType" FROM public."AuditLog" WHERE "moduleName" = 'PAYMENT_ISSUANCE' AND "transactionId" = $1`,
          [reqDraft.id]
        );
        const auditSet = new Set(payAudits.map((a) => a.actionType));
        const allAuditsPresent = ['PAYMENT_REQUEST_CREATED', 'PAYMENT_REQUEST_SUBMITTED', 'PAYMENT_REQUEST_APPROVED', 'PAYMENT_REQUEST_RELEASED'].every((k) => auditSet.has(k));

        record(
          6,
          'OBS-PERM-01',
          'director_release_posting_dup_audit',
          reqRel.status === 'RELEASED' &&
            reqRel.preparedById !== reqRel.releasedById &&
            apAfterRel.status === 'PAID' &&
            Number(apAfterRel.paidAmount) === 20000 &&
            expCountAfterRel === expCountBefore + 1 &&
            [400, 409].includes(dupDraftApi.status) &&
            allAuditsPresent,
          `req=${reqRel.status} ap=${apAfterRel.status}(${apAfterRel.paidAmount}) expDelta=${expCountAfterRel - expCountBefore} dupGuard=${dupDraftApi.status} audits=${[...auditSet].join(',')}`
        );
      } finally {
        await finCtx.close();
        await dirCtx.close();
      }
    }
  }

  // =========================================================================
  // PART C: OBS-PERM-02 — WORKER_DATABASE.canReleasePayment RETAINED DENIED (Checks #7-#8)
  // =========================================================================
  {
    const [workerA] = await q(`SELECT id, "firstName", "lastName", "mobileNumber" FROM public."Worker" ORDER BY "createdAt" ASC LIMIT 1`);
    const { ctx: payCtx, page: payPage } = await uiLogin(browser, 'pay.a@training.onesystemserp.local', UPASS);
    try {
      await selectProject(payPage, TRN_A_ID);
      await payPage.goto(`${BASE_URL}/payroll`, { waitUntil: 'networkidle', timeout: 60000 });
      const payrollOk = !payPage.url().includes('/login') && (await payPage.locator('body').innerText()).toLowerCase().includes('payroll');
      const editWorkerRes = await callBackendAs('pay.a@training.onesystemserp.local', TRN_A_ID, `/api/workers/save`, {
        method: 'POST',
        body: {
          data: {
            id: workerA.id,
            firstName: workerA.firstName,
            lastName: workerA.lastName,
            mobileNumber: workerA.mobileNumber || '0917-000-1001',
          },
        },
      });
      record(
        7,
        'OBS-PERM-02',
        'payroll_officer_retains_worker_and_payroll_ops',
        payrollOk && [200, 204].includes(editWorkerRes.status),
        `payrollPage=${payrollOk} workerEditStatus=${editWorkerRes.status}`
      );

      const payApproveWorker = await callBackendAs('pay.a@training.onesystemserp.local', TRN_A_ID, `/api/workers/${workerA.id}/approve-payment`, { method: 'POST', body: {} });
      const finApproveWorker = await callBackendAs('fin.a@training.onesystemserp.local', TRN_A_ID, `/api/workers/${workerA.id}/approve-payment`, { method: 'POST', body: {} });
      record(
        8,
        'OBS-PERM-02',
        'worker_direct_payment_release_denied',
        payApproveWorker.status === 403 && finApproveWorker.status === 403,
        `payrollOfficerStatus=${payApproveWorker.status} financeOfficerStatus=${finApproveWorker.status}`
      );
    } finally {
      await payCtx.close();
    }
  }

  // =========================================================================
  // PART D: OBS-PERM-03 — PROJECT_ENGINEER GRANULAR MATERIAL_REQUEST (Checks #9-#12)
  // =========================================================================
  {
    async function testEngineerMrf(engEmail, purEmail, ownPid, otherPid, itemCode, itemLabel, shotFile) {
      const { ctx: engCtx, page: engPage } = await uiLogin(browser, engEmail, UPASS);
      const { ctx: purCtx, page: purPage } = await uiLogin(browser, purEmail, UPASS);
      try {
        await selectProject(engPage, ownPid);
        await selectProject(purPage, ownPid);

        // Engineer visits /material-requests and sees + Create MRF
        await engPage.goto(`${BASE_URL}/material-requests?projectId=${ownPid}`, { waitUntil: 'networkidle', timeout: 60000 });
        const hasCreateLink = (await engPage.locator('a:has-text("Create MRF"), button:has-text("Create MRF"), a[href*="/material-requests/create"]').count()) > 0;

        // Open create form directly with inherited project context
        await engPage.goto(`${BASE_URL}/material-requests/create?projectId=${ownPid}`, { waitUntil: 'networkidle', timeout: 60000 });
        await engPage.waitForSelector('input[placeholder*="Search by Code"]', { timeout: 25000 });
        const formLoaded = true;

        let createdMr = (await q(
          `SELECT mr.id, mr."mrNumber", mr.status, mr."requesterId", u.email AS req_email
           FROM public."MaterialRequest" mr JOIN public."User" u ON u.id = mr."requesterId"
           WHERE mr."projectId" = $1 AND u.email = $2 ORDER BY mr."createdAt" DESC LIMIT 1`,
          [ownPid, engEmail]
        ))[0] || null;

        if (!createdMr) {
          const reqSel = engPage.locator('select:has(option:has-text("-- Select --"))');
          if ((await reqSel.count()) > 0) {
            const opts = await reqSel.locator('option').evaluateAll((els) => els.map((e) => ({ v: e.value, t: e.textContent })));
            const match = opts.find((o) => o.v && o.v !== '');
            if (match) await reqSel.selectOption(match.v);
          }
          await engPage.fill('input[placeholder*="Brief reason"]', `OBS-PERM-03 Engineer MRF verification (${itemCode})`);
          await engPage.fill('input[placeholder*="Search by Code"]', itemCode);
          await engPage.waitForSelector(`text=${itemLabel}`, { timeout: 20000 });
          await engPage.locator(`tr:has-text("${itemCode}") button:has-text("+ Add")`).click();
          await engPage.locator(`table tr:has-text("${itemCode}") input[type="number"]`).first().fill('1');
          if (shotFile) {
            await engPage.screenshot({ path: path.join(SHOT_DIR, shotFile), fullPage: true });
            screenshots.push(shotFile);
          }
          await Promise.all([
            engPage.waitForURL(/\/material-requests\/(?!create)[^/?]+$/, { timeout: 30000 }),
            engPage.click('button:has-text("Submit Material Request")'),
          ]);
          await engPage.waitForLoadState('domcontentloaded').catch(() => {});
          await engPage.waitForTimeout(1000);

          // Step DRAFT MRF through Run AI Check -> Submit for Review so Purchasing sees submitted MRF
          if ((await engPage.locator('button:has-text("Run AI Check"):not([disabled])').count()) > 0) {
            await engPage.click('button:has-text("Run AI Check"):not([disabled])');
            await engPage.waitForSelector('button:has-text("Submit for Review"):not([disabled])', { timeout: 30000 });
          }
          if ((await engPage.locator('button:has-text("Submit for Review"):not([disabled])').count()) > 0) {
            await engPage.click('button:has-text("Submit for Review"):not([disabled])');
            await engPage.waitForTimeout(2000);
          }

          createdMr = (await q(
            `SELECT mr.id, mr."mrNumber", mr.status, mr."requesterId", u.email AS req_email
             FROM public."MaterialRequest" mr JOIN public."User" u ON u.id = mr."requesterId"
             WHERE mr."projectId" = $1 AND u.email = $2 ORDER BY mr."createdAt" DESC LIMIT 1`,
            [ownPid, engEmail]
          ))[0] || null;
        }

        // Verify Purchasing Officer sees the Engineer's MRF in /material-requests
        await purPage.goto(`${BASE_URL}/material-requests?projectId=${ownPid}`, { waitUntil: 'networkidle', timeout: 60000 });
        const purBody = await purPage.locator('body').innerText();
        const purSeesMr = Boolean(createdMr && purBody.includes(createdMr.mrNumber));

        // Verify Engineer CANNOT see Approve button on own MRF detail page
        let engSeesApprove = false;
        if (createdMr) {
          await engPage.goto(`${BASE_URL}/material-requests/${createdMr.id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
          await engPage.waitForTimeout(1000);
          engSeesApprove = (await engPage.locator('button:has-text("Approve MRF")').count()) > 0;
        }

        // Verify Engineer cross-project creation blocked
        await engPage.goto(`${BASE_URL}/material-requests/create?projectId=${otherPid}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await engPage.waitForTimeout(1000);
        const crossBlocked = (await engPage.locator('[data-testid="mrf-create-unauthorized-project"]').count()) > 0;

        return { hasCreateLink, formLoaded, createdMr, purSeesMr, engSeesApprove, crossBlocked };
      } finally {
        await engCtx.close();
        await purCtx.close();
      }
    }

    const resA = await testEngineerMrf('eng.a@training.onesystemserp.local', 'pur.a@training.onesystemserp.local', TRN_A_ID, TRN_B_ID, 'CGRP-004', 'Masonry', '32_engineer_mrf_creation_obs_perm_03.png');
    record(
      9,
      'OBS-PERM-03',
      'engineer_trna_create_mrf',
      Boolean(resA.hasCreateLink && resA.formLoaded && resA.createdMr),
      `btn=${resA.hasCreateLink} form=${resA.formLoaded} mr=${resA.createdMr?.mrNumber || 'NONE'}(${resA.createdMr?.status || 'NONE'})`
    );
    record(
      10,
      'OBS-PERM-03',
      'purchasing_trna_sees_engineer_mrf',
      resA.purSeesMr,
      `purSeesMr=${resA.purSeesMr} mr=${resA.createdMr?.mrNumber}`
    );

    const resB = await testEngineerMrf('eng.b@training.onesystemserp.local', 'pur.b@training.onesystemserp.local', TRN_B_ID, TRN_A_ID, 'CGRP-003', 'Granular', null);
    record(
      11,
      'OBS-PERM-03',
      'engineer_trnb_create_mrf_and_purchasing_visible',
      Boolean(resB.hasCreateLink && resB.createdMr && resB.purSeesMr && resB.crossBlocked),
      `mr=${resB.createdMr?.mrNumber || 'NONE'}(${resB.createdMr?.status || 'NONE'}) purSees=${resB.purSeesMr} crossTrnABlocked=${resB.crossBlocked}`
    );

    // Check #12: Engineer strictly blocked (403) from Suppliers, Canvass, PO creation, self-approval & cross-project
    const engCreateSupplier = await callBackendAs('eng.a@training.onesystemserp.local', TRN_A_ID, '/api/supplierActions/createSupplier', {
      body: { name: 'Unauthorized Engineer Supplier Test' },
    });
    const engCreateCanvass = await callBackendAs('eng.a@training.onesystemserp.local', TRN_A_ID, '/api/canvass', {
      body: { mrId: resA.createdMr?.id || 'cmxx5psgw00puvc1c4n3a9nwq', items: [] },
    });
    const engCreatePo = await callBackendAs('eng.a@training.onesystemserp.local', TRN_A_ID, '/api/procurement/po/from-mrf', {
      body: { mrId: resA.createdMr?.id || 'cmxx5psgw00puvc1c4n3a9nwq', supplierId: 'sup-test', items: [] },
    });
    record(
      12,
      'OBS-PERM-03',
      'engineer_blocked_from_supplier_canvass_po_and_cross_project',
      engCreateSupplier.status === 403 &&
        engCreateCanvass.status === 403 &&
        engCreatePo.status === 403 &&
        !resA.engSeesApprove &&
        resA.crossBlocked &&
        resB.crossBlocked,
      `supplier=${engCreateSupplier.status} canvass=${engCreateCanvass.status} po=${engCreatePo.status} selfApproveBtn=${resA.engSeesApprove} crossBlockedA=${resA.crossBlocked} crossBlockedB=${resB.crossBlocked}`
    );
  }

  // =========================================================================
  // PART E: OBS-PERM-04 — ROLE-APPROPRIATE DOCUMENT ACCESS & GUEST RESTRICTIONS (Checks #13-#21)
  // =========================================================================
  {
    const docByName = async (fname) => {
      const [row] = await q(`SELECT id, "projectId", "fileName", "sha256Hash" FROM public."UboqSourceDocument" WHERE "fileName" = $1 LIMIT 1`, [fname]);
      if (!row) throw new Error(`Document missing in DB: ${fname}`);
      return row;
    };

    const docNoaA = await docByName('TRN-A_NOA.pdf');
    const docSpecA = await docByName('TRN-A_Project_Specifications.pdf');
    const docQuoteA = await docByName('TRN-A_Quote_1_NorthBuild.pdf');
    const docPoReqA = await docByName('TRN-A_PO_Request_Input.pdf');
    const docDrA = await docByName('TRN-A_DR-A001_Partial_80packs.pdf');
    const docPodA = await docByName('TRN-A_POD_Photo_DR-A001.png');
    const docInvA = await docByName('TRN-A_Supplier_Invoice_SI-A001.pdf');
    const docPcA = await docByName('TRN-A_PettyCash_Receipts.pdf');
    const docWorkersA = await docByName('TRN-A_Workers.csv');
    const docBankA = await docByName('TRN-A_Synthetic_Bank_Reconciliation.csv');
    const docPayRefA = await docByName('TRN-A_Payroll_Approval_Reference.pdf');
    const docQuoteB = await docByName('TRN-B_Quote_1_RiverSupply.pdf');
    const docInvB = await docByName('TRN-B_Supplier_Invoice_SI-B001.pdf');
    const docWorkersB = await docByName('TRN-B_Workers.csv');

    // Mark ONLY TRN-A_Project_Specifications.pdf as explicitly sharedWithGuest=true (view-only, no download)
    await q(
      `UPDATE public."UboqSourceDocument"
       SET "metadataJson" = COALESCE("metadataJson", '{}'::jsonb) || '{"sharedWithGuest": true, "guestDownloadAllowed": false}'::jsonb
       WHERE id = $1`,
      [docSpecA.id]
    );

    // Check #13: PROJECT_DIRECTOR commercial downloads 200 (SHA verified) + confidential payroll/bank 403
    {
      const { ctx, page } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS);
      try {
        const dlNoaA = await fetchDownload(ctx, TRN_A_ID, docNoaA.id);
        const dlQuoteB = await fetchDownload(ctx, TRN_B_ID, docQuoteB.id);
        const dlWorkersA = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        const dlBankA = await fetchDownload(ctx, TRN_A_ID, docBankA.id);
        record(
          13,
          'OBS-PERM-04',
          'director_commercial_download_and_payroll_wall',
          dlNoaA.status === 200 && dlNoaA.sha === docNoaA.sha256Hash &&
            dlQuoteB.status === 200 && dlQuoteB.sha === docQuoteB.sha256Hash &&
            dlWorkersA.status === 403 && dlBankA.status === 403,
          `noaA=${dlNoaA.status}(shaOk=${dlNoaA.sha === docNoaA.sha256Hash}) quoteB=${dlQuoteB.status}(shaOk=${dlQuoteB.sha === docQuoteB.sha256Hash}) workersA=${dlWorkersA.status} bankA=${dlBankA.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #14: FINANCE_OFFICER financial/payroll downloads 200 + cross-project TRN-B denied
    {
      const { ctx } = await uiLogin(browser, 'fin.a@training.onesystemserp.local', UPASS);
      try {
        const dlInvA = await fetchDownload(ctx, TRN_A_ID, docInvA.id);
        const dlPayRefA = await fetchDownload(ctx, TRN_A_ID, docPayRefA.id);
        const dlInvB = await fetchDownload(ctx, TRN_B_ID, docInvB.id);
        record(
          14,
          'OBS-PERM-04',
          'finance_download_and_cross_project_denial',
          dlInvA.status === 200 && dlInvA.sha === docInvA.sha256Hash &&
            dlPayRefA.status === 200 && dlPayRefA.sha === docPayRefA.sha256Hash &&
            [403, 404].includes(dlInvB.status),
          `invA=${dlInvA.status}(shaOk=${dlInvA.sha === docInvA.sha256Hash}) payRefA=${dlPayRefA.status}(shaOk=${dlPayRefA.sha === docPayRefA.sha256Hash}) crossInvB=${dlInvB.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #15: PURCHASING_OFFICER procurement downloads 200 + financial/payroll denied 403
    {
      const { ctx, page } = await uiLogin(browser, 'pur.a@training.onesystemserp.local', UPASS);
      try {
        const dlQuoteA = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        const dlPoReqA = await fetchDownload(ctx, TRN_A_ID, docPoReqA.id);
        const dlInvA = await fetchDownload(ctx, TRN_A_ID, docInvA.id);
        const dlPcA = await fetchDownload(ctx, TRN_A_ID, docPcA.id);
        const dlWorkersA = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        record(
          15,
          'OBS-PERM-04',
          'purchasing_procurement_download_and_financial_wall',
          dlQuoteA.status === 200 && dlQuoteA.sha === docQuoteA.sha256Hash &&
            dlPoReqA.status === 200 && dlPoReqA.sha === docPoReqA.sha256Hash &&
            dlInvA.status === 403 && dlPcA.status === 403 && dlWorkersA.status === 403,
          `quoteA=${dlQuoteA.status} poReqA=${dlPoReqA.status} invA=${dlInvA.status} pcA=${dlPcA.status} workersA=${dlWorkersA.status}`
        );

        // Check #21: Immediate revocation enforcement on active Purchasing Officer session!
        const [purUser] = await q(`SELECT id FROM public."User" WHERE email = 'pur.a@training.onesystemserp.local'`);
        await q(
          `UPDATE public."ProjectUserAssignment" SET "assignmentStatus" = 'REVOKED' WHERE "userId" = $1 AND "projectId" = $2`,
          [purUser.id, TRN_A_ID]
        );
        let dlRevoked;
        let dlRestored;
        try {
          dlRevoked = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        } finally {
          await q(
            `UPDATE public."ProjectUserAssignment" SET "assignmentStatus" = 'ACTIVE' WHERE "userId" = $1 AND "projectId" = $2`,
            [purUser.id, TRN_A_ID]
          );
          dlRestored = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        }
        record(
          21,
          'OBS-PERM-04',
          'immediate_assignment_revocation_enforcement',
          [403, 404].includes(dlRevoked.status) && dlRestored.status === 200,
          `whileRevoked=${dlRevoked.status} afterRestore=${dlRestored.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #16: WAREHOUSEMAN delivery/POD downloads 200 + financial/quote/payroll denied 403
    {
      const { ctx } = await uiLogin(browser, 'site.a@training.onesystemserp.local', UPASS);
      try {
        const dlDrA = await fetchDownload(ctx, TRN_A_ID, docDrA.id);
        const dlPodA = await fetchDownload(ctx, TRN_A_ID, docPodA.id);
        const dlInvA = await fetchDownload(ctx, TRN_A_ID, docInvA.id);
        const dlQuoteA = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        const dlWorkersA = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        record(
          16,
          'OBS-PERM-04',
          'warehouseman_delivery_download_and_commercial_wall',
          dlDrA.status === 200 && dlDrA.sha === docDrA.sha256Hash &&
            dlPodA.status === 200 && dlPodA.sha === docPodA.sha256Hash &&
            dlInvA.status === 403 && dlQuoteA.status === 403 && dlWorkersA.status === 403,
          `drA=${dlDrA.status} podA=${dlPodA.status} invA=${dlInvA.status} quoteA=${dlQuoteA.status} workersA=${dlWorkersA.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #17: PROJECT_ENGINEER technical downloads 200 + financial/quote/payroll denied 403
    {
      const { ctx } = await uiLogin(browser, 'eng.a@training.onesystemserp.local', UPASS);
      try {
        const dlSpecA = await fetchDownload(ctx, TRN_A_ID, docSpecA.id);
        const dlInvA = await fetchDownload(ctx, TRN_A_ID, docInvA.id);
        const dlQuoteA = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        const dlWorkersA = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        record(
          17,
          'OBS-PERM-04',
          'engineer_technical_download_and_confidential_wall',
          dlSpecA.status === 200 && dlSpecA.sha === docSpecA.sha256Hash &&
            dlInvA.status === 403 && dlQuoteA.status === 403 && dlWorkersA.status === 403,
          `specA=${dlSpecA.status} invA=${dlInvA.status} quoteA=${dlQuoteA.status} workersA=${dlWorkersA.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #18: PAYROLL_OFFICER payroll downloads 200 + vendor quote & cross-project payroll denied
    {
      const { ctx } = await uiLogin(browser, 'pay.a@training.onesystemserp.local', UPASS);
      try {
        const dlWorkersA = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        const dlQuoteA = await fetchDownload(ctx, TRN_A_ID, docQuoteA.id);
        const dlWorkersB = await fetchDownload(ctx, TRN_B_ID, docWorkersB.id);
        record(
          18,
          'OBS-PERM-04',
          'payroll_officer_scoped_download_and_isolation',
          dlWorkersA.status === 200 && dlWorkersA.sha === docWorkersA.sha256Hash &&
            dlQuoteA.status === 403 && [403, 404].includes(dlWorkersB.status),
          `workersA=${dlWorkersA.status} quoteA=${dlQuoteA.status} crossWorkersB=${dlWorkersB.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #19: GUEST_USER sees ONLY explicitly shared non-confidential doc (View Only) & download denied 403
    {
      const { ctx, page } = await uiLogin(browser, 'guest.a@training.onesystemserp.local', UPASS);
      try {
        await selectProject(page, TRN_A_ID);
        await page.goto(`${BASE_URL}/documents`, { waitUntil: 'networkidle', timeout: 60000 });
        const body = await page.locator('body').innerText();
        const seesShared = body.includes('TRN-A_Project_Specifications.pdf');
        const hidesConfidential = !body.includes('TRN-A_Workers.csv') && !body.includes('TRN-A_Supplier_Invoice_SI-A001.pdf') && !body.includes('TRN-A_Quote_1_NorthBuild.pdf');
        const hasDownloadLink = (await page.locator('table a:has-text("Download")').count()) > 0;
        const hasViewOnly = body.includes('View Only');
        const dlShared = await fetchDownload(ctx, TRN_A_ID, docSpecA.id);
        const dlConf = await fetchDownload(ctx, TRN_A_ID, docWorkersA.id);
        await page.screenshot({ path: path.join(SHOT_DIR, '34_role_scoped_documents_obs_perm_04.png'), fullPage: true });
        screenshots.push('34_role_scoped_documents_obs_perm_04.png');
        record(
          19,
          'OBS-PERM-04',
          'guest_explicit_share_view_only_and_download_denied',
          seesShared && hidesConfidential && !hasDownloadLink && hasViewOnly && dlShared.status === 403 && dlConf.status === 403,
          `seesShared=${seesShared} hidesConfidential=${hidesConfidential} uiDlLink=${hasDownloadLink} viewOnly=${hasViewOnly} dlShared=${dlShared.status} dlConf=${dlConf.status}`
        );
      } finally { await ctx.close(); }
    }

    // Check #20: Durable AuditLog recorded DOCUMENT_DOWNLOADED and DOCUMENT_DOWNLOAD_DENIED
    const docAudits = await q(
      `SELECT "actionType", count(*)::int AS c FROM public."AuditLog" WHERE "moduleName" = 'DOCUMENTS' AND "actionType" IN ('DOCUMENT_DOWNLOADED', 'DOCUMENT_DOWNLOAD_DENIED') GROUP BY "actionType"`
    );
    const dlCount = docAudits.find((a) => a.actionType === 'DOCUMENT_DOWNLOADED')?.c || 0;
    const denyCount = docAudits.find((a) => a.actionType === 'DOCUMENT_DOWNLOAD_DENIED')?.c || 0;
    record(
      20,
      'OBS-PERM-04',
      'document_download_audit_trail_recorded',
      dlCount >= 5 && denyCount >= 5,
      `DOCUMENT_DOWNLOADED=${dlCount} DOCUMENT_DOWNLOAD_DENIED=${denyCount}`
    );
  }

  // =========================================================================
  // PART F: Section 62.2 Direct Transaction-Level Document Traceability (Check #22)
  // =========================================================================
  {
    const [mrA] = await q(`SELECT id FROM public."MaterialRequest" WHERE "projectId" = $1 ORDER BY "createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [canvA] = await q(`SELECT id FROM public."CanvassForm" WHERE "projectId" = $1 ORDER BY "createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [poA] = await q(`SELECT po.id FROM public."PurchaseOrder" po JOIN public."MaterialRequest" mr ON mr.id = po."mrId" WHERE mr."projectId" = $1 ORDER BY po."createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [delA] = await q(`SELECT d.id FROM public."Delivery" d JOIN public."PurchaseOrder" po ON po.id = d."poId" JOIN public."MaterialRequest" mr ON mr.id = po."mrId" WHERE mr."projectId" = $1 ORDER BY d."createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [payA] = await q(`SELECT id FROM public."PayrollPeriod" WHERE "projectId" = $1 ORDER BY "createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [pcA] = await q(`SELECT id FROM public."PettyCashAccount" WHERE "projectId" = $1 ORDER BY "createdAt" ASC LIMIT 1`, [TRN_A_ID]);
    const [billA] = await q(`SELECT id FROM public."Billing" WHERE "projectId" = $1 ORDER BY "createdAt" ASC LIMIT 1`, [TRN_A_ID]);

    const txTargets = [
      { label: 'Project Overview', path: `/projects/${TRN_A_ID}`, role: 'director' },
      { label: 'Material Request', path: `/material-requests/${mrA.id}`, role: 'director' },
      { label: 'Canvassing', path: `/procurement/canvassing/${canvA.id}`, role: 'director' },
      { label: 'Purchase Order', path: `/procurement/purchase-orders/${poA.id}`, role: 'director' },
      { label: 'Delivery Receipt', path: `/deliveries/${delA.id}`, role: 'director' },
      { label: 'Supplier Payable', path: `/supplier-payables/${apA002.id}`, role: 'director' },
      { label: 'Petty Cash', path: `/petty-cash/${pcA.id}`, role: 'director' },
      { label: 'Progress Billing Collection', path: `/collections/${billA.id}/receive`, role: 'director' },
      { label: 'Scheduling Hub', path: `/projects/${TRN_A_ID}/scheduling`, role: 'director' },
      { label: 'Project Subcontracting Tab', path: `/projects/${TRN_A_ID}?tab=subcontracting`, role: 'director' },
      { label: 'Project Accomplishment Tab', path: `/projects/${TRN_A_ID}?tab=accomplishment`, role: 'director' },
      { label: 'Project Variation Orders Tab', path: `/projects/${TRN_A_ID}?tab=variation-orders`, role: 'director' },
      { label: 'Equipment Hub', path: `/equipment/dashboard`, role: 'director' },
      { label: 'Payroll Period (Confidential)', path: `/payroll/${payA.id}`, role: 'payroll' },
    ];

    const { ctx: dirCtx, page: dirPage } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS);
    const { ctx: payCtx, page: payPage } = await uiLogin(browser, 'pay.a@training.onesystemserp.local', UPASS);
    const { ctx: mobCtx, page: mobPage } = await uiLogin(browser, 'director@training.onesystemserp.local', UPASS, { width: 390, height: 844 });
    try {
      await selectProject(dirPage, TRN_A_ID);
      await selectProject(payPage, TRN_A_ID);
      await selectProject(mobPage, TRN_A_ID);

      const results = [];
      let directDownloadsVerified = 0;
      for (const t of txTargets) {
        const activePage = t.role === 'payroll' ? payPage : dirPage;
        const activeCtx = t.role === 'payroll' ? payCtx : dirCtx;
        await activePage.goto(`${BASE_URL}${t.path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await activePage.waitForSelector('[data-testid="linked-transaction-documents"]', { timeout: 25000 }).catch(() => {});
        const panel = activePage.locator('[data-testid="linked-transaction-documents"]');
        const panelPresent = (await panel.count()) > 0;
        const dlLinks = panel.locator('a[data-testid^="tx-doc-download-"]');
        const linkCount = panelPresent ? await dlLinks.count() : 0;
        let dlStatus = null;
        if (linkCount > 0) {
          const href = await dlLinks.first().getAttribute('href');
          if (href) {
            const r = await activeCtx.request.get(`${BASE_URL}${href}`, { maxRedirects: 0 });
            dlStatus = r.status();
            if (dlStatus === 200) directDownloadsVerified++;
          }
        }
        if (t.label === 'Purchase Order') {
          await activePage.screenshot({ path: path.join(SHOT_DIR, '33_tx_linked_documents_direct_download.png'), fullPage: true });
          screenshots.push('33_tx_linked_documents_direct_download.png');
        }
        results.push({ label: t.label, path: t.path, panelPresent, linkCount, dlStatus });
      }

      // Mobile 390x844 viewport fit & direct download verification on PO transaction document panel
      await mobPage.goto(`${BASE_URL}/procurement/purchase-orders/${poA.id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await mobPage.waitForSelector('[data-testid="linked-transaction-documents"]', { timeout: 25000 }).catch(() => {});
      const mobOverflow = await mobPage.evaluate(() => {
        const el = document.querySelector('[data-testid="linked-transaction-documents"]');
        if (!el) return 999;
        const rect = el.getBoundingClientRect();
        return Math.max(Math.ceil(rect.right - window.innerWidth), 0);
      });
      const allPanelsOk = results.every((r) => r.panelPresent && r.linkCount > 0 && r.dlStatus === 200);
      record(
        22,
        'SEC62.2-TX-DOCS',
        'direct_transaction_level_documents_desktop_and_mobile',
        allPanelsOk && mobOverflow <= 4,
        `pagesVerified=${results.filter((r) => r.dlStatus === 200).length}/${results.length} mobileOverflowPx=${mobOverflow}`
      );
      checks.at(-1).txResults = results;
    } finally {
      await dirCtx.close();
      await payCtx.close();
      await mobCtx.close();
    }
  }
} finally {
  await browser.close();
  await db.end();
}

const passed = checks.filter((c) => c.status === 'PASS').length;
const failed = checks.filter((c) => c.status === 'FAIL').length;
const receipt = {
  executedAt: new Date().toISOString(),
  environment: 'LOCAL_ISOLATED_TRAINING (oserp_training_v11_reference)',
  totalChecks: checks.length,
  passed,
  failed,
  verdict: failed === 0 ? 'PASS' : 'FAIL',
  screenshots,
  checks,
};
fs.writeFileSync(OUT_PATH, JSON.stringify(receipt, null, 2));
console.log(`\n=== SECTION 62 PERMISSION & TX-DOC SUMMARY: ${passed}/${checks.length} PASS (${failed} FAIL) ===`);
if (failed > 0) process.exit(1);
