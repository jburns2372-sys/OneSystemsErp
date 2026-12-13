import assert from 'node:assert/strict';
import {
  buildCollectionsComputation,
  computeBillingDeductions,
  type RawBillingForCollections,
  type RawProjectForCollections,
} from '../../src/lib/collections/accounting';
import {
  buildCollectionReportTable,
  exportCollectionReportToPdf,
  exportCollectionReportToXlsx,
} from '../../src/lib/collections/report-exporter';
import type {
  Bir2307CertificateRecord,
  CollectionPaymentMeta,
  CollectionsReportKey,
  CollectionsWorkspacePayload,
} from '../../src/lib/collections/types';

async function run() {
  // 1. Exact Section 16 Deterministic Deductions Check
  const ded = computeBillingDeductions({
    grossBilling: 1_000_000,
    advanceRecoupment: 100_000,
    retention: 50_000,
    creditableIncomeTaxWithheld: 20_000,
    creditableVatWithheld: 50_000,
    otherDeductions: 0,
  });
  assert.equal(ded.totalDeductions, 220_000);
  assert.equal(ded.netCollectibleAmount, 780_000);
  assert.equal(ded.totalWithholdingTax, 70_000);
  assert.equal(ded.retention, 50_000);
  assert.equal(ded.advanceRecoupment, 100_000);
  assert.equal(ded.creditableIncomeTaxWithheld, 20_000);
  assert.equal(ded.creditableVatWithheld, 50_000);

  const project: RawProjectForCollections = {
    id: 'proj-gov-001',
    name: 'Synthetic Government Engineering Project',
    client: 'DPWH Regional Office',
    contractNumber: 'CON-2026-GOV-001',
    status: 'ACTIVE',
    contractAmount: 2_000_000,
    retentionPercentage: 5,
    withholdingTaxPercentage: 2,
    mobilizationAdvanceAmount: 0,
    paymentTerms: '30 days',
    approvedVariationOrderTotal: 250_000,
    awardedBoqCount: 12,
  };

  // Advance mobilization billing: PHP 300,000 received in cash
  const advanceBilling: RawBillingForCollections = {
    id: 'bil-adv-1',
    projectId: project.id,
    billingNumber: 'MOB-2026-001',
    billingType: 'MOBILIZATION_ADVANCE',
    billingDate: '2026-10-01',
    billingPeriodFrom: '2026-10-01',
    billingPeriodTo: '2026-10-01',
    currentBillingAmount: 300_000,
    status: 'PAID',
    approvedById: 'usr-approver',
    deductions: [
      {
        grossBilling: 300_000,
        retention: 0,
        withholdingTax: 0,
        vat: 0,
        mobilizationAdvanceRecoupment: 0,
        previousOverpayment: 0,
        liquidatedDamages: 0,
        backCharges: 0,
        otherDeductions: 0,
        netAmountDue: 300_000,
      },
    ],
    payments: [
      {
        id: 'pay-adv-1',
        amountPaid: 300_000,
        paymentDate: '2026-10-05',
        paymentReferenceNumber: 'ADA-ADV-001',
        bankOrCheckNumber: 'LBP-001',
        orNumber: 'OR-ADV-001',
        ewtCertificateReference: null,
        paymentStatus: 'PAID',
        remarks: 'Mobilization advance collected',
        createdAt: '2026-10-05',
      },
    ],
  };

  // Progress Billing #1 — First partial collection PHP 500,000 + one bounced check PHP 100,000 (excluded!)
  const pb1AfterFirstPayment: RawBillingForCollections = {
    id: 'bil-pb-1',
    projectId: project.id,
    billingNumber: 'PB-2026-001',
    billingType: 'PROGRESS',
    billingDate: '2026-11-01',
    billingPeriodFrom: '2026-10-01',
    billingPeriodTo: '2026-10-31',
    currentBillingAmount: 1_000_000,
    status: 'PARTIALLY_PAID',
    approvedById: 'usr-approver',
    deductions: [
      {
        grossBilling: 1_000_000,
        mobilizationAdvanceRecoupment: 100_000,
        retention: 50_000,
        withholdingTax: 20_000,
        vat: 50_000,
        previousOverpayment: 0,
        liquidatedDamages: 0,
        backCharges: 0,
        otherDeductions: 0,
        netAmountDue: 780_000,
      },
    ],
    payments: [
      {
        id: 'pay-pb1-1',
        amountPaid: 500_000,
        paymentDate: '2026-11-10',
        paymentReferenceNumber: 'ADA-PB1-001',
        bankOrCheckNumber: 'LBP-101',
        orNumber: 'OR-101',
        ewtCertificateReference: null,
        paymentStatus: 'PAID',
        remarks: 'First partial collection (Form 2307 pending)',
        createdAt: '2026-11-10',
      },
      {
        id: 'pay-pb1-bounced',
        amountPaid: 100_000,
        paymentDate: '2026-11-12',
        paymentReferenceNumber: 'CHK-BOUNCE-1',
        bankOrCheckNumber: 'CHK-999',
        orNumber: null,
        ewtCertificateReference: null,
        paymentStatus: 'BOUNCED',
        remarks: 'Returned NSF check',
        createdAt: '2026-11-12',
      },
    ],
  };

  const payMeta = new Map<string, CollectionPaymentMeta>();
  payMeta.set('pay-pb1-bounced', {
    paymentId: 'pay-pb1-bounced',
    receiptId: null,
    receiptReference: null,
    projectId: project.id,
    billingId: pb1AfterFirstPayment.id,
    paymentMethod: 'CHECK',
    clearanceStatus: 'BOUNCED',
    approvalStatus: 'REVERSED',
    bir2307Status: 'PENDING',
    supportingDocName: null,
    supportingDocRef: null,
    idempotencyKey: null,
    recordedById: 'usr-fin',
    verifiedById: null,
    verifiedAt: null,
    reversedById: 'usr-fin',
    reversedAt: '2026-11-13',
    reversalReason: 'Check bounced NSF',
    updatedAt: '2026-11-13',
  });

  // Step A: After first collection (PHP 500,000), BIR 2307 pending
  const stepA = buildCollectionsComputation({
    projects: [project],
    billings: [advanceBilling, pb1AfterFirstPayment],
    scheduleMetaByBillingId: new Map(),
    paymentMetaByPaymentId: payMeta,
    certificates: [],
    taxRules: [],
    asOfDate: new Date('2026-11-15T00:00:00Z'),
  });
  assert.equal(stepA.overview.originalContractAmount, 2_000_000);
  assert.equal(stepA.overview.approvedVariationOrders, 250_000);
  assert.equal(stepA.overview.revisedContractAmount, 2_250_000);
  assert.equal(stepA.overview.totalApprovedProgressBillings, 1_000_000, 'Advance must NOT inflate progress revenue');
  assert.equal(stepA.overview.totalDownpaymentsAndAdvancesReceived, 300_000);
  assert.equal(stepA.overview.totalAdvanceRecouped, 100_000);
  assert.equal(stepA.overview.remainingUnrecoupedAdvances, 200_000);
  assert.equal(stepA.overview.outstandingRegularReceivable, 280_000, 'Remaining regular AR after 500k must be 280k (bounced excluded)');
  assert.equal(stepA.overview.creditableIncomeTaxWithheld, 20_000);
  assert.equal(stepA.overview.creditableVatWithheld, 50_000);
  assert.equal(stepA.overview.outstandingRetentionReceivable, 50_000);
  assert.equal(stepA.overview.pendingWithholdingTaxCertificates, 70_000);
  assert.equal(stepA.overview.verifiedTaxCredits, 0);
  assert.equal(stepA.missingCertificateBillings.length, 1);

  // Step B: Second collection (PHP 280,000) + Verified BIR Form 2307 (PHP 70,000) + Retention Release (PHP 50,000) collected
  const pb1Settled: RawBillingForCollections = {
    ...pb1AfterFirstPayment,
    status: 'PAID',
    payments: [
      ...pb1AfterFirstPayment.payments,
      {
        id: 'pay-pb1-2',
        amountPaid: 280_000,
        paymentDate: '2026-11-20',
        paymentReferenceNumber: 'ADA-PB1-002',
        bankOrCheckNumber: 'LBP-102',
        orNumber: 'OR-102',
        ewtCertificateReference: '2307-2026-001',
        paymentStatus: 'PAID',
        remarks: 'Second and final collection for PB-1',
        createdAt: '2026-11-20',
      },
    ],
  };

  const retReleaseBilling: RawBillingForCollections = {
    id: 'bil-ret-1',
    projectId: project.id,
    billingNumber: 'RET-2026-001',
    billingType: 'RETENTION_RELEASE',
    billingDate: '2026-12-01',
    billingPeriodFrom: '2026-12-01',
    billingPeriodTo: '2026-12-01',
    currentBillingAmount: 50_000,
    status: 'PAID',
    approvedById: 'usr-approver',
    deductions: [
      {
        grossBilling: 50_000,
        retention: 0,
        withholdingTax: 0,
        vat: 0,
        mobilizationAdvanceRecoupment: 0,
        previousOverpayment: 0,
        liquidatedDamages: 0,
        backCharges: 0,
        otherDeductions: 0,
        netAmountDue: 50_000,
      },
    ],
    payments: [
      {
        id: 'pay-ret-1',
        amountPaid: 50_000,
        paymentDate: '2026-12-05',
        paymentReferenceNumber: 'ADA-RET-001',
        bankOrCheckNumber: 'LBP-201',
        orNumber: 'OR-201',
        ewtCertificateReference: null,
        paymentStatus: 'PAID',
        remarks: 'Retention release collected',
        createdAt: '2026-12-05',
      },
    ],
  };

  const verifiedCert: Bir2307CertificateRecord = {
    id: 'cert-2307-1',
    projectId: project.id,
    projectName: project.name,
    contractRef: project.contractNumber,
    withholdingAgent: 'DPWH Regional Office',
    payorTin: '000-123-456-000',
    payeeTin: '009-876-543-000',
    billingIds: [pb1Settled.id],
    billingNumbers: [pb1Settled.billingNumber],
    paymentIds: ['pay-pb1-1', 'pay-pb1-2'],
    receiptIds: [],
    taxableMonthOrQuarter: 'Q4',
    taxableYear: 2026,
    lines: [
      { atcCode: 'WC120', taxClassification: 'EWT_INCOME_TAX', taxableBase: 1_000_000, taxRate: 2, taxWithheld: 20_000 },
      { atcCode: 'WV010', taxClassification: 'CREDITABLE_VAT', taxableBase: 1_000_000, taxRate: 5, taxWithheld: 50_000 },
    ],
    ewtAmount: 20_000,
    vatWithheldAmount: 50_000,
    otherWithheldAmount: 0,
    totalTaxWithheld: 70_000,
    certificateRef: '2307-2026-001',
    issueDate: '2026-11-22',
    receiptDate: '2026-11-25',
    uploadedDocumentName: 'BIR_2307_PB1.pdf',
    uploadedDocumentRef: null,
    verificationStatus: 'VERIFIED',
    utilizedAmount: 0,
    remainingCredit: 70_000,
    remarks: 'Verified against official DPWH Form 2307',
    amendmentHistory: [],
    createdById: 'usr-fin',
    createdAt: '2026-11-25',
    verifiedById: 'usr-approver',
    verifiedAt: '2026-11-26',
  };

  const stepB = buildCollectionsComputation({
    projects: [project],
    billings: [advanceBilling, pb1Settled, retReleaseBilling],
    scheduleMetaByBillingId: new Map(),
    paymentMetaByPaymentId: payMeta,
    certificates: [verifiedCert],
    taxRules: [],
    asOfDate: new Date('2026-12-10T00:00:00Z'),
  });

  const pb1Row = stepB.billings.find((b) => b.id === pb1Settled.id)!;
  assert.equal(pb1Row.actualCashCollected, 780_000, 'PB-1 total cash collected = 500k + 280k');
  assert.equal(pb1Row.outstandingRegularBalance, 0, 'PB-1 remaining regular receivable = 0');
  assert.equal(stepB.overview.outstandingRegularReceivable, 0);
  assert.equal(stepB.overview.outstandingRetentionReceivable, 0, 'Retention release collected reduces retention receivable to 0');
  assert.equal(stepB.overview.totalApprovedProgressBillings, 1_000_000, 'Retention release must NOT inflate project revenue');
  assert.equal(stepB.overview.totalActualCashCollections, 1_130_000, '300k advance + 780k progress + 50k retention release');
  assert.equal(stepB.overview.creditableIncomeTaxWithheld, 20_000, 'EWT recorded once');
  assert.equal(stepB.overview.creditableVatWithheld, 50_000, 'VAT withheld recorded once');
  assert.equal(stepB.overview.totalAdvanceRecouped, 100_000, 'Advance recoupment recorded once');
  assert.equal(stepB.overview.verifiedTaxCredits, 70_000);
  assert.equal(stepB.overview.pendingWithholdingTaxCertificates, 0);
  assert.equal(stepB.missingCertificateBillings.length, 0);

  // Step C: Verify all 8 essential reports export cleanly to BOTH Excel (.xlsx) and PDF (.pdf)
  const payload: CollectionsWorkspacePayload = {
    scope: 'PROJECT',
    selectedProjectId: project.id,
    generatedAt: '2026-12-10T00:00:00Z',
    companyCoverage: {
      complete: true,
      discoveryStatus: 'OK',
      discoveredProjectCount: 1,
      disclosureMessage: null,
    },
    actor: {
      userId: 'usr-approver',
      role: 'SUPER_ADMIN',
      canRecordCollection: true,
      canVerifyCollection: true,
      canManageBillings: true,
      canManageTaxRules: true,
    },
    projects: stepB.projectOptions,
    overview: stepB.overview,
    billings: stepB.billings,
    payments: stepB.payments,
    certificates: [verifiedCert],
    missingCertificateBillings: stepB.missingCertificateBillings,
    retentionRegister: stepB.retentionRegister,
    advanceRegister: stepB.advanceRegister,
    taxRules: [],
    aging: stepB.aging,
    cashFlowForecast: stepB.cashFlowForecast,
    prerequisiteNotices: stepB.prerequisiteNotices,
  };

  const allReports: CollectionsReportKey[] = [
    'BILLING_COLLECTION_STATEMENT',
    'STATEMENT_OF_ACCOUNTS',
    'AR_AGING',
    'COLLECTION_FORECAST_CASHFLOW',
    'WITHHOLDING_TAX_BIR_2307',
    'RETENTION_REGISTER',
    'ADVANCE_RECOUPMENT',
    'CONSOLIDATED_PROJECT_COLLECTIONS',
  ];

  for (const rKey of allReports) {
    const spec = buildCollectionReportTable(payload, rKey);
    const xlsxBuf = await exportCollectionReportToXlsx(spec);
    const pdfBuf = exportCollectionReportToPdf(spec);
    assert.ok(xlsxBuf.length > 1000 && xlsxBuf.subarray(0, 2).toString('utf8') === 'PK', `XLSX invalid for ${rKey}`);
    assert.ok(pdfBuf.length > 300 && pdfBuf.subarray(0, 8).toString('utf8') === '%PDF-1.4', `PDF invalid for ${rKey}`);
  }

  console.log('PROJECT_COLLECTIONS_ACCOUNTING_AND_EXPORTS: 100% PASS (Section 16 deterministic scenario + 8/8 XLSX & PDF exports)');
}

run().catch((err) => {
  console.error('PROJECT_COLLECTIONS_TEST_FAILED:', err);
  process.exit(1);
});
