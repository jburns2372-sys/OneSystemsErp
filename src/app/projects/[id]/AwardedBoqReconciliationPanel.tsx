'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { populateWorkspaceAwardedBoqAction } from '@/app/actions/uboq';
import type { AwardedBoqVerificationReport } from '@/lib/uboq/awarded-boq-reconciler';

interface Props {
  projectId: string;
  sourceDocument: {
    id: string;
    fileName: string;
    byteSize: number;
    sha256Hash: string;
    createdAt: string;
  } | null;
  verification: AwardedBoqVerificationReport | null;
  hasWorkspaceBoq: boolean;
  isBoqLocked: boolean;
  canPopulateWorkspaceBoq: boolean;
  canReprocess?: boolean;
  isSimulatingRole: boolean;
  compact?: boolean;
  showWorkspaceCta?: boolean;
}

function fmtPhp(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `₱ ${val.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCalcCheckLabel(check: AwardedBoqVerificationReport['calculationCheck']): { label: string; color: string } {
  if (check === 'PASS') return { label: 'PASS', color: '#6ee7b7' };
  if (check === 'NOT_EVALUATED') return { label: 'Not Evaluated', color: '#fde68a' };
  return { label: 'FAIL', color: '#fca5a5' };
}

function formatFormulaCheckLabel(check: AwardedBoqVerificationReport['formulaCheck']): { label: string; color: string } {
  if (check === 'PASS') return { label: 'PASS', color: '#6ee7b7' };
  if (check === 'VERIFIED_WITH_WARNINGS') return { label: 'VERIFIED (Ext. Ref Notices)', color: '#67e8f9' };
  if (check === 'NOT_EVALUATED') return { label: 'Not Evaluated', color: '#fde68a' };
  if (check === 'NO_FORMULAS') return { label: 'No Formulas', color: '#cbd5e1' };
  return { label: 'FAIL', color: '#fca5a5' };
}

function worksheetRoleLabel(role: string): { label: string; bg: string; color: string; border: string } {
  switch (role) {
    case 'PRIMARY_BOQ':
      return { label: 'Primary Consolidated BOQ', bg: 'rgba(16,185,129,0.16)', color: '#6ee7b7', border: '1px solid rgba(16,185,129,0.4)' };
    case 'DETAILED_BOQ':
      return { label: 'Detailed Estimates (Cross-Reconciled)', bg: 'rgba(56,189,248,0.16)', color: '#7dd3fc', border: '1px solid rgba(56,189,248,0.4)' };
    case 'DUPA_COST_ANALYSIS':
      return { label: 'DUPA / Cost Analysis', bg: 'rgba(139,92,246,0.16)', color: '#ddd6fe', border: '1px solid rgba(167,139,250,0.4)' };
    case 'SCHEDULE':
    case 'CASH_FLOW':
      return { label: 'Schedule / S-Curve', bg: 'rgba(245,158,11,0.16)', color: '#fde68a', border: '1px solid rgba(245,158,11,0.4)' };
    case 'PROGRAM_OF_WORKS':
      return { label: 'Program of Works', bg: 'rgba(34,211,238,0.14)', color: '#67e8f9', border: '1px solid rgba(34,211,238,0.35)' };
    case 'HIDDEN_EXCLUDED':
      return { label: 'Hidden (Excluded)', bg: 'rgba(100,116,139,0.2)', color: '#94a3b8', border: '1px solid rgba(148,163,184,0.3)' };
    default:
      return { label: 'Supporting Reference', bg: 'rgba(148,163,184,0.14)', color: '#cbd5e1', border: '1px solid rgba(148,163,184,0.3)' };
  }
}

export default function AwardedBoqReconciliationPanel({
  projectId,
  sourceDocument,
  verification,
  hasWorkspaceBoq,
  isBoqLocked,
  canPopulateWorkspaceBoq,
  canReprocess = false,
  isSimulatingRole,
  compact = false,
  showWorkspaceCta = false,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isReprocessing, setIsReprocessing] = useState(false);
  const [confirmationNote, setConfirmationNote] = useState(
    'Verified awarded BOQ calculations and contract reconciliation'
  );
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  async function handleReprocessDocument() {
    if (!sourceDocument) return;
    setIsReprocessing(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(sourceDocument.id)}/reprocess`,
        { method: 'POST', credentials: 'same-origin' }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: `Original immutable workbook reprocessed cleanly (${data.persistedCandidateCount ? `${data.persistedCandidateCount} extracted rows stored` : 'verification refreshed'}). No contract amounts or approvals were altered automatically.`,
        });
        router.refresh();
      } else {
        setFeedback({
          kind: 'err',
          text: data.message || data.error || `Reprocessing failed (HTTP ${res.status}).`,
        });
      }
    } catch {
      setFeedback({ kind: 'err', text: 'Network error while reprocessing the original workbook.' });
    } finally {
      setIsReprocessing(false);
    }
  }

  if (!sourceDocument || !verification) {
    return (
      <div
        style={{
          marginBottom: '20px',
          padding: '16px 20px',
          borderRadius: '10px',
          background: 'rgba(15, 23, 42, 0.72)',
          border: '1px solid rgba(56, 189, 248, 0.35)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div style={{ fontWeight: 700, color: '#e2e8f0', fontSize: '0.95rem' }}>
            Awarded Contract BOQ Verification
          </div>
          <div style={{ color: '#94a3b8', fontSize: '0.84rem', marginTop: '4px' }}>
            Upload the project&apos;s awarded BOQ workbook to verify arithmetic, check formulas, and reconcile against the official awarded contract amount.
          </div>
        </div>
        <Link
          href={`/projects/${projectId}/documents`}
          style={{
            padding: '8px 14px',
            borderRadius: '8px',
            background: '#0284c7',
            color: '#fff',
            textDecoration: 'none',
            fontWeight: 600,
            fontSize: '0.84rem',
          }}
        >
          Upload Awarded BOQ &rarr;
        </Link>
      </div>
    );
  }

  const isMatch = verification.status === 'VERIFIED_MATCH';
  const isMissingContract = verification.status === 'CONTRACT_AMOUNT_REQUIRED';
  const isDiscrepancy = verification.status === 'DISCREPANCY_FOUND';
  const calcBadge = formatCalcCheckLabel(verification.calculationCheck);
  const formulaBadge = formatFormulaCheckLabel(verification.formulaCheck);
  const fin = verification.financialSummary ?? null;
  const blockingDiscrepancies = verification.discrepancies.filter((d) => d.severity === 'BLOCKING');
  const warningNotices = verification.discrepancies.filter((d) => d.severity === 'WARNING');

  const statusBorder = isMatch
    ? '1px solid rgba(16, 185, 129, 0.55)'
    : isMissingContract
      ? '1px solid rgba(245, 158, 11, 0.55)'
      : '1px solid rgba(239, 68, 68, 0.55)';
  const statusBg = isMatch
    ? 'rgba(16, 185, 129, 0.12)'
    : isMissingContract
      ? 'rgba(245, 158, 11, 0.12)'
      : 'rgba(239, 68, 68, 0.12)';
  const statusColor = isMatch ? '#6ee7b7' : isMissingContract ? '#fde68a' : '#fca5a5';

  function handlePopulateWorkspaceBoq() {
    if (!sourceDocument) return;
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await populateWorkspaceAwardedBoqAction({
          projectId,
          sourceDocumentId: sourceDocument.id,
          confirmationNote,
        });
        setFeedback({
          kind: 'ok',
          text: res.alreadyPopulated
            ? 'Project Workspace BOQ is already populated.'
            : `Populated ${res.payItemCount} verified pay items (${res.headingCount} headings) into the Project Workspace BOQ. No PRRs, purchase orders, payments, or variations were created.`,
        });
        router.refresh();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to populate Project Workspace BOQ.';
        setFeedback({ kind: 'err', text: msg });
      }
    });
  }

  if (compact) {
    return (
      <div
        style={{
          padding: '14px 18px',
          borderRadius: '10px',
          background: statusBg,
          border: statusBorder,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div style={{ fontWeight: 700, color: statusColor, fontSize: '0.92rem' }}>
            {verification.headline}
          </div>
          <div style={{ color: '#cbd5e1', fontSize: '0.8rem', marginTop: '3px' }}>
            Source: <strong>{sourceDocument.fileName}</strong> &middot; Pay Items: {verification.counts.payItems}
            {fin && fin.detailedPayItemCount > 0 ? ` consolidated / ${fin.detailedPayItemCount} detailed` : ''} &middot;
            Formulas: {formulaBadge.label} ({verification.counts.validFormulas}/{verification.counts.totalFormulasChecked}) &middot;
            Official Contract: {fmtPhp(verification.officialAwardedContractAmount)} &middot;
            Recalculated Total: {fmtPhp(verification.recalculatedTotal)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Link
            href={`/projects/${projectId}?tab=awarded-boq`}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              background: 'rgba(15, 23, 42, 0.75)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#f8fafc',
              textDecoration: 'none',
              fontSize: '0.8rem',
              fontWeight: 600,
            }}
          >
            Open Contract Value &amp; BOQ
          </Link>
          <Link
            href={`/projects/${projectId}/documents`}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              background: 'rgba(56, 189, 248, 0.14)',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              color: '#7dd3fc',
              textDecoration: 'none',
              fontSize: '0.8rem',
              fontWeight: 600,
            }}
          >
            Documents
          </Link>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Awarded BOQ Verification and Contract Reconciliation"
      style={{
        marginBottom: '22px',
        padding: '18px 20px',
        borderRadius: '12px',
        background: 'rgba(15, 23, 42, 0.78)',
        border: statusBorder,
      }}
    >
      {/* Headline Status */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '12px',
          flexWrap: 'wrap',
          marginBottom: '14px',
        }}
      >
        <div>
          <span
            style={{
              display: 'inline-block',
              padding: '3px 10px',
              borderRadius: '999px',
              background: statusBg,
              border: statusBorder,
              color: statusColor,
              fontSize: '0.76rem',
              fontWeight: 700,
              marginBottom: '6px',
            }}
          >
            {verification.outcomeLabel}
          </span>
          <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1.05rem' }}>{verification.headline}</h3>
          <div style={{ color: '#94a3b8', fontSize: '0.82rem', marginTop: '4px' }}>
            Source: <strong style={{ color: '#e2e8f0' }}>{sourceDocument.fileName}</strong> &middot;{' '}
            {verification.counts.payItems} priced pay items
            {fin && fin.detailedPayItemCount > 0
              ? ` (${fin.detailedPayItemCount} detailed line items cross-reconciled)`
              : ''}{' '}
            &middot; {verification.counts.headingsAndNotes} non-payable rows separated
            {fin && fin.visibleWorksheetCount > 0
              ? ` · ${fin.visibleWorksheetCount} visible / ${fin.hiddenWorksheetCount} hidden worksheets`
              : ''}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {canReprocess && (
            <button
              type="button"
              disabled={isReprocessing}
              onClick={handleReprocessDocument}
              data-testid="reprocess-original-boq-btn"
              style={{
                padding: '7px 13px',
                borderRadius: '8px',
                background: isReprocessing ? '#475569' : 'rgba(56, 189, 248, 0.16)',
                border: '1px solid rgba(56, 189, 248, 0.45)',
                color: '#7dd3fc',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: isReprocessing ? 'wait' : 'pointer',
              }}
            >
              {isReprocessing ? 'Reprocessing…' : 'Reprocess Original Document'}
            </button>
          )}
          {showWorkspaceCta && (
            <Link
              href={`/projects/${projectId}?tab=awarded-boq`}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                background: '#10b981',
                color: '#022c22',
                textDecoration: 'none',
                fontSize: '0.82rem',
                fontWeight: 700,
              }}
            >
              Continue to Project Workspace &rarr;
            </Link>
          )}
          <Link
            href={`/projects/${projectId}/documents`}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              background: 'rgba(30, 41, 59, 0.85)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#e2e8f0',
              textDecoration: 'none',
              fontSize: '0.82rem',
              fontWeight: 600,
            }}
          >
            Documents Register
          </Link>
          <Link
            href={`/projects/${projectId}/uboq/templates`}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              background: 'rgba(139, 92, 246, 0.16)',
              border: '1px solid rgba(167, 139, 250, 0.4)',
              color: '#ddd6fe',
              textDecoration: 'none',
              fontSize: '0.82rem',
              fontWeight: 600,
            }}
          >
            BOQ Templates (T0–T12)
          </Link>
          {!showWorkspaceCta && (
            <Link
              href={`/projects/${projectId}/uboq`}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                background: 'rgba(56, 189, 248, 0.14)',
                border: '1px solid rgba(56, 189, 248, 0.4)',
                color: '#7dd3fc',
                textDecoration: 'none',
                fontSize: '0.82rem',
                fontWeight: 600,
              }}
            >
              BOQ Verification Details &rarr;
            </Link>
          )}
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
          gap: '12px',
          marginBottom: '14px',
        }}
      >
        <div style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(30, 41, 59, 0.65)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Official Awarded Contract Amount</div>
          <div style={{ fontSize: '1.1rem', fontWeight: 700, color: verification.officialAwardedContractAmount ? '#38bdf8' : '#fde68a', marginTop: '4px' }}>
            {verification.officialAwardedContractAmount ? fmtPhp(verification.officialAwardedContractAmount) : 'Not Recorded'}
          </div>
          <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: '2px' }}>
            Independent authoritative reference
          </div>
        </div>

        <div style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(30, 41, 59, 0.65)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Recalculated BOQ Total</div>
          <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>
            {fmtPhp(verification.recalculatedTotal)}
          </div>
          <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: '2px' }}>
            Calculation Check: <strong style={{ color: calcBadge.color }}>{calcBadge.label}</strong>
          </div>
        </div>

        <div style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(30, 41, 59, 0.65)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Reconciliation Variance</div>
          <div
            style={{
              fontSize: '1.1rem',
              fontWeight: 700,
              color:
                verification.variance === null
                  ? '#fde68a'
                  : Math.abs(verification.variance) === 0
                    ? '#6ee7b7'
                    : '#fca5a5',
              marginTop: '4px',
            }}
          >
            {verification.variance === null ? 'Pending Contract Amount' : fmtPhp(verification.variance)}
          </div>
          <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: '2px' }}>
            Recalculated minus Official Contract
          </div>
        </div>

        <div style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(30, 41, 59, 0.65)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Formula Integrity Check</div>
          <div style={{ fontSize: '1.02rem', fontWeight: 700, color: formulaBadge.color, marginTop: '4px' }}>
            {formulaBadge.label}
          </div>
          <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: '2px' }}>
            {fin && fin.primaryBoqFormulasChecked > 0
              ? `BOQ: ${fin.primaryBoqFormulasValid}/${fin.primaryBoqFormulasChecked} PASS · Visible: ${verification.counts.validFormulas}/${verification.counts.totalFormulasChecked} · Total: ${fin.totalWorkbookFormulas}`
              : `${verification.counts.validFormulas}/${verification.counts.totalFormulasChecked} formulas verified · ${verification.counts.discrepancies} blocking issues`}
          </div>
        </div>
      </div>

      {/* Multi-Sheet Financial Summary & Workbook Negotiated Contract Reconciliation */}
      {fin && (fin.estimatedDirectCost !== null || fin.workbookNegotiatedContractAmount !== null) && (
        <div
          data-testid="workbook-financial-reconciliation-card"
          style={{
            marginBottom: '14px',
            padding: '14px 16px',
            borderRadius: '10px',
            background: 'rgba(2, 6, 23, 0.55)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <div style={{ fontWeight: 700, color: '#e2e8f0', fontSize: '0.88rem' }}>
              Workbook Financial Breakdown &amp; Contract Reconciliation
            </div>
            {fin.consolidatedSheetName && fin.detailedSheetName && (
              <span
                style={{
                  padding: '2px 9px',
                  borderRadius: '999px',
                  background: 'rgba(16, 185, 129, 0.14)',
                  border: '1px solid rgba(16, 185, 129, 0.4)',
                  color: '#6ee7b7',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                }}
              >
                {fin.consolidatedSheetName} ({fin.consolidatedPayItemCount}) &harr; {fin.detailedSheetName} ({fin.detailedPayItemCount}) Reconciled · Diff {fmtPhp(fin.consolidatedVsDetailedDiff ?? 0)} · Zero Double-Counting
              </span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            {fin.generalRequirementsSubtotal !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(148,163,184,0.18)' }}>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>General Requirements</div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#e2e8f0', marginTop: '3px' }}>{fmtPhp(fin.generalRequirementsSubtotal)}</div>
              </div>
            )}
            {fin.directWorksSubtotal !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(148,163,184,0.18)' }}>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Direct Works Subtotal</div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#e2e8f0', marginTop: '3px' }}>{fmtPhp(fin.directWorksSubtotal)}</div>
              </div>
            )}
            {fin.estimatedDirectCost !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(56,189,248,0.28)' }}>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Estimated Direct Cost</div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#7dd3fc', marginTop: '3px' }}>{fmtPhp(fin.estimatedDirectCost)}</div>
              </div>
            )}
            {fin.indirectWorksTotal !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(148,163,184,0.18)' }}>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Indirect Works (Markup &amp; VAT)</div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#e2e8f0', marginTop: '3px' }}>{fmtPhp(fin.indirectWorksTotal)}</div>
              </div>
            )}
            {fin.calculatedTotalCost !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(16,185,129,0.35)' }}>
                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Calculated Total Cost</div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#6ee7b7', marginTop: '3px' }}>{fmtPhp(fin.calculatedTotalCost)}</div>
              </div>
            )}
            {fin.workbookNegotiatedContractAmount !== null && (
              <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.45)' }}>
                <div style={{ fontSize: '0.72rem', color: '#fde68a' }}>
                  Workbook Negotiated Contract ({fin.workbookNegotiatedContractCellRef || 'Ref'})
                </div>
                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#fde68a', marginTop: '3px' }}>
                  {fmtPhp(fin.workbookNegotiatedContractAmount)}
                </div>
                <div style={{ fontSize: '0.7rem', color: '#fcd34d', marginTop: '2px' }}>
                  Diff vs Calculated: {fmtPhp(fin.negotiatedVariance)} &middot; Requires Owner confirmation
                </div>
              </div>
            )}
          </div>

          {verification.priceComponents.length > 0 && (
            <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap', fontSize: '0.75rem', color: '#cbd5e1' }}>
              {verification.priceComponents.map((pc, idx) => (
                <span
                  key={`${pc.cellRef}-${idx}`}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '6px',
                    background: 'rgba(30, 41, 59, 0.85)',
                    border: '1px solid rgba(148, 163, 184, 0.22)',
                  }}
                >
                  {pc.label}: <strong style={{ color: '#f8fafc' }}>{fmtPhp(pc.amount)}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Multi-Sheet Worksheet Inventory */}
      {verification.worksheetRoles && verification.worksheetRoles.length > 1 && (
        <details
          data-testid="workbook-worksheet-inventory"
          style={{
            marginBottom: '14px',
            padding: '12px 14px',
            borderRadius: '10px',
            background: 'rgba(15, 23, 42, 0.6)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
          }}
        >
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '0.84rem', color: '#e2e8f0' }}>
            Workbook Worksheet Inventory ({verification.worksheetRoles.length} worksheets:{' '}
            {verification.worksheetRoles.filter((w) => w.role !== 'HIDDEN_EXCLUDED').length} visible,{' '}
            {verification.worksheetRoles.filter((w) => w.role === 'HIDDEN_EXCLUDED').length} hidden excluded)
          </summary>
          <div style={{ marginTop: '10px', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', color: '#e2e8f0' }}>
              <thead>
                <tr style={{ background: '#020617', color: '#cbd5e1', textAlign: 'left' }}>
                  <th style={{ padding: '7px 9px' }}>Worksheet</th>
                  <th style={{ padding: '7px 9px' }}>Visibility</th>
                  <th style={{ padding: '7px 9px' }}>Classified Role</th>
                  <th style={{ padding: '7px 9px', textAlign: 'right' }}>Priced Items</th>
                  <th style={{ padding: '7px 9px', textAlign: 'right' }}>Formulas</th>
                  <th style={{ padding: '7px 9px' }}>Summary / Handling</th>
                </tr>
              </thead>
              <tbody>
                {verification.worksheetRoles.map((ws) => {
                  const badge = worksheetRoleLabel(ws.role);
                  return (
                    <tr key={ws.sheetName} style={{ borderTop: '1px solid rgba(148, 163, 184, 0.14)' }}>
                      <td style={{ padding: '7px 9px', fontWeight: 600 }}>{ws.sheetName}</td>
                      <td style={{ padding: '7px 9px', color: ws.role === 'HIDDEN_EXCLUDED' ? '#94a3b8' : '#6ee7b7' }}>
                        {ws.visibility === 'hidden' || ws.visibility === 'veryHidden' ? 'Hidden' : 'Visible'}
                      </td>
                      <td style={{ padding: '7px 9px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: '10px',
                            background: badge.bg,
                            color: badge.color,
                            border: badge.border,
                            fontSize: '0.71rem',
                            fontWeight: 600,
                            lineHeight: 1.3,
                            whiteSpace: 'normal',
                          }}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: '7px 9px', textAlign: 'right' }}>{ws.pricedItemCount ?? 0}</td>
                      <td style={{ padding: '7px 9px', textAlign: 'right' }}>
                        {ws.formulaCount ?? 0}
                        {(ws.externalRefCount ?? 0) > 0 ? ` (${ws.externalRefCount} ext)` : ''}
                      </td>
                      <td style={{ padding: '7px 9px', color: '#94a3b8' }}>{ws.summaryNote || ws.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* Non-Blocking Supporting External Link Warnings */}
      {warningNotices.length > 0 && (
        <details
          style={{
            marginBottom: '14px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
          }}
        >
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.8rem', color: '#fde68a' }}>
            Supporting-Sheet External Workbook Reference Notices ({warningNotices.length} non-blocking cached-only reference{warningNotices.length === 1 ? '' : 's'}; external files are never fetched)
          </summary>
          <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontSize: '0.76rem', color: '#cbd5e1', lineHeight: 1.5 }}>
            {warningNotices.slice(0, 15).map((w, idx) => (
              <li key={`${w.cellRef}-${idx}`}>
                <code style={{ color: '#fde68a' }}>{w.cellRef}</code> ({w.formulaText}): cached value {String(w.actualValue ?? '—')} preserved
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Discrepancies Table — ONLY shown when genuine blocking calculation/formula/contract mismatches exist */}
      {isDiscrepancy && blockingDiscrepancies.length > 0 && (
        <div style={{ marginBottom: '14px', overflowX: 'auto' }}>
          <div style={{ fontWeight: 700, color: '#fca5a5', fontSize: '0.86rem', marginBottom: '6px' }}>
            Blocking Discrepancies Requiring Attention ({blockingDiscrepancies.length})
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', color: '#e2e8f0' }}>
            <thead>
              <tr style={{ background: 'rgba(239, 68, 68, 0.14)', textAlign: 'left' }}>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Item</th>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Worksheet / Cell</th>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Expected</th>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Actual</th>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Difference</th>
                <th style={{ padding: '7px 10px', borderBottom: '1px solid rgba(239,68,68,0.3)' }}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {blockingDiscrepancies.slice(0, 25).map((d, idx) => (
                <tr key={`${d.code}-${d.cellRef}-${idx}`} style={{ borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
                  <td style={{ padding: '7px 10px', fontWeight: 600 }}>{d.item}</td>
                  <td style={{ padding: '7px 10px', fontFamily: 'monospace' }}>{d.cellRef}</td>
                  <td style={{ padding: '7px 10px' }}>
                    {typeof d.expectedValue === 'number' ? fmtPhp(d.expectedValue) : String(d.expectedValue ?? '—')}
                  </td>
                  <td style={{ padding: '7px 10px' }}>
                    {typeof d.actualValue === 'number' ? fmtPhp(d.actualValue) : String(d.actualValue ?? '—')}
                  </td>
                  <td style={{ padding: '7px 10px', color: '#fca5a5', fontWeight: 600 }}>
                    {d.difference !== null ? fmtPhp(d.difference) : '—'}
                  </td>
                  <td style={{ padding: '7px 10px', color: '#cbd5e1' }}>{d.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {blockingDiscrepancies.length > 25 && (
            <div style={{ color: '#94a3b8', fontSize: '0.76rem', marginTop: '6px' }}>
              Showing first 25 of {blockingDiscrepancies.length} blocking discrepancies.
            </div>
          )}
        </div>
      )}

      {/* Authorized Contract-Import Control into Existing Project Workspace */}
      {!hasWorkspaceBoq && !isBoqLocked && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: 'rgba(15, 23, 42, 0.9)',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ flex: '1 1 280px' }}>
            <div style={{ fontWeight: 700, color: '#e2e8f0', fontSize: '0.86rem' }}>
              Populate Existing Project Workspace BOQ
            </div>
            <div style={{ color: '#94a3b8', fontSize: '0.78rem', marginTop: '3px' }}>
              {isMatch
                ? 'Applies verified pay items and headings into existing Project Workspace tabs (Contract Value & BOQ, Procurement Benchmark, Master Materials, Profitability, and Scheduling). Requires authorized contract-import permission (not a second commercial approval) and does NOT auto-create PRRs, purchase orders, payments, billings, or variations.'
                : isMissingContract
                  ? 'Record the official awarded contract amount from verified NOA or signed contract evidence before populating the Project Workspace BOQ. You may safely continue navigating the project while waiting.'
                  : 'Resolve the reported calculation, formula, or contract-total discrepancies before populating the Project Workspace BOQ.'}
            </div>
          </div>

          {isMatch && canPopulateWorkspaceBoq && !isSimulatingRole && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                value={confirmationNote}
                onChange={(e) => setConfirmationNote(e.target.value)}
                placeholder="Audit confirmation note"
                aria-label="Audit confirmation note"
                style={{
                  padding: '7px 10px',
                  borderRadius: '6px',
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  background: '#0f172a',
                  color: '#f8fafc',
                  fontSize: '0.8rem',
                  minWidth: '220px',
                }}
              />
              <button
                type="button"
                disabled={isPending || confirmationNote.trim().length < 5}
                onClick={handlePopulateWorkspaceBoq}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  background: isPending ? '#475569' : '#10b981',
                  color: '#022c22',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: isPending ? 'wait' : 'pointer',
                }}
              >
                {isPending ? 'Populating…' : 'Populate Project Workspace BOQ'}
              </button>
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          style={{
            marginTop: '10px',
            padding: '10px 12px',
            borderRadius: '8px',
            background: feedback.kind === 'ok' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
            border: feedback.kind === 'ok' ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(239, 68, 68, 0.45)',
            color: feedback.kind === 'ok' ? '#6ee7b7' : '#fca5a5',
            fontSize: '0.82rem',
          }}
        >
          {feedback.text}
        </div>
      )}
    </section>
  );
}
