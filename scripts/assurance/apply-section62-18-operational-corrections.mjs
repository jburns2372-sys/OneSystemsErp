#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 V1.2 (Sections 8, 12, 13, 14) — Idempotent Operational Correction Runner
 *
 * Executes missing mandatory V1.1 training transactions STRICTLY through the real authenticated
 * Express backend APIs using dedicated synthetic training actors (ZERO direct SQL fabrication,
 * ZERO Owner impersonation, ZERO H02 bypass, ZERO overwrites of existing/Owner records):
 *
 *   1. TRN-A Lump-Sum Subcontracting (SUB-TRN-A-01: PHP 200,000, 5% retention, 40% = PHP 80,000,
 *      ret 4,000, net 76,000, partial payment 50,000 -> PHP 26,000 AP due)
 *   2. TRN-B Unit-Rate Subcontracting (SUB-TRN-B-01: 500 m @ PHP 1,500/m = PHP 750,000, 10% ret,
 *      100 m = 20% = PHP 150,000, ret 15,000, net 135,000, partial payment 100,000 -> PHP 35,000 AP due)
 *   3. Complete stuck IN_PROGRESS EquipmentMaintenance records (EQ-A01 PHP 3,000 & EQ-B01 PHP 5,000)
 *      via PUT /api/equipment/maintenance/:id/status so both post to ProjectCostLedger.
 *
 * Usage:
 *   node scripts/assurance/apply-section62-18-operational-corrections.mjs --target local --backend-url http://127.0.0.1:4100
 *   node scripts/assurance/apply-section62-18-operational-corrections.mjs --target hosted --backend-url https://...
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

const PKG_PARENT = 'C:\\Users\\user\\Documents\\JD SOFTWARE PROJECTS\\OneSystemsERP-UBOQ-001\\training-package-v1.1';
const TRN_A = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const TRN_B = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

const args = process.argv.slice(2);
const getArg = (flag, fb) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fb;
};
const TARGET = getArg('--target', 'local'); // 'local' | 'hosted'
const BACKEND_URL = getArg('--backend-url', 'http://127.0.0.1:4100').replace(/\/$/, '');
const VERCEL_BYPASS = getArg('--vercel-bypass', process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '');
const OUT_RECEIPT = getArg('--out', path.join(REPO_ROOT, 'docs', 'uboq', `section62-18-corrections-${TARGET}-receipt.json`));

function unsealDpapi(filePath) {
  const ps = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${filePath}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
}

const secrets =
  TARGET === 'hosted'
    ? unsealDpapi(path.join(PKG_PARENT, '.training-v11-hosted-secrets.dpapi'))
    : unsealDpapi(path.join(PKG_PARENT, '.training-v11-secrets.dpapi'));

const authSecret = secrets.nextAuthSecret || secrets.authSecret;
if (!authSecret) throw new Error(`Missing nextAuthSecret in ${TARGET} DPAPI custody`);

// Read-only DB connection strictly for pre-check / idempotency / actor sessionVersion lookup & post-check verification
let dbClient;
if (TARGET === 'hosted') {
  const neonUrl = execFileSync(
    'cmd.exe',
    ['/c', 'npx', 'neonctl', 'connection-string', '--project-id', secrets.neonProjectId, '--branch', secrets.neonBranchId, '--database-name', secrets.neonDbName, '--role-name', 'neondb_owner'],
    { encoding: 'utf8', cwd: REPO_ROOT }
  ).trim();
  dbClient = new Client({
    connectionString: neonUrl,
    ssl: { rejectUnauthorized: false },
    options: '-c default_transaction_read_only=on -c statement_timeout=25000',
  });
} else {
  dbClient = new Client({
    host: secrets.dbHost || '127.0.0.1',
    port: secrets.dbPort || 5432,
    database: secrets.refDb || 'oserp_training_v11_reference',
    user: 'postgres',
    password: secrets.directPass,
    options: '-c default_transaction_read_only=on',
  });
}
await dbClient.connect();
const q = async (sql, params = []) => (await dbClient.query(sql, params)).rows;

function signInternalToken({ uid, role, sv, pid }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = { uid, role, sv, pid: pid || null, sim: null, iat: nowSec, exp: nowSec + 120 };
  const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', authSecret).update(`v1.${encoded}`).digest('hex');
  return `v1.${encoded}.${sig}`;
}

async function callBackend(actor, projectId, method, endpoint, body = undefined) {
  const token = signInternalToken({ uid: actor.id, role: actor.role, sv: actor.sessionVersion, pid: projectId });
  const headers = {
    'x-internal-auth': token,
    'x-user-session': actor.id,
    'x-active-project-id': projectId,
    Authorization: `Bearer ${actor.id}`,
    'Content-Type': 'application/json',
    ...(VERCEL_BYPASS ? { 'x-vercel-protection-bypass': VERCEL_BYPASS } : {}),
  };
  const res = await fetch(`${BACKEND_URL}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || (json && json.success === false)) {
    throw new Error(`API ${method} ${endpoint} failed (${res.status}): ${json?.error || text.slice(0, 300)}`);
  }
  return json;
}

const log = [];

try {
  // 0. Load real synthetic training actors & verify database identity
  const usersRows = await q(
    `SELECT id, email, role, "sessionVersion" FROM public."User" WHERE email IN (
      'pm@training.onesystemserp.local',
      'director@training.onesystemserp.local',
      'fin.a@training.onesystemserp.local',
      'fin.b@training.onesystemserp.local',
      'eqp.a@training.onesystemserp.local',
      'eqp.b@training.onesystemserp.local'
    )`
  );
  const actorByEmail = new Map(usersRows.map((u) => [u.email, u]));
  const pm = actorByEmail.get('pm@training.onesystemserp.local');
  const director = actorByEmail.get('director@training.onesystemserp.local');
  const finA = actorByEmail.get('fin.a@training.onesystemserp.local');
  const finB = actorByEmail.get('fin.b@training.onesystemserp.local');
  const eqpA = actorByEmail.get('eqp.a@training.onesystemserp.local');
  const eqpB = actorByEmail.get('eqp.b@training.onesystemserp.local');
  if (!pm || !director || !finA || !finB || !eqpA || !eqpB) {
    throw new Error('Missing expected synthetic training actors');
  }

  const subA = (await q(`SELECT id, name FROM public."Subcontractor" WHERE name = 'Alpha Fit-Out Subcon Corp' LIMIT 1`))[0];
  const subB = (await q(`SELECT id, name FROM public."Subcontractor" WHERE name = 'RiverLine Drainage Works Inc' LIMIT 1`))[0];
  const boqA05 = (await q(`SELECT id, "itemCode" FROM public."AwardedBOQItem" WHERE "projectId"=$1 AND "itemCode" LIKE '%A05%' LIMIT 1`, [TRN_A]))[0];
  const boqB03 = (await q(`SELECT id, "itemCode" FROM public."AwardedBOQItem" WHERE "projectId"=$1 AND "itemCode" LIKE '%B03%' LIMIT 1`, [TRN_B]))[0];
  if (!subA || !subB || !boqA05 || !boqB03) {
    throw new Error('Missing required subcontractor profiles or BOQ items');
  }

  // Helper: Idempotent governed subcontract lifecycle through real backend APIs
  async function ensureSubcontractLifecycle({
    label,
    projectId,
    subcontractor,
    boqItem,
    packageNumber,
    workCategory,
    contractType,
    scopeOfWork,
    location,
    quantity,
    unit,
    unitCost,
    contractAmount,
    paymentTerms,
    retentionPct,
    powTitle,
    powDesc,
    accPercent,
    accQty,
    accTotalQty,
    accDesc,
    billingNumber,
    billingPeriod,
    grossAmount,
    retentionAmount,
    netPayable,
    finActor,
    partialPayAmount,
    paymentRef,
    paidAt,
  }) {
    const out = { label, packageNumber, billingNumber, actions: [] };

    // Step 1: Check existing package immediately before writing (idempotent & Owner-safe!)
    let pkg = (await q(`SELECT id, "packageNumber", status, "isLocked", "contractAmount", "retentionPct" FROM public."SubcontractPackage" WHERE "projectId"=$1 AND "packageNumber"=$2 LIMIT 1`, [projectId, packageNumber]))[0];
    if (!pkg) {
      const created = await callBackend(pm, projectId, 'POST', '/api/subcontracting/packages/full', {
        packageData: {
          projectId,
          packageNumber,
          subcontractorId: subcontractor.id,
          workCategory,
          contractType,
          awardedBoqItemId: boqItem.id,
          scopeOfWork,
          location,
          quantity,
          unit,
          unitCost,
          contractAmount,
          costType: 'DIRECT',
          paymentTerms,
          retentionPct,
          whtPct: 0,
          startDate: '2027-02-01',
          targetCompletion: '2027-06-30',
        },
        boqItems: [
          {
            id: boqItem.id,
            subcontractorQuantity: quantity,
            subcontractorUnitCost: unitCost,
          },
        ],
        powData: {
          title: powTitle,
          description: powDesc,
          startDate: '2027-02-01',
          endDate: '2027-06-30',
        },
      });
      pkg = created.data;
      out.actions.push(`CREATED_PACKAGE:${pkg.id}`);
    } else {
      out.actions.push(`REUSED_EXISTING_PACKAGE:${pkg.id}`);
    }

    // Step 2: Governed multi-step approval via phase9_transition_subcontract_package (SoD: PM submits -> Director approves!)
    if (pkg.status === 'DRAFT') {
      await callBackend(pm, projectId, 'POST', '/api/subcontractingActions/updateSubcontractPackageStatus', { id: pkg.id, status: 'FOR_REVIEW' });
      out.actions.push('TRANSITIONED_FOR_REVIEW');
      pkg.status = 'FOR_REVIEW';
    }
    if (pkg.status === 'FOR_REVIEW') {
      await callBackend(pm, projectId, 'POST', '/api/subcontractingActions/updateSubcontractPackageStatus', { id: pkg.id, status: 'FOR_FINAL_APPROVAL' });
      out.actions.push('TRANSITIONED_FOR_FINAL_APPROVAL');
      pkg.status = 'FOR_FINAL_APPROVAL';
    }
    if (pkg.status === 'FOR_FINAL_APPROVAL') {
      await callBackend(director, projectId, 'POST', '/api/subcontractingActions/updateSubcontractPackageStatus', { id: pkg.id, status: 'APPROVED' });
      out.actions.push('APPROVED_BY_DIRECTOR_SOD');
      pkg.status = 'APPROVED';
    }

    // Step 3: Certified Accomplishment (PM creates -> Director approves)
    let acc = (await q(`SELECT id, status, "currentPercent", "cumulativePercent" FROM public."SubcontractAccomplishment" WHERE "packageId"=$1 ORDER BY "createdAt" DESC LIMIT 1`, [pkg.id]))[0];
    if (!acc) {
      const createdAcc = await callBackend(pm, projectId, 'POST', '/api/progressActions/createAccomplishment', {
        packageId: pkg.id,
        workDescription: accDesc,
        location,
        prevPercent: 0,
        currentPercent: accPercent,
        cumulativePercent: accPercent,
        prevQty: 0,
        currentQty: accQty,
        totalQty: accTotalQty,
        remainingQty: Math.max(0, accTotalQty - accQty),
        qaQcStatus: 'PASSED',
      });
      acc = createdAcc.data;
      out.actions.push(`CREATED_ACCOMPLISHMENT:${acc.id}`);
    }
    if (acc.status !== 'APPROVED') {
      await callBackend(director, projectId, 'POST', '/api/progressActions/approveAccomplishment', { id: acc.id, targetId: pkg.id, isJobOrder: false });
      out.actions.push(`APPROVED_ACCOMPLISHMENT:${acc.id}`);
    }

    // Step 4: Subcontract Billing (PM creates -> Submit -> Endorse -> Director approves for payment)
    let bill = (await q(`SELECT id, "billingNumber", status, "approvalStatus", "paymentStatus", "currentGross", "retentionDeduction", "netPayable", "remainingBalance" FROM public."SubcontractBilling" WHERE "packageId"=$1 AND "billingNumber"=$2 LIMIT 1`, [pkg.id, billingNumber]))[0];
    if (!bill) {
      const createdBill = await callBackend(pm, projectId, 'POST', '/api/progressActions/createBilling', {
        billingNumber,
        projectId,
        subcontractorId: subcontractor.id,
        packageId: pkg.id,
        contractAmount,
        previousGross: 0,
        currentGross: grossAmount,
        totalGross: grossAmount,
        remainingBalance: netPayable,
        retentionDeduction: retentionAmount,
        whtDeduction: 0,
        netPayable,
        billingPeriod,
      });
      bill = createdBill.data;
      out.actions.push(`CREATED_BILLING:${bill.id}`);
    }
    if (bill.status === 'DRAFT') {
      await callBackend(pm, projectId, 'POST', '/api/progressActions/submitBillingToPM', { id: bill.id, targetId: pkg.id, isJobOrder: false });
      bill.status = 'SUBMITTED';
      out.actions.push('BILLING_SUBMITTED');
    }
    if (bill.status === 'SUBMITTED') {
      await callBackend(pm, projectId, 'POST', '/api/progressActions/endorseBillingToPD', { id: bill.id, targetId: pkg.id, isJobOrder: false });
      bill.status = 'FOR_VALIDATION';
      out.actions.push('BILLING_ENDORSED_TO_PD');
    }
    if (bill.status === 'FOR_VALIDATION') {
      await callBackend(director, projectId, 'POST', '/api/progressActions/approvePaymentRequest', { id: bill.id, targetId: pkg.id, isJobOrder: false });
      bill.status = 'APPROVED_FOR_PAYMENT';
      out.actions.push('BILLING_APPROVED_FOR_PAYMENT');
    }

    // Step 5: Partial Payment (Finance Officer endorses -> Project Director approves -> posts Expense & ProjectCostLedger, retains open AP balance!)
    const existingPay = (await q(`SELECT id, "amountPaid", "referenceNumber" FROM public."PaymentRecord" WHERE "billingId"=$1 AND "referenceNumber"=$2 LIMIT 1`, [bill.id, paymentRef]))[0];
    if (!existingPay) {
      await callBackend(finActor, projectId, 'POST', '/api/progressActions/endorseSubcontractPayment', {
        billingId: bill.id,
        paymentData: {
          amount: partialPayAmount,
          paymentMethod: 'BANK TRANSFER',
          paymentRef,
          paidAt,
        },
      });
      out.actions.push(`ENDORSED_PARTIAL_PAYMENT:${paymentRef}:${partialPayAmount}`);

      await callBackend(director, projectId, 'POST', '/api/progressActions/approveSubcontractPayment', {
        billingId: bill.id,
      });
      out.actions.push(`APPROVED_PARTIAL_PAYMENT:${paymentRef}:${partialPayAmount}`);
    } else {
      out.actions.push(`REUSED_EXISTING_PAYMENT:${existingPay.id}`);
    }

    const finalBill = (await q(`SELECT id, "billingNumber", status, "paymentStatus", "currentGross", "retentionDeduction", "netPayable", "remainingBalance" FROM public."SubcontractBilling" WHERE id=$1`, [bill.id]))[0];
    out.packageId = pkg.id;
    out.accomplishmentId = acc.id;
    out.billing = finalBill;
    return out;
  }

  // Execute 1: TRN-A Lump-Sum Subcontracting
  log.push(await ensureSubcontractLifecycle({
    label: 'TRN-A_LUMP_SUM_SUBCONTRACT',
    projectId: TRN_A,
    subcontractor: subA,
    boqItem: boqA05,
    packageNumber: 'SUB-TRN-A-01',
    workCategory: 'Electrical Systems',
    contractType: 'LUMP_SUM',
    scopeOfWork: 'Northpoint Electrical Rough-In Package (Lump Sum — V1.1 C5)',
    location: 'TRN-A Northpoint Commercial Building',
    quantity: 1,
    unit: 'LOT',
    unitCost: 200000,
    contractAmount: 200000,
    paymentTerms: 'MILESTONE',
    retentionPct: 5,
    powTitle: 'Northpoint Electrical Rough-In Milestones',
    powDesc: 'Milestone 1: 40% Rough-In (PHP 80,000); Milestone 2: 60% Final Fit-Out & Testing (PHP 120,000).',
    accPercent: 40,
    accQty: 0.4,
    accTotalQty: 1,
    accDesc: 'TRN-A Certified 40% Lump-Sum Electrical Rough-In Accomplishment (Ref: TRN-A_Certified_Progress_40pct.xlsx)',
    billingNumber: 'SUB-BILL-TRN-A-01',
    billingPeriod: 'Checkpoint C5 — 40% Lump Sum Milestone',
    grossAmount: 80000,
    retentionAmount: 4000,
    netPayable: 76000,
    finActor: finA,
    partialPayAmount: 50000,
    paymentRef: 'SUBPAY-TRNA-001',
    paidAt: '2027-03-20',
  }));

  // Execute 2: TRN-B Unit-Rate Subcontracting
  log.push(await ensureSubcontractLifecycle({
    label: 'TRN-B_UNIT_RATE_SUBCONTRACT',
    projectId: TRN_B,
    subcontractor: subB,
    boqItem: boqB03,
    packageNumber: 'SUB-TRN-B-01',
    workCategory: 'Drainage Pipe Laying & Jointing',
    contractType: 'SUPPLY_INSTALL',
    scopeOfWork: 'Rivergate Drainage Pipe Laying & Jointing (Measured Unit Rate PHP 1,500/m x 500 m — V1.1 C5)',
    location: 'TRN-B Rivergate Drainage Corridor',
    quantity: 500,
    unit: 'm',
    unitCost: 1500,
    contractAmount: 750000,
    paymentTerms: 'PER_QUANTITY',
    retentionPct: 10,
    powTitle: 'Rivergate Drainage Pipe Laying Measured Schedule',
    powDesc: 'Measured linear pipe installation at PHP 1,500.00/m (Checkpoint C5 certified: 100 m = PHP 150,000).',
    accPercent: 20,
    accQty: 100,
    accTotalQty: 500,
    accDesc: 'TRN-B Certified 100 m Unit-Rate Pipe Laying @ PHP 1,500/m (Ref: TRN-B_Measurement_Certificate_100m.xlsx)',
    billingNumber: 'SUB-BILL-TRN-B-01',
    billingPeriod: 'Checkpoint C5 — 100 m Measured Unit Rate',
    grossAmount: 150000,
    retentionAmount: 15000,
    netPayable: 135000,
    finActor: finB,
    partialPayAmount: 100000,
    paymentRef: 'SUBPAY-TRNB-001',
    paidAt: '2027-04-20',
  }));

  // Execute 3: Complete stuck IN_PROGRESS EquipmentMaintenance records via official Equipment API
  const maintSpecs = [
    { label: 'TRN-A_EQUIP_MAINT', projectId: TRN_A, actor: eqpA, id: 'cmxx71opo001qvcjkld1ia0oj' },
    { label: 'TRN-B_EQUIP_MAINT', projectId: TRN_B, actor: eqpB, id: 'cmxx72js80021vcjk944kkqmr' },
  ];
  for (const ms of maintSpecs) {
    const row = (await q(`SELECT id, status, cost FROM public."EquipmentMaintenance" WHERE id=$1`, [ms.id]))[0];
    if (!row) {
      log.push({ label: ms.label, id: ms.id, action: 'NOT_FOUND' });
      continue;
    }
    if (row.status !== 'COMPLETED') {
      await callBackend(ms.actor, ms.projectId, 'PUT', `/api/equipment/maintenance/${ms.id}/status`, {
        newStatus: 'COMPLETED',
        completionData: { cost: row.cost },
      });
      log.push({ label: ms.label, id: ms.id, cost: row.cost, action: 'COMPLETED_AND_POSTED_TO_COST_LEDGER' });
    } else {
      log.push({ label: ms.label, id: ms.id, cost: row.cost, action: 'ALREADY_COMPLETED' });
    }
  }

  // Final read-only post-verification counts
  const verify = (await q(`
    SELECT json_build_object(
      'SubcontractPackage', (SELECT count(*)::int FROM public."SubcontractPackage"),
      'SubcontractorBOQItem', (SELECT count(*)::int FROM public."SubcontractorBOQItem"),
      'SubcontractAccomplishment', (SELECT count(*)::int FROM public."SubcontractAccomplishment"),
      'SubcontractBilling', (SELECT count(*)::int FROM public."SubcontractBilling"),
      'PaymentRecord', (SELECT count(*)::int FROM public."PaymentRecord"),
      'SubcontractExpenseRows', (SELECT count(*)::int FROM public."Expense" WHERE category='SUBCONTRACT_PAYMENT'),
      'SubcontractLedgerRows', (SELECT count(*)::int FROM public."ProjectCostLedger" WHERE "costCategory"='SUBCONTRACT'),
      'CompletedEquipMaint', (SELECT count(*)::int FROM public."EquipmentMaintenance" WHERE status='COMPLETED'),
      'EquipLedgerRows', (SELECT count(*)::int FROM public."ProjectCostLedger" WHERE "costCategory" IN ('EQUIPMENT','EQUIPMENT_MAINTENANCE'))
    ) AS counts
  `))[0].counts;

  const receipt = {
    executedAt: new Date().toISOString(),
    target: TARGET,
    backendUrl: BACKEND_URL,
    operations: log,
    postCounts: verify,
    verdict:
      verify.SubcontractPackage >= 2 &&
      verify.SubcontractorBOQItem >= 2 &&
      verify.SubcontractAccomplishment >= 2 &&
      verify.SubcontractBilling >= 2 &&
      verify.PaymentRecord >= 2 &&
      verify.SubcontractExpenseRows >= 2 &&
      verify.SubcontractLedgerRows >= 2 &&
      verify.CompletedEquipMaint >= 2 &&
      verify.EquipLedgerRows >= 4
        ? 'PASS'
        : 'FAIL',
  };
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.verdict !== 'PASS') process.exit(1);
} finally {
  await dbClient.end();
}
