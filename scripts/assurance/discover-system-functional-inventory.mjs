import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const WORKTREE = path.resolve(process.cwd());
const require = createRequire(path.join(WORKTREE, 'package.json'));
const XLSX = require('xlsx');

const PKG_ROOT = path.resolve(
  WORKTREE,
  '..',
  '..',
  'training-package-v1.1',
  'OneSystemsERP_Dual_Project_Training_v1.1'
);
const EVIDENCE_DIR = path.join(PKG_ROOT, '05_UAT_Evidence');
const DOCS_DIR = path.join(WORKTREE, 'docs', 'uboq');

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.next', '.git', 'dist', 'build'].includes(entry.name)) continue;
      walkFiles(full, predicate, out);
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(WORKTREE, p).replace(/\\/g, '/');
}

function classifyModuleArea(routeOrPath) {
  const s = routeOrPath.toLowerCase();
  if (s.includes('/login') || s.includes('/auth') || s.includes('session') || s.includes('profile')) return '9.01 Authentication, Session & Access Control';
  if (s.includes('project-scope') || s.includes('activeproject')) return '9.02 Project Scope Selector & Workspace Context';
  if (s.includes('/dashboard') || s === '/' || s.includes('/executive')) return '9.03 Dashboard & Executive Analytics';
  if (s.includes('/projects') && !s.includes('schedule') && !s.includes('document')) return '9.04 Projects, Contract Setup & Status Lifecycle';
  if (s.includes('boq') || s.includes('uboq') || s.includes('intake') || s.includes('agency') || s.includes('dupa') || s.includes('cost-integrity')) return '9.05 Awarded BOQ / ADE / DUPA / Cost Architecture';
  if (s.includes('consolidat') || s.includes('benchmark') || s.includes('material-identity')) return '9.07 Master Materials List & Procurement Benchmark';
  if (s.includes('material-request') || s.includes('mrf')) return '9.09 Material Request Form (MRF)';
  if (s.includes('supplier') || s.includes('vendor')) return '9.10 Suppliers & Vendor Management';
  if (s.includes('canvass')) return '9.11 Canvassing & Supplier Comparison';
  if (s.includes('purchase-order') || s.includes('/po')) return '9.12 Purchase Orders (PO)';
  if (s.includes('deliver') || s.includes('receiving')) return '9.13 Delivery & Receiving';
  if (s.includes('inventor') || s.includes('warehouse') || s.includes('stock')) return '9.14 Inventory & Warehouse';
  if (s.includes('issuance') || s.includes('return')) return '9.15 Material Issuance & Returns';
  if (s.includes('subcontract')) return '9.16 Subcontracting';
  if (s.includes('job-order')) return '9.17 Job Orders';
  if (s.includes('payroll') || s.includes('dtr') || s.includes('employee') || s.includes('attendance')) return '9.18 Payroll & Labor Allocation';
  if (s.includes('equipment') || s.includes('fleet')) return '9.19 Equipment & Fleet';
  if (s.includes('accomplish') || s.includes('progress')) return '9.20 Accomplishments & Physical Progress';
  if (s.includes('schedule') || s.includes('gantt') || s.includes('baseline')) return '9.21 Project Scheduling';
  if (s.includes('billing') || s.includes('collection') || s.includes('invoice')) return '9.22 Client Progress Billing & Collections';
  if (s.includes('petty-cash') || s.includes('expense') || s.includes('finance') || s.includes('payable') || s.includes('payment-batch') || s.includes('cashflow')) return '9.23 Finance, AP, Payment Batches & Petty Cash';
  if (s.includes('variation')) return '9.24 Variation Orders (VO)';
  if (s.includes('profit')) return '9.25 Project Profitability & Financial Statements';
  if (s.includes('document') || s.includes('vault')) return '9.26 Documents & Private Vault';
  if (s.includes('report') || s.includes('export') || s.includes('print')) return '9.27 Reports, Exports & Prints';
  if (s.includes('user') || s.includes('role') || s.includes('permission') || s.includes('setting') || s.includes('reset') || s.includes('admin')) return '9.28 User Management, Settings, Governance & Audit';
  if (s.includes('audit') || s.includes('soc') || s.includes('security')) return '9.28 User Management, Settings, Governance & Audit';
  if (s.includes('ai') || s.includes('chat') || s.includes('knowledge') || s.includes('jburns')) return '9.29 AI Assistant & Knowledge Base';
  return '9.04 Projects, Contract Setup & Status Lifecycle';
}

function pageFileToRoute(filePath) {
  const r = rel(filePath)
    .replace(/^src\/app/, '')
    .replace(/\/page\.tsx$/, '') || '/';
  return r;
}

function apiFileToRoute(filePath) {
  return rel(filePath)
    .replace(/^src\/app/, '')
    .replace(/\/route\.ts$/, '');
}

function scanAnomalies(filePath, content) {
  const flags = [];
  if (/activeProjectId.*!==\s*['"]ALL['"]|selected\s*&&\s*selected\s*!==\s*['"]ALL['"]/.test(content)) {
    flags.push('LEGACY_ALL_SCOPE_CHECK');
  }
  if (/TODO\s*:|FIXME\s*:|Not implemented|coming soon/i.test(content)) {
    flags.push('TODO_OR_PLACEHOLDER');
  }
  if (/router\.push|redirect\(/.test(content) === false && /alert\(['"]Coming soon/i.test(content)) {
    flags.push('STUB_BUTTON');
  }
  if (/findMany\(\{\s*where:\s*\{\s*status:\s*['"]ACTIVE['"]\s*\}/.test(content) && content.includes('user.findMany')) {
    flags.push('UNSCOPED_USER_DROPDOWN');
  }
  if (/onClick=\{\(\)\s*=>\s*\{\s*\}\}/.test(content)) {
    flags.push('EMPTY_CLICK_HANDLER');
  }
  return flags;
}

// 1. Discover ALL Next.js pages
const pageFiles = walkFiles(path.join(WORKTREE, 'src', 'app'), (f) => f.endsWith('page.tsx'));
const pages = pageFiles.map((f) => {
  const src = fs.readFileSync(f, 'utf8');
  const route = pageFileToRoute(f);
  const anomalies = scanAnomalies(f, src);
  const usesRls = src.includes('withUboqRlsContext') || src.includes('runAcrossAuthorizedProjectScope') || src.includes('resolveAuthoritativeProjectScope');
  const usesAuth = src.includes('verifyOperationalSession') || src.includes('verifySession') || src.includes('getSession') || route.includes('/login');
  return {
    type: 'PAGE',
    route,
    file: rel(f),
    moduleArea: classifyModuleArea(route),
    isDynamic: route.includes('['),
    usesAuth,
    usesRls,
    hasFormOrMutation: /<form|action=|useTransition|useState|Modal|Button/.test(src),
    anomalies,
  };
});

// 2. Discover ALL Server Actions
const actionFiles = walkFiles(path.join(WORKTREE, 'src', 'app', 'actions'), (f) => f.endsWith('.ts'));
const serverActions = [];
for (const f of actionFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const anomalies = scanAnomalies(f, src);
  const re = /export\s+async\s+function\s+([A-Za-z0-9_]+)/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const fnName = m[1];
    serverActions.push({
      type: 'SERVER_ACTION',
      name: fnName,
      file: rel(f),
      moduleArea: classifyModuleArea(`${rel(f)} ${fnName}`),
      anomalies,
    });
  }
}

// 3. Discover ALL Next.js API Routes
const apiFiles = walkFiles(path.join(WORKTREE, 'src', 'app', 'api'), (f) => f.endsWith('route.ts'));
const nextApiRoutes = apiFiles.map((f) => {
  const src = fs.readFileSync(f, 'utf8');
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) =>
    new RegExp(`export\\s+async\\s+function\\s+${m}\\b`).test(src)
  );
  const route = apiFileToRoute(f);
  return {
    type: 'NEXT_API',
    route,
    methods: methods.join(', '),
    file: rel(f),
    moduleArea: classifyModuleArea(route),
    anomalies: scanAnomalies(f, src),
  };
});

// 4. Discover ALL AWS-Backend Express Routes
const beRouteFiles = walkFiles(path.join(WORKTREE, 'apps', 'aws-backend', 'src', 'routes'), (f) => f.endsWith('.ts'));
const backendEndpoints = [];
for (const f of beRouteFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /router\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    backendEndpoints.push({
      type: 'BACKEND_ROUTE',
      method: m[1].toUpperCase(),
      path: m[2],
      file: rel(f),
      moduleArea: classifyModuleArea(`${rel(f)} ${m[2]}`),
      anomalies: scanAnomalies(f, src),
    });
  }
}

// 5. Discover Sidebar Navigation Links
const sidebarFile = path.join(WORKTREE, 'src', 'components', 'layout', 'Sidebar.tsx');
const sidebarLinks = [];
if (fs.existsSync(sidebarFile)) {
  const src = fs.readFileSync(sidebarFile, 'utf8');
  const re = /href:\s*['"`]([^'"`]+)['"`]|href=['"`]([^'"`]+)['"`]/g;
  let m;
  const seen = new Set();
  while ((m = re.exec(src)) !== null) {
    const href = m[1] || m[2];
    if (!href || seen.has(href)) continue;
    seen.add(href);
    sidebarLinks.push({ href, moduleArea: classifyModuleArea(href) });
  }
}

// 6. Discover Project Workspace Tabs
const projDetailFile = path.join(WORKTREE, 'src', 'app', 'projects', '[id]', 'page.tsx');
const projectTabs = [];
if (fs.existsSync(projDetailFile)) {
  const src = fs.readFileSync(projDetailFile, 'utf8');
  const re = /tab===?['"`]([a-zA-Z0-9_-]+)['"`]|tab:\s*['"`]([a-zA-Z0-9_-]+)['"`]|id:\s*['"`]([a-zA-Z0-9_-]+)['"`],\s*label:\s*['"`]([^'"`]+)['"`]/g;
  let m;
  const seen = new Set();
  while ((m = re.exec(src)) !== null) {
    const id = m[1] || m[2] || m[3];
    const label = m[4] || id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    projectTabs.push({ tabId: id, label, moduleArea: classifyModuleArea(id) });
  }
}

// 7. Flag ALL static anomalies across src/app
const allAppTsx = walkFiles(path.join(WORKTREE, 'src', 'app'), (f) => f.endsWith('.tsx') || f.endsWith('.ts'));
const anomalyFindings = [];
for (const f of allAppTsx) {
  const src = fs.readFileSync(f, 'utf8');
  const flags = scanAnomalies(f, src);
  if (flags.length > 0) {
    anomalyFindings.push({
      file: rel(f),
      moduleArea: classifyModuleArea(rel(f)),
      flags: flags.join(', '),
    });
  }
}

const summary = {
  generatedAt: new Date().toISOString(),
  totals: {
    pages: pages.length,
    serverActions: serverActions.length,
    nextApiRoutes: nextApiRoutes.length,
    backendEndpoints: backendEndpoints.length,
    sidebarLinks: sidebarLinks.length,
    projectTabs: projectTabs.length,
    totalDiscoveredSurfaces: pages.length + serverActions.length + nextApiRoutes.length + backendEndpoints.length,
    staticAnomalyFiles: anomalyFindings.length,
  },
  sidebarLinks,
  projectTabs,
  anomalyFindings,
  pages,
  serverActions,
  nextApiRoutes,
  backendEndpoints,
};

fs.mkdirSync(DOCS_DIR, { recursive: true });
const jsonOut = path.join(DOCS_DIR, 'SYSTEM_FUNCTIONAL_INVENTORY.json');
fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2));

// Build SYSTEM_FUNCTIONAL_INVENTORY.xlsx
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.aoa_to_sheet([
    ['OneSystemsERP System-Wide Functional Discovery Inventory (Section 62.18.2 V2.0 — Milestone 1)'],
    ['Generated At', summary.generatedAt],
    ['Next.js UI Pages Discovered', summary.totals.pages],
    ['Server Actions Discovered', summary.totals.serverActions],
    ['Next.js API Routes Discovered', summary.totals.nextApiRoutes],
    ['Express Backend Endpoints Discovered', summary.totals.backendEndpoints],
    ['Sidebar Navigation Entries', summary.totals.sidebarLinks],
    ['Project Workspace Tabs', summary.totals.projectTabs],
    ['Total Discovered Executable Surfaces', summary.totals.totalDiscoveredSurfaces],
    ['Files Flagged for Targeted Static Inspection', summary.totals.staticAnomalyFiles],
  ]),
  'Summary'
);
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.json_to_sheet(
    pages.map((p) => ({
      Route: p.route,
      ModuleArea: p.moduleArea,
      Dynamic: p.isDynamic ? 'YES' : 'NO',
      UsesAuth: p.usesAuth ? 'YES' : 'NO',
      UsesRlsOrScope: p.usesRls ? 'YES' : 'NO',
      InteractiveOrForm: p.hasFormOrMutation ? 'YES' : 'NO',
      Anomalies: p.anomalies.join('; ') || 'NONE',
      File: p.file,
    }))
  ),
  'UI_Pages'
);
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.json_to_sheet(
    serverActions.map((a) => ({
      ActionName: a.name,
      ModuleArea: a.moduleArea,
      File: a.file,
      Anomalies: a.anomalies.join('; ') || 'NONE',
    }))
  ),
  'Server_Actions'
);
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.json_to_sheet(
    nextApiRoutes.map((r) => ({
      Route: r.route,
      Methods: r.methods,
      ModuleArea: r.moduleArea,
      File: r.file,
      Anomalies: r.anomalies.join('; ') || 'NONE',
    }))
  ),
  'Next_API_Routes'
);
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.json_to_sheet(
    backendEndpoints.map((b) => ({
      Method: b.method,
      Path: b.path,
      ModuleArea: b.moduleArea,
      File: b.file,
      Anomalies: b.anomalies.join('; ') || 'NONE',
    }))
  ),
  'Backend_Routes'
);
XLSX.utils.book_append_sheet(
  wb,
  XLSX.utils.json_to_sheet(
    anomalyFindings.length > 0
      ? anomalyFindings.map((x) => ({ File: x.file, ModuleArea: x.moduleArea, Flags: x.flags }))
      : [{ File: 'NONE', ModuleArea: 'N/A', Flags: 'NONE' }]
  ),
  'Static_Flags'
);

const xlsxDocs = path.join(DOCS_DIR, 'SYSTEM_FUNCTIONAL_INVENTORY.xlsx');
XLSX.writeFile(wb, xlsxDocs);
if (fs.existsSync(EVIDENCE_DIR)) {
  XLSX.writeFile(wb, path.join(EVIDENCE_DIR, 'SYSTEM_FUNCTIONAL_INVENTORY.xlsx'));
}

console.log(JSON.stringify(summary.totals, null, 2));
console.log('\nSTATIC FLAGS DETECTED:');
for (const f of anomalyFindings) {
  console.log(` - [${f.flags}] ${f.file}`);
}
