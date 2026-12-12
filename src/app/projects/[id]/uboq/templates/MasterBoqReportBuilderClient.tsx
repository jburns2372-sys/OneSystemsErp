'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  MASTER_REPORT_PRESETS,
  projectMasterBoqReport,
  type MasterBoqDataset,
  type MasterReportLayoutConfig,
  type MasterReportPurpose,
  type SafeCalcOperator,
  type SafeCalculatedColumnSpec,
} from '@/lib/uboq/master-report-builder';

interface SavedMasterLayout {
  id: string;
  layoutGroupId: string;
  versionNumber: number;
  name: string;
  sharingScope: string;
  isOwnedByActor?: boolean;
  approval?: {
    approvalId: string;
    approvedById: string;
    approvedByRole: string;
    approvedAt: string;
    notes: string;
  } | null;
  createdAt: string;
  config: MasterReportLayoutConfig;
}

interface IssuedReportSnapshot {
  id: string;
  snapshotTitle: string;
  isLocked: boolean;
  status: string;
  isCompleteSnapshot?: boolean;
  sourceDocumentId: string;
  sourceFileName?: string;
  sourceSha256Hash: string;
  templateDefinitionId: string | null;
  templateVersionNumber: number | null;
  templateApprovalId: string | null;
  templateName?: string | null;
  reportSha256: string;
  contractTotal: number;
  payItemCount: number;
  rowCount?: number;
  issuedByRole?: string | null;
  issuedAt: string;
}

interface TemplateVersionHistoryEntry {
  id: string;
  versionNumber: number;
  name: string;
  sharingScope: string;
  createdAt: string;
  changeSummary: string;
  approved: boolean;
}

const SHARING_SCOPE_META: Record<
  'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED',
  { label: string; shortTag: string; tooltip: string }
> = {
  PRIVATE: {
    label: 'Only Me',
    shortTag: 'Only Me',
    tooltip: 'Visible and editable only by you on this project.',
  },
  PROJECT_SHARED: {
    label: "This Project's Team",
    shortTag: "Project's Team",
    tooltip: 'Shared with authorized team members assigned to this project.',
  },
  COMPANY_SHARED: {
    label: 'All Company Projects',
    shortTag: 'All Company Projects',
    tooltip: 'Reusable layout across all authorized company projects. Saves layout structure only — never copies project financial amounts.',
  },
};

const FINAL_REPORT_TOOLTIP =
  'Saves a permanent, immutable snapshot of this complete report (all rows, values, calculations, headings, and totals) for audit and historical re-export. Draft editing and exports remain available anytime.';

interface InputMappingSection {
  sectionId: string;
  sheetOrPageRef: string;
  sectionTitle: string | null;
  headerMap: Record<string, string>;
}

const PURPOSE_OPTIONS: ReadonlyArray<{ id: MasterReportPurpose; label: string; hint: string }> = [
  { id: 'BOQ_SUMMARY', label: '1. Project BOQ Summary', hint: 'Clean awarded pay-item summary with optional cost breakdown' },
  { id: 'ACCOMPLISHMENT_REPORT', label: '2. Accomplishment Report', hint: 'Awarded BOQ + weighted % + previous/current/cumulative progress' },
  { id: 'PROGRESS_BILLING_WORKING_COPY', label: '3. Progress Billing Working Copy', hint: 'First-billing working template with header & signature block (non-certifying)' },
  { id: 'CUSTOM_REPORT', label: '4. Custom Authorized Report', hint: 'Choose any combination of original BOQ and cost-breakdown columns' },
];

function formatCellValue(val: string | number | null | undefined, fmt: string): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'number') {
    if (fmt === 'currency') return `₱ ${val.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (fmt === 'percent') return `${(val * 100).toFixed(2)}%`;
    return val.toLocaleString('en-PH', { maximumFractionDigits: 4 });
  }
  return String(val);
}

export default function MasterBoqReportBuilderClient({ projectId }: { projectId: string }) {
  const [dataset, setDataset] = useState<MasterBoqDataset | null>(null);
  const [savedLayouts, setSavedLayouts] = useState<SavedMasterLayout[]>([]);
  const [versionHistoryByGroup, setVersionHistoryByGroup] = useState<Record<string, TemplateVersionHistoryEntry[]>>({});
  const [issuedSnapshots, setIssuedSnapshots] = useState<IssuedReportSnapshot[]>([]);
  const [inputMapping, setInputMapping] = useState<InputMappingSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmFinalReportOpen, setConfirmFinalReportOpen] = useState(false);
  const [finalReportTitle, setFinalReportTitle] = useState('');
  const [viewingSnapshot, setViewingSnapshot] = useState<{
    id: string;
    snapshotTitle: string;
    issuedAt: string;
    reportSha256: string;
    rowCount: number;
    contractTotal: number;
    columns: Array<{ key: string; heading: string; format: string }>;
    rows: Array<{ id: string; classification: string; values: Record<string, string | number | null> }>;
  } | null>(null);

  const [config, setConfig] = useState<MasterReportLayoutConfig>(MASTER_REPORT_PRESETS.BOQ_SUMMARY);
  const [activeLayoutGroupId, setActiveLayoutGroupId] = useState<string | null>(null);
  const [activeLayoutId, setActiveLayoutId] = useState<string | null>(null);
  const [layoutName, setLayoutName] = useState('');
  const [sharingScope, setSharingScope] = useState<'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED'>('PRIVATE');
  const [canShareProject, setCanShareProject] = useState(false);
  const [canManageCompanyTemplates, setCanManageCompanyTemplates] = useState(false);
  const [canApproveTemplates, setCanApproveTemplates] = useState(false);
  const [maskInternalCosts, setMaskInternalCosts] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  // Safe typed calculated column builder state (zero eval / arbitrary code)
  const [calcHeading, setCalcHeading] = useState('');
  const [calcLeft, setCalcLeft] = useState('finalLineAmount');
  const [calcOp, setCalcOp] = useState<SafeCalcOperator>('DIV_SAFE');
  const [calcRight, setCalcRight] = useState('quantity');
  const [calcFormat, setCalcFormat] = useState<'currency' | 'number' | 'percent'>('currency');

  // Optional Input Mapping preview state (Phase D)
  const [remapFrom, setRemapFrom] = useState('');
  const [remapTo, setRemapTo] = useState('');
  const [remapPreview, setRemapPreview] = useState<{
    before: { payItems: number; recalculatedTotal: number; discrepancies: number };
    after: { payItems: number; recalculatedTotal: number; discrepancies: number };
  } | null>(null);

  const formatApiFailure = (json: Record<string, unknown> | null, fallback: string) => {
    const msg = typeof json?.message === 'string' && json.message.trim()
      ? json.message.trim()
      : typeof json?.error === 'string' && json.error.trim()
        ? json.error.trim()
        : fallback;
    const ref = typeof json?.diagnosticRef === 'string' && json.diagnosticRef.trim() ? ` [Ref: ${json.diagnosticRef}]` : '';
    return `${msg}${ref}`;
  };

  const loadMasterData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(formatApiFailure(json, 'Could not load Master BOQ data.'));
      }
      setDataset(json.masterSource ?? null);
      setSavedLayouts(Array.isArray(json.savedLayouts) ? json.savedLayouts : []);
      setVersionHistoryByGroup(json.versionHistoryByGroup && typeof json.versionHistoryByGroup === 'object' ? json.versionHistoryByGroup : {});
      setIssuedSnapshots(Array.isArray(json.issuedSnapshots) ? json.issuedSnapshots : []);
      setInputMapping(Array.isArray(json.inputMapping) ? json.inputMapping : []);
      const allowShare = Boolean(json.capabilities?.canShareProject);
      setCanShareProject(allowShare);
      setCanManageCompanyTemplates(Boolean(json.capabilities?.canManageCompanyTemplates));
      setCanApproveTemplates(Boolean(json.capabilities?.canApproveTemplates));
      setMaskInternalCosts(Boolean(json.capabilities?.maskInternalCostColumns));
      setSharingScope((prev) => {
        if (prev === 'COMPANY_SHARED' && json.capabilities?.canManageCompanyTemplates) return prev;
        if (prev === 'PROJECT_SHARED' && allowShare) return prev;
        if (prev === 'PRIVATE') return prev;
        return allowShare ? 'PROJECT_SHARED' : 'PRIVATE';
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Master BOQ Report Builder.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
          cache: 'no-store',
        });
        const json = await res.json();
        if (!active) return;
        if (!res.ok) {
          throw new Error(formatApiFailure(json, 'Could not load Master BOQ data.'));
        }
        setDataset(json.masterSource ?? null);
        setSavedLayouts(Array.isArray(json.savedLayouts) ? json.savedLayouts : []);
        setVersionHistoryByGroup(json.versionHistoryByGroup && typeof json.versionHistoryByGroup === 'object' ? json.versionHistoryByGroup : {});
        setIssuedSnapshots(Array.isArray(json.issuedSnapshots) ? json.issuedSnapshots : []);
        setInputMapping(Array.isArray(json.inputMapping) ? json.inputMapping : []);
        const allowShare = Boolean(json.capabilities?.canShareProject);
        setCanShareProject(allowShare);
        setCanManageCompanyTemplates(Boolean(json.capabilities?.canManageCompanyTemplates));
        setCanApproveTemplates(Boolean(json.capabilities?.canApproveTemplates));
        setMaskInternalCosts(Boolean(json.capabilities?.maskInternalCostColumns));
        setSharingScope(allowShare ? 'PROJECT_SHARED' : 'PRIVATE');
        setError(null);
      } catch (e) {
        if (!active) return;
        setError(e instanceof Error ? e.message : 'Unable to load Master BOQ Report Builder.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  const projected = useMemo(() => {
    if (!dataset) return null;
    return projectMasterBoqReport(dataset, config, undefined, {
      maskInternalCostColumns: maskInternalCosts,
    });
  }, [dataset, config, maskInternalCosts]);

  const filteredAndSortedRows = useMemo(() => {
    if (!projected) return [];
    const q = searchQuery.trim().toLowerCase();
    const base = q
      ? projected.rows.filter((r) =>
          projected.columns.some((c) => {
            const val = r.values[c.key];
            return val !== null && val !== undefined && String(val).toLowerCase().includes(q);
          })
        )
      : projected.rows;

    if (!sortCol) return base;
    return [...base].sort((a, b) => {
      const av = a.values[sortCol];
      const bv = b.values[sortCol];
      if (av === bv) return 0;
      if (av === null || av === undefined || av === '') return 1;
      if (bv === null || bv === undefined || bv === '') return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [projected, searchQuery, sortCol, sortDir]);

  const pageSize = 50;
  const totalPages = Math.max(1, Math.ceil(filteredAndSortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSortedRows.slice(start, start + pageSize);
  }, [filteredAndSortedRows, safePage]);

  const frozenLeftByKey = useMemo(() => {
    const offsets: Record<string, number> = {};
    if (!projected) return offsets;
    let acc = 0;
    for (const c of projected.columns) {
      if (c.frozen) {
        offsets[c.key] = acc;
        acc += c.widthPx ?? (c.key === 'description' ? 280 : 130);
      }
    }
    return offsets;
  }, [projected]);

  function toggleSort(colKey: string) {
    if (sortCol !== colKey) {
      setSortCol(colKey);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol(null);
      setSortDir('asc');
    }
    setPage(1);
  }

  function restoreOriginalPresentation() {
    setConfig({
      ...MASTER_REPORT_PRESETS.BOQ_SUMMARY,
      selectedColumns: ['itemCode', 'description', 'unit', 'quantity', 'effectiveAwardedUnitRate', 'finalLineAmount'],
      headingAliases: {},
      selectedSections: [],
      includeHeadings: true,
      includeNotes: true,
      includeSubtotals: true,
      frozenColumns: [],
      columnWidths: {},
      calculatedColumns: [],
    });
    setActiveLayoutGroupId(null);
    setActiveLayoutId(null);
    setSearchQuery('');
    setSortCol(null);
    setPage(1);
    setNotice('Restored original uploaded BOQ presentation (underlying contractual source untouched).');
  }

  function toggleFreezeColumn(colKey: string) {
    setConfig((prev) => {
      const current = prev.frozenColumns ? [...prev.frozenColumns] : [];
      const exists = current.includes(colKey);
      const next = exists ? current.filter((k) => k !== colKey) : [...current, colKey].slice(0, 5);
      return { ...prev, frozenColumns: next };
    });
  }

  function updateColumnWidth(colKey: string, widthPx: number) {
    if (!Number.isFinite(widthPx)) return;
    const clamped = Math.round(Math.min(480, Math.max(80, widthPx)));
    setConfig((prev) => ({
      ...prev,
      columnWidths: { ...(prev.columnWidths ?? {}), [colKey]: clamped },
    }));
  }

  function handleAddCalculatedColumn() {
    const cleanHeading = calcHeading.trim();
    if (!cleanHeading) return;
    const slug = cleanHeading.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'metric';
    const id = `calc:${slug}_${Date.now().toString(36).slice(-4)}`;
    const spec: SafeCalculatedColumnSpec = {
      id,
      heading: cleanHeading,
      leftColumnKey: calcLeft,
      operator: calcOp,
      rightColumnKey: calcRight,
      format: calcFormat,
    };
    setConfig((prev) => ({
      ...prev,
      selectedColumns: [...prev.selectedColumns, id],
      calculatedColumns: [...(prev.calculatedColumns ?? []), spec],
    }));
    setCalcHeading('');
    setNotice(`Added safe typed calculated column "${cleanHeading}" (zero-denominator protected, no arbitrary code execution).`);
  }

  function removeCalculatedColumn(calcId: string) {
    setConfig((prev) => ({
      ...prev,
      selectedColumns: prev.selectedColumns.filter((k) => k !== calcId),
      calculatedColumns: (prev.calculatedColumns ?? []).filter((c) => c.id !== calcId),
      frozenColumns: (prev.frozenColumns ?? []).filter((k) => k !== calcId),
    }));
  }

  function applyDirectIndirectUnitCostHeading() {
    setConfig((prev) => ({
      ...prev,
      selectedColumns: prev.selectedColumns.includes('effectiveAwardedUnitRate')
        ? prev.selectedColumns
        : [...prev.selectedColumns, 'effectiveAwardedUnitRate'],
      headingAliases: {
        ...prev.headingAliases,
        effectiveAwardedUnitRate: 'UNIT COST (DIRECT+INDIRECT)',
      },
    }));
    setNotice('Applied heading "UNIT COST (DIRECT+INDIRECT)" backed by authoritative Final Line Amount ÷ Quantity (no double counting).');
  }

  function selectPurpose(purpose: MasterReportPurpose) {
    setConfig({ ...MASTER_REPORT_PRESETS[purpose] });
    setActiveLayoutGroupId(null);
    setActiveLayoutId(null);
    setPage(1);
    setNotice(null);
  }

  function toggleColumn(colKey: string) {
    setConfig((prev) => {
      const exists = prev.selectedColumns.includes(colKey);
      const next = exists
        ? prev.selectedColumns.filter((k) => k !== colKey)
        : [...prev.selectedColumns, colKey];
      return { ...prev, selectedColumns: next.length > 0 ? next : prev.selectedColumns };
    });
  }

  function moveColumn(colKey: string, delta: -1 | 1) {
    setConfig((prev) => {
      const idx = prev.selectedColumns.indexOf(colKey);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= prev.selectedColumns.length) return prev;
      const copy = [...prev.selectedColumns];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return { ...prev, selectedColumns: copy };
    });
  }

  function renameHeading(colKey: string, heading: string) {
    setConfig((prev) => ({
      ...prev,
      headingAliases: { ...prev.headingAliases, [colKey]: heading },
    }));
  }

  function toggleSection(sec: string) {
    setConfig((prev) => {
      const exists = prev.selectedSections.includes(sec);
      const next = exists ? prev.selectedSections.filter((s) => s !== sec) : [...prev.selectedSections, sec];
      return { ...prev, selectedSections: next };
    });
    setPage(1);
  }

  async function handleExportXlsx(issuedSnapshotId?: string) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EXPORT_XLSX', config, issuedSnapshotId: issuedSnapshotId ?? null }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(formatApiFailure(errJson, 'Unable to export Excel file.'));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(issuedSnapshotId ? 'final_report' : config.purpose.toLowerCase())}_${projectId.slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        issuedSnapshotId
          ? 'Exported Excel directly from the saved Final Report snapshot.'
          : 'Excel report exported (original awarded BOQ remains immutable).'
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Unable to export Excel file.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportPdf(issuedSnapshotId?: string) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EXPORT_PDF', config, issuedSnapshotId: issuedSnapshotId ?? null }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(formatApiFailure(errJson, 'Unable to export PDF file.'));
      }
      const blob = await res.blob();
      const sha = res.headers.get('X-Report-Sha256') ?? '';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(issuedSnapshotId ? 'final_report' : config.purpose.toLowerCase())}_${projectId.slice(0, 10)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        `${issuedSnapshotId ? 'Exported PDF from saved Final Report' : 'PDF exported'}${sha ? ` (SHA-256 ${sha.slice(0, 12)}…)` : ''}.`
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Unable to export PDF file.');
    } finally {
      setBusy(false);
    }
  }

  async function handleViewSnapshot(snapId: string) {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'VIEW_ISSUED_SNAPSHOT', issuedSnapshotId: snapId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(formatApiFailure(json, 'Could not load saved Final Report.'));
      }
      setViewingSnapshot(json.snapshot ?? null);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Unable to open saved Final Report.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveLayoutVersion() {
    if (!activeLayoutId) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE_LAYOUT_VERSION', layoutId: activeLayoutId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(formatApiFailure(json, 'Could not approve template version.'));
      setNotice('Template version independently approved and locked.');
      await loadMasterData();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to approve template version.');
    } finally {
      setBusy(false);
    }
  }

  function handleRequestFinalReportConfirmation() {
    setActionError(null);
    setFinalReportTitle(`${config.reportTitle || 'Master BOQ Report'} (${new Date().toISOString().slice(0, 10)})`);
    setConfirmFinalReportOpen(true);
  }

  async function handleConfirmIssueSnapshot() {
    const cleanTitle = finalReportTitle.trim() || `${config.reportTitle || 'Master BOQ Report'} (${new Date().toISOString().slice(0, 10)})`;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ISSUE_REPORT_SNAPSHOT',
          templateDefinitionId: activeLayoutId,
          snapshotTitle: cleanTitle,
          config,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(formatApiFailure(json, 'Could not save Final Report.'));
      setConfirmFinalReportOpen(false);
      setNotice(
        `Final Report "${cleanTitle}" saved permanently (${json.issued?.rowCount ?? 0} rows preserved, ID: ${json.issued?.id}).`
      );
      await loadMasterData();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to save Final Report.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveLayout(mode: 'SAVE_LAYOUT' | 'DUPLICATE_LAYOUT') {
    const trimmed = layoutName.trim();
    if (trimmed.length < 2) {
      setNotice(null);
      setActionError('Please enter a Template Name (at least 2 characters) before saving.');
      return;
    }
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: mode,
          layoutName: mode === 'DUPLICATE_LAYOUT' ? `${trimmed} (Copy)` : trimmed,
          sharingScope,
          layoutGroupId: mode === 'SAVE_LAYOUT' ? activeLayoutGroupId : null,
          sourceLayoutId: mode === 'DUPLICATE_LAYOUT' ? activeLayoutId : null,
          config,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(formatApiFailure(json, 'Could not save template.'));
      setActiveLayoutGroupId(json.saved?.layoutGroupId ?? null);
      setActiveLayoutId(json.saved?.id ?? null);
      if (mode === 'DUPLICATE_LAYOUT' && json.saved?.templateName) {
        setLayoutName(json.saved.templateName);
      }
      const scopeLabel = SHARING_SCOPE_META[sharingScope]?.label ?? sharingScope;
      setNotice(`Saved template "${json.saved?.templateName}" (v${json.saved?.versionNumber} · ${scopeLabel}).`);
      await loadMasterData();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to save template.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewRemap() {
    if (!remapFrom || !remapTo) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/master-boq-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'PREVIEW_INPUT_MAPPING', fieldRemap: { [remapFrom]: remapTo } }),
      });
      const json = await res.json();
      if (res.ok && json.preview) setRemapPreview(json.preview);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p role="status" style={{ color: '#94a3b8' }}>Loading Master BOQ Report Template Builder…</p>;
  }
  if (error) {
    return <p role="alert" style={{ color: '#fca5a5' }}>{error}</p>;
  }
  if (!dataset || !projected) {
    return (
      <section style={{ padding: '18px 20px', borderRadius: '12px', background: 'rgba(15, 23, 42, 0.78)', border: '1px solid rgba(56, 189, 248, 0.35)', marginBottom: '24px' }}>
        <h2 style={{ margin: '0 0 8px', color: '#f8fafc' }}>Master BOQ Report Template Builder</h2>
        <p style={{ margin: '0 0 12px', color: '#94a3b8', fontSize: '0.88rem' }}>
          Upload a Final Awarded BOQ in Documents &amp; Intake first. Once extracted, it automatically becomes the immutable Master BOQ source for Summaries, Accomplishment Reports, and Progress Billing Working Copies—with zero manual item approvals.
        </p>
        <Link href={`/projects/${encodeURIComponent(projectId)}/documents`} style={{ color: '#38bdf8', fontWeight: 700 }}>
          Open Documents &amp; Intake &rarr;
        </Link>
      </section>
    );
  }

  return (
    <section
      aria-label="Master BOQ Report Template Builder"
      data-testid="master-boq-report-builder"
      style={{
        marginBottom: '28px',
        padding: '20px',
        borderRadius: '14px',
        background: 'rgba(15, 23, 42, 0.85)',
        border: '1px solid rgba(56, 189, 248, 0.4)',
        color: '#f8fafc',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: '1.2rem' }}>MASTER BOQ REPORT TEMPLATE BUILDER</h2>
          <div style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
            Master Source: <strong style={{ color: '#e2e8f0' }}>{dataset.sourceFileName}</strong> · {dataset.payItemCount.toLocaleString()} priced pay items ·
            Recalculated Total: <strong style={{ color: '#6ee7b7' }}>₱ {dataset.recalculatedTotal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ·
            SHA-256 {dataset.sourceSha256Hash.slice(0, 12)}… · <em>Immutable read-only source (zero manual BOQ approvals)</em>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={applyDirectIndirectUnitCostHeading}
            style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid rgba(56,189,248,0.4)', background: 'rgba(15,23,42,0.85)', color: '#7dd3fc', fontWeight: 600, fontSize: '0.78rem', cursor: 'pointer' }}
          >
            Use &ldquo;UNIT COST (DIRECT+INDIRECT)&rdquo;
          </button>
          <button
            type="button"
            onClick={restoreOriginalPresentation}
            style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid rgba(148,163,184,0.35)', background: 'rgba(15,23,42,0.85)', color: '#cbd5e1', fontWeight: 600, fontSize: '0.78rem', cursor: 'pointer' }}
          >
            Restore Original BOQ View
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleExportXlsx()}
            title="Download current Draft Report as an Excel (.xlsx) workbook."
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#10b981', color: '#022c22', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            Export Excel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleExportPdf()}
            title="Download current Draft Report as a PDF document."
            style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid rgba(56,189,248,0.45)', background: 'rgba(14,116,144,0.3)', color: '#e0f2fe', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            Export PDF
          </button>
          {canShareProject && (
            <button
              type="button"
              disabled={busy}
              onClick={handleRequestFinalReportConfirmation}
              title={FINAL_REPORT_TOOLTIP}
              style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid rgba(168,85,247,0.5)', background: 'rgba(88,28,135,0.35)', color: '#f3e8ff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
            >
              Save Final Report
            </button>
          )}
        </div>
      </div>

      {/* Final Report Confirmation Dialog */}
      {confirmFinalReportOpen && (
        <div
          role="dialog"
          aria-label="Confirm Save Final Report"
          style={{
            marginBottom: '14px',
            padding: '14px 16px',
            borderRadius: '10px',
            background: 'rgba(88, 28, 135, 0.22)',
            border: '1px solid rgba(192, 132, 252, 0.55)',
          }}
        >
          <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#f3e8ff', marginBottom: '6px' }}>
            Confirm Save Final Report
          </div>
          <p style={{ margin: '0 0 10px', fontSize: '0.8rem', color: '#e9d5ff', lineHeight: 1.45 }}>
            {FINAL_REPORT_TOOLTIP}
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              value={finalReportTitle}
              onChange={(e) => setFinalReportTitle(e.target.value)}
              placeholder="Final Report Title"
              aria-label="Final Report Title"
              style={{ flex: 1, minWidth: '240px', padding: '6px 9px', borderRadius: '6px', border: '1px solid rgba(192,132,252,0.45)', background: '#0f172a', color: '#f8fafc', fontSize: '0.82rem' }}
            />
            <button
              type="button"
              disabled={busy || !finalReportTitle.trim()}
              onClick={handleConfirmIssueSnapshot}
              style={{ padding: '7px 14px', borderRadius: '6px', border: 'none', background: '#9333ea', color: '#ffffff', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              Confirm &amp; Save Final Report
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmFinalReportOpen(false)}
              style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.35)', background: '#1e293b', color: '#cbd5e1', fontSize: '0.8rem', cursor: 'pointer' }}
            >
              Cancel (Keep as Draft Report)
            </button>
          </div>
        </div>
      )}

      {/* Missing Official Contract Disclosure (Never Invents Authority) */}
      {projected.officialContractDisclosure && (
        <div role="status" style={{ marginBottom: '14px', padding: '10px 14px', borderRadius: '8px', background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#fde68a', fontSize: '0.82rem' }}>
          <strong>{projected.officialContractDisclosure}</strong> You can still configure, preview, save, and export read-only working report layouts below.
        </div>
      )}

      {/* Draft Report Accomplishment / Billing Disclosure */}
      {(config.purpose === 'ACCOMPLISHMENT_REPORT' || config.purpose === 'PROGRESS_BILLING_WORKING_COPY') && !projected.hasVerifiedProgressRecords && (
        <div role="status" style={{ marginBottom: '14px', padding: '10px 14px', borderRadius: '8px', background: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.35)', color: '#bae6fd', fontSize: '0.81rem' }}>
          <strong>Draft Report:</strong> No verified site accomplishment or prior billing certification records are posted yet. Accomplishment columns default to 0.00 (never invented). This Draft Report does NOT certify billing or authorize payment.
        </div>
      )}

      {/* 1. Purpose Selector */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '8px', marginBottom: '16px' }}>
        {PURPOSE_OPTIONS.map((p) => {
          const active = config.purpose === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPurpose(p.id)}
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: '8px',
                border: active ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                background: active ? 'rgba(56, 189, 248, 0.16)' : 'rgba(15, 23, 42, 0.7)',
                color: '#f8fafc',
                cursor: 'pointer',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{p.label}</div>
              <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: '3px' }}>{p.hint}</div>
            </button>
          );
        })}
      </div>

      {/* 2. Column Picker (Include/Exclude, Rename Heading, Reorder Left/Right) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 1fr) minmax(300px, 1.4fr)', gap: '14px', marginBottom: '16px' }}>
        <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.65)', border: '1px solid rgba(148,163,184,0.2)' }}>
          <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '8px' }}>Available Master &amp; Source Columns ({dataset.availableColumns.length})</div>
          <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'grid', gap: '5px', fontSize: '0.8rem' }}>
            {dataset.availableColumns.map((col) => {
              const checked = config.selectedColumns.includes(col.key);
              return (
                <label key={col.key} style={{ display: 'flex', alignItems: 'center', gap: '7px', cursor: 'pointer', color: checked ? '#f8fafc' : '#94a3b8' }}>
                  <input type="checkbox" checked={checked} onChange={() => toggleColumn(col.key)} />
                  <span>{col.defaultHeading}</span>
                  <span style={{ fontSize: '0.68rem', color: '#64748b' }}>({col.group})</span>
                </label>
              );
            })}
          </div>
        </div>

        <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.65)', border: '1px solid rgba(148,163,184,0.2)' }}>
          <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '4px' }}>Selected Output Columns — Rename, Reorder, Resize &amp; Freeze ({config.selectedColumns.length})</div>
          {(config.frozenColumns?.length ?? 0) > 0 && (
            <div style={{ fontSize: '0.72rem', color: '#7dd3fc', marginBottom: '6px' }}>
              Pinned columns ({config.frozenColumns?.length}) anchor contiguously to the left frozen pane identically in browser preview and Excel (.xlsx) exports.
            </div>
          )}
          <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'grid', gap: '6px' }}>
            {config.selectedColumns.map((key, idx) => {
              const def = dataset.availableColumns.find((c) => c.key === key);
              const calcDef = (config.calculatedColumns ?? []).find((c) => c.id === key);
              const label = def?.defaultHeading ?? calcDef?.heading;
              if (!label) return null;
              const isPinned = (config.frozenColumns ?? []).includes(key);
              const currentWidth = config.columnWidths?.[key] ?? (key === 'description' ? 280 : 130);
              return (
                <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '20px', fontSize: '0.74rem', color: '#64748b' }}>{idx + 1}.</span>
                  <input
                    type="text"
                    value={config.headingAliases[key] ?? label}
                    onChange={(e) => renameHeading(key, e.target.value)}
                    aria-label={`Heading for ${label}`}
                    style={{ flex: 1, padding: '4px 8px', borderRadius: '5px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', fontSize: '0.78rem' }}
                  />
                  <input
                    type="number"
                    min={80}
                    max={480}
                    step={10}
                    value={currentWidth}
                    onChange={(e) => updateColumnWidth(key, Number(e.target.value))}
                    title="Column width (px)"
                    aria-label={`Width for ${label}`}
                    style={{ width: '62px', padding: '3px 5px', borderRadius: '4px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#cbd5e1', fontSize: '0.74rem' }}
                  />
                  <button
                    type="button"
                    onClick={() => toggleFreezeColumn(key)}
                    title={isPinned ? 'Unfreeze column' : 'Freeze column'}
                    aria-label={`Freeze ${label}`}
                    style={{
                      padding: '3px 6px',
                      borderRadius: '4px',
                      border: isPinned ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.3)',
                      background: isPinned ? 'rgba(56,189,248,0.22)' : '#1e293b',
                      color: isPinned ? '#7dd3fc' : '#94a3b8',
                      fontSize: '0.72rem',
                      cursor: 'pointer',
                    }}
                  >
                    {isPinned ? 'Pinned' : 'Pin'}
                  </button>
                  <button type="button" onClick={() => moveColumn(key, -1)} disabled={idx === 0} aria-label={`Move ${label} left`} style={{ padding: '3px 7px', borderRadius: '4px', border: '1px solid rgba(148,163,184,0.3)', background: '#1e293b', color: '#e2e8f0', cursor: 'pointer' }}>&larr;</button>
                  <button type="button" onClick={() => moveColumn(key, 1)} disabled={idx === config.selectedColumns.length - 1} aria-label={`Move ${label} right`} style={{ padding: '3px 7px', borderRadius: '4px', border: '1px solid rgba(148,163,184,0.3)', background: '#1e293b', color: '#e2e8f0', cursor: 'pointer' }}>&rarr;</button>
                  {calcDef && (
                    <button type="button" onClick={() => removeCalculatedColumn(key)} aria-label={`Remove ${label}`} style={{ padding: '3px 6px', borderRadius: '4px', border: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.12)', color: '#fca5a5', cursor: 'pointer' }}>×</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Calculated Column Builder */}
      <details style={{ marginBottom: '14px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(2,6,23,0.55)', border: '1px solid rgba(148,163,184,0.2)' }}>
        <summary style={{ cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600, color: '#bae6fd' }}>
          Add Calculated Column ({(config.calculatedColumns ?? []).length} configured — zero-denominator protected)
        </summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px', fontSize: '0.78rem' }}>
          <input
            type="text"
            value={calcHeading}
            onChange={(e) => setCalcHeading(e.target.value)}
            placeholder="Column Heading (e.g. Balance Amount)"
            aria-label="Calculated column heading"
            style={{ padding: '5px 8px', borderRadius: '5px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', minWidth: '200px' }}
          />
          <select value={calcLeft} onChange={(e) => setCalcLeft(e.target.value)} aria-label="Left numeric column" style={{ padding: '5px 7px', borderRadius: '5px', background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' }}>
            {dataset.availableColumns.filter((c) => c.format !== 'text' && !c.key.startsWith('extra:')).map((c) => (
              <option key={c.key} value={c.key}>{c.defaultHeading}</option>
            ))}
          </select>
          <select value={calcOp} onChange={(e) => setCalcOp(e.target.value as SafeCalcOperator)} aria-label="Calculation operator" style={{ padding: '5px 7px', borderRadius: '5px', background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' }}>
            <option value="ADD">+</option>
            <option value="SUB">−</option>
            <option value="MUL">×</option>
            <option value="DIV_SAFE">÷ (zero-safe)</option>
          </select>
          <select value={calcRight} onChange={(e) => setCalcRight(e.target.value)} aria-label="Right numeric column" style={{ padding: '5px 7px', borderRadius: '5px', background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' }}>
            {dataset.availableColumns.filter((c) => c.format !== 'text' && !c.key.startsWith('extra:')).map((c) => (
              <option key={c.key} value={c.key}>{c.defaultHeading}</option>
            ))}
          </select>
          <select value={calcFormat} onChange={(e) => setCalcFormat(e.target.value as 'currency' | 'number' | 'percent')} aria-label="Calculated column format" style={{ padding: '5px 7px', borderRadius: '5px', background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' }}>
            <option value="currency">Currency (₱)</option>
            <option value="number">Number</option>
            <option value="percent">Percent (%)</option>
          </select>
          <button type="button" disabled={!calcHeading.trim()} onClick={handleAddCalculatedColumn} style={{ padding: '5px 12px', borderRadius: '5px', border: 'none', background: '#38bdf8', color: '#0f172a', fontWeight: 700, cursor: 'pointer' }}>
            + Add Column
          </button>
        </div>
      </details>

      {/* 3. Report Header, Row Filters & Persistent Saved Layouts */}
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px', fontSize: '0.8rem' }}>
        <input
          type="text"
          value={config.reportTitle}
          onChange={(e) => setConfig((p) => ({ ...p, reportTitle: e.target.value }))}
          placeholder="Report Title"
          aria-label="Report Title"
          style={{ padding: '6px 9px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', minWidth: '220px' }}
        />
        <input
          type="text"
          value={config.periodEnding}
          onChange={(e) => setConfig((p) => ({ ...p, periodEnding: e.target.value }))}
          placeholder="Period Ending (optional)"
          aria-label="Period Ending"
          style={{ padding: '6px 9px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', width: '165px' }}
        />
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <input type="checkbox" checked={config.includeHeadings} onChange={(e) => setConfig((p) => ({ ...p, includeHeadings: e.target.checked }))} /> Headings
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <input type="checkbox" checked={config.includeNotes} onChange={(e) => setConfig((p) => ({ ...p, includeNotes: e.target.checked }))} /> Notes
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <input type="checkbox" checked={config.includeSubtotals} onChange={(e) => setConfig((p) => ({ ...p, includeSubtotals: e.target.checked }))} /> Subtotals
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <input type="checkbox" checked={config.showSignatureBlock} onChange={(e) => setConfig((p) => ({ ...p, showSignatureBlock: e.target.checked }))} /> Signature Block
        </label>
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
          placeholder="Search item code, description, unit…"
          aria-label="Search BOQ rows"
          style={{ padding: '6px 9px', borderRadius: '6px', border: '1px solid rgba(56,189,248,0.35)', background: '#0f172a', color: '#f8fafc', minWidth: '210px' }}
        />
      </div>

      {/* Section Filter Chips */}
      {dataset.sections.length > 1 && (
        <details style={{ marginBottom: '14px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(2,6,23,0.55)', border: '1px solid rgba(148,163,184,0.2)' }}>
          <summary style={{ cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
            Filter by Sections / Groups ({config.selectedSections.length === 0 ? `All ${dataset.sections.length}` : `${config.selectedSections.length} selected`})
          </summary>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px', maxHeight: '130px', overflowY: 'auto' }}>
            {dataset.sections.map((sec) => {
              const sel = config.selectedSections.includes(sec);
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => toggleSection(sec)}
                  style={{
                    padding: '4px 8px',
                    borderRadius: '6px',
                    fontSize: '0.73rem',
                    border: sel ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                    background: sel ? 'rgba(56,189,248,0.2)' : '#0f172a',
                    color: '#e2e8f0',
                    cursor: 'pointer',
                  }}
                >
                  {sec}
                </button>
              );
            })}
          </div>
        </details>
      )}

      {/* Persistent Saved Templates Bar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px', padding: '10px 12px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.55)', border: '1px solid rgba(148,163,184,0.2)' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            value={layoutName}
            onChange={(e) => {
              setLayoutName(e.target.value);
              if (actionError && e.target.value.trim().length >= 2) setActionError(null);
            }}
            placeholder="Template Name (e.g. PGH Monthly Billing)"
            aria-label="Template Name"
            style={{ padding: '6px 9px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', fontSize: '0.8rem', minWidth: '240px' }}
          />
          <select
            value={sharingScope}
            onChange={(e) => setSharingScope(e.target.value as 'PRIVATE' | 'PROJECT_SHARED' | 'COMPANY_SHARED')}
            aria-label="Template sharing scope"
            title={SHARING_SCOPE_META[sharingScope].tooltip}
            style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', fontSize: '0.8rem' }}
          >
            {canManageCompanyTemplates && (
              <option value="COMPANY_SHARED" title={SHARING_SCOPE_META.COMPANY_SHARED.tooltip}>
                All Company Projects
              </option>
            )}
            {canShareProject && (
              <option value="PROJECT_SHARED" title={SHARING_SCOPE_META.PROJECT_SHARED.tooltip}>
                This Project&apos;s Team
              </option>
            )}
            <option value="PRIVATE" title={SHARING_SCOPE_META.PRIVATE.tooltip}>
              Only Me
            </option>
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveLayout('SAVE_LAYOUT')}
            style={{ padding: '6px 12px', borderRadius: '6px', border: 'none', background: '#0284c7', color: '#fff', fontWeight: 600, fontSize: '0.79rem', cursor: 'pointer' }}
          >
            {activeLayoutGroupId ? 'Save New Version' : 'Save Template'}
          </button>
          {activeLayoutId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveLayout('DUPLICATE_LAYOUT')}
              title="Creates a brand-new v1 copy of the currently open template."
              style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.35)', background: '#1e293b', color: '#e2e8f0', fontSize: '0.79rem', cursor: 'pointer' }}
            >
              Duplicate Template
            </button>
          )}
          {activeLayoutGroupId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setActiveLayoutGroupId(null);
                setActiveLayoutId(null);
                setLayoutName('');
                setActionError(null);
              }}
              style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.25)', background: 'transparent', color: '#94a3b8', fontSize: '0.76rem', cursor: 'pointer' }}
            >
              New Template
            </button>
          )}
          {(() => {
            const activeLayout = savedLayouts.find((l) => l.id === activeLayoutId);
            if (!activeLayout) return null;
            if (activeLayout.approval) {
              return (
                <span style={{ fontSize: '0.74rem', padding: '4px 8px', borderRadius: '6px', background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.4)' }}>
                  Approved v{activeLayout.versionNumber} ({activeLayout.approval.approvedByRole})
                </span>
              );
            }
            if (canApproveTemplates && !activeLayout.isOwnedByActor) {
              return (
                <button type="button" disabled={busy} onClick={handleApproveLayoutVersion} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid rgba(16,185,129,0.5)', background: 'rgba(6,95,70,0.45)', color: '#a7f3d0', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}>
                  Approve Template v{activeLayout.versionNumber}
                </button>
              );
            }
            return null;
          })()}
          {savedLayouts.length > 0 && (
            <select
              value={activeLayoutId ?? ''}
              onChange={(e) => {
                const found = savedLayouts.find((l) => l.id === e.target.value);
                if (found) {
                  setConfig(found.config);
                  setLayoutName(found.name);
                  setSharingScope(
                    found.sharingScope === 'COMPANY_SHARED'
                      ? 'COMPANY_SHARED'
                      : found.sharingScope === 'PROJECT_SHARED'
                        ? 'PROJECT_SHARED'
                        : 'PRIVATE'
                  );
                  setActiveLayoutGroupId(found.layoutGroupId);
                  setActiveLayoutId(found.id);
                  setActionError(null);
                  setPage(1);
                }
              }}
              aria-label="Open saved template"
              style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(56,189,248,0.45)', background: '#0f172a', color: '#7dd3fc', fontSize: '0.8rem' }}
            >
              <option value="">Open Saved Template ({savedLayouts.length})…</option>
              {savedLayouts.map((l) => {
                const tag =
                  l.sharingScope === 'COMPANY_SHARED'
                    ? SHARING_SCOPE_META.COMPANY_SHARED.shortTag
                    : l.sharingScope === 'PROJECT_SHARED'
                      ? SHARING_SCOPE_META.PROJECT_SHARED.shortTag
                      : SHARING_SCOPE_META.PRIVATE.shortTag;
                return (
                  <option key={l.id} value={l.id}>
                    {l.name} (v{l.versionNumber} · {tag}{l.approval ? ' · Approved' : ''})
                  </option>
                );
              })}
            </select>
          )}
        </div>
        <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
          <strong>{SHARING_SCOPE_META[sharingScope].label}:</strong> {SHARING_SCOPE_META[sharingScope].tooltip}
          {activeLayoutGroupId && (versionHistoryByGroup[activeLayoutGroupId]?.length ?? 0) > 1 && (
            <span style={{ marginLeft: '10px', color: '#7dd3fc' }}>
              · Version history: {versionHistoryByGroup[activeLayoutGroupId].map((v) => `v${v.versionNumber}`).join(' ← ')}
            </span>
          )}
        </div>
      </div>

      {issuedSnapshots.length > 0 && (
        <details style={{ marginBottom: '12px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(88,28,135,0.14)', border: '1px solid rgba(168,85,247,0.35)' }}>
          <summary style={{ cursor: 'pointer', fontSize: '0.8rem', fontWeight: 700, color: '#e9d5ff' }}>
            Saved Final Reports ({issuedSnapshots.length}) — Immutable Historical Snapshots
          </summary>
          <div style={{ marginTop: '8px', display: 'grid', gap: '6px', fontSize: '0.75rem', color: '#e2e8f0' }}>
            {issuedSnapshots.slice(0, 12).map((snap) => (
              <div key={snap.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '6px 8px', borderRadius: '6px', background: 'rgba(15,23,42,0.6)' }}>
                <div>
                  <strong>{snap.snapshotTitle}</strong> · {snap.rowCount ?? snap.payItemCount} rows · Total: ₱ {snap.contractTotal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Source SHA: <code>{snap.sourceSha256Hash.slice(0, 10)}</code> · Report SHA: <code>{snap.reportSha256.slice(0, 10)}</code>
                  {snap.templateVersionNumber ? ` · Template v${snap.templateVersionNumber}` : ''}
                  {snap.isCompleteSnapshot === false && (
                    <span style={{ marginLeft: '6px', color: '#fbbf24' }}>(Incomplete legacy record)</span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button type="button" disabled={busy || snap.isCompleteSnapshot === false} onClick={() => handleViewSnapshot(snap.id)} style={{ padding: '4px 8px', borderRadius: '5px', border: '1px solid rgba(56,189,248,0.45)', background: '#0f172a', color: '#7dd3fc', fontSize: '0.72rem', cursor: 'pointer' }}>
                    Inspect
                  </button>
                  <button type="button" disabled={busy || snap.isCompleteSnapshot === false} onClick={() => handleExportXlsx(snap.id)} style={{ padding: '4px 8px', borderRadius: '5px', border: '1px solid rgba(16,185,129,0.45)', background: '#022c22', color: '#a7f3d0', fontSize: '0.72rem', cursor: 'pointer' }}>
                    Export Excel
                  </button>
                  <button type="button" disabled={busy || snap.isCompleteSnapshot === false} onClick={() => handleExportPdf(snap.id)} style={{ padding: '4px 8px', borderRadius: '5px', border: '1px solid rgba(168,85,247,0.45)', background: '#1e1b4b', color: '#e9d5ff', fontSize: '0.72rem', cursor: 'pointer' }}>
                    Export PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
          {viewingSnapshot && (
            <div style={{ marginTop: '10px', padding: '10px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.85)', border: '1px solid rgba(192,132,252,0.4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <strong style={{ color: '#e9d5ff' }}>
                  Frozen Final Report Preview: {viewingSnapshot.snapshotTitle} ({viewingSnapshot.rowCount} rows · SHA {viewingSnapshot.reportSha256.slice(0, 12)})
                </strong>
                <button type="button" onClick={() => setViewingSnapshot(null)} style={{ padding: '2px 8px', borderRadius: '4px', border: '1px solid rgba(148,163,184,0.35)', background: 'transparent', color: '#cbd5e1', fontSize: '0.72rem', cursor: 'pointer' }}>
                  Close Preview
                </button>
              </div>
              <div style={{ overflowX: 'auto', maxHeight: '220px', overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.74rem' }}>
                  <thead>
                    <tr style={{ background: '#0f172a' }}>
                      {viewingSnapshot.columns.map((c) => (
                        <th key={c.key} style={{ padding: '5px 7px', textAlign: c.format === 'currency' || c.format === 'number' || c.format === 'percent' ? 'right' : 'left', borderBottom: '1px solid #334155' }}>
                          {c.heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {viewingSnapshot.rows.slice(0, 25).map((r) => (
                      <tr key={r.id} style={{ borderTop: '1px solid rgba(148,163,184,0.12)' }}>
                        {viewingSnapshot.columns.map((c) => (
                          <td key={c.key} style={{ padding: '4px 7px', textAlign: c.format === 'currency' || c.format === 'number' || c.format === 'percent' ? 'right' : 'left' }}>
                            {formatCellValue(r.values[c.key], c.format)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </details>
      )}

      {actionError && (
        <div role="alert" style={{ marginBottom: '12px', padding: '8px 12px', borderRadius: '6px', background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.45)', color: '#fecaca', fontSize: '0.8rem' }}>
          {actionError}
        </div>
      )}

      {notice && (
        <div role="status" style={{ marginBottom: '12px', padding: '8px 12px', borderRadius: '6px', background: 'rgba(16,185,129,0.14)', border: '1px solid rgba(16,185,129,0.4)', color: '#6ee7b7', fontSize: '0.8rem' }}>
          {notice}
        </div>
      )}

      {/* 4. Live Report Preview Table */}
      <div style={{ overflowX: 'auto', maxHeight: '460px', overflowY: 'auto', borderRadius: '8px', border: '1px solid rgba(148,163,184,0.22)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem', color: '#e2e8f0' }}>
          <thead>
            <tr style={{ background: '#020617', position: 'sticky', top: 0, zIndex: 2 }}>
              {projected.columns.map((c) => {
                const colWidth = c.widthPx ?? (c.key === 'description' ? 280 : 130);
                const isFrozen = Boolean(c.frozen);
                const leftPx = frozenLeftByKey[c.key] ?? 0;
                const isSorted = sortCol === c.key;
                return (
                  <th
                    key={c.key}
                    onClick={() => toggleSort(c.key)}
                    title="Click to sort column"
                    style={{
                      padding: '8px 9px',
                      minWidth: `${colWidth}px`,
                      width: `${colWidth}px`,
                      textAlign: c.format === 'currency' || c.format === 'number' || c.format === 'percent' ? 'right' : 'left',
                      borderBottom: '1px solid rgba(148,163,184,0.28)',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      userSelect: 'none',
                      ...(isFrozen ? { position: 'sticky', left: `${leftPx}px`, zIndex: 3, background: '#020617', borderRight: '1px solid rgba(56,189,248,0.3)' } : {}),
                    }}
                  >
                    {c.heading}{isSorted ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const isHeading = row.classification === 'HEADING' || row.classification === 'SUBHEADING';
              return (
                <tr key={row.id} style={{ borderTop: '1px solid rgba(148,163,184,0.12)', background: isHeading ? 'rgba(30,41,59,0.55)' : 'transparent', fontWeight: isHeading ? 700 : 400 }}>
                  {projected.columns.map((c) => {
                    const colWidth = c.widthPx ?? (c.key === 'description' ? 280 : 130);
                    const isFrozen = Boolean(c.frozen);
                    const leftPx = frozenLeftByKey[c.key] ?? 0;
                    return (
                      <td
                        key={c.key}
                        style={{
                          padding: '7px 9px',
                          minWidth: `${colWidth}px`,
                          width: `${colWidth}px`,
                          textAlign: c.format === 'currency' || c.format === 'number' || c.format === 'percent' ? 'right' : 'left',
                          whiteSpace: c.key === 'description' ? 'normal' : 'nowrap',
                          ...(isFrozen ? { position: 'sticky', left: `${leftPx}px`, zIndex: 1, background: isHeading ? '#1e293b' : '#0f172a', borderRight: '1px solid rgba(56,189,248,0.2)' } : {}),
                        }}
                      >
                        {formatCellValue(row.values[c.key], c.format)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: '#020617', fontWeight: 700 }}>
              {projected.columns.map((c) => {
                let txt = '';
                if (c.key === 'description') txt = `TOTAL PROJECT COST (${projected.totals.payItemCount.toLocaleString()} items)`;
                else if (c.key === 'finalLineAmount') txt = formatCellValue(projected.totals.contractTotal, 'currency');
                else if (c.key === 'weightedPct') txt = formatCellValue(projected.totals.weightedPctSum, 'percent');
                else if (c.key === 'previousAccomplishmentAmt') txt = formatCellValue(projected.totals.previousAccomplishmentTotal, 'currency');
                else if (c.key === 'thisPeriodAmt' || c.key === 'currentPeriodAmt') txt = formatCellValue(projected.totals.currentPeriodTotal, 'currency');
                else if (c.key === 'cumulativeAccomplishmentAmt') txt = formatCellValue(projected.totals.cumulativeAccomplishmentTotal, 'currency');
                else if (c.key === 'percentCompleted') txt = formatCellValue(projected.totals.overallPercentCompleted, 'percent');
                return (
                  <td key={c.key} style={{ padding: '9px', textAlign: c.format === 'currency' || c.format === 'percent' ? 'right' : 'left', borderTop: '1px solid rgba(148,163,184,0.35)', color: '#6ee7b7' }}>
                    {txt}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', fontSize: '0.78rem', color: '#94a3b8' }}>
          <span>Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredAndSortedRows.length)} of {filteredAndSortedRows.length.toLocaleString()} rows</span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button type="button" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} style={{ padding: '4px 9px', borderRadius: '5px', background: '#0f172a', color: '#e2e8f0', border: '1px solid rgba(148,163,184,0.3)' }}>Previous</button>
            <span>Page {safePage} / {totalPages}</span>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} style={{ padding: '4px 9px', borderRadius: '5px', background: '#0f172a', color: '#e2e8f0', border: '1px solid rgba(148,163,184,0.3)' }}>Next</button>
          </div>
        </div>
      )}

      {/* Phase D: Optional Source Input Mapping (Auto-Mapped by Default, Zero Item Approval) */}
      <details style={{ marginTop: '16px', padding: '12px 14px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.55)', border: '1px solid rgba(148,163,184,0.22)' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '0.84rem', color: '#cbd5e1' }}>
          Optional Source Input Mapping (Auto-Mapped — No Action Needed Unless Client Layout Is Unfamiliar)
        </summary>
        <p style={{ margin: '8px 0', fontSize: '0.78rem', color: '#94a3b8' }}>
          Input mapping controls how unfamiliar client columns map into ERP fields. It never alters original awarded quantities or rates and does not require item-by-item BOQ approval.
        </p>
        {inputMapping.map((sec) => (
          <div key={sec.sectionId} style={{ marginBottom: '8px', fontSize: '0.77rem' }}>
            <strong>Worksheet: {sec.sheetOrPageRef}</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
              {Object.entries(sec.headerMap).map(([colIdx, fieldId]) => (
                <span key={colIdx} style={{ padding: '2px 7px', borderRadius: '4px', background: 'rgba(56,189,248,0.12)', border: '1px solid rgba(56,189,248,0.3)', color: '#7dd3fc' }}>
                  Col {Number(colIdx) + 1} &rarr; {fieldId}
                </span>
              ))}
            </div>
          </div>
        ))}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginTop: '10px' }}>
          <input type="text" value={remapFrom} onChange={(e) => setRemapFrom(e.target.value)} placeholder="Source field key (e.g. estimated_direct_cost)" style={{ padding: '5px 8px', borderRadius: '5px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', fontSize: '0.78rem' }} />
          <span>&rarr;</span>
          <input type="text" value={remapTo} onChange={(e) => setRemapTo(e.target.value)} placeholder="Target canonical field (e.g. contract_line_amount)" style={{ padding: '5px 8px', borderRadius: '5px', border: '1px solid rgba(148,163,184,0.3)', background: '#0f172a', color: '#f8fafc', fontSize: '0.78rem' }} />
          <button type="button" disabled={busy || !remapFrom || !remapTo} onClick={handlePreviewRemap} style={{ padding: '5px 10px', borderRadius: '5px', border: 'none', background: '#38bdf8', color: '#0f172a', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}>
            Preview Recalculation
          </button>
        </div>
        {remapPreview && (
          <div style={{ marginTop: '8px', fontSize: '0.78rem', color: '#cbd5e1' }}>
            Before: {remapPreview.before.payItems} pay items, ₱ {remapPreview.before.recalculatedTotal.toLocaleString('en-PH', { minimumFractionDigits: 2 })} ({remapPreview.before.discrepancies} issues) &rarr; After: {remapPreview.after.payItems} pay items, ₱ {remapPreview.after.recalculatedTotal.toLocaleString('en-PH', { minimumFractionDigits: 2 })} ({remapPreview.after.discrepancies} issues)
          </div>
        )}
      </details>
    </section>
  );
}
