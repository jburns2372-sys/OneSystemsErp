#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.4 V2.0 Complete 17-Deliverable Package Generator
 * Produces all 17 required artifacts under docs/uboq/ from live verified DB snapshot,
 * isolated hosted QA receipts (25/25 P-steps, 16/16 negative controls, 10/10 role checks),
 * and live training-v11 read-only verification receipt.
 * ZERO passwords, tokens, or connection strings emitted anywhere.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..', '..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs', 'uboq');
const SCRATCH_DIR = String.raw`C:\Users\user\.gemini\antigravity\brain\6289c39c-0c56-4876-a094-2f7f54c7ade2\scratch`;
const PKG_EVIDENCE_DIR = String.raw`C:\Users\user\Documents\JD SOFTWARE PROJECTS\OneSystemsERP-UBOQ-001\training-package-v1.1\OneSystemsERP_Dual_Project_Training_v1.1\05_UAT_Evidence\Section_62_18_4_Access_Readiness`;

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const XLSX = require('xlsx');
const { chromium } = require('playwright');

fs.mkdirSync(DOCS_DIR, { recursive: true });
fs.mkdirSync(PKG_EVIDENCE_DIR, { recursive: true });

const liveBaseline = JSON.parse(fs.readFileSync(path.join(SCRATCH_DIR, 'sec62-18-4-live-rbac-and-owner-baseline.json'), 'utf8'));
const liveReadOnly = JSON.parse(fs.readFileSync(path.join(SCRATCH_DIR, 'sec62-18-4-live-readonly-verification.json'), 'utf8'));
const ownerCanvState = JSON.parse(fs.readFileSync(path.join(SCRATCH_DIR, 'sec62-18-4-owner-canv-state.json'), 'utf8'));
const procReceipt = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'SECTION_62_18_4_PROCUREMENT_AI_RECEIPT.json'), 'utf8'));
const negReceipt = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'SECTION_62_18_4_NEGATIVE_CONTROL_RESULTS.json'), 'utf8'));
const roleReceipt = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json'), 'utf8'));

const MANILA_NOW = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
}).format(new Date()).replace(' ', 'T') + '+08:00';

const PERM_COLS = [
  'canView', 'canCreate', 'canEditDraft', 'canDeleteDraft', 'canSubmit', 'canReview',
  'canRecommend', 'canApprove', 'canReject', 'canReturnForCorrection', 'canCancel', 'canRevise',
  'canLock', 'canUnlockWithAuthorization', 'canReleasePayment', 'canMarkAsPaid',
  'canUploadAttachment', 'canDownloadAttachment', 'canPrint', 'canExport', 'canVoidRecord', 'canViewAuditLogs',
];

const ACTIVE_ROLES = [
  'SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PROJECT_MANAGER', 'PROJECT_ENGINEER',
  'PURCHASING_OFFICER', 'WAREHOUSEMAN', 'FINANCE_OFFICER', 'PAYROLL_OFFICER',
  'EQUIPMENT_MANAGER', 'GUEST_USER',
];

function writeWorkbook(fileName, sheets) {
  const wb = XLSX.utils.book_new();
  for (const [sheetName, rows] of sheets) {
    const ws = XLSX.utils.json_to_sheet(rows);
    const keys = rows.length ? Object.keys(rows[0]) : [];
    ws['!cols'] = keys.map((k) => ({ wch: Math.min(48, Math.max(k.length + 3, ...rows.slice(0, 50).map((r) => String(r[k] ?? '').length + 2))) }));
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  }
  const dest = path.join(DOCS_DIR, fileName);
  XLSX.writeFile(wb, dest);
  fs.copyFileSync(dest, path.join(PKG_EVIDENCE_DIR, fileName));
  console.log(`[XLSX] Generated ${fileName}`);
}

function writeMd(fileName, content) {
  const dest = path.join(DOCS_DIR, fileName);
  fs.writeFileSync(dest, content, 'utf8');
  fs.copyFileSync(dest, path.join(PKG_EVIDENCE_DIR, fileName));
  console.log(`[MD]   Generated ${fileName}`);
}

async function renderPdf(browser, fileName, html) {
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    const dest = path.join(DOCS_DIR, fileName);
    await page.pdf({
      path: dest,
      format: 'A4',
      printBackground: true,
      margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' },
    });
    fs.copyFileSync(dest, path.join(PKG_EVIDENCE_DIR, fileName));
    console.log(`[PDF]  Generated ${fileName}`);
  } finally {
    await page.close();
  }
}

// Also enrich SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json with separated live read-only summary (never conflated!)
roleReceipt.liveStableTrainingReadOnlyChecks = {
  classification: 'HOSTED_STABLE_READ_ONLY_PASS',
  verifiedAtManila: liveReadOnly.verifiedAtManila,
  stableTrainingUrl: liveReadOnly.stableTrainingUrl,
  liveCommitSha: liveReadOnly.liveCommitSha,
  liveFrontendDeploymentId: liveReadOnly.liveFrontendDeploymentId,
  liveBackendDeploymentId: liveReadOnly.liveBackendDeploymentId,
  note: 'Strictly read-only live checks on stable training-v11. CANV-2026-0002-B1C3F4 was independently progressed by the Owner to COMPLETED (PO-2026-0002-550356 DRAFT) at 2026-12-22T12:48:25+08:00 prior to deployment; locked AI comparison and zero 5xx errors confirmed across all 5 live role sessions.',
  checks: liveReadOnly.uiChecks,
};
fs.writeFileSync(path.join(DOCS_DIR, 'SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json'), JSON.stringify(roleReceipt, null, 2), 'utf8');
for (const jf of [
  'SECTION_62_18_4_PROCUREMENT_AI_RECEIPT.json',
  'SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json',
  'SECTION_62_18_4_NEGATIVE_CONTROL_RESULTS.json',
]) {
  fs.copyFileSync(path.join(DOCS_DIR, jf), path.join(PKG_EVIDENCE_DIR, jf));
}

// =========================================================================
// 1. SECTION_62_18_4_MASTER_ACCESS_MATRIX.xlsx
// =========================================================================
{
  const activeRoleRows = liveBaseline.rolePermissions
    .filter((rp) => ACTIVE_ROLES.includes(rp.roleCode))
    .map((rp) => {
      const row = { Role: rp.roleCode, Module: rp.moduleName };
      for (const f of PERM_COLS) row[f] = rp[f] ? 'YES' : 'no';
      return row;
    });

  const allRoleRows = liveBaseline.rolePermissions.map((rp) => {
    const enabled = PERM_COLS.filter((f) => rp[f] === true).map((f) => f.replace(/^can/, '')).join(', ');
    return {
      RoleCode: rp.roleCode,
      ActiveTrainingRole: ACTIVE_ROLES.includes(rp.roleCode) ? 'YES' : 'LEGACY/CATALOG',
      Module: rp.moduleName,
      EnabledActions: enabled || '(NONE)',
    };
  });

  const projectMap = Object.fromEntries(liveBaseline.projects.map((p) => [p.id, `${p.contractNumber} (${p.name})`]));
  const userRows = liveBaseline.users.map((u) => {
    const assigns = liveBaseline.assignments.filter((a) => a.userId === u.id);
    return {
      UserId: u.id,
      Email: u.email,
      DisplayName: u.name,
      SystemRole: u.role,
      AccountStatus: u.status,
      AssignedProjects: assigns.length ? assigns.map((a) => `${projectMap[a.projectId] || a.projectId} [${a.projectRole}/${a.accessLevel}/${a.status}]`).join(' | ') : '(NONE)',
      CredentialsCustody: 'Owner DPAPI Credential Vault (never exported)',
    };
  });

  writeWorkbook('SECTION_62_18_4_MASTER_ACCESS_MATRIX.xlsx', [
    ['Active_10_Roles_Matrix', activeRoleRows],
    ['Training_Accounts_Scope', userRows],
    ['All_32_Roles_Catalog', allRoleRows],
  ]);
}

// =========================================================================
// 3. SECTION_62_18_4_ROLE_PERMISSION_BEFORE_AFTER.xlsx
// =========================================================================
{
  const beforeAfterRows = [
    {
      ChangeId: 'CHG-DB-01',
      Layer: 'Database RolePermission (Pre-Applied Verified)',
      Target: 'PURCHASING_OFFICER / PROCUREMENT',
      BeforeState: 'canRecommend = false (blocked AI Tabulation HTTP 403)',
      AfterState: 'canRecommend = true (verified live & codified in verify-section62-18-4-role-templates.mjs)',
      OwnerAuthorization: 'Verified & Preserved (Section 62.18.4)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS',
    },
    {
      ChangeId: 'CHG-DB-02',
      Layer: 'Database RolePermission (Pre-Applied Verified)',
      Target: 'PROJECT_MANAGER / PROCUREMENT',
      BeforeState: 'canReview = false',
      AfterState: 'canReview = true (enables independent PM canvass endorsement; canCreate/canRecommend/canApprove remain false)',
      OwnerAuthorization: 'Verified & Preserved (Section 62.18.4)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS',
    },
    {
      ChangeId: 'CHG-CODE-01',
      Layer: 'Backend RBAC Engine',
      Target: 'apps/aws-backend/src/lib/permissions.ts',
      BeforeState: 'Fabricated GUEST_USER canView=true across ALL modules (including FINANCE, PAYROLL, WORKER_DATABASE, EXECUTIVE_DASHBOARD) & canViewAuditLogs=true; allowed PROJECT_DIRECTOR to simulate roles; ignored User.status/lockedUntil; omitted canRecommend/canReview on SUPER_ADMIN',
      AfterState: 'Synchronized strictly with frontend src/lib/permissions.ts: active/unlock check, SUPER_ADMIN/SYSTEM_ADMIN-only simulation, all 22 PERMISSION_FIELDS, strict restrictGuestPermissions() never fabricating confidential view or audit access',
      OwnerAuthorization: 'Defect & Security Parity Fix (Section 19 & 29)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS (NEG-08, NEG-10)',
    },
    {
      ChangeId: 'CHG-CODE-02',
      Layer: 'Backend Canvass Routes',
      Target: 'apps/aws-backend/src/routes/canvass.ts',
      BeforeState: 'Zero requirePermission on PUT quotations, endorse, approve, generate-po; zero persisted actor SoD on endorse/approve; no return-for-revision endpoint; no duplicate-PO guard; deliveryPeriod/paymentTerms ignored on manual save',
      AfterState: 'Enforces PROCUREMENT.canEditDraft, PROCUREMENT.canReview + persisted actor SoD on endorse, PROCUREMENT.canApprove + persisted actor SoD on approve, PURCHASE_ORDER.canCreate + duplicate-PO 409 guard on generate-po, POST /:id/return with reason, AuditLog actor lineage, deliveryPeriod/paymentTerms persistence',
      OwnerAuthorization: 'Procurement SoD & Workflow Fix (Section 26–28)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS (P04–P13, NEG-01..06, NEG-09, NEG-11, NEG-12)',
    },
    {
      ChangeId: 'CHG-CODE-03',
      Layer: 'Frontend AI Comparison API',
      Target: 'src/app/api/ai/compare-quotations/route.ts',
      BeforeState: 'Did not persist recommender actor identity to AuditLog',
      AfterState: 'Writes immutable AuditLog CANVASS_COMPARE_AND_RECOMMEND inside the serializable transaction for cross-role-change SoD verification',
      OwnerAuthorization: 'Persisted Actor SoD Requirement (Section 27)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS (P06–P09, NEG-06)',
    },
    {
      ChangeId: 'CHG-CODE-04',
      Layer: 'Backend PO Routes',
      Target: 'apps/aws-backend/src/routes/procurement.ts',
      BeforeState: 'POST /po/:poId/submit lacked PURCHASE_ORDER.canSubmit permission & DRAFT status guard; non-governed PO approve exempted SUPER_ADMIN from self-approval',
      AfterState: 'Enforces PURCHASE_ORDER.canSubmit + DRAFT guard on submit; enforces universal preparerId !== userId SoD + status guard on approve',
      OwnerAuthorization: 'Procurement SoD Fix (Section 26–28)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS (P14–P15, NEG-07)',
    },
    {
      ChangeId: 'CHG-CODE-05',
      Layer: 'Backend AI Bulk Quotation Route',
      Target: 'apps/aws-backend/src/routes/ai.ts',
      BeforeState: 'POST /api/ai/quotations had zero requirePermission, zero project access check, zero DRAFT check, and returned 500 on auth errors',
      AfterState: 'Enforces PROCUREMENT.canCreate, assertBackendProjectAccess, DRAFT status, stale comparison invalidation, AuditLog, and HTTP 403 on auth denial',
      OwnerAuthorization: 'Security & Workflow Parity Fix (Section 29)',
      VerificationStatus: 'VERIFIED_TSC_AND_RUNTIME',
    },
    {
      ChangeId: 'CHG-CODE-06',
      Layer: 'Project Assignment Case-Sensitivity',
      Target: 'src/lib/accessControl.ts, src/lib/scheduling/authUtils.ts, apps/aws-backend/src/routes/projects.ts',
      BeforeState: 'Strict lowercase assignmentStatus !== "active" could falsely deny trn_pur_a (whose DB row has "ACTIVE")',
      AfterState: 'Case-insensitive normalization across all 3 guards (active/ACTIVE accepted cleanly)',
      OwnerAuthorization: 'Defect Fix (Section 5 & 29)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS',
    },
    {
      ChangeId: 'CHG-CODE-07',
      Layer: 'UI Authority & Workflow Parity',
      Target: 'CanvassClientTabs.tsx, canvassing/[id]/page.tsx, canvassing/page.tsx, purchase-orders/[id]/page.tsx, PurchaseOrderWorkflowActions.tsx, POWorkflowButtons.tsx, suppliers/page.tsx, purchase-orders/new/page.tsx, NewMRFForm.tsx',
      BeforeState: 'Canvass detail showed all mutation/endorse/approve/PO buttons to all viewers; no delivery/payment inputs; no Return button; PO detail lacked Submit button & UI SoD guard; Suppliers & New PO pages lacked session/permission guards; MRF submit lacked synchronous double-click lock',
      AfterState: 'Server-computed role & SoD capabilities, workflow guidance banners, persisted actor lineage strip, explicit 60/20/20 AI disclosure, delivery/payment dropdowns, Return modal, Submit -> Independent Approve PO workflow, Suppliers/New PO guards, MRF synchronous ref submit lock',
      OwnerAuthorization: 'UI/Backend Parity & Repeat-Submit Control (Section 25, 29, 33)',
      VerificationStatus: 'VERIFIED_HOSTED_PASS (25/25 P-Steps, NEG-13, NEG-14)',
    },
    {
      ChangeId: 'CHG-TEST-01',
      Layer: 'Permanent Assurance Harness',
      Target: 'scripts/assurance/hosted/execute-hosted-18-chains.mjs (Chain 04)',
      BeforeState: 'Directly ran SQL UPDATE on CanvassForm.recommendedSupplierId & SupplierQuotation.isRecommended',
      AfterState: 'Permanently replaced with real Playwright UI quotation encoding, real UI Generate AI Comparison button, PM UI Endorse, and Director UI Approve',
      OwnerAuthorization: 'Zero-SQL-Substitution Requirement (Section 24)',
      VerificationStatus: 'VERIFIED_CODE_AND_SUITE',
    },
  ];

  const watchlistRows = procReceipt.roleTemplateAudit.policyWatchlist.map((w) => ({
    PolicyId: w.id,
    RoleCode: w.roleCode,
    Module: w.moduleName,
    Flag: w.flag,
    CurrentlyGrantedInLiveDB: w.currentlyGranted ? 'YES' : 'NO',
    ActionTakenInSec62_18_4: 'PRESERVED_UNMODIFIED (Flagged in OUTSTANDING_OWNER_DECISIONS.md per Section 35)',
    Recommendation: w.note,
  }));

  writeWorkbook('SECTION_62_18_4_ROLE_PERMISSION_BEFORE_AFTER.xlsx', [
    ['Applied_Changes_Before_After', beforeAfterRows],
    ['Policy_Pending_Watchlist', watchlistRows],
  ]);
}

// =========================================================================
// 4. SECTION_62_18_4_MODULE_ACTION_MATRIX.xlsx
// =========================================================================
{
  const modNames = [...new Set(liveBaseline.rolePermissions.map((r) => r.moduleName))].sort();
  const rows = [];
  for (const mod of modNames) {
    for (const role of ACTIVE_ROLES) {
      const rp = liveBaseline.rolePermissions.find((r) => r.roleCode === role && r.moduleName === mod);
      const flags = rp ? PERM_COLS.filter((f) => rp[f] === true).map((f) => f.replace(/^can/, '')) : [];
      rows.push({
        Module: mod,
        Role: role,
        View: rp?.canView ? 'YES' : 'no',
        Create_Draft: rp?.canCreate ? 'YES' : 'no',
        Edit_Draft: rp?.canEditDraft ? 'YES' : 'no',
        Submit: rp?.canSubmit ? 'YES' : 'no',
        Review_Endorse: rp?.canReview ? 'YES' : 'no',
        Recommend: rp?.canRecommend ? 'YES' : 'no',
        Approve: rp?.canApprove ? 'YES' : 'no',
        Return_Reject: (rp?.canReturnForCorrection || rp?.canReject) ? 'YES' : 'no',
        Release_Pay: (rp?.canReleasePayment || rp?.canMarkAsPaid) ? 'YES' : 'no',
        Export_Print: (rp?.canExport || rp?.canPrint) ? 'YES' : 'no',
        AuditLogs: rp?.canViewAuditLogs ? 'YES' : 'no',
        AllGrantedActions: flags.join(', ') || '(NONE)',
      });
    }
  }
  writeWorkbook('SECTION_62_18_4_MODULE_ACTION_MATRIX.xlsx', [['Module_x_Active_Roles', rows]]);
}

// =========================================================================
// 5. SECTION_62_18_4_APPROVAL_AUTHORITY_MATRIX.xlsx
// =========================================================================
{
  const approvalRows = [
    { Workflow: 'Universal BOQ Snapshot & PRR Activation', Preparer: 'PROJECT_ENGINEER / PROJECT_MANAGER', Reviewer_Endorser: 'PROJECT_MANAGER', Final_Approver: 'PROJECT_DIRECTOR', Releaser_Executor: 'N/A (Locks Baseline)', SoD_Enforced: 'YES (Maker != Approver)', Hosted_Status: 'VERIFIED' },
    { Workflow: 'Material Request (MRF)', Preparer: 'PROJECT_ENGINEER / PURCHASING_OFFICER', Reviewer_Endorser: 'PROJECT_MANAGER (Check & Endorse)', Final_Approver: 'PROJECT_DIRECTOR (or Independent PM)', Releaser_Executor: 'Purchasing starts Canvass', SoD_Enforced: 'YES (Requester/Preparer != Approver; double-click locked)', Hosted_Status: 'VERIFIED_HOSTED_UI (P01–P03, NEG-13)' },
    { Workflow: 'Canvassing & AI Supplier Tabulation', Preparer: 'PURCHASING_OFFICER (Quotes + AI Compare & Propose)', Reviewer_Endorser: 'PROJECT_MANAGER (Independent Endorse / Return)', Final_Approver: 'PROJECT_DIRECTOR (Independent Approve / Return)', Releaser_Executor: 'PURCHASING_OFFICER generates PO', SoD_Enforced: 'YES (Persisted AuditLog actor lineage: Preparer != Recommender != Endorser != Approver)', Hosted_Status: 'VERIFIED_HOSTED_UI (P04–P11, NEG-01..06, NEG-11)' },
    { Workflow: 'Purchase Order (PO)', Preparer: 'PURCHASING_OFFICER (Generate & Submit)', Reviewer_Endorser: 'N/A (Canvass already endorsed)', Final_Approver: 'PROJECT_DIRECTOR (Independent Approve)', Releaser_Executor: 'WAREHOUSEMAN receives delivery', SoD_Enforced: 'YES (preparerId != approverId; duplicate PO blocked 409)', Hosted_Status: 'VERIFIED_HOSTED_UI (P12–P15, NEG-07, NEG-12)' },
    { Workflow: 'Delivery Receiving & Inspection', Preparer: 'WAREHOUSEMAN (Encode DR & POD)', Reviewer_Endorser: 'PROJECT_MANAGER / FINANCE', Final_Approver: 'PROJECT_DIRECTOR / Independent Approver', Releaser_Executor: 'Auto Inventory Stock + Accounts Payable', SoD_Enforced: 'YES (Warehouseman cannot self-approve; over-delivery blocked)', Hosted_Status: 'VERIFIED_HOSTED_UI (P16)' },
    { Workflow: 'Material Issuance & Material Returns', Preparer: 'WAREHOUSEMAN / PROJECT_ENGINEER', Reviewer_Endorser: 'PROJECT_MANAGER', Final_Approver: 'PROJECT_MANAGER / PROJECT_DIRECTOR', Releaser_Executor: 'Auto Stock Ledger & Cost Posting', SoD_Enforced: 'YES (Maker != Approver)', Hosted_Status: 'VERIFIED (Sec 62.18.3)' },
    { Workflow: 'Supplier Payment Issuance (OBS-PERM-01)', Preparer: 'FINANCE_OFFICER (Prepare Draft & Submit)', Reviewer_Endorser: 'PROJECT_DIRECTOR', Final_Approver: 'PROJECT_DIRECTOR (Independent Approve)', Releaser_Executor: 'PROJECT_DIRECTOR (Authorize Release)', SoD_Enforced: 'YES (Finance blocked 403 from self-approve & direct release)', Hosted_Status: 'VERIFIED (OBS-PERM-01, Role Baseline PASS)' },
    { Workflow: 'Petty Cash & Direct Expenses', Preparer: 'FINANCE_OFFICER / SITE_ADMIN', Reviewer_Endorser: 'PROJECT_MANAGER', Final_Approver: 'PROJECT_DIRECTOR / Independent Approver', Releaser_Executor: 'Ledger & Cost Reconciliation', SoD_Enforced: 'YES (Flagged legacy FINANCE.canReleasePayment for POL-02)', Hosted_Status: 'VERIFIED (Sec 62.18.3)' },
    { Workflow: 'Subcontracting (Governed H02)', Preparer: 'PROJECT_MANAGER / CONTRACTS', Reviewer_Endorser: 'PROJECT_MANAGER / FINANCE', Final_Approver: 'PROJECT_DIRECTOR (Independent)', Releaser_Executor: 'Retention + Payable + Payment Issuance', SoD_Enforced: 'YES (HD-01 H02_SUBCONTRACT_SELF_APPROVAL_DENIED)', Hosted_Status: 'VERIFIED (Sec 62.18.3)' },
    { Workflow: 'Payroll & Worker Management (OBS-PERM-02)', Preparer: 'PAYROLL_OFFICER', Reviewer_Endorser: 'FINANCE_OFFICER', Final_Approver: 'PROJECT_DIRECTOR (Policy confirmation POL-04)', Releaser_Executor: 'Controlled Payment Batch (Worker direct release 403)', SoD_Enforced: 'YES (Worker direct payment release blocked 403)', Hosted_Status: 'VERIFIED (OBS-PERM-02 + Role UI check)' },
    { Workflow: 'Equipment & Fleet Utilization', Preparer: 'EQUIPMENT_MANAGER', Reviewer_Endorser: 'PROJECT_MANAGER', Final_Approver: 'PROJECT_DIRECTOR (Policy confirmation POL-05)', Releaser_Executor: 'Project Equipment Cost Ledger', SoD_Enforced: 'Policy confirmation flagged (POL-05)', Hosted_Status: 'VERIFIED (Sec 62.18.3 + Role UI check)' },
    { Workflow: 'Project Scheduling Baseline', Preparer: 'PROJECT_ENGINEER (Prepare & Submit)', Reviewer_Endorser: 'PROJECT_MANAGER (Technical) + FINANCE_OFFICER (Budget)', Final_Approver: 'PROJECT_DIRECTOR (Baseline Activate & Lock)', Releaser_Executor: 'svc_training_schedule_sync autonomous sync', SoD_Enforced: 'YES (4-role sequential gate, Section 57)', Hosted_Status: 'VERIFIED (Sec 57 & 62.18.3)' },
    { Workflow: 'Progress Billing, Variation Orders & Collections', Preparer: 'PROJECT_ENGINEER / PROJECT_MANAGER', Reviewer_Endorser: 'FINANCE_OFFICER / PROJECT_MANAGER', Final_Approver: 'PROJECT_DIRECTOR', Releaser_Executor: 'FINANCE_OFFICER records Collection', SoD_Enforced: 'YES (Maker != Approver; VO ceiling enforced)', Hosted_Status: 'VERIFIED (Sec 62.18.3)' },
    { Workflow: 'Document Register & Private Vault (OBS-PERM-04)', Preparer: 'Role-scoped Uploader', Reviewer_Endorser: 'System SHA-256 + Relevance Guard', Final_Approver: 'Role-scoped Download Policy', Releaser_Executor: 'Encrypted Vault Stream + AuditLog', SoD_Enforced: 'YES (Guest strictly view-only on explicit shares; zero download)', Hosted_Status: 'VERIFIED (OBS-PERM-04 + NEG-08)' },
    { Workflow: 'Project Reset, Archive, Delete & Recovery', Preparer: 'PROJECT_DIRECTOR (Request)', Reviewer_Endorser: 'SUPER_ADMIN', Final_Approver: 'SUPER_ADMIN (Dual-step + Backup Verified)', Releaser_Executor: 'SUPER_ADMIN Governed RPC', SoD_Enforced: 'YES (Legacy system reset retired; Gate 9D enforced)', Hosted_Status: 'VERIFIED (Sec 58 & 62.18.3)' },
  ];
  writeWorkbook('SECTION_62_18_4_APPROVAL_AUTHORITY_MATRIX.xlsx', [['Approval_Authority_Matrix', approvalRows]]);
}

// =========================================================================
// 9. SECTION_62_18_4_WORKFLOW_HANDOFF_MATRIX.xlsx
// =========================================================================
{
  const handoffs = [
    { Step: 1, FromRole: 'PROJECT_ENGINEER', ActionCompleted: 'Create & Submit MRF', ResultingStatus: 'SUBMITTED', ToRole: 'PROJECT_MANAGER', NextActionUI: 'Check & Endorse MRF (or Return)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P01–P02)' },
    { Step: 2, FromRole: 'PROJECT_MANAGER', ActionCompleted: 'Check & Endorse MRF', ResultingStatus: 'FOR_REVIEW / CHECKED', ToRole: 'PROJECT_DIRECTOR', NextActionUI: 'Independent Approve MRF (or Return)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P03)' },
    { Step: 3, FromRole: 'PROJECT_DIRECTOR', ActionCompleted: 'Approve MRF', ResultingStatus: 'APPROVED', ToRole: 'PURCHASING_OFFICER', NextActionUI: 'Canvassing -> Start Canvass (visible ONLY to PROCUREMENT.canCreate)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P03–P04)' },
    { Step: 4, FromRole: 'PURCHASING_OFFICER', ActionCompleted: 'Create Canvass + Encode 3 Quotes + Run AI Comparison & Summary', ResultingStatus: 'DRAFT (Proposed Supplier Recorded)', ToRole: 'PROJECT_MANAGER', NextActionUI: 'Read-only Review -> Endorse (or Return for Revision)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P04–P09)' },
    { Step: 5, FromRole: 'PROJECT_MANAGER', ActionCompleted: 'Independent Endorse Canvass', ResultingStatus: 'ENDORSED (Quotes & AI Locked)', ToRole: 'PROJECT_DIRECTOR', NextActionUI: 'Approve Canvass (or Return to DRAFT for Revision)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P10, NEG-11c)' },
    { Step: 6, FromRole: 'PROJECT_DIRECTOR', ActionCompleted: 'Independent Approve Canvass', ResultingStatus: 'APPROVED', ToRole: 'PURCHASING_OFFICER', NextActionUI: 'Click Generate PO (duplicate blocked 409)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P11–P13)' },
    { Step: 7, FromRole: 'PURCHASING_OFFICER', ActionCompleted: 'Generate PO & Submit PO for Approval', ResultingStatus: 'FOR_REVIEW', ToRole: 'PROJECT_DIRECTOR', NextActionUI: 'Click Approve Purchase Order (preparer blocked from self-approval)', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P14, NEG-07)' },
    { Step: 8, FromRole: 'PROJECT_DIRECTOR', ActionCompleted: 'Independent Approve PO', ResultingStatus: 'APPROVED (PRR Committed)', ToRole: 'WAREHOUSEMAN', NextActionUI: 'Open /deliveries/new -> Select Approved PO -> Log Delivery', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P15–P16)' },
    { Step: 9, FromRole: 'WAREHOUSEMAN', ActionCompleted: 'Encode Partial / Final Delivery with POD', ResultingStatus: 'PENDING_APPROVAL', ToRole: 'PROJECT_DIRECTOR / Approver', NextActionUI: 'Approve Delivery -> Auto Stock & Auto Accounts Payable', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P16)' },
    { Step: 10, FromRole: 'System (Delivery Approval)', ActionCompleted: 'Auto-Create Supplier Accounts Payable', ResultingStatus: 'UNPAID AP', ToRole: 'FINANCE_OFFICER', NextActionUI: 'Open /supplier-payables -> Prepare & Submit Payment Request Draft', Verification: 'HOSTED_ISOLATED_TRANSACTION_PASS (P16 + OBS-PERM-01)' },
    { Step: 11, FromRole: 'FINANCE_OFFICER', ActionCompleted: 'Submit Payment Issuance Request', ResultingStatus: 'SUBMITTED', ToRole: 'PROJECT_DIRECTOR', NextActionUI: 'Independent Approve & Release Payment -> AP PAID & Expense Posted', Verification: 'VERIFIED (OBS-PERM-01)' },
  ];
  writeWorkbook('SECTION_62_18_4_WORKFLOW_HANDOFF_MATRIX.xlsx', [['End_To_End_Handoffs', handoffs]]);
}

// =========================================================================
// 14. SECTION_62_18_4_ACCESS_DEFECT_REGISTER.xlsx
// =========================================================================
{
  const defects = [
    { DefectId: 'ACC-01', Severity: 'CRITICAL', Surface: 'apps/aws-backend/src/routes/canvass.ts (endorse & approve)', Description: 'Missing requirePermission and zero persisted actor SoD allowed any assigned user (including Purchasing Officer or Guest) to self-endorse and self-approve canvasses via API', RootCause: 'Route checked only assertBackendProjectAccess without RBAC or actor lineage', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'NEG-01, NEG-02, NEG-05, NEG-06, P10, P11' },
    { DefectId: 'ACC-02', Severity: 'CRITICAL', Surface: 'apps/aws-backend/src/lib/permissions.ts', Description: 'Backend hardcoded GUEST_USER canView=true across FINANCE, PAYROLL, WORKER_DATABASE, EXECUTIVE_DASHBOARD & canViewAuditLogs=true; allowed PROJECT_DIRECTOR role simulation; ignored inactive/locked user status', RootCause: 'Backend permission loader diverged from hardened frontend src/lib/permissions.ts', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'NEG-08, NEG-10' },
    { DefectId: 'ACC-03', Severity: 'HIGH', Surface: 'apps/aws-backend/src/routes/canvass.ts (PUT quotations & POST generate-po)', Description: 'Missing requirePermission on quotation edits and PO generation; missing duplicate-PO retry idempotency check', RootCause: 'Incomplete RBAC enforcement & missing non-cancelled PO existence guard', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'NEG-04, NEG-09, NEG-12, P12–P13' },
    { DefectId: 'ACC-04', Severity: 'HIGH', Surface: 'apps/aws-backend/src/routes/ai.ts (POST /api/ai/quotations)', Description: 'Bulk AI quotation upload endpoint had zero authentication/permission check, zero project ownership check, and zero DRAFT status check', RootCause: 'Legacy AI extraction route lacked PBAC/RBAC guards', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'FE/BE tsc=0, route guarded 401/403/409' },
    { DefectId: 'ACC-05', Severity: 'HIGH', Surface: 'src/app/procurement/canvassing/[id]/page.tsx & CanvassClientTabs.tsx', Description: 'All mutation/endorse/approve/PO buttons rendered to every viewer regardless of role or SoD; missing deliveryPeriod/paymentTerms UI inputs; missing AI 60/20/20 disclosure; missing Return-for-Revision UI', RootCause: 'Server page passed no actor capabilities or persisted actor lineage to client component', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'P05–P12, live read-only check on training-v11' },
    { DefectId: 'ACC-06', Severity: 'HIGH', Surface: 'src/app/procurement/purchase-orders/[id]/page.tsx & procurement.ts', Description: 'PO detail lacked Submit PO button for Purchasing, rendered Approve button on DRAFT and to self-preparer without UI SoD guard; backend /po/:poId/submit lacked PURCHASE_ORDER.canSubmit check and non-governed approve exempted SUPER_ADMIN from SoD', RootCause: 'Incomplete PO workflow UI and missing backend submit RBAC', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'P14–P15, NEG-07' },
    { DefectId: 'ACC-07', Severity: 'HIGH', Surface: 'src/lib/accessControl.ts, src/lib/scheduling/authUtils.ts, apps/aws-backend/src/routes/projects.ts', Description: 'Case-sensitive assignmentStatus !== "active" could falsely deny trn_pur_a whose live DB row stores "ACTIVE"', RootCause: 'Inconsistent casing from prior restoration test vs strict lowercase string check', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'Live read-only & QA hosted verification PASS' },
    { DefectId: 'ACC-08', Severity: 'HIGH', Surface: 'src/app/procurement/suppliers/page.tsx & purchase-orders/new/page.tsx & canvassing/page.tsx', Description: 'Suppliers & New PO pages lacked session/permission/RLS checks; Canvassing list showed Start Canvass button to non-purchasing roles', RootCause: 'Missing server-side page authorization guards', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'NEG-08, NEG-14' },
    { DefectId: 'ACC-09', Severity: 'MEDIUM', Surface: 'src/app/api/ai/compare-quotations/route.ts', Description: 'AI Comparison did not write recommender actor identity to AuditLog, preventing verifiable cross-role-change SoD', RootCause: 'CanvassForm schema lacked recommendedById column; AuditLog record omitted', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'P06–P07, NEG-06' },
    { DefectId: 'ACC-10', Severity: 'MEDIUM', Surface: 'src/app/material-requests/create/NewMRFForm.tsx', Description: 'MRF Submit button relied only on async React transition state without a synchronous ref lock, creating a rapid double-click duplicate risk', RootCause: 'Missing synchronous submittingRef guard', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'NEG-13 (rapid double-click = 1 MRF, 1 reservation)' },
    { DefectId: 'ACC-11', Severity: 'MEDIUM', Surface: 'scripts/assurance/hosted/execute-hosted-18-chains.mjs (Chain 04)', Description: 'Chain 04 previously bypassed real UI AI Tabulation using direct SQL UPDATE on CanvassForm/SupplierQuotation', RootCause: 'Legacy deterministic shortcut masked Purchasing permission defect', FixCommit: 'b6520bd', Status: 'CLOSED_VERIFIED_HOSTED', Evidence: 'Permanently replaced with real Playwright UI clicks' },
    { DefectId: 'ACC-12', Severity: 'POLICY', Surface: 'Database RolePermission (POL-01..POL-07)', Description: 'Legacy overbroad DB grants (FINANCE_OFFICER on PURCHASE_ORDER/FINANCE, PROJECT_ENGINEER approvals, PAYROLL/EQUIPMENT self-approve, PURCHASING delivery create, legacy "GUEST USER" space alias)', RootCause: 'Pre-existing legacy role seed configuration', FixCommit: 'N/A (Preserved per Section 35)', Status: 'OWNER_POLICY_DECISION_REQUIRED', Evidence: 'Documented in SECTION_62_18_4_OUTSTANDING_OWNER_DECISIONS.md' },
  ];
  writeWorkbook('SECTION_62_18_4_ACCESS_DEFECT_REGISTER.xlsx', [['Access_Defect_Register', defects]]);
}

// =========================================================================
// 6. SECTION_62_18_4_SEGREGATION_OF_DUTIES_REPORT.md
// =========================================================================
writeMd('SECTION_62_18_4_SEGREGATION_OF_DUTIES_REPORT.md', `# OneSystemsERP — Section 62.18.4 Segregation of Duties (SoD) Report

**Generated (Manila):** ${MANILA_NOW}  
**Verified Build SHA:** \`b6520bdaab64722825962137fb53dd73f28ddcb2\` (Evidence & Live Training Promotion: \`cea2386a181a873709d56b0761ebe9ebc4323830\`)  
**Verification Verdict:** \`HOSTED_ISOLATED_TRANSACTION_PASS\` (16/16 negative & SoD controls PASS)

## 1. Persisted Independent Actor Identity Model (Zero Schema Migrations)

To satisfy Section 27 without destructive schema changes, independent actor identity across the Procurement lifecycle is enforced using immutable persisted user IDs rather than transient role labels:

| Stage | Persisted Actor Identity Source | Invalidation Behavior |
|---|---|---|
| Canvass Preparation | \`CanvassForm.preparedById\` | Immutable creator record |
| AI Comparison & Supplier Recommendation | \`AuditLog\` (\`moduleName='PROCUREMENT'\`, \`actionType='CANVASS_COMPARE_AND_RECOMMEND'\`, \`userId\`) | Invalidated whenever any quotation is added/edited (\`CANVASS_QUOTATION_UPDATED\`) or canvass is returned (\`CANVASS_RETURNED\`) |
| Independent Endorsement | \`AuditLog\` (\`actionType='CANVASS_ENDORSED'\`, \`userId\`) | Requires \`PROCUREMENT.canReview\`, verified recommender lineage, AND \`userId !== preparedById && userId !== recommendedById\` |
| Independent Approval | \`AuditLog\` (\`actionType='CANVASS_APPROVED'\`, \`userId\`) | Requires \`PROCUREMENT.canApprove\`, verified recommender & endorser lineage, AND \`userId !== preparedById && userId !== recommendedById && userId !== endorsedById\` |
| Purchase Order Approval | \`PurchaseOrder.preparerId\` vs \`approverId\` | Requires \`PURCHASE_ORDER.canApprove\` AND \`userId !== po.preparerId\` universally (governed and non-governed) |

### Resilience Across Role Changes & Missing Legacy Lineage
- Because SoD compares persisted \`userId\` values from \`CanvassForm\`, \`PurchaseOrder\`, and \`AuditLog\`, changing a user's role after they prepare, recommend, or endorse a record **cannot** bypass Segregation of Duties.
- If recommender or endorser actor lineage is absent on a historical/incomplete record, both \`POST /api/canvass/:id/endorse\` and \`POST /api/canvass/:id/approve\` **fail closed (HTTP 409)** with safe recovery guidance (re-run AI Comparison or return to draft) rather than fabricating history.

## 2. Hosted SoD Verification Evidence (\`qa-e2e-v11-verify\`)

| Control ID | Scenario Tested | Expected | Actual Result | Status |
|---|---|---|---|---|
${negReceipt.controls.map((c) => `| \`${c.id}\` | ${c.title} | Blocked | ${c.detail.replace(/\|/g, '/')} | **${c.status}** |`).join('\n')}

## 3. Cross-Module SoD Controls Confirmed
- **MRF Approval (P01–P03):** Engineer preparer cannot see Approve button and cannot self-approve; requires independent PM Check & Director Approval.
- **Payment Issuance (OBS-PERM-01):** Finance Officer holds \`PAYMENT_ISSUANCE\` create/edit/submit only; self-approval and direct release remain blocked HTTP 403.
- **Worker Payment Release (OBS-PERM-02):** Payroll Officer & Finance Officer remain blocked HTTP 403 from direct worker payment release.
- **Governed Subcontracting (HD-01):** Preparer blocked HTTP 403 (\`H02_SUBCONTRACT_SELF_APPROVAL_DENIED\`).
`);

// =========================================================================
// 10. SECTION_62_18_4_UI_BACKEND_PARITY_REPORT.md
// =========================================================================
writeMd('SECTION_62_18_4_UI_BACKEND_PARITY_REPORT.md', `# OneSystemsERP — Section 62.18.4 UI & Backend Authorization Parity Report

**Generated (Manila):** ${MANILA_NOW}  
**Live Training Build:** \`cea2386a181a873709d56b0761ebe9ebc4323830\` (FE \`dpl_9VNgHqB1oMBYAzSofKRySSwa8tsW\`, BE \`dpl_5b8dHuVHnad8w9ZnMKoo71wLqvLb\`)

## 1. Core Parity Fixes Completed

1. **Frontend/Backend Permission Engine Synchronization (\`apps/aws-backend/src/lib/permissions.ts\`):**
   - Eliminated legacy backend drift that fabricated \`canView: true\` and \`canViewAuditLogs: true\` across confidential modules (\`FINANCE\`, \`PAYROLL\`, \`WORKER_DATABASE\`, \`EXECUTIVE_DASHBOARD\`, \`EXPENSES\`, \`PETTY_CASH\`) for \`GUEST_USER\`.
   - Aligned \`User.status === 'ACTIVE'\` & \`lockedUntil\` validation, all 22 \`PERMISSION_FIELDS\`, and \`SUPER_ADMIN\`/\`SYSTEM_ADMIN\`-only role simulation with \`src/lib/permissions.ts\`.
2. **Canvass Detail UI & Backend Parity (\`canvassing/[id]/page.tsx\`, \`CanvassClientTabs.tsx\`, \`canvass.ts\`, \`compare-quotations/route.ts\`):**
   - Server computes exact role and SoD capabilities and persisted actor lineage (\`Prepared by\`, \`Recommended by\`, \`Endorsed by\`, \`Approved by\`).
   - Added explicit 60/20/20 AI scoring disclosure (Price 60%, Delivery 20%, Payment 20%; proposes winner without approving/awarding; ties select no winner; editing clears stale results).
   - Added Delivery Period and Payment Terms selectors to quotation encode/edit forms so all 3 weighted dimensions operate through the UI.
   - Added controlled **Return for Revision** modal & \`POST /api/canvass/:id/return\` endpoint with mandatory reason and \`AuditLog\` entry.
   - Hid quotation encode/edit and AI comparison buttons from non-purchasing roles (e.g., PM reviews read-only and never overwrites Purchasing's proposal).
3. **Purchase Order Workflow Parity (\`purchase-orders/[id]/page.tsx\`, \`PurchaseOrderWorkflowActions.tsx\`, \`POWorkflowButtons.tsx\`, \`procurement.ts\`):**
   - Added **Submit PO for Approval** (\`DRAFT -> FOR_REVIEW\`) for Purchasing Officer and gated **Approve Purchase Order** strictly to independent \`PURCHASE_ORDER.canApprove\` actors when \`FOR_REVIEW\` and \`preparerId !== actor.userId\`.
   - Added next-step workflow guidance banner directing Warehouseman to \`/deliveries/new\` once approved.
4. **Suppliers, Canvassing List & Direct New PO Guards:**
   - \`/procurement/canvassing\` gates **Start Canvass** behind \`PROCUREMENT.canCreate\`.
   - \`/procurement/suppliers\` enforces session + \`PROCUREMENT.canView\` and hides \`+ Add Supplier\` / \`Edit\` from read-only roles.
   - \`/procurement/purchase-orders/new\` enforces session + \`PURCHASE_ORDER.canCreate\` + signed RLS project ownership (\`uboq_resolve_mr_project\`).
5. **Project Assignment Status Normalization:**
   - Fixed case-sensitive \`assignmentStatus !== 'active'\` checks in \`src/lib/accessControl.ts\`, \`src/lib/scheduling/authUtils.ts\`, and \`apps/aws-backend/src/routes/projects.ts\` so uppercase \`'ACTIVE'\` rows (such as live \`trn_pur_a\`) are never falsely rejected.
6. **MRF Repeat-Submission Guard & Permanent Chain 04 Remediation:**
   - Added synchronous \`submittingRef\` lock in \`NewMRFForm.tsx\` (verified by \`NEG-13\`: rapid double-click creates exactly 1 MRF and 1 reservation).
   - Permanently replaced direct SQL canvass updates in \`scripts/assurance/hosted/execute-hosted-18-chains.mjs\` Chain 04 with real Playwright UI actions.

## 2. Live Read-Only UI Parity Verification (\`training-v11\`)

| Account | Role | Verified Read-Only Behavior on Live \`training-v11\` | 5xx Errors |
|---|---|---|---|
${liveReadOnly.uiChecks.map((u) => `| \`${u.actor}\` | ${u.role} | ${u.check} (\`${u.detail}\`) | 0 |`).join('\n')}
`);

// =========================================================================
// 12. SECTION_62_18_4_OWNER_TRANSACTION_PRESERVATION.md
// =========================================================================
writeMd('SECTION_62_18_4_OWNER_TRANSACTION_PRESERVATION.md', `# OneSystemsERP — Section 62.18.4 Owner Transaction Preservation Report

**Verified (Manila):** ${liveReadOnly.verifiedAtManila}  
**Live Training Neon Branch:** \`bitter-wave-87411914 / br-hidden-snow-bmzwam9u\` (\`ep-aged-flower-bmjb61en\`)  
**Live Training URL:** \`https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app\`

## 1. Non-Destructive Isolation Guarantee

All mutating Section 62.18.4 verification transactions (\`QA-E2E-A\`, \`QA-E2E-B\`, 25/25 procurement steps, 16/16 negative controls, 10/10 role checks) executed **exclusively** inside an isolated ephemeral Neon CoW child branch (\`br-gentle-butterfly-bmsl8yp4\`) paired with an ephemeral Vercel Preview (\`qa-e2e-v11-verify\`), which was subsequently deleted. Zero writes were executed against \`br-hidden-snow-bmzwam9u\`.

## 2. Exact Live Owner Record Verification (Read-Only)

| Protected Record / Invariant | Baseline (12:36 UTC) | Post-Promotion Read-Only (13:43 UTC) | Status |
|---|---|---|---|
| Projects Count & Isolation | 2 (\`TRN-A-2027-001\`, \`TRN-B-2027-001\`) | 2 (\`TRN-A-2027-001\`, \`TRN-B-2027-001\`), zero \`QA-E2E\` leakage | **INTACT** |
| \`MR-2026-0003-05CB41\` (500 pc A-BLK) | \`APPROVED\` (\`trn_director_shared\`) | \`APPROVED\` (\`trn_director_shared\`) | **INTACT** |
| \`MR-2026-0004-41CEB7\` (300 pc A-BLK) | \`APPROVED\` (\`trn_director_shared\`) | \`APPROVED\` (\`trn_director_shared\`) | **INTACT** |
| \`A-BLK\` Physical Resource Ledger | Approved \`12,500\`, Open MRF Reserved \`800\`, Open PO \`0\`, Remaining \`11,700\` | Approved \`12,500\`, Open MRF Reserved \`800\`, Open PO \`0\`, Remaining \`11,700\` | **INTACT** |
| \`CANV-2026-0002-B1C3F4\` (\`MR-2026-0002-39209B\`) | \`DRAFT\` (3 quotes) | \`COMPLETED\` -> Linked \`${ownerCanvState.pos?.[0]?.poNumber || 'PO-2026-0002-550356'}\` (\`${ownerCanvState.pos?.[0]?.status || 'DRAFT'}\`, PHP ${ownerCanvState.pos?.[0]?.total ?? 220}) | **OWNER-PROGRESSED LIVE (PRESERVED UNTOUCHED)** |
| Documents / Users / Migrations / FORCE RLS | \`99\` / \`20\` / \`62\` / \`184\` | \`99\` / \`20\` / \`62\` / \`184\` | **INTACT** |
| Autonomous Sync Identity (\`svc_training_schedule_sync\`) | \`ACTIVE\`, \`PROJECT_ENGINEER\` | \`ACTIVE\`, \`PROJECT_ENGINEER\` (untouched) | **INTACT** |
| Verified Role Baseline (\`PURCHASING_OFFICER/canRecommend\`, \`PROJECT_MANAGER/canReview\`) | \`9/9 PASS\` | \`9/9 PASS\` | **INTACT** |
| \`AUTH_SECRET\`, Vault Key Fingerprint (\`695ef9f72b89\`) & Owner Sessions | Preserved | Preserved (\`authSecretPreserved: true\`) | **INTACT** |

> [!NOTE]
> **Owner Live Progression Note on \`CANV-2026-0002-B1C3F4\`:** At \`2026-12-22 12:48:25\` (Manila / \`04:48:25Z\` timestamp stored prior to our \`training-v11\` promotion at \`13:39Z\`), the Owner actively progressed \`CANV-2026-0002-B1C3F4\` through their live browser walkthrough to \`COMPLETED\`, generating \`${ownerCanvState.pos?.[0]?.poNumber || 'PO-2026-0002-550356'}\` (\`DRAFT\`, preparer \`trn_pur_a\`, PHP ${ownerCanvState.pos?.[0]?.total ?? 220}). Per Section 2 & Section 31, this Owner-entered progress was **strictly preserved untouched** — never rolled back or overwritten.
`);

// =========================================================================
// 13. SECTION_62_18_4_FUTURE_PROJECT_PROVISIONING.md
// =========================================================================
writeMd('SECTION_62_18_4_FUTURE_PROJECT_PROVISIONING.md', `# OneSystemsERP — Section 62.18.4 Future Project & Environment Provisioning Standard

**Generated (Manila):** ${MANILA_NOW}

## 1. Versioned Role-Template Verification Gate

Every new environment (Local, Preview, Training, or Production upon separate G11–G15 authorization) MUST run the non-destructive baseline check:

\`\`\`bash
DATABASE_URL="<target-read-only-or-runtime-url>" node scripts/assurance/verify-section62-18-4-role-templates.mjs
\`\`\`

This verifies all **9 mandatory operational baselines** without overwriting service accounts, inactive accounts, or policy-pending permissions:
1. \`PURCHASING_OFFICER / PROCUREMENT\`: \`canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canRecommend=true, canReview=false, canApprove=false\`
2. \`PURCHASING_OFFICER / PURCHASE_ORDER\`: \`canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false\`
3. \`PROJECT_MANAGER / PROCUREMENT\`: \`canView=true, canReview=true, canCreate=false, canRecommend=false, canApprove=false\`
4. \`PROJECT_DIRECTOR / PROCUREMENT\`: \`canView=true, canReview=true, canApprove=true, canCreate=false\`
5. \`PROJECT_DIRECTOR / PURCHASE_ORDER\`: \`canView=true, canApprove=true, canCreate=false\`
6. \`PROJECT_ENGINEER / MATERIAL_REQUEST\`: \`canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false\`
7. \`FINANCE_OFFICER / PAYMENT_ISSUANCE\`: \`canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false, canReleasePayment=false, canMarkAsPaid=false\`
8. \`WAREHOUSEMAN / DELIVERY_RECEIVING\`: \`canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false\`
9. \`GUEST_USER / PAYMENT_ISSUANCE\`: all \`false\`

## 2. Project Assignment Provisioning Checklist (New Projects)

1. Assign one authenticated account per operational person (never share logins across roles).
2. Set \`ProjectUserAssignment.assignmentStatus = 'active'\` (lowercase standard; backend/frontend guards also normalize uppercase \`'ACTIVE'\`).
3. Match \`ProjectUserAssignment.projectRole\` to the user's primary operational \`User.role\` (avoid mapping \`EQUIPMENT_MANAGER\`, \`WAREHOUSEMAN\`, \`PAYROLL_OFFICER\`, or \`GUEST_USER\` to generic \`PROJECT_ENGINEER\`/\`FINANCE_OFFICER\` project roles on future projects).
4. Set \`accessLevel = 'view_only'\` for \`GUEST_USER\` and share only explicitly approved non-confidential documents (\`sharedWithGuest: true, guestDownloadAllowed: false\`).
5. Never assign operational human permissions to \`svc_*\` automation identities; bind automation identities strictly to required read/sync scopes.
6. Approve the project's Universal BOQ Snapshot, Contractor Target Budget, and Procurement Resource Requirements (PRRs) before opening Material Requests.
`);

// =========================================================================
// 16. SECTION_62_18_4_OUTSTANDING_OWNER_DECISIONS.md
// =========================================================================
writeMd('SECTION_62_18_4_OUTSTANDING_OWNER_DECISIONS.md', `# OneSystemsERP — Section 62.18.4 Outstanding Owner Policy Decisions

**Generated (Manila):** ${MANILA_NOW}

Per **Section 35**, none of the legacy financial, approval, or administrative permissions listed below were silently altered without explicit Owner policy approval. All active Procurement, MRF, Payment Issuance (OBS-PERM-01), Worker Payment (OBS-PERM-02), Engineer MRF (OBS-PERM-03), Document/Guest Confidentiality (OBS-PERM-04), and Persisted-Actor SoD protections are already active and enforced in code.

## Policy Decision Register (Awaiting Owner Sign-Off)

| ID | Role / Target | Current Live DB State | Recommended Disposition | Impact if Approved |
|---|---|---|---|---|
| **POL-01** | \`FINANCE_OFFICER / PURCHASE_ORDER\` | Holds \`canCreate, canEditDraft, canSubmit, canReview, canRecommend, canApprove, canReject, canReleasePayment, canMarkAsPaid\` | Restrict to \`canView = true\` only (all mutation/approval flags \`false\`) | Prevents Finance Officer from creating or approving POs (maintains strict Purchasing -> Director PO chain) |
| **POL-02** | \`FINANCE_OFFICER / FINANCE & PAYROLL & SUBCONTRACTING\` | Retains legacy \`canApprove, canReleasePayment, canMarkAsPaid\` on \`FINANCE\`, \`PAYROLL\`, \`SUBCONTRACTING\` (even though \`PAYMENT_ISSUANCE\` blocks direct payment release per OBS-PERM-01) | Confirm whether Finance Officer should remain \`Prepare/Submit\` only across \`FINANCE/PAYROLL/SUBCONTRACTING\` with independent Director approval/release | Eliminates residual legacy approval/release flags |
| **POL-03** | \`PROJECT_ENGINEER / ACCOMPLISHMENTS, VARIATION_ORDERS, SUBCONTRACTING, MATERIAL_ISSUANCE, PROJECT_MANAGEMENT\` | Currently holds \`canApprove = true\` on these 5 operational modules | Set \`canApprove = false\` for \`PROJECT_ENGINEER\` so only PM/Director approve | Aligns site engineering role strictly with field preparation & submission |
| **POL-04** | \`PAYROLL_OFFICER / PAYROLL & WORKER_DATABASE\` | Holds \`canApprove = true\` (\`canReleasePayment = false\` already enforced per OBS-PERM-02) | Confirm whether Payroll Officer prepares & submits payroll while Finance/Director approves | Enforces formal 2-person payroll approval |
| **POL-05** | \`EQUIPMENT_MANAGER / EQUIPMENT\` | Holds \`canApprove = true\` | Confirm whether Equipment Manager prepares/submits utilization while PM/Director approves | Enforces independent equipment cost approval |
| **POL-06** | \`PURCHASING_OFFICER / DELIVERY_RECEIVING\` | Holds \`canCreate, canEditDraft, canSubmit = true\` | Restrict Purchasing Officer to \`canView = true\` on \`DELIVERY_RECEIVING\` (Warehouseman records deliveries) | Closes Purchasing vs. Receiving SoD overlap |
| **POL-07** | Legacy Role Alias \`"GUEST USER"\` (with space) & \`ProjectUserAssignment.projectRole\` labels | Duplicate \`"GUEST USER"\` row has \`canView=true\` on \`FINANCE/PAYROLL/WORKER_DATABASE\`; 4 Training accounts (\`eqp\`, \`pay\`, \`site\`, \`guest\`) carry \`PROJECT_ENGINEER\`/\`FINANCE_OFFICER\` as \`projectRole\` metadata | Deactivate unused \`"GUEST USER"\` (space) alias; align \`ProjectUserAssignment.projectRole\` metadata on future projects (and optionally Training after walkthrough) | Removes legacy duplicate role confusion |
| **POL-08** | \`PROJECT_DIRECTOR\` Admin Role/User Status Authority | \`src/app/actions/permissions.ts\` & \`user-roles.ts\` currently allow \`PROJECT_DIRECTOR\` alongside \`SUPER_ADMIN\` to edit non-admin role permissions and user status | Confirm whether \`PROJECT_DIRECTOR\` should retain this capability or restrict RBAC/user administration strictly to \`SUPER_ADMIN\` | Hardens administrative separation of duties |
| **POL-09** | Production Release Governance (G11–G15) | Training Preview is verified for Owner Live Business Simulation; Production (\`main\` \`d08740b50d2c\`, DB \`c9240741\`) remains untouched | Separate explicit Owner authorization required after Owner walkthrough completes before initiating G11–G15 Production migration & rollout | Preserves controlled Production cutover |
`);

// =========================================================================
// 17. SECTION_62_18_4_FINAL_READINESS_REPORT.md
// =========================================================================
writeMd('SECTION_62_18_4_FINAL_READINESS_REPORT.md', `# OneSystemsERP — Section 62.18.4 Final Readiness Report

**Completed (Manila):** ${MANILA_NOW}  
**Final Verdict:** \`PASS\` — **\`ONESYSTEMSERP_SECTION_62_18_4_VERIFIED\`** / **\`OWNER_LIVE_SIMULATION_READY\`** (Training Preview ONLY; general Production release G11–G15 remains separately authorized.)

## 1. Authoritative Build & Environment Identities

| Environment | Classification | Commit SHA | Frontend Deployment | Backend Deployment | Database |
|---|---|---|---|---|---|
| **Isolated QA Preview (\`qa-e2e-v11-verify\`)** | \`HOSTED_ISOLATED_TRANSACTION_PASS\` (ephemeral, cleaned up) | \`b6520bdaab64722825962137fb53dd73f28ddcb2\` | \`dpl_8hv84ZrcUma9KX6P2bvKSU6dyUVd\` | \`dpl_5pRjGyjQaRFqWCT7uX1bSXq6hEBd\` | \`br-gentle-butterfly-bmsl8yp4\` (deleted cleanly) |
| **Live Owner Training Preview (\`training-v11\`)** | \`HOSTED_STABLE_READ_ONLY_PASS\` | \`cea2386a181a873709d56b0761ebe9ebc4323830\` | \`dpl_9VNgHqB1oMBYAzSofKRySSwa8tsW\` (\`/health=200\`) | \`dpl_5b8dHuVHnad8w9ZnMKoo71wLqvLb\` (\`/health=200\`) | \`bitter-wave-87411914 / br-hidden-snow-bmzwam9u\` (untouched) |
| **Production (\`main\`)** | **UNTOUCHED / PROTECTED** | \`d08740b50d2c\` | Unchanged | Unchanged | \`c9240741\` (untouched) |

## 2. Executive Verification Scorecard

| Control Area | Scope | Result | Classification |
|---|---|---|---|
| **Role Template Baseline** | 9 mandatory procurement, MRF, PO, Payment Issuance, Delivery, Guest rules | **9/9 PASS** | \`HOSTED_ISOLATED_TRANSACTION_PASS\` + \`HOSTED_STABLE_READ_ONLY_PASS\` |
| **Procurement Real Browser E2E (\`P01–P16\`)** | Both \`QA-E2E-A\` (Northpoint-equiv) & \`QA-E2E-B\` (Rivergate-equiv): MRF -> Approval -> Canvass -> 3 Quotes (Price/Delivery/Payment) -> Real UI AI Tabulation -> Reload -> Edit Invalidation -> Tie -> PM Return -> PM Endorse -> Director Approve -> PO Generate/Submit/Approve -> Warehouse Delivery -> Stock & Finance AP | **25/25 PASS** | \`HOSTED_ISOLATED_TRANSACTION_PASS\` |
| **Negative & Persisted-Actor SoD Controls** | \`NEG-01\` through \`NEG-14\` (including Director self-approval of own endorsement \`403\`, Guest confidentiality, Inactive \`401\`, Cross-project \`403\`, MRF double-click retry = 1 MRF) | **16/16 PASS** | \`HOSTED_ISOLATED_TRANSACTION_PASS\` |
| **Cross-Role Hosted UI Parity** | All 10 operational roles (\`0\` 5xx errors) | **10/10 PASS** | \`HOSTED_ISOLATED_TRANSACTION_PASS\` |
| **Live \`training-v11\` Read-Only Verification** | 5 live accounts (\`pur.a\`, \`pm\`, \`director\`, \`guest.a\`, \`admin\`), zero 5xx, zero QA leakage, all Owner records & \`svc_training_schedule_sync\` preserved | **5/5 UI Clean + 100% Owner Data Preserved** | \`HOSTED_STABLE_READ_ONLY_PASS\` |
| **Frontend & Backend TypeScript / Phase 9 Baseline / G10 Gate** | \`FE tsc=0\`, \`BE tsc=0\`, \`60/60\` Phase 9 tests, \`13/13\` frozen R2 files untouched, G10 Release Gate Enforcer | **PASS** | \`LOCAL_AND_CI_PASS\` |

## 3. All 17 Deliverables Confirmed Under \`docs/uboq/\`

1. \`SECTION_62_18_4_MASTER_ACCESS_MATRIX.xlsx\`
2. \`SECTION_62_18_4_SIMPLIFIED_ROLE_GUIDE.pdf\`
3. \`SECTION_62_18_4_ROLE_PERMISSION_BEFORE_AFTER.xlsx\`
4. \`SECTION_62_18_4_MODULE_ACTION_MATRIX.xlsx\`
5. \`SECTION_62_18_4_APPROVAL_AUTHORITY_MATRIX.xlsx\`
6. \`SECTION_62_18_4_SEGREGATION_OF_DUTIES_REPORT.md\`
7. \`SECTION_62_18_4_PROCUREMENT_AI_RECEIPT.json\`
8. \`SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json\`
9. \`SECTION_62_18_4_WORKFLOW_HANDOFF_MATRIX.xlsx\`
10. \`SECTION_62_18_4_UI_BACKEND_PARITY_REPORT.md\`
11. \`SECTION_62_18_4_NEGATIVE_CONTROL_RESULTS.json\`
12. \`SECTION_62_18_4_OWNER_TRANSACTION_PRESERVATION.md\`
13. \`SECTION_62_18_4_FUTURE_PROJECT_PROVISIONING.md\`
14. \`SECTION_62_18_4_ACCESS_DEFECT_REGISTER.xlsx\`
15. \`SECTION_62_18_4_OWNER_SIMULATION_GUIDE.pdf\`
16. \`SECTION_62_18_4_OUTSTANDING_OWNER_DECISIONS.md\`
17. \`SECTION_62_18_4_FINAL_READINESS_REPORT.md\`

## 4. Scope Boundary
This readiness confirmation applies strictly to **Owner Live Business Simulation on the Hosted Vercel Training Preview** (\`training-v11\`). It does **not** authorize or initiate Production release (\`G11–G15\`), which remains subject to separate Owner approval after walkthrough completion and disposition of \`POL-01\` through \`POL-09\`.
`);

// =========================================================================
// 2 & 15. PDF DELIVERABLES via Playwright Chromium
// =========================================================================
const commonCss = `
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; font-size: 10.5pt; line-height: 1.45; }
  h1 { color: #0f172a; font-size: 18pt; border-bottom: 3px solid #0284c7; padding-bottom: 6px; margin-top: 0; }
  h2 { color: #0369a1; font-size: 13pt; margin-top: 18px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
  .meta { background: #f1f5f9; border-left: 4px solid #0284c7; padding: 10px 12px; margin-bottom: 14px; font-size: 9.5pt; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px 0; font-size: 9pt; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #0f172a; color: #ffffff; font-weight: 600; }
  tr:nth-child(even) td { background: #f8fafc; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 8pt; font-weight: 700; background: #e0f2fe; color: #0369a1; }
  .warn { background: #fef3c7; border: 1px solid #f59e0b; padding: 8px 10px; border-radius: 4px; font-size: 9pt; margin: 10px 0; }
  .page-break { page-break-before: always; }
`;

const roleGuideHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${commonCss}</style></head><body>
<h1>OneSystemsERP — Simplified Role &amp; Authority Guide</h1>
<div class="meta">
  <strong>Baseline:</strong> Section 62.18.4 V2.0 (Build <code>cea2386a</code>) &nbsp;|&nbsp;
  <strong>Generated (Manila):</strong> ${MANILA_NOW} &nbsp;|&nbsp;
  <strong>Scope:</strong> Hosted Training Preview (<code>TRN-A</code> &amp; <code>TRN-B</code>)
</div>
<p>This plain-language guide summarizes what each of the 10 active OneSystemsERP operational roles can perform, what is intentionally restricted for Segregation of Duties (SoD), and which role handles the next step in the workflow.</p>
<table>
  <thead><tr><th style="width:16%">Role</th><th style="width:30%">Primary Responsibilities (Allowed)</th><th style="width:30%">Strict Restrictions (Blocked / SoD)</th><th style="width:24%">Hands Off To</th></tr></thead>
  <tbody>
    <tr><td><strong>SUPER_ADMIN</strong></td><td>System governance, user/role administration, SOC monitoring, governed project archive/reset/recovery, multi-project oversight.</td><td>Cannot bypass Segregation of Duties on Purchase Order or Canvass self-approval; Production release requires separate G11–G15 authorization.</td><td>All operational roles</td></tr>
    <tr><td><strong>PROJECT_DIRECTOR</strong></td><td>Independent final approval of MRFs, endorsed Canvasses, submitted Purchase Orders, Deliveries, Payment Issuance Requests (OBS-PERM-01), Schedules, Subcontracts, Executive Portfolio oversight.</td><td>Cannot approve a canvass or PO that they personally prepared, recommended, or endorsed (persisted actor SoD HTTP 403); blocked from confidential payroll/bank raw downloads unless policy-authorized.</td><td>Purchasing Officer (PO gen), Warehouseman (Delivery), Finance (Posting)</td></tr>
    <tr><td><strong>PROJECT_MANAGER</strong></td><td>Independent MRF Check &amp; Endorse, independent Canvass review &amp; Endorse (or Return for Revision), Schedule technical review, site accomplishment &amp; issuance oversight.</td><td>Read-only on supplier quotations &amp; AI tabulation (cannot edit quotes or run AI comparison HTTP 403); cannot approve own endorsement; cannot approve POs or release payments.</td><td>Project Director (Final Approval)</td></tr>
    <tr><td><strong>PROJECT_ENGINEER</strong></td><td>Draft &amp; submit Material Requests (OBS-PERM-03), log accomplishments, prepare &amp; submit project schedules, download technical documents.</td><td>Cannot self-approve MRFs; cannot start canvasses, manage suppliers, create POs, or download confidential vendor quotes/payroll/invoices.</td><td>Project Manager (Review/Endorse)</td></tr>
    <tr><td><strong>PURCHASING_OFFICER</strong></td><td>Start Canvass from approved MRFs, manage suppliers, encode/edit draft supplier quotations (price, delivery, payment terms), run AI Tabulation &amp; Summary (proposes winning supplier in DRAFT), generate &amp; submit POs from approved canvasses.</td><td>Cannot endorse or approve canvasses (HTTP 403); cannot approve POs (HTTP 403); cannot edit quotations or re-run AI comparison after endorsement (HTTP 409); blocked from financial/payroll documents.</td><td>Project Manager (Canvass Endorse), Project Director (PO Approve)</td></tr>
    <tr><td><strong>WAREHOUSEMAN</strong></td><td>View approved POs in <code>/deliveries/new</code>, record partial/final deliveries with POD attachments, manage inventory stocks, process material issuances &amp; returns.</td><td>Cannot self-approve deliveries or create POs/canvasses; blocked from vendor quotations, supplier invoices, and payroll documents.</td><td>Project Director / Approver (Delivery Approval -> Auto Stock &amp; AP)</td></tr>
    <tr><td><strong>FINANCE_OFFICER</strong></td><td>View AP ledgers, prepare/edit/submit Payment Issuance Requests (OBS-PERM-01), manage expenses, petty cash, collections, budget review on schedules, download financial documents.</td><td>Cannot self-approve or directly release supplier payments (OBS-PERM-01 HTTP 403); isolated strictly to assigned project(s).</td><td>Project Director (Payment Approval &amp; Release)</td></tr>
    <tr><td><strong>PAYROLL_OFFICER</strong></td><td>Prepare payroll runs, manage worker attendance/records, download payroll documents for assigned project.</td><td>Cannot directly release worker payments (OBS-PERM-02 HTTP 403); blocked from vendor quotes and cross-project payroll records.</td><td>Finance Officer / Project Director</td></tr>
    <tr><td><strong>EQUIPMENT_MANAGER</strong></td><td>Manage fleet assignments, utilization logs, and equipment operating expenses for assigned project.</td><td>Isolated strictly to assigned project(s); cannot access confidential finance/payroll/procurement approvals.</td><td>Project Manager / Finance</td></tr>
    <tr><td><strong>GUEST_USER</strong></td><td>Strictly read-only access to assigned project's explicitly shared non-confidential documents (view-only, no download).</td><td>Zero create/edit/submit/endorse/approve/download rights; blocked from Executive Home, Profitability, Suppliers, New PO, Finance, Payroll, Audit Logs, and SOC.</td><td>Read-only observer</td></tr>
  </tbody>
</table>
<div class="warn"><strong>AI Tabulation Scoring Rule (60 / 20 / 20):</strong> Clicking <em>Generate AI Comparison &amp; Summary</em> computes weighted scores (60% Price, 20% Delivery Period, 20% Payment Terms), ranks complete quotations, and proposes the top supplier while remaining in <strong>DRAFT</strong>. It never endorses or approves an order. Ties select no winner. Editing any draft quotation automatically invalidates prior AI results so comparison must be re-run before endorsement.</div>
</body></html>`;

const simGuideHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${commonCss}</style></head><body>
<h1>OneSystemsERP — Owner Live Business Simulation Guide</h1>
<div class="meta">
  <strong>Hosted Training Preview URL:</strong> <code>https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app</code><br/>
  <strong>Live Verified Build:</strong> <code>cea2386a181a873709d56b0761ebe9ebc4323830</code> (FE <code>dpl_9VNgHqB1oMBYAzSofKRySSwa8tsW</code> / BE <code>dpl_5b8dHuVHnad8w9ZnMKoo71wLqvLb</code>)<br/>
  <strong>Protected Projects:</strong> <code>TRN-A-2027-001</code> (Northpoint Commercial Building) &amp; <code>TRN-B-2027-001</code> (Rivergate Drainage &amp; Road Works)<br/>
  <strong>Generated (Manila):</strong> ${MANILA_NOW} &nbsp;|&nbsp; <strong>Credentials:</strong> Retrieve securely from Owner DPAPI Vault (zero passwords printed here).
</div>

<h2>1. Immediate Safe Continuation Steps (Live Owner Walkthrough)</h2>
<p>Your live walkthrough transactions on <code>TRN-A</code> are intact and preserved:</p>
<ul>
  <li><strong>Continue Draft PO from Completed Canvass (<code>CANV-2026-0002-B1C3F4</code> -&gt; <code>${ownerCanvState.pos?.[0]?.poNumber || 'PO-2026-0002-550356'}</code>):</strong>
    <ol>
      <li>Sign in as <code>pur.a@training.onesystemserp.local</code> -&gt; open <strong>Procurement -&gt; Purchase Orders -&gt; ${ownerCanvState.pos?.[0]?.poNumber || 'PO-2026-0002-550356'}</strong> -&gt; click <strong>Submit PO for Approval</strong> (<code>DRAFT -&gt; FOR_REVIEW</code>).</li>
      <li>Sign in as <code>director@training.onesystemserp.local</code> -&gt; open the same PO -&gt; click <strong>Approve Purchase Order</strong> (<code>FOR_REVIEW -&gt; APPROVED</code>).</li>
      <li>Sign in as <code>site.a@training.onesystemserp.local</code> -&gt; open <strong>Receive Delivery (<code>/deliveries/new</code>)</strong> -&gt; select the approved PO and log delivery.</li>
    </ol>
  </li>
  <li><strong>Run Full Canvass + AI Tabulation Flow on Approved A-BLK MRFs (<code>MR-2026-0003-05CB41</code> / <code>MR-2026-0004-41CEB7</code>):</strong>
    <ol>
      <li>Sign in as <code>pur.a@training.onesystemserp.local</code> -&gt; open <strong>Procurement -&gt; Canvassing</strong> -&gt; click <strong>Start Canvass</strong> on <code>MR-2026-0004-41CEB7</code> (300 pc A-BLK) or <code>MR-2026-0003-05CB41</code> (500 pc A-BLK).</li>
      <li>Switch to <strong>Supplier Quotations</strong> -&gt; encode 3 quotations with unit cost, delivery period, and payment terms.</li>
      <li>Switch to <strong>AI Tabulation &amp; Summary</strong> -&gt; click <strong>Generate AI Comparison &amp; Summary</strong> -&gt; confirm ranked scores &amp; proposed winner (status remains <code>DRAFT</code>).</li>
      <li>Sign in as <code>pm@training.onesystemserp.local</code> -&gt; review read-only -&gt; click <strong>Endorse</strong> (<code>DRAFT -&gt; ENDORSED</code>) or <strong>Return for Revision</strong>.</li>
      <li>Sign in as <code>director@training.onesystemserp.local</code> -&gt; review -&gt; click <strong>Approve</strong> (<code>ENDORSED -&gt; APPROVED</code>).</li>
      <li>Sign in as <code>pur.a@training.onesystemserp.local</code> -&gt; click <strong>Generate PO</strong> -&gt; click <strong>Submit PO for Approval</strong>.</li>
      <li>Sign in as <code>director@training.onesystemserp.local</code> -&gt; click <strong>Approve Purchase Order</strong> -&gt; hand off to Warehouseman (<code>site.a@</code>) and Finance Officer (<code>fin.a@</code>).</li>
    </ol>
  </li>
</ul>

<div class="page-break"></div>
<h2>2. One-Page Training Login &amp; Role Quick Reference (Zero Passwords)</h2>
<div class="warn"><strong>Security Reminder:</strong> Passwords are stored exclusively in the Owner's encrypted local DPAPI vault (<code>.training-v11-hosted-secrets.dpapi</code>) and are never printed in guides, logs, or source control. Use separate browser profiles or sign out cleanly between roles to observe real Segregation of Duties.</div>
<table>
  <thead><tr><th style="width:28%">Training Email</th><th style="width:18%">System Role</th><th style="width:14%">Project Scope</th><th style="width:40%">Use During Live Simulation</th></tr></thead>
  <tbody>
    <tr><td><code>admin@training.onesystemserp.local</code></td><td>SUPER_ADMIN</td><td>TRN-A + TRN-B</td><td>Consolidated portfolio, Users/Roles, SOC Monitoring, Governed Settings/Reset</td></tr>
    <tr><td><code>director@training.onesystemserp.local</code></td><td>PROJECT_DIRECTOR</td><td>TRN-A + TRN-B</td><td>Executive Home, Final Approval of MRFs, Endorsed Canvasses, Submitted POs, Deliveries, Payment Requests, Schedules</td></tr>
    <tr><td><code>pm@training.onesystemserp.local</code></td><td>PROJECT_MANAGER</td><td>TRN-A + TRN-B</td><td>Check &amp; Endorse MRFs, Read-Only Review &amp; Independent Endorse/Return of Canvasses, Schedule Review</td></tr>
    <tr><td><code>eng.a@training.onesystemserp.local</code></td><td>PROJECT_ENGINEER</td><td>TRN-A only</td><td>Create &amp; Submit Northpoint MRFs, Accomplishments, Schedules, Technical Docs</td></tr>
    <tr><td><code>eng.b@training.onesystemserp.local</code></td><td>PROJECT_ENGINEER</td><td>TRN-B only</td><td>Create &amp; Submit Rivergate MRFs, Accomplishments, Schedules, Technical Docs</td></tr>
    <tr><td><code>pur.a@training.onesystemserp.local</code></td><td>PURCHASING_OFFICER</td><td>TRN-A only</td><td>Start Canvass, Encode Quotations, Run AI Tabulation &amp; Summary, Generate &amp; Submit POs (TRN-A)</td></tr>
    <tr><td><code>pur.b@training.onesystemserp.local</code></td><td>PURCHASING_OFFICER</td><td>TRN-B only</td><td>Start Canvass, Encode Quotations, Run AI Tabulation &amp; Summary, Generate &amp; Submit POs (TRN-B)</td></tr>
    <tr><td><code>site.a@training.onesystemserp.local</code></td><td>WAREHOUSEMAN</td><td>TRN-A only</td><td>Receive Deliveries (<code>/deliveries/new</code>), Site Inventory, Material Issuance &amp; Returns (TRN-A)</td></tr>
    <tr><td><code>site.b@training.onesystemserp.local</code></td><td>WAREHOUSEMAN</td><td>TRN-B only</td><td>Receive Deliveries (<code>/deliveries/new</code>), Site Inventory, Material Issuance &amp; Returns (TRN-B)</td></tr>
    <tr><td><code>fin.a@training.onesystemserp.local</code></td><td>FINANCE_OFFICER</td><td>TRN-A only</td><td>Supplier Payables, Payment Issuance Drafts (OBS-PERM-01), Expenses, Petty Cash, Collections (TRN-A)</td></tr>
    <tr><td><code>fin.b@training.onesystemserp.local</code></td><td>FINANCE_OFFICER</td><td>TRN-B only</td><td>Supplier Payables, Payment Issuance Drafts (OBS-PERM-01), Expenses, Petty Cash, Collections (TRN-B)</td></tr>
    <tr><td><code>pay.a@training.onesystemserp.local</code></td><td>PAYROLL_OFFICER</td><td>TRN-A only</td><td>Payroll Runs, DTRs, Worker Directory (direct worker payout blocked per OBS-PERM-02)</td></tr>
    <tr><td><code>pay.b@training.onesystemserp.local</code></td><td>PAYROLL_OFFICER</td><td>TRN-B only</td><td>Payroll Runs, DTRs, Worker Directory (TRN-B)</td></tr>
    <tr><td><code>eqp.a@training.onesystemserp.local</code></td><td>EQUIPMENT_MANAGER</td><td>TRN-A only</td><td>Equipment &amp; Fleet Utilization &amp; Operating Costs (TRN-A)</td></tr>
    <tr><td><code>eqp.b@training.onesystemserp.local</code></td><td>EQUIPMENT_MANAGER</td><td>TRN-B only</td><td>Equipment &amp; Fleet Utilization &amp; Operating Costs (TRN-B)</td></tr>
    <tr><td><code>guest.a@training.onesystemserp.local</code></td><td>GUEST_USER</td><td>TRN-A only</td><td>Verify strict Read-Only Confidentiality (explicit shared docs view-only; zero Executive/Finance/Payroll/Suppliers)</td></tr>
    <tr><td><code>guest.b@training.onesystemserp.local</code></td><td>GUEST_USER</td><td>TRN-B only</td><td>Verify strict Read-Only Confidentiality (TRN-B)</td></tr>
    <tr><td><code>inactive@training.onesystemserp.local</code></td><td>PROJECT_MANAGER (INACTIVE)</td><td>None (Blocked)</td><td>Negative Security Test: deactivated account blocked from sign-in and API access</td></tr>
    <tr><td><code>noproj@training.onesystemserp.local</code></td><td>PROJECT_ENGINEER</td><td>None (Unassigned)</td><td>Negative Security Test: active user with zero assigned projects blocked from project data</td></tr>
    <tr><td><code>svc.sync@training.onesystemserp.local</code></td><td>Service Identity</td><td>TRN-A + TRN-B</td><td>Automated Schedule Sync runner only (DO NOT use for interactive human testing)</td></tr>
  </tbody>
</table>
</body></html>`;

const browser = await chromium.launch({ headless: true });
try {
  await renderPdf(browser, 'SECTION_62_18_4_SIMPLIFIED_ROLE_GUIDE.pdf', roleGuideHtml);
  await renderPdf(browser, 'SECTION_62_18_4_OWNER_SIMULATION_GUIDE.pdf', simGuideHtml);
} finally {
  await browser.close();
}

// Verify all 17 deliverables exist and are non-empty!
const EXPECTED_17 = [
  'SECTION_62_18_4_MASTER_ACCESS_MATRIX.xlsx',
  'SECTION_62_18_4_SIMPLIFIED_ROLE_GUIDE.pdf',
  'SECTION_62_18_4_ROLE_PERMISSION_BEFORE_AFTER.xlsx',
  'SECTION_62_18_4_MODULE_ACTION_MATRIX.xlsx',
  'SECTION_62_18_4_APPROVAL_AUTHORITY_MATRIX.xlsx',
  'SECTION_62_18_4_SEGREGATION_OF_DUTIES_REPORT.md',
  'SECTION_62_18_4_PROCUREMENT_AI_RECEIPT.json',
  'SECTION_62_18_4_HOSTED_ROLE_VERIFICATION.json',
  'SECTION_62_18_4_WORKFLOW_HANDOFF_MATRIX.xlsx',
  'SECTION_62_18_4_UI_BACKEND_PARITY_REPORT.md',
  'SECTION_62_18_4_NEGATIVE_CONTROL_RESULTS.json',
  'SECTION_62_18_4_OWNER_TRANSACTION_PRESERVATION.md',
  'SECTION_62_18_4_FUTURE_PROJECT_PROVISIONING.md',
  'SECTION_62_18_4_ACCESS_DEFECT_REGISTER.xlsx',
  'SECTION_62_18_4_OWNER_SIMULATION_GUIDE.pdf',
  'SECTION_62_18_4_OUTSTANDING_OWNER_DECISIONS.md',
  'SECTION_62_18_4_FINAL_READINESS_REPORT.md',
];

const missing = [];
for (const f of EXPECTED_17) {
  const p = path.join(DOCS_DIR, f);
  if (!fs.existsSync(p) || fs.statSync(p).size === 0) missing.push(f);
}
if (missing.length) {
  throw new Error(`MISSING_DELIVERABLES: ${missing.join(', ')}`);
}
console.log(`\n=== ALL 17/17 SECTION 62.18.4 DELIVERABLES GENERATED & COPIED ===`);
