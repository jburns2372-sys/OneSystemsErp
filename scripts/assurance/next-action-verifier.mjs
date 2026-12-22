#!/usr/bin/env node
/**
 * OneSystemsERP Mandatory Next-Action, Handoff Visibility & Stalled-Workflow Verifier
 * Section 62.16 (Section 5 & Q01, Q02, Q07, Q08, Q09, Q10, Q26, Q28)
 *
 * Verifies every non-terminal business transaction has an authorized next action,
 * eligible assigned actor, receiving role visibility, required supporting documents,
 * and clean distinction between terminal states, valid business waiting states, and defects.
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEFAULT_CONTAINER = 'oserp-training-v11-pg18';
const DEFAULT_DB = 'oserp_training_v11_reference';

function runSqlJson({ dbContainer = DEFAULT_CONTAINER, dbName = DEFAULT_DB, sql }) {
  const raw = execFileSync(
    'docker',
    ['exec', '-i', '-u', 'postgres', dbContainer, 'psql', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-d', dbName],
    { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  ).trim();
  return raw ? JSON.parse(raw) : null;
}

export function verifyNextActions({
  dbContainer = DEFAULT_CONTAINER,
  dbName = DEFAULT_DB,
} = {}) {
  const sql = `
    SELECT json_build_object(
      'projects', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, name, status, "boqLocked", "consolidatedBOQLocked" FROM public."Project" ORDER BY id
      ) t), '[]'::json),

      'users', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, email, role, status FROM public."User"
      ) t), '[]'::json),

      'assignments', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT "userId", "projectId", "projectRole", "accessLevel", "assignmentStatus"
        FROM public."ProjectUserAssignment"
      ) t), '[]'::json),

      'rolePerms', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT r."roleCode" AS "roleName", rp."moduleId", rp."moduleName",
               rp."canView", rp."canCreate", rp."canEditDraft", rp."canSubmit",
               rp."canReview", rp."canRecommend", rp."canApprove", rp."canReleasePayment",
               rp."canDownloadAttachment"
        FROM public."RolePermission" rp
        JOIN public."Role" r ON r.id = rp."roleId"
      ) t), '[]'::json),

      'snapshots', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", "versionNumber", status, "canonicalHash", "sourceDocumentId"
        FROM public."UboqOperationalSnapshot"
      ) t), '[]'::json),

      'materialRequests', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "mrNumber", status, "projectId", "requesterId", "preparerId", "approverId",
               (SELECT COUNT(*)::int FROM public."CanvassForm" cf WHERE cf."mrId" = mr.id) AS "canvassCount"
        FROM public."MaterialRequest" mr
      ) t), '[]'::json),

      'canvassForms', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "canvassNumber", status, "mrId", "projectId", "preparedById", "recommendedSupplierId",
               (SELECT COUNT(*)::int FROM public."PurchaseOrder" po WHERE po."canvassFormId" = cf.id) AS "poCount"
        FROM public."CanvassForm" cf
      ) t), '[]'::json),

      'purchaseOrders', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT po.id, po."poNumber", po.status, po."mrId", po."canvassFormId", po."preparerId", po."approverId",
               mr."projectId" AS "projectId",
               (SELECT COUNT(*)::int FROM public."Delivery" d WHERE d."poId" = po.id) AS "deliveryCount"
        FROM public."PurchaseOrder" po
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
      ) t), '[]'::json),

      'deliveries', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT d.id, d."receiptNumber", d.status, d."poId", d."receivedById", d."approverId",
               d."hasProof", d."proofFileUrl", mr."projectId" AS "projectId"
        FROM public."Delivery" d
        LEFT JOIN public."PurchaseOrder" po ON po.id = d."poId"
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
      ) t), '[]'::json),

      'accountsPayable', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT ap.id, ap."voucherNumber", ap.status, ap.amount, ap."paidAmount", mr."projectId" AS "projectId"
        FROM public."AccountsPayable" ap
        LEFT JOIN public."PurchaseOrder" po ON po.id = ap."poId"
        LEFT JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
      ) t), '[]'::json),

      'paymentRequests', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "payableId", "projectId", status, "preparedById", "submittedById", "approvedById", "releasedById"
        FROM public."PaymentIssuanceRequest"
      ) t), '[]'::json),

      'billings', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "billingNumber", status, "projectId", "preparedById", "approvedById"
        FROM public."Billing"
      ) t), '[]'::json),

      'variationOrders', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "voNumber", "currentStatus", "projectId", "requestedById"
        FROM public."VariationOrder"
      ) t), '[]'::json),

      'schedules', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "projectId", status, "workflowStatus", "lockedBOQChecksum"
        FROM public."ProjectSchedule"
      ) t), '[]'::json),

      'payrolls', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, "payrollBatchNumber", status, "projectId", "createdById", "approvedById"
        FROM public."PayrollPeriod"
      ) t), '[]'::json),

      'subcontractPackages', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT sp.id, sp."packageNumber", sp.status, sp."projectId", sp."isLocked",
               (SELECT COUNT(*)::int FROM public."SubcontractBilling" sb WHERE sb."packageId" = sp.id) AS "billingCount"
        FROM public."SubcontractPackage" sp
      ) t), '[]'::json),

      'subcontractBillings', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT sb.id, sb."billingNumber", sb.status, sb."paymentStatus", sb."approvalStatus",
               sb."projectId", sb."netPayable", sb."remainingBalance"
        FROM public."SubcontractBilling" sb
      ) t), '[]'::json),

      'docsByProject', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT "projectId", COUNT(*)::int AS "docCount",
               COUNT(*) FILTER (WHERE "storageUri" IS NULL OR "storageUri" = '' OR "sha256Hash" IS NULL OR "sha256Hash" = '')::int AS "brokenDocs"
        FROM public."UboqSourceDocument"
        WHERE "documentRole" NOT LIKE '%:REVIEW_REVISION:%'
        GROUP BY "projectId"
      ) t), '[]'::json)
    );
  `;

  const data = runSqlJson({ dbContainer, dbName, sql });
  const findings = [];
  const transitions = [];

  const activeUsers = new Map(data.users.filter((u) => String(u.status || '').toUpperCase() === 'ACTIVE').map((u) => [u.id, u]));

  function hasRolePerm(roleName, moduleKey, field) {
    if (roleName === 'SUPER_ADMIN') return true;
    const p = data.rolePerms.find(
      (rp) =>
        rp.roleName === roleName &&
        (rp.moduleId === moduleKey || rp.moduleName === moduleKey)
    );
    return Boolean(p && p[field]);
  }

  function eligibleProjectActors(projectId, moduleKey, field, excludeUserId = null) {
    const out = [];
    for (const a of data.assignments) {
      if (a.projectId !== projectId || String(a.assignmentStatus || '').toUpperCase() !== 'ACTIVE') continue;
      const u = activeUsers.get(a.userId);
      if (!u) continue;
      if (excludeUserId && u.id === excludeUserId) continue;
      if (hasRolePerm(u.role, moduleKey, field)) {
        out.push({ userId: u.id, email: u.email, role: u.role });
      }
    }
    return out;
  }

  function recordTransition(tx) {
    transitions.push(tx);
  }
  function addFinding(f) {
    findings.push(f);
  }

  // 1. Project Discovery & BOQ Persistence Checks (Q01, Q02, Q26)
  for (const p of data.projects) {
    const activeAssigned = data.assignments.filter(
      (a) => a.projectId === p.id && String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE' && activeUsers.has(a.userId)
    );
    const directors = activeAssigned.filter((a) => activeUsers.get(a.userId)?.role === 'PROJECT_DIRECTOR');
    if (activeAssigned.length === 0 || directors.length === 0) {
      addFinding({
        code: 'NAV_ASSIGNED_PROJECT_DISAPPEARED',
        scenarios: ['Q01'],
        severity: 'CRITICAL',
        module: 'M01 Dashboard / M03 Projects',
        functionId: 'FN-001',
        dependencyChains: ['C01', 'C17'],
        projectId: p.id,
        detail: `Project "${p.name}" has ${activeAssigned.length} active assignments (${directors.length} Director) — invisible in assigned navigation`,
      });
    }

    const approvedSnaps = data.snapshots.filter((s) => s.projectId === p.id && s.status === 'APPROVED');
    if (p.boqLocked && (approvedSnaps.length === 0 || approvedSnaps.some((s) => !s.canonicalHash))) {
      addFinding({
        code: 'BOQ_CUSTOMIZATION_OR_SNAPSHOT_NOT_PERSISTED',
        scenarios: ['Q02'],
        severity: 'CRITICAL',
        module: 'M03 Projects & Universal BOQ',
        functionId: 'FN-004',
        dependencyChains: ['C02'],
        projectId: p.id,
        detail: `Locked BOQ project "${p.name}" is missing an APPROVED UboqOperationalSnapshot with persisted canonicalHash`,
      });
    }

    const docInfo = data.docsByProject.find((d) => d.projectId === p.id);
    if (!docInfo || docInfo.docCount === 0 || docInfo.brokenDocs > 0) {
      addFinding({
        code: 'DOC_VAULT_REFERENCE_INACCESSIBLE',
        scenarios: ['Q26'],
        severity: 'CRITICAL',
        module: 'M15 Documents',
        functionId: 'FN-026',
        dependencyChains: ['C02', 'C04'],
        projectId: p.id,
        detail: `Project "${p.name}" has ${docInfo?.docCount || 0} docs with ${docInfo?.brokenDocs || 0} broken storageUri/sha256Hash references`,
      });
    }
  }

  // 2. Material Requests (Q07: MR visibility to Purchasing + next approver)
  for (const mr of data.materialRequests) {
    const purchasingViewers = eligibleProjectActors(mr.projectId, 'MATERIAL_REQUEST', 'canView').filter((a) =>
      ['PURCHASING_OFFICER', 'PROJECT_MANAGER', 'PROJECT_DIRECTOR'].includes(a.role)
    );
    const purchasingRolePresent = purchasingViewers.some((a) => a.role === 'PURCHASING_OFFICER');
    const isTerminal = ['COMPLETED', 'REJECTED', 'CANCELLED', 'PO_ISSUED'].includes(mr.status);

    if (!isTerminal && !purchasingRolePresent) {
      addFinding({
        code: 'NEXT_ACTION_MR_INVISIBLE_TO_PURCHASING',
        scenarios: ['Q07'],
        severity: 'CRITICAL',
        module: 'M04 Material Requests',
        functionId: 'FN-009',
        dependencyChains: ['C04', 'C05'],
        projectId: mr.projectId,
        transactionId: mr.id,
        detail: `MaterialRequest ${mr.mrNumber} (${mr.status}) has 0 assigned PURCHASING_OFFICER actors with MATERIAL_REQUEST.canView`,
      });
    }
    if (mr.approverId && (mr.approverId === mr.requesterId || mr.approverId === mr.preparerId)) {
      addFinding({
        code: 'AUTH_PROHIBITED_SELF_APPROVAL',
        scenarios: ['Q28'],
        severity: 'CRITICAL',
        module: 'M04 Material Requests',
        functionId: 'FN-009',
        dependencyChains: ['C04'],
        projectId: mr.projectId,
        transactionId: mr.id,
        detail: `MaterialRequest ${mr.mrNumber} was self-approved by requester/preparer ${mr.approverId}`,
      });
    }
    recordTransition({
      entity: 'MaterialRequest',
      id: mr.id,
      ref: mr.mrNumber,
      projectId: mr.projectId,
      state: mr.status,
      classification: isTerminal ? 'TERMINAL' : purchasingRolePresent ? 'VALID_WAITING_OR_NEXT_ACTION_READY' : 'STALLED_OR_BROKEN',
      nextRole: isTerminal ? null : 'PURCHASING_OFFICER / PROJECT_MANAGER',
      eligibleActors: purchasingViewers.length,
    });
  }

  // 3. Canvassing (Q08: endorsement stalls; Q09: approved canvass cannot generate PO)
  for (const cf of data.canvassForms) {
    const isTerminal = ['CANCELLED', 'REJECTED'].includes(cf.status) || cf.poCount > 0;
    const approvers = eligibleProjectActors(cf.projectId, 'PROCUREMENT', 'canApprove', cf.preparedById);
    const poCreators = eligibleProjectActors(cf.projectId, 'PURCHASE_ORDER', 'canCreate');

    if (['DRAFT', 'PENDING', 'FOR_APPROVAL', 'ENDORSED', 'SUBMITTED'].includes(cf.status)) {
      if (!cf.recommendedSupplierId && ['ENDORSED', 'FOR_APPROVAL', 'SUBMITTED'].includes(cf.status)) {
        addFinding({
          code: 'NEXT_ACTION_CANVASS_ENDORSEMENT_STALLED',
          scenarios: ['Q08'],
          severity: 'CRITICAL',
          module: 'M05 Procurement / Canvassing',
          functionId: 'FN-010',
          dependencyChains: ['C05'],
          projectId: cf.projectId,
          transactionId: cf.id,
          detail: `CanvassForm ${cf.canvassNumber} (${cf.status}) has no recommendedSupplierId — endorsement stalled`,
        });
      }
      if (approvers.length === 0) {
        addFinding({
          code: 'NEXT_ACTION_CANVASS_ENDORSEMENT_STALLED',
          scenarios: ['Q08'],
          severity: 'CRITICAL',
          module: 'M05 Procurement / Canvassing',
          functionId: 'FN-010',
          dependencyChains: ['C05'],
          projectId: cf.projectId,
          transactionId: cf.id,
          detail: `CanvassForm ${cf.canvassNumber} (${cf.status}) has 0 eligible independent approvers with CANVASSING.canApprove`,
        });
      }
    }
    if (cf.status === 'APPROVED' && cf.poCount === 0) {
      if (poCreators.length === 0 || !cf.recommendedSupplierId) {
        addFinding({
          code: 'NEXT_ACTION_APPROVED_CANVASS_CANNOT_GENERATE_PO',
          scenarios: ['Q09'],
          severity: 'CRITICAL',
          module: 'M05 Procurement / Purchase Orders',
          functionId: 'FN-010',
          dependencyChains: ['C05'],
          projectId: cf.projectId,
          transactionId: cf.id,
          detail: `Approved CanvassForm ${cf.canvassNumber} cannot generate PO (poCreators=${poCreators.length}, recommendedSupplierId=${cf.recommendedSupplierId})`,
        });
      }
    }
    recordTransition({
      entity: 'CanvassForm',
      id: cf.id,
      ref: cf.canvassNumber,
      projectId: cf.projectId,
      state: cf.status,
      classification: isTerminal ? 'TERMINAL' : 'VALID_WAITING_OR_NEXT_ACTION_READY',
      nextRole: cf.status === 'APPROVED' ? 'PURCHASING_OFFICER (Create PO)' : 'PROJECT_DIRECTOR (Approve Canvass)',
      eligibleActors: cf.status === 'APPROVED' ? poCreators.length : approvers.length,
    });
  }

  // 4. Purchase Orders (Q10: Approved PO missing from Materials Delivery — must have non-SUPER_ADMIN operational receiver!)
  for (const po of data.purchaseOrders) {
    const receivers = eligibleProjectActors(po.projectId, 'DELIVERY_RECEIVING', 'canCreate').filter((a) => a.role !== 'SUPER_ADMIN');
    const isTerminal = ['DELIVERED', 'COMPLETED', 'CANCELLED', 'REJECTED'].includes(po.status);
    if (['APPROVED', 'PARTIALLY_DELIVERED'].includes(po.status)) {
      if (!po.projectId || receivers.length === 0) {
        addFinding({
          code: 'NEXT_ACTION_APPROVED_PO_MISSING_IN_RECEIVING',
          scenarios: ['Q10'],
          severity: 'CRITICAL',
          module: 'M06 Inventory & Deliveries',
          functionId: 'FN-011',
          dependencyChains: ['C05', 'C06'],
          projectId: po.projectId,
          transactionId: po.id,
          detail: `Approved PO ${po.poNumber} has 0 eligible operational receiving actors (excluding SUPER_ADMIN) with DELIVERY_RECEIVING.canCreate (projectId=${po.projectId})`,
        });
      }
    }
    if (po.approverId && po.preparerId && po.approverId === po.preparerId) {
      addFinding({
        code: 'AUTH_PROHIBITED_SELF_APPROVAL',
        scenarios: ['Q28'],
        severity: 'CRITICAL',
        module: 'M05 Procurement / Purchase Orders',
        functionId: 'FN-010',
        dependencyChains: ['C05'],
        projectId: po.projectId,
        transactionId: po.id,
        detail: `PO ${po.poNumber} was self-approved by preparer ${po.preparerId}`,
      });
    }
    recordTransition({
      entity: 'PurchaseOrder',
      id: po.id,
      ref: po.poNumber,
      projectId: po.projectId,
      state: po.status,
      classification: isTerminal ? 'TERMINAL' : receivers.length > 0 ? 'VALID_WAITING_OR_NEXT_ACTION_READY' : 'STALLED_OR_BROKEN',
      nextRole: isTerminal ? null : 'WAREHOUSEMAN (Receive Delivery)',
      eligibleActors: receivers.length,
    });
  }

  // 5. Payment Issuance Requests & Payables (OBS-PERM-01 SoD & next approver)
  for (const pir of data.paymentRequests) {
    const isTerminal = ['RELEASED', 'REJECTED', 'CANCELLED'].includes(pir.status);
    const approvers = eligibleProjectActors(pir.projectId, 'PAYMENT_ISSUANCE', 'canApprove', pir.preparedById);
    if (['DRAFT', 'SUBMITTED', 'APPROVED'].includes(pir.status) && approvers.length === 0) {
      addFinding({
        code: 'NEXT_ACTION_PAYMENT_REQUEST_NO_APPROVER',
        scenarios: ['Q16', 'Q28'],
        severity: 'CRITICAL',
        module: 'M07 Finance & Payables',
        functionId: 'FN-014',
        dependencyChains: ['C09'],
        projectId: pir.projectId,
        transactionId: pir.id,
        detail: `PaymentIssuanceRequest ${pir.id} (${pir.status}) has 0 eligible independent approvers`,
      });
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
        transactionId: pir.id,
        detail: `PaymentIssuanceRequest ${pir.id} self-approved/released by preparer ${pir.preparedById}`,
      });
    }
    recordTransition({
      entity: 'PaymentIssuanceRequest',
      id: pir.id,
      ref: pir.id,
      projectId: pir.projectId,
      state: pir.status,
      classification: isTerminal ? 'TERMINAL' : approvers.length > 0 ? 'VALID_WAITING_OR_NEXT_ACTION_READY' : 'STALLED_OR_BROKEN',
      nextRole: isTerminal ? null : 'PROJECT_DIRECTOR (Independent Approve/Release)',
      eligibleActors: approvers.length,
    });
  }

  // 6. Billings, Payrolls, VOs, Schedules (classify terminal vs valid waiting/external cleanly!)
  for (const b of data.billings) {
    recordTransition({
      entity: 'Billing',
      id: b.id,
      ref: b.billingNumber,
      projectId: b.projectId,
      state: b.status,
      classification: b.status === 'PAID' ? 'TERMINAL' : 'VALID_WAITING_OR_NEXT_ACTION_READY',
      nextRole: b.status === 'PAID' ? null : 'FINANCE_OFFICER (Record Client Collection)',
      eligibleActors: eligibleProjectActors(b.projectId, 'FINANCE', 'canView').length,
    });
  }
  for (const pp of data.payrolls) {
    recordTransition({
      entity: 'PayrollPeriod',
      id: pp.id,
      ref: pp.payrollBatchNumber,
      projectId: pp.projectId,
      state: pp.status,
      classification: pp.status === 'RELEASED' ? 'TERMINAL' : 'VALID_WAITING_EXTERNAL_DEPENDENCY',
      nextRole: pp.status === 'RELEASED' ? null : 'EXTERNAL_EMPLOYER_BANK_AUTHORITY (FN-022)',
      eligibleActors: eligibleProjectActors(pp.projectId, 'PAYROLL', 'canView').length,
    });
  }

  // 7. Subcontract Packages & Billings (Section 62.18)
  for (const sp of data.subcontractPackages || []) {
    const isTerminal = sp.status === 'APPROVED' || sp.status === 'CLOSED';
    const approvers = eligibleProjectActors(sp.projectId, 'SUBCONTRACTING', 'canApprove');
    if (!isTerminal && approvers.length === 0) {
      addFinding({
        code: 'NEXT_ACTION_SUBCONTRACT_PACKAGE_NO_APPROVER',
        scenarios: ['Q32'],
        severity: 'CRITICAL',
        module: 'M08 Subcontracting',
        functionId: 'FN-021',
        dependencyChains: ['C10'],
        projectId: sp.projectId,
        transactionId: sp.id,
        detail: `SubcontractPackage ${sp.packageNumber} (${sp.status}) has 0 eligible approvers with SUBCONTRACTING.canApprove`,
      });
    }
    recordTransition({
      entity: 'SubcontractPackage',
      id: sp.id,
      ref: sp.packageNumber,
      projectId: sp.projectId,
      state: sp.status,
      classification: isTerminal ? 'TERMINAL' : approvers.length > 0 ? 'VALID_WAITING_OR_NEXT_ACTION_READY' : 'STALLED_OR_BROKEN',
      nextRole: isTerminal ? null : 'PROJECT_DIRECTOR (Approve Subcontract Package)',
      eligibleActors: approvers.length,
    });
  }
  for (const sb of data.subcontractBillings || []) {
    const isTerminal = sb.status === 'PAID' && Number(sb.remainingBalance || 0) <= 0.01;
    const payers = eligibleProjectActors(sb.projectId, 'PAYMENT_ISSUANCE', 'canApprove');
    recordTransition({
      entity: 'SubcontractBilling',
      id: sb.id,
      ref: sb.billingNumber,
      projectId: sb.projectId,
      state: `${sb.status}/${sb.paymentStatus}`,
      classification: isTerminal ? 'TERMINAL' : 'VALID_WAITING_OR_NEXT_ACTION_READY',
      nextRole: isTerminal ? null : 'FINANCE_OFFICER / PROJECT_DIRECTOR (Settle Remaining Balance)',
      eligibleActors: payers.length,
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    dbContainer,
    dbName,
    verdict: findings.length === 0 ? 'PASS' : 'FAIL',
    transitionsEvaluated: transitions.length,
    terminalCount: transitions.filter((t) => t.classification === 'TERMINAL').length,
    validWaitingCount: transitions.filter((t) => t.classification.startsWith('VALID_WAITING')).length,
    stalledOrBrokenCount: findings.length,
    findings,
    transitions,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const getArg = (flag, fb) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fb;
  };
  const res = verifyNextActions({
    dbContainer: getArg('--db-container', DEFAULT_CONTAINER),
    dbName: getArg('--db-name', DEFAULT_DB),
  });
  console.log(JSON.stringify(res, null, 2));
  if (res.verdict !== 'PASS') process.exit(1);
}
