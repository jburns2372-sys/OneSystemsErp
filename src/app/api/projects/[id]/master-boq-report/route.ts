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
  type MasterReportLayoutConfig,
  type MasterReportPurpose,
} from '@/lib/uboq/master-report-builder';
import { getUboqFeatureFlags } from '@/lib/uboq/feature-flags';
import {
  buildProjectContractExtractionSummary,
  loadProjectDocumentProcessingOverlays,
} from '@/lib/uboq/document-processing-overlay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MASTER_REPORT_TEMPLATE_CODE = 'MASTER_BOQ_REPORT';
const COMPANY_TEMPLATE_TYPE = 'MASTER_BOQ_COMPANY_TEMPLATE';
const TEMPLATE_APPROVAL_TYPE = 'MASTER_BOQ_TEMPLATE_APPROVAL';
const ISSUED_SNAPSHOT_TYPE = 'MASTER_BOQ_ISSUED_SNAPSHOT';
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

class MasterReportRouteError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number
  ) {
    super(code);
  }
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
  const canApproveTemplates = canManageCompanyTemplates || upperRole === 'PROJECT_MANAGER' || upperRole === 'FINANCE_OFFICER';

  if (!caps.canShareProject) {
    return {
      effectiveRole: caps.effectiveRole,
      canShareProject: false,
      canManageCompanyTemplates,
      canApproveTemplates: false,
      maskInternalCostColumns,
    };
  }

  // Also honor any explicit RolePermission deny override on UBOQ / REPORTS modules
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

      const docTemplateFindMany =
        typeof prisma.documentTemplate?.findMany === 'function'
          ? prisma.documentTemplate.findMany.bind(prisma.documentTemplate)
          : null;

      const [project, sourceDoc, savedRows, governanceRows, contractDocsRaw] = await Promise.all([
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
        prisma.uboqTemplateDefinition.findMany({
          where: {
            projectId,
            templateCode: MASTER_REPORT_TEMPLATE_CODE,
            isSystemPreset: false,
            OR: [{ sharingScope: 'PROJECT_SHARED' }, { createdById: actor.userId }],
          },
          orderBy: [{ updatedAt: 'desc' }, { versionNumber: 'desc' }],
          take: 100,
        }),
        docTemplateFindMany
          ? docTemplateFindMany({
              where: {
                OR: [
                  { projectId: null, templateType: COMPANY_TEMPLATE_TYPE, status: 'ACTIVE' },
                  { projectId, templateType: { in: [TEMPLATE_APPROVAL_TYPE, ISSUED_SNAPSHOT_TYPE] } },
                  { projectId: null, templateType: TEMPLATE_APPROVAL_TYPE },
                ],
              },
              orderBy: { createdAt: 'desc' },
              take: 150,
            })
          : Promise.resolve([]),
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

      const approvalByLayoutId = new Map<
        string,
        { approvalId: string; approvedById: string; approvedByRole: string; approvedAt: string; notes: string }
      >();
      for (const g of governanceRows) {
        if (g.templateType !== TEMPLATE_APPROVAL_TYPE) continue;
        const pd = g.parsedData && typeof g.parsedData === 'object' ? (g.parsedData as Record<string, unknown>) : {};
        const lid = typeof pd.layoutId === 'string' ? pd.layoutId : '';
        if (lid && !approvalByLayoutId.has(lid)) {
          approvalByLayoutId.set(lid, {
            approvalId: g.id,
            approvedById: String(pd.approvedById ?? g.uploadedById ?? ''),
            approvedByRole: String(pd.approvedByRole ?? ''),
            approvedAt: String(pd.approvedAt ?? g.createdAt.toISOString()),
            notes: String(pd.notes ?? ''),
          });
        }
      }

      const savedLayouts = savedRows.map((row) => {
        const grouping =
          row.groupingRulesJson && typeof row.groupingRulesJson === 'object' && !Array.isArray(row.groupingRulesJson)
            ? (row.groupingRulesJson as Record<string, unknown>)
            : {};
        const selectedColumns = Array.isArray(row.selectedFieldsJson)
          ? (row.selectedFieldsJson as unknown[]).filter((f): f is string => typeof f === 'string')
          : [];
        const headingAliases =
          row.headingAliasesJson && typeof row.headingAliasesJson === 'object' && !Array.isArray(row.headingAliasesJson)
            ? (row.headingAliasesJson as Record<string, string>)
            : {};
        return {
          id: row.id,
          layoutGroupId: row.layoutGroupId || row.id,
          versionNumber: row.versionNumber,
          name: row.templateName,
          sharingScope: row.sharingScope,
          createdById: row.createdById ?? null,
          isOwnedByActor: row.createdById === actor.userId,
          approval: approvalByLayoutId.get(row.id) ?? null,
          createdAt: row.createdAt.toISOString(),
          config: {
            purpose: isValidPurpose(grouping.purpose) ? grouping.purpose : 'CUSTOM_REPORT',
            selectedColumns,
            headingAliases,
            selectedSections: Array.isArray(grouping.selectedSections)
              ? (grouping.selectedSections as string[])
              : [],
            includeHeadings: grouping.includeHeadings !== false,
            includeNotes: Boolean(grouping.includeNotes),
            includeSubtotals: Boolean(grouping.includeSubtotals),
            groupBySection: grouping.groupBySection !== false,
            reportTitle: typeof grouping.reportTitle === 'string' ? grouping.reportTitle : row.templateName,
            reportNumber: typeof grouping.reportNumber === 'string' ? grouping.reportNumber : '',
            periodEnding: typeof grouping.periodEnding === 'string' ? grouping.periodEnding : '',
            showSignatureBlock: Boolean(grouping.showSignatureBlock),
            frozenColumns: sanitizeFrozenColumns(grouping.frozenColumns),
            columnWidths: sanitizeColumnWidths(grouping.columnWidths),
            calculatedColumns: sanitizeCalculatedColumns(grouping.calculatedColumns, shareAuth.maskInternalCostColumns),
          } satisfies MasterReportLayoutConfig,
        };
      });

      const companyTemplates = governanceRows
        .filter((g) => g.templateType === COMPANY_TEMPLATE_TYPE)
        .map((g) => {
          const pd = g.parsedData && typeof g.parsedData === 'object' ? (g.parsedData as Record<string, unknown>) : {};
          const rawCfg = pd.config && typeof pd.config === 'object' ? (pd.config as Partial<MasterReportLayoutConfig>) : {};
          const purpose: MasterReportPurpose = isValidPurpose(rawCfg.purpose) ? rawCfg.purpose : 'BOQ_SUMMARY';
          const preset = MASTER_REPORT_PRESETS[purpose];
          return {
            id: g.id,
            layoutGroupId: typeof pd.layoutGroupId === 'string' ? pd.layoutGroupId : g.id,
            versionNumber: typeof pd.versionNumber === 'number' ? pd.versionNumber : 1,
            name: g.templateName,
            sharingScope: 'COMPANY_SHARED' as const,
            createdById: g.uploadedById ?? null,
            isOwnedByActor: g.uploadedById === actor.userId,
            approval: approvalByLayoutId.get(g.id) ?? null,
            createdAt: g.createdAt.toISOString(),
            config: {
              purpose,
              selectedColumns: Array.isArray(rawCfg.selectedColumns) && rawCfg.selectedColumns.length > 0
                ? rawCfg.selectedColumns.map(String)
                : preset.selectedColumns,
              headingAliases: rawCfg.headingAliases && typeof rawCfg.headingAliases === 'object'
                ? (rawCfg.headingAliases as Record<string, string>)
                : {},
              selectedSections: Array.isArray(rawCfg.selectedSections) ? rawCfg.selectedSections.map(String) : [],
              includeHeadings: rawCfg.includeHeadings !== false,
              includeNotes: Boolean(rawCfg.includeNotes),
              includeSubtotals: Boolean(rawCfg.includeSubtotals),
              groupBySection: rawCfg.groupBySection !== false,
              reportTitle: typeof rawCfg.reportTitle === 'string' ? rawCfg.reportTitle : g.templateName,
              reportNumber: typeof rawCfg.reportNumber === 'string' ? rawCfg.reportNumber : '',
              periodEnding: typeof rawCfg.periodEnding === 'string' ? rawCfg.periodEnding : '',
              showSignatureBlock: Boolean(rawCfg.showSignatureBlock),
              frozenColumns: sanitizeFrozenColumns(rawCfg.frozenColumns),
              columnWidths: sanitizeColumnWidths(rawCfg.columnWidths),
              calculatedColumns: sanitizeCalculatedColumns(rawCfg.calculatedColumns, shareAuth.maskInternalCostColumns),
            } satisfies MasterReportLayoutConfig,
          };
        });

      const issuedSnapshots = governanceRows
        .filter((g) => g.templateType === ISSUED_SNAPSHOT_TYPE && g.projectId === projectId)
        .map((g) => {
          const pd = g.parsedData && typeof g.parsedData === 'object' ? (g.parsedData as Record<string, unknown>) : {};
          return {
            id: g.id,
            snapshotTitle: g.templateName,
            isLocked: g.isLocked,
            status: g.status,
            sourceDocumentId: String(pd.sourceDocumentId ?? ''),
            sourceSha256Hash: String(pd.sourceSha256Hash ?? ''),
            templateDefinitionId: pd.templateDefinitionId ? String(pd.templateDefinitionId) : null,
            templateVersionNumber: typeof pd.templateVersionNumber === 'number' ? pd.templateVersionNumber : null,
            templateApprovalId: pd.templateApprovalId ? String(pd.templateApprovalId) : null,
            reportSha256: String(pd.reportSha256 ?? ''),
            contractTotal: typeof pd.contractTotal === 'number' ? pd.contractTotal : 0,
            payItemCount: typeof pd.payItemCount === 'number' ? pd.payItemCount : 0,
            issuedById: g.uploadedById ?? null,
            issuedAt: g.createdAt.toISOString(),
          };
        });

      const inputMapping = (sourceDoc?.sections ?? []).map((sec) => ({
        sectionId: sec.id,
        sheetOrPageRef: sec.sheetOrPageRef,
        sectionTitle: sec.sectionTitle,
        headerMap:
          sec.layoutMetaJson && typeof sec.layoutMetaJson === 'object' && !Array.isArray(sec.layoutMetaJson)
            ? (sec.layoutMetaJson as Record<string, string>)
            : {},
      }));

      const contractOverlays = await loadProjectDocumentProcessingOverlays(
        prisma,
        projectId,
        contractDocsRaw.map((d) => d.id)
      ).catch(() => ({}));
      const contractExtractionSummary = buildProjectContractExtractionSummary(
        contractDocsRaw,
        contractOverlays,
        dataset?.recalculatedTotal ?? null
      );

      return {
        project,
        dataset,
        candidates,
        savedLayouts: [...companyTemplates, ...savedLayouts],
        issuedSnapshots,
        inputMapping,
        contractReconciliation: contractExtractionSummary.reconciliation,
        capabilities: shareAuth,
        featureFlags: getUboqFeatureFlags(),
      };
    }
  );
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: NO_CACHE });

  const { id: projectId } = await context.params;
  try {
    const ctx = await loadMasterContext(projectId, actor);
    if (!ctx) return NextResponse.json({ error: 'PROJECT_NOT_FOUND' }, { status: 404, headers: NO_CACHE });
    return NextResponse.json(
      {
        project: ctx.project,
        masterSource: ctx.dataset,
        savedLayouts: ctx.savedLayouts,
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
    return NextResponse.json(
      { error: forbidden ? 'ACCESS_DENIED' : 'MASTER_REPORT_LOAD_FAILED' },
      { status: forbidden ? 403 : 500, headers: NO_CACHE }
    );
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: NO_CACHE });

  const { id: projectId } = await context.params;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '').trim().toUpperCase();

    const ctx = await loadMasterContext(projectId, actor);
    if (!ctx || !ctx.dataset) {
      return NextResponse.json({ error: 'MASTER_BOQ_SOURCE_NOT_FOUND' }, { status: 404, headers: NO_CACHE });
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

    const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Partial<MasterReportLayoutConfig>;
    const purpose: MasterReportPurpose = isValidPurpose(rawConfig.purpose) ? rawConfig.purpose : 'BOQ_SUMMARY';
    const preset = MASTER_REPORT_PRESETS[purpose];
    const config: MasterReportLayoutConfig = {
      purpose,
      selectedColumns:
        Array.isArray(rawConfig.selectedColumns) && rawConfig.selectedColumns.length > 0
          ? rawConfig.selectedColumns.map(String)
          : preset.selectedColumns,
      headingAliases:
        rawConfig.headingAliases && typeof rawConfig.headingAliases === 'object'
          ? (rawConfig.headingAliases as Record<string, string>)
          : {},
      selectedSections: Array.isArray(rawConfig.selectedSections) ? rawConfig.selectedSections.map(String) : [],
      includeHeadings: rawConfig.includeHeadings !== false,
      includeNotes: Boolean(rawConfig.includeNotes),
      includeSubtotals: Boolean(rawConfig.includeSubtotals),
      groupBySection: rawConfig.groupBySection !== false,
      reportTitle: String(rawConfig.reportTitle ?? preset.reportTitle).trim().slice(0, 140) || preset.reportTitle,
      reportNumber: String(rawConfig.reportNumber ?? '').trim().slice(0, 40),
      periodEnding: String(rawConfig.periodEnding ?? '').trim().slice(0, 60),
      showSignatureBlock: Boolean(rawConfig.showSignatureBlock),
      frozenColumns: sanitizeFrozenColumns(rawConfig.frozenColumns),
      columnWidths: sanitizeColumnWidths(rawConfig.columnWidths),
      calculatedColumns: sanitizeCalculatedColumns(rawConfig.calculatedColumns, ctx.capabilities.maskInternalCostColumns),
    };

    if (action === 'EXPORT_XLSX') {
      const projected = projectMasterBoqReport(ctx.dataset, config, undefined, {
        maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
      });
      const buffer = await exportMasterReportToXlsxBuffer(ctx.dataset, projected);
      const safeName = `${purpose.toLowerCase()}_${ctx.project.id.slice(0, 12)}.xlsx`;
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
        return NextResponse.json({ error: 'PDF_EXPORT_DISABLED_BY_FEATURE_FLAG' }, { status: 403, headers: NO_CACHE });
      }
      const projected = projectMasterBoqReport(ctx.dataset, config, undefined, {
        maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
      });
      const issuedSnapshotId =
        typeof body.issuedSnapshotId === 'string' && body.issuedSnapshotId.trim()
          ? body.issuedSnapshotId.trim().slice(0, 80)
          : null;
      const reportSha256 = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            sourceDocumentId: ctx.dataset.sourceDocumentId,
            sourceSha256Hash: ctx.dataset.sourceSha256Hash,
            columns: projected.columns.map((c) => c.key),
            totals: projected.totals,
            rowCount: projected.rows.length,
          }),
          'utf8'
        )
        .digest('hex');
      const pdfBuffer = exportMasterReportToPdfBuffer(ctx.dataset, projected, {
        issuedSnapshotId,
        reportSha256,
      });
      const safeName = `${purpose.toLowerCase()}_${ctx.project.id.slice(0, 12)}.pdf`;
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
        return NextResponse.json({ error: 'LAYOUT_ID_REQUIRED' }, { status: 400, headers: NO_CACHE });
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

            // Locate target layout in project definitions OR company-wide templates
            const projLayout = await tx.uboqTemplateDefinition.findFirst({
              where: {
                id: targetLayoutId,
                projectId,
                templateCode: MASTER_REPORT_TEMPLATE_CODE,
                isSystemPreset: false,
              },
              select: { id: true, templateName: true, versionNumber: true, createdById: true, definitionHash: true, sharingScope: true },
            });
            const compLayout =
              !projLayout && typeof tx.documentTemplate?.findFirst === 'function'
                ? await tx.documentTemplate.findFirst({
                    where: { id: targetLayoutId, projectId: null, templateType: COMPANY_TEMPLATE_TYPE },
                    select: { id: true, templateName: true, uploadedById: true, parsedData: true },
                  })
                : null;

            if (!projLayout && !compLayout) {
              throw new MasterReportRouteError('LAYOUT_NOT_FOUND', 404);
            }
            if (compLayout && !shareAuth.canManageCompanyTemplates) {
              throw new MasterReportRouteError('COMPANY_TEMPLATE_APPROVAL_FORBIDDEN', 403);
            }

            const creatorId = projLayout ? projLayout.createdById : compLayout?.uploadedById ?? null;
            // Independent template-version approval: enforce separation of duties (no self-approval)
            if (creatorId && creatorId === actor.userId) {
              throw new MasterReportRouteError('LAYOUT_SELF_APPROVAL_FORBIDDEN', 403);
            }

            const existingApproval =
              typeof tx.documentTemplate?.findFirst === 'function'
                ? await tx.documentTemplate.findFirst({
                    where: {
                      templateType: TEMPLATE_APPROVAL_TYPE,
                      fileName: `approval_${targetLayoutId}.json`,
                    },
                    select: { id: true },
                  })
                : null;
            if (existingApproval) {
              throw new MasterReportRouteError('LAYOUT_ALREADY_APPROVED', 409);
            }

            const compMeta =
              compLayout?.parsedData && typeof compLayout.parsedData === 'object'
                ? (compLayout.parsedData as Record<string, unknown>)
                : {};
            const versionNumber = projLayout ? projLayout.versionNumber : Number(compMeta.versionNumber ?? 1);
            const defHash = projLayout?.definitionHash ?? String(compMeta.definitionHash ?? '');
            const approvedAt = new Date().toISOString();

            return tx.documentTemplate.create({
              data: {
                templateName: `Approval: ${projLayout ? projLayout.templateName : compLayout!.templateName} v${versionNumber}`,
                templateType: TEMPLATE_APPROVAL_TYPE,
                fileUrl: `uboq://template-approval/${targetLayoutId}`,
                fileName: `approval_${targetLayoutId}.json`,
                isLocked: true,
                status: 'APPROVED',
                projectId: projLayout ? projectId : null,
                uploadedById: actor.userId,
                parsedData: {
                  layoutId: targetLayoutId,
                  layoutScope: projLayout ? projLayout.sharingScope : 'COMPANY_SHARED',
                  versionNumber,
                  definitionHash: defHash,
                  createdById: creatorId,
                  approvedById: actor.userId,
                  approvedByRole: shareAuth.effectiveRole,
                  approvedAt,
                  notes: approvalNotes,
                } as unknown as Prisma.InputJsonValue,
              },
              select: { id: true, status: true, isLocked: true, createdAt: true, parsedData: true },
            });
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
        return NextResponse.json({ error: 'LAYOUT_INVALID_ID' }, { status: 400, headers: NO_CACHE });
      }
      const snapshotTitle =
        String(body.snapshotTitle ?? config.reportTitle ?? 'Issued Master BOQ Snapshot')
          .trim()
          .slice(0, 140) || 'Issued Master BOQ Snapshot';

      const projected = projectMasterBoqReport(ctx.dataset, config, undefined, {
        maskInternalCostColumns: ctx.capabilities.maskInternalCostColumns,
      });

      const reportPayload = {
        projectId: ctx.project.id,
        sourceDocumentId: ctx.dataset.sourceDocumentId,
        sourceFileName: ctx.dataset.sourceFileName,
        sourceSha256Hash: ctx.dataset.sourceSha256Hash,
        officialAwardedContractAmount: ctx.dataset.officialAwardedContractAmount,
        columns: projected.columns,
        totals: projected.totals,
        rowCount: projected.rows.length,
        maskedInternalCosts: ctx.capabilities.maskInternalCostColumns,
      };
      const reportSha256 = crypto.createHash('sha256').update(JSON.stringify(reportPayload), 'utf8').digest('hex');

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
            if (templateDefinitionId) {
              const foundProj = await tx.uboqTemplateDefinition.findFirst({
                where: { id: templateDefinitionId, projectId, templateCode: MASTER_REPORT_TEMPLATE_CODE },
                select: { id: true, versionNumber: true },
              });
              const foundComp =
                !foundProj && typeof tx.documentTemplate?.findFirst === 'function'
                  ? await tx.documentTemplate.findFirst({
                      where: { id: templateDefinitionId, projectId: null, templateType: COMPANY_TEMPLATE_TYPE },
                      select: { id: true, parsedData: true },
                    })
                  : null;
              if (!foundProj && !foundComp) {
                throw new MasterReportRouteError('LAYOUT_NOT_FOUND', 404);
              }
              pinnedVersion = foundProj
                ? foundProj.versionNumber
                : Number(((foundComp?.parsedData as Record<string, unknown>) ?? {}).versionNumber ?? 1);
              if (typeof tx.documentTemplate?.findFirst === 'function') {
                const appr = await tx.documentTemplate.findFirst({
                  where: { templateType: TEMPLATE_APPROVAL_TYPE, fileName: `approval_${templateDefinitionId}.json` },
                  select: { id: true },
                });
                pinnedApprovalId = appr?.id ?? null;
              }
            }

            return tx.documentTemplate.create({
              data: {
                templateName: snapshotTitle,
                templateType: ISSUED_SNAPSHOT_TYPE,
                fileUrl: `uboq://issued-snapshot/${projectId}/${reportSha256.slice(0, 16)}`,
                fileName: `issued_${purpose.toLowerCase()}_${reportSha256.slice(0, 12)}.json`,
                isLocked: true,
                status: 'ISSUED',
                projectId,
                uploadedById: actor.userId,
                parsedData: {
                  ...reportPayload,
                  templateDefinitionId,
                  templateVersionNumber: pinnedVersion,
                  templateApprovalId: pinnedApprovalId,
                  reportSha256,
                  issuedById: actor.userId,
                  issuedByRole: shareAuth.effectiveRole,
                  issuedAt: new Date().toISOString(),
                } as unknown as Prisma.InputJsonValue,
              },
              select: { id: true, templateName: true, isLocked: true, status: true, createdAt: true, parsedData: true },
            });
          })
      );

      return NextResponse.json({ issued }, { status: 201, headers: NO_CACHE });
    }

    if (action === 'SAVE_LAYOUT' || action === 'DUPLICATE_LAYOUT') {
      const layoutName = String(body.layoutName ?? '').trim().slice(0, 120);
      if (layoutName.length < 2) {
        return NextResponse.json({ error: 'LAYOUT_NAME_REQUIRED' }, { status: 400, headers: NO_CACHE });
      }
      if (
        body.sharingScope !== undefined &&
        body.sharingScope !== 'PRIVATE' &&
        body.sharingScope !== 'PROJECT_SHARED' &&
        body.sharingScope !== 'COMPANY_SHARED'
      ) {
        return NextResponse.json({ error: 'LAYOUT_INVALID_SHARING_SCOPE' }, { status: 400, headers: NO_CACHE });
      }
      const sharingScope: 'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED' =
        body.sharingScope === 'COMPANY_SHARED'
          ? 'COMPANY_SHARED'
          : body.sharingScope === 'PROJECT_SHARED'
            ? 'PROJECT_SHARED'
            : 'PRIVATE';

      if (sharingScope === 'COMPANY_SHARED') {
        if (!ctx.featureFlags.companyWideTemplatesEnabled) {
          return NextResponse.json({ error: 'COMPANY_TEMPLATES_DISABLED_BY_FEATURE_FLAG' }, { status: 403, headers: NO_CACHE });
        }
        const existingGroupId =
          action === 'SAVE_LAYOUT' && typeof body.layoutGroupId === 'string' && body.layoutGroupId.trim()
            ? body.layoutGroupId.trim()
            : null;
        if (existingGroupId && !VALID_LAYOUT_ID_RE.test(existingGroupId)) {
          return NextResponse.json({ error: 'LAYOUT_INVALID_GROUP_ID' }, { status: 400, headers: NO_CACHE });
        }
        const savedCompany = await withUboqRlsContext(
          { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
          async () =>
            prisma.$transaction(async (tx) => {
              await applyProjectRlsSessionVars(tx, {
                projectId,
                userId: actor.userId,
                sessionVersion: actor.sessionVersion,
              });
              const shareAuth = await resolveSharedLayoutEditAuthority(tx, actor, projectId);
              if (!shareAuth.canManageCompanyTemplates) {
                throw new MasterReportRouteError('COMPANY_TEMPLATE_FORBIDDEN', 403);
              }

              const layoutGroupId = existingGroupId || `cmrl_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
              let nextVersion = 1;
              if (existingGroupId && typeof tx.documentTemplate?.findMany === 'function') {
                const prior = await tx.documentTemplate.findMany({
                  where: { projectId: null, templateType: COMPANY_TEMPLATE_TYPE, fileUrl: `uboq://company-template/${existingGroupId}` },
                  select: { parsedData: true },
                });
                if (prior.length === 0) {
                  throw new MasterReportRouteError('LAYOUT_GROUP_NOT_FOUND', 404);
                }
                const maxVer = prior.reduce((m, r) => {
                  const v = Number(((r.parsedData as Record<string, unknown>) ?? {}).versionNumber ?? 1);
                  return Number.isFinite(v) ? Math.max(m, v) : m;
                }, 0);
                nextVersion = maxVer + 1;
              }

              const defHash = crypto.createHash('sha256').update(JSON.stringify({ layoutName, config }), 'utf8').digest('hex');
              const row = await tx.documentTemplate.create({
                data: {
                  templateName: layoutName,
                  templateType: COMPANY_TEMPLATE_TYPE,
                  fileUrl: `uboq://company-template/${layoutGroupId}`,
                  fileName: `${layoutGroupId}_v${nextVersion}.json`,
                  isLocked: false,
                  status: 'ACTIVE',
                  projectId: null,
                  uploadedById: actor.userId,
                  parsedData: {
                    layoutGroupId,
                    versionNumber: nextVersion,
                    definitionHash: defHash,
                    sharingScope: 'COMPANY_SHARED',
                    config,
                  } as unknown as Prisma.InputJsonValue,
                },
                select: { id: true, templateName: true, createdAt: true },
              });
              return {
                id: row.id,
                layoutGroupId,
                versionNumber: nextVersion,
                templateName: row.templateName,
                sharingScope: 'COMPANY_SHARED',
                createdAt: row.createdAt,
              };
            })
        );
        return NextResponse.json({ saved: savedCompany }, { status: 201, headers: NO_CACHE });
      }
      const existingGroupId =
        action === 'SAVE_LAYOUT' && typeof body.layoutGroupId === 'string' && body.layoutGroupId.trim()
          ? body.layoutGroupId.trim()
          : null;
      if (existingGroupId && !VALID_LAYOUT_ID_RE.test(existingGroupId)) {
        return NextResponse.json({ error: 'LAYOUT_INVALID_GROUP_ID' }, { status: 400, headers: NO_CACHE });
      }
      const duplicatedFromId =
        action === 'DUPLICATE_LAYOUT' && typeof body.sourceLayoutId === 'string' && body.sourceLayoutId.trim()
          ? body.sourceLayoutId.trim()
          : null;
      if (duplicatedFromId && !VALID_LAYOUT_ID_RE.test(duplicatedFromId)) {
        return NextResponse.json({ error: 'LAYOUT_INVALID_SOURCE_ID' }, { status: 400, headers: NO_CACHE });
      }
      const expectedVersionNumber =
        body.expectedVersionNumber !== undefined && body.expectedVersionNumber !== null
          ? Number(body.expectedVersionNumber)
          : undefined;
      if (expectedVersionNumber !== undefined && (!Number.isInteger(expectedVersionNumber) || expectedVersionNumber < 1)) {
        return NextResponse.json({ error: 'LAYOUT_INVALID_EXPECTED_VERSION' }, { status: 400, headers: NO_CACHE });
      }

      const saved = await withUboqRlsContext(
        { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
        async () =>
          prisma.$transaction(async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });

            // Validate actor's template-sharing/editing capability inside the transaction
            const shareAuth = await resolveSharedLayoutEditAuthority(tx, actor, projectId);
            if (sharingScope === 'PROJECT_SHARED' && !shareAuth.canShareProject) {
              throw new MasterReportRouteError('LAYOUT_SHARING_FORBIDDEN', 403);
            }

            if (duplicatedFromId) {
              const sourceRow = await tx.uboqTemplateDefinition.findFirst({
                where: {
                  id: duplicatedFromId,
                  projectId,
                  templateCode: MASTER_REPORT_TEMPLATE_CODE,
                  isSystemPreset: false,
                  OR: [{ sharingScope: 'PROJECT_SHARED' }, { createdById: actor.userId }],
                },
                select: { id: true },
              });
              if (!sourceRow) {
                throw new MasterReportRouteError('LAYOUT_SOURCE_NOT_FOUND', 404);
              }
            }

            const layoutGroupId = existingGroupId || `mrl_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
            let nextVersion = 1;
            let supersedesId: string | null = null;
            if (existingGroupId) {
              // Serialize concurrent updates to the same layout group to keep versionNumber monotonic and race-safe
              if (typeof tx.$executeRaw === 'function') {
                const lockKey = `master_boq_layout:${projectId}:${existingGroupId}`;
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
              }

              const [earliest, latest] = await Promise.all([
                tx.uboqTemplateDefinition.findFirst({
                  where: {
                    projectId,
                    layoutGroupId: existingGroupId,
                    templateCode: MASTER_REPORT_TEMPLATE_CODE,
                    isSystemPreset: false,
                  },
                  orderBy: { versionNumber: 'asc' },
                  select: { id: true, createdById: true, sharingScope: true },
                }),
                tx.uboqTemplateDefinition.findFirst({
                  where: {
                    projectId,
                    layoutGroupId: existingGroupId,
                    templateCode: MASTER_REPORT_TEMPLATE_CODE,
                    isSystemPreset: false,
                  },
                  orderBy: { versionNumber: 'desc' },
                  select: { id: true, versionNumber: true, createdById: true, sharingScope: true },
                }),
              ]);

              if (!latest) {
                throw new MasterReportRouteError('LAYOUT_GROUP_NOT_FOUND', 404);
              }

              const originalOwnerId = earliest?.createdById ?? latest.createdById;
              const isOriginalOwner = Boolean(originalOwnerId && originalOwnerId === actor.userId);
              const isLatestOwner = Boolean(latest.createdById && latest.createdById === actor.userId);

              if (latest.sharingScope === 'PRIVATE') {
                // Only the original private layout owner may append revisions to a PRIVATE layout group
                if (!isOriginalOwner || !isLatestOwner) {
                  throw new MasterReportRouteError('LAYOUT_GROUP_OWNERSHIP_FORBIDDEN', 403);
                }
              } else {
                // PROJECT_SHARED layout group: requires validated shared-template editing authority
                if (!shareAuth.canShareProject) {
                  throw new MasterReportRouteError('LAYOUT_EDIT_FORBIDDEN', 403);
                }
                // Non-owner collaborators cannot privatize another actor's shared layout group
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
            const defHash = crypto
              .createHash('sha256')
              .update(JSON.stringify({ layoutName, config }), 'utf8')
              .digest('hex');

            return tx.uboqTemplateDefinition.create({
              data: {
                projectId,
                layoutGroupId,
                supersedesId,
                duplicatedFromId,
                sharingScope,
                definitionHash: defHash,
                changeSummary: action === 'DUPLICATE_LAYOUT' ? 'Duplicated layout' : `Saved v${nextVersion}`,
                templateCode: MASTER_REPORT_TEMPLATE_CODE,
                templateName: layoutName,
                rowGrain: 'PHASE_BOQ_LINE',
                selectedFieldsJson: config.selectedColumns as unknown as Prisma.InputJsonValue,
                headingAliasesJson: config.headingAliases as unknown as Prisma.InputJsonValue,
                groupingRulesJson: {
                  purpose: config.purpose,
                  selectedSections: config.selectedSections,
                  includeHeadings: config.includeHeadings,
                  includeNotes: config.includeNotes,
                  includeSubtotals: config.includeSubtotals,
                  groupBySection: config.groupBySection,
                  reportTitle: config.reportTitle,
                  reportNumber: config.reportNumber,
                  periodEnding: config.periodEnding,
                  showSignatureBlock: config.showSignatureBlock,
                  frozenColumns: config.frozenColumns ?? [],
                  columnWidths: config.columnWidths ?? {},
                  calculatedColumns: config.calculatedColumns ?? [],
                } as unknown as Prisma.InputJsonValue,
                isSystemPreset: false,
                versionNumber: nextVersion,
                createdById: actor.userId,
              },
              select: { id: true, layoutGroupId: true, versionNumber: true, templateName: true, sharingScope: true, createdAt: true },
            });
          })
      );

      return NextResponse.json({ saved }, { status: 201, headers: NO_CACHE });
    }

    return NextResponse.json({ error: 'UNSUPPORTED_ACTION' }, { status: 400, headers: NO_CACHE });
  } catch (err) {
    if (err instanceof MasterReportRouteError || err instanceof SavedLayoutError) {
      return NextResponse.json(
        { error: err.code },
        { status: err.status, headers: NO_CACHE }
      );
    }
    const msg = err instanceof Error ? err.message : '';
    const forbidden = /UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|DENIED|CROSS_PROJECT|OWNERSHIP|PROJECT_NOT_FOUND/i.test(msg);
    return NextResponse.json(
      { error: forbidden ? 'ACCESS_DENIED' : 'MASTER_REPORT_ACTION_FAILED' },
      { status: forbidden ? 403 : 400, headers: NO_CACHE }
    );
  }
}
