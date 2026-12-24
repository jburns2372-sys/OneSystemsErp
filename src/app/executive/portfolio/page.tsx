import { previewProjects } from '../PreviewProjects';
import React from 'react';
import { getProjectPortfolio } from '@/app/actions/executiveActions';
import Link from 'next/link';
import { ErpStatusBadge } from '@/components/erp';

export const metadata = {
  title: 'Project Portfolio | Command Center',
};

const ALLOWED_PUBLIC_EXECUTIVE_ERRORS = new Set([
  'Unauthorized: Session token missing',
  'Unauthorized: User not found',
  'Unauthorized: Account inactive',
  'Unauthorized: Executive access required',
]);

export default async function ExecutivePortfolioPage() {
  const preview = await previewProjects('portfolio');
  if (preview) return preview;
  let projects: Awaited<ReturnType<typeof getProjectPortfolio>> = [];
  let error: string | null = null;

  try {
    projects = await getProjectPortfolio();
  } catch (err: any) {
    const msg = typeof err?.message === 'string' ? err.message : '';
    error = ALLOWED_PUBLIC_EXECUTIVE_ERRORS.has(msg)
      ? msg
      : 'Failed to load project portfolio data.';
  }

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amount || 0));

  const totalRevised = projects.reduce((s, p) => s + Number(p.revisedAmount || 0), 0);
  const totalMaterials = projects.reduce(
    (s, p) => s + (p.hasDecomposedMaterials && p.consolidatedCost != null ? Number(p.consolidatedCost) : 0),
    0
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} data-testid="executive-portfolio-page">
      <div>
        <h1 className="erp-page-title" style={{ margin: 0 }}>Project Portfolio</h1>
        <p className="erp-page-subtitle" style={{ margin: '4px 0 0' }}>
          Consolidated portfolio overview of revised contracts, contractor materials targets, forecast margins, progress, and AI risk scores.
        </p>
      </div>

      {error && (
        <div role="alert" className="erp-alert erp-alert-error">
          <strong>Failed to load portfolio:</strong> {error}
        </div>
      )}

      <div className="erp-table-wrap">
        <div className="erp-table-scroll">
          <table className="erp-table" data-testid="executive-portfolio-table">
            <thead>
              <tr>
                <th>Project Name</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Revised Contract</th>
                <th style={{ textAlign: 'right' }}>Materials Target</th>
                <th style={{ textAlign: 'right' }}>Forecast Margin</th>
                <th>Billed Progress</th>
                <th>Timeline</th>
                <th>AI Risk</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {projects.length === 0 ? (
                <tr>
                  <td colSpan={9} className="erp-table-empty">No authorized projects available in portfolio.</td>
                </tr>
              ) : (
                projects.map((project) => {
                  const formatDate = (d: any) =>
                    d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : 'TBA';
                  return (
                    <tr key={project.id}>
                      <td>
                        <Link href={`/projects/${project.id}`} style={{ fontWeight: 700, color: '#f8fafc', textDecoration: 'none' }}>
                          {project.name}
                        </Link>
                        <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: '2px' }}>{project.client}</div>
                      </td>
                      <td>
                        <ErpStatusBadge label={project.status} size="xs" />
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {formatCurrency(project.revisedAmount)}
                      </td>
                      <td
                        data-testid={`portfolio-materials-${project.id}`}
                        style={{ textAlign: 'right', color: '#34d399', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                      >
                        {project.hasDecomposedMaterials && project.consolidatedCost != null
                          ? formatCurrency(project.consolidatedCost)
                          : 'Pending'}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {project.profitabilityHealthTier === 'RESTRICTED' ? (
                          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Role-Scoped</span>
                        ) : project.forecastMarginPct != null ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <strong style={{ color: '#f8fafc' }}>{Number(project.forecastMarginPct).toFixed(2)}%</strong>
                            <ErpStatusBadge
                              label={project.profitabilityHealthTier}
                              tone={project.profitabilityHealthTier === 'GREEN' ? 'success' : project.profitabilityHealthTier === 'AMBER' ? 'warning' : 'danger'}
                              size="xs"
                            />
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Incomplete</span>
                        )}
                      </td>
                      <td style={{ minWidth: '130px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div style={{ flex: 1, height: '7px', backgroundColor: 'rgba(148,163,184,0.2)', borderRadius: '4px', overflow: 'hidden' }}>
                            <div style={{ height: '100%', backgroundColor: '#22d3ee', width: `${Math.min(100, project.progressPercentage)}%` }} />
                          </div>
                          <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#e2e8f0', minWidth: '40px', textAlign: 'right' }}>
                            {project.progressPercentage.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td style={{ fontSize: '0.76rem', color: '#cbd5e1', whiteSpace: 'nowrap' }}>
                        <div>Start: {formatDate(project.startDate)}</div>
                        <div style={{ color: '#94a3b8' }}>Target: {formatDate(project.revisedCompletionDate || project.originalCompletionDate)}</div>
                      </td>
                      <td>
                        <ErpStatusBadge
                          label={project.riskLevel || 'N/A'}
                          tone={project.riskLevel === 'GREEN' ? 'success' : project.riskLevel === 'YELLOW' || project.riskLevel === 'ORANGE' ? 'warning' : project.riskLevel === 'RED' ? 'danger' : 'neutral'}
                          size="xs"
                        />
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Link href={`/executive/validation/${project.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">
                          AI Data →
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {projects.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Portfolio Totals ({projects.length} projects · PHP)</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(totalRevised)}</td>
                  <td style={{ textAlign: 'right', color: '#34d399', whiteSpace: 'nowrap' }}>{formatCurrency(totalMaterials)}</td>
                  <td colSpan={5} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
