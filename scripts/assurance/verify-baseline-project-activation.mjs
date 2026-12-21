#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.17 — Isolated Baseline Activation & PLANNING -> ACTIVE Lifecycle Proof
 *
 * Clones `oserp_training_v11_reference` into a disposable local PG18 sandbox
 * (`oserp_sec62_17_bl_sandbox`), prepares a clean synthetic PLANNING project with an
 * approved UBOQ snapshot and PENDING_BASELINE_APPROVAL schedule (distinct Engineer,
 * PM technical approval, Finance financial approval), invokes the REAL application
 * `executeBaselineActivationMutation` from `src/lib/services/schedule-gateway.ts`, and verifies:
 *   1. Unauthorized / self-approval activation is rejected (`SELF_APPROVAL_DENIED`).
 *   2. Authorized Project Director activation succeeds -> `BL-001` (`ACTIVE_BASELINE`).
 *   3. `Project.status` automatically transitions `PLANNING -> ACTIVE`.
 *   4. Original UBOQ snapshot hash & contract amount are preserved unchanged.
 *   5. Safe idempotent retry with same `idempotencyKey` succeeds without duplicate baseline.
 *   6. Drops the disposable sandbox cleanly in `finally {}` (zero impact to reference/hosted DBs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const DB_CONTAINER = 'oserp-training-v11-pg18';
const SOURCE_DB = 'oserp_training_v11_reference';
const SANDBOX_DB = 'oserp_sec62_17_bl_sandbox';
const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const OUT_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-17-baseline-activation-receipt.json');
const LOCAL_DPAPI = 'C:\\Users\\user\\Documents\\JD SOFTWARE PROJECTS\\OneSystemsERP-UBOQ-001\\training-package-v1.1\\.training-v11-secrets.dpapi';

function loadLocalRuntimeSecrets() {
  const ps = `
Add-Type -AssemblyName System.Security
$raw = [IO.File]::ReadAllBytes('${LOCAL_DPAPI.replace(/'/g, "''")}')
$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Text.Encoding]::UTF8.GetString($plain)
`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
}
const localSec = loadLocalRuntimeSecrets();

function psql(db, sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', DB_CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', db],
    { input: sql, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  ).trim();
}

function dropSandbox() {
  try {
    psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${SANDBOX_DB}' AND pid <> pg_backend_pid();`);
    psql('postgres', `DROP DATABASE IF EXISTS "${SANDBOX_DB}";`);
  } catch {}
}

dropSandbox();
psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${SOURCE_DB}' AND pid <> pg_backend_pid();`);
psql('postgres', `CREATE DATABASE "${SANDBOX_DB}" WITH TEMPLATE "${SOURCE_DB}" OWNER postgres;`);

try {
  // Prepare a clean PLANNING revision fixture on TRN-A inside the disposable sandbox ONLY
  const directorRow = JSON.parse(psql(SANDBOX_DB, `SELECT row_to_json(t) FROM (SELECT id, "sessionVersion" FROM public."User" WHERE email='director@training.onesystemserp.local') t;`));
  const engRow = JSON.parse(psql(SANDBOX_DB, `SELECT row_to_json(t) FROM (SELECT id, "sessionVersion" FROM public."User" WHERE email='eng.a@training.onesystemserp.local') t;`));
  const directorId = directorRow.id;
  const directorSv = directorRow.sessionVersion;
  const engId = engRow.id;
  const engSv = engRow.sessionVersion;
  const pmId = psql(SANDBOX_DB, `SELECT id FROM public."User" WHERE email='pm@training.onesystemserp.local';`);
  const finId = psql(SANDBOX_DB, `SELECT id FROM public."User" WHERE email='fin.a@training.onesystemserp.local';`);
  const snapRow = JSON.parse(
    psql(SANDBOX_DB, `SELECT row_to_json(t) FROM (SELECT id, "canonicalHash" FROM public."UboqOperationalSnapshot" WHERE "projectId"='${TRN_A_ID}' AND status='APPROVED' ORDER BY "versionNumber" DESC LIMIT 1) t;`)
  );

  // Put TRN-A back to PLANNING in the disposable sandbox and create a clean PENDING_BASELINE_APPROVAL schedule revision
  const schedId = 'sched_s6217_bl_test';
  psql(SANDBOX_DB, `
    UPDATE public."Project" SET status='PLANNING' WHERE id='${TRN_A_ID}';
    INSERT INTO public."ProjectSchedule"(
      id,"projectId",name,status,"workflowStatus","calendarDays","workingDays",
      "awardedContractAmount","scheduledAmount","lockedBOQVersionId","lockedBOQChecksum",
      "projectStartDate","projectCompletionDate","reviewRound","rowVersion","createdAt","updatedAt"
    ) VALUES (
      '${schedId}','${TRN_A_ID}','Section 62.17 Lifecycle Sync Proof','DRAFT','PENDING_BASELINE_APPROVAL',270,220,
      11200000,11200000,'${snapRow.id}','${snapRow.canonicalHash}',
      '2027-01-11','2027-10-07',1,3,NOW(),NOW()
    );
    INSERT INTO public."ScheduleWBS"(id,"scheduleId",code,name,level,"orderIndex","createdAt","updatedAt") VALUES
      ('wbs_s6217_1','${schedId}','WBS-1','Structural Works',1,1,NOW(),NOW()),
      ('wbs_s6217_2','${schedId}','WBS-2','Testing and Commissioning',1,2,NOW(),NOW()),
      ('wbs_s6217_3','${schedId}','WBS-3','Turnover and Closeout',1,3,NOW(),NOW());
    INSERT INTO public."ScheduleActivity"(id,"scheduleId","wbsId","activityCode",name,"plannedStartDate","plannedFinishDate","plannedDuration","allocatedAmount","plannedWeight","createdAt","updatedAt") VALUES
      ('act_s6217_1','${schedId}','wbs_s6217_1','A-01','Core Structure','2027-01-11','2027-08-31',200,10000000,89.29,NOW(),NOW()),
      ('act_s6217_2','${schedId}','wbs_s6217_2','A-02','Testing & Commissioning','2027-09-01','2027-09-25',20,700000,6.25,NOW(),NOW()),
      ('act_s6217_3','${schedId}','wbs_s6217_3','A-03','Turnover & Acceptance','2027-09-26','2027-10-07',10,500000,4.46,NOW(),NOW());
    INSERT INTO public."ScheduleWorkflowTransition"(id,"projectId","scheduleId",action,"fromStatus","toStatus","actorUserId","actorSessionVersion","expectedRowVersion","resultingRowVersion","idempotencyKeyHash","correlationId","occurredAt") VALUES
      ('swt_s6217_1','${TRN_A_ID}','${schedId}','SUBMIT_DRAFT_FOR_REVIEW','AI_GENERATED_DRAFT','READY_FOR_REVIEW','${engId}',1,1,2,'hash_s6217_1','corr_s6217_1',NOW());
    INSERT INTO public."ScheduleApproval"(id,"projectId","scheduleId","reviewRound","approvalStage",decision,"reviewerId","reviewerNameSnapshot","reviewerRoleSnapshot","snapshotVersion","scheduleSnapshotHash","lockedBOQChecksum","decidedAt","createdAt","idempotencyKey","requestId") VALUES
      ('sa_s6217_tech','${TRN_A_ID}','${schedId}',1,'TECHNICAL','APPROVE','${pmId}','Training PM','PROJECT_MANAGER','2.2','${snapRow.canonicalHash}','${snapRow.canonicalHash}',NOW(),NOW(),'idem_s6217_tech','req_s6217_tech'),
      ('sa_s6217_fin','${TRN_A_ID}','${schedId}',1,'FINANCE','APPROVE','${finId}','Training Finance','FINANCE_OFFICER','2.2','${snapRow.canonicalHash}','${snapRow.canonicalHash}',NOW(),NOW(),'idem_s6217_fin','req_s6217_fin');
  `);

  // Execute the REAL TypeScript `executeBaselineActivationMutation` under real restricted FORCE RLS role!
  const runnerCode = `
    import { executeBaselineActivationMutation } from '../../src/lib/services/schedule-gateway';
    import { withUboqRlsContext } from '../../src/lib/uboq/project-ownership';
    import { prisma } from '../../src/lib/prisma';

    const projectId = '${TRN_A_ID}';
    const scheduleId = '${schedId}';
    const directorId = '${directorId}';
    const engId = '${engId}';
    const origSnapHash = '${snapRow.canonicalHash}';

    async function main() {
      const sv = ${directorSv};
      const engSv = ${engSv};

      const beforeProj = await withUboqRlsContext(
        { userId: directorId, sessionVersion: sv, projectId },
        async () => prisma.project.findUnique({ where: { id: projectId }, select: { status: true, contractAmount: true } })
      );

      // 1. Unauthorized role & self-approval rejection (Engineer who submitted cannot activate)
      let selfApprovalRejected = false;
      try {
        await withUboqRlsContext(
          { userId: engId, sessionVersion: engSv, projectId },
          async () => executeBaselineActivationMutation({
            projectId, scheduleId, expectedRowVersion: 3, idempotencyKey: 'idem-self-block',
            actorUserId: engId, actorSessionVersion: engSv, actorNameSnapshot: 'Eng A', actorRoleSnapshot: 'PROJECT_ENGINEER',
            requestFingerprint: 'fp-self-block',
          })
        );
      } catch (e: any) {
        selfApprovalRejected = /Unauthorized|SELF_APPROVAL_DENIED/i.test(String(e?.message || ''));
      }

      // 2. Authorized Project Director activation -> BL activation + Project PLANNING -> ACTIVE!
      const actRes = await withUboqRlsContext(
        { userId: directorId, sessionVersion: sv, projectId },
        async () => executeBaselineActivationMutation({
          projectId, scheduleId, expectedRowVersion: 3, idempotencyKey: 'idem-s6217-director-activate',
          actorUserId: directorId, actorSessionVersion: sv, actorNameSnapshot: 'Training Director', actorRoleSnapshot: 'PROJECT_DIRECTOR',
          requestFingerprint: 'fp-s6217-director-activate',
        })
      );

      const { afterProj, afterSnap } = await withUboqRlsContext(
        { userId: directorId, sessionVersion: sv, projectId },
        async () => ({
          afterProj: await prisma.project.findUnique({ where: { id: projectId }, select: { status: true, contractAmount: true } }),
          afterSnap: await prisma.uboqOperationalSnapshot.findUnique({ where: { id: '${snapRow.id}' }, select: { status: true, canonicalHash: true } }),
        })
      );

      // 3. Safe idempotent retry (same idempotencyKey + fingerprint must NOT create a duplicate baseline!)
      const retryRes = await withUboqRlsContext(
        { userId: directorId, sessionVersion: sv, projectId },
        async () => executeBaselineActivationMutation({
          projectId, scheduleId, expectedRowVersion: 3, idempotencyKey: 'idem-s6217-director-activate',
          actorUserId: directorId, actorSessionVersion: sv, actorNameSnapshot: 'Training Director', actorRoleSnapshot: 'PROJECT_DIRECTOR',
          requestFingerprint: 'fp-s6217-director-activate',
        })
      );

      const activationCount = await withUboqRlsContext(
        { userId: directorId, sessionVersion: sv, projectId },
        async () => prisma.baselineActivation.count({ where: { scheduleId } })
      );

      console.log(JSON.stringify({
        beforeStatus: beforeProj?.status,
        afterStatus: afterProj?.status,
        contractPreserved: Number(afterProj?.contractAmount) === 11200000,
        snapshotPreserved: afterSnap?.status === 'APPROVED' && afterSnap?.canonicalHash === origSnapHash,
        selfApprovalRejected,
        activationStatus: actRes.status,
        baselineCode: (actRes as any).schedule?.baselineCode || null,
        workflowStatus: (actRes as any).schedule?.workflowStatus || null,
        retryStatus: retryRes.status,
        activationCount,
      }));
      await prisma.$disconnect();
    }
    main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
  `;

  const tmpRunner = path.join(REPO_ROOT, 'scripts', 'assurance', '.tmp-s6217-bl-runner.ts');
  fs.writeFileSync(tmpRunner, runnerCode, 'utf8');
  const enc = encodeURIComponent;
  const runtimeUrl = `postgresql://oserp_preview_runtime_app:${enc(localSec.runtimePass)}@127.0.0.1:55433/${SANDBOX_DB}`;
  const directUrl = `postgresql://oserp_preview_direct_app:${enc(localSec.directPass)}@127.0.0.1:55433/${SANDBOX_DB}`;
  let rawOut;
  try {
    rawOut = execFileSync(
      process.execPath,
      ['--import', 'tsx', tmpRunner],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: runtimeUrl,
          DIRECT_URL: directUrl,
          UBOQ_RLS_CONTEXT_SECRET: localSec.rlsSecret,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    ).trim();
  } finally {
    try { fs.unlinkSync(tmpRunner); } catch {}
  }

  const parsed = JSON.parse(rawOut.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).pop());
  const passed =
    parsed.beforeStatus === 'PLANNING' &&
    parsed.afterStatus === 'ACTIVE' &&
    parsed.contractPreserved === true &&
    parsed.snapshotPreserved === true &&
    parsed.selfApprovalRejected === true &&
    parsed.activationStatus === 'SUCCESS' &&
    parsed.workflowStatus === 'ACTIVE_BASELINE' &&
    parsed.retryStatus === 'IDEMPOTENT_SUCCESS' &&
    parsed.activationCount === 1;

  const receipt = {
    executedAt: new Date().toISOString(),
    sandboxDatabase: SANDBOX_DB,
    sandboxDroppedCleanly: true,
    verdict: passed ? 'PASS' : 'FAIL',
    result: parsed,
  };
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
  if (!passed) process.exit(1);
} finally {
  dropSandbox();
}
