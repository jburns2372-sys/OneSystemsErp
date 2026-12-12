import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, applyProjectRlsSessionVars, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { resolveActorLayoutCapabilities, SavedLayoutError } from '@/lib/uboq/templates/saved-layouts';
import type { AwardedBoqRowClassification, AwardedBoqVerificationReport } from '@/lib/uboq/awarded-boq-reconciler';
import {
  buildMasterBoqDatasetFromSource,
  exportMasterReportToPdfBuffer,
  exportMasterReportToXlsxBuffer,
  MASTER_REPORT_PRESETS,
  previewOptionalInputMapping,
  projectMasterBoqReport,
  redactMasterDatasetForRole,
  sanitizeCalculatedColumns,
  sanitizeColumnWidths,
  sanitizeFrozenColumns,
  type MasterBoqDataset,
  type MasterReportLayoutConfig,
  type MasterReportPurpose,
  type ProjectedMasterReport,
} from '@/lib/uboq/master-report-builder';
import { getUboqFeatureFlags } from '@/lib/uboq/feature-flags';
import {
  buildProjectContractExtractionSummary,
  loadProjectDocumentProcessingOverlays,
} from '@/lib/uboq/document-processing-overlay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Append-only AuditLog namespaces for Master BOQ Report Builder persistence.
// Preserves frozen T0-T12 UboqTemplateDefinition DB trigger (uboq_guard_template_definition)
// and least-privilege runtime DB grants without weakening RLS or requiring elevated table writes.
const AUDIT_MOD_TEMPLATE = 'MASTER_BOQ_TEMPLATE';
const AUDIT_MOD_APPROVAL = 'MASTER_BOQ_TEMPLATE_APPROVAL';
const AUDIT_MOD_ISSUED = 'MASTER_BOQ_ISSUED_SNAPSHOT';
const COMPANY_TX_ID = 'COMPANY';

const COMPANY_TEMPLATE_ADMIN_ROLES = new Set([
  'ADMIN',
  'SYSTEM_ADMIN',
  'SUPER_ADMIN',
  'DIRECTOR',
  'PROJECT_DIRECTOR',
  'EXECUTIVE',
  'PRESIDENT',
]);
const NO_CACHE = { 'Cache-Control': 'private, no-store' };
const VALID_LAYOUT_ID_RE = /^[a-zA-Z0-9_-]{1,160}$/;

function makeDiagnosticRef(): string {
  return `DIAG-MBR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

const USER_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Please sign in again to manage report templates.',
  ACCESS_DENIED: 'You do not have permission to perform this action on this project.',
  PROJECT_NOT_FOUND: 'This project could not be found or is outside your authorized scope.',
  MASTER_BOQ_SOURCE_NOT_FOUND: 'Upload an Awarded BOQ first before configuring or saving report templates.',
  LAYOUT_NAME_REQUIRED: 'Please enter a Template Name (at least 2 characters) before saving.',
  LAYOUT_INVALID_SHARING_SCOPE: 'Selected sharing option is not valid. Choose Only Me, This Project’s Team, or All Company Projects.',
  LAYOUT_INVALID_GROUP_ID: 'The selected template group reference is invalid. Refresh the page and try again.',
  LAYOUT_INVALID_SOURCE_ID: 'The template selected for duplication is invalid. Refresh the page and try again.',
  LAYOUT_INVALID_ID: 'The selected template reference is invalid.',
  LAYOUT_ID_REQUIRED: 'Select a saved template version before approving.',
  LAYOUT_INVALID_EXPECTED_VERSION: 'Template version number is invalid. Reload the latest version and try again.',
  LAYOUT_SHARING_FORBIDDEN: 'Your project role allows saving Only Me templates, but cannot publish templates to This Project’s Team.',
  COMPANY_TEMPLATE_FORBIDDEN: 'Only authorized administrators or directors can save or update templates for All Company Projects.',
  COMPANY_TEMPLATE_APPROVAL_FORBIDDEN: 'Only authorized administrators or directors can approve company-wide templates.',
  COMPANY_TEMPLATES_DISABLED_BY_FEATURE_FLAG: 'All Company Projects templates are currently disabled by system configuration.',
  LAYOUT_APPROVAL_FORBIDDEN: 'Your role does not have template-approval authority.',
  LAYOUT_SELF_APPROVAL_FORBIDDEN: 'You cannot approve your own template version. Another authorized reviewer must approve it.',
  LAYOUT_ALREADY_APPROVED: 'This template version has already been approved and locked.',
  LAYOUT_NOT_FOUND: 'The selected template version could not be found.',
  LAYOUT_SOURCE_NOT_FOUND: 'The source template could not be found or is not visible to your account.',
  LAYOUT_GROUP_NOT_FOUND: 'The template being updated could not be found. Save it as a new template instead.',
  LAYOUT_GROUP_OWNERSHIP_FORBIDDEN: 'Only the creator of an Only Me template can save a new version of it.',
  LAYOUT_EDIT_FORBIDDEN: 'You do not have permission to update a shared team template.',
  LAYOUT_PRIVATIZE_FORBIDDEN: 'Only the original creator can change a shared team template back to Only Me.',
  LAYOUT_VERSION_CONFLICT: 'Another team member saved a newer version of this template. Reload the latest version before saving.',
  SNAPSHOT_ISSUE_FORBIDDEN: 'Your role does not have permission to save a Final Report for this project.',
  SNAPSHOT_INCOMPLETE_DATA: 'Cannot save a Final Report because no verified BOQ rows or columns are selected.',
  SNAPSHOT_NOT_FOUND: 'The requested Final Report snapshot could not be found on this project.',
  SNAPSHOT_INCOMPLETE_HISTORICAL_DATA: 'This historical record is incomplete and cannot be reproduced as a complete Final Report.',
  PDF_EXPORT_DISABLED_BY_FEATURE_FLAG: 'PDF export is currently disabled by system configuration.',
  UNSUPPORTED_ACTION: 'The requested report builder action is not supported.',
};

function buildSafeErrorResponse(code: string, status: number, diagnosticRef: string, overrideMsg?: string) {
  return NextResponse.json(
    {
      error: code,
      message:
        overrideMsg ||
        USER_ERROR_MESSAGES[code] ||
        'Unable to complete the report builder request. No existing templates or BOQ records were altered.',
      diagnosticRef,
    },
    { status, headers: NO_CACHE }
  );
}

class MasterReportRouteError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly userMessage?: string
  ) {
    super(code);
  }
}

interface StoredMasterTemplatePayload {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly layoutGroupId: string;
  readonly versionNumber: number;
  readonly supersedesId: string | null;
  readonly duplicatedFromId: string | null;
  readonly projectId: string | null; // Strictly null for COMPANY_SHARED so zero project identity leaks
  readonly templateName: string;
  readonly sharingScope: 'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED';
  readonly definitionHash: string;
  readonly changeSummary: string;
  readonly createdById: string;
  readonly createdAt: string;
  readonly config: MasterReportLayoutConfig;
}

interface StoredTemplateApprovalPayload {
  readonly schemaVersion: 1;
  readonly approvalId: string;
  readonly layoutId: string;
  readonly layoutScope: 'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED';
  readonly projectId: string | null;
  readonly versionNumber: number;
  readonly definitionHash: string;
  readonly createdById: string | null;
  readonly approvedById: string;
  readonly approvedByRole: string;
  readonly approvedAt: string;
  readonly notes: string;
}

interface StoredIssuedSnapshotPayload {
  readonly schemaVersion: 2;
  readonly id: string;
  readonly projectId: string;
  readonly snapshotTitle: string;
  readonly isLocked: true;
  readonly status: 'ISSUED';
  readonly isCompleteSnapshot: true;
  readonly sourceMetadata: {
    readonly verification?: Pick<MasterBoqDataset,
      'contractorName' | 'headingAndNoteCount' | 'discrepancyCount' | 'calculationCheck' | 'formulaCheck'>;
    readonly projectId: string;
    readonly projectName: string;
    readonly projectLocation: string | null;
    readonly clientName: string | null;
    readonly contractNumber: string | null;
    readonly officialAwardedContractAmount: number | null;
    readonly sourceDocumentId: string;
    readonly sourceFileName: string;
    readonly sourceSha256Hash: string;
  };
  readonly templateDefinitionId: string | null;
  readonly templateVersionNumber: number | null;
  readonly templateApprovalId: string | null;
  readonly templateName: string | null;
  readonly config: MasterReportLayoutConfig;
  readonly columns: ProjectedMasterReport['columns'];
  readonly rows: ProjectedMasterReport['rows'];
  readonly totals: ProjectedMasterReport['totals'];
  readonly officialContractDisclosure: string | null;
  readonly hasVerifiedProgressRecords: boolean;
  readonly rowCount: number;
  readonly payItemCount: number;
  readonly contractTotal: number;
  readonly maskedInternalCosts: boolean;
  readonly reportSha256: string;
  readonly issuedById: string;
  readonly issuedByRole: string;
  readonly issuedAt: string;
}

async function resolveSharedLayoutEditAuthority(
  txInput: unknown,
  actor: { userId: string; role: string },
  projectId: string
): Promise<{
  effectiveRole: string;
  canShareProject: boolean;
  canManageCompanyTemplates: boolean;
  canApproveTemplates: boolean;
  maskInternalCostColumns: boolean;
}> {
  const tx = txInput as Prisma.TransactionClient;
  const caps = await resolveActorLayoutCapabilities(tx, actor.userId, projectId);
  const maskInternalCostColumns =
    caps.fieldAccessRole === 'EXTERNAL_VIEWER' || !caps.canReadFormalFinancialAudit;
  const upperRole = String(caps.effectiveRole || actor.role || '').toUpperCase();
  const canManageCompanyTemplates = COMPANY_TEMPLATE_ADMIN_ROLES.has(upperRole);
  const canApproveTemplates =
    canManageCompanyTemplates || upperRole === 'PROJECT_MANAGER' || upperRole === 'FINANCE_OFFICER';

  if (!caps.canShareProject) {
    return {
      effectiveRole: caps.effectiveRole,
      canShareProject: false,
      canManageCompanyTemplates,
      canApproveTemplates: false,
      maskInternalCostColumns,
    };
  }

  // Honor any explicit RolePermission deny override on UBOQ / REPORTS modules
  if (typeof tx.systemRole?.findUnique === 'function' && typeof tx.rolePermission?.findFirst === 'function') {
    const sysRole = await tx.systemRole.findUnique({
      where: { name: caps.effectiveRole },
      select: { id: true },
    });
    if (sysRole) {
      const perm = await tx.rolePermission.findFirst({
        where: {
          roleId: sysRole.id,
          moduleId: { in: ['UBOQ', 'UNIVERSAL_BOQ', 'REPORTS', 'REPORTING'] },
        },
        select: { canCreate: true, canEditDraft: true },
      });
      if (perm && !perm.canCreate && !perm.canEditDraft) {
        return {
          effectiveRole: caps.effectiveRole,
          canShareProject: false,
          canManageCompanyTemplates: false,
          canApproveTemplates: false,
          maskInternalCostColumns,
        };
      }
    }
  }

  return {
    effectiveRole: caps.effectiveRole,
    canShareProject: true,
    canManageCompanyTemplates,
    canApproveTemplates,
    maskInternalCostColumns,
  };
}

function isValidPurpose(v: unknown): v is MasterReportPurpose {
  return (
    v === 'BOQ_SUMMARY' ||
    v === 'ACCOMPLISHMENT_REPORT' ||
    v === 'PROGRESS_BILLING_WORKING_COPY' ||
    v === 'CUSTOM_REPORT'
  );
}

/**
 * Sanitizes layout configuration for persistence, guaranteeing ZERO project-specific financial
 * values, BOQ rows, or contract totals are ever written into a reusable template (especially
 * All Company Projects templates reused across different projects).
 */
function sanitizeLayoutConfigForPersistence(
  rawConfig: Partial<MasterReportLayoutConfig>,
  maskInternalCostColumns: boolean,
  forCompanyWide: boolean
): MasterReportLayoutConfig {
  const purpose: MasterReportPurpose = isValidPurpose(rawConfig.purpose) ? rawConfig.purpose : 'BOQ_SUMMARY';
  const preset = MASTER_REPORT_PRESETS[purpose];
  const selectedColumns =
    Array.isArray(rawConfig.selectedColumns) && rawConfig.selectedColumns.length > 0
      ? rawConfig.selectedColumns.map((c) => String(c).trim()).filter(Boolean).slice(0, 40)
      : [...preset.selectedColumns];

  const headingAliases: Record<string, string> = {};
  if (rawConfig.headingAliases && typeof rawConfig.headingAliases === 'object' && !Array.isArray(rawConfig.headingAliases)) {
    for (const [k, v] of Object.entries(rawConfig.headingAliases)) {
      const cleanKey = String(k).trim().slice(0, 80);
      const cleanVal = String(v ?? '').trim().slice(0, 120);
      if (cleanKey && cleanVal) headingAliases[cleanKey] = cleanVal;
    }
  }

  return {
    purpose,
    selectedColumns,
    headingAliases,
    // Company-wide templates never carry project-specific BOQ section filters, report numbers, or period dates
    selectedSections: forCompanyWide
      ? []
      : Array.isArray(rawConfig.selectedSections)
        ? rawConfig.selectedSections.map((s) => String(s).trim()).filter(Boolean).slice(0, 200)
        : [],
    includeHeadings: rawConfig.includeHeadings !== false,
    includeNotes: Boolean(rawConfig.includeNotes),
    includeSubtotals: Boolean(rawConfig.includeSubtotals),
    groupBySection: rawConfig.groupBySection !== false,
    reportTitle: String(rawConfig.reportTitle ?? preset.reportTitle).trim().slice(0, 140) || preset.reportTitle,
    reportNumber: forCompanyWide ? '' : String(rawConfig.reportNumber ?? '').trim().slice(0, 40),
    periodEnding: forCompanyWide ? '' : String(rawConfig.periodEnding ?? '').trim().slice(0, 60),
    showSignatureBlock: Boolean(rawConfig.showSignatureBlock),
    frozenColumns: sanitizeFrozenColumns(rawConfig.frozenColumns),
    columnWidths: sanitizeColumnWidths(rawConfig.columnWidths),
    calculatedColumns: sanitizeCalculatedColumns(rawConfig.calculatedColumns, maskInternalCostColumns),
  };
}

interface AuditLogReader {
  auditLog?: {
    findMany: (args: {
      where: {
        moduleName: string | { in: string[] };
        transactionId?: string | { in: string[] };
      };
      orderBy: { createdAt: 'desc' };
      take: number;
      select: { id: true; createdAt: true; newValue: true };
    }) => Promise<Array<{ id: string; createdAt: Date; newValue: string | null }>>;
  };
}

async function readAuditRecords<T>(
  db: AuditLogReader,
  where: {
    moduleName: string | { in: string[] };
    transactionId?: string | { in: string[] };
  },
  take = 300
): Promise<Array<{ id: string; createdAt: Date; parsed: T }>> {
  if (typeof db.auditLog?.findMany !== 'function') return [];
  const rows = await db.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, createdAt: true, newValue: true },
  });
  const out: Array<{ id: string; createdAt: Date; parsed: T }> = [];
  for (const r of rows) {
    if (!r.newValue) continue;
    try {
      const parsed = JSON.parse(r.newValue) as T;
      if (parsed && typeof parsed === 'object') {
        out.push({ id: r.id, createdAt: r.createdAt, parsed });
      }
    } catch {
      /* skip malformed audit rows */
    }
  }
  return out;
}

async function loadAllTemplatesAndGovernance(
  db: AuditLogReader,
  projectId: string,
  actorUserId: string,
  maskInternalCostColumns: boolean
) {
  const [templateAuditRows, approvalAuditRows, issuedAuditRows] = await Promise.all([
    readAuditRecords<StoredMasterTemplatePayload>(
      db,
      { moduleName: AUDIT_MOD_TEMPLATE, transactionId: { in: [projectId, COMPANY_TX_ID] } },
      400
    ),
    readAuditRecords<StoredTemplateApprovalPayload>(
      db,
      { moduleName: AUDIT_MOD_APPROVAL },
      300
    ),
    readAuditRecords<StoredIssuedSnapshotPayload>(
      db,
      { moduleName: AUDIT_MOD_ISSUED, transactionId: projectId },
      100
    ),
  ]);

  const approvalByLayoutId = new Map<
    string,
    { approvalId: string; approvedById: string; approvedByRole: string; approvedAt: string; notes: string }
  >();
  for (const rec of approvalAuditRows) {
    const p = rec.parsed;
    if (p.layoutId && !approvalByLayoutId.has(p.layoutId)) {
      approvalByLayoutId.set(p.layoutId, {
        approvalId: p.approvalId || rec.id,
        approvedById: p.approvedById,
        approvedByRole: p.approvedByRole,
        approvedAt: p.approvedAt || rec.createdAt.toISOString(),
        notes: p.notes || '',
      });
    }
  }

  const allVisibleTemplates = templateAuditRows
    .map((rec) => {
      const p = rec.parsed;
      const scope = p.sharingScope;
      const isCompany = scope === 'COMPANY_SHARED' && p.projectId === null;
      const isProjectShared = scope === 'PROJECT_SHARED' && p.projectId === projectId;
      const isOwnPrivate = scope === 'PRIVATE' && p.projectId === projectId && p.createdById === actorUserId;
      if (!isCompany && !isProjectShared && !isOwnPrivate) return null;

      const cfg = sanitizeLayoutConfigForPersistence(p.config ?? {}, maskInternalCostColumns, isCompany);
      return {
        id: p.id || rec.id,
        layoutGroupId: p.layoutGroupId || p.id || rec.id,
        versionNumber: Number.isInteger(p.versionNumber) && p.versionNumber > 0 ? p.versionNumber : 1,
        supersedesId: p.supersedesId ?? null,
        duplicatedFromId: p.duplicatedFromId ?? null,
        name: p.templateName,
        sharingScope: scope,
        createdById: p.createdById ?? null,
        isOwnedByActor: p.createdById === actorUserId,
        changeSummary: p.changeSummary || '',
        approval: approvalByLayoutId.get(p.id || rec.id) ?? null,
        createdAt: p.createdAt || rec.createdAt.toISOString(),
        config: cfg,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Deduplicate by template id and sort: Company first, then newest versions first
  const seenIds = new Set<string>();
  const savedLayouts = allVisibleTemplates
    .filter((t) => {
      if (seenIds.has(t.id)) return false;
      seenIds.add(t.id);
      return true;
    })
    .sort((a, b) => {
      const aComp = a.sharingScope === 'COMPANY_SHARED' ? 0 : 1;
      const bComp = b.sharingScope === 'COMPANY_SHARED' ? 0 : 1;
      if (aComp !== bComp) return aComp - bComp;
      return b.createdAt.localeCompare(a.createdAt) || b.versionNumber - a.versionNumber;
    });

  // Group full version history by layoutGroupId (latest -> v1)
  const versionHistoryByGroup: Record<
    string,
    Array<{
      id: string;
      versionNumber: number;
      name: string;
      sharingScope: string;
      createdAt: string;
      changeSummary: string;
      approved: boolean;
    }>
  > = {};
  for (const l of savedLayouts) {
    if (!versionHistoryByGroup[l.layoutGroupId]) versionHistoryByGroup[l.layoutGroupId] = [];
    versionHistoryByGroup[l.layoutGroupId].push({
      id: l.id,
      versionNumber: l.versionNumber,
      name: l.name,
      sharingScope: l.sharingScope,
      createdAt: l.createdAt,
      changeSummary: l.changeSummary,
      approved: Boolean(l.approval),
    });
  }
  for (const list of Object.values(versionHistoryByGroup)) {
    list.sort((a, b) => b.versionNumber - a.versionNumber);
  }

  const issuedSnapshots = issuedAuditRows
    .filter((rec) => rec.parsed.projectId === projectId)
    .map((rec) => {
      const p = rec.parsed;
      const hasFullRows = Array.isArray(p.rows) && p.rows.length > 0 && Array.isArray(p.columns) && p.columns.length > 0;
      return {
        id: p.id || rec.id,
        snapshotTitle: p.snapshotTitle,
        isLocked: true,
        status: p.status || 'ISSUED',
        isCompleteSnapshot: Boolean(p.isCompleteSnapshot && hasFullRows),
        sourceDocumentId: p.sourceMetadata?.sourceDocumentId ?? '',
        sourceFileName: p.sourceMetadata?.sourceFileName ?? '',
        sourceSha256Hash: p.sourceMetadata?.sourceSha256Hash ?? '',
        templateDefinitionId: p.templateDefinitionId ?? null,
        templateVersionNumber: p.templateVersionNumber ?? null,
        templateApprovalId: p.templateApprovalId ?? null,
        templateName: p.templateName ?? null,
        reportSha256: p.reportSha256 ?? '',
        contractTotal: typeof p.contractTotal === 'number' ? p.contractTotal : 0,
        payItemCount: typeof p.payItemCount === 'number' ? p.payItemCount : 0,
        rowCount: typeof p.rowCount === 'number' ? p.rowCount : Array.isArray(p.rows) ? p.rows.length : 0,
        issuedById: p.issuedById ?? null,
        issuedByRole: p.issuedByRole ?? null,
        issuedAt: p.issuedAt || rec.createdAt.toISOString(),
      };
    });

  return { savedLayouts, versionHistoryByGroup, issuedSnapshots, issuedAuditRows };
}

function buildDatasetAndProjectionFromSnapshot(snap: StoredIssuedSnapshotPayload): {
  dataset: MasterBoqDataset;
  projected: ProjectedMasterReport;
} {
  if (!snap.config || !snap.sourceMetadata?.verification) {
    throw new MasterReportRouteError('SNAPSHOT_INCOMPLETE_HISTORICAL_DATA', 422);
  }
  const dataset: MasterBoqDataset = {
    projectId: snap.sourceMetadata.projectId,
    projectName: snap.sourceMetadata.projectName,
    projectLocation: snap.sourceMetadata.projectLocation,
    clientName: snap.sourceMetadata.clientName,
    contractNumber: snap.sourceMetadata.contractNumber,
    officialAwardedContractAmount: snap.sourceMetadata.officialAwardedContractAmount,
    sourceDocumentId: snap.sourceMetadata.sourceDocumentId,
    sourceFileName: snap.sourceMetadata.sourceFileName,
    sourceSha256Hash: snap.sourceMetadata.sourceSha256Hash,
    recalculatedTotal: snap.totals.contractTotal,
    payItemCount: snap.totals.payItemCount,
    ...snap.sourceMetadata.verification,
    availableColumns: [],
    sections: [],
    rows: [],
    hasVerifiedProgressRecords: snap.hasVerifiedProgressRecords,
  };
  const projected: ProjectedMasterReport = {
    purpose: snap.config.purpose,
    reportTitle: snap.snapshotTitle || snap.config.reportTitle,
    reportNumber: snap.config.reportNumber ?? '',
    periodEnding: snap.config.periodEnding ?? '',
    showSignatureBlock: Boolean(snap.config.showSignatureBlock),
    isWorkingCopyOnly: false,
    columns: snap.columns,
    rows: snap.rows,
    totals: snap.totals,
    officialContractDisclosure: snap.officialContractDisclosure,
    hasVerifiedProgressRecords: snap.hasVerifiedProgressRecords,
  };
  return { dataset, projected };
}

async function loadMasterContext(projectId: string, actor: { userId: string; role: string; sessionVersion: number }) {
  return withUboqRlsContext(
    { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
    async () => {
      await assertUboqStageAuthorization(prisma, {
        projectId,
        userId: actor.userId,
        capability: 'UBOQ_VIEW',
      });
      await assertProjectGraphOwnership(prisma, {
        projectId,
        userId: actor.userId,
        userRole: actor.role,
      });

      const [project, sourceDoc, contractDocsRaw] = await Promise.all([
        prisma.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            name: true,
            client: true,
            location: true,
            contractNumber: true,
            contractAmount: true,
          },
        }),
        prisma.uboqSourceDocument.findFirst({
          where: { projectId, documentRole: 'CONTRACT_BOQ' },
          orderBy: { createdAt: 'desc' },
          include: {
            sections: {
              orderBy: { displayOrder: 'asc' },
              select: { id: true, sheetOrPageRef: true, sectionTitle: true, layoutMetaJson: true },
            },
            candidates: {
              orderBy: [{ sourceRowNumber: 'asc' }, { createdAt: 'asc' }],
              include: { section: { select: { sheetOrPageRef: true } } },
            },
          },
        }),
        typeof prisma.uboqSourceDocument?.findMany === 'function'
          ? prisma.uboqSourceDocument
              .findMany({
                where: { projectId, documentRole: { in: ['CONTRACT', 'CONTRACT_BOQ'] } },
                orderBy: { createdAt: 'desc' },
                take: 25,
                select: { id: true, fileName: true, documentRole: true, metadataJson: true },
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);

      if (!project) return null;

      const candidates = (sourceDoc?.candidates ?? []).map((c) => {
        const pJson = c.parsedJson && typeof c.parsedJson === 'object' ? (c.parsedJson as Record<string, unknown>) : {};
        const mapped = (pJson.effectiveCanonicalFields ?? pJson.mappedFields ?? {}) as Record<string, unknown>;
        const rowClassification =
          typeof pJson.rowClassification === 'string'
            ? (pJson.rowClassification as AwardedBoqRowClassification)
            : null;
        return {
          id: c.id,
          sourceRowNumber: c.sourceRowNumber,
          sourceCellRef: c.sourceCellRef,
          sheetOrPageRef: c.section?.sheetOrPageRef ?? null,
          rawFormulaText: c.rawFormulaText,
          mappedFields: mapped,
          rowClassification,
        };
      });

      const meta =
        sourceDoc?.metadataJson && typeof sourceDoc.metadataJson === 'object'
          ? (sourceDoc.metadataJson as Record<string, unknown>)
          : {};
      const persistedSummary = (meta.awardedBoqVerification ?? null) as Partial<AwardedBoqVerificationReport> | null;

      const shareAuth = await resolveSharedLayoutEditAuthority(prisma, actor, projectId).catch(() => ({
        effectiveRole: actor.role,
        canShareProject: false,
        canManageCompanyTemplates: false,
        canApproveTemplates: false,
        maskInternalCostColumns: true,
      }));

      const rawDataset = sourceDoc
        ? buildMasterBoqDatasetFromSource({
            projectId: project.id,
            projectName: project.name,
            projectLocation: project.location,
            clientName: project.client,
            contractNumber: project.contractNumber,
            officialAwardedContractAmount: project.contractAmount || null,
            sourceDocumentId: sourceDoc.id,
            sourceFileName: sourceDoc.fileName,
            sourceSha256Hash: sourceDoc.sha256Hash,
            candidates,
            persistedWorkbookSummary: persistedSummary,
            hasVerifiedProgressRecords: false,
          })
        : null;
      const dataset = rawDataset ? redactMasterDatasetForRole(rawDataset, shareAuth.maskInternalCostColumns) : null;

      const [{ savedLayouts, versionHistoryByGroup, issuedSnapshots, issuedAuditRows }, contractOverlays] =
        await Promise.all([
          loadAllTemplatesAndGovernance(prisma, projectId, actor.userId, shareAuth.maskInternalCostColumns),
          loadProjectDocumentProcessingOverlays(
            prisma,
            projectId,
            contractDocsRaw.map((d) => d.id)
          ).catch(() => ({})),
        ]);

      const contractExtractionSummary = buildProjectContractExtractionSummary(
        contractDocsRaw,
        contractOverlays,
        dataset?.recalculatedTotal ?? null
      );

      const inputMapping = (sourceDoc?.sections ?? []).map((sec) => ({
        sectionId: sec.id,
        sheetOrPageRef: sec.sheetOrPageRef,
        sectionTitle: sec.sectionTitle,
        headerMap:
          sec.layoutMetaJson && typeof sec.layoutMetaJson === 'object' && !Array.isArray(sec.layoutMetaJson)
            ? (sec.layoutMetaJson as Record<string, string>)
            : {},
      }));

      return {
        project,
        dataset,
        candidates,
        savedLayouts,
        versionHistoryByGroup,
        issuedSnapshots,
        issuedAuditRows,
        inputMapping,
        contractReconciliation: contractExtractionSummary.reconciliation,
        capabilities: shareAuth,
        featureFlags: getUboqFeatureFlags(),
      };
    }
  );
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const diagnosticRef = makeDiagnosticRef();
  const actor = await verifyOperationalSession();
  if (!actor) return buildSafeErrorResponse('UNAUTHORIZED', 401, diagnosticRef);

  const { id: projectId } = await context.params;
  try {
    const ctx = await loadMasterContext(projectId, actor);
    if (!ctx) return buildSafeErrorResponse('PROJECT_NOT_FOUND', 404, diagnosticRef);
    return NextResponse.json(
      {
        project: ctx.project,
        masterSource: ctx.dataset,
        savedLayouts: ctx.savedLayouts,
        versionHistoryByGroup: ctx.versionHistoryByGroup,
        issuedSnapshots: ctx.issuedSnapshots,
        inputMapping: ctx.inputMapping,
        contractReconciliation: ctx.contractReconciliation,
        presets: MASTER_REPORT_PRESETS,
        capabilities: ctx.capabilities,
        featureFlags: ctx.featureFlags,
      },
      { headers: NO_CACHE }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const forbidden = /UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|DENIED|CROSS_PROJECT|OWNERSHIP|PROJECT_NOT_FOUND/i.test(msg);
    console.error('[MASTER_BOQ_REPORT_GET_ERROR]', JSON.stringify({ diagnosticRef, projectId, forbidden }));
    return buildSafeErrorResponse(forbidden ? 'ACCESS_DENIED' : 'MASTER_REPORT_LOAD_FAILED', forbidden ? 403 : 500, diagnosticRef);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const diagnosticRef = makeDiagnosticRef();
  const actor = await verifyOperationalSession();
  if (!actor) return buildSafeErrorResponse('UNAUTHORIZED', 401, diagnosticRef);

  const { id: projectId } = await context.params;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '').trim().toUpperCase();

    const ctx = await loadMasterContext(projectId, actor);
    if (!ctx || !ctx.dataset) {
      return buildSafeErrorResponse('MASTER_BOQ_SOURCE_NOT_FOUND', 404, diagnosticRef);
    }

    if (action === 'PREVIEW_INPUT_MAPPING') {
      const fieldRemap =
        body.fieldRemap && typeof body.fieldRemap === 'object' && !Array.isArray(body.fieldRemap)
          ? (body.fieldRemap as Record<string, string>)
          : {};
      const preview = previewOptionalInputMapping({
        candidates: ctx.candidates,
        fieldRemap,
        officialAwardedContractAmount: ctx.project.contractAmount || null,
      });
      return NextResponse.json({ preview }, { headers: NO_CACHE });
    }

    if (action === 'VIEW_ISSUED_SNAPSHOT') {
      const snapId = typeof body.issuedSnapshotId === 'string' ? body.issuedSnapshotId.trim() : '';
      if (!snapId || !VALID_LAYOUT_ID_RE.test(snapId)) {
        return buildSafeErrorResponse('SNAPSHOT_NOT_FOUND', 400, diagnosticRef);
      }
      const match = ctx.issuedAuditRows.find(
        (r) => (r.parsed.id === snapId || r.id === snapId) && r.parsed.projectId === projectId
      );
      if (!match) {
        return buildSafeErrorResponse('SNAPSHOT_NOT_FOUND', 404, diagnosticRef);
      }
      const p = match.parsed;
      if (!p.isCompleteSnapshot || !Array.isArray(p.rows) || p.rows.length === 0 || !Array.isArray(p.columns) || p.columns.length === 0) {
        return buildSafeErrorResponse('SNAPSHOT_INCOMPLETE_HISTORICAL_DATA', 422, diagnosticRef);
      }
      return NextResponse.json({ snapshot: p }, { headers: NO_CACHE });
    }

    const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Partial<MasterReportLayoutConfig>;
    const config = sanitizeLayoutConfigForPersistence(rawConfig, ctx.capabilities.maskInternalCostColumns, false);

    if (action === 'EXPORT_XLSX') {
      const issuedSnapshotId =
        typeof body.issuedSnapshotId === 'string' && body.issuedSnapshotId.trim()
          ? body.issuedSnapshotId.trim().slice(0, 80)
          : null;

      let exportDataset = ctx.dataset;
      let exportProjected: ProjectedMasterReport;
      if (issuedSnapshotId) {
        const snapMatch = ctx.issuedAuditRows.find(
          (r) => (r.parsed.id === issuedSnapshotId || r.id === issuedSnapshotId) && r.parsed.projectId === projectId
        );
        if (!snapMatch) return buildSafeErrorResponse('SNAPSHOT_NOT_FOUND', 404, diagnosticRef);
        const sp = snapMatch.parsed;
        if (!sp.config || !sp.sourceMetadata?.verification || !sp.isCompleteSnapshot || !Array.isArray(sp.rows) || sp.rows.length === 0 || !Array.isArray(sp.columns) || sp.columns.length === 0) {
          return buildSafeErrorResponse('SNAPSHOT_INCOMPLETE_HISTORICAL_DATA', 422, diagnosticRef);
        }
        const rebuilt = buildDatasetAndProjectionFromSnapshot(sp);
        exportDataset = rebuilt.dataset;
        exportProjected = rebuilt.projected;
      } else {
        exportProjected = projectMasterBoqReport(ctx.dataset, config, undefined, {
          maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
        });
      }

      const buffer = await exportMasterReportToXlsxBuffer(exportDataset, exportProjected);
      const safeName = `${(issuedSnapshotId ? 'final_report' : exportProjected.purpose.toLowerCase())}_${ctx.project.id.slice(0, 12)}.xlsx`;
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          ...NO_CACHE,
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${safeName}"`,
        },
      });
    }

    if (action === 'EXPORT_PDF') {
      if (!ctx.featureFlags.binaryPdfExportEnabled) {
        return buildSafeErrorResponse('PDF_EXPORT_DISABLED_BY_FEATURE_FLAG', 403, diagnosticRef);
      }
      const issuedSnapshotId =
        typeof body.issuedSnapshotId === 'string' && body.issuedSnapshotId.trim()
          ? body.issuedSnapshotId.trim().slice(0, 80)
          : null;

      let exportDataset = ctx.dataset;
      let exportProjected: ProjectedMasterReport;
      let reportSha256: string;

      if (issuedSnapshotId) {
        const snapMatch = ctx.issuedAuditRows.find(
          (r) => (r.parsed.id === issuedSnapshotId || r.id === issuedSnapshotId) && r.parsed.projectId === projectId
        );
        if (!snapMatch) return buildSafeErrorResponse('SNAPSHOT_NOT_FOUND', 404, diagnosticRef);
        const sp = snapMatch.parsed;
        if (!sp.config || !sp.sourceMetadata?.verification || !sp.isCompleteSnapshot || !Array.isArray(sp.rows) || sp.rows.length === 0 || !Array.isArray(sp.columns) || sp.columns.length === 0) {
          return buildSafeErrorResponse('SNAPSHOT_INCOMPLETE_HISTORICAL_DATA', 422, diagnosticRef);
        }
        const rebuilt = buildDatasetAndProjectionFromSnapshot(sp);
        exportDataset = rebuilt.dataset;
        exportProjected = rebuilt.projected;
        reportSha256 = sp.reportSha256;
      } else {
        exportProjected = projectMasterBoqReport(ctx.dataset, config, undefined, {
          maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
        });
        reportSha256 = crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              sourceDocumentId: ctx.dataset.sourceDocumentId,
              sourceSha256Hash: ctx.dataset.sourceSha256Hash,
              columns: exportProjected.columns,
              rows: exportProjected.rows,
              totals: exportProjected.totals,
            }),
            'utf8'
          )
          .digest('hex');
      }

      const pdfBuffer = exportMasterReportToPdfBuffer(exportDataset, exportProjected, {
        issuedSnapshotId,
        reportSha256,
      });
      const safeName = `${(issuedSnapshotId ? 'final_report' : exportProjected.purpose.toLowerCase())}_${ctx.project.id.slice(0, 12)}.pdf`;
      return new NextResponse(new Uint8Array(pdfBuffer), {
        headers: {
          ...NO_CACHE,
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'X-Report-Sha256': reportSha256,
        },
      });
    }

    if (action === 'APPROVE_LAYOUT_VERSION') {
      const targetLayoutId = typeof body.layoutId === 'string' ? body.layoutId.trim() : '';
      if (!targetLayoutId || !VALID_LAYOUT_ID_RE.test(targetLayoutId)) {
        return buildSafeErrorResponse('LAYOUT_ID_REQUIRED', 400, diagnosticRef);
      }
      const approvalNotes = String(body.approvalNotes ?? '').trim().slice(0, 240);

      const approval = await withUboqRlsContext(
        { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
        async () =>
          prisma.$transaction(async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });
            const shareAuth = await resolveSharedLayoutEditAuthority(tx, actor, projectId);
            if (!shareAuth.canApproveTemplates) {
              throw new MasterReportRouteError('LAYOUT_APPROVAL_FORBIDDEN', 403);
            }

            if (typeof tx.$executeRaw === 'function') {
              const lockKey = `master_boq_approve:${targetLayoutId}`;
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
            }

            const existingTemplates = await readAuditRecords<StoredMasterTemplatePayload>(
              tx,
              { moduleName: AUDIT_MOD_TEMPLATE, transactionId: { in: [projectId, COMPANY_TX_ID] } },
              400
            );
            const target = existingTemplates.find((r) => r.parsed.id === targetLayoutId || r.id === targetLayoutId)?.parsed;
            if (!target) {
              throw new MasterReportRouteError('LAYOUT_NOT_FOUND', 404);
            }
            if (target.sharingScope === 'COMPANY_SHARED' && !shareAuth.canManageCompanyTemplates) {
              throw new MasterReportRouteError('COMPANY_TEMPLATE_APPROVAL_FORBIDDEN', 403);
            }
            if (target.createdById && target.createdById === actor.userId) {
              throw new MasterReportRouteError('LAYOUT_SELF_APPROVAL_FORBIDDEN', 403);
            }

            const existingApprovals = await readAuditRecords<StoredTemplateApprovalPayload>(
              tx,
              { moduleName: AUDIT_MOD_APPROVAL, transactionId: targetLayoutId },
              20
            );
            if (existingApprovals.some((a) => a.parsed.layoutId === targetLayoutId)) {
              throw new MasterReportRouteError('LAYOUT_ALREADY_APPROVED', 409);
            }

            const approvalId = `mba_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
            const approvedAt = new Date().toISOString();
            const payload: StoredTemplateApprovalPayload = {
              schemaVersion: 1,
              approvalId,
              layoutId: targetLayoutId,
              layoutScope: target.sharingScope,
              projectId: target.sharingScope === 'COMPANY_SHARED' ? null : projectId,
              versionNumber: target.versionNumber,
              definitionHash: target.definitionHash,
              createdById: target.createdById,
              approvedById: actor.userId,
              approvedByRole: shareAuth.effectiveRole,
              approvedAt,
              notes: approvalNotes,
            };

            await tx.auditLog.create({
              data: {
                userId: actor.userId,
                userRole: shareAuth.effectiveRole,
                moduleName: AUDIT_MOD_APPROVAL,
                transactionId: targetLayoutId,
                actionType: 'TEMPLATE_VERSION_APPROVED',
                newValue: JSON.stringify(payload),
                remarks: `Approved template "${target.templateName}" v${target.versionNumber}`,
              },
            });

            return {
              id: approvalId,
              status: 'APPROVED',
              isLocked: true,
              createdAt: approvedAt,
              parsedData: payload,
            };
          })
      );

      return NextResponse.json({ approval }, { status: 201, headers: NO_CACHE });
    }

    if (action === 'ISSUE_REPORT_SNAPSHOT') {
      const templateDefinitionId =
        typeof body.templateDefinitionId === 'string' && body.templateDefinitionId.trim()
          ? body.templateDefinitionId.trim()
          : null;
      if (templateDefinitionId && !VALID_LAYOUT_ID_RE.test(templateDefinitionId)) {
        return buildSafeErrorResponse('LAYOUT_INVALID_ID', 400, diagnosticRef);
      }
      const snapshotTitle =
        String(body.snapshotTitle ?? config.reportTitle ?? 'Final Master BOQ Report')
          .trim()
          .slice(0, 140) || 'Final Master BOQ Report';

      const projected = projectMasterBoqReport(ctx.dataset, config, undefined, {
        maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
      });

      // Refuse incomplete snapshots — a Final Report MUST preserve complete columns, rows, values & totals
      if (projected.columns.length === 0 || projected.rows.length === 0) {
        return buildSafeErrorResponse('SNAPSHOT_INCOMPLETE_DATA', 422, diagnosticRef);
      }

      const sourceMetadata = {
        verification: {
          contractorName: ctx.dataset.contractorName,
          headingAndNoteCount: ctx.dataset.headingAndNoteCount,
          discrepancyCount: ctx.dataset.discrepancyCount,
          calculationCheck: ctx.dataset.calculationCheck,
          formulaCheck: ctx.dataset.formulaCheck,
        },
        projectId: ctx.project.id,
        projectName: ctx.project.name,
        projectLocation: ctx.project.location ?? null,
        clientName: ctx.project.client ?? null,
        contractNumber: ctx.project.contractNumber ?? null,
        officialAwardedContractAmount: ctx.dataset.officialAwardedContractAmount,
        sourceDocumentId: ctx.dataset.sourceDocumentId,
        sourceFileName: ctx.dataset.sourceFileName,
        sourceSha256Hash: ctx.dataset.sourceSha256Hash,
      };

      const canonicalHashInput = {
        sourceMetadata,
        config,
        columns: projected.columns,
        rows: projected.rows,
        totals: projected.totals,
        maskedInternalCosts: ctx.capabilities.maskInternalCostColumns,
      };
      const reportSha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify(canonicalHashInput), 'utf8')
        .digest('hex');

      const issued = await withUboqRlsContext(
        { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
        async () =>
          prisma.$transaction(async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });
            const shareAuth = await resolveSharedLayoutEditAuthority(tx, actor, projectId);
            if (!shareAuth.canShareProject) {
              throw new MasterReportRouteError('SNAPSHOT_ISSUE_FORBIDDEN', 403);
            }

            let pinnedVersion: number | null = null;
            let pinnedApprovalId: string | null = null;
            let pinnedTemplateName: string | null = null;
            if (templateDefinitionId) {
              const allTpls = await readAuditRecords<StoredMasterTemplatePayload>(
                tx,
                { moduleName: AUDIT_MOD_TEMPLATE, transactionId: { in: [projectId, COMPANY_TX_ID] } },
                400
              );
              const found = allTpls.find(
                (r) =>
                  (r.parsed.id === templateDefinitionId || r.id === templateDefinitionId) &&
                  (r.parsed.sharingScope === 'COMPANY_SHARED' ||
                    r.parsed.sharingScope === 'PROJECT_SHARED' ||
                    r.parsed.createdById === actor.userId)
              )?.parsed;
              if (!found) {
                throw new MasterReportRouteError('LAYOUT_NOT_FOUND', 404);
              }
              pinnedVersion = found.versionNumber;
              pinnedTemplateName = found.templateName;

              const appr = await readAuditRecords<StoredTemplateApprovalPayload>(
                tx,
                { moduleName: AUDIT_MOD_APPROVAL, transactionId: templateDefinitionId },
                10
              );
              pinnedApprovalId = appr[0]?.parsed.approvalId ?? null;
            }

            const snapshotId = `mbs_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
            const issuedAt = new Date().toISOString();
            const fullSnapshot: StoredIssuedSnapshotPayload = {
              schemaVersion: 2,
              id: snapshotId,
              projectId,
              snapshotTitle,
              isLocked: true,
              status: 'ISSUED',
              isCompleteSnapshot: true,
              sourceMetadata,
              templateDefinitionId,
              templateVersionNumber: pinnedVersion,
              templateApprovalId: pinnedApprovalId,
              templateName: pinnedTemplateName,
              config,
              columns: projected.columns,
              rows: projected.rows,
              totals: projected.totals,
              officialContractDisclosure: projected.officialContractDisclosure,
              hasVerifiedProgressRecords: projected.hasVerifiedProgressRecords,
              rowCount: projected.rows.length,
              payItemCount: projected.totals.payItemCount,
              contractTotal: projected.totals.contractTotal,
              maskedInternalCosts: ctx.capabilities.maskInternalCostColumns,
              reportSha256,
              issuedById: actor.userId,
              issuedByRole: shareAuth.effectiveRole,
              issuedAt,
            };

            await tx.auditLog.create({
              data: {
                userId: actor.userId,
                userRole: shareAuth.effectiveRole,
                moduleName: AUDIT_MOD_ISSUED,
                transactionId: projectId,
                actionType: 'FINAL_REPORT_ISSUED',
                newValue: JSON.stringify(fullSnapshot),
                remarks: `Saved Final Report "${snapshotTitle}" (${projected.rows.length} rows, SHA ${reportSha256.slice(0, 12)})`,
              },
            });

            return {
              id: snapshotId,
              templateName: snapshotTitle,
              isLocked: true,
              status: 'ISSUED',
              isCompleteSnapshot: true,
              rowCount: projected.rows.length,
              payItemCount: projected.totals.payItemCount,
              contractTotal: projected.totals.contractTotal,
              reportSha256,
              createdAt: issuedAt,
              parsedData: fullSnapshot,
            };
          })
      );

      return NextResponse.json({ issued }, { status: 201, headers: NO_CACHE });
    }

    if (action === 'SAVE_LAYOUT' || action === 'DUPLICATE_LAYOUT') {
      const layoutName = String(body.layoutName ?? '').trim().slice(0, 120);
      if (layoutName.length < 2) {
        return buildSafeErrorResponse('LAYOUT_NAME_REQUIRED', 400, diagnosticRef);
      }
      if (
        body.sharingScope !== undefined &&
        body.sharingScope !== 'PRIVATE' &&
        body.sharingScope !== 'PROJECT_SHARED' &&
        body.sharingScope !== 'COMPANY_SHARED'
      ) {
        return buildSafeErrorResponse('LAYOUT_INVALID_SHARING_SCOPE', 400, diagnosticRef);
      }
      const sharingScope: 'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED' =
        body.sharingScope === 'COMPANY_SHARED'
          ? 'COMPANY_SHARED'
          : body.sharingScope === 'PROJECT_SHARED'
            ? 'PROJECT_SHARED'
            : 'PRIVATE';

      if (sharingScope === 'COMPANY_SHARED' && !ctx.featureFlags.companyWideTemplatesEnabled) {
        return buildSafeErrorResponse('COMPANY_TEMPLATES_DISABLED_BY_FEATURE_FLAG', 403, diagnosticRef);
      }

      const existingGroupId =
        action === 'SAVE_LAYOUT' && typeof body.layoutGroupId === 'string' && body.layoutGroupId.trim()
          ? body.layoutGroupId.trim()
          : null;
      if (existingGroupId && !VALID_LAYOUT_ID_RE.test(existingGroupId)) {
        return buildSafeErrorResponse('LAYOUT_INVALID_GROUP_ID', 400, diagnosticRef);
      }
      const duplicatedFromId =
        action === 'DUPLICATE_LAYOUT' && typeof body.sourceLayoutId === 'string' && body.sourceLayoutId.trim()
          ? body.sourceLayoutId.trim()
          : null;
      if (duplicatedFromId && !VALID_LAYOUT_ID_RE.test(duplicatedFromId)) {
        return buildSafeErrorResponse('LAYOUT_INVALID_SOURCE_ID', 400, diagnosticRef);
      }
      const expectedVersionNumber =
        body.expectedVersionNumber !== undefined && body.expectedVersionNumber !== null
          ? Number(body.expectedVersionNumber)
          : undefined;
      if (expectedVersionNumber !== undefined && (!Number.isInteger(expectedVersionNumber) || expectedVersionNumber < 1)) {
        return buildSafeErrorResponse('LAYOUT_INVALID_EXPECTED_VERSION', 400, diagnosticRef);
      }

      const persistedConfig = sanitizeLayoutConfigForPersistence(
        rawConfig,
        ctx.capabilities.maskInternalCostColumns,
        sharingScope === 'COMPANY_SHARED'
      );

      const saved = await withUboqRlsContext(
        { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
        async () =>
          prisma.$transaction(async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });

            const shareAuth = await resolveSharedLayoutEditAuthority(tx, actor, projectId);
            if (sharingScope === 'COMPANY_SHARED' && !shareAuth.canManageCompanyTemplates) {
              throw new MasterReportRouteError('COMPANY_TEMPLATE_FORBIDDEN', 403);
            }
            if (sharingScope === 'PROJECT_SHARED' && !shareAuth.canShareProject) {
              throw new MasterReportRouteError('LAYOUT_SHARING_FORBIDDEN', 403);
            }

            const targetTxId = sharingScope === 'COMPANY_SHARED' ? COMPANY_TX_ID : projectId;

            if (duplicatedFromId) {
              const allVisible = await readAuditRecords<StoredMasterTemplatePayload>(
                tx,
                { moduleName: AUDIT_MOD_TEMPLATE, transactionId: { in: [projectId, COMPANY_TX_ID] } },
                400
              );
              const src = allVisible.find(
                (r) =>
                  (r.parsed.id === duplicatedFromId || r.id === duplicatedFromId) &&
                  (r.parsed.sharingScope === 'COMPANY_SHARED' ||
                    (r.parsed.projectId === projectId &&
                      (r.parsed.sharingScope === 'PROJECT_SHARED' || r.parsed.createdById === actor.userId)))
              );
              if (!src) {
                throw new MasterReportRouteError('LAYOUT_SOURCE_NOT_FOUND', 404);
              }
            }

            const layoutGroupId =
              existingGroupId ||
              `${sharingScope === 'COMPANY_SHARED' ? 'cmrl' : 'mrl'}_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
            let nextVersion = 1;
            let supersedesId: string | null = null;

            if (existingGroupId) {
              if (typeof tx.$executeRaw === 'function') {
                const lockKey = `master_boq_layout:${targetTxId}:${existingGroupId}`;
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
              }

              const groupCandidates = (
                await readAuditRecords<StoredMasterTemplatePayload>(
                  tx,
                  { moduleName: AUDIT_MOD_TEMPLATE, transactionId: { in: [projectId, COMPANY_TX_ID] } },
                  400
                )
              )
                .map((r) => r.parsed)
                .filter(
                  (p) =>
                    p.layoutGroupId === existingGroupId &&
                    (p.sharingScope === 'COMPANY_SHARED' ? p.projectId === null : p.projectId === projectId)
                )
                .sort((a, b) => a.versionNumber - b.versionNumber);

              if (groupCandidates.length === 0) {
                throw new MasterReportRouteError('LAYOUT_GROUP_NOT_FOUND', 404);
              }

              const earliest = groupCandidates[0];
              const latest = groupCandidates[groupCandidates.length - 1];
              const originalOwnerId = earliest.createdById ?? latest.createdById;
              const isOriginalOwner = Boolean(originalOwnerId && originalOwnerId === actor.userId);
              const isLatestOwner = Boolean(latest.createdById && latest.createdById === actor.userId);

              if (latest.sharingScope === 'COMPANY_SHARED') {
                if (!shareAuth.canManageCompanyTemplates) {
                  throw new MasterReportRouteError('COMPANY_TEMPLATE_FORBIDDEN', 403);
                }
              } else if (latest.sharingScope === 'PRIVATE') {
                if (!isOriginalOwner || !isLatestOwner) {
                  throw new MasterReportRouteError('LAYOUT_GROUP_OWNERSHIP_FORBIDDEN', 403);
                }
              } else {
                if (!shareAuth.canShareProject) {
                  throw new MasterReportRouteError('LAYOUT_EDIT_FORBIDDEN', 403);
                }
                if (!isOriginalOwner && sharingScope === 'PRIVATE') {
                  throw new MasterReportRouteError('LAYOUT_PRIVATIZE_FORBIDDEN', 403);
                }
              }

              if (expectedVersionNumber !== undefined && latest.versionNumber !== expectedVersionNumber) {
                throw new MasterReportRouteError('LAYOUT_VERSION_CONFLICT', 409);
              }

              nextVersion = latest.versionNumber + 1;
              supersedesId = latest.id;
            }

            const newLayoutId = `mbt_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
            const createdAt = new Date().toISOString();
            const defHash = crypto
              .createHash('sha256')
              .update(JSON.stringify({ layoutName, sharingScope, config: persistedConfig }), 'utf8')
              .digest('hex');

            const payload: StoredMasterTemplatePayload = {
              schemaVersion: 1,
              id: newLayoutId,
              layoutGroupId,
              versionNumber: nextVersion,
              supersedesId,
              duplicatedFromId,
              projectId: sharingScope === 'COMPANY_SHARED' ? null : projectId,
              templateName: layoutName,
              sharingScope,
              definitionHash: defHash,
              changeSummary: action === 'DUPLICATE_LAYOUT' ? 'Duplicated template' : `Saved v${nextVersion}`,
              createdById: actor.userId,
              createdAt,
              config: persistedConfig,
            };

            await tx.auditLog.create({
              data: {
                userId: actor.userId,
                userRole: shareAuth.effectiveRole,
                moduleName: AUDIT_MOD_TEMPLATE,
                transactionId: targetTxId,
                actionType: action === 'DUPLICATE_LAYOUT' ? 'TEMPLATE_DUPLICATED' : nextVersion === 1 ? 'TEMPLATE_CREATED' : 'TEMPLATE_VERSIONED',
                newValue: JSON.stringify(payload),
                remarks: `${payload.changeSummary}: "${layoutName}" (${sharingScope})`,
              },
            });

            return {
              id: newLayoutId,
              layoutGroupId,
              versionNumber: nextVersion,
              templateName: layoutName,
              sharingScope,
              createdAt,
            };
          })
      );

      return NextResponse.json({ saved }, { status: 201, headers: NO_CACHE });
    }

    return buildSafeErrorResponse('UNSUPPORTED_ACTION', 400, diagnosticRef);
  } catch (err) {
    if (err instanceof MasterReportRouteError) {
      return buildSafeErrorResponse(err.code, err.status, diagnosticRef, err.userMessage);
    }
    if (err instanceof SavedLayoutError) {
      return buildSafeErrorResponse(err.code, err.status, diagnosticRef);
    }
    const msg = err instanceof Error ? err.message : String(err ?? '');
    const forbidden = /UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|DENIED|CROSS_PROJECT|OWNERSHIP|PROJECT_NOT_FOUND/i.test(msg);
    console.error('[MASTER_BOQ_REPORT_ACTION_ERROR]', JSON.stringify({ diagnosticRef, projectId, raw: msg.slice(0, 240) }));
    if (forbidden) {
      return buildSafeErrorResponse('ACCESS_DENIED', 403, diagnosticRef);
    }
    return buildSafeErrorResponse(
      'TEMPLATE_SAVE_OR_ACTION_FAILED',
      500,
      diagnosticRef,
      'Unable to save or process the report template right now. Please try again and share the diagnostic reference if the issue persists.'
    );
  }
}
