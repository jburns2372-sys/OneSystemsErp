import { previewProjects } from '../PreviewProjects';
import { verifySession } from '@/lib/dal/auth';
import React from 'react';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { requirePermission } from '@/lib/permissions';
import { redirect } from 'next/navigation';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { ErpStatusBadge } from '@/components/erp';

export const metadata = {
  title: 'AI Validation Command Center | Executive',
};

async function getValidationDashboardData() {
  const __session = await verifySession();
  const userId = __session?.id || '';
  await requirePermission(userId, 'PROJECT_MANAGEMENT', 'canView');

  const scores = await prisma.projectValidationScore.findMany({
    include: {
      project: {
        select: {
          name: true,
          client: true,
          status: true,
          _count: {
            select: {
              projectValidations: {
                where: { status: 'PENDING' },
              },
            },
          },
        },
      },
    },
  });

  const riskWeights: Record<string, number> = { RED: 4, ORANGE: 3, YELLOW: 2, GREEN: 1, GRAY: 0 };
  scores.sort((a, b) => (riskWeights[b.riskLevel] ?? 0) - (riskWeights[a.riskLevel] ?? 0));
  return scores;
}

export default async function AIValidationDashboardPage() {
  const scope = await resolveAuthoritativeProjectScope();
  if (!scope.isConsolidated && scope.activeProjectId) {
    redirect(`/executive/validation/${scope.activeProjectId}`);
  }

  const preview = await previewProjects('validation');
  if (preview) return preview;
  const scores = await getValidationDashboardData().catch(() => []);
  const highRiskCount = scores.filter((s) => s.riskLevel === 'RED' || s.riskLevel === 'ORANGE').length;
  const pendingReviewCount = scores.reduce((sum, s) => sum + (s.project?._count?.projectValidations || 0), 0);
  const avgConfidence =
    scores.length > 0
      ? (scores.reduce((sum, s) => sum + Number(s.validationConfidenceScore || 0), 0) / scores.length).toFixed(1)
      : '0.0';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} data-testid="executive-validation-page">
      <div>
        <h1 className="erp-page-title" style={{ margin: 0 }}>AI Project Validation Command Center</h1>
        <p className="erp-page-subtitle" style={{ margin: '4px 0 0' }}>
          Executive evidence scoring, AI risk detection, and validation review routing. AI outputs remain advisory only.
        </p>
      </div>

      <div className="erp-kpi-strip">
        <div className="erp-kpi-card erp-kpi-cyan">
          <div className="erp-kpi-label">Total Projects Scored</div>
          <div className="erp-kpi-value">{scores.length}</div>
        </div>
        <div className="erp-kpi-card erp-kpi-red">
          <div className="erp-kpi-label">High Risk Projects (Red / Orange)</div>
          <div className="erp-kpi-value">{highRiskCount}</div>
        </div>
        <div className="erp-kpi-card erp-kpi-amber">
          <div className="erp-kpi-label">Pending Evidence Review</div>
          <div className="erp-kpi-value">{pendingReviewCount}</div>
        </div>
        <div className="erp-kpi-card erp-kpi-blue">
          <div className="erp-kpi-label">Avg Portfolio Confidence</div>
          <div className="erp-kpi-value">{avgConfidence} / 100</div>
        </div>
      </div>

      {scores.length === 0 ? (
        <div className="erp-card" style={{ textAlign: 'center', padding: '36px 24px' }}>
          <p className="erp-empty-inline">No AI validation scorecards recorded yet for the active portfolio.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(360px, 100%), 1fr))', gap: '14px' }}>
          {scores.map((score) => {
            const tone =
              score.riskLevel === 'GREEN'
                ? 'success'
                : score.riskLevel === 'YELLOW' || score.riskLevel === 'ORANGE'
                  ? 'warning'
                  : score.riskLevel === 'RED'
                    ? 'danger'
                    : 'neutral';
            return (
              <div key={score.id} className="erp-card" style={{ gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '0.96rem', color: '#f8fafc' }}>{score.project.name}</h3>
                    <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: '2px' }}>{score.project.client}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <ErpStatusBadge label={score.riskLevel} tone={tone} size="xs" />
                    <span style={{ fontWeight: 800, color: '#67e8f9', fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums' }}>
                      {Number(score.validationConfidenceScore || 0).toFixed(1)}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'grid', gap: '8px', fontSize: '0.8rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', color: '#cbd5e1' }}>
                      <span>Reported Progress</span>
                      <strong>{Number(score.reportedProgress || 0).toFixed(1)}%</strong>
                    </div>
                    <div style={{ width: '100%', height: '6px', background: 'rgba(148,163,184,0.2)', borderRadius: '4px' }}>
                      <div style={{ width: `${Math.min(100, Number(score.reportedProgress || 0))}%`, height: '100%', background: '#38bdf8', borderRadius: '4px' }} />
                    </div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', color: '#cbd5e1' }}>
                      <span>AI Validated Progress</span>
                      <strong>{Number(score.aiValidatedProgress || 0).toFixed(1)}%</strong>
                    </div>
                    <div style={{ width: '100%', height: '6px', background: 'rgba(148,163,184,0.2)', borderRadius: '4px' }}>
                      <div style={{ width: `${Math.min(100, Number(score.aiValidatedProgress || 0))}%`, height: '100%', background: '#34d399', borderRadius: '4px' }} />
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid var(--glass-border)' }}>
                  <span style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                    Pending items: <strong style={{ color: '#f8fafc' }}>{score.project._count.projectValidations}</strong>
                  </span>
                  <Link href={`/executive/validation/${score.projectId}`} className="erp-btn erp-btn-secondary erp-btn-xs">
                    Inspect Validations →
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
