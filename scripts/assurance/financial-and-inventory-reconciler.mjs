#!/usr/bin/env node
/**
 * OneSystemsERP Independent Financial & Inventory Control Reconciler
 * Section 62.16 (Sections 4, 6 & 9) — Deterministic, read-only, zero-cloud-cost control engine.
 *
 * Usage:
 *   node scripts/assurance/financial-and-inventory-reconciler.mjs [--db-container oserp-training-v11-pg18 --db-name oserp_training_v11_reference]
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEFAULT_CONTAINER = 'oserp-training-v11-pg18';
const DEFAULT_DB = 'oserp_training_v11_reference';
const TOLERANCE_PHP = 0.01;

// Independent MasterOracle reference baselines for approved training projects (preserved immutable unless authorized)
export const MASTER_ORACLE_BASELINES = {
  '080a0f20-8f96-59e1-82c1-be0c65a91933': {
    code: 'TRN-A',
    name: 'Northpoint Training Commercial Building',
    originalContractAmount: 11200000.0,
    approvedNetVariation: 560000.0,
    revisedContractAmount: 11760000.0,
    agencyDirectEstimate: 7633500.0,
    contractorFullCostTarget: 8650000.0,
    expectedMaterialCount: 17,
    originalMmlAgency: 4968500.0,
    revisedMmlAgency: 5328500.0,
    originalMmlTarget: 5070300.0,
    revisedMmlTarget: 5434300.0,
    retentionPct: 10.0,
    withholdingTaxPct: 2.0,
  },
  'c25e07ac-2f5f-5073-937e-428fb95ef72e': {
    code: 'TRN-B',
    name: 'Rivergate Training Drainage & Road Works',
    originalContractAmount: 16800000.0,
    approvedNetVariation: 280000.0,
    revisedContractAmount: 17080000.0,
    agencyDirectEstimate: 11453750.0,
    contractorFullCostTarget: 13000000.0,
    expectedMaterialCount: 11,
    originalMmlAgency: 6653750.0,
    revisedMmlAgency: 6711150.0,
    originalMmlTarget: 6801200.0,
    revisedMmlTarget: 6864300.0,
    retentionPct: 10.0,
    withholdingTaxPct: 2.0,
  },
};

export function runSqlJson({ dbContainer = DEFAULT_CONTAINER, dbName = DEFAULT_DB, sql }) {
  const raw = execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', dbName],
    { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  ).trim();
  return raw ? JSON.parse(raw) : null;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function reconcileFinancialAndInventory({
  dbContainer = DEFAULT_CONTAINER,
  dbName = DEFAULT_DB,
  oracleBaselines = MASTER_ORACLE_BASELINES,
  requirePopulatedTrainingScope = false,
  snapshotOverride = null,
} = {}) {
  const snapshotSql = `
    SELECT json_build_object(
      'projects', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, name, status, "contractAmount", "retentionPercentage", "withholdingTaxPercentage",
               "vatRate", "boqLocked", "consolidatedBOQLocked", "procurementBenchmarkLocked"
        FROM public."Project" ORDER BY id
      ) t), '[]'::json),

      'awardedBoqItems', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "itemCode", quantity, "directCost", "indirectCost", "combinedUnitCost",
               "totalCost", "percentageAccomplished", "amountAccomplished", "approvedClientVoQuantity",
               "revisedContractAmount"
        FROM public."AwardedBOQItem"
      ) t), '[]'::json),

      'consolidatedBoqItems', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "itemCode", quantity, "unitCost", "totalCost",
               COALESCE("deliveredQty", 0) AS "deliveredQty",
               COALESCE("consumedQty", 0) AS "consumedQty",
               COALESCE("issuedQuantity", 0) AS "issuedQuantity",
               COALESCE("requestedQuantity", 0) AS "requestedQuantity",
               COALESCE("purchasedQuantity", 0) AS "purchasedQuantity"
        FROM public."ConsolidatedBOQItem"
      ) t), '[]'::json),

      'canonicalResources', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "consolidatedBoqItemId", "resourceCode", "resourceDescription",
               "activeApprovedPrId",
               "activeApprovedQty"::float8 AS "activeApprovedQty",
               "deliveredReceivedQty"::float8 AS "deliveredReceivedQty",
               "consumedIssuedQty"::float8 AS "consumedIssuedQty",
               "availablePhysicalStockQty"::float8 AS "availablePhysicalStockQty",
               "remainingProcurementQty"::float8 AS "remainingProcurementQty",
               "targetResourceUnitCost"::float8 AS "targetResourceUnitCost"
        FROM public."UboqCanonicalResourceAccount"
      ) t), '[]'::json),

      'prrs', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "canonicalResourceId", "consolidatedBoqItemId", "versionNumber", status,
               "requiredQty"::float8 AS "requiredQty",
               "benchmarkUnitCost"::float8 AS "benchmarkUnitCost",
               "procurementBudget"::float8 AS "procurementBudget",
               "sourceDocumentId", "sourceSheetName", "sourceCellRef"
        FROM public."UboqProcurementResourceRequirement"
      ) t), '[]'::json),

      'agencyBaselines', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "phaseLineId",
               "estimateMaterialCost"::float8 AS "estimateMaterialCost",
               "estimateLaborCost"::float8 AS "estimateLaborCost",
               "estimateEquipmentCost"::float8 AS "estimateEquipmentCost",
               "estimatedDirectCost"::float8 AS "estimatedDirectCost"
        FROM public."UboqAgencyEstimateBaseline"
      ) t), '[]'::json),

      'contractorTargets', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "phaseLineId", "supersedesId",
               "targetDirectCostAmt"::float8 AS "targetDirectCostAmt",
               "targetTotalCost"::float8 AS "targetTotalCost",
               "targetProfit"::float8 AS "targetProfit"
        FROM public."UboqContractorTargetBudget"
      ) t), '[]'::json),

      'procurementBenchmarkItems', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "itemCode", description, quantity, "unitCost", "totalCost", status
        FROM public."ProcurementBenchmarkItem"
      ) t), '[]'::json),

      'stockLots', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "canonicalResourceId", "lotNumber",
               "verifiedQty"::float8 AS "verifiedQty",
               "allocatedQty"::float8 AS "allocatedQty"
        FROM public."UboqStockLotEvidence"
      ) t), '[]'::json),

      'variationOrders', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "voNumber", "currentStatus", "originalContractAmount",
               "additionalAmount", "deductiveAmount", "netVariationAmount", "currentRevisedContractAmount"
        FROM public."VariationOrder"
      ) t), '[]'::json),

      'purchaseOrders', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT po.id, po."poNumber", po.status, po."totalAmount", po."mrId", po."canvassFormId",
               mr."projectId" AS "mrProjectId", cf."projectId" AS "canvassProjectId"
        FROM public."PurchaseOrder" po
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
        LEFT JOIN public."CanvassForm" cf ON cf.id = po."canvassFormId"
      ) t), '[]'::json),

      'deliveries', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT d.id, d."receiptNumber", d.status, d."poId", mr."projectId" AS "poProjectId",
               COALESCE((SELECT json_agg(json_build_object(
                 'id', di.id, 'quantity', di.quantity, 'consolidatedBoqItemId', di."consolidatedBoqItemId",
                 'itemProjectId', cb."projectId", 'canonicalResourceId', di."canonicalResourceId"
               )) FROM public."DeliveryItem" di
                 LEFT JOIN public."ConsolidatedBOQItem" cb ON cb.id = di."consolidatedBoqItemId"
                 WHERE di."deliveryId" = d.id), '[]'::json) AS items
        FROM public."Delivery" d
        LEFT JOIN public."PurchaseOrder" po ON po.id = d."poId"
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
      ) t), '[]'::json),

      'issuances', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT mi.id, mi."misNumber", mi.status, mi."projectId",
               COALESCE((SELECT json_agg(json_build_object(
                 'id', mii.id, 'quantity', COALESCE(mii."releasedQty", mii."requestedQty", 0), 'consolidatedBoqItemId', mii."consolidatedBoqItemId",
                 'itemProjectId', cb."projectId"
               )) FROM public."IssuanceItem" mii
                 LEFT JOIN public."ConsolidatedBOQItem" cb ON cb.id = mii."consolidatedBoqItemId"
                 WHERE mii."issuanceId" = mi.id), '[]'::json) AS items
        FROM public."MaterialIssuance" mi
      ) t), '[]'::json),

      'returns', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT mr.id, mr."mrsNumber", mr.status, mr."projectId", mr."issuanceId",
               mi."projectId" AS "issuanceProjectId",
               COALESCE((SELECT json_agg(json_build_object(
                 'id', mri.id, 'quantity', COALESCE(mri."returnedQty", 0), 'consolidatedBoqItemId', mri."consolidatedBoqItemId",
                 'itemProjectId', cb."projectId"
               )) FROM public."ReturnItem" mri
                 LEFT JOIN public."ConsolidatedBOQItem" cb ON cb.id = mri."consolidatedBoqItemId"
                 WHERE mri."returnId" = mr.id), '[]'::json) AS items
        FROM public."MaterialReturn" mr
        LEFT JOIN public."MaterialIssuance" mi ON mi.id = mr."issuanceId"
      ) t), '[]'::json),

      'accountsPayable', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT ap.id, ap."voucherNumber", ap."deliveryId", ap."poId", ap."supplierId",
               ap.amount, ap."paidAmount", ap.status, ap."paymentRef", ap."paidAt",
               mr."projectId" AS "projectId", d.status AS "deliveryStatus",
               po.status AS "poStatus"
        FROM public."AccountsPayable" ap
        LEFT JOIN public."Delivery" d ON d.id = ap."deliveryId"
        LEFT JOIN public."PurchaseOrder" po ON po.id = ap."poId"
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
      ) t), '[]'::json),

      'paymentIssuanceRequests', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "payableId", "projectId", amount, "paymentRef", status,
               "preparedById", "submittedById", "approvedById", "releasedById"
        FROM public."PaymentIssuanceRequest"
      ) t), '[]'::json),

      'expenses', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", category, amount, "receiptRef", description, status
        FROM public."Expense"
      ) t), '[]'::json),

      'pettyCashExpenses', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT pce.id, pce.amount, pce.status, pce."expenseId", pce."accountId",
               pca."projectId" AS "accountProjectId", pca."fundLimit", pca."currentBalance",
               e.amount AS "linkedExpenseAmount", e."projectId" AS "linkedExpenseProjectId"
        FROM public."PettyCashExpense" pce
        LEFT JOIN public."PettyCashAccount" pca ON pca.id = pce."accountId"
        LEFT JOIN public."Expense" e ON e.id = pce."expenseId"
      ) t), '[]'::json),

      'billings', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT b.id, b."projectId", b."billingNumber", b.status, b."contractAmount",
               b."revisedContractAmount", b."currentBillingAmount", b."totalBillingToDate",
               bd."grossBilling", bd.retention, bd."withholdingTax", bd."netAmountDue",
               COALESCE((SELECT SUM(p."amountPaid") FROM public."Payment" p WHERE p."billingId" = b.id), 0) AS "paymentsSum",
               COALESCE((SELECT SUM(pr."amountPaid") FROM public."PaymentRecord" pr WHERE pr."billingId" = b.id), 0) AS "paymentRecordsSum",
               (SELECT COUNT(*)::int FROM public."Payment" p WHERE p."billingId" = b.id) AS "paymentCount"
        FROM public."Billing" b
        LEFT JOIN public."BillingDeduction" bd ON bd."billingId" = b.id
      ) t), '[]'::json),

      'payrolls', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT pp.id, pp."projectId", pp."payrollBatchNumber", pp.status,
               COALESCE(SUM(p."grossPay"), 0) AS "totalGross",
               COALESCE(SUM(p."totalDeductions"), 0) AS "totalDeductions",
               COALESCE(SUM(p."netPay"), 0) AS "totalNet",
               COUNT(p.id)::int AS "workerRows"
        FROM public."PayrollPeriod" pp
        LEFT JOIN public."Payroll" p ON p."payrollPeriodId" = pp.id
        GROUP BY pp.id
      ) t), '[]'::json),

      'subcontracts', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT sp.id, sp."projectId", sp."packageNumber", sp."contractAmount", sp."retentionPct", sp.status,
               (SELECT COUNT(*)::int FROM public."SubcontractorBOQItem" sbi JOIN public."AwardedBOQItem" abi ON abi.id=sbi."awardedBoqItemId" WHERE sbi."subcontractorId"=sp."subcontractorId" AND abi."projectId"=sp."projectId") AS "boqItemCount",
               (SELECT COUNT(*)::int FROM public."SubcontractAccomplishment" sa WHERE sa."packageId"=sp.id AND sa.status='APPROVED') AS "approvedAccCount",
               COALESCE((SELECT json_agg(json_build_object(
                 'id', sb.id, 'billingNumber', sb."billingNumber", 'currentGross', sb."currentGross",
                 'retentionDeduction', COALESCE(sb."retentionDeduction", 0), 'netPayable', sb."netPayable",
                 'remainingBalance', sb."remainingBalance", 'status', sb.status, 'paymentStatus', sb."paymentStatus",
                 'paidSum', COALESCE((SELECT SUM(pr."amountPaid") FROM public."PaymentRecord" pr WHERE pr."billingId"=sb.id), 0),
                 'paymentCount', (SELECT COUNT(*)::int FROM public."PaymentRecord" pr WHERE pr."billingId"=sb.id),
                 'ledgerCount', (SELECT COUNT(*)::int FROM public."ProjectCostLedger" pcl WHERE pcl."projectId"=sb."projectId" AND pcl."referenceDocumentType"='SUBCONTRACT_BILLING' AND pcl."referenceDocumentNo"=sb."billingNumber")
               )) FROM public."SubcontractBilling" sb WHERE sb."packageId"=sp.id), '[]'::json) AS billings
        FROM public."SubcontractPackage" sp
      ) t), '[]'::json),

      'equipmentUtil', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT eu.id, eu."projectId", eu."equipmentId", eu."hoursUsed", eu."fuelConsumed", e."hourlyRate"
        FROM public."EquipmentUtilization" eu
        LEFT JOIN public."Equipment" e ON e.id = eu."equipmentId"
      ) t), '[]'::json),

      'accomplishments', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", status, "approvedAmount", "billingPeriod"
        FROM public."Accomplishment"
      ) t), '[]'::json),

      'schedules', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT ps.id, ps."projectId", ps.status, ps."workflowStatus",
               ps."awardedContractAmount"::float8 AS "awardedContractAmount",
               ps."scheduledAmount"::float8 AS "scheduledAmount",
               ps."lockedBOQChecksum",
               COALESCE((SELECT SUM(sa."allocatedAmount") FROM public."ScheduleActivity" sa WHERE sa."scheduleId" = ps.id), 0) AS "activitiesAllocatedSum",
               COALESCE((SELECT MAX(sa."actualProgressPercent") FROM public."ScheduleActivity" sa WHERE sa."scheduleId" = ps.id), 0) AS "maxActivityProgress"
        FROM public."ProjectSchedule" ps
      ) t), '[]'::json),

      'sourceDocuments', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "fileName", "sha256Hash", "storageUri", "documentRole", "byteSize"
        FROM public."UboqSourceDocument"
      ) t), '[]'::json)
    );
  `;

  const data = snapshotOverride || runSqlJson({ dbContainer, dbName, sql: snapshotSql });
  const findings = [];
  const checks = [];

  function addFinding(f) {
    findings.push(f);
  }
  function addCheck(id, passed, detail, metrics = {}) {
    checks.push({ id, status: passed ? 'PASS' : 'FAIL', detail, metrics });
  }

  // --- PRE-CHECK (Q36): Reject empty mandatory datasets BEFORE running arithmetic checks ---
  if (requirePopulatedTrainingScope) {
    const emptyErrors = [];
    if (!data.projects?.length) emptyErrors.push('projects=0');
    if (!data.awardedBoqItems?.length) emptyErrors.push('awardedBoqItems=0');
    if (!data.billings?.length) emptyErrors.push('billings=0');
    if (!data.expenses?.length) emptyErrors.push('expenses=0');
    if (!data.subcontracts?.length) emptyErrors.push('subcontractPackages=0');
    if (emptyErrors.length > 0) {
      addFinding({
        code: 'FIN_EMPTY_REQUIRED_DATASET',
        scenarios: ['Q31', 'Q36'],
        severity: 'CRITICAL',
        module: 'Financial & Inventory Control Reconciler',
        functionId: 'FN-014',
        dependencyChains: ['C16'],
        projectId: 'PORTFOLIO',
        expected: 'Populated mandatory operational datasets',
        actual: emptyErrors.join(', '),
        variancePhp: 0,
        detail: `Refusing false-pass financial reconciliation against empty required dataset(s): ${emptyErrors.join(', ')}`,
      });
    }
  }

  const projectMap = new Map(data.projects.map((p) => [p.id, p]));

  // --- CHECK 1: Contract Values, Approved VOs, Original Baseline Preservation (Q06, Q25) ---
  {
    const before = findings.length;
    for (const p of data.projects) {
      const oracle = oracleBaselines[p.id];
      const projVos = data.variationOrders.filter((v) => v.projectId === p.id && v.currentStatus === 'APPROVED');
      const netVo = round2(projVos.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0));

      if (oracle) {
        const contractDiff = round2(Number(p.contractAmount) - oracle.originalContractAmount);
        if (Math.abs(contractDiff) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_UNAUTHORIZED_ORIGINAL_CONTRACT_MUTATION',
            scenarios: ['Q06', 'Q25'],
            severity: 'CRITICAL',
            module: 'M03 Projects & Universal BOQ',
            functionId: 'FN-003',
            dependencyChains: ['C01', 'C02', 'C14'],
            projectId: p.id,
            expected: oracle.originalContractAmount,
            actual: Number(p.contractAmount),
            variancePhp: contractDiff,
            detail: `${oracle.code} original Project.contractAmount drifted from approved baseline (${oracle.originalContractAmount} vs ${p.contractAmount})`,
          });
        }
        const voDiff = round2(netVo - oracle.approvedNetVariation);
        if (Math.abs(voDiff) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_VARIATION_ORDER_BASELINE_VARIANCE',
            scenarios: ['Q25'],
            severity: 'CRITICAL',
            module: 'M16 Variation Orders',
            functionId: 'FN-024',
            dependencyChains: ['C14', 'C16'],
            projectId: p.id,
            expected: oracle.approvedNetVariation,
            actual: netVo,
            variancePhp: voDiff,
            detail: `${oracle.code} approved net VO mismatch (${oracle.approvedNetVariation} vs ${netVo})`,
          });
        }
      }

      for (const vo of projVos) {
        const expectedRev = round2(Number(vo.originalContractAmount) + Number(vo.netVariationAmount));
        const revDiff = round2(Number(vo.currentRevisedContractAmount) - expectedRev);
        if (Math.abs(Number(vo.originalContractAmount) - Number(p.contractAmount)) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_VO_OVERWROTE_ORIGINAL_BASELINE',
            scenarios: ['Q25', 'Q06'],
            severity: 'CRITICAL',
            module: 'M16 Variation Orders',
            functionId: 'FN-024',
            dependencyChains: ['C14', 'C16'],
            projectId: p.id,
            expected: Number(p.contractAmount),
            actual: Number(vo.originalContractAmount),
            variancePhp: round2(Number(vo.originalContractAmount) - Number(p.contractAmount)),
            detail: `VO ${vo.voNumber} originalContractAmount (${vo.originalContractAmount}) disagrees with Project.contractAmount (${p.contractAmount})`,
          });
        }
        if (Math.abs(revDiff) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_VO_REVISED_CONTRACT_ARITHMETIC_ERROR',
            scenarios: ['Q25'],
            severity: 'CRITICAL',
            module: 'M16 Variation Orders',
            functionId: 'FN-024',
            dependencyChains: ['C14', 'C16'],
            projectId: p.id,
            expected: expectedRev,
            actual: Number(vo.currentRevisedContractAmount),
            variancePhp: revDiff,
            detail: `VO ${vo.voNumber} revisedContractAmount (${vo.currentRevisedContractAmount}) != original + net (${expectedRev})`,
          });
        }
      }
    }
    addCheck('FIN-01_CONTRACTS_AND_VARIATION_BASELINES', findings.length === before, `${data.projects.length} projects & ${data.variationOrders.length} VOs reconciled`);
  }

  // --- CHECK 2: BOQ Quantity Extraction & Direct+Indirect Unit Cost Consistency (Q03, Q04) ---
  {
    const before = findings.length;
    for (const p of data.projects) {
      const items = data.awardedBoqItems.filter((i) => i.projectId === p.id);
      const sumTotal = round2(items.reduce((s, i) => s + Number(i.totalCost || 0), 0));
      const calcTotal = round2(items.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.combinedUnitCost || 0), 0));
      if (Math.abs(sumTotal - Number(p.contractAmount)) > TOLERANCE_PHP) {
        addFinding({
          code: 'BOQ_EXTRACTION_QUANTITY_OR_TOTAL_MISMATCH',
          scenarios: ['Q03'],
          severity: 'CRITICAL',
          module: 'M03 Projects & Universal BOQ',
          functionId: 'FN-004',
          dependencyChains: ['C02', 'C03'],
          projectId: p.id,
          expected: Number(p.contractAmount),
          actual: sumTotal,
          variancePhp: round2(sumTotal - Number(p.contractAmount)),
          detail: `Sum of AwardedBOQItem.totalCost (${sumTotal}) != Project.contractAmount (${p.contractAmount})`,
        });
      }
      if (Math.abs(calcTotal - sumTotal) > TOLERANCE_PHP) {
        addFinding({
          code: 'BOQ_QUANTITY_TIMES_UNIT_COST_MISMATCH',
          scenarios: ['Q03', 'Q04'],
          severity: 'CRITICAL',
          module: 'M03 Projects & Universal BOQ',
          functionId: 'FN-004',
          dependencyChains: ['C02', 'C03'],
          projectId: p.id,
          expected: calcTotal,
          actual: sumTotal,
          variancePhp: round2(sumTotal - calcTotal),
          detail: `Sum(quantity * combinedUnitCost) (${calcTotal}) != Sum(totalCost) (${sumTotal})`,
        });
      }
      for (const item of items) {
        if (Number(item.quantity) <= 0 || Number(item.combinedUnitCost) < 0) {
          addFinding({
            code: 'BOQ_INVALID_EXTRACTED_QUANTITY',
            scenarios: ['Q03'],
            severity: 'CRITICAL',
            module: 'M03 Projects & Universal BOQ',
            functionId: 'FN-004',
            dependencyChains: ['C02'],
            projectId: p.id,
            expected: '> 0',
            actual: Number(item.quantity),
            variancePhp: 0,
            detail: `AwardedBOQItem ${item.itemCode} has invalid quantity=${item.quantity} or combinedUnitCost=${item.combinedUnitCost}`,
          });
        }
        const lineCalc = round2(Number(item.quantity) * Number(item.combinedUnitCost));
        if (Math.abs(lineCalc - round2(item.totalCost)) > TOLERANCE_PHP) {
          addFinding({
            code: 'BOQ_LINE_TOTAL_VARIANCE',
            scenarios: ['Q03'],
            severity: 'CRITICAL',
            module: 'M03 Projects & Universal BOQ',
            functionId: 'FN-004',
            dependencyChains: ['C02'],
            projectId: p.id,
            expected: lineCalc,
            actual: round2(item.totalCost),
            variancePhp: round2(Number(item.totalCost) - lineCalc),
            detail: `AwardedBOQItem ${item.itemCode} totalCost (${item.totalCost}) != qty*unitCost (${lineCalc})`,
          });
        }
        // When directCost or indirectCost is populated (>0), combinedUnitCost MUST equal directCost + indirectCost (Q04)
        const dCost = Number(item.directCost || 0);
        const iCost = Number(item.indirectCost || 0);
        if (dCost > 0 || iCost > 0) {
          const expectedUnit = round2(dCost + iCost);
          const actualUnit = round2(item.combinedUnitCost);
          if (Math.abs(actualUnit - expectedUnit) > TOLERANCE_PHP) {
            addFinding({
              code: 'BOQ_DIRECT_PLUS_INDIRECT_UNIT_COST_MISMATCH',
              scenarios: ['Q04'],
              severity: 'CRITICAL',
              module: 'M03 Projects & Universal BOQ',
              functionId: 'FN-004',
              dependencyChains: ['C02', 'C03'],
              projectId: p.id,
              expected: expectedUnit,
              actual: actualUnit,
              variancePhp: round2((actualUnit - expectedUnit) * Number(item.quantity || 1)),
              detail: `AwardedBOQItem ${item.itemCode} combinedUnitCost (${actualUnit}) != directCost (${dCost}) + indirectCost (${iCost}) = ${expectedUnit}`,
            });
          }
        }
      }
    }
    addCheck('FIN-02_BOQ_EXTRACTION_AND_UNIT_COST_INTEGRITY', findings.length === before, `${data.awardedBoqItems.length} AwardedBOQ items verified`);
  }

  // --- CHECK 3: Procurement Benchmark Source Discrepancy & PRR Math (Q05) ---
  {
    const before = findings.length;
    const docIds = new Set(data.sourceDocuments.map((d) => d.id));
    for (const prr of data.prrs.filter((r) => r.status === 'APPROVED')) {
      const expectedBudget = round2(Number(prr.requiredQty) * Number(prr.benchmarkUnitCost));
      const diff = round2(Number(prr.procurementBudget) - expectedBudget);
      if (Math.abs(diff) > TOLERANCE_PHP) {
        addFinding({
          code: 'BENCHMARK_PRR_BUDGET_MISMATCH',
          scenarios: ['Q05'],
          severity: 'CRITICAL',
          module: 'M03 Projects & Universal BOQ',
          functionId: 'FN-005',
          dependencyChains: ['C03', 'C04'],
          projectId: prr.projectId,
          expected: expectedBudget,
          actual: round2(prr.procurementBudget),
          variancePhp: diff,
          detail: `Approved PRR ${prr.id} procurementBudget (${prr.procurementBudget}) != requiredQty*benchmarkUnitCost (${expectedBudget})`,
        });
      }
      if (prr.sourceDocumentId && !docIds.has(prr.sourceDocumentId)) {
        addFinding({
          code: 'BENCHMARK_SOURCE_DOCUMENT_MISSING',
          scenarios: ['Q05', 'Q26'],
          severity: 'CRITICAL',
          module: 'M03 Projects & Universal BOQ',
          functionId: 'FN-005',
          dependencyChains: ['C03'],
          projectId: prr.projectId,
          expected: 'Existing UboqSourceDocument',
          actual: prr.sourceDocumentId,
          variancePhp: 0,
          detail: `Approved PRR ${prr.id} references missing sourceDocumentId ${prr.sourceDocumentId}`,
        });
      }
      const acct = data.canonicalResources.find((a) => a.id === prr.canonicalResourceId);
      if (acct && Math.abs(Number(acct.activeApprovedQty) - Number(prr.requiredQty)) > 0.001) {
        addFinding({
          code: 'BENCHMARK_SOURCE_QUANTITY_DISCREPANCY',
          scenarios: ['Q05'],
          severity: 'CRITICAL',
          module: 'M03 Projects & Universal BOQ',
          functionId: 'FN-005',
          dependencyChains: ['C03', 'C04'],
          projectId: prr.projectId,
          expected: Number(prr.requiredQty),
          actual: Number(acct.activeApprovedQty),
          variancePhp: round2((Number(acct.activeApprovedQty) - Number(prr.requiredQty)) * Number(prr.benchmarkUnitCost)),
          detail: `Canonical resource ${acct.resourceCode} activeApprovedQty (${acct.activeApprovedQty}) disagrees with approved PRR requiredQty (${prr.requiredQty})`,
        });
      }
    }
    addCheck('FIN-03_PROCUREMENT_BENCHMARK_SOURCE_PRECISION', findings.length === before, `${data.prrs.length} PRR benchmark records reconciled`);
  }

  // --- CHECK 4: Inventory Conservation, Delivery Sync, Duplicate Delivery, Stock Controls & Cross-Project Isolation (Q11, Q12, Q13, Q14) ---
  {
    const before = findings.length;
    // 4a. Duplicate delivery receiptNumber per PO (Q12)
    const delReceiptKey = new Map();
    const delQtyByConsolidated = new Map();
    for (const d of data.deliveries) {
      if (d.status !== 'CANCELLED' && d.receiptNumber) {
        const k = `${d.poId}::${String(d.receiptNumber).trim().toUpperCase()}`;
        if (delReceiptKey.has(k)) {
          addFinding({
            code: 'INV_DUPLICATE_DELIVERY_STOCK',
            scenarios: ['Q12'],
            severity: 'CRITICAL',
            module: 'M06 Inventory & Deliveries',
            functionId: 'FN-011',
            dependencyChains: ['C06', 'C07'],
            projectId: d.poProjectId,
            expected: 'Unique receiptNumber per PO',
            actual: d.receiptNumber,
            variancePhp: 0,
            detail: `Duplicate delivery receiptNumber "${d.receiptNumber}" on PO ${d.poId} (${delReceiptKey.get(k)} & ${d.id})`,
          });
        }
        delReceiptKey.set(k, d.id);
      }
      for (const it of d.items || []) {
        if (it.itemProjectId && d.poProjectId && it.itemProjectId !== d.poProjectId) {
          addFinding({
            code: 'INV_CROSS_PROJECT_CONTAMINATION',
            scenarios: ['Q14'],
            severity: 'CRITICAL',
            module: 'M06 Inventory & Deliveries',
            functionId: 'FN-011',
            dependencyChains: ['C06', 'C07', 'C08'],
            projectId: d.poProjectId,
            expected: d.poProjectId,
            actual: it.itemProjectId,
            variancePhp: 0,
            detail: `Delivery ${d.receiptNumber} (project ${d.poProjectId}) targets ConsolidatedBOQItem belonging to project ${it.itemProjectId}`,
          });
        }
        if (['APPROVED', 'RECEIVED', 'COMPLETED'].includes(d.status) && it.consolidatedBoqItemId) {
          delQtyByConsolidated.set(it.consolidatedBoqItemId, (delQtyByConsolidated.get(it.consolidatedBoqItemId) || 0) + Number(it.quantity || 0));
        }
      }
    }

    // 4b. Issuance & Return cross-project contamination & net consumption calculation (Q13, Q14)
    const issuedByConsolidated = new Map();
    for (const mi of data.issuances) {
      for (const it of mi.items || []) {
        if (it.itemProjectId && it.itemProjectId !== mi.projectId) {
          addFinding({
            code: 'INV_CROSS_PROJECT_CONTAMINATION',
            scenarios: ['Q14'],
            severity: 'CRITICAL',
            module: 'M06 Inventory & Deliveries',
            functionId: 'FN-012',
            dependencyChains: ['C07', 'C08'],
            projectId: mi.projectId,
            expected: mi.projectId,
            actual: it.itemProjectId,
            variancePhp: 0,
            detail: `MaterialIssuance ${mi.misNumber} (project ${mi.projectId}) consumes material from project ${it.itemProjectId}`,
          });
        }
        if (['APPROVED', 'RELEASED', 'ISSUED', 'COMPLETED'].includes(mi.status) && it.consolidatedBoqItemId) {
          issuedByConsolidated.set(it.consolidatedBoqItemId, (issuedByConsolidated.get(it.consolidatedBoqItemId) || 0) + Number(it.quantity || 0));
        }
      }
    }
    const returnedByConsolidated = new Map();
    for (const mr of data.returns) {
      if (mr.issuanceProjectId && mr.issuanceProjectId !== mr.projectId) {
        addFinding({
          code: 'INV_CROSS_PROJECT_CONTAMINATION',
          scenarios: ['Q14'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-013',
          dependencyChains: ['C08'],
          projectId: mr.projectId,
          expected: mr.projectId,
          actual: mr.issuanceProjectId,
          variancePhp: 0,
          detail: `MaterialReturn ${mr.mrsNumber} (project ${mr.projectId}) links to issuance from project ${mr.issuanceProjectId}`,
        });
      }
      for (const it of mr.items || []) {
        if (it.itemProjectId && it.itemProjectId !== mr.projectId) {
          addFinding({
            code: 'INV_CROSS_PROJECT_CONTAMINATION',
            scenarios: ['Q14'],
            severity: 'CRITICAL',
            module: 'M06 Inventory & Deliveries',
            functionId: 'FN-013',
            dependencyChains: ['C08'],
            projectId: mr.projectId,
            expected: mr.projectId,
            actual: it.itemProjectId,
            variancePhp: 0,
            detail: `MaterialReturn ${mr.mrsNumber} item targets project ${it.itemProjectId}`,
          });
        }
        if (['APPROVED', 'RECEIVED', 'COMPLETED'].includes(mr.status) && it.consolidatedBoqItemId) {
          returnedByConsolidated.set(it.consolidatedBoqItemId, (returnedByConsolidated.get(it.consolidatedBoqItemId) || 0) + Number(it.quantity || 0));
        }
      }
    }

    // 4c. Approved Delivery -> Inventory sync (Q11) & Stock Controls (Q13)
    for (const cb of data.consolidatedBoqItems) {
      const expectedDel = delQtyByConsolidated.get(cb.id) || 0;
      if (expectedDel > 0 && Math.abs(Number(cb.deliveredQty) - expectedDel) > 0.001) {
        addFinding({
          code: 'INV_APPROVED_DELIVERY_FAILED_STOCK_SYNC',
          scenarios: ['Q11', 'Q12'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-011',
          dependencyChains: ['C06', 'C07'],
          projectId: cb.projectId,
          expected: expectedDel,
          actual: Number(cb.deliveredQty),
          variancePhp: round2((Number(cb.deliveredQty) - expectedDel) * Number(cb.unitCost || 0)),
          detail: `ConsolidatedBOQItem ${cb.itemCode} deliveredQty (${cb.deliveredQty}) != sum of approved delivery items (${expectedDel})`,
        });
      }
      const stockOnHand = Number(cb.deliveredQty) - Number(cb.consumedQty);
      if (stockOnHand < -0.001) {
        addFinding({
          code: 'INV_ISSUANCE_VIOLATED_STOCK_CONTROL',
          scenarios: ['Q13'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-012',
          dependencyChains: ['C07', 'C08'],
          projectId: cb.projectId,
          expected: '>= 0',
          actual: stockOnHand,
          variancePhp: round2(stockOnHand * Number(cb.unitCost || 0)),
          detail: `ConsolidatedBOQItem ${cb.itemCode} negative stock balance (delivered=${cb.deliveredQty}, consumed=${cb.consumedQty})`,
        });
      }
      const expectedConsumed = (issuedByConsolidated.get(cb.id) || 0) - (returnedByConsolidated.get(cb.id) || 0);
      if (expectedConsumed < -0.001) {
        addFinding({
          code: 'INV_OVER_RETURN_VIOLATION',
          scenarios: ['Q13'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-013',
          dependencyChains: ['C08'],
          projectId: cb.projectId,
          expected: '>= 0 net issued',
          actual: expectedConsumed,
          variancePhp: 0,
          detail: `ConsolidatedBOQItem ${cb.itemCode} returned quantity exceeds issued quantity (${expectedConsumed})`,
        });
      }
    }

    // 4d. Canonical Resource Account Conservation & Stock Lot Non-Negativity
    for (const acct of data.canonicalResources) {
      const expectedAvail = round2(Number(acct.deliveredReceivedQty) - Number(acct.consumedIssuedQty));
      if (Math.abs(round2(acct.availablePhysicalStockQty) - expectedAvail) > 0.01) {
        addFinding({
          code: 'INV_CANONICAL_STOCK_CONSERVATION_ERROR',
          scenarios: ['Q11', 'Q13'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-011',
          dependencyChains: ['C06', 'C07'],
          projectId: acct.projectId,
          expected: expectedAvail,
          actual: round2(acct.availablePhysicalStockQty),
          variancePhp: round2((acct.availablePhysicalStockQty - expectedAvail) * acct.targetResourceUnitCost),
          detail: `Canonical resource ${acct.resourceCode} availablePhysicalStockQty (${acct.availablePhysicalStockQty}) != delivered (${acct.deliveredReceivedQty}) - consumed (${acct.consumedIssuedQty})`,
        });
      }
      if (Number(acct.availablePhysicalStockQty) < -0.001) {
        addFinding({
          code: 'INV_ISSUANCE_VIOLATED_STOCK_CONTROL',
          scenarios: ['Q13'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-012',
          dependencyChains: ['C07', 'C08'],
          projectId: acct.projectId,
          expected: '>= 0',
          actual: Number(acct.availablePhysicalStockQty),
          variancePhp: round2(acct.availablePhysicalStockQty * acct.targetResourceUnitCost),
          detail: `Canonical resource ${acct.resourceCode} availablePhysicalStockQty is negative (${acct.availablePhysicalStockQty})`,
        });
      }
    }
    for (const lot of data.stockLots) {
      if (Number(lot.verifiedQty) < 0 || Number(lot.allocatedQty) > Number(lot.verifiedQty) + 0.001) {
        addFinding({
          code: 'INV_STOCK_LOT_NEGATIVE_OR_OVERALLOCATED',
          scenarios: ['Q13'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-012',
          dependencyChains: ['C07'],
          projectId: lot.projectId,
          expected: 'verifiedQty >= allocatedQty >= 0',
          actual: `verified=${lot.verifiedQty}, allocated=${lot.allocatedQty}`,
          variancePhp: 0,
          detail: `Stock lot ${lot.lotNumber} violates stock controls`,
        });
      }
    }
    addCheck('FIN-04_INVENTORY_DELIVERY_SYNC_AND_ISOLATION', findings.length === before, `${data.deliveries.length} deliveries, ${data.issuances.length} issuances, ${data.returns.length} returns, ${data.canonicalResources.length} canonical resource accounts checked`);
  }

  // --- CHECK 5: Supplier AP, Duplicate Invoice Liability, Payment Basis, Duplicate Payment, PHP 1 Accounting Variance (Q15, Q16, Q17, Q18) ---
  {
    const before = findings.length;
    const apByDelivery = new Map();
    const apPaymentRefs = new Map();
    const expensesByReceiptRef = new Map();
    for (const exp of data.expenses) {
      if (exp.receiptRef) {
        const list = expensesByReceiptRef.get(exp.receiptRef) || [];
        list.push(exp);
        expensesByReceiptRef.set(exp.receiptRef, list);
      }
    }

    for (const ap of data.accountsPayable) {
      // Q15: Duplicate supplier invoice liability for same delivery or duplicate voucherNumber
      if (ap.deliveryId) {
        if (apByDelivery.has(ap.deliveryId)) {
          addFinding({
            code: 'FIN_DUPLICATE_SUPPLIER_INVOICE_LIABILITY',
            scenarios: ['Q15'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C06', 'C09'],
            projectId: ap.projectId,
            expected: '1 AP per Delivery',
            actual: `Duplicate AP for delivery ${ap.deliveryId}`,
            variancePhp: round2(ap.amount),
            detail: `Duplicate supplier AP liability on delivery ${ap.deliveryId} (${apByDelivery.get(ap.deliveryId)} & ${ap.id})`,
          });
        }
        apByDelivery.set(ap.deliveryId, ap.id);
      }

      // Q16: Payment without required approved financial basis (unapproved delivery/PO or unapproved PIR)
      if (ap.status === 'PAID' || Number(ap.paidAmount) > 0) {
        if (!ap.deliveryId || !['APPROVED', 'RECEIVED', 'COMPLETED'].includes(String(ap.deliveryStatus || '')) || !['APPROVED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED'].includes(String(ap.poStatus || ''))) {
          addFinding({
            code: 'FIN_PAYMENT_WITHOUT_APPROVED_BASIS',
            scenarios: ['Q16'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C06', 'C09'],
            projectId: ap.projectId,
            expected: 'Approved PO + Approved Delivery basis',
            actual: `poStatus=${ap.poStatus}, deliveryStatus=${ap.deliveryStatus}`,
            variancePhp: round2(ap.paidAmount),
            detail: `AP ${ap.voucherNumber || ap.id} marked PAID without approved PO/Delivery financial basis`,
          });
        }
      }

      // Q17: Duplicate payment settlement / overpayment / reused paymentRef
      if (Number(ap.paidAmount) > Number(ap.amount) + TOLERANCE_PHP) {
        addFinding({
          code: 'FIN_DUPLICATE_OR_OVERPAID_SETTLEMENT',
          scenarios: ['Q17'],
          severity: 'CRITICAL',
          module: 'M07 Finance & Payables',
          functionId: 'FN-014',
          dependencyChains: ['C09'],
          projectId: ap.projectId,
          expected: round2(ap.amount),
          actual: round2(ap.paidAmount),
          variancePhp: round2(Number(ap.paidAmount) - Number(ap.amount)),
          detail: `AP ${ap.voucherNumber || ap.id} paidAmount (${ap.paidAmount}) exceeds payable amount (${ap.amount})`,
        });
      }
      if (ap.paymentRef) {
        const refKey = String(ap.paymentRef).trim().toUpperCase();
        if (apPaymentRefs.has(refKey)) {
          addFinding({
            code: 'FIN_DUPLICATE_PAYMENT_REFERENCE',
            scenarios: ['Q17'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C09'],
            projectId: ap.projectId,
            expected: 'Unique paymentRef across AP settlements',
            actual: ap.paymentRef,
            variancePhp: round2(ap.paidAmount),
            detail: `Duplicate supplier paymentRef "${ap.paymentRef}" reused on ${apPaymentRefs.get(refKey)} & ${ap.id}`,
          });
        }
        apPaymentRefs.set(refKey, ap.id);
      }

      // Q17 & Q18: Paid AP must match posted Expense row(s) with ZERO unexplained variance (catches PHP 1.00!)
      if (ap.status === 'PAID' && ap.voucherNumber) {
        const matchedExps = expensesByReceiptRef.get(ap.voucherNumber) || [];
        if (matchedExps.length > 1) {
          addFinding({
            code: 'FIN_DUPLICATE_SUPPLIER_SETTLEMENT_EXPENSE',
            scenarios: ['Q17', 'Q18'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C09', 'C16'],
            projectId: ap.projectId,
            expected: 1,
            actual: matchedExps.length,
            variancePhp: round2(matchedExps.reduce((s, e) => s + Number(e.amount), 0) - Number(ap.paidAmount)),
            detail: `Duplicate Expense postings (${matchedExps.length}) for AP voucher ${ap.voucherNumber}`,
          });
        }
        const postedSum = round2(matchedExps.reduce((s, e) => s + Number(e.amount || 0), 0));
        const variance = round2(postedSum - Number(ap.paidAmount || 0));
        if (Math.abs(variance) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_UNEXPLAINED_ACCOUNTING_DISCREPANCY',
            scenarios: ['Q18'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C09', 'C16'],
            projectId: ap.projectId,
            expected: round2(ap.paidAmount),
            actual: postedSum,
            variancePhp: variance,
            detail: `AP ${ap.voucherNumber} paidAmount (${ap.paidAmount}) disagrees with posted Expense ledger (${postedSum}); unexplained variance PHP ${variance}`,
          });
        }
      }
    }

    // Also check PaymentIssuanceRequest invariants (Q16, Q17, Q28)
    const releasedPirsByPayable = new Map();
    for (const pir of data.paymentIssuanceRequests) {
      if (pir.status === 'RELEASED') {
        if (!pir.approvedById || !pir.releasedById) {
          addFinding({
            code: 'FIN_PAYMENT_WITHOUT_APPROVED_BASIS',
            scenarios: ['Q16'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C09'],
            projectId: pir.projectId,
            expected: 'Independent approvedById and releasedById',
            actual: `approvedBy=${pir.approvedById}, releasedBy=${pir.releasedById}`,
            variancePhp: round2(pir.amount),
            detail: `PaymentIssuanceRequest ${pir.id} RELEASED without required approval/release actors`,
          });
        }
        if (releasedPirsByPayable.has(pir.payableId)) {
          addFinding({
            code: 'FIN_DUPLICATE_PAYMENT_SETTLEMENT',
            scenarios: ['Q17'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Payables',
            functionId: 'FN-014',
            dependencyChains: ['C09'],
            projectId: pir.projectId,
            expected: 'At most 1 RELEASED request per settled payable',
            actual: `Multiple RELEASED PIRs on ${pir.payableId}`,
            variancePhp: round2(pir.amount),
            detail: `Duplicate RELEASED PaymentIssuanceRequests on payable ${pir.payableId}`,
          });
        }
        releasedPirsByPayable.set(pir.payableId, pir.id);
      }
      if ((pir.approvedById && pir.approvedById === pir.preparedById) || (pir.releasedById && pir.releasedById === pir.preparedById)) {
        addFinding({
          code: 'AUTH_PROHIBITED_SELF_APPROVAL',
          scenarios: ['Q28'],
          severity: 'CRITICAL',
          module: 'M07 Finance & Payables',
          functionId: 'FN-014',
          dependencyChains: ['C09'],
          projectId: pir.projectId,
          expected: 'Distinct preparer and approver/releaser',
          actual: `preparedBy=${pir.preparedById}, approvedBy=${pir.approvedById}, releasedBy=${pir.releasedById}`,
          variancePhp: 0,
          detail: `PaymentIssuanceRequest ${pir.id} violates separation of duties (self-approval/release)`,
        });
      }
    }

    // Petty Cash expense reconciliation (catches PHP 1 variance on PettyCashExpense -> Expense)
    for (const pce of data.pettyCashExpenses) {
      if (pce.expenseId && Math.abs(round2(pce.amount) - round2(pce.linkedExpenseAmount)) > TOLERANCE_PHP) {
        addFinding({
          code: 'FIN_UNEXPLAINED_ACCOUNTING_DISCREPANCY',
          scenarios: ['Q18'],
          severity: 'CRITICAL',
          module: 'M07 Finance & Payables',
          functionId: 'FN-016',
          dependencyChains: ['C10', 'C16'],
          projectId: pce.accountProjectId,
          expected: round2(pce.amount),
          actual: round2(pce.linkedExpenseAmount),
          variancePhp: round2(Number(pce.linkedExpenseAmount) - Number(pce.amount)),
          detail: `PettyCashExpense ${pce.id} (${pce.amount}) disagrees with linked Expense (${pce.linkedExpenseAmount})`,
        });
      }
    }
    addCheck('FIN-05_AP_SETTLEMENT_BASIS_DUPLICATES_AND_ZERO_VARIANCE', findings.length === before, `${data.accountsPayable.length} AP vouchers, ${data.paymentIssuanceRequests.length} PIRs, ${data.expenses.length} expenses reconciled`);
  }

  // --- CHECK 6: Progress Billing, Receivables, Collections, Retention & Withholding Tax (Q19, Q20, Q21) ---
  {
    const before = findings.length;
    for (const b of data.billings) {
      const proj = projectMap.get(b.projectId);
      const gross = round2(b.grossBilling ?? b.currentBillingAmount);
      const retPct = Number(proj?.retentionPercentage ?? 10);
      const whtPct = Number(proj?.withholdingTaxPercentage ?? 2);
      const expectedRet = round2((gross * retPct) / 100);
      const expectedWht = round2((gross * whtPct) / 100);
      const expectedNet = round2(gross - expectedRet - expectedWht);

      // Q19: Approved/Billed progress billing must have a BillingDeduction receivables ledger entry
      if (['APPROVED', 'PARTIALLY_PAID', 'PAID', 'BILLED'].includes(b.status) && b.netAmountDue == null) {
        addFinding({
          code: 'FIN_BILLING_MISSING_FROM_RECEIVABLES',
          scenarios: ['Q19'],
          severity: 'CRITICAL',
          module: 'M07 Finance & Collections',
          functionId: 'FN-019',
          dependencyChains: ['C13', 'C16'],
          projectId: b.projectId,
          expected: expectedNet,
          actual: null,
          variancePhp: -expectedNet,
          detail: `Progress billing ${b.billingNumber} (${b.status}) is missing its BillingDeduction receivables record`,
        });
      } else if (b.netAmountDue != null) {
        // Q21: Retention, Withholding Tax & Net Receivable Accuracy
        if (Math.abs(round2(b.retention) - expectedRet) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_INCORRECT_RETENTION_CALCULATION',
            scenarios: ['Q21'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: expectedRet,
            actual: round2(b.retention),
            variancePhp: round2(Number(b.retention) - expectedRet),
            detail: `Billing ${b.billingNumber} retention (${b.retention}) != ${retPct}% of gross (${expectedRet})`,
          });
        }
        if (Math.abs(round2(b.withholdingTax) - expectedWht) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_INCORRECT_WITHHOLDING_TAX_CALCULATION',
            scenarios: ['Q21'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: expectedWht,
            actual: round2(b.withholdingTax),
            variancePhp: round2(Number(b.withholdingTax) - expectedWht),
            detail: `Billing ${b.billingNumber} withholdingTax (${b.withholdingTax}) != ${whtPct}% of gross (${expectedWht})`,
          });
        }
        if (Math.abs(round2(b.netAmountDue) - expectedNet) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_INCORRECT_NET_RECEIVABLE_CALCULATION',
            scenarios: ['Q21', 'Q18'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: expectedNet,
            actual: round2(b.netAmountDue),
            variancePhp: round2(Number(b.netAmountDue) - expectedNet),
            detail: `Billing ${b.billingNumber} netAmountDue (${b.netAmountDue}) != gross - retention - wht (${expectedNet})`,
          });
        }

        // Q20: Collection must update Billing status & outstanding receivable balance accurately
        const collected = round2(Number(b.paymentsSum || 0) + Number(b.paymentRecordsSum || 0));
        const outstanding = round2(Number(b.netAmountDue) - collected);
        if (collected > 0 && b.status === 'APPROVED') {
          addFinding({
            code: 'FIN_COLLECTION_FAILED_BALANCE_STATUS_UPDATE',
            scenarios: ['Q20'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: outstanding <= TOLERANCE_PHP ? 'PAID' : 'PARTIALLY_PAID',
            actual: b.status,
            variancePhp: collected,
            detail: `Billing ${b.billingNumber} has collected PHP ${collected} yet status remained "${b.status}" (balance update missing)`,
          });
        }
        if (outstanding < -TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_COLLECTION_OVERCOLLECTED_BALANCE',
            scenarios: ['Q20'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: round2(b.netAmountDue),
            actual: collected,
            variancePhp: round2(collected - Number(b.netAmountDue)),
            detail: `Billing ${b.billingNumber} collections (${collected}) exceed netAmountDue (${b.netAmountDue})`,
          });
        }
        if (b.status === 'PAID' && outstanding > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_COLLECTION_FAILED_BALANCE_STATUS_UPDATE',
            scenarios: ['Q20'],
            severity: 'CRITICAL',
            module: 'M07 Finance & Collections',
            functionId: 'FN-019',
            dependencyChains: ['C13', 'C16'],
            projectId: b.projectId,
            expected: round2(b.netAmountDue),
            actual: collected,
            variancePhp: -outstanding,
            detail: `Billing ${b.billingNumber} marked PAID despite remaining receivable balance PHP ${outstanding}`,
          });
        }
      }
    }
    addCheck('FIN-06_BILLING_RECEIVABLES_COLLECTIONS_RETENTION_WHT', findings.length === before, `${data.billings.length} progress billings & deductions verified`);
  }

  // --- CHECK 7: Payroll Integrity & Duplicate Payroll Expense Recognition (Q22) ---
  {
    const before = findings.length;
    for (const pp of data.payrolls) {
      const expectedNet = round2(Number(pp.totalGross) - Number(pp.totalDeductions));
      if (Math.abs(round2(pp.totalNet) - expectedNet) > TOLERANCE_PHP) {
        addFinding({
          code: 'FIN_PAYROLL_DEDUCTION_NET_VARIANCE',
          scenarios: ['Q22', 'Q18'],
          severity: 'CRITICAL',
          module: 'M11 Payroll',
          functionId: 'FN-022',
          dependencyChains: ['C11', 'C16'],
          projectId: pp.projectId,
          expected: expectedNet,
          actual: round2(pp.totalNet),
          variancePhp: round2(Number(pp.totalNet) - expectedNet),
          detail: `PayrollPeriod ${pp.payrollBatchNumber} net (${pp.totalNet}) != gross - deductions (${expectedNet})`,
        });
      }
      // Detect duplicate payroll Expense recognition (more than 1 Expense row referencing the same payrollBatchNumber or labor category matching batch)
      const payrollExpenses = data.expenses.filter(
        (e) =>
          e.projectId === pp.projectId &&
          ((e.receiptRef && pp.payrollBatchNumber && e.receiptRef.includes(pp.payrollBatchNumber)) ||
            (e.description && pp.payrollBatchNumber && e.description.includes(pp.payrollBatchNumber)))
      );
      if (payrollExpenses.length > 1) {
        const dupSum = round2(payrollExpenses.reduce((s, e) => s + Number(e.amount || 0), 0));
        addFinding({
          code: 'FIN_DUPLICATE_PAYROLL_EXPENSE_RECOGNITION',
          scenarios: ['Q22'],
          severity: 'CRITICAL',
          module: 'M11 Payroll',
          functionId: 'FN-022',
          dependencyChains: ['C11', 'C16'],
          projectId: pp.projectId,
          expected: round2(pp.totalGross),
          actual: dupSum,
          variancePhp: round2(dupSum - Number(pp.totalGross)),
          detail: `Duplicate payroll Expense postings (${payrollExpenses.length} rows, PHP ${dupSum}) for payroll batch ${pp.payrollBatchNumber}`,
        });
      }
    }
    addCheck('FIN-07_PAYROLL_AND_NO_DUPLICATE_RECOGNITION', findings.length === before, `${data.payrolls.length} payroll periods verified`);
  }

  // --- CHECK 8: Scheduling Accomplishment Sync & Delivery Progress Separation (Q23, Q24) ---
  {
    const before = findings.length;
    for (const p of data.projects) {
      const approvedAccs = data.accomplishments.filter((a) => a.projectId === p.id && ['APPROVED', 'BILLED'].includes(a.status));
      const approvedAccSum = round2(approvedAccs.reduce((s, a) => s + Number(a.approvedAmount || 0), 0));
      const awardedAccSum = round2(
        data.awardedBoqItems.filter((i) => i.projectId === p.id).reduce((s, i) => s + Number(i.amountAccomplished || 0), 0)
      );
      const sched = data.schedules.find((s) => s.projectId === p.id && s.status === 'BASELINE');

      // Q23: Approved accomplishment must reflect in AwardedBOQ earned value (used directly by Live Working Schedule Engine)
      if (approvedAccSum > 0 && Math.abs(awardedAccSum - approvedAccSum) > TOLERANCE_PHP) {
        addFinding({
          code: 'SCHED_ACCOMPLISHMENT_NOT_REFLECTED',
          scenarios: ['Q23'],
          severity: 'CRITICAL',
          module: 'M14 Scheduling & Accomplishments',
          functionId: 'FN-023',
          dependencyChains: ['C12', 'C15'],
          projectId: p.id,
          expected: approvedAccSum,
          actual: awardedAccSum,
          variancePhp: round2(awardedAccSum - approvedAccSum),
          detail: `Approved accomplishment total (${approvedAccSum}) is not reflected in AwardedBOQ earned value (${awardedAccSum}) consumed by Live Schedule Engine`,
        });
      }

      // Q24: Delivery must NEVER increase physical accomplishment without an approved accomplishment
      if (approvedAccSum <= TOLERANCE_PHP && (awardedAccSum > TOLERANCE_PHP || Number(sched?.maxActivityProgress || 0) > 0)) {
        addFinding({
          code: 'SCHED_DELIVERY_INFLATED_PHYSICAL_PROGRESS',
          scenarios: ['Q24'],
          severity: 'CRITICAL',
          module: 'M14 Scheduling & Accomplishments',
          functionId: 'FN-023',
          dependencyChains: ['C06', 'C12', 'C15'],
          projectId: p.id,
          expected: 0,
          actual: awardedAccSum || Number(sched?.maxActivityProgress || 0),
          variancePhp: awardedAccSum,
          detail: `Physical progress/earned value (${awardedAccSum} / maxActivity=${sched?.maxActivityProgress}%) is non-zero with PHP 0 approved accomplishments (delivery or unapproved event inflated physical progress)`,
        });
      }

      // Baseline schedule allocation must equal Project.contractAmount
      if (sched) {
        if (Math.abs(round2(sched.awardedContractAmount) - round2(p.contractAmount)) > TOLERANCE_PHP || Math.abs(round2(sched.activitiesAllocatedSum) - round2(p.contractAmount)) > TOLERANCE_PHP) {
          addFinding({
            code: 'SCHED_BASELINE_CONTRACT_MISMATCH',
            scenarios: ['Q06', 'Q25'],
            severity: 'CRITICAL',
            module: 'M14 Scheduling & Accomplishments',
            functionId: 'FN-008',
            dependencyChains: ['C02', 'C15'],
            projectId: p.id,
            expected: round2(p.contractAmount),
            actual: round2(sched.activitiesAllocatedSum),
            variancePhp: round2(Number(sched.activitiesAllocatedSum) - Number(p.contractAmount)),
            detail: `Baseline schedule ${sched.id} allocated sum (${sched.activitiesAllocatedSum}) disagrees with Project.contractAmount (${p.contractAmount})`,
          });
        }
      }
    }
    addCheck('FIN-08_SCHEDULING_ACCOMPLISHMENT_AND_DELIVERY_SEPARATION', findings.length === before, `${data.schedules.length} baseline schedules & ${data.accomplishments.length} accomplishments verified`);
  }

  // --- CHECK 9: Consolidated Rollup, Subcontracting, Equipment & Orphaned Records ---
  {
    const before = findings.length;
    const projectIds = new Set(data.projects.map((p) => p.id));
    for (const po of data.purchaseOrders) {
      if (po.canvassProjectId && po.mrProjectId && po.canvassProjectId !== po.mrProjectId) {
        addFinding({
          code: 'ORPHAN_OR_CROSS_PROJECT_PO_LINK',
          scenarios: ['Q14'],
          severity: 'CRITICAL',
          module: 'M05 Procurement',
          functionId: 'FN-010',
          dependencyChains: ['C05'],
          projectId: po.mrProjectId,
          expected: po.mrProjectId,
          actual: po.canvassProjectId,
          variancePhp: 0,
          detail: `PO ${po.poNumber} links MR from ${po.mrProjectId} with Canvass from ${po.canvassProjectId}`,
        });
      }
    }
    for (const exp of data.expenses) {
      if (!projectIds.has(exp.projectId)) {
        addFinding({
          code: 'ORPHAN_EXPENSE_PROJECT',
          scenarios: ['Q18'],
          severity: 'CRITICAL',
          module: 'M07 Finance & Payables',
          functionId: 'FN-014',
          dependencyChains: ['C16'],
          projectId: exp.projectId,
          expected: 'Valid Project',
          actual: exp.projectId,
          variancePhp: round2(exp.amount),
          detail: `Orphaned Expense ${exp.id} references unknown project ${exp.projectId}`,
        });
      }
    }
    const consolidatedContract = round2(data.projects.reduce((s, p) => s + Number(p.contractAmount || 0), 0));
    const consolidatedApprovedVo = round2(data.variationOrders.filter((v) => v.currentStatus === 'APPROVED').reduce((s, v) => s + Number(v.netVariationAmount || 0), 0));
    const consolidatedRevised = round2(consolidatedContract + consolidatedApprovedVo);
    const consolidatedExpenses = round2(data.expenses.reduce((s, e) => s + Number(e.amount || 0), 0));
    const consolidatedBilledGross = round2(data.billings.reduce((s, b) => s + Number(b.currentBillingAmount || 0), 0));
    const consolidatedCollected = round2(data.billings.reduce((s, b) => s + Number(b.paymentsSum || 0) + Number(b.paymentRecordsSum || 0), 0));

    // Check 9b: Subcontracting Financial, Retention, Partial/Full Payment & Downstream Ledger Parity (Q32, Q33, Q39)
    for (const sc of data.subcontracts || []) {
      const scBillings = Array.isArray(sc.billings) ? sc.billings : [];
      for (const sb of scBillings) {
        const expectedNet = round2(Number(sb.currentGross || 0) - Number(sb.retentionDeduction || 0));
        if (Math.abs(round2(sb.netPayable) - expectedNet) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_SUBCONTRACT_NET_PAYABLE_VARIANCE',
            scenarios: ['Q18', 'Q21'],
            severity: 'CRITICAL',
            module: 'M08 Subcontracting',
            functionId: 'FN-021',
            dependencyChains: ['C10', 'C16'],
            projectId: sc.projectId,
            expected: expectedNet,
            actual: round2(sb.netPayable),
            variancePhp: round2(Number(sb.netPayable) - expectedNet),
            detail: `SubcontractBilling ${sb.billingNumber} netPayable (${sb.netPayable}) != gross (${sb.currentGross}) - retention (${sb.retentionDeduction})`,
          });
        }
        const expectedRem = Math.max(0, round2(Number(sb.netPayable || 0) - Number(sb.paidSum || 0)));
        if (Math.abs(round2(sb.remainingBalance) - expectedRem) > TOLERANCE_PHP) {
          addFinding({
            code: 'FIN_SUBCONTRACT_REMAINING_BALANCE_VARIANCE',
            scenarios: ['Q18', 'Q20'],
            severity: 'CRITICAL',
            module: 'M08 Subcontracting',
            functionId: 'FN-021',
            dependencyChains: ['C10', 'C16'],
            projectId: sc.projectId,
            expected: expectedRem,
            actual: round2(sb.remainingBalance),
            variancePhp: round2(Number(sb.remainingBalance) - expectedRem),
            detail: `SubcontractBilling ${sb.billingNumber} remainingBalance (${sb.remainingBalance}) != netPayable (${sb.netPayable}) - paidSum (${sb.paidSum})`,
          });
        }
        if (Number(sb.paidSum || 0) > 0 && Number(sb.ledgerCount || 0) === 0) {
          addFinding({
            code: 'FIN_SUBCONTRACT_MISSING_COST_LEDGER_POSTING',
            scenarios: ['Q39'],
            severity: 'CRITICAL',
            module: 'M08 Subcontracting',
            functionId: 'FN-021',
            dependencyChains: ['C10', 'C16'],
            projectId: sc.projectId,
            expected: '>= 1 ProjectCostLedger row',
            actual: 0,
            variancePhp: round2(sb.paidSum),
            detail: `Paid SubcontractBilling ${sb.billingNumber} (PHP ${sb.paidSum}) lacks required downstream ProjectCostLedger posting`,
          });
        }
      }
    }

    // Check 9c: Completed-Project VO-Inclusive Final Billing & Closeout Obligation Guard (Q37, Q38)
    for (const p of data.projects || []) {
      if (p.status !== 'COMPLETED') continue;
      const projApprovedVo = round2(
        (data.variationOrders || [])
          .filter((v) => v.projectId === p.id && v.currentStatus === 'APPROVED')
          .reduce((s, v) => s + Number(v.netVariationAmount || 0), 0)
      );
      const expectedRevised = round2(Number(p.contractAmount || 0) + projApprovedVo);
      const billedGross = round2(
        (data.billings || [])
          .filter((b) => b.projectId === p.id)
          .reduce((s, b) => s + Number(b.grossBilling ?? b.currentBillingAmount ?? 0), 0)
      );
      if (Math.abs(billedGross - expectedRevised) > TOLERANCE_PHP) {
        addFinding({
          code: 'FIN_CLOSEOUT_APPROVED_VARIATION_OMITTED_FROM_BILLING',
          scenarios: ['Q37', 'Q38'],
          severity: 'CRITICAL',
          module: 'M16 Variation Orders / Project Closeout',
          functionId: 'FN-024',
          dependencyChains: ['C13', 'C14', 'C16'],
          projectId: p.id,
          expected: expectedRevised,
          actual: billedGross,
          variancePhp: round2(billedGross - expectedRevised),
          detail: `COMPLETED project "${p.name}" final billed gross (PHP ${billedGross}) disagrees with approved revised contract incl. VOs (PHP ${expectedRevised})`,
        });
      }
      const unpaidSub = round2(
        (data.subcontracts || [])
          .filter((sc) => sc.projectId === p.id)
          .flatMap((sc) => sc.billings || [])
          .reduce((s, sb) => s + Number(sb.remainingBalance || 0), 0)
      );
      if (unpaidSub > TOLERANCE_PHP) {
        addFinding({
          code: 'FIN_CLOSEOUT_UNRESOLVED_SUBCONTRACT_OBLIGATION',
          scenarios: ['Q38'],
          severity: 'CRITICAL',
          module: 'M08 Subcontracting / Project Closeout',
          functionId: 'FN-021',
          dependencyChains: ['C10', 'C16'],
          projectId: p.id,
          expected: 0,
          actual: unpaidSub,
          variancePhp: unpaidSub,
          detail: `COMPLETED project "${p.name}" still has PHP ${unpaidSub} unpaid subcontract AP balance`,
        });
      }
    }

    addCheck(
      'FIN-09_CONSOLIDATED_ROLLUP_SUBCONTRACT_EQUIPMENT_AND_ORPHANS',
      findings.length === before,
      `Consolidated original=PHP ${consolidatedContract.toLocaleString()}, VO=PHP ${consolidatedApprovedVo.toLocaleString()}, revised=PHP ${consolidatedRevised.toLocaleString()}, expenses=PHP ${consolidatedExpenses.toLocaleString()}, billed=PHP ${consolidatedBilledGross.toLocaleString()}, collected=PHP ${consolidatedCollected.toLocaleString()}`,
      {
        consolidatedContract,
        consolidatedApprovedVo,
        consolidatedRevised,
        consolidatedExpenses,
        consolidatedBilledGross,
        consolidatedCollected,
        subcontractPackages: data.subcontracts.length,
        equipmentUtilizationRows: data.equipmentUtil.length,
      }
    );
  }

  // --- CHECK 10: Cost-Layer Separation, Decomposed Master Materials, Benchmark & Profitability Integrity (Q46-Q55) ---
  {
    const hasCostLayerArrays =
      Array.isArray(data.agencyBaselines) ||
      Array.isArray(data.contractorTargets) ||
      Array.isArray(data.procurementBenchmarkItems);
    const before = findings.length;
    if (hasCostLayerArrays) {
      const workActRe = /^\s*(mobilization\s*(\/|and|&)?\s*preliminaries|trench\s+excavation|earthworks|drainage\s+installation|road\s+reinstatement(\s*(\/|and|&)\s*paving)?|manholes?\s*(\/|and|&)\s*structures?|structural\s+concrete|masonry\s*(\/|and|&)\s*partitions?|finishes\s*(\/|and|&)\s*testing(\s*(\/|and|&)\s*turnover)?|granular\s+bedding)\s*$/i;
      for (const p of data.projects || []) {
        const oracle = oracleBaselines[p.id];
        const projCanon = (data.canonicalResources || []).filter((c) => c.projectId === p.id);
        const projPrrs = (data.prrs || []).filter((pr) => pr.projectId === p.id);
        const projAde = (data.agencyBaselines || []).filter((a) => a.projectId === p.id);
        const projTargetsAll = (data.contractorTargets || []).filter((t) => t.projectId === p.id);
        const supersededIds = new Set(projTargetsAll.map((t) => t.supersedesId).filter(Boolean));
        const projTargets = projTargetsAll.filter((t) => !supersededIds.has(t.id));
        const projBench = (data.procurementBenchmarkItems || []).filter((b) => b.projectId === p.id);
        const projVos = (data.variationOrders || []).filter((v) => v.projectId === p.id && v.currentStatus === 'APPROVED');
        const voNetGross = round2(projVos.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0));
        const revGross = round2(Number(p.contractAmount || 0) + voNetGross);
        const vatRate = Number(p.vatRate ?? 12);
        const revExVat = vatRate > 0 ? round2(revGross / (1 + vatRate / 100)) : revGross;

        let origMmlTarget = 0;
        let revMmlTarget = 0;
        let origMmlAgency = 0;
        let revMmlAgency = 0;
        for (const c of projCanon) {
          if (workActRe.test(String(c.resourceDescription || ''))) {
            addFinding({
              code: 'NON_MATERIAL_ACTIVITY_CLASSIFIED_AS_INVENTORY',
              scenarios: ['Q47'],
              severity: 'HIGH',
              module: 'M03 Master Materials List',
              functionId: 'FN-005',
              dependencyChains: ['C03', 'C04'],
              projectId: p.id,
              expected: 'Physical material only',
              actual: c.resourceDescription,
              variancePhp: 0,
              detail: `Non-material work activity "${c.resourceDescription}" classified as canonical material resource`,
            });
          }
          const cPrrs = projPrrs.filter((pr) => pr.canonicalResourceId === c.id).sort((a, b) => (a.versionNumber || 1) - (b.versionNumber || 1));
          const v1 = cPrrs.find((pr) => (pr.versionNumber || 1) === 1) || cPrrs[0];
          const active = cPrrs.find((pr) => pr.id === c.activeApprovedPrId) || [...cPrrs].reverse().find((pr) => pr.status === 'APPROVED') || cPrrs[cPrrs.length - 1];
          const oq = Number(v1?.requiredQty ?? c.activeApprovedQty ?? 0);
          const rq = Number(active?.requiredQty ?? c.activeApprovedQty ?? 0);
          const aRate = Number(active?.benchmarkUnitCost ?? v1?.benchmarkUnitCost ?? 0);
          const tRate = Number(c.targetResourceUnitCost || aRate);
          origMmlAgency += oq * aRate;
          revMmlAgency += rq * aRate;
          origMmlTarget += oq * tRate;
          revMmlTarget += rq * tRate;
        }
        origMmlAgency = round2(origMmlAgency);
        revMmlAgency = round2(revMmlAgency);
        origMmlTarget = round2(origMmlTarget);
        revMmlTarget = round2(revMmlTarget);

        const adeTotal = round2(projAde.reduce((s, a) => s + Number(a.estimatedDirectCost || 0), 0));
        const targetTotal = round2(projTargets.reduce((s, t) => s + Number(t.targetTotalCost || 0), 0));
        const benchTotal = round2(projBench.reduce((s, b) => s + Number(b.totalCost || 0), 0));
        const matBearingWbs = projAde.filter((a) => Number(a.estimateMaterialCost || 0) > 0).length;

        if (revGross > 0 && Math.abs(revMmlTarget - revGross) <= Math.max(TOLERANCE_PHP, revGross * 0.005)) {
          addFinding({
            code: 'MML_EQUALS_CONTRACT_SELLING_PRICE',
            scenarios: ['Q46'],
            severity: 'CRITICAL',
            module: 'M03 Master Materials List',
            functionId: 'FN-005',
            dependencyChains: ['C03', 'C16'],
            projectId: p.id,
            expected: '< Revised Ex-VAT Contract',
            actual: revMmlTarget,
            variancePhp: round2(revMmlTarget - revExVat),
            detail: `Master Materials total (PHP ${revMmlTarget}) equals revised contract selling value (PHP ${revGross})`,
          });
        }
        if (matBearingWbs > 1 && projCanon.length <= 1) {
          addFinding({
            code: 'INCOMPLETE_RESOURCE_DECOMPOSITION',
            scenarios: ['Q48'],
            severity: 'CRITICAL',
            module: 'M03 Master Materials List',
            functionId: 'FN-005',
            dependencyChains: ['C03', 'C04'],
            projectId: p.id,
            expected: `>= ${matBearingWbs} decomposed materials`,
            actual: projCanon.length,
            variancePhp: 0,
            detail: `Project has ${matBearingWbs} material-bearing WBS items but only ${projCanon.length} canonical material resource(s)`,
          });
        }
        if (Math.abs(voNetGross) > TOLERANCE_PHP && Math.abs(round2(revMmlTarget - origMmlTarget) - voNetGross) <= TOLERANCE_PHP) {
          addFinding({
            code: 'INCONSISTENT_VO_COST_TREATMENT',
            scenarios: ['Q49'],
            severity: 'CRITICAL',
            module: 'M16 Variation Orders / MML',
            functionId: 'FN-024',
            dependencyChains: ['C03', 'C14'],
            projectId: p.id,
            expected: 'Decomposed material VO delta != client selling VO delta',
            actual: round2(revMmlTarget - origMmlTarget),
            variancePhp: round2(revMmlTarget - origMmlTarget),
            detail: `Materials VO delta (${round2(revMmlTarget - origMmlTarget)}) copied client VO selling value (${voNetGross})`,
          });
        }
        if (projCanon.length > 0 && projBench.length === 0) {
          addFinding({
            code: 'MISSING_PROCUREMENT_BENCHMARK',
            scenarios: ['Q50'],
            severity: 'HIGH',
            module: 'M04 Procurement Benchmark',
            functionId: 'FN-006',
            dependencyChains: ['C03', 'C04'],
            projectId: p.id,
            expected: '>= 1 ProcurementBenchmarkItem',
            actual: 0,
            variancePhp: origMmlTarget,
            detail: `Active project has ${projCanon.length} canonical materials but 0 ProcurementBenchmarkItem rows`,
          });
        }
        if (oracle) {
          if (projAde.length === 0 || Math.abs(adeTotal - oracle.agencyDirectEstimate) > TOLERANCE_PHP) {
            addFinding({
              code: 'FIN_AGENCY_DIRECT_ESTIMATE_VARIANCE',
              scenarios: ['Q48'],
              severity: 'CRITICAL',
              module: 'M03 Agency Direct Estimate',
              functionId: 'FN-004',
              dependencyChains: ['C02', 'C03'],
              projectId: p.id,
              expected: oracle.agencyDirectEstimate,
              actual: adeTotal,
              variancePhp: round2(adeTotal - oracle.agencyDirectEstimate),
              detail: `${oracle.code} UboqAgencyEstimateBaseline total (PHP ${adeTotal}) != MasterOracle ADE (PHP ${oracle.agencyDirectEstimate})`,
            });
          }
          if (projTargets.length === 0 || Math.abs(targetTotal - oracle.contractorFullCostTarget) > TOLERANCE_PHP) {
            addFinding({
              code: 'MISSING_CONTRACTOR_TARGET_COST',
              scenarios: ['Q51'],
              severity: 'CRITICAL',
              module: 'M07 Profitability / Contractor Target',
              functionId: 'FN-014',
              dependencyChains: ['C03', 'C16'],
              projectId: p.id,
              expected: oracle.contractorFullCostTarget,
              actual: targetTotal,
              variancePhp: round2(targetTotal - oracle.contractorFullCostTarget),
              detail: `${oracle.code} UboqContractorTargetBudget total (PHP ${targetTotal}) != MasterOracle Full-Cost Target (PHP ${oracle.contractorFullCostTarget})`,
            });
          }
          if (oracle.expectedMaterialCount && projCanon.length !== oracle.expectedMaterialCount) {
            addFinding({
              code: 'INCOMPLETE_RESOURCE_DECOMPOSITION',
              scenarios: ['Q48'],
              severity: 'CRITICAL',
              module: 'M03 Master Materials List',
              functionId: 'FN-005',
              dependencyChains: ['C03', 'C04'],
              projectId: p.id,
              expected: oracle.expectedMaterialCount,
              actual: projCanon.length,
              variancePhp: 0,
              detail: `${oracle.code} canonical material count (${projCanon.length}) != expected V1.1 count (${oracle.expectedMaterialCount})`,
            });
          }
          if (oracle.revisedMmlTarget && Math.abs(revMmlTarget - oracle.revisedMmlTarget) > TOLERANCE_PHP) {
            addFinding({
              code: 'FIN_REVISED_MML_TARGET_VARIANCE',
              scenarios: ['Q46', 'Q49'],
              severity: 'CRITICAL',
              module: 'M03 Master Materials List',
              functionId: 'FN-005',
              dependencyChains: ['C03', 'C04'],
              projectId: p.id,
              expected: oracle.revisedMmlTarget,
              actual: revMmlTarget,
              variancePhp: round2(revMmlTarget - oracle.revisedMmlTarget),
              detail: `${oracle.code} Revised MML Target total (PHP ${revMmlTarget}) != MasterOracle (PHP ${oracle.revisedMmlTarget})`,
            });
          }
          if (oracle.originalMmlTarget && Math.abs(benchTotal - oracle.originalMmlTarget) > TOLERANCE_PHP) {
            addFinding({
              code: 'FIN_PROCUREMENT_BENCHMARK_VARIANCE',
              scenarios: ['Q50'],
              severity: 'CRITICAL',
              module: 'M04 Procurement Benchmark',
              functionId: 'FN-006',
              dependencyChains: ['C03', 'C04'],
              projectId: p.id,
              expected: oracle.originalMmlTarget,
              actual: benchTotal,
              variancePhp: round2(benchTotal - oracle.originalMmlTarget),
              detail: `${oracle.code} ProcurementBenchmarkItem sum (PHP ${benchTotal}) != MasterOracle original target benchmark (PHP ${oracle.originalMmlTarget})`,
            });
          }
        }
      }
      addCheck(
        'FIN-10_COST_LAYERS_MML_BENCHMARK_AND_PROFITABILITY_INTEGRITY',
        findings.length === before,
        `Verified separated cost layers (ADE, Contractor Full-Cost Target, Decomposed Physical MML, Procurement Benchmark, Post-VO Resource Budgets) across ${(data.projects || []).length} project(s)`,
        {
          agencyBaselines: (data.agencyBaselines || []).length,
          contractorTargets: (data.contractorTargets || []).length,
          procurementBenchmarkItems: (data.procurementBenchmarkItems || []).length,
          canonicalResources: (data.canonicalResources || []).length,
        }
      );
    }
  }

  const totalUnexplainedVariancePhp = round2(
    findings.reduce((s, f) => s + Math.abs(Number(f.variancePhp || 0)), 0)
  );
  const passedChecks = checks.filter((c) => c.status === 'PASS').length;

  return {
    checkedAt: new Date().toISOString(),
    dbContainer,
    dbName,
    verdict: findings.length === 0 ? 'PASS' : 'FAIL',
    passedChecks,
    totalChecks: checks.length,
    findingCount: findings.length,
    totalUnexplainedVariancePhp,
    checks,
    findings,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const getArg = (flag, fb) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fb;
  };
  const res = reconcileFinancialAndInventory({
    dbContainer: getArg('--db-container', DEFAULT_CONTAINER),
    dbName: getArg('--db-name', DEFAULT_DB),
  });
  console.log(JSON.stringify(res, null, 2));
  if (res.verdict !== 'PASS') process.exit(1);
}
