'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(file, deps = {}) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  vm.runInNewContext(
    compiled.outputText,
    {
      exports,
      Buffer,
      File,
      FormData,
      Request,
      Response,
      URL,
      Uint8Array,
      Error,
      console,
      process: { env: {} },
      require: (name) => {
        if (Object.hasOwn(deps, name)) return deps[name];
        throw new Error('Unmocked dependency: ' + name);
      },
    },
    { filename: file }
  );
  return exports;
}

const rlsStub = {
  withUboqRlsContext: async (_ctx, fn) => fn(),
  applyProjectRlsSessionVars: async () => {},
  assertProjectGraphOwnership: async () => ({ isGlobalAdmin: false, projectUboqGoverned: false }),
  isGlobalTenantAdminRole: (role) => ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'].includes(String(role || '').toUpperCase()),
};

// 1. P0-1: Variation Order Approval — Auth, Capability, Project Binding & Atomic Replay Guard
test('P0-1: VO approval denies unauthenticated/unauthorized actors and blocks concurrent replay double-increment', async () => {
  let voStatus = 'FOR_APPROVAL';
  let contractIncrements = 0;

  const makeVoRoute = ({ session, hasGrant = true }) => {
    const db = {
      rolePermission: { findFirst: async () => (hasGrant ? { id: 'rp-1' } : null) },
      $transaction: async (fn) => fn(db),
      variationOrder: {
        findUnique: async () => ({
          id: 'vo-1',
          projectId: 'proj-1',
          voNumber: 'VO-001',
          currentStatus: voStatus,
          netVariationAmount: 100000,
          additionalCalendarDaysRequested: 0,
          items: [],
        }),
        updateMany: async ({ where }) => {
          if (where.currentStatus?.notIn?.includes(voStatus)) return { count: 0 };
          voStatus = 'APPROVED';
          return { count: 1 };
        },
      },
      project: {
        update: async () => { contractIncrements++; return {}; },
      },
    };
    return loadTs('src/app/api/projects/[id]/variation-orders/[voId]/approve/route.ts', {
      'next/server': { NextResponse: Response },
      '@/lib/prisma': { prisma: db },
      '@/lib/dal/auth': { verifyOperationalSession: async () => session },
      '@/lib/uboq/project-ownership': rlsStub,
    }).POST;
  };

  // Unauthenticated -> 401
  const postUnauth = makeVoRoute({ session: null });
  const r401 = await postUnauth({}, { params: Promise.resolve({ id: 'proj-1', voId: 'vo-1' }) });
  assert.equal(r401.status, 401);

  // Unauthorized role without grant -> 403
  const postDenied = makeVoRoute({ session: { userId: 'u-eng', role: 'SITE_ENGINEER', sessionVersion: 1 }, hasGrant: false });
  const r403 = await postDenied({}, { params: Promise.resolve({ id: 'proj-1', voId: 'vo-1' }) });
  assert.equal(r403.status, 403);

  // Authorized director -> first call 200 (1 increment), replay -> 409 (0 extra increments)
  const postOk = makeVoRoute({ session: { userId: 'u-dir', role: 'PROJECT_DIRECTOR', sessionVersion: 1 } });
  const r200 = await postOk({}, { params: Promise.resolve({ id: 'proj-1', voId: 'vo-1' }) });
  assert.equal(r200.status, 200);
  const rReplay = await postOk({}, { params: Promise.resolve({ id: 'proj-1', voId: 'vo-1' }) });
  assert.equal(rReplay.status, 409);
  assert.equal(contractIncrements, 1, 'Replay must never double-increment contractAmount');
});

// 2. P0-2: Material Issuance — Mandatory Auth, Cross-Slip Item Tampering Block & Reject Guard
test('P0-2: Material Issuance rejects unauthenticated calls, cross-slip item tampering, and rejecting RELEASED slips', async () => {
  const routes = {};
  const router = {
    get: (p, h) => { routes['GET ' + p] = h; },
    post: (p, h) => { routes['POST ' + p] = h; },
  };
  let slipStatus = 'PENDING';
  const db = {
    user: { findUnique: async () => ({ id: 'u-pm', role: 'PROJECT_MANAGER', status: 'ACTIVE' }) },
    materialIssuance: {
      findUnique: async () => ({
        id: 'slip-1',
        projectId: 'proj-1',
        status: slipStatus,
        items: [{ id: 'item-owned', issuanceId: 'slip-1', requestedQty: 10, releasedQty: 5, consolidatedBoqItemId: 'boq-1' }],
      }),
      updateMany: async ({ where, data }) => {
        if (where.status === 'PENDING' && slipStatus !== 'PENDING') return { count: 0 };
        if (where.status?.in && !where.status.in.includes(slipStatus)) return { count: 0 };
        slipStatus = data.status;
        return { count: 1 };
      },
    },
    $transaction: async (fn) => fn(db),
  };

  loadTs('apps/aws-backend/src/routes/issuance.ts', {
    express: { Router: () => router },
    '../lib/prismaRls': { backendPrisma: db },
    '../lib/aiValidation': { validateTransactionWithAI: async () => ({ validationStatus: 'APPROVED' }) },
    '../lib/uboq/backendResourceGuard': {
      assertBackendProjectAccess: async () => {},
      postBackendResourceLedgerDelta: async () => ({}),
      withBackendLockedAccountsTx: async () => {},
    },
  });

  const invoke = async (key, req) => {
    let status = 200;
    let body = null;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await routes[key](req, res);
    return { status, body };
  };

  // Unauthenticated reject -> 401
  const rUnauth = await invoke('POST /:id/reject', { params: { id: 'slip-1' }, headers: {}, body: {} });
  assert.equal(rUnauth.status, 401);

  // Cross-slip item tampering in /:id/process -> 403
  const rCross = await invoke('POST /:id/process', {
    params: { id: 'slip-1' },
    headers: { 'x-user-session': 'u-pm' },
    user: { id: 'u-pm', role: 'PROJECT_MANAGER' },
    body: { itemsData: [{ id: 'item-FROM-OTHER-SLIP', releasedQty: 5 }] },
  });
  assert.equal(rCross.status, 403);
  assert.match(rCross.body.error, /CROSS_SLIP_ITEM_DENIED/);

  // Rejecting an already RELEASED slip -> 409
  slipStatus = 'RELEASED';
  const rRejectReleased = await invoke('POST /:id/reject', {
    params: { id: 'slip-1' },
    headers: { 'x-user-session': 'u-pm' },
    user: { id: 'u-pm', role: 'PROJECT_MANAGER' },
    body: {},
  });
  assert.equal(rRejectReleased.status, 409);
});

// 3. P0-4: Subcontracting Payment Replay Protection & Mandatory Auth
test('P0-4: Subcontracting progressActions rejects unauthenticated calls and blocks payment replay', async () => {
  const routes = {};
  const router = { post: (p, h) => { routes[p] = h; } };
  let billingStatus = 'APPROVED_BY_PD';
  const createdPayments = [];

  const db = {
    $transaction: async (fn) => fn(db),
    subcontractBilling: {
      findUnique: async () => ({ id: 'sb-1', projectId: 'proj-1', status: billingStatus }),
      updateMany: async ({ where, data }) => {
        if (where.status !== billingStatus) return { count: 0 };
        billingStatus = data.status;
        return { count: 1 };
      },
    },
    subcontractPayment: {
      findFirst: async ({ where }) => createdPayments.find((p) => p.paymentRef === where.paymentRef) || null,
      create: async ({ data }) => { createdPayments.push(data); return { id: 'sp-1', ...data }; },
      updateMany: async () => ({ count: 1 }),
    },
  };

  loadTs('apps/aws-backend/src/routes/progressActions.ts', {
    express: { Router: () => router },
    '../lib/prismaRls': { backendPrisma: db },
    '../lib/uboq/backendResourceGuard': { assertBackendProjectAccess: async () => {} },
  });

  const call = async (path, req) => {
    let status = 200;
    let body = null;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await routes[path](req, res, () => {});
    return { status, body };
  };

  // Unauthenticated -> 401
  const rUnauth = await call('/endorseSubcontractPayment', { headers: {}, body: { billingId: 'sb-1', paymentData: { amount: 1000 } } });
  assert.equal(rUnauth.status, 401);

  // First endorse succeeds (APPROVED_BY_PD -> ENDORSED_FOR_PAYMENT); replay -> 409
  const authReq = {
    headers: { 'x-user-session': 'u-fin' },
    user: { id: 'u-fin', role: 'FINANCE' },
    body: { billingId: 'sb-1', paymentData: { amount: 50000, paymentMethod: 'BANK', paymentRef: 'REF-001', paidAt: '2026-12-12' } },
  };
  const r1 = await call('/endorseSubcontractPayment', authReq);
  assert.equal(r1.status, 200);
  const r2 = await call('/endorseSubcontractPayment', authReq);
  assert.equal(r2.status, 409);
  assert.equal(createdPayments.length, 1, 'Replay must create at most ONE SubcontractPayment');
});

// 4. P0-5 & P0-6: Financial Report Scoping, Profitability Billing/Collection Reconciliation, Legacy Doc Auth
test('P0-5 & P0-6: Financial reports scope payables to accessible projects, profitability reconciles PAID/CLEARED, legacy docs require auth', async () => {
  // 4a. ReportActions scopes PO aggregate by accessible projectIds
  const repRoutes = {};
  let poAggregateWhere = null;
  const repDb = {
    user: { findUnique: async () => ({ id: 'u-pm', role: 'PROJECT_MANAGER', status: 'ACTIVE' }) },
    project: { findMany: async () => [{ id: 'proj-assigned-1', name: 'P1', contractAmount: 1000000, status: 'ONGOING', expenses: [], projectCostLedgers: [{ netAmount: 250000 }] }] },
    purchaseOrder: {
      aggregate: async ({ where }) => { poAggregateWhere = where; return { _sum: { totalAmount: 120000 } }; },
    },
  };
  loadTs('apps/aws-backend/src/routes/reportActions.ts', {
    express: { Router: () => ({ post: (p, h) => { repRoutes[p] = h; } }) },
    '../lib/prismaRls': { backendPrisma: repDb },
  });

  let st = 200, bd = null;
  await repRoutes['/getFinancialReport']({ headers: {}, body: { sessionId: 'forged-admin' } }, { status(c) { st = c; return this; }, json(b) { bd = b; return this; } });
  assert.equal(st, 401, 'Forged body.sessionId without authenticated header must be rejected 401');

  st = 200;
  await repRoutes['/getFinancialReport']({ headers: { 'x-user-session': 'u-pm' }, user: { id: 'u-pm', role: 'PROJECT_MANAGER' }, body: {} }, { status(c) { st = c; return this; }, json(b) { bd = b; return this; } });
  assert.equal(st, 200);
  assert.deepEqual(poAggregateWhere.OR[0].mr.projectId.in, ['proj-assigned-1'], 'Unpaid POs must be scoped strictly to actor accessible projects');

  // 4b. Profitability reconciles APPROVED/PARTIALLY_PAID/PAID billings & CLEARED/PAID payments
  const profRoutes = {};
  const profDb = {
    awardedBOQItem: { findMany: async () => [{ id: 'b1', itemCode: 'A1', description: 'Work', totalCost: 1000000, revisedContractAmount: 1000000 }] },
    consolidatedBOQItem: { findMany: async () => [{ totalCost: 800000, revisedTotalCost: 800000 }] },
    projectCostLedger: { findMany: async () => [{ netAmount: 200000, awardedBoqItemId: 'b1' }] },
    commitmentLedger: { findMany: async () => [] },
    billing: {
      findMany: async ({ where }) => {
        assert.ok(where.status.in.includes('PAID') && where.status.in.includes('PARTIALLY_PAID') && where.status.in.includes('APPROVED'));
        return [{ currentBillingAmount: 500000, deductions: [{ netAmountDue: 440000 }] }];
      },
    },
    payment: {
      findMany: async ({ where }) => {
        assert.ok(where.paymentStatus.in.includes('CLEARED') && where.paymentStatus.in.includes('PAID'));
        return [{ amountPaid: 440000 }];
      },
    },
  };
  loadTs('apps/aws-backend/src/routes/profitabilityActions.ts', {
    express: { Router: () => ({ post: (p, h) => { profRoutes[p] = h; } }) },
    '../lib/prismaRls': { backendPrisma: profDb },
    '../lib/uboq/backendResourceGuard': { assertBackendProjectAccess: async () => {} },
  });
  st = 200;
  await profRoutes['/getProjectProfitability'](
    { headers: { 'x-user-session': 'u-pm' }, user: { id: 'u-pm', role: 'PROJECT_MANAGER' }, body: { projectId: 'proj-1' } },
    { status(c) { st = c; return this; }, json(b) { bd = b; return this; } }
  );
  assert.equal(st, 200);
  assert.equal(bd.data.cashFlow.totalBilled, 440000);
  assert.equal(bd.data.cashFlow.totalCollected, 440000);
  assert.equal(bd.data.cashFlow.uncollectedBilling, 0);

  // 4c. Legacy documents route rejects unauthenticated calls
  const docRoutes = {};
  loadTs('apps/aws-backend/src/routes/documentActions.ts', {
    express: { Router: () => ({ post: (p, h) => { docRoutes[p] = h; } }) },
    '../lib/prismaRls': { backendPrisma: { user: { findUnique: async () => null } } },
    '../lib/uboq/backendResourceGuard': { assertBackendProjectAccess: async () => {} },
    fs,
    path: require('node:path'),
  });
  st = 200;
  await docRoutes['/getAllDocuments']({ headers: {}, body: {} }, { status(c) { st = c; return this; }, json(b) { bd = b; return this; } });
  assert.equal(st, 401);
});

// 5. Full Persisted Lifecycle: Accomplishment -> Inspection -> Approval -> Progress Billing -> Approval -> Collection
test('End-to-End Persisted ERP Lifecycle: Accomplishment -> Inspection -> Approval -> Progress Billing -> Approval -> Collection', async () => {
  const state = {
    boq: {
      id: 'boq-1',
      projectId: 'proj-1',
      itemCode: 'A.1',
      description: 'Chiller Installation',
      category: 'HVAC',
      unit: 'units',
      quantity: 10,
      revisedContractQuantity: 10,
      combinedUnitCost: 100000,
      totalCost: 1000000,
      revisedContractAmount: 1000000,
      totalQuantityAccomplished: 0,
      totalBilledQuantity: 0,
    },
    accomplishments: new Map(),
    inspections: [],
    billings: new Map(),
    payments: [],
    lockSqlCalls: [],
  };

  let accSeq = 0;
  const db = {
    rolePermission: { findFirst: async () => null },
    $transaction: async (fn) => fn(db),
    $queryRaw: async (strings, ...vals) => {
      state.lockSqlCalls.push({ sql: strings.join('?'), vals });
      return [{ id: 'locked' }];
    },
    project: {
      findUnique: async () => ({
        id: 'proj-1',
        contractAmount: 1000000,
        retentionPercentage: 10,
        withholdingTaxPercentage: 2,
      }),
    },
    awardedBOQItem: {
      findMany: async () => [state.boq],
      update: async ({ data }) => { Object.assign(state.boq, data); return state.boq; },
    },
    inspection: {
      create: async ({ data }) => {
        const ins = { id: `ins-${state.inspections.length + 1}`, createdAt: new Date(), ...data };
        state.inspections.push(ins);
        return ins;
      },
    },
    accomplishment: {
      create: async ({ data }) => {
        const id = `acc-${++accSeq}`;
        const rec = {
          id,
          ...data,
          items: data.items.create.map((it, idx) => ({ id: `${id}-item-${idx}`, ...it, boqItem: state.boq })),
        };
        state.accomplishments.set(rec.id, rec);
        return rec;
      },
      findUnique: async ({ where }) => {
        const rec = state.accomplishments.get(where.id);
        if (!rec) return null;
        return {
          ...rec,
          items: rec.items.map((it) => ({
            ...it,
            boqItem: state.boq,
            inspections: state.inspections.filter((ins) => ins.accomplishmentItemId === it.id),
          })),
        };
      },
      findMany: async ({ where }) => [...state.accomplishments.values()].filter((a) => where.id.in.includes(a.id)),
      update: async ({ where, data }) => {
        const a = state.accomplishments.get(where.id);
        Object.assign(a, data);
        return a;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const a of state.accomplishments.values()) {
          const idOk = typeof where.id === 'string' ? a.id === where.id : where.id.in.includes(a.id);
          const statusOk = typeof where.status === 'string' ? a.status === where.status : where.status.in.includes(a.status);
          if (idOk && statusOk && a.projectId === where.projectId) {
            Object.assign(a, data);
            count++;
          }
        }
        return { count };
      },
    },
    accomplishmentItem: {
      update: async ({ where, data }) => {
        for (const a of state.accomplishments.values()) {
          const line = a.items.find((i) => i.id === where.id);
          if (line) { Object.assign(line, data); return line; }
        }
      },
      updateMany: async ({ where, data }) => {
        const a = state.accomplishments.get(where.accomplishmentId);
        if (!a) return { count: 0 };
        for (const line of a.items) Object.assign(line, data);
        return { count: a.items.length };
      },
    },
    billing: {
      findMany: async ({ where } = {}) =>
        [...state.billings.values()].filter((b) => {
          if (where?.status?.in) return where.status.in.includes(b.status);
          if (where?.status?.notIn) return !where.status.notIn.includes(b.status);
          return true;
        }),
      findUnique: async ({ where }) => {
        const b = state.billings.get(where.id);
        return b ? { ...b, payments: state.payments.filter((p) => p.billingId === b.id) } : null;
      },
      create: async ({ data }) => {
        const rec = {
          id: 'bill-1',
          ...data,
          deductions: [data.deductions.create],
          items: data.items.create,
          payments: [],
        };
        state.billings.set(rec.id, rec);
        return rec;
      },
      update: async ({ where, data }) => {
        const b = state.billings.get(where.id);
        Object.assign(b, data);
        return b;
      },
      updateMany: async ({ where, data }) => {
        const b = state.billings.get(where.id);
        if (!b || !where.status.in.includes(b.status)) return { count: 0 };
        Object.assign(b, data);
        return { count: 1 };
      },
    },
    payment: {
      create: async ({ data }) => {
        const p = { id: `pay-${state.payments.length + 1}`, ...data };
        state.payments.push(p);
        return p;
      },
    },
  };

  let activeActor = { userId: 'u-pm', role: 'PROJECT_MANAGER', name: 'PM Lead', sessionVersion: 1 };
  const commonDeps = {
    'next/cache': { revalidatePath: () => {} },
    '@/lib/prisma': { prisma: db },
    '@/lib/dal/auth': { verifyOperationalSession: async () => activeActor },
    '@/lib/uboq/project-ownership': rlsStub,
  };

  const accMod = loadTs('src/app/actions/projectAccomplishmentActions.ts', commonDeps);
  const billMod = loadTs('src/app/actions/progressBillingActions.ts', commonDeps);
  const collSvc = loadTs('src/services/collectionService.ts', commonDeps);

  // Step 1: Submit real Accomplishment (4 of 10 units = PHP 400,000)
  const sub = await accMod.submitProjectAccomplishmentAction({
    projectId: 'proj-1',
    billingPeriod: 'Month 1',
    accomplishmentDate: '2026-12-12',
    items: [{ boqItemId: 'boq-1', currentQuantityClaimed: 4 }],
  });
  assert.equal(sub.success, true);
  assert.equal(sub.totalClaimedAmount, 400000);
  assert.equal(state.accomplishments.get('acc-1').status, 'SUBMITTED');

  // Step 2a: Approval WITHOUT field inspection evidence MUST FAIL (never fabricate inspectionStatus='VERIFIED')
  const appWithoutInspection = await accMod.approveProjectAccomplishmentAction('acc-1');
  assert.equal(appWithoutInspection.success, false);
  assert.match(appWithoutInspection.error, /INSPECTION_EVIDENCE_REQUIRED/);
  // Reset simulated status rollback after thrown transaction
  state.accomplishments.get('acc-1').status = 'SUBMITTED';

  // Step 2b: Record genuine field Inspection via QA/QC Inspector -> unlocks approval
  activeActor = { userId: 'u-qa', role: 'QA_QC_ENGINEER', name: 'QA Inspector', sessionVersion: 1 };
  const insp = await accMod.recordAccomplishmentInspectionAction({
    accomplishmentId: 'acc-1',
    inspectorName: 'Engr. QA Inspector',
    inspectionFindings: 'Physical installation verified on site.',
  });
  assert.equal(insp.success, true);
  assert.equal(state.inspections.length, 1);
  assert.equal(state.accomplishments.get('acc-1').status, 'FOR_REVIEW');

  // Step 2c: Approve Accomplishment as PM -> updates AwardedBOQItem earned progress (40%) with FOR UPDATE row lock
  activeActor = { userId: 'u-pm', role: 'PROJECT_MANAGER', name: 'PM Lead', sessionVersion: 1 };
  const appAcc = await accMod.approveProjectAccomplishmentAction('acc-1');
  assert.equal(appAcc.success, true);
  assert.equal(state.boq.totalQuantityAccomplished, 4);
  assert.equal(state.boq.percentageAccomplished, 40);
  assert.equal(state.boq.amountAccomplished, 400000);
  assert.ok(
    state.lockSqlCalls.some((c) => /AwardedBOQItem/.test(c.sql) && /FOR UPDATE/.test(c.sql)),
    'Approval must lock AwardedBOQItem rows FOR UPDATE'
  );

  // Step 3: Generate Progress Billing as Billing Engineer (preparation role) -> SUBMITTED (not yet approved!)
  activeActor = { userId: 'u-be', role: 'BILLING_ENGINEER', name: 'Billing Engr', sessionVersion: 1 };
  const genBill = await billMod.generateProgressBillingAction({
    projectId: 'proj-1',
    accomplishmentIds: ['acc-1'],
  });
  assert.equal(genBill.success, true);
  assert.equal(genBill.grossBilling, 400000);
  assert.equal(genBill.netAmountDue, 352000);
  assert.equal(state.accomplishments.get('acc-1').status, 'BILLED');
  assert.equal(state.billings.get('bill-1').status, 'SUBMITTED');

  // Attempting to double-bill the same accomplishment MUST FAIL!
  const doubleBill = await billMod.generateProgressBillingAction({
    projectId: 'proj-1',
    accomplishmentIds: ['acc-1'],
  });
  assert.equal(doubleBill.success, false);
  assert.match(doubleBill.error, /BILLING_DUPLICATE_OR_UNAPPROVED/);

  // RBAC segregation: Billing Engineer (creator) CANNOT approve their own billing!
  const selfApprove = await billMod.approveProgressBillingAction('bill-1');
  assert.equal(selfApprove.success, false);
  assert.match(selfApprove.error, /Forbidden/i);

  // Unapproved (SUBMITTED) billing MUST NOT appear in receivables OR accept collections!
  const finActor = { userId: 'u-fin', role: 'FINANCE', sessionVersion: 1 };
  const unapprovedReceivables = await collSvc.fetchOutstandingReceivables(finActor);
  assert.equal(unapprovedReceivables.length, 0, 'SUBMITTED unapproved billings must not appear in outstanding receivables');
  await assert.rejects(
    () => collSvc.recordCollection('bill-1', 100000, new Date('2026-12-12'), 'BANK-PREMATURE', 'CHK-0', 'OR-0', null, null, finActor),
    /INVALID_BILLING_STATUS/
  );

  // Step 4: Approve Billing as PM/Finance -> flows cleanly to Collections
  activeActor = { userId: 'u-pm', role: 'PROJECT_MANAGER', name: 'PM Lead', sessionVersion: 1 };
  const appBill = await billMod.approveProgressBillingAction('bill-1');
  assert.equal(appBill.success, true);
  assert.equal(state.billings.get('bill-1').status, 'APPROVED');

  const approvedReceivables = await collSvc.fetchOutstandingReceivables(finActor);
  assert.equal(approvedReceivables.length, 1);

  // Step 5: Record Collection (partial then final, with duplicate-reference protection & PAID status!)
  const p1 = await collSvc.recordCollection('bill-1', 200000, new Date('2026-12-12'), 'BANK-REF-100', 'CHK-1', 'OR-100', null, null, finActor);
  assert.equal(p1.paymentStatus, 'PAID');
  assert.equal(state.billings.get('bill-1').status, 'PARTIALLY_PAID');

  // Duplicate payment reference MUST BE BLOCKED!
  await assert.rejects(
    () => collSvc.recordCollection('bill-1', 100000, new Date('2026-12-12'), 'BANK-REF-100', 'CHK-2', 'OR-101', null, null, finActor),
    /DUPLICATE_COLLECTION_POSTING/
  );

  // Final balance payment marks billing PAID!
  await collSvc.recordCollection('bill-1', 152000, new Date('2026-12-12'), 'BANK-REF-101', 'CHK-3', 'OR-102', null, null, finActor);
  assert.equal(state.billings.get('bill-1').status, 'PAID');
  assert.equal(state.payments.length, 2);
});

// 6. PR #33 Security Review Hardening: Reject Capability, Duplicate BOQ Claims, Billing Create RBAC & Concurrent Qty Serialization
test('PR #33 Hardening: blocks non-approver rejection, duplicate BOQ rows, unauthorized billing creation, and concurrent over-claim approval', async () => {
  const boq = {
    id: 'boq-1',
    projectId: 'proj-1',
    itemCode: 'A.1',
    description: 'Ductwork',
    category: 'HVAC',
    quantity: 10,
    revisedContractQuantity: 10,
    totalCost: 100000,
    revisedContractAmount: 100000,
    combinedUnitCost: 10000,
    totalQuantityAccomplished: 6,
  };
  const accMap = new Map([
    [
      'acc-dup',
      {
        id: 'acc-dup',
        projectId: 'proj-1',
        status: 'SUBMITTED',
        remarks: null,
        items: [
          {
            id: 'i-1',
            boqItemId: 'boq-1',
            currentQuantityClaimed: 5,
            boqItem: boq,
            inspections: [
              { id: 'ins-1', approvalStatus: 'APPROVED', actualQuantityVerified: 5, dateInspected: new Date(), inspectorName: 'QA' },
            ],
          },
        ],
      },
    ],
  ]);

  let currentActor = { userId: 'u-eng', role: 'SITE_ENGINEER', sessionVersion: 1 };
  const db = {
    rolePermission: { findFirst: async () => null },
    projectUserAssignment: { findFirst: async () => ({ projectRole: 'MEMBER', accessLevel: 'WRITE' }) },
    $transaction: async (fn) => fn(db),
    $queryRaw: async () => [{ id: 'boq-1' }],
    awardedBOQItem: {
      findMany: async () => [boq],
      update: async ({ data }) => { Object.assign(boq, data); return boq; },
    },
    accomplishment: {
      findUnique: async ({ where }) => accMap.get(where.id) || null,
      updateMany: async ({ where, data }) => {
        const a = accMap.get(where.id);
        if (!a || !where.status.in.includes(a.status)) return { count: 0 };
        Object.assign(a, data);
        return { count: 1 };
      },
    },
    accomplishmentItem: { updateMany: async () => ({ count: 1 }) },
  };

  const deps = {
    'next/cache': { revalidatePath: () => {} },
    '@/lib/prisma': { prisma: db },
    '@/lib/dal/auth': { verifyOperationalSession: async () => currentActor },
    '@/lib/uboq/project-ownership': rlsStub,
  };

  const accMod = loadTs('src/app/actions/projectAccomplishmentActions.ts', deps);
  const billMod = loadTs('src/app/actions/progressBillingActions.ts', deps);

  // 1. Duplicate boqItemId rows in one submission MUST be rejected (prevents evading aggregate limit)
  const dupRes = await accMod.submitProjectAccomplishmentAction({
    projectId: 'proj-1',
    billingPeriod: 'Month 2',
    accomplishmentDate: '2026-12-12',
    items: [
      { boqItemId: 'boq-1', currentQuantityClaimed: 3 },
      { boqItemId: 'boq-1', currentQuantityClaimed: 3 },
    ],
  });
  assert.equal(dupRes.success, false);
  assert.match(dupRes.error, /DUPLICATE_BOQ_ITEM_CLAIM/);

  // 2. Non-approver (SITE_ENGINEER) CANNOT reject another user's accomplishment claim
  const rejDenied = await accMod.rejectProjectAccomplishmentAction('acc-dup', 'unauthorized reject');
  assert.equal(rejDenied.success, false);
  assert.match(rejDenied.error, /FORBIDDEN/i);
  assert.equal(accMap.get('acc-dup').status, 'SUBMITTED');

  // 3. Unauthorized role (WAREHOUSEMAN) CANNOT create progress billings
  currentActor = { userId: 'u-wh', role: 'WAREHOUSEMAN', sessionVersion: 1 };
  const billDenied = await billMod.generateProgressBillingAction({
    projectId: 'proj-1',
    accomplishmentIds: ['acc-dup'],
  });
  assert.equal(billDenied.success, false);
  assert.match(billDenied.error, /FORBIDDEN/i);

  // 4. Concurrent over-claim protection: boq already has 6/10 accomplished, approving 5/10 (total 11 > 10) MUST FAIL!
  currentActor = { userId: 'u-pm', role: 'PROJECT_MANAGER', sessionVersion: 1 };
  const overClaim = await accMod.approveProjectAccomplishmentAction('acc-dup');
  assert.equal(overClaim.success, false);
  assert.match(overClaim.error, /exceed 100% contract quantity/i);
});


// 7. V1.1 Residual Integration Fixes: Executive Overview/Portfolio PARTIALLY_PAID & Active Scoping + Defect 01/02 Edge Cases
test('V1.1 Residual Integration: executiveActions reconciles PARTIALLY_PAID/ACTIVE/managerId and Defect 01/02 edge cases fail closed', async () => {
  // 7a. Executive Actions scoping & PARTIALLY_PAID billing inclusion (no SUBMITTED inflation)
  const execRoutes = {};
  let capturedOverviewWhere = null;
  let capturedOverviewBillingWhere = null;
  const execDb = {
    user: { findUnique: async () => ({ id: 'u-pm', role: 'PROJECT_MANAGER', status: 'ACTIVE', lockedUntil: null }) },
    role: {
      findFirst: async () => ({
        roleCode: 'PROJECT_MANAGER',
        roleName: 'PROJECT_MANAGER',
        isActive: true,
        rolePermissions: [{ moduleName: 'PROJECT_MANAGEMENT', canView: true }],
      }),
    },
    userRole: { findMany: async () => [] },
    project: {
      findMany: async ({ where, select }) => {
        capturedOverviewWhere = where;
        capturedOverviewBillingWhere = select?.billings?.where;
        return [
          {
            id: 'proj-plan',
            contractAmount: 1000000,
            variationOrders: [],
            billings: [
              {
                currentBillingAmount: 400000,
                deductions: [{ netAmountDue: 352000 }],
                payments: [{ amountPaid: 200000 }],
              },
            ],
            expenses: [{ netAmount: 50000 }],
            payrolls: [{ netPay: 25000 }],
            subcontractBillings: [],
            materialRequests: [],
            _count: { projectValidations: 0 },
          },
        ];
      },
    },
  };

  loadTs('apps/aws-backend/src/routes/executiveActions.ts', {
    express: { Router: () => ({ post: (p, h) => { execRoutes[p] = h; } }) },
    '../lib/prismaRls': { backendPrisma: execDb },
  });

  let status = 200;
  let body = null;
  await execRoutes['/getCompanyOverview'](
    { headers: { 'x-user-session': 'u-pm' }, user: { id: 'u-pm', role: 'PROJECT_MANAGER' }, body: {} },
    { status(c) { status = c; return this; }, json(b) { body = b; return this; } }
  );
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.deepEqual([...capturedOverviewBillingWhere.status.in], ['APPROVED', 'PARTIALLY_PAID', 'PAID']);
  assert.ok(capturedOverviewWhere.status.in.includes('PLANNING'), 'PLANNING projects must be included');
  assert.ok(
    Array.isArray(capturedOverviewWhere.OR) && capturedOverviewWhere.OR.some((c) => c.managerId === 'u-pm'),
    'Non-admin executive scoping must include managerId and case-insensitive ACTIVE/active assignments'
  );
  assert.equal(body.data.totalBilledAmount, 400000);
  assert.equal(body.data.totalCollectedAmount, 200000);
  assert.equal(body.data.totalOutstandingReceivables, 152000, 'Receivables must deduct retention/WHT net due minus collected');

  // 7b. Defect 01 edge cases: zero/negative payment, overcollection, and collecting on PAID billing rejected
  const collDb = {
    rolePermission: { findFirst: async () => ({ id: 'grant' }) },
    $transaction: async (fn) => fn(collDb),
    $queryRaw: async () => [{ id: 'b-paid' }],
    billing: {
      findUnique: async ({ where }) =>
        where.id === 'b-paid'
          ? { id: 'b-paid', projectId: 'proj-1', status: 'PAID', currentBillingAmount: 100000, deductions: [{ netAmountDue: 100000 }], payments: [{ amountPaid: 100000 }] }
          : { id: 'b-app', projectId: 'proj-1', status: 'APPROVED', currentBillingAmount: 100000, deductions: [{ netAmountDue: 100000 }], payments: [] },
    },
  };
  const collSvc = loadTs('src/services/collectionService.ts', {
    '@/lib/prisma': { prisma: collDb },
    '@/lib/uboq/project-ownership': rlsStub,
  });
  const finActor = { userId: 'u-fin', role: 'FINANCE', sessionVersion: 1 };
  await assert.rejects(() => collSvc.recordCollection('b-app', 0, new Date(), 'R1', null, null, null, null, finActor), /positive number/i);
  await assert.rejects(() => collSvc.recordCollection('b-app', -50, new Date(), 'R2', null, null, null, null, finActor), /positive number/i);
  await assert.rejects(() => collSvc.recordCollection('b-paid', 1000, new Date(), 'R3', null, null, null, null, finActor), /INVALID_BILLING_STATUS/);
  await assert.rejects(() => collSvc.recordCollection('b-app', 150000, new Date(), 'R4', null, null, null, null, finActor), /exceeds the net amount due/i);
});
