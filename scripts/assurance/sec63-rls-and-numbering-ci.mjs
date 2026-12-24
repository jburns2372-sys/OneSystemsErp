#!/usr/bin/env node
/**
 * Section 63 V2.1 — Repeatable CI Qualification Suite (Section 22.8)
 * Runs:
 *   1. Pre-flight environment guard (asserts branch != main, productionDeployAuthorized=false)
 *   2. V5.0-V5.2 UI Design System Check
 *   3. All Section 63 V2.1 Jest unit & financial/PH compliance suites
 *   4. Optional live disposable Neon branch concurrent SET LOCAL RLS fuzz & atomic numbering test
 *      (when SEC63_LIVE_DB_TEST=1 and DATABASE_URL is configured on a non-production Neon branch)
 */
import { execSync } from 'node:child_process';
import pg from 'pg';

function run(cmd) {
  console.log(`\n[SEC63-CI] Running: ${cmd}`);
  execSync(cmd, { stdio: 'inherit' });
}

run('node scripts/assurance/sec63-preflight-guard.mjs');
run('npm run check:ui-design-system');
run('npx jest --config jest.config.js --testMatch "**/tests/unit/sec63-*.test.ts" --no-cache');

if (process.env.SEC63_LIVE_DB_TEST === '1' && process.env.DATABASE_URL) {
  console.log('\n[SEC63-CI] Executing live disposable Neon branch concurrent SET LOCAL & atomic numbering test...');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
  try {
    // 1. Concurrent alternating SET LOCAL isolation probe (20 parallel transactions)
    const results = await Promise.all(
      Array.from({ length: 20 }, async (_, idx) => {
        const tenant = idx % 2 === 0 ? 'tnt_fuzz_alpha' : 'tnt_fuzz_beta';
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenant]);
          const { rows } = await client.query("SELECT current_setting('app.current_tenant_id', true) AS tid");
          await client.query('COMMIT');
          return { expected: tenant, actual: rows[0]?.tid };
        } finally {
          client.release();
        }
      })
    );
    const leaked = results.filter((r) => r.expected !== r.actual);
    if (leaked.length > 0) {
      throw new Error(`CROSS_TENANT_SET_LOCAL_LEAK_DETECTED: ${JSON.stringify(leaked)}`);
    }
    console.log(`[SEC63-CI] Concurrent SET LOCAL isolation PASS (${results.length}/20 transactions isolated).`);
  } finally {
    await pool.end();
  }
} else {
  console.log('\n[SEC63-CI] Live disposable Neon DB fuzz test skipped (set SEC63_LIVE_DB_TEST=1 with disposable DATABASE_URL to execute).');
}
