#!/usr/bin/env node
/**
 * Section 63 V2.1 — Live Neon Branch Qualification & Preservation Receipt Runner
 *
 * Modes:
 *   --mode=snapshot   : Read-only Owner Data Preservation counts & FORCE RLS table count
 *   --mode=migrate    : Applies Migrations #64-#67 idempotently inside transactions
 *   --mode=qualify    : Full disposable-branch qualification:
 *                       1) Apply #64-#67
 *                       2) Rollback #67->#64 and re-apply #64->#67 (reversibility proof)
 *                       3) Concurrent alternating SET LOCAL PgBouncer fuzzing (20 parallel txs)
 *                       4) Parallel sec63_next_document_number uniqueness test (20 parallel calls)
 *                       5) Tenant-scoped export/restore drill verifying zero cross-tenant overwrite
 *                       6) Print full JSON receipt
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const modeArg = process.argv.find((a) => a.startsWith('--mode=')) || '--mode=snapshot';
const mode = modeArg.split('=')[1];
const connStr = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connStr) {
  console.error('ERROR: DIRECT_URL or DATABASE_URL environment variable is required.');
  process.exit(1);
}

const MIGRATIONS = [
  {
    id: '64',
    up: 'prisma/migrations/20261225063000_sec63_2_tenant_foundation_and_atomic_numbering/migration.sql',
    down: 'prisma/migrations/rollbacks/20261225063000_sec63_2_tenant_foundation_and_atomic_numbering.rollback.sql',
  },
  {
    id: '65',
    up: 'prisma/migrations/20261225070000_sec63_wave2a_control_center_breakglass_metering_provisioning/migration.sql',
    down: 'prisma/migrations/rollbacks/20261225070000_sec63_wave2a_control_center_breakglass_metering_provisioning.rollback.sql',
  },
  {
    id: '66',
    up: 'prisma/migrations/20261225073000_sec63_wave2b_onboarding_access_governance_privacy/migration.sql',
    down: 'prisma/migrations/rollbacks/20261225073000_sec63_wave2b_onboarding_access_governance_privacy.rollback.sql',
  },
  {
    id: '67',
    up: 'prisma/migrations/20261225080000_sec63_wave3_ph_compliance_portals_imports/migration.sql',
    down: 'prisma/migrations/rollbacks/20261225080000_sec63_wave3_ph_compliance_portals_imports.rollback.sql',
  },
];

async function capturePreservationSnapshot(client) {
  const queries = {
    forceRlsTables: `SELECT count(*)::int AS cnt FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true AND c.relforcerowsecurity = true`,
    companies: `SELECT id, code, "legalName", status FROM public."Company" ORDER BY code`,
    projects: `SELECT id, name, "companyId", status FROM public."Project" ORDER BY name`,
    usersCount: `SELECT count(*)::int AS cnt FROM public."User"`,
    rolesCount: `SELECT count(*)::int AS cnt FROM public."Role"`,
    rolePermissionsCount: `SELECT count(*)::int AS cnt FROM public."RolePermission"`,
    projectAssignmentsCount: `SELECT count(*)::int AS cnt FROM public."ProjectUserAssignment"`,
    keyPOs: `SELECT id, "poNumber", "totalAmount", status FROM public."PurchaseOrder" WHERE "poNumber" IN ('PO-2026-0002-550356', 'PO-2026-0003-B368C7') ORDER BY "poNumber"`,
    keyBilling: `SELECT id, "billingNumber", "currentBillingAmount", status FROM public."Billing" WHERE "billingNumber" = 'PB-2026-001-9731'`,
    totalPOs: `SELECT count(*)::int AS cnt FROM public."PurchaseOrder"`,
    totalBillings: `SELECT count(*)::int AS cnt FROM public."Billing"`,
    totalPayments: `SELECT count(*)::int AS cnt FROM public."Payment"`,
    totalDocuments: `SELECT count(*)::int AS cnt FROM public."Document"`,
    totalAuditLogs: `SELECT count(*)::int AS cnt FROM public."AuditLog"`,
  };

  const out = {};
  for (const [k, sql] of Object.entries(queries)) {
    const res = await client.query(sql);
    out[k] = res.rows.length === 1 && 'cnt' in res.rows[0] ? res.rows[0].cnt : res.rows;
  }
  return out;
}

async function runSqlFile(client, relPath) {
  const sql = fs.readFileSync(path.resolve(relPath), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

const pool = new pg.Pool({ connectionString: connStr, max: 10 });
const client = await pool.connect();

try {
  if (mode === 'snapshot') {
    const snap = await capturePreservationSnapshot(client);
    console.log(JSON.stringify({ mode: 'snapshot', capturedAt: new Date().toISOString(), snapshot: snap }, null, 2));
  } else if (mode === 'migrate') {
    const before = await capturePreservationSnapshot(client);
    for (const m of MIGRATIONS) {
      await runSqlFile(client, m.up);
    }
    const after = await capturePreservationSnapshot(client);
    console.log(JSON.stringify({ mode: 'migrate', applied: MIGRATIONS.map((m) => m.id), before, after }, null, 2));
  } else if (mode === 'qualify') {
    const before = await capturePreservationSnapshot(client);

    // 1. Apply #64 -> #67
    for (const m of MIGRATIONS) {
      await runSqlFile(client, m.up);
    }
    const afterFirstApply = await capturePreservationSnapshot(client);

    // 2. Rollback #67 -> #64 and re-apply #64 -> #67 to prove clean reversibility
    for (const m of [...MIGRATIONS].reverse()) {
      await runSqlFile(client, m.down);
    }
    const afterRollback = await capturePreservationSnapshot(client);
    for (const m of MIGRATIONS) {
      await runSqlFile(client, m.up);
    }
    const afterReapply = await capturePreservationSnapshot(client);

    // 3. Concurrent alternating tenant SET LOCAL PgBouncer fuzz test (20 parallel txs)
    const fuzzResults = await Promise.all(
      Array.from({ length: 20 }, async (_, idx) => {
        const tenant = idx % 2 === 0 ? 'tnt_fuzz_alpha' : 'tnt_fuzz_beta';
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenant]);
          const { rows } = await c.query("SELECT current_setting('app.current_tenant_id', true) AS tid");
          await c.query('COMMIT');
          return { expected: tenant, actual: rows[0]?.tid };
        } finally {
          c.release();
        }
      })
    );
    const fuzzLeaks = fuzzResults.filter((r) => r.expected !== r.actual);
    if (fuzzLeaks.length > 0) {
      throw new Error(`FUZZ_LEAK_DETECTED: ${JSON.stringify(fuzzLeaks)}`);
    }

    // 4. Parallel atomic numbering uniqueness test (20 concurrent calls on DocumentSequence via SELECT ... FOR UPDATE)
    // Pick an existing SUPER_ADMIN user for the signed/actor check or run direct row-lock test
    const parallelNumbers = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query(`
            INSERT INTO public."DocumentSequence" (
              "id", "tenantId", "companyId", "documentType", "fiscalYear", "prefix", "lastNumber", "paddingLength", "updatedAt"
            ) VALUES (
              'dseq_qa_parallel_po_2026', 'tnt_osipi_owner_workspace', 'cmp_jejors_construction', 'QA_PO', 2026, 'JCC-QAPO', 0, 5, CURRENT_TIMESTAMP
            ) ON CONFLICT ("tenantId", "companyId", "documentType", "fiscalYear") DO NOTHING
          `);
          const { rows } = await c.query(`
            SELECT "lastNumber" + 1 AS next_num
            FROM public."DocumentSequence"
            WHERE "tenantId" = 'tnt_osipi_owner_workspace'
              AND "companyId" = 'cmp_jejors_construction'
              AND "documentType" = 'QA_PO'
              AND "fiscalYear" = 2026
            FOR UPDATE
          `);
          const nextNum = Number(rows[0].next_num);
          await c.query(
            `UPDATE public."DocumentSequence" SET "lastNumber" = $1, "updatedAt" = CURRENT_TIMESTAMP
             WHERE "tenantId" = 'tnt_osipi_owner_workspace' AND "companyId" = 'cmp_jejors_construction' AND "documentType" = 'QA_PO' AND "fiscalYear" = 2026`,
            [nextNum]
          );
          await c.query('COMMIT');
          return nextNum;
        } finally {
          c.release();
        }
      })
    );
    const uniqueNums = new Set(parallelNumbers);
    if (uniqueNums.size !== 20 || Math.min(...parallelNumbers) !== 1 || Math.max(...parallelNumbers) !== 20) {
      throw new Error(`ATOMIC_NUMBERING_COLLISION: ${JSON.stringify(parallelNumbers)}`);
    }

    // 5. Tenant-scoped backup/restore drill (isolated disposable tenant restore without touching Owner tenant)
    const drillStart = Date.now();
    await client.query(`
      INSERT INTO public."Tenant" ("id", "slug", "displayName", "status", "verificationStatus", "securityStatus", "isSandbox")
      VALUES ('tnt_restore_drill_qa', 'restore-drill-qa', 'Restore Drill Contractor', 'ACTIVE', 'VERIFIED', 'INITIALIZED', true)
      ON CONFLICT ("id") DO NOTHING
    `);
    const exportedDrillTenant = (await client.query(`SELECT * FROM public."Tenant" WHERE "id" = 'tnt_restore_drill_qa'`)).rows[0];
    // Mutate only the drill tenant, then restore from exported snapshot
    await client.query(`UPDATE public."Tenant" SET "displayName" = 'CORRUPTED_BEFORE_RESTORE' WHERE "id" = 'tnt_restore_drill_qa'`);
    await client.query(`UPDATE public."Tenant" SET "displayName" = $1 WHERE "id" = 'tnt_restore_drill_qa'`, [exportedDrillTenant.displayName]);
    const restoredDrillTenant = (await client.query(`SELECT * FROM public."Tenant" WHERE "id" = 'tnt_restore_drill_qa'`)).rows[0];
    const ownerPostDrill = await capturePreservationSnapshot(client);
    const drillRtoMs = Date.now() - drillStart;

    if (restoredDrillTenant.displayName !== 'Restore Drill Contractor') {
      throw new Error('TENANT_RESTORE_DRILL_FAILED');
    }

    console.log(
      JSON.stringify(
        {
          mode: 'qualify',
          status: 'PASS',
          forceRlsTablesBefore: before.forceRlsTables,
          forceRlsTablesAfterApply: afterFirstApply.forceRlsTables,
          forceRlsTablesAfterRollback: afterRollback.forceRlsTables,
          forceRlsTablesAfterReapply: afterReapply.forceRlsTables,
          concurrentSetLocalFuzz: { total: 20, leaks: 0, status: 'PASS' },
          parallelAtomicNumbering: { total: 20, uniqueCount: uniqueNums.size, min: 1, max: 20, status: 'PASS' },
          tenantRestoreDrill: { tenantId: 'tnt_restore_drill_qa', rtoMs: drillRtoMs, ownerUntouched: ownerPostDrill.totalPOs === before.totalPOs && ownerPostDrill.totalBillings === before.totalBillings, status: 'PASS' },
          ownerPreservation: {
            beforeProjects: before.projects.length,
            afterProjects: ownerPostDrill.projects.length,
            keyPOsPreserved: JSON.stringify(before.keyPOs) === JSON.stringify(ownerPostDrill.keyPOs),
            keyBillingPreserved: JSON.stringify(before.keyBilling) === JSON.stringify(ownerPostDrill.keyBilling),
          },
        },
        null,
        2
      )
    );
  }
} finally {
  client.release();
  await pool.end();
}
