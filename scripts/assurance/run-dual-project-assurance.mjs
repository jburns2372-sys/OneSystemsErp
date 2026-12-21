#!/usr/bin/env node
/**
 * OneSystemsERP Permanent Automated Multi-User UI, Navigation, Dual-Project Isolation & Negative Assurance Suite
 * Directive V1.0 Sections 7, 8, 9, 10, 11 & 15
 *
 * Reads credentials via DPAPI-unsealed JSON on stdin (ZERO plaintext credentials in repo).
 * Non-destructive against completed reference DB (oserp_training_v11_reference).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const BASE_URL = getArg('--base-url', 'http://127.0.0.1:3100');
const OUT_JSON = getArg('--out', null);
const PKG_ROOT = getArg(
  '--pkg-root',
  'C:\\Users\\user\\Documents\\JD SOFTWARE PROJECTS\\OneSystemsERP-UBOQ-001\\training-package-v1.1\\OneSystemsERP_Dual_Project_Training_v1.1'
);

const rawStdin = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim();
if (!rawStdin) throw new Error('Expected JSON credentials on stdin');
const secrets = JSON.parse(rawStdin);
const USER_PASS = secrets.trainingUserPass;
const ADMIN_PASS = secrets.trainingAdminPass;

const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const TRN_B_ID = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

const checks = [];
function record(category, id, passed, detail) {
  checks.push({ category, id, status: passed ? 'PASS' : 'FAIL', detail });
  if (!passed) console.error(`[FAIL] ${category} :: ${id} -> ${detail}`);
}

async function loginSession(browser, email, password, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const pageErrors = [];
  const http500s = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500 && !res.url().includes('/favicon')) {
      http500s.push(`${res.status()} ${res.url()}`);
    }
  });
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.fill('input[type="email"], input[name="email"]', email);
  await page.fill('input[type="password"], input[name="password"]', password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForLoadState('networkidle').catch(() => {});
  return { ctx, page, pageErrors, http500s };
}

async function clickSidebarAndCheck(page, label, expectedPathPrefix, roleTag) {
  const link = page.locator('aside nav a.sidebar-link', { hasText: label }).first();
  const count = await link.count();
  if (count === 0) {
    record('UI_NAVIGATION', `${roleTag}_SIDEBAR_${label.replace(/\W+/g, '_')}`, false, `Sidebar link "${label}" not found`);
    return null;
  }
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith(expectedPathPrefix), { timeout: 25000 }).catch(() => {}),
    link.click(),
  ]);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(350);
  const body = await page.locator('body').innerText();
  const hasAppErr = /Application error|Unhandled Runtime Error|Internal Server Error|500\s*:\s*Internal/i.test(body);
  const hasBanner = /TRAINING ONLY/i.test(body);
  const onTarget = new URL(page.url()).pathname.startsWith(expectedPathPrefix);
  record(
    'UI_NAVIGATION',
    `${roleTag}_NAV_${label.replace(/\W+/g, '_')}`,
    onTarget && !hasAppErr && hasBanner,
    `url=${new URL(page.url()).pathname}, banner=${hasBanner}, appErr=${hasAppErr}`
  );
  return body;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    // 1. MULTI-USER SESSIONS (Section 7)
    const admin = await loginSession(browser, 'admin@training.onesystemserp.local', ADMIN_PASS);
    const director = await loginSession(browser, 'director@training.onesystemserp.local', USER_PASS);
    const pm = await loginSession(browser, 'pm@training.onesystemserp.local', USER_PASS);
    const engA = await loginSession(browser, 'eng.a@training.onesystemserp.local', USER_PASS);
    const engB = await loginSession(browser, 'eng.b@training.onesystemserp.local', USER_PASS);
    const purA = await loginSession(browser, 'pur.a@training.onesystemserp.local', USER_PASS);
    const siteA = await loginSession(browser, 'site.a@training.onesystemserp.local', USER_PASS);
    const finA = await loginSession(browser, 'fin.a@training.onesystemserp.local', USER_PASS);
    const payA = await loginSession(browser, 'pay.a@training.onesystemserp.local', USER_PASS);
    const eqpA = await loginSession(browser, 'eqp.a@training.onesystemserp.local', USER_PASS);
    const guestA = await loginSession(browser, 'guest.a@training.onesystemserp.local', USER_PASS);
    const noProj = await loginSession(browser, 'noproj@training.onesystemserp.local', USER_PASS);

    record('MULTI_USER_AUTH', 'TWELVE_DISTINCT_SESSIONS_AUTHENTICATED', true, '12 real role sessions authenticated via /login UI');

    // 2. ORDINARY USER NAVIGATION COMPLETENESS VIA SIDEBAR CLICKING (Section 8)
    // 2a. Super Admin full sidebar reachability including SOC & Settings
    for (const [label, prefix] of [
      ['Dashboard', '/'],
      ['Projects', '/projects'],
      ['Documents', '/documents'],
      ['Knowledge Center', '/knowledge-center'],
      ['Users', '/users'],
      ['Security (SOC)', '/admin/security'],
      ['Settings', '/settings'],
    ]) {
      await clickSidebarAndCheck(admin.page, label, prefix, 'ADMIN');
    }

    // 2b. Project Director sidebar navigation across operational + executive + documents + settings
    for (const [label, prefix] of [
      ['Dashboard', '/'],
      ['Projects', '/projects'],
      ['Procurement', '/procurement'],
      ['Inventory', '/inventory'],
      ['Finance', '/finance'],
      ['Accomplishments', '/accomplishments'],
      ['Project Scheduling', '/scheduling'],
      ['Variation Orders', '/variation-orders'],
      ['Reports', '/reports'],
      ['Documents', '/documents'],
      ['Settings', '/settings'],
    ]) {
      await clickSidebarAndCheck(director.page, label, prefix, 'DIRECTOR');
    }

    // 2c. Specialized role sidebar checks
    await clickSidebarAndCheck(pm.page, 'Projects', '/projects', 'PM');
    await clickSidebarAndCheck(pm.page, 'Project Scheduling', '/scheduling', 'PM');
    await clickSidebarAndCheck(engA.page, 'Projects', '/projects', 'ENG_A');
    await clickSidebarAndCheck(engA.page, 'Documents', '/documents', 'ENG_A');
    await clickSidebarAndCheck(engA.page, 'Accomplishments', '/accomplishments', 'ENG_A');
    await clickSidebarAndCheck(purA.page, 'Procurement', '/procurement', 'PUR_A');
    await clickSidebarAndCheck(siteA.page, 'Inventory', '/inventory', 'SITE_A');
    await clickSidebarAndCheck(siteA.page, 'Material Issuance', '/material-issuance', 'SITE_A');
    await clickSidebarAndCheck(finA.page, 'Finance', '/finance', 'FIN_A');
    await clickSidebarAndCheck(payA.page, 'Payroll', '/payroll', 'PAY_A');
    await clickSidebarAndCheck(eqpA.page, 'Equipment', '/equipment', 'EQP_A');
    await clickSidebarAndCheck(guestA.page, 'Dashboard', '/', 'GUEST_A');

    // Guest A has no DOCUMENTS permission under frozen RolePermission matrix; verify Sidebar hides Documents cleanly
    const guestSeesDocsSidebar = await guestA.page.locator('aside nav a[href="/documents"]').count();
    record('RBAC_SIDEBAR_HYGIENE', 'GUEST_SIDEBAR_HIDES_UNGRANTED_DOCUMENTS', guestSeesDocsSidebar === 0, `docsLink=${guestSeesDocsSidebar}`);

    // Ordinary roles must NOT see admin Security (SOC) or Users menus
    const engASeesSoc = await engA.page.locator('aside nav a[href="/admin/security"]').count();
    const engASeesUsers = await engA.page.locator('aside nav a[href="/users"]').count();
    record('RBAC_SIDEBAR_HYGIENE', 'ORDINARY_USER_NO_ADMIN_MENUS', engASeesSoc === 0 && engASeesUsers === 0, `soc=${engASeesSoc}, users=${engASeesUsers}`);

    // 3. IN-APP UNIFIED DOCUMENT SEARCH, FILTER & DOWNLOAD (Section 11)
    await director.page.goto(`${BASE_URL}/documents`, { waitUntil: 'networkidle' });
    await director.page.waitForTimeout(500);
    const allDocsText = await director.page.locator('body').innerText();
    // Section 62.4.4 OBS-PERM-04: Director sees all non-confidential TRN-A & TRN-B operational/commercial docs
    // while confidential employee payroll/DTR/banking records remain strictly isolated.
    const showingMatch = allDocsText.match(/Showing (\d+) of (\d+)/);
    const dirDocTotal = showingMatch ? Number(showingMatch[2]) : 0;
    const hidesPayrollFromDirector = !allDocsText.includes('TRN-A_Workers.csv') && !allDocsText.includes('TRN-A_Synthetic_Bank_Reconciliation.csv');
    record('IN_APP_DOCUMENTS', 'DIRECTOR_SEES_CATEGORY_SCOPED_CONSOLIDATED_VAULT_DOCS', dirDocTotal >= 80 && dirDocTotal < 95 && hidesPayrollFromDirector, `${showingMatch ? showingMatch[0] : 'NONE'} hidesPayroll=${hidesPayrollFromDirector}`);
    const dirDlCount = await director.page.locator('table tbody a', { hasText: 'Download' }).count();
    record('IN_APP_DOCUMENTS', 'DIRECTOR_OBS_PERM_04_AUTHORIZED_COMMERCIAL_DOWNLOAD_ENABLED', dirDlCount === dirDocTotal && dirDlCount > 0, `authorizedDownloadLinks=${dirDlCount} (confidential payroll excluded)`);

    await director.page.fill('input[aria-label="Search documents"]', 'PO-2026-0001-E1215D');
    await director.page.waitForTimeout(250);
    const filteredText = await director.page.locator('body').innerText();
    record('IN_APP_DOCUMENTS', 'SEARCH_BY_TRANSACTION_REF_WORKS', filteredText.includes('TRN-A_Quote_1_NorthBuild.pdf'), 'Searched PO-2026-0001-E1215D -> matched linked TRN-A procurement docs');
    await director.page.fill('input[aria-label="Search documents"]', '');
    await director.page.selectOption('select[aria-label="Filter by project"]', TRN_B_ID);
    await director.page.waitForTimeout(250);
    const trnBOnlyText = await director.page.locator('body').innerText();
    const trnBMatch = trnBOnlyText.match(/Showing (\d+) of (\d+)/);
    const trnBCount = trnBMatch ? Number(trnBMatch[1]) : 0;
    record('IN_APP_DOCUMENTS', 'FILTER_BY_PROJECT_TRN_B_SCOPED', trnBCount >= 40 && trnBCount < 47 && !trnBOnlyText.includes('TRN-B_Workers.csv'), trnBMatch ? trnBMatch[0] : 'NONE');

    // PM (holds DOCUMENTS.canDownloadAttachment=true) sees authorized non-payroll docs & downloads via actual UI link -> HTTP 200
    await pm.page.goto(`${BASE_URL}/documents`, { waitUntil: 'networkidle' });
    await pm.page.waitForTimeout(400);
    const pmFirstHref = await pm.page.locator('table tbody a', { hasText: 'Download' }).first().getAttribute('href');
    const dlRes = await pm.ctx.request.get(`${BASE_URL}${pmFirstHref}`);
    record('IN_APP_DOCUMENTS', 'PM_UI_DOWNLOAD_LINK_RETURNS_200_NONEMPTY', dlRes.status() === 200 && (await dlRes.body()).length > 0, `href=${pmFirstHref} status=${dlRes.status()}`);

    // Guest A sees ONLY explicitly shared non-confidential doc (View Only), NO confidential/TRN-B leak, NO download/upload/delete buttons
    await guestA.page.goto(`${BASE_URL}/documents`, { waitUntil: 'networkidle' });
    const gText = await guestA.page.locator('body').innerText();
    const gUpload = await guestA.page.locator('text=Upload to Project Vault').count();
    const gDelete = await guestA.page.locator('button', { hasText: 'Delete' }).count();
    const gDownloads = await guestA.page.locator('table tbody a', { hasText: 'Download' }).count();
    record(
      'IN_APP_DOCUMENTS',
      'GUEST_A_EXPLICIT_SHARE_VIEW_ONLY_AND_ZERO_MUTATION',
      gText.includes('TRN-A_Project_Specifications.pdf') && !gText.includes('TRN-A_Workers.csv') && !gText.includes('Rivergate Training Drainage') && gUpload === 0 && gDelete === 0 && gDownloads === 0,
      `sharedVisible=${gText.includes('TRN-A_Project_Specifications.pdf')}, dl=${gDownloads}, upload=${gUpload}, delete=${gDelete}`
    );

    // 4. DUAL-PROJECT CONCURRENT ISOLATION, MULTI-TAB & PERSISTENCE (Sections 8 & 10)
    const [tabA, tabB] = await Promise.all([
      engA.page.goto(`${BASE_URL}/projects/${TRN_A_ID}/documents`, { waitUntil: 'networkidle' }).then(() => engA.page.locator('body').innerText()),
      engB.page.goto(`${BASE_URL}/projects/${TRN_B_ID}/documents`, { waitUntil: 'networkidle' }).then(() => engB.page.locator('body').innerText()),
    ]);
    record(
      'DUAL_PROJECT_CONCURRENCY',
      'SIMULTANEOUS_TRNA_AND_TRNB_ISOLATION',
      tabA.includes('Northpoint Training Commercial Building') && !tabA.includes('Rivergate Training Drainage') &&
      tabB.includes('Rivergate Training Drainage & Road Works') && !tabB.includes('Northpoint Training Commercial'),
      'Concurrent engA & engB vault loads strictly isolated'
    );

    // Director two-tab integrity
    const dirTab2 = await director.ctx.newPage();
    await Promise.all([
      director.page.goto(`${BASE_URL}/projects/${TRN_A_ID}/documents`, { waitUntil: 'networkidle' }),
      dirTab2.goto(`${BASE_URL}/projects/${TRN_B_ID}/documents`, { waitUntil: 'networkidle' }),
    ]);
    const dt1 = await director.page.locator('body').innerText();
    const dt2 = await dirTab2.locator('body').innerText();
    record(
      'DUAL_PROJECT_CONCURRENCY',
      'DIRECTOR_MULTI_TAB_INTEGRITY',
      /Document Register \(4[0-8]\)/.test(dt1) && /Document Register \(4[0-7]\)/.test(dt2) && !dt1.includes('TRN-A_Workers.csv') && !dt2.includes('TRN-B_Workers.csv'),
      `tab1=${(dt1.match(/Document Register \(\d+\)/) || ['?'])[0]}, tab2=${(dt2.match(/Document Register \(\d+\)/) || ['?'])[0]}`
    );
    await dirTab2.close();

    // Persistence across reload, scope switch & logout/login (Section 8)
    await director.page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    const selector = director.page.locator('[data-testid="active-project-selector"], select[aria-label*="Project"], header select').first();
    if ((await selector.count()) > 0) {
      await selector.selectOption(TRN_A_ID);
      await director.page.waitForTimeout(1000);
      await director.page.reload({ waitUntil: 'networkidle' });
      const valAfterReload = await director.page.locator('[data-testid="active-project-selector"], select[aria-label*="Project"], header select').first().inputValue();
      record('PERSISTENCE', 'PROJECT_SCOPE_PERSISTS_ACROSS_RELOAD', valAfterReload === TRN_A_ID, `selected=${valAfterReload}`);
      // Restore consolidated scope
      await director.page.locator('[data-testid="active-project-selector"], select[aria-label*="Project"], header select').first().selectOption('ALL_ASSIGNED').catch(() => {});
    } else {
      record('PERSISTENCE', 'PROJECT_SCOPE_PERSISTS_ACROSS_RELOAD', false, 'Scope selector not found in Topbar');
    }

    // Mobile viewport layout check (Section 8)
    const mob = await loginSession(browser, 'director@training.onesystemserp.local', USER_PASS, { width: 390, height: 844 });
    await mob.page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await mob.page.locator('button', { hasText: 'Menu' }).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const mobMenuCount = await mob.page.locator('button', { hasText: 'Menu' }).count();
    record('MOBILE_RESPONSIVE', 'MOBILE_390X844_MENU_BUTTON_PRESENT', mobMenuCount > 0 && mob.pageErrors.length === 0, `menuButtons=${mobMenuCount}, errors=${mob.pageErrors.length}`);
    await mob.ctx.close();

    // 5. NEGATIVE & SECURITY GUARD SUITE (Section 15 — Non-Destructive!)
    // 5a. Deactivated user login rejected
    const deactCtx = await browser.newContext();
    const deactPage = await deactCtx.newPage();
    await deactPage.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await deactPage.waitForTimeout(600);
    await deactPage.fill('input[type="email"]', 'inactive@training.onesystemserp.local');
    await deactPage.fill('input[type="password"]', USER_PASS);
    await deactPage.click('button[type="submit"]');
    await deactPage.waitForTimeout(2000);
    record('NEGATIVE_SECURITY', 'DEACTIVATED_USER_LOGIN_REJECTED', deactPage.url().includes('/login'), `url=${deactPage.url()}`);
    await deactCtx.close();

    // 5b. Unassigned user (trn_noproj) denied 403 on TRN-A and TRN-B
    const npA = await noProj.ctx.request.get(`${BASE_URL}/api/projects/${TRN_A_ID}/scheduling/live`);
    const npB = await noProj.ctx.request.get(`${BASE_URL}/api/projects/${TRN_B_ID}/scheduling/live`);
    record('NEGATIVE_SECURITY', 'UNASSIGNED_USER_DENIED_403_BOTH_PROJECTS', npA.status() === 403 && npB.status() === 403, `A=${npA.status()}, B=${npB.status()}`);

    // 5c. Cross-project schedule & vault denied 403 for engA -> TRN-B and engB -> TRN-A
    const crossA = await engA.ctx.request.get(`${BASE_URL}/api/projects/${TRN_B_ID}/scheduling/live`);
    const crossB = await engB.ctx.request.get(`${BASE_URL}/api/projects/${TRN_A_ID}/scheduling/live`);
    record('NEGATIVE_SECURITY', 'CROSS_PROJECT_API_DENIED_403', crossA.status() === 403 && crossB.status() === 403, `engA->B=${crossA.status()}, engB->A=${crossB.status()}`);

    // 5d. Forged simulatedRole=SUPER_ADMIN cookie on engA still denied 403 on TRN-B
    await engA.ctx.addCookies([{ name: 'simulatedRole', value: 'SUPER_ADMIN', domain: '127.0.0.1', path: '/' }]);
    const spoofRes = await engA.ctx.request.get(`${BASE_URL}/api/projects/${TRN_B_ID}/scheduling/live`);
    record('NEGATIVE_SECURITY', 'SIMULATED_ROLE_COOKIE_SPOOF_DENIED_403', spoofRes.status() === 403, `status=${spoofRes.status()}`);

    // 5e. PR #32 Cross-Project Approved BOQ Duplicate Hard-Block (HTTP 422)
    const boqABuf = fs.readFileSync(path.join(PKG_ROOT, '02_TRN-A', '02_BOQ_DUPA', 'TRN-A_AwardedBOQ.xlsx'));
    const pr32Res = await engB.ctx.request.post(`${BASE_URL}/api/projects/${TRN_B_ID}/documents`, {
      multipart: {
        file: { name: 'TRN-A_AwardedBOQ.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: boqABuf },
        documentRole: 'OTHER',
        confirmProjectAssociation: 'true',
      },
    });
    record('NEGATIVE_SECURITY', 'PR32_CROSS_PROJECT_DUPLICATE_BLOCKED_422', pr32Res.status() === 422, `status=${pr32Res.status()}`);

    // 5f. Wrong-project negative fixture rejected 422 before vault/DB write
    const wrongBuf = fs.readFileSync(path.join(PKG_ROOT, '02_TRN-A', '16_Security_Exercises', 'TRN-A_Harmless_Wrong_Project_Test.pdf'));
    const wrongRes = await engA.ctx.request.post(`${BASE_URL}/api/projects/${TRN_A_ID}/documents`, {
      multipart: {
        file: { name: 'TRN-A_Harmless_Wrong_Project_Test.pdf', mimeType: 'application/pdf', buffer: wrongBuf },
        documentRole: 'CONTRACT',
        confirmProjectAssociation: 'true',
      },
    });
    record('NEGATIVE_SECURITY', 'WRONG_PROJECT_DOC_BLOCKED_422', wrongRes.status() === 422, `status=${wrongRes.status()}`);

    // 5g. Retired direct DELETE /api/projects/[id] returns 410 GOVERNED_PROJECT_DELETE_REQUIRED
    const delProjRes = await admin.ctx.request.delete(`${BASE_URL}/api/projects/${TRN_A_ID}`);
    record('NEGATIVE_SECURITY', 'RETIRED_DIRECT_PROJECT_DELETE_410', delProjRes.status() === 410, `status=${delProjRes.status()}`);

    // 5h. Governed Reset negative guards: Bulk ALL -> 400; PM -> 403
    const bulkRes = await director.ctx.request.post(`${BASE_URL}/api/settings/project-governance/requests`, {
      data: { projectId: 'ALL_ASSIGNED', operationType: 'RESET_TRANSACTIONS', reasonCategory: 'TRAINING_RESET', justification: 'Invalid bulk test' },
    });
    const pmGovRes = await pm.ctx.request.post(`${BASE_URL}/api/settings/project-governance/requests`, {
      data: {
        projectId: TRN_A_ID,
        operationType: 'RESET_TRANSACTIONS',
        reasonCategory: 'TRAINING_RESET',
        justification: 'Unauthorized Project Manager governed reset negative security test exceeding minimum length.',
      },
    });
    record('NEGATIVE_SECURITY', 'GOVERNED_RESET_BULK_400_AND_PM_403', bulkRes.status() === 400 && pmGovRes.status() === 403, `bulk=${bulkRes.status()}, pm=${pmGovRes.status()}`);

    // 5i. Invalid empty upload rejected 400
    const emptyRes = await engA.ctx.request.post(`${BASE_URL}/api/projects/${TRN_A_ID}/documents`, {
      multipart: {
        file: { name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) },
        documentRole: 'OTHER',
      },
    });
    record('NEGATIVE_SECURITY', 'EMPTY_UPLOAD_REJECTED_400', emptyRes.status() === 400, `status=${emptyRes.status()}`);

    // 6. Zero runtime page errors & HTTP 5xx across all 12 browser sessions
    const allSessions = [admin, director, pm, engA, engB, purA, siteA, finA, payA, eqpA, guestA, noProj];
    const totalPageErrors = allSessions.reduce((a, s) => a + s.pageErrors.length, 0);
    const totalHttp500s = allSessions.reduce((a, s) => a + s.http500s.length, 0);
    record('RUNTIME_STABILITY', 'ZERO_UNCAUGHT_PAGE_ERRORS_AND_5XX', totalPageErrors === 0 && totalHttp500s === 0, `pageErrors=${totalPageErrors}, http5xx=${totalHttp500s}`);

    const passed = checks.filter((c) => c.status === 'PASS').length;
    const failed = checks.filter((c) => c.status === 'FAIL').length;
    const summary = {
      executedAt: new Date().toISOString(),
      baseUrl: BASE_URL,
      totalChecks: checks.length,
      passed,
      failed,
      overallStatus: failed === 0 ? 'PASS' : 'FAIL',
      checks,
    };

    if (OUT_JSON) {
      fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    }
    console.log(JSON.stringify(summary, null, 2));
    if (failed > 0) process.exit(1);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
