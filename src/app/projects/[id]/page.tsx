import { prisma } from '@/lib/prisma';
import { formatHumanDateUtc } from '@/lib/projects/timeline';
import styles from '../page.module.css';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { resolveEffectiveHeaderAccessContext } from '@/lib/uboq/ux-helpers';
import {
  reconcileImportedAwardedBoqCandidates,
  type AwardedBoqVerificationReport,
} from '@/lib/uboq/awarded-boq-reconciler';

import BOQActions from './BOQActions';
import AwardedBOQViewer from './AwardedBOQViewer';
import AwardedBoqReconciliationPanel from './AwardedBoqReconciliationPanel';
import ContractReconciliationBanner from './ContractReconciliationBanner';
import ContractValueBoqWorkspace, { type WorkspaceSourceDocumentItem } from './ContractValueBoqWorkspace';
import ReadOnlyAwardedBoqTable from './uboq/ReadOnlyAwardedBoqTable';
import {
  buildProjectContractExtractionSummary,
  loadProjectDocumentProcessingOverlays,
  mergeDocumentMetadataWithOverlay,
} from '@/lib/uboq/document-processing-overlay';
import BOQConsolidationTab from './BOQConsolidationTab';
import ProjectVariationOrdersTab from './ProjectVariationOrdersTab';
import ModuleKnowledgeTab from '@/app/knowledge-center/ModuleKnowledgeTab';
import ProfitabilityTab from './ProfitabilityTab';
import { compareRegisteredBenchmark } from '@/app/actions/mutations';
import ProcurementBenchmarkTab from './ProcurementBenchmarkTab';
import ProjectCostLedgerTab from './ProjectCostLedgerTab';
import ProjectTeamClient from './ProjectTeamClient';
import ProjectSummaryTab from './ProjectSummaryTab';
import ProjectExpenseLedgerTab from './ProjectExpenseLedgerTab';
import ProjectPayrollCostTab from './ProjectPayrollCostTab';
import ProjectMaterialsControlTab from './ProjectMaterialsControlTab';
import ProjectSubcontractingTab from './ProjectSubcontractingTab';
import ProjectJobOrdersTab from './ProjectJobOrdersTab';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import ProjectAccomplishmentTab from './ProjectAccomplishmentTab';
import ProjectBillingTab from './ProjectBillingTab';
import ProjectReportsTab from './ProjectReportsTab';
import ProjectAuditTrailTab from './ProjectAuditTrailTab';
import ProjectAIAssistantTab from './ProjectAIAssistantTab';
import ProjectStatusOverride from './ProjectStatusOverride';
import ProjectWorkspaceActionsMenu from './ProjectWorkspaceActionsMenu';
import { ErpSetupStepper, type SetupStepItem } from '@/components/erp';
import { listAuthorizedCompanies } from '@/lib/company-scope';
import { listEligibleProjectManagers } from '@/lib/projects/manager-eligibility';

// V5.0 Consolidated 5-Group Project Workspace Navigation (replaces 7 groups + 4 noisy header pills)
// Preserves 100% of legacy ?tab= deep links!
const PROJECT_GROUPS = [
  {
    id: 'overview',
    label: '1. Overview',
    defaultTab: 'summary',
    tabs: [
      { id: 'summary', label: 'Project Summary' },
    ],
  },
  {
    id: 'project-setup',
    label: '2. Project Setup',
    defaultTab: 'awarded-boq',
    tabs: [
      { id: 'awarded-boq', label: '1. Awarded BOQ' },
      { id: 'benchmark', label: '2. Direct Cost & Benchmark' },
      { id: 'consolidation', label: '3. Master Materials List' },
      { id: 'variation-orders', label: '4. Variation Orders' },
    ],
  },
  {
    id: 'execution',
    label: '3. Execution',
    defaultTab: 'materials-control',
    tabs: [
      { id: 'materials-control', label: 'Materials & Issuance' },
      { id: 'subcontracting', label: 'Subcontracting' },
      { id: 'job-orders', label: 'Job Orders' },
      { id: 'accomplishment', label: 'Accomplishments & Earned Value' },
    ],
  },
  {
    id: 'finance',
    label: '4. Finance',
    defaultTab: 'profitability',
    tabs: [
      { id: 'profitability', label: 'Profitability & Cash Flow' },
      { id: 'actual-cost', label: 'Actual Cost Ledger' },
      { id: 'expense-ledger', label: 'Expense Ledger' },
      { id: 'payroll-cost', label: 'Payroll Cost' },
      { id: 'billing', label: 'Billing & Collection' },
    ],
  },
  {
    id: 'records-admin',
    label: '5. Records & Admin',
    defaultTab: 'documents',
    tabs: [
      { id: 'documents', label: 'Project Documents' },
      { id: 'team-access', label: 'Team Access' },
      { id: 'reports', label: 'Reports' },
      { id: 'audit-trail', label: 'Audit Trail' },
      { id: 'ai-assistant', label: 'AI Assistant' },
      { id: 'knowledge', label: 'Knowledge Base' },
    ],
  },
];

const PROJECT_TABS = PROJECT_GROUPS.flatMap((g) =>
  g.tabs.map((t) => ({ id: t.id, label: t.label, group: g.id }))
);

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeDownloadUrl(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^(\/(?!\/)|https?:\/\/)/i.test(trimmed)) return trimmed;
  return '';
}

export const dynamic = 'force-dynamic';

export default async function ProjectDetailsPage({ 
  params,
  searchParams 
}: { 
  params: Promise<{ id: string }>,
  searchParams: Promise<{ tab?: string }>
}) {
  const { id } = await params;
  const { tab = 'summary' } = await searchParams;

  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const cookieStore = await cookies();
  const rawSimulatedRole = cookieStore.get('simulatedRole')?.value || null;
  const accessContext = resolveEffectiveHeaderAccessContext(actor.role, rawSimulatedRole);
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: id };

  const [project, currentUser, canPopulateWorkspaceBoq, canReprocessDocs, projectSourceDocs, reprocessOverlays, benchmarkAuditLogs, setupReadinessCounts] = await withUboqRlsContext(rlsCtx, async () => {
    const [proj, user, canPop, canReproc, allDocs, bmAudits, mmlCount, schedCount] = await Promise.all([
      prisma.project.findUnique({
        where: { id },
        include: {
          company: { select: { id: true, code: true, legalName: true } },
          manager: { select: { id: true, name: true, email: true, role: true } },
          materialRequests: true,
          awardedBoqItems: { orderBy: { createdAt: 'asc' } },
          procurementBenchmarkItems: true,
          variationOrders: {
            where: { currentStatus: 'APPROVED' },
          },
          userAssignments: {
            include: { user: { select: { name: true, email: true, role: true, id: true } } },
            orderBy: { createdAt: 'desc' },
          },
          uboqSourceDocuments: {
            where: { documentRole: { in: ['CONTRACT_BOQ', 'AGENCY_ESTIMATE'] } },
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: {
              candidates: {
                orderBy: [{ sourceRowNumber: 'asc' }, { createdAt: 'asc' }],
                include: { section: { select: { sheetOrPageRef: true } } },
              },
            },
          },
        },
      }),
      prisma.user.findFirst({
        where: { id: actor.userId },
        include: { userRoles: { include: { role: true } } },
      }),
      assertUboqStageAuthorization(prisma, {
        userId: actor.userId,
        projectId: id,
        capability: 'UBOQ_SNAPSHOT_APPROVE',
        simulatedRole: accessContext.activePreviewRoleCode,
      })
        .then(() => true)
        .catch(() => false),
      assertUboqStageAuthorization(prisma, {
        userId: actor.userId,
        projectId: id,
        capability: 'UBOQ_INTAKE_STAGE',
        simulatedRole: accessContext.activePreviewRoleCode,
      })
        .then(() => true)
        .catch(() => false),
      prisma.uboqSourceDocument
        .findMany({
          where: { projectId: id },
          orderBy: { createdAt: 'desc' },
          take: 40,
          select: {
            id: true,
            fileName: true,
            documentRole: true,
            mimeType: true,
            byteSize: true,
            sha256Hash: true,
            createdAt: true,
            metadataJson: true,
          },
        })
        .catch(() => []),
      prisma.auditLog
        .findMany({
          where: {
            transactionId: id,
            moduleName: { in: ['PROCUREMENT_BENCHMARK', 'MASTER_MATERIALS'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, actionType: true, userRole: true, remarks: true, createdAt: true },
        })
        .catch(() => []),
      prisma.uboqCanonicalResourceAccount.count({ where: { projectId: id } }).catch(() => 0),
      prisma.projectSchedule.count({ where: { projectId: id } }).catch(() => 0),
    ]);
    const overlays: Record<string, Record<string, unknown>> = await loadProjectDocumentProcessingOverlays(
      prisma,
      id,
      allDocs.map((d) => d.id)
    ).catch(() => ({} as Record<string, Record<string, unknown>>));
    return [proj, user, canPop, canReproc, allDocs, overlays, bmAudits, { mmlCount, schedCount }] as const;
  });

  const storedBenchmarkDocs = projectSourceDocs.filter((d) =>
    ['PROCUREMENT', 'AGENCY_ESTIMATE', 'DUPA', 'OTHER'].includes(d.documentRole)
  );

  if (!project) {
    return (
      <div style={{ padding: '32px', maxWidth: '720px', margin: '0 auto', color: '#f8fafc' }}>
        <h2 style={{ color: '#fca5a5', marginBottom: '8px' }}>Project not found or access restricted.</h2>
        <Link href="/projects" style={{ color: '#38bdf8', fontWeight: 600 }}>&larr; Back to Projects</Link>
      </div>
    );
  }

  // Prioritize true priced Awarded BOQ documents over Program of Works (POW) summary sheets (§18)
  const isPowSummaryDoc = (d: { fileName: string; metadataJson: unknown }) => {
    if (/(?:^|[_\-\s])POW(?:$|[_\-\s.])/i.test(d.fileName)) return true;
    const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[(d as any).id]);
    const ver = m.awardedBoqVerification as { worksheetRoles?: Array<{ role?: string }> } | undefined;
    return Boolean(
      ver?.worksheetRoles &&
        ver.worksheetRoles.length > 0 &&
        ver.worksheetRoles.every((r) => r.role === 'PROGRAM_OF_WORKS' || r.role === 'DUPA_COST_ANALYSIS')
    );
  };
  const pricedBoqDocs = (project.uboqSourceDocuments || []).filter((d) => {
    if (isPowSummaryDoc(d)) return false;
    const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
    const ver = m.awardedBoqVerification as { counts?: { payItems?: number } } | undefined;
    return Number(ver?.counts?.payItems ?? 0) > 0;
  });
  const supportingPowDocs = (project.uboqSourceDocuments || []).filter((d) => isPowSummaryDoc(d));

  const latestBoqDoc =
    pricedBoqDocs.find((d) => {
      const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
      return d.documentRole === 'CONTRACT_BOQ' || m.effectiveDocumentRole === 'CONTRACT_BOQ';
    }) ??
    pricedBoqDocs[0] ??
    project.uboqSourceDocuments?.find((d) => {
      if (isPowSummaryDoc(d)) return false;
      const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
      return d.documentRole === 'CONTRACT_BOQ' || m.effectiveDocumentRole === 'CONTRACT_BOQ';
    }) ??
    project.uboqSourceDocuments?.find((d) => {
      const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
      return Boolean(m.awardedBoqVerification);
    }) ??
    null;
  const boqVerification: AwardedBoqVerificationReport | null = latestBoqDoc
    ? (() => {
        const meta = mergeDocumentMetadataWithOverlay(latestBoqDoc.metadataJson, reprocessOverlays[latestBoqDoc.id]);
        const persistedSummary = (meta.awardedBoqVerification ?? null) as Partial<AwardedBoqVerificationReport> | null;
        return reconcileImportedAwardedBoqCandidates(
          latestBoqDoc.candidates.map((c) => {
            const pJson =
              c.parsedJson && typeof c.parsedJson === 'object'
                ? (c.parsedJson as Record<string, unknown>)
                : {};
            const mapped = (pJson.effectiveCanonicalFields ?? pJson.mappedFields ?? {}) as Record<string, unknown>;
            const rowClassification =
              typeof pJson.rowClassification === 'string'
                ? (pJson.rowClassification as Parameters<typeof reconcileImportedAwardedBoqCandidates>[0][number]['rowClassification'])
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
          }),
          {
            officialAwardedContractAmount: project.contractAmount || null,
            persistedWorkbookSummary: persistedSummary,
          }
        );
      })()
    : null;

  const { reconciliation: contractReconciliation, needsConfirmationDocs } =
    buildProjectContractExtractionSummary(
      projectSourceDocs,
      reprocessOverlays,
      boqVerification?.recalculatedTotal ?? null
    );

  // Source review is evidence only. It must never populate approved fields or release a hold.
  const sourceReview = process.env.VERCEL_ENV === 'preview' && !accessContext.isSimulating &&
    (tab === 'summary' || tab === 'awarded-boq') && projectSourceDocs.length
    ? await withUboqRlsContext(rlsCtx, async () => {
        if(project.contractAmount && project.startDate){
          const baseline=await prisma.auditLog.findFirst({where:{transactionId:id,moduleName:'PROCUREMENT_BENCHMARK',actionType:'BASELINE_RECONCILED'},orderBy:{createdAt:'desc'},select:{newValue:true}});
          const info=JSON.parse(baseline?.newValue || '{}');
          return info.projectId===id && info.receipt && info.award===project.contractAmount ?
            'NTP received '+info.receipt+' · Start offset '+info.startOffsetDays+' days · Duration '+info.durationDays+' days' : null;
        }
        const row = await prisma.auditLog.findFirst({
          where:{moduleName:'UBOQ_SOURCE_REVIEW',transactionId:id},
          orderBy:{createdAt:'desc'},select:{newValue:true,actionType:true}
        });
        if (row?.actionType !== 'REVIEW_PROPOSED') return null;
        const review = JSON.parse(row.newValue || '{}');
        const hashes = new Set(projectSourceDocs.map(doc=>doc.sha256Hash));
        if (review.projectId !== id || !Array.isArray(review.sources) || !review.sources.length ||
            !review.sources.every((hash:unknown)=>typeof hash === 'string' && hashes.has(hash))) return null;
        return typeof review.note === 'string' ? review.note.slice(0,1200) : null;
      }).catch(()=>null) : null;

  const isPurchasingOfficer = currentUser?.userRoles.some(ur => ur.role.roleCode === 'PURCHASING_OFFICER');

  let htmlTable = '';
  let consolidatedHtmlTable = '';
  const hasBOQ = project.awardedBoqItems && project.awardedBoqItems.length > 0;

  let approvedAdditive = 0;
  let approvedDeductive = 0;
  project.variationOrders?.forEach(vo => {
    approvedAdditive += (vo.additionalAmount || 0);
    approvedDeductive += (vo.deductiveAmount || 0);
  });
  const revisedContractAmount = (project.contractAmount || 0) + approvedAdditive - approvedDeductive;

  let originalFileUrl = '';
  if (project.description && project.description.includes('BOQ File Uploaded: ')) {
    originalFileUrl = sanitizeSafeDownloadUrl(project.description.split('BOQ File Uploaded: ')[1].trim());
  }

  if (hasBOQ) {
    const hasVariations = project.variationOrders && project.variationOrders.length > 0;
    
    let customHtml = '<table><thead><tr style="background: #0f172a; color: #38bdf8; font-weight: bold;"><th>Item No.</th><th>Description</th><th>Unit</th>';
    if (hasVariations) {
      customHtml += '<th>Original Qty</th><th>Deductive Qty</th><th>Additive Qty</th><th>Revised Qty</th><th>Unit Cost</th><th>Original Total Cost</th><th>Deductive Amount</th><th>Additive Amount</th><th>Revised Total Cost</th>';
    } else {
      customHtml += '<th>Qty</th><th>Unit Cost</th><th>Total Cost</th>';
    }
    customHtml += '</tr></thead><tbody>';

    let boqOriginalGrandTotal = 0;
    let boqDeductiveGrandTotal = 0;
    let boqAdditiveGrandTotal = 0;
    let boqRevisedGrandTotal = 0;

    for (const item of project.awardedBoqItems) {
      const originalQty = item.quantity || 0;
      const voQty = item.approvedClientVoQuantity || 0;
      const additiveQty = voQty > 0 ? voQty : 0;
      const deductiveQty = voQty < 0 ? Math.abs(voQty) : 0;
      const displayQty = item.revisedContractQuantity || originalQty;
      
      const originalTotalCost = item.totalCost || 0;
      const displayTotalCost = item.revisedContractAmount || originalTotalCost;
      const voAmount = displayTotalCost - originalTotalCost;
      const additiveAmount = voAmount > 0 ? voAmount : 0;
      const deductiveAmount = voAmount < 0 ? Math.abs(voAmount) : 0;
      
      const displayUnitCost = displayQty > 0 ? displayTotalCost / displayQty : 0;
      
      const isHeader = !item.quantity && !item.totalCost && !item.revisedContractAmount;
      if (!isHeader) {
        boqOriginalGrandTotal += originalTotalCost;
        boqDeductiveGrandTotal += deductiveAmount;
        boqAdditiveGrandTotal += additiveAmount;
        boqRevisedGrandTotal += displayTotalCost;
      }
      const isVariation = item.description.includes('(VO)') || voQty !== 0 || voAmount !== 0;
      
      const rowStyle = isVariation ? 'color: #3b82f6; font-weight: 500; background-color: rgba(59, 130, 246, 0.05);' : '';
      
      customHtml += `<tr style="${rowStyle}">
        <td style="${isHeader ? 'font-weight: bold; background-color: rgba(0,0,0,0.05);' : ''}">${escapeHtml(item.itemCode)}</td>
        <td style="${isHeader ? 'font-weight: bold; background-color: rgba(0,0,0,0.05);' : ''}">${escapeHtml(item.description)}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : ''}">${escapeHtml(item.unit)}</td>`;
      
      if (hasVariations) {
        customHtml += `
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : ''}">${originalQty > 0 || isVariation ? originalQty.toLocaleString() : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : 'color: #ef4444;'}">${deductiveQty > 0 ? '-' + deductiveQty.toLocaleString() : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : 'color: #10b981;'}">${additiveQty > 0 ? '+' + additiveQty.toLocaleString() : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05); font-weight: bold;' : 'font-weight: bold;'}">${displayQty > 0 ? displayQty.toLocaleString() : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : ''}">${displayUnitCost > 0 ? displayUnitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}</td>
        <td style="${isHeader ? 'font-weight: bold; background-color: rgba(0,0,0,0.05);' : ''}">${originalTotalCost > 0 || isVariation ? originalTotalCost.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : 'color: #ef4444;'}">${deductiveAmount > 0 ? '-₱ ' + deductiveAmount.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : 'color: #10b981;'}">${additiveAmount > 0 ? '+₱ ' + additiveAmount.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}</td>
        <td style="${isHeader ? 'font-weight: bold; background-color: rgba(0,0,0,0.05);' : 'font-weight: bold;'}">${displayTotalCost > 0 ? '₱ ' + displayTotalCost.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}</td>`;
      } else {
        customHtml += `
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : ''}">${originalQty > 0 ? originalQty.toLocaleString() : ''}</td>
        <td style="${isHeader ? 'background-color: rgba(0,0,0,0.05);' : ''}">${displayUnitCost > 0 ? displayUnitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}</td>
        <td style="${isHeader ? 'font-weight: bold; background-color: rgba(0,0,0,0.05);' : ''}">${originalTotalCost > 0 ? '₱ ' + originalTotalCost.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}</td>`;
      }
      
      customHtml += `</tr>`;
    }
    const fmtPhp = (v: number) => '₱ ' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (hasVariations) {
      customHtml += `</tbody><tfoot><tr style="background: #0f172a; color: #38bdf8; font-weight: bold;"><td colSpan="8" style="text-align: right;">Grand Total:</td><td>${fmtPhp(boqOriginalGrandTotal)}</td><td style="color: #fca5a5;">${boqDeductiveGrandTotal > 0 ? '-' + fmtPhp(boqDeductiveGrandTotal) : '₱ 0.00'}</td><td style="color: #6ee7b7;">${boqAdditiveGrandTotal > 0 ? '+' + fmtPhp(boqAdditiveGrandTotal) : '₱ 0.00'}</td><td>${fmtPhp(boqRevisedGrandTotal)}</td></tr></tfoot></table>`;
    } else {
      customHtml += `</tbody><tfoot><tr style="background: #0f172a; color: #38bdf8; font-weight: bold;"><td colSpan="5" style="text-align: right;">Grand Total:</td><td>${fmtPhp(boqOriginalGrandTotal)}</td></tr></tfoot></table>`;
    }
    htmlTable = customHtml;

    // Generate Consolidated HTML Table for Schedule Verification
    const groups = new Map<
      string,
      { itemCode: string; description: string; unit: string; quantity: number; totalCost: number; unitCost: number }
    >();
    for (const item of project.awardedBoqItems) {
      let oldItemCode = item.itemCode || 'N/A';
      if (oldItemCode === 'N/A' || oldItemCode.trim() === '') {
        oldItemCode = item.description.trim();
      }
      const normalizedDesc = item.description.trim().toLowerCase();
      const normalizedUnit = (item.unit || '').trim().toLowerCase();
      const key = `${oldItemCode.toLowerCase()}||${normalizedDesc}||${normalizedUnit}`;
      
      if (!groups.has(key)) {
        groups.set(key, {
          itemCode: oldItemCode,
          description: item.description,
          unit: item.unit || 'lot',
          quantity: 0,
          totalCost: 0,
          unitCost: item.combinedUnitCost || item.revisedContractUnitPrice || 0
        });
      }
      const group = groups.get(key);
      if (group) {
        group.quantity += (item.revisedContractQuantity || item.quantity || 0);
        group.totalCost += (item.revisedContractAmount || item.totalCost || 0);
      }
    }

    let consHtml = '<table><thead><tr style="background: #0f172a; color: #38bdf8; font-weight: bold;"><th>Item No.</th><th>Description</th><th>Unit</th><th>Consolidated Quantity</th><th>Unit Cost</th><th>Total Cost</th></tr></thead><tbody>';
    let grandTotal = 0;
    for (const group of groups.values()) {
      grandTotal += group.totalCost;
      const displayGroupUnitCost = group.quantity > 0 ? group.totalCost / group.quantity : 0;
      consHtml += `<tr>
        <td>${escapeHtml(group.itemCode)}</td>
        <td>${escapeHtml(group.description)}</td>
        <td>${escapeHtml(group.unit)}</td>
        <td>${group.quantity?.toLocaleString() || ''}</td>
        <td>${displayGroupUnitCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td>${group.totalCost?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || ''}</td>
      </tr>`;
    }
    consHtml += `</tbody><tfoot><tr style="background: #0f172a; color: #38bdf8; font-weight: bold;"><td colSpan="5" style="text-align: right;">Grand Total:</td><td>₱ ${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr></tfoot></table>`;
    consolidatedHtmlTable = consHtml;
  }

  const effectiveProjectManager =
    project.manager ||
    (project.userAssignments || []).find(
      (a: any) =>
        String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE' &&
        String(a.projectRole || '').toUpperCase() === 'PROJECT_MANAGER'
    )?.user ||
    null;

  const cleanDescription = (project.description?.replace(/BOQ File Uploaded: .*/, '') || '').trim();
  const activeAssignmentCount = (project.userAssignments || []).filter(
    (a: any) => String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE'
  ).length;
  const hasMmlReady = setupReadinessCounts.mmlCount > 0 || project.consolidatedBOQLocked;
  const setupSteps: SetupStepItem[] = [
    {
      id: 'profile',
      stepNumber: 1,
      label: 'Profile & Contract Docs',
      detail: projectSourceDocs.length > 0 ? `${projectSourceDocs.length} vaulted file(s)` : 'Upload NOA/NTP/Contract',
      status: projectSourceDocs.length > 0 && (project.contractAmount || 0) > 0 ? 'COMPLETED' : 'IN_PROGRESS',
      href: `/projects/${project.id}/documents`,
    },
    {
      id: 'awarded-boq',
      stepNumber: 2,
      label: 'Awarded BOQ',
      detail: hasBOQ ? `${project.awardedBoqItems.length} BOQ line(s)${project.boqLocked ? ' · Locked' : ''}` : 'Upload & validate BOQ',
      status: hasBOQ ? 'COMPLETED' : 'PENDING',
      href: `/projects/${project.id}?tab=awarded-boq`,
    },
    {
      id: 'direct-cost',
      stepNumber: 3,
      label: 'Contractor Direct Cost',
      detail: project.procurementBenchmarkItems.length > 0 ? `${project.procurementBenchmarkItems.length} material line(s)` : 'Upload direct cost estimate',
      status: project.procurementBenchmarkItems.length > 0 ? 'COMPLETED' : hasBOQ ? 'IN_PROGRESS' : 'PENDING',
      href: `/projects/${project.id}?tab=benchmark`,
    },
    {
      id: 'benchmark-lock',
      stepNumber: 4,
      label: 'Locked Benchmark',
      detail: project.procurementBenchmarkLocked ? 'Approved & locked' : 'Validate & approve benchmark',
      status: project.procurementBenchmarkLocked ? 'COMPLETED' : project.procurementBenchmarkItems.length > 0 ? 'IN_PROGRESS' : 'PENDING',
      href: `/projects/${project.id}?tab=benchmark`,
    },
    {
      id: 'mml',
      stepNumber: 5,
      label: 'Master Materials List',
      detail: hasMmlReady ? `${setupReadinessCounts.mmlCount || 'Locked'} physical material(s)` : 'Auto-generated on lock',
      status: hasMmlReady ? 'COMPLETED' : project.procurementBenchmarkLocked ? 'IN_PROGRESS' : 'PENDING',
      href: `/projects/${project.id}?tab=consolidation`,
    },
    {
      id: 'schedule',
      stepNumber: 6,
      label: 'Project Schedule',
      detail: setupReadinessCounts.schedCount > 0 ? 'Baseline active (BL-001)' : 'Initialize schedule baseline',
      status: setupReadinessCounts.schedCount > 0 ? 'COMPLETED' : 'PENDING',
      href: `/projects/${project.id}/scheduling`,
    },
    {
      id: 'team',
      stepNumber: 7,
      label: 'Project Personnel',
      detail: activeAssignmentCount > 0 ? `${activeAssignmentCount} active member(s)` : 'Assign authorized team',
      status: activeAssignmentCount > 0 ? 'COMPLETED' : 'PENDING',
      href: `/projects/${project.id}?tab=team-access`,
    },
  ];

  const isGlobalSuperAdmin = ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(actor.role.toUpperCase());
  const canEditProject =
    isGlobalSuperAdmin ||
    ['PROJECT_DIRECTOR', 'PROJECT_MANAGER'].includes(actor.role.toUpperCase());
  const canAssignManager = isGlobalSuperAdmin || actor.role.toUpperCase() === 'PROJECT_DIRECTOR';
  const [companyListRes, eligibleMgrs] = await Promise.all([
    canEditProject
      ? listAuthorizedCompanies(actor).catch(() => ({ companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false }))
      : Promise.resolve({ companies: [], isGlobalAdmin: false, usedDiscoveryRpc: false }),
    canAssignManager ? listEligibleProjectManagers(prisma).catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <div className="erp-page" data-testid="project-workspace-page">
      {/* Compact Single-Row Project Workspace Header (removes duplicate Back button & 4 loud header pills) */}
      <header
        data-testid="project-workspace-compact-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '12px',
          paddingBottom: '12px',
          borderBottom: '1px solid var(--glass-border)',
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 360px' }}>
          <nav aria-label="Breadcrumb" className="erp-breadcrumbs" style={{ marginBottom: '4px' }}>
            <Link href="/" className="erp-breadcrumb-link">Dashboard</Link>
            <span className="erp-breadcrumb-sep">/</span>
            <Link href="/projects" className="erp-breadcrumb-link">Projects</Link>
            <span className="erp-breadcrumb-sep">/</span>
            <span className="erp-breadcrumb-current">{project.contractNumber || project.name}</span>
          </nav>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1 className="erp-page-title" style={{ margin: 0 }}>{project.name}</h1>
            <ProjectStatusOverride projectId={project.id} currentStatus={project.status} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', marginTop: '5px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            {(project as any).company?.legalName && (
              <span data-testid="project-workspace-company">
                <strong>Contractor:</strong> {(project as any).company.legalName} ({(project as any).company.code})
              </span>
            )}
            <span><strong>PM:</strong> {effectiveProjectManager?.name || 'Unassigned'}</span>
            {project.location && <span><strong>Site:</strong> {project.location}</span>}
            {project.startDate && (
              <span>
                <strong>Timeline:</strong> {formatHumanDateUtc(project.startDate)} – {formatHumanDateUtc(project.revisedCompletionDate || project.originalCompletionDate)}
              </span>
            )}
          </div>
          {cleanDescription && (
            <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#94a3b8' }}>{cleanDescription}</p>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {approvedAdditive !== 0 || approvedDeductive !== 0 ? 'Revised Contract' : 'Awarded Contract'}
            </div>
            <div style={{ fontSize: '1.15rem', color: 'var(--accent-color)', fontWeight: 800, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              {revisedContractAmount > 0
                ? '₱ ' + revisedContractAmount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : 'Contract pending'}
            </div>
          </div>

          <ProjectWorkspaceActionsMenu
            project={{
              id: project.id,
              name: project.name,
              client: project.client ?? null,
              location: project.location ?? null,
              contractNumber: project.contractNumber ?? null,
              projectCategory: project.projectCategory ?? null,
              description: cleanDescription || null,
              managerId: project.managerId ?? effectiveProjectManager?.id ?? null,
              companyId: (project as any).companyId ?? null,
            }}
            docCount={projectSourceDocs.length}
            companies={companyListRes.companies.map((c) => ({
              id: c.id,
              code: c.code,
              legalName: c.legalName,
              status: c.status,
            }))}
            managers={eligibleMgrs.map((m) => ({ id: m.id, name: m.name, role: m.role }))}
            canEditProject={canEditProject}
            canAssignManager={canAssignManager}
            isGlobalSuperAdmin={isGlobalSuperAdmin}
          />
        </div>
      </header>

      {/* 5 CONSOLIDATED FUNCTIONAL GROUPS (preserves 100% of legacy ?tab= deep links) */}
      {(() => {
        const activeTabId = tab === 'overview' ? 'summary' : tab;
        const activeGroup =
          PROJECT_GROUPS.find((g) => g.tabs.some((t) => t.id === activeTabId)) || PROJECT_GROUPS[0];
        return (
          <div style={{ marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <nav aria-label="Project Workspace Groups" className="erp-tabs" data-testid="project-group-tabs">
              {PROJECT_GROUPS.map((g) => {
                const isActive = g.id === activeGroup.id;
                return (
                  <Link
                    key={g.id}
                    href={`/projects/${project.id}?tab=${g.defaultTab}`}
                    className={`erp-tab ${isActive ? 'active' : ''}`}
                    data-testid={`project-group-${g.id}`}
                  >
                    {g.label}
                  </Link>
                );
              })}
            </nav>
            {(activeGroup.tabs.length > 1 || activeGroup.id === 'execution' || activeGroup.id === 'finance' || activeGroup.id === 'records-admin') && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }} data-testid="project-subtabs">
                {activeGroup.tabs.map((t) => {
                  const isActiveSub = t.id === activeTabId;
                  return (
                    <Link
                      key={t.id}
                      href={`/projects/${project.id}?tab=${t.id}`}
                      style={{
                        padding: '5px 12px',
                        textDecoration: 'none',
                        fontSize: '0.8rem',
                        borderRadius: '999px',
                        backgroundColor: isActiveSub ? 'rgba(0, 240, 255, 0.16)' : 'rgba(255,255,255,0.04)',
                        color: isActiveSub ? '#67e8f9' : 'var(--text-secondary)',
                        fontWeight: isActiveSub ? 700 : 500,
                        border: isActiveSub ? '1px solid rgba(0, 240, 255, 0.45)' : '1px solid var(--glass-border)',
                      }}
                    >
                      {t.label}
                    </Link>
                  );
                })}
                {activeGroup.id === 'execution' && (
                  <Link
                    href={`/projects/${project.id}/scheduling`}
                    style={{
                      padding: '5px 12px',
                      textDecoration: 'none',
                      fontSize: '0.8rem',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(16, 185, 129, 0.12)',
                      color: '#6ee7b7',
                      fontWeight: 600,
                      border: '1px solid rgba(16, 185, 129, 0.35)',
                    }}
                  >
                    WBS / Gantt / PERT-CPM Scheduling →
                  </Link>
                )}
                {activeGroup.id === 'finance' && (
                  <Link
                    href={`/collections?projectId=${encodeURIComponent(project.id)}`}
                    style={{
                      padding: '5px 12px',
                      textDecoration: 'none',
                      fontSize: '0.8rem',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(16, 185, 129, 0.12)',
                      color: '#6ee7b7',
                      fontWeight: 600,
                      border: '1px solid rgba(16, 185, 129, 0.35)',
                    }}
                  >
                    Collections Register →
                  </Link>
                )}
                {activeGroup.id === 'records-admin' && ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PROJECT_DIRECTOR'].includes(actor.role.toUpperCase()) && (
                  <Link
                    href={`/users`}
                    style={{
                      padding: '5px 12px',
                      textDecoration: 'none',
                      fontSize: '0.8rem',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(139, 92, 246, 0.12)',
                      color: '#c4b5fd',
                      fontWeight: 600,
                      border: '1px solid rgba(139, 92, 246, 0.35)',
                    }}
                  >
                    {actor.role.toUpperCase() === 'PROJECT_DIRECTOR' ? 'Project Team Directory →' : 'User & Access Center →'}
                  </Link>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Guided Project Setup Readiness Strip (auto-recognizes completed steps on TRN-A & TRN-B!) */}
      {(tab === 'summary' || tab === 'awarded-boq' || tab === 'benchmark') && (
        <div style={{ marginBottom: '14px' }}>
          <ErpSetupStepper steps={setupSteps} defaultCollapsedWhenComplete={true} />
        </div>
      )}

      {sourceReview && <aside style={{padding:16,marginBottom:16,border:'1px solid #64748b',borderRadius:10}}>
        <strong>{project.contractAmount && project.startDate ? 'Recorded project baseline' : 'Source review · Awaiting confirmation'}</strong>
        <p style={{whiteSpace:'pre-line',lineHeight:1.6}}>{sourceReview}</p>
        <Link href={'/projects/'+id+'/documents'}>Check original notices</Link>
      </aside>}
      {tab === 'summary' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <ContractReconciliationBanner projectClient={project.client} projectContractor={project.contractor}
            recordedAmount={project.contractAmount} start={project.startDate?.toISOString().slice(0,10)}
            finish={project.originalCompletionDate?.toISOString().slice(0,10)} duration={project.originalContractDuration}
            reconciliation={contractReconciliation}
            needsConfirmationDocs={needsConfirmationDocs}
          />
          <AwardedBoqReconciliationPanel
            projectId={project.id}
            sourceDocument={
              latestBoqDoc
                ? {
                    id: latestBoqDoc.id,
                    fileName: latestBoqDoc.fileName,
                    byteSize: latestBoqDoc.byteSize,
                    sha256Hash: latestBoqDoc.sha256Hash,
                    createdAt: latestBoqDoc.createdAt.toISOString(),
                  }
                : null
            }
            verification={boqVerification}
            hasWorkspaceBoq={hasBOQ}
            isBoqLocked={project.boqLocked}
            canPopulateWorkspaceBoq={canPopulateWorkspaceBoq}
            isSimulatingRole={accessContext.isSimulating}
            compact
          />
          {await withUboqRlsContext(rlsCtx, () => ProjectSummaryTab({ projectId: project.id }))}
        </div>
      )}

      {tab === 'team-access' && (
        <ProjectTeamClient 
          projectId={project.id}
          teamMembers={project.userAssignments || []}
          projectManager={project.manager || null}
        />
      )}

      {tab === 'awarded-boq' && (() => {
        const workspaceSourceDocs: WorkspaceSourceDocumentItem[] = projectSourceDocs.map((d) => {
          const merged = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
          const verifObj =
            merged.awardedBoqVerification && typeof merged.awardedBoqVerification === 'object'
              ? (merged.awardedBoqVerification as {
                  counts?: { payItems?: number };
                  worksheetRoles?: unknown[];
                })
              : null;
          return {
            id: d.id,
            fileName: d.fileName,
            documentRole: d.documentRole,
            effectiveRole:
              typeof merged.effectiveDocumentRole === 'string' ? merged.effectiveDocumentRole : d.documentRole,
            mimeType: d.mimeType,
            byteSize: d.byteSize,
            sha256Hash: d.sha256Hash,
            createdAt: d.createdAt.toISOString(),
            processingStatus:
              typeof merged.processingStatus === 'string'
                ? merged.processingStatus
                : verifObj
                  ? 'EXTRACTED'
                  : 'STORED',
            worksheetCount: Array.isArray(verifObj?.worksheetRoles) ? verifObj.worksheetRoles.length : null,
            pricedItemCount:
              typeof verifObj?.counts?.payItems === 'number' ? verifObj.counts.payItems : null,
          };
        });

        const reconciliationSlot = (
          <>
            <ContractReconciliationBanner
              projectClient={project.client}
              projectContractor={project.contractor}
              recordedAmount={project.contractAmount}
              start={project.startDate?.toISOString().slice(0, 10)}
              finish={project.originalCompletionDate?.toISOString().slice(0, 10)}
              duration={project.originalContractDuration}
              reconciliation={contractReconciliation}
              needsConfirmationDocs={needsConfirmationDocs}
            />
            <AwardedBoqReconciliationPanel
              projectId={project.id}
              sourceDocument={
                latestBoqDoc
                  ? {
                      id: latestBoqDoc.id,
                      fileName: latestBoqDoc.fileName,
                      byteSize: latestBoqDoc.byteSize,
                      sha256Hash: latestBoqDoc.sha256Hash,
                      createdAt: latestBoqDoc.createdAt.toISOString(),
                    }
                  : null
              }
              verification={boqVerification}
              hasWorkspaceBoq={hasBOQ}
              isBoqLocked={project.boqLocked}
              canPopulateWorkspaceBoq={canPopulateWorkspaceBoq}
              canReprocess={canReprocessDocs && !accessContext.isSimulating}
              isSimulatingRole={accessContext.isSimulating}
            />
          </>
        );

        const draftBoqSlot =
          latestBoqDoc && boqVerification && boqVerification.classifiedRows.length > 0 ? (
            <ReadOnlyAwardedBoqTable
              sourceFileName={latestBoqDoc.fileName}
              sourceSha256Hash={latestBoqDoc.sha256Hash}
              verification={boqVerification}
            />
          ) : null;

        const approvedBoqSlot = (
          <AwardedBOQViewer
            projectId={project.id}
            htmlTable={htmlTable}
            consolidatedHtmlTable={consolidatedHtmlTable}
            originalFileUrl={originalFileUrl}
            projectName={project.name}
          />
        );

        return (
          <ContractValueBoqWorkspace
            projectId={project.id}
            projectName={project.name}
            contractAmount={project.contractAmount || null}
            revisedContractAmount={revisedContractAmount}
            hasApprovedVariations={Boolean(project.variationOrders && project.variationOrders.length > 0)}
            hasWorkspaceBoq={hasBOQ}
            workspaceBoqItemCount={project.awardedBoqItems.length}
            isBoqLocked={project.boqLocked}
            canReprocess={canReprocessDocs && !accessContext.isSimulating}
            latestBoqDocId={latestBoqDoc?.id ?? workspaceSourceDocs[0]?.id ?? null}
            latestBoqFileName={latestBoqDoc?.fileName ?? workspaceSourceDocs[0]?.fileName ?? null}
            sourceDocuments={workspaceSourceDocs}
            verification={boqVerification}
            reconciliationSlot={reconciliationSlot}
            draftBoqSlot={draftBoqSlot}
            approvedBoqSlot={approvedBoqSlot}
            boqActionsSlot={
              !isPurchasingOfficer ? (
                <BOQActions projectId={project.id} isLocked={project.boqLocked} hasBOQ={hasBOQ} />
              ) : null
            }
            originalFileUrl={originalFileUrl || undefined}
          />
        );
      })()}

      {tab === 'benchmark' && (
        <ProcurementBenchmarkTab
          canUnlock={!accessContext.isSimulating && ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(actor.role)}
          canApprove={!accessContext.isSimulating && canPopulateWorkspaceBoq}
          hasMasterMaterials={hasMmlReady}
          comparison={project.procurementBenchmarkItems.length && !accessContext.isSimulating ? await compareRegisteredBenchmark(project.id) : undefined}
          projectId={project.id}
          isLocked={project.procurementBenchmarkLocked}
          items={project.procurementBenchmarkItems || []}
          totalItems={(project.procurementBenchmarkItems || []).length}
          totalAmount={(project.procurementBenchmarkItems || []).reduce((acc: number, cur: { totalCost: number }) => acc + cur.totalCost, 0)}
          approvalHistory={(benchmarkAuditLogs || []).map((l) => ({
            id: l.id,
            actionType: l.actionType,
            userRole: l.userRole,
            remarks: l.remarks,
            createdAt: l.createdAt.toISOString(),
          }))}
          storedDocuments={(storedBenchmarkDocs || [])
            .filter((d) => /\.(xlsx|xls|csv)$/i.test(d.fileName))
            .map((d) => {
              const m = mergeDocumentMetadataWithOverlay(d.metadataJson, reprocessOverlays[d.id]);
              return {
                id: d.id,
                fileName: d.fileName,
                documentRole: d.documentRole,
                byteSize: d.byteSize,
                sha256Prefix: d.sha256Hash.slice(0, 12),
                createdAt: d.createdAt.toISOString(),
                processingStatus: typeof m.processingStatus === 'string' ? m.processingStatus : 'STORED',
              };
            })}
        />
      )}

      {tab === 'consolidation' && (
        await withUboqRlsContext(rlsCtx, () =>
          BOQConsolidationTab({ projectId: project.id, isBenchmarkLocked: project.procurementBenchmarkLocked })
        )
      )}

      {tab === 'variation-orders' && (
        <>
          {await withUboqRlsContext(rlsCtx, () => ProjectVariationOrdersTab({ projectId: project.id }))}
          <LinkedTransactionDocuments
            projectId={project.id}
            title="Linked Variation Order Source Documents"
            matchTerms={['VO-', 'VARIATION']}
            moduleKeywords={['VARIATION']}
          />
        </>
      )}

      {tab === 'profitability' && (
        <ProfitabilityTab key={project.id} projectId={project.id} />
      )}

      {tab === 'knowledge' && (
        <ModuleKnowledgeTab moduleId={project.id} moduleType="projectId" />
      )}
      
      {tab === 'actual-cost' && (
        <ProjectCostLedgerTab projectId={project.id} />
      )}

      {tab === 'expense-ledger' && (
        await withUboqRlsContext(rlsCtx, () => ProjectExpenseLedgerTab({ projectId: project.id }))
      )}

      {tab === 'payroll-cost' && (
        await withUboqRlsContext(rlsCtx, () => ProjectPayrollCostTab({ projectId: project.id }))
      )}

      {tab === 'materials-control' && (
        await withUboqRlsContext(rlsCtx, () => ProjectMaterialsControlTab({ projectId: project.id }))
      )}

      {tab === 'subcontracting' && (
        <>
          {await withUboqRlsContext(rlsCtx, () => ProjectSubcontractingTab({ projectId: project.id }))}
          <LinkedTransactionDocuments
            projectId={project.id}
            title="Linked Subcontract Agreements & Measurement Certificates"
            matchTerms={['SUBCONTRACT', 'MEASUREMENT_CERTIFICATE', 'CERTIFIED_PROGRESS', 'MEASURED_UNITRATE']}
            moduleKeywords={['SUBCONTRACT']}
          />
        </>
      )}

      {tab === 'job-orders' && (
        await withUboqRlsContext(rlsCtx, () => ProjectJobOrdersTab({ projectId: project.id }))
      )}

      {tab === 'accomplishment' && (
        <>
          {await withUboqRlsContext(rlsCtx, () => ProjectAccomplishmentTab({ projectId: project.id }))}
          <LinkedTransactionDocuments
            projectId={project.id}
            title="Linked Accomplishment Measurements, Inspections & Progress Photos"
            matchTerms={['ACCOMPLISHMENT', 'INSPECTION', 'PROGRESS_PHOTO', 'PHYSICAL_PROGRESS']}
            moduleKeywords={['ACCOMPLISH']}
            documentRoles={['PROGRESS_EVIDENCE']}
          />
        </>
      )}

      {tab === 'billing' && (
        <>
          {await withUboqRlsContext(rlsCtx, () => ProjectBillingTab({ projectId: project.id }))}
          <LinkedTransactionDocuments
            projectId={project.id}
            title="Linked Progress Billing, Advance & Retention Closeout Documents"
            matchTerms={['PROGRESS_AND_FINAL_CLAIMS', 'ADVANCE_AGREEMENT', 'RETENTION_RELEASE', 'CLOSEOUT', 'TURNOVER']}
            moduleKeywords={['BILLING', 'COLLECTION', 'CLOSEOUT']}
            documentRoles={['FINANCIAL_EVIDENCE']}
          />
        </>
      )}

      {tab === 'reports' && (
        await withUboqRlsContext(rlsCtx, () => ProjectReportsTab({ projectId: project.id, actorId: actor.userId }))
      )}

      {tab === 'audit-trail' && (
        await withUboqRlsContext(rlsCtx, () => ProjectAuditTrailTab({ projectId: project.id }))
      )}

      {tab === 'ai-assistant' && (
        <ProjectAIAssistantTab projectId={project.id} />
      )}

      {tab === 'documents' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '14px 16px', borderRadius: '10px', background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>Centralized Project Document Vault</h3>
              <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                Showing {projectSourceDocs.length} authorized encrypted vault record(s) linked to {project.name}.
                {supportingPowDocs.length > 0 && ` Includes ${supportingPowDocs.length} Program of Works summary file(s) distinct from Approved BOQ.`}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Link href={`/projects/${project.id}/documents`} className="erp-btn erp-btn-primary erp-btn-sm">
                Upload / Manage Intake
              </Link>
              <Link href="/documents" className="erp-btn erp-btn-secondary erp-btn-sm">
                Open All Documents Center
              </Link>
            </div>
          </div>
          <div className="erp-table-wrap">
            <div className="erp-table-scroll">
              <table className="erp-table">
                <thead>
                  <tr>
                    <th>Filename</th>
                    <th>Role / Category</th>
                    <th>Size</th>
                    <th>Uploaded</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Download</th>
                  </tr>
                </thead>
                <tbody>
                  {projectSourceDocs.length === 0 ? (
                    <tr><td colSpan={6} className="erp-table-empty">No vault documents uploaded for this project yet.</td></tr>
                  ) : projectSourceDocs.map((d) => {
                    const isPow = isPowSummaryDoc(d);
                    return (
                      <tr key={d.id}>
                        <td style={{ fontWeight: 600 }}>{d.fileName}</td>
                        <td>{isPow ? 'Program of Works (Summary)' : d.documentRole.replace(/_/g, ' ')}</td>
                        <td>{Math.max(1, Math.round(d.byteSize / 1024))} KB</td>
                        <td>{formatHumanDateUtc(d.createdAt)}</td>
                        <td><span className="erp-badge" style={{ background: 'rgba(16,185,129,0.14)', borderColor: 'rgba(16,185,129,0.35)', color: '#6ee7b7', fontSize: '0.7rem', padding: '2px 7px' }}>Vaulted</span></td>
                        <td style={{ textAlign: 'right' }}>
                          <a href={`/api/projects/${project.id}/documents/${d.id}/download`} className="erp-btn erp-btn-ghost erp-btn-xs">
                            Download
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {(tab === 'summary' || tab === 'awarded-boq') && supportingPowDocs.length > 0 && (
        <aside
          data-testid="pow-summary-separation-note"
          style={{
            marginTop: '12px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: 'rgba(56, 189, 248, 0.08)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            color: '#bae6fd',
            fontSize: '0.8rem',
          }}
        >
          <strong>Source Classification Note:</strong> Supporting Program of Works file(s){' '}
          <code>{supportingPowDocs.map((d) => d.fileName).join(', ')}</code> are classified as derived summary sheets and excluded from pay-item summation.
          {latestBoqDoc && (
            <> Active approved BOQ reconciliation uses <code>{latestBoqDoc.fileName}</code> ({boqVerification?.counts.payItems ?? 0} priced pay items).</>
          )}
        </aside>
      )}

      {(!tab || tab === 'overview' || tab === 'summary') && (
        <LinkedTransactionDocuments
          projectId={project.id}
          title="Linked Contract, NOA/NTP, BOQ & Closeout Source Documents"
          matchTerms={['NOA', 'NTP', 'CONTRACT', 'SPECIFICATION', 'CLOSEOUT', 'TURNOVER', 'BOQ', 'ADE', 'DUPA']}
          moduleKeywords={['PROJECT', 'UBOQ', 'CLOSEOUT']}
          documentRoles={['CONTRACT', 'CONTRACT_BOQ', 'AGENCY_ESTIMATE', 'DUPA', 'TECHNICAL_SPEC']}
        />
      )}

    </div>
  );
}
