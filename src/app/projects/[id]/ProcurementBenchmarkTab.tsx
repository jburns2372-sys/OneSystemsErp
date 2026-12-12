'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  uploadProcurementBenchmark,
  importProcurementBenchmarkFromStoredDocument,
  lockProcurementBenchmark,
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
  comparison,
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
  comparison?: Awaited<ReturnType<typeof import("@/app/actions/mutations").compareRegisteredBenchmark>>;
  storedDocuments?: StoredBenchmarkDoc[];
}) {
  const router = useRouter();
  const [showSource,setShowSource] = useState(true);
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
      {comparison && <section style={{padding:16,border:'1px solid #64748b',borderRadius:12,marginBottom:16}}>
        <strong>{comparison.sheet} · {comparison.block || 'Selected pricing columns'}</strong>
        <p>Source lines ({comparison.items.length}) {money(comparison.amount)} · Worksheet total {comparison.footer === null ? 'Not detected' : money(comparison.footer)}</p>
        <p>Stored minus source {money(totalAmount-comparison.amount)} · {footerMatches ? 'Source sum matches worksheet' : 'Worksheet total unverified'}</p>
        {differs && <p role="alert" style={{color:'#fbbf24'}}>Review required. The stored benchmark differs from the workbook. Only the stored version feeds other modules.</p>}
        <button type="button" onClick={()=>setShowSource(!showSource)}>{showSource ? 'View stored rows' : 'Review workbook rows'}</button>
      </section>}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3>Procurement Benchmark (Forecast BOQ)</h3>
          <p style={{ color: 'var(--text-secondary)' }}>
            Stored items: {totalItems} | Stored amount: ₱{totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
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
              disabled={isLocking}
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
              🔒 Benchmark Locked (Protected)
            </span>
            <Link
              href={`/projects/${encodeURIComponent(projectId)}?tab=consolidation`}
              style={{ color: '#67e8f9', fontWeight: 700, fontSize: '0.88rem', textDecoration: 'none' }}
            >
              Open Master Materials List &rarr;
            </Link>
          </div>
        )}
      </div>

      <div className="table-scroll-container" style={{ overflow: 'auto', maxHeight: '600px', border: '1px solid #ccc', borderRadius: '8px' }}>
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .excel-table-wrapper table {
            border-collapse: separate;
            border-spacing: 0;
            width: 100%;
            color: #000;
            font-size: 0.85rem;
            background: #fff;
            table-layout: auto;
          }
          .excel-table-wrapper td, .excel-table-wrapper th {
            border: 1px solid #ccc;
            padding: 8px 10px;
            white-space: normal;
            word-wrap: break-word;
            vertical-align: top;
          }
          .excel-table-wrapper th {
            position: sticky;
            top: 0;
            background: #e0e0e0;
            font-weight: bold;
            z-index: 2;
            color: #000;
            text-align: left;
            box-shadow: 0 2px 2px rgba(0,0,0,0.1);
          }
        `,
          }}
        />
        <div className="excel-table-wrapper">
          <table>
            <caption style={{background:'#172033',color:'white',padding:10}}>{comparison && showSource ? 'Workbook preview · '+money(comparison.amount) : 'Stored benchmark · '+money(totalAmount)}</caption>
            <thead>
              <tr>
                <th style={{ width: '120px' }}>Item Code</th>
                <th>Description</th>
                <th style={{ width: '140px' }}>Category</th>
                <th style={{ textAlign: 'center', width: '80px' }}>Qty</th>
                <th style={{ textAlign: 'center', width: '80px' }}>Unit</th>
                <th style={{ textAlign: 'right', width: '140px' }}>Unit Cost</th>
                <th style={{ textAlign: 'right', width: '140px' }}>Total Cost</th>
              </tr>
            </thead>
            <tbody>
              {(comparison && showSource ? comparison.items.map(i=>({...i,id:'source-'+i.sourceRowNumber})) : items).map((item, index) => (
                <tr key={item.id || index}>
                  <td>{item.itemCode || '-'}</td>
                  <td>
                    <div style={{ fontWeight: '500' }}>{item.description}</div>
                  </td>
                  <td>{item.category || '-'}</td>
                  <td style={{ textAlign: 'center' }}>{item.quantity?.toLocaleString()}</td>
                  <td style={{ textAlign: 'center' }}>{item.unit}</td>
                  <td style={{ textAlign: 'right' }}>
                    {(item.unitCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                    {(item.totalCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
