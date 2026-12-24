import Link from 'next/link';
import { cookies } from 'next/headers';
import { getPreviewCoverage } from '../actions/executiveActions';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { withUboqRlsContext, assertProjectGraphOwnership } from '@/lib/uboq/project-ownership';
import { requirePermission } from '@/lib/permissions';

type Score = { riskLevel:string; validationConfidenceScore:number; latestValidationDate:Date|null };
type Report = { reportCode:string; title:string; status:string; createdAt:Date };
type Mode = 'portfolio'|'validation'|'reports';

export async function previewProjects(mode:Mode, id?:string) {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  const failure = (
    <section role="alert" className="erp-alert erp-alert-danger">
      Unable to verify project access. <Link href="/executive/home" style={{ color: '#38bdf8', fontWeight: 600 }}>Open Executive Overview</Link>
    </section>
  );
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return failure;
    const selected = id || (await cookies()).get('executive_projectId')?.value || 'ALL';
    const coverage = await getPreviewCoverage(selected);
    if (!coverage) return mode === 'reports' ? failure : null;
    if (mode === 'validation') await requirePermission(actor.userId, 'PROJECT_MANAGEMENT', 'canView');
    const rows = await Promise.all(
      coverage.projects.map(async (p) => {
        const ctx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: p.id };
        const details = await withUboqRlsContext(ctx, async () => {
          await assertProjectGraphOwnership(prisma, { ...ctx, userRole: actor.role });
          return prisma.$transaction(async (tx) => {
            if (mode === 'reports') {
              const reports = await tx.$queryRaw<Report[]>`SELECT * FROM public.p9_preview_report_index WHERE "projectId"=${p.id} ORDER BY "createdAt" DESC`;
              return { reports, score: null, pending: null };
            }
            const [score] = await tx.$queryRaw<Score[]>`SELECT * FROM public.p9_preview_score_index WHERE "projectId"=${p.id}`;
            const pending = await tx.aIValidationRecord.count({ where: { projectId: p.id, status: 'PENDING' } });
            return { score, pending, reports: [] as Report[] };
          });
        }).catch(() => null);
        return { p, details };
      })
    );
    const title = mode === 'portfolio' ? 'Project Portfolio' : mode === 'reports' ? 'Executive Reports Library' : 'AI Progress Validation';
    const subtitle =
      mode === 'portfolio'
        ? 'Authorized projects under your active scope with awarded contract values and target schedules.'
        : mode === 'reports'
          ? 'Generated executive intelligence packs and validation summaries per authorized project.'
          : 'AI confidence scores, pending validations, and direct BOQ verification drilldowns.';
    const totalContract = rows.reduce((sum, { p }) => sum + (Number(p.contractAmount) || 0), 0);

    return (
      <section className="erp-page" data-testid={`executive-preview-${mode}`}>
        <div className="erp-page-header" style={{ paddingBottom: '12px', borderBottom: '1px solid var(--glass-border)' }}>
          <div className="erp-page-header-main">
            <h1 className="erp-page-title">{title}</h1>
            <p className="erp-page-subtitle">{subtitle}</p>
          </div>
          {mode === 'portfolio' && rows.length > 0 && (
            <span className="erp-status-badge erp-tone-info">
              {rows.length} Project{rows.length === 1 ? '' : 's'} · {totalContract.toLocaleString('en-PH', { style: 'currency', currency: 'PHP' })}
            </span>
          )}
        </div>

        {coverage.partial && (
          <div className="erp-alert erp-alert-warning">
            Showing verified authorized projects in scope.
          </div>
        )}
        {!rows.length && (
          <div role="alert" className="erp-alert erp-alert-warning">
            No projects could be verified in this selection. Check the top Project Scope Selector.
          </div>
        )}

        <div style={{ display: 'grid', gap: '14px' }}>
          {rows.map(({ p, details }) => {
            const riskLevel = details?.score?.riskLevel || 'UNRATED';
            const riskTone =
              riskLevel === 'GREEN'
                ? 'erp-tone-success'
                : riskLevel === 'RED'
                  ? 'erp-tone-danger'
                  : riskLevel === 'YELLOW' || riskLevel === 'ORANGE'
                    ? 'erp-tone-warning'
                    : 'erp-tone-neutral';
            return (
              <article key={p.id} className="erp-card" style={{ display: 'grid', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--text-primary)' }}>
                    <Link href={'/projects/' + p.id} style={{ color: 'var(--accent-color)', textDecoration: 'none' }}>
                      {p.name}
                    </Link>
                  </h2>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="erp-status-badge erp-tone-info">{p.status}</span>
                    {mode !== 'reports' && details?.score && (
                      <span className={`erp-status-badge ${riskTone}`}>
                        Risk {riskLevel} · {details.score.validationConfidenceScore}%
                      </span>
                    )}
                  </div>
                </div>

                {mode === 'portfolio' && (
                  <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', display: 'flex', gap: '18px', flexWrap: 'wrap' }}>
                    <span>
                      Awarded Contract:{' '}
                      <strong style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                        {p.contractAmount > 0 ? p.contractAmount.toLocaleString('en-PH', { style: 'currency', currency: 'PHP' }) : 'Pending'}
                      </strong>
                    </span>
                    <span>Start: <strong style={{ color: 'var(--text-primary)' }}>{p.start || 'Pending'}</strong></span>
                    <span>Target Completion: <strong style={{ color: 'var(--text-primary)' }}>{p.target || 'Pending'}</strong></span>
                  </div>
                )}

                {!details ? (
                  <p role="alert" style={{ margin: 0, fontSize: '0.84rem', color: '#fca5a5' }}>
                    Unable to load {mode === 'reports' ? 'project reports' : 'validation data'}. Retry or check project access.
                  </p>
                ) : mode === 'reports' ? (
                  details.reports.length ? (
                    <div style={{ display: 'grid', gap: '6px' }}>
                      {details.reports.map((r) => (
                        <div
                          key={r.reportCode}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            background: 'rgba(255,255,255,0.03)',
                            border: '1px solid var(--glass-border)',
                            fontSize: '0.84rem',
                          }}
                        >
                          <span style={{ color: 'var(--text-primary)' }}>
                            <strong style={{ color: 'var(--accent-color)' }}>{r.reportCode}</strong> · {r.title}
                          </span>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                            {r.status} · {r.createdAt.toISOString().slice(0, 10)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      No executive AI reports have been generated for this project yet. Open <Link href="/reports" style={{ color: 'var(--accent-color)' }}>Reports Center →</Link> for standard financial &amp; BOQ reports.
                    </p>
                  )
                ) : (
                  <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                    {details.score
                      ? `AI Confidence ${details.score.validationConfidenceScore}% (${details.score.riskLevel})`
                      : 'No AI validation score recorded yet.'}{' '}
                    · Pending validations: <strong style={{ color: 'var(--text-primary)' }}>{details.pending}</strong>
                  </p>
                )}

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid var(--glass-border)' }}>
                  <Link href={'/projects/' + p.id} className="erp-btn erp-btn-secondary erp-btn-xs">
                    Open Workspace
                  </Link>
                  {!id && (
                    <Link href={'/executive/validation/' + p.id} className="erp-btn erp-btn-ghost erp-btn-xs">
                      View Validation →
                    </Link>
                  )}
                  {mode === 'validation' && id && (
                    <Link href={'/projects/' + p.id + '?tab=awarded-boq'} className="erp-btn erp-btn-ghost erp-btn-xs">
                      Review BOQ Verification →
                    </Link>
                  )}
                  <Link href={'/material-requests?projectId=' + p.id} className="erp-btn erp-btn-ghost erp-btn-xs">
                    Material Requests →
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  } catch {
    return failure;
  }
}
