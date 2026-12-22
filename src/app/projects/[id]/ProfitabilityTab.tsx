'use client';

import React, { useEffect, useState } from 'react';
import { getProjectProfitability } from '@/app/actions/profitabilityActions';

interface Props {
  projectId: string;
}

const fmtPhp = (n: number | null | undefined) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return `₱ ${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export default function ProfitabilityTab({ projectId }: Props) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function fetchProfitability() {
      try {
        const res = await getProjectProfitability(projectId);
        if (!active) return;
        if (res.success) {
          setData(res.data);
        } else {
          setError(res.error || 'Failed to load profitability data');
        }
      } catch (err: any) {
        if (active) setError(err?.message || 'Failed to load profitability data');
      } finally {
        if (active) setLoading(false);
      }
    }
    fetchProfitability();
    return () => {
      active = false;
    };
  }, [projectId]);

  if (loading) return <div style={{ padding: '20px', color: 'var(--text-secondary)' }}>Loading Canonical Profitability Engine…</div>;
  if (error) return <div style={{ padding: '20px', color: '#ef4444' }}>Error: {error}</div>;
  if (!data) return null;

  const hasTarget = Boolean(data.contractorTargetBudget?.available);
  const isRestricted = Boolean(data.contractorTargetBudget?.restrictedByRole);
  const policy = data.policy || {
    policyName: 'OSIPI Standard 20% Minimum Project Margin Policy',
    minTargetMarginPct: 20,
    maxTotalCostRatioPct: 80,
    profitDefinition: 'BEFORE_CORPORATE_INCOME_TAX',
  };
  const healthTier: string = String(data.healthTier || 'INCOMPLETE');
  const healthBadgeMap: Record<string, { bg: string; border: string; color: string; label: string }> = {
    GREEN: { bg: 'rgba(16, 185, 129, 0.18)', border: 'rgba(16, 185, 129, 0.5)', color: '#34d399', label: 'GREEN · Policy Compliant (≥ 20% Margin)' },
    AMBER: { bg: 'rgba(245, 158, 11, 0.18)', border: 'rgba(245, 158, 11, 0.5)', color: '#fbbf24', label: 'AMBER · Below 20% Policy (15%–19.99%)' },
    ORANGE: { bg: 'rgba(249, 115, 22, 0.18)', border: 'rgba(249, 115, 22, 0.5)', color: '#fb923c', label: 'ORANGE · Margin Warning (10%–14.99%)' },
    RED: { bg: 'rgba(239, 68, 68, 0.18)', border: 'rgba(239, 68, 68, 0.5)', color: '#f87171', label: 'RED · Severe Erosion (0%–9.99%)' },
    CRITICAL_LOSS: { bg: 'rgba(185, 28, 28, 0.25)', border: 'rgba(239, 68, 68, 0.7)', color: '#fca5a5', label: 'CRITICAL LOSS · Negative Margin (< 0%)' },
    INCOMPLETE: { bg: 'rgba(100, 116, 139, 0.2)', border: 'rgba(148, 163, 184, 0.45)', color: '#cbd5e1', label: isRestricted ? 'ROLE-SCOPED · Executive Profitability Restricted' : 'INCOMPLETE · Costing Required' },
  };
  const healthBadge = healthBadgeMap[healthTier] || healthBadgeMap.INCOMPLETE;
  const voBridge = !isRestricted ? data.variationOrderBridge : null;
  const scenarios: any[] = !isRestricted && Array.isArray(data.scenarios) ? data.scenarios : [];
  const synthetic20Scenario = scenarios.find((s) => s.isSynthetic) || scenarios[0] || null;
  const statusBadge =
    data.completenessStatus === 'COMPLETE'
      ? { bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(16, 185, 129, 0.45)', color: '#34d399', text: 'COMPLETE — Multi-Layer Costing Reconciled' }
      : isRestricted
        ? { bg: 'rgba(56, 189, 248, 0.16)', border: 'rgba(56, 189, 248, 0.45)', color: '#38bdf8', text: 'ROLE-SCOPED VIEW — Executive Target Budget Restricted' }
        : { bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(245, 158, 11, 0.45)', color: '#fbbf24', text: 'PROVISIONAL — Incomplete Contractor Target Costing' };

  return (
    <div data-testid="canonical-profitability-center" style={{ display: 'flex', flexDirection: 'column', gap: '24px', marginTop: '16px' }}>
      <div
        style={{
          background: 'linear-gradient(135deg, rgba(0, 255, 163, 0.08), rgba(0, 204, 130, 0.03))',
          border: '1px solid var(--glass-border)',
          borderRadius: '16px',
          padding: '26px',
        }}
      >
        {/* Header & VAT Basis Disclosure */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h2 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1.4rem' }}>Realtime Profitability Center</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
              Basis: <strong style={{ color: '#38bdf8' }}>{data.taxBasisLabel || 'VAT-Exclusive'}</strong> &bull; Output VAT ({data.vatRatePct ?? 12}% = {fmtPhp(data.outputVatAmount)}) is excluded from contractor profit &bull; Profit before Corporate Income Tax
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              data-testid="profitability-health-tier-badge"
              style={{
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '0.76rem',
                fontWeight: 700,
                backgroundColor: healthBadge.bg,
                border: `1px solid ${healthBadge.border}`,
                color: healthBadge.color,
              }}
            >
              {healthBadge.label}
            </span>
            <span
              data-testid="profitability-completeness-badge"
              style={{
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '0.76rem',
                fontWeight: 700,
                backgroundColor: statusBadge.bg,
                border: `1px solid ${statusBadge.border}`,
                color: statusBadge.color,
              }}
            >
              {statusBadge.text}
            </span>
          </div>
        </div>

        {/* Configurable Profitability Policy Governance Strip */}
        <div
          data-testid="profitability-policy-bar"
          style={{
            marginBottom: '18px',
            padding: '12px 16px',
            borderRadius: '10px',
            background: 'rgba(15, 23, 42, 0.55)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            fontSize: '0.82rem',
          }}
        >
          <div>
            <strong style={{ color: '#38bdf8' }}>{policy.policyName}</strong>
            <span style={{ color: 'var(--text-secondary)', marginLeft: '10px' }}>
              Min Margin: <strong>{Number(policy.minTargetMarginPct).toFixed(2)}%</strong> (Max Cost Ratio:{' '}
              <strong>{Number(policy.maxTotalCostRatioPct).toFixed(2)}%</strong> &bull; Equivalent Markup:{' '}
              <strong>
                {Number(policy.maxTotalCostRatioPct) > 0
                  ? ((Number(policy.minTargetMarginPct) / Number(policy.maxTotalCostRatioPct)) * 100).toFixed(2)
                  : '25.00'}
                %
              </strong>
              )
            </span>
          </div>
          {hasTarget && !isRestricted && data.policyMetrics && (
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
              <span>
                Max Allowable Cost (80%): <strong>{fmtPhp(data.policyMetrics.maxAllowableTotalCost)}</strong>
              </span>
              <span>
                Min Policy Profit (20%): <strong style={{ color: '#34d399' }}>{fmtPhp(data.policyMetrics.minRequiredTargetProfit)}</strong>
              </span>
              {Number(data.policyMetrics.profitShortfall || 0) > 0 && (
                <span data-testid="prof-policy-shortfall" style={{ color: '#fb923c', fontWeight: 700 }}>
                  Policy Shortfall / Recovery Needed: {fmtPhp(data.policyMetrics.profitShortfall)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Automated Financial Exceptions Panel */}
        {Array.isArray(data.exceptions) && data.exceptions.length > 0 && (
          <div
            role="alert"
            data-testid="profitability-exceptions-alert"
            style={{
              marginBottom: '18px',
              padding: '12px 16px',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#fecaca',
            }}
          >
            <strong style={{ display: 'block', marginBottom: '6px', color: '#fca5a5' }}>
              ⚠️ Automated Financial Exceptions ({data.exceptions.length})
            </strong>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.84rem' }}>
              {data.exceptions.map((ex: any, idx: number) => (
                <li key={`${ex.code}-${idx}`}>
                  <strong>[{ex.severity}] {ex.title}:</strong> {ex.detail}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Separated Cost Layers Row 1: Contract Revenue vs Agency ADE vs Contractor Full-Cost Target vs Materials Sub-Budget */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
          <div style={{ background: 'var(--bg-dark)', padding: '18px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase' }}>
              Layer A · Revised Revenue (Ex-VAT)
            </p>
            <h3 data-testid="prof-revised-revenue-exvat" style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1.65rem' }}>
              {fmtPhp(data.revisedContractExVat)}
            </h3>
            <div style={{ marginTop: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              Gross ({data.vatRatePct ?? 12}% VAT-Incl): {fmtPhp(data.revisedContractGross)}
              <br />
              Orig Gross: {fmtPhp(data.originalContractGross)} &bull; Net VO: {data.approvedVoNetGross >= 0 ? '+' : ''}
              {fmtPhp(data.approvedVoNetGross)}
            </div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '18px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase' }}>
              Layer B · Agency Direct Estimate (ADE)
            </p>
            <h3 data-testid="prof-agency-ade" style={{ margin: 0, color: '#c084fc', fontSize: '1.65rem' }}>
              {data.agencyDirectEstimate?.available ? fmtPhp(data.agencyDirectEstimate.total) : 'Not Loaded'}
            </h3>
            <div style={{ marginTop: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              Mat: {fmtPhp(data.agencyDirectEstimate?.materials)} &bull; Lab: {fmtPhp(data.agencyDirectEstimate?.labor)}
              <br />
              Eqp: {fmtPhp(data.agencyDirectEstimate?.equipment)} (Ex-Tax Reference)
            </div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '18px', borderRadius: '12px', border: '1px solid rgba(56, 189, 248, 0.35)' }}>
            <p style={{ margin: '0 0 6px 0', color: '#38bdf8', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase' }}>
              Layer C · Contractor Full-Cost Target
            </p>
            <h3 data-testid="prof-contractor-target" style={{ margin: 0, color: '#38bdf8', fontSize: '1.65rem' }}>
              {hasTarget ? fmtPhp(data.contractorTargetBudget.fullCostTarget) : isRestricted ? 'Restricted' : 'Awaiting Approval'}
            </h3>
            <div style={{ marginTop: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {hasTarget
                ? `Direct + Indirect Full Execution Target (Ex-Tax)`
                : isRestricted
                  ? 'Visible to Executive / Finance Director roles only'
                  : 'Never substituted with selling price or materials-only benchmark'}
            </div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '18px', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase' }}>
              Layer D/E · Revised Materials Sub-Budget
            </p>
            <h3 data-testid="prof-materials-subbudget" style={{ margin: 0, color: '#34d399', fontSize: '1.65rem' }}>
              {fmtPhp(data.materialsLayer?.revisedTarget)}
            </h3>
            <div style={{ marginTop: '6px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {data.materialsLayer?.canonicalMaterialCount ?? 0} physical materials &bull; Benchmark: {fmtPhp(data.materialsLayer?.procurementBenchmarkTotal)}
              <br />
              <em>Materials only — NOT total project execution cost</em>
            </div>
          </div>
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.1)', margin: '24px 0' }} />

        {/* Layer F & G: Actual Costs, Commitments, EAC, Forecast Profit & Margin, Realized Earned Margin */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
          <div style={{ padding: '18px', borderRadius: '12px', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.82rem', fontWeight: 700 }}>
              Recognized Actual Cost (Consumption Basis)
            </p>
            <h2 data-testid="prof-actual-cost" style={{ margin: 0, color: '#f87171', fontSize: '1.55rem' }}>
              {fmtPhp(data.actualCosts?.totalRecognizedActualCost ?? data.actualCostIncurred)}
            </h2>
            <div style={{ marginTop: '8px', fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Materials Consumed: {fmtPhp(data.actualCosts?.materialsConsumed)}
              <br />
              Payroll / Labor: {fmtPhp(data.actualCosts?.laborPayroll)} &bull; Equipment: {fmtPhp(data.actualCosts?.equipmentUtilizationAndMaint)}
              <br />
              Subcontract Certified: {fmtPhp(data.actualCosts?.subcontractCertifiedGross)} &bull; Petty Cash/Direct: {fmtPhp(data.actualCosts?.pettyCashAndDirectExpenses)}
            </div>
          </div>

          <div style={{ padding: '18px', borderRadius: '12px', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.82rem', fontWeight: 700 }}>
              Estimate at Completion (EAC)
            </p>
            <h2 data-testid="prof-eac" style={{ margin: 0, color: '#fbbf24', fontSize: '1.55rem' }}>
              {hasTarget ? fmtPhp(data.estimateAtCompletionEac) : 'Provisional'}
            </h2>
            <div style={{ marginTop: '8px', fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Open Commitments: {fmtPhp(data.totalOpenCommitments)} (PO: {fmtPhp(data.openPoCommitment)} / Subcon: {fmtPhp(data.openSubcontractCommitment)})
              <br />
              Uncommitted ETC: {hasTarget ? fmtPhp(data.uncommittedEtc) : 'Requires Target Budget'}
            </div>
          </div>

          <div style={{ padding: '18px', borderRadius: '12px', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.82rem', fontWeight: 700 }}>
              Forecast Profit &amp; Margin (Ex-VAT Revenue − EAC)
            </p>
            <h2
              data-testid="prof-forecast-profit"
              style={{ margin: 0, color: (data.forecastProfit ?? 0) >= 0 ? 'var(--accent-color)' : '#ef4444', fontSize: '1.55rem' }}
            >
              {hasTarget ? (
                <>
                  {fmtPhp(data.forecastProfit)}{' '}
                  <span style={{ fontSize: '1rem', color: 'var(--text-secondary)' }}>
                    ({Number(data.forecastMarginPct ?? 0).toFixed(2)}%)
                  </span>
                </>
              ) : (
                'Provisional'
              )}
            </h2>
            <div style={{ marginTop: '8px', fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Target Profit vs Full-Cost Budget: {hasTarget ? `${fmtPhp(data.targetProfit)} (${Number(data.targetMarginPct ?? 0).toFixed(2)}%)` : '—'}
            </div>
          </div>

          <div style={{ padding: '18px', borderRadius: '12px', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.08)' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-secondary)', fontSize: '0.82rem', fontWeight: 700 }}>
              Earned Margin To Date (Earned Ex-VAT − Actual Cost)
            </p>
            <h2 style={{ margin: 0, color: data.realizedEarnedProfit >= 0 ? '#60a5fa' : '#ef4444', fontSize: '1.55rem' }}>
              {fmtPhp(data.realizedEarnedProfit)}{' '}
              <span style={{ fontSize: '1rem', color: 'var(--text-secondary)' }}>
                ({Number(data.realizedEarnedMarginPct ?? 0).toFixed(2)}%)
              </span>
            </h2>
            <div style={{ marginTop: '8px', fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Approved Earned Revenue (Ex-VAT): {fmtPhp(data.earnedRevenueExVat)} (Gross: {fmtPhp(data.earnedRevenueGross)})
            </div>
          </div>
        </div>

        {/* Budget Headroom / Overrun Status Banner */}
        {hasTarget && (
          <div
            style={{
              marginTop: '20px',
              padding: '16px 20px',
              borderRadius: '12px',
              background: data.isProjectedOverrun ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
              border: data.isProjectedOverrun ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid rgba(16, 185, 129, 0.35)',
            }}
          >
            <h3 style={{ margin: '0 0 6px 0', color: data.isProjectedOverrun ? '#ef4444' : '#10b981', fontSize: '1.05rem' }}>
              {data.isProjectedOverrun ? '⚠️ Cost Overrun Flagged vs Reconciled Target' : '✓ Remaining Full-Cost Execution Budget (Uncommitted ETC)'}
            </h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
              Reconciled Forecast EAC ({fmtPhp(data.estimateAtCompletionEac)}) − [Actual Cost ({fmtPhp(data.actualCosts.totalRecognizedActualCost)}) + Open Commitments ({fmtPhp(data.totalOpenCommitments)})] ={' '}
              <strong style={{ color: data.isProjectedOverrun ? '#f87171' : '#34d399' }}>
                {fmtPhp(data.budgetRemainingVsTarget)}
              </strong>{' '}
              &bull; Forecast Margin: <strong>{Number(data.forecastMarginPct ?? 0).toFixed(2)}%</strong> (Markup:{' '}
              <strong>{Number(data.forecastMarkupPct ?? 0).toFixed(2)}%</strong>)
            </p>
          </div>
        )}

        {/* Executive-Only 3-Basis Financial Governance Comparison (Approved V1.1 Baseline vs Reconciled Post-VO Forecast vs Synthetic 20% Scenario) */}
        {hasTarget && !isRestricted && (
          <>
            <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.1)', margin: '24px 0' }} />
            <h3 style={{ margin: '0 0 12px 0', color: 'var(--text-primary)', fontSize: '1.1rem' }}>
              Profitability Governance Comparison (Truthful Baseline vs Post-VO Forecast vs Synthetic 20% Training Scenario)
            </h3>
            <div data-testid="profitability-3basis-comparison" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
              <div style={{ background: 'rgba(15, 23, 42, 0.72)', padding: '16px', borderRadius: '12px', border: '1px solid rgba(148, 163, 184, 0.3)' }}>
                <div style={{ fontSize: '0.73rem', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>1 · Approved V1.1 Static Baseline</div>
                <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#e2e8f0', marginTop: '6px' }}>
                  EAC: {fmtPhp(data.staticBaselineEac)}
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.55 }}>
                  Static Profit: <strong>{fmtPhp(data.staticBaselineProfit)}</strong> ({Number(data.staticBaselineMarginPct ?? 0).toFixed(2)}%)
                  <br />
                  <em>Preserved pre-VO baseline cost target from MasterOracle.xlsx (never overwritten)</em>
                </div>
              </div>

              <div style={{ background: 'rgba(249, 115, 22, 0.1)', padding: '16px', borderRadius: '12px', border: `1px solid ${healthBadge.border}` }}>
                <div style={{ fontSize: '0.73rem', fontWeight: 700, color: healthBadge.color, textTransform: 'uppercase' }}>
                  2 · Independently Reconciled Post-VO Forecast [{healthTier}]
                </div>
                <div data-testid="prof-reconciled-eac" style={{ fontSize: '1.25rem', fontWeight: 800, color: healthBadge.color, marginTop: '6px' }}>
                  EAC: {fmtPhp(data.estimateAtCompletionEac)}
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.55 }}>
                  Forecast Profit: <strong>{fmtPhp(data.forecastProfit)}</strong> (Margin{' '}
                  <strong>{Number(data.forecastMarginPct ?? 0).toFixed(2)}%</strong> &bull; Markup{' '}
                  <strong>{Number(data.forecastMarkupPct ?? 0).toFixed(2)}%</strong>)
                  <br />
                  Shortfall vs 20% Policy: <strong style={{ color: '#fb923c' }}>{fmtPhp(data.policyMetrics?.profitShortfall ?? 0)}</strong>
                </div>
              </div>

              {synthetic20Scenario && (
                <div data-testid="prof-synthetic-20pct-scenario" style={{ background: 'rgba(16, 185, 129, 0.08)', padding: '16px', borderRadius: '12px', border: '1px dashed rgba(52, 211, 153, 0.55)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#34d399', textTransform: 'uppercase' }}>
                      3 · {synthetic20Scenario.scenarioCode}
                    </span>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', background: 'rgba(16,185,129,0.2)', color: '#6ee7b7' }}>
                      SYNTHETIC · NOT APPROVED BUDGET
                    </span>
                  </div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#34d399', marginTop: '6px' }}>
                    Target Cost: {fmtPhp(synthetic20Scenario.totalBudgetedCost)} (80.00%)
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.5 }}>
                    Target Profit: <strong style={{ color: '#34d399' }}>{fmtPhp(synthetic20Scenario.targetProfit)}</strong> (Margin{' '}
                    <strong>{Number(synthetic20Scenario.targetMarginPct).toFixed(2)}%</strong> &bull; Markup{' '}
                    <strong>{Number(synthetic20Scenario.targetMarkupPct).toFixed(2)}%</strong>)
                    <br />
                    Direct 70%: Mat {fmtPhp(synthetic20Scenario.materialsBudget)} · Lab {fmtPhp(synthetic20Scenario.directLaborBudget)} · Eqp {fmtPhp(synthetic20Scenario.equipmentBudget)} · Sub {fmtPhp(synthetic20Scenario.subcontractBudget)}
                    <br />
                    Indirect 10%: OH {fmtPhp(synthetic20Scenario.projectOverheadBudget)} · Admin {fmtPhp(synthetic20Scenario.administrationBudget)} · Cont {fmtPhp(synthetic20Scenario.contingencyBudget)}
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Executive-Only Independent Variation Order Cost & Profit Bridge */}
        {voBridge && Array.isArray(voBridge.lines) && voBridge.lines.length > 0 && (
          <>
            <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.1)', margin: '24px 0' }} />
            <h3 style={{ margin: '0 0 12px 0', color: 'var(--text-primary)', fontSize: '1.1rem' }}>
              Variation Order Cost &amp; Profitability Bridge (Independent DUPA + PRR Reconciliation)
            </h3>
            <div data-testid="prof-vo-cost-bridge" className="table-container">
              <table className="glass-table">
                <thead>
                  <tr>
                    <th>VO / WBS</th>
                    <th>Classification</th>
                    <th style={{ textAlign: 'right' }}>Net Rev (Ex-VAT)</th>
                    <th style={{ textAlign: 'right' }}>Materials Δ</th>
                    <th style={{ textAlign: 'right' }}>Labor Δ</th>
                    <th style={{ textAlign: 'right' }}>Equipment Δ</th>
                    <th style={{ textAlign: 'right' }}>Net Cost Δ</th>
                    <th style={{ textAlign: 'right' }}>VO Profit Impact</th>
                  </tr>
                </thead>
                <tbody>
                  {voBridge.lines.map((ln: any, idx: number) => (
                    <tr key={`${ln.voNumber}-${ln.wbsCode}-${idx}`}>
                      <td>
                        <strong>{ln.wbsCode}</strong> · {ln.description}
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                          {ln.voNumber} ({ln.originalWorkQty} → {ln.revisedWorkQty})
                        </div>
                      </td>
                      <td>{ln.classification}</td>
                      <td style={{ textAlign: 'right' }}>{fmtPhp(ln.netRevenueExVat)}</td>
                      <td style={{ textAlign: 'right' }}>{fmtPhp(ln.materialDelta)}</td>
                      <td style={{ textAlign: 'right' }}>{fmtPhp(ln.laborDelta)}</td>
                      <td style={{ textAlign: 'right' }}>{fmtPhp(ln.equipmentDelta)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtPhp(ln.netCostDelta)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: ln.netProfitImpact >= 0 ? '#34d399' : '#f87171' }}>
                        {fmtPhp(ln.netProfitImpact)}
                      </td>
                    </tr>
                  ))}
                  <tr style={{ background: 'rgba(56, 189, 248, 0.08)', fontWeight: 800 }}>
                    <td colSpan={2}>TOTAL APPROVED VO IMPACT (Orig Margin {Number(voBridge.originalMarginPct ?? 0).toFixed(2)}% → Revised {Number(voBridge.revisedMarginPct ?? 0).toFixed(2)}%)</td>
                    <td style={{ textAlign: 'right' }}>{fmtPhp(voBridge.voNetRevenueExVat)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtPhp(voBridge.voNetMaterialsDelta)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtPhp(voBridge.voNetLaborDelta)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtPhp(voBridge.voNetEquipmentDelta)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtPhp(voBridge.voNetCostDelta)}</td>
                    <td style={{ textAlign: 'right', color: voBridge.voNetProfitImpact >= 0 ? '#34d399' : '#f87171' }}>
                      {fmtPhp(voBridge.voNetProfitImpact)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Balance Sheet Disclosures (Never Treated as P&L Losses!) */}
        <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.1)', margin: '24px 0' }} />
        <h3 style={{ margin: '0 0 12px 0', color: 'var(--text-primary)', fontSize: '1.1rem' }}>
          Balance Sheet &amp; Cash Flow Disclosures (Excluded from P&amp;L Expense)
        </h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px' }}>
          <div style={{ background: 'var(--bg-dark)', padding: '14px', borderRadius: '10px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Warehouse Inventory Asset</div>
            <div data-testid="prof-inventory-asset" style={{ fontSize: '1.2rem', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
              {fmtPhp(data.balanceSheetDisclosures?.warehouseInventoryAsset)}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Delivered stock not yet consumed</div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '14px', borderRadius: '10px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Client Retention Receivable</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
              {fmtPhp(data.balanceSheetDisclosures?.clientRetentionReceivable)}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Receivable upon release, not a loss</div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '14px', borderRadius: '10px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Creditable Withholding Tax (CWT)</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#c084fc', marginTop: '4px' }}>
              {fmtPhp(data.balanceSheetDisclosures?.clientWithholdingTaxCredit)}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Prepaid tax asset, not a cost</div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '14px', borderRadius: '10px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Subcontractor Retention Payable</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#f97316', marginTop: '4px' }}>
              {fmtPhp(data.balanceSheetDisclosures?.subcontractRetentionPayable)}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Liability withheld until defect release</div>
          </div>

          <div style={{ background: 'var(--bg-dark)', padding: '14px', borderRadius: '10px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Net Billed / Collected Cash</div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#34d399', marginTop: '4px' }}>
              {fmtPhp(data.cashFlow?.totalCollected)}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
              Net Billed: {fmtPhp(data.cashFlow?.totalBilled)} &bull; Open AR: {fmtPhp(data.cashFlow?.uncollectedBilling)}
            </div>
          </div>
        </div>

        {/* WBS / BOQ-Level Profitability */}
        <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.1)', margin: '28px 0' }} />
        <h3 style={{ margin: '0 0 14px 0', color: 'var(--text-primary)', fontSize: '1.15rem' }}>
          WBS / BOQ-Level Profitability (VAT-Exclusive Basis)
        </h3>
        <div className="table-container">
          <table className="glass-table">
            <thead>
              <tr>
                <th>WBS</th>
                <th>Work Description</th>
                <th style={{ textAlign: 'right' }}>Revised Selling (Ex-VAT)</th>
                <th style={{ textAlign: 'right' }}>Agency Direct Est.</th>
                <th style={{ textAlign: 'right' }}>Contractor Target</th>
                <th style={{ textAlign: 'right' }}>Actual + Committed</th>
                <th style={{ textAlign: 'right' }}>Forecast Profit</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(data.boqLevelDetails || []).map((item: any) => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 700 }}>{item.itemCode || '-'}</td>
                  <td style={{ maxWidth: '240px', whiteSpace: 'normal' }}>{item.description}</td>
                  <td style={{ textAlign: 'right' }}>{fmtPhp(item.awardedAmount)}</td>
                  <td style={{ textAlign: 'right' }}>{item.agencyDirectEstimate > 0 ? fmtPhp(item.agencyDirectEstimate) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{item.contractorTargetCost !== null && item.contractorTargetCost !== undefined ? fmtPhp(item.contractorTargetCost) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{fmtPhp(item.actualCost)}</td>
                  <td style={{ textAlign: 'right', color: item.variance >= 0 ? '#10b981' : '#ef4444', fontWeight: 'bold' }}>
                    {fmtPhp(item.variance)}
                  </td>
                  <td>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: '4px',
                        fontSize: '0.78rem',
                        fontWeight: 'bold',
                        backgroundColor: item.status === 'PROFITABLE' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                        color: item.status === 'PROFITABLE' ? '#10b981' : '#ef4444',
                      }}
                    >
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
              {(!data.boqLevelDetails || data.boqLevelDetails.length === 0) && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '20px' }}>
                    No BOQ items found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
