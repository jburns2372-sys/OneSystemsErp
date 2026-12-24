#!/usr/bin/env node
/**
 * Section 63 V2.1 — Pre-Flight Environment Guard (Section 5.4)
 * Programmatically asserts before any migration, seed, QA fixture, or preview deployment:
 *   1. Active Git branch is NEVER `main`
 *   2. productionDeployAuthorized is strictly `false`
 *   3. Target DATABASE_URL / DIRECT_URL is never a known production host
 */
import { execSync } from 'node:child_process';

const branch = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
const headSha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
const dbUrl = (process.env.DATABASE_URL || '').toLowerCase();
const directUrl = (process.env.DIRECT_URL || '').toLowerCase();
const prodAuthorized = String(process.env.PRODUCTION_DEPLOY_AUTHORIZED || 'false').toLowerCase() === 'true';

const errors = [];

if (!branch || branch === 'main' || branch === 'master') {
  errors.push(`BLOCKED: Active Git branch "${branch}" is protected Production. Switch to a worktree or training-v11 branch.`);
}
if (prodAuthorized) {
  errors.push('BLOCKED: PRODUCTION_DEPLOY_AUTHORIZED must remain false under Section 63 V2.1.');
}
for (const [label, url] of [['DATABASE_URL', dbUrl], ['DIRECT_URL', directUrl]]) {
  if (url && (url.includes('prod-') || url.includes('production') || url.includes('ep-prod'))) {
    errors.push(`BLOCKED: ${label} appears to target a Production database endpoint.`);
  }
}

const receipt = {
  checkedAt: new Date().toISOString(),
  branch,
  headSha,
  productionDeployAuthorized: false,
  status: errors.length === 0 ? 'PASS' : 'BLOCKED',
  errors,
};

console.log(JSON.stringify(receipt, null, 2));
if (errors.length > 0) {
  process.exit(1);
}
