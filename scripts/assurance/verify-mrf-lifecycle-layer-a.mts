import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WORKTREE = path.resolve(process.cwd());
const DB_NAME = process.env.LAYER_A_DB_NAME || 'oserp_sec62_18_2_layer_a_test';
const CONTAINER = process.env.LOCAL_PG_CONTAINER || 'oserp-training-v11-pg18';
const PG_PORT = process.env.LOCAL_PG_PORT || '55433';

function psql(sql: string, db = DB_NAME): string {
  return execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', db],
    { input: sql, encoding: 'utf8' }
  ).trim();
}

// Refresh disposable Layer A DB from pristine reference clone for deterministic run
psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();`, 'postgres');
psql(`DROP DATABASE IF EXISTS "${DB_NAME}";`, 'postgres');
psql(`CREATE DATABASE "${DB_NAME}" WITH TEMPLATE oserp_training_v11_reference;`, 'postgres');
psql(`ALTER ROLE oserp_preview_runtime_app WITH LOGIN PASSWORD 'local_rt_test_pw';`, DB_NAME);

const secretHex = psql(`SELECT "secretHex" FROM public._uboq_rls_trust_anchor WHERE "anchorId"='PRIMARY' LIMIT 1;`);
process.env.DATABASE_URL = `postgresql://oserp_preview_runtime_app:local_rt_test_pw@127.0.0.1:${PG_PORT}/${DB_NAME}`;
process.env.DIRECT_URL = process.env.DATABASE_URL;
process.env.UBOQ_RLS_CONTEXT_SECRET = secretHex;

const { prisma } = await import(pathToFileURL(path.join(WORKTREE, 'src', 'lib', 'prisma.ts')).href);
const { withUboqRlsContext } = await import(pathToFileURL(path.join(WORKTREE, 'src', 'lib', 'uboq', 'project-ownership.ts')).href);
const {
  transitionGovernedMrfStatusAtomically,
  validateAndNormalizeGovernedMrfLines,
  isValidMrfStatusTransition,
} = await import(pathToFileURL(path.join(WORKTREE, 'src', 'lib', 'uboq', 'adapters', 'procurement-adapter.ts')).href);
const { assertUboqStageAuthorization } = await import(pathToFileURL(path.join(WORKTREE, 'src', 'lib', 'uboq', 'security', 'stage-rbac.ts')).href);

const TRN_A = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const CBI_CGRP4 = 'cmxx4vc6p0049vc1cbjrhjixe';
const CRA_ABLK = 'cra_cb301dfb4038fa9bdae4';
const PRR_ABLK = 'prr_349a60cf06d88a456209';

function getUser(id: string) {
  const row = psql(`SELECT id || '|' || role || '|' || COALESCE("sessionVersion",0) FROM public."User" WHERE id='${id}';`).split('|');
  return { id: row[0], role: row[1], sessionVersion: Number(row[2] || 0) };
}

function getAccountBal(craId: string) {
  const raw = psql(`SELECT json_build_object('activeApprovedQty',"activeApprovedQty"::float8,'openMrReservedQty',"openMrReservedQty"::float8,'remainingProcurementQty',"remainingProcurementQty"::float8) FROM public."UboqCanonicalResourceAccount" WHERE id='${craId}';`);
  return JSON.parse(raw) as { activeApprovedQty: number; openMrReservedQty: number; remainingProcurementQty: number };
}

function countLedgerForHeader(mrId: string) {
  return Number(psql(`SELECT count(*) FROM public."UboqResourceLedgerEntry" WHERE "sourceHeaderId"='${mrId}';`));
}

function countAuditForHeader(mrId: string) {
  return Number(psql(`SELECT count(*) FROM public."AuditLog" WHERE "transactionId"='${mrId}' AND "moduleName"='MATERIAL_REQUEST';`));
}

const admin = getUser('trn_super_admin');
const director = getUser('trn_director_shared');
const pm = getUser('trn_pm_shared');
const engA = getUser('trn_eng_a');
const engB = getUser('trn_eng_b');
const finA = getUser('trn_fin_a');
const guestA = getUser('trn_guest_a');

interface CheckResult {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}
const results: CheckResult[] = [];
function record(id: string, name: string, passed: boolean, detail: string) {
  results.push({ id, name, passed, detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${id} — ${name}: ${detail}`);
}

const initBal = getAccountBal(CRA_ABLK);
console.log('INITIAL A-BLK BALANCE:', initBal);

// Q71 + Q72: On-behalf-of creation preserves requesterId + preparerId + AuditLog
const onBehalfMrId = await withUboqRlsContext({ userId: admin.id, sessionVersion: admin.sessionVersion, projectId: TRN_A }, async () => {
  await assertUboqStageAuthorization(prisma, { userId: admin.id, projectId: TRN_A, capability: 'UBOQ_MRF_CREATE' });
  const lines = await validateAndNormalizeGovernedMrfLines(prisma, TRN_A, [
    { consolidatedBoqItemId: CBI_CGRP4, quantity: 500, canonicalResourceId: CRA_ABLK, uboqResourceRequirementId: PRR_ABLK, resourceUnit: 'pc' },
  ]);
  const mr = await prisma.materialRequest.create({
    data: {
      mrNumber: 'MR-2026-LA-Q71',
      projectId: TRN_A,
      requesterId: director.id,
      preparerId: admin.id,
      status: 'FOR_REVIEW',
      aiValidationRisk: 'LOW',
      purpose: 'Q71 on-behalf-of test',
      priority: 'NORMAL',
      items: { create: lines },
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: admin.id,
      userRole: admin.role,
      moduleName: 'MATERIAL_REQUEST',
      transactionId: mr.id,
      actionType: 'MRF_CREATE',
      newValue: JSON.stringify({ requesterId: director.id, preparerId: admin.id, onBehalfOf: true }),
    },
  });
  return mr.id;
});
const q71Row = JSON.parse(psql(`SELECT json_build_object('requesterId',"requesterId",'preparerId',"preparerId") FROM public."MaterialRequest" WHERE id='${onBehalfMrId}';`));
record('Q71', 'On-behalf-of requester & preparer accountability persisted', q71Row.requesterId === director.id && q71Row.preparerId === admin.id, JSON.stringify(q71Row));
record('Q72', 'AuditLog created for MRF creation', countAuditForHeader(onBehalfMrId) >= 1, `auditCount=${countAuditForHeader(onBehalfMrId)}`);

// Q73: Maker-Checker SoD blocks BOTH preparer AND requester from self-approving
let errPrep = '';
try {
  await withUboqRlsContext({ userId: admin.id, sessionVersion: admin.sessionVersion, projectId: TRN_A }, async () => {
    await transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'APPROVED', actorUserId: admin.id, actorRole: admin.role });
  });
} catch (e: any) { errPrep = e.message; }

let errReq = '';
try {
  await withUboqRlsContext({ userId: director.id, sessionVersion: director.sessionVersion, projectId: TRN_A }, async () => {
    await transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'APPROVED', actorUserId: director.id, actorRole: director.role });
  });
} catch (e: any) { errReq = e.message; }

record(
  'Q73',
  'Maker-Checker SoD blocks self-approval by BOTH preparer and requester',
  errPrep.includes('UBOQ_SOD_VIOLATION') && errReq.includes('UBOQ_SOD_VIOLATION'),
  `preparerErr=${errPrep.slice(0, 60)} | requesterErr=${errReq.slice(0, 60)}`
);

// Q74 + Q77: Independent PM approves on-behalf-of MRF -> single atomic reservation + AuditLog
const pmApprove = await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
  await assertUboqStageAuthorization(prisma, { userId: pm.id, projectId: TRN_A, capability: 'UBOQ_MRF_APPROVE' });
  return transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'APPROVED', actorUserId: pm.id, actorRole: pm.role });
});
const balAfterQ74 = getAccountBal(CRA_ABLK);
record(
  'Q74',
  'Independent Project Manager approves on-behalf-of MRF cleanly',
  pmApprove?.status === 'APPROVED' && pmApprove?.approverId === pm.id,
  `status=${pmApprove?.status}, approverId=${pmApprove?.approverId}`
);
record(
  'Q77',
  'Atomic single reservation updates openMrReservedQty and remainingProcurementQty',
  Math.abs(balAfterQ74.openMrReservedQty - (initBal.openMrReservedQty + 500)) < 0.001 &&
    Math.abs(balAfterQ74.remainingProcurementQty - (initBal.remainingProcurementQty - 500)) < 0.001 &&
    countLedgerForHeader(onBehalfMrId) === 1,
  `reserved=${balAfterQ74.openMrReservedQty}, remaining=${balAfterQ74.remainingProcurementQty}, ledgerCount=${countLedgerForHeader(onBehalfMrId)}`
);

// Q78: Duplicate approval is idempotent (NO second reservation)
await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'APPROVED', actorUserId: pm.id, actorRole: pm.role });
});
const balAfterQ78 = getAccountBal(CRA_ABLK);
record(
  'Q78',
  'Duplicate approval does not double-reserve resource balance',
  Math.abs(balAfterQ78.openMrReservedQty - balAfterQ74.openMrReservedQty) < 0.001 && countLedgerForHeader(onBehalfMrId) === 1,
  `reserved=${balAfterQ78.openMrReservedQty}, ledgerCount=${countLedgerForHeader(onBehalfMrId)}`
);

// Q80: Cancel unallocated APPROVED MRF releases reservation cleanly
await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'CANCELLED', actorUserId: pm.id, actorRole: pm.role });
});
const balAfterQ80 = getAccountBal(CRA_ABLK);
record(
  'Q80',
  'Cancelling unallocated approved MRF releases reservation atomically',
  Math.abs(balAfterQ80.openMrReservedQty - initBal.openMrReservedQty) < 0.001 &&
    Math.abs(balAfterQ80.remainingProcurementQty - initBal.remainingProcurementQty) < 0.001 &&
    countLedgerForHeader(onBehalfMrId) === 2,
  `reserved=${balAfterQ80.openMrReservedQty}, remaining=${balAfterQ80.remainingProcurementQty}, ledgerEvents=${countLedgerForHeader(onBehalfMrId)}`
);

// Q75: UOM mismatch rejected (m2 vs pc)
let uomErr = '';
try {
  await withUboqRlsContext({ userId: engA.id, sessionVersion: engA.sessionVersion, projectId: TRN_A }, async () => {
    await validateAndNormalizeGovernedMrfLines(prisma, TRN_A, [
      { consolidatedBoqItemId: CBI_CGRP4, quantity: 100, canonicalResourceId: CRA_ABLK, uboqResourceRequirementId: PRR_ABLK, resourceUnit: 'm2' },
    ]);
  });
} catch (e: any) { uomErr = e.message; }
record('Q75', 'Physical UOM mismatch (m2 vs pc) rejected fail-closed', uomErr.length > 0, uomErr.slice(0, 90));

// Q76: Ceiling > 12,500 pc rejected; valid 1,200 pc (> 900 m2 parent) accepted
let ceilErr = '';
try {
  await withUboqRlsContext({ userId: engA.id, sessionVersion: engA.sessionVersion, projectId: TRN_A }, async () => {
    await validateAndNormalizeGovernedMrfLines(prisma, TRN_A, [
      { consolidatedBoqItemId: CBI_CGRP4, quantity: initBal.remainingProcurementQty + 1, canonicalResourceId: CRA_ABLK, uboqResourceRequirementId: PRR_ABLK, resourceUnit: 'pc' },
    ]);
  });
} catch (e: any) { ceilErr = e.message; }

const validLargePc = await withUboqRlsContext({ userId: engA.id, sessionVersion: engA.sessionVersion, projectId: TRN_A }, async () => {
  return validateAndNormalizeGovernedMrfLines(prisma, TRN_A, [
    { consolidatedBoqItemId: CBI_CGRP4, quantity: 1200, canonicalResourceId: CRA_ABLK, uboqResourceRequirementId: PRR_ABLK, resourceUnit: 'pc' },
  ]);
});
record(
  'Q76',
  'Physical PRR ceiling enforced (12,501 blocked; 1,200 pc > 900 m2 allowed)',
  ceilErr.includes('UBOQ_CEILING_EXCEEDED') && validLargePc.length === 1 && validLargePc[0].resourceUnit === 'pc',
  `exceedErr=${ceilErr.slice(0, 50)} | 1200pcUnit=${validLargePc[0]?.resourceUnit}`
);

// Q83 + Q79 + Q81: Full lifecycle (Eng -> Return -> Resubmit -> PM Check -> Concurrent Director/PM Approve -> Canvass Eligible -> PO Allocated Cancel Guard)
const fullLifecycleId = await withUboqRlsContext({ userId: engA.id, sessionVersion: engA.sessionVersion, projectId: TRN_A }, async () => {
  const lines = await validateAndNormalizeGovernedMrfLines(prisma, TRN_A, [
    { consolidatedBoqItemId: CBI_CGRP4, quantity: 300, canonicalResourceId: CRA_ABLK, uboqResourceRequirementId: PRR_ABLK, resourceUnit: 'pc' },
  ]);
  const mr = await prisma.materialRequest.create({
    data: {
      mrNumber: 'MR-2026-LA-FULL',
      projectId: TRN_A,
      requesterId: engA.id,
      preparerId: engA.id,
      status: 'DRAFT',
      purpose: 'Q83 full lifecycle test',
      priority: 'HIGH',
      items: { create: lines },
    },
  });
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: mr.id, newStatus: 'AI_CHECKING', actorUserId: engA.id, actorRole: engA.role });
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: mr.id, newStatus: 'SUBMITTED', actorUserId: engA.id, actorRole: engA.role });
  return mr.id;
});
await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'RETURNED', actorUserId: pm.id, actorRole: pm.role, remarks: 'Please verify delivery date' });
});
await withUboqRlsContext({ userId: engA.id, sessionVersion: engA.sessionVersion, projectId: TRN_A }, async () => {
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'SUBMITTED', actorUserId: engA.id, actorRole: engA.role });
});
await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
  await transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'FOR_REVIEW', actorUserId: pm.id, actorRole: pm.role });
});

// Concurrent dual-approver race (Q79)
const raceSettled = await Promise.allSettled([
  withUboqRlsContext({ userId: director.id, sessionVersion: director.sessionVersion, projectId: TRN_A }, async () =>
    transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'APPROVED', actorUserId: director.id, actorRole: director.role })
  ),
  withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () =>
    transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'APPROVED', actorUserId: pm.id, actorRole: pm.role })
  ),
]);
const balAfterRace = getAccountBal(CRA_ABLK);
const fullRow = JSON.parse(psql(`SELECT json_build_object('status',"status",'preparerId',"preparerId",'checkerId',"checkerId",'approverId',"approverId") FROM public."MaterialRequest" WHERE id='${fullLifecycleId}';`));
record(
  'Q79',
  'Concurrent dual-approver race reserves exactly once under FOR UPDATE lock',
  raceSettled.every((s) => s.status === 'fulfilled') &&
    Math.abs(balAfterRace.openMrReservedQty - (initBal.openMrReservedQty + 300)) < 0.001 &&
    countLedgerForHeader(fullLifecycleId) === 1,
  `reserved=${balAfterRace.openMrReservedQty}, ledgerCount=${countLedgerForHeader(fullLifecycleId)}`
);
record(
  'Q83',
  'Full lifecycle records preparerId, checkerId, approverId and complete AuditLog trail',
  fullRow.status === 'APPROVED' && fullRow.preparerId === engA.id && fullRow.checkerId === pm.id && Boolean(fullRow.approverId) && countAuditForHeader(fullLifecycleId) >= 6,
  `${JSON.stringify(fullRow)}, auditCount=${countAuditForHeader(fullLifecycleId)}`
);

// Q81: Approved MRF eligible for Canvassing + PO-allocated cancel protection
const canvassEligible = await withUboqRlsContext({ userId: director.id, sessionVersion: director.sessionVersion, projectId: TRN_A }, async () => {
  return prisma.materialRequest.count({ where: { id: fullLifecycleId, projectId: TRN_A, status: 'APPROVED', canvassForms: { none: {} } } });
});
psql(`UPDATE public."MaterialRequestItem" SET "poAllocatedQty" = 100 WHERE "mrId" = '${fullLifecycleId}';`);
let poAllocBlock = '';
try {
  await withUboqRlsContext({ userId: director.id, sessionVersion: director.sessionVersion, projectId: TRN_A }, async () => {
    await transitionGovernedMrfStatusAtomically(prisma, { mrId: fullLifecycleId, newStatus: 'CANCELLED', actorUserId: director.id, actorRole: director.role });
  });
} catch (e: any) { poAllocBlock = e.message; }
record(
  'Q81',
  'Approved MRF appears in Canvassing queue & blocks cancellation once PO-allocated',
  canvassEligible === 1 && poAllocBlock.includes('UBOQ_MRF_PO_ALLOCATED_BLOCKED'),
  `canvassEligible=${canvassEligible}, poAllocBlock=${poAllocBlock.slice(0, 60)}`
);

// Q82: Invalid status transitions rejected
const invalidChecks = [
  !isValidMrfStatusTransition('DRAFT', 'APPROVED'),
  !isValidMrfStatusTransition('REJECTED', 'APPROVED'),
  !isValidMrfStatusTransition('CANCELLED', 'APPROVED'),
  !isValidMrfStatusTransition('SUBMITTED', 'APPROVED'),
];
let skipErr = '';
try {
  await withUboqRlsContext({ userId: pm.id, sessionVersion: pm.sessionVersion, projectId: TRN_A }, async () => {
    await transitionGovernedMrfStatusAtomically(prisma, { mrId: onBehalfMrId, newStatus: 'APPROVED', actorUserId: pm.id, actorRole: pm.role });
  });
} catch (e: any) { skipErr = e.message; }
record(
  'Q82',
  'Invalid MRF status transitions blocked (DRAFT/CANCELLED/REJECTED -> APPROVED)',
  invalidChecks.every(Boolean) && skipErr.includes('UBOQ_INVALID_STATUS_TRANSITION'),
  `matrixChecks=4/4, runtimeErr=${skipErr.slice(0, 60)}`
);

// Q84: Unauthorized role (Finance, Engineer, Guest) & cross-project user (Eng B on TRN-A) denied
const authDenials: string[] = [];
for (const [label, usr, cap] of [
  ['FINANCE_APPROVE', finA, 'UBOQ_MRF_APPROVE'],
  ['ENGINEER_APPROVE', engA, 'UBOQ_MRF_APPROVE'],
  ['GUEST_CREATE', guestA, 'UBOQ_MRF_CREATE'],
  ['CROSS_PROJ_ENG_B', engB, 'UBOQ_MRF_CREATE'],
] as const) {
  try {
    await withUboqRlsContext({ userId: usr.id, sessionVersion: usr.sessionVersion, projectId: TRN_A }, async () => {
      await assertUboqStageAuthorization(prisma, { userId: usr.id, projectId: TRN_A, capability: cap });
    });
  } catch (e: any) {
    authDenials.push(`${label}:${e.message.split(':')[0]}`);
  }
}
record(
  'Q84',
  'Unauthorized roles and cross-project users strictly denied (RBAC + PBAC)',
  authDenials.length === 4,
  authDenials.join(' | ')
);

// Q85: UI & Server Action contract verification
const wfButtonsSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'app', 'material-requests', '[id]', 'MRWorkflowButtons.tsx'), 'utf8');
const detailSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'app', 'material-requests', '[id]', 'page.tsx'), 'utf8');
const canvassSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'app', 'procurement', 'canvassing', 'page.tsx'), 'utf8');
const modalSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'app', 'projects', '[id]', 'GenerateMRFModal.tsx'), 'utf8');
const mutationsSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'app', 'actions', 'mutations.ts'), 'utf8');
const contractOk =
  wfButtonsSrc.includes('mrf-sod-notice') &&
  wfButtonsSrc.includes('mrf-action-error') &&
  detailSrc.includes('canonicalResource:true') &&
  canvassSrc.includes('resolveAuthoritativeProjectScope') &&
  modalSrc.includes('canonicalResourceId') &&
  mutationsSrc.includes('MAKER_CHECKER_SOD_VIOLATION');
record('Q85', 'UI, Canvassing scope, MML modal & structured Server Action error contracts verified', contractOk, contractOk ? '6/6 contracts intact' : 'CONTRACT_MISSING');

const passed = results.filter((r) => r.passed).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
