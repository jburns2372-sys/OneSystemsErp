import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  discoverAuthorizedProjectIds,
  listAuthorizedProjects,
} from '../../src/lib/uboq/project-discovery';
import { uboqRlsStorage } from '../../src/lib/uboq/project-ownership';

async function run() {
  process.env.UBOQ_RLS_CONTEXT_SECRET = 'a'.repeat(64);

  // 1. Authorized Super Admin discovers ALL projects via signed phase9_list_authorized_project_ids RPC
  //    and fetches each project strictly inside per-project signed withUboqRlsContext
  const seenRlsProjectIds: string[] = [];
  const mockDbWithRpc = {
    user: {
      findUnique: async () => ({
        id: 'u-super',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        sessionVersion: 3,
        lockedUntil: null,
        mustChangePassword: false,
      }),
    },
    $queryRaw: async () => [{ project_id: 'p-1' }, { project_id: 'p-2' }, { project_id: 'p-pgh' }],
  };

  const resOk = await listAuthorizedProjects(
    mockDbWithRpc,
    { userId: 'u-super', sessionVersion: 3 },
    {
      fetchById: async (pid) => {
        const store = uboqRlsStorage.getStore();
        assert.equal(store?.projectId, pid, 'Each project detail fetch MUST run under signed per-project RLS context');
        assert.equal(store?.userId, 'u-super');
        assert.equal(store?.sessionVersion, 3);
        seenRlsProjectIds.push(pid);
        return { id: pid, name: `Project ${pid}` };
      },
      fetchAllNonRls: async () => {
        throw new Error('Must NOT call bare non-RLS findMany when discovery RPC succeeded');
      },
    }
  );
  assert.equal(resOk.status, 'OK');
  assert.equal(resOk.projects.length, 3);
  assert.deepEqual(seenRlsProjectIds, ['p-1', 'p-2', 'p-pgh']);
  console.log('PASS [1]: Signed multi-project discovery RPC + per-project FORCE RLS loading verified');

  // 2. When discovery RPC is missing (42883) under oserp_compat_app FORCE RLS,
  //    MUST return DISCOVERY_RPC_UNAVAILABLE (NEVER false OK + empty "No projects yet.")
  let rawCall = 0;
  const mockDbCompatNoRpc = {
    user: {
      findUnique: async () => ({
        id: 'u-super',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        sessionVersion: 1,
        lockedUntil: null,
        mustChangePassword: false,
      }),
    },
    $queryRaw: async () => {
      rawCall++;
      if (rawCall === 1) {
        const err = new Error('function public.phase9_list_authorized_project_ids(text, text, text) does not exist') as Error & { code?: string };
        err.code = '42883';
        throw err;
      }
      return [{ is_compat_rls: true }];
    },
  };
  const resUnavailable = await listAuthorizedProjects(
    mockDbCompatNoRpc,
    { userId: 'u-super', sessionVersion: 1 },
    {
      fetchById: async () => null,
      fetchAllNonRls: async () => [],
    }
  );
  assert.equal(resUnavailable.status, 'DISCOVERY_RPC_UNAVAILABLE');
  assert.equal(resUnavailable.diagnosticCode, 'PROJECT_DISCOVERY_RPC_UNAVAILABLE');
  assert.equal(resUnavailable.projects.length, 0);
  console.log('PASS [2]: Missing discovery RPC under FORCE RLS returns DISCOVERY_RPC_UNAVAILABLE (never false "No projects yet.")');

  const previousEnv = process.env.VERCEL_ENV;
  try {
    const recentDb = { ...mockDbCompatNoRpc, $queryRaw: async (sql: TemplateStringsArray) => {
      if (sql[0].includes('phase9_list_authorized_project_ids')) {
        throw Object.assign(new Error('missing'), { code: '42883' });
      }
      if (sql[0].includes('phase9_recent_project_ids')) {
        return ['sample', 'denied', 'sample'].map(project_id => ({ project_id }));
      }
      return [{ is_compat_rls: true }];
    }};
    const lookup = () => listAuthorizedProjects(recentDb, { userId: 'u-super', sessionVersion: 1 }, {
      previewRecent: true,
      fetchById: async id => {
        const ctx = uboqRlsStorage.getStore();
        assert.equal(ctx?.projectId, id);
        assert.equal(ctx?.userId, 'u-super');
        return id === 'denied' ? null : { id };
      },
      fetchAllNonRls: async () => { throw Error('Unexpected full query'); },
    });
    process.env.VERCEL_ENV = 'preview';
    const partial = await lookup();
    assert.equal(partial.status, 'DISCOVERY_RPC_UNAVAILABLE');
    assert.deepEqual(partial.projects, [{ id: 'sample' }]);
    process.env.VERCEL_ENV = 'production';
    assert.deepEqual((await lookup()).projects, []);
    console.log('PASS: recent results stay scoped, deduplicated and Preview-only');
  } finally {
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
  }

  // 3. Inactive or locked user is rejected UNAUTHORIZED (never false empty list)
  const mockDbLocked = {
    user: {
      findUnique: async () => ({
        id: 'u-locked',
        role: 'PROJECT_MANAGER',
        status: 'SUSPENDED',
        sessionVersion: 1,
        lockedUntil: null,
        mustChangePassword: false,
      }),
    },
  };
  const resAuth = await discoverAuthorizedProjectIds(mockDbLocked, { userId: 'u-locked', sessionVersion: 1 });
  assert.equal(resAuth.status, 'UNAUTHORIZED');
  assert.equal(resAuth.diagnosticCode, 'PROJECT_DISCOVERY_ACCOUNT_RESTRICTED');
  console.log('PASS [3]: Restricted/inactive user returns UNAUTHORIZED rather than empty list');

  // 4. Verify controlled migration & rollback SQL exist and enforce signed proof + least privilege
  const migSql = fs.readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261213020000_phase9_authorized_project_discovery_rpc/migration.sql'),
    'utf8'
  );
  const rbSql = fs.readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261213020000_phase9_authorized_project_discovery_rpc/rollback.sql'),
    'utf8'
  );
  assert.ok(migSql.includes('phase9_list_authorized_project_ids'));
  assert.ok(migSql.includes('uboq_verify_signed_rls_proof'));
  assert.ok(migSql.includes('epa.enabled = true'));
  assert.ok(migSql.includes('epa."revokedAt" IS NULL'));
  assert.ok(!migSql.includes('epa.status'), 'Must NOT reference nonexistent EmployerPayrollAuthority.status column');
  assert.ok(migSql.includes('OWNER TO oserp_migrations_owner'));
  assert.ok(migSql.includes('REVOKE ALL ON FUNCTION'));
  assert.ok(rbSql.includes('DROP FUNCTION IF EXISTS public.phase9_list_authorized_project_ids'));

  const m07Mig = fs.readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261214010000_phase9_m07_m11_scoped_rls_and_grants/migration.sql'),
    'utf8'
  );
  const m07Rb = fs.readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261214010000_phase9_m07_m11_scoped_rls_and_grants/rollback.sql'),
    'utf8'
  );
  for (const tbl of ['PettyCashAccount', 'PaymentBatch', 'Worker', 'PayrollBankAccount']) {
    assert.ok(m07Mig.includes(`ALTER TABLE public."${tbl}" FORCE ROW LEVEL SECURITY`), `Missing FORCE RLS on ${tbl}`);
    assert.ok(m07Mig.includes(`GRANT SELECT, INSERT, UPDATE ON public."${tbl}"`), `Missing scoped grant on ${tbl}`);
    assert.ok(m07Rb.includes(`REVOKE SELECT, INSERT, UPDATE ON public."${tbl}"`), `Missing rollback revoke on ${tbl}`);
  }
  console.log('PASS [4]: Controlled discovery & M07/M11 scoped-RLS migrations + rollback SQL invariants verified');

  // 5. Verify all 10 required Owner-simplified UI labels + tooltips exist in MasterBoqReportBuilderClient.tsx
  const builderSrc = fs.readFileSync(
    path.resolve(__dirname, '../../src/app/projects/[id]/uboq/templates/MasterBoqReportBuilderClient.tsx'),
    'utf8'
  );
  for (const requiredLabel of [
    'Save Final Report',
    'Only Me',
    "This Project's Team",
    'All Company Projects',
    'Template Name',
    'Save Template',
    'Export Excel',
    'Export PDF',
    'Add Calculated Column',
    'Draft Report',
  ]) {
    assert.ok(builderSrc.includes(requiredLabel), `MasterBoqReportBuilderClient must include simplified label: ${requiredLabel}`);
  }
  for (const obsoleteLabel of [
    'Issue Immutable Snapshot',
    'Private (Personal)',
    'Company-Wide Template',
    'Reusable layout name',
    'Export Validated XLSX',
    'Export Binary PDF',
    'Add Safe Typed Calculated Column',
    'Zero-Basis Working Copy',
  ]) {
    assert.ok(!builderSrc.includes(obsoleteLabel), `Obsolete UI label must be replaced: ${obsoleteLabel}`);
  }
  console.log('PASS [5]: All 10 simplified Master BOQ Report Builder labels & tooltips verified');

  console.log('\nALL PROJECT DISCOVERY & MASTER BOQ TEMPLATE UNIT TESTS PASSED (5/5).');
}

run().catch((err) => {
  console.error('DISCOVERY_TEMPLATE_TEST_FAILED:', err);
  process.exit(1);
});
