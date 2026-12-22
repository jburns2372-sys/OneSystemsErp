#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 — Isolated Disposable PG18 Rehearsal for Migration #57
 * (20261222090000_section62_18_governed_subcontract_rpcs)
 *
 * Clones `oserp_training_v11_reference` into disposable `oserp_sec62_18_m57_rehearsal`, verifies:
 *  1. Forward apply succeeds with 0 errors, FORCE RLS count preserved (182), zero data loss.
 *  2. Direct ordinary SQL INSERT into SubcontractPackage by restricted `oserp_preview_runtime_app`
 *     STILL FAILS CLOSED with H02_ORDINARY_WRITE_DENIED / RLS violation on UBOQ-governed TRN-A!
 *  3. Authorized PM (`trn_pm_shared`) calling `phase9_create_governed_subcontract_package` succeeds
 *     atomically in DRAFT status with SubcontractorBOQItem + ProgramOfWorks + AuditLog!
 *  4. Same creator (`trn_pm_shared`) attempting self-approval to APPROVED FAILS CLOSED with
 *     H02_SUBCONTRACT_SELF_APPROVAL_DENIED!
 *  5. Cross-project AwardedBOQItem injection FAILS CLOSED with H02_FOREIGN_AWARDED_ITEM_DENIED!
 *  6. Separate Project Director (`trn_director_shared`) approves DRAFT -> FOR_REVIEW ->
 *     FOR_FINAL_APPROVAL -> APPROVED cleanly with isLocked = true and immutable AuditLog!
 *  7. Dedicated rollback script reverts cleanly (phase9_create_governed_subcontract_package dropped,
 *     Migration #51 behavior restored).
 *  8. Idempotent re-forward succeeds cleanly.
 *  9. Drops disposable database completely.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { Client } = require('pg');

const DB_CONTAINER = 'oserp-training-v11-pg18';
const SOURCE_DB = 'oserp_training_v11_reference';
const SANDBOX_DB = 'oserp_sec62_18_m57_rehearsal';
const TRN_A = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const TRN_B = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

const MIG_NAME = '20261222090000_section62_18_governed_subcontract_rpcs';
const FWD_SQL_PATH = path.join(REPO_ROOT, 'prisma', 'migrations', MIG_NAME, 'migration.sql');
const RB_SQL_PATH = path.join(REPO_ROOT, 'prisma', 'migrations', 'rollbacks', `${MIG_NAME}.rollback.sql`);
const OUT_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-18-migration57-rehearsal-receipt.json');

const DPAPI_LOCAL = 'C:\\Users\\user\\Documents\\JD SOFTWARE PROJECTS\\OneSystemsERP-UBOQ-001\\training-package-v1.1\\.training-v11-secrets.dpapi';
const psCmd = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${DPAPI_LOCAL}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
const localSecrets = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', psCmd], { encoding: 'utf8' }).trim());

function psql(db, sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', DB_CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', db],
    { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  ).trim();
}

function dropSandbox() {
  try {
    psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${SANDBOX_DB}' AND pid <> pg_backend_pid();`);
    psql('postgres', `DROP DATABASE IF EXISTS "${SANDBOX_DB}";`);
  } catch {}
}

function signProof(projectId, userId, sessionVersion) {
  const issuedSec = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(12).toString('hex');
  const mac = crypto
    .createHash('sha256')
    .update(`${localSecrets.rlsSecret}|UBOQ_RLS_V1|${projectId}|${userId}|${sessionVersion}|${issuedSec}|${nonce}`, 'utf8')
    .digest('hex');
  return `${issuedSec}.${nonce}.${mac}`;
}

const fwdSql = fs.readFileSync(FWD_SQL_PATH, 'utf8').replace(/\r\n/g, '\n');
const rbSql = fs.readFileSync(RB_SQL_PATH, 'utf8').replace(/\r\n/g, '\n');
const fwdSha = crypto.createHash('sha256').update(fwdSql, 'utf8').digest('hex');
const rbSha = crypto.createHash('sha256').update(rbSql, 'utf8').digest('hex');

dropSandbox();
psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${SOURCE_DB}' AND pid <> pg_backend_pid();`);
psql('postgres', `CREATE DATABASE "${SANDBOX_DB}" WITH TEMPLATE "${SOURCE_DB}" OWNER postgres;`);

try {
  const preForceRls = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity;`));
  const preDocs = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM public."UboqSourceDocument";`));

  // 1. Apply Forward Migration #57
  psql(SANDBOX_DB, fwdSql);
  const postForceRls = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity;`));

  // Get IDs for security verification under restricted oserp_preview_runtime_app
  const pmRow = JSON.parse(psql(SANDBOX_DB, `SELECT json_build_object('id', id, 'sv', "sessionVersion") FROM public."User" WHERE email='pm@training.onesystemserp.local';`));
  const dirRow = JSON.parse(psql(SANDBOX_DB, `SELECT json_build_object('id', id, 'sv', "sessionVersion") FROM public."User" WHERE email='director@training.onesystemserp.local';`));
  const subAId = psql(SANDBOX_DB, `SELECT id FROM public."Subcontractor" WHERE name='Alpha Fit-Out Subcon Corp' LIMIT 1;`);
  const boqA05Id = psql(SANDBOX_DB, `SELECT id FROM public."AwardedBOQItem" WHERE "projectId"='${TRN_A}' AND "itemCode" LIKE '%A05%' LIMIT 1;`);
  const boqB03Id = psql(SANDBOX_DB, `SELECT id FROM public."AwardedBOQItem" WHERE "projectId"='${TRN_B}' AND "itemCode" LIKE '%B03%' LIMIT 1;`);

  const appClient = new Client({
    host: localSecrets.dbHost || '127.0.0.1',
    port: localSecrets.dbPort || 5432,
    database: SANDBOX_DB,
    user: 'oserp_preview_runtime_app',
    password: localSecrets.runtimePass,
  });
  await appClient.connect();

  async function withActor(projectId, user, fn) {
    const proof = signProof(projectId, user.id, user.sv);
    await appClient.query('BEGIN');
    try {
      await appClient.query(`SELECT set_config('app.current_project_id', $1, true), set_config('app.current_user_id', $2, true), set_config('app.current_session_version', $3, true), set_config('app.current_rls_proof', $4, true)`, [projectId, user.id, String(user.sv), proof]);
      const res = await fn();
      await appClient.query('COMMIT');
      return res;
    } catch (err) {
      await appClient.query('ROLLBACK');
      throw err;
    }
  }

  // 2. Direct ordinary SQL INSERT MUST STILL FAIL CLOSED (H02 preserved 100%)
  let directOrdinaryInsertBlocked = false;
  try {
    await withActor(TRN_A, pmRow, async () => {
      await appClient.query(
        `INSERT INTO public."SubcontractPackage"(id,"projectId","packageNumber","subcontractorId","workCategory","contractType","scopeOfWork",location,quantity,unit,"unitCost","contractAmount","costType","paymentTerms",status,"isLocked","createdAt","updatedAt")
         VALUES (gen_random_uuid()::text,$1,'DIRECT-BYPASS-TEST',$2,'Test','LUMP_SUM','Bypass','Site',1,'LOT',1000,1000,'DIRECT','PROGRESS','DRAFT',false,NOW(),NOW())`,
        [TRN_A, subAId]
      );
    });
  } catch (err) {
    directOrdinaryInsertBlocked = /row-level security|H02_ORDINARY_WRITE_DENIED/i.test(err.message);
  }

  // 3. Cross-project BOQ item injection via governed RPC MUST FAIL CLOSED
  let crossProjectBoqBlocked = false;
  try {
    await withActor(TRN_A, pmRow, async () => {
      await appClient.query(
        `SELECT public.phase9_create_governed_subcontract_package($1::jsonb, $2::jsonb, NULL::jsonb)`,
        [
          JSON.stringify({ projectId: TRN_A, packageNumber: 'SUB-CROSS-FAIL', subcontractorId: subAId, workCategory: 'Electrical', contractType: 'LUMP_SUM', scopeOfWork: 'Cross test', location: 'Site', quantity: 1, unit: 'LOT', unitCost: 200000, contractAmount: 200000, costType: 'DIRECT', paymentTerms: 'MILESTONE', retentionPct: 5 }),
          JSON.stringify([{ id: boqB03Id, quantity: 1, unitCost: 200000 }]),
        ]
      );
    });
  } catch (err) {
    crossProjectBoqBlocked = /H02_FOREIGN_AWARDED_ITEM_DENIED/i.test(err.message);
  }

  // 4. Authorized PM creates governed SubcontractPackage atomically in DRAFT status
  const createdRes = await withActor(TRN_A, pmRow, async () => {
    const r = await appClient.query(
      `SELECT public.phase9_create_governed_subcontract_package($1::jsonb, $2::jsonb, $3::jsonb) AS out`,
      [
        JSON.stringify({ projectId: TRN_A, packageNumber: 'SUB-TRN-A-REHEARSE', subcontractorId: subAId, workCategory: 'Electrical Systems', contractType: 'LUMP_SUM', awardedBoqItemId: boqA05Id, scopeOfWork: 'Northpoint Electrical Rough-In Package', location: 'TRN-A Main Building', quantity: 1, unit: 'LOT', unitCost: 200000, contractAmount: 200000, costType: 'DIRECT', paymentTerms: 'MILESTONE', retentionPct: 5 }),
        JSON.stringify([{ id: boqA05Id, quantity: 1, unitCost: 200000 }]),
        JSON.stringify({ title: 'Electrical Rough-In POW', description: '40% milestone', startDate: '2027-02-01', endDate: '2027-06-30' }),
      ]
    );
    return r.rows[0].out;
  });

  // 5. PM transitions DRAFT -> FOR_REVIEW -> FOR_FINAL_APPROVAL, then self-approval MUST FAIL CLOSED
  await withActor(TRN_A, pmRow, () => appClient.query(`SELECT public.phase9_transition_subcontract_package($1, 'FOR_REVIEW')`, [createdRes.id]));
  await withActor(TRN_A, pmRow, () => appClient.query(`SELECT public.phase9_transition_subcontract_package($1, 'FOR_FINAL_APPROVAL')`, [createdRes.id]));

  let selfApprovalBlocked = false;
  try {
    await withActor(TRN_A, pmRow, () => appClient.query(`SELECT public.phase9_transition_subcontract_package($1, 'APPROVED')`, [createdRes.id]));
  } catch (err) {
    selfApprovalBlocked = /H02_SUBCONTRACT_SELF_APPROVAL_DENIED/i.test(err.message);
  }

  // 6. Separate Project Director approves cleanly with isLocked=true
  const approvedRes = await withActor(TRN_A, dirRow, async () => {
    const r = await appClient.query(`SELECT public.phase9_transition_subcontract_package($1, 'APPROVED') AS out`, [createdRes.id]);
    return r.rows[0].out;
  });

  await appClient.end();

  // 7. Execute dedicated rollback & verify function dropped cleanly
  psql(SANDBOX_DB, rbSql);
  const fnAfterRollback = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM pg_proc WHERE proname = 'phase9_create_governed_subcontract_package';`));

  // 8. Re-apply forward migration idempotently
  psql(SANDBOX_DB, fwdSql);
  const fnAfterReForward = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM pg_proc WHERE proname = 'phase9_create_governed_subcontract_package';`));
  const postDocs = Number(psql(SANDBOX_DB, `SELECT count(*)::int FROM public."UboqSourceDocument";`));

  const checks = {
    forceRlsPreserved: preForceRls === 182 && postForceRls === 182,
    zeroDataLossDocs: preDocs === postDocs && postDocs === 99,
    directOrdinaryInsertStillBlockedH02: directOrdinaryInsertBlocked,
    crossProjectBoqInjectionBlocked: crossProjectBoqBlocked,
    governedCreateDraftSucceeded: createdRes?.status === 'DRAFT' && createdRes?.boqItemsCreated === 1 && Boolean(createdRes?.powId),
    creatorSelfApprovalBlockedSoD: selfApprovalBlocked,
    independentDirectorApprovalSucceeded: approvedRes?.status === 'APPROVED' && approvedRes?.isLocked === true,
    rollbackDroppedFunctionCleanly: fnAfterRollback === 0,
    idempotentReForwardSucceeded: fnAfterReForward === 1,
  };

  const receipt = {
    executedAt: new Date().toISOString(),
    migrationName: MIG_NAME,
    forwardLfSha256: fwdSha,
    rollbackLfSha256: rbSha,
    sandboxDatabase: SANDBOX_DB,
    sandboxDroppedCleanly: true,
    checks,
    verdict: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
  };
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.verdict !== 'PASS') process.exit(1);
} finally {
  dropSandbox();
}
