import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyDocumentSensitivity,
  evaluateDocumentAccessPolicy,
} from '@/lib/uboq/security/document-access-policy';

const REPO_ROOT = process.cwd();

test('Section 62.4.4 OBS-PERM-04: classifyDocumentSensitivity isolates confidential payroll/banking records', () => {
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_Workers.csv',
      documentRole: 'FINANCIAL_EVIDENCE',
      metadataJson: { traceability: { moduleName: 'M11 Payroll' } },
    }),
    'CONFIDENTIAL_PAYROLL_BANKING'
  );
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_Synthetic_Bank_Reconciliation.csv',
      documentRole: 'FINANCIAL_EVIDENCE',
    }),
    'CONFIDENTIAL_PAYROLL_BANKING'
  );
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_DR-A001_Partial_80packs.pdf',
      documentRole: 'PROCUREMENT',
      metadataJson: { traceability: { moduleName: 'M05 Delivery & Inventory' } },
    }),
    'DELIVERY_INVENTORY'
  );
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_Supplier_Invoice_SI-A001.pdf',
      documentRole: 'FINANCIAL_EVIDENCE',
    }),
    'FINANCIAL_COMMERCIAL'
  );
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_Quote_1_NorthBuild.pdf',
      documentRole: 'PROCUREMENT',
    }),
    'PROCUREMENT_VENDOR'
  );
  assert.equal(
    classifyDocumentSensitivity({
      fileName: 'TRN-A_Project_Specifications.pdf',
      documentRole: 'TECHNICAL_SPEC',
    }),
    'TECHNICAL_EXECUTION'
  );
});

test('Section 62.4.4 OBS-PERM-04: role-scoped category walls and Guest default download denial', () => {
  const payrollDoc = { fileName: 'TRN-A_Workers.csv', documentRole: 'FINANCIAL_EVIDENCE', metadataJson: { traceability: { moduleName: 'M11 Payroll' } } };
  const invoiceDoc = { fileName: 'TRN-A_Supplier_Invoice_SI-A001.pdf', documentRole: 'FINANCIAL_EVIDENCE' };
  const quoteDoc = { fileName: 'TRN-A_Quote_1_NorthBuild.pdf', documentRole: 'PROCUREMENT' };
  const deliveryDoc = { fileName: 'TRN-A_DR-A001_Partial_80packs.pdf', documentRole: 'PROCUREMENT', metadataJson: { traceability: { moduleName: 'M05 Delivery & Inventory' } } };
  const specSharedDoc = { fileName: 'TRN-A_Project_Specifications.pdf', documentRole: 'TECHNICAL_SPEC', metadataJson: { sharedWithGuest: true, guestDownloadAllowed: false } };
  const specUnsharedDoc = { fileName: 'TRN-B_Project_Specifications.pdf', documentRole: 'TECHNICAL_SPEC' };

  // Director: commercial/delivery/spec allowed, confidential payroll strictly denied
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_DIRECTOR', quoteDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_DIRECTOR', invoiceDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_DIRECTOR', payrollDoc, 'VIEW').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_DIRECTOR', payrollDoc, 'DOWNLOAD').allowed, false);

  // Finance Officer: financial & payroll allowed, vendor quotes denied
  assert.equal(evaluateDocumentAccessPolicy('FINANCE_OFFICER', invoiceDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('FINANCE_OFFICER', payrollDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('FINANCE_OFFICER', quoteDoc, 'DOWNLOAD').allowed, false);

  // Purchasing Officer: quotes & deliveries allowed, financial & payroll denied
  assert.equal(evaluateDocumentAccessPolicy('PURCHASING_OFFICER', quoteDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PURCHASING_OFFICER', deliveryDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PURCHASING_OFFICER', invoiceDoc, 'DOWNLOAD').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('PURCHASING_OFFICER', payrollDoc, 'DOWNLOAD').allowed, false);

  // Warehouseman: delivery/POD allowed, invoices/quotes/payroll denied
  assert.equal(evaluateDocumentAccessPolicy('WAREHOUSEMAN', deliveryDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('WAREHOUSEMAN', invoiceDoc, 'DOWNLOAD').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('WAREHOUSEMAN', quoteDoc, 'DOWNLOAD').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('WAREHOUSEMAN', payrollDoc, 'DOWNLOAD').allowed, false);

  // Project Engineer: technical/delivery allowed, financial/quotes/payroll denied
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_ENGINEER', specUnsharedDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_ENGINEER', invoiceDoc, 'DOWNLOAD').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_ENGINEER', quoteDoc, 'DOWNLOAD').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('PROJECT_ENGINEER', payrollDoc, 'DOWNLOAD').allowed, false);

  // Payroll Officer: payroll allowed, procurement quotes denied
  assert.equal(evaluateDocumentAccessPolicy('PAYROLL_OFFICER', payrollDoc, 'DOWNLOAD').allowed, true);
  assert.equal(evaluateDocumentAccessPolicy('PAYROLL_OFFICER', quoteDoc, 'DOWNLOAD').allowed, false);

  // Guest User (both GUEST_USER and GUEST USER aliases): view ONLY explicitly shared non-confidential, download denied by default
  for (const guestRole of ['GUEST_USER', 'GUEST USER']) {
    assert.equal(evaluateDocumentAccessPolicy(guestRole, specSharedDoc, 'VIEW').allowed, true);
    assert.equal(evaluateDocumentAccessPolicy(guestRole, specSharedDoc, 'DOWNLOAD').allowed, false);
    assert.equal(evaluateDocumentAccessPolicy(guestRole, specUnsharedDoc, 'VIEW').allowed, false);
    assert.equal(evaluateDocumentAccessPolicy(guestRole, payrollDoc, 'VIEW').allowed, false);
    assert.equal(evaluateDocumentAccessPolicy(guestRole, invoiceDoc, 'VIEW').allowed, false);
  }

  // Unknown role fails closed
  assert.equal(evaluateDocumentAccessPolicy('UNKNOWN_CUSTOM_ROLE', specSharedDoc, 'VIEW').allowed, false);
  assert.equal(evaluateDocumentAccessPolicy('', specSharedDoc, 'VIEW').allowed, false);
});

test('Section 62 Migration #56 forward and rollback SQL uphold FORCE RLS, DB anti-self-approval, no runtime DELETE, and R2 ledger guard', () => {
  const fwd = fs.readFileSync(
    path.join(REPO_ROOT, 'prisma/migrations/20261222010000_section62_approved_permission_policy/migration.sql'),
    'utf8'
  );
  const rb = fs.readFileSync(
    path.join(REPO_ROOT, 'prisma/migrations/rollbacks/20261222010000_section62_approved_permission_policy.rollback.sql'),
    'utf8'
  );
  assert.match(fwd, /CREATE TABLE IF NOT EXISTS public\."PaymentIssuanceRequest"/);
  assert.match(fwd, /PaymentIssuanceRequest_no_self_approve_chk/);
  assert.match(fwd, /PaymentIssuanceRequest_no_self_release_chk/);
  assert.match(fwd, /ALTER TABLE public\."PaymentIssuanceRequest" FORCE ROW LEVEL SECURITY/);
  assert.match(fwd, /REVOKE ALL ON TABLE public\."PaymentIssuanceRequest" FROM PUBLIC/);
  assert.match(fwd, /OWNER TO oserp_migrations_owner/);
  assert.match(fwd, /TO oserp_compat_app/);
  assert.match(fwd, /GRANT SELECT, INSERT, UPDATE ON public\."PaymentIssuanceRequest"/);
  assert.doesNotMatch(fwd, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\."PaymentIssuanceRequest"/);
  assert.match(fwd, /uboq_check_tenant_rls\("projectId"\)/);
  assert.match(fwd, /'MATERIAL_REQUEST'/);
  assert.match(fwd, /SET "canReleasePayment" = false[\s\S]*'WORKER_DATABASE'/);
  assert.match(rb, /DROP TABLE IF EXISTS public\."PaymentIssuanceRequest"/);
  assert.match(rb, /DELETE FROM public\."Module" WHERE "moduleName" = 'MATERIAL_REQUEST'/);
  assert.doesNotMatch(rb, /DELETE FROM public\._prisma_migrations/);
});

test('Section 62.4.1-62.4.4 backend routes, LinkedTransactionDocuments and download endpoint enforce separation of duties, DB RolePermissions & audit logging', () => {
  const financeRoute = fs.readFileSync(path.join(REPO_ROOT, 'apps/aws-backend/src/routes/finance.ts'), 'utf8');
  assert.match(financeRoute, /requirePermission\(userId,\s*'PAYMENT_ISSUANCE',\s*'canReleasePayment'/);
  assert.match(financeRoute, /PAYMENT_REQUEST_CREATED/);
  assert.match(financeRoute, /PAYMENT_REQUEST_SUBMITTED/);
  assert.match(financeRoute, /PAYMENT_REQUEST_APPROVED/);
  assert.match(financeRoute, /PAYMENT_REQUEST_RELEASED/);
  assert.match(financeRoute, /preparedById === userId \|\| existing\.submittedById === userId/);
  assert.match(financeRoute, /paymentRef must be a non-empty reference/);

  const downloadRoute = fs.readFileSync(
    path.join(REPO_ROOT, 'src/app/api/projects/[id]/documents/[docId]/download/route.ts'),
    'utf8'
  );
  assert.match(downloadRoute, /evaluateDocumentAccessPolicy/);
  assert.match(downloadRoute, /DOCUMENT_DOWNLOADED/);
  assert.match(downloadRoute, /DOCUMENT_DOWNLOAD_DENIED/);

  const linkedPanel = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/documents/LinkedTransactionDocuments.tsx'),
    'utf8'
  );
  assert.match(linkedPanel, /requireProjectDocumentPermission\(actor\.role,\s*'canView'\)/);
  assert.match(linkedPanel, /requireProjectDocumentPermission\(actor\.role,\s*'canDownloadAttachment'\)/);
  assert.match(linkedPanel, /canDownload:\s*canDownloadVaultPerm && dlDecision\.allowed/);

  const canvassRoute = fs.readFileSync(path.join(REPO_ROOT, 'apps/aws-backend/src/routes/canvass.ts'), 'utf8');
  assert.match(canvassRoute, /requirePermission\(userId,\s*'PROCUREMENT',\s*'canCreate'/);

  const supplierRoute = fs.readFileSync(path.join(REPO_ROOT, 'apps/aws-backend/src/routes/supplierActions.ts'), 'utf8');
  assert.match(supplierRoute, /requirePermission\(userId,\s*'PROCUREMENT',\s*'canCreate'/);
  assert.match(supplierRoute, /Access Denied\|Unauthorized Action\|FORBIDDEN[\s\S]*403/);

  const prismaRls = fs.readFileSync(path.join(REPO_ROOT, 'apps/aws-backend/src/lib/prismaRls.ts'), 'utf8');
  assert.match(prismaRls, /finance\/payment-requests/);
});
