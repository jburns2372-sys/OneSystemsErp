#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18.4 — Versioned Role Permission Template & Non-Destructive Drift Guard
 * Verifies approved procurement/operational role baselines without mutating Production, service accounts,
 * dormant users, or policy-pending financial/approval permissions.
 *
 * Modes:
 *   --check (default): Read-only verification against target DATABASE_URL or Neon branch.
 *   --apply-approved-procurement-template: Non-destructive idempotent upsert of ONLY the already
 *     Owner-verified procurement role baseline (PURCHASING_OFFICER/PROCUREMENT.canRecommend=true,
 *     PROJECT_MANAGER/PROCUREMENT.canReview=true) for new/upgraded environments, writing a backup JSON first.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { Client } = require('pg');

export const APPROVED_PROCUREMENT_ROLE_BASELINE = [
  {
    roleCode: 'PURCHASING_OFFICER',
    moduleName: 'PROCUREMENT',
    requiredFlags: {
      canView: true,
      canCreate: true,
      canEditDraft: true,
      canSubmit: true,
      canRecommend: true,
      canReview: false,
      canApprove: false,
    },
    rationale: 'Section 62.18.4 verified baseline: Purchasing prepares canvass, encodes quotations, runs AI tabulation & proposes supplier; cannot endorse or approve.',
  },
  {
    roleCode: 'PURCHASING_OFFICER',
    moduleName: 'PURCHASE_ORDER',
    requiredFlags: {
      canView: true,
      canCreate: true,
      canEditDraft: true,
      canSubmit: true,
      canApprove: false,
    },
    rationale: 'Purchasing generates and submits PO drafts from approved canvasses; cannot approve POs.',
  },
  {
    roleCode: 'PROJECT_MANAGER',
    moduleName: 'PROCUREMENT',
    requiredFlags: {
      canView: true,
      canReview: true,
      canCreate: false,
      canRecommend: false,
      canApprove: false,
    },
    rationale: 'Section 62.18.4 verified baseline: Project Manager independently reviews and endorses canvass recommendations; cannot encode quotations, run AI tabulation, or approve.',
  },
  {
    roleCode: 'PROJECT_DIRECTOR',
    moduleName: 'PROCUREMENT',
    requiredFlags: {
      canView: true,
      canReview: true,
      canApprove: true,
      canCreate: false,
    },
    rationale: 'Project Director independently approves endorsed canvasses (subject to persisted actor SoD).',
  },
  {
    roleCode: 'PROJECT_DIRECTOR',
    moduleName: 'PURCHASE_ORDER',
    requiredFlags: {
      canView: true,
      canApprove: true,
      canCreate: false,
    },
    rationale: 'Project Director independently approves submitted Purchase Orders (subject to persisted actor SoD).',
  },
  {
    roleCode: 'PROJECT_ENGINEER',
    moduleName: 'MATERIAL_REQUEST',
    requiredFlags: {
      canView: true,
      canCreate: true,
      canEditDraft: true,
      canSubmit: true,
      canApprove: false,
    },
    rationale: 'OBS-PERM-03 approved baseline: Engineer creates & submits MRFs; cannot self-approve.',
  },
  {
    roleCode: 'FINANCE_OFFICER',
    moduleName: 'PAYMENT_ISSUANCE',
    requiredFlags: {
      canView: true,
      canCreate: true,
      canEditDraft: true,
      canSubmit: true,
      canApprove: false,
      canReleasePayment: false,
      canMarkAsPaid: false,
    },
    rationale: 'OBS-PERM-01 approved baseline: Finance Officer prepares & submits payment requests only; independent Director approves & releases.',
  },
  {
    roleCode: 'WAREHOUSEMAN',
    moduleName: 'DELIVERY_RECEIVING',
    requiredFlags: {
      canView: true,
      canCreate: true,
      canEditDraft: true,
      canSubmit: true,
      canApprove: false,
    },
    rationale: 'Warehouseman records incoming deliveries; independent approver confirms receipt & AP posting.',
  },
  {
    roleCode: 'GUEST_USER',
    moduleName: 'PAYMENT_ISSUANCE',
    requiredFlags: {
      canView: false,
      canCreate: false,
      canApprove: false,
      canReleasePayment: false,
    },
    rationale: 'OBS-PERM-04 / Section 19: Guest has zero access to payment issuance or confidential finance.',
  },
];

export const POLICY_DECISION_OVERBROAD_WATCHLIST = [
  { id: 'POL-01', roleCode: 'FINANCE_OFFICER', moduleName: 'PURCHASE_ORDER', flag: 'canApprove', note: 'Finance Officer currently holds PURCHASE_ORDER canCreate/canApprove/canReleasePayment in DB; recommend restricting to canView only pending Owner approval.' },
  { id: 'POL-02', roleCode: 'FINANCE_OFFICER', moduleName: 'FINANCE', flag: 'canReleasePayment', note: 'Finance Officer retains legacy FINANCE.canReleasePayment/canApprove flags (superseded on payments by PAYMENT_ISSUANCE OBS-PERM-01); recommend Owner confirmation to tighten.' },
  { id: 'POL-03', roleCode: 'PROJECT_ENGINEER', moduleName: 'ACCOMPLISHMENTS', flag: 'canApprove', note: 'Project Engineer currently holds canApprove on ACCOMPLISHMENTS, VARIATION_ORDERS, SUBCONTRACTING, MATERIAL_ISSUANCE, PROJECT_MANAGEMENT; recommend restricting approval to PM/Director pending Owner approval.' },
  { id: 'POL-04', roleCode: 'PAYROLL_OFFICER', moduleName: 'PAYROLL', flag: 'canApprove', note: 'Payroll Officer holds PAYROLL.canApprove (no canReleasePayment); recommend independent Finance/Director approval policy confirmation.' },
  { id: 'POL-05', roleCode: 'EQUIPMENT_MANAGER', moduleName: 'EQUIPMENT', flag: 'canApprove', note: 'Equipment Manager holds EQUIPMENT.canApprove; recommend independent PM/Director approval policy confirmation.' },
  { id: 'POL-06', roleCode: 'PURCHASING_OFFICER', moduleName: 'DELIVERY_RECEIVING', flag: 'canCreate', note: 'Purchasing Officer holds DELIVERY_RECEIVING.canCreate (SoD overlap with Warehouseman); recommend restricting Purchasing to canView on deliveries pending Owner confirmation.' },
  { id: 'POL-07', roleCode: 'GUEST USER', moduleName: 'FINANCE', flag: 'canView', note: 'Legacy space-separated role alias "GUEST USER" has canView=true on FINANCE/PAYROLL/WORKER_DATABASE; recommend deactivating/aligning legacy alias once confirmed unused in Production.' },
];

export async function auditRoleTemplates(pgClient) {
  const rows = (
    await pgClient.query(`
      SELECT r."roleCode", rp."moduleName",
        rp."canView", rp."canCreate", rp."canEditDraft", rp."canDeleteDraft",
        rp."canSubmit", rp."canReview", rp."canRecommend", rp."canApprove",
        rp."canReject", rp."canReturnForCorrection", rp."canCancel", rp."canRevise",
        rp."canLock", rp."canUnlockWithAuthorization", rp."canReleasePayment",
        rp."canMarkAsPaid", rp."canUploadAttachment", rp."canDownloadAttachment",
        rp."canPrint", rp."canExport", rp."canVoidRecord", rp."canViewAuditLogs"
      FROM public."RolePermission" rp
      JOIN public."Role" r ON r.id = rp."roleId"
    `)
  ).rows;

  const byKey = new Map(rows.map((r) => [`${r.roleCode}::${r.moduleName}`, r]));
  const baselineResults = [];
  for (const item of APPROVED_PROCUREMENT_ROLE_BASELINE) {
    const row = byKey.get(`${item.roleCode}::${item.moduleName}`) || null;
    const mismatches = [];
    for (const [flag, expected] of Object.entries(item.requiredFlags)) {
      const actual = row ? Boolean(row[flag]) : false;
      if (actual !== expected) {
        mismatches.push({ flag, expected, actual });
      }
    }
    baselineResults.push({
      roleCode: item.roleCode,
      moduleName: item.moduleName,
      status: mismatches.length === 0 ? 'PASS' : 'DRIFT',
      mismatches,
      rationale: item.rationale,
    });
  }

  const policyWatchlist = POLICY_DECISION_OVERBROAD_WATCHLIST.map((w) => {
    const row = byKey.get(`${w.roleCode}::${w.moduleName}`) || null;
    const currentlyGranted = row ? Boolean(row[w.flag]) : false;
    return { ...w, currentlyGranted };
  });

  return {
    checkedAt: new Date().toISOString(),
    baselinePass: baselineResults.every((r) => r.status === 'PASS'),
    baselineCount: baselineResults.length,
    baselinePassed: baselineResults.filter((r) => r.status === 'PASS').length,
    baselineResults,
    policyWatchlist,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('Set DATABASE_URL to run verify-section62-18-4-role-templates.mjs');
    process.exit(2);
  }
  const client = new Client({ connectionString: dbUrl, ssl: dbUrl.includes('127.0.0.1') ? false : { rejectUnauthorized: false } });
  await client.connect();
  try {
    const report = await auditRoleTemplates(client);
    console.log(JSON.stringify(report, null, 2));
    if (!report.baselinePass) process.exitCode = 1;
  } finally {
    await client.end();
  }
}
