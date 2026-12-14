'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AwardedBoqVerificationReport } from '@/lib/uboq/awarded-boq-reconciler';

export interface WorkspaceSourceDocumentItem {
  id: string;
  fileName: string;
  documentRole: string;
  effectiveRole: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  createdAt: string;
  processingStatus: string;
  worksheetCount: number | null;
  pricedItemCount: number | null;
}

export type ContractBoqViewTab = 'sources' | 'draft' | 'reconciliation' | 'approved';

interface ContractValueBoqWorkspaceProps {
  projectId: string;
  projectName: string;
  contractAmount: number | null;
  revisedContractAmount: number;
  hasApprovedVariations: boolean;
  hasWorkspaceBoq: boolean;
  workspaceBoqItemCount: number;
  isBoqLocked: boolean;
  canReprocess: boolean;
  latestBoqDocId: string | null;
  latestBoqFileName: string | null;
  sourceDocuments: WorkspaceSourceDocumentItem[];
  verification: AwardedBoqVerificationReport | null;
  reconciliationSlot: React.ReactNode;
  draftBoqSlot: React.ReactNode;
  approvedBoqSlot: React.ReactNode;
  boqActionsSlot?: React.ReactNode;
  originalFileUrl?: string;
}

function fmtPhp(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `₱ ${val.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function statusPill(status: string): { label: string; bg: string; color: string; border: string } {
  const s = status.toUpperCase();
  if (s === 'EXTRACTED' || s === 'VERIFIED_MATCH' || s === 'COMPLETED') {
    return {
      label: 'Extracted',
      bg: 'rgba(16, 185, 129, 0.14)',
      color: '#6ee7b7',
      border: '1px solid rgba(16, 185, 129, 0.4)',
    };
  }
  if (s === 'EXTRACTION_FAILED' || s === 'FAILED' || s === 'BLOCKED') {
    return {
      label: 'Needs Recovery',
      bg: 'rgba(239, 68, 68, 0.14)',
      color: '#fca5a5',
      border: '1px solid rgba(239, 68, 68, 0.4)',
    };
  }
  if (s === 'NEEDS_CONFIRMATION' || s === 'PENDING_REVIEW') {
    return {
      label: 'Needs Confirmation',
      bg: 'rgba(245, 158, 11, 0.16)',
      color: '#fde68a',
      border: '1px solid rgba(245, 158, 11, 0.4)',
    };
  }
  return {
    label: status || 'Stored',
    bg: 'rgba(56, 189, 248, 0.14)',
    color: '#7dd3fc',
    border: '1px solid rgba(56, 189, 248, 0.35)',
  };
}

export default function ContractValueBoqWorkspace({
  projectId,
  projectName,
  contractAmount,
  revisedContractAmount,
  hasApprovedVariations,
  hasWorkspaceBoq,
  workspaceBoqItemCount,
  isBoqLocked,
  canReprocess,
  latestBoqDocId,
  latestBoqFileName,
  sourceDocuments,
  verification,
  reconciliationSlot,
  draftBoqSlot,
  approvedBoqSlot,
  boqActionsSlot,
  originalFileUrl,
}: ContractValueBoqWorkspaceProps) {
  const router = useRouter();
  const hasExtractedRows = Boolean(verification && verification.classifiedRows.length > 0);
  const hasMappingException = Boolean(
    verification &&
      (verification.outcomeCategory === 'UNABLE_TO_VERIFY' ||
        verification.outcomeCategory === 'CALCULATION_FORMULA_DISCREPANCY')
  );

  const defaultTab: ContractBoqViewTab = hasWorkspaceBoq
    ? 'approved'
    : hasExtractedRows
      ? 'draft'
      : 'sources';

  const [activeTab, setActiveTab] = useState<ContractBoqViewTab>(defaultTab);
  const [reprocessingDocId, setReprocessingDocId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  async function handleReprocess(docId: string, fileName: string) {
    setReprocessingDocId(docId);
    setActionMessage(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(docId)}/reprocess`,
        { method: 'POST', credentials: 'same-origin' }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setActionMessage({
          kind: 'ok',
          text: `Reprocessed original immutable file "${fileName}" cleanly${data.persistedCandidateCount ? ` (${data.persistedCandidateCount} rows stored)` : ''}. No contract amounts or approvals were modified automatically.`,
        });
        router.refresh();
      } else {
        setActionMessage({
          kind: 'err',
          text: data.message || data.error || `Reprocessing failed (HTTP ${res.status}).`,
        });
      }
    } catch {
      setActionMessage({
        kind: 'err',
        text: `Network error while reprocessing "${fileName}".`,
      });
    } finally {
      setReprocessingDocId(null);
    }
  }

  const fin = verification?.financialSummary ?? null;
  const approvedStatusText = hasWorkspaceBoq
    ? isBoqLocked
      ? 'Approved & Locked'
      : 'Published to Workspace'
    : hasExtractedRows
      ? 'Draft Extracted — Awaiting Contract Confirmation'
      : sourceDocuments.length > 0
        ? 'Source Uploaded — Ready to Extract'
        : 'No Documents Uploaded';

  const tabs: Array<{ id: ContractBoqViewTab; label: string; count?: string }> = [
    {
      id: 'sources',
      label: '1. Source Documents',
      count: `${sourceDocuments.length}`,
    },
    {
      id: 'draft',
      label: '2. Draft Working BOQ',
      count: verification ? `${verification.counts.payItems}` : '0',
    },
    {
      id: 'reconciliation',
      label: '3. Contract Reconciliation',
      count: verification
        ? verification.status === 'VERIFIED_MATCH'
          ? 'Match'
          : verification.status === 'CONTRACT_AMOUNT_REQUIRED'
            ? 'Pending'
            : 'Check'
        : undefined,
    },
    {
      id: 'approved',
      label: '4. Approved Working BOQ',
      count: hasWorkspaceBoq ? `${workspaceBoqItemCount}` : 'Pending',
    },
  ];

  return (
    <section
      aria-label="Contract Value and Working BOQ Workspace"
      data-testid="contract-value-boq-workspace"
      style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
    >
      {/* Top Executive Header & Quick Summary Strip */}
      <div
        style={{
          padding: '18px 20px',
          borderRadius: '12px',
          background: 'rgba(15, 23, 42, 0.84)',
          border: '1px solid rgba(56, 189, 248, 0.28)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '14px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, color: '#f8fafc', fontSize: '1.2rem', fontWeight: 700 }}>
                Contract Value &amp; Working BOQ
              </h2>
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: '999px',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  background: hasWorkspaceBoq
                    ? 'rgba(16, 185, 129, 0.16)'
                    : hasExtractedRows
                      ? 'rgba(245, 158, 11, 0.16)'
                      : 'rgba(56, 189, 248, 0.14)',
                  color: hasWorkspaceBoq ? '#6ee7b7' : hasExtractedRows ? '#fde68a' : '#7dd3fc',
                  border: hasWorkspaceBoq
                    ? '1px solid rgba(16, 185, 129, 0.42)'
                    : hasExtractedRows
                      ? '1px solid rgba(245, 158, 11, 0.42)'
                      : '1px solid rgba(56, 189, 248, 0.35)',
                }}
              >
                {approvedStatusText}
              </span>
            </div>
            <p style={{ margin: '5px 0 0', color: '#94a3b8', fontSize: '0.84rem' }}>
              {projectName} &middot; Upload once, extract selectively into one standardized Working BOQ, reconcile against official contract records, and reuse across every ERP module.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {canReprocess && latestBoqDocId && latestBoqFileName && (
              <button
                type="button"
                disabled={reprocessingDocId !== null}
                onClick={() => handleReprocess(latestBoqDocId, latestBoqFileName)}
                data-testid="workspace-reprocess-boq-btn"
                style={{
                  padding: '7px 13px',
                  borderRadius: '8px',
                  background: reprocessingDocId ? '#475569' : 'rgba(56, 189, 248, 0.16)',
                  border: '1px solid rgba(56, 189, 248, 0.45)',
                  color: '#7dd3fc',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  cursor: reprocessingDocId ? 'wait' : 'pointer',
                }}
              >
                {reprocessingDocId === latestBoqDocId ? 'Reprocessing…' : 'Reprocess Original Document'}
              </button>
            )}
            <Link
              href={`/projects/${projectId}/uboq${hasMappingException ? '?mapping=1' : ''}`}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                background: hasMappingException ? 'rgba(245, 158, 11, 0.18)' : 'rgba(30, 41, 59, 0.85)',
                border: hasMappingException
                  ? '1px solid rgba(245, 158, 11, 0.5)'
                  : '1px solid rgba(148, 163, 184, 0.32)',
                color: hasMappingException ? '#fde68a' : '#e2e8f0',
                fontSize: '0.8rem',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              {hasMappingException ? 'Review Mapping & Exceptions' : 'BOQ Verification Details'}
            </Link>
            <Link
              href={`/projects/${projectId}/uboq/templates`}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                background: 'rgba(139, 92, 246, 0.16)',
                border: '1px solid rgba(167, 139, 250, 0.4)',
                color: '#ddd6fe',
                fontSize: '0.8rem',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Export &amp; Report Templates (T0–T12)
            </Link>
            <Link
              href={`/projects/${projectId}/documents`}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                background: 'rgba(15, 23, 42, 0.78)',
                border: '1px solid rgba(148, 163, 184, 0.32)',
                color: '#cbd5e1',
                fontSize: '0.8rem',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Documents Register
            </Link>
          </div>
        </div>

        {/* 4 Summary Metrics */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
            gap: '10px',
          }}
        >
          <div style={{ padding: '11px 13px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(148,163,184,0.18)' }}>
            <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Official Recorded Contract</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: contractAmount ? '#38bdf8' : '#fde68a', marginTop: '3px' }}>
              {contractAmount ? fmtPhp(contractAmount) : 'Awaiting Confirmation'}
            </div>
            {hasApprovedVariations && (
              <div style={{ fontSize: '0.72rem', color: '#6ee7b7', marginTop: '2px' }}>
                Revised w/ VOs: {fmtPhp(revisedContractAmount)}
              </div>
            )}
          </div>

          <div style={{ padding: '11px 13px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(148,163,184,0.18)' }}>
            <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Extracted BOQ Calculated Total</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc', marginTop: '3px' }}>
              {verification && verification.recalculatedTotal > 0 ? fmtPhp(verification.recalculatedTotal) : '—'}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>
              {verification
                ? `${verification.counts.payItems} consolidated${fin && fin.detailedPayItemCount > 0 ? ` / ${fin.detailedPayItemCount} detailed` : ''} pay items`
                : 'No BOQ extracted yet'}
            </div>
          </div>

          <div style={{ padding: '11px 13px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(148,163,184,0.18)' }}>
            <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Workbook Negotiated Ref</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: fin?.workbookNegotiatedContractAmount ? '#fde68a' : '#cbd5e1', marginTop: '3px' }}>
              {fin?.workbookNegotiatedContractAmount ? fmtPhp(fin.workbookNegotiatedContractAmount) : '—'}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>
              {fin?.workbookNegotiatedContractCellRef
                ? `Source ${fin.workbookNegotiatedContractCellRef} (evidence only)`
                : 'No separate negotiated line'}
            </div>
          </div>

          <div style={{ padding: '11px 13px', borderRadius: '8px', background: 'rgba(2, 6, 23, 0.6)', border: '1px solid rgba(148,163,184,0.18)' }}>
            <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Workspace Publication</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: hasWorkspaceBoq ? '#6ee7b7' : '#cbd5e1', marginTop: '3px' }}>
              {hasWorkspaceBoq ? `${workspaceBoqItemCount} Active Rows` : 'Not Yet Published'}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>
              {sourceDocuments.length} immutable source file{sourceDocuments.length === 1 ? '' : 's'} vaulted
            </div>
          </div>
        </div>

        {/* 4-View Clean Sub-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Contract Value and BOQ Views"
          style={{
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            paddingTop: '6px',
            borderTop: '1px solid rgba(148, 163, 184, 0.18)',
          }}
        >
          {tabs.map((t) => {
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`boq-subtab-${t.id}`}
                onClick={() => setActiveTab(t.id)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: isActive
                    ? '1px solid rgba(56, 189, 248, 0.65)'
                    : '1px solid rgba(148, 163, 184, 0.25)',
                  background: isActive ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.7)',
                  color: isActive ? '#f8fafc' : '#cbd5e1',
                  fontSize: '0.83rem',
                  fontWeight: isActive ? 700 : 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                }}
              >
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span
                    style={{
                      padding: '1px 7px',
                      borderRadius: '999px',
                      fontSize: '0.72rem',
                      background: isActive ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 163, 184, 0.16)',
                      color: isActive ? '#e0f2fe' : '#94a3b8',
                    }}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {actionMessage && (
          <div
            role="status"
            style={{
              padding: '10px 13px',
              borderRadius: '8px',
              background: actionMessage.kind === 'ok' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
              border:
                actionMessage.kind === 'ok'
                  ? '1px solid rgba(16, 185, 129, 0.42)'
                  : '1px solid rgba(239, 68, 68, 0.42)',
              color: actionMessage.kind === 'ok' ? '#6ee7b7' : '#fca5a5',
              fontSize: '0.82rem',
            }}
          >
            {actionMessage.text}
          </div>
        )}
      </div>

      {/* VIEW 1: SOURCE DOCUMENTS */}
      {activeTab === 'sources' && (
        <div
          role="tabpanel"
          data-testid="boq-panel-sources"
          style={{
            padding: '18px 20px',
            borderRadius: '12px',
            background: 'rgba(15, 23, 42, 0.78)',
            border: '1px solid rgba(148, 163, 184, 0.24)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <div>
              <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1rem' }}>Immutable Project Source Documents</h3>
              <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: '0.82rem' }}>
                Original client files remain permanently locked and unaltered. Reprocess any vaulted workbook or notice without re-uploading.
              </p>
            </div>
            <Link
              href={`/projects/${projectId}/documents`}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                background: '#0284c7',
                color: '#fff',
                textDecoration: 'none',
                fontWeight: 700,
                fontSize: '0.82rem',
              }}
            >
              Upload Additional Document &rarr;
            </Link>
          </div>

          {sourceDocuments.length === 0 ? (
            <div
              style={{
                padding: '28px 20px',
                borderRadius: '10px',
                background: 'rgba(2, 6, 23, 0.55)',
                border: '1px dashed rgba(148, 163, 184, 0.3)',
                textAlign: 'center',
              }}
            >
              <div style={{ color: '#e2e8f0', fontWeight: 700, fontSize: '0.96rem', marginBottom: '6px' }}>
                No Project Documents Uploaded Yet
              </div>
              <p style={{ color: '#94a3b8', fontSize: '0.84rem', maxWidth: '520px', margin: '0 auto 14px' }}>
                Upload your Awarded BOQ workbook, NOA, NTP, or Signed Contract in the Documents Register. The Universal BOQ engine will selectively extract the standardized Working BOQ and preserve the original file.
              </p>
              <Link
                href={`/projects/${projectId}/documents`}
                style={{
                  display: 'inline-block',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  background: '#0284c7',
                  color: '#fff',
                  textDecoration: 'none',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                }}
              >
                Open Documents &amp; Intake &rarr;
              </Link>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', color: '#e2e8f0' }}>
                <thead>
                  <tr style={{ background: '#020617', color: '#94a3b8', textAlign: 'left' }}>
                    <th style={{ padding: '10px 12px' }}>File Name</th>
                    <th style={{ padding: '10px 12px' }}>Document Role</th>
                    <th style={{ padding: '10px 12px' }}>Status</th>
                    <th style={{ padding: '10px 12px' }}>Extraction Summary</th>
                    <th style={{ padding: '10px 12px' }}>SHA-256 / Size</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sourceDocuments.map((doc) => {
                    const st = statusPill(doc.processingStatus);
                    const isBusy = reprocessingDocId === doc.id;
                    return (
                      <tr key={doc.id} style={{ borderTop: '1px solid rgba(148, 163, 184, 0.14)' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 600, color: '#f8fafc' }}>
                          <div>{doc.fileName}</div>
                          <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '2px' }}>
                            Uploaded {new Date(doc.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                          </div>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <span style={{ fontFamily: 'monospace', fontSize: '0.76rem', color: '#cbd5e1' }}>
                            {doc.effectiveRole}
                          </span>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: st.bg,
                              color: st.color,
                              border: st.border,
                            }}
                          >
                            {st.label}
                          </span>
                        </td>
                        <td style={{ padding: '10px 12px', color: '#cbd5e1', fontSize: '0.78rem' }}>
                          {doc.pricedItemCount !== null
                            ? `${doc.pricedItemCount} priced items${doc.worksheetCount ? ` · ${doc.worksheetCount} sheets` : ''}`
                            : doc.worksheetCount
                              ? `${doc.worksheetCount} sheets indexed`
                              : 'Vaulted evidence'}
                        </td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: '0.74rem', color: '#94a3b8' }}>
                          <div>{doc.sha256Hash.slice(0, 12)}…</div>
                          <div>{fmtBytes(doc.byteSize)}</div>
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <a
                              href={`/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(doc.id)}/download`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                background: 'rgba(30, 41, 59, 0.9)',
                                border: '1px solid rgba(148, 163, 184, 0.35)',
                                color: '#e2e8f0',
                                textDecoration: 'none',
                                fontSize: '0.76rem',
                                fontWeight: 600,
                              }}
                            >
                              Download
                            </a>
                            {canReprocess && (
                              <button
                                type="button"
                                disabled={reprocessingDocId !== null}
                                onClick={() => handleReprocess(doc.id, doc.fileName)}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: '6px',
                                  background: isBusy ? '#475569' : 'rgba(56, 189, 248, 0.16)',
                                  border: '1px solid rgba(56, 189, 248, 0.42)',
                                  color: '#7dd3fc',
                                  fontSize: '0.76rem',
                                  fontWeight: 700,
                                  cursor: isBusy ? 'wait' : 'pointer',
                                }}
                              >
                                {isBusy ? 'Reprocessing…' : 'Reprocess'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: DRAFT WORKING BOQ */}
      {activeTab === 'draft' && (
        <div role="tabpanel" data-testid="boq-panel-draft" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {hasExtractedRows ? (
            <>
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: '10px',
                  background: 'rgba(15, 23, 42, 0.72)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ fontSize: '0.83rem', color: '#cbd5e1' }}>
                  Standardized read-only Working BOQ extracted from immutable source{' '}
                  <strong style={{ color: '#f8fafc' }}>{latestBoqFileName || 'workbook'}</strong>. Zero individual item approvals are required.
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setActiveTab('reconciliation')}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      background: 'rgba(245, 158, 11, 0.16)',
                      border: '1px solid rgba(245, 158, 11, 0.45)',
                      color: '#fde68a',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Open Contract Reconciliation &rarr;
                  </button>
                  <Link
                    href={`/projects/${projectId}/uboq/templates`}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      background: 'rgba(139, 92, 246, 0.16)',
                      border: '1px solid rgba(167, 139, 250, 0.4)',
                      color: '#ddd6fe',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      textDecoration: 'none',
                    }}
                  >
                    Configure Custom Reports
                  </Link>
                </div>
              </div>
              {draftBoqSlot}
            </>
          ) : (
            <div
              style={{
                padding: '24px 20px',
                borderRadius: '12px',
                background: 'rgba(15, 23, 42, 0.8)',
                border: '1px solid rgba(245, 158, 11, 0.42)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ fontWeight: 700, color: '#fde68a', fontSize: '0.96rem' }}>
                Draft Working BOQ Requires Extraction or Column Mapping Recovery
              </div>
              <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.55 }}>
                {sourceDocuments.length > 0
                  ? 'One or more source documents are vaulted for this project, but no standardized Working BOQ line items have been extracted yet. Reprocess the original immutable document or open exception-only column mapping recovery.'
                  : 'Upload the project’s Awarded BOQ workbook in Source Documents to extract the standardized Draft Working BOQ.'}
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                {canReprocess && latestBoqDocId && latestBoqFileName && (
                  <button
                    type="button"
                    disabled={reprocessingDocId !== null}
                    onClick={() => handleReprocess(latestBoqDocId, latestBoqFileName)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      background: '#0284c7',
                      border: 'none',
                      color: '#fff',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      cursor: reprocessingDocId ? 'wait' : 'pointer',
                    }}
                  >
                    {reprocessingDocId ? 'Reprocessing…' : 'Reprocess Original Document'}
                  </button>
                )}
                <Link
                  href={`/projects/${projectId}/uboq?mapping=1`}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: 'rgba(245, 158, 11, 0.16)',
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    color: '#fde68a',
                    textDecoration: 'none',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                  }}
                >
                  Open Visual Mapping Recovery
                </Link>
                <button
                  type="button"
                  onClick={() => setActiveTab('sources')}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: 'rgba(30, 41, 59, 0.85)',
                    border: '1px solid rgba(148, 163, 184, 0.35)',
                    color: '#e2e8f0',
                    fontWeight: 600,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  View Source Documents ({sourceDocuments.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: CONTRACT RECONCILIATION */}
      {activeTab === 'reconciliation' && (
        <div role="tabpanel" data-testid="boq-panel-reconciliation" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {reconciliationSlot}
        </div>
      )}

      {/* VIEW 4: APPROVED WORKING BOQ */}
      {activeTab === 'approved' && (
        <div role="tabpanel" data-testid="boq-panel-approved" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              padding: '16px 18px',
              borderRadius: '12px',
              background: 'rgba(15, 23, 42, 0.78)',
              border: hasWorkspaceBoq
                ? '1px solid rgba(16, 185, 129, 0.4)'
                : '1px solid rgba(148, 163, 184, 0.24)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '14px',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1rem' }}>
                Approved Working BOQ {hasWorkspaceBoq ? `(${workspaceBoqItemCount} active workspace rows)` : '(Awaiting Publication)'}
              </h3>
              <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', marginTop: '6px', fontSize: '0.84rem', color: '#cbd5e1' }}>
                <span>
                  Original Contract: <strong style={{ color: '#f8fafc' }}>{contractAmount ? fmtPhp(contractAmount) : 'Awaiting confirmation'}</strong>
                </span>
                {hasApprovedVariations && (
                  <span>
                    Revised Contract: <strong style={{ color: '#38bdf8' }}>{fmtPhp(revisedContractAmount)}</strong>
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              {originalFileUrl && (
                <a
                  href={originalFileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    padding: '7px 14px',
                    borderRadius: '8px',
                    background: 'rgba(56, 189, 248, 0.14)',
                    color: '#7dd3fc',
                    textDecoration: 'none',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                  }}
                >
                  Download Original BOQ
                </a>
              )}
              {boqActionsSlot}
            </div>
          </div>

          {/* Downstream ERP Integration Readiness Strip */}
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '10px',
              background: 'rgba(2, 6, 23, 0.55)',
              border: '1px solid rgba(148, 163, 184, 0.18)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 600 }}>
              Connected ERP Modules Using Approved Working BOQ:
            </span>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { label: 'Benchmark', href: `/projects/${projectId}?tab=benchmark` },
                { label: 'Master Materials', href: `/projects/${projectId}?tab=consolidation` },
                { label: 'Scheduling', href: `/projects/${projectId}/scheduling` },
                { label: 'Accomplishments', href: `/projects/${projectId}?tab=accomplishment` },
                { label: 'Progress Billing', href: `/projects/${projectId}?tab=billing` },
                { label: 'Collections', href: `/collections?projectId=${projectId}` },
                { label: 'Profitability', href: `/projects/${projectId}?tab=profitability` },
                { label: 'Variations', href: `/projects/${projectId}?tab=variation-orders` },
              ].map((m) => (
                <Link
                  key={m.label}
                  href={m.href}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    fontSize: '0.74rem',
                    fontWeight: 600,
                    textDecoration: 'none',
                    background: hasWorkspaceBoq ? 'rgba(16, 185, 129, 0.14)' : 'rgba(148, 163, 184, 0.12)',
                    color: hasWorkspaceBoq ? '#6ee7b7' : '#94a3b8',
                    border: hasWorkspaceBoq
                      ? '1px solid rgba(16, 185, 129, 0.35)'
                      : '1px solid rgba(148, 163, 184, 0.22)',
                  }}
                >
                  {m.label}
                </Link>
              ))}
            </div>
          </div>

          {hasWorkspaceBoq ? (
            approvedBoqSlot
          ) : (
            <div
              style={{
                padding: '24px 20px',
                borderRadius: '12px',
                background: 'rgba(15, 23, 42, 0.72)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ fontWeight: 700, color: '#fde68a', fontSize: '0.96rem' }}>
                Approved Working BOQ Not Yet Published to Downstream Modules
              </div>
              <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.55 }}>
                {hasExtractedRows
                  ? `Your Draft Working BOQ (${verification?.counts.payItems ?? 0} consolidated${fin && fin.detailedPayItemCount > 0 ? ` / ${fin.detailedPayItemCount} detailed` : ''} pay items) is extracted and verified. Confirm the official awarded contract amount in Contract Reconciliation, then authorize publication to activate downstream Scheduling, Procurement, Billing, and Collections.`
                  : 'Extract a verified Draft Working BOQ from your uploaded source documents before publishing the Approved Working BOQ.'}
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                {hasExtractedRows && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('draft')}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      background: 'rgba(56, 189, 248, 0.16)',
                      border: '1px solid rgba(56, 189, 248, 0.45)',
                      color: '#7dd3fc',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                    }}
                  >
                    Inspect Draft Working BOQ
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('reconciliation')}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: '#10b981',
                    border: 'none',
                    color: '#022c22',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  Open Contract Reconciliation &amp; Publication &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
