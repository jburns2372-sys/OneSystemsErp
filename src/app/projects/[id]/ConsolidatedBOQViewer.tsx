'use client';

import { useState, useRef, useEffect, useTransition, useMemo } from 'react';
import LockConsolidatedBOQButton from './LockConsolidatedBOQButton';
import GenerateMRFModal from './GenerateMRFModal';
import AddManualMaterialModal from './AddManualMaterialModal';
import { ErpActionMenu } from '@/components/erp';
import { autoConsolidateBOQ, deleteMasterMaterialsList, downloadMasterMaterialsTemplate } from '@/app/actions/consolidation';
import type { MasterMaterialsSummary, MasterMaterialRow } from '@/lib/uboq/cost-integrity-engine';

interface ConsolidatedBOQViewerProps {
  projectId: string;
  projectName?: string;
  isLocked: boolean;
  consolidatedItems: any[];
  totalItems: number;
  totalAmount: number;
  users?: { id: string; name: string | null; role?: string | null }[];
  currentUserId?: string;
  canCreateMRF?: boolean;
  canLock?: boolean;
  isSuperAdmin?: boolean;
  decomposedSummary?: MasterMaterialsSummary;
}

const fmtPhp = (n: number) =>
  `₱ ${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtQty = (n: number) =>
  Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });

export default function ConsolidatedBOQViewer({
  projectId,
  projectName,
  isLocked,
  consolidatedItems,
  totalItems,
  totalAmount,
  users = [],
  currentUserId,
  canCreateMRF = true,
  canLock = true,
  isSuperAdmin = false,
  decomposedSummary,
}: ConsolidatedBOQViewerProps) {
  const mixedCount = consolidatedItems.filter((item) => item.parts?.length > 1).length;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isAddManualModalOpen, setIsAddManualModalOpen] = useState(false);
  const [showRevised, setShowRevised] = useState(true);
  const [costBasis, setCostBasis] = useState<'TARGET' | 'AGENCY'>('TARGET');
  const [viewMode, setViewMode] = useState<'MATERIALS' | 'PROCUREMENT' | 'STOCK'>('MATERIALS');
  const [showAdminUnlock, setShowAdminUnlock] = useState(false);
  const showDetailedCols = viewMode !== 'MATERIALS';
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'VO_IMPACTED' | 'IN_PROGRESS' | 'OVERCOMMITTED' | 'NOT_STARTED'>('ALL');
  const [sortBy, setSortBy] = useState<'CODE' | 'BUDGET_DESC' | 'VARIANCE_DESC'>('CODE');
  const [isDownloading, setIsDownloading] = useState(false);
  const [isRegenerating, startTransition] = useTransition();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const filteredDecomposedRows = useMemo(() => {
    if (!decomposedSummary) return [];
    const q = searchQuery.trim().toLowerCase();
    let list = decomposedSummary.rows.filter((r) => {
      if (statusFilter === 'VO_IMPACTED' && !r.hasVoImpact) return false;
      if (statusFilter === 'IN_PROGRESS' && r.procurementStatus !== 'IN_PROGRESS' && r.procurementStatus !== 'COMPLETED') return false;
      if (statusFilter === 'OVERCOMMITTED' && r.procurementStatus !== 'OVERCOMMITTED') return false;
      if (statusFilter === 'NOT_STARTED' && r.procurementStatus !== 'NOT_STARTED') return false;
      if (!q) return true;
      return (
        r.materialCode.toLowerCase().includes(q) ||
        r.materialName.toLowerCase().includes(q) ||
        r.specification.toLowerCase().includes(q) ||
        r.sourceWbsLabel.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'BUDGET_DESC') {
      list = [...list].sort((a, b) =>
        costBasis === 'TARGET'
          ? b.revisedBudgetTarget - a.revisedBudgetTarget
          : b.revisedBudgetAgency - a.revisedBudgetAgency
      );
    } else if (sortBy === 'VARIANCE_DESC') {
      list = [...list].sort((a, b) => Math.abs(b.unitCostVariance) - Math.abs(a.unitCostVariance));
    }
    return list;
  }, [decomposedSummary, searchQuery, statusFilter, sortBy, costBasis]);

  const handleDownloadDecomposedExcel = async () => {
    if (!decomposedSummary) return;
    try {
      setIsDownloading(true);
      const XLSX = await import('xlsx');
      const workbook = XLSX.utils.book_new();

      const header = [
        'Material Code',
        'Material Name',
        'Technical Specification',
        'Category',
        'Source WBS',
        'Unit',
        'Original Qty',
        '+ VO Additive Qty',
        '- VO Deductive Qty',
        'Revised Qty',
        'Agency Direct Unit Cost (PHP)',
        'Contractor Target Unit Cost (PHP)',
        'Unit Rate Variance (PHP)',
        'Original Budget - Agency (PHP)',
        'Revised Budget - Agency (PHP)',
        'Original Budget - Contractor Target (PHP)',
        '+ VO Additive Budget - Target (PHP)',
        '- VO Deductive Budget - Target (PHP)',
        'Revised Budget - Contractor Target (PHP)',
        'Open PO Committed Qty',
        'Delivered Qty',
        'Consumed Qty',
        'On-Hand Stock Qty',
        'Remaining To Buy Qty',
        'Committed Amount (PHP)',
        'Actual Purchased (PHP)',
        'Available Budget (PHP)',
        'Procurement Status',
      ];

      const dataRows = decomposedSummary.rows.map((r: MasterMaterialRow) => [
        r.materialCode,
        r.materialName,
        r.specification,
        r.category,
        r.sourceWbsLabel,
        r.unit,
        r.originalQty,
        r.voAdditiveQty,
        r.voDeductiveQty,
        r.revisedQty,
        r.agencyUnitCost,
        r.contractorTargetUnitCost,
        r.unitCostVariance,
        r.originalBudgetAgency,
        r.revisedBudgetAgency,
        r.originalBudgetTarget,
        r.voAdditiveBudgetTarget,
        r.voDeductiveBudgetTarget,
        r.revisedBudgetTarget,
        r.committedPoQty,
        r.deliveredQty,
        r.consumedIssuedQty,
        r.availableStockQty,
        r.remainingProcurementQty,
        r.committedAmount,
        r.actualPurchasedAmount,
        r.availableMaterialsBudget,
        r.procurementStatus,
      ]);

      dataRows.push([
        'TOTAL',
        `${decomposedSummary.materialCount} Physical Materials`,
        'Strictly Direct Material Purchase Cost (Excludes Labor, Equipment, Indirects & Output VAT)',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        decomposedSummary.originalMaterialsBudgetAgency,
        decomposedSummary.revisedMaterialsBudgetAgency,
        decomposedSummary.originalMaterialsBudgetTarget,
        decomposedSummary.voAdditiveMaterialsTarget,
        decomposedSummary.voDeductiveMaterialsTarget,
        decomposedSummary.revisedMaterialsBudgetTarget,
        '',
        '',
        '',
        '',
        '',
        decomposedSummary.totalCommittedAmount,
        decomposedSummary.totalActualPurchasedAmount,
        decomposedSummary.totalAvailableMaterialsBudget,
        decomposedSummary.completenessStatus,
      ]);

      const sheet = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
      sheet['!cols'] = [14, 28, 44, 22, 14, 10, 14, 14, 14, 14, 18, 18, 16, 20, 20, 22, 18, 18, 22, 14, 14, 14, 14, 16, 18, 18, 18, 18].map(
        (wch) => ({ wch })
      );
      XLSX.utils.book_append_sheet(workbook, sheet, 'Master_Materials_List');

      const reconSheet = XLSX.utils.aoa_to_sheet([
        ['Cost Layer Reconciliation Summary', 'Amount (PHP)', 'Basis / Notes'],
        ['Project', projectName || projectId, `Costing Completeness: ${decomposedSummary.completenessStatus}`],
        ['Original Awarded Contract (Client Selling Price)', decomposedSummary.originalContractGross, `Gross (${decomposedSummary.vatRatePct}% VAT-Incl)`],
        ['Approved Client VO Net (Selling Price)', decomposedSummary.voNetContractGross, 'Client-facing selling value delta'],
        ['Revised Awarded Contract (Client Selling Price)', decomposedSummary.revisedContractGross, `Gross (${decomposedSummary.vatRatePct}% VAT-Incl)`],
        ['Revised Contract Revenue (Ex-VAT)', decomposedSummary.revisedContractExVat, `Gross / ${(1 + decomposedSummary.vatRatePct / 100).toFixed(2)}`],
        ['Original Master Materials Budget (Agency ADE Basis)', decomposedSummary.originalMaterialsBudgetAgency, 'Decomposed direct physical materials only'],
        ['Revised Master Materials Budget (Agency ADE Basis)', decomposedSummary.revisedMaterialsBudgetAgency, 'Post-VO physical materials at Agency rates'],
        ['Original Master Materials Budget (Contractor Target)', decomposedSummary.originalMaterialsBudgetTarget, 'Procurement Benchmark baseline'],
        ['Revised Master Materials Budget (Contractor Target)', decomposedSummary.revisedMaterialsBudgetTarget, 'Post-VO Contractor Target materials budget'],
        ['Materials Rate Variance vs Agency', decomposedSummary.rateVarianceVsAgency, 'Positive = market rate above agency estimate'],
        ['Materials Share of Ex-VAT Contract (%)', decomposedSummary.materialsShareOfExVatContractPct, 'Excludes labor, equipment, indirects, margin & VAT'],
      ]);
      reconSheet['!cols'] = [{ wch: 48 }, { wch: 22 }, { wch: 52 }];
      XLSX.utils.book_append_sheet(workbook, reconSheet, 'Cost_Layer_Reconciliation');

      const safeCode = (projectName || projectId).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
      XLSX.writeFile(workbook, `Master_Materials_List_${safeCode}.xlsx`);
    } catch (err: any) {
      alert(err?.message || 'Failed to export Master Materials Excel workbook.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    if (decomposedSummary) {
      return handleDownloadDecomposedExcel();
    }
    try {
      setIsDownloading(true);
      if (mixedCount > 0) {
        const XLSX = await import('xlsx');
        const workbook = XLSX.utils.book_new();
        const rows = consolidatedItems.flatMap((item) =>
          (item.parts?.length
            ? item.parts
            : [
                {
                  heading: item.category,
                  spec: item.description,
                  quantity: item.quantity,
                  unit: item.unit,
                  amount: item.totalCost,
                },
              ]
          ).map((part: any) => [
            item.itemCode,
            part.heading,
            part.spec,
            part.quantity,
            part.unit,
            part.amount,
            item.parts?.length > 1 ? 'Mixed group · review before use' : 'Review',
          ])
        );
        const sheet = XLSX.utils.aoa_to_sheet([
          ['Stored code', 'Material heading', 'Specification', 'Stored quantity', 'Unit', 'Stored amount (PHP)', 'Review only'],
          ...rows,
        ]);
        sheet['!cols'] = [14, 42, 60, 18, 12, 24, 36].map((wch) => ({ wch }));
        XLSX.utils.book_append_sheet(workbook, sheet, 'Stored source review');
        XLSX.writeFile(workbook, 'Master_Materials_Review.xlsx');
        return;
      }
      const base64Data = await downloadMasterMaterialsTemplate(projectId);
      const binaryString = window.atob(base64Data);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Master_Materials_${projectId}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.message || 'Failed to download template. It may not exist.');
    } finally {
      setIsDownloading(false);
    }
  };

  function toggleFullscreen() {
    if (!document.fullscreenElement && containerRef.current) {
      containerRef.current.requestFullscreen().catch((err) => {
        console.error(`Error attempting to enable fullscreen: ${err.message}`);
      });
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }

  function toggleSelection(id: string) {
    const newSet = new Set(selectedItemIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedItemIds(newSet);
  }

  function handleSelectAll() {
    const sourceList = decomposedSummary ? filteredDecomposedRows.map((r) => r.canonicalResourceId) : consolidatedItems.map((i) => i.id);
    if (selectedItemIds.size === sourceList.length && sourceList.length > 0) {
      setSelectedItemIds(new Set());
    } else {
      setSelectedItemIds(new Set(sourceList));
    }
  }

  const selectedItemsList = decomposedSummary
    ? consolidatedItems.filter((item) => selectedItemIds.has(item.rowKey || item.id))
    : consolidatedItems.filter((item) => selectedItemIds.has(item.id));

  const handleRegenerate = () => {
    if (confirm('Are you sure you want to REGENERATE the Master Materials List? This will discard the current list and re-analyze the Procurement Benchmark from scratch.')) {
      startTransition(async () => {
        try {
          await autoConsolidateBOQ(projectId, true);
          setSelectedItemIds(new Set());
        } catch (err: any) {
          alert(err.message || 'Error regenerating Master Materials List');
        }
      });
    }
  };

  const handleDelete = () => {
    if (confirm('🚨 SUPER ADMIN ACTION: Are you sure you want to completely DELETE the Master Materials List? This action cannot be undone.')) {
      startTransition(async () => {
        try {
          await deleteMasterMaterialsList(projectId);
        } catch (err: any) {
          alert(err.message || 'Error deleting Master Materials List');
        }
      });
    }
  };

  // ============================================================================
  // RENDER 1: AUTHORITATIVE DECOMPOSED PHYSICAL MASTER MATERIALS LIST (UBOQ)
  // ============================================================================
  if (decomposedSummary) {
    const isTarget = costBasis === 'TARGET';
    const origBudget = isTarget ? decomposedSummary.originalMaterialsBudgetTarget : decomposedSummary.originalMaterialsBudgetAgency;
    const addBudget = isTarget ? decomposedSummary.voAdditiveMaterialsTarget : decomposedSummary.voAdditiveMaterialsAgency;
    const dedBudget = isTarget ? decomposedSummary.voDeductiveMaterialsTarget : decomposedSummary.voDeductiveMaterialsAgency;
    const revBudget = isTarget ? decomposedSummary.revisedMaterialsBudgetTarget : decomposedSummary.revisedMaterialsBudgetAgency;
    const hasVo = decomposedSummary.hasAnyVoImpact;

    const completenessTone =
      decomposedSummary.completenessStatus === 'COMPLETE'
        ? { bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.4)', color: '#34d399', label: 'COMPLETE — Decomposed Physical Materials' }
        : decomposedSummary.completenessStatus === 'PARTIAL_DECOMPOSITION'
          ? { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.45)', color: '#fbbf24', label: 'PARTIAL DECOMPOSITION — Review Required' }
          : { bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(239, 68, 68, 0.45)', color: '#f87171', label: 'INCOMPLETE COSTING — Selling Price Excluded' };

    return (
      <div ref={containerRef} data-testid="decomposed-master-materials-viewer" className={isFullscreen ? 'fullscreen-wrapper' : 'normal-wrapper'}>
        {/* Header Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h2 style={{ color: isFullscreen ? '#fff' : 'var(--text-primary)', margin: 0 }}>
                {showRevised && hasVo ? 'Revised Master Materials List' : 'Master Materials List'}
              </h2>
              <span
                data-testid="mml-completeness-badge"
                style={{
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  backgroundColor: completenessTone.bg,
                  border: `1px solid ${completenessTone.border}`,
                  color: completenessTone.color,
                }}
              >
                {completenessTone.label}
              </span>
            </div>
            <p style={{ margin: '6px 0 0 0', color: isFullscreen ? '#cbd5e1' : 'var(--text-secondary)', fontSize: '0.9rem' }}>
              {`${decomposedSummary.materialCount} decomposed physical materials · Direct material purchase costs only (excludes client markup, labor, equipment, indirects & output VAT)`}
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {isLocked && selectedItemIds.size > 0 && canCreateMRF && (
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="erp-btn erp-btn-primary erp-btn-sm"
                data-testid="mml-generate-mrf-btn"
              >
                Generate MRF ({selectedItemIds.size})
              </button>
            )}

            {hasVo && (
              <button
                type="button"
                onClick={() => setShowRevised(!showRevised)}
                className="erp-btn erp-btn-secondary erp-btn-sm"
                style={{
                  borderColor: showRevised ? 'rgba(16, 185, 129, 0.45)' : undefined,
                  color: showRevised ? '#6ee7b7' : undefined,
                }}
              >
                {showRevised ? 'Revised (Post-VO)' : 'Original (Pre-VO)'}
              </button>
            )}

            {!isLocked && canLock && <LockConsolidatedBOQButton projectId={projectId} isLocked={isLocked} />}

            <ErpActionMenu
              label="Export & View"
              variant="secondary"
              size="sm"
              testId="mml-export-menu"
              items={[
                {
                  id: 'export-xlsx',
                  label: isDownloading ? 'Exporting Excel…' : 'Export Excel (.xlsx)',
                  disabled: isDownloading,
                  onClick: handleDownloadDecomposedExcel,
                },
                {
                  id: 'print-pdf',
                  label: 'Print / Save PDF',
                  onClick: () => window.print(),
                },
                {
                  id: 'toggle-fullscreen',
                  label: isFullscreen ? 'Exit Full Screen' : 'Maximize Table',
                  onClick: toggleFullscreen,
                },
                {
                  id: 'toggle-basis',
                  label: isTarget ? 'Compare Agency Direct Estimate (Ref)' : 'Return to Contractor Benchmark Basis',
                  dividerBefore: true,
                  onClick: () => setCostBasis(isTarget ? 'AGENCY' : 'TARGET'),
                },
                ...(isLocked && isSuperAdmin && canLock
                  ? [
                      {
                        id: 'admin-override',
                        label: showAdminUnlock ? 'Hide Admin Governance Override' : 'Admin Governance Override…',
                        dividerBefore: true,
                        onClick: () => setShowAdminUnlock((v) => !v),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        </div>

        {/* Compact View Mode Switcher (Materials | Procurement Status | Stock Status) */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
          <div style={{ display: 'inline-flex', gap: '4px', padding: '3px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.7)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
            {(
              [
                { id: 'MATERIALS', label: 'Materials & Budget' },
                { id: 'PROCUREMENT', label: 'Procurement Status' },
                { id: 'STOCK', label: 'Stock Status' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`erp-btn erp-btn-xs ${viewMode === m.id ? 'erp-btn-primary' : 'erp-btn-ghost'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <span
            data-testid="mml-basis-toggle"
            style={{ fontSize: '0.76rem', color: isTarget ? '#67e8f9' : '#c084fc', fontWeight: 600 }}
          >
            Active Costing Basis: {isTarget ? 'Contractor Procurement Benchmark' : 'Agency Direct Estimate (Reference Only)'}
          </span>
        </div>

        {/* Governed Admin Unlock Disclosure — NEVER exposed as routine operational button (Addendum D §7) */}
        {isLocked && isSuperAdmin && canLock && showAdminUnlock && (
          <div
            data-testid="mml-admin-governance-override"
            className="erp-alert erp-alert-warning"
            style={{ marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}
          >
            <span style={{ fontSize: '0.78rem' }}>
              <strong>System Administrator Override:</strong> Routine unlocking of Master Materials is disabled. Governed baselines with active MRFs or commitments remain protected.
            </span>
            <LockConsolidatedBOQButton projectId={projectId} isLocked={isLocked} />
          </div>
        )}

        {/* Automated Financial Integrity Exceptions Banner */}
        {decomposedSummary.exceptions.length > 0 && (
          <div
            role="alert"
            data-testid="mml-financial-exceptions-alert"
            style={{
              marginBottom: '14px',
              padding: '12px 16px',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              color: '#fecaca',
            }}
          >
            <strong style={{ display: 'block', marginBottom: '6px', color: '#fca5a5' }}>
              ⚠️ Financial Integrity Exceptions Detected ({decomposedSummary.exceptions.length})
            </strong>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.84rem' }}>
              {decomposedSummary.exceptions.map((ex, i) => (
                <li key={`${ex.code}-${i}`}>
                  <strong>[{ex.severity}] {ex.title}:</strong> {ex.detail}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Layer A Reference Bar — Explicitly Separated from Materials Budget */}
        <div
          data-testid="mml-contract-reference-bar"
          style={{
            display: 'flex',
            gap: '18px',
            flexWrap: 'wrap',
            alignItems: 'center',
            padding: '10px 16px',
            marginBottom: '12px',
            borderRadius: '8px',
            background: 'rgba(15, 23, 42, 0.55)',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            fontSize: '0.82rem',
          }}
        >
          <span style={{ fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            Client Contract Reference (Selling Value — Separate Cost Layer):
          </span>
          <span>
            Original Contract (Gross): <strong style={{ color: '#e2e8f0' }}>{fmtPhp(decomposedSummary.originalContractGross)}</strong>
          </span>
          <span>
            Revised Contract (Gross): <strong style={{ color: '#e2e8f0' }}>{fmtPhp(decomposedSummary.revisedContractGross)}</strong>
          </span>
          <span>
            Revised Revenue (Ex-VAT): <strong style={{ color: '#38bdf8' }}>{fmtPhp(decomposedSummary.revisedContractExVat)}</strong>
          </span>
          <span>
            Materials Share of Ex-VAT Contract: <strong style={{ color: '#34d399' }}>{decomposedSummary.materialsShareOfExVatContractPct.toFixed(1)}%</strong>
          </span>
        </div>

        {/* Layer D / E Summary Cards */}
        <div
          data-testid="mml-summary-cards"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '12px',
            marginBottom: '14px',
          }}
        >
          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
              Original Materials Budget ({isTarget ? 'Target' : 'Agency'})
            </div>
            <div data-testid="mml-orig-budget" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '4px' }}>
              {fmtPhp(origBudget)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              {isTarget ? `Agency Ref: ${fmtPhp(decomposedSummary.originalMaterialsBudgetAgency)}` : `Target Ref: ${fmtPhp(decomposedSummary.originalMaterialsBudgetTarget)}`}
            </div>
          </div>

          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(0,200,83,0.06)', border: '1px solid rgba(0,200,83,0.25)' }}>
            <div style={{ fontSize: '0.72rem', color: '#4ade80', textTransform: 'uppercase' }}>+ VO Additive Materials</div>
            <div data-testid="mml-vo-additive" style={{ fontSize: '1.15rem', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
              {fmtPhp(addBudget)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Direct resource cost delta</div>
          </div>

          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.25)' }}>
            <div style={{ fontSize: '0.72rem', color: '#f87171', textTransform: 'uppercase' }}>- VO Deductive Materials</div>
            <div data-testid="mml-vo-deductive" style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f87171', marginTop: '4px' }}>
              {fmtPhp(dedBudget)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>Omitted physical materials</div>
          </div>

          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(0, 240, 255, 0.08)', border: '1px solid rgba(0, 240, 255, 0.35)' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--accent-color)', textTransform: 'uppercase', fontWeight: 700 }}>
              Revised Materials Budget ({isTarget ? 'Target' : 'Agency'})
            </div>
            <div data-testid="mml-revised-budget" style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--accent-color)', marginTop: '4px' }}>
              {fmtPhp(revBudget)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              {isTarget
                ? `Agency Ref: ${fmtPhp(decomposedSummary.revisedMaterialsBudgetAgency)} (Rate Var: ${decomposedSummary.rateVarianceVsAgency >= 0 ? '+' : ''}${fmtPhp(decomposedSummary.rateVarianceVsAgency)})`
                : `Target Benchmark: ${fmtPhp(decomposedSummary.revisedMaterialsBudgetTarget)}`}
            </div>
          </div>

          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Purchased / Committed</div>
            <div style={{ fontSize: '1.08rem', fontWeight: 700, color: '#f59e0b', marginTop: '4px' }}>
              {fmtPhp(decomposedSummary.totalActualPurchasedAmount + decomposedSummary.totalCommittedAmount)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Consumed: {fmtPhp(decomposedSummary.totalConsumedCostAmount)} &bull; Stock: {fmtPhp(decomposedSummary.totalInventoryAssetAmount)}
            </div>
          </div>

          <div style={{ padding: '12px 14px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Available Materials Budget</div>
            <div
              style={{
                fontSize: '1.08rem',
                fontWeight: 700,
                color: decomposedSummary.totalAvailableMaterialsBudget >= 0 ? '#34d399' : '#f87171',
                marginTop: '4px',
              }}
            >
              {fmtPhp(decomposedSummary.totalAvailableMaterialsBudget)}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Remaining procurement headroom
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '12px' }}>
          <input
            type="text"
            placeholder="Search material code, name, spec, or WBS…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              flex: '1 1 240px',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid var(--glass-border)',
              background: 'rgba(15, 23, 42, 0.6)',
              color: 'var(--text-primary)',
              fontSize: '0.85rem',
            }}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              border: '1px solid var(--glass-border)',
              background: 'rgba(15, 23, 42, 0.8)',
              color: 'var(--text-primary)',
              fontSize: '0.84rem',
            }}
          >
            <option value="ALL">All Materials ({decomposedSummary.materialCount})</option>
            <option value="VO_IMPACTED">VO-Impacted Only</option>
            <option value="IN_PROGRESS">Active / Delivered</option>
            <option value="OVERCOMMITTED">Overcommitted</option>
            <option value="NOT_STARTED">Not Yet Procured</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              border: '1px solid var(--glass-border)',
              background: 'rgba(15, 23, 42, 0.8)',
              color: 'var(--text-primary)',
              fontSize: '0.84rem',
            }}
          >
            <option value="CODE">Sort: Material Code</option>
            <option value="BUDGET_DESC">Sort: Highest Budget</option>
            <option value="VARIANCE_DESC">Sort: Largest Rate Variance</option>
          </select>
        </div>

        {isModalOpen && (
          <GenerateMRFModal projectId={projectId} items={selectedItemsList} users={users} currentUserId={currentUserId} onClose={() => setIsModalOpen(false)} />
        )}

        {decomposedSummary.rows.length === 0 ? (
          <div
            data-testid="mml-incomplete-empty-state"
            style={{
              padding: '32px',
              borderRadius: '10px',
              border: '1px dashed rgba(245, 158, 11, 0.5)',
              background: 'rgba(245, 158, 11, 0.08)',
              textAlign: 'center',
              color: '#fde68a',
            }}
          >
            <h3 style={{ margin: '0 0 8px 0' }}>Decomposed Physical Materials Not Yet Populated</h3>
            <p style={{ margin: 0, fontSize: '0.9rem' }}>
              Awarded Contract work-activity selling prices are intentionally excluded from the Master Materials List. Import an approved Agency Direct Estimate / Master Materials resource takeoff to populate physical materials.
            </p>
          </div>
        ) : (
          <div className="erp-table-wrap" data-testid="decomposed-mml-table-wrap">
            <style
              dangerouslySetInnerHTML={{
                __html: `
                  .fullscreen-wrapper { width: 100vw; height: 100vh; background-color: var(--bg-primary, #06060c); padding: 20px; display: flex; flex-direction: column; overflow: hidden; }
                  .normal-wrapper { position: relative; }
                  .mml-dark-scroll { overflow: auto; flex-grow: 1; max-height: ${isFullscreen ? 'calc(100vh - 280px)' : '620px'}; }
                  .mml-vo-row td { background-color: rgba(52, 211, 153, 0.08) !important; }
                `,
              }}
            />
            <div className="mml-dark-scroll">
            <table className="erp-table" data-testid="decomposed-mml-table">
              <thead>
                <tr>
                  {isLocked && canCreateMRF && (
                    <th style={{ textAlign: 'center', width: '36px' }}>
                      <input
                        type="checkbox"
                        checked={filteredDecomposedRows.length > 0 && selectedItemIds.size === filteredDecomposedRows.length}
                        onChange={handleSelectAll}
                      />
                    </th>
                  )}
                  <th>Material Code</th>
                  <th>Material &amp; Specification</th>
                  <th>Source WBS</th>
                  <th>Unit</th>
                  <th style={{ textAlign: 'right' }}>Orig Qty</th>
                  {showRevised && hasVo && (
                    <>
                      <th style={{ textAlign: 'right', color: '#4ade80' }}>+ VO Qty</th>
                      <th style={{ textAlign: 'right', color: '#f87171' }}>- VO Qty</th>
                      <th style={{ textAlign: 'right' }}>Rev Qty</th>
                    </>
                  )}
                  <th style={{ textAlign: 'right' }}>Agency Rate</th>
                  <th style={{ textAlign: 'right' }}>Target Rate</th>
                  <th style={{ textAlign: 'right' }}>Orig Budget ({isTarget ? 'Target' : 'Agency'})</th>
                  {showRevised && hasVo && (
                    <th style={{ textAlign: 'right' }}>Revised Budget ({isTarget ? 'Target' : 'Agency'})</th>
                  )}
                  {showDetailedCols && (
                    <>
                      <th style={{ textAlign: 'right' }}>Delivered</th>
                      <th style={{ textAlign: 'right' }}>Consumed</th>
                      <th style={{ textAlign: 'right' }}>On-Hand</th>
                      <th style={{ textAlign: 'right' }}>Rem To Buy</th>
                      <th style={{ textAlign: 'right' }}>Actual Purch.</th>
                      <th style={{ textAlign: 'right' }}>Avail. Budget</th>
                    </>
                  )}
                  <th style={{ textAlign: 'center' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredDecomposedRows.map((row) => {
                  const rowOrigVal = isTarget ? row.originalBudgetTarget : row.originalBudgetAgency;
                  const rowRevVal = isTarget ? row.revisedBudgetTarget : row.revisedBudgetAgency;
                  const statusStyle =
                    row.procurementStatus === 'OVERCOMMITTED'
                      ? { bg: 'rgba(239, 68, 68, 0.18)', fg: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' }
                      : row.procurementStatus === 'COMPLETED'
                        ? { bg: 'rgba(16, 185, 129, 0.18)', fg: '#6ee7b7', border: 'rgba(16, 185, 129, 0.45)' }
                        : row.procurementStatus === 'IN_PROGRESS'
                          ? { bg: 'rgba(56, 189, 248, 0.18)', fg: '#7dd3fc', border: 'rgba(56, 189, 248, 0.45)' }
                          : { bg: 'rgba(148, 163, 184, 0.15)', fg: '#cbd5e1', border: 'rgba(148, 163, 184, 0.35)' };

                  return (
                    <tr key={row.canonicalResourceId} className={row.hasVoImpact ? 'mml-vo-row' : ''}>
                      {isLocked && canCreateMRF && (
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={selectedItemIds.has(row.canonicalResourceId)}
                            onChange={() => toggleSelection(row.canonicalResourceId)}
                          />
                        </td>
                      )}
                      <td style={{ fontWeight: 700, whiteSpace: 'nowrap', color: '#67e8f9' }}>
                        {row.materialCode}
                        {row.hasVoImpact && (
                          <div style={{ fontSize: '0.68rem', color: '#4ade80', fontWeight: 700, marginTop: '2px' }}>
                            {row.voReference || 'VO'}
                          </div>
                        )}
                      </td>
                      <td style={{ minWidth: '240px' }}>
                        <div style={{ fontWeight: 600, color: '#f8fafc' }}>{row.materialName}</div>
                        <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: '2px' }}>{row.specification}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 600, color: '#cbd5e1' }}>{row.sourceWbsLabel}</td>
                      <td style={{ color: '#cbd5e1' }}>{row.unit}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmtQty(row.originalQty)}</td>
                      {showRevised && hasVo && (
                        <>
                          <td style={{ textAlign: 'right', color: row.voAdditiveQty > 0 ? '#4ade80' : '#64748b', fontWeight: row.voAdditiveQty > 0 ? 700 : 400 }}>
                            {row.voAdditiveQty > 0 ? `+${fmtQty(row.voAdditiveQty)}` : '—'}
                          </td>
                          <td style={{ textAlign: 'right', color: row.voDeductiveQty > 0 ? '#f87171' : '#64748b', fontWeight: row.voDeductiveQty > 0 ? 700 : 400 }}>
                            {row.voDeductiveQty > 0 ? `-${fmtQty(row.voDeductiveQty)}` : '—'}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: row.hasVoImpact ? '#38bdf8' : '#f8fafc' }}>
                            {fmtQty(row.revisedQty)}
                          </td>
                        </>
                      )}
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#cbd5e1' }}>{fmtPhp(row.agencyUnitCost)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600, color: '#f8fafc' }}>{fmtPhp(row.contractorTargetUnitCost)}</div>
                        {Math.abs(row.unitCostVariance) > 0.001 && (
                          <div style={{ fontSize: '0.7rem', color: row.unitCostVariance > 0 ? '#fbbf24' : '#4ade80' }}>
                            {row.unitCostVariance > 0 ? '+' : ''}
                            {fmtPhp(row.unitCostVariance)}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#e2e8f0' }}>{fmtPhp(rowOrigVal)}</td>
                      {showRevised && hasVo && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: row.hasVoImpact ? '#38bdf8' : '#f8fafc' }}>
                          {fmtPhp(rowRevVal)}
                        </td>
                      )}
                      {showDetailedCols && (
                        <>
                          <td style={{ textAlign: 'right' }}>{fmtQty(row.deliveredQty)}</td>
                          <td style={{ textAlign: 'right' }}>{fmtQty(row.consumedIssuedQty)}</td>
                          <td style={{ textAlign: 'right' }}>{fmtQty(row.availableStockQty)}</td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmtQty(row.remainingProcurementQty)}</td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtPhp(row.actualPurchasedAmount)}</td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: row.availableMaterialsBudget >= 0 ? '#4ade80' : '#f87171' }}>
                            {fmtPhp(row.availableMaterialsBudget)}
                          </td>
                        </>
                      )}
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            padding: '3px 8px',
                            borderRadius: '10px',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            backgroundColor: statusStyle.bg,
                            color: statusStyle.fg,
                            border: `1px solid ${statusStyle.border}`,
                          }}
                        >
                          {row.procurementStatus.replace('_', ' ')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td
                    colSpan={
                      (isLocked && canCreateMRF ? 1 : 0) +
                      6 +
                      (showRevised && hasVo ? 3 : 0) +
                      (showDetailedCols ? 6 : 0)
                    }
                    style={{ textAlign: 'right', padding: '12px 10px' }}
                  >
                    {showRevised && hasVo ? (
                      <span>
                        Original: {fmtPhp(origBudget)}
                        <span style={{ color: '#4ade80', margin: '0 10px' }}>+ {fmtPhp(addBudget)}</span>
                        <span style={{ color: '#f87171', marginRight: '10px' }}>- {fmtPhp(dedBudget)}</span>
                        = REVISED MATERIALS TOTAL ({isTarget ? 'TARGET' : 'AGENCY'}):
                      </span>
                    ) : (
                      `TOTAL MATERIALS BUDGET (${isTarget ? 'TARGET' : 'AGENCY'}):`
                    )}
                  </td>
                  <td
                    colSpan={showRevised && hasVo ? 3 : 2}
                    style={{ textAlign: 'right', padding: '12px 10px', color: '#38bdf8', fontSize: '0.96rem', whiteSpace: 'nowrap' }}
                  >
                    {fmtPhp(showRevised && hasVo ? revBudget : origBudget)}
                  </td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // RENDER 2: LEGACY NON-UBOQ PROJECT VIEWER
  // ============================================================================
  const hasAnyVOImpact = consolidatedItems.some((i) => i.voAdditiveQty > 0 || i.voDeductiveQty > 0 || i.isVariationItem);
  const totalOriginalValue = consolidatedItems.reduce((sum: number, item: any) => sum + item.totalCost, 0);
  const totalVOAdditive = consolidatedItems.reduce((sum: number, item: any) => sum + (item.voAdditiveCost || 0), 0);
  const totalVODeductive = consolidatedItems.reduce((sum: number, item: any) => sum + (item.voDeductiveCost || 0), 0);
  const resolveLegacyRevisedCost = (item: any) =>
    item.voAdditiveQty > 0 || item.voDeductiveQty > 0 || item.isVariationItem
      ? Number(item.revisedTotalCost ?? item.totalCost)
      : item.revisedTotalCost !== null && item.revisedTotalCost !== undefined && item.revisedTotalCost !== 0
        ? Number(item.revisedTotalCost)
        : Number(item.totalCost || 0);
  const resolveLegacyRevisedQty = (item: any) =>
    item.voAdditiveQty > 0 || item.voDeductiveQty > 0 || item.isVariationItem
      ? Number(item.revisedQuantity ?? item.quantity)
      : item.revisedQuantity !== null && item.revisedQuantity !== undefined && item.revisedQuantity !== 0
        ? Number(item.revisedQuantity)
        : Number(item.quantity || 0);
  const totalRevisedValue = consolidatedItems.reduce((sum: number, item: any) => sum + resolveLegacyRevisedCost(item), 0);

  return (
    <div ref={containerRef} className={isFullscreen ? 'fullscreen-wrapper' : 'normal-wrapper'}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
        <div>
          {mixedCount > 0 && (
            <p role="alert" style={{ color: '#fbbf24' }}>
              Review required for {mixedCount} mixed groups. Quantities below come from the stored benchmark. Check the workbook comparison before ordering. Locking and material requests are paused here.
            </p>
          )}
          <h2 style={{ color: isFullscreen ? '#fff' : 'var(--text-primary)', margin: 0 }}>
            {showRevised && hasAnyVOImpact ? 'Revised Master Materials List' : 'Master Materials List Overview'}
          </h2>
          <p style={{ margin: '8px 0 0 0', color: isFullscreen ? '#aaa' : 'var(--text-secondary)', fontSize: '0.95rem' }}>
            {totalItems} grouped items &bull;{' '}
            {showRevised && hasAnyVOImpact ? (
              <>
                Original: {fmtPhp(totalOriginalValue)} &bull; Revised: <strong style={{ color: 'var(--accent-color)' }}>{fmtPhp(totalRevisedValue)}</strong>
              </>
            ) : (
              <>Total Value: {fmtPhp(totalAmount)}</>
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          {hasAnyVOImpact && (
            <button
              onClick={() => setShowRevised(!showRevised)}
              style={{
                backgroundColor: showRevised ? 'rgba(0, 200, 83, 0.15)' : 'transparent',
                color: showRevised ? '#00c853' : 'var(--text-secondary)',
                border: `1px solid ${showRevised ? '#00c853' : 'var(--glass-border)'}`,
                padding: '8px 16px',
                borderRadius: '6px',
                fontWeight: 'bold',
                cursor: 'pointer',
                fontSize: '0.85rem',
              }}
            >
              {showRevised ? '✓ Revised View' : '○ Original View'}
            </button>
          )}
          {isLocked && selectedItemIds.size > 0 && canCreateMRF && (
            <button
              onClick={() => setIsModalOpen(true)}
              style={{
                backgroundColor: 'var(--accent-color)',
                color: '#000',
                border: 'none',
                padding: '8px 16px',
                borderRadius: '6px',
                fontWeight: 'bold',
                cursor: 'pointer',
              }}
            >
              📋 Generate MRF ({selectedItemIds.size})
            </button>
          )}
          {!isLocked && (
            <button onClick={handleRegenerate} disabled={isRegenerating || mixedCount > 0} className="btn-secondary">
              {isRegenerating ? 'Regenerating...' : '⚡ Regenerate List'}
            </button>
          )}
          {!isLocked && (
            <button onClick={() => setIsAddManualModalOpen(true)} className="btn-secondary">
              ➕ Add Material Manually
            </button>
          )}
          {isSuperAdmin && !isLocked && (
            <button onClick={handleDelete} disabled={isRegenerating || mixedCount > 0} className="btn-secondary">
              🗑️ Delete Materials List
            </button>
          )}
          {canLock && <LockConsolidatedBOQButton projectId={projectId} isLocked={isLocked} />}
          <button onClick={handleDownloadTemplate} disabled={isDownloading} className="btn-secondary">
            {isDownloading ? 'Downloading...' : mixedCount ? 'Export review Excel' : '📥 Export Excel'}
          </button>
          <button onClick={toggleFullscreen} className="btn-secondary">
            {isFullscreen ? 'Exit Full Screen' : '⛶ Maximize'}
          </button>
        </div>
      </div>

      {isModalOpen && <GenerateMRFModal projectId={projectId} items={selectedItemsList} users={users} currentUserId={currentUserId} onClose={() => setIsModalOpen(false)} />}
      {isAddManualModalOpen && <AddManualMaterialModal projectId={projectId} onClose={() => setIsAddManualModalOpen(false)} />}

      {showRevised && hasAnyVOImpact && (
        <div
          style={{
            display: 'flex',
            gap: '20px',
            padding: '12px 20px',
            marginBottom: '15px',
            background: 'linear-gradient(135deg, rgba(0,200,83,0.08), rgba(255,82,82,0.08))',
            borderRadius: '8px',
            border: '1px solid rgba(255,255,255,0.1)',
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ flex: 1, minWidth: '140px' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Original Materials Budget</div>
            <div style={{ fontSize: '1.1rem', fontWeight: 'bold' }}>{fmtPhp(totalOriginalValue)}</div>
          </div>
          <div style={{ flex: 1, minWidth: '140px' }}>
            <div style={{ fontSize: '0.75rem', color: '#00c853', textTransform: 'uppercase' }}>+ VO Additive</div>
            <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#00c853' }}>{fmtPhp(totalVOAdditive)}</div>
          </div>
          <div style={{ flex: 1, minWidth: '140px' }}>
            <div style={{ fontSize: '0.75rem', color: '#ff5252', textTransform: 'uppercase' }}>- VO Deductive</div>
            <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#ff5252' }}>{fmtPhp(totalVODeductive)}</div>
          </div>
          <div style={{ flex: 1, minWidth: '140px', borderLeft: '2px solid rgba(255,255,255,0.15)', paddingLeft: '20px' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--accent-color)', textTransform: 'uppercase' }}>Revised Materials Budget</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--accent-color)' }}>{fmtPhp(totalRevisedValue)}</div>
          </div>
        </div>
      )}

      <div className="erp-table-wrap">
        <div className="erp-table-scroll" style={{ maxHeight: '620px' }}>
        <table className="erp-table">
          <thead>
            <tr>
              {isLocked && (
                <th style={{ textAlign: 'center', width: '40px' }}>
                  <input
                    type="checkbox"
                    checked={selectedItemIds.size === consolidatedItems.length && consolidatedItems.length > 0}
                    onChange={handleSelectAll}
                  />
                </th>
              )}
              <th>Item Code</th>
              <th>Material / specification</th>
              <th style={{ textAlign: 'center' }}>Source</th>
              <th style={{ textAlign: 'right' }}>Orig Qty</th>
              {showRevised && hasAnyVOImpact && (
                <>
                  <th style={{ textAlign: 'right', color: '#4ade80' }}>+ VO Qty</th>
                  <th style={{ textAlign: 'right', color: '#f87171' }}>- VO Qty</th>
                  <th style={{ textAlign: 'right', fontWeight: 'bold' }}>Rev Qty</th>
                </>
              )}
              <th>Unit</th>
              <th style={{ textAlign: 'right' }}>Unit Cost</th>
              <th style={{ textAlign: 'right' }}>Orig Value</th>
              {showRevised && hasAnyVOImpact && <th style={{ textAlign: 'right', fontWeight: 'bold' }}>Revised Value</th>}
            </tr>
          </thead>
          <tbody>
            {consolidatedItems.map((item) => {
              const hasVOImpact = item.voAdditiveQty > 0 || item.voDeductiveQty > 0;
              return (
                <tr key={item.id}>
                  {isLocked && (
                    <td style={{ textAlign: 'center' }}>
                      <input type="checkbox" checked={selectedItemIds.has(item.id)} onChange={() => toggleSelection(item.id)} />
                    </td>
                  )}
                  <td style={{ fontWeight: 'bold', color: '#67e8f9' }}>{item.itemCode}</td>
                  <td style={{ minWidth: 240 }}>
                    {item.parts?.length ? (
                      item.parts.map((part: any, index: number) => (
                        <div key={index} style={{ padding: '5px 0' }}>
                          <strong>{part.heading || 'Heading missing · verify source'}</strong>
                          <div>
                            {part.spec}
                            {item.parts.length > 1 && ' · ' + part.quantity.toLocaleString('en-PH', { maximumFractionDigits: 4 }) + ' ' + part.unit}
                          </div>
                        </div>
                      ))
                    ) : (
                      <>
                        {item.category && item.category !== item.description && (
                          <>
                            <strong>{item.category}</strong>
                            <br />
                          </>
                        )}
                        {item.description}
                      </>
                    )}
                  </td>
                  <td style={{ textAlign: 'center' }}>{item.sourceVoNumber || (item.parts?.length ? 'Benchmark' : 'Other source')}</td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{item.parts?.length > 1 ? 'See split' : fmtQty(item.quantity)}</td>
                  {showRevised && hasAnyVOImpact && (
                    <>
                      <td style={{ textAlign: 'right', color: '#4ade80' }}>{item.voAdditiveQty > 0 ? `+${fmtQty(item.voAdditiveQty)}` : '—'}</td>
                      <td style={{ textAlign: 'right', color: '#f87171' }}>{item.voDeductiveQty > 0 ? `-${fmtQty(item.voDeductiveQty)}` : '—'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{fmtQty(resolveLegacyRevisedQty(item))}</td>
                    </>
                  )}
                  <td>{item.parts?.length > 1 ? '—' : item.unit}</td>
                  <td style={{ textAlign: 'right' }}>{item.parts?.length > 1 ? '—' : fmtPhp(item.unitCost)}</td>
                  <td style={{ textAlign: 'right' }}>{fmtPhp(item.totalCost)}</td>
                  {showRevised && hasAnyVOImpact && (
                    <td style={{ textAlign: 'right', fontWeight: 'bold', color: '#38bdf8' }}>{fmtPhp(resolveLegacyRevisedCost(item))}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={(isLocked ? 1 : 0) + 6 + (showRevised && hasAnyVOImpact ? 3 : 0)} style={{ textAlign: 'right' }}>
                Totals ({consolidatedItems.length} items · PHP)
              </td>
              <td style={{ textAlign: 'right' }}>{fmtPhp(totalOriginalValue)}</td>
              {showRevised && hasAnyVOImpact && <td style={{ textAlign: 'right', color: '#38bdf8' }}>{fmtPhp(totalRevisedValue)}</td>}
            </tr>
          </tfoot>
        </table>
        </div>
      </div>
    </div>
  );
}
