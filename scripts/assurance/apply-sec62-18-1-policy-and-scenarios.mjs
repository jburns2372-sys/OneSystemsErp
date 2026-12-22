#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18.1 V1.1 — Idempotent Migration #62 + Configurable 20% Profitability Policy
 * + Separately Versioned Synthetic 20% Training Scenarios Seeder & Executive-RLS Verifier
 *
 * Strictly additive & non-destructive:
 *  - Applies Migration #62 (`20261222120000_sec62_18_1_profitability_policy_and_scenarios`) if pending.
 *  - Upserts Company Default Policy (`OSIPI Standard 20% Minimum Project Margin Policy`) & Project Policies
 *    for TRN-A and TRN-B (`VAT_INCLUSIVE`, `12%`, `20%/80%`, `GREEN/AMBER/ORANGE/RED`).
 *  - Upserts separately labeled `SYNTHETIC_TRAINING_20PCT_V1` scenarios in `ProjectCostScenario`
 *    WITHOUT modifying `UboqContractorTargetBudget`, `UboqAgencyEstimateBaseline`, `ProcurementBenchmarkItem`,
 *    `UboqCanonicalResourceAccount`, actuals, commitments, documents, or Owner walkthrough MRFs.
 *  - Verifies strict executive-only FORCE RLS on `ProjectCostScenario` (PM/ENG/GUEST/cross-project = 0 rows).
 *
 * Usage:
 *   node scripts/assurance/apply-sec62-18-1-policy-and-scenarios.mjs --target local [--db-name oserp_training_v11_reference]
 *   node scripts/assurance/apply-sec62-18-1-policy-and-scenarios.mjs --target hosted
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { Client } = require('pg');

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const PKG_PARENT = String.raw`C:\Users\user\Documents\JD SOFTWARE PROJECTS\OneSystemsERP-UBOQ-001\training-package-v1.1`;
const HOSTED_DPAPI_PATH = path.join(PKG_PARENT, '.training-v11-hosted-secrets.dpapi');
const MIG62_NAME = '20261222120000_sec62_18_1_profitability_policy_and_scenarios';

const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
const TRN_B_ID = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

function getHostedNeonOwnerUrl() {
  const ps = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${HOSTED_DPAPI_PATH}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
  const sec = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
  if (sec.neonProjectId !== 'bitter-wave-87411914') {
    throw new Error(`SAFETY_ABORT: Expected bitter-wave-87411914, got ${sec.neonProjectId}`);
  }
  const url = execFileSync(
    'cmd.exe',
    [
      '/c',
      'npx',
      'neonctl',
      'connection-string',
      sec.neonBranchId,
      '--project-id',
      sec.neonProjectId,
      '--database-name',
      sec.neonDbName,
      '--role-name',
      'neondb_owner',
    ],
    { encoding: 'utf8', cwd: REPO_ROOT }
  ).trim();
  return { url, sec };
}

function getLocalClientConfig(dbName) {
  let localPw = process.env.LOCAL_PG_PASSWORD || '';
  if (!localPw) {
    try {
      const envText = execFileSync(
        'docker',
        ['inspect', 'oserp-training-v11-pg18', '--format', '{{range .Config.Env}}{{println .}}{{end}}'],
        { encoding: 'utf8' }
      );
      const pwLine = envText.split(/\r?\n/).find((l) => l.startsWith('POSTGRES_PASSWORD='));
      if (pwLine) localPw = pwLine.slice('POSTGRES_PASSWORD='.length).trim();
    } catch {}
  }
  return {
    host: '127.0.0.1',
    port: 55433,
    user: 'postgres',
    password: localPw || 'postgres',
    database: dbName,
  };
}

export async function applyMigration62AndSeed({
  target = 'local',
  dbName = 'oserp_training_v11_reference',
  skipSeedIfNoTrainingProjects = false,
} = {}) {
  let clientConfig;
  let targetLabel = `local:${dbName}`;
  if (target === 'hosted') {
    const hosted = getHostedNeonOwnerUrl();
    clientConfig = { connectionString: hosted.url, ssl: { rejectUnauthorized: false } };
    targetLabel = `hosted:${hosted.sec.neonProjectId}/${hosted.sec.neonDbName}`;
  } else {
    clientConfig = getLocalClientConfig(dbName);
  }

  const client = new Client(clientConfig);
  await client.connect();

  try {
    const migPath = path.join(REPO_ROOT, 'prisma', 'migrations', MIG62_NAME, 'migration.sql');
    const rawSql = fs.readFileSync(migPath, 'utf8');
    const normalizedSql = rawSql.replace(/\r\n/g, '\n');
    const checksum = crypto.createHash('sha256').update(normalizedSql, 'utf8').digest('hex');

    // 1. Apply Migration #62 idempotently
    const existingMig = await client.query(
      `SELECT id, checksum, finished_at FROM public._prisma_migrations WHERE migration_name = $1 LIMIT 1`,
      [MIG62_NAME]
    );
    let migrationAction = 'ALREADY_APPLIED';
    if (existingMig.rows.length === 0) {
      await client.query('BEGIN');
      try {
        await client.query(normalizedSql);
        await client.query(
          `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1)`,
          [crypto.randomUUID(), checksum, MIG62_NAME]
        );
        await client.query('COMMIT');
        migrationAction = 'APPLIED_NEW';
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    // Check schema counts
    const schemaCheck = (
      await client.query(`
        SELECT
          (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrations,
          (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity) AS force_rls_tables,
          (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public') AS rls_policies
      `)
    ).rows[0];

    // Look up director actor ID for audit attribution
    const dirRow = (
      await client.query(`SELECT id FROM public."User" WHERE email = 'director@training.onesystemserp.local' LIMIT 1`)
    ).rows[0];
    const actorId = dirRow?.id || null;

    // 2. Upsert Company Default 20% Profitability Policy
    await client.query(
      `INSERT INTO public."ProjectProfitabilityPolicy" (
         id, "projectId", "policyScope", "policyName",
         "minTargetMarginPct", "maxTotalCostRatioPct",
         "greenThresholdPct", "amberThresholdPct", "orangeThresholdPct", "redThresholdPct",
         "taxMode", "applicableVatRatePct", "profitDefinition",
         "indirectOverheadPctRef", "adminAllocationPctRef", "contingencyPctRef",
         "isActive", "approvedById", "approvedAt", "createdAt", "updatedAt"
       ) VALUES (
         'pol_osipi_company_default_20pct', NULL, 'COMPANY_DEFAULT',
         'OSIPI Standard 20% Minimum Project Margin Policy',
         20.0000, 80.0000, 20.0000, 15.0000, 10.0000, 0.0000,
         'VAT_INCLUSIVE', 12.0000, 'BEFORE_CORPORATE_INCOME_TAX',
         5.0000, 3.0000, 2.0000,
         true, $1, NOW(), NOW(), NOW()
       )
       ON CONFLICT (id) DO UPDATE SET
         "policyName" = EXCLUDED."policyName",
         "minTargetMarginPct" = EXCLUDED."minTargetMarginPct",
         "maxTotalCostRatioPct" = EXCLUDED."maxTotalCostRatioPct",
         "greenThresholdPct" = EXCLUDED."greenThresholdPct",
         "amberThresholdPct" = EXCLUDED."amberThresholdPct",
         "orangeThresholdPct" = EXCLUDED."orangeThresholdPct",
         "redThresholdPct" = EXCLUDED."redThresholdPct",
         "taxMode" = EXCLUDED."taxMode",
         "applicableVatRatePct" = EXCLUDED."applicableVatRatePct",
         "profitDefinition" = EXCLUDED."profitDefinition",
         "isActive" = true,
         "updatedAt" = NOW()`,
      [actorId]
    );

    // Check which training projects exist in this DB
    const presentProjects = new Set(
      (
        await client.query(`SELECT id FROM public."Project" WHERE id IN ($1, $2)`, [TRN_A_ID, TRN_B_ID])
      ).rows.map((r) => r.id)
    );

    const seededProjects = [];
    if (!skipSeedIfNoTrainingProjects || presentProjects.size > 0) {
      const projectConfigs = [
        {
          projectId: TRN_A_ID,
          policyId: 'pol_trn_a_osipi_20pct',
          policyName: 'TRN-A Northpoint — OSIPI 20% Min Margin Policy (12% VAT-Inclusive Contract)',
          scenarioId: 'scen_trn_a_synthetic_20pct_v1',
          scenarioCode: 'SYNTHETIC_TRAINING_20PCT_V1',
          scenarioName: 'TRN-A Synthetic 20% Target Margin Training Scenario (V1 — Separately Versioned)',
          netRevenueBasis: 10500000.0,
          materialsBudget: 4725000.0,
          directLaborBudget: 1260000.0,
          equipmentBudget: 735000.0,
          subcontractBudget: 630000.0,
          otherDirectBudget: 0.0,
          totalDirectCost: 7350000.0,
          projectOverheadBudget: 525000.0,
          administrationBudget: 315000.0,
          contingencyBudget: 210000.0,
          otherIndirectBudget: 0.0,
          totalIndirectCost: 1050000.0,
          totalBudgetedCost: 8400000.0,
          targetProfit: 2100000.0,
          targetMarginPct: 20.0,
          targetMarkupPct: 25.0,
          assumptionsJson: {
            disclaimer: 'SYNTHETIC TRAINING SCENARIO — NOT APPROVED CONTRACT BUDGET. Approved V1.1 baseline (PHP 8,650,000) and independently reconciled post-VO forecast (PHP 9,062,000 / 13.70% ORANGE) remain permanently preserved.',
            policyTarget: { minMarginPct: 20.0, maxCostRatioPct: 80.0, equivalentMarkupPct: 25.0, profitBasis: 'Before Corporate Income Tax, Ex-VAT Net Revenue' },
            revenueBasis: { revisedGrossContract: 11760000.0, vatRatePct: 12.0, outputVatExcluded: 1260000.0, revisedNetRevenueExVat: 10500000.0 },
            costAllocationPctOfNetRevenue: { materials: 45.0, directLabor: 12.0, equipment: 7.0, subcontract: 6.0, directSubtotal: 70.0, projectOverhead: 5.0, administration: 3.0, contingency: 2.0, indirectSubtotal: 10.0, totalCost: 80.0, targetProfit: 20.0 },
            preservedActualTransactions: {
              deliveredCementQty: 100,
              deliveredCementAmountPhp: 100000.0,
              consumedCementQty: 40,
              consumedCementAmountPhp: 40000.0,
              warehouseInventoryAssetPhp: 60000.0,
              approvedPayrollGrossPhp: 8000.0,
              equipmentUtilizationPhp: 15000.0,
              subcontractAwardedPhp: 200000.0,
              subcontractCertifiedGrossPhp: 80000.0,
              pettyCashLiquidatedPhp: 1200.0,
            },
            resourceLevelRecoveryLeversVsReconciledForecast: {
              reconciledPostVoForecastPhp: 9062000.0,
              requiredRecoveryToReach20PctPhp: 662000.0,
              procurementValueEngineeringMaterialsPhp: 709300.0,
              notes: 'Direct-mill deformed bar bulk discounting, direct OEM HVAC package sourcing on VO-A001, ceramic & architectural finish consolidation, and labor productivity optimization.',
            },
          },
        },
        {
          projectId: TRN_B_ID,
          policyId: 'pol_trn_b_osipi_20pct',
          policyName: 'TRN-B Rivergate — OSIPI 20% Min Margin Policy (12% VAT-Inclusive Contract)',
          scenarioId: 'scen_trn_b_synthetic_20pct_v1',
          scenarioCode: 'SYNTHETIC_TRAINING_20PCT_V1',
          scenarioName: 'TRN-B Synthetic 20% Target Margin Training Scenario (V1 — Separately Versioned)',
          netRevenueBasis: 15250000.0,
          materialsBudget: 6862500.0,
          directLaborBudget: 1830000.0,
          equipmentBudget: 1067500.0,
          subcontractBudget: 915000.0,
          otherDirectBudget: 0.0,
          totalDirectCost: 10675000.0,
          projectOverheadBudget: 762500.0,
          administrationBudget: 457500.0,
          contingencyBudget: 305000.0,
          otherIndirectBudget: 0.0,
          totalIndirectCost: 1525000.0,
          totalBudgetedCost: 12200000.0,
          targetProfit: 3050000.0,
          targetMarginPct: 20.0,
          targetMarkupPct: 25.0,
          assumptionsJson: {
            disclaimer: 'SYNTHETIC TRAINING SCENARIO — NOT APPROVED CONTRACT BUDGET. Approved V1.1 baseline (PHP 13,000,000) and independently reconciled post-VO forecast (PHP 13,279,528.57 / 12.92% ORANGE) remain permanently preserved.',
            policyTarget: { minMarginPct: 20.0, maxCostRatioPct: 80.0, equivalentMarkupPct: 25.0, profitBasis: 'Before Corporate Income Tax, Ex-VAT Net Revenue' },
            revenueBasis: { revisedGrossContract: 17080000.0, vatRatePct: 12.0, outputVatExcluded: 1830000.0, revisedNetRevenueExVat: 15250000.0 },
            costAllocationPctOfNetRevenue: { materials: 45.0, directLabor: 12.0, equipment: 7.0, subcontract: 6.0, directSubtotal: 70.0, projectOverhead: 5.0, administration: 3.0, contingency: 2.0, indirectSubtotal: 10.0, totalCost: 80.0, targetProfit: 20.0 },
            preservedActualTransactions: {
              deliveredCementQty: 200,
              deliveredCementAmountPhp: 160000.0,
              consumedCementQty: 130,
              consumedCementAmountPhp: 104000.0,
              warehouseInventoryAssetPhp: 56000.0,
              approvedPayrollGrossPhp: 11200.0,
              equipmentUtilizationPhp: 35000.0,
              subcontractAwardedPhp: 450000.0,
              subcontractCertifiedGrossPhp: 150000.0,
              pettyCashLiquidatedPhp: 2500.0,
            },
            resourceLevelRecoveryLeversVsReconciledForecast: {
              reconciledPostVoForecastPhp: 13279528.57,
              requiredRecoveryToReach20PctPhp: 1079528.57,
              notes: 'Precast RCP & manhole cover supplier volume rebate, precast manhole structural form reuse on VO-B001 (+15 units), fleet excavation cycle optimization, and site indirect consolidation.',
            },
          },
        },
      ];

      for (const cfg of projectConfigs) {
        if (!presentProjects.has(cfg.projectId)) continue;

        await client.query(
          `INSERT INTO public."ProjectProfitabilityPolicy" (
             id, "projectId", "policyScope", "policyName",
             "minTargetMarginPct", "maxTotalCostRatioPct",
             "greenThresholdPct", "amberThresholdPct", "orangeThresholdPct", "redThresholdPct",
             "taxMode", "applicableVatRatePct", "profitDefinition",
             "indirectOverheadPctRef", "adminAllocationPctRef", "contingencyPctRef",
             "isActive", "approvedById", "approvedAt", "createdAt", "updatedAt"
           ) VALUES (
             $1, $2, 'PROJECT_OVERRIDE', $3,
             20.0000, 80.0000, 20.0000, 15.0000, 10.0000, 0.0000,
             'VAT_INCLUSIVE', 12.0000, 'BEFORE_CORPORATE_INCOME_TAX',
             5.0000, 3.0000, 2.0000,
             true, $4, NOW(), NOW(), NOW()
           )
           ON CONFLICT (id) DO UPDATE SET
             "policyName" = EXCLUDED."policyName",
             "minTargetMarginPct" = EXCLUDED."minTargetMarginPct",
             "maxTotalCostRatioPct" = EXCLUDED."maxTotalCostRatioPct",
             "taxMode" = EXCLUDED."taxMode",
             "applicableVatRatePct" = EXCLUDED."applicableVatRatePct",
             "isActive" = true,
             "updatedAt" = NOW()`,
          [cfg.policyId, cfg.projectId, cfg.policyName, actorId]
        );

        await client.query(
          `INSERT INTO public."ProjectCostScenario" (
             id, "projectId", "scenarioCode", "scenarioName", "scenarioType", "isSynthetic",
             "versionNumber", status,
             "netRevenueBasis", "materialsBudget", "directLaborBudget", "equipmentBudget",
             "subcontractBudget", "otherDirectBudget", "totalDirectCost",
             "projectOverheadBudget", "administrationBudget", "contingencyBudget",
             "otherIndirectBudget", "totalIndirectCost", "totalBudgetedCost",
             "targetProfit", "targetMarginPct", "targetMarkupPct",
             "assumptionsJson", "createdById", "createdAt", "updatedAt"
           ) VALUES (
             $1, $2, $3, $4, 'SYNTHETIC_TRAINING_SCENARIO', true,
             1, 'ACTIVE_SCENARIO',
             $5, $6, $7, $8,
             $9, $10, $11,
             $12, $13, $14,
             $15, $16, $17,
             $18, $19, $20,
             $21::jsonb, $22, NOW(), NOW()
           )
           ON CONFLICT ("projectId", "scenarioCode", "versionNumber") DO UPDATE SET
             "scenarioName" = EXCLUDED."scenarioName",
             "netRevenueBasis" = EXCLUDED."netRevenueBasis",
             "materialsBudget" = EXCLUDED."materialsBudget",
             "directLaborBudget" = EXCLUDED."directLaborBudget",
             "equipmentBudget" = EXCLUDED."equipmentBudget",
             "subcontractBudget" = EXCLUDED."subcontractBudget",
             "totalDirectCost" = EXCLUDED."totalDirectCost",
             "projectOverheadBudget" = EXCLUDED."projectOverheadBudget",
             "administrationBudget" = EXCLUDED."administrationBudget",
             "contingencyBudget" = EXCLUDED."contingencyBudget",
             "totalIndirectCost" = EXCLUDED."totalIndirectCost",
             "totalBudgetedCost" = EXCLUDED."totalBudgetedCost",
             "targetProfit" = EXCLUDED."targetProfit",
             "targetMarginPct" = EXCLUDED."targetMarginPct",
             "targetMarkupPct" = EXCLUDED."targetMarkupPct",
             "assumptionsJson" = EXCLUDED."assumptionsJson",
             "updatedAt" = NOW()`,
          [
            cfg.scenarioId,
            cfg.projectId,
            cfg.scenarioCode,
            cfg.scenarioName,
            cfg.netRevenueBasis,
            cfg.materialsBudget,
            cfg.directLaborBudget,
            cfg.equipmentBudget,
            cfg.subcontractBudget,
            cfg.otherDirectBudget,
            cfg.totalDirectCost,
            cfg.projectOverheadBudget,
            cfg.administrationBudget,
            cfg.contingencyBudget,
            cfg.otherIndirectBudget,
            cfg.totalIndirectCost,
            cfg.totalBudgetedCost,
            cfg.targetProfit,
            cfg.targetMarginPct,
            cfg.targetMarkupPct,
            JSON.stringify(cfg.assumptionsJson),
            actorId,
          ]
        );
        seededProjects.push(cfg.projectId);
      }
    }

    // 3. Verify strict executive-sensitive FORCE RLS on ProjectCostScenario using signed runtime context
    const rlsChecks = [];
    if (presentProjects.size > 0) {
      const trustRow = (
        await client.query(
          `SELECT "secretHex", EXTRACT(EPOCH FROM clock_timestamp())::bigint AS now_sec FROM public._uboq_rls_trust_anchor WHERE "anchorId" = 'PRIMARY' LIMIT 1`
        )
      ).rows[0];
      const users = (
        await client.query(
          `SELECT id, email, role, "sessionVersion" FROM public."User"
           WHERE email IN (
             'director@training.onesystemserp.local',
             'fin.a@training.onesystemserp.local',
             'pm@training.onesystemserp.local',
             'eng.a@training.onesystemserp.local',
             'guest@training.onesystemserp.local'
           )`
        )
      ).rows;
      const userByEmail = Object.fromEntries(users.map((u) => [u.email, u]));
      const roleCheck = (
        await client.query(
          `SELECT rolname FROM pg_roles WHERE rolname IN ('oserp_preview_runtime_app', 'oserp_compat_app') ORDER BY CASE WHEN rolname = 'oserp_preview_runtime_app' THEN 0 ELSE 1 END LIMIT 1`
        )
      ).rows[0];
      const runtimeRole = roleCheck?.rolname || 'oserp_compat_app';

      const testMatrix = [
        { email: 'director@training.onesystemserp.local', projectId: TRN_A_ID, expectedScenarioRows: 1 },
        { email: 'director@training.onesystemserp.local', projectId: TRN_B_ID, expectedScenarioRows: 1 },
        { email: 'fin.a@training.onesystemserp.local', projectId: TRN_A_ID, expectedScenarioRows: 1 },
        { email: 'fin.a@training.onesystemserp.local', projectId: TRN_B_ID, expectedScenarioRows: 0 },
        { email: 'pm@training.onesystemserp.local', projectId: TRN_A_ID, expectedScenarioRows: 0 },
        { email: 'eng.a@training.onesystemserp.local', projectId: TRN_A_ID, expectedScenarioRows: 0 },
        { email: 'guest@training.onesystemserp.local', projectId: TRN_A_ID, expectedScenarioRows: 0 },
      ];

      if (trustRow?.secretHex) {
        let hostedRuntimeClient = null;
        if (target === 'hosted') {
          const ps = `Add-Type -AssemblyName System.Security; $b=[IO.File]::ReadAllBytes('${HOSTED_DPAPI_PATH}'); $u=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($u)`;
          const sec = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
          const rtUrl = execFileSync(
            'cmd.exe',
            [
              '/c',
              'npx',
              'neonctl',
              'connection-string',
              sec.neonBranchId,
              '--project-id',
              sec.neonProjectId,
              '--database-name',
              sec.neonDbName,
              '--role-name',
              'oserp_preview_runtime_app',
            ],
            { encoding: 'utf8', cwd: REPO_ROOT }
          ).trim();
          if (rtUrl) {
            hostedRuntimeClient = new Client({ connectionString: rtUrl, ssl: { rejectUnauthorized: false } });
            await hostedRuntimeClient.connect();
          }
        }
        try {
          for (const tc of testMatrix) {
            const u = userByEmail[tc.email];
            if (!u) continue;
            const sv = String(u.sessionVersion ?? 0);
            const issued = String(trustRow.now_sec);
            const nonce = crypto.randomBytes(12).toString('hex');
            const mac = crypto
              .createHash('sha256')
              .update(`${trustRow.secretHex}|UBOQ_RLS_V1|${tc.projectId}|${u.id}|${sv}|${issued}|${nonce}`, 'utf8')
              .digest('hex');
            const proof = `${issued}.${nonce}.${mac}`;
            const qClient = hostedRuntimeClient || client;
            await qClient.query('BEGIN');
            try {
              if (!hostedRuntimeClient) {
                await qClient.query(`SET SESSION AUTHORIZATION ${runtimeRole}`);
              }
              await qClient.query(
                `SELECT set_config('app.enforce_project_rls','on',true), set_config('app.current_project_id',$1,true), set_config('app.current_user_id',$2,true), set_config('app.current_session_version',$3,true), set_config('app.current_rls_proof',$4,true)`,
                [tc.projectId, u.id, sv, proof]
              );

              const scenCount = Number(
                (await qClient.query(`SELECT count(*)::int AS c FROM public."ProjectCostScenario" WHERE "projectId" = $1`, [tc.projectId])).rows[0].c
              );
              const polCount = Number((await qClient.query(`SELECT count(*)::int AS c FROM public."ProjectProfitabilityPolicy"`)).rows[0].c);
              if (!hostedRuntimeClient) {
                await qClient.query('RESET SESSION AUTHORIZATION');
              }
              await qClient.query('ROLLBACK');

              const pass = scenCount === tc.expectedScenarioRows;
              rlsChecks.push({
                actor: tc.email,
                role: u.role,
                runtimeRole: hostedRuntimeClient ? 'hosted_runtime_app' : runtimeRole,
                projectId: tc.projectId,
                scenarioRows: scenCount,
                expectedScenarioRows: tc.expectedScenarioRows,
                policyRows: polCount,
                pass,
              });
            } catch (err) {
              try {
                if (!hostedRuntimeClient) await qClient.query('RESET SESSION AUTHORIZATION');
              } catch {}
              await qClient.query('ROLLBACK');
              rlsChecks.push({ actor: tc.email, projectId: tc.projectId, error: err.message, pass: false });
            }
          }
        } finally {
          if (hostedRuntimeClient) await hostedRuntimeClient.end();
        }
      }
    }

    const rlsAllPass = rlsChecks.every((r) => r.pass);
    return {
      target: targetLabel,
      migrationName: MIG62_NAME,
      migrationAction,
      migrationChecksum: checksum,
      schemaCheck,
      seededProjects,
      rlsAllPass,
      rlsChecks,
    };
  } finally {
    await client.end();
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const targetIdx = args.indexOf('--target');
  const target = targetIdx >= 0 ? args[targetIdx + 1] : 'local';
  const dbIdx = args.indexOf('--db-name');
  const dbName = dbIdx >= 0 ? args[dbIdx + 1] : 'oserp_training_v11_reference';
  const result = await applyMigration62AndSeed({ target, dbName });
  console.log(JSON.stringify(result, null, 2));
  if (!result.rlsAllPass) {
    process.exit(1);
  }
}
