import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(process.cwd());

test('Centralized /documents page uses FORCE RLS transaction scope, scalar uploadedById, and never exposes storageUri', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'documents', 'page.tsx'), 'utf8');
  assert.match(src, /applyProjectRlsSessionVars/, 'Must apply signed RLS session vars inside transaction');
  assert.match(src, /tx\.uboqSourceDocument\.findMany/, 'Must query UboqSourceDocument inside prisma.$transaction');
  assert.match(src, /uploadedById:\s*true/, 'Must select scalar uploadedById');
  assert.doesNotMatch(src, /uploadedBy:\s*\{/, 'Must never select nonexistent uploadedBy Prisma relation');
  assert.doesNotMatch(src, /storageUri:\s*true/, 'Must never select or expose raw storageUri');
  assert.match(src, /canDownloadVault/, 'Must pass server-verified canDownloadVault permission flag to client');
});

test('Sidebar restricts Users and Security (SOC) links strictly to adminOnly (IS_ADMIN)', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'layout', 'Sidebar.tsx'), 'utf8');
  assert.match(src, /href:\s*'\/users'[\s\S]{0,80}adminOnly:\s*true/, 'Users sidebar entry must be adminOnly');
  assert.match(src, /href:\s*'\/admin\/security'[\s\S]{0,80}adminOnly:\s*true/, 'Security (SOC) sidebar entry must be adminOnly');
  assert.match(src, /if\s*\(link\.adminOnly\)\s*return\s*Boolean\(permissions\?\.IS_ADMIN\)/, 'adminOnly filter must require IS_ADMIN');
});

test('S60-L01: projectUserAssignment resolves assignment projectId via uboq_h02_record_project and rejects simulatedRole', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'actions', 'projectUserAssignment.ts'), 'utf8');
  assert.match(src, /public\.uboq_h02_record_project\('ASSIGNMENT'::text/, 'Must resolve projectId via SECURITY DEFINER RPC');
  assert.match(src, /simulatedRole/, 'Must reject simulatedRole cookie on assignment mutations');
  assert.doesNotMatch(src, /projectId:\s*''/, 'Must not pass empty projectId to FORCE RLS lookup');
});

test('S60-L02: s3.service.ts fails closed in production for local_durable and blocks root path aliasing', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'aws-backend', 'src', 'services', 's3.service.ts'), 'utf8');
  assert.match(src, /LOCAL_ATTACHMENT_STORAGE_FORBIDDEN_IN_PRODUCTION/, 'Must throw fail-closed in production when local_durable requested');
  assert.match(src, /full === root \|\| !full\.startsWith/, 'Must explicitly reject full === root path traversal');
});

test('Project document intake route wraps cross-project ownership scan in transaction and records sanitized traceability metadata', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'api', 'projects', '[id]', 'documents', 'route.ts'), 'utf8');
  assert.match(src, /scanAndEvaluateCrossProjectDocumentOwnership\(tx, ownershipScanInput\)/, 'Must run ownership scan inside prisma.$transaction');
  assert.match(src, /traceability:\s*traceabilityMeta/, 'Must store optional sanitized traceability metadata');
});

test('Master Functional Assurance Register covers all approved modules, frozen baseline, and G10-G15 release checks', () => {
  const regPath = path.join(REPO_ROOT, 'docs', 'uboq', 'master-functional-assurance-register.json');
  assert.ok(fs.existsSync(regPath), 'master-functional-assurance-register.json must exist');
  const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  assert.ok(reg.functions.length >= 36, 'Must track at least 36 approved functional units');
  assert.equal(reg.frozenBaselineCheck.ok, 13, 'All 13 frozen R2 files must match exact LF-SHA256');
  assert.equal(reg.frozenBaselineCheck.fail, 0, 'Zero frozen baseline mismatches allowed');
  assert.equal(reg.permanentReleaseChecksG10G15Map.length, 10, 'All 10 Section 6 permanent release checks must be mapped to G10-G15');
  assert.ok(reg.readinessDimensions.productionDeployment.percent === 0, 'Production deployment must truthfully report 0% prior to Owner G10-G15 authorization');
});
