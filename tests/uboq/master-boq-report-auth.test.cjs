'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');

function loadRoute(deps) {
  const file = 'src/app/api/projects/[id]/master-boq-report/route.ts';
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  class MockNextResponse extends Response {
    static json(body, init = {}) {
      return new Response(JSON.stringify(body), {
        status: init.status ?? 200,
        headers: { 'content-type': 'application/json', ...(init.headers || {}) },
      });
    }
  }
  vm.runInNewContext(
    compiled.outputText,
    {
      exports,
      Buffer,
      Uint8Array,
      Response,
      Request,
      URL,
      Error,
      console,
      process: { env: {} },
      require: (name) => {
        if (name === 'node:crypto') return crypto;
        if (name === 'next/server') return { NextResponse: MockNextResponse };
        if (Object.hasOwn(deps, name)) return deps[name];
        throw new Error('Unmocked dependency: ' + name);
      },
    },
    { filename: file }
  );
  return exports;
}

class MockSavedLayoutError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function createHarness({ initialRows = [], actorCapsByUserId = {}, rolePermDeny = false, emptyProjectedRows = false } = {}) {
  const rows = [];
  const docTemplates = [];
  const auditLogs = initialRows.map((r, idx) => ({
    id: 'aud-init-' + (idx + 1),
    createdAt: r.createdAt || new Date(),
    moduleName: 'MASTER_BOQ_TEMPLATE',
    transactionId: r.sharingScope === 'COMPANY_SHARED' ? 'COMPANY' : r.projectId,
    actionType: 'TEMPLATE_CREATED',
    newValue: JSON.stringify({
      schemaVersion: 1,
      id: r.id,
      layoutGroupId: r.layoutGroupId,
      versionNumber: r.versionNumber || 1,
      supersedesId: null,
      duplicatedFromId: null,
      projectId: r.sharingScope === 'COMPANY_SHARED' ? null : r.projectId,
      templateName: r.templateName,
      sharingScope: r.sharingScope,
      definitionHash: '0'.repeat(64),
      changeSummary: 'Seeded',
      createdById: r.createdById,
      createdAt: (r.createdAt || new Date()).toISOString(),
      config: { purpose: 'BOQ_SUMMARY', selectedColumns: ['itemCode', 'description', 'finalLineAmount'], headingAliases: {}, selectedSections: [], includeHeadings: true, includeNotes: false, includeSubtotals: false, groupBySection: true, reportTitle: r.templateName, reportNumber: '', periodEnding: '', showSignatureBlock: false, frozenColumns: [], columnWidths: {}, calculatedColumns: [] },
    }),
  }));
  const lockCalls = [];
  let currentActor = null;

  const db = {
    project: {
      findUnique: async ({ where }) =>
        where.id === 'proj-1'
          ? { id: 'proj-1', name: 'Test Project', client: 'Client A', location: 'Manila', contractNumber: 'CN-1', contractAmount: 500000 }
          : null,
    },
    uboqSourceDocument: {
      findFirst: async () => ({
        id: 'src-1',
        fileName: 'boq.xlsx',
        sha256Hash: 'abc123',
        metadataJson: {},
        sections: [],
        candidates: [],
      }),
    },
    systemRole: {
      findUnique: async ({ where }) => ({ id: 'sr-' + where.name }),
    },
    rolePermission: {
      findFirst: async () => (rolePermDeny ? { canCreate: false, canEditDraft: false } : { canCreate: true, canEditDraft: true }),
    },
    uboqTemplateDefinition: {
      findMany: async ({ where }) =>
        rows.filter((r) => {
          if (r.projectId !== where.projectId) return false;
          if (where.OR) {
            return where.OR.some(
              (cond) =>
                (cond.sharingScope && r.sharingScope === cond.sharingScope) ||
                (cond.createdById && r.createdById === cond.createdById)
            );
          }
          return true;
        }),
      findFirst: async ({ where, orderBy }) => {
        let matched = rows.filter((r) => {
          if (where.id && r.id !== where.id) return false;
          if (where.projectId && r.projectId !== where.projectId) return false;
          if (where.layoutGroupId && r.layoutGroupId !== where.layoutGroupId) return false;
          if (where.templateCode && r.templateCode !== where.templateCode) return false;
          if (where.isSystemPreset !== undefined && r.isSystemPreset !== where.isSystemPreset) return false;
          if (where.OR) {
            const ok = where.OR.some(
              (cond) =>
                (cond.sharingScope && r.sharingScope === cond.sharingScope) ||
                (cond.createdById && r.createdById === cond.createdById)
            );
            if (!ok) return false;
          }
          return true;
        });
        if (orderBy?.versionNumber === 'asc') {
          matched.sort((a, b) => a.versionNumber - b.versionNumber);
        } else if (orderBy?.versionNumber === 'desc') {
          matched.sort((a, b) => b.versionNumber - a.versionNumber);
        }
        return matched[0] ?? null;
      },
      create: async ({ data }) => {
        const created = {
          id: 'row-' + (rows.length + 1),
          createdAt: new Date(),
          ...data,
        };
        rows.push(created);
        return created;
      },
    },
    documentTemplate: {
      findMany: async ({ where }) =>
        docTemplates.filter((d) => {
          if (where?.OR) {
            return where.OR.some((cond) => {
              if (cond.projectId !== undefined && d.projectId !== cond.projectId) return false;
              if (cond.templateType && typeof cond.templateType === 'string' && d.templateType !== cond.templateType) return false;
              if (cond.templateType?.in && !cond.templateType.in.includes(d.templateType)) return false;
              if (cond.status && d.status !== cond.status) return false;
              return true;
            });
          }
          if (where?.projectId !== undefined && d.projectId !== where.projectId) return false;
          if (where?.templateType && d.templateType !== where.templateType) return false;
          if (where?.fileUrl && d.fileUrl !== where.fileUrl) return false;
          return true;
        }),
      findFirst: async ({ where }) =>
        docTemplates.find((d) => {
          if (where?.id && d.id !== where.id) return false;
          if (where?.projectId !== undefined && d.projectId !== where.projectId) return false;
          if (where?.templateType && d.templateType !== where.templateType) return false;
          if (where?.fileName && d.fileName !== where.fileName) return false;
          return true;
        }) ?? null,
      create: async ({ data }) => {
        const created = {
          id: 'dtpl-' + (docTemplates.length + 1),
          createdAt: new Date(),
          ...data,
        };
        docTemplates.push(created);
        return created;
      },
    },
    auditLog: {
      findMany: async ({ where }) =>
        [...auditLogs]
          .reverse()
          .filter((a) => {
            if (where?.moduleName) {
              if (typeof where.moduleName === 'string' && a.moduleName !== where.moduleName) return false;
              if (where.moduleName.in && !where.moduleName.in.includes(a.moduleName)) return false;
            }
            if (where?.transactionId !== undefined) {
              if (typeof where.transactionId === 'string' && a.transactionId !== where.transactionId) return false;
              if (where.transactionId?.in && !where.transactionId.in.includes(a.transactionId)) return false;
            }
            return true;
          }),
      create: async ({ data }) => {
        const created = {
          id: 'aud-' + (auditLogs.length + 1),
          createdAt: new Date(Date.now() + auditLogs.length * 10),
          ...data,
        };
        auditLogs.push(created);
        return created;
      },
    },
    $executeRaw: async (strings, ...values) => {
      lockCalls.push({ sql: strings.join('?'), values });
      return 1;
    },
    $transaction: async (fn) => fn(db),
  };

  const route = loadRoute({
    '@/lib/prisma': { prisma: db },
    '@/lib/dal/auth': { verifyOperationalSession: async () => currentActor },
    '@/lib/uboq/project-ownership': {
      assertProjectGraphOwnership: async () => ({ isGlobalAdmin: false }),
      applyProjectRlsSessionVars: async () => {},
      withUboqRlsContext: async (_ctx, fn) => fn(),
    },
    '@/lib/uboq/security/stage-rbac': {
      assertUboqStageAuthorization: async () => ({ effectiveRole: currentActor?.role || 'VIEWER', isGlobalAdmin: false }),
    },
    '@/lib/uboq/templates/saved-layouts': {
      SavedLayoutError: MockSavedLayoutError,
      resolveActorLayoutCapabilities: async (_tx, userId) => {
        const caps = actorCapsByUserId[userId];
        if (!caps) throw new MockSavedLayoutError('LAYOUT_ACCESS_DENIED', 403);
        return caps;
      },
    },
    '@/lib/uboq/feature-flags': {
      getUboqFeatureFlags: () => ({
        uboqIntakeEnabled: true,
        masterReportBuilderEnabled: true,
        companyWideTemplatesEnabled: true,
        binaryPdfExportEnabled: true,
        scheduleSyncEnabled: true,
        strictStatutoryFailClosed: true,
      }),
    },
    '@/lib/uboq/document-processing-overlay': {
      loadProjectDocumentProcessingOverlays: async () => ({}),
      buildProjectContractExtractionSummary: () => ({
        overlaysByDocId: {},
        reconciliation: null,
        needsConfirmationDocs: [],
        boqRecalculatedTotal: null,
      }),
    },
    '@/lib/uboq/master-report-builder': {
      MASTER_REPORT_PRESETS: {
        BOQ_SUMMARY: {
          purpose: 'BOQ_SUMMARY',
          selectedColumns: ['itemCode', 'description', 'finalLineAmount'],
          reportTitle: 'BOQ Summary',
        },
      },
      buildMasterBoqDatasetFromSource: () => ({
        projectId: 'proj-1',
        sourceDocumentId: 'src-1',
        sourceFileName: 'boq.xlsx',
        sourceSha256Hash: 'abc123def456',
        officialAwardedContractAmount: 500000,
        rows: [],
        recalculatedTotal: 500000,
      }),
      exportMasterReportToXlsxBuffer: async () => Buffer.from('xlsx'),
      exportMasterReportToPdfBuffer: () => Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'),
      previewOptionalInputMapping: () => ({}),
      projectMasterBoqReport: (_dataset, config) => ({
        config,
        columns: [
          { key: 'itemCode', heading: 'Item', group: 'BOQ', format: 'text' },
          { key: 'finalLineAmount', heading: 'Final Amount', group: 'BOQ', format: 'currency' },
        ],
        rows: emptyProjectedRows
          ? []
          : [{ id: 'r-1', classification: 'PAY_ITEM', section: 'General', sourceRowNumber: 1, values: { itemCode: 'A.1', finalLineAmount: 500000 } }],
        totals: { payItemCount: emptyProjectedRows ? 0 : 1, contractTotal: emptyProjectedRows ? 0 : 500000, weightedPctSum: 1, previousAccomplishmentTotal: 0, currentPeriodTotal: 0, cumulativeAccomplishmentTotal: 0, overallPercentCompleted: 0 },
        officialContractDisclosure: null,
        hasVerifiedProgressRecords: false,
      }),
      redactMasterDatasetForRole: (dataset, maskInternal) => ({ ...dataset, __maskedInternalCosts: Boolean(maskInternal) }),
      sanitizeCalculatedColumns: (cols) => (Array.isArray(cols) ? cols.filter((c) => c && (c.id || c.key) && !String(c.leftColumnKey || c.leftKey || '').startsWith('calc:')) : []),
      sanitizeColumnWidths: (w) => (w && typeof w === 'object' ? w : {}),
      sanitizeFrozenColumns: (f) => (Array.isArray(f) ? f.slice(0, 5) : []),
    },
  });

  async function get(actor) {
    currentActor = actor;
    const req = { url: 'http://localhost/api/projects/proj-1/master-boq-report' };
    const res = await route.GET(req, { params: Promise.resolve({ id: 'proj-1' }) });
    return { status: res.status, json: await res.json() };
  }

  async function post(actor, body, targetProjectId = 'proj-1') {
    currentActor = actor;
    const req = { json: async () => body };
    const res = await route.POST(req, { params: Promise.resolve({ id: targetProjectId }) });
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/pdf') || ct.includes('spreadsheetml')) {
      return { status: res.status, contentType: ct, sha: res.headers.get('X-Report-Sha256'), bytes: Buffer.from(await res.arrayBuffer()) };
    }
    return { status: res.status, json: await res.json() };
  }

  return { get, post, rows, docTemplates, auditLogs, lockCalls };
}

test('PR #31: Authorized viewer can save/update own PRIVATE layout, but is blocked 403 from PROJECT_SHARED', async () => {
  const viewer = { userId: 'u-viewer', role: 'SITE_ENGINEER', sessionVersion: 1 };
  const h = createHarness({
    actorCapsByUserId: {
      'u-viewer': { effectiveRole: 'SITE_ENGINEER', fieldAccessRole: 'SITE_ENGINEER', canWritePrivate: true, canShareProject: false, canReadFormalFinancialAudit: false },
    },
  });

  // 1. Viewer saves personal PRIVATE layout -> 201
  const rPriv = await h.post(viewer, { action: 'SAVE_LAYOUT', layoutName: 'My Personal View', sharingScope: 'PRIVATE', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rPriv.status, 201);
  assert.equal(rPriv.json.saved.sharingScope, 'PRIVATE');
  assert.equal(rPriv.json.saved.versionNumber, 1);

  // 2. Viewer updates own PRIVATE layout -> 201 (v2) with advisory lock
  const rPrivV2 = await h.post(viewer, {
    action: 'SAVE_LAYOUT',
    layoutName: 'My Personal View v2',
    sharingScope: 'PRIVATE',
    layoutGroupId: rPriv.json.saved.layoutGroupId,
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rPrivV2.status, 201);
  assert.equal(rPrivV2.json.saved.versionNumber, 2);
  assert.equal(h.lockCalls.length, 1, 'Group update must acquire pg_advisory_xact_lock');

  // 3. Viewer attempts to create PROJECT_SHARED layout -> 403 LAYOUT_SHARING_FORBIDDEN
  const rShared = await h.post(viewer, { action: 'SAVE_LAYOUT', layoutName: 'Team Shared', sharingScope: 'PROJECT_SHARED', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rShared.status, 403);
  assert.equal(rShared.json.error, 'LAYOUT_SHARING_FORBIDDEN');

  // 4. Viewer attempts to promote own PRIVATE layout to PROJECT_SHARED -> 403
  const rPromote = await h.post(viewer, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Promoted',
    sharingScope: 'PROJECT_SHARED',
    layoutGroupId: rPriv.json.saved.layoutGroupId,
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rPromote.status, 403);
  assert.equal(rPromote.json.error, 'LAYOUT_SHARING_FORBIDDEN');
  assert.equal(h.auditLogs.length, 2, 'Blocked shared writes must create zero DB rows');
  assert.equal(h.rows.length, 0, 'Zero writes to frozen T0-T12 UboqTemplateDefinition');
});

test('PR #31: Cross-actor private group hijack, viewer edit of shared group, privatization, and stale version conflicts are blocked', async () => {
  const owner = { userId: 'u-owner', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const pm2 = { userId: 'u-pm2', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const viewer = { userId: 'u-viewer', role: 'VIEWER', sessionVersion: 1 };

  const h = createHarness({
    initialRows: [
      {
        id: 'row-priv-1',
        projectId: 'proj-1',
        layoutGroupId: 'mrl_owner_private',
        templateCode: 'MASTER_BOQ_REPORT',
        templateName: 'Owner Private',
        sharingScope: 'PRIVATE',
        isSystemPreset: false,
        versionNumber: 1,
        createdById: 'u-owner',
        createdAt: new Date(),
      },
      {
        id: 'row-shared-1',
        projectId: 'proj-1',
        layoutGroupId: 'mrl_owner_shared',
        templateCode: 'MASTER_BOQ_REPORT',
        templateName: 'Owner Shared',
        sharingScope: 'PROJECT_SHARED',
        isSystemPreset: false,
        versionNumber: 1,
        createdById: 'u-owner',
        createdAt: new Date(),
      },
    ],
    actorCapsByUserId: {
      'u-owner': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
      'u-pm2': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
      'u-viewer': { effectiveRole: 'VIEWER', fieldAccessRole: 'EXTERNAL_VIEWER', canWritePrivate: false, canShareProject: false, canReadFormalFinancialAudit: false },
    },
  });

  // 1. Even another PM cannot append to u-owner's PRIVATE layoutGroupId -> 403
  const rHijackPriv = await h.post(pm2, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Hijacked',
    sharingScope: 'PRIVATE',
    layoutGroupId: 'mrl_owner_private',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rHijackPriv.status, 403);
  assert.equal(rHijackPriv.json.error, 'LAYOUT_GROUP_OWNERSHIP_FORBIDDEN');

  // 2. Viewer cannot update PROJECT_SHARED layoutGroupId -> 403
  const rViewerEditShared = await h.post(viewer, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Unauthorized Edit',
    sharingScope: 'PRIVATE',
    layoutGroupId: 'mrl_owner_shared',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rViewerEditShared.status, 403);
  assert.equal(rViewerEditShared.json.error, 'LAYOUT_EDIT_FORBIDDEN');

  // 3. Another PM cannot privatize u-owner's PROJECT_SHARED layout -> 403
  const rPrivatize = await h.post(pm2, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Privatized',
    sharingScope: 'PRIVATE',
    layoutGroupId: 'mrl_owner_shared',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rPrivatize.status, 403);
  assert.equal(rPrivatize.json.error, 'LAYOUT_PRIVATIZE_FORBIDDEN');

  // 4. Another PM CAN update PROJECT_SHARED layout as PROJECT_SHARED -> 201 (v2)
  const rCollab = await h.post(pm2, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Shared v2',
    sharingScope: 'PROJECT_SHARED',
    layoutGroupId: 'mrl_owner_shared',
    expectedVersionNumber: 1,
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rCollab.status, 201);
  assert.equal(rCollab.json.saved.versionNumber, 2);

  // 5. Stale expectedVersionNumber -> 409 LAYOUT_VERSION_CONFLICT
  const rStale = await h.post(owner, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Stale v2',
    sharingScope: 'PROJECT_SHARED',
    layoutGroupId: 'mrl_owner_shared',
    expectedVersionNumber: 1,
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rStale.status, 409);
  assert.equal(rStale.json.error, 'LAYOUT_VERSION_CONFLICT');

  // 6. Unknown layoutGroupId -> 404 (no silent group creation)
  const rUnknown = await h.post(owner, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Ghost',
    sharingScope: 'PRIVATE',
    layoutGroupId: 'mrl_does_not_exist',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rUnknown.status, 404);
  assert.equal(rUnknown.json.error, 'LAYOUT_GROUP_NOT_FOUND');

  // 7. DUPLICATE_LAYOUT cannot reference another actor's private sourceLayoutId -> 404
  const rDupPriv = await h.post(pm2, {
    action: 'DUPLICATE_LAYOUT',
    layoutName: 'Stole Private',
    sharingScope: 'PRIVATE',
    sourceLayoutId: 'row-priv-1',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rDupPriv.status, 404);
  assert.equal(rDupPriv.json.error, 'LAYOUT_SOURCE_NOT_FOUND');
});

test('PR #31: Explicit RolePermission deny override blocks PROJECT_SHARED creation even for PM role', async () => {
  const pm = { userId: 'u-pm', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const h = createHarness({
    rolePermDeny: true,
    actorCapsByUserId: {
      'u-pm': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
    },
  });

  const rDenied = await h.post(pm, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Blocked By Matrix',
    sharingScope: 'PROJECT_SHARED',
    config: { purpose: 'BOQ_SUMMARY' },
  });
  assert.equal(rDenied.status, 403);
  assert.equal(rDenied.json.error, 'LAYOUT_SHARING_FORBIDDEN');
});

test('V1.2.1 Section 6: Server masks internal cost columns for EXTERNAL_VIEWER and persists frozenColumns/columnWidths/calculatedColumns', async () => {
  const viewer = { userId: 'u-ext', role: 'VIEWER', sessionVersion: 1 };
  const pm = { userId: 'u-pm', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const h = createHarness({
    actorCapsByUserId: {
      'u-ext': { effectiveRole: 'VIEWER', fieldAccessRole: 'EXTERNAL_VIEWER', canWritePrivate: false, canShareProject: false, canReadFormalFinancialAudit: false },
      'u-pm': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
    },
  });

  // 1. GET for EXTERNAL_VIEWER masks internal cost columns server-side
  const gExt = await h.get(viewer);
  assert.equal(gExt.status, 200);
  assert.equal(gExt.json.capabilities.maskInternalCostColumns, true);
  assert.equal(gExt.json.masterSource.__maskedInternalCosts, true);

  // 2. GET for PM with financial audit rights does NOT mask internal cost columns
  const gPm = await h.get(pm);
  assert.equal(gPm.status, 200);
  assert.equal(gPm.json.capabilities.maskInternalCostColumns, false);
  assert.equal(gPm.json.masterSource.__maskedInternalCosts, false);

  // 3. SAVE_LAYOUT persists selected frozenColumns, columnWidths, and safe calculatedColumns in groupingRulesJson
  const saved = await h.post(pm, {
    action: 'SAVE_LAYOUT',
    layoutName: 'Executive Custom Columns',
    sharingScope: 'PROJECT_SHARED',
    config: {
      purpose: 'BOQ_SUMMARY',
      selectedColumns: ['itemCode', 'description', 'effectiveAwardedUnitRate', 'finalLineAmount', 'calc:rate_ratio'],
      frozenColumns: ['itemCode', 'description'],
      columnWidths: { itemCode: 120, description: 340 },
      calculatedColumns: [
        { key: 'calc:rate_ratio', label: 'Effective Rate Ratio', leftKey: 'finalLineAmount', op: 'DIV_SAFE', rightKey: 'quantity', format: 'currency' },
      ],
    },
  });
  assert.equal(saved.status, 201);
  // Persisted via append-only AuditLog (ZERO writes to frozen T0-T12 UboqTemplateDefinition)
  assert.equal(h.rows.length, 0);
  const storedPayload = JSON.parse(h.auditLogs[h.auditLogs.length - 1].newValue);
  assert.deepEqual(storedPayload.config.frozenColumns, ['itemCode', 'description']);
  assert.deepEqual(storedPayload.config.columnWidths, { itemCode: 120, description: 340 });
  assert.equal(storedPayload.config.calculatedColumns.length, 1);
});

test('V1.2.2 Section 3: Company-wide templates RBAC, independent version approval (SoD), immutable issued snapshots & binary PDF export', async () => {
  const pm1 = { userId: 'u-pm1', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const pm2 = { userId: 'u-pm2', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const dir = { userId: 'u-dir', role: 'DIRECTOR', sessionVersion: 1 };
  const viewer = { userId: 'u-viewer', role: 'VIEWER', sessionVersion: 1 };
  const h = createHarness({
    actorCapsByUserId: {
      'u-pm1': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
      'u-pm2': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
      'u-dir': { effectiveRole: 'DIRECTOR', fieldAccessRole: 'EXECUTIVE', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
      'u-viewer': { effectiveRole: 'VIEWER', fieldAccessRole: 'EXTERNAL_VIEWER', canWritePrivate: false, canShareProject: false, canReadFormalFinancialAudit: false },
    },
  });

  // 1. PM cannot create COMPANY_SHARED template -> 403
  const rCompDeny = await h.post(pm1, { action: 'SAVE_LAYOUT', layoutName: 'Corp Std', sharingScope: 'COMPANY_SHARED', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rCompDeny.status, 403);
  assert.equal(rCompDeny.json.error, 'COMPANY_TEMPLATE_FORBIDDEN');

  // 2. Director creates COMPANY_SHARED template v1 -> 201 (projectId = null)
  const rCompOk = await h.post(dir, { action: 'SAVE_LAYOUT', layoutName: 'Corp BOQ Std', sharingScope: 'COMPANY_SHARED', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rCompOk.status, 201);
  assert.equal(rCompOk.json.saved.sharingScope, 'COMPANY_SHARED');
  assert.equal(rCompOk.json.saved.versionNumber, 1);

  // 3. PM1 creates PROJECT_SHARED layout -> 201
  const rProj = await h.post(pm1, { action: 'SAVE_LAYOUT', layoutName: 'Site Monthly', sharingScope: 'PROJECT_SHARED', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rProj.status, 201);
  const layoutId = rProj.json.saved.id;

  // 4. Separation of Duties: PM1 cannot self-approve own layout -> 403 LAYOUT_SELF_APPROVAL_FORBIDDEN
  const rSelf = await h.post(pm1, { action: 'APPROVE_LAYOUT_VERSION', layoutId });
  assert.equal(rSelf.status, 403);
  assert.equal(rSelf.json.error, 'LAYOUT_SELF_APPROVAL_FORBIDDEN');

  // 5. Independent reviewer PM2 approves PM1's layout -> 201 (locked immutable attestation)
  const rAppr = await h.post(pm2, { action: 'APPROVE_LAYOUT_VERSION', layoutId, approvalNotes: 'Verified columns' });
  assert.equal(rAppr.status, 201);
  assert.equal(rAppr.json.approval.isLocked, true);
  assert.equal(rAppr.json.approval.status, 'APPROVED');

  // 6. Duplicate approval blocked -> 409
  const rApprDup = await h.post(dir, { action: 'APPROVE_LAYOUT_VERSION', layoutId });
  assert.equal(rApprDup.status, 409);
  assert.equal(rApprDup.json.error, 'LAYOUT_ALREADY_APPROVED');

  // 7. Immutable Issued Report Snapshot pinned to source + template version + approval
  const rIssueDeny = await h.post(viewer, { action: 'ISSUE_REPORT_SNAPSHOT', templateDefinitionId: layoutId, config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rIssueDeny.status, 403);
  assert.equal(rIssueDeny.json.error, 'SNAPSHOT_ISSUE_FORBIDDEN');

  const rIssued = await h.post(pm1, { action: 'ISSUE_REPORT_SNAPSHOT', templateDefinitionId: layoutId, snapshotTitle: 'Billing Cut-off #1', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rIssued.status, 201);
  assert.equal(rIssued.json.issued.isLocked, true);
  assert.equal(rIssued.json.issued.status, 'ISSUED');
  assert.equal(rIssued.json.issued.isCompleteSnapshot, true);
  assert.equal(rIssued.json.issued.parsedData.sourceMetadata.sourceDocumentId, 'src-1');
  assert.equal(rIssued.json.issued.parsedData.templateDefinitionId, layoutId);
  assert.equal(rIssued.json.issued.parsedData.templateApprovalId, rAppr.json.approval.id);
  assert.equal(rIssued.json.issued.parsedData.rows.length, 1);
  assert.ok(String(rIssued.json.issued.parsedData.reportSha256).length === 64);

  // 8. View & replay exact frozen Final Report via VIEW_ISSUED_SNAPSHOT, EXPORT_PDF & EXPORT_XLSX
  const snapId = rIssued.json.issued.id;
  const rView = await h.post(pm1, { action: 'VIEW_ISSUED_SNAPSHOT', issuedSnapshotId: snapId });
  assert.equal(rView.status, 200);
  assert.equal(rView.json.snapshot.rows.length, 1);
  assert.equal(rView.json.snapshot.reportSha256, rIssued.json.issued.reportSha256);

  const rPdf = await h.post(pm1, { action: 'EXPORT_PDF', issuedSnapshotId: snapId, config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rPdf.status, 200);
  assert.equal(rPdf.contentType, 'application/pdf');
  assert.equal(rPdf.sha, rIssued.json.issued.reportSha256);
  assert.ok(rPdf.bytes.toString('utf8').startsWith('%PDF-1.4'));

  const rXlsx = await h.post(pm1, { action: 'EXPORT_XLSX', issuedSnapshotId: snapId, config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rXlsx.status, 200);

  // 9. Missing template name returns user-friendly validation + diagnosticRef
  const rEmptyName = await h.post(pm1, { action: 'SAVE_LAYOUT', layoutName: ' ', sharingScope: 'PRIVATE', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rEmptyName.status, 400);
  assert.equal(rEmptyName.json.error, 'LAYOUT_NAME_REQUIRED');
  assert.ok(/Template Name/i.test(rEmptyName.json.message));
  assert.ok(/^DIAG-MBR-/.test(rEmptyName.json.diagnosticRef));

  // 10. Company template strips project-specific sections/reportNumber/periodEnding so zero financial data transfers
  const compStored = JSON.parse(h.auditLogs.find((a) => a.transactionId === 'COMPANY').newValue);
  assert.equal(compStored.projectId, null);
  assert.deepEqual(compStored.config.selectedSections, []);
  assert.equal(compStored.config.reportNumber, '');

  // 11. Incomplete snapshot (0 rows) is strictly rejected HTTP 422
  const hEmpty = createHarness({
    emptyProjectedRows: true,
    actorCapsByUserId: {
      'u-pm1': { effectiveRole: 'PROJECT_MANAGER', fieldAccessRole: 'PROJECT_MANAGER', canWritePrivate: true, canShareProject: true, canReadFormalFinancialAudit: true },
    },
  });
  const rInc = await hEmpty.post(pm1, { action: 'ISSUE_REPORT_SNAPSHOT', snapshotTitle: 'Empty Snap', config: { purpose: 'BOQ_SUMMARY' } });
  assert.equal(rInc.status, 422);
  assert.equal(rInc.json.error, 'SNAPSHOT_INCOMPLETE_DATA');
  assert.ok(/^DIAG-MBR-/.test(rInc.json.diagnosticRef));

  // 12. Zero writes to frozen T0-T12 UboqTemplateDefinition or restricted DocumentTemplate
  assert.equal(h.rows.length, 0);
  assert.equal(h.docTemplates.length, 0);
});
