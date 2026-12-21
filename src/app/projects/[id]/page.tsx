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

const PROJECT_TABS = [
  { id: 'summary', label: 'Project Summary', group: 'Overview' },
  { id: 'team-access', label: 'Team Access', group: 'Overview' },
  { id: 'awarded-boq', label: 'Contract Value & BOQ', group: 'Planning' },
  { id: 'benchmark', label: 'Procurement Benchmark', group: 'Planning' },
  { id: 'consolidation', label: 'Master Materials List', group: 'Planning' },
  { id: 'profitability', label: 'Profitability Center (Cash Flow & Variance)', group: 'Financials' },
  { id: 'actual-cost', label: 'Actual Cost Ledger', group: 'Financials' },
  { id: 'expense-ledger', label: 'Expense Ledger', group: 'Financials' },
  { id: 'payroll-cost', label: 'Payroll Cost', group: 'Financials' },
  { id: 'materials-control', label: 'Materials Control', group: 'Execution' },
  { id: 'subcontracting', label: 'Subcontracting Control', group: 'Execution' },
  { id: 'job-orders', label: 'Job Order Control', group: 'Execution' },
  { id: 'accomplishment', label: 'Accomplishment & Earned Value', group: 'Billing' },
  { id: 'billing', label: 'Billing & Collection', group: 'Billing' },
  { id: 'variation-orders', label: 'Variation Orders', group: 'Management' },
  { id: 'reports', label: 'Reports', group: 'Management' },
  { id: 'audit-trail', label: 'Audit Trail', group: 'Management' },
  { id: 'ai-assistant', label: 'AI Assistant', group: 'Management' },
  { id: 'knowledge', label: 'Knowledge Base', group: 'Management' },
];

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

  const [project, currentUser, canPopulateWorkspaceBoq, canReprocessDocs, projectSourceDocs, reprocessOverlays] = await withUboqRlsContext(rlsCtx, async () => {
    const [proj, user, canPop, canReproc, allDocs] = await Promise.all([
      prisma.project.findUnique({
        where: { id },
        include: {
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
    ]);
    const overlays: Record<string, Record<string, unknown>> = await loadProjectDocumentProcessingOverlays(
      prisma,
      id,
      allDocs.map((d) => d.id)
    ).catch(() => ({} as Record<string, Record<string, unknown>>));
    return [proj, user, canPop, canReproc, allDocs, overlays] as const;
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

  const latestBoqDoc =
    project.uboqSourceDocuments?.find((d) => {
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
    
    let customHtml = '<table><thead><tr style="background: #e0e0e0; font-weight: bold;"><th>Item No.</th><th>Description</th><th>Unit</th>';
    if (hasVariations) {
      customHtml += '<th>Original Qty</th><th>Deductive Qty</th><th>Additive Qty</th><th>Revised Qty</th><th>Unit Cost</th><th>Original Total Cost</th><th>Deductive Amount</th><th>Additive Amount</th><th>Revised Total Cost</th>';
    } else {
      customHtml += '<th>Qty</th><th>Unit Cost</th><th>Total Cost</th>';
    }
    customHtml += '</tr></thead><tbody>';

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
    customHtml += '</tbody></table>';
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

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <div style={{ display: 'flex', gap: '14px', alignItems: 'center', marginBottom: '10px' }}>
            <Link href="/projects" style={{ color: 'var(--accent-color)', textDecoration: 'none', display: 'inline-block' }}>&larr; Back to Projects</Link>
            <Link
              href={`/projects/${project.id}/documents`}
              style={{
                padding: '6px 14px',
                borderRadius: '14px',
                background: 'rgba(34, 211, 238, 0.15)',
                border: '1px solid rgba(34, 211, 238, 0.45)',
                color: 'var(--accent-color)',
                textDecoration: 'none',
                fontSize: '0.85rem',
                fontWeight: 'bold',
              }}
            >
              Documents &amp; Intake
            </Link>
            <Link
              href={`/projects/${project.id}/uboq`}
              style={{
                padding: '6px 14px',
                borderRadius: '14px',
                background: 'rgba(56, 189, 248, 0.14)',
                border: '1px solid rgba(56, 189, 248, 0.4)',
                color: 'var(--accent-color)',
                textDecoration: 'none',
                fontSize: '0.82rem',
                fontWeight: 'bold',
              }}
            >
              BOQ Verification Details
            </Link>
            <Link
              href={`/projects/${project.id}/uboq/templates`}
              style={{
                padding: '6px 14px',
                borderRadius: '14px',
                background: 'rgba(139, 92, 246, 0.14)',
                border: '1px solid rgba(167, 139, 250, 0.4)',
                color: '#ddd6fe',
                textDecoration: 'none',
                fontSize: '0.82rem',
                fontWeight: 'bold',
              }}
            >
              BOQ Templates (T0–T12)
            </Link>
            <Link
              href={`/projects/${project.id}/scheduling`}
              style={{
                padding: '6px 14px',
                borderRadius: '14px',
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
                color: '#6ee7b7',
                textDecoration: 'none',
                fontSize: '0.82rem',
                fontWeight: 'bold',
              }}
            >
              Scheduling &rarr;
            </Link>
          </div>
          <h1>{project.name}</h1>
          <p style={{ whiteSpace: 'pre-wrap' }}>{project.description?.replace(/BOQ File Uploaded: .*/, '') || contractReconciliation?.consensus.projectName || 'No description provided.'}</p>
          
        </div>
        <div style={{ textAlign: 'right', minWidth: 'max-content', marginLeft: '20px' }}>
          <div style={{ fontSize: '1.15rem', color: 'var(--accent-color)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
            {project.contractAmount ? '₱ ' + project.contractAmount.toLocaleString('en-PH', {minimumFractionDigits:2, maximumFractionDigits:2}) : 'Contract pending'}
          </div>
          <ProjectStatusOverride projectId={project.id} currentStatus={project.status} />
          <div style={{ color: 'var(--text-secondary)' }}>Project Manager: {project.manager?.name || 'Unassigned'}</div>
          <div style={{ color: 'var(--text-secondary)' }}>Location: {project.location || 'N/A'}</div>
          {project.startDate && <div style={{ color: 'var(--text-secondary)' }}>Date Started: {formatHumanDateUtc(project.startDate)}</div>}
          {project.originalCompletionDate && <div style={{ color: 'var(--text-secondary)' }}>Original Completion: {formatHumanDateUtc(project.originalCompletionDate)}</div>}
          {project.revisedCompletionDate && formatHumanDateUtc(project.revisedCompletionDate) !== formatHumanDateUtc(project.originalCompletionDate) && (
            <div style={{ color: '#fbbf24' }}>Revised Completion: {formatHumanDateUtc(project.revisedCompletionDate)}</div>
          )}
        </div>
      </header>

      {/* TABS NAVIGATION OVERHAUL */}
      <div style={{ marginBottom: '30px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingBottom: '15px', borderBottom: '1px solid var(--glass-border)' }}>
          {PROJECT_TABS.map((t) => (
            <Link 
              key={t.id} 
              href={`/projects/${project.id}?tab=${t.id}`} 
              style={{ 
                padding: '8px 14px', 
                textDecoration: 'none', 
                fontSize: '0.85rem',
                borderRadius: '20px',
                backgroundColor: tab === t.id ? 'var(--accent-color)' : 'rgba(255,255,255,0.05)',
                color: tab === t.id ? '#000' : 'var(--text-secondary)', 
                fontWeight: tab === t.id ? 'bold' : 'normal',
                border: tab === t.id ? 'none' : '1px solid var(--glass-border)',
                transition: 'all 0.2s'
              }}
            >
              {t.label}
            </Link>
          ))}
        </div>
      </div>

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
          canUnlock={!accessContext.isSimulating && ['SUPER_ADMIN','SYSTEM_ADMIN'].includes(actor.role)}
          comparison={project.procurementBenchmarkItems.length && !accessContext.isSimulating ? await compareRegisteredBenchmark(project.id) : undefined}
          projectId={project.id} 
          isLocked={project.procurementBenchmarkLocked}
          items={project.procurementBenchmarkItems || []}
          totalItems={(project.procurementBenchmarkItems || []).length}
          totalAmount={(project.procurementBenchmarkItems || []).reduce((acc: number, cur: { totalCost: number }) => acc + cur.totalCost, 0)}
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
        <ProfitabilityTab key={project.id} projectId={project.id} revenue={project.contractAmount ? revisedContractAmount : undefined}
          budget={project.procurementBenchmarkItems.length ? project.procurementBenchmarkItems.reduce((sum,r)=>sum+r.totalCost,0) : undefined} />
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
