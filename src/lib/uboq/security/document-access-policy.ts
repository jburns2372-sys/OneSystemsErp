/**
 * Section 62.4.4 — Owner-Approved Role-Appropriate Document Access Policy (OBS-PERM-04)
 *
 * Enforces category- and sensitivity-scoped server-side authorization on top of
 * project membership, FORCE RLS, and DOCUMENTS RolePermission grants.
 * Never grants blanket confidential payroll/banking access to unrelated roles,
 * and denies GUEST_USER general viewing or default downloading.
 */

export type DocumentSensitivityClass =
  | 'CONFIDENTIAL_PAYROLL_BANKING'
  | 'FINANCIAL_COMMERCIAL'
  | 'PROCUREMENT_VENDOR'
  | 'DELIVERY_INVENTORY'
  | 'TECHNICAL_EXECUTION'
  | 'CONTRACT_COMMERCIAL'
  | 'OTHER_UNCLASSIFIED';

export interface DocumentPolicyInput {
  readonly fileName: string;
  readonly documentRole: string;
  readonly metadataJson?: unknown;
}

export interface DocumentPolicyDecision {
  readonly allowed: boolean;
  readonly sensitivityClass: DocumentSensitivityClass;
  readonly reason: string;
}

function extractMeta(metadataJson: unknown): {
  moduleName: string;
  transactionRef: string;
  documentRef: string;
  sharedWithGuest: boolean;
  guestDownloadAllowed: boolean;
} {
  const m =
    metadataJson && typeof metadataJson === 'object'
      ? (metadataJson as Record<string, unknown>)
      : null;
  const trace =
    m?.traceability && typeof m.traceability === 'object'
      ? (m.traceability as Record<string, unknown>)
      : null;
  return {
    moduleName: String(trace?.moduleName || '').toUpperCase(),
    transactionRef: String(trace?.transactionRef || '').toUpperCase(),
    documentRef: String(trace?.documentRef || '').toUpperCase(),
    sharedWithGuest: m?.sharedWithGuest === true,
    guestDownloadAllowed: m?.guestDownloadAllowed === true,
  };
}

/**
 * Classifies a stored project document deterministically into its governing security category.
 * Ambiguous or unclassified confidential records fail closed (never broadly exposed).
 */
export function classifyDocumentSensitivity(doc: DocumentPolicyInput): DocumentSensitivityClass {
  const role = String(doc.documentRole || '').trim().toUpperCase();
  const fname = String(doc.fileName || '').trim().toUpperCase();
  const meta = extractMeta(doc.metadataJson);

  // 1. Highest protection: Employee, Payroll, DTR, Bank Reconciliation, Personal data
  if (
    meta.moduleName.includes('PAYROLL') ||
    /PAYROLL|DTR|WORKERS\.CSV|BANK_RECON|PAYSLIP|EMPLOYEE_PERSONAL|SSS|PHILHEALTH|PAGIBIG/.test(fname)
  ) {
    return 'CONFIDENTIAL_PAYROLL_BANKING';
  }

  // 2. Delivery, Receiving, Inspection, Inventory, Material Issuance / Returns
  if (
    meta.moduleName.includes('DELIVERY') ||
    meta.moduleName.includes('INVENTORY') ||
    meta.moduleName.includes('ISSUANCE') ||
    /DR-[AB]\d+|POD_PHOTO|INSPECTION_ISSUANCE_RETURN/.test(fname)
  ) {
    return 'DELIVERY_INVENTORY';
  }

  // 3. Financial Commercial (Invoices, Petty Cash, Billing, Collections, Retention, Equipment Cost)
  if (
    role === 'FINANCIAL_EVIDENCE' ||
    meta.moduleName.includes('FINANCE') ||
    meta.moduleName.includes('BILLING') ||
    meta.moduleName.includes('COLLECTION') ||
    meta.moduleName.includes('EQUIPMENT') ||
    /INVOICE|PETTYCASH|ADVANCE_AGREEMENT|PROGRESS_AND_FINAL_CLAIMS|RETENTION_RELEASE|UTILIZATION_LOG|MAINTENANCE/.test(fname)
  ) {
    return 'FINANCIAL_COMMERCIAL';
  }

  // 4. Procurement, MRF, Quotations, Canvassing, Suppliers, Subcontracts, MML/Benchmark
  if (
    role === 'PROCUREMENT' ||
    meta.moduleName.includes('PROCUREMENT') ||
    meta.moduleName.includes('SUBCONTRACT') ||
    /QUOTE_|SUPPLIERS|MRF_|PO_REQUEST|MASTERMATERIALSLIST|PROCUREMENTBENCHMARK|RESOURCECROSSWALK|SUBCONTRACT|MEASURED_UNITRATE|MEASUREMENT_CERTIFICATE|CERTIFIED_PROGRESS|CATALOG_WORKERS|MASTER_DIRECTORY/.test(fname)
  ) {
    return 'PROCUREMENT_VENDOR';
  }

  // 5. Technical, BOQ, ADE, DUPA, Schedule, Accomplishment, VO, Closeout, Specs, Permits
  if (
    [
      'CONTRACT_BOQ',
      'AGENCY_ESTIMATE',
      'DUPA',
      'TECHNICAL_SPEC',
      'DRAWING',
      'SCHEDULE',
      'PROGRESS_EVIDENCE',
      'PERMIT',
    ].includes(role) ||
    meta.moduleName.includes('SCHEDUL') ||
    meta.moduleName.includes('ACCOMPLISH') ||
    meta.moduleName.includes('VARIATION') ||
    meta.moduleName.includes('CLOSEOUT')
  ) {
    return 'TECHNICAL_EXECUTION';
  }

  // 6. Contract Commercial (NOA, NTP, Contract Agreement)
  if (role === 'CONTRACT') {
    return 'CONTRACT_COMMERCIAL';
  }

  return 'OTHER_UNCLASSIFIED';
}

const GLOBAL_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS']);

/**
 * Evaluates whether `roleCode` is permitted to VIEW or DOWNLOAD a specific document
 * within an already project-authorized context.
 */
export function evaluateDocumentAccessPolicy(
  roleCode: string,
  doc: DocumentPolicyInput,
  action: 'VIEW' | 'DOWNLOAD'
): DocumentPolicyDecision {
  const role = String(roleCode || '').trim().toUpperCase().replace(/\s+/g, '_');
  const sensitivity = classifyDocumentSensitivity(doc);
  const meta = extractMeta(doc.metadataJson);
  const fname = String(doc.fileName || '').toUpperCase();

  if (!role) {
    return { allowed: false, sensitivityClass: sensitivity, reason: 'MISSING_ROLE' };
  }

  // SUPER_ADMIN retains full governed administrative oversight
  if (GLOBAL_ADMIN_ROLES.has(role)) {
    return { allowed: true, sensitivityClass: sensitivity, reason: 'ADMIN_GOVERNED_ACCESS' };
  }

  // GUEST_USER: NO general document access; VIEW only for explicitly shared non-confidential records; NO default download
  if (role === 'GUEST_USER' || role === 'GUEST') {
    if (sensitivity === 'CONFIDENTIAL_PAYROLL_BANKING' || sensitivity === 'FINANCIAL_COMMERCIAL') {
      return { allowed: false, sensitivityClass: sensitivity, reason: 'GUEST_CONFIDENTIAL_DENIED' };
    }
    if (!meta.sharedWithGuest) {
      return { allowed: false, sensitivityClass: sensitivity, reason: 'GUEST_NOT_EXPLICITLY_SHARED' };
    }
    if (action === 'DOWNLOAD' && !meta.guestDownloadAllowed) {
      return { allowed: false, sensitivityClass: sensitivity, reason: 'GUEST_DOWNLOAD_DENIED_BY_DEFAULT' };
    }
    return { allowed: true, sensitivityClass: sensitivity, reason: 'GUEST_EXPLICITLY_SHARED_VIEW' };
  }

  // PROJECT_DIRECTOR & PROJECT_MANAGER: assigned-project operational & commercial docs; protect confidential employee payroll/banking
  if (role === 'PROJECT_DIRECTOR' || role === 'PROJECT_MANAGER') {
    if (sensitivity === 'CONFIDENTIAL_PAYROLL_BANKING') {
      return { allowed: false, sensitivityClass: sensitivity, reason: 'CONFIDENTIAL_PAYROLL_PROTECTED' };
    }
    return { allowed: true, sensitivityClass: sensitivity, reason: 'MANAGEMENT_ASSIGNED_PROJECT_ACCESS' };
  }

  // PROJECT_ENGINEER: technical, BOQ, scheduling, accomplishment, delivery/MRF execution docs; NO confidential financial/payroll/quotes
  if (role === 'PROJECT_ENGINEER') {
    if (sensitivity === 'TECHNICAL_EXECUTION' || sensitivity === 'CONTRACT_COMMERCIAL' || sensitivity === 'DELIVERY_INVENTORY') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'ENGINEER_TECHNICAL_EXECUTION_ACCESS' };
    }
    if (
      sensitivity === 'PROCUREMENT_VENDOR' &&
      /MRF_|MASTERMATERIALSLIST|RESOURCECROSSWALK|PROCUREMENTBENCHMARK|SUBCONTRACT|MEASUREMENT_CERTIFICATE|CERTIFIED_PROGRESS|MEASURED_UNITRATE/.test(fname)
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'ENGINEER_PROCUREMENT_EXECUTION_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'ENGINEER_FINANCIAL_AND_VENDOR_RESTRICTED' };
  }

  // FINANCE_OFFICER: financial, billing, collections, invoices, payroll approval/reconciliation, contract/BOQ & PO/subcontract supporting docs
  if (role === 'FINANCE_OFFICER') {
    if (
      sensitivity === 'FINANCIAL_COMMERCIAL' ||
      sensitivity === 'CONFIDENTIAL_PAYROLL_BANKING' ||
      sensitivity === 'CONTRACT_COMMERCIAL' ||
      sensitivity === 'TECHNICAL_EXECUTION'
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'FINANCE_AUTHORIZED_SUPPORTING_ACCESS' };
    }
    if (
      sensitivity === 'PROCUREMENT_VENDOR' &&
      /PO_REQUEST|PROCUREMENTBENCHMARK|MASTERMATERIALSLIST|SUBCONTRACT|CERTIFIED_PROGRESS|MEASUREMENT_CERTIFICATE|MEASURED_UNITRATE/.test(fname)
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'FINANCE_PROCUREMENT_RECON_ACCESS' };
    }
    if (sensitivity === 'DELIVERY_INVENTORY') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'FINANCE_AP_DELIVERY_PROOF_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'FINANCE_CATEGORY_RESTRICTED' };
  }

  // PURCHASING_OFFICER: procurement, MRF, quotes, canvassing, benchmarks, POs, BOQ/ADE/DUPA/specs; NO confidential payroll/banking/billing
  if (role === 'PURCHASING_OFFICER') {
    if (sensitivity === 'PROCUREMENT_VENDOR' || sensitivity === 'DELIVERY_INVENTORY') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'PURCHASING_PROCUREMENT_ACCESS' };
    }
    if (
      sensitivity === 'TECHNICAL_EXECUTION' &&
      ['CONTRACT_BOQ', 'AGENCY_ESTIMATE', 'DUPA', 'TECHNICAL_SPEC'].includes(String(doc.documentRole || '').toUpperCase())
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'PURCHASING_BOQ_SPEC_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'PURCHASING_FINANCIAL_AND_CONFIDENTIAL_RESTRICTED' };
  }

  // WAREHOUSEMAN: delivery, receiving, inspection, inventory, issuance & MML/MRF/specs; NO financial/payroll/quotes/contract pricing
  if (role === 'WAREHOUSEMAN') {
    if (sensitivity === 'DELIVERY_INVENTORY') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'WAREHOUSE_DELIVERY_INVENTORY_ACCESS' };
    }
    if (
      sensitivity === 'PROCUREMENT_VENDOR' &&
      /MASTERMATERIALSLIST|MRF_|PO_REQUEST|RESOURCECROSSWALK/.test(fname)
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'WAREHOUSE_RECEIVING_REF_ACCESS' };
    }
    if (String(doc.documentRole || '').toUpperCase() === 'TECHNICAL_SPEC') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'WAREHOUSE_TECH_SPEC_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'WAREHOUSE_FINANCIAL_AND_COMMERCIAL_RESTRICTED' };
  }

  // PAYROLL_OFFICER: payroll & worker/DTR documents only
  if (role === 'PAYROLL_OFFICER') {
    if (sensitivity === 'CONFIDENTIAL_PAYROLL_BANKING') {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'PAYROLL_OFFICER_AUTHORIZED_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'PAYROLL_CATEGORY_RESTRICTED' };
  }

  // EQUIPMENT_MANAGER: equipment utilization/deployment/maintenance & technical specs
  if (role === 'EQUIPMENT_MANAGER') {
    if (
      meta.moduleName.includes('EQUIPMENT') ||
      /DEPLOYMENT_AND_MAINTENANCE|UTILIZATION_LOG|CATALOG_WORKERS_ASSETS/.test(fname) ||
      String(doc.documentRole || '').toUpperCase() === 'TECHNICAL_SPEC'
    ) {
      return { allowed: true, sensitivityClass: sensitivity, reason: 'EQUIPMENT_MANAGER_AUTHORIZED_ACCESS' };
    }
    return { allowed: false, sensitivityClass: sensitivity, reason: 'EQUIPMENT_CATEGORY_RESTRICTED' };
  }

  // Default fail-closed for any unmapped role or ambiguous classification
  return { allowed: false, sensitivityClass: sensitivity, reason: 'ROLE_OR_CATEGORY_DENIED_FAIL_CLOSED' };
}
