#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 V1.2 (Section 11) — Controlled Failure Qualification Suite Q31-Q45
 *
 * Strictly isolated in-memory fixture / control mutations — ZERO mutations to active walkthrough,
 * local reference DB, Preview, or Production!
 *
 * For EVERY scenario Q31 through Q45 verifies:
 *  A. Known-good control PASSES.
 *  B. Isolated controlled failure is injected.
 *  C. Appropriate detector FAILS for the EXACT expected diagnostic reason.
 *  D. Mandatory G10 release gate REJECTS promotion (BLOCKED).
 *  E. Control is restored and PASSES again cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  TRN_A_ID,
  TRN_B_ID,
  evaluateBusinessScenarioCompleteness,
} from './business-scenario-completeness-auditor.mjs';
import { reconcileFinancialAndInventory } from './financial-and-inventory-reconciler.mjs';
import { evaluateReleaseGate, MANDATORY_G10_CHECKS } from './release-gate-enforcer.mjs';
import { buildAuthoritativeMigrationManifest, validateMigrationExecutionPlan } from '../uboq/verify-migration-rollout-plan.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const OUT_RECEIPT = path.join(REPO_ROOT, 'docs', 'uboq', 'section62-18-q31-q45-qualification-receipt.json');

function buildKnownGoodCompletenessSnapshot(mode = 'training-active') {
  const isCloseout = mode === 'training-closeout';
  return {
    projects: [
      { id: TRN_A_ID, name: 'Northpoint Training Commercial Building', status: isCloseout ? 'COMPLETED' : 'ACTIVE', contractAmount: 11200000 },
      { id: TRN_B_ID, name: 'Rivergate Training Drainage & Road Works', status: isCloseout ? 'COMPLETED' : 'ACTIVE', contractAmount: 16800000 },
    ],
    byProject: [
      {
        projectId: TRN_A_ID, name: 'Northpoint Training Commercial Building', status: isCloseout ? 'COMPLETED' : 'ACTIVE', contractAmount: 11200000,
        active_assignments: 11, operational_docs: 48, broken_docs: 0, subcontract_docs: 2, turnover_docs: 2,
        approved_snapshots: 1, awarded_boq_items: 8, awarded_boq_total: 11200000, revised_boq_total: 11760000,
        consolidated_boq_items: 8, approved_prrs: 1, material_requests: 2, material_request_items: 2,
        canvass_forms: 1, quotations: 3, purchase_orders: 1, purchase_order_items: 1,
        approved_deliveries: 2, approved_issuances: 1, approved_returns: 1,
        subcontract_packages: 1, approved_subcontract_packages: 1, subcontract_boq_items: 1,
        approved_subcontract_accomplishments: 1, subcontract_billings: 1,
        subcontract_billed_gross: 80000, subcontract_retention_total: 4000,
        subcontract_ap_remaining: isCloseout ? 0 : 26000, subcontract_payments: isCloseout ? 2 : 1,
        subcontract_paid_total: isCloseout ? 76000 : 50000, subcontract_expense_postings: isCloseout ? 2 : 1,
        subcontract_ledger_postings: 1,
        dtr_rows: 8, approved_payroll_periods: 1, payroll_worker_rows: 2, payroll_gross_total: 8000,
        dispatched_equipment: 1, equipment_utilizations: 1, completed_equipment_maint: 1, total_equipment_maint: 1, equipment_ledger_postings: 2,
        baseline_schedules: 1, schedule_activities: 25,
        approved_accomplishments: isCloseout ? 2 : 1, total_accomplished: isCloseout ? 11760000 : 2520000,
        approved_vos: 1, approved_vo_net: 560000,
        petty_cash_accounts: 1, petty_cash_expenses: 1, closed_petty_cash_replenishments: 1,
        supplier_aps: 2, unpaid_supplier_aps: 0,
        client_billings: isCloseout ? 2 : 1, client_billed_gross: isCloseout ? 11760000 : 2520000,
        client_net_receivable: isCloseout ? 10348800 : 2217600,
        client_collections: isCloseout ? 3 : 1, client_collected_total: isCloseout ? 10348800 : 1500000,
        expense_rows: 4, cost_ledger_rows: 5,
      },
      {
        projectId: TRN_B_ID, name: 'Rivergate Training Drainage & Road Works', status: isCloseout ? 'COMPLETED' : 'ACTIVE', contractAmount: 16800000,
        active_assignments: 11, operational_docs: 47, broken_docs: 0, subcontract_docs: 2, turnover_docs: 2,
        approved_snapshots: 1, awarded_boq_items: 6, awarded_boq_total: 16800000, revised_boq_total: 17080000,
        consolidated_boq_items: 6, approved_prrs: 1, material_requests: 2, material_request_items: 2,
        canvass_forms: 1, quotations: 3, purchase_orders: 1, purchase_order_items: 1,
        approved_deliveries: 2, approved_issuances: 1, approved_returns: 1,
        subcontract_packages: 1, approved_subcontract_packages: 1, subcontract_boq_items: 1,
        approved_subcontract_accomplishments: 1, subcontract_billings: 1,
        subcontract_billed_gross: 150000, subcontract_retention_total: 15000,
        subcontract_ap_remaining: isCloseout ? 0 : 35000, subcontract_payments: isCloseout ? 2 : 1,
        subcontract_paid_total: isCloseout ? 135000 : 100000, subcontract_expense_postings: isCloseout ? 2 : 1,
        subcontract_ledger_postings: 1,
        dtr_rows: 10, approved_payroll_periods: 1, payroll_worker_rows: 2, payroll_gross_total: 11200,
        dispatched_equipment: 1, equipment_utilizations: 1, completed_equipment_maint: 1, total_equipment_maint: 1, equipment_ledger_postings: 2,
        baseline_schedules: 1, schedule_activities: 17,
        approved_accomplishments: isCloseout ? 2 : 1, total_accomplished: isCloseout ? 17080000 : 3920000,
        approved_vos: 1, approved_vo_net: 280000,
        petty_cash_accounts: 1, petty_cash_expenses: 1, closed_petty_cash_replenishments: 1,
        supplier_aps: 2, unpaid_supplier_aps: 0,
        client_billings: isCloseout ? 2 : 1, client_billed_gross: isCloseout ? 17080000 : 3920000,
        client_net_receivable: isCloseout ? 15030400 : 3449600,
        client_collections: isCloseout ? 3 : 1, client_collected_total: isCloseout ? 15030400 : 2000000,
        expense_rows: 4, cost_ledger_rows: 5,
      },
    ],
    global: { subcontractors: 2, suppliers: 3, workers: 4, equipment: 2, securityEvents: 14, auditLogs: 372, jobOrders: 0, subcontractorVos: 0, paymentBatches: 0 },
  };
}

function buildKnownGoodGateBundle() {
  const out = {};
  for (const c of MANDATORY_G10_CHECKS) {
    out[c.id] = { status: 'PASS', detail: 'Known-good isolated control' };
  }
  return out;
}

function buildKnownGoodFinancialSnapshot() {
  return {
    projects: [{ id: TRN_A_ID, name: 'Northpoint Training Commercial Building', status: 'ACTIVE', contractAmount: 11200000, retentionPercentage: 10, withholdingTaxPercentage: 2 }],
    awardedBoqItems: [{ id: 'b1', projectId: TRN_A_ID, itemCode: 'A01', quantity: 1, directCost: 11200000, indirectCost: 0, combinedUnitCost: 11200000, totalCost: 11200000, amountAccomplished: 2520000, approvedClientVoQuantity: 0, revisedContractAmount: 11760000 }],
    consolidatedBoqItems: [],
    canonicalResources: [],
    prrs: [],
    stockLots: [],
    variationOrders: [{ id: 'vo1', projectId: TRN_A_ID, voNumber: 'VO-A001', currentStatus: 'APPROVED', originalContractAmount: 11200000, additionalAmount: 560000, deductiveAmount: 0, netVariationAmount: 560000, currentRevisedContractAmount: 11760000 }],
    purchaseOrders: [],
    deliveries: [],
    issuances: [],
    returns: [],
    accountsPayable: [],
    paymentIssuanceRequests: [],
    expenses: [{ id: 'e1', projectId: TRN_A_ID, category: 'SUBCONTRACT_PAYMENT', amount: 50000, receiptRef: 'SUBPAY-TRNA-001', description: 'Subcon', status: 'APPROVED' }],
    pettyCashExpenses: [],
    billings: [{ id: 'bl1', projectId: TRN_A_ID, billingNumber: 'PB-1', status: 'PARTIALLY_PAID', contractAmount: 11200000, revisedContractAmount: 11760000, currentBillingAmount: 2520000, totalBillingToDate: 2520000, grossBilling: 2520000, retention: 252000, withholdingTax: 50400, netAmountDue: 2217600, paymentsSum: 1500000, paymentRecordsSum: 0, paymentCount: 1 }],
    payrolls: [],
    subcontracts: [{
      id: 'sp1', projectId: TRN_A_ID, packageNumber: 'SUB-TRN-A-01', contractAmount: 200000, retentionPct: 5, status: 'APPROVED', boqItemCount: 1, approvedAccCount: 1,
      billings: [{ id: 'sb1', billingNumber: 'SUB-BILL-TRN-A-01', currentGross: 80000, retentionDeduction: 4000, netPayable: 76000, remainingBalance: 26000, status: 'APPROVED_FOR_PAYMENT', paymentStatus: 'PENDING', paidSum: 50000, paymentCount: 1, ledgerCount: 1 }],
    }],
    equipmentUtil: [],
    accomplishments: [{ id: 'a1', projectId: TRN_A_ID, status: 'APPROVED', approvedAmount: 2520000, billingPeriod: 'Claim 1' }],
    schedules: [],
    sourceDocuments: [],
  };
}

export function runQualificationQ31ToQ45() {
  const migManifest = buildAuthoritativeMigrationManifest();
  const results = [];

  function qualifyScenario({ id, title, gateCheckId, runControl, runFailure, expectCodeRegex }) {
    const ctrl = runControl();
    const controlPassed = ctrl.verdict === 'PASS';

    const failRun = runFailure();
    const detected = failRun.verdict !== 'PASS' && expectCodeRegex.test(failRun.diagnosticCode || '');

    const gateWithFailure = buildKnownGoodGateBundle();
    gateWithFailure[gateCheckId] = { status: 'FAIL', detail: failRun.diagnosticCode };
    const gateBlocked = evaluateReleaseGate(gateWithFailure).decision === 'BLOCKED';

    const restored = runControl();
    const recoveredPassed = restored.verdict === 'PASS';

    const qualified = controlPassed && detected && gateBlocked && recoveredPassed;
    results.push({
      scenarioId: id,
      title,
      gateCheckId,
      controlPassed,
      failureDetected: detected,
      diagnosticCode: failRun.diagnosticCode,
      releaseGateBlocked: gateBlocked,
      recoveryVerified: recoveredPassed,
      verdict: qualified ? 'QUALIFIED_PASS' : 'ASSURANCE_GAP',
    });
  }

  // Q31 — Required module contains zero transactions
  qualifyScenario({
    id: 'Q31',
    title: 'Required module contains zero transactions',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[0].purchase_orders = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /MISSING_PURCHASE_ORDERS/,
  });

  // Q32 — Subcontractor profile exists without a required subcontract package
  qualifyScenario({
    id: 'Q32',
    title: 'Subcontractor profile exists without a required subcontract package',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[0].subcontract_packages = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /SUBCONTRACTOR_PROFILE_WITHOUT_PACKAGE/,
  });

  // Q33 — Contract exists without required BOQ items or applicable milestones
  qualifyScenario({
    id: 'Q33',
    title: 'Contract exists without required BOQ items or applicable milestones',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[1].subcontract_boq_items = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /SUBCONTRACT_MISSING_BOQ_ITEMS/,
  });

  // Q34 — Accomplishment lacks mandatory supporting evidence
  qualifyScenario({
    id: 'Q34',
    title: 'Accomplishment lacks mandatory supporting evidence',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[0].operational_docs = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /ACCOMPLISHMENT_MISSING_SUPPORTING_EVIDENCE/,
  });

  // Q35 — Required source training document is missing
  qualifyScenario({
    id: 'Q35',
    title: 'Required source training document is missing',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[1].operational_docs = 10;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /MISSING_OR_BROKEN_REQUIRED_TRAINING_DOCUMENT/,
  });

  // Q36 — Financial reconciliation incorrectly passes against an empty mandatory dataset
  qualifyScenario({
    id: 'Q36',
    title: 'Financial reconciliation fails closed against an empty mandatory dataset',
    gateCheckId: 'FINANCIAL_AND_INVENTORY_RECONCILIATION',
    runControl: () => reconcileFinancialAndInventory({ requirePopulatedTrainingScope: true, snapshotOverride: buildKnownGoodFinancialSnapshot() }),
    runFailure: () => {
      const empty = buildKnownGoodFinancialSnapshot();
      empty.subcontracts = [];
      empty.billings = [];
      const r = reconcileFinancialAndInventory({ requirePopulatedTrainingScope: true, snapshotOverride: empty });
      return { verdict: r.verdict, diagnosticCode: r.findings.map((f) => f.code).join(',') };
    },
    expectCodeRegex: /FIN_EMPTY_REQUIRED_DATASET/,
  });

  // Q37 — Approved and applicable earned variation omitted from final billing
  qualifyScenario({
    id: 'Q37',
    title: 'Approved earned variation omitted from final closeout billing',
    gateCheckId: 'FINANCIAL_AND_INVENTORY_RECONCILIATION',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-closeout'), { mode: 'training-closeout' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-closeout');
      s.byProject[0].client_billed_gross = 11200000; // omitted PHP 560k VO-A001!
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-closeout' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /CLOSEOUT_OMITTED_APPROVED_VARIATION_FROM_FINAL_BILLING/,
  });

  // Q38 — Project marked completed with unresolved mandatory closeout obligations
  qualifyScenario({
    id: 'Q38',
    title: 'Project marked completed with unresolved mandatory closeout obligations',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-closeout'), { mode: 'training-closeout' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-closeout');
      s.byProject[1].subcontract_ap_remaining = 35000; // unpaid subcontract AP on COMPLETED project!
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-closeout' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /CLOSEOUT_UNRESOLVED_OBLIGATIONS|CLOSEOUT_UNPAID_SUBCONTRACT_OBLIGATION|PROJECT_MARKED_COMPLETED_WITH_UNRESOLVED_OBLIGATIONS/,
  });

  // Q39 — Transaction lacks required downstream posting
  qualifyScenario({
    id: 'Q39',
    title: 'Paid subcontract billing lacks required downstream ProjectCostLedger posting',
    gateCheckId: 'FINANCIAL_AND_INVENTORY_RECONCILIATION',
    runControl: () => reconcileFinancialAndInventory({ requirePopulatedTrainingScope: true, snapshotOverride: buildKnownGoodFinancialSnapshot() }),
    runFailure: () => {
      const f = buildKnownGoodFinancialSnapshot();
      f.subcontracts[0].billings[0].ledgerCount = 0;
      const r = reconcileFinancialAndInventory({ requirePopulatedTrainingScope: true, snapshotOverride: f });
      return { verdict: r.verdict, diagnosticCode: r.findings.map((x) => x.code).join(',') };
    },
    expectCodeRegex: /FIN_SUBCONTRACT_MISSING_COST_LEDGER_POSTING/,
  });

  // Q40 — Dashboard indicates completion despite incomplete underlying mandatory data
  qualifyScenario({
    id: 'Q40',
    title: 'Dashboard/global completion claim rejected when underlying mandatory data is incomplete',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active', declaredGlobalComplete: true }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[0].completed_equipment_maint = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active', declaredGlobalComplete: true });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /DASHBOARD_FALSE_COMPLETION_CLAIM/,
  });

  // Q41 — Mandatory dual-project scenario exists in only one applicable project
  qualifyScenario({
    id: 'Q41',
    title: 'Mandatory dual-project scenario populated in only TRN-A and absent in TRN-B',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[1].subcontract_packages = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /SUBCONTRACTOR_PROFILE_WITHOUT_PACKAGE|SUBCONTRACT_ZERO_RECORDS/,
  });

  // Q42 — Reused technical acceptance evidence substitutes for an unexecuted mandatory training scenario
  qualifyScenario({
    id: 'Q42',
    title: 'Reused historical technical evidence rejected as substitute for mandatory training execution',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const r = evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), {
        mode: 'training-active',
        reusedTechnicalOnlyForTrainingModules: ['M08 Subcontracting'],
      });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /REUSED_TECHNICAL_EVIDENCE_SUBSTITUTED_FOR_TRAINING/,
  });

  // Q43 — Supporting document exists without the required operational transaction
  qualifyScenario({
    id: 'Q43',
    title: 'Supporting subcontract document exists without required operational SubcontractPackage',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const s = buildKnownGoodCompletenessSnapshot('training-active');
      s.byProject[0].subcontract_docs = 2;
      s.byProject[0].subcontract_packages = 0;
      const r = evaluateBusinessScenarioCompleteness(s, { mode: 'training-active' });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /DOC_WITHOUT_TX/,
  });

  // Q44 — Mandatory test silently skips an empty dataset
  qualifyScenario({
    id: 'Q44',
    title: 'Silently skipped mandatory test rejected (NOT ACCEPTED)',
    gateCheckId: 'BUSINESS_SCENARIO_COMPLETENESS_AND_FALSE_PASS_GUARD',
    runControl: () => evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), { mode: 'training-active' }),
    runFailure: () => {
      const r = evaluateBusinessScenarioCompleteness(buildKnownGoodCompletenessSnapshot('training-active'), {
        mode: 'training-active',
        skippedMandatoryTests: ['SUBCONTRACTING_WORKFLOW_CHECK'],
      });
      return { verdict: r.verdict, diagnosticCode: r.defects.map((d) => d.code).join(',') };
    },
    expectCodeRegex: /MANDATORY_TEST_SILENTLY_SKIPPED/,
  });

  // Q45 — Production migration instructions conflict with verified pending migration manifest
  qualifyScenario({
    id: 'Q45',
    title: 'Conflicting Production migration plan (#46-#57 instead of verified #14-#57) rejected',
    gateCheckId: 'MIGRATION_EXECUTION_PLAN_CONSISTENCY_GUARD',
    runControl: () => validateMigrationExecutionPlan({
      targetEnvironment: 'PRODUCTION_DEPLOYED_C9240741',
      proposedStartSeq: 14,
      proposedEndSeq: migManifest.totalMigrationsInRepo,
      includesMigration14Preflight: true,
      manifest: migManifest,
    }),
    runFailure: () => {
      const r = validateMigrationExecutionPlan({
        targetEnvironment: 'PRODUCTION_DEPLOYED_C9240741',
        proposedStartSeq: 46, // WRONG for Production (skips #14-#45!)
        proposedEndSeq: migManifest.totalMigrationsInRepo,
        includesMigration14Preflight: true,
        manifest: migManifest,
      });
      return { verdict: r.verdict, diagnosticCode: `${r.code}:${r.errors.join('|')}` };
    },
    expectCodeRegex: /MIG_PLAN_CONFLICTS_WITH_VERIFIED_MANIFEST.*SKIPPED_REQUIRED_MIGRATIONS/,
  });

  const qualifiedPassed = results.filter((r) => r.verdict === 'QUALIFIED_PASS').length;
  const gaps = results.filter((r) => r.verdict !== 'QUALIFIED_PASS').length;
  const receipt = {
    executedAt: new Date().toISOString(),
    directive: 'Section 62.18 V1.2 (Section 11 — Additional Controlled Failure Qualification Q31-Q45)',
    isolatedNonDestructive: true,
    activeWalkthroughUntouched: true,
    applicableScenarios: results.length,
    qualifiedPassed,
    assuranceGaps: gaps,
    verdict: gaps === 0 && qualifiedPassed === 15 ? 'PASS' : 'FAIL',
    scenarios: results,
  };
  return receipt;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const receipt = runQualificationQ31ToQ45();
  fs.writeFileSync(OUT_RECEIPT, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.verdict !== 'PASS') process.exit(1);
}
