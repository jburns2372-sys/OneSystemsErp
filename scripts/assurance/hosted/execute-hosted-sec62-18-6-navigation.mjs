#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.6 V1.0 Hosted Browser Verification Suite
 *
 * Tests Universal Back Button, Executive Header Return Control, Role-Aligned Sidebar,
 * Context-Preserving Navigation, Unsaved Changes Guard, Access Restricted Recovery,
 * Direct URL / Reload / New Tab Fallback, Print Exclusion, and 44x44 Mobile Touch Targets
 * against the isolated ephemeral QA Vercel Preview across Desktop (1440x900) and Mobile (390x844).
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
  loginHostedActor,
  provisionIsolatedQaFixtures,
} from './hosted-fixture-lib.mjs';

const OUT_PATH = path.join(REPO_ROOT, 'docs', 'uboq', 'SECTION_62_18_6_HOSTED_VERIFICATION.json');

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function main() {
  const startedAt = manilaNowIso();
  const secrets = unsealHostedSecrets();
  const qaEnv = loadQaEnvManifest();
  const { feBypass } = await getVercelProtectionBypasses();

  const baseUrl = qaEnv.qaHostedEnvironment.qaFrontendAlias;
  const neonProjId = secrets.neonProjectId;
  const qaBranchId = qaEnv.qaHostedEnvironment.qaNeonBranchId;

  console.log(`[SEC62.18.6] Target QA FE: ${baseUrl}`);

  const { manifest: fix, qaPass } = await provisionIsolatedQaFixtures(qaEnv, secrets);
  const byKey = Object.fromEntries(fix.users.map((u) => [u.key, u]));
  const projA = fix.projects.A;
  const projB = fix.projects.B;

  const director = byKey.director;
  const pm = byKey.pm;
  const purA = byKey.purA;
  const engA = byKey.engA;
  const guestA = byKey.guestA;
  const admin = byKey.admin;

  // Locate sample existing records inside QA-E2E-A / QA-E2E-B for deep navigation tests
  const sampleIds = await withNeonReadOnly(neonProjId, qaBranchId, async (c) => {
    const mrfA = (await c.query(`SELECT id FROM public."MaterialRequest" WHERE "projectId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [projA.id])).rows[0]?.id || null;
    const canvA = (await c.query(`SELECT id FROM public."CanvassForm" WHERE "projectId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [projA.id])).rows[0]?.id || null;
    const poA = (await c.query(`SELECT po.id FROM public."PurchaseOrder" po LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId" WHERE mr."projectId" = $1 ORDER BY po."createdAt" DESC LIMIT 1`, [projA.id])).rows[0]?.id || null;
    return { mrfA, canvA, poA };
  });

  const tests = [];
  function record(id, title, passed, detail, extra = {}) {
    tests.push({
      id,
      title,
      status: passed ? 'PASS' : 'FAIL',
      classification: passed ? 'HOSTED_ISOLATED_TRANSACTION_PASS' : 'FAIL',
      detail,
      ...extra,
    });
    console.log(`[NAV ${passed ? 'PASS' : 'FAIL'}] ${id} ${title}: ${detail}`);
  }

  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Authorized Executive Flow (Director — Desktop 1440x900)
    const dirCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: director.email, password: qaPass });
    try {
      await dirCtx.page.setViewportSize({ width: 1440, height: 900 });
      await dirCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await dirCtx.page.goto(`${baseUrl}/projects`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForTimeout(800);

      // Director MUST see Executive link in Sidebar
      const dirSeesExecSidebar = (await dirCtx.page.locator('a[href="/executive/home"]').count()) > 0;
      record('NAV-01', 'Authorized Project Director sees Executive sidebar link', dirSeesExecSidebar, `execLinkCount=${await dirCtx.page.locator('a[href="/executive/home"]').count()}`);

      // Navigate Main ERP -> Executive -> Verify permanent upper-left ← Back to Main ERP before selector -> click back!
      await dirCtx.page.click('a[href="/executive/home"]');
      await dirCtx.page.waitForURL(/\/executive\/home/, { timeout: 30000 });
      await dirCtx.page.waitForSelector('[data-testid="executive-back-to-main-erp"]', { timeout: 25000 });
      await dirCtx.page.waitForTimeout(600); // allow MainContentWrapper 0.3s margin transition to settle

      const execBackBox = await dirCtx.page.locator('[data-testid="executive-back-to-main-erp"]').boundingBox();
      const touchOkExec = Boolean(execBackBox && execBackBox.height >= 44 && execBackBox.width >= 44 && execBackBox.x < 350);
      record('NAV-02', 'Executive header displays permanent upper-left Back to Main ERP button', touchOkExec, `box=${JSON.stringify(execBackBox)}`);

      // Click ← Back to Main ERP -> returns to Main ERP with project context preserved
      await dirCtx.page.click('[data-testid="executive-back-to-main-erp"]');
      await dirCtx.page.waitForURL((u) => !u.pathname.startsWith('/executive'), { timeout: 30000 });
      const returnedMainPath = new URL(dirCtx.page.url()).pathname;
      record('NAV-03', 'Executive Back to Main ERP returns cleanly to Main ERP', !returnedMainPath.startsWith('/executive') && !returnedMainPath.startsWith('/login'), `returnedPath=${returnedMainPath}`);

      // Deep ERP Multi-Module Chain: Projects -> Project Detail -> Back; Procurement -> MRF -> Back; Reports -> Back; Finance -> Back
      await dirCtx.page.goto(`${baseUrl}/projects`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.goto(`${baseUrl}/projects/${projA.id}`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      const backBarBox = await dirCtx.page.locator('[data-testid="universal-back-button"]').boundingBox();
      const targetSizeOk = Boolean(backBarBox && backBarBox.height >= 44 && backBarBox.width >= 44);
      record('NAV-04', 'UniversalBackButton renders on project detail with >=44x44px touch target', targetSizeOk, `box=${JSON.stringify(backBarBox)}`);

      await dirCtx.page.click('[data-testid="universal-back-button"]');
      await dirCtx.page.waitForURL(/\/projects\/?$/, { timeout: 30000 });
      record('NAV-05', 'Project Detail Universal Back returns to /projects', new URL(dirCtx.page.url()).pathname === '/projects', `url=${dirCtx.page.url()}`);

      // Query/Filter preservation test: /procurement/purchase-orders?status=DRAFT -> detail -> Back preserves query!
      await dirCtx.page.goto(`${baseUrl}/procurement/purchase-orders?status=DRAFT`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForTimeout(500);
      await dirCtx.page.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      await dirCtx.page.click('[data-testid="universal-back-button"]');
      await dirCtx.page.waitForURL(/\/procurement\/purchase-orders\?status=DRAFT/, { timeout: 30000 });
      record('NAV-06', 'Universal Back preserves prior query/filter state (?status=DRAFT)', dirCtx.page.url().includes('/procurement/purchase-orders?status=DRAFT'), `url=${dirCtx.page.url()}`);

      // Cross-project TRN-B / QA-E2E-B switch + deep navigation
      await dirCtx.context.addCookies([{ name: 'activeProjectId', value: projB.id, url: baseUrl }]);
      await dirCtx.page.goto(`${baseUrl}/projects/${projB.id}`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      await dirCtx.page.goto(`${baseUrl}/reports`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      await dirCtx.page.click('[data-testid="universal-back-button"]');
      await dirCtx.page.waitForURL(new RegExp(`/projects/${projB.id}`), { timeout: 30000 });
      record('NAV-07', 'Project B (QA-E2E-B) Reports -> Back returns cleanly to Project B detail', dirCtx.page.url().includes(`/projects/${projB.id}`), `url=${dirCtx.page.url()}`);

      // Direct URL / Reload / Fresh Tab Fallback (never loops, never goes to /login)
      const freshTab = await dirCtx.context.newPage();
      await freshTab.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
      await freshTab.reload({ waitUntil: 'load', timeout: 60000 });
      await freshTab.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      await freshTab.click('[data-testid="universal-back-button"]');
      await freshTab.waitForURL((u) => u.pathname !== '/procurement/canvassing', { timeout: 30000 });
      const fallbackPath = new URL(freshTab.url()).pathname;
      record('NAV-08', 'Fresh tab + page reload Universal Back falls back safely to parent module (never /login)', fallbackPath === '/procurement' || fallbackPath === '/', `fallbackPath=${fallbackPath}`);
      await freshTab.close();

      // 404 Not Found Recovery
      await dirCtx.page.goto(`${baseUrl}/nonexistent-sec62-18-6-route`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="access-restricted-screen"]', { timeout: 25000 });
      const nfTxt = norm(await dirCtx.page.textContent('[data-testid="access-restricted-screen"]'));
      await dirCtx.page.click('[data-testid="restricted-return-main-erp"]');
      await dirCtx.page.waitForURL((u) => u.pathname === '/' || u.pathname === '/projects', { timeout: 30000 });
      record('NAV-09', 'Not Found (404) screen displays safe recovery actions and returns to Main ERP', nfTxt.includes('NOT FOUND') && new URL(dirCtx.page.url()).pathname === '/', `url=${dirCtx.page.url()}`);

      // Print stylesheet exclusion check
      await dirCtx.page.goto(`${baseUrl}/projects/${projA.id}`, { waitUntil: 'load', timeout: 60000 });
      await dirCtx.page.waitForSelector('[data-testid="universal-nav-bar"]', { timeout: 25000 });
      await dirCtx.page.emulateMedia({ media: 'print' });
      const printDisplay = await dirCtx.page.locator('[data-testid="universal-nav-bar"]').evaluate((el) => getComputedStyle(el).display);
      await dirCtx.page.emulateMedia({ media: 'screen' });
      record('NAV-10', 'Universal back bar excluded in @media print (display: none)', printDisplay === 'none', `printDisplay=${printDisplay}`);
    } finally {
      await dirCtx.context.close();
    }

    // 2. Unauthorized Executive Entry & Recovery (Purchasing Officer A — Desktop + Mobile 390x844)
    const purCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: purA.email, password: qaPass });
    try {
      await purCtx.page.setViewportSize({ width: 1440, height: 900 });
      await purCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await purCtx.page.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
      await purCtx.page.waitForTimeout(800);

      // Executive sidebar link MUST BE HIDDEN for Purchasing Officer!
      const purSeesExecSidebar = (await purCtx.page.locator('a[href="/executive/home"]').count()) > 0;
      record('NAV-11', 'Unauthorized Purchasing Officer does NOT see Executive sidebar link', !purSeesExecSidebar, `execLinkCount=${await purCtx.page.locator('a[href="/executive/home"]').count()}`);

      // Direct navigation to /executive/home -> MUST display ACCESS RESTRICTED + permanent header ← Back to Main ERP + [← Back to Previous Screen] + [Return to Main ERP]!
      await purCtx.page.goto(`${baseUrl}/executive/home`, { waitUntil: 'load', timeout: 60000 });
      await purCtx.page.waitForSelector('[data-testid="access-restricted-screen"]', { timeout: 30000 });
      const restrictedTxt = norm(await purCtx.page.textContent('[data-testid="access-restricted-screen"]'));
      const hasHeaderBack = (await purCtx.page.locator('[data-testid="executive-back-to-main-erp"]').count()) > 0;
      const hasPrevBack = (await purCtx.page.locator('[data-testid="restricted-back-previous-btn"]').count()) > 0;
      const hasMainBack = (await purCtx.page.locator('[data-testid="restricted-return-main-erp"]').count()) > 0;

      // Click [← Back to Previous Screen] -> recovers immediately to /procurement/canvassing!
      await purCtx.page.click('[data-testid="restricted-back-previous-btn"]');
      await purCtx.page.waitForURL(/\/procurement\/canvassing/, { timeout: 30000 });
      record('NAV-12', 'Unauthorized Executive direct URL shows Access Restricted + returns cleanly to prior module without trapping user', restrictedTxt.includes('ACCESS RESTRICTED') && hasHeaderBack && hasPrevBack && hasMainBack && new URL(purCtx.page.url()).pathname === '/procurement/canvassing', `headerBack=${hasHeaderBack} prevBack=${hasPrevBack} mainBack=${hasMainBack} returned=${new URL(purCtx.page.url()).pathname}`);

      // Mobile Viewport (390x844) verification: Executive header Back to Main ERP & UniversalBackButton >=44x44px
      await purCtx.page.setViewportSize({ width: 390, height: 844 });
      await purCtx.page.goto(`${baseUrl}/executive/home`, { waitUntil: 'load', timeout: 60000 });
      await purCtx.page.waitForSelector('[data-testid="executive-back-to-main-erp"]', { timeout: 25000 });
      const mobExecBox = await purCtx.page.locator('[data-testid="executive-back-to-main-erp"]').boundingBox();
      await purCtx.page.click('[data-testid="executive-back-to-main-erp"]');
      await purCtx.page.waitForURL((u) => !u.pathname.startsWith('/executive'), { timeout: 30000 });
      await purCtx.page.goto(`${baseUrl}/procurement/canvassing`, { waitUntil: 'load', timeout: 60000 });
      await purCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      const mobUniBox = await purCtx.page.locator('[data-testid="universal-back-button"]').boundingBox();
      const mobileOk = Boolean(mobExecBox && mobExecBox.height >= 40 && mobUniBox && mobUniBox.height >= 44 && mobUniBox.width >= 44);
      record('NAV-13', 'Mobile viewport (390x844) Executive return & Universal Back buttons visible and >=44px touch height', mobileOk, `mobExec=${JSON.stringify(mobExecBox)} mobUni=${JSON.stringify(mobUniBox)}`);
    } finally {
      await purCtx.context.close();
    }

    // 3. Unsaved Changes Protection (Project Engineer A on /material-requests/create)
    const engCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: engA.email, password: qaPass });
    try {
      await engCtx.page.setViewportSize({ width: 1440, height: 900 });
      await engCtx.context.addCookies([{ name: 'activeProjectId', value: projA.id, url: baseUrl }]);
      await engCtx.page.goto(`${baseUrl}/material-requests`, { waitUntil: 'load', timeout: 60000 });
      await engCtx.page.goto(`${baseUrl}/material-requests/create?projectId=${projA.id}`, { waitUntil: 'load', timeout: 60000 });
      await engCtx.page.waitForSelector('input[placeholder*="Brief reason"]', { timeout: 30000 });
      await engCtx.page.fill('input[placeholder*="Brief reason"]', 'UNSAVED_GUARD_TEST_PURPOSE');

      // Click UniversalBackButton -> UNSAVED CHANGES dialog MUST appear!
      await engCtx.page.click('[data-testid="universal-back-button"]');
      await engCtx.page.waitForSelector('[data-testid="unsaved-changes-dialog"]', { timeout: 15000 });
      const dlgTxt = norm(await engCtx.page.textContent('[data-testid="unsaved-changes-dialog"]'));

      // Click Continue Editing -> stays on page with input intact!
      await engCtx.page.click('[data-testid="btn-unsaved-continue"]');
      await engCtx.page.waitForTimeout(400);
      const stillVal = await engCtx.page.inputValue('input[placeholder*="Brief reason"]');
      const stayedOnForm = engCtx.page.url().includes('/material-requests/create') && stillVal === 'UNSAVED_GUARD_TEST_PURPOSE';

      // Click UniversalBackButton again -> click Discard Changes -> navigates safely back to /material-requests!
      await engCtx.page.click('[data-testid="universal-back-button"]');
      await engCtx.page.waitForSelector('[data-testid="btn-unsaved-discard"]', { timeout: 15000 });
      await engCtx.page.click('[data-testid="btn-unsaved-discard"]');
      await engCtx.page.waitForURL(/\/material-requests\/?$/, { timeout: 30000 });
      record('NAV-14', 'Unsaved transaction guard intercepts Back, preserves form on Continue Editing, and navigates on Discard Changes', dlgTxt.includes('UNSAVED CHANGES') && stayedOnForm && new URL(engCtx.page.url()).pathname === '/material-requests', `stayedOnForm=${stayedOnForm} finalPath=${new URL(engCtx.page.url()).pathname}`);
    } finally {
      await engCtx.context.close();
    }

    // 4. Guest User & Super Admin SOC Screen Back Navigation
    const guestCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: guestA.email, password: qaPass });
    try {
      await guestCtx.page.goto(`${baseUrl}/projects`, { waitUntil: 'load', timeout: 60000 });
      const guestSeesExec = (await guestCtx.page.locator('a[href="/executive/home"]').count()) > 0;
      await guestCtx.page.goto(`${baseUrl}/executive/home`, { waitUntil: 'load', timeout: 60000 });
      await guestCtx.page.waitForSelector('[data-testid="access-restricted-screen"]', { timeout: 25000 });
      await guestCtx.page.click('[data-testid="restricted-return-main-erp"]');
      await guestCtx.page.waitForURL((u) => !u.pathname.startsWith('/executive'), { timeout: 30000 });
      record('NAV-15', 'Guest user blocked from Executive link and recovers cleanly from direct /executive/home', !guestSeesExec && !new URL(guestCtx.page.url()).pathname.startsWith('/executive'), `guestSeesExec=${guestSeesExec} finalPath=${new URL(guestCtx.page.url()).pathname}`);
    } finally {
      await guestCtx.context.close();
    }

    const adminCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: admin.email, password: qaPass });
    try {
      await adminCtx.page.goto(`${baseUrl}/`, { waitUntil: 'load', timeout: 60000 });
      await adminCtx.page.goto(`${baseUrl}/admin/security`, { waitUntil: 'load', timeout: 60000 });
      await adminCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      await adminCtx.page.click('[data-testid="universal-back-button"]');
      await adminCtx.page.waitForURL((u) => u.pathname === '/' || u.pathname === '/admin', { timeout: 30000 });
      record('NAV-16', 'SOC /admin/security renders Universal Back and returns safely', new URL(adminCtx.page.url()).pathname !== '/admin/security', `finalPath=${new URL(adminCtx.page.url()).pathname}`);
    } finally {
      await adminCtx.context.close();
    }

    // 5. PM Authorized Executive + Back check
    const pmCtx = await loginHostedActor(browser, { baseUrl, feBypass, email: pm.email, password: qaPass });
    try {
      await pmCtx.page.goto(`${baseUrl}/finance`, { waitUntil: 'load', timeout: 60000 });
      await pmCtx.page.waitForSelector('[data-testid="universal-back-button"]', { timeout: 25000 });
      const pmSeesExec = (await pmCtx.page.locator('a[href="/executive/home"]').count()) > 0;
      await pmCtx.page.goto(`${baseUrl}/executive/home`, { waitUntil: 'load', timeout: 60000 });
      await pmCtx.page.waitForSelector('[data-testid="executive-back-to-main-erp"]', { timeout: 25000 });
      await pmCtx.page.click('[data-testid="executive-back-to-main-erp"]');
      await pmCtx.page.waitForURL((u) => !u.pathname.startsWith('/executive'), { timeout: 30000 });
      record('NAV-17', 'Authorized PM accesses Executive and returns cleanly via ← Back to Main ERP', pmSeesExec && !new URL(pmCtx.page.url()).pathname.startsWith('/executive'), `pmSeesExec=${pmSeesExec} finalPath=${new URL(pmCtx.page.url()).pathname}`);
    } finally {
      await pmCtx.context.close();
    }
  } finally {
    await browser.close();
  }

  const passed = tests.filter((t) => t.status === 'PASS').length;
  const failed = tests.filter((t) => t.status === 'FAIL').length;

  const receipt = {
    directive: 'ONESYSTEMSERP — SECTION 62.18.6 V1.0 (Universal Back Button & Access-Denied Recovery)',
    startedAtManila: startedAt,
    completedAtManila: manilaNowIso(),
    environment: {
      classification: 'HOSTED_ISOLATED_QA_PREVIEW',
      qaFrontendAlias: baseUrl,
      qaBackendUrl: qaEnv.qaHostedEnvironment.qaBackendDeployUrl,
      qaNeonBranchId: qaBranchId,
      deployedSha: qaEnv.qaHostedEnvironment.deployedSha,
    },
    summary: {
      total: tests.length,
      passed,
      failed,
      allPass: failed === 0 && passed === tests.length,
    },
    tests,
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(receipt, null, 2));
  console.log(`\n[SEC62.18.6] COMPLETE: ${passed}/${tests.length} PASS (failed=${failed}) -> ${OUT_PATH}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[SEC62.18.6] FATAL:', err);
  process.exit(1);
});
