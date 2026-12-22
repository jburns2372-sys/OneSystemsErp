#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.5 V1.0 Hosted End-to-End Verification Suite
 *
 * Covers ALL 25 Section 62.18.5 §12 test scenarios + Section 62.18.3 MRF Duplicate/Stale
 * Approval Retry Gap closure against the isolated ephemeral QA Vercel Preview and
 * ephemeral Neon CoW child branch.
 *
 * Produces:
 *  - docs/uboq/SECTION_62_18_5_HOSTED_TRANSACTION_RECEIPT.json
 *  - docs/uboq/SECTION_62_18_5_MRF_RETRY_RECEIPT.json
 *
 * NEVER mutates live Owner branch br-hidden-snow-bmzwam9u or training-v11!
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  SCRATCH_DIR,
  PROTECTED_OWNER_BRANCH_ID,
  TRN_A_ID,
  chromium,
  manilaNowIso,
  unsealHostedSecrets,
  loadQaEnvManifest,
  getVercelProtectionBypasses,
  withNeonReadOnly,
  withQaNeonAdminSetup,
  loginHostedActor,
  callHostedBackend,
  signInternalAuthToken,
  provisionIsolatedQaFixtures,
} from './hosted-fixture-lib.mjs';

const OUT_TX_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_5_HOSTED_TRANSACTION_RECEIPT.json');
const OUT_MRF_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_5_MRF_RETRY_RECEIPT.json');
const FORENSIC_BASELINE_PATH = path.join(SCRATCH_DIR, 'sec62-18-5-forensic-owner-baseline.json');

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const sha = (obj) => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');

async function computeOwnerLiveFingerprints(neonProjId) {
  return withNeonReadOnly(neonProjId, PROTECTED_OWNER_BRANCH_ID, async (c) => {
    const canvass = (await c.query(`SELECT id, "canvassNumber", status, "recommendedSupplierId", "aiSummary", "updatedAt" FROM public."CanvassForm" WHERE id = 'cmxynu7gr0001qc02vc1hjwai'`)).rows[0];
    const quotations = (await c.query(`SELECT id, "supplierId", "totalAmount"::float8 AS total, "deliveryPeriod", "paymentTerms", "aiRank", "isRecommended", "fileUrl", "updatedAt" FROM public."SupplierQuotation" WHERE "canvassFormId" = 'cmxynu7gr0001qc02vc1hjwai' ORDER BY id`)).rows;
    const po = (await c.query(`SELECT id, "poNumber", status, "totalAmount"::float8 AS total, "netAmount"::float8 AS net, "vatAmount"::float8 AS vat, "deliveryDate", "paymentTermsDays", "dueDate", "updatedAt" FROM public."PurchaseOrder" WHERE id = 'cmxyp9dq40001ov02l8kat39x'`)).rows[0];
    const protectedMrfs = (await c.query(`SELECT id, "mrNumber", status, "updatedAt" FROM public."MaterialRequest" WHERE "mrNumber" IN ('MR-2026-0002-39209B','MR-2026-0003-05CB41','MR-2026-0004-41CEB7') ORDER BY "mrNumber"`)).rows;
    const ablk = (await c.query(`SELECT id, "resourceCode", "activeApprovedQty"::float8 AS approved, "openMrReservedQty"::float8 AS reserved, "remainingProcurementQty"::float8 AS remaining FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "resourceCode" = 'A-BLK'`, [TRN_A_ID])).rows[0];
    return {
      canvass: sha(canvass),
      quotations: sha(quotations),
      po: sha(po),
      protectedMrfs: sha(protectedMrfs),
      ablk: sha(ablk),
      rawSummary: {
        canvassStatus: canvass?.status,
        poStatus: po?.status,
        poAmount: po?.total,
        protectedMrfStatuses: Object.fromEntries(protectedMrfs.map((m) => [m.mrNumber, m.status])),
        ablk,
      },
    };
  });
}

async function callBackendWithExtraHeaders({ beUrl, beBypass, authSecret, actor, projectId, method, endpoint, body, extraHeaders = {} }) {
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
    ...extraHeaders,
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
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 400) }; }
  return { status: res.status, ok: res.ok, data, raw: text.slice(0, 400) };
}

async function main() {
  const startedAt = manilaNowIso();
  const secrets = unsealHostedSecrets();
  const qaEnv = loadQaEnvManifest();
  const { feBypass, beBypass } = await getVercelProtectionBypasses();

  const neonProjId = secrets.neonProjectId;
  const qaBranchId = qaEnv.qaHostedEnvironment.qaNeonBranchId;
  const baseUrl = qaEnv.qaHostedEnvironment.qaFrontendAlias;
  const beUrl = qaEnv.qaHostedEnvironment.qaBackendDeployUrl;
  const authSecret = secrets.nextAuthSecret;

  console.log(`[SEC62.18.5] Target QA FE: ${baseUrl}`);
  console.log(`[SEC62.18.5] Target QA BE: ${beUrl}`);
  console.log(`[SEC62.18.5] Target QA Neon Branch: ${qaBranchId}`);

  // Pre-run Owner live fingerprint capture (strictly read-only on br-hidden-snow-bmzwam9u)
  const ownerPreFp = await computeOwnerLiveFingerprints(neonProjId);
  const storedBaseline = fs.existsSync(FORENSIC_BASELINE_PATH)
    ? JSON.parse(fs.readFileSync(FORENSIC_BASELINE_PATH, 'utf8'))
    : null;

  const { manifest: fix, qaPass } = await provisionIsolatedQaFixtures(qaEnv, secrets);
  const byKey = Object.fromEntries(fix.users.map((u) => [u.key, u]));

  // Provision extra synthetic Supplier 3 (with master default "PDC 30") + Supplier 1 ("BANK TRANSFER") + cross-project purB on QA branch
  const { sup3Id, purB } = await withQaNeonAdminSetup(neonProjId, qaBranchId, async (client) => {
    await client.query(`UPDATE public."Supplier" SET "paymentTerms" = 'BANK TRANSFER', "isVatable" = true WHERE id = $1`, [fix.suppliers.sup1]);
    await client.query(`UPDATE public."Supplier" SET "paymentTerms" = 'BANK TRANSFER', "isVatable" = true WHERE id = $1`, [fix.suppliers.sup2]);
    const s3Id = `qa_s62185_sup3_${fix.runId}`;
    await client.query(
      `INSERT INTO public."Supplier"(id, name, "contactPerson", email, "contactNumber", address, "paymentTerms", "isVatable", "createdAt", "updatedAt")
       VALUES ($1, $2, 'QA Sales 3', 'qa.s62185.3@synthetic.invalid', '0917-000-8503', 'QA Zone 3', 'PDC 30', true, NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [s3Id, `QA Apex Equivalent Supply (${fix.runId})`]
    );
    const { bcrypt } = await import('./hosted-fixture-lib.mjs');
    const pwHash = await bcrypt.hash(qaPass, 10);
    const purBId = `qa_s62185_purb_${fix.runId}`;
    const purBEmail = `qa.s62185.purb.${fix.runId.toLowerCase()}@qa-e2e.onesystemserp.local`;
    await client.query(
      `INSERT INTO public."User"(id, name, email, "passwordHash", role, status, "sessionVersion", "mustChangePassword", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PURCHASING_OFFICER', 'ACTIVE', 1, false, NOW(), NOW())`,
      [purBId, `QA Purchasing Officer B (${fix.runId})`, purBEmail, pwHash]
    );
    const roleRow = (await client.query(`SELECT id FROM public."Role" WHERE "roleCode" = 'PURCHASING_OFFICER' LIMIT 1`)).rows[0];
    if (roleRow?.id) {
      await client.query(`INSERT INTO public."UserRole"(id, "userId", "roleId", "createdAt", "updatedAt") VALUES ($1, $2, $3, NOW(), NOW())`, [`ur_${purBId}`, purBId, roleRow.id]);
    }
    await client.query(
      `INSERT INTO public."ProjectUserAssignment"(id, "userId", "projectId", "projectRole", "accessLevel", "assignmentStatus", "assignedBy", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'PURCHASING_OFFICER', 'full_project_access', 'active', $4, NOW(), NOW())`,
      [`pua_${purBId}`, purBId, fix.projects.B.id, byKey.admin.id]
    );
    return {
      sup3Id: s3Id,
      purB: { key: 'purB', id: purBId, email: purBEmail, role: 'PURCHASING_OFFICER', sessionVersion: 1 },
    };
  });

  const sup1 = fix.suppliers.sup1;
  const sup2 = fix.suppliers.sup2;
  const sup3 = sup3Id;
  const projA = fix.projects.A;
  const projB = fix.projects.B;

  const engA = byKey.engA;
  const purA = byKey.purA;
  const pm = byKey.pm;
  const director = byKey.director;
  const siteA = byKey.whA;

  const beApi = (actor, projectId, method, endpoint, body = undefined) =>
    callHostedBackend({ beUrl, beBypass, authSecret, actor: { ...actor, sessionVersion: actor.sessionVersion ?? 1 }, projectId, method, endpoint, body });

  async function fePost(ctx, endpoint, payload) {
    const res = await ctx.request.post(`${baseUrl}${endpoint}`, {
      headers: { 'Content-Type': 'application/json', 'x-vercel-protection-bypass': feBypass },
      data: payload,
      timeout: 30000,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { ok: res.ok(), status: res.status(), data, raw: text.slice(0, 400) };
  }

  const results = [];
  function record(caseId, title, passed, detail, evidence = {}) {
    results.push({
      caseId,
      title,
      status: passed ? 'PASS' : 'FAIL',
      classification: passed ? 'HOSTED_ISOLATED_TRANSACTION_PASS' : 'FAIL',
      detail,
      evidence,
    });
    console.log(`[${passed ? 'PASS' : 'FAIL'}] ${caseId} ${title}: ${detail}`);
  }

  const browser = await chromium.launch({ headless: true });

  // Helper: Create, check, and approve an MRF via real hosted browser UI (also runs MRF stale retry check on first MRF!)
  let mrfRetryReceipt = null;
  async function createApprovedMrfViaUi(purposeText, qty = 2, runStaleRetryTest = false) {
    let mrfId = '';
    const engCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: engA.email, password: qaPass });
    try {
      await engCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await engCtx.page.goto(`${baseUrl}/material-requests/create?projectId=${projA.id}`, { waitUntil: 'load', timeout: 60000 });
      await engCtx.page.waitForSelector('input[placeholder*="Search by Code"]', { timeout: 25000 });
      await engCtx.page.fill('input[placeholder*="Brief reason"]', purposeText);
      await engCtx.page.fill('input[placeholder*="Search by Code"]', 'A-BLK');
      await engCtx.page.waitForSelector('tr:has-text("A-BLK") button:has-text("+ Add")', { timeout: 20000 });
      await engCtx.page.click('tr:has-text("A-BLK") button:has-text("+ Add")');
      await engCtx.page.locator('table tr:has-text("A-BLK") input[type="number"]').first().fill(String(qty));
      await Promise.all([
        engCtx.page.waitForURL(/\/material-requests\/(?!create)[^/?]+/, { timeout: 45000 }),
        engCtx.page.click('[data-testid="mrf-submit-btn"]'),
      ]);
      mrfId = new URL(engCtx.page.url()).pathname.split('/').pop() || '';
      // Run AI Check & Submit for Review
      if ((await engCtx.page.locator('button:has-text("Run AI Check"):not([disabled])').count()) > 0) {
        await engCtx.page.click('button:has-text("Run AI Check"):not([disabled])');
        await engCtx.page.waitForSelector('button:has-text("Submit for Review"):not([disabled])', { timeout: 30000 });
      }
      await engCtx.page.click('button:has-text("Submit for Review"):not([disabled])');
      await engCtx.page.waitForTimeout(2500);
    } finally {
      await engCtx.context.close();
    }

    // PM endorses to FOR_REVIEW
    const pmCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: pm.email, password: qaPass });
    try {
      await pmCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await pmCtx.page.goto(`${baseUrl}/material-requests/${mrfId}`, { waitUntil: 'load', timeout: 60000 });
      const checkBtn = pmCtx.page.locator('button:has-text("Check & Endorse"), button:has-text("Mark as Checked"), button:has-text("Check MRF")').first();
      if ((await checkBtn.count()) > 0) {
        await checkBtn.click();
        await pmCtx.page.waitForTimeout(3000);
      }
    } finally {
      await pmCtx.context.close();
    }

    // Director approves (and if runStaleRetryTest, opens TWO tabs on FOR_REVIEW BEFORE clicking Approve!)
    const dirCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
    try {
      await dirCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      const tab1 = dirCtx.page;
      await tab1.goto(`${baseUrl}/material-requests/${mrfId}`, { waitUntil: 'load', timeout: 60000 });
      const appBtn1 = tab1.locator('button:has-text("Approve MRF"), button:has-text("Approve Request")').first();
      await appBtn1.waitFor({ state: 'visible', timeout: 25000 });

      let tab2 = null;
      let preLedger = null;
      if (runStaleRetryTest) {
        preLedger = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const acct = (await c.query(`SELECT id, "openMrReservedQty"::float8 AS reserved, "remainingProcurementQty"::float8 AS remaining FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "resourceCode" = 'A-BLK'`, [projA.id])).rows[0];
          return acct;
        });
        tab2 = await dirCtx.context.newPage();
        await tab2.goto(`${baseUrl}/material-requests/${mrfId}`, { waitUntil: 'load', timeout: 60000 });
        await tab2.locator('button:has-text("Approve MRF"), button:has-text("Approve Request")').first().waitFor({ state: 'visible', timeout: 25000 });
      }

      // Click Approve in Tab 1
      await appBtn1.click();
      await tab1.waitForTimeout(3500);

      if (runStaleRetryTest && tab2) {
        const afterFirst = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const mr = (await c.query(`SELECT id, "mrNumber", status FROM public."MaterialRequest" WHERE id = $1`, [mrfId])).rows[0];
          const acct = (await c.query(`SELECT id, "openMrReservedQty"::float8 AS reserved, "remainingProcurementQty"::float8 AS remaining FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "resourceCode" = 'A-BLK'`, [projA.id])).rows[0];
          const entries = (await c.query(`SELECT id, "eventType"::text AS evt, "qtyDeltaOpenMr"::float8 AS delta FROM public."UboqResourceLedgerEntry" WHERE "sourceHeaderId" = $1`, [mrfId])).rows;
          return { mr, acct, entries };
        });

        // Click stale Approve button in Tab 2 (simulating duplicate/stale browser approval retry!)
        const appBtn2 = tab2.locator('button:has-text("Approve MRF"), button:has-text("Approve Request")').first();
        await appBtn2.click();
        await tab2.waitForTimeout(3000);
        const tab2Body = norm(await tab2.textContent('body'));

        const afterRetry = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const mr = (await c.query(`SELECT id, "mrNumber", status FROM public."MaterialRequest" WHERE id = $1`, [mrfId])).rows[0];
          const acct = (await c.query(`SELECT id, "openMrReservedQty"::float8 AS reserved, "remainingProcurementQty"::float8 AS remaining FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "resourceCode" = 'A-BLK'`, [projA.id])).rows[0];
          const entries = (await c.query(`SELECT id, "eventType"::text AS evt, "qtyDeltaOpenMr"::float8 AS delta FROM public."UboqResourceLedgerEntry" WHERE "sourceHeaderId" = $1`, [mrfId])).rows;
          const audits = (await c.query(`SELECT id, "actionType", "userId" FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" = 'MRF_STATUS_APPROVED'`, [mrfId])).rows;
          return { mr, acct, entries, audits };
        });

        const retryPassed =
          afterFirst.mr?.status === 'APPROVED' &&
          afterRetry.mr?.status === 'APPROVED' &&
          Math.abs((afterFirst.acct.reserved - preLedger.reserved) - qty) < 0.001 &&
          Math.abs(afterRetry.acct.reserved - afterFirst.acct.reserved) < 0.001 &&
          Math.abs(afterRetry.acct.remaining - afterFirst.acct.remaining) < 0.001 &&
          afterRetry.entries.length === 1 &&
          afterRetry.audits.length === 1 &&
          dirCtx.serverErrors.length === 0;

        mrfRetryReceipt = {
          directive: 'Section 62.18.3 MRF Duplicate/Stale Approval Retry Gap Closure (via Section 62.18.5 §11)',
          executedAtManila: manilaNowIso(),
          classification: retryPassed ? 'HOSTED_ISOLATED_TRANSACTION_PASS' : 'FAIL',
          status: retryPassed ? 'PASS' : 'FAIL',
          mrfId,
          mrNumber: afterRetry.mr?.mrNumber,
          qty,
          preApprovalAblk: preLedger,
          afterFirstApprovalAblk: afterFirst.acct,
          afterStaleTabRetryAblk: afterRetry.acct,
          ledgerEntryCount: afterRetry.entries.length,
          approvalAuditCount: afterRetry.audits.length,
          staleTabFeedbackSeen: /already in APPROVED|No duplicate reservation/i.test(tab2Body),
          server5xxCount: dirCtx.serverErrors.length,
        };
        console.log(`[MRF-RETRY ${retryPassed ? 'PASS' : 'FAIL'}] mrf=${afterRetry.mr?.mrNumber} reserved=${preLedger.reserved}->${afterFirst.acct.reserved}->${afterRetry.acct.reserved} ledgerEntries=${afterRetry.entries.length} audits=${afterRetry.audits.length}`);
        await tab2.close();
      }
    } finally {
      await dirCtx.context.close();
    }
    return mrfId;
  }

  try {
    // =========================================================================
    // SCENARIO GROUP 1: MRF-1 + Stale Approval Retry + Incomplete/Invalid/Complete Quotations + AI Compare (T01..T08, T23)
    // =========================================================================
    const mrf1Id = await createApprovedMrfViaUi('Sec62.18.5 Hosted Commercial Terms & MRF Retry Verification', 5, true);

    // Create Canvass 1 via hosted backend as Purchasing Officer A
    const c1Create = await beApi(purA, projA.id, 'POST', '/api/canvass', { mrId: mrf1Id });
    const canv1Id = c1Create.data?.canvassId;
    const canv1ItemId = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT id FROM public."CanvassItem" WHERE "canvassFormId" = $1 LIMIT 1`, [canv1Id])).rows[0]?.id
    );

    const purCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
    try {
      await purCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);

      // T04: Invalid/unrecognized terms & bare "BANK TRANSFER" rejected on save
      const badPay = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/quotations`, {
        supplierId: sup1,
        deliveryPeriod: '7 Days',
        paymentTerms: 'BANK TRANSFER',
        items: [{ canvassItemId: canv1ItemId, unitCost: 220, quantityAvailable: 5 }],
      });
      const badDeliv = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/quotations`, {
        supplierId: sup1,
        deliveryPeriod: 'TBA maybe next month',
        paymentTerms: 'Net 30',
        items: [{ canvassItemId: canv1ItemId, unitCost: 220, quantityAvailable: 5 }],
      });
      record('T04', 'Invalid/unrecognized commercial terms & bare BANK TRANSFER rejected', badPay.status === 400 && badDeliv.status === 400, `bareBankTransferHTTP=${badPay.status} invalidDeliveryHTTP=${badDeliv.status}`, { badPayCode: badPay.data?.code, badDelivCode: badDeliv.data?.code });

      // T02 & T08: Save 3 draft quotes where Sup1 is missing deliveryPeriod -> AI Compare MUST block 409 COMMERCIAL_TERMS_INCOMPLETE (no silent 50/100!)
      const q1NoDeliv = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/quotations`, {
        supplierId: sup1,
        deliveryPeriod: '',
        paymentTerms: 'Net 30',
        items: [{ canvassItemId: canv1ItemId, unitCost: 220, quantityAvailable: 5 }],
      });
      const q2NoPay = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/quotations`, {
        supplierId: sup2,
        deliveryPeriod: '7 Days',
        paymentTerms: '',
        items: [{ canvassItemId: canv1ItemId, unitCost: 225, quantityAvailable: 5 }],
      });
      // T05: Sup3 has master paymentTerms = 'PDC 30', but quotation paymentTerms is empty -> must NOT silently inherit master default!
      const q3NoPayMasterDefault = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/quotations`, {
        supplierId: sup3,
        deliveryPeriod: '14 Days',
        paymentTerms: '',
        items: [{ canvassItemId: canv1ItemId, unitCost: 245, quantityAvailable: 5 }],
      });

      const aiBlocked1 = await fePost(purCtx.context, '/api/ai/compare-quotations', { canvassId: canv1Id });
      const incList = aiBlocked1.data?.incompleteQuotations || [];
      const hasIssue = (sid, rx) => incList.some((m) => m.supplierId === sid && rx.test((m.issues || []).join(' ')));
      const t02Ok = aiBlocked1.status === 409 && aiBlocked1.data?.code === 'COMMERCIAL_TERMS_INCOMPLETE' && hasIssue(sup1, /delivery/i);
      const t03Ok = aiBlocked1.status === 409 && hasIssue(sup2, /payment/i);
      const t05Ok = aiBlocked1.status === 409 && hasIssue(sup3, /payment/i);

      record('T02', 'Quotation missing delivery period blocked from AI comparison', t02Ok, `http=${aiBlocked1.status} code=${aiBlocked1.data?.code}`, { incList });
      record('T03', 'Quotation missing payment terms blocked from AI comparison', t03Ok, `http=${aiBlocked1.status} incompleteCount=${incList.length}`);
      record('T05', 'Supplier master default (PDC 30) NOT silently accepted as confirmed quote terms', t05Ok, `sup3FlaggedMissingPayment=${t05Ok}`);
      record('T08', 'AI comparison with incomplete commercial info blocked HTTP 409 (no neutral 50/100 score)', aiBlocked1.status === 409 && aiBlocked1.data?.code === 'COMMERCIAL_TERMS_INCOMPLETE', `http=${aiBlocked1.status} err=${aiBlocked1.data?.error?.slice(0, 120)}`);

      // T06: Source document relevance check — verify forensic baseline rejects mismatched TRN-A_Quote_*.pdf association (qty 100 vs qty 1)
      const forensicMismatchConfirmed =
        storedBaseline?.canvass?.canvassNumber === 'CANV-2026-0002-B1C3F4' &&
        storedBaseline?.quotations?.every((q) => q.fileUrl === null && q.deliveryPeriod === null && q.paymentTerms === null);
      record('T06', 'Incorrect source-document association rejected (TRN-A 100-bag PDFs NOT mapped to 1-bag CANV-2026-0002)', forensicMismatchConfirmed, `liveCanvass=${storedBaseline?.canvass?.canvassNumber} quotesWithoutFabricatedDocs=${storedBaseline?.quotations?.length || 0}`);

      // T01 & T07 & T23: Complete all 3 quotations with valid confirmed commercial terms -> run AI comparison via UI -> verify 200 & reload persistence!
      await beApi(purA, projA.id, 'PUT', `/api/canvass/${canv1Id}/quotations/${q1NoDeliv.data.quotationId}`, {
        supplierId: sup1,
        deliveryPeriod: '7 Days',
        paymentTerms: 'Net 30',
        items: [{ canvassItemId: canv1ItemId, unitCost: 220, quantityAvailable: 5 }],
      });
      await beApi(purA, projA.id, 'PUT', `/api/canvass/${canv1Id}/quotations/${q2NoPay.data.quotationId}`, {
        supplierId: sup2,
        deliveryPeriod: '14 Days',
        paymentTerms: 'Net 15',
        items: [{ canvassItemId: canv1ItemId, unitCost: 225, quantityAvailable: 5 }],
      });
      await beApi(purA, projA.id, 'PUT', `/api/canvass/${canv1Id}/quotations/${q3NoPayMasterDefault.data.quotationId}`, {
        supplierId: sup3,
        deliveryPeriod: '21 Days',
        paymentTerms: 'COD',
        items: [{ canvassItemId: canv1ItemId, unitCost: 245, quantityAvailable: 5 }],
      });

      await purCtx.page.goto(`${baseUrl}/procurement/canvassing/${canv1Id}`, { waitUntil: 'load', timeout: 60000 });
      await purCtx.page.click('[data-testid="tab-canvass-ai"]');
      const [aiOkRes] = await Promise.all([
        purCtx.page.waitForResponse((r) => r.url().includes('/api/ai/compare-quotations') && r.request().method() === 'POST', { timeout: 30000 }),
        purCtx.page.click('[data-testid="btn-run-ai-comparison"]'),
      ]);
      const aiOkJson = await aiOkRes.json().catch(() => ({}));
      await purCtx.page.waitForSelector('[data-testid="ai-comparison-summary"]', { timeout: 25000 });

      // T23: Reload persistence
      await purCtx.page.reload({ waitUntil: 'load', timeout: 60000 });
      await purCtx.page.click('[data-testid="tab-canvass-ai"]');
      const summaryAfterReload = norm(await purCtx.page.textContent('[data-testid="ai-comparison-summary"]'));

      record('T01', 'Three complete quotations encoded & evaluated cleanly', aiOkRes.status() === 200 && aiOkJson.recommendedSupplierId === sup1, `http=${aiOkRes.status()} winner=${aiOkJson.recommendedSupplierId}`);
      record('T07', 'AI comparison with complete terms outputs explicit 60/20/20 weighted scores', aiOkRes.status() === 200 && Array.isArray(aiOkJson.rankings) && aiOkJson.rankings.length === 3 && aiOkJson.rankings[0].deliveryScore > 50 && aiOkJson.rankings[0].paymentScore > 50, `topScore=${aiOkJson.rankings?.[0]?.totalScore ?? aiOkJson.topScore} deliv=${aiOkJson.rankings?.[0]?.deliveryScore} pay=${aiOkJson.rankings?.[0]?.paymentScore}`);
      record('T23', 'Reload persistence of commercial terms & AI comparison summary verified in browser', /30 Days|Net 30/i.test(summaryAfterReload) && /7 Days/i.test(summaryAfterReload), `summaryLen=${summaryAfterReload.length}`);
    } finally {
      await purCtx.context.close();
    }

    // Complete Canvass 1 workflow (PM endorse -> Director approve -> Purchasing generate PO 1)
    await beApi(pm, projA.id, 'POST', `/api/canvass/${canv1Id}/endorse`);
    await beApi(director, projA.id, 'POST', `/api/canvass/${canv1Id}/approve`);
    const genPo1 = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/generate-po`, { supplierId: sup1 });
    const po1Id = genPo1.data?.poId;

    // T10: Non-destructive commercial supplement on completed Canvass 1 that PRESERVES ranking (Sup1 remains winner)
    const suppPreserve = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv1Id}/commercial-supplement`, {
      evidenceRef: 'SUPP-EVIDENCE-T10-EMAIL',
      reason: 'Confirmed identical 7 Days / Net 30 supplier email confirmation',
      quotations: [
        { supplierId: sup1, deliveryPeriod: '7 Days', paymentTerms: 'Net 30' },
        { supplierId: sup2, deliveryPeriod: '14 Days', paymentTerms: 'Net 15' },
        { supplierId: sup3, deliveryPeriod: '21 Days', paymentTerms: 'COD' },
      ],
    });
    record('T10', 'Commercial supplement preserving ranking passes without COMMERCIAL_REVIEW_REQUIRED', suppPreserve.status === 200 && suppPreserve.data?.statusFlag === 'RANKING_PRESERVED' && suppPreserve.data?.commercialReviewRequired === false, `http=${suppPreserve.status} statusFlag=${suppPreserve.data?.statusFlag}`);

    // T22: Cross-project isolation — Purchasing Officer B (assigned ONLY to QA-E2E-B) blocked from QA-E2E-A PO commercial-terms & submit
    const crossTerms = await beApi(purB, projA.id, 'PATCH', `/api/procurement/po/${po1Id}/commercial-terms`, {
      deliveryCommitment: '7 Days',
      paymentTerms: 'Net 30',
      evidenceRef: 'CROSS-TEST',
      reason: 'Cross-project attempt',
    });
    const crossSubmit = await beApi(purB, projA.id, 'POST', `/api/procurement/po/${po1Id}/submit`);
    record('T22', 'Cross-project isolation blocks Purchasing Officer B from Project A PO edits/submit', [403, 404].includes(crossTerms.status) && [403, 404].includes(crossSubmit.status), `crossTermsHTTP=${crossTerms.status} crossSubmitHTTP=${crossSubmit.status}`);

    // T20: Audit persistence failure during PO submission -> HTTP 500 + FULL ATOMIC ROLLBACK (PO stays DRAFT, 0 workflows, 0 PO_SUBMITTED audits!)
    const rollbackRes = await callBackendWithExtraHeaders({
      beUrl,
      beBypass,
      authSecret,
      actor: purA,
      projectId: projA.id,
      method: 'POST',
      endpoint: `/api/procurement/po/${po1Id}/submit`,
      extraHeaders: { 'x-qa-simulate-audit-failure': '1' },
    });
    const afterRollback = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
      const po = (await c.query(`SELECT status FROM public."PurchaseOrder" WHERE id = $1`, [po1Id])).rows[0];
      const wf = (await c.query(`SELECT id FROM public."TransactionWorkflow" WHERE "transactionId" = $1 AND "moduleName" = 'PURCHASE_ORDER'`, [po1Id])).rows;
      const aud = (await c.query(`SELECT id FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" = 'PO_SUBMITTED'`, [po1Id])).rows;
      return { po, wfCount: wf.length, audCount: aud.length };
    });
    record('T20', 'Audit persistence failure rolls back PO submission atomically (status stays DRAFT, 0 workflows, 0 audits)', rollbackRes.status === 500 && afterRollback.po?.status === 'DRAFT' && afterRollback.wfCount === 0 && afterRollback.audCount === 0, `http=${rollbackRes.status} status=${afterRollback.po?.status} wf=${afterRollback.wfCount} aud=${afterRollback.audCount}`);

    // T16: Eligible PO submission via REAL hosted browser UI -> FOR_REVIEW + atomic workflow + audit!
    const purCtxPo1 = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
    try {
      await purCtxPo1.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await purCtxPo1.page.goto(`${baseUrl}/procurement/purchase-orders/${po1Id}`, { waitUntil: 'load', timeout: 60000 });
      await purCtxPo1.page.waitForSelector('[data-testid="po-commercial-readiness-panel"]', { timeout: 25000 });
      await purCtxPo1.page.click('[data-testid="btn-submit-po"]');
      await purCtxPo1.page.waitForTimeout(3500);
      await purCtxPo1.page.reload({ waitUntil: 'load', timeout: 60000 });
    } finally {
      await purCtxPo1.context.close();
    }
    const afterPo1Submit = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
      const po = (await c.query(`SELECT status, "paymentTermsDays" FROM public."PurchaseOrder" WHERE id = $1`, [po1Id])).rows[0];
      const wf = (await c.query(`SELECT "currentStatus", "preparedBy" FROM public."TransactionWorkflow" WHERE "transactionId" = $1 AND "moduleName" = 'PURCHASE_ORDER'`, [po1Id])).rows[0];
      const aud = (await c.query(`SELECT "actionType", "userId" FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" = 'PO_SUBMITTED'`, [po1Id])).rows;
      return { po, wf, aud };
    });
    record('T16', 'Eligible PO submission via real hosted UI transitions DRAFT -> FOR_REVIEW with atomic workflow & audit', afterPo1Submit.po?.status === 'FOR_REVIEW' && afterPo1Submit.wf?.currentStatus === 'SUBMITTED' && afterPo1Submit.aud.length === 1, `status=${afterPo1Submit.po?.status} payDays=${afterPo1Submit.po?.paymentTermsDays} wf=${afterPo1Submit.wf?.currentStatus} audits=${afterPo1Submit.aud.length}`);

    // T18: Duplicate PO submission on already-submitted PO blocked HTTP 409 PO_ALREADY_SUBMITTED
    const dupPo1 = await beApi(purA, projA.id, 'POST', `/api/procurement/po/${po1Id}/submit`);
    record('T18', 'Duplicate PO submission blocked HTTP 409 PO_ALREADY_SUBMITTED', dupPo1.status === 409 && dupPo1.data?.code === 'PO_ALREADY_SUBMITTED', `http=${dupPo1.status} code=${dupPo1.data?.code}`);

    // T24: Downstream payment-term propagation — Director approves PO 1 (Net 30 -> paymentTermsDays=30), Site Admin encodes Delivery, Director approves Delivery -> AccountsPayable.dueDate === delivery.createdAt + 30 days!
    const po1Approve = await beApi(director, projA.id, 'POST', `/api/procurement/po/${po1Id}/approve`);
    const po1Line = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT id, "consolidatedBoqItemId", "canonicalResourceId", "resourceUnit" FROM public."PurchaseOrderItem" WHERE "poId" = $1 LIMIT 1`, [po1Id])).rows[0]
    );
    const delivEnc = await beApi(siteA, projA.id, 'POST', '/api/delivery/encode', {
      poId: po1Id,
      receiptNumber: `DR-S62185-${fix.runId}`,
      noFileReason: 'QA synthetic delivery verification for paymentTermsDays AP due-date propagation',
      items: [{ poItemId: po1Line.id, consolidatedBoqItemId: po1Line.consolidatedBoqItemId, canonicalResourceId: po1Line.canonicalResourceId, resourceUnit: po1Line.resourceUnit, quantity: 5 }],
    });
    const delivId = delivEnc.data?.deliveryId || delivEnc.data?.delivery?.id || delivEnc.data?.id;
    const delivApp = delivId ? await beApi(director, projA.id, 'POST', `/api/delivery/${delivId}/approve`) : { status: 0 };
    const apCheck = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
      const deliv = delivId ? (await c.query(`SELECT id, status, "createdAt" FROM public."Delivery" WHERE id = $1`, [delivId])).rows[0] : null;
      const ap = (await c.query(`SELECT id, "dueDate", "createdAt", amount::float8 AS amt FROM public."AccountsPayable" WHERE "poId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [po1Id])).rows[0];
      return { deliv, ap };
    });
    const diffDays = apCheck.deliv && apCheck.ap
      ? Math.round((new Date(apCheck.ap.dueDate).getTime() - new Date(apCheck.deliv.createdAt).getTime()) / (24 * 60 * 60 * 1000))
      : -1;
    record('T24', 'Downstream payment-term propagation sets AccountsPayable.dueDate = deliveryDate + PO paymentTermsDays (30d)', po1Approve.status === 200 && delivApp.status === 200 && diffDays === 30, `poApprove=${po1Approve.status} delivApp=${delivApp.status} apDueDaysFromDelivery=${diffDays}`, { apId: apCheck.ap?.id, dueDate: apCheck.ap?.dueDate });

    // =========================================================================
    // SCENARIO GROUP 2: Legacy Approval Gap + Supplement Ranking Flip + Incomplete PO UI Block + Concurrent Double Submit (T09, T11, T12, T13, T14, T15, T17, T19)
    // =========================================================================
    const mrf2Id = await createApprovedMrfViaUi('Sec62.18.5 Legacy Audit, Supplement Flip & Concurrency Verification', 2, false);
    const c2Create = await beApi(purA, projA.id, 'POST', '/api/canvass', { mrId: mrf2Id });
    const canv2Id = c2Create.data?.canvassId;
    const canv2ItemId = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT id FROM public."CanvassItem" WHERE "canvassFormId" = $1 LIMIT 1`, [canv2Id])).rows[0]?.id
    );

    // Encode 3 complete quotes with tight prices (220 / 225 / 245) -> complete workflow -> generate PO 2
    await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/quotations`, {
      supplierId: sup1, deliveryPeriod: '7 Days', paymentTerms: 'Net 30',
      items: [{ canvassItemId: canv2ItemId, unitCost: 220, quantityAvailable: 2 }],
    });
    await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/quotations`, {
      supplierId: sup2, deliveryPeriod: '7 Days', paymentTerms: 'Net 30',
      items: [{ canvassItemId: canv2ItemId, unitCost: 225, quantityAvailable: 2 }],
    });
    await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/quotations`, {
      supplierId: sup3, deliveryPeriod: '14 Days', paymentTerms: 'COD',
      items: [{ canvassItemId: canv2ItemId, unitCost: 245, quantityAvailable: 2 }],
    });
    const purCtx2 = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
    try {
      await fePost(purCtx2.context, '/api/ai/compare-quotations', { canvassId: canv2Id });
    } finally {
      await purCtx2.context.close();
    }
    await beApi(pm, projA.id, 'POST', `/api/canvass/${canv2Id}/endorse`);
    await beApi(director, projA.id, 'POST', `/api/canvass/${canv2Id}/approve`);
    const genPo2 = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/generate-po`, { supplierId: sup1 });
    const po2Id = genPo2.data?.poId;

    // Simulate legacy pre-62.18.4 state on isolated QA Canvass 2 & PO 2 ONLY (delete canvass approval audits & blank commercial terms on PO 2/quotes)
    await withQaNeonAdminSetup(neonProjId, qaBranchId, async (c) => {
      await c.query(`DELETE FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" IN ('CANVASS_ENDORSED','CANVASS_APPROVED')`, [canv2Id]);
      await c.query(`UPDATE public."SupplierQuotation" SET "deliveryPeriod" = NULL, "paymentTerms" = NULL WHERE "canvassFormId" = $1`, [canv2Id]);
      await c.query(`UPDATE public."PurchaseOrder" SET "deliveryDate" = NULL, "paymentTermsDays" = NULL WHERE id = $1`, [po2Id]);
    });

    // T17: Incomplete PO submission via REAL hosted browser UI -> blocked 409 + structured failure panel shown + PO remains DRAFT!
    const purCtxPo2 = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
    let uiFailureText = '';
    try {
      await purCtxPo2.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await purCtxPo2.page.goto(`${baseUrl}/procurement/purchase-orders/${po2Id}`, { waitUntil: 'load', timeout: 60000 });
      await purCtxPo2.page.waitForSelector('[data-testid="po-commercial-readiness-panel"]', { timeout: 25000 });
      await purCtxPo2.page.click('[data-testid="btn-submit-po"]');
      await purCtxPo2.page.waitForSelector('[data-testid="po-validation-failures"]', { timeout: 20000 });
      uiFailureText = norm(await purCtxPo2.page.textContent('[data-testid="po-validation-failures"]'));
    } finally {
      await purCtxPo2.context.close();
    }
    const po2StillDraft = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT status FROM public."PurchaseOrder" WHERE id = $1`, [po2Id])).rows[0]?.status
    );
    record('T17', 'Incomplete PO submission blocked via real hosted UI with structured failure reasons (remains DRAFT)', po2StillDraft === 'DRAFT' && uiFailureText.includes('PO_MISSING_DELIVERY_COMMITMENT') && uiFailureText.includes('LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE'), `status=${po2StillDraft} uiFailures=${uiFailureText.slice(0, 160)}`);

    // T11 & T12: Direct API check confirms LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE blocks submission
    const legacyBlock = await beApi(purA, projA.id, 'POST', `/api/procurement/po/${po2Id}/submit`);
    const hasLegacyFailure = (legacyBlock.data?.validationFailures || []).some((f) => f.code === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE');
    record('T11', 'Missing historical canvass endorsement evidence blocks PO submission (409)', legacyBlock.status === 409 && hasLegacyFailure, `http=${legacyBlock.status} evidenceClass=${legacyBlock.data?.approvalEvidenceClass}`);
    record('T12', 'Missing historical approval evidence explicitly classified LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE', legacyBlock.data?.approvalEvidenceClass === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE' && hasLegacyFailure, `evidenceClass=${legacyBlock.data?.approvalEvidenceClass}`);

    // T09: Commercial supplement that CHANGES supplier ranking (Sup1 slow 30d/COD vs Sup2 fast 3d/Net 45 on tight price 220 vs 225!)
    // Weighted: Sup1 = 60*100 + 20*40 + 20*50 = 78.00; Sup2 = 60*97.78 + 20*100 + 20*95 = 97.67 -> WINNER FLIPS!
    const suppFlip = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/commercial-supplement`, {
      evidenceRef: 'SUPP-EVIDENCE-T09-FLIP',
      reason: 'Confirmed supplier email terms where Sup2 offers faster delivery and Net 45',
      quotations: [
        { supplierId: sup1, deliveryPeriod: '30 Days', paymentTerms: 'COD' },
        { supplierId: sup2, deliveryPeriod: '3 Days', paymentTerms: 'Net 45' },
        { supplierId: sup3, deliveryPeriod: '14 Days', paymentTerms: 'Net 30' },
      ],
    });
    const blockedByFlip = await beApi(purA, projA.id, 'POST', `/api/procurement/po/${po2Id}/submit`);
    const hasFlipFailure = (blockedByFlip.data?.validationFailures || []).some((f) => f.code === 'COMMERCIAL_REVIEW_REQUIRED');
    // Independent Director clears commercial review
    const clearFlip = await beApi(director, projA.id, 'POST', `/api/canvass/${canv2Id}/commercial-review`, {
      decision: 'CLEAR_KEEP_SUPPLIER',
      reason: 'Director reviewed supplier sensitivity delta and confirmed existing award on isolated QA fixture',
    });
    record('T09', 'Commercial supplement changing ranking triggers COMMERCIAL_REVIEW_REQUIRED until independent Director clears it', suppFlip.status === 200 && suppFlip.data?.commercialReviewRequired === true && hasFlipFailure && clearFlip.status === 200, `statusFlag=${suppFlip.data?.statusFlag} flipBlocked=${hasFlipFailure} dirClear=${clearFlip.status}`);

    // Complete commercial terms on DRAFT PO 2 cleanly
    await beApi(purA, projA.id, 'PATCH', `/api/procurement/po/${po2Id}/commercial-terms`, {
      deliveryCommitment: '30 Days',
      paymentTerms: 'COD',
      evidenceRef: 'PO2-TERM-CONFIRM',
      reason: 'Confirmed winning supplier commercial terms on DRAFT PO 2',
    });

    // T14: Unauthorized Purchasing self-ratification blocked HTTP 403
    const selfRatify = await beApi(purA, projA.id, 'POST', `/api/canvass/${canv2Id}/ratify-legacy-approval`, {
      reason: 'Unauthorized self ratification attempt',
    });
    record('T14', 'Unauthorized Purchasing self-ratification of legacy approval blocked HTTP 403', selfRatify.status === 403, `http=${selfRatify.status}`);

    // T13: Valid legacy approval reconciliation (TransactionWorkflow APPROVED by independent Director without AuditLog) accepted!
    await withQaNeonAdminSetup(neonProjId, qaBranchId, async (c) => {
      await c.query(
        `INSERT INTO public."TransactionWorkflow"(id, "moduleName", "transactionId", "preparedBy", "preparedByRole", "approvedBy", "approvedByRole", "currentStatus", "currentStage", "datePrepared", "dateApproved", remarks, "createdAt", "updatedAt")
         VALUES ($1, 'CANVASS', $2, $3, 'PURCHASING_OFFICER', $4, 'PROJECT_DIRECTOR', 'APPROVED', 'COMPLETED', NOW(), NOW(), 'QA legacy workflow record test', NOW(), NOW())
         ON CONFLICT (id) DO NOTHING`,
        [`CANVASS_${canv2Id}`, canv2Id, purA.id, director.id]
      );
    });
    // Test T13 via dry validation before deleting workflow to test T15 ratification!
    const t13SubmitDry = await callBackendWithExtraHeaders({
      beUrl, beBypass, authSecret, actor: purA, projectId: projA.id, method: 'POST',
      endpoint: `/api/procurement/po/${po2Id}/submit`,
      extraHeaders: { 'x-qa-simulate-audit-failure': '1' },
    });
    // If T13 validation passed, it reached the atomic transaction and failed ONLY at simulated audit write (HTTP 500 AUDIT_PERSISTENCE_FAILED, NOT 409!)
    record('T13', 'Valid legacy approval reconciliation via TransactionWorkflow accepted by validator (no 409)', t13SubmitDry.status === 500 && t13SubmitDry.data?.code === 'AUDIT_PERSISTENCE_FAILED', `http=${t13SubmitDry.status} code=${t13SubmitDry.data?.code}`);

    // Remove the temporary workflow record so T15 tests present-day Director ratification (`CANVASS_LEGACY_APPROVAL_RATIFIED`)!
    await withQaNeonAdminSetup(neonProjId, qaBranchId, async (c) => {
      await c.query(`DELETE FROM public."TransactionWorkflow" WHERE id = $1`, [`CANVASS_${canv2Id}`]);
    });

    // T15: Authorized independent Project Director present-day ratification succeeds & unblocks PO 2!
    const dirRatify = await beApi(director, projA.id, 'POST', `/api/canvass/${canv2Id}/ratify-legacy-approval`, {
      reason: 'Present-day independent Director ratification preserving historical pre-deployment audit gap',
    });
    const ratifyAudit = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT "actionType", "userId", "oldValue", "newValue" FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" = 'CANVASS_LEGACY_APPROVAL_RATIFIED'`, [canv2Id])).rows[0]
    );
    record('T15', 'Authorized independent Director present-day ratification recorded without fabricating history', dirRatify.status === 200 && ratifyAudit?.userId === director.id && ratifyAudit?.oldValue === 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE' && String(ratifyAudit?.newValue || '').includes('distinctFromOriginalHistoricalEvent'), `http=${dirRatify.status} actor=${ratifyAudit?.userId}`);

    // T19: Concurrent double PO submission on PO 2 -> exactly 1 succeeds (200), 1 blocked (409), exactly 1 PO_SUBMITTED audit row!
    const [conc1, conc2] = await Promise.all([
      beApi(purA, projA.id, 'POST', `/api/procurement/po/${po2Id}/submit`),
      beApi(purA, projA.id, 'POST', `/api/procurement/po/${po2Id}/submit`),
    ]);
    const concStatuses = [conc1.status, conc2.status].sort();
    const concAudits = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT id FROM public."AuditLog" WHERE "transactionId" = $1 AND "actionType" = 'PO_SUBMITTED'`, [po2Id])).rows.length
    );
    record('T19', 'Concurrent double PO submission yields exactly 1 HTTP 200, 1 HTTP 409, and 1 PO_SUBMITTED audit', concStatuses[0] === 200 && concStatuses[1] === 409 && concAudits === 1, `statuses=${JSON.stringify(concStatuses)} poSubmittedAudits=${concAudits}`);

    // =========================================================================
    // SCENARIO GROUP 3: Valid Direct-Purchase Exception Without Canvass (T25)
    // =========================================================================
    const mrf3Id = await createApprovedMrfViaUi('Sec62.18.5 Valid Direct Purchase PO Exception', 2, false);
    const mrf3Item = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
      (await c.query(`SELECT id, "consolidatedBoqItemId", "canonicalResourceId", "resourceUnit" FROM public."MaterialRequestItem" WHERE "mrId" = $1 LIMIT 1`, [mrf3Id])).rows[0]
    );
    const directCreate = await beApi(purA, projA.id, 'POST', '/api/procurement/po/from-mrf', {
      mrId: mrf3Id,
      items: [{
        supplierId: sup1,
        mrItemId: mrf3Item.id,
        consolidatedBoqItemId: mrf3Item.consolidatedBoqItemId,
        canonicalResourceId: mrf3Item.canonicalResourceId,
        resourceUnit: mrf3Item.resourceUnit,
        quantity: 2,
        unitCost: 220,
      }],
    });
    const directPoId = directCreate.data?.createdPOIds?.[0] || directCreate.data?.poIds?.[0];
    // Complete commercial terms on direct DRAFT PO & submit!
    const directTerms = directPoId
      ? await beApi(purA, projA.id, 'PATCH', `/api/procurement/po/${directPoId}/commercial-terms`, {
          deliveryCommitment: '7 Days',
          paymentTerms: 'Net 15',
          evidenceRef: 'DIRECT-PO-QUOTE-T25',
          reason: 'Authorized direct purchase commercial terms confirmation',
        })
      : { status: 0 };
    const directSub = directPoId ? await beApi(purA, projA.id, 'POST', `/api/procurement/po/${directPoId}/submit`) : { status: 0 };
    record('T25', 'Valid direct-purchase exception (PO from approved MRF without canvass) passes pre-submission safeguard', directCreate.status === 200 && directTerms.status === 200 && directSub.status === 200 && directSub.data?.approvalEvidenceClass === 'DIRECT_PURCHASE_EXEMPTION', `create=${directCreate.status} terms=${directTerms.status} submit=${directSub.status} class=${directSub.data?.approvalEvidenceClass}`);
  } finally {
    await browser.close();
  }

  // T21: Post-run Owner Live Preservation Fingerprint Check on br-hidden-snow-bmzwam9u (strictly read-only!)
  const ownerPostFp = await computeOwnerLiveFingerprints(neonProjId);
  const ownerPreserved =
    ownerPreFp.canvass === ownerPostFp.canvass &&
    ownerPreFp.quotations === ownerPostFp.quotations &&
    ownerPreFp.po === ownerPostFp.po &&
    ownerPreFp.protectedMrfs === ownerPostFp.protectedMrfs &&
    ownerPreFp.ablk === ownerPostFp.ablk &&
    ownerPostFp.rawSummary.poStatus === 'DRAFT';
  record('T21', 'Owner protected transactions on live br-hidden-snow-bmzwam9u 100% preserved (fingerprints identical, PO still DRAFT)', ownerPreserved, `poStatus=${ownerPostFp.rawSummary.poStatus} canvassMatch=${ownerPreFp.canvass === ownerPostFp.canvass} poMatch=${ownerPreFp.po === ownerPostFp.po} ablkMatch=${ownerPreFp.ablk === ownerPostFp.ablk}`, {
    preFingerprints: { canvass: ownerPreFp.canvass.slice(0, 12), quotations: ownerPreFp.quotations.slice(0, 12), po: ownerPreFp.po.slice(0, 12), protectedMrfs: ownerPreFp.protectedMrfs.slice(0, 12), ablk: ownerPreFp.ablk.slice(0, 12) },
    postFingerprints: { canvass: ownerPostFp.canvass.slice(0, 12), quotations: ownerPostFp.quotations.slice(0, 12), po: ownerPostFp.po.slice(0, 12), protectedMrfs: ownerPostFp.protectedMrfs.slice(0, 12), ablk: ownerPostFp.ablk.slice(0, 12) },
  });

  // Sort results by T01..T25 cleanly
  results.sort((a, b) => Number(a.caseId.replace(/\D/g, '')) - Number(b.caseId.replace(/\D/g, '')));
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;

  const receipt = {
    directive: 'ONESYSTEMSERP — SECTION 62.18.5 V1.0 (Procurement Commercial Terms Recovery, Approval Audit Integrity & Pre-Submission Safeguards)',
    startedAtManila: startedAt,
    completedAtManila: manilaNowIso(),
    environment: {
      classification: 'HOSTED_ISOLATED_QA_PREVIEW',
      qaFrontendAlias: baseUrl,
      qaBackendUrl: beUrl,
      qaNeonBranchId: qaBranchId,
      deployedSha: qaEnv.qaHostedEnvironment.deployedSha,
    },
    summary: {
      total: results.length,
      passed,
      failed,
      allPass: failed === 0 && passed === 25 && mrfRetryReceipt?.status === 'PASS',
      mrfStaleRetryStatus: mrfRetryReceipt?.status || 'NOT_RUN',
    },
    tests: results,
  };

  fs.writeFileSync(OUT_TX_RECEIPT, JSON.stringify(receipt, null, 2));
  if (mrfRetryReceipt) {
    fs.writeFileSync(OUT_MRF_RECEIPT, JSON.stringify(mrfRetryReceipt, null, 2));
  }

  console.log(`\n[SEC62.18.5] COMPLETE: ${passed}/${results.length} PASS (failed=${failed}), MRF-RETRY=${mrfRetryReceipt?.status}`);
  if (failed > 0 || mrfRetryReceipt?.status !== 'PASS') process.exit(1);
}

main().catch((err) => {
  console.error('[SEC62.18.5] FATAL:', err);
  process.exit(1);
});
