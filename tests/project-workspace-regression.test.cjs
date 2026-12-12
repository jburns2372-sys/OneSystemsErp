// Run with node --test tests/project-workspace-regression.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  const imports = name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name);
  new Function('exports', 'require', code)(exports, imports);
  return exports;
}

test('summary distinguishes denied counts, missing contract and true zeros', async () => {
  const denied = new Set(['worker', 'expense']);
  const prisma = new Proxy({}, {
    get: (_, name) => ({
      findUnique: async () => ({ contractAmount: 0 }),
      findMany: async () => {
        if (denied.has(name)) throw Error('42501');
        return [];
      },
      count: async () => {
        if (denied.has(name)) throw Error('permission denied');
        return 0;
      },
    }),
  });
  const summary = load('src/app/projects/[id]/ProjectSummaryTab.tsx', {
    '@/lib/prisma': { prisma }, './ProjectTimelineEditor': () => null,
    'lucide-react': new Proxy({}, { get: () => () => null }),
    react: React,
  }).default;
  const render = async () => renderToStaticMarkup(await summary({ projectId: 'qa' }))
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const restricted = await render();
  assert.match(restricted, /Active Site Workers Unavailable/);
  assert.match(restricted, /Actual Cost to Date Unavailable/);
  assert.match(restricted, /Revised Contract Value Pending/);
  denied.clear();
  assert.match(await render(), /Active Site Workers 0/);
});

test('status write needs verified session, valid status, permission and scoped ownership', async () => {
  const { resolveAuthorizationAction } = load('src/lib/authorizationActions.ts');
  let session = null;
  let allowed = false;
  let owner = false;
  let scoped = false;
  const writes = [];
  const { PUT } = load('src/app/api/projects/[id]/route.ts', {
    'next/server': { NextResponse: Response }, 'next/headers': {},
    '@/lib/dal/auth': { verifyOperationalSession: async () => session },
    '@/lib/permissions': { hasPermission: async (id, module, action) =>
      allowed && id === 'u' && module === 'PROJECT_MANAGEMENT' &&
      resolveAuthorizationAction(action) === 'canEditDraft' },
    '@/lib/uboq/project-ownership': {
      withUboqRlsContext: async (context, callback) => {
        assert.deepEqual(context, { userId: 'u', sessionVersion: 2, projectId: 'qa' });
        scoped = true;
        try { return await callback(); } finally { scoped = false; }
      },
      assertProjectGraphOwnership: async () => {
        assert.ok(scoped);
        if (!owner) throw Error('UBOQ_PBAC_PROJECT_ACCESS_DENIED');
      },
    },
    '@/lib/prisma': { prisma: { project: { update: async data => {
      assert.ok(scoped);
      writes.push(data);
      return data;
    } } } },
  });
  const put = async status => (await PUT({ json: async () => ({ status }) },
    { params: Promise.resolve({ id: 'qa' }) })).status;
  assert.equal(await put('ACTIVE'), 401);
  session = { userId: 'u', sessionVersion: 2 };
  assert.equal(await put('UNKNOWN'), 400);
  assert.equal(await put('ACTIVE'), 403);
  allowed = true;
  assert.equal(await put('ACTIVE'), 403);
  owner = true;
  assert.equal(await put('CANCELLED'), 403);
  assert.equal(await put('ACTIVE'), 200);
  assert.deepEqual(writes, [{ where: { id: 'qa' }, data: { status: 'ACTIVE' } }]);
});
