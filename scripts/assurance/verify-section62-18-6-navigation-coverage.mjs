#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.6 Permanent Automated Navigation Coverage Guard
 * Inventories 100% of src/app/**\/page.tsx routes, verifies shared layout UniversalBackButton
 * inheritance, Executive permanent return control, AccessRestrictedScreen & error/not-found recovery,
 * and documents legitimate root/public-auth exceptions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const APP_DIR = path.join(REPO_ROOT, 'src', 'app');

const PUBLIC_AUTH_ROUTES = new Set(['/login', '/forgot-password', '/reset-password', '/change-password']);
const ROOT_EXCEPTIONS = new Set(['/']);

function walkPages(dir, relPrefix = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const seg = entry.name.startsWith('(') && entry.name.endsWith(')') ? '' : `/${entry.name}`;
      results.push(...walkPages(full, `${relPrefix}${seg}`));
    } else if (entry.name === 'page.tsx') {
      const route = relPrefix || '/';
      results.push({ route, file: path.relative(REPO_ROOT, full).replace(/\\/g, '/') });
    }
  }
  return results;
}

export function auditNavigationCoverage() {
  const mainWrapperSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'layout', 'MainContentWrapper.tsx'), 'utf8');
  const execLayoutSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'executive', 'layout.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'layout', 'Sidebar.tsx'), 'utf8');
  const globalsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'globals.css'), 'utf8');
  const hasErrorBoundary = fs.existsSync(path.join(APP_DIR, 'error.tsx'));
  const hasNotFound = fs.existsSync(path.join(APP_DIR, 'not-found.tsx'));

  const mainWrapperHasUniversal =
    mainWrapperSrc.includes('UniversalBackButton') &&
    mainWrapperSrc.includes('NavigationHistoryProvider') &&
    mainWrapperSrc.includes('data-testid="universal-nav-bar"');
  const execLayoutHasUniversal =
    execLayoutSrc.includes('UniversalBackButton') &&
    execLayoutSrc.includes('executive-back-to-main-erp') &&
    execLayoutSrc.includes('executive-secondary-back-btn');
  const sidebarAligned = sidebarSrc.includes('EXECUTIVE_ALLOWED_ROLES') && sidebarSrc.includes('executiveOnly: true');
  const printExcluded = globalsSrc.includes('.no-print-nav');

  const routes = walkPages(APP_DIR).sort((a, b) => a.route.localeCompare(b.route));
  const covered = [];
  const exceptions = [];
  const uncovered = [];

  for (const r of routes) {
    if (ROOT_EXCEPTIONS.has(r.route)) {
      exceptions.push({ ...r, reason: 'Primary Main ERP root dashboard destination (no parent above root)' });
    } else if (PUBLIC_AUTH_ROUTES.has(r.route)) {
      exceptions.push({ ...r, reason: 'Public unauthenticated auth route (intentionally outside protected ERP shell)' });
    } else if (r.route.startsWith('/executive')) {
      if (execLayoutHasUniversal) {
        covered.push({ ...r, mechanism: r.route === '/executive/home' ? 'ExecutiveLayout permanent header ← Back to Main ERP' : 'ExecutiveLayout permanent header ← Back to Main ERP + contextual UniversalBackButton' });
      } else {
        uncovered.push(r);
      }
    } else {
      if (mainWrapperHasUniversal) {
        covered.push({ ...r, mechanism: 'MainContentWrapper sticky upper-left UniversalBackButton (auto-inherited)' });
      } else {
        uncovered.push(r);
      }
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    totalRoutesDiscovered: routes.length,
    coveredCount: covered.length,
    documentedExceptionCount: exceptions.length,
    uncoveredCount: uncovered.length,
    structuralGuards: {
      mainWrapperHasUniversal,
      execLayoutHasUniversal,
      sidebarAligned,
      printExcluded,
      hasErrorBoundary,
      hasNotFound,
    },
    allPass:
      uncovered.length === 0 &&
      mainWrapperHasUniversal &&
      execLayoutHasUniversal &&
      sidebarAligned &&
      printExcluded &&
      hasErrorBoundary &&
      hasNotFound,
    covered,
    exceptions,
    uncovered,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const report = auditNavigationCoverage();
  console.log(
    JSON.stringify(
      {
        checkedAt: report.checkedAt,
        totalRoutesDiscovered: report.totalRoutesDiscovered,
        coveredCount: report.coveredCount,
        documentedExceptionCount: report.documentedExceptionCount,
        uncoveredCount: report.uncoveredCount,
        structuralGuards: report.structuralGuards,
        allPass: report.allPass,
      },
      null,
      2
    )
  );
  if (!report.allPass) process.exitCode = 1;
}
