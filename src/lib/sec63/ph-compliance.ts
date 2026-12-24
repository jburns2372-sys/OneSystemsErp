/**
 * Section 63 V2.1 — Sections 11, 12, 13: Philippine Taxation, Construction Billing,
 * BIR Form 2307 / EIS Export Readiness & Bank Payroll CSV Generator (BDO, BPI, Metrobank, UnionBank).
 *
 * Uses configurable effective-dated rates; never hard-codes universal tax/retention rates
 * and never represents technical EIS export readiness as formal BIR accreditation.
 */

export type PhTaxMode = 'VAT_INCLUSIVE' | 'VAT_EXCLUSIVE' | 'NON_VAT';
export type SupportedPayrollBank = 'BDO' | 'BPI' | 'METROBANK' | 'UNIONBANK';

export interface PhBillingInput {
  readonly grossCertifiedAmount: number;
  readonly taxMode: PhTaxMode;
  readonly vatRatePct: number; // e.g., 12 for VAT, 0 for NON_VAT
  readonly ewtRatePct: number; // configurable (e.g., 2% contractor EWT / Form 2307)
  readonly govVatWithholdingPct?: number; // e.g., 5% government final/creditable VAT withholding
  readonly retentionRatePct: number; // configurable default 10%
  readonly mobilizationRecoupmentRatePct: number; // e.g., 15%
  readonly outstandingMobilizationAdvance: number; // caps recoupment strictly
  readonly liquidatedDamages?: number;
  readonly otherAuthorizedDeductions?: number;
}

export interface PhBillingResult {
  readonly grossCertifiedAmount: number;
  readonly vatableBase: number;
  readonly outputVatAmount: number;
  readonly grossInvoiceTotal: number;
  readonly ewtForm2307Amount: number;
  readonly govVatWithholdingAmount: number;
  readonly retentionAmount: number;
  readonly mobilizationRecoupmentAmount: number;
  readonly liquidatedDamages: number;
  readonly otherDeductions: number;
  readonly totalDeductions: number;
  readonly netCollectibleAmount: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computePhConstructionBilling(input: PhBillingInput): PhBillingResult {
  const gross = round2(Math.max(0, input.grossCertifiedAmount));
  const vatRate = input.taxMode === 'NON_VAT' ? 0 : Math.max(0, input.vatRatePct) / 100;
  const ewtRate = Math.max(0, input.ewtRatePct) / 100;
  const govVatWhRate = Math.max(0, input.govVatWithholdingPct ?? 0) / 100;
  const retentionRate = Math.max(0, input.retentionRatePct) / 100;
  const recoupRate = Math.max(0, input.mobilizationRecoupmentRatePct) / 100;

  let vatableBase: number;
  let outputVatAmount: number;
  let grossInvoiceTotal: number;

  if (input.taxMode === 'VAT_INCLUSIVE' && vatRate > 0) {
    vatableBase = round2(gross / (1 + vatRate));
    outputVatAmount = round2(gross - vatableBase);
    grossInvoiceTotal = gross;
  } else if (input.taxMode === 'VAT_EXCLUSIVE' && vatRate > 0) {
    vatableBase = gross;
    outputVatAmount = round2(vatableBase * vatRate);
    grossInvoiceTotal = round2(vatableBase + outputVatAmount);
  } else {
    vatableBase = gross;
    outputVatAmount = 0;
    grossInvoiceTotal = gross;
  }

  // BIR EWT (Form 2307) & Government VAT Withholding are computed on the VAT-exclusive base
  const ewtForm2307Amount = round2(vatableBase * ewtRate);
  const govVatWithholdingAmount = round2(vatableBase * govVatWhRate);
  const retentionAmount = round2(grossInvoiceTotal * retentionRate);

  // Never recoup more than the remaining outstanding mobilization advance balance
  const uncappedRecoupment = round2(grossInvoiceTotal * recoupRate);
  const mobilizationRecoupmentAmount = round2(
    Math.min(uncappedRecoupment, Math.max(0, input.outstandingMobilizationAdvance))
  );

  const liquidatedDamages = round2(Math.max(0, input.liquidatedDamages ?? 0));
  const otherDeductions = round2(Math.max(0, input.otherAuthorizedDeductions ?? 0));

  const totalDeductions = round2(
    ewtForm2307Amount +
      govVatWithholdingAmount +
      retentionAmount +
      mobilizationRecoupmentAmount +
      liquidatedDamages +
      otherDeductions
  );

  const netCollectibleAmount = round2(Math.max(0, grossInvoiceTotal - totalDeductions));

  return {
    grossCertifiedAmount: gross,
    vatableBase,
    outputVatAmount,
    grossInvoiceTotal,
    ewtForm2307Amount,
    govVatWithholdingAmount,
    retentionAmount,
    mobilizationRecoupmentAmount,
    liquidatedDamages,
    otherDeductions,
    totalDeductions,
    netCollectibleAmount,
  };
}

export function validateRetentionRelease(params: {
  requestedReleaseAmount: number;
  accumulatedRetentionBalance: number;
}): { ok: boolean; error?: string } {
  if (params.requestedReleaseAmount <= 0) {
    return { ok: false, error: 'Retention release amount must be positive.' };
  }
  if (round2(params.requestedReleaseAmount) > round2(params.accumulatedRetentionBalance)) {
    return {
      ok: false,
      error: 'Retention release cannot exceed accumulated authorized retention balance.',
    };
  }
  return { ok: true };
}

export function buildBirEisExportPayload(params: {
  sellerTin: string;
  buyerTin: string;
  salesInvoiceNumber: string;
  issueDateIso: string;
  billing: PhBillingResult;
}) {
  return {
    schemaVersion: 'PH_EIS_TECHNICAL_READINESS_V1',
    certificationStatus: 'TECHNICAL_EXPORT_READY_NOT_BIR_ACCREDITED',
    documentType: 'SALES_INVOICE',
    salesInvoiceNumber: params.salesInvoiceNumber,
    issueDate: params.issueDateIso,
    sellerTin: params.sellerTin,
    buyerTin: params.buyerTin,
    currency: 'PHP',
    vatableSales: params.billing.vatableBase,
    vatAmount: params.billing.outputVatAmount,
    totalSalesAmount: params.billing.grossInvoiceTotal,
    withholdingTaxForm2307: params.billing.ewtForm2307Amount,
    netCollectible: params.billing.netCollectibleAmount,
  };
}

export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export interface BankPayrollRow {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly bankAccountNumber: string;
  readonly netPayPhp: number;
  readonly remarks?: string;
}

export function generateBankPayrollCsv(
  bank: SupportedPayrollBank,
  batchRef: string,
  rows: ReadonlyArray<BankPayrollRow>
): { fileName: string; bankTemplateStatus: string; csvContent: string } {
  const headersByBank: Record<SupportedPayrollBank, string[]> = {
    BDO: ['ACCOUNT_NO', 'EMPLOYEE_NAME', 'AMOUNT_PHP', 'BATCH_REF', 'REMARKS'],
    BPI: ['CREDIT_ACCT', 'PAYEE_NAME', 'CREDIT_AMT', 'REFERENCE_NO', 'PARTICULARS'],
    METROBANK: ['BENEFICIARY_ACCOUNT', 'BENEFICIARY_NAME', 'AMOUNT', 'BATCH_ID', 'NOTES'],
    UNIONBANK: ['ACCOUNT_NUMBER', 'FULL_NAME', 'NET_AMOUNT', 'DISBURSEMENT_REF', 'REMARKS'],
  };

  const lines = [headersByBank[bank].join(',')];
  for (const r of rows) {
    lines.push(
      [
        sanitizeCsvCell(r.bankAccountNumber),
        sanitizeCsvCell(r.employeeName),
        round2(r.netPayPhp).toFixed(2),
        sanitizeCsvCell(batchRef),
        sanitizeCsvCell(r.remarks || `Payroll ${batchRef}`),
      ].join(',')
    );
  }

  return {
    fileName: `${bank.toLowerCase()}_payroll_${batchRef.replace(/[^A-Za-z0-9_-]/g, '')}.csv`,
    bankTemplateStatus: 'STANDARD_CSV_EXPORT_READY_VERIFY_BANK_SPEC',
    csvContent: lines.join('\n'),
  };
}
