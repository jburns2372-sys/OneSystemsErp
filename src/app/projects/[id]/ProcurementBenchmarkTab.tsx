'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  uploadProcurementBenchmark,
  importProcurementBenchmarkFromStoredDocument,
  lockProcurementBenchmark, unlockProcurementBenchmark,
  deleteProcurementBenchmark,
  type BenchmarkActionResult,
} from '@/app/actions/mutations';

interface StoredBenchmarkDoc {
  id: string;
  fileName: string;
  documentRole: string;
  byteSize: number;
  sha256Prefix: string;
  createdAt: string;
  processingStatus: string;
}

export default function ProcurementBenchmarkTab({
  projectId,
  isLocked,
  items,
  totalItems,
  totalAmount,
  comparison, canUnlock,
  storedDocuments = [],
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
  }>;
  totalItems: number;
  totalAmount: number;
  canUnlock?: boolean;
  comparison?: Awaited<ReturnType<typeof import("@/app/actions/mutations").compareRegisteredBenchmark>>;
  storedDocuments?: StoredBenchmarkDoc[];
}) {
  const router = useRouter();

  const money = (n:number) => n.toLocaleString('en-PH',{style:'currency',currency:'PHP'});
  const differs = comparison && (comparison.items.length !== totalItems ||
    Math.round(comparison.amount*100) !== Math.round(totalAmount*100));
  const footerMatches = comparison && comparison.footer !== null && Math.round(comparison.footer*100) === Math.round(comparison.amount*100);
  const [isUploading, setIsUploading] = useState(false);
  const [importingDocId, setImportingDocId] = useState<string | null>(null);
  const [isLocking, setIsLocking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastResult, setLastResult] = useState<BenchmarkActionResult | null>(null);

  const applyActionResult = (res: BenchmarkActionResult) => {
    setLastResult(res);
    if (res.ok) {
      setError('');
      setNotice(res.message);
      router.refresh();
    } else {
      setNotice('');
      setError(`${res.message}${res.diagnosticRef ? ` [Ref: ${res.diagnosticRef}]` : ''}`);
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
      const res = await uploadProcurementBenchmark(formData);
      applyActionResult(res);
      if (res.ok) (e.target as HTMLFormElement).reset();
    } catch {
      setError('Unable to upload the Procurement Benchmark file. Prior valid benchmark records remain untouched.');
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
      setError('Unable to extract the stored Procurement Benchmark document. Original stored evidence remains intact.');
    } finally {
      setImportingDocId(null);
    }
  };

  const handleLock = async () => {
    if (
      confirm(
        'Lock this Procurement Benchmark? Once locked, items are protected from overwrite and ready for Master Materials List consolidation.'
      )
    ) {
      setIsLocking(true);
      setError('');
      setNotice('');
      try {
        const res = await lockProcurementBenchmark(projectId);
        applyActionResult(res);
      } catch {
        setError('Unable to lock the Procurement Benchmark.');
      } finally {
        setIsLocking(false);
      }
    }
  };

  const handleDelete = async () => {
    if (confirm('Delete draft Procurement Benchmark items? Locked or approved benchmarks are protected.')) {
      setError('');
      setNotice('');
      try {
        const res = await deleteProcurementBenchmark(projectId);
        applyActionResult(res);
      } catch {
        setError('Unable to delete the Procurement Benchmark.');
      }
    }
  };

  const renderStoredDocsPanel = () => {
    if (storedDocuments.length === 0) return null;
    return (
      <div
        data-testid="stored-benchmark-documents-panel"
        style={{
          padding: '18px 20px',
          border: '1px solid rgba(56, 189, 248, 0.4)',
          borderRadius: '12px',
          background: 'rgba(15, 23, 42, 0.72)',
          marginBottom: '20px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
          <div>
            <h4 style={{ margin: 0, color: '#f8fafc' }}>Stored in Document Register (No Duplicate Upload Needed)</h4>
            <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#94a3b8' }}>
              Extract and verify benchmark lines directly from the immutable original already stored in this project’s Document Register.
            </p>
          </div>
          <Link href={`/projects/${encodeURIComponent(projectId)}/documents`} style={{ color: '#67e8f9', fontSize: '0.84rem', fontWeight: 600 }}>
            Open Document Register &rarr;
          </Link>
        </div>

        <div style={{ display: 'grid', gap: '10px' }}>
          {storedDocuments.map((doc) => (
            <div
              key={doc.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '12px 14px',
                borderRadius: '8px',
                background: 'rgba(30, 41, 59, 0.85)',
                border: '1px solid #334155',
              }}
            >
              <div>
                <div style={{ fontWeight: 600, color: '#f8fafc', fontSize: '0.9rem' }}>{doc.fileName}</div>
                <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                  {doc.documentRole} &middot; {(doc.byteSize / 1024).toFixed(1)} KB &middot; SHA-256 {doc.sha256Prefix}&hellip; &middot; Status: {doc.processingStatus}
                </div>
              </div>
              {!isLocked && (
                <button
                  type="button"
                  disabled={importingDocId !== null || isUploading}
                  onClick={() => handleImportStored(doc)}
                  className="btn-primary"
                  style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                >
                  {importingDocId === doc.id ? 'Extracting & Validating…' : 'Extract & Import from Register'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderFeedbackBanners = () => (
    <>
      {error && (
        <div
          role="alert"
          style={{
            color: '#fca5a5',
            marginBottom: '16px',
            padding: '12px 14px',
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.4)',
            borderRadius: '8px',
            fontSize: '0.88rem',
          }}
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          style={{
            color: '#a7f3d0',
            marginBottom: '16px',
            padding: '12px 14px',
            background: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            borderRadius: '8px',
            fontSize: '0.88rem',
          }}
        >
          <div>{notice}</div>
          {lastResult?.reconciliation && (
            <div style={{ marginTop: '6px', fontSize: '0.8rem', color: '#cbd5e1' }}>
              BOQ Cross-Check: {lastResult.reconciliation.matchedCount} matched / {lastResult.reconciliation.unmatchedCount} unmatched · Benchmark Total: ₱{lastResult.reconciliation.benchmarkTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {lastResult.reconciliation.awardedTotal > 0
                ? ` · Awarded BOQ Total: ₱${lastResult.reconciliation.awardedTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Spread: ₱${lastResult.reconciliation.variance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
                : ''}
            </div>
          )}
        </div>
      )}
    </>
  );

  if (items.length === 0) {
    return (
      <div style={{ maxWidth: '820px', margin: '0 auto' }}>
        {renderFeedbackBanners()}
        {renderStoredDocsPanel()}

        <div style={{ padding: '28px 32px', border: '1px solid var(--glass-border)', borderRadius: '12px', background: 'rgba(0, 0, 0, 0.2)' }}>
          <h3 style={{ marginBottom: '10px' }}>Upload Procurement Benchmark (Forecast BOQ)</h3>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '22px', fontSize: '0.9rem' }}>
            Or upload a spreadsheet (.xlsx, .xls, .csv) directly. All rows are validated atomically before persistence, and contractual VAT settings and awarded contract values are never altered.
          </p>

          <form onSubmit={handleUpload} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>Benchmark Spreadsheet (.xlsx, .xls, .csv)</label>
              <input
                type="file"
                name="benchmarkFile"
                accept=".xlsx,.xls,.csv"
                required
                className="input-field"
                style={{ padding: '10px' }}
              />
            </div>
            <button
              type="submit"
              className="btn-primary"
              disabled={isUploading || importingDocId !== null}
              style={{ padding: '12px', fontSize: '1rem' }}
            >
              {isUploading ? 'Validating & Importing Atomically…' : 'Upload & Validate Benchmark File'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div>
      {renderFeedbackBanners()}
      {!isLocked && renderStoredDocsPanel()}
      {comparison === null && <p role="status">Workbook comparison unavailable. Displaying stored amounts only.</p>}
      {comparison && (differs || (comparison.footer!==null && !footerMatches)) && <p role="alert">Workbook reconciliation required before locking.</p>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3>Procurement Benchmark (Forecast BOQ)</h3>
          <p style={{ color: 'var(--text-secondary)' }}>
            {totalItems} items · {differs ? 'Reconciliation required' : money(totalAmount)}
          </p>
        </div>

        {!isLocked && (
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>Verify extracted benchmark items before locking.</span>
            <button
              type="button"
              onClick={handleDelete}
              className="btn-primary"
              style={{ backgroundColor: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
            >
              Delete Draft Benchmark
            </button>
            <button
              type="button"
              onClick={handleLock}
              disabled={isLocking || !!differs || (!!comparison && comparison.footer!==null && !footerMatches)}
              className="btn-primary"
              style={{ backgroundColor: '#00cc66', borderColor: '#00cc66' }}
            >
              {isLocking ? 'Locking…' : 'Lock Procurement Benchmark'}
            </button>
          </div>
        )}

        {isLocked && (
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span
              style={{
                backgroundColor: 'rgba(0, 255, 128, 0.1)',
                color: '#00ff80',
                padding: '6px 12px',
                borderRadius: '4px',
                fontWeight: 'bold',
                border: '1px solid rgba(0, 255, 128, 0.3)',
              }}
            >
              🔒 Benchmark locked
            </span>
            {canUnlock && <button type="button" disabled={isLocking} onClick={async()=>{
              if(!confirm('Unlock this benchmark? Linked materials and history remain protected.')) return;
              setIsLocking(true); setNotice(''); setError('');
              try { applyActionResult(await unlockProcurementBenchmark(projectId)); }
              catch { setError('Unable to unlock the benchmark.'); }
              finally { setIsLocking(false); }
            }}>Unlock Benchmark</button>}
            <Link
              href={`/projects/${encodeURIComponent(projectId)}?tab=consolidation`}
              style={{ color: '#67e8f9', fontWeight: 700, fontSize: '0.88rem', textDecoration: 'none' }}
            >
              Open Master Materials List &rarr;
            </Link>
          </div>
        )}
      </div>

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
