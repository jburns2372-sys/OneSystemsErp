import React from 'react';
import PrintOverview from './PrintOverview';
import ProjectCoverage from '../../ProjectCoverage';
import { getPreviewCoverage, getCompanyOverview } from '@/app/actions/executiveActions';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import Link from 'next/link';

export const metadata = {
  title: 'Executive Home | Command Center',
};

import { cookies } from 'next/headers';

const ALLOWED_PUBLIC_EXECUTIVE_ERRORS = new Set([
  'Unauthorized: Session token missing',
  'Unauthorized: User not found',
  'Unauthorized: Account inactive',
  'Unauthorized: Executive access required',
]);

import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';

export default async function ExecutiveHomePage() {
  const scope = await resolveAuthoritativeProjectScope();
  const currentProjectId = scope.isConsolidated ? 'ALL' : (scope.activeProjectId || 'ALL');

  let data: any = null;
  let error: string | null = null;
  
  try {
    if (scope.discoveryStatus !== 'OK') {
      const coverage = await getPreviewCoverage(currentProjectId);
      if (coverage && coverage.partial) {
        return <div style={{color:'#111827'}}><h1 style={{color:'#111827',textShadow:'none'}}>Executive Home</h1>
          <ProjectCoverage {...coverage}/>
          <PrintOverview /> · <Link href="/collections">Project Collections</Link> · <Link href="/executive/reports">AI Reports Library</Link> · <Link href="/executive/validation">Review AI validations</Link>
        </div>;
      }
    }
    data = await getCompanyOverview(currentProjectId);
  } catch (err: any) {
    const msg = typeof err?.message === 'string' ? err.message : '';
    error = ALLOWED_PUBLIC_EXECUTIVE_ERRORS.has(msg)
      ? msg
      : 'Failed to load company overview data.';
  }
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  };

  const formatPercent = (percent: number) => {
    return `${percent.toFixed(1)}%`;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      
      {/* Header Section */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.875rem', fontWeight: 700, color: '#111827' }}>{currentProjectId === 'ALL' ? 'Executive Home' : 'Project Overview'}</h1>
          <p style={{ margin: '4px 0 0', color: '#6b7280' }}>
            {currentProjectId === 'ALL' ? 'Real-time consolidated view of all active projects.' : 'Real-time financial and risk view for the selected project.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <Link href={currentProjectId === 'ALL' ? '/collections?scope=COMPANY' : `/collections?projectId=${encodeURIComponent(currentProjectId)}`} style={{ padding: '8px 14px', backgroundColor: '#0f172a', color: '#fff', borderRadius: '6px', textDecoration: 'none', fontSize: '0.85rem', fontWeight: 600 }}>
            Project Collections
          </Link>
          <PrintOverview />
          <Link href="/executive/reports">AI Reports Library</Link>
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
            variant="light"
            fallbackHref="/"
            fallbackLabel="Main ERP"
            showSignIn={error.includes('Session token missing')}
          />
        ) : (
          <AccessRestrictedScreen
            title="EXECUTIVE DATA UNAVAILABLE"
            message={error}
            variant="light"
            fallbackHref="/"
            fallbackLabel="Main ERP"
          />
        )
      )}

      {/* Critical AI Alerts Section */}
      {data && data.totalCriticalRisks > 0 && (
        <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '16px', display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div style={{ fontSize: '24px' }}>⚠️</div>
          <div style={{ flex: 1 }}>
            <h3 style={{ margin: 0, color: '#991b1b', fontSize: '1rem', fontWeight: 600 }}>Critical AI Validations Required</h3>
            <p style={{ margin: '4px 0 0', color: '#b91c1c', fontSize: '0.875rem' }}>
              There are {data.totalCriticalRisks} projects with high-risk validation alerts (e.g., mismatched billing, missing evidence).
            </p>
          </div>
          <Link href="/executive/validation" style={{ padding: '8px 16px', backgroundColor: '#dc2626', color: 'white', textDecoration: 'none', borderRadius: '6px', fontSize: '0.875rem', fontWeight: 500 }}>
            Review Risks
          </Link>
        </div>
      )}

      {/* Top Level KPIs */}
      {data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '20px' }}>
            <KpiCard 
          title="Active Projects" 
          value={data.activeProjectsCount.toString()} 
          icon="🏗️" 
 
          trendPositive={true} 
        />
        <KpiCard 
          title="Revised Contract Amount" 
          value={formatCurrency(data.revisedContractAmount)} 
          subValue={
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #f3f4f6', paddingTop: '8px' }}>
                <span style={{ color: '#6b7280' }}>Original Contract:</span>
                <span style={{ fontWeight: 500, color: '#374151' }}>{formatCurrency(data.totalContractAmount)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#6b7280' }}>Variation Orders:</span>
                <span style={{ fontWeight: 500, color: data.totalApprovedVOs > 0 ? '#10b981' : '#374151' }}>
                  {data.totalApprovedVOs > 0 ? '+' : ''}{formatCurrency(data.totalApprovedVOs)}
                </span>
              </div>
            </div>
          }
          icon="📋" 
        />
        <KpiCard 
          title="Total Billed to Clients" 
          value={formatCurrency(data.totalBilledAmount)} 
          subValue={`Progress: ${formatPercent(data.overallProgressPercentage)}`}
          icon="🧾" 
        />
        <KpiCard 
          title="Total Actual Costs" 
          value={formatCurrency(data.totalActualCost)} 
          subValue={`Cost to Date (Consumption Basis): ${formatPercent(data.costToDateRatio)}`}
          icon="💸" 
          trend={data.totalContractAmount > 0 && data.costToDateRatio > data.overallProgressPercentage ? 'Costs exceed billing progress' : undefined}
          trendPositive={data.costToDateRatio <= data.overallProgressPercentage}
        />
      </div>

      {/* Executive-Only Weighted Consolidated Portfolio Profitability & 20% Policy Governance */}
      {data.canViewExecutiveProfitability && data.portfolioProfitability && (
        <div
          data-testid="executive-weighted-portfolio-profitability"
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '12px',
            padding: '22px 24px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
            border: '1px solid #cbd5e1',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#0f172a' }}>
                Weighted Consolidated Portfolio Profitability (Ex-VAT · Reconciled Post-VO Forecast)
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#475569' }}>
                {data.portfolioProfitability.policyName} (Min Margin {Number(data.portfolioProfitability.minTargetMarginPct).toFixed(0)}% / Max Cost{' '}
                {Number(data.portfolioProfitability.maxTotalCostRatioPct).toFixed(0)}%) &bull; Weighted Formula: SUM(Forecast Profit) ÷ SUM(Net Revenue)
              </p>
            </div>
            <span
              data-testid="executive-portfolio-health-badge"
              style={{
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: 700,
                backgroundColor:
                  data.portfolioProfitability.healthTier === 'GREEN'
                    ? '#d1fae5'
                    : data.portfolioProfitability.healthTier === 'AMBER'
                      ? '#fef3c7'
                      : data.portfolioProfitability.healthTier === 'ORANGE'
                        ? '#ffedd5'
                        : data.portfolioProfitability.healthTier === 'INCOMPLETE'
                          ? '#f1f5f9'
                          : '#fee2e2',
                color:
                  data.portfolioProfitability.healthTier === 'GREEN'
                    ? '#065f46'
                    : data.portfolioProfitability.healthTier === 'AMBER'
                      ? '#92400e'
                      : data.portfolioProfitability.healthTier === 'ORANGE'
                        ? '#9a3412'
                        : data.portfolioProfitability.healthTier === 'INCOMPLETE'
                          ? '#334155'
                          : '#991b1b',
              }}
            >
              HEALTH: {data.portfolioProfitability.healthTier}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '16px' }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Net Revenue (Ex-VAT)</div>
              <div data-testid="exec-net-rev" style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', marginTop: '4px' }}>
                {formatCurrency(data.portfolioProfitability.totalNetRevenueExVat)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Reconciled Forecast EAC</div>
              <div data-testid="exec-forecast-eac" style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', marginTop: '4px' }}>
                {data.portfolioProfitability.totalForecastEac != null ? formatCurrency(data.portfolioProfitability.totalForecastEac) : 'Incomplete'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Forecast Profit (Before Tax)</div>
              <div data-testid="exec-forecast-profit" style={{ fontSize: '1.25rem', fontWeight: 700, color: (data.portfolioProfitability.totalForecastProfit ?? 0) >= 0 ? '#059669' : '#dc2626', marginTop: '4px' }}>
                {data.portfolioProfitability.totalForecastProfit != null ? formatCurrency(data.portfolioProfitability.totalForecastProfit) : 'Incomplete'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Weighted Margin / Markup</div>
              <div data-testid="exec-weighted-margin" style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', marginTop: '4px' }}>
                {data.portfolioProfitability.weightedForecastMarginPct != null
                  ? `${Number(data.portfolioProfitability.weightedForecastMarginPct).toFixed(2)}% (Markup ${Number(data.portfolioProfitability.weightedForecastMarkupPct ?? 0).toFixed(2)}%)`
                  : 'Incomplete'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Policy Shortfall vs 20%</div>
              <div data-testid="exec-policy-shortfall" style={{ fontSize: '1.25rem', fontWeight: 700, color: (data.portfolioProfitability.totalProfitShortfall ?? 0) > 0 ? '#c2410c' : '#059669', marginTop: '4px' }}>
                {data.portfolioProfitability.totalProfitShortfall != null ? formatCurrency(data.portfolioProfitability.totalProfitShortfall) : '—'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Secondary Financial KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', border: '1px solid #e5e7eb' }}>
          <h3 style={{ margin: '0 0 16px', fontSize: '1.1rem', color: '#374151', borderBottom: '1px solid #f3f4f6', paddingBottom: '12px' }}>Cash Flow Snapshot</h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
              <span style={{ color: '#6b7280' }}>Gross Billed (Revenue)</span>
              <span style={{ fontWeight: 600, color: '#0f172a' }}>{formatCurrency(data.totalBilledAmount)}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '16px', borderLeft: '2px solid #f3f4f6', fontSize: '0.84rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: '#6b7280' }}>Less: Retention Receivable Held</span>
                <span style={{ color: '#475569' }}>− {formatCurrency(data.totalRetentionHeld ?? 0)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: '#6b7280' }}>Less: Withholding Tax (WHT)</span>
                <span style={{ color: '#475569' }}>− {formatCurrency(data.totalWithholdingTax ?? 0)}</span>
              </div>
              {(data.totalOtherBillingDeductions ?? 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#6b7280' }}>Less: Other Deductions</span>
                  <span style={{ color: '#475569' }}>− {formatCurrency(data.totalOtherBillingDeductions ?? 0)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600 }}>
                <span style={{ color: '#374151' }}>Net Billed (Collectible)</span>
                <span style={{ color: '#0f172a' }}>{formatCurrency(data.totalNetBilledAmount ?? data.totalBilledAmount)}</span>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: '#6b7280' }}>Verified Collections Received</span>
              <span style={{ fontWeight: 600, color: '#10b981' }}>{formatCurrency(data.totalCollectedAmount)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} data-testid="exec-net-collectible-ar">
              <span style={{ color: '#374151', fontWeight: 600 }}>Net Outstanding Collectible Receivables (AR)</span>
              <span style={{ fontWeight: 700, color: '#d97706' }}>{formatCurrency(data.totalOutstandingReceivables)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f3f4f6', paddingTop: '14px' }} data-testid="exec-outstanding-ap">
              <span style={{ color: '#374151', fontWeight: 600 }}>Outstanding Payables (AP)</span>
              <span style={{ fontWeight: 700, color: '#ef4444' }}>{formatCurrency(data.totalOutstandingPayables ?? data.totalProjectExpensesToDate)}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingLeft: '16px', borderLeft: '2px solid #f3f4f6', marginTop: '-4px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                <span style={{ color: '#6b7280' }}>Supplier Payables</span>
                <span style={{ color: '#ef4444' }}>{formatCurrency(data.totalSupplierPayables)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                <span style={{ color: '#6b7280' }}>Subcontract Payables</span>
                <span style={{ color: '#ef4444' }}>{formatCurrency(data.totalSubcontractPayables)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                <span style={{ color: '#6b7280' }}>Job Order Payables</span>
                <span style={{ color: '#ef4444' }}>{formatCurrency(data.totalJobOrderPayables)}</span>
              </div>
            </div>
          </div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', border: '1px solid #e5e7eb' }}>
          <h3 style={{ margin: '0 0 16px', fontSize: '1.1rem', color: '#374151', borderBottom: '1px solid #f3f4f6', paddingBottom: '12px' }}>Executive Actions</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
             <Link href="/executive/validation" style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', textDecoration: 'none', color: '#334155', fontWeight: 500, border: '1px solid #e2e8f0' }}>
               <span>Review AI Validations</span>
               <span>→</span>
             </Link>
             <Link href="/executive/validation?filter=pending" style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', textDecoration: 'none', color: '#334155', fontWeight: 500, border: '1px solid #e2e8f0' }}>
               <span>Pending Approvals &amp; Reviews</span>
               <span>→</span>
             </Link>
             <Link href="/executive/reports" style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', textDecoration: 'none', color: '#334155', fontWeight: 500, border: '1px solid #e2e8f0' }}>
               <span>AI Intelligence Center</span>
               <span>→</span>
             </Link>
          </div>
        </div>
      </div>
      </>
      )}

    </div>
  );
}

// Reusable KPI Card Component
function KpiCard({ title, value, subValue, icon, trend, trendPositive }: any) {
  return (
    <div style={{ 
      backgroundColor: '#ffffff', 
      borderRadius: '12px', 
      padding: '24px', 
      boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
      border: '1px solid #e5e7eb',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '0.875rem', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          {title}
        </span>
        <span style={{ fontSize: '1.5rem' }}>{icon}</span>
      </div>
      <div>
        <div style={{ fontSize: 'clamp(1.25rem, 1.8vw, 1.7rem)', fontWeight: 700, color: '#111827', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
          {value}
        </div>
        {subValue && (
          <div style={{ fontSize: '0.875rem', color: '#4b5563', marginTop: '4px' }}>
            {subValue}
          </div>
        )}
      </div>
      {trend && (
        <div style={{ 
          fontSize: '0.875rem', 
          fontWeight: 500,
          color: trendPositive === true ? '#10b981' : (trendPositive === false ? '#ef4444' : '#6b7280'),
          backgroundColor: trendPositive === true ? '#d1fae5' : (trendPositive === false ? '#fee2e2' : '#f3f4f6'),
          padding: '4px 8px',
          borderRadius: '4px',
          alignSelf: 'flex-start',
          marginTop: 'auto'
        }}>
          {trend}
        </div>
      )}
    </div>
  );
}
