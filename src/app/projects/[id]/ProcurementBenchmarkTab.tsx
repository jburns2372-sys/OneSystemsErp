'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  uploadProcurementBenchmark,
  importProcurementBenchmarkFromStoredDocument,
  previewContractorDirectCostUpload,
  previewStoredContractorDirectCost,
  validateProcurementBenchmarkAction,
  submitProcurementBenchmarkForApprovalAction,
  approveAndLockProcurementBenchmarkAction,
  unlockProcurementBenchmark,
  deleteProcurementBenchmark,
  type BenchmarkActionResult,
} from '@/app/actions/mutations';
import type { DirectCostPreviewResult } from '@/lib/uboq/procurement-benchmark-parser';
import { ErpStatusBadge, formatDateManila } from '@/components/erp';

interface StoredBenchmarkDoc {
  id: string;
  fileName: string;
  documentRole: string;
  byteSize: number;
  sha256Prefix: string;
  createdAt: string;
  processingStatus: string;
}

interface BenchmarkAuditEvent {
  id: string;
  actionType: string;
  userRole: string | null;
  remarks: string | null;
  createdAt: string;
}

export default function ProcurementBenchmarkTab({
  projectId,
  isLocked,
  items,
  totalItems,
  totalAmount,
  comparison,
  canUnlock,
  canApprove = true,
  storedDocuments = [],
  approvalHistory = [],
  hasMasterMaterials = false,
}: {
  projectId: string;
  isLocked: boolean;
  items: Array<{
    id?: string;
    itemCode?: string | null;
    description: string;
    category?: string | null;
    unit?: string | null;
    quantity?: number | null;
    unitCost?: number | null;
    totalCost?: number | null;
    status?: string | null;
  }>;
  totalItems: number;
  totalAmount: number;
  canUnlock?: boolean;
  canApprove?: boolean;
  comparison?: Awaited<ReturnType<typeof import('@/app/actions/mutations').compareRegisteredBenchmark>>;
  storedDocuments?: StoredBenchmarkDoc[];
  approvalHistory?: BenchmarkAuditEvent[];
  hasMasterMaterials?: boolean;
}) {
  const router = useRouter();

  const money = (n: number) =>
    Number(n || 0).toLocaleString('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const differs = Boolean(
    comparison &&
      (comparison.items.length !== totalItems ||
        Math.round(comparison.amount * 100) !== Math.round(totalAmount * 100))
  );
  const footerMatches = Boolean(
    comparison &&
      comparison.footer !== null &&
      Math.round(comparison.footer * 100) === Math.round(comparison.amount * 100)
  );

  // Derive current lifecycle stage from DB item statuses + lock flag
  const itemStatuses = new Set(items.map((it) => String(it.status || 'DRAFT').toUpperCase()));
  const lifecycleStage: 'EMPTY' | 'DRAFT' | 'VALIDATED' | 'FOR_APPROVAL' | 'LOCKED' = isLocked
    ? 'LOCKED'
    : items.length === 0
      ? 'EMPTY'
      : itemStatuses.has('FOR_APPROVAL')
        ? 'FOR_APPROVAL'
        : itemStatuses.has('VALIDATED')
          ? 'VALIDATED'
          : 'DRAFT';

  const [isUploading, setIsUploading] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [importingDocId, setImportingDocId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<DirectCostPreviewResult | null>(null);
  const [previewSourceDocId, setPreviewSourceDocId] = useState<string | null>(null);
  const [showReplacePanel, setShowReplacePanel] = useState(false);
  const [showAdminOverride, setShowAdminOverride] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastResult, setLastResult] = useState<BenchmarkActionResult | null>(null);

  const applyActionResult = (res: BenchmarkActionResult) => {
    setLastResult(res);
    if (res.ok) {
      setError('');
      setNotice(res.message);
      setPreviewData(null);
      setPreviewSourceDocId(null);
      setShowReplacePanel(false);
      router.refresh();
    } else {
      setNotice('');
      setError(`${res.message}${res.diagnosticRef ? ` [Ref: ${res.diagnosticRef}]` : ''}`);
    }
  };

  const handlePreviewFile = async (file: File | null) => {
    setSelectedFile(file);
    setPreviewSourceDocId(null);
    setPreviewData(null);
    if (!file) return;
    setIsPreviewing(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('projectId', projectId);
      fd.append('benchmarkFile', file);
      const res = await previewContractorDirectCostUpload(fd);
      if (res.ok && res.preview) {
        setPreviewData(res.preview);
        setNotice(res.message);
      } else {
        setError(res.message);
      }
    } catch {
      setError('Unable to preview the selected workbook.');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handlePreviewStored = async (doc: StoredBenchmarkDoc) => {
    setIsPreviewing(true);
    setError('');
    setNotice('');
    try {
      const res = await previewStoredContractorDirectCost(projectId, doc.id);
      if (res.ok && res.preview) {
        setPreviewData(res.preview);
        setPreviewSourceDocId(doc.id);
        setNotice(res.message);
      } else {
        setError(res.message);
      }
    } catch {
      setError('Unable to preview the vaulted document.');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsUploading(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData(e.currentTarget);
      formData.append('projectId', projectId);
      formData.append('physicalMaterialsOnly', 'true');
      const res = await uploadProcurementBenchmark(formData);
      applyActionResult(res);
      if (res.ok) {
        (e.target as HTMLFormElement).reset();
        setSelectedFile(null);
      }
    } catch {
      setError('Unable to upload the Contractor Direct Cost workbook. Prior valid benchmark records remain untouched.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleImportStored = async (doc: StoredBenchmarkDoc) => {
    setImportingDocId(doc.id);
    setError('');
    setNotice('');
    try {
      const res = await importProcurementBenchmarkFromStoredDocument(projectId, doc.id);
      applyActionResult(res);
    } catch {
      setError('Unable to extract the stored Contractor Direct Cost document. Original stored evidence remains intact.');
    } finally {
      setImportingDocId(null);
    }
  };

  const handleValidate = async () => {
    setBusyAction('validate');
    setError('');
    setNotice('');
    try {
      applyActionResult(await validateProcurementBenchmarkAction(projectId));
    } catch {
      setError('Unable to validate Procurement Benchmark.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitForApproval = async () => {
    setBusyAction('submit');
    setError('');
    setNotice('');
    try {
      applyActionResult(await submitProcurementBenchmarkForApprovalAction(projectId));
    } catch {
      setError('Unable to submit Procurement Benchmark for approval.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveAndLock = async () => {
    if (
      !confirm(
        'Approve and lock this Contractor Procurement Benchmark? Once locked, items become protected and the Master Materials List will be automatically generated and locked.'
      )
    ) {
      return;
    }
    setBusyAction('lock');
    setError('');
    setNotice('');
    try {
      applyActionResult(await approveAndLockProcurementBenchmarkAction(projectId));
    } catch {
      setError('Unable to approve and lock the Procurement Benchmark.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    if (!confirm('Delete draft Procurement Benchmark items? Locked or approved benchmarks are protected.')) return;
    setBusyAction('delete');
    setError('');
    setNotice('');
    try {
      applyActionResult(await deleteProcurementBenchmark(projectId));
    } catch {
      setError('Unable to delete draft Procurement Benchmark.');
    } finally {
      setBusyAction(null);
    }
  };

  const workflowSteps = [
    { id: 'upload', num: 1, label: 'Contractor Direct Cost', done: lifecycleStage !== 'EMPTY', active: lifecycleStage === 'EMPTY' },
    { id: 'validate', num: 2, label: 'Validate & Reconcile', done: ['VALIDATED', 'FOR_APPROVAL', 'LOCKED'].includes(lifecycleStage), active: lifecycleStage === 'DRAFT' },
    { id: 'submit', num: 3, label: 'Submit for Approval', done: ['FOR_APPROVAL', 'LOCKED'].includes(lifecycleStage), active: lifecycleStage === 'VALIDATED' },
    { id: 'lock', num: 4, label: 'Approve & Lock', done: lifecycleStage === 'LOCKED', active: lifecycleStage === 'FOR_APPROVAL' },
    { id: 'mml', num: 5, label: 'Master Materials List', done: lifecycleStage === 'LOCKED' && hasMasterMaterials, active: lifecycleStage === 'LOCKED' && !hasMasterMaterials },
  ];

  const renderWorkflowStepper = () => (
    <div
      data-testid="benchmark-lifecycle-stepper"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
        gap: '8px',
        marginBottom: '16px',
      }}
    >
      {workflowSteps.map((s) => (
        <div
          key={s.id}
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            border: s.done
              ? '1px solid rgba(16, 185, 129, 0.35)'
              : s.active
                ? '1px solid rgba(0, 240, 255, 0.45)'
                : '1px solid rgba(148, 163, 184, 0.18)',
            background: s.done
              ? 'rgba(16, 185, 129, 0.09)'
              : s.active
                ? 'rgba(0, 240, 255, 0.08)'
                : 'rgba(15, 23, 42, 0.5)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <span
            style={{
              width: '22px',
              height: '22px',
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.72rem',
              fontWeight: 800,
              flexShrink: 0,
              background: s.done ? '#10b981' : s.active ? '#00f0ff' : 'rgba(148, 163, 184, 0.2)',
              color: s.done || s.active ? '#020617' : '#94a3b8',
            }}
          >
            {s.done ? '✓' : s.num}
          </span>
          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: s.done ? '#6ee7b7' : s.active ? '#f8fafc' : '#94a3b8' }}>
            {s.label}
          </span>
        </div>
      ))}
    </div>
  );

  const renderFeedbackBanners = () => (
    <>
      {error && (
        <div role="alert" data-testid="benchmark-error-alert" className="erp-alert erp-alert-error" style={{ marginBottom: '14px' }}>
          <div>{error}</div>
          {lastResult?.discrepancies && lastResult.discrepancies.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: '18px', fontSize: '0.8rem' }}>
              {lastResult.discrepancies.slice(0, 6).map((d, idx) => (
                <li key={idx}>{d.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {notice && (
        <div role="status" data-testid="benchmark-notice-alert" className="erp-alert erp-alert-info" style={{ marginBottom: '14px', borderColor: 'rgba(16,185,129,0.45)', background: 'rgba(16,185,129,0.12)', color: '#a7f3d0' }}>
          <div>{notice}</div>
          {lastResult?.reconciliation && (
            <div style={{ marginTop: '6px', fontSize: '0.79rem', color: '#cbd5e1' }}>
              Awarded BOQ Cross-Check: {lastResult.reconciliation.matchedCount} matched / {lastResult.reconciliation.unmatchedCount} unmatched · Benchmark Materials Total: {money(lastResult.reconciliation.benchmarkTotal)}
              {lastResult.reconciliation.awardedTotal > 0
                ? ` · Awarded Selling Value: ${money(lastResult.reconciliation.awardedTotal)} (Spread: ${money(lastResult.reconciliation.variance)})`
                : ''}
            </div>
          )}
        </div>
      )}
    </>
  );

  const renderPreviewPanel = () => {
    if (!previewData) return null;
    return (
      <div
        data-testid="direct-cost-preview-panel"
        className="erp-card"
        style={{ marginBottom: '16px', borderColor: previewData.hasCriticalDiscrepancy ? 'rgba(239,68,68,0.5)' : 'rgba(56,189,248,0.45)' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h4 style={{ margin: 0, color: '#f8fafc', fontSize: '0.94rem' }}>
              Workbook Preview &amp; Cost-Layer Separation — {previewData.fileName}
            </h4>
            <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: '3px' }}>
              Sheet: <strong>{previewData.selectedSheet}</strong>
              {previewData.selectedBlockLabel ? ` · Block: ${previewData.selectedBlockLabel}` : ''} · Sheets scanned: {previewData.inspectedSheets.join(', ')} · SHA-256: <code>{previewData.sha256Hash.slice(0, 12)}…</code>
            </div>
          </div>
          <button type="button" onClick={() => setPreviewData(null)} className="erp-btn erp-btn-ghost erp-btn-xs">
            Close Preview
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)' }}>
            <div style={{ fontSize: '0.7rem', color: '#6ee7b7', textTransform: 'uppercase', fontWeight: 700 }}>Physical Materials ({previewData.materialItems.length})</div>
            <div style={{ fontSize: '1rem', fontWeight: 800, color: '#f8fafc', marginTop: '2px' }}>{money(previewData.materialSubtotal)}</div>
          </div>
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(148,163,184,0.08)', border: '1px solid rgba(148,163,184,0.2)' }}>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Separated Labor</div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#cbd5e1', marginTop: '2px' }}>{money(previewData.laborSubtotal)}</div>
          </div>
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(148,163,184,0.08)', border: '1px solid rgba(148,163,184,0.2)' }}>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Separated Equipment</div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#cbd5e1', marginTop: '2px' }}>{money(previewData.equipmentSubtotal)}</div>
          </div>
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(148,163,184,0.08)', border: '1px solid rgba(148,163,184,0.2)' }}>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Separated Indirects</div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#cbd5e1', marginTop: '2px' }}>{money(previewData.indirectSubtotal)}</div>
          </div>
        </div>

        {previewData.discrepancies.length > 0 && (
          <div className={`erp-alert ${previewData.hasCriticalDiscrepancy ? 'erp-alert-error' : 'erp-alert-warning'}`} style={{ fontSize: '0.8rem' }}>
            <div>
              <strong>{previewData.discrepancies.length} Validation Note(s) Detected:</strong>
              <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                {previewData.discrepancies.slice(0, 6).map((d, i) => (
                  <li key={i}>[{d.severity}] {d.message}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="erp-table-wrap">
          <div className="erp-table-scroll" style={{ maxHeight: '260px' }}>
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Material Description</th>
                  <th>Unit</th>
                  <th style={{ textAlign: 'right' }}>Qty</th>
                  <th style={{ textAlign: 'right' }}>Target Unit Cost</th>
                  <th style={{ textAlign: 'right' }}>Total Cost</th>
                  <th>Layer</th>
                </tr>
              </thead>
              <tbody>
                {previewData.materialItems.slice(0, 25).map((r, i) => (
                  <tr key={i}>
                    <td style={{ color: '#67e8f9', fontWeight: 700 }}>{r.itemCode || '—'}</td>
                    <td>{r.description}</td>
                    <td>{r.unit}</td>
                    <td style={{ textAlign: 'right' }}>{r.quantity.toLocaleString('en-PH')}</td>
                    <td style={{ textAlign: 'right' }}>{money(r.unitCost)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(r.totalCost)}</td>
                    <td><ErpStatusBadge label="MATERIAL" tone="success" size="xs" /></td>
                  </tr>
                ))}
                {previewData.nonMaterialItems.slice(0, 8).map((r, i) => (
                  <tr key={`nm-${i}`} style={{ opacity: 0.7 }}>
                    <td>{r.itemCode || '—'}</td>
                    <td>{r.description}</td>
                    <td>{r.unit}</td>
                    <td style={{ textAlign: 'right' }}>{r.quantity.toLocaleString('en-PH')}</td>
                    <td style={{ textAlign: 'right' }}>{money(r.unitCost)}</td>
                    <td style={{ textAlign: 'right' }}>{money(r.totalCost)}</td>
                    <td><ErpStatusBadge label={`EXCLUDED (${r.resourceLayer})`} tone="neutral" size="xs" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {previewSourceDocId && !isLocked && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              disabled={previewData.hasCriticalDiscrepancy || importingDocId !== null}
              onClick={() => {
                const doc = storedDocuments.find((d) => d.id === previewSourceDocId);
                if (doc) handleImportStored(doc);
              }}
              className="erp-btn erp-btn-primary erp-btn-sm"
            >
              {importingDocId ? 'Importing…' : `Import ${previewData.materialItems.length} Physical Materials to Benchmark`}
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderUploadAndVaultPanel = () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: '16px', marginBottom: '18px' }}>
      <div className="erp-card" data-testid="contractor-direct-cost-upload-panel">
        <div>
          <h4 style={{ margin: 0, color: '#f8fafc', fontSize: '0.96rem' }}>Upload Contractor Direct Cost Estimate</h4>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '0.82rem', lineHeight: 1.45 }}>
            Upload your contractor direct cost / target materials workbook (<code>.xlsx</code>, <code>.xls</code>, <code>.csv</code>). Physical materials are automatically separated from labor, equipment, indirects, and client selling prices.
          </p>
        </div>
        <form onSubmit={handleUpload} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <input
            type="file"
            name="benchmarkFile"
            accept=".xlsx,.xls,.csv"
            required
            onChange={(e) => handlePreviewFile(e.target.files?.[0] || null)}
            className="input-field"
            style={{ padding: '9px' }}
          />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="submit"
              className="erp-btn erp-btn-primary erp-btn-sm"
              disabled={isUploading || importingDocId !== null || isPreviewing || Boolean(previewData?.hasCriticalDiscrepancy)}
              data-testid="btn-upload-contractor-direct-cost"
            >
              {isUploading ? 'Validating & Importing…' : isPreviewing ? 'Inspecting Workbook…' : 'Upload Contractor Direct Cost Estimate'}
            </button>
            {selectedFile && !previewData && (
              <button
                type="button"
                onClick={() => handlePreviewFile(selectedFile)}
                className="erp-btn erp-btn-secondary erp-btn-sm"
              >
                Preview Mapping
              </button>
            )}
          </div>
        </form>
      </div>

      {storedDocuments.length > 0 && (
        <div className="erp-card" data-testid="stored-benchmark-documents-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div>
              <h4 style={{ margin: 0, color: '#f8fafc', fontSize: '0.96rem' }}>Select Existing Vaulted Cost Estimate</h4>
              <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Preview and extract directly from immutable workbooks already stored in this project’s Document Vault.
              </p>
            </div>
            <Link href={`/projects/${encodeURIComponent(projectId)}/documents`} style={{ color: '#67e8f9', fontSize: '0.78rem', fontWeight: 600, textDecoration: 'none' }}>
              Open Vault →
            </Link>
          </div>

          <div style={{ display: 'grid', gap: '8px', maxHeight: '220px', overflowY: 'auto' }}>
            {storedDocuments.map((doc) => (
              <div
                key={doc.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  background: 'rgba(15, 23, 42, 0.7)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: '#f8fafc', fontSize: '0.84rem' }}>{doc.fileName}</div>
                  <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
                    {doc.documentRole} · {(doc.byteSize / 1024).toFixed(1)} KB · SHA-256 {doc.sha256Prefix}…
                  </div>
                </div>
                {!isLocked && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      disabled={isPreviewing}
                      onClick={() => handlePreviewStored(doc)}
                      className="erp-btn erp-btn-secondary erp-btn-xs"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      disabled={importingDocId !== null || isUploading}
                      onClick={() => handleImportStored(doc)}
                      className="erp-btn erp-btn-primary erp-btn-xs"
                    >
                      {importingDocId === doc.id ? 'Importing…' : 'Use Workbook'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // Stage 0: No benchmark items uploaded yet
  if (items.length === 0) {
    return (
      <div data-testid="procurement-benchmark-empty-workflow">
        {renderWorkflowStepper()}
        {renderFeedbackBanners()}
        {renderPreviewPanel()}
        {renderUploadAndVaultPanel()}
      </div>
    );
  }

  return (
    <div data-testid="procurement-benchmark-workspace">
      {renderWorkflowStepper()}
      {renderFeedbackBanners()}
      {renderPreviewPanel()}

      {/* Stage-Adaptive Summary & Action Header */}
      {isLocked ? (
        <div
          data-testid="benchmark-locked-summary-card"
          className="erp-card"
          style={{ marginBottom: '16px', borderColor: 'rgba(16, 185, 129, 0.38)' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#f8fafc' }}>Contractor Procurement Benchmark</h3>
                <ErpStatusBadge label="APPROVED & LOCKED" tone="success" size="xs" />
              </div>
              <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '0.83rem' }}>
                Authoritative baseline for physical materials procurement ({totalItems} materials · {money(totalAmount)}). Original Agency Direct Estimate remains preserved as a separate reference layer.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <Link
                href={`/projects/${encodeURIComponent(projectId)}?tab=consolidation`}
                className="erp-btn erp-btn-primary erp-btn-sm"
                data-testid="btn-open-master-materials-from-benchmark"
              >
                Open Master Materials List →
              </Link>
              <Link
                href={`/projects/${encodeURIComponent(projectId)}/documents`}
                className="erp-btn erp-btn-secondary erp-btn-sm"
              >
                Source Documents
              </Link>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px', marginTop: '4px' }}>
            <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.65)', border: '1px solid rgba(148, 163, 184, 0.18)' }}>
              <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Approved Materials Budget</div>
              <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#34d399', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>{money(totalAmount)}</div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>{totalItems} locked physical materials</div>
            </div>

            <div
              data-testid="benchmark-source-verification-box"
              style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.65)', border: '1px solid rgba(148, 163, 184, 0.18)' }}
            >
              <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Original Source Workbook</div>
              {comparison ? (
                <>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#67e8f9', marginTop: '3px' }}>
                    {comparison.fileName}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: differs ? '#fbbf24' : '#6ee7b7', marginTop: '2px' }}>
                    {differs
                      ? `Vault verified (${comparison.sha256Prefix}…) · Sheet "${comparison.sheet}" (${comparison.items.length} rows)`
                      : `SHA-256 Verified (${comparison.sha256Prefix}…) · Exact match (${comparison.sheet})`}
                  </div>
                </>
              ) : storedDocuments.length > 0 ? (
                <>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#e2e8f0', marginTop: '3px' }}>
                    {storedDocuments[0].fileName}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>
                    Stored in Vault (SHA-256 {storedDocuments[0].sha256Prefix}…)
                  </div>
                </>
              ) : (
                <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '4px' }}>
                  Stored baseline amounts locked (no external spreadsheet linked)
                </div>
              )}
            </div>

            <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.65)', border: '1px solid rgba(148, 163, 184, 0.18)' }}>
              <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Approval &amp; Sync History</div>
              {approvalHistory.length > 0 ? (
                <div style={{ fontSize: '0.76rem', color: '#cbd5e1', marginTop: '3px', lineHeight: 1.4 }}>
                  <div><strong>{approvalHistory[0].actionType.replace(/_/g, ' ')}</strong></div>
                  <div style={{ color: '#94a3b8' }}>
                    {approvalHistory[0].userRole || 'Authorized Approver'} · {formatDateManila(approvalHistory[0].createdAt, true)}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: '0.76rem', color: '#6ee7b7', marginTop: '4px' }}>
                  Approved &amp; synchronized with Master Materials List
                </div>
              )}
            </div>
          </div>

          {canUnlock && (
            <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(148, 163, 184, 0.14)' }}>
              <button
                type="button"
                onClick={() => setShowAdminOverride((v) => !v)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: '0.75rem', cursor: 'pointer', padding: 0 }}
              >
                {showAdminOverride ? '▾ Hide Admin Governance Override' : '▸ Admin Governance Override (Restricted)'}
              </button>
              {showAdminOverride && (
                <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', padding: '8px 12px', borderRadius: '8px', background: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.3)' }}>
                  <span style={{ fontSize: '0.76rem', color: '#fde68a' }}>
                    Unlocking a locked benchmark is restricted to System Administrators and blocked once MRFs, POs, or commitments exist.
                  </span>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    className="erp-btn erp-btn-danger erp-btn-xs"
                    onClick={async () => {
                      if (!confirm('Unlock this Procurement Benchmark? Linked materials and history remain protected.')) return;
                      setBusyAction('unlock');
                      setNotice('');
                      setError('');
                      try {
                        applyActionResult(await unlockProcurementBenchmark(projectId));
                      } catch {
                        setError('Unable to unlock the benchmark.');
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                  >
                    {busyAction === 'unlock' ? 'Unlocking…' : 'Governed Admin Unlock'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="erp-card" style={{ marginBottom: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#f8fafc' }}>Contractor Procurement Benchmark</h3>
                  <ErpStatusBadge
                    label={lifecycleStage.replace('_', ' ')}
                    tone={lifecycleStage === 'FOR_APPROVAL' ? 'info' : lifecycleStage === 'VALIDATED' ? 'success' : 'warning'}
                    size="xs"
                  />
                </div>
                <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>
                  {totalItems} physical material item(s) · Total Target Budget: <strong style={{ color: '#34d399' }}>{money(totalAmount)}</strong>
                  {comparison ? ` · Source Workbook Verified: ${comparison.fileName} (${comparison.sheet})` : ''}
                </p>
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setShowReplacePanel((v) => !v)}
                  className="erp-btn erp-btn-secondary erp-btn-sm"
                >
                  {showReplacePanel ? 'Hide Upload Panel' : 'Upload / Replace Direct Cost'}
                </button>
                {lifecycleStage === 'DRAFT' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleValidate}
                    className="erp-btn erp-btn-primary erp-btn-sm"
                    data-testid="btn-validate-benchmark"
                  >
                    {busyAction === 'validate' ? 'Validating…' : 'Validate Benchmark'}
                  </button>
                )}
                {lifecycleStage === 'VALIDATED' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleSubmitForApproval}
                    className="erp-btn erp-btn-primary erp-btn-sm"
                    data-testid="btn-submit-benchmark"
                  >
                    {busyAction === 'submit' ? 'Submitting…' : 'Submit for Approval'}
                  </button>
                )}
                {(lifecycleStage === 'FOR_APPROVAL' || lifecycleStage === 'VALIDATED') && canApprove && (
                  <button
                    type="button"
                    disabled={busyAction !== null || (Boolean(comparison) && comparison?.footer !== null && !footerMatches)}
                    onClick={handleApproveAndLock}
                    className="erp-btn erp-btn-primary erp-btn-sm"
                    data-testid="btn-approve-lock-benchmark"
                  >
                    {busyAction === 'lock' ? 'Approving & Generating MML…' : 'Approve & Lock (Auto-Generate MML)'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleDelete}
                  className="erp-btn erp-btn-danger erp-btn-sm"
                >
                  Delete Draft
                </button>
              </div>
            </div>
          </div>

          {showReplacePanel && renderUploadAndVaultPanel()}
        </>
      )}

      <div className="erp-table-wrap" data-testid="procurement-benchmark-table-wrap">
        <div className="erp-table-scroll" style={{ maxHeight: '600px' }}>
          <table className="erp-table" data-testid="procurement-benchmark-table">
            <thead>
              <tr>
                <th style={{ width: '120px' }}>Item Code</th>
                <th>Description</th>
                <th style={{ width: '150px' }}>Category</th>
                <th style={{ textAlign: 'right', width: '96px' }}>Qty</th>
                <th style={{ textAlign: 'center', width: '90px' }}>Unit</th>
                <th style={{ textAlign: 'right', width: '140px' }}>Target Unit Cost</th>
                <th style={{ textAlign: 'right', width: '150px' }}>Total Cost (PHP)</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={item.id || index}>
                  <td style={{ fontWeight: 700, color: '#67e8f9', whiteSpace: 'nowrap' }}>{item.itemCode || '—'}</td>
                  <td>
                    <div style={{ fontWeight: 500, color: '#f8fafc' }}>{item.description}</div>
                  </td>
                  <td style={{ color: '#cbd5e1' }}>{item.category || '—'}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {item.quantity != null ? item.quantity.toLocaleString('en-PH') : '—'}
                  </td>
                  <td style={{ textAlign: 'center', color: '#94a3b8' }}>{item.unit || '—'}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {money(item.unitCost || 0)}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: '#f8fafc' }}>
                    {money(item.totalCost || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={6} style={{ textAlign: 'right' }}>
                  Total Approved Contractor Benchmark ({totalItems} items · Quantities not summed across mixed UOMs)
                </td>
                <td style={{ textAlign: 'right', color: '#34d399', whiteSpace: 'nowrap' }}>
                  {money(totalAmount)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
