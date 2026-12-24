#!/usr/bin/env node
/**
 * OneSystemsERP — Lightweight Universal UI Design-System Compliance Check (Section 62.18.9 V5.2)
 *
 * Enforces all 7 anti-regression design-system rules without requiring Tailwind or external CSS frameworks:
 *   1. Unsupported / uncompiled Tailwind CSS utility classes
 *   2. Unstyled browser-default <button> elements (missing className and style)
 *   3. White-on-white / dark-on-dark insufficient contrast patterns
 *   4. Duplicate inline Back navigation controls duplicating the unified Topbar Back button
 *   5. Inconsistent / legacy form field styling (white !important input overrides, unstyled form controls)
 *   6. Missing semantic table headings (<table> without <thead> or <th>)
 *   7. Legacy opaque light-mode containers (#fff / #ffffff / #f9fafb) inside dark-mode interfaces
 *
 * Usage:
 *   node scripts/assurance/ui-design-system-check.mjs [--json] [--strict-warnings]
 *
 * Also exports `evaluateRenderedPageDesignSystem(page)` for live Playwright visual verification.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const SRC_DIR = path.join(REPO_ROOT, 'src');

// Intentional printable-paper / spreadsheet-canvas surfaces explicitly exempt from dark-container rule
const PRINT_OR_CANVAS_ALLOWLIST = new Set([
  'src/components/SpreadsheetEditor.tsx', // FortuneSheet Excel canvas requires light sheet background
  'src/app/subcontracting/invoice/[id]/page.tsx', // Printable formal subcontractor invoice
  'src/components/print/', // Print templates
]);

// Unsupported Tailwind utility token matcher (tailwindcss is not installed in package.json)
const TAILWIND_UTILITY_RE =
  /\b(?:bg-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?(?:\/\d{1,3})?|text-(?:slate|gray|zinc|red|orange|amber|yellow|green|emerald|cyan|blue|indigo|purple)(?:-\d{2,3})|border-(?:slate|gray|zinc|red|blue|green|amber)(?:-\d{2,3})(?:\/\d{1,3})?|grid-cols-\d+|col-span-\d+|space-[xy]-\d+|rounded-(?:md|lg|xl|2xl|full)|max-w-(?:xs|sm|md|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl)|shadow-(?:sm|md|lg|xl|2xl)|px-\d+(?:\.\d+)?|py-\d+(?:\.\d+)?|gap-\d+(?:\.\d+)?|min-h-screen|backdrop-blur-(?:sm|md|lg))\b/g;

function walkTsx(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsx(full, acc);
    else if (entry.name.endsWith('.tsx')) acc.push(full);
  }
  return acc;
}

function isPrintOrCanvasExempt(rel) {
  if (PRINT_OR_CANVAS_ALLOWLIST.has(rel)) return true;
  for (const prefix of PRINT_OR_CANVAS_ALLOWLIST) {
    if (prefix.endsWith('/') && rel.startsWith(prefix)) return true;
  }
  return /print|certificate|voucher-print|invoice/i.test(rel);
}

/**
 * Strips `@media print { ... }` blocks so legitimate printable paper CSS is not misclassified as dark-UI regression.
 */
function stripMediaPrintBlocks(source) {
  let out = '';
  let i = 0;
  const lower = source.toLowerCase();
  while (i < source.length) {
    const idx = lower.indexOf('@media print', i);
    if (idx === -1) {
      out += source.slice(i);
      break;
    }
    out += source.slice(i, idx);
    const openBrace = source.indexOf('{', idx);
    if (openBrace === -1) break;
    let depth = 1;
    let j = openBrace + 1;
    while (j < source.length && depth > 0) {
      if (source[j] === '{') depth++;
      else if (source[j] === '}') depth--;
      j++;
    }
    i = j;
  }
  return out;
}

/**
 * Balanced JSX opening-tag extractor — accurately handles arrow functions (`=>`) and nested `{ ... }` props
 * so `<button onClick={() => ...} className="erp-btn">` is never falsely flagged as unstyled.
 */
function extractOpeningTags(source, tagNames) {
  const results = [];
  const tagSet = new Set(tagNames);
  const re = /<([a-z][a-z0-9]*)(?=[\s>/])/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const tag = m[1];
    if (!tagSet.has(tag)) continue;
    let i = m.index + m[0].length;
    let braceDepth = 0;
    let quote = null;
    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        i++;
        continue;
      }
      if (ch === '{') {
        braceDepth++;
        i++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth > 0) braceDepth--;
        i++;
        continue;
      }
      if (ch === '>' && braceDepth === 0) {
        const attrs = source.slice(m.index + m[0].length, i);
        results.push({ tag, attrs });
        break;
      }
      i++;
    }
  }
  return results;
}

// Audited pre-V5.2 legacy advisory ratchet — prevents ANY new file from introducing these regressions in CI
const TRACKED_LEGACY_ADVISORY_FILES = {
  LIGHT_CONTAINER_IN_DARK_UI: new Set([
    'src/app/executive/ExecutiveChatbot.tsx',
    'src/app/job-orders/dashboard/JobOrderListClient.tsx',
    'src/app/job-orders/progress-hub/page.tsx',
    'src/app/job-orders/[id]/page.tsx',
    'src/app/material-requests/[id]/page.tsx',
    'src/app/procurement/[id]/page.tsx',
    'src/app/subcontracting/dashboard/SubcontractListClient.tsx',
    'src/app/subcontracting/packages/[id]/page.tsx',
    'src/app/subcontracting/progress-hub/page.tsx',
    'src/app/subcontracting/progress-hub/report-viewer/page.tsx',
  ]),
  UNSTYLED_BUTTON: new Set([
    'src/app/payroll/company/page.tsx',
    'src/app/projects/[id]/uboq/templates/TemplateBuilder.tsx',
  ]),
  UNSTYLED_FORM_CONTROL: new Set([
    'src/app/material-requests/NewMRButton.tsx',
    'src/app/payroll/company/page.tsx',
    'src/app/users/AddUserWizardModal.tsx',
  ]),
  DUPLICATE_BACK_CONTROL: new Set([
    'src/app/deliveries/[id]/page.tsx',
    'src/app/expenses/[id]/page.tsx',
    'src/app/job-orders/progress-hub/page.tsx',
    'src/app/material-requests/create/page.tsx',
    'src/app/petty-cash/[id]/page.tsx',
    'src/app/subcontracting/progress-hub/page.tsx',
  ]),
};

export function scanDesignSystemStatic(srcRoot = SRC_DIR) {
  const files = walkTsx(srcRoot);
  const findings = {
    unsupportedTailwind: [],
    legacyFormImportantOverrides: [],
    lightContainersInDarkUi: [],
    unstyledButtons: [],
    unstyledFormControls: [],
    duplicateBackControls: [],
    missingTableHeadings: [],
    contrastRiskPatterns: [],
  };

  for (const absPath of files) {
    const rel = path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
    const content = fs.readFileSync(absPath, 'utf8');
    const nonPrintContent = stripMediaPrintBlocks(content);
    const printExempt = isPrintOrCanvasExempt(rel);

    // 1. Unsupported Tailwind utilities inside className="..." or className={`...`} or cn(...)
    const classNameBlocks = [
      ...content.matchAll(/className\s*=\s*"([^"]+)"/g),
      ...content.matchAll(/className\s*=\s*'([^']+)'/g),
      ...content.matchAll(/className\s*=\s*\{\s*`([^`]+)`\s*\}/g),
      ...content.matchAll(/\bcn\(([\s\S]*?)\)/g),
    ];
    const twHits = new Set();
    for (const m of classNameBlocks) {
      const str = m[1] || '';
      for (const hit of str.matchAll(TAILWIND_UTILITY_RE)) {
        twHits.add(hit[0]);
      }
    }
    if (twHits.size > 0) {
      findings.unsupportedTailwind.push({
        file: rel,
        count: twHits.size,
        samples: [...twHits].slice(0, 10),
      });
    }

    // 2. Legacy !important white form overrides (outside @media print)
    if (!printExempt && /background(?:-color)?\s*:\s*#(?:fff|ffffff|f9fafb)\s*!important/i.test(nonPrintContent)) {
      findings.legacyFormImportantOverrides.push({
        file: rel,
        detail: 'Explicit white !important surface/input override detected outside @media print',
      });
    }

    // 3. Legacy light-mode containers inside dark-mode interfaces (non-print pages/components)
    if (!printExempt) {
      const lightBgMatches = [
        ...nonPrintContent.matchAll(/background(?:Color)?\s*:\s*['"]\s*(#fff(?:fff)?|#f9fafb|#f3f4f6|white)\s*['"]/gi),
      ];
      if (lightBgMatches.length >= 2) {
        findings.lightContainersInDarkUi.push({
          file: rel,
          count: lightBgMatches.length,
          samples: lightBgMatches.slice(0, 5).map((m) => m[0].trim()),
        });
      }
    }

    // 4. Bare unstyled <button> tags (neither className nor style attribute)
    const buttonTags = extractOpeningTags(content, ['button']);
    const bareButtons = buttonTags.filter(
      ({ attrs }) => !/\bclassName\s*=/.test(attrs) && !/\bstyle\s*=/.test(attrs) && !/\{\s*\.\.\./.test(attrs)
    );
    if (bareButtons.length > 0) {
      findings.unstyledButtons.push({
        file: rel,
        count: bareButtons.length,
      });
    }

    // 5. Bare unstyled visible form inputs/selects/textareas inside <form> (missing className and style)
    if (/<form\b/.test(content)) {
      const formTags = extractOpeningTags(content, ['input', 'select', 'textarea']);
      const bareInputs = formTags.filter(({ tag, attrs }) => {
        if (tag === 'input' && /type\s*=\s*['"](?:hidden|checkbox|radio|file)['"]/.test(attrs)) return false;
        return !/\bclassName\s*=/.test(attrs) && !/\bstyle\s*=/.test(attrs) && !/\{\s*\.\.\./.test(attrs);
      });
      if (bareInputs.length > 0) {
        findings.unstyledFormControls.push({
          file: rel,
          count: bareInputs.length,
        });
      }
    }

    // 6. Duplicate inline "← Back to ..." links inside app routes
    if (
      rel.startsWith('src/app/') &&
      !rel.includes('login') &&
      !rel.includes('forgot-password') &&
      !rel.includes('reset-password')
    ) {
      const dupBack = [
        ...content.matchAll(
          /<Link\b[^>]*>[\s\S]{0,120}(?:←\s*Back\s+to|Back\s+to\s+(?:List|Directory|Payables|Dashboard|Job\s+Order))[\s\S]{0,40}<\/Link>/gi
        ),
      ];
      if (dupBack.length > 0) {
        findings.duplicateBackControls.push({
          file: rel,
          count: dupBack.length,
        });
      }
    }

    // 7. Tables missing semantic headings (<table> present without <thead> or <th>)
    if (!printExempt && /<table\b/.test(content)) {
      const hasHead = /<thead\b|<th\b/.test(content);
      if (!hasHead) {
        findings.missingTableHeadings.push({
          file: rel,
          detail: '<table> element missing <thead> and <th> semantic table headings',
        });
      }
    }

    // 8. Obvious same-surface contrast risk (white text on white background in same style block)
    if (
      /background(?:Color)?\s*:\s*['"]#(?:fff|ffffff)['"][^}]{0,120}color\s*:\s*['"]#(?:fff|ffffff|f8fafc)['"]/i.test(nonPrintContent) ||
      /color\s*:\s*['"]#(?:fff|ffffff|f8fafc)['"][^}]{0,120}background(?:Color)?\s*:\s*['"]#(?:fff|ffffff)['"]/i.test(nonPrintContent)
    ) {
      findings.contrastRiskPatterns.push({
        file: rel,
        detail: 'White text on white background style pair detected',
      });
    }
  }

  // Ratchet enforcement: any NEW file introducing light containers, unstyled buttons/inputs, or duplicate Back is BLOCKING
  const rawAdvisory = [
    ...findings.lightContainersInDarkUi.map((f) => ({ rule: 'LIGHT_CONTAINER_IN_DARK_UI', ...f })),
    ...findings.unstyledButtons.map((f) => ({ rule: 'UNSTYLED_BUTTON', ...f })),
    ...findings.unstyledFormControls.map((f) => ({ rule: 'UNSTYLED_FORM_CONTROL', ...f })),
    ...findings.duplicateBackControls.map((f) => ({ rule: 'DUPLICATE_BACK_CONTROL', ...f })),
  ];
  const ratchetedBlocking = rawAdvisory.filter((a) => !TRACKED_LEGACY_ADVISORY_FILES[a.rule]?.has(a.file));
  const advisoryIssues = rawAdvisory.filter((a) => TRACKED_LEGACY_ADVISORY_FILES[a.rule]?.has(a.file));

  // Blocking rules (strict zero-tolerance CI gate + ratchet against new regressions)
  const blockingIssues = [
    ...findings.unsupportedTailwind.map((f) => ({ rule: 'UNSUPPORTED_TAILWIND', ...f })),
    ...findings.legacyFormImportantOverrides.map((f) => ({ rule: 'LEGACY_WHITE_INPUT_OVERRIDE', ...f })),
    ...findings.contrastRiskPatterns.map((f) => ({ rule: 'WHITE_ON_WHITE_CONTRAST', ...f })),
    ...findings.missingTableHeadings.map((f) => ({ rule: 'MISSING_TABLE_HEADINGS', ...f })),
    ...ratchetedBlocking,
  ];

  return {
    scannedFiles: files.length,
    blockingCount: blockingIssues.length,
    advisoryCount: advisoryIssues.length,
    status: blockingIssues.length === 0 ? 'PASS' : 'FAIL',
    counts: {
      unsupportedTailwind: findings.unsupportedTailwind.length,
      legacyFormImportantOverrides: findings.legacyFormImportantOverrides.length,
      contrastRiskPatterns: findings.contrastRiskPatterns.length,
      missingTableHeadings: findings.missingTableHeadings.length,
      lightContainersInDarkUi: findings.lightContainersInDarkUi.length,
      unstyledButtons: findings.unstyledButtons.length,
      unstyledFormControls: findings.unstyledFormControls.length,
      duplicateBackControls: findings.duplicateBackControls.length,
    },
    blockingIssues,
    advisoryIssues,
    findings,
  };
}

/**
 * Reusable live Playwright DOM compliance evaluator covering all 7 Section 62.18.9 V5.2 runtime criteria.
 */
export async function evaluateRenderedPageDesignSystem(page) {
  return await page.evaluate(() => {
    const parseRgb = (str) => {
      const m = String(str || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    const lum = ({ r, g, b }) => {
      const f = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (c1, c2) => (Math.max(lum(c1), lum(c2)) + 0.05) / (Math.min(lum(c1), lum(c2)) + 0.05);
    const effBg = (el) => {
      let cur = el;
      while (cur && cur !== document.documentElement) {
        const bg = parseRgb(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0.45) return bg;
        cur = cur.parentElement;
      }
      return { r: 6, g: 6, b: 12, a: 1 };
    };

    const root = document.querySelector('main') || document.body;

    // 1. Unstyled browser-default inputs
    const inputs = Array.from(
      root.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), select, textarea')
    ).filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
    const unstyledInputs = inputs.filter((el) => {
      const cs = getComputedStyle(el);
      const bg = parseRgb(cs.backgroundColor);
      const h = el.getBoundingClientRect().height;
      return (bg && bg.a > 0.5 && bg.r > 235 && bg.g > 235 && bg.b > 235) || h < 26;
    }).length;

    // 2. Unstyled browser-default buttons
    const buttons = Array.from(root.querySelectorAll('button')).filter(
      (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
    );
    const unstyledButtons = buttons.filter((el) => {
      const cs = getComputedStyle(el);
      const bg = parseRgb(cs.backgroundColor);
      return bg && bg.a > 0.5 && bg.r > 220 && bg.g > 220 && bg.b > 220 && parseFloat(cs.paddingLeft) <= 8;
    }).length;

    // 3. Opaque legacy light-mode containers inside dark shell
    const opaqueWhiteCards = Array.from(root.querySelectorAll('div, section, form')).filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 150 || r.height < 60) return false;
      if (el.closest('.light-surface-table, .leaflet-container')) return false;
      const bg = parseRgb(getComputedStyle(el).backgroundColor);
      return bg && bg.a > 0.5 && bg.r > 230 && bg.g > 230 && bg.b > 230;
    }).length;

    // 4. Low contrast / white-on-white text
    let lowContrastText = 0;
    for (const el of root.querySelectorAll('h1,h2,h3,label,p,span,a,button,td,th,li')) {
      if (el.children.length > 0) continue;
      if (el.closest('.leaflet-container')) continue;
      const t = (el.textContent || '').trim();
      if (t.length < 2) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const cs = getComputedStyle(el);
      const fg = parseRgb(cs.color);
      const bg = effBg(el);
      if (fg && bg && ratio(fg, bg) < 2.6) lowContrastText++;
    }

    // 5. Duplicate Back navigation controls
    const backControls = Array.from(root.querySelectorAll('a, button')).filter((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return /^(?:←\s*Back|Back\s+to\s+)/i.test(t) && t.length < 60;
    }).length;

    // 6. Visible tables missing semantic headings (<thead> or <th>)
    const visibleTables = Array.from(root.querySelectorAll('table')).filter(
      (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
    );
    const tablesMissingHeadings = visibleTables.filter(
      (t) => !t.querySelector('thead') && !t.querySelector('th')
    ).length;

    // 7. Horizontal overflow
    const overflowPx = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);

    const passed =
      unstyledInputs === 0 &&
      unstyledButtons === 0 &&
      opaqueWhiteCards === 0 &&
      lowContrastText === 0 &&
      backControls <= 1 &&
      tablesMissingHeadings === 0 &&
      overflowPx === 0;

    return {
      passed,
      h1: (root.querySelector('h1')?.textContent || '').trim(),
      inputCount: inputs.length,
      unstyledInputs,
      buttonCount: buttons.length,
      unstyledButtons,
      opaqueWhiteCards,
      lowContrastText,
      backControls,
      tableCount: visibleTables.length,
      tablesMissingHeadings,
      overflowPx,
    };
  });
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const jsonMode = process.argv.includes('--json');
  const strictWarnings = process.argv.includes('--strict-warnings');
  const report = scanDesignSystemStatic();

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[UI-DESIGN-SYSTEM-CHECK] Scanned ${report.scannedFiles} TSX files -> ${report.status}`);
    console.log(
      `  Blocking (${report.blockingCount}): unsupportedTailwind=${report.counts.unsupportedTailwind}, legacyFormImportantOverrides=${report.counts.legacyFormImportantOverrides}, contrastRiskPatterns=${report.counts.contrastRiskPatterns}, missingTableHeadings=${report.counts.missingTableHeadings}`
    );
    console.log(
      `  Advisory (${report.advisoryCount}): lightContainersInDarkUi=${report.counts.lightContainersInDarkUi}, unstyledButtons=${report.counts.unstyledButtons}, unstyledFormControls=${report.counts.unstyledFormControls}, duplicateBackControls=${report.counts.duplicateBackControls}`
    );
    for (const b of report.blockingIssues) {
      console.error(`  [BLOCKING ${b.rule}] ${b.file}: ${b.detail || b.samples?.join(', ')}`);
    }
    if (strictWarnings) {
      for (const a of report.advisoryIssues) {
        console.warn(`  [ADVISORY ${a.rule}] ${a.file}: count=${a.count ?? 1} ${a.detail || a.samples?.join(', ') || ''}`);
      }
    }
  }

  const exitFail = report.blockingCount > 0 || (strictWarnings && report.advisoryCount > 0);
  process.exit(exitFail ? 1 : 0);
}
