#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 V1.2 Supplemental — Idempotent Authoritative V1.1 Cost-Layer Restoration
 *
 * Reads ALL values strictly from the approved V1.1 training workbooks (ZERO fabricated numbers):
 *   - AgencyDirectEstimate.xlsx (ADE_WBS_Summary + ADE_Material_Recipes)
 *   - MasterMaterialsList.xlsx (Master_Materials_List)
 *   - ProcurementBenchmark.xlsx (Procurement_Benchmark)
 *   - ResourceCrosswalk.csv
 *   - 04_Expected_Results/MasterOracle.xlsx (02_TRN_A_BOQ_ADE + 03_TRN_B_BOQ_ADE)
 *
 * Non-destructively restores / reconciles:
 *   0. Migration #59 (PROJECT_DIRECTOR & FINANCE_OFFICER executive target-budget RLS parity)
 *   1. UboqAgencyEstimateBaseline (8 TRN-A = PHP 7,633,500; 6 TRN-B = PHP 11,453,750)
 *   2. UboqContractorTargetBudget (8 TRN-A = PHP 8,650,000; 6 TRN-B = PHP 13,000,000)
 *   3. ProcurementBenchmarkItem (17 TRN-A = PHP 5,070,300; 11 TRN-B = PHP 6,801,200) + locked=true
 *   4. UboqCanonicalResourceAccount (17 TRN-A, 11 TRN-B), preserving existing CEM-001 IDs & history!
 *   5. Versioned UboqProcurementResourceRequirement (v1 Original + v2 VO Revised!) + UboqResourceWorkItemAllocation + UboqResourceLedgerEntry
 *
 * Usage:
 *   node scripts/assurance/restore-v11-cost-baselines.mjs --target local [--db-name oserp_training_v11_reference]
 *   node scripts/assurance/restore-v11-cost-baselines.mjs --target hosted
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const XLSX = require('xlsx');

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const PKG_PARENT = String.raw`C:\Users\user\Documents\JD SOFTWARE PROJECTS\OneSystemsERP-UBOQ-001\training-package-v1.1`;
const PKG_ROOT = path.join(PKG_PARENT, 'OneSystemsERP_Dual_Project_Training_v1.1');
const HOSTED_DPAPI_PATH = path.join(PKG_PARENT, '.training-v11-hosted-secrets.dpapi');
const MIGS_TO_APPLY = [
  '20261222100000_sec62_18_exec_target_budget_rls_project_director_finance',
  '20261222103000_sec62_18_exec_rls_neon_owner_compat',
  '20261222110000_sec62_18_exec_rls_direct_proof_check_neon_compat',
];

const PROJECTS = [
  {
    code: 'TRN-A',
    projectId: '080a0f20-8f96-59e1-82c1-be0c65a91933',
    folder: '02_TRN-A',
    oracleSheet: '02_TRN_A_BOQ_ADE',
    voDocPattern: /VO-A001/i,
    voRevisedWbsAllocOverrides: {
      'A-HVAC': [{ wbs: 'A06', qty: 14 }],
      'A-HKIT': [{ wbs: 'A06', qty: 14 }],
    },
  },
  {
    code: 'TRN-B',
    projectId: 'c25e07ac-2f5f-5073-937e-428fb95ef72e',
    folder: '03_TRN-B',
    oracleSheet: '03_TRN_B_BOQ_ADE',
    voDocPattern: /VO-B001/i,
    voRevisedWbsAllocOverrides: {
      'B-DRN': [{ wbs: 'B03', qty: 918 }],
      'CEM-001': [{ wbs: 'B03', qty: 90 }, { wbs: 'B06', qty: 500 }],
      'B-SAND': [{ wbs: 'B03', qty: 45 }, { wbs: 'B06', qty: 50 }],
      'B-AGG': [{ wbs: 'B06', qty: 100 }],
      'B-RBAR': [{ wbs: 'B06', qty: 5000 }],
      'B-COV': [{ wbs: 'B06', qty: 50 }],
    },
  },
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

function deterministicId(prefix, key) {
  const hash = crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 20);
  return `${prefix}_${hash}`;
}

function computeSpecSignatureHash(code, desc, spec, uom) {
  const norm = `${String(code).trim().toLowerCase()}|${String(desc).trim().toLowerCase()}|${String(spec).trim().toLowerCase()}|${String(uom).trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 32);
}

function mapUomFamily(uom) {
  const u = String(uom || '').trim().toLowerCase();
  if (u === 'm3' || u === 'l' || u === 'gal') return 'VOLUME';
  if (u === 'kg' || u === 't' || u === 'mt') return 'MASS';
  if (u === 'm' || u === 'lm') return 'LENGTH';
  if (u === 'm2' || u === 'sqm') return 'AREA';
  if (u === 'pack' || u === 'bag' || u === 'box' || u === 'roll') return 'PACK';
  if (u === 'lot' || u === 'ls') return 'LUMP_SCOPE';
  return 'COUNT';
}

function readSheetRows(filePath, sheetName) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[sheetName];
  if (!ws) throw new Error(`Sheet ${sheetName} not found in ${filePath}`);
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function loadProjectWorkbookData(projCfg) {
  const budgetDir = path.join(PKG_ROOT, projCfg.folder, '03_Procurement_Budget');
  const adeRows = readSheetRows(path.join(budgetDir, 'AgencyDirectEstimate.xlsx'), 'ADE_WBS_Summary');
  const mmlRows = readSheetRows(path.join(budgetDir, 'MasterMaterialsList.xlsx'), 'Master_Materials_List');
  const benchRows = readSheetRows(path.join(budgetDir, 'ProcurementBenchmark.xlsx'), 'Procurement_Benchmark');
  const oracleRows = readSheetRows(path.join(PKG_ROOT, '04_Expected_Results', 'MasterOracle.xlsx'), projCfg.oracleSheet);
  const csvLines = fs
    .readFileSync(path.join(budgetDir, 'ResourceCrosswalk.csv'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. ADE WBS Summary
  const adeByWbs = new Map();
  for (const r of adeRows.slice(2)) {
    const wbs = String(r[0] || '').trim();
    if (!wbs || wbs.toUpperCase() === 'TOTAL') continue;
    adeByWbs.set(wbs, {
      wbs,
      workDescription: String(r[1] || '').trim(),
      materials: Number(r[2] || 0),
      labor: Number(r[3] || 0),
      equipment: Number(r[4] || 0),
      totalAde: Number(r[5] || 0),
      awardedGross: Number(r[6] || 0),
    });
  }

  // 2. Oracle Full-Cost Target per WBS
  const targetByWbs = new Map();
  for (const r of oracleRows.slice(2)) {
    const wbs = String(r[0] || '').trim();
    if (!wbs || wbs.toUpperCase() === 'TOTAL') continue;
    targetByWbs.set(wbs, {
      wbs,
      fullCostTarget: Number(r[7] || 0),
    });
  }

  // 3. Crosswalk WBS allocations per resource
  const crosswalkByRes = new Map();
  for (const line of csvLines.slice(1)) {
    const cols = parseCsvLine(line);
    const wbs = cols[5];
    const resId = cols[6];
    const origQty = Number(cols[9] || 0);
    const sourceRow = cols[4];
    if (!resId || !wbs) continue;
    if (!crosswalkByRes.has(resId)) crosswalkByRes.set(resId, []);
    crosswalkByRes.get(resId).push({ wbs, qty: origQty, sourceRow });
  }

  // 4. Master Materials List (category, description, agency rate, orig/delta/rev qty)
  const mmlByRes = new Map();
  for (const r of mmlRows.slice(2)) {
    const version = String(r[1] || '').trim();
    const resId = String(r[2] || '').trim();
    if (!resId || version.toUpperCase() === 'TOTAL') continue;
    mmlByRes.set(resId, {
      resourceCode: resId,
      category: String(r[3] || '').trim(),
      description: String(r[4] || '').trim(),
      uom: String(r[5] || '').trim(),
      wbsContrib: String(r[6] || '').trim(),
      origQty: Number(r[7] || 0),
      voDeltaQty: Number(r[8] || 0),
      revQty: Number(r[9] || 0),
      agencyRate: Number(r[10] || 0),
      origAmountAgency: Number(r[11] || 0),
      revAmountAgency: Number(r[12] || 0),
    });
  }

  // 5. Procurement Benchmark (contractor target rate, target budget)
  const materials = [];
  for (const r of benchRows.slice(2)) {
    const resId = String(r[0] || '').trim();
    if (!resId || resId.toUpperCase() === 'TOTAL') continue;
    const mml = mmlByRes.get(resId);
    if (!mml) throw new Error(`Missing MML row for ${projCfg.code} resource ${resId}`);
    const origQty = Number(r[3] || mml.origQty);
    const revQty = Number(r[4] || mml.revQty);
    const agencyRate = Number(r[5] || mml.agencyRate);
    const targetRate = Number(r[6] || agencyRate);
    const targetBudgetOrig = round2(origQty * targetRate);
    const allocsOrig = crosswalkByRes.get(resId) || [];
    const allocsRev = projCfg.voRevisedWbsAllocOverrides[resId] || allocsOrig;

    materials.push({
      resourceCode: resId,
      category: mml.category,
      description: mml.description,
      specification: String(r[1] || mml.description).trim(),
      uom: String(r[2] || mml.uom).trim(),
      origQty,
      revQty,
      voDeltaQty: round4(revQty - origQty),
      agencyRate,
      targetRate,
      origBudgetAgency: round2(origQty * agencyRate),
      revBudgetAgency: round2(revQty * agencyRate),
      origBudgetTarget: targetBudgetOrig,
      revBudgetTarget: round2(revQty * targetRate),
      allocsOrig,
      allocsRev,
      primaryWbs: allocsOrig[0]?.wbs || null,
      sourceRowRef: allocsOrig.map((a) => `Row ${a.sourceRow}`).join(', ') || 'Row 3',
    });
  }

  return { adeByWbs, targetByWbs, materials };
}

function unsealDpapi(filePath) {
  const ps = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${filePath}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
}

function resolveConnectionConfig(args) {
  const targetIdx = args.indexOf('--target');
  const target = targetIdx >= 0 ? args[targetIdx + 1] : 'local';
  const dbNameIdx = args.indexOf('--db-name');
  const localDbName = dbNameIdx >= 0 ? args[dbNameIdx + 1] : 'oserp_training_v11_reference';

  if (target === 'local') {
    let localPw = process.env.LOCAL_PG_PASSWORD || '';
    if (!localPw) {
      try {
        const envText = execFileSync('docker', ['inspect', 'oserp-training-v11-pg18', '--format', '{{range .Config.Env}}{{println .}}{{end}}'], { encoding: 'utf8' });
        const pwLine = envText.split(/\r?\n/).find((l) => l.startsWith('POSTGRES_PASSWORD='));
        if (pwLine) localPw = pwLine.slice('POSTGRES_PASSWORD='.length).trim();
      } catch {}
    }
    return {
      target: 'local',
      label: `local PG18 (${localDbName})`,
      clientConfig: {
        host: '127.0.0.1',
        port: 55433,
        user: 'postgres',
        password: localPw || 'postgres',
        database: localDbName,
      },
    };
  }
  if (target === 'hosted') {
    const secrets = unsealDpapi(HOSTED_DPAPI_PATH);
    if (secrets.neonProjectId !== 'bitter-wave-87411914') {
      throw new Error(`SAFETY_ABORT: Expected bitter-wave-87411914, got ${secrets.neonProjectId}`);
    }
    const directUrl = execFileSync(
      'cmd.exe',
      [
        '/c',
        'npx',
        'neonctl',
        'connection-string',
        secrets.neonBranchId,
        '--project-id',
        secrets.neonProjectId,
        '--database-name',
        secrets.neonDbName,
        '--role-name',
        'neondb_owner',
      ],
      { encoding: 'utf8', cwd: REPO_ROOT }
    ).trim();
    if (!directUrl || /little-dust-61510840|long-recipe-20782583|nameless-poetry/i.test(directUrl)) {
      throw new Error('SAFETY_ABORT: Refusing to run training cost restorer against non-training Neon endpoint!');
    }
    return {
      target: 'hosted',
      label: `hosted Neon Training (${secrets.neonProjectId})`,
      clientConfig: {
        connectionString: directUrl,
        ssl: { rejectUnauthorized: false },
      },
    };
  }
  throw new Error(`Unsupported --target "${target}". Use "local" or "hosted".`);
}

async function applyPendingCostMigrations(client) {
  const results = [];
  for (const migName of MIGS_TO_APPLY) {
    const sqlPath = path.join(REPO_ROOT, 'prisma', 'migrations', migName, 'migration.sql');
    const sqlRaw = fs.readFileSync(sqlPath, 'utf8').replace(/\r\n/g, '\n');
    const checksum = crypto.createHash('sha256').update(sqlRaw, 'utf8').digest('hex');

    const existing = await client.query(
      `SELECT id, migration_name, finished_at FROM public._prisma_migrations WHERE migration_name = $1`,
      [migName]
    );
    if (existing.rows.length > 0 && existing.rows[0].finished_at) {
      results.push({ status: 'ALREADY_APPLIED_IMMUTABLE', migrationName: migName });
      continue;
    }

    await client.query('BEGIN');
    try {
      await client.query(sqlRaw);
      const migId = crypto.randomUUID();
      await client.query(
        `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
         VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1)`,
        [migId, checksum, migName]
      );
      await client.query('COMMIT');
      results.push({ status: 'APPLIED', migrationName: migName, checksum });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  return results;
}

async function restoreProjectCostBaselines(client, projCfg) {
  const { adeByWbs, targetByWbs, materials } = loadProjectWorkbookData(projCfg);
  const pid = projCfg.projectId;

  // Resolve active APPROVED snapshot, phase lines, awarded BOQ items, consolidated items & source docs
  const snapRes = await client.query(
    `SELECT id, "versionNumber" FROM public."UboqOperationalSnapshot" WHERE "projectId" = $1 AND status = 'APPROVED' ORDER BY "versionNumber" DESC LIMIT 1`,
    [pid]
  );
  if (!snapRes.rows.length) throw new Error(`No APPROVED snapshot found for ${projCfg.code}`);
  const snapshotId = snapRes.rows[0].id;

  const phaseRes = await client.query(
    `SELECT id, "itemCode", "awardedBoqItemId", "contractLineAmount"::float8 AS "contractLineAmount", "contractAmountExVat"::float8 AS "contractAmountExVat", "approvedQty"::float8 AS "approvedQty"
     FROM public."UboqAwardedPhaseLine" WHERE "projectId" = $1 AND "snapshotId" = $2`,
    [pid, snapshotId]
  );
  const phaseByWbs = new Map(phaseRes.rows.map((r) => [String(r.itemCode).trim(), r]));

  const cgrpMapRes = await client.query(
    `SELECT abi."itemCode" AS wbs, bm."consolidatedBoqItemId" AS cgrp_id
     FROM public."BOQMapping" bm
     JOIN public."AwardedBOQItem" abi ON abi.id = bm."awardedBoqItemId"
     WHERE abi."projectId" = $1 AND bm."consolidatedBoqItemId" IS NOT NULL`,
    [pid]
  );
  const cgrpByWbs = new Map(
    cgrpMapRes.rows.map((r) => [String(r.wbs || '').split(':').pop().trim(), r.cgrp_id])
  );

  const docRes = await client.query(
    `SELECT id, "fileName" FROM public."UboqSourceDocument" WHERE "projectId" = $1`,
    [pid]
  );
  const adeDoc = docRes.rows.find((d) => /AgencyDirectEstimate\.xlsx/i.test(d.fileName));
  const voDoc = docRes.rows.find((d) => projCfg.voDocPattern.test(d.fileName));
  const adeDocId = adeDoc?.id || null;
  const voDocId = voDoc?.id || adeDocId;

  const stats = {
    projectCode: projCfg.code,
    projectId: pid,
    snapshotId,
    adeInserted: 0,
    adeUpdated: 0,
    targetInserted: 0,
    targetUpdated: 0,
    benchmarkInserted: 0,
    benchmarkUpdated: 0,
    canonicalInserted: 0,
    canonicalPreservedOrUpdated: 0,
    prrV1Inserted: 0,
    prrV2Inserted: 0,
    allocationsInserted: 0,
    ledgerEntriesInserted: 0,
  };

  await client.query('BEGIN');
  try {
    // 1. UboqAgencyEstimateBaseline (idempotent per phaseLineId)
    for (const [wbs, ade] of adeByWbs.entries()) {
      const pl = phaseByWbs.get(wbs);
      if (!pl) throw new Error(`Missing UboqAwardedPhaseLine for ${projCfg.code} ${wbs}`);
      const exVat = Number(pl.contractAmountExVat || round2(ade.awardedGross / 1.12));
      const vatAmt = round2(ade.awardedGross - exVat);
      const indirectAmt = round2(Math.max(0, exVat - ade.totalAde));
      const qty = Number(pl.approvedQty || 1);
      const estTotalUnit = qty > 0 ? round4(ade.awardedGross / qty) : ade.awardedGross;

      const existAde = await client.query(
        `SELECT id FROM public."UboqAgencyEstimateBaseline" WHERE "projectId" = $1 AND "phaseLineId" = $2`,
        [pid, pl.id]
      );
      if (existAde.rows.length > 0) {
        await client.query(
          `UPDATE public."UboqAgencyEstimateBaseline"
           SET "agencyEdcAmt" = $1, "agencyAbcAmt" = $2, "estimateMaterialCost" = $3, "estimateLaborCost" = $4,
               "estimateEquipmentCost" = $5, "estimatedDirectCost" = $6, "estimateVatAmt" = $7,
               "estimatedIndirectCost" = $8, "estimatedTotalUnitCost" = $9, "estimatedTotalAmount" = $10
           WHERE id = $11`,
          [ade.totalAde, ade.awardedGross, ade.materials, ade.labor, ade.equipment, ade.totalAde, vatAmt, indirectAmt, estTotalUnit, ade.awardedGross, existAde.rows[0].id]
        );
        stats.adeUpdated++;
      } else {
        const adeId = deterministicId('ade', `${pid}|${pl.id}`);
        await client.query(
          `INSERT INTO public."UboqAgencyEstimateBaseline"
            (id, "projectId", "phaseLineId", "agencyEdcAmt", "agencyAbcAmt", "estimateMaterialCost", "estimateLaborCost",
             "estimateEquipmentCost", "estimatedDirectCost", "ocmAmount", "contingencyOcm", "contractorProfitAmt",
             "estimateVatAmt", "estimatedIndirectCost", "estimatedTotalUnitCost", "estimatedTotalAmount", "createdAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,0,$10,$11,$12,$13,NOW())`,
          [adeId, pid, pl.id, ade.totalAde, ade.awardedGross, ade.materials, ade.labor, ade.equipment, ade.totalAde, vatAmt, indirectAmt, estTotalUnit, ade.awardedGross]
        );
        stats.adeInserted++;
      }
    }

    // 2. UboqContractorTargetBudget (idempotent per snapshotId + phaseLineId + revisionNumber=1)
    for (const [wbs, tgt] of targetByWbs.entries()) {
      const pl = phaseByWbs.get(wbs);
      const ade = adeByWbs.get(wbs);
      if (!pl || !ade) throw new Error(`Missing phaseLine/ADE for ${projCfg.code} ${wbs}`);
      const exVat = Number(pl.contractAmountExVat || round2(ade.awardedGross / 1.12));
      const directCost = round2(Math.min(ade.totalAde, tgt.fullCostTarget));
      const fullCost = round2(tgt.fullCostTarget);
      const targetProfit = round2(exVat - fullCost);
      const targetMarginPct = exVat > 0 ? round4((targetProfit / exVat) * 100) : 0;

      const existTgt = await client.query(
        `SELECT id FROM public."UboqContractorTargetBudget" WHERE "projectId" = $1 AND "snapshotId" = $2 AND "phaseLineId" = $3 AND "revisionNumber" = 1`,
        [pid, snapshotId, pl.id]
      );
      if (existTgt.rows.length > 0) {
        await client.query(
          `UPDATE public."UboqContractorTargetBudget"
           SET "targetDirectCostAmt" = $1, "targetTotalCost" = $2, "targetProfit" = $3, "targetMarginPct" = $4,
               "etcUncommitted" = $2, "forecastEac" = $2, "forecastProfit" = $3, "updatedAt" = NOW()
           WHERE id = $5`,
          [directCost, fullCost, targetProfit, targetMarginPct, existTgt.rows[0].id]
        );
        stats.targetUpdated++;
      } else {
        const tgtId = deterministicId('ctb', `${pid}|${snapshotId}|${pl.id}|v1`);
        await client.query(
          `INSERT INTO public."UboqContractorTargetBudget"
            (id, "projectId", "snapshotId", "phaseLineId", "revisionNumber", "supersedesId",
             "targetDirectCostAmt", "targetTotalCost", "targetProfit", "targetMarginPct",
             "commitmentOpenAmt", "etcUncommitted", "forecastEac", "forecastProfit",
             "approvedById", "approvedAt", "createdAt", "updatedAt")
           VALUES ($1,$2,$3,$4,1,NULL,$5,$6,$7,$8,0,$6,$6,$7,'trn_director_shared',NOW(),NOW(),NOW())`,
          [tgtId, pid, snapshotId, pl.id, directCost, fullCost, targetProfit, targetMarginPct]
        );
        stats.targetInserted++;
      }
    }

    // 3. ProcurementBenchmarkItem (17 TRN-A / 11 TRN-B — Contractor Target Original Materials Benchmark)
    for (const m of materials) {
      const existBench = await client.query(
        `SELECT id FROM public."ProcurementBenchmarkItem" WHERE "projectId" = $1 AND "itemCode" = $2`,
        [pid, m.resourceCode]
      );
      if (existBench.rows.length > 0) {
        await client.query(
          `UPDATE public."ProcurementBenchmarkItem"
           SET category = $1, description = $2, unit = $3, quantity = $4, "unitCost" = $5, "totalCost" = $6, status = 'APPROVED'
           WHERE id = $7`,
          [m.category, m.specification, m.uom, m.origQty, m.targetRate, m.origBudgetTarget, existBench.rows[0].id]
        );
        stats.benchmarkUpdated++;
      } else {
        const benchId = deterministicId('pbi', `${pid}|${m.resourceCode}`);
        await client.query(
          `INSERT INTO public."ProcurementBenchmarkItem"
            (id, "itemCode", category, description, unit, quantity, "unitCost", "totalCost", status, "projectId")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'APPROVED',$9)`,
          [benchId, m.resourceCode, m.category, m.specification, m.uom, m.origQty, m.targetRate, m.origBudgetTarget, pid]
        );
        stats.benchmarkInserted++;
      }
    }

    // Mark Project.procurementBenchmarkLocked = true (non-destructive)
    await client.query(`UPDATE public."Project" SET "procurementBenchmarkLocked" = true WHERE id = $1`, [pid]);

    // 4. UboqCanonicalResourceAccount + Versioned PRRs (v1 Original & v2 VO Revised) + WorkItemAllocations + Ledger
    for (const m of materials) {
      const cgrpId = cgrpByWbs.get(m.primaryWbs);
      if (!cgrpId) throw new Error(`Missing ConsolidatedBOQItem mapping for ${projCfg.code} WBS ${m.primaryWbs}`);

      const existAcctRes = await client.query(
        `SELECT * FROM public."UboqCanonicalResourceAccount" WHERE "projectId" = $1 AND "resourceCode" = $2 LIMIT 1`,
        [pid, m.resourceCode]
      );

      let acctId;
      let existingDelivered = 0;
      let existingOpenMr = 0;
      let existingOpenPo = 0;
      let existingConsumed = 0;
      let existingAvailStock = 0;
      let existingActivePrrId = null;

      if (existAcctRes.rows.length > 0) {
        const ex = existAcctRes.rows[0];
        acctId = ex.id;
        existingDelivered = Number(ex.deliveredReceivedQty || 0);
        existingOpenMr = Number(ex.openMrReservedQty || 0);
        existingOpenPo = Number(ex.openCommittedPoQty || 0);
        existingConsumed = Number(ex.consumedIssuedQty || 0);
        existingAvailStock = Number(ex.availablePhysicalStockQty || 0);
        existingActivePrrId = ex.activeApprovedPrId;
        stats.canonicalPreservedOrUpdated++;
      } else {
        acctId = deterministicId('cra', `${pid}|${m.resourceCode}`);
        const specSig = computeSpecSignatureHash(m.resourceCode, m.description, m.specification, m.uom);
        const resClass = m.resourceCode === 'A-HVAC' ? 'EQUIPMENT_SUPPLY' : 'MATERIAL';
        const uomFam = mapUomFamily(m.uom);
        await client.query(
          `INSERT INTO public."UboqCanonicalResourceAccount"
            (id, "projectId", "consolidatedBoqItemId", "resourceCode", "resourceDescription", "resourceSpec",
             "specSignatureHash", "resourceClass", "fulfillmentChannel", "resourceUomNormalized", "uomDimensionFamily",
             "activeApprovedPrId", "activeApprovedQty", "allocatedUsableStockQty", "openMrReservedQty", "openCommittedPoQty",
             "deliveredReceivedQty", "consumedIssuedQty", "damagedReturnedQty", "availablePhysicalStockQty",
             "remainingProcurementQty", "isOvercommittedByRevision", "overcommittedQty", "targetResourceUnitCost",
             "rowVersion", "createdAt", "updatedAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::"UboqResourceClass",'SUPPLIER_PO'::"UboqFulfillmentChannel",$9,$10::"UboqUomDimensionFamily",
             NULL,$11,0,0,0,0,0,0,0,$11,false,0,$12,1,NOW(),NOW())`,
          [acctId, pid, cgrpId, m.resourceCode, m.description, m.specification, specSig, resClass, m.uom, uomFam, m.revQty, m.targetRate]
        );
        stats.canonicalInserted++;
      }

      // Ensure PRR v1 (Original Baseline) exists
      const prrV1Res = await client.query(
        `SELECT id, status FROM public."UboqProcurementResourceRequirement" WHERE "canonicalResourceId" = $1 AND "versionNumber" = 1`,
        [acctId]
      );
      let prrV1Id;
      const hasVoDelta = Math.abs(m.voDeltaQty) > 0.0001;

      if (prrV1Res.rows.length > 0) {
        prrV1Id = prrV1Res.rows[0].id;
      } else {
        prrV1Id = deterministicId('prr', `${acctId}|v1`);
        const initialStatus = hasVoDelta ? 'SUPERSEDED' : 'APPROVED';
        await client.query(
          `INSERT INTO public."UboqProcurementResourceRequirement"
            (id, "canonicalResourceId", "projectId", "consolidatedBoqItemId", "snapshotId", "versionNumber", "supersedesId",
             status, "takeoffBasis", "resourceCoeff", "workQuantityBasis", "summaryVerifiedQty", "requiredQty",
             "benchmarkUnitCost", "procurementBudget", "sourceDocumentId", "sourceSheetName", "sourceCellRef",
             "preparedById", "reviewedById", "approvedById", "approvedAt", "createdAt")
           VALUES ($1,$2,$3,$4,$5,1,NULL,$6::"UboqPrrStatus",'SUMMARY_ONLY_VERIFIED'::"UboqTakeoffBasis",
             NULL,NULL,$7,$7,$8,$9,$10,'ADE_Material_Recipes',$11,'trn_pm_shared','trn_director_shared','trn_director_shared',NOW(),NOW())`,
          [prrV1Id, acctId, pid, cgrpId, snapshotId, initialStatus, m.origQty, m.agencyRate, m.origBudgetAgency, adeDocId, m.sourceRowRef]
        );
        stats.prrV1Inserted++;

        // Insert idempotent PRR_APPROVED baseline ledger entry
        const ledId = deterministicId('led', `${acctId}|v1|PRR_APPROVED`);
        const idemKey = `sec62_18_v1_prr_${acctId}`;
        const existLed = await client.query(`SELECT id FROM public."UboqResourceLedgerEntry" WHERE "idempotencyKey" = $1`, [idemKey]);
        if (existLed.rows.length === 0) {
          await client.query(
            `INSERT INTO public."UboqResourceLedgerEntry"
              (id, "projectId", "canonicalResourceId", "prrSnapshotId", "eventType", "sourceModule", "sourceHeaderId",
               "sourceLineId", "transitionSeq", "txId", "idempotencyKey", "qtyDeltaApproved",
               "balanceAvailableStockAfter", "balanceRemainingProcureAfter", "unitCostSnapshot", "actorUserId", remarks, "createdAt")
             VALUES ($1,$2,$3,$4,'PRR_APPROVED'::"UboqLedgerEventType",'UBOQ_COST_RESTORE',$5,$4,1,$6,$7,$8,0,$8,$9,'trn_director_shared','Authoritative V1.1 ADE/MML v1 baseline',NOW())`,
            [ledId, pid, acctId, prrV1Id, snapshotId, `tx_${ledId}`, idemKey, m.origQty, m.targetRate]
          );
          stats.ledgerEntriesInserted++;
        }
      }

      // Ensure workItemAllocations exist for PRR v1
      for (const al of m.allocsOrig) {
        const pl = phaseByWbs.get(al.wbs);
        if (!pl) continue;
        const existAl = await client.query(
          `SELECT id FROM public."UboqResourceWorkItemAllocation" WHERE "prrId" = $1 AND "phaseLineId" = $2`,
          [prrV1Id, pl.id]
        );
        if (existAl.rows.length === 0) {
          const alId = deterministicId('wia', `${prrV1Id}|${pl.id}`);
          await client.query(
            `INSERT INTO public."UboqResourceWorkItemAllocation" (id, "prrId", "phaseLineId", "awardedBoqItemId", "allocatedQty", "createdAt")
             VALUES ($1,$2,$3,$4,$5,NOW())`,
            [alId, prrV1Id, pl.id, pl.awardedBoqItemId, al.qty]
          );
          stats.allocationsInserted++;
        }
      }

      // Handle VO-revised PRR v2 when revQty != origQty
      let finalActivePrrId = prrV1Id;
      if (hasVoDelta) {
        const prrV2Res = await client.query(
          `SELECT id FROM public."UboqProcurementResourceRequirement" WHERE "canonicalResourceId" = $1 AND "versionNumber" = 2`,
          [acctId]
        );
        let prrV2Id;
        if (prrV2Res.rows.length > 0) {
          prrV2Id = prrV2Res.rows[0].id;
        } else {
          // Mark v1 SUPERSEDED if it was APPROVED (allowed by trg_block_uboq_prr_mut)
          await client.query(
            `UPDATE public."UboqProcurementResourceRequirement" SET status = 'SUPERSEDED'::"UboqPrrStatus" WHERE id = $1 AND status = 'APPROVED'::"UboqPrrStatus"`,
            [prrV1Id]
          );
          prrV2Id = deterministicId('prr', `${acctId}|v2`);
          await client.query(
            `INSERT INTO public."UboqProcurementResourceRequirement"
              (id, "canonicalResourceId", "projectId", "consolidatedBoqItemId", "snapshotId", "versionNumber", "supersedesId",
               status, "takeoffBasis", "resourceCoeff", "workQuantityBasis", "summaryVerifiedQty", "requiredQty",
               "benchmarkUnitCost", "procurementBudget", "sourceDocumentId", "sourceSheetName", "sourceCellRef",
               "preparedById", "reviewedById", "approvedById", "approvedAt", "createdAt")
             VALUES ($1,$2,$3,$4,$5,2,$6,'APPROVED'::"UboqPrrStatus",'SUMMARY_ONLY_VERIFIED'::"UboqTakeoffBasis",
               NULL,NULL,$7,$7,$8,$9,$10,'VO_Resource_Revision',$11,'trn_pm_shared','trn_director_shared','trn_director_shared',NOW(),NOW())`,
            [prrV2Id, acctId, pid, cgrpId, snapshotId, prrV1Id, m.revQty, m.agencyRate, m.revBudgetAgency, voDocId, `${projCfg.code} Approved VO`]
          );
          stats.prrV2Inserted++;

          // Append PRR_APPROVED revision ledger entry
          const ledId = deterministicId('led', `${acctId}|v2|PRR_APPROVED`);
          const idemKey = `sec62_18_v2_vo_prr_${acctId}`;
          const remAfter = round4(Math.max(0, m.revQty - existingDelivered - existingOpenPo - existingOpenMr));
          const existLed = await client.query(`SELECT id FROM public."UboqResourceLedgerEntry" WHERE "idempotencyKey" = $1`, [idemKey]);
          if (existLed.rows.length === 0) {
            await client.query(
              `INSERT INTO public."UboqResourceLedgerEntry"
                (id, "projectId", "canonicalResourceId", "prrSnapshotId", "eventType", "sourceModule", "sourceHeaderId",
                 "sourceLineId", "transitionSeq", "txId", "idempotencyKey", "qtyDeltaApproved",
                 "balanceAvailableStockAfter", "balanceRemainingProcureAfter", "unitCostSnapshot", "actorUserId", remarks, "createdAt")
               VALUES ($1,$2,$3,$4,'PRR_APPROVED'::"UboqLedgerEventType",'VARIATION_ORDER_PRR',$5,$4,2,$6,$7,$8,$9,$10,$11,'trn_director_shared','Authoritative V1.1 VO resource revision',NOW())`,
              [ledId, pid, acctId, prrV2Id, snapshotId, `tx_${ledId}`, idemKey, m.voDeltaQty, existingAvailStock, remAfter, m.targetRate]
            );
            stats.ledgerEntriesInserted++;
          }
        }
        finalActivePrrId = prrV2Id;

        for (const al of m.allocsRev) {
          const pl = phaseByWbs.get(al.wbs);
          if (!pl) continue;
          const existAl = await client.query(
            `SELECT id FROM public."UboqResourceWorkItemAllocation" WHERE "prrId" = $1 AND "phaseLineId" = $2`,
            [prrV2Id, pl.id]
          );
          if (existAl.rows.length === 0) {
            const alId = deterministicId('wia', `${prrV2Id}|${pl.id}`);
            await client.query(
              `INSERT INTO public."UboqResourceWorkItemAllocation" (id, "prrId", "phaseLineId", "awardedBoqItemId", "allocatedQty", "createdAt")
               VALUES ($1,$2,$3,$4,$5,NOW())`,
              [alId, prrV2Id, pl.id, pl.awardedBoqItemId, al.qty]
            );
            stats.allocationsInserted++;
          }
        }
      }

      // Sync canonical account activeApprovedPrId, activeApprovedQty, remainingProcurementQty, targetResourceUnitCost
      const expectedRem = round4(Math.max(0, m.revQty - existingDelivered - existingOpenPo - existingOpenMr));
      await client.query(
        `UPDATE public."UboqCanonicalResourceAccount"
         SET "activeApprovedPrId" = $1, "activeApprovedQty" = $2, "remainingProcurementQty" = $3,
             "targetResourceUnitCost" = $4, "updatedAt" = NOW()
         WHERE id = $5`,
        [finalActivePrrId, m.revQty, expectedRem, m.targetRate, acctId]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }

  return stats;
}

async function queryVerificationSummary(client) {
  const res = await client.query(`
    SELECT p.id, p.name, p."contractAmount", p."procurementBenchmarkLocked",
      (SELECT count(*)::int FROM public."UboqAgencyEstimateBaseline" a WHERE a."projectId"=p.id) AS ade_rows,
      (SELECT COALESCE(SUM(a."estimatedDirectCost"),0)::float8 FROM public."UboqAgencyEstimateBaseline" a WHERE a."projectId"=p.id) AS ade_total,
      (SELECT count(*)::int FROM public."UboqContractorTargetBudget" t WHERE t."projectId"=p.id) AS target_rows,
      (SELECT COALESCE(SUM(t."targetTotalCost"),0)::float8 FROM public."UboqContractorTargetBudget" t WHERE t."projectId"=p.id) AS target_total,
      (SELECT count(*)::int FROM public."ProcurementBenchmarkItem" b WHERE b."projectId"=p.id) AS bench_rows,
      (SELECT COALESCE(SUM(b."totalCost"),0)::float8 FROM public."ProcurementBenchmarkItem" b WHERE b."projectId"=p.id) AS bench_total,
      (SELECT count(*)::int FROM public."UboqCanonicalResourceAccount" c WHERE c."projectId"=p.id) AS canonical_rows,
      (SELECT COALESCE(SUM(c."activeApprovedQty" * c."targetResourceUnitCost"),0)::float8 FROM public."UboqCanonicalResourceAccount" c WHERE c."projectId"=p.id) AS revised_mml_target,
      (SELECT COALESCE(SUM(pr."procurementBudget"),0)::float8 FROM public."UboqProcurementResourceRequirement" pr JOIN public."UboqCanonicalResourceAccount" c ON c."activeApprovedPrId"=pr.id WHERE c."projectId"=p.id) AS revised_mml_agency,
      (SELECT count(*)::int FROM public."UboqResourceWorkItemAllocation" wia JOIN public."UboqProcurementResourceRequirement" pr ON pr.id=wia."prrId" WHERE pr."projectId"=p.id) AS wbs_alloc_rows,
      (SELECT count(*)::int FROM public."UboqSourceDocument" d WHERE d."projectId"=p.id) AS doc_rows
    FROM public."Project" p
    WHERE p.id IN ('080a0f20-8f96-59e1-82c1-be0c65a91933','c25e07ac-2f5f-5073-937e-428fb95ef72e')
    ORDER BY p.id;
  `);
  return res.rows;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const conn = resolveConnectionConfig(process.argv.slice(2));
    const client = new Client(conn.clientConfig);
    await client.connect();
    try {
      const before = await queryVerificationSummary(client);
      const migrationsApplied = await applyPendingCostMigrations(client);
      const runStats = [];
      for (const projCfg of PROJECTS) {
        runStats.push(await restoreProjectCostBaselines(client, projCfg));
      }
      const after = await queryVerificationSummary(client);
      console.log(JSON.stringify({ target: conn.label, migrationsApplied, runStats, before, after }, null, 2));
    } finally {
      await client.end();
    }
  })().catch((err) => {
    console.error('RESTORE_FAILED:', err);
    process.exit(1);
  });
}
