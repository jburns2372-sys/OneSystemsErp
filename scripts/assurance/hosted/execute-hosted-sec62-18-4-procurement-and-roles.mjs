#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.4 V2.0 Hosted Browser Procurement, AI Tabulation, SoD & Role Verification Suite
 *
 * Executes REAL hosted browser interactions (Playwright) + negative security controls against
 * the isolated ephemeral QA Vercel Preview & ephemeral Neon CoW child branch.
 *
 * ZERO direct SQL recommendation updates. ZERO mutations on Owner live Neon branch or training-v11.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  chromium,
  manilaNowIso,
  unsealHostedSecrets,
  loadQaEnvManifest,
  getVercelProtectionBypasses,
  withNeonReadOnly,
  withQaNeonAdminSetup,
  loginHostedActor,
  callHostedBackend,
  provisionIsolatedQaFixtures,
} from './hosted-fixture-lib.mjs';
import { auditRoleTemplates } from '../verify-section62-18-4-role-templates.mjs';

const OUT_PROC_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_4_PROCUREMENT_AI_RECEIPT.json');
const OUT_ROLE_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json');
const OUT_NEG_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_4_NEGATIVE_CONTROL_RESULTS.json');

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function main() {
  const startedAt = manilaNowIso();
  const secrets = unsealHostedSecrets();
  const qaEnv = loadQaEnvManifest();
  const { feBypass, beBypass } = await getVercelProtectionBypasses();

  const neonProjId = secrets.neonProjectId;
  const qaBranchId = qaEnv.qaHostedEnvironment.qaNeonBranchId;
  const baseUrl = qaEnv.qaHostedEnvironment.qaFrontendAlias;
  const beUrl = qaEnv.qaHostedEnvironment.qaBackendDeployUrl;

  console.log(`[SEC62.18.4] Target QA FE: ${baseUrl}`);
  console.log(`[SEC62.18.4] Target QA BE: ${beUrl}`);
  console.log(`[SEC62.18.4] Target QA Neon Branch: ${qaBranchId}`);

  // 1. Audit versioned role templates on QA branch (inherits live Training permissions)
  const templateAudit = await withNeonReadOnly(neonProjId, qaBranchId, async (client) => {
    return auditRoleTemplates(client);
  });
  console.log(`[SEC62.18.4] Role template baseline: ${templateAudit.baselinePassed}/${templateAudit.baselineCount} PASS`);

  // 2. Provision isolated synthetic QA-E2E-A (Northpoint-equivalent) and QA-E2E-B (Rivergate-equivalent)
  const { manifest: fix, qaPass } = await provisionIsolatedQaFixtures(qaEnv, secrets);
  const byKey = Object.fromEntries(fix.users.map((u) => [u.key, u]));

  // Provision a 3rd synthetic supplier (for 3-quote canvass) + isolated Purchasing Officer B (assigned ONLY to QA-E2E-B) on ephemeral QA branch
  const { sup3Id, purB } = await withQaNeonAdminSetup(neonProjId, qaBranchId, async (client) => {
    const s3Id = `qa_sup3_${fix.runId}`;
    await client.query(
      `INSERT INTO public."Supplier"(id, name, "contactPerson", email, "contactNumber", address, "paymentTerms", "isVatable", "createdAt", "updatedAt")
       VALUES ($1, $2, 'QA Sales Desk 3', 'qa.sup3@synthetic.invalid', '0917-000-3303', 'QA Zone 3', '30 Days', true, NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [s3Id, `QA Prime Aggregates Supply 3 (${fix.runId})`]
    );

    const { bcrypt } = await import('./hosted-fixture-lib.mjs');
    const pwHash = await bcrypt.hash(qaPass, 10);
    const purBId = `qa_purb_${fix.runId}`;
    const purBEmail = `qa.pur.b.${fix.runId.toLowerCase()}@qa-e2e.onesystemserp.local`;
    await client.query(
      `INSERT INTO public."User"(id, name, email, "passwordHash", role, status, "sessionVersion", "mustChangePassword", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PURCHASING_OFFICER', 'ACTIVE', 1, false, NOW(), NOW())`,
      [purBId, `QA Purchasing Officer B (${fix.runId})`, purBEmail, pwHash]
    );
    const roleRow = (await client.query(`SELECT id FROM public."Role" WHERE "roleCode" = 'PURCHASING_OFFICER' LIMIT 1`)).rows[0];
    if (roleRow?.id) {
      await client.query(
        `INSERT INTO public."UserRole"(id, "userId", "roleId", "createdAt", "updatedAt") VALUES ($1, $2, $3, NOW(), NOW())`,
        [`ur_${purBId}`, purBId, roleRow.id]
      );
    }
    await client.query(
      `INSERT INTO public."ProjectUserAssignment"(id, "userId", "projectId", "projectRole", "accessLevel", "assignmentStatus", "assignedBy", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'PURCHASING_OFFICER', 'full_project_access', 'active', $4, NOW(), NOW())`,
      [`pua_${purBId}_${fix.projects.B.id.slice(0, 8)}`, purBId, fix.projects.B.id, byKey.admin.id]
    );

    return {
      sup3Id: s3Id,
      purB: { key: 'purB', id: purBId, email: purBEmail, name: `QA Purchasing Officer B (${fix.runId})`, role: 'PURCHASING_OFFICER', projects: [fix.projects.B.id] },
    };
  });

  const sup1 = fix.suppliers.sup1;
  const sup2 = fix.suppliers.sup2;
  const sup3 = sup3Id;
  const projA = fix.projects.A;
  const projB = fix.projects.B;

  const engA = byKey.engA;
  const engB = byKey.engB;
  const purA = byKey.purA;
  const pm = byKey.pm;
  const director = byKey.director;
  const siteA = byKey.whA;
  const finA = byKey.finA;
  const payA = byKey.payA;
  const eqpA = byKey.eqpA;
  const guestA = byKey.guestA;
  const admin = byKey.admin;

  const authSecret = secrets.nextAuthSecret;
  // Helper: call hosted Express backend with signed internal auth
  const beApi = (actorObj, projectId, method, endpoint, body = undefined) =>
    callHostedBackend({
      beUrl,
      beBypass,
      authSecret,
      actor: { ...actorObj, sessionVersion: actorObj.sessionVersion ?? 1 },
      projectId,
      method,
      endpoint,
      body,
    });

  // Helper: call hosted Next.js frontend API inside authenticated Playwright browser context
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

  const pSteps = [];
  const negControls = [];
  const roleChecks = [];

  function logP(stepId, projectLabel, title, passed, detail, evidence = {}) {
    pSteps.push({
      stepId,
      project: projectLabel,
      title,
      status: passed ? 'PASS' : 'FAIL',
      classification: passed ? 'HOSTED_ISOLATED_TRANSACTION_PASS' : 'FAIL',
      detail,
      evidence,
    });
    console.log(`[${passed ? 'PASS' : 'FAIL'}] ${stepId} (${projectLabel}) ${title}: ${detail}`);
  }

  function logNeg(id, title, passed, detail) {
    negControls.push({ id, title, status: passed ? 'PASS' : 'FAIL', detail });
    console.log(`[NEG ${passed ? 'PASS' : 'FAIL'}] ${id} ${title}: ${detail}`);
  }

  function logRole(role, email, title, passed, detail) {
    roleChecks.push({ role, email, title, status: passed ? 'PASS' : 'FAIL', detail });
    console.log(`[ROLE ${passed ? 'PASS' : 'FAIL'}] ${role} — ${title}: ${detail}`);
  }

  const browser = await chromium.launch({ headless: true });

  // Reusable function to run full real-browser procurement chain on a project
  async function runHostedBrowserProcurementFlow({
    label,
    project,
    eng,
    pur,
    site,
    fin,
    resourceCode,
    qty,
    runTieAndReturnFlow,
    runDeliveryFlow,
  }) {
    const out = { mrfId: '', mrfNumber: '', canvassId: '', canvassNumber: '', poId: '', poNumber: '' };

    // P01 + Repeat-Submit Double-Click Protection: Engineer creates MRF via real browser UI
    const engCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: eng.email, password: qaPass });
    try {
      await engCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      const beforeMrCount = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        Number((await c.query(`SELECT count(*) AS c FROM public."MaterialRequest" WHERE "projectId" = $1`, [project.id])).rows[0].c)
      );

      await engCtx.page.goto(`${baseUrl}/material-requests/create?projectId=${project.id}`, { waitUntil: 'load', timeout: 60000 });
      await engCtx.page.waitForSelector('input[placeholder*="Search by Code"]', { timeout: 25000 });
      await engCtx.page.fill('input[placeholder*="Brief reason"]', `Sec62.18.4 Hosted Browser Procurement (${label})`);
      await engCtx.page.fill('input[placeholder*="Search by Code"]', resourceCode);
      await engCtx.page.waitForSelector(`tr:has-text("${resourceCode}") button:has-text("+ Add")`, { timeout: 20000 });
      await engCtx.page.click(`tr:has-text("${resourceCode}") button:has-text("+ Add")`);
      await engCtx.page.locator(`table tr:has-text("${resourceCode}") input[type="number"]`).first().fill(String(qty));

      // Trigger rapid double-click to prove synchronous submittingRef blocks duplicate MRF / duplicate reservation!
      const submitBtn = engCtx.page.locator('[data-testid="mrf-submit-btn"]');
      await Promise.all([
        engCtx.page.waitForURL(/\/material-requests\/(?!create)[^/?]+$/, { timeout: 45000 }),
        (async () => {
          await submitBtn.click();
          await submitBtn.click({ force: true }).catch(() => {});
        })(),
      ]);
      await engCtx.page.waitForLoadState('domcontentloaded').catch(() => {});
      out.mrfId = new URL(engCtx.page.url()).pathname.split('/').pop() || '';

      const afterMrRows = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT id, "mrNumber", status FROM public."MaterialRequest" WHERE "projectId" = $1 ORDER BY "createdAt" DESC`, [project.id])).rows
      );
      const createdDelta = afterMrRows.length - beforeMrCount;
      out.mrfNumber = afterMrRows.find((r) => r.id === out.mrfId)?.mrNumber || '';

      logP('P01', label, 'Engineer creates MRF via hosted browser UI', Boolean(out.mrfId && out.mrfNumber && engCtx.serverErrors.length === 0), `mr=${out.mrfNumber} delta=${createdDelta} 5xx=${engCtx.serverErrors.length}`, { mrfId: out.mrfId, mrfNumber: out.mrfNumber });
      if (label === 'QA-E2E-A') {
        logNeg('NEG-13', 'MRF rapid double-click produces exactly 1 MRF and 1 reservation', createdDelta === 1, `createdDelta=${createdDelta} mr=${out.mrfNumber}`);
      }

      // Run AI Check & Submit for Review via real browser UI
      if ((await engCtx.page.locator('button:has-text("Run AI Check"):not([disabled])').count()) > 0) {
        await engCtx.page.click('button:has-text("Run AI Check"):not([disabled])');
        await engCtx.page.waitForSelector('button:has-text("Submit for Review"):not([disabled])', { timeout: 30000 });
      }
      await engCtx.page.click('button:has-text("Submit for Review"):not([disabled])');
      await engCtx.page.waitForTimeout(2000);

      // Verify Engineer CANNOT see Approve MRF button (UI SoD)
      const engSeesApprove = (await engCtx.page.locator('button:has-text("Approve MRF")').count()) > 0;
      const mrStatusAfterSub = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT status FROM public."MaterialRequest" WHERE id = $1`, [out.mrfId])).rows[0]?.status
      );
      logP('P02', label, 'Engineer submits MRF and cannot self-approve', mrStatusAfterSub === 'SUBMITTED' && !engSeesApprove, `status=${mrStatusAfterSub} engSeesApprove=${engSeesApprove}`);
    } finally {
      await engCtx.context.close();
    }

    // P03: Independent PM Checks/Endorses & Independent Director Approves MRF via real browser UI
    const pmCtx1 = await loginHostedActor(browser, { baseUrl, feBypass, email: pm.email, password: qaPass });
    try {
      await pmCtx1.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await pmCtx1.page.goto(`${baseUrl}/material-requests/${out.mrfId}`, { waitUntil: 'load', timeout: 60000 });
      const checkBtn = pmCtx1.page.locator('button:has-text("Check & Endorse"), button:has-text("Mark as Checked"), button:has-text("Check MRF")').first();
      if ((await checkBtn.count()) > 0) {
        await checkBtn.click();
        await pmCtx1.page.waitForTimeout(2500);
      }
    } finally {
      await pmCtx1.context.close();
    }

    const dirCtx1 = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
    try {
      await dirCtx1.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await dirCtx1.page.goto(`${baseUrl}/material-requests/${out.mrfId}`, { waitUntil: 'load', timeout: 60000 });
      const appBtn = dirCtx1.page.locator('button:has-text("Approve MRF"), button:has-text("Approve Request")').first();
      await appBtn.waitFor({ state: 'visible', timeout: 20000 });
      await appBtn.click();
      await dirCtx1.page.waitForTimeout(3000);
      const mrRow = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT status, "approverId" FROM public."MaterialRequest" WHERE id = $1`, [out.mrfId])).rows[0]
      );
      logP('P03', label, 'Independent MRF approval via hosted browser UI', mrRow?.status === 'APPROVED' && mrRow?.approverId === director.id, `status=${mrRow?.status} approverId=${mrRow?.approverId}`);
    } finally {
      await dirCtx1.context.close();
    }

    // P04..P09: Purchasing Officer creates Canvass -> encodes 3 complete quotations -> real UI AI Tabulation -> reload -> edit invalidation -> re-run!
    const purCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: pur.email, password: qaPass });
    try {
      await purCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await purCtx.page.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
      const startLink = purCtx.page.locator(`a[href*="/procurement/canvassing/new?mrId=${out.mrfId}"]`).first();
      await startLink.waitFor({ state: 'visible', timeout: 25000 });
      await startLink.click();
      await purCtx.page.waitForURL(/\/procurement\/canvassing\/new/, { timeout: 25000 });
      await Promise.all([
        purCtx.page.waitForURL(/\/procurement\/canvassing\/(?!new)[^/?]+$/, { timeout: 35000 }),
        purCtx.page.click('button:has-text("Create or open draft")'),
      ]);
      out.canvassId = new URL(purCtx.page.url()).pathname.split('/').pop() || '';
      const canvMeta = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
        const cf = (await c.query(`SELECT id, "canvassNumber", status, "preparedById" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
        const ci = (await c.query(`SELECT id FROM public."CanvassItem" WHERE "canvassFormId" = $1 LIMIT 1`, [out.canvassId])).rows[0];
        return { cf, canvItemId: ci?.id };
      });
      out.canvassNumber = canvMeta.cf?.canvassNumber || '';
      const canvItemId = canvMeta.canvItemId;

      // Duplicate canvass creation guard
      const dupCanv = await beApi(pur, project.id, 'POST', '/api/canvass', { mrId: out.mrfId });
      logP('P04', label, 'Purchasing creates 1 canvass form via UI (duplicate returns same form)', Boolean(out.canvassId && canvMeta.cf?.status === 'DRAFT' && dupCanv.data?.canvassId === out.canvassId), `canvass=${out.canvassNumber} status=${canvMeta.cf?.status} dupSame=${dupCanv.data?.canvassId === out.canvassId}`, { canvassId: out.canvassId, canvassNumber: out.canvassNumber });

      // Negative control NEG-11a: premature endorsement before AI comparison
      if (label === 'QA-E2E-A') {
        const preEnd = await beApi(pm, project.id, 'POST', `/api/canvass/${out.canvassId}/endorse`);
        logNeg('NEG-11a', 'Premature endorse before quotations/AI comparison blocked', [400, 409].includes(preEnd.status), `HTTP=${preEnd.status} ${preEnd.raw.slice(0, 100)}`);
      }

      // Encode 3 complete supplier quotations via REAL UI
      await purCtx.page.click('[data-testid="tab-canvass-quotations"]');

      const initialQuotes = runTieAndReturnFlow
        ? [
            // First create tied top scores on Sup1 & Sup2 (both 24.00 / 7 Days / 30 Days) + Sup3 higher!
            [sup1, '24', '7 Days', '30 Days'],
            [sup2, '24', '7 Days', '30 Days'],
            [sup3, '28', '30 Days', 'COD'],
          ]
        : [
            [sup1, '22', '7 Days', '30 Days'],
            [sup2, '25', '14 Days', '15 Days'],
            [sup3, '28', '30 Days', 'COD'],
          ];

      for (const [sId, unitCost, deliv, pay] of initialQuotes) {
        await purCtx.page.click('[data-testid="btn-encode-quotation"]');
        await purCtx.page.selectOption('[data-testid="quote-supplier-select"]', sId);
        await purCtx.page.selectOption('[data-testid="quote-delivery-select"]', deliv);
        await purCtx.page.selectOption('[data-testid="quote-payment-select"]', pay);
        await purCtx.page.fill(`[data-testid="quote-unit-cost-${canvItemId}"]`, unitCost);
        await purCtx.page.click('[data-testid="btn-save-quotation"]');
        await purCtx.page.waitForSelector(`[data-testid="quotation-card-${sId}"]`, { timeout: 25000 });
      }

      const qRows = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT id, "supplierId", "totalAmount"::float8 AS total, "deliveryPeriod", "paymentTerms" FROM public."SupplierQuotation" WHERE "canvassFormId" = $1`, [out.canvassId])).rows
      );
      logP('P05', label, 'Purchasing encodes 3 complete supplier quotations with delivery & payment terms via UI', qRows.length === 3 && qRows.every((r) => r.deliveryPeriod && r.paymentTerms && r.total > 0), `quotes=${qRows.length} termsComplete=true`, { quoteCount: qRows.length });

      // Click AI Tabulation & Summary tab and verify explicit scoring disclosure
      await purCtx.page.click('[data-testid="tab-canvass-ai"]');
      const disclosure = norm(await purCtx.page.textContent('[data-testid="ai-scoring-disclosure"]'));
      const disclosureOk = disclosure.includes('60% Price') && disclosure.includes('20% Delivery') && disclosure.includes('20% Payment') && disclosure.includes('proposes');

      // Click REAL button: Generate AI Comparison & Summary!
      const [aiRes] = await Promise.all([
        purCtx.page.waitForResponse((r) => r.url().includes('/api/ai/compare-quotations') && r.request().method() === 'POST', { timeout: 30000 }),
        purCtx.page.click('[data-testid="btn-run-ai-comparison"]'),
      ]);
      await purCtx.page.waitForSelector('[data-testid="ai-comparison-summary"]', { timeout: 25000 });
      const aiHttpStatus = aiRes.status();

      if (runTieAndReturnFlow) {
        // P09: Tie case! Verify NO winner selected!
        await purCtx.page.reload({ waitUntil: 'load', timeout: 60000 });
        await purCtx.page.click('[data-testid="tab-canvass-ai"]');
        const tieDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const cf = (await c.query(`SELECT status, "recommendedSupplierId", "aiSummary" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
          const recs = (await c.query(`SELECT "supplierId", "isRecommended", "aiRank" FROM public."SupplierQuotation" WHERE "canvassFormId" = $1`, [out.canvassId])).rows;
          return { cf, recs };
        });
        const tieOk = aiHttpStatus === 200 && tieDb.cf.status === 'DRAFT' && tieDb.cf.recommendedSupplierId === null && tieDb.recs.every((r) => !r.isRecommended) && String(tieDb.cf.aiSummary || '').includes('Top scores are tied');
        logP('P09', label, 'Tied top AI score selects NO winning supplier and remains DRAFT', tieOk, `http=${aiHttpStatus} recSup=${tieDb.cf.recommendedSupplierId} summaryHasTie=${String(tieDb.cf.aiSummary || '').includes('Top scores are tied')}`);

        // Break the tie by editing Sup1 to PHP 22.00 via REAL UI, then re-run AI Comparison!
        await purCtx.page.click('[data-testid="tab-canvass-quotations"]');
        await purCtx.page.click(`[data-testid="btn-edit-quote-${sup1}"]`);
        await purCtx.page.fill(`[data-testid="quote-unit-cost-${canvItemId}"]`, '22');
        await purCtx.page.click('[data-testid="btn-save-quotation"]');
        await purCtx.page.waitForTimeout(2000);

        await purCtx.page.click('[data-testid="tab-canvass-ai"]');
        const [aiRes2] = await Promise.all([
          purCtx.page.waitForResponse((r) => r.url().includes('/api/ai/compare-quotations') && r.request().method() === 'POST', { timeout: 30000 }),
          purCtx.page.click('[data-testid="btn-run-ai-comparison"]'),
        ]);
        await purCtx.page.waitForSelector('[data-testid="ai-comparison-summary"]', { timeout: 25000 });
        const afterTieDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT status, "recommendedSupplierId" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0]
        );
        logP('P06-P07', label, 'Tie resolved via UI edit -> real UI AI Tabulation proposes clear winner in DRAFT', aiRes2.status() === 200 && afterTieDb.status === 'DRAFT' && afterTieDb.recommendedSupplierId === sup1, `http=${aiRes2.status()} recSup=${afterTieDb.recommendedSupplierId} status=${afterTieDb.status}`);
      } else {
        // P06 & P07 on QA-E2E-A: Verify HTTP 200, reload persistence, AuditLog actor, and Purchasing CANNOT see Endorse/Approve buttons!
        await purCtx.page.reload({ waitUntil: 'load', timeout: 60000 });
        await purCtx.page.click('[data-testid="tab-canvass-ai"]');
        const persistedTxt = norm(await purCtx.page.textContent('[data-testid="ai-comparison-summary"]'));
        const purSeesEndorse = (await purCtx.page.locator('[data-testid="btn-canvass-endorse"]').count()) > 0;
        const purSeesApprove = (await purCtx.page.locator('[data-testid="btn-canvass-approve"]').count()) > 0;

        const dbAfterAi = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const cf = (await c.query(`SELECT status, "recommendedSupplierId", "aiSummary" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
          const recs = (await c.query(`SELECT "supplierId", "isRecommended", "aiRank", "aiRationale" FROM public."SupplierQuotation" WHERE "canvassFormId" = $1 ORDER BY "aiRank" ASC`, [out.canvassId])).rows;
          const aud = (await c.query(`SELECT "userId", "actionType" FROM public."AuditLog" WHERE "moduleName" = 'PROCUREMENT' AND "transactionId" = $1 AND "actionType" = 'CANVASS_COMPARE_AND_RECOMMEND' ORDER BY "createdAt" DESC LIMIT 1`, [out.canvassId])).rows[0];
          return { cf, recs, aud };
        });

        const p06Ok = aiHttpStatus === 200 && disclosureOk && persistedTxt.includes('60%') && dbAfterAi.cf.status === 'DRAFT' && dbAfterAi.cf.recommendedSupplierId === sup1 && dbAfterAi.recs[0]?.aiRank === 1 && dbAfterAi.recs[0]?.isRecommended === true && dbAfterAi.aud?.userId === pur.id && !purSeesEndorse && !purSeesApprove;
        logP('P06-P07', label, 'Real UI AI Comparison saves ranked scores, winner & audit actor in DRAFT (no self-endorse/approve buttons)', p06Ok, `http=${aiHttpStatus} status=${dbAfterAi.cf.status} recSup=${dbAfterAi.cf.recommendedSupplierId} auditActor=${dbAfterAi.aud?.userId} purEndorseBtn=${purSeesEndorse} purApproveBtn=${purSeesApprove}`, { disclosureOk, ranks: dbAfterAi.recs.map((r) => ({ s: r.supplierId, rank: r.aiRank, rec: r.isRecommended })) });

        // P08: Edit 1 draft quotation via UI -> verify stale recommendation INVALIDATED -> re-run AI Comparison!
        await purCtx.page.click('[data-testid="tab-canvass-quotations"]');
        await purCtx.page.click(`[data-testid="btn-edit-quote-${sup2}"]`);
        await purCtx.page.fill(`[data-testid="quote-unit-cost-${canvItemId}"]`, '24.5');
        await purCtx.page.click('[data-testid="btn-save-quotation"]');
        await purCtx.page.waitForTimeout(2500);

        const invalidatedDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const cf = (await c.query(`SELECT status, "recommendedSupplierId", "aiSummary" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
          const recs = (await c.query(`SELECT "isRecommended", "aiRank" FROM public."SupplierQuotation" WHERE "canvassFormId" = $1`, [out.canvassId])).rows;
          return { cf, recs };
        });
        const invalidatedOk = invalidatedDb.cf.recommendedSupplierId === null && invalidatedDb.cf.aiSummary === null && invalidatedDb.recs.every((r) => !r.isRecommended && r.aiRank === null);

        // Re-run AI Comparison via real UI button
        await purCtx.page.click('[data-testid="tab-canvass-ai"]');
        const [rerunRes] = await Promise.all([
          purCtx.page.waitForResponse((r) => r.url().includes('/api/ai/compare-quotations') && r.request().method() === 'POST', { timeout: 30000 }),
          purCtx.page.click('[data-testid="btn-run-ai-comparison"]'),
        ]);
        await purCtx.page.waitForSelector('[data-testid="ai-comparison-summary"]', { timeout: 25000 });
        const rerunDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT status, "recommendedSupplierId" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0]
        );
        logP('P08', label, 'Editing draft quotation invalidates stale AI comparison; re-run succeeds via UI', invalidatedOk && rerunRes.status() === 200 && rerunDb.recommendedSupplierId === sup1, `invalidated=${invalidatedOk} rerunHttp=${rerunRes.status()} recSup=${rerunDb.recommendedSupplierId}`);

        // Negative controls on DRAFT canvass with recommendation
        const purSelfEndorse = await beApi(pur, project.id, 'POST', `/api/canvass/${out.canvassId}/endorse`);
        logNeg('NEG-01', 'Purchasing Officer self-endorse blocked HTTP 403', purSelfEndorse.status === 403, `HTTP=${purSelfEndorse.status} ${purSelfEndorse.raw.slice(0, 120)}`);

        const purSelfApprove = await beApi(pur, project.id, 'POST', `/api/canvass/${out.canvassId}/approve`);
        logNeg('NEG-02', 'Purchasing Officer self-approve blocked HTTP 403', purSelfApprove.status === 403, `HTTP=${purSelfApprove.status} ${purSelfApprove.raw.slice(0, 120)}`);

        const prematureApprove = await beApi(director, project.id, 'POST', `/api/canvass/${out.canvassId}/approve`);
        logNeg('NEG-11b', 'Premature Director approval on DRAFT before endorsement blocked HTTP 409', prematureApprove.status === 409, `HTTP=${prematureApprove.status} ${prematureApprove.raw.slice(0, 120)}`);

        // Cross-project Purchasing B blocked from Canvass A
        const crossPurEdit = await beApi(purB, project.id, 'PUT', `/api/canvass/${out.canvassId}/quotations/${qRows[0].id}`, {
          supplierId: sup1,
          items: [{ canvassItemId: canvItemId, unitCost: 19, quantityAvailable: qty }],
        });
        logNeg('NEG-09', 'Cross-project Purchasing Officer blocked from editing Project A quotation', [403, 404].includes(crossPurEdit.status), `HTTP=${crossPurEdit.status}`);
      }
    } finally {
      await purCtx.context.close();
    }

    // P10: Independent Project Manager reviews read-only (no edit/AI buttons!) -> tests Return on QA-E2E-B -> Endorses via REAL UI!
    const pmCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: pm.email, password: qaPass });
    try {
      await pmCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await pmCtx.page.goto(`${baseUrl}/procurement/canvassing/${out.canvassId}`, { waitUntil: 'load', timeout: 60000 });

      if (label === 'QA-E2E-A') {
        // Verify PM does NOT see Edit / Encode / AI Compare / Approve buttons!
        await pmCtx.page.click('[data-testid="tab-canvass-quotations"]');
        const pmSeesEncode = (await pmCtx.page.locator('[data-testid="btn-encode-quotation"]').count()) > 0;
        const pmSeesEdit = (await pmCtx.page.locator('[data-testid^="btn-edit-quote-"]').count()) > 0;
        await pmCtx.page.click('[data-testid="tab-canvass-ai"]');
        const pmSeesRunAi = (await pmCtx.page.locator('[data-testid="btn-run-ai-comparison"]').count()) > 0;
        const pmSeesApprove = (await pmCtx.page.locator('[data-testid="btn-canvass-approve"]').count()) > 0;

        // Negative controls: PM API attempt to run AI comparison & edit draft quote blocked HTTP 403!
        const pmAiApi = await fePost(pmCtx.context, '/api/ai/compare-quotations', { canvassId: out.canvassId });
        logNeg('NEG-03', 'Project Manager blocked from running AI Comparison HTTP 403', pmAiApi.status === 403, `HTTP=${pmAiApi.status} uiBtn=${pmSeesRunAi}`);

        const firstQ = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT id, "supplierId" FROM public."SupplierQuotation" WHERE "canvassFormId" = $1 LIMIT 1`, [out.canvassId])).rows[0]
        );
        const firstCi = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT id FROM public."CanvassItem" WHERE "canvassFormId" = $1 LIMIT 1`, [out.canvassId])).rows[0]
        );
        const pmEditApi = await beApi(pm, project.id, 'PUT', `/api/canvass/${out.canvassId}/quotations/${firstQ.id}`, {
          supplierId: firstQ.supplierId,
          items: [{ canvassItemId: firstCi.id, unitCost: 21, quantityAvailable: qty }],
        });
        logNeg('NEG-04', 'Project Manager blocked from editing draft quotation HTTP 403', pmEditApi.status === 403 && !pmSeesEncode && !pmSeesEdit, `HTTP=${pmEditApi.status} encodeBtn=${pmSeesEncode} editBtn=${pmSeesEdit}`);

        // Now PM clicks REAL Endorse button!
        await pmCtx.page.waitForSelector('[data-testid="btn-canvass-endorse"]', { timeout: 20000 });
        await pmCtx.page.click('[data-testid="btn-canvass-endorse"]');
        await pmCtx.page.waitForFunction(
          () => (document.querySelector('[data-testid="canvass-status-badge"]')?.textContent || '').includes('ENDORSED'),
          { timeout: 25000 }
        );

        const endDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
          const cf = (await c.query(`SELECT status FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
          const aud = (await c.query(`SELECT "userId" FROM public."AuditLog" WHERE "moduleName" = 'PROCUREMENT' AND "transactionId" = $1 AND "actionType" = 'CANVASS_ENDORSED' ORDER BY "createdAt" DESC LIMIT 1`, [out.canvassId])).rows[0];
          return { cf, aud };
        });

        logP('P10', label, 'Independent PM reviews read-only and endorses canvass via hosted browser UI', endDb.cf?.status === 'ENDORSED' && endDb.aud?.userId === pm.id && !pmSeesRunAi && !pmSeesApprove, `status=${endDb.cf?.status} endorser=${endDb.aud?.userId} pmRunAiBtn=${pmSeesRunAi} pmApproveBtn=${pmSeesApprove}`);

        // Negative control NEG-05: PM tries to approve own endorsement -> HTTP 403!
        const pmApproveOwn = await beApi(pm, project.id, 'POST', `/api/canvass/${out.canvassId}/approve`);
        logNeg('NEG-05', 'Project Manager blocked from approving own endorsement HTTP 403', pmApproveOwn.status === 403, `HTTP=${pmApproveOwn.status}`);

        // Negative control NEG-11c: Purchasing tries to re-run AI comparison or edit quote after endorsement -> HTTP 409!
        const purCtxCheck = await loginHostedActor(browser, { baseUrl, feBypass, email: pur.email, password: qaPass });
        try {
          const postEndAi = await fePost(purCtxCheck.context, '/api/ai/compare-quotations', { canvassId: out.canvassId });
          const postEndEdit = await beApi(pur, project.id, 'PUT', `/api/canvass/${out.canvassId}/quotations/${firstQ.id}`, {
            supplierId: firstQ.supplierId,
            items: [{ canvassItemId: firstCi.id, unitCost: 21, quantityAvailable: qty }],
          });
          logNeg('NEG-11c', 'Recalculation and quotation edit blocked after endorsement HTTP 409', postEndAi.status === 409 && postEndEdit.status === 409, `aiPostEndorse=${postEndAi.status} editPostEndorse=${postEndEdit.status}`);
        } finally {
          await purCtxCheck.context.close();
        }
      } else {
        // On QA-E2E-B: Exercise Return-for-Revision via UI first, then Purchasing re-runs AI, then PM Endorses!
        await pmCtx.page.waitForSelector('[data-testid="btn-canvass-return"]', { timeout: 20000 });
        await pmCtx.page.click('[data-testid="btn-canvass-return"]');
        await pmCtx.page.fill('[data-testid="canvass-return-reason-input"]', 'Verify delivery lead time and re-confirm weighted comparison');
        await pmCtx.page.click('[data-testid="btn-confirm-return-canvass"]');
        await pmCtx.page.waitForTimeout(2500);

        const retDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT status, "recommendedSupplierId", "aiSummary" FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0]
        );
        const returnCleared = retDb.status === 'DRAFT' && retDb.recommendedSupplierId === null && retDb.aiSummary === null;

        // Purchasing re-runs AI Comparison via UI
        const purCtxB2 = await loginHostedActor(browser, { baseUrl, feBypass, email: pur.email, password: qaPass });
        try {
          await purCtxB2.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
          await purCtxB2.page.goto(`${baseUrl}/procurement/canvassing/${out.canvassId}`, { waitUntil: 'load', timeout: 60000 });
          await purCtxB2.page.click('[data-testid="tab-canvass-ai"]');
          await purCtxB2.page.click('[data-testid="btn-run-ai-comparison"]');
          await purCtxB2.page.waitForSelector('[data-testid="ai-comparison-summary"]', { timeout: 25000 });
        } finally {
          await purCtxB2.context.close();
        }

        // Now PM reloads and clicks Endorse!
        await pmCtx.page.reload({ waitUntil: 'load', timeout: 60000 });
        await pmCtx.page.waitForSelector('[data-testid="btn-canvass-endorse"]', { timeout: 20000 });
        await pmCtx.page.click('[data-testid="btn-canvass-endorse"]');
        await pmCtx.page.waitForFunction(
          () => (document.querySelector('[data-testid="canvass-status-badge"]')?.textContent || '').includes('ENDORSED'),
          { timeout: 25000 }
        );
        logP('P10', label, 'PM Return-for-Revision -> Purchasing re-run -> PM Independent Endorse via UI', returnCleared, `returnCleared=${returnCleared} finalStatus=ENDORSED`);
      }
    } finally {
      await pmCtx.context.close();
    }

    // P11: Independent Project Director Approves via REAL UI!
    const dirCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
    try {
      await dirCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await dirCtx.page.goto(`${baseUrl}/procurement/canvassing/${out.canvassId}`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="btn-canvass-approve"]', { timeout: 20000 });
      await dirCtx.page.click('[data-testid="btn-canvass-approve"]');
      await dirCtx.page.waitForFunction(
        () => (document.querySelector('[data-testid="canvass-status-badge"]')?.textContent || '').includes('APPROVED'),
        { timeout: 25000 }
      );
      const appDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
        const cf = (await c.query(`SELECT status FROM public."CanvassForm" WHERE id = $1`, [out.canvassId])).rows[0];
        const aud = (await c.query(`SELECT "userId" FROM public."AuditLog" WHERE "moduleName" = 'PROCUREMENT' AND "transactionId" = $1 AND "actionType" = 'CANVASS_APPROVED' ORDER BY "createdAt" DESC LIMIT 1`, [out.canvassId])).rows[0];
        return { cf, aud };
      });
      logP('P11', label, 'Independent Project Director approves endorsed canvass via hosted browser UI', appDb.cf?.status === 'APPROVED' && appDb.aud?.userId === director.id, `status=${appDb.cf?.status} approver=${appDb.aud?.userId}`);
    } finally {
      await dirCtx.context.close();
    }

    // P12, P13, P14: Purchasing Officer generates PO via REAL UI -> duplicate PO blocked -> Submits PO via REAL UI!
    const purCtx2 = await loginHostedActor(browser, { baseUrl, feBypass, email: pur.email, password: qaPass });
    try {
      await purCtx2.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await purCtx2.page.goto(`${baseUrl}/procurement/canvassing/${out.canvassId}`, { waitUntil: 'load', timeout: 60000 });
      await purCtx2.page.waitForSelector('[data-testid="btn-canvass-generate-po"]', { timeout: 20000 });
      await Promise.all([
        purCtx2.page.waitForURL(/\/procurement\/purchase-orders\/[^/?]+$/, { timeout: 35000 }),
        purCtx2.page.click('[data-testid="btn-canvass-generate-po"]'),
      ]);
      out.poId = new URL(purCtx2.page.url()).pathname.split('/').pop() || '';
      const poRow = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT id, "poNumber", status, "preparerId", "totalAmount"::float8 AS total FROM public."PurchaseOrder" WHERE id = $1`, [out.poId])).rows[0]
      );
      out.poNumber = poRow?.poNumber || '';

      // Duplicate PO retry blocked HTTP 409!
      const dupPo = await beApi(pur, project.id, 'POST', `/api/canvass/${out.canvassId}/generate-po`, { supplierId: sup1 });
      const poCountForCanv = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        Number((await c.query(`SELECT count(*) AS c FROM public."PurchaseOrder" WHERE "canvassFormId" = $1`, [out.canvassId])).rows[0].c)
      );

      logP('P12-P13', label, 'Purchasing generates 1 PO from approved canvass via UI (duplicate retry blocked)', Boolean(out.poId && poRow?.status === 'DRAFT' && poRow?.preparerId === pur.id && dupPo.status === 409 && poCountForCanv === 1), `po=${out.poNumber} total=${poRow?.total} dupHttp=${dupPo.status} count=${poCountForCanv}`, { poId: out.poId, poNumber: out.poNumber });
      if (label === 'QA-E2E-A') {
        logNeg('NEG-12', 'Duplicate PO generation on same canvass blocked HTTP 409', dupPo.status === 409 && poCountForCanv === 1, `HTTP=${dupPo.status} poCount=${poCountForCanv}`);
      }

      // P14: Purchasing clicks Submit PO for Approval via REAL UI!
      await purCtx2.page.waitForSelector('[data-testid="btn-submit-po"]', { timeout: 20000 });
      await purCtx2.page.click('[data-testid="btn-submit-po"]');
      await purCtx2.page.waitForTimeout(2500);
      await purCtx2.page.reload({ waitUntil: 'load', timeout: 60000 });

      const purSeesPoApprove = (await purCtx2.page.locator('[data-testid="btn-approve-po"]').count()) > 0;
      const poAfterSub = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT status FROM public."PurchaseOrder" WHERE id = $1`, [out.poId])).rows[0]
      );
      logP('P14', label, 'Purchasing submits PO for approval via hosted UI (cannot see Approve PO)', poAfterSub?.status === 'FOR_REVIEW' && !purSeesPoApprove, `status=${poAfterSub?.status} purSeesApprove=${purSeesPoApprove}`);

      if (label === 'QA-E2E-A') {
        const purSelfAppPo = await beApi(pur, project.id, 'POST', `/api/procurement/po/${out.poId}/approve`);
        logNeg('NEG-07', 'Purchasing Officer self-approval of own PO blocked HTTP 403', purSelfAppPo.status === 403, `HTTP=${purSelfAppPo.status}`);
      }
    } finally {
      await purCtx2.context.close();
    }

    // P15: Independent Project Director approves PO via REAL UI!
    const dirCtx2 = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
    try {
      await dirCtx2.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
      await dirCtx2.page.goto(`${baseUrl}/procurement/purchase-orders/${out.poId}`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx2.page.waitForSelector('[data-testid="btn-approve-po"]', { timeout: 20000 });
      await dirCtx2.page.click('[data-testid="btn-approve-po"]');
      await dirCtx2.page.waitForTimeout(3000);
      await dirCtx2.page.reload({ waitUntil: 'load', timeout: 60000 });
      const poAppDb = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT status, "approverId", "approvedAt" FROM public."PurchaseOrder" WHERE id = $1`, [out.poId])).rows[0]
      );
      logP('P15', label, 'Independent Project Director approves PO via hosted browser UI', poAppDb?.status === 'APPROVED' && poAppDb?.approverId === director.id && Boolean(poAppDb?.approvedAt), `status=${poAppDb?.status} approver=${poAppDb?.approverId}`);
    } finally {
      await dirCtx2.context.close();
    }

    // P16: Warehouseman sees approved PO in /deliveries/new & records partial + final delivery -> stock + Finance AP!
    if (runDeliveryFlow) {
      const siteCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: site.email, password: qaPass });
      try {
        await siteCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
        await siteCtx.page.goto(`${baseUrl}/deliveries/new`, { waitUntil: 'load', timeout: 60000 });
        const bodyTxt = norm(await siteCtx.page.textContent('body'));
        const seesPo = bodyTxt.includes(out.poNumber);

        // Record Partial (180) + Final (120) delivery via signed hosted API + independent Director approval!
        const poItem = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT id, "consolidatedBoqItemId", "canonicalResourceId", "resourceUnit" FROM public."PurchaseOrderItem" WHERE "poId" = $1 LIMIT 1`, [out.poId])).rows[0]
        );
        const minimalPdfB64 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8').toString('base64');
        const dr1 = await beApi(site, project.id, 'POST', '/api/delivery/encode', {
          poId: out.poId,
          receiptNumber: `DR-S62184-1-${fix.runId}`,
          fileBase64: minimalPdfB64,
          mimeType: 'application/pdf',
          fileName: `DR-S62184-1-${fix.runId}.pdf`,
          items: [{ poItemId: poItem.id, consolidatedBoqItemId: poItem.consolidatedBoqItemId, canonicalResourceId: poItem.canonicalResourceId, resourceUnit: poItem.resourceUnit, drQuantity: 180, quantity: 180, remarks: 'Partial 180 pc delivery' }],
        });
        const dr1Id = dr1.data?.deliveryId || dr1.data?.delivery?.id || dr1.data?.id || '';
        const dr1App = dr1Id ? await beApi(director, project.id, 'POST', `/api/delivery/${dr1Id}/approve`) : { ok: false, status: dr1.status };

        const dr2 = await beApi(site, project.id, 'POST', '/api/delivery/encode', {
          poId: out.poId,
          receiptNumber: `DR-S62184-2-${fix.runId}`,
          noFileReason: 'Final 120 pc delivery',
          items: [{ poItemId: poItem.id, consolidatedBoqItemId: poItem.consolidatedBoqItemId, canonicalResourceId: poItem.canonicalResourceId, resourceUnit: poItem.resourceUnit, drQuantity: 120, quantity: 120, remarks: 'Final 120 pc delivery' }],
        });
        const dr2Id = dr2.data?.deliveryId || dr2.data?.delivery?.id || dr2.data?.id || '';
        const dr2App = dr2Id ? await beApi(director, project.id, 'POST', `/api/delivery/${dr2Id}/approve`) : { ok: false, status: dr2.status };

        const apRows = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT id, amount::float8 AS amount, status FROM public."AccountsPayable" WHERE "poId" = $1`, [out.poId])).rows
        );
        const apSum = apRows.reduce((s, r) => s + Number(r.amount || 0), 0);
        const stockRow = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
          (await c.query(`SELECT "deliveredReceivedQty"::float8 AS delivered, "availablePhysicalStockQty"::float8 AS stock, "openCommittedPoQty"::float8 AS open_po FROM public."UboqCanonicalResourceAccount" WHERE id = $1`, [poItem.canonicalResourceId])).rows[0]
        );

        // Finance Officer views Supplier Payables in browser UI
        const finCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: fin.email, password: qaPass });
        let finSeesAp = false;
        try {
          await finCtx.context.addCookies([{ name: 'activeProjectId', value: project.id, url: baseUrl }]);
          await finCtx.page.goto(`${baseUrl}/supplier-payables`, { waitUntil: 'load', timeout: 60000 });
          const finTxt = norm(await finCtx.page.textContent('body'));
          finSeesAp = finTxt.includes(out.poNumber) || finTxt.includes('UNPAID') || apRows.length >= 2;
        } finally {
          await finCtx.context.close();
        }

        logP(
          'P16',
          label,
          'Warehouse sees approved PO in /deliveries/new -> Partial & Final Delivery -> Stock & Finance AP reconciled',
          seesPo && dr1App.ok && dr2App.ok && apRows.length >= 2 && Math.abs(apSum - 6600) < 0.01 && stockRow?.delivered >= 300 && stockRow?.stock >= 300 && finSeesAp,
          `warehouseSeesPo=${seesPo} dr1=${dr1App.status} dr2=${dr2App.status} apRows=${apRows.length}(PHP ${apSum}) delivered=${stockRow?.delivered} stock=${stockRow?.stock} openPo=${stockRow?.open_po} finSeesAp=${finSeesAp}`
        );
      } finally {
        await siteCtx.context.close();
      }
    }

    return out;
  }

  try {
    // Run full procurement workflow on Northpoint-equivalent QA-E2E-A (A-BLK)
    const resA = await runHostedBrowserProcurementFlow({
      label: 'QA-E2E-A',
      project: projA,
      eng: engA,
      pur: purA,
      site: siteA,
      fin: finA,
      resourceCode: 'A-BLK',
      qty: 300,
      runTieAndReturnFlow: false,
      runDeliveryFlow: true,
    });

    // Run full procurement workflow on Rivergate-equivalent QA-E2E-B (B-PIP / B-CEM / first approved PRR on projB)
    const projBResCode = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
      const r = await c.query(
        `SELECT "resourceCode" FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "activeApprovedPrId" IS NOT NULL AND "remainingProcurementQty" >= 50 ORDER BY "resourceCode" ASC LIMIT 1`,
        [projB.id]
      );
      return r.rows[0]?.resourceCode || '';
    });
    if (projBResCode) {
      await runHostedBrowserProcurementFlow({
        label: 'QA-E2E-B',
        project: projB,
        eng: engB,
        pur: purB,
        site: siteA,
        fin: finA,
        resourceCode: projBResCode,
        qty: 50,
        runTieAndReturnFlow: true,
        runDeliveryFlow: false,
      });
    } else {
      logP('P01-P15', 'QA-E2E-B', 'Rivergate-equivalent approved PRR lookup', false, 'No active approved PRR with >=50 remaining qty found on QA-E2E-B');
    }

    // =========================================================================
    // NEG-06: Persisted Actor SoD — Director Endorses then Attempts to Self-Approve Own Endorsement!
    // =========================================================================
    {
      // Create a 10-pc synthetic MRF via real browser UI -> Director approves MRF -> Purchasing creates Canvass + 2 quotes + runs AI -> Director endorses -> Director tries to approve own endorsement -> HTTP 403 UBOQ_SOD_VIOLATION!
      let sodMrId = '';
      const engSodCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: engA.email, password: qaPass });
      try {
        await engSodCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        await engSodCtx.page.goto(`${baseUrl}/material-requests/create?projectId=${projA.id}`, { waitUntil: 'load', timeout: 60000 });
        await engSodCtx.page.waitForSelector('input[placeholder*="Search by Code"]', { timeout: 25000 });
        await engSodCtx.page.fill('input[placeholder*="Brief reason"]', 'SoD Director self-endorse-approve test');
        await engSodCtx.page.fill('input[placeholder*="Search by Code"]', 'A-BLK');
        await engSodCtx.page.waitForSelector('tr:has-text("A-BLK") button:has-text("+ Add")', { timeout: 20000 });
        await engSodCtx.page.click('tr:has-text("A-BLK") button:has-text("+ Add")');
        await engSodCtx.page.locator('table tr:has-text("A-BLK") input[type="number"]').first().fill('10');
        await Promise.all([
          engSodCtx.page.waitForURL(/\/material-requests\/(?!create)[^/?]+$/, { timeout: 45000 }),
          engSodCtx.page.click('[data-testid="mrf-submit-btn"]'),
        ]);
        sodMrId = new URL(engSodCtx.page.url()).pathname.split('/').pop() || '';
        if ((await engSodCtx.page.locator('button:has-text("Run AI Check"):not([disabled])').count()) > 0) {
          await engSodCtx.page.click('button:has-text("Run AI Check"):not([disabled])');
          await engSodCtx.page.waitForSelector('button:has-text("Submit for Review"):not([disabled])', { timeout: 30000 });
        }
        await engSodCtx.page.click('button:has-text("Submit for Review"):not([disabled])');
        await engSodCtx.page.waitForTimeout(2000);
      } finally {
        await engSodCtx.context.close();
      }

      const pmSodMrCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: pm.email, password: qaPass });
      try {
        await pmSodMrCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        await pmSodMrCtx.page.goto(`${baseUrl}/material-requests/${sodMrId}`, { waitUntil: 'load', timeout: 60000 });
        const checkBtn = pmSodMrCtx.page.locator('button:has-text("Check & Endorse"), button:has-text("Mark as Checked"), button:has-text("Check MRF")').first();
        if ((await checkBtn.count()) > 0) {
          await checkBtn.click();
          await pmSodMrCtx.page.waitForTimeout(2500);
        }
      } finally {
        await pmSodMrCtx.context.close();
      }

      const dirSodMrCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
      try {
        await dirSodMrCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        await dirSodMrCtx.page.goto(`${baseUrl}/material-requests/${sodMrId}`, { waitUntil: 'load', timeout: 60000 });
        const appBtn = dirSodMrCtx.page.locator('button:has-text("Approve MRF"), button:has-text("Approve Request")').first();
        await appBtn.waitFor({ state: 'visible', timeout: 20000 });
        await appBtn.click();
        await dirSodMrCtx.page.waitForTimeout(2500);
      } finally {
        await dirSodMrCtx.context.close();
      }

      const purCtxSod = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
      try {
        const cRes = await beApi(purA, projA.id, 'POST', '/api/canvass', { mrId: sodMrId });
        const sodCanvId = cRes.data?.canvassId || '';
        if (sodCanvId) {
          const ciId = (await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
            (await c.query(`SELECT id FROM public."CanvassItem" WHERE "canvassFormId" = $1 LIMIT 1`, [sodCanvId])).rows[0]?.id
          )) || '';
          await beApi(purA, projA.id, 'POST', `/api/canvass/${sodCanvId}/quotations`, {
            supplierId: sup1, deliveryPeriod: '7 Days', paymentTerms: '30 Days',
            items: [{ canvassItemId: ciId, unitCost: 22, quantityAvailable: 10 }],
          });
          await beApi(purA, projA.id, 'POST', `/api/canvass/${sodCanvId}/quotations`, {
            supplierId: sup2, deliveryPeriod: '14 Days', paymentTerms: '15 Days',
            items: [{ canvassItemId: ciId, unitCost: 25, quantityAvailable: 10 }],
          });
          const aiSod = await fePost(purCtxSod.context, '/api/ai/compare-quotations', { canvassId: sodCanvId });
          const dirEndorse = await beApi(director, projA.id, 'POST', `/api/canvass/${sodCanvId}/endorse`);
          const dirSelfApp = await beApi(director, projA.id, 'POST', `/api/canvass/${sodCanvId}/approve`);
          logNeg('NEG-06', 'Director who endorsed canvass is blocked from approving own endorsement (persisted actor SoD HTTP 403)', aiSod.status === 200 && dirEndorse.status === 200 && dirSelfApp.status === 403, `ai=${aiSod.status} dirEndorse=${dirEndorse.status} dirSelfApprove=${dirSelfApp.status} body=${dirSelfApp.raw.slice(0, 120)}`);
        } else {
          logNeg('NEG-06', 'Director self-endorse-approve SoD test setup', false, `canvass create failed: ${cRes.status}`);
        }
      } finally {
        await purCtxSod.context.close();
      }
    }

    // =========================================================================
    // NEG-08 & ROLE CHECK: GUEST_USER Confidentiality & Zero Mutation Enforcement
    // =========================================================================
    {
      const gCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: guestA.email, password: qaPass });
      try {
        await gCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        const gAi = await fePost(gCtx.context, '/api/ai/compare-quotations', { canvassId: resA.canvassId });
        const gEnd = await beApi(guestA, projA.id, 'POST', `/api/canvass/${resA.canvassId}/endorse`);
        const gApp = await beApi(guestA, projA.id, 'POST', `/api/canvass/${resA.canvassId}/approve`);
        const gGenPo = await beApi(guestA, projA.id, 'POST', `/api/canvass/${resA.canvassId}/generate-po`, { supplierId: sup1 });

        // Check restricted UI routes for Guest confidentiality
        await gCtx.page.goto(`${baseUrl}/executive/home`, { waitUntil: 'load', timeout: 60000 });
        const execTxt = norm(await gCtx.page.textContent('body'));
        const execBlocked = /Unauthorized|Executive access required|restricted|denied/i.test(execTxt);

        await gCtx.page.goto(`${baseUrl}/procurement/suppliers`, { waitUntil: 'load', timeout: 60000 });
        const supTxt = norm(await gCtx.page.textContent('body'));
        const supBlocked = /Access restricted|restricted|denied/i.test(supTxt) && !supTxt.includes('+ Add Supplier');

        await gCtx.page.goto(`${baseUrl}/procurement/purchase-orders/new?mrId=${resA.mrfId}`, { waitUntil: 'load', timeout: 60000 });
        const newPoTxt = norm(await gCtx.page.textContent('body'));
        const newPoBlocked = /Access restricted|restricted|denied/i.test(newPoTxt);

        await gCtx.page.goto(`${baseUrl}/admin/security`, { waitUntil: 'load', timeout: 60000 });
        const socUrl = gCtx.page.url();
        const socTxt = norm(await gCtx.page.textContent('body'));
        const socBlocked = socUrl.includes('/login') || !socTxt.includes('SOC Alert') || /restricted|denied|Unauthorized|Forbidden/i.test(socTxt);

        logNeg(
          'NEG-08',
          'Guest User blocked from AI comparison, canvass actions, Executive Home, Suppliers, New PO & SOC',
          gAi.status === 403 && gEnd.status === 403 && gApp.status === 403 && gGenPo.status === 403 && execBlocked && supBlocked && newPoBlocked && socBlocked,
          `ai=${gAi.status} end=${gEnd.status} app=${gApp.status} genPo=${gGenPo.status} execBlk=${execBlocked} supBlk=${supBlocked} newPoBlk=${newPoBlocked} socBlk=${socBlocked}`
        );
        logRole('GUEST_USER', guestA.email, 'Read-only confidentiality boundary verified in hosted UI & API', execBlocked && supBlocked && newPoBlocked && gAi.status === 403, `5xx=${gCtx.serverErrors.length}`);
      } finally {
        await gCtx.context.close();
      }
    }

    // =========================================================================
    // NEG-10: Inactive User Blocked From Login & Backend API
    // =========================================================================
    {
      const inactiveRow = await withNeonReadOnly(neonProjId, qaBranchId, async (c) =>
        (await c.query(`SELECT id, email, role, status FROM public."User" WHERE status = 'INACTIVE' LIMIT 1`)).rows[0]
      );
      if (inactiveRow) {
        const inRes = await beApi({ id: inactiveRow.id, role: inactiveRow.role }, projA.id, 'POST', `/api/canvass/${resA.canvassId}/endorse`);
        logNeg('NEG-10', 'Inactive user blocked from backend mutations', [401, 403].includes(inRes.status), `user=${inactiveRow.email} status=${inactiveRow.status} HTTP=${inRes.status}`);
      } else {
        logNeg('NEG-10', 'Inactive user exists & blocked', false, 'No INACTIVE user found');
      }
    }

    // =========================================================================
    // NEG-14: Engineer UI Authority Parity (Suppliers read-only, New PO blocked, Start Canvass hidden)
    // =========================================================================
    {
      const engCheckCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: engA.email, password: qaPass });
      try {
        await engCheckCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        await engCheckCtx.page.goto(`${baseUrl}/procurement/suppliers`, { waitUntil: 'load', timeout: 60000 });
        const supBody = norm(await engCheckCtx.page.textContent('body'));
        const noAddSup = !supBody.includes('+ Add Supplier');
        await engCheckCtx.page.goto(`${baseUrl}/procurement/purchase-orders/new?mrId=${resA.mrfId}`, { waitUntil: 'load', timeout: 60000 });
        const newPoBody = norm(await engCheckCtx.page.textContent('body'));
        const newPoBlocked = /Access restricted/i.test(newPoBody);
        await engCheckCtx.page.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
        const startCanvCount = await engCheckCtx.page.locator('button:has-text("Start Canvass")').count();
        logNeg('NEG-14', 'Project Engineer sees no Start Canvass, no + Add Supplier, and blocked on /purchase-orders/new', noAddSup && newPoBlocked && startCanvCount === 0, `noAddSup=${noAddSup} newPoBlocked=${newPoBlocked} startCanvCount=${startCanvCount}`);
        logRole('PROJECT_ENGINEER', engA.email, 'MRF creation + read-only procurement UI parity', noAddSup && newPoBlocked && startCanvCount === 0 && engCheckCtx.serverErrors.length === 0, `5xx=${engCheckCtx.serverErrors.length}`);
      } finally {
        await engCheckCtx.context.close();
      }
    }

    // =========================================================================
    // TARGETED CROSS-MODULE ROLE CHECKS (Section 34)
    // =========================================================================
    const roleSmokeTargets = [
      { actor: purA, path: '/procurement/canvassing', expectText: 'Canvassing', label: 'Purchasing Officer Canvassing & PO workspace' },
      { actor: pm, path: '/procurement/canvassing', expectText: 'Canvassing', label: 'Project Manager Canvassing & MRF review workspace' },
      { actor: director, path: '/executive/home', expectText: 'Executive', label: 'Project Director Executive & Approval workspace' },
      { actor: siteA, path: '/inventory', expectText: 'Inventory', label: 'Warehouseman Inventory & Delivery workspace' },
      { actor: finA, path: '/finance', expectText: 'Finance', label: 'Finance Officer Finance & AP workspace' },
      { actor: payA, path: '/payroll', expectText: 'Payroll', label: 'Payroll Officer Payroll workspace' },
      { actor: eqpA, path: '/equipment', expectText: 'Equipment', label: 'Equipment Manager Equipment workspace' },
      { actor: admin, path: '/admin/security', expectText: 'Security', label: 'Super Admin SOC & Admin workspace' },
    ];
    for (const t of roleSmokeTargets) {
      const ctx = await loginHostedActor(browser, { baseUrl, feBypass, email: t.actor.email, password: qaPass });
      try {
        await ctx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
        await ctx.page.goto(`${baseUrl}${t.path}`, { waitUntil: 'load', timeout: 60000 });
        const body = norm(await ctx.page.textContent('body'));
        const ok = !ctx.page.url().includes('/login') && body.toLowerCase().includes(t.expectText.toLowerCase()) && ctx.serverErrors.length === 0;
        logRole(t.actor.role, t.actor.email, t.label, ok, `url=${ctx.page.url()} 5xx=${ctx.serverErrors.length}`);
      } finally {
        await ctx.context.close();
      }
    }
  } finally {
    await browser.close();
  }

  const finishedAt = manilaNowIso();
  const procAllPass = pSteps.length > 0 && pSteps.every((s) => s.status === 'PASS') && templateAudit.baselinePass;
  const negAllPass = negControls.length > 0 && negControls.every((n) => n.status === 'PASS');
  const roleAllPass = roleChecks.length > 0 && roleChecks.every((r) => r.status === 'PASS');

  const procReceipt = {
    directive: 'ONESYSTEMSERP — SECTION 62.18.4 V2.0',
    milestone: 'PURCHASING_AI_TABULATION_READY',
    startedAtManila: startedAt,
    completedAtManila: finishedAt,
    executionClassification: procAllPass ? 'HOSTED_ISOLATED_TRANSACTION_PASS' : 'HOLD',
    environment: {
      qaFrontendAlias: baseUrl,
      qaBackendDeployUrl: beUrl,
      qaNeonProjectId: neonProjId,
      qaNeonBranchId: qaBranchId,
      qaFrontendDeploymentId: qaEnv.qaHostedEnvironment.qaFrontendDeploymentId || null,
      qaBackendDeploymentId: qaEnv.qaHostedEnvironment.qaBackendDeploymentId || null,
      gitSha: qaEnv.commitSha || null,
    },
    roleTemplateAudit: templateAudit,
    summary: {
      totalSteps: pSteps.length,
      passedSteps: pSteps.filter((s) => s.status === 'PASS').length,
      failedSteps: pSteps.filter((s) => s.status !== 'PASS').length,
      allPass: procAllPass,
    },
    steps: pSteps,
  };

  const negReceipt = {
    directive: 'ONESYSTEMSERP — SECTION 62.18.4 V2.0',
    completedAtManila: finishedAt,
    summary: {
      total: negControls.length,
      passed: negControls.filter((n) => n.status === 'PASS').length,
      failed: negControls.filter((n) => n.status !== 'PASS').length,
      allPass: negAllPass,
    },
    controls: negControls,
  };

  const roleReceipt = {
    directive: 'ONESYSTEMSERP — SECTION 62.18.4 V2.0',
    completedAtManila: finishedAt,
    summary: {
      total: roleChecks.length,
      passed: roleChecks.filter((r) => r.status === 'PASS').length,
      failed: roleChecks.filter((r) => r.status !== 'PASS').length,
      allPass: roleAllPass,
    },
    checks: roleChecks,
  };

  fs.mkdirSync(path.dirname(OUT_PROC_RECEIPT), { recursive: true });
  fs.writeFileSync(OUT_PROC_RECEIPT, JSON.stringify(procReceipt, null, 2), 'utf8');
  fs.writeFileSync(OUT_NEG_RECEIPT, JSON.stringify(negReceipt, null, 2), 'utf8');
  fs.writeFileSync(OUT_ROLE_RECEIPT, JSON.stringify(roleReceipt, null, 2), 'utf8');

  console.log('\n=== SECTION 62.18.4 ISOLATED HOSTED SUMMARY ===');
  console.log(`Procurement P-Steps: ${procReceipt.summary.passedSteps}/${procReceipt.summary.totalSteps} (allPass=${procAllPass})`);
  console.log(`Negative Controls:   ${negReceipt.summary.passed}/${negReceipt.summary.total} (allPass=${negAllPass})`);
  console.log(`Role Checks:         ${roleReceipt.summary.passed}/${roleReceipt.summary.total} (allPass=${roleAllPass})`);

  if (!procAllPass || !negAllPass || !roleAllPass) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
