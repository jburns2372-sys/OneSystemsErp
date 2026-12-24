/**
 * Section 63 V2.1 — Workstream 63.8 Centralized Data Import Center
 * Supported templates, duplicate detection, formula-injection-safe annotated error export,
 * and atomic pre-posting batch rollback eligibility validation.
 */

export const IMPORT_TEMPLATES = [
  'EMPLOYEES',
  'SUPPLIERS',
  'SUBCONTRACTORS',
  'MATERIALS',
  'OPENING_INVENTORY',
  'EQUIPMENT',
  'PROJECTS',
  'CHART_OF_ACCOUNTS',
  'OPENING_BALANCES',
  'OUTSTANDING_RECEIVABLES',
  'OUTSTANDING_PAYABLES',
] as const;

export type ImportTemplateType = (typeof IMPORT_TEMPLATES)[number];

export interface ImportRowValidationIssue {
  readonly worksheet: string;
  readonly rowNumber: number;
  readonly column: string;
  readonly originalValue: string;
  readonly error: string;
  readonly recommendedCorrection: string;
}

export function sanitizeSpreadsheetCell(value: unknown): string {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function canRollbackImportBatch(batch: {
  status: string;
  downstreamPosted: boolean;
  tenantId: string;
  companyId: string;
  actorTenantId: string;
  actorCompanyId: string;
}): { eligible: true } | { eligible: false; code: string; reason: string } {
  if (batch.tenantId !== batch.actorTenantId || batch.companyId !== batch.actorCompanyId) {
    return {
      eligible: false,
      code: 'IMPORT_ROLLBACK_SCOPE_MISMATCH',
      reason: 'Import batch does not belong to the active tenant and legal company.',
    };
  }
  if (batch.status !== 'IMPORTED') {
    return {
      eligible: false,
      code: 'IMPORT_ROLLBACK_INVALID_STATUS',
      reason: `Only IMPORTED batches can be rolled back (current status: ${batch.status}).`,
    };
  }
  if (batch.downstreamPosted) {
    return {
      eligible: false,
      code: 'IMPORT_ROLLBACK_DOWNSTREAM_POSTED',
      reason: 'Atomic Undo Import is blocked because downstream transactions have already posted against this batch. Use a governed reversal entry instead.',
    };
  }
  return { eligible: true };
}
