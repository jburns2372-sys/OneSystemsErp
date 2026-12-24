'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  FiUpload,
  FiFileText,
  FiLock,
  FiTrash2,
  FiDownload,
  FiDatabase,
  FiCpu,
  FiMaximize,
  FiPlus,
  FiChevronDown,
  FiChevronUp,
  FiAlertCircle,
  FiCheckCircle,
  FiExternalLink,
  FiSearch,
} from 'react-icons/fi';
import {
  uploadAccomplishmentFileAction,
  deleteAccomplishmentFileAction,
  extractAccomplishmentDataAction,
  aiValidateAccomplishmentAction,
  createSuccessiveBillingAction,
} from '@/app/actions/accomplishmentFileActions';
import ProjectAccomplishmentRowActions from '@/app/projects/[id]/ProjectAccomplishmentRowActions';
import ProjectBillingRowActions from '@/app/projects/[id]/ProjectBillingRowActions';
import ApplicableRulesPanel from '@/components/ApplicableRulesPanel';
import { ACCOMPLISHMENT_REPORT_CATALOG } from '@/lib/accomplishments/report-catalog';
import type {
  AccomplishmentDashboardTab,
  UnifiedAccomplishmentsWorkspaceData,
  UnifiedProjectAccomplishmentSnapshot,
} from '@/lib/accomplishments/unified-types';

const php = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Restricted';
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
};

const pct = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  return `${value.toFixed(2)}%`;
};

const shortDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: '2-digit' });
};

function StatusPill({ status }: { status: string }) {
  const s = String(status || '').toUpperCase();
  let bg = 'rgba(245, 158, 11, 0.18)';
  let color = '#fcd34d';
  if (['APPROVED', 'BILLED', 'PAID', 'VERIFIED', 'ACTIVE'].includes(s)) {
    bg = 'rgba(16, 185, 129, 0.2)';
    color = '#6ee7b7';
  } else if (['PARTIALLY_PAID', 'FOR_REVIEW', 'ENDORSED', 'SUBMITTED'].includes(s)) {
    bg = 'rgba(59, 130, 246, 0.2)';
    color = '#93c5fd';
  } else if (['REJECTED', 'CANCELLED', 'VOID', 'DELAYED'].includes(s)) {
    bg = 'rgba(239, 68, 68, 0.2)';
    color = '#fca5a5';
  }
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '4px 10px',
        borderRadius: '999px',
        fontSize: '0.74rem',
        fontWeight: 700,
        letterSpacing: '0.03em',
        background: bg,
        color,
        whiteSpace: 'nowrap',
      }}
    >
      {s.replace(/_/g, ' ')}
    </span>
  );
}

const TABS: Array<{ id: AccomplishmentDashboardTab; label: string }> = [
  { id: 'overview', label: 'OVERVIEW' },
  { id: 'record', label: 'RECORD ACCOMPLISHMENT' },
  { id: 'inspection', label: 'INSPECTION & APPROVAL' },
  { id: 'billings', label: 'PROGRESS BILLINGS' },
  { id: 'documents', label: 'DOCUMENTS & HISTORY' },
];

export default function AccomplishmentDashboardClient({
  workspace,
  initialTab = 'overview',
}: {
  workspace: UnifiedAccomplishmentsWorkspaceData;
  initialTab?: AccomplishmentDashboardTab;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AccomplishmentDashboardTab>(initialTab);
  const [showSecondaryFinancials, setShowSecondaryFinancials] = useState(false);
  const [boqSearch, setBoqSearch] = useState('');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [expandedAccId, setExpandedAccId] = useState<string | null>(null);
  const [showLegacyModalProjectId, setShowLegacyModalProjectId] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  const snap: UnifiedProjectAccomplishmentSnapshot | null = workspace.selectedProject;
  const caps = workspace.capabilities;

  const filteredBoq = useMemo(() => {
    if (!snap) return [];
    const q = boqSearch.trim().toLowerCase();
    return snap.boqItems.filter((item) => {
      if (incompleteOnly && item.remainingEligibleQuantity <= 0.0001) return false;
      if (!q) return true;
      return (
        item.itemCode.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [snap, boqSearch, incompleteOnly]);

  const handleTemplateUpload = async (projectId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.xls')) {
      toast.error('Please upload an Excel (.xlsx or .xls) file.');
      return;
    }
    const toastId = toast.loading('Uploading optional accomplishment template...');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await uploadAccomplishmentFileAction(projectId, formData);
      if (res.success) {
        toast.success('Optional template uploaded and secured.', { id: toastId });
        router.refresh();
      } else {
        toast.error(res.error || 'Failed to upload template.', { id: toastId });
      }
    } catch {
      toast.error('Network error during upload.', { id: toastId });
    }
    e.target.value = '';
  };

  // =========================================================================
  // PORTFOLIO MODE (Consolidated All Authorized Projects — Never mixes edits!)
  // =========================================================================
  if (workspace.mode === 'PORTFOLIO') {
    const pt = workspace.portfolioTotals;
    return (
      <div data-testid="accomplishments-portfolio-view" style={{ maxWidth: '1400px', margin: '0 auto' }}>
        <ApplicableRulesPanel moduleName="Progress Billing" />

        <header
          style={{
            marginBottom: '24px',
            paddingBottom: '18px',
            borderBottom: '1px solid var(--glass-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div>
            <div style={{ fontSize: '0.78rem', color: 'var(--accent-color)', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              Consolidated Portfolio Scope · {workspace.scopeLabel}
            </div>
            <h1 style={{ margin: '4px 0 6px', fontSize: '1.85rem', color: 'var(--text-primary)' }}>
              Accomplishments &amp; Progress Billings
            </h1>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
              Select a project below to inspect, record, approve, or bill accomplishments. Editable transactions remain strictly isolated per project.
            </p>
          </div>
          <span style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
            {pt.projectCount} Authorized Project{pt.projectCount === 1 ? '' : 's'}
          </span>
        </header>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '24px' }}>
          {[
            { label: 'Original Contract Total', value: php(pt.originalContractTotal), color: '#f8fafc' },
            { label: 'Revised Approved Contract', value: php(pt.revisedContractTotal), color: '#38bdf8' },
            { label: 'Approved Accomplishment', value: php(pt.approvedAccomplishmentTotal), color: '#34d399' },
            { label: 'Approved Unbilled', value: php(pt.approvedUnbilledTotal), color: '#fbbf24' },
            { label: 'Gross Billed', value: php(pt.grossBilledTotal), color: '#60a5fa' },
            { label: 'Total Collected', value: php(pt.totalCollected), color: '#4ade80' },
            { label: 'Outstanding Receivables', value: php(pt.outstandingReceivables), color: '#fb923c' },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                background: 'var(--bg-secondary)',
                border: '1px solid var(--glass-border)',
                borderRadius: '12px',
                padding: '16px',
              }}
            >
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>{card.label}</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: card.color }}>{card.value}</div>
            </div>
          ))}
        </div>

        <div
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--glass-border)',
            borderRadius: '14px',
            overflowX: 'auto',
          }}
        >
          <table data-testid="portfolio-accomplishments-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
            <thead>
              <tr style={{ background: 'rgba(0,0,0,0.35)', borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
                <th style={{ padding: '11px 12px' }}>Project / Contract</th>
                <th style={{ padding: '11px 10px' }}>Status</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Original Contract</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Revised Contract</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Approved Progress</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Gross Billed</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Collected</th>
                <th style={{ padding: '11px 10px', textAlign: 'right' }}>Net Collectible AR</th>
                <th style={{ padding: '11px 12px', textAlign: 'right' }}>Open</th>
              </tr>
            </thead>
            <tbody>
              {workspace.portfolioRows.map((row) => (
                <tr key={row.projectId} data-testid={`portfolio-row-${row.projectId}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                  <td style={{ padding: '11px 12px' }}>
                    <div style={{ fontWeight: 700, color: '#fff' }}>{row.name}</div>
                    <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
                      {row.contractNumber || row.projectId.slice(0, 8)} · {row.accomplishmentCount} claim(s) · {row.billingCount} billing(s)
                    </div>
                  </td>
                  <td style={{ padding: '11px 10px' }}>
                    <StatusPill status={row.status} />
                  </td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#cbd5e1', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(row.originalContractAmount)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#38bdf8', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(row.revisedContractAmount)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ fontWeight: 700, color: '#34d399', whiteSpace: 'nowrap' }}>{php(row.approvedAccomplishmentValue)}</div>
                    <div style={{ fontSize: '0.74rem', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                      {pct(row.approvedFinancialProgressPct)} of revised
                    </div>
                  </td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#93c5fd', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(row.grossBilledAmount)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#4ade80', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(row.totalCollected)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#fbbf24', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(row.outstandingReceivables)}</td>
                  <td style={{ padding: '11px 12px', textAlign: 'right' }}>
                    <Link
                      href={`/accomplishments?projectId=${row.projectId}`}
                      data-testid={`portfolio-drilldown-${row.projectId}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '6px 12px',
                        borderRadius: '8px',
                        background: '#2563eb',
                        color: '#fff',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                        textDecoration: 'none',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
              {workspace.portfolioRows.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ padding: '32px', textAlign: 'center', color: '#94a3b8' }}>
                    No authorized active projects found in your current scope.
                  </td>
                </tr>
              )}
            </tbody>
            {workspace.portfolioRows.length > 0 && (
              <tfoot>
                <tr style={{ background: 'rgba(15,23,42,0.75)', borderTop: '1px solid rgba(56,189,248,0.28)', fontWeight: 700 }}>
                  <td colSpan={2} style={{ padding: '11px 12px', color: '#38bdf8' }}>
                    Portfolio Totals ({workspace.portfolioRows.length} projects)
                  </td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#e2e8f0', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.originalContractTotal)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#38bdf8', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.revisedContractTotal)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#34d399', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.approvedAccomplishmentTotal)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#93c5fd', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.grossBilledTotal)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#4ade80', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.totalCollected)}</td>
                  <td style={{ padding: '11px 10px', textAlign: 'right', color: '#fbbf24', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{php(pt.outstandingReceivables)}</td>
                  <td style={{ padding: '11px 12px' }} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    );
  }

  // =========================================================================
  // SINGLE PROJECT MODE (Authoritative Unified 5-Tab Workspace)
  // =========================================================================
  if (!snap) {
    return (
      <div style={{ maxWidth: '900px', margin: '32px auto', padding: '28px', background: 'var(--bg-secondary)', borderRadius: '14px', border: '1px solid var(--glass-border)' }}>
        <h2 style={{ marginTop: 0 }}>No Project Selected</h2>
        <p style={{ color: 'var(--text-secondary)' }}>
          Select an authorized project from the top scope selector to view its accomplishments, inspections, and progress billings.
        </p>
      </div>
    );
  }

  const { project, kpis, evmSchedule, crossModule } = snap;
  const activeLegacyTemplates = snap.legacyFiles.filter((f) => f.status === 'ACTIVE');
  const legacyBillingFiles = snap.legacyFiles.filter((f) => f.status === 'BILLING');
  const hasRealTransactions = snap.accomplishments.length > 0 || snap.billings.length > 0;

  return (
    <div data-testid="unified-accomplishments-dashboard" style={{ maxWidth: '1440px', margin: '0 auto' }}>
      <ApplicableRulesPanel moduleName="Progress Billing" />

      {/* Project Header & Primary CTAs */}
      <header
        data-testid="accomplishments-project-header"
        style={{
          marginBottom: '20px',
          padding: '20px 22px',
          borderRadius: '14px',
          background: 'var(--bg-secondary)',
          border: '1px solid var(--glass-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--accent-color)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              {project.contractNumber || project.id.slice(0, 8)}
            </span>
            <StatusPill status={project.status} />
            <span
              style={{
                padding: '3px 10px',
                borderRadius: '999px',
                fontSize: '0.74rem',
                fontWeight: 600,
                background: 'rgba(139, 92, 246, 0.16)',
                color: '#c4b5fd',
              }}
            >
              {project.contractMeasurementLabel}
            </span>
          </div>
          <h1 style={{ margin: '0 0 4px', fontSize: '1.65rem', color: 'var(--text-primary)' }}>
            {project.name}
          </h1>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
            Unified Accomplishments, Verification, Progress Billing &amp; Earned Value · Single authoritative ERP ledger (record once, reuse everywhere).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {caps.canCreateAccomplishment && (
            <Link
              href={`/accomplishments/${project.id}/new`}
              data-testid="btn-record-accomplishment-primary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                minHeight: '44px',
                padding: '10px 18px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #059669, #10b981)',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.86rem',
                textDecoration: 'none',
              }}
            >
              <FiPlus size={16} /> + RECORD ACCOMPLISHMENT
            </Link>
          )}
          {caps.canGenerateBilling && kpis.approvedUnbilledClaimsCount > 0 && (
            <Link
              href={`/progress-billings/${project.id}/generate`}
              data-testid="btn-generate-billing-primary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                minHeight: '44px',
                padding: '10px 18px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.86rem',
                textDecoration: 'none',
              }}
            >
              GENERATE PROGRESS BILLING ({kpis.approvedUnbilledClaimsCount})
            </Link>
          )}
          <Link
            href={`/collections?projectId=${project.id}`}
            data-testid="link-finance-collections"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              minHeight: '44px',
              padding: '10px 14px',
              borderRadius: '10px',
              background: 'rgba(59, 130, 246, 0.14)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              color: '#93c5fd',
              fontWeight: 600,
              fontSize: '0.84rem',
              textDecoration: 'none',
            }}
          >
            Finance Collections <FiExternalLink size={14} />
          </Link>
        </div>
      </header>

      {/* 5 Simplified Primary Tabs */}
      <nav
        role="tablist"
        aria-label="Accomplishments workspace sections"
        style={{
          display: 'flex',
          gap: '8px',
          flexWrap: 'wrap',
          marginBottom: '20px',
          borderBottom: '1px solid var(--glass-border)',
          paddingBottom: '12px',
        }}
      >
        {TABS.map((t) => {
          const isActive = activeTab === t.id;
          let badge: number | null = null;
          if (t.id === 'inspection' && kpis.pendingInspectionsCount + kpis.pendingApprovalsCount > 0) {
            badge = kpis.pendingInspectionsCount + kpis.pendingApprovalsCount;
          } else if (t.id === 'billings' && snap.billings.length > 0) {
            badge = snap.billings.length;
          }
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`tab-accomplishments-${t.id}`}
              onClick={() => setActiveTab(t.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                minHeight: '44px',
                padding: '8px 16px',
                borderRadius: '10px',
                border: isActive ? '1px solid var(--accent-color)' : '1px solid var(--glass-border)',
                background: isActive ? 'rgba(0, 240, 255, 0.14)' : 'var(--bg-secondary)',
                color: isActive ? '#ffffff' : 'var(--text-secondary)',
                fontWeight: isActive ? 700 : 600,
                fontSize: '0.82rem',
                letterSpacing: '0.04em',
                cursor: 'pointer',
              }}
            >
              <span>{t.label}</span>
              {badge !== null && (
                <span
                  style={{
                    padding: '2px 7px',
                    borderRadius: '999px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    background: isActive ? 'var(--accent-color)' : 'rgba(148, 163, 184, 0.2)',
                    color: isActive ? '#06060c' : '#e2e8f0',
                  }}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* =================================================================== */}
      {/* TAB 1: OVERVIEW                                                     */}
      {/* =================================================================== */}
      {activeTab === 'overview' && (
        <section data-testid="panel-accomplishments-overview" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Primary Executive KPI Strip */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: '14px' }}>
            <div data-testid="kpi-original-contract" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Original Contract Amount</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f8fafc', marginTop: '4px' }}>{php(kpis.originalContractAmount)}</div>
              <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '4px' }}>Preserved awarded contract baseline</div>
            </div>

            <div data-testid="kpi-revised-contract" style={{ background: 'var(--bg-secondary)', border: '1px solid rgba(56,189,248,0.35)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Revised Approved Contract</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#38bdf8', marginTop: '4px' }}>{php(kpis.revisedApprovedContractAmount)}</div>
              <div style={{ fontSize: '0.74rem', color: '#7dd3fc', marginTop: '4px' }}>
                Approved VOs: {crossModule.approvedVariationOrdersCount} ({crossModule.netApprovedVariationAmount >= 0 ? '+' : ''}
                {php(crossModule.netApprovedVariationAmount)})
              </div>
            </div>

            <div data-testid="kpi-physical-progress" style={{ background: 'var(--bg-secondary)', border: '1px solid rgba(16,185,129,0.35)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Verified Physical / Financial Progress</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#34d399', marginTop: '4px' }}>
                {pct(kpis.actualVerifiedPhysicalProgressPct)}
              </div>
              <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: '4px' }}>
                Approved Financial: {pct(kpis.approvedFinancialProgressPct)} · Billed Financial: {pct(kpis.billedFinancialProgressPct)} · Planned: {pct(kpis.plannedPhysicalProgressPct)}
              </div>
            </div>

            <div data-testid="kpi-approved-accomplishment" style={{ background: 'var(--bg-secondary)', border: '1px solid rgba(16,185,129,0.35)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Approved Accomplishment Value</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#4ade80', marginTop: '4px' }}>{php(kpis.approvedAccomplishmentValue)}</div>
              <div style={{ fontSize: '0.74rem', color: '#fbbf24', marginTop: '4px' }}>
                Approved Unbilled: {php(kpis.approvedUnbilledAmount)}
              </div>
            </div>

            <div data-testid="kpi-gross-billed" style={{ background: 'var(--bg-secondary)', border: '1px solid rgba(59,130,246,0.35)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Gross Billed / Net Amount Due</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#60a5fa', marginTop: '4px' }}>{php(kpis.grossBilledAmount)}</div>
              <div style={{ fontSize: '0.74rem', color: '#cbd5e1', marginTop: '4px' }}>Net Due: {php(kpis.netAmountDue)}</div>
            </div>

            <div data-testid="kpi-collections" style={{ background: 'var(--bg-secondary)', border: '1px solid rgba(251,146,60,0.35)', borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Collected / Outstanding Receivable</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#4ade80', marginTop: '4px' }}>{php(kpis.totalCollected)}</div>
              <div style={{ fontSize: '0.74rem', color: '#fb923c', fontWeight: 700, marginTop: '4px' }}>
                Outstanding: {php(kpis.outstandingReceivables)}
              </div>
            </div>
          </div>

          {/* Expandable Secondary Financial, Retention, Schedule & Cost-Based EVM Details */}
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', overflow: 'hidden' }}>
            <button
              type="button"
              data-testid="btn-toggle-secondary-financials"
              onClick={() => setShowSecondaryFinancials(!showSecondaryFinancials)}
              style={{
                width: '100%',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '14px 18px',
                background: 'rgba(15, 23, 42, 0.5)',
                border: 'none',
                color: '#e2e8f0',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              <span>Secondary Financial Controls, Retention, Schedule Variance &amp; Cost-Based EVM</span>
              {showSecondaryFinancials ? <FiChevronUp size={18} /> : <FiChevronDown size={18} />}
            </button>

            {showSecondaryFinancials && (
              <div data-testid="secondary-financials-panel" style={{ padding: '18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Retention Held ({project.retentionPercentage}%)</div>
                  <div style={{ fontSize: '1.08rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>{php(kpis.retentionHeld)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Outstanding Advance Recovery</div>
                  <div style={{ fontSize: '1.08rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>{php(kpis.outstandingAdvanceRecovery)}</div>
                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Recovered: {php(kpis.totalAdvanceRecovered)}</div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Schedule Variance (Physical vs. Planned)</div>
                  <div style={{ fontSize: '1.08rem', fontWeight: 700, color: kpis.scheduleVariancePct !== null && kpis.scheduleVariancePct < 0 ? '#fca5a5' : '#6ee7b7', marginTop: '4px' }}>
                    {kpis.scheduleVariancePct !== null ? `${kpis.scheduleVariancePct >= 0 ? '+' : ''}${kpis.scheduleVariancePct.toFixed(2)}%` : 'Insufficient baseline data'}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                    Cutoff {evmSchedule.effectiveCutoffDate} · Delayed: {evmSchedule.delayedActivitiesCount}/{evmSchedule.totalActivitiesCount}
                  </div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.06)' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Pending Inspections / Approvals</div>
                  <div style={{ fontSize: '1.08rem', fontWeight: 700, color: '#fcd34d', marginTop: '4px' }}>
                    {kpis.pendingInspectionsCount} Insp · {kpis.pendingApprovalsCount} Appr
                  </div>
                </div>
                <div style={{ padding: '12px', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.06)', gridColumn: '1 / -1' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#93c5fd' }}>
                      Cost-Based Earned Value Management ({evmSchedule.evmStatusLabel})
                    </span>
                    <span style={{ fontSize: '0.72rem', color: '#64748b' }}>{evmSchedule.basisNote}</span>
                  </div>
                  {evmSchedule.evmAvailable ? (
                    <div data-testid="evm-metrics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', fontSize: '0.84rem' }}>
                      <div data-testid="evm-bac">BAC: <strong>{php(evmSchedule.bac)}</strong></div>
                      <div data-testid="evm-pv">PV: <strong>{evmSchedule.pv !== null ? php(evmSchedule.pv) : 'Insufficient baseline data'}</strong></div>
                      <div data-testid="evm-ev">EV: <strong>{php(evmSchedule.ev)}</strong></div>
                      <div data-testid="evm-ac">AC: <strong>{php(evmSchedule.ac)}</strong></div>
                      <div data-testid="evm-sv">SV: <strong>{evmSchedule.sv !== null ? php(evmSchedule.sv) : 'N/A'}</strong></div>
                      <div data-testid="evm-cv">CV: <strong>{evmSchedule.cv !== null ? php(evmSchedule.cv) : 'N/A'}</strong></div>
                      <div data-testid="evm-spi">SPI: <strong>{evmSchedule.spi !== null ? evmSchedule.spi.toFixed(2) : 'N/A'}</strong></div>
                      <div data-testid="evm-cpi">CPI: <strong>{evmSchedule.cpi !== null ? evmSchedule.cpi.toFixed(2) : 'N/A'}</strong></div>
                      <div data-testid="evm-eac">EAC: <strong>{evmSchedule.eac !== null ? php(evmSchedule.eac) : 'N/A'}</strong></div>
                    </div>
                  ) : (
                    <div data-testid="evm-insufficient-baseline" style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
                      {evmSchedule.evmStatusLabel}. Target Direct Cost Budget: {php(evmSchedule.targetDirectCostBudget)} · Committed: {php(evmSchedule.committedCost)} · Actual Incurred Cost: {php(evmSchedule.actualIncurredCost)}.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Actionable "What Needs Attention" */}
          <div data-testid="what-needs-attention-panel" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '1rem', color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FiAlertCircle color="#fbbf24" /> What Needs Attention
            </h2>
            {snap.attentionAlerts.length === 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#6ee7b7', fontSize: '0.88rem' }}>
                <FiCheckCircle /> All recorded accomplishments and billings are up to date with no pending operational blockers.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {snap.attentionAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '10px',
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background:
                        alert.severity === 'action'
                          ? 'rgba(16, 185, 129, 0.08)'
                          : alert.severity === 'warning'
                          ? 'rgba(245, 158, 11, 0.1)'
                          : 'rgba(59, 130, 246, 0.1)',
                      border: '1px solid rgba(255,255,255,0.08)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#f8fafc' }}>{alert.title}</div>
                      <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: '2px' }}>{alert.detail}</div>
                    </div>
                    {alert.href ? (
                      <Link
                        href={alert.href}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          background: '#2563eb',
                          color: '#fff',
                          fontWeight: 700,
                          fontSize: '0.8rem',
                          textDecoration: 'none',
                        }}
                      >
                        {alert.actionLabel || 'Open'}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveTab(alert.targetTab)}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          background: 'rgba(255,255,255,0.1)',
                          border: '1px solid var(--glass-border)',
                          color: '#fff',
                          fontWeight: 700,
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        {alert.actionLabel || 'View'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Authoritative Transactions Summary (Actual Accomplishments + Actual Progress Billings Side-by-Side / Stacked) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: '18px' }}>
            {/* Actual Accomplishments Summary */}
            <div data-testid="overview-accomplishments-card" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h2 style={{ margin: 0, fontSize: '1rem', color: '#fff' }}>
                  Accomplishment Transactions ({snap.accomplishments.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('inspection')}
                  style={{ background: 'none', border: 'none', color: '#38bdf8', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
                >
                  Open Inspection Queue →
                </button>
              </div>
              {snap.accomplishments.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', margin: '12px 0' }}>
                  No accomplishment recorded. Record progress to begin.
                </p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
                        <th style={{ padding: '8px 6px' }}>Claim / Period</th>
                        <th style={{ padding: '8px 6px' }}>Date</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>Approved Amt</th>
                        <th style={{ padding: '8px 6px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snap.accomplishments.map((acc) => (
                        <tr key={acc.id} data-testid={`overview-acc-row-${acc.id}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                          <td style={{ padding: '10px 6px', fontWeight: 600, color: '#f8fafc' }}>{acc.billingPeriod}</td>
                          <td style={{ padding: '10px 6px', color: '#94a3b8' }}>{shortDate(acc.accomplishmentDate)}</td>
                          <td style={{ padding: '10px 6px', textAlign: 'right', fontWeight: 700, color: '#34d399' }}>
                            {php(acc.approvedAmount ?? acc.claimedAmount)}
                          </td>
                          <td style={{ padding: '10px 6px' }}>
                            <StatusPill status={acc.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Actual Progress Billings Summary */}
            <div data-testid="overview-billings-card" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h2 style={{ margin: 0, fontSize: '1rem', color: '#fff' }}>
                  Progress Billings &amp; Collections ({snap.billings.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('billings')}
                  style={{ background: 'none', border: 'none', color: '#38bdf8', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
                >
                  Open Billings Tab →
                </button>
              </div>
              {snap.billings.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', margin: '12px 0' }}>
                  {kpis.approvedUnbilledClaimsCount > 0
                    ? `${kpis.approvedUnbilledClaimsCount} approved accomplishment(s) are ready to generate a progress billing.`
                    : 'No approved work is currently pending billing.'}
                </p>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
                        <th style={{ padding: '8px 6px' }}>Billing No.</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>Gross</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>Net Due</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>Collected</th>
                        <th style={{ padding: '8px 6px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snap.billings.map((b) => (
                        <tr key={b.id} data-testid={`overview-billing-row-${b.billingNumber}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                          <td style={{ padding: '10px 6px', fontWeight: 700, color: '#60a5fa' }}>{b.billingNumber}</td>
                          <td style={{ padding: '10px 6px', textAlign: 'right', color: '#cbd5e1' }}>{php(b.grossBillingAmount)}</td>
                          <td style={{ padding: '10px 6px', textAlign: 'right', fontWeight: 600, color: '#f8fafc' }}>{php(b.netAmountDue)}</td>
                          <td style={{ padding: '10px 6px', textAlign: 'right', fontWeight: 700, color: '#4ade80' }}>{php(b.collectedAmount)}</td>
                          <td style={{ padding: '10px 6px' }}>
                            <StatusPill status={b.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Traceable Cross-Module Integration Strip */}
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '16px 18px' }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#94a3b8', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Cross-Module Operational Traceability (Supporting Evidence Only — Never Substitutes Verified Installation)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px', fontSize: '0.82rem' }}>
              <div>Approved VOs: <strong>{crossModule.approvedVariationOrdersCount}</strong></div>
              <div>Subcontracts: <strong>{crossModule.subcontractPackagesCount}</strong> ({php(crossModule.subcontractApprovedContractTotal)})</div>
              <div>Job Orders: <strong>{crossModule.jobOrdersCount}</strong></div>
              <div>Open MRFs: <strong>{crossModule.openMaterialRequestsCount}</strong></div>
              <div>Approved POs: <strong>{crossModule.approvedPurchaseOrdersCount}</strong></div>
              <div>Deliveries / Issuances: <strong>{crossModule.deliveriesReceivedCount} / {crossModule.materialIssuancesCount}</strong></div>
              <div>Source Docs: <strong>{crossModule.sourceDocumentsCount}</strong></div>
              {caps.canViewCostingAndEvm && (
                <div>
                  Payroll / Equip: <strong>{php(crossModule.payrollCostTotal)} / {php(crossModule.equipmentCostTotal)}</strong>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TAB 2: RECORD ACCOMPLISHMENT (BOQ-Based Status & Entry Launcher)    */}
      {/* =================================================================== */}
      {activeTab === 'record' && (
        <section data-testid="panel-accomplishments-record" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--glass-border)',
              borderRadius: '12px',
              padding: '18px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: '1.1rem', color: '#fff' }}>
                Approved BOQ Progress Position ({snap.boqItems.length} Pay Items)
              </h2>
              <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                No template upload is required. Record progress directly against the approved contract BOQ and approved variation orders.
              </p>
            </div>
            {caps.canCreateAccomplishment ? (
              <Link
                href={`/accomplishments/${project.id}/new`}
                data-testid="btn-launch-boq-encoding"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  minHeight: '44px',
                  padding: '10px 18px',
                  borderRadius: '10px',
                  background: '#10b981',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: '0.86rem',
                  textDecoration: 'none',
                }}
              >
                <FiPlus size={16} /> + RECORD ACCOMPLISHMENT
              </Link>
            ) : (
              <span style={{ fontSize: '0.82rem', color: '#fbbf24' }}>
                Read-only for role ({caps.role}). Project Engineers and authorized Managers can record new accomplishments.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '420px' }}>
              <FiSearch style={{ position: 'absolute', left: '12px', top: '13px', color: '#94a3b8' }} />
              <input
                type="text"
                placeholder="Search BOQ item code, description, or category..."
                value={boqSearch}
                onChange={(e) => setBoqSearch(e.target.value)}
                style={{ width: '100%', paddingLeft: '36px' }}
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', color: '#cbd5e1', cursor: 'pointer' }}>
              <input type="checkbox" checked={incompleteOnly} onChange={(e) => setIncompleteOnly(e.target.checked)} />
              Show incomplete items only
            </label>
          </div>

          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'rgba(0,0,0,0.35)', borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
                  <th style={{ padding: '12px 14px' }}>BOQ Code</th>
                  <th style={{ padding: '12px 14px' }}>Description</th>
                  <th style={{ padding: '12px 14px' }}>Unit / Method</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Revised Qty</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Prev Approved</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Pending Claims</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Remaining Eligible</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Cum. %</th>
                  {caps.canViewContractRates && <th style={{ padding: '12px 14px', textAlign: 'right' }}>Approved Value</th>}
                </tr>
              </thead>
              <tbody>
                {filteredBoq.map((item) => (
                  <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 700, color: '#38bdf8', whiteSpace: 'nowrap' }}>{item.itemCode}</td>
                    <td style={{ padding: '12px 14px', color: '#f8fafc', maxWidth: '340px' }}>
                      <div>{item.description}</div>
                      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                        {item.category}
                        {item.scheduleActivityName ? ` · Schedule: ${item.scheduleActivityName}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '12px 14px', color: '#cbd5e1', whiteSpace: 'nowrap' }}>
                      {item.unit} · {item.measurementMethod === 'LUMP_SUM_PCT' ? 'Lump Sum' : 'Unit Rate'}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', color: '#f8fafc' }}>{item.revisedContractQuantity.toLocaleString('en-PH', { maximumFractionDigits: 2 })}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', color: '#34d399', fontWeight: 600 }}>{item.previousApprovedQuantity.toLocaleString('en-PH', { maximumFractionDigits: 2 })}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', color: item.pendingClaimQuantity > 0 ? '#fbbf24' : '#64748b' }}>{item.pendingClaimQuantity.toLocaleString('en-PH', { maximumFractionDigits: 2 })}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700, color: item.scopeBelowApprovedException ? '#fca5a5' : '#e2e8f0' }}>
                      {item.remainingEligibleQuantity.toLocaleString('en-PH', { maximumFractionDigits: 2 })}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700, color: '#38bdf8' }}>{pct(item.cumulativePercentage)}</td>
                    {caps.canViewContractRates && (
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 600, color: '#4ade80' }}>{php(item.approvedAmountToDate)}</td>
                    )}
                  </tr>
                ))}
                {filteredBoq.length === 0 && (
                  <tr>
                    <td colSpan={caps.canViewContractRates ? 9 : 8} style={{ padding: '28px', textAlign: 'center', color: '#94a3b8' }}>
                      No matching BOQ items found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TAB 3: INSPECTION & APPROVAL WORKFLOW                               */}
      {/* =================================================================== */}
      {activeTab === 'inspection' && (
        <section data-testid="panel-accomplishments-inspection" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
              <thead>
                <tr style={{ background: 'rgba(0,0,0,0.35)', borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
                  <th style={{ padding: '14px 16px' }}>Claim / Period</th>
                  <th style={{ padding: '14px 16px' }}>Date</th>
                  <th style={{ padding: '14px 16px' }}>Items / Inspection</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Amount</th>
                  <th style={{ padding: '14px 16px' }}>Workflow Stage</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {snap.accomplishments.map((acc) => {
                  const isExpanded = expandedAccId === acc.id;
                  return (
                    <React.Fragment key={acc.id}>
                      <tr data-testid={`inspection-acc-row-${acc.id}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                        <td style={{ padding: '14px 16px' }}>
                          <button
                            type="button"
                            data-testid={`btn-toggle-acc-items-${acc.id}`}
                            onClick={() => setExpandedAccId(isExpanded ? null : acc.id)}
                            style={{ background: 'none', border: 'none', color: '#f8fafc', fontWeight: 700, cursor: 'pointer', padding: 0, textAlign: 'left' }}
                          >
                            {isExpanded ? '▼ ' : '▶ '} {acc.billingPeriod}
                          </button>
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
                            Prepared by: {acc.preparedByName || 'Project Team'} · Evidence files: {acc.evidenceCount}
                          </div>
                        </td>
                        <td style={{ padding: '14px 16px', color: '#cbd5e1' }}>{shortDate(acc.accomplishmentDate)}</td>
                        <td style={{ padding: '14px 16px' }}>
                          <span
                            data-testid={`acc-inspect-badge-${acc.id}`}
                            style={{
                              padding: '3px 9px',
                              borderRadius: '999px',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              background: acc.allItemsInspected ? 'rgba(14,165,233,0.18)' : 'rgba(148,163,184,0.16)',
                              color: acc.allItemsInspected ? '#7dd3fc' : '#cbd5e1',
                            }}
                          >
                            {acc.allItemsInspected
                              ? `VERIFIED (${acc.verifiedItemCount}/${acc.itemCount})`
                              : `PENDING (${acc.verifiedItemCount}/${acc.itemCount})`}
                          </span>
                        </td>
                        <td data-testid={`acc-row-amount-${acc.id}`} style={{ padding: '14px 16px', textAlign: 'right', fontWeight: 700, color: '#34d399' }}>
                          {php(acc.approvedAmount ?? acc.claimedAmount)}
                        </td>
                        <td data-testid={`acc-row-status-${acc.id}`} style={{ padding: '14px 16px' }}>
                          <StatusPill status={acc.status} />
                          <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '3px' }}>{acc.canonicalStageLabel}</div>
                        </td>
                        <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                          <ProjectAccomplishmentRowActions
                            projectId={project.id}
                            accomplishmentId={acc.id}
                            billingPeriod={acc.billingPeriod}
                            status={acc.status}
                            allItemsInspected={acc.allItemsInspected}
                            canInspect={caps.canInspect}
                            canEndorse={caps.canEndorse}
                            canApprove={caps.canApproveAccomplishment}
                            isSelfPreparer={Boolean(acc.preparedById && acc.preparedById === workspace.actorUserId)}
                            hasEndorsement={Boolean(acc.endorsedById)}
                            items={acc.items.map((l) => ({
                              id: l.id,
                              itemCode: l.itemCode,
                              description: l.description,
                              unit: l.unit,
                              claimedQuantity: l.claimedQuantity,
                              verifiedQuantity: l.verifiedQuantity,
                            }))}
                          />
                          {acc.status === 'APPROVED' && caps.canGenerateBilling && (
                            <Link
                              href={`/progress-billings/${project.id}/generate`}
                              style={{ color: '#60a5fa', fontWeight: 700, fontSize: '0.82rem', marginLeft: '8px', textDecoration: 'none' }}
                            >
                              Bill Now →
                            </Link>
                          )}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={6} style={{ padding: '14px 20px', background: 'rgba(0,0,0,0.28)' }}>
                            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#93c5fd', marginBottom: '8px' }}>
                              Itemized Claimed vs. Verified vs. Approved Quantities
                            </div>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                              <thead>
                                <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
                                  <th style={{ padding: '6px' }}>BOQ Item</th>
                                  <th style={{ padding: '6px', textAlign: 'right' }}>Claimed</th>
                                  <th style={{ padding: '6px', textAlign: 'right' }}>Verified</th>
                                  <th style={{ padding: '6px', textAlign: 'right' }}>Deferred/Rej.</th>
                                  <th style={{ padding: '6px', textAlign: 'right' }}>Approved</th>
                                  <th style={{ padding: '6px' }}>Inspector</th>
                                  <th style={{ padding: '6px', textAlign: 'right' }}>Amount</th>
                                </tr>
                              </thead>
                              <tbody>
                                {acc.items.map((line) => (
                                  <tr key={line.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                                    <td style={{ padding: '7px 6px', color: '#e2e8f0' }}>
                                      <strong>{line.itemCode}</strong> — {line.description}
                                    </td>
                                    <td style={{ padding: '7px 6px', textAlign: 'right' }}>{line.claimedQuantity} {line.unit}</td>
                                    <td style={{ padding: '7px 6px', textAlign: 'right', color: '#7dd3fc' }}>
                                      {line.verifiedQuantity !== null ? `${line.verifiedQuantity} ${line.unit}` : 'Pending'}
                                    </td>
                                    <td style={{ padding: '7px 6px', textAlign: 'right', color: line.rejectedOrDeferredQuantity > 0 ? '#fca5a5' : '#64748b' }}>
                                      {line.rejectedOrDeferredQuantity}
                                    </td>
                                    <td style={{ padding: '7px 6px', textAlign: 'right', color: '#34d399', fontWeight: 700 }}>
                                      {line.approvedQuantity !== null ? `${line.approvedQuantity} ${line.unit}` : '—'}
                                    </td>
                                    <td style={{ padding: '7px 6px', color: '#94a3b8' }}>
                                      {line.inspectorName ? `${line.inspectorName} (${shortDate(line.dateInspected)})` : 'Awaiting inspection'}
                                    </td>
                                    <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 600 }}>{php(line.currentAmount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {snap.accomplishments.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: '#94a3b8' }}>
                      No accomplishment recorded. Record progress to begin.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PROGRESS BILLINGS (Authoritative Billing + Finance Link)     */}
      {/* =================================================================== */}
      {activeTab === 'billings' && (
        <section data-testid="panel-accomplishments-billings" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--glass-border)',
              borderRadius: '12px',
              padding: '18px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: '1.1rem', color: '#fff' }}>
                Progress Billings &amp; Finance Collections Reconciliation
              </h2>
              <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                {kpis.approvedUnbilledClaimsCount > 0
                  ? `${kpis.approvedUnbilledClaimsCount} approved accomplishment(s) totaling ${php(kpis.approvedUnbilledAmount)} ready for billing.`
                  : 'No approved work is currently pending billing.'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {caps.canGenerateBilling && kpis.approvedUnbilledClaimsCount > 0 && (
                <Link
                  href={`/progress-billings/${project.id}/generate`}
                  data-testid="btn-tab-generate-billing"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    minHeight: '44px',
                    padding: '10px 18px',
                    borderRadius: '10px',
                    background: '#2563eb',
                    color: '#fff',
                    fontWeight: 700,
                    fontSize: '0.86rem',
                    textDecoration: 'none',
                  }}
                >
                  GENERATE PROGRESS BILLING
                </Link>
              )}
              <Link
                href={`/collections?projectId=${project.id}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  minHeight: '44px',
                  padding: '10px 16px',
                  borderRadius: '10px',
                  background: 'rgba(16,185,129,0.14)',
                  border: '1px solid rgba(16,185,129,0.35)',
                  color: '#6ee7b7',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                  textDecoration: 'none',
                }}
              >
                Open Finance Collections →
              </Link>
            </div>
          </div>

          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', overflowX: 'auto' }}>
            <table data-testid="unified-billings-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ background: 'rgba(0,0,0,0.35)', borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
                  <th style={{ padding: '14px 16px' }}>Billing No.</th>
                  <th style={{ padding: '14px 16px' }}>Date</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Gross Billing</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Retention / WHT</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Net Due</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Collected</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Outstanding</th>
                  <th style={{ padding: '14px 16px' }}>Status</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {snap.billings.map((b) => (
                  <tr key={b.id} data-testid={`billing-row-${b.billingNumber}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: '14px 16px', fontWeight: 700, color: '#60a5fa' }}>
                      <div>{b.billingNumber}</div>
                      <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                        {b.itemCount} BOQ item(s) · {b.payments.length} payment record(s)
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px', color: '#cbd5e1' }}>{shortDate(b.billingDate)}</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: '#f8fafc', fontWeight: 600 }}>{php(b.grossBillingAmount)}</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: '#fca5a5', fontSize: '0.8rem' }}>
                      <div>Ret: -{php(b.retentionAmount)}</div>
                      <div>WHT: -{php(b.withholdingTaxAmount)}</div>
                      {b.advanceRecoveryAmount > 0 && <div>Adv: -{php(b.advanceRecoveryAmount)}</div>}
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', fontWeight: 700, color: '#f8fafc' }}>{php(b.netAmountDue)}</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', fontWeight: 700, color: '#4ade80' }}>{php(b.collectedAmount)}</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', fontWeight: 700, color: b.outstandingBalance > 0 ? '#fbbf24' : '#6ee7b7' }}>
                      {php(b.outstandingBalance)}
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <StatusPill status={b.status} />
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                      {caps.canApproveBilling && (
                        <ProjectBillingRowActions projectId={project.id} billingId={b.id} status={b.status} />
                      )}
                      {caps.canRecordCollection &&
                        ['APPROVED', 'PARTIALLY_PAID'].includes(b.status) &&
                        b.outstandingBalance > 0.009 && (
                          <Link
                            href={`/collections/${b.id}/receive`}
                            style={{
                              display: 'inline-block',
                              background: '#10b981',
                              color: '#fff',
                              padding: '6px 12px',
                              borderRadius: '6px',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              textDecoration: 'none',
                              marginLeft: '8px',
                            }}
                          >
                            Receive Collection
                          </Link>
                        )}
                    </td>
                  </tr>
                ))}
                {snap.billings.length === 0 && (
                  <tr>
                    <td colSpan={9} style={{ padding: '30px', textAlign: 'center', color: '#94a3b8' }}>
                      No approved work is currently pending billing.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TAB 5: DOCUMENTS & HISTORY (Supporting Docs + Legacy Templates)     */}
      {/* =================================================================== */}
      {activeTab === 'documents' && (
        <section data-testid="panel-accomplishments-documents" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Automatic Authoritative Excel & PDF Report Generation (All 16 §19 Reports) */}
          <div data-testid="accomplishments-report-exports-panel" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
            <div style={{ marginBottom: '12px' }}>
              <h2 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#fff' }}>
                Automatic Authoritative Document Generation (Excel &amp; PDF — 16 Reports)
              </h2>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#94a3b8' }}>
                Generated directly from verified ERP accomplishment, billing, collection, and schedule records. Includes project identity, cut-off date, DRAFT watermark when unapproved, and blank signatory lines (never fabricated signatures).
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '10px' }}>
              {ACCOMPLISHMENT_REPORT_CATALOG.map((rep) => {
                const blockedEvm = rep.code === 'EVM' && !caps.canViewCostingAndEvm;
                return (
                  <div
                    key={rep.code}
                    data-testid={`report-export-card-${rep.code}`}
                    style={{
                      padding: '12px',
                      borderRadius: '10px',
                      background: 'rgba(0,0,0,0.25)',
                      border: '1px solid rgba(255,255,255,0.08)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#f8fafc' }}>
                        {rep.number}. {rep.title}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: '2px' }}>{rep.description}</div>
                    </div>
                    {blockedEvm ? (
                      <span style={{ fontSize: '0.72rem', color: '#fbbf24', whiteSpace: 'nowrap' }}>Cost Role Only</span>
                    ) : (
                      <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                        <a
                          href={`/api/accomplishments/export?projectId=${project.id}&report=${rep.code}&format=xlsx`}
                          data-testid={`export-xlsx-${rep.code}`}
                          style={{ padding: '6px 10px', borderRadius: '6px', background: '#059669', color: '#fff', fontSize: '0.74rem', fontWeight: 700, textDecoration: 'none' }}
                        >
                          XLSX
                        </a>
                        <a
                          href={`/api/accomplishments/export?projectId=${project.id}&report=${rep.code}&format=pdf`}
                          data-testid={`export-pdf-${rep.code}`}
                          style={{ padding: '6px 10px', borderRadius: '6px', background: '#2563eb', color: '#fff', fontSize: '0.74rem', fontWeight: 700, textDecoration: 'none' }}
                        >
                          PDF
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Templates and Legacy Files (Preserved Optional Compatibility) */}
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
              <div>
                <h2 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#fff' }}>
                  Templates and Legacy Files (Optional)
                </h2>
                <p style={{ margin: 0, fontSize: '0.82rem', color: '#94a3b8' }}>
                  Optional client Excel templates and legacy saved workbook files. Actual project accomplishments and progress billings are managed in the primary tabs above.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {caps.canManageTemplates && (
                  <>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 14px',
                        background: 'rgba(59,130,246,0.16)',
                        color: '#93c5fd',
                        border: '1px solid rgba(59,130,246,0.35)',
                        borderRadius: '8px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <FiUpload size={15} /> Upload Optional Template
                      <input type="file" style={{ display: 'none' }} accept=".xlsx,.xls" onChange={(e) => handleTemplateUpload(project.id, e)} />
                    </label>
                    {activeLegacyTemplates.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowLegacyModalProjectId(project.id);
                          setSelectedTemplateId('');
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          background: 'rgba(139,92,246,0.16)',
                          color: '#c4b5fd',
                          border: '1px solid rgba(139,92,246,0.35)',
                          borderRadius: '8px',
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <FiFileText size={15} /> Prepare Billing File from Template (Legacy)
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {activeLegacyTemplates.length === 0 && legacyBillingFiles.length === 0 ? (
              <div
                data-testid="legacy-templates-non-misleading-empty"
                style={{
                  padding: '16px',
                  borderRadius: '8px',
                  background: 'rgba(15, 23, 42, 0.5)',
                  border: '1px dashed rgba(148,163,184,0.3)',
                  color: '#cbd5e1',
                  fontSize: '0.86rem',
                }}
              >
                {hasRealTransactions
                  ? 'Existing accomplishments and billings are available. No optional templates uploaded.'
                  : 'No optional Excel templates uploaded. Use + RECORD ACCOMPLISHMENT to log progress directly against the approved BOQ.'}
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
                      <th style={{ padding: '10px' }}>File Name</th>
                      <th style={{ padding: '10px' }}>Category</th>
                      <th style={{ padding: '10px' }}>Uploaded</th>
                      <th style={{ padding: '10px' }}>Size</th>
                      <th style={{ padding: '10px', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...activeLegacyTemplates, ...legacyBillingFiles].map((file) => (
                      <tr key={file.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                        <td style={{ padding: '10px', color: '#f8fafc', fontWeight: 600 }}>
                          {file.isLockedOriginal ? <FiLock size={14} style={{ marginRight: '6px', color: '#eab308' }} /> : <FiFileText size={14} style={{ marginRight: '6px' }} />}
                          {file.fileName}
                        </td>
                        <td style={{ padding: '10px' }}><StatusPill status={file.status} /></td>
                        <td style={{ padding: '10px', color: '#94a3b8' }}>{shortDate(file.createdAt)}</td>
                        <td style={{ padding: '10px', color: '#94a3b8' }}>{(file.fileSize / 1024).toFixed(1)} KB</td>
                        <td style={{ padding: '10px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
                            <Link href={`/accomplishments/view/${file.id}`} style={{ padding: '5px 10px', borderRadius: '6px', background: '#10b981', color: '#fff', fontSize: '0.76rem', fontWeight: 700, textDecoration: 'none' }}>
                              <FiMaximize size={12} /> Open
                            </Link>
                            <a href={file.originalFilePath} download style={{ padding: '5px 10px', borderRadius: '6px', background: '#3b82f6', color: '#fff', fontSize: '0.76rem', fontWeight: 700, textDecoration: 'none' }}>
                              <FiDownload size={12} /> DL
                            </a>
                            {caps.canManageTemplates && (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const id = toast.loading('Extracting data...');
                                    const res = await extractAccomplishmentDataAction(file.id);
                                    if (res.success) toast.success(res.message, { id });
                                    else toast.error(res.error, { id });
                                  }}
                                  style={{ padding: '5px 10px', borderRadius: '6px', background: '#06b6d4', color: '#fff', border: 'none', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  <FiDatabase size={12} /> Extract
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const id = toast.loading('Validating template...');
                                    const res = await aiValidateAccomplishmentAction(file.id);
                                    if (res.success) toast.success(res.message, { id });
                                    else toast.error(res.error, { id });
                                  }}
                                  style={{ padding: '5px 10px', borderRadius: '6px', background: '#8b5cf6', color: '#fff', border: 'none', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  <FiCpu size={12} /> Validate
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!confirm('Delete this optional template file?')) return;
                                    await deleteAccomplishmentFileAction(file.id);
                                    router.refresh();
                                  }}
                                  style={{ padding: '5px 10px', borderRadius: '6px', background: '#ef4444', color: '#fff', border: 'none', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  <FiTrash2 size={12} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Vaulted Project Source Documents & Audit Trail */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '18px' }}>
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
              <h3 style={{ margin: '0 0 12px', fontSize: '0.98rem', color: '#fff' }}>
                Authorized Project Documents ({snap.sourceDocuments.length})
              </h3>
              {snap.sourceDocuments.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '0.84rem' }}>No vaulted project documents linked yet.</p>
              ) : (
                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
                  {snap.sourceDocuments.map((d) => (
                    <li
                      key={d.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: 'rgba(0,0,0,0.22)',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: '#f8fafc', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.fileName}</div>
                        <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
                          {d.documentRole} · {shortDate(d.uploadedAt)}
                        </div>
                      </div>
                      <a
                        href={`/api/projects/${project.id}/documents/${d.id}/download`}
                        style={{ color: '#60a5fa', fontWeight: 700, fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                      >
                        Download
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '18px' }}>
              <h3 style={{ margin: '0 0 12px', fontSize: '0.98rem', color: '#fff' }}>
                Recent Approval &amp; Audit History ({snap.recentAuditHistory.length})
              </h3>
              {snap.recentAuditHistory.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '0.84rem' }}>
                  Audit records appear here for newly recorded accomplishment, inspection, and billing events.
                </p>
              ) : (
                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
                  {snap.recentAuditHistory.map((ev) => (
                    <li
                      key={ev.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: 'rgba(0,0,0,0.22)',
                        fontSize: '0.8rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: '#38bdf8', fontWeight: 700 }}>
                        <span>{ev.actionType}</span>
                        <span style={{ color: '#94a3b8', fontWeight: 400 }}>{shortDate(ev.createdAt)}</span>
                      </div>
                      <div style={{ color: '#cbd5e1', marginTop: '2px' }}>{ev.remarks || ev.moduleName}</div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>Actor: {ev.actorName}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Legacy Template-Based Billing File Modal (Strictly Labeled as Optional File Preparation) */}
      {showLegacyModalProjectId && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '14px', padding: '24px', width: 'min(480px, 95vw)' }}>
            <h3 style={{ margin: '0 0 8px', color: '#fff' }}>Prepare Billing File from Template (Legacy)</h3>
            <p style={{ margin: '0 0 16px', fontSize: '0.84rem', color: '#94a3b8' }}>
              Generates an optional Excel billing file copy from an uploaded template. This does not create an ERP receivable transaction; use Progress Billings → GENERATE PROGRESS BILLING for authoritative financial billing.
            </p>
            <select
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              style={{ width: '100%', marginBottom: '16px' }}
            >
              <option value="">-- Select Uploaded Template --</option>
              {activeLegacyTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fileName}
                </option>
              ))}
            </select>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setShowLegacyModalProjectId(null)}
                style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--glass-border)', background: 'transparent', color: '#cbd5e1', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!selectedTemplateId) return toast.error('Select a template first.');
                  const id = toast.loading('Preparing billing workbook from template...');
                  const res = await createSuccessiveBillingAction(showLegacyModalProjectId, selectedTemplateId);
                  if (res.success && res.newFileId) {
                    toast.success('Billing workbook prepared.', { id });
                    setShowLegacyModalProjectId(null);
                    router.push(`/accomplishments/view/${res.newFileId}`);
                  } else {
                    toast.error(res.error || 'Failed to prepare workbook.', { id });
                  }
                }}
                style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                Prepare Workbook
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
