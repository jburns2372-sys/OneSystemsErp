'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function transpileAndLoad(filePath, deps) {
  const exports = {};
  const moduleObj = { exports };
  const compiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  vm.runInNewContext(
    compiled.outputText,
    {
      exports,
      module: moduleObj,
      console,
      Date,
      Math,
      Number,
      String,
      Object,
      Array,
      Set,
      Map,
      Error,
      Promise,
      JSON,
      require: (name) => {
        if (Object.hasOwn(deps, name)) return deps[name];
        throw new Error('Unmocked dep in ' + filePath + ': ' + name);
      },
    },
    { filename: filePath }
  );
  return moduleObj.exports;
}

function createMockExpress() {
  const routes = [];
  function Router() {
    const r = {};
    for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
      r[method] = (path, handler) => routes.push({ method, path, handler });
    }
    r.use = () => {};
    return r;
  }
  async function invoke(method, path, reqOverrides = {}) {
    const found = routes.find((rt) => rt.method === method && rt.path === path);
    if (!found) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
    let statusCode = 200;
    let body = null;
    const res = {
      status(code) {
        statusCode = code;
        return res;
      },
      json(payload) {
        body = payload;
        return res;
      },
    };
    const req = {
      headers: {},
      body: {},
      params: {},
      query: {},
      ...reqOverrides,
    };
    await found.handler(req, res);
    return { status: statusCode, body };
  }
  return { Router, invoke };
}

test('Static audit: M12 equipment, M11 payroll, M07 pettyCash & paymentBatch have ZERO raw new PrismaClient() and ZERO x-simulated-role trust', () => {
  const files = [
    'apps/aws-backend/src/routes/equipment.ts',
    'apps/aws-backend/src/routes/payroll.ts',
    'apps/aws-backend/src/routes/pettyCashActions.ts',
    'apps/aws-backend/src/routes/paymentBatchActions.ts',
  ];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/new\s+PrismaClient\s*\(/.test(src), `${f} must not instantiate raw PrismaClient`);
    assert.ok(!/req\.headers\['x-simulated-role'\]/.test(src), `${f} must never trust x-simulated-role header`);
  }
});

test('M12 Equipment: Enforces DB role auth (ignores x-simulated-role), isolates projects/workers/deployments, blocks cross-project mutations', async () => {
  const capturedPermCalls = [];
  const capturedQueries = [];

  const mockPrisma = {
    user: {
      findUnique: async ({ where }) =>
        where.id === 'u-pm-a'
          ? { id: 'u-pm-a', role: 'PROJECT_MANAGER', status: 'ACTIVE', lockedUntil: null }
          : where.id === 'u-admin'
            ? { id: 'u-admin', role: 'SUPER_ADMIN', status: 'ACTIVE', lockedUntil: null }
            : null,
    },
    project: {
      findMany: async (args) => {
        capturedQueries.push({ model: 'project', args });
        if (args?.where?.OR) return [{ id: 'proj-A' }];
        return [{ id: 'proj-A', name: 'Project A' }];
      },
    },
    equipment: {
      findMany: async (args) => {
        capturedQueries.push({ model: 'equipment', args });
        return [{ id: 'eq-1', code: 'EQ-01', name: 'Crane A' }];
      },
    },
    worker: {
      findMany: async (args) => {
        capturedQueries.push({ model: 'worker', args });
        return [{ id: 'w-1', firstName: 'Juan', lastName: 'Dela Cruz' }];
      },
    },
    equipmentDeployment: {
      findMany: async () => [],
      findUnique: async ({ where }) =>
        where.id === 'dep-B' ? { id: 'dep-B', projectId: 'proj-B', equipmentId: 'eq-2' } : null,
      create: async ({ data }) => ({ id: 'dep-new', ...data }),
    },
  };

  const scopeMod = transpileAndLoad('apps/aws-backend/src/lib/erpModuleScope.ts', {
    './prismaRls': { backendPrisma: mockPrisma },
    './permissions': {
      requirePermission: async (uid, mod, act, sim) => {
        capturedPermCalls.push({ uid, mod, act, sim });
      },
    },
  });

  const exp = createMockExpress();
  transpileAndLoad('apps/aws-backend/src/routes/equipment.ts', {
    express: { Router: exp.Router },
    '../lib/prismaRls': { backendPrisma: mockPrisma },
    '../lib/erpModuleScope': scopeMod,
  });

  // 1. Unauthenticated -> 401
  const r401 = await exp.invoke('get', '/list', { headers: {} });
  assert.equal(r401.status, 401);

  // 2. Spoofed x-simulated-role='SUPER_ADMIN' is IGNORED and PM-A's queries are restricted to proj-A
  const rList = await exp.invoke('get', '/list', {
    headers: { 'x-user-session': 'u-pm-a', 'x-simulated-role': 'SUPER_ADMIN' },
  });
  assert.equal(rList.status, 200);
  assert.equal(capturedPermCalls[0].sim, undefined, 'x-simulated-role must never be forwarded to requirePermission');
  const eqListQuery = capturedQueries.find((q) => q.model === 'equipment');
  assert.deepEqual(Array.from(eqListQuery.args.where.deployments.some.projectId.in), ['proj-A']);

  // 3. Deployment options filters BOTH projects and workers strictly to proj-A
  const rOpts = await exp.invoke('get', '/deployment/options', { headers: { 'x-user-session': 'u-pm-a' } });
  assert.equal(rOpts.status, 200);
  const workerQuery = capturedQueries.find((q) => q.model === 'worker');
  assert.deepEqual(Array.from(workerQuery.args.where.projectId.in), ['proj-A']);

  // 4. Cross-project deployment request into proj-B -> 403 PROJECT_ACCESS_DENIED
  const rCrossReq = await exp.invoke('post', '/deployment/request', {
    headers: { 'x-user-session': 'u-pm-a' },
    body: { equipmentId: 'eq-1', projectId: 'proj-B', targetDate: '2026-12-15' },
  });
  assert.equal(rCrossReq.status, 403);
  assert.equal(rCrossReq.body.code, 'PROJECT_ACCESS_DENIED');

  // 5. Cross-project deployment status update on dep-B -> 403 PROJECT_ACCESS_DENIED
  const rCrossStatus = await exp.invoke('put', '/deployment/:id/status', {
    headers: { 'x-user-session': 'u-pm-a' },
    params: { id: 'dep-B' },
    body: { newStatus: 'APPROVED' },
  });
  assert.equal(rCrossStatus.status, 403);
  assert.equal(rCrossStatus.body.code, 'PROJECT_ACCESS_DENIED');

  // 6. Non-global user cannot create master fleet equipment -> 403
  const rCreateDeny = await exp.invoke('post', '/create', {
    headers: { 'x-user-session': 'u-pm-a' },
    body: { code: 'EQ-99', name: 'Rogue Crane', category: 'HEAVY' },
  });
  assert.equal(rCreateDeny.status, 403);
  assert.equal(rCreateDeny.body.code, 'EQUIPMENT_GLOBAL_CREATE_REQUIRED');
});

test('M07 Petty Cash & Payment Batches: Blocks unauthenticated, spoofed body.userId, and cross-project mutations', async () => {
  const mockPrisma = {
    user: {
      findUnique: async ({ where }) =>
        where.id === 'u-site-a'
          ? { id: 'u-site-a', role: 'SITE_ADMIN', status: 'ACTIVE', lockedUntil: null }
          : null,
    },
    project: {
      findMany: async () => [{ id: 'proj-A' }],
    },
    pettyCashAccount: {
      findUnique: async ({ where }) => (where.id === 'acc-B' ? { id: 'acc-B', projectId: 'proj-B', currentBalance: 5000 } : null),
      create: async ({ data }) => ({ id: 'acc-new', ...data }),
    },
    payrollPeriod: {
      findUnique: async ({ where }) => (where.id === 'per-B' ? { id: 'per-B', projectId: 'proj-B', isLocked: true, payrolls: [] } : null),
    },
  };

  const scopeMod = transpileAndLoad('apps/aws-backend/src/lib/erpModuleScope.ts', {
    './prismaRls': { backendPrisma: mockPrisma },
    './permissions': { requirePermission: async () => {} },
  });

  // Petty Cash route checks
  const expPc = createMockExpress();
  transpileAndLoad('apps/aws-backend/src/routes/pettyCashActions.ts', {
    express: { Router: expPc.Router },
    '../lib/prismaRls': { backendPrisma: mockPrisma },
    '../lib/aiValidation': { validateTransactionWithAI: async () => ({ validationStatus: 'PASS' }) },
    '../lib/erpModuleScope': scopeMod,
  });

  const pcUnauth = await expPc.invoke('post', '/createPettyCashAccount', { body: { projectId: 'proj-A', accountName: 'Site A', fundLimit: 10000 } });
  assert.equal(pcUnauth.status, 401);

  const pcCrossProj = await expPc.invoke('post', '/logPettyCashExpense', {
    headers: { 'x-user-session': 'u-site-a' },
    body: { accountId: 'acc-B', amount: 500, date: '2026-12-12' },
  });
  assert.equal(pcCrossProj.status, 403);
  assert.equal(pcCrossProj.body.code, 'PROJECT_ACCESS_DENIED');

  // Payment Batch route checks
  const expPb = createMockExpress();
  transpileAndLoad('apps/aws-backend/src/routes/paymentBatchActions.ts', {
    express: { Router: expPb.Router },
    '../lib/prismaRls': { backendPrisma: mockPrisma },
    '../lib/workflow': { submitTransaction: async () => {} },
    '../lib/erpModuleScope': scopeMod,
  });

  // Spoofed body.userId !== x-user-session -> 403 FORBIDDEN_ACTOR_MISMATCH
  const pbSpoof = await expPb.invoke('post', '/generatePaymentBatch', {
    headers: { 'x-user-session': 'u-site-a' },
    body: { periodId: 'per-B', paymentMethodType: 'GCASH', payrollBankAccountId: 'bank-1', userId: 'u-admin' },
  });
  assert.equal(pbSpoof.status, 403);
  assert.equal(pbSpoof.body.code, 'FORBIDDEN_ACTOR_MISMATCH');

  // Cross-project payroll period batch -> 403 PROJECT_ACCESS_DENIED
  const pbCross = await expPb.invoke('post', '/generatePaymentBatch', {
    headers: { 'x-user-session': 'u-site-a' },
    body: { periodId: 'per-B', paymentMethodType: 'GCASH', payrollBankAccountId: 'bank-1', userId: 'u-site-a' },
  });
  assert.equal(pbCross.status, 403);
  assert.equal(pbCross.body.code, 'PROJECT_ACCESS_DENIED');
});
