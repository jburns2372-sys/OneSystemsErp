'use client';

import { useState, useRef } from 'react';
import { ErpStatusBadge } from '@/components/erp';

export default function TemplateUploadCenter({ projectId }: { projectId: string }) {
  const [activeTab, setActiveTab] = useState<'preview' | 'data'>('preview');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'extracting' | 'validating' | 'ready'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [extractedData, setExtractedData] = useState<{ sections: any[]; items: any[] } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setUploadFile(e.target.files[0]);
      setErrorMsg(null);
    }
  };

  const handleUploadAndProcess = async () => {
    if (!uploadFile) return;
    setErrorMsg(null);
    try {
      setUploadStatus('uploading');
      const formData = new FormData();
      formData.append('file', uploadFile);

      const uploadRes = await fetch(`/api/projects/${projectId}/pow-boq/upload-original`, {
        method: 'POST',
        body: formData,
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok) throw new Error(uploadData.error || 'Upload failed');

      const newUploadId = uploadData.uploadId;
      setOriginalUrl(uploadData.file?.storagePath || null);

      setUploadStatus('extracting');
      const extractRes = await fetch(`/api/projects/${projectId}/pow-boq/${newUploadId}/extract`, { method: 'POST' });
      if (!extractRes.ok) throw new Error('Extraction failed');

      const dataRes = await fetch(`/api/projects/${projectId}/pow-boq/${newUploadId}/extracted-data`);
      const dataJson = await dataRes.json();
      if (dataRes.ok) {
        setExtractedData(dataJson);
      }

      setUploadStatus('ready');
      setActiveTab('data');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Upload and extraction failed.');
      setUploadStatus('idle');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', width: '100%' }}>
      <section className="erp-form-section">
        <div className="erp-form-section-header">
          <div>
            <h2 className="erp-form-section-title">Standard Template Upload Center</h2>
            <p className="erp-form-section-subtitle">
              Select a Master POW &amp; BOQ Excel file (.xlsx). Original formatting is vaulted separately from structured BOQ line extraction.
            </p>
          </div>
          {uploadStatus === 'ready' && <ErpStatusBadge label="EXTRACTED" tone="success" size="xs" />}
        </div>

        {errorMsg && (
          <div className="erp-alert erp-alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px',
            padding: '16px',
            borderRadius: '10px',
            background: '#090d16',
            border: '1px dashed rgba(148, 163, 184, 0.35)',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
            <span style={{ fontSize: '0.86rem', fontWeight: 600, color: '#f8fafc' }}>
              {uploadFile ? uploadFile.name : 'No .xlsx template file selected'}
            </span>
            <span style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
              {uploadFile
                ? `${(uploadFile.size / 1024).toFixed(1)} KB · Ready to upload and extract`
                : 'Choose an Excel workbook (.xlsx) containing Program of Works / BOQ schedules'}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <input
              type="file"
              accept=".xlsx"
              onChange={handleFileChange}
              style={{ display: 'none' }}
              ref={fileInputRef}
            />
            <button
              type="button"
              className="erp-btn erp-btn-secondary erp-btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadStatus !== 'idle' && uploadStatus !== 'ready'}
            >
              {uploadFile ? 'Change .xlsx File' : 'Select .xlsx Template'}
            </button>

            <button
              type="button"
              className="erp-btn erp-btn-primary erp-btn-sm"
              onClick={handleUploadAndProcess}
              disabled={!uploadFile || (uploadStatus !== 'idle' && uploadStatus !== 'ready')}
            >
              {uploadStatus === 'idle' || uploadStatus === 'ready'
                ? 'Upload & Process'
                : `Processing (${uploadStatus})...`}
            </button>
          </div>
        </div>
      </section>

      {uploadStatus === 'ready' && (
        <section className="erp-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ display: 'flex', borderBottom: '1px solid var(--glass-border)' }}>
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              style={{
                flex: 1,
                padding: '12px 16px',
                background: activeTab === 'preview' ? 'rgba(56, 189, 248, 0.1)' : 'transparent',
                border: 'none',
                borderBottom: activeTab === 'preview' ? '2px solid #38bdf8' : '2px solid transparent',
                color: activeTab === 'preview' ? '#67e8f9' : '#94a3b8',
                fontWeight: 700,
                fontSize: '0.86rem',
                cursor: 'pointer',
              }}
            >
              Official Excel Archive
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('data')}
              style={{
                flex: 1,
                padding: '12px 16px',
                background: activeTab === 'data' ? 'rgba(16, 185, 129, 0.1)' : 'transparent',
                border: 'none',
                borderBottom: activeTab === 'data' ? '2px solid #34d399' : '2px solid transparent',
                color: activeTab === 'data' ? '#6ee7b7' : '#94a3b8',
                fontWeight: 700,
                fontSize: '0.86rem',
                cursor: 'pointer',
              }}
            >
              Extracted ERP BOQ Data ({extractedData?.items.length || 0})
            </button>
          </div>

          <div style={{ padding: '20px' }}>
            {activeTab === 'preview' && (
              <div style={{ textAlign: 'center', padding: '32px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                <h3 className="erp-form-section-title">Original Workbook Preserved</h3>
                <p className="erp-empty-inline" style={{ maxWidth: '480px', margin: 0 }}>
                  The original Excel formatting, sheets, and layouts have been securely archived.
                </p>
                {originalUrl && (
                  <a href={originalUrl} download className="erp-btn erp-btn-secondary erp-btn-sm">
                    Download Original File
                  </a>
                )}
              </div>
            )}

            {activeTab === 'data' && extractedData && (
              <div className="erp-table-wrap">
                <div className="erp-table-scroll">
                  <table className="erp-table">
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Item No.</th>
                        <th>Description</th>
                        <th>Unit</th>
                        <th style={{ textAlign: 'right' }}>Qty</th>
                        <th style={{ textAlign: 'right' }}>Direct Cost</th>
                        <th style={{ textAlign: 'right' }}>Total Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {extractedData.items.slice(0, 100).map((item: any, idx: number) => (
                        <tr key={idx}>
                          <td style={{ color: '#94a3b8' }}>{item.sourceRowNumber}</td>
                          <td style={{ fontWeight: 600 }}>{item.itemNumber}</td>
                          <td>{item.description}</td>
                          <td>{item.unit}</td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{item.quantity}</td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{item.totalDirectCost?.toLocaleString()}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: '#34d399', fontVariantNumeric: 'tabular-nums' }}>
                            {item.amount?.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
