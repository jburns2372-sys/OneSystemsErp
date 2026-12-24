'use client';

import React, { useState, useRef } from 'react';
import { DocumentEditor } from '@onlyoffice/document-editor-react';

interface ProjectProgramOfWorksTabProps {
  projectId: string;
  projectName?: string;
  projectLocation?: string;
  awardedBoqItems?: any[];
  letterheadLine1?: string;
  letterheadLine2?: string;
  letterheadLine3?: string;
  letterheadLogo?: string;
  boqRawHeaders?: string[];
}

export default function ProjectProgramOfWorksTab({
  projectId,
  projectName,
}: ProjectProgramOfWorksTabProps) {
  const [uploading, setUploading] = useState(false);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [onlyofficeConfig, setOnlyofficeConfig] = useState<any>(null);
  const [documentServerUrl, setDocumentServerUrl] = useState<string>('');
  const [extractionStatus, setExtractionStatus] = useState<string>('PENDING');
  const [commitStatus, setCommitStatus] = useState<string>('PENDING');
  const [isExtracting, setIsExtracting] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success' | 'info'; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const onFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setFeedback(null);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch(`/api/projects/${projectId}/pow-boq/upload`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        setUploadId(data.uploadId);
        fetchOnlyofficeConfig(data.uploadId);
      } else {
        setFeedback({ type: 'error', message: data.error || 'Upload failed' });
      }
    } catch (err) {
      console.error(err);
      setFeedback({ type: 'error', message: 'Upload failed' });
    } finally {
      setUploading(false);
    }
  };

  const fetchOnlyofficeConfig = async (id: string) => {
    try {
      const res = await fetch(`/api/projects/${projectId}/pow-boq/uploads/${id}/onlyoffice-config`);
      const data = await res.json();
      if (res.ok) {
        setOnlyofficeConfig(data.config);
        setDocumentServerUrl(data.documentServerUrl);
      } else {
        setFeedback({ type: 'error', message: data.error || 'Failed to load ONLYOFFICE config' });
      }
    } catch (err) {
      console.error(err);
      setFeedback({ type: 'error', message: 'Failed to load ONLYOFFICE config' });
    }
  };

  const extractData = async () => {
    if (!uploadId) return;
    setIsExtracting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/pow-boq/uploads/${uploadId}/extract`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        setExtractionStatus('COMPLETED');
        setFeedback({ type: 'success', message: 'BOQ data extracted successfully. It is now available for review and commit.' });
      } else {
        setExtractionStatus('FAILED');
        setFeedback({ type: 'error', message: data.error || 'Extraction failed' });
      }
    } catch (err) {
      console.error(err);
      setExtractionStatus('FAILED');
      setFeedback({ type: 'error', message: 'Extraction failed' });
    } finally {
      setIsExtracting(false);
    }
  };

  const commitData = async () => {
    if (!uploadId || extractionStatus !== 'COMPLETED') return;
    setIsCommitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/pow-boq/uploads/${uploadId}/commit`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        setCommitStatus('COMMITTED');
        setFeedback({ type: 'success', message: `Version ${data.version} committed to the ERP database for billing and procurement.` });
      } else {
        setFeedback({ type: 'error', message: data.error || 'Commit failed. Make sure extraction has no errors.' });
      }
    } catch (err) {
      console.error(err);
      setFeedback({ type: 'error', message: 'Commit failed' });
    } finally {
      setIsCommitting(false);
    }
  };

  const onDocumentReady = () => {
    console.log('Document is loaded');
  };

  const onLoadComponentError = (errorCode: any, errorDescription: any) => {
    switch (errorCode) {
      case -1:
      case -2:
      case -3:
        console.warn('ONLYOFFICE Load Warning (caught):', errorDescription);
        break;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }}>
      <div className="erp-form-section">
        <div className="erp-form-section-header">
          <div>
            <h2 className="erp-form-section-title">
              POW &amp; BOQ Upload Center{projectName ? ` — ${projectName}` : ''}
            </h2>
            <p className="erp-form-section-subtitle">
              Upload original Excel templates, inspect them natively via ONLYOFFICE, and extract BOQ rows into the ERP.
            </p>
          </div>

          {uploadId && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={extractData}
                disabled={isExtracting || commitStatus === 'COMMITTED'}
                className={`erp-btn erp-btn-sm ${extractionStatus === 'COMPLETED' ? 'erp-btn-secondary' : 'erp-btn-primary'}`}
              >
                {isExtracting ? 'Extracting...' : extractionStatus === 'COMPLETED' ? 'Extracted Successfully' : 'Extract BOQ Data'}
              </button>
              {extractionStatus === 'COMPLETED' && (
                <button
                  type="button"
                  onClick={commitData}
                  disabled={isCommitting || commitStatus === 'COMMITTED'}
                  className="erp-btn erp-btn-primary erp-btn-sm"
                >
                  {isCommitting ? 'Committing...' : commitStatus === 'COMMITTED' ? 'Committed to ERP' : 'Commit to ERP'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUploadId(null);
                  setOnlyofficeConfig(null);
                  setExtractionStatus('PENDING');
                  setCommitStatus('PENDING');
                  setFeedback(null);
                }}
                className="erp-btn erp-btn-secondary erp-btn-sm"
              >
                Upload New
              </button>
            </div>
          )}
        </div>

        {feedback && (
          <div className={`erp-alert ${feedback.type === 'error' ? 'erp-alert-error' : feedback.type === 'success' ? 'erp-alert-success' : 'erp-alert-info'}`}>
            <span>{feedback.message}</span>
          </div>
        )}

        {!uploadId ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              border: '1.5px dashed rgba(148, 163, 184, 0.35)',
              borderRadius: '12px',
              background: 'rgba(9, 13, 22, 0.6)',
              padding: '40px 24px',
              gap: '12px',
            }}
          >
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '50%',
                background: 'rgba(0, 240, 255, 0.12)',
                border: '1px solid rgba(0, 240, 255, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent-color)',
              }}
            >
              <svg width="26" height="26" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
              </svg>
            </div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc' }}>
              Upload Excel BOQ Template
            </h3>
            <p style={{ margin: 0, maxWidth: '480px', fontSize: '0.84rem', color: '#94a3b8', lineHeight: 1.5 }}>
              Upload the <code>.xlsx</code> workbook containing the Program of Works and Bill of Quantities. The original file is preserved and can be reviewed via ONLYOFFICE.
            </p>
            <input
              type="file"
              accept=".xlsx"
              ref={fileInputRef}
              onChange={onFileUpload}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="erp-btn erp-btn-primary"
              style={{ marginTop: '6px' }}
            >
              {uploading ? 'Uploading...' : 'Select .xlsx File'}
            </button>
          </div>
        ) : (
          <div
            style={{
              width: '100%',
              minHeight: '620px',
              borderRadius: '10px',
              overflow: 'hidden',
              border: '1px solid var(--glass-border)',
              background: '#090d16',
            }}
          >
            {onlyofficeConfig ? (
              <DocumentEditor
                id="onlyoffice-editor"
                documentServerUrl={documentServerUrl}
                config={onlyofficeConfig}
                events_onDocumentReady={onDocumentReady}
                onLoadComponentError={onLoadComponentError}
                height="620px"
              />
            ) : (
              <div style={{ display: 'flex', height: '320px', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                Loading Document Editor...
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
