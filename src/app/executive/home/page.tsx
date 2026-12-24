import React from 'react';
import PrintOverview from './PrintOverview';
import ProjectCoverage from '../../ProjectCoverage';
import { getPreviewCoverage, getCompanyOverview } from '@/app/actions/executiveActions';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import Link from 'next/link';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { ErpStatusBadge } from '@/components/erp';

export const metadata = {
  title: 'Executive Home | Command Center',
};

const ALLOWED_PUBLIC_EXECUTIVE_ERRORS = new Set([
  'Unauthorized: Session token missing',
  'Unauthorized: User not found',
  'Unauthorized: Account inactive',
  'Unauthorized: Executive access required',
]);

export default async function ExecutiveHomePage() {
  const scope = await resolveAuthoritativeProjectScope();
  const currentProjectId = scope.isConsolidated ? 'ALL' : (scope.activeProjectId || 'ALL');

  let data: any = null;
  let error: string | null = null;

  try {
    if (scope.discoveryStatus !== 'OK') {
      const coverage = await getPreviewCoverage(currentProjectId);
      if (coverage && coverage.partial) {
        return (
          <div className="erp-card">
            <h1 className="erp-page-title">Executive Home</h1>
            <ProjectCoverage {...coverage} />
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '10px' }}>
              <PrintOverview />
              <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">Project Collections</Link>
              <Link href="/executive/reports" className="erp-btn erp-btn-secondary erp-btn-sm">AI Reports Library</Link>
              <Link href="/executive/validation" className="erp-btn erp-btn-secondary erp-btn-sm">Review AI Validations</Link>
            </div>
          </div>
        );
      }
    }
    data = await getCompanyOverview(currentProjectId);
  } catch (err: any) {
    const msg = typeof err?.message === 'string' ? err.message : '';
    error = ALLOWED_PUBLIC_EXECUTIVE_ERRORS.has(msg)
      ? msg
      : 'Failed to load company overview data.';
  }

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amount || 0));

  const formatPercent = (percent: number) => `${Number(percent || 0).toFixed(1)}%`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }} data-testid="executive-home-page">
      {/* Header Section */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 className="erp-page-title" style={{ margin: 0 }}>
            {currentProjectId === 'ALL' ? 'Executive Company Overview' : 'Executive Project Overview'}
          </h1>
          <p className="erp-page-subtitle" style={{ margin: '4px 0 0' }}>
            {currentProjectId === 'ALL'
              ? `Real-time consolidated financial, profitability, and risk overview (${scope.scopeLabel}).`
              : `Real-time financial, profitability, and risk view for ${scope.scopeLabel}.`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Link
            href={currentProjectId === 'ALL' ? '/collections?scope=COMPANY' : `/collections?projectId=${encodeURIComponent(currentProjectId)}`}
            className="erp-btn erp-btn-primary erp-btn-sm"
          >
            Project Collections
          </Link>
          <PrintOverview />
          <Link href="/reports?group=executive" className="erp-btn erp-btn-secondary erp-btn-sm">
            Financial Reports
          </Link>
        </div>
      </div>

      {/* Controlled Access-Denied / Error Recovery State */}
      {error && (
        error.includes('Executive access required') || error.includes('Account inactive') || error.includes('Session token missing') ? (
          <AccessRestrictedScreen
            title="ACCESS RESTRICTED"
            message={
              error.includes('Session token missing')
                ? 'Your session has expired. Sign in again or return to the Main ERP.'
                : 'Your current role does not have permission to access the Executive Command Center.'
            }
            variant="dark"
            fallbackHref="/"
            fallbackLabel="Dashboard"
            showSignIn={error.includes('Session token missing')}
          />
        ) : (
          <AccessRestrictedScreen
            title="EXECUTIVE DATA UNAVAILABLE"
            message={error}
            variant="dark"
            fallbackHref="/"
            fallbackLabel="Dashboard"
          />
        )
      )}

      {/* Critical AI Alerts Section */}
      {data && data.totalCriticalRisks > 0 && (
        <div className="erp-alert erp-alert-error" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <strong>Critical AI Validations Required:</strong> {data.totalCriticalRisks} project(s) have high-risk validation alerts requiring executive review.
          </div>
          <Link href="/executive/validation" className="erp-btn erp-btn-danger erp-btn-xs">
            Review Risks →
          </Link>
        </div>
      )}

      {/* Top Level KPIs */}
      {data && (
        <>
          <div className="erp-kpi-strip">
            <div className="erp-kpi-card erp-kpi-cyan">
              <div className="erp-kpi-label">Active Projects</div>
              <div className="erp-kpi-value">{data.activeProjectsCount}</div>
              <div className="erp-kpi-sub">Scoped authorized portfolio</div>
            </div>

            <div className="erp-kpi-card erp-kpi-blue">
              <div className="erp-kpi-label">Revised Contract Amount</div>
              <div className="erp-kpi-value">{formatCurrency(data.revisedContractAmount)}</div>
              <div className="erp-kpi-sub">
                Original {formatCurrency(data.totalContractAmount)} · VOs {data.totalApprovedVOs >= 0 ? '+' : ''}
                {formatCurrency(data.totalApprovedVOs)}
              </div>
            </div>

            <div className="erp-kpi-card erp-kpi-green">
              <div className="erp-kpi-label">Gross Billed to Clients</div>
              <div className="erp-kpi-value">{formatCurrency(data.totalBilledAmount)}</div>
              <div className="erp-kpi-sub">
                Progress: {formatPercent(data.overallProgressPercentage)} · Net Billed {formatCurrency(data.totalNetBilledAmount ?? data.totalBilledAmount)}
              </div>
            </div>

            <div className="erp-kpi-card erp-kpi-red">
              <div className="erp-kpi-label">Total Actual Costs (Accrual)</div>
              <div className="erp-kpi-value">{formatCurrency(data.totalActualCost)}</div>
              <div className="erp-kpi-sub">
                Cost to Date (Consumption Basis): {formatPercent(data.costToDateRatio)}
              </div>
            </div>
          </div>

          {/* Executive-Only Weighted Consolidated Portfolio Profitability & 20% Policy Governance */}
          {data.canViewExecutiveProfitability && data.portfolioProfitability && (
            <div data-testid="executive-weighted-portfolio-profitability" className="erp-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1rem', color: '#f8fafc' }}>
                    Weighted Consolidated Portfolio Profitability (Ex-VAT · Reconciled Post-VO Forecast)
                  </h3>
                  <p style={{ margin: '4px 0 0', fontSize: '0.79rem', color: '#94a3b8' }}>
                    {data.portfolioProfitability.policyName} (Min Margin {Number(data.portfolioProfitability.minTargetMarginPct).toFixed(0)}% / Max Cost{' '}
                    {Number(data.portfolioProfitability.maxTotalCostRatioPct).toFixed(0)}%) · Weighted Formula: SUM(Forecast Profit) ÷ SUM(Net Revenue)
                  </p>
                </div>
                <span data-testid="executive-portfolio-health-badge">
                  <ErpStatusBadge
                    label={`HEALTH: ${data.portfolioProfitability.healthTier}`}
                    tone={
                      data.portfolioProfitability.healthTier === 'GREEN'
                        ? 'success'
                        : data.portfolioProfitability.healthTier === 'AMBER' || data.portfolioProfitability.healthTier === 'ORANGE'
                          ? 'warning'
                          : data.portfolioProfitability.healthTier === 'INCOMPLETE'
                            ? 'neutral'
                            : 'danger'
                    }
                    size="sm"
                  />
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '14px', marginTop: '6px' }}>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' }}>
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Net Revenue (Ex-VAT)</div>
                  <div data-testid="exec-net-rev" style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatCurrency(data.portfolioProfitability.totalNetRevenueExVat)}
                  </div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' }}>
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Reconciled Forecast EAC</div>
                  <div data-testid="exec-forecast-eac" style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                    {data.portfolioProfitability.totalForecastEac != null ? formatCurrency(data.portfolioProfitability.totalForecastEac) : 'Incomplete'}
                  </div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' }}>
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Forecast Profit (Before Tax)</div>
                  <div data-testid="exec-forecast-profit" style={{ fontSize: '1.1rem', fontWeight: 700, color: (data.portfolioProfitability.totalForecastProfit ?? 0) >= 0 ? '#34d399' : '#f87171', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                    {data.portfolioProfitability.totalForecastProfit != null ? formatCurrency(data.portfolioProfitability.totalForecastProfit) : 'Incomplete'}
                  </div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' }}>
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Weighted Margin / Markup</div>
                  <div data-testid="exec-weighted-margin" style={{ fontSize: '1.02rem', fontWeight: 700, color: '#67e8f9', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                    {data.portfolioProfitability.weightedForecastMarginPct != null
                      ? `${Number(data.portfolioProfitability.weightedForecastMarginPct).toFixed(2)}% (Markup ${Number(data.portfolioProfitability.weightedForecastMarkupPct ?? 0).toFixed(2)}%)`
                      : 'Incomplete'}
                  </div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' }}>
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Policy Shortfall vs 20%</div>
                  <div data-testid="exec-policy-shortfall" style={{ fontSize: '1.1rem', fontWeight: 700, color: (data.portfolioProfitability.totalProfitShortfall ?? 0) > 0 ? '#fbbf24' : '#34d399', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                    {data.portfolioProfitability.totalProfitShortfall != null ? formatCurrency(data.portfolioProfitability.totalProfitShortfall) : '—'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Secondary Financial Snapshot & Executive Actions */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: '16px' }}>
            <div className="erp-card">
              <h3 className="erp-section-title" style={{ borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', marginBottom: '4px' }}>
                Receivables (AR) &amp; Payables (AP) Snapshot
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.86rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#94a3b8' }}>Gross Billed (Revenue)</span>
                  <span style={{ fontWeight: 600, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalBilledAmount)}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingLeft: '14px', borderLeft: '2px solid rgba(148,163,184,0.22)', fontSize: '0.8rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#94a3b8' }}>Less: Retention Receivable Held</span>
                    <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>− {formatCurrency(data.totalRetentionHeld ?? 0)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#94a3b8' }}>Less: Withholding Tax (WHT)</span>
                    <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>− {formatCurrency(data.totalWithholdingTax ?? 0)}</span>
                  </div>
                  {(data.totalOtherBillingDeductions ?? 0) > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ color: '#94a3b8' }}>Less: Other Deductions</span>
                      <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>− {formatCurrency(data.totalOtherBillingDeductions ?? 0)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600 }}>
                    <span style={{ color: '#e2e8f0' }}>Net Billed (Collectible)</span>
                    <span style={{ color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalNetBilledAmount ?? data.totalBilledAmount)}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#94a3b8' }}>Verified Collections Received</span>
                  <span style={{ fontWeight: 700, color: '#34d399', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalCollectedAmount)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} data-testid="exec-net-collectible-ar">
                  <span style={{ color: '#f8fafc', fontWeight: 700 }}>Net Outstanding Collectible Receivables (AR)</span>
                  <span style={{ fontWeight: 800, color: '#fbbf24', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalOutstandingReceivables)}</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--glass-border)', paddingTop: '12px', marginTop: '2px' }} data-testid="exec-outstanding-ap">
                  <span style={{ color: '#f8fafc', fontWeight: 700 }}>Outstanding Payables (AP)</span>
                  <span style={{ fontWeight: 800, color: '#fca5a5', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalOutstandingPayables ?? data.totalProjectExpensesToDate)}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingLeft: '14px', borderLeft: '2px solid rgba(239,68,68,0.3)', fontSize: '0.82rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#94a3b8' }}>Supplier Payables</span>
                    <span style={{ color: '#fca5a5', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalSupplierPayables)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#94a3b8' }}>Subcontract Payables</span>
                    <span style={{ color: '#fca5a5', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalSubcontractPayables)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#94a3b8' }}>Job Order Payables</span>
                    <span style={{ color: '#fca5a5', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(data.totalJobOrderPayables)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="erp-card">
              <h3 className="erp-section-title" style={{ borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', marginBottom: '4px' }}>
                Executive Quick Actions
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {[
                  { label: 'Project Portfolio & Profitability', href: '/executive/portfolio', desc: 'Compare margins, progress & materials budgets' },
                  { label: 'Review AI Validations & Risks', href: '/executive/validation', desc: 'Inspect confidence scores and pending items' },
                  { label: 'AI Reports Library', href: '/executive/reports', desc: 'Executive summaries & evidence packs' },
                  { label: 'Finance Command Center', href: '/finance', desc: 'Collections, payables, expenses & cash flow' },
                ].map((act) => (
                  <Link
                    key={act.href}
                    href={act.href}
                    className="erp-action-item"
                    style={{ textDecoration: 'none', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}
                  >
                    <div>
                      <div style={{ color: '#f8fafc', fontWeight: 600, fontSize: '0.86rem' }}>{act.label}</div>
                      <div style={{ color: '#94a3b8', fontSize: '0.75rem', marginTop: '2px' }}>{act.desc}</div>
                    </div>
                    <span style={{ color: '#67e8f9', fontWeight: 700 }}>→</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
