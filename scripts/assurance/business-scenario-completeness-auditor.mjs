#!/usr/bin/env node
/**
 * OneSystemsERP Section 62.18 V1.2 (Sections 6, 7, 10, 20) — Master Business Scenario Completeness Auditor
 * & Permanent Zero-Record False-Pass Prevention Engine
 *
 * Independently derives mandatory business scenario requirements from Universal Master Plan v2.2
 * and Dual-Project Training V1.1 BEFORE comparing against actual database state.
 *
 * Strictly distinguishes:
 *  - PASS_COMPLETE
 *  - PASS_VALID_OPEN_STATE
 *  - PASS_DOCUMENTED_NOT_APPLICABLE
 *  - FAIL_MISSING_REQUIRED_DATA
 *  - FAIL_INCOMPLETE_TRANSACTION
 *  - FAIL_MISSING_HANDOFF
 *  - FAIL_FINANCIAL_VARIANCE
 *  - FAIL_INCORRECT_ACCEPTANCE
 *  - BLOCKED_EXTERNAL_DEPENDENCY
 *  - NOT_VERIFIED
 *
 * Modes:
 *  - 'training-active': Active walkthrough dataset (TRN-A & TRN-B ACTIVE; preserves open walkthrough AR/AP examples)
 *  - 'training-closeout': Completed disposable closeout dataset (TRN-A & TRN-B COMPLETED; full VO-inclusive billing & zero open AP/AR)
 *  - 'production-health': Production safety mode (NEVER demands synthetic training records in genuine Production projects!)
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEFAULT_CONTAINER = 'oserp-training-v11-pg18';
const DEFAULT_DB = 'oserp_training_v11_reference';
export const TRN_A_ID = '080a0f20-8f96-59e1-82c1-be0c65a91933';
export const TRN_B_ID = 'c25e07ac-2f5f-5073-937e-428fb95ef72e';

export const CLASSIFICATIONS = Object.freeze({
  PASS_COMPLETE: 'PASS_COMPLETE',
  PASS_VALID_OPEN_STATE: 'PASS_VALID_OPEN_STATE',
  PASS_DOCUMENTED_NOT_APPLICABLE: 'PASS_DOCUMENTED_NOT_APPLICABLE',
  FAIL_MISSING_REQUIRED_DATA: 'FAIL_MISSING_REQUIRED_DATA',
  FAIL_INCOMPLETE_TRANSACTION: 'FAIL_INCOMPLETE_TRANSACTION',
  FAIL_MISSING_HANDOFF: 'FAIL_MISSING_HANDOFF',
  FAIL_FINANCIAL_VARIANCE: 'FAIL_FINANCIAL_VARIANCE',
  FAIL_INCORRECT_ACCEPTANCE: 'FAIL_INCORRECT_ACCEPTANCE',
  BLOCKED_EXTERNAL_DEPENDENCY: 'BLOCKED_EXTERNAL_DEPENDENCY',
  NOT_VERIFIED: 'NOT_VERIFIED',
});

export function isPassingClassification(c) {
  return (
    c === CLASSIFICATIONS.PASS_COMPLETE ||
    c === CLASSIFICATIONS.PASS_VALID_OPEN_STATE ||
    c === CLASSIFICATIONS.PASS_DOCUMENTED_NOT_APPLICABLE
  );
}

export function fetchCompletenessSnapshotFromPg({ dbContainer = DEFAULT_CONTAINER, dbName = DEFAULT_DB } = {}) {
  const sql = `
    SELECT json_build_object(
      'projects', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, name, status, "contractAmount", "boqLocked", "consolidatedBOQLocked", "retentionPercentage", "withholdingTaxPercentage"
        FROM public."Project" ORDER BY id
      ) t), '[]'::json),
      'byProject', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT
          p.id AS "projectId", p.name, p.status, p."contractAmount",
          (SELECT count(*)::int FROM public."ProjectUserAssignment" x WHERE x."projectId"=p.id AND UPPER(x."assignmentStatus")='ACTIVE') AS active_assignments,
          (SELECT count(*)::int FROM public."UboqSourceDocument" x WHERE x."projectId"=p.id AND x."documentRole" NOT LIKE '%:REVIEW_REVISION:%') AS operational_docs,
          (SELECT count(*)::int FROM public."UboqSourceDocument" x WHERE x."projectId"=p.id AND x."documentRole" NOT LIKE '%:REVIEW_REVISION:%' AND (x."storageUri" IS NULL OR x."sha256Hash" IS NULL)) AS broken_docs,
          (SELECT count(*)::int FROM public."UboqSourceDocument" x WHERE x."projectId"=p.id AND x."fileName" ~* '(subcon|lumpsum|measured_unitrate|certified_progress|measurement_certificate)') AS subcontract_docs,
          (SELECT count(*)::int FROM public."UboqSourceDocument" x WHERE x."projectId"=p.id AND x."fileName" ~* '(completion|turnover|acceptance|closeout)') AS turnover_docs,
          (SELECT count(*)::int FROM public."UboqOperationalSnapshot" x WHERE x."projectId"=p.id AND x.status='APPROVED') AS approved_snapshots,
          (SELECT count(*)::int FROM public."AwardedBOQItem" x WHERE x."projectId"=p.id) AS awarded_boq_items,
          (SELECT COALESCE(SUM(x."totalCost"),0)::float8 FROM public."AwardedBOQItem" x WHERE x."projectId"=p.id) AS awarded_boq_total,
          (SELECT COALESCE(SUM(COALESCE(NULLIF(x."revisedContractAmount",0), x."totalCost")),0)::float8 FROM public."AwardedBOQItem" x WHERE x."projectId"=p.id) AS revised_boq_total,
          (SELECT count(*)::int FROM public."ConsolidatedBOQItem" x WHERE x."projectId"=p.id) AS consolidated_boq_items,
          (SELECT count(*)::int FROM public."UboqProcurementResourceRequirement" x WHERE x."projectId"=p.id AND x.status='APPROVED') AS approved_prrs,
          (SELECT count(*)::int FROM public."MaterialRequest" x WHERE x."projectId"=p.id) AS material_requests,
          (SELECT count(*)::int FROM public."MaterialRequestItem" mri JOIN public."MaterialRequest" mr ON mr.id=mri."mrId" WHERE mr."projectId"=p.id) AS material_request_items,
          (SELECT count(*)::int FROM public."CanvassForm" x WHERE x."projectId"=p.id) AS canvass_forms,
          (SELECT count(*)::int FROM public."SupplierQuotation" sq JOIN public."CanvassForm" cf ON cf.id=sq."canvassFormId" WHERE cf."projectId"=p.id) AS quotations,
          (SELECT count(*)::int FROM public."PurchaseOrder" po JOIN public."MaterialRequest" mr ON mr.id=po."mrId" WHERE mr."projectId"=p.id) AS purchase_orders,
          (SELECT count(*)::int FROM public."PurchaseOrderItem" poi JOIN public."PurchaseOrder" po ON po.id=poi."poId" JOIN public."MaterialRequest" mr ON mr.id=po."mrId" WHERE mr."projectId"=p.id) AS purchase_order_items,
          (SELECT count(*)::int FROM public."Delivery" d JOIN public."PurchaseOrder" po ON po.id=d."poId" JOIN public."MaterialRequest" mr ON mr.id=po."mrId" WHERE mr."projectId"=p.id AND d.status IN ('APPROVED','RECEIVED','COMPLETED')) AS approved_deliveries,
          (SELECT count(*)::int FROM public."MaterialIssuance" x WHERE x."projectId"=p.id AND x.status IN ('APPROVED','RELEASED','ISSUED','COMPLETED')) AS approved_issuances,
          (SELECT count(*)::int FROM public."MaterialReturn" x WHERE x."projectId"=p.id AND x.status IN ('APPROVED','RECEIVED','COMPLETED')) AS approved_returns,
          (SELECT count(*)::int FROM public."SubcontractPackage" x WHERE x."projectId"=p.id) AS subcontract_packages,
          (SELECT count(*)::int FROM public."SubcontractPackage" x WHERE x."projectId"=p.id AND x.status='APPROVED') AS approved_subcontract_packages,
          (SELECT count(*)::int FROM public."SubcontractorBOQItem" sbi JOIN public."AwardedBOQItem" abi ON abi.id=sbi."awardedBoqItemId" WHERE abi."projectId"=p.id) AS subcontract_boq_items,
          (SELECT count(*)::int FROM public."SubcontractAccomplishment" sa JOIN public."SubcontractPackage" sp ON sp.id=sa."packageId" WHERE sp."projectId"=p.id AND sa.status='APPROVED') AS approved_subcontract_accomplishments,
          (SELECT count(*)::int FROM public."SubcontractBilling" sb WHERE sb."projectId"=p.id) AS subcontract_billings,
          (SELECT COALESCE(SUM(sb."currentGross"),0)::float8 FROM public."SubcontractBilling" sb WHERE sb."projectId"=p.id) AS subcontract_billed_gross,
          (SELECT COALESCE(SUM(sb."retentionDeduction"),0)::float8 FROM public."SubcontractBilling" sb WHERE sb."projectId"=p.id) AS subcontract_retention_total,
          (SELECT COALESCE(SUM(sb."remainingBalance"),0)::float8 FROM public."SubcontractBilling" sb WHERE sb."projectId"=p.id) AS subcontract_ap_remaining,
          (SELECT count(*)::int FROM public."PaymentRecord" pr JOIN public."SubcontractBilling" sb ON sb.id=pr."billingId" WHERE sb."projectId"=p.id) AS subcontract_payments,
          (SELECT COALESCE(SUM(pr."amountPaid"),0)::float8 FROM public."PaymentRecord" pr JOIN public."SubcontractBilling" sb ON sb.id=pr."billingId" WHERE sb."projectId"=p.id) AS subcontract_paid_total,
          (SELECT count(*)::int FROM public."Expense" e WHERE e."projectId"=p.id AND e.category='SUBCONTRACT_PAYMENT') AS subcontract_expense_postings,
          (SELECT count(*)::int FROM public."ProjectCostLedger" pcl WHERE pcl."projectId"=p.id AND pcl."costCategory"='SUBCONTRACT') AS subcontract_ledger_postings,
          (SELECT count(*)::int FROM public."DailyTimeRecord" dtr JOIN public."PayrollPeriod" pp ON pp.id=dtr."payrollPeriodId" WHERE pp."projectId"=p.id) AS dtr_rows,
          (SELECT count(*)::int FROM public."PayrollPeriod" pp WHERE pp."projectId"=p.id AND pp.status='APPROVED') AS approved_payroll_periods,
          (SELECT count(*)::int FROM public."Payroll" py JOIN public."PayrollPeriod" pp ON pp.id=py."payrollPeriodId" WHERE pp."projectId"=p.id) AS payroll_worker_rows,
          (SELECT COALESCE(SUM(py."grossPay"),0)::float8 FROM public."Payroll" py JOIN public."PayrollPeriod" pp ON pp.id=py."payrollPeriodId" WHERE pp."projectId"=p.id) AS payroll_gross_total,
          (SELECT count(*)::int FROM public."EquipmentDeployment" ed WHERE ed."projectId"=p.id AND ed.status='DISPATCHED') AS dispatched_equipment,
          (SELECT count(*)::int FROM public."EquipmentUtilization" eu WHERE eu."projectId"=p.id) AS equipment_utilizations,
          (SELECT count(*)::int FROM public."EquipmentMaintenance" em JOIN public."EquipmentDeployment" ed ON ed."equipmentId"=em."equipmentId" WHERE ed."projectId"=p.id AND em.status='COMPLETED') AS completed_equipment_maint,
          (SELECT count(*)::int FROM public."EquipmentMaintenance" em JOIN public."EquipmentDeployment" ed ON ed."equipmentId"=em."equipmentId" WHERE ed."projectId"=p.id) AS total_equipment_maint,
          (SELECT count(*)::int FROM public."ProjectCostLedger" pcl WHERE pcl."projectId"=p.id AND pcl."costCategory" IN ('EQUIPMENT','EQUIPMENT_MAINTENANCE')) AS equipment_ledger_postings,
          (SELECT count(*)::int FROM public."ProjectSchedule" ps WHERE ps."projectId"=p.id AND ps.status='BASELINE') AS baseline_schedules,
          (SELECT count(*)::int FROM public."ScheduleActivity" sa JOIN public."ProjectSchedule" ps ON ps.id=sa."scheduleId" WHERE ps."projectId"=p.id) AS schedule_activities,
          (SELECT count(*)::int FROM public."Accomplishment" a WHERE a."projectId"=p.id AND a.status IN ('APPROVED','BILLED')) AS approved_accomplishments,
          (SELECT COALESCE(SUM(a."approvedAmount"),0)::float8 FROM public."Accomplishment" a WHERE a."projectId"=p.id AND a.status IN ('APPROVED','BILLED')) AS total_accomplished,
          (SELECT count(*)::int FROM public."VariationOrder" vo WHERE vo."projectId"=p.id AND vo."currentStatus"='APPROVED') AS approved_vos,
          (SELECT COALESCE(SUM(vo."netVariationAmount"),0)::float8 FROM public."VariationOrder" vo WHERE vo."projectId"=p.id AND vo."currentStatus"='APPROVED') AS approved_vo_net,
          (SELECT count(*)::int FROM public."PettyCashAccount" pca WHERE pca."projectId"=p.id) AS petty_cash_accounts,
          (SELECT count(*)::int FROM public."PettyCashExpense" pce JOIN public."PettyCashAccount" pca ON pca.id=pce."accountId" WHERE pca."projectId"=p.id) AS petty_cash_expenses,
          (SELECT count(*)::int FROM public."PettyCashReplenishment" pcr JOIN public."PettyCashAccount" pca ON pca.id=pcr."accountId" WHERE pca."projectId"=p.id AND pcr.status='CLOSED') AS closed_petty_cash_replenishments,
          (SELECT count(*)::int FROM public."AccountsPayable" ap JOIN public."PurchaseOrder" po ON po.id=ap."poId" JOIN public."MaterialRequest" mr ON mr.id=po."mrId" WHERE mr."projectId"=p.id) AS supplier_aps,
          (SELECT count(*)::int FROM public."AccountsPayable" ap JOIN public."PurchaseOrder" po ON po.id=ap."poId" JOIN public."MaterialRequest" mr ON mr.id=po."mrId" WHERE mr."projectId"=p.id AND ap.status <> 'PAID') AS unpaid_supplier_aps,
          (SELECT count(*)::int FROM public."Billing" b WHERE b."projectId"=p.id) AS client_billings,
          (SELECT COALESCE(SUM(bd."grossBilling"),0)::float8 FROM public."Billing" b JOIN public."BillingDeduction" bd ON bd."billingId"=b.id WHERE b."projectId"=p.id) AS client_billed_gross,
          (SELECT COALESCE(SUM(bd."netAmountDue"),0)::float8 FROM public."Billing" b JOIN public."BillingDeduction" bd ON bd."billingId"=b.id WHERE b."projectId"=p.id) AS client_net_receivable,
          (SELECT count(*)::int FROM public."Payment" py JOIN public."Billing" b ON b.id=py."billingId" WHERE b."projectId"=p.id) AS client_collections,
          (SELECT COALESCE(SUM(py."amountPaid"),0)::float8 FROM public."Payment" py JOIN public."Billing" b ON b.id=py."billingId" WHERE b."projectId"=p.id) AS client_collected_total,
          (SELECT count(*)::int FROM public."Expense" e WHERE e."projectId"=p.id) AS expense_rows,
          (SELECT count(*)::int FROM public."ProjectCostLedger" pcl WHERE pcl."projectId"=p.id) AS cost_ledger_rows
        FROM public."Project" p ORDER BY p.id
      ) t), '[]'::json),
      'global', json_build_object(
        'subcontractors', (SELECT count(*)::int FROM public."Subcontractor"),
        'suppliers', (SELECT count(*)::int FROM public."Supplier"),
        'workers', (SELECT count(*)::int FROM public."Worker"),
        'equipment', (SELECT count(*)::int FROM public."Equipment"),
        'securityEvents', (SELECT count(*)::int FROM public."SecurityEvent"),
        'auditLogs', (SELECT count(*)::int FROM public."AuditLog"),
        'jobOrders', (SELECT count(*)::int FROM public."JobOrder"),
        'subcontractorVos', (SELECT count(*)::int FROM public."SubcontractorVariationOrder"),
        'paymentBatches', (SELECT count(*)::int FROM public."PaymentBatch")
      )
    );
  `;
  const raw = execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', dbName],
    { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  ).trim();
  return JSON.parse(raw);
}

/**
 * Pure deterministic evaluator — evaluates any snapshot (live PG, local PG, or synthetic Q31-Q45 test fixture).
 * NEVER skips empty datasets in training modes; NEVER requires fictional training data in production-health mode.
 */
export function evaluateBusinessScenarioCompleteness(snapshot, {
  mode = 'training-active', // 'training-active' | 'training-closeout' | 'production-health'
  declaredGlobalComplete = false,
  reusedTechnicalOnlyForTrainingModules = [],
  skippedMandatoryTests = [],
} = {}) {
  const rows = [];
  const defects = [];

  if (!snapshot || !Array.isArray(snapshot.byProject)) {
    return {
      evaluatedAt: new Date().toISOString(),
      mode,
      verdict: 'FAIL',
      overallClassification: CLASSIFICATIONS.NOT_VERIFIED,
      defects: [{ code: 'SNAPSHOT_UNAVAILABLE', scenarios: ['Q31', 'Q44'], detail: 'Indeterminate runtime snapshot' }],
      requirements: [],
    };
  }

  // Production health mode: NEVER demand synthetic TRN-A / TRN-B rows; verify structural invariants only!
  if (mode === 'production-health') {
    for (const p of snapshot.byProject) {
      const hasSyntheticLeak = /Northpoint Training Commercial Building|Rivergate Training Drainage/i.test(p.name || '');
      if (hasSyntheticLeak) {
        defects.push({
          code: 'PROD_SYNTHETIC_TRAINING_CONTAMINATION',
          severity: 'CRITICAL',
          projectId: p.projectId,
          detail: `Synthetic training project "${p.name}" detected in Production health check`,
        });
      }
    }
    return {
      evaluatedAt: new Date().toISOString(),
      mode,
      verdict: defects.length === 0 ? 'PASS' : 'FAIL',
      overallClassification: defects.length === 0 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_INCORRECT_ACCEPTANCE,
      totalRequirements: 1,
      passedRequirements: defects.length === 0 ? 1 : 0,
      failedRequirements: defects.length,
      defects,
      requirements: [],
    };
  }

  // Q44: Skipped mandatory test is NEVER accepted
  for (const skipped of skippedMandatoryTests) {
    defects.push({
      code: 'MANDATORY_TEST_SILENTLY_SKIPPED',
      scenarios: ['Q44'],
      severity: 'CRITICAL',
      detail: `Mandatory test "${skipped}" was skipped against an empty or missing dataset (NOT ACCEPTED)`,
    });
  }

  // Q42: Reused technical evidence cannot substitute for an unexecuted mandatory training scenario
  for (const mod of reusedTechnicalOnlyForTrainingModules) {
    defects.push({
      code: 'REUSED_TECHNICAL_EVIDENCE_SUBSTITUTED_FOR_TRAINING',
      scenarios: ['Q42'],
      severity: 'CRITICAL',
      detail: `Module "${mod}" relied solely on reused historical technical evidence without executing mandatory dual-project training transactions`,
    });
  }

  // Dual-project presence check (Q31, Q41)
  const trnA = snapshot.byProject.find((p) => p.projectId === TRN_A_ID);
  const trnB = snapshot.byProject.find((p) => p.projectId === TRN_B_ID);
  if (!trnA || !trnB) {
    defects.push({
      code: 'MISSING_MANDATORY_TRAINING_PROJECTS',
      scenarios: ['Q31', 'Q41'],
      severity: 'CRITICAL',
      detail: `Both approved training projects required: TRN-A=${Boolean(trnA)}, TRN-B=${Boolean(trnB)}`,
    });
  }

  const expectedByProject = [
    {
      code: 'TRN-A',
      projectId: TRN_A_ID,
      p: trnA,
      origContract: 11200000,
      approvedVo: 560000,
      revisedContract: 11760000,
      minDocs: 47,
      minBoq: 8,
      minSubconDocs: 2,
      subconType: 'LUMP_SUM',
      subconGross: 80000,
      subconRet: 4000,
      subconPaidActive: 50000,
      subconRemActive: 26000,
      payrollGross: 8000,
      equipMaintCost: 3000,
      claim1Gross: 2520000,
    },
    {
      code: 'TRN-B',
      projectId: TRN_B_ID,
      p: trnB,
      origContract: 16800000,
      approvedVo: 280000,
      revisedContract: 17080000,
      minDocs: 46,
      minBoq: 6,
      minSubconDocs: 2,
      subconType: 'UNIT_RATE',
      subconGross: 150000,
      subconRet: 15000,
      subconPaidActive: 100000,
      subconRemActive: 35000,
      payrollGross: 11200,
      equipMaintCost: 5000,
      claim1Gross: 3920000,
    },
  ];

  function addReq({
    reqId,
    masterPlanRef,
    category,
    moduleName,
    projectCode,
    mandatory = true,
    scenario,
    expectedMinRecords,
    expectedValue,
    actualRecords,
    actualValue,
    classification,
    defectCode = null,
    scenarios = [],
    variance = 0,
    exceptionNote = null,
  }) {
    const passed = isPassingClassification(classification);
    rows.push({
      reqId,
      masterPlanRef,
      category,
      moduleName,
      projectCode,
      applicability: mandatory ? 'MANDATORY' : 'DOCUMENTED_NOT_APPLICABLE',
      scenario,
      expectedMinRecords,
      expectedValue,
      actualRecords,
      actualValue,
      variance,
      exceptionNote,
      classification,
      passed,
    });
    if (!passed) {
      defects.push({
        code: defectCode || classification,
        reqId,
        category,
        moduleName,
        projectCode,
        scenarios,
        severity: 'CRITICAL',
        expected: expectedValue ?? `>= ${expectedMinRecords}`,
        actual: actualValue ?? actualRecords,
        variance,
        detail: `[${projectCode}] ${reqId} (${moduleName}): ${scenario} -> ${classification} (actual=${actualRecords}, value=${actualValue})`,
      });
    }
  }

  for (const spec of expectedByProject) {
    const p = spec.p;
    if (!p) continue;

    // A. Project Management
    const expectedStatus = mode === 'training-closeout' ? 'COMPLETED' : 'ACTIVE';
    addReq({
      reqId: `BSC-A-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 4-6 / M03',
      category: 'A_PROJECT_MANAGEMENT',
      moduleName: 'Project Management',
      projectCode: spec.code,
      scenario: `Project ${spec.code} exists in ${expectedStatus} status with active assignments & original contract PHP ${spec.origContract.toLocaleString()}`,
      expectedMinRecords: 1,
      expectedValue: `${expectedStatus} / PHP ${spec.origContract}`,
      actualRecords: p.active_assignments,
      actualValue: `${p.status} / PHP ${p.contractAmount}`,
      classification:
        p.status === expectedStatus && p.active_assignments >= 8 && Math.abs(Number(p.contractAmount) - spec.origContract) < 0.01
          ? CLASSIFICATIONS.PASS_COMPLETE
          : CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION,
      defectCode: 'PROJECT_STATUS_OR_CONTRACT_MISMATCH',
      scenarios: ['Q01', 'Q06'],
    });

    // B. Universal BOQ
    addReq({
      reqId: `BSC-B-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 5-6 / M03',
      category: 'B_UNIVERSAL_BOQ',
      moduleName: 'Universal BOQ',
      projectCode: spec.code,
      scenario: `Approved BOQ snapshot & >=${spec.minBoq} AwardedBOQ items totaling PHP ${spec.origContract.toLocaleString()}`,
      expectedMinRecords: spec.minBoq,
      expectedValue: spec.origContract,
      actualRecords: p.awarded_boq_items,
      actualValue: p.awarded_boq_total,
      variance: Math.round((Number(p.awarded_boq_total) - spec.origContract) * 100) / 100,
      classification:
        p.approved_snapshots >= 1 && p.awarded_boq_items >= spec.minBoq && Math.abs(Number(p.awarded_boq_total) - spec.origContract) < 0.01
          ? CLASSIFICATIONS.PASS_COMPLETE
          : p.awarded_boq_items === 0
            ? CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA
            : CLASSIFICATIONS.FAIL_FINANCIAL_VARIANCE,
      defectCode: 'BOQ_COMPLETENESS_OR_TOTAL_FAILURE',
      scenarios: ['Q02', 'Q03', 'Q31'],
    });

    // C. Document Management (Q35)
    addReq({
      reqId: `BSC-C-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 12-13 / M15',
      category: 'C_DOCUMENT_MANAGEMENT',
      moduleName: 'Document Management',
      projectCode: spec.code,
      scenario: `>=${spec.minDocs} operational source docs uploaded with 0 broken vault URIs/hashes`,
      expectedMinRecords: spec.minDocs,
      expectedValue: `>=${spec.minDocs} valid, 0 broken`,
      actualRecords: p.operational_docs,
      actualValue: `${p.operational_docs} valid, ${p.broken_docs} broken`,
      classification:
        p.operational_docs >= spec.minDocs && p.broken_docs === 0
          ? CLASSIFICATIONS.PASS_COMPLETE
          : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_OR_BROKEN_REQUIRED_TRAINING_DOCUMENT',
      scenarios: ['Q26', 'Q35'],
    });

    // D. Procurement Foundation
    addReq({
      reqId: `BSC-D-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 7-11 / M04',
      category: 'D_PROCUREMENT_FOUNDATION',
      moduleName: 'Procurement Foundation',
      projectCode: spec.code,
      scenario: 'Approved PRR & Consolidated BOQ procurement baseline populated',
      expectedMinRecords: 1,
      expectedValue: '>=1 approved PRR',
      actualRecords: p.approved_prrs,
      actualValue: `${p.approved_prrs} PRRs / ${p.consolidated_boq_items} Consolidated items`,
      classification: p.approved_prrs >= 1 && p.consolidated_boq_items >= spec.minBoq ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_PROCUREMENT_FOUNDATION',
      scenarios: ['Q05', 'Q31'],
    });

    // E. Material Requests
    addReq({
      reqId: `BSC-E-${spec.code}`,
      masterPlanRef: 'V1.1 p. 11 / M04',
      category: 'E_MATERIAL_REQUESTS',
      moduleName: 'Material Requests',
      projectCode: spec.code,
      scenario: 'Material Requests with mandatory line items populated',
      expectedMinRecords: 1,
      expectedValue: '>=1 MR & >=1 MR item',
      actualRecords: p.material_requests,
      actualValue: `${p.material_requests} MRs / ${p.material_request_items} items`,
      classification: p.material_requests >= 1 && p.material_request_items >= 1 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_MATERIAL_REQUESTS',
      scenarios: ['Q07', 'Q31'],
    });

    // F. Canvassing
    addReq({
      reqId: `BSC-F-${spec.code}`,
      masterPlanRef: 'V1.1 p. 12 / M04',
      category: 'F_CANVASSING',
      moduleName: 'Canvassing',
      projectCode: spec.code,
      scenario: 'CanvassForm with 3 competitive supplier quotations',
      expectedMinRecords: 3,
      expectedValue: '>=1 CanvassForm & >=3 quotations',
      actualRecords: p.quotations,
      actualValue: `${p.canvass_forms} Canvass / ${p.quotations} quotes`,
      classification: p.canvass_forms >= 1 && p.quotations >= 3 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_CANVASSING_QUOTATIONS',
      scenarios: ['Q08', 'Q31'],
    });

    // G. Purchase Orders
    addReq({
      reqId: `BSC-G-${spec.code}`,
      masterPlanRef: 'V1.1 p. 15 / M04',
      category: 'G_PURCHASE_ORDERS',
      moduleName: 'Purchase Orders',
      projectCode: spec.code,
      scenario: 'Approved Purchase Order with mandatory PO line items',
      expectedMinRecords: 1,
      expectedValue: '>=1 PO & >=1 PO item',
      actualRecords: p.purchase_orders,
      actualValue: `${p.purchase_orders} POs / ${p.purchase_order_items} items`,
      classification: p.purchase_orders >= 1 && p.purchase_order_items >= 1 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_PURCHASE_ORDERS',
      scenarios: ['Q09', 'Q10', 'Q31'],
    });

    // H. Materials Delivery
    addReq({
      reqId: `BSC-H-${spec.code}`,
      masterPlanRef: 'V1.1 p. 15 / M05',
      category: 'H_MATERIALS_DELIVERY',
      moduleName: 'Materials Delivery',
      projectCode: spec.code,
      scenario: 'Approved Delivery Receipt(s) with Proof of Delivery',
      expectedMinRecords: 1,
      expectedValue: '>=1 approved delivery',
      actualRecords: p.approved_deliveries,
      actualValue: `${p.approved_deliveries} approved deliveries`,
      classification: p.approved_deliveries >= 1 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_DELIVERIES',
      scenarios: ['Q11', 'Q31'],
    });

    // I. Inventory (Issuance & Return)
    addReq({
      reqId: `BSC-I-${spec.code}`,
      masterPlanRef: 'V1.1 p. 15 / M05-M06',
      category: 'I_INVENTORY',
      moduleName: 'Inventory & Material Issuance',
      projectCode: spec.code,
      scenario: 'Material Issuance & Material Return processed with stock conservation',
      expectedMinRecords: 1,
      expectedValue: '>=1 issuance & >=1 return',
      actualRecords: p.approved_issuances + p.approved_returns,
      actualValue: `${p.approved_issuances} issuances, ${p.approved_returns} returns`,
      classification: p.approved_issuances >= 1 && p.approved_returns >= 1 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_INVENTORY_MOVEMENTS',
      scenarios: ['Q13', 'Q31'],
    });

    // J. Subcontracting (Q31, Q32, Q33, Q39, Q41, Q43 — ZERO FALSE PASS!)
    const hasSubProfile = Number(snapshot.global?.subcontractors || 0) >= 2;
    const hasSubDoc = p.subcontract_docs >= spec.minSubconDocs;
    let subClass = CLASSIFICATIONS.PASS_COMPLETE;
    let subDefect = null;
    const subScenarios = ['Q31', 'Q32', 'Q33', 'Q39', 'Q41', 'Q43'];
    if (p.subcontract_packages === 0) {
      subClass = hasSubDoc ? CLASSIFICATIONS.FAIL_INCORRECT_ACCEPTANCE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA;
      subDefect = hasSubProfile
        ? 'SUBCONTRACTOR_PROFILE_WITHOUT_PACKAGE_AND_DOC_WITHOUT_TX'
        : 'SUBCONTRACT_ZERO_RECORDS';
    } else if (p.subcontract_boq_items === 0) {
      subClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      subDefect = 'SUBCONTRACT_MISSING_BOQ_ITEMS_OR_MILESTONES';
    } else if (p.approved_subcontract_packages === 0 || p.approved_subcontract_accomplishments === 0 || p.subcontract_billings === 0) {
      subClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      subDefect = 'SUBCONTRACT_INCOMPLETE_WORKFLOW_CHAIN';
    } else if (p.subcontract_payments === 0 || p.subcontract_expense_postings === 0 || p.subcontract_ledger_postings === 0) {
      subClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      subDefect = 'SUBCONTRACT_MISSING_DOWNSTREAM_FINANCIAL_POSTING';
    } else if (
      Math.abs(Number(p.subcontract_billed_gross) - spec.subconGross) > 0.01 ||
      Math.abs(Number(p.subcontract_retention_total) - spec.subconRet) > 0.01
    ) {
      subClass = CLASSIFICATIONS.FAIL_FINANCIAL_VARIANCE;
      subDefect = 'SUBCONTRACT_BILLING_OR_RETENTION_VARIANCE';
    } else if (mode === 'training-active') {
      subClass =
        Math.abs(Number(p.subcontract_ap_remaining) - spec.subconRemActive) <= 0.01
          ? CLASSIFICATIONS.PASS_VALID_OPEN_STATE
          : CLASSIFICATIONS.PASS_COMPLETE;
    } else if (mode === 'training-closeout' && Number(p.subcontract_ap_remaining) > 0.01) {
      subClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      subDefect = 'CLOSEOUT_UNPAID_SUBCONTRACT_OBLIGATION';
    }
    addReq({
      reqId: `BSC-J-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 1, 15 / M08',
      category: 'J_SUBCONTRACTING',
      moduleName: 'Subcontracting',
      projectCode: spec.code,
      scenario: `${spec.subconType} subcontract package, BOQ items, certified accomplishment (PHP ${spec.subconGross.toLocaleString()}), retention (PHP ${spec.subconRet.toLocaleString()}), billing, payment & ledger posting`,
      expectedMinRecords: 1,
      expectedValue: `pkg>=1, boq>=1, acc>=1, bill=PHP ${spec.subconGross}, ret=PHP ${spec.subconRet}, pay>=1, ledger>=1`,
      actualRecords: p.subcontract_packages,
      actualValue: `pkg=${p.subcontract_packages}(app=${p.approved_subcontract_packages}), boq=${p.subcontract_boq_items}, acc=${p.approved_subcontract_accomplishments}, bill=PHP ${p.subcontract_billed_gross}, ret=PHP ${p.subcontract_retention_total}, paid=PHP ${p.subcontract_paid_total}, rem=PHP ${p.subcontract_ap_remaining}, exp=${p.subcontract_expense_postings}, pcl=${p.subcontract_ledger_postings}`,
      variance: Math.round((Number(p.subcontract_billed_gross) - spec.subconGross) * 100) / 100,
      classification: subClass,
      defectCode: subDefect,
      scenarios: subScenarios,
    });

    // K. Workers & Payroll
    addReq({
      reqId: `BSC-K-${spec.code}`,
      masterPlanRef: 'V1.1 p. 15 / M11',
      category: 'K_WORKERS_AND_PAYROLL',
      moduleName: 'Workers & Payroll',
      projectCode: spec.code,
      scenario: `Approved PayrollPeriod with DTRs & worker rows totaling gross PHP ${spec.payrollGross.toLocaleString()} (external bank rail FN-022 preserved)`,
      expectedMinRecords: 2,
      expectedValue: `PHP ${spec.payrollGross}`,
      actualRecords: p.payroll_worker_rows,
      actualValue: `periods=${p.approved_payroll_periods}, dtrs=${p.dtr_rows}, gross=PHP ${p.payroll_gross_total}`,
      variance: Math.round((Number(p.payroll_gross_total) - spec.payrollGross) * 100) / 100,
      classification:
        p.approved_payroll_periods >= 1 && p.dtr_rows >= 4 && p.payroll_worker_rows >= 2 && Math.abs(Number(p.payroll_gross_total) - spec.payrollGross) < 0.01
          ? CLASSIFICATIONS.PASS_VALID_OPEN_STATE
          : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'PAYROLL_COMPLETENESS_FAILURE',
      scenarios: ['Q22', 'Q31'],
      exceptionNote: 'FN-022 external employer bank transfer disbursement intentionally held.',
    });

    // L. Equipment & Fleet (checks Deployment, Utilization, COMPLETED Maintenance & Cost Ledger!)
    let eqClass = CLASSIFICATIONS.PASS_COMPLETE;
    let eqDefect = null;
    if (p.dispatched_equipment === 0 || p.equipment_utilizations === 0 || p.total_equipment_maint === 0) {
      eqClass = CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA;
      eqDefect = 'EQUIPMENT_MISSING_TRANSACTIONS';
    } else if (p.completed_equipment_maint === 0) {
      eqClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      eqDefect = 'EQUIPMENT_MAINTENANCE_STUCK_IN_PROGRESS';
    } else if (p.equipment_ledger_postings < 2) {
      eqClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      eqDefect = 'EQUIPMENT_MISSING_DOWNSTREAM_LEDGER_POSTING';
    }
    addReq({
      reqId: `BSC-L-${spec.code}`,
      masterPlanRef: 'V1.1 p. 15 / M12',
      category: 'L_EQUIPMENT',
      moduleName: 'Equipment & Fleet',
      projectCode: spec.code,
      scenario: 'Equipment dispatched, utilization logged, maintenance COMPLETED, and both utilization + maintenance posted to ProjectCostLedger',
      expectedMinRecords: 2,
      expectedValue: 'deploy>=1, util>=1, maintCompleted>=1, costLedger>=2',
      actualRecords: p.equipment_ledger_postings,
      actualValue: `deploy=${p.dispatched_equipment}, util=${p.equipment_utilizations}, maintCompleted=${p.completed_equipment_maint}/${p.total_equipment_maint}, costLedger=${p.equipment_ledger_postings}`,
      classification: eqClass,
      defectCode: eqDefect,
      scenarios: ['Q31', 'Q39'],
    });

    // M. Project Scheduling
    addReq({
      reqId: `BSC-M-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 5-6, 14 / M10',
      category: 'M_SCHEDULING',
      moduleName: 'Project Scheduling',
      projectCode: spec.code,
      scenario: 'Official Baseline Schedule (BL-001) with WBS activities populated',
      expectedMinRecords: 6,
      expectedValue: '>=1 BASELINE schedule & >=6 activities',
      actualRecords: p.schedule_activities,
      actualValue: `baselines=${p.baseline_schedules}, activities=${p.schedule_activities}`,
      classification: p.baseline_schedules >= 1 && p.schedule_activities >= 6 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
      defectCode: 'MISSING_BASELINE_SCHEDULE',
      scenarios: ['Q23', 'Q31'],
    });

    // N. Accomplishment (Q34)
    const expectedAccMin = mode === 'training-closeout' ? spec.revisedContract : spec.claim1Gross;
    const hasAccEvidence = p.operational_docs >= spec.minDocs;
    let accClass = CLASSIFICATIONS.PASS_COMPLETE;
    let accDefect = null;
    if (p.approved_accomplishments === 0) {
      accClass = CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA;
      accDefect = 'MISSING_APPROVED_ACCOMPLISHMENTS';
    } else if (!hasAccEvidence) {
      accClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
      accDefect = 'ACCOMPLISHMENT_MISSING_SUPPORTING_EVIDENCE';
    } else if (Math.abs(Number(p.total_accomplished) - expectedAccMin) > 0.01 && Number(p.total_accomplished) < expectedAccMin - 0.01) {
      accClass = CLASSIFICATIONS.FAIL_FINANCIAL_VARIANCE;
      accDefect = 'ACCOMPLISHMENT_OMITS_APPROVED_VARIATION_SCOPE';
    }
    addReq({
      reqId: `BSC-N-${spec.code}`,
      masterPlanRef: 'V1.1 p. 16 / M09',
      category: 'N_ACCOMPLISHMENT',
      moduleName: 'Project Accomplishment',
      projectCode: spec.code,
      scenario: mode === 'training-closeout'
        ? `100% revised contract accomplished incl. approved VO (PHP ${spec.revisedContract.toLocaleString()})`
        : `Claim 1 certified accomplishment >= PHP ${spec.claim1Gross.toLocaleString()} with supporting measurement evidence`,
      expectedMinRecords: 1,
      expectedValue: expectedAccMin,
      actualRecords: p.approved_accomplishments,
      actualValue: p.total_accomplished,
      variance: Math.round((Number(p.total_accomplished) - expectedAccMin) * 100) / 100,
      classification: accClass,
      defectCode: accDefect,
      scenarios: ['Q23', 'Q34', 'Q37'],
    });

    // O. Variation Orders
    addReq({
      reqId: `BSC-O-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 5-6 / M13',
      category: 'O_VARIATION_ORDERS',
      moduleName: 'Variation Orders',
      projectCode: spec.code,
      scenario: `Approved VO net PHP ${spec.approvedVo.toLocaleString()} yielding revised contract PHP ${spec.revisedContract.toLocaleString()}`,
      expectedMinRecords: 1,
      expectedValue: spec.approvedVo,
      actualRecords: p.approved_vos,
      actualValue: p.approved_vo_net,
      variance: Math.round((Number(p.approved_vo_net) - spec.approvedVo) * 100) / 100,
      classification:
        p.approved_vos >= 1 && Math.abs(Number(p.approved_vo_net) - spec.approvedVo) < 0.01 && Math.abs(Number(p.revised_boq_total) - spec.revisedContract) < 0.01
          ? CLASSIFICATIONS.PASS_COMPLETE
          : CLASSIFICATIONS.FAIL_FINANCIAL_VARIANCE,
      defectCode: 'VARIATION_ORDER_INCOMPLETE_OR_VARIANCE',
      scenarios: ['Q25', 'Q37'],
    });

    // P. Finance, Petty Cash, Payables, Progress Billing & Collections
    const openAr = Math.round((Number(p.client_net_receivable) - Number(p.client_collected_total)) * 100) / 100;
    const finOkActive =
      p.petty_cash_accounts >= 1 &&
      p.petty_cash_expenses >= 1 &&
      p.closed_petty_cash_replenishments >= 1 &&
      p.supplier_aps >= 1 &&
      p.client_billings >= 1 &&
      p.client_collections >= 1;
    let finClass = finOkActive ? (openAr > 0.01 && mode === 'training-active' ? CLASSIFICATIONS.PASS_VALID_OPEN_STATE : CLASSIFICATIONS.PASS_COMPLETE) : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA;
    let finDefect = finOkActive ? null : 'FINANCE_MISSING_REQUIRED_TRANSACTIONS';
    if (mode === 'training-closeout') {
      if (Math.abs(Number(p.client_billed_gross) - spec.revisedContract) > 0.01) {
        finClass = CLASSIFICATIONS.FAIL_FINANCIAL_VARIANCE;
        finDefect = 'CLOSEOUT_OMITTED_APPROVED_VARIATION_FROM_FINAL_BILLING';
      } else if (openAr > 0.01 || p.unpaid_supplier_aps > 0 || Number(p.subcontract_ap_remaining) > 0.01) {
        finClass = CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION;
        finDefect = 'CLOSEOUT_UNRESOLVED_OBLIGATIONS';
      }
    }
    addReq({
      reqId: `BSC-P-${spec.code}`,
      masterPlanRef: 'V1.1 pp. 15-16 / M07',
      category: 'P_FINANCE_AND_COLLECTIONS',
      moduleName: 'Finance & Collections',
      projectCode: spec.code,
      scenario: mode === 'training-closeout'
        ? `Full VO-inclusive final billing (PHP ${spec.revisedContract.toLocaleString()}), zero open AR, zero unpaid supplier/subcontract AP, Petty Cash replenished`
        : 'Petty cash liquidated & replenished, Supplier AP settled, Claim 1 billed with partial collection (open AR preserved for walkthrough)',
      expectedMinRecords: 1,
      expectedValue: mode === 'training-closeout' ? `billed=${spec.revisedContract}, openAR=0, unpaidAP=0` : `billed>=${spec.claim1Gross}, collections>=1`,
      actualRecords: p.client_billings + p.supplier_aps + p.petty_cash_expenses,
      actualValue: `billed=${p.client_billed_gross}, collected=${p.client_collected_total}, openAR=${openAr}, unpaidSupAP=${p.unpaid_supplier_aps}, unpaidSubAP=${p.subcontract_ap_remaining}`,
      variance: mode === 'training-closeout' ? Math.round((Number(p.client_billed_gross) - spec.revisedContract) * 100) / 100 : 0,
      classification: finClass,
      defectCode: finDefect,
      scenarios: ['Q18', 'Q19', 'Q20', 'Q36', 'Q37', 'Q38'],
    });

    // Q. Management Reports & Underlying Cost Ledger Traceability
    addReq({
      reqId: `BSC-Q-${spec.code}`,
      masterPlanRef: 'V1.1 p. 19 / M14',
      category: 'Q_MANAGEMENT_REPORTS',
      moduleName: 'Management Reports & Cost Traceability',
      projectCode: spec.code,
      scenario: 'Underlying Expense & ProjectCostLedger records trace materials, equipment & subcontracting costs',
      expectedMinRecords: 4,
      expectedValue: 'expenses>=4 & costLedger>=4',
      actualRecords: p.expense_rows + p.cost_ledger_rows,
      actualValue: `expenses=${p.expense_rows}, costLedger=${p.cost_ledger_rows}`,
      classification: p.expense_rows >= 4 && p.cost_ledger_rows >= 4 ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION,
      defectCode: 'REPORT_UNDERLYING_COST_TRACEABILITY_INCOMPLETE',
      scenarios: ['Q39', 'Q40'],
    });

    // S. Project Closeout (applies strictly to training-closeout mode; documented active-walkthrough retention in training-active mode)
    if (mode === 'training-closeout') {
      const closeoutComplete =
        p.status === 'COMPLETED' &&
        Math.abs(Number(p.total_accomplished) - spec.revisedContract) < 0.01 &&
        Math.abs(Number(p.client_billed_gross) - spec.revisedContract) < 0.01 &&
        openAr <= 0.01 &&
        p.unpaid_supplier_aps === 0 &&
        Number(p.subcontract_ap_remaining) <= 0.01 &&
        p.turnover_docs >= 1;
      addReq({
        reqId: `BSC-S-${spec.code}`,
        masterPlanRef: 'V1.1 pp. 13, 16 / Closeout',
        category: 'S_PROJECT_CLOSEOUT',
        moduleName: 'Project Closeout',
        projectCode: spec.code,
        scenario: `Project COMPLETED with 100% VO-inclusive billing (PHP ${spec.revisedContract.toLocaleString()}), zero open AR/AP/subcontract AP, and turnover docs`,
        expectedMinRecords: 1,
        expectedValue: `COMPLETED, billed=${spec.revisedContract}, openAR=0, unpaidAP=0, turnoverDocs>=1`,
        actualRecords: p.turnover_docs,
        actualValue: `status=${p.status}, billed=${p.client_billed_gross}, openAR=${openAr}, unpaidSup=${p.unpaid_supplier_aps}, unpaidSub=${p.subcontract_ap_remaining}, turnoverDocs=${p.turnover_docs}`,
        classification: closeoutComplete ? CLASSIFICATIONS.PASS_COMPLETE : CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION,
        defectCode: 'PROJECT_MARKED_COMPLETED_WITH_UNRESOLVED_OBLIGATIONS',
        scenarios: ['Q37', 'Q38'],
      });
    } else {
      addReq({
        reqId: `BSC-S-${spec.code}`,
        masterPlanRef: 'V1.1 pp. 13, 16 / Active Walkthrough Protection',
        category: 'S_PROJECT_CLOSEOUT',
        moduleName: 'Project Closeout (Walkthrough Protection)',
        projectCode: spec.code,
        scenario: 'Active walkthrough project intentionally kept ACTIVE with turnover docs preloaded; closeout demonstrated in isolated sandbox',
        expectedMinRecords: 1,
        expectedValue: 'status=ACTIVE, turnoverDocs>=1',
        actualRecords: p.turnover_docs,
        actualValue: `status=${p.status}, turnoverDocs=${p.turnover_docs}`,
        classification: p.status === 'ACTIVE' && p.turnover_docs >= 1 ? CLASSIFICATIONS.PASS_VALID_OPEN_STATE : CLASSIFICATIONS.FAIL_INCOMPLETE_TRANSACTION,
        defectCode: 'ACTIVE_WALKTHROUGH_PREMATURELY_CLOSED_OR_MISSING_TURNOVER_DOCS',
        scenarios: ['Q35', 'Q38'],
      });
    }
  }

  // R. Security & Administration (Global)
  addReq({
    reqId: 'BSC-R-GLOBAL',
    masterPlanRef: 'V1.1 p. 18 / M17 & Level 4 SOC',
    category: 'R_SECURITY_AND_ADMINISTRATION',
    moduleName: 'Security & Administration',
    projectCode: 'PORTFOLIO',
    scenario: 'Durable SecurityEvent & AuditLog trails populated across active training roles',
    expectedMinRecords: 1,
    expectedValue: 'securityEvents>=1 & auditLogs>=100',
    actualRecords: Number(snapshot.global?.securityEvents || 0),
    actualValue: `securityEvents=${snapshot.global?.securityEvents || 0}, auditLogs=${snapshot.global?.auditLogs || 0}`,
    classification:
      Number(snapshot.global?.securityEvents || 0) >= 1 && Number(snapshot.global?.auditLogs || 0) >= 100
        ? CLASSIFICATIONS.PASS_COMPLETE
        : CLASSIFICATIONS.FAIL_MISSING_REQUIRED_DATA,
    defectCode: 'MISSING_SECURITY_AUDIT_EVIDENCE',
    scenarios: ['Q31'],
  });

  // Documented Not-Applicable / External Rules (never treated as missing defects, reported separately!)
  addReq({
    reqId: 'BSC-NA-JOB-ORDERS',
    masterPlanRef: 'V1.1 pp. 1, 15',
    category: 'J_SUBCONTRACTING',
    moduleName: 'Job Orders & Subcontractor VOs',
    projectCode: 'PORTFOLIO',
    mandatory: false,
    scenario: 'Separate JobOrder & SubcontractorVariationOrder transactions are NOT prescribed by V1.1 (V1.1 prescribes Lump-Sum + Unit-Rate SubcontractPackages)',
    expectedMinRecords: 0,
    expectedValue: '0 (Documented N/A)',
    actualRecords: Number(snapshot.global?.jobOrders || 0) + Number(snapshot.global?.subcontractorVos || 0),
    actualValue: `jobOrders=${snapshot.global?.jobOrders || 0}, subVOs=${snapshot.global?.subcontractorVos || 0}`,
    classification: CLASSIFICATIONS.PASS_DOCUMENTED_NOT_APPLICABLE,
    exceptionNote: 'V1.1 defines TRN-A Lump-Sum SubcontractPackage & TRN-B Unit-Rate SubcontractPackage only.',
  });

  // Q40: Dashboard / Global Completion Claim vs Underlying Mandatory Data
  const failedMandatory = rows.filter((r) => r.applicability === 'MANDATORY' && !r.passed);
  if (declaredGlobalComplete && failedMandatory.length > 0) {
    defects.push({
      code: 'DASHBOARD_FALSE_COMPLETION_CLAIM',
      scenarios: ['Q40'],
      severity: 'CRITICAL',
      detail: `Global/Dashboard completion declared TRUE despite ${failedMandatory.length} incomplete mandatory scenarios (${failedMandatory.map((r) => r.reqId).join(', ')})`,
    });
  }

  const mandatoryRows = rows.filter((r) => r.applicability === 'MANDATORY');
  const passedMandatory = mandatoryRows.filter((r) => r.passed);
  const naRows = rows.filter((r) => r.applicability !== 'MANDATORY');

  const countsByClassification = {};
  for (const r of rows) {
    countsByClassification[r.classification] = (countsByClassification[r.classification] || 0) + 1;
  }

  return {
    evaluatedAt: new Date().toISOString(),
    mode,
    verdict: defects.length === 0 ? 'PASS' : 'FAIL',
    mandatoryTotal: mandatoryRows.length,
    mandatoryPassed: passedMandatory.length,
    mandatoryFailed: failedMandatory.length,
    documentedNotApplicable: naRows.length,
    businessScenarioCompletenessPct: mandatoryRows.length
      ? Math.round((passedMandatory.length / mandatoryRows.length) * 10000) / 100
      : 0,
    countsByClassification,
    defectCount: defects.length,
    defects,
    requirements: rows,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const getArg = (flag, fb) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fb;
  };
  const snapshot = fetchCompletenessSnapshotFromPg({
    dbContainer: getArg('--db-container', DEFAULT_CONTAINER),
    dbName: getArg('--db-name', DEFAULT_DB),
  });
  const res = evaluateBusinessScenarioCompleteness(snapshot, {
    mode: getArg('--mode', 'training-active'),
  });
  console.log(JSON.stringify(res, null, 2));
  if (res.verdict !== 'PASS') process.exit(1);
}
