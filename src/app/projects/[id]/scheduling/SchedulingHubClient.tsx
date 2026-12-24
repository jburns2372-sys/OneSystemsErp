'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileSpreadsheet,
  GitBranch,
  Layers,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import ProjectTimelineEditor from '../ProjectTimelineEditor';
import GanttChartView from './gantt/GanttChartView';
import DelayAndRecoveryTab from './delays/DelayAndRecoveryTab';
import ScheduleReviewPanel from './review/ScheduleReviewPanel';

// Load browser-only @xyflow/react + dagre diagram client-side only so Next.js 16 Turbopack SSR never evaluates DOM/canvas internals.
const PERTNetworkDiagram = dynamic(() => import('./pert/PERTNetworkDiagram'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '24px', color: '#94a3b8', fontSize: '0.85rem' }}>
      Loading interactive PERT/CPM network diagram…
    </div>
  ),
});
import {
  SCHEDULING_REPORT_CATALOG,
  type GeneratedSchedulingReport,
} from '@/lib/scheduling/report-catalog';
import type { LiveActivityProjection, LiveScheduleProjectionResult } from '@/lib/scheduling/live-schedule-engine';
import type { ProjectSchedulingStudy } from '@/lib/scheduling/document-intelligence-study';

type PrincipalTab = 'OVERVIEW' | 'SCHEDULE' | 'PROGRESS_FORECAST' | 'DELAYS_REVISIONS' | 'REPORTS_APPROVAL';
type ScheduleViewMode = 'BASELINE' | 'LIVE' | 'COMPARISON';
type ScheduleSubView = 'WBS' | 'GANTT' | 'PERT';

function formatMoney(v: number): string {
  return `₱ ${Number(v || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function SchedulingHubClient({
  project,
  initialSchedule,
  initialWorkflowSchedule,
  initialTab,
  initialStudy,
  initialLiveProjection,
  baselineHistory = [],
  actor,
}: {
  project: any;
  initialSchedule: any;
  initialWorkflowSchedule?: any;
  initialTab?: string;
  initialStudy: ProjectSchedulingStudy | null;
  initialLiveProjection: LiveScheduleProjectionResult | null;
  baselineHistory?: any[];
  actor: any;
}) {
  const router = useRouter();
  const validInitialTab: PrincipalTab =
    initialTab === 'REPORTS_APPROVAL' ||
    initialTab === 'SCHEDULE' ||
    initialTab === 'PROGRESS_FORECAST' ||
    initialTab === 'DELAYS_REVISIONS'
      ? initialTab
      : 'OVERVIEW';
  const [activeTab, setActiveTab] = useState<PrincipalTab>(validInitialTab);
  const [scheduleMode, setScheduleMode] = useState<ScheduleViewMode>('LIVE');
  const [scheduleSubView, setScheduleSubView] = useState<ScheduleSubView>('WBS');
  const [selectedActivity, setSelectedActivity] = useState<LiveActivityProjection | null>(null);

  const [schedule, setSchedule] = useState<any>(initialSchedule);
  const [workflowSchedule, setWorkflowSchedule] = useState<any>(initialWorkflowSchedule || initialSchedule);
  const [liveProjection, setLiveProjection] = useState<LiveScheduleProjectionResult | null>(initialLiveProjection);
  const [study, setStudy] = useState<ProjectSchedulingStudy | null>(initialStudy);

  useEffect(() => {
    setSchedule(initialSchedule);
    setWorkflowSchedule(initialWorkflowSchedule || initialSchedule);
  }, [initialSchedule, initialWorkflowSchedule]);

  useEffect(() => {
    setLiveProjection(initialLiveProjection);
  }, [initialLiveProjection]);

  useEffect(() => {
    setStudy(initialStudy);
  }, [initialStudy]);

  const canAuthorSchedule = Boolean(actor?.permissions?.canCreate || actor?.permissions?.canEditDraft);
  const actorProjectRole = actor?.projectRole || actor?.role || 'VIEWER';
  const wfSchedule = workflowSchedule || schedule;
  const wfStatus = wfSchedule?.workflowStatus || wfSchedule?.status || 'NO_SCHEDULE';
  const wfApprovals = (wfSchedule?.approvals || []).filter((a: any) => a.reviewRound === wfSchedule?.reviewRound);
  const wfHasTech = wfApprovals.some((a: any) => a.approvalStage === 'TECHNICAL' && a.decision === 'APPROVE');
  const wfHasFin = wfApprovals.some((a: any) => a.approvalStage === 'FINANCE' && a.decision === 'APPROVE');

  const pendingActionSummary = useMemo(() => {
    if (!wfSchedule) return null;
    if (['AI_GENERATED_DRAFT', 'TECHNICAL_REVISIONS_REQUIRED'].includes(wfStatus)) {
      const isMine = ['PROJECT_ENGINEER', 'SITE_ENGINEER'].includes(actorProjectRole) && Boolean(actor?.permissions?.canSubmit);
      return {
        owner: 'PROJECT_ENGINEER',
        label: wfStatus === 'TECHNICAL_REVISIONS_REQUIRED' ? 'Returned for Correction — Engineer Resubmission Needed' : 'Draft Ready — Engineer Validation & Submission Needed',
        isMine,
      };
    }
    if (wfStatus === 'READY_FOR_REVIEW' || wfStatus === 'UNDER_TECHNICAL_REVIEW') {
      const isMine = actorProjectRole === 'PROJECT_MANAGER' && Boolean(actor?.permissions?.canReview);
      return {
        owner: 'PROJECT_MANAGER',
        label: wfStatus === 'READY_FOR_REVIEW' ? 'Pending Project Manager Technical Review' : 'Under Project Manager Technical Review',
        isMine,
      };
    }
    if (wfStatus === 'TECHNICALLY_APPROVED' && !wfHasFin) {
      const isMine = actorProjectRole === 'FINANCE_OFFICER' && Boolean(actor?.permissions?.canRecommend);
      return {
        owner: 'FINANCE_OFFICER',
        label: 'Technically Approved — Pending Finance Officer Financial Approval',
        isMine,
      };
    }
    if ((wfStatus === 'TECHNICALLY_APPROVED' && wfHasTech && wfHasFin) || wfStatus === 'PENDING_BASELINE_APPROVAL') {
      const isMine = ['PROJECT_DIRECTOR', 'DIRECTORS'].includes(actorProjectRole) && Boolean(actor?.permissions?.canApprove);
      return {
        owner: 'PROJECT_DIRECTOR',
        label: 'Technical & Financial Approvals Complete — Pending Project Director Baseline Activation',
        isMine,
      };
    }
    return null;
  }, [wfSchedule, wfStatus, wfHasTech, wfHasFin, actorProjectRole, actor]);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  // Reports tab state (24 standardized outputs via single selector)
  const [selectedReportId, setSelectedReportId] = useState<string>('consolidated-performance-report');
  const [reportLoading, setReportLoading] = useState(false);
  const [activeReport, setActiveReport] = useState<GeneratedSchedulingReport | null>(null);

  const hasApprovedBaseline = schedule?.workflowStatus === 'ACTIVE_BASELINE';
  const hasTimeline = Boolean(project.startDate && (project.revisedCompletionDate || project.originalCompletionDate));

  async function handleGenerateMasterSchedule() {
    setIsGenerating(true);
    setBannerMessage(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/scheduling/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${project.name} — Master Schedule`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate Project Master Schedule');
      }
      setBannerMessage({
        type: 'success',
        text: data.message || 'Initial Project Master Schedule generated successfully.',
      });
      await handleRefreshLiveSchedule(true);
      router.refresh();
    } catch (err: any) {
      setBannerMessage({ type: 'error', text: err.message || 'Generation failed.' });
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleRefreshLiveSchedule(silent = false) {
    setIsSyncing(true);
    if (!silent) setBannerMessage(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/scheduling/live`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to refresh live schedule');
      }
      if (data.live) setLiveProjection(data.live);
      if (data.study) setStudy(data.study);
      if (!silent) {
        setBannerMessage({
          type: 'info',
          text: `Live Working Schedule recalculated from authoritative ERP records at ${new Date(data.syncedAt).toLocaleTimeString()}.`,
        });
      }
      router.refresh();
    } catch (err: any) {
      if (!silent) setBannerMessage({ type: 'error', text: err.message || 'Refresh failed.' });
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleLoadReport(reportId: string) {
    setSelectedReportId(reportId);
    setReportLoading(true);
    try {
      const res = await fetch(
        `/api/projects/${project.id}/scheduling/reports?reportId=${encodeURIComponent(reportId)}`
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Report unavailable');
      }
      setActiveReport(data.report);
    } catch (err: any) {
      setBannerMessage({ type: 'error', text: err.message || 'Could not load report.' });
    } finally {
      setReportLoading(false);
    }
  }

  // Build schedule view adapted to selected mode (BASELINE / LIVE / COMPARISON) for Gantt & PERT
  const scheduleForVisualizers = useMemo(() => {
    if (!schedule) return null;
    if (!liveProjection || scheduleMode === 'BASELINE') return schedule;
    const liveMap = new Map(liveProjection.activities.map((a) => [a.activityId, a]));
    return {
      ...schedule,
      activities: (schedule.activities || []).map((a: any) => {
        const live = liveMap.get(a.id);
        if (!live) return a;
        return {
          ...a,
          plannedStartDate:
            scheduleMode === 'LIVE' ? live.forecastStartDate ?? a.plannedStartDate : a.baselineStartDate ?? a.plannedStartDate,
          plannedFinishDate:
            scheduleMode === 'LIVE' ? live.forecastFinishDate ?? a.plannedFinishDate : a.baselineFinishDate ?? a.plannedFinishDate,
          actualProgressPercent: live.systemDerivedProgressPct,
          criticalPath: live.isLiveCritical,
          totalFloat: live.liveTotalFloat,
          freeFloat: live.liveFreeFloat,
          status: live.derivedStatus,
        };
      }),
    };
  }, [schedule, liveProjection, scheduleMode]);

  const currentWorkflowStep = !schedule
    ? 1
    : ['AI_GENERATED_DRAFT', 'TECHNICAL_REVISIONS_REQUIRED'].includes(schedule.workflowStatus)
      ? 2
      : ['READY_FOR_REVIEW', 'UNDER_TECHNICAL_REVIEW', 'TECHNICALLY_APPROVED', 'PENDING_BASELINE_APPROVAL'].includes(
            schedule.workflowStatus
          )
        ? 3
        : 4;

  const tabs: Array<{ id: PrincipalTab; label: string; icon: React.ReactNode }> = [
    { id: 'OVERVIEW', label: '1. Overview', icon: <Activity size={15} /> },
    { id: 'SCHEDULE', label: '2. Schedule', icon: <Layers size={15} /> },
    { id: 'PROGRESS_FORECAST', label: '3. Progress & Forecast', icon: <TrendingUp size={15} /> },
    { id: 'DELAYS_REVISIONS', label: '4. Delays & Revisions', icon: <AlertTriangle size={15} /> },
    { id: 'REPORTS_APPROVAL', label: '5. Reports & Approval', icon: <ClipboardCheck size={15} /> },
  ];

  return (
    <div style={{ width: '100%', maxWidth: '100%', color: '#f8fafc', display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0, overflowX: 'clip' }}>
      {/* Top Breadcrumb & Primary Action Header */}
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '14px',
          padding: '20px',
          borderRadius: '12px',
          background: 'rgba(15, 23, 42, 0.85)',
          border: '1px solid #334155',
        }}
      >
        <div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '0.8rem', color: '#94a3b8', marginBottom: '6px' }}>
            <Link href="/scheduling" style={{ color: '#22d3ee', textDecoration: 'none' }}>
              Project Scheduling
            </Link>
            <span>/</span>
            <Link href={`/projects/${project.id}`} style={{ color: '#cbd5e1', textDecoration: 'none' }}>
              {project.name}
            </Link>
            <span>/</span>
            <span style={{ color: '#f8fafc', fontWeight: 600 }}>Control Workspace</span>
          </div>
          <h1 style={{ margin: 0, fontSize: '1.45rem', color: '#f8fafc' }}>{project.name} — Project Scheduling</h1>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '6px', fontSize: '0.82rem', color: '#94a3b8' }}>
            <span>
              Manager: <strong style={{ color: '#e2e8f0' }}>{project.manager?.name || 'Unassigned'}</strong>
            </span>
            <span>·</span>
            <span>
              Classification:{' '}
              <strong style={{ color: '#22d3ee' }}>
                {study?.classification?.primaryType?.replace(/_/g, ' ') || 'Analyzing'}
              </strong>
            </span>
            <span>·</span>
            <span>
              Status: <strong style={{ color: '#34d399' }}>{schedule?.workflowStatus || 'NO SCHEDULE YET'}</strong>
            </span>
            {liveProjection?.freshness && (() => {
              const rawStatus = String(liveProjection.freshness.status || '').toUpperCase();
              const rawEvent = String(liveProjection.freshness.lastImpactEvent || '');
              const humanEventMap: Record<string, string> = {
                DELIVERY_ACCEPTED: 'New Delivery',
                ACCOMPLISHMENT_APPROVED: 'Approved Progress',
                VARIATION_ORDER_APPROVED: 'Approved Variation',
                MATERIAL_ISSUANCE_COMPLETED: 'Material Issuance',
                PO_APPROVED: 'Approved PO',
                BASELINE_ACTIVATED: 'Baseline Activated',
              };
              const humanEvent = humanEventMap[rawEvent] || (rawEvent ? rawEvent.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '');
              const isFresh = rawStatus === 'FRESH';
              return (
                <>
                  <span>·</span>
                  <span
                    data-testid="schedule-freshness-badge"
                    title={`Raw schedule sync status: ${rawStatus}${rawEvent ? ` (${rawEvent})` : ''}`}
                  >
                    Schedule Sync:{' '}
                    <strong style={{ color: isFresh ? '#34d399' : '#fbbf24' }}>
                      {isFresh ? 'Up to Date' : `Refresh Pending${humanEvent ? ` — ${humanEvent}` : ''}`}
                    </strong>
                  </span>
                </>
              );
            })()}
            <span>·</span>
            <span data-testid="actor-project-role-badge">
              Your Role: <strong style={{ color: '#e2e8f0' }}>{actorProjectRole.replace(/_/g, ' ')}</strong>
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          {canAuthorSchedule && (
            <ProjectTimelineEditor
              projectId={project.id}
              initialStartDate={project.startDate || null}
              initialDuration={project.originalContractDuration || null}
              initialCompletionDate={project.revisedCompletionDate || project.originalCompletionDate || null}
              hasApprovedBaseline={hasApprovedBaseline}
              triggerLabel={hasTimeline ? 'Edit Project Timeline' : 'Complete Project Timeline'}
            />
          )}

          {canAuthorSchedule && (
            <button
              type="button"
              onClick={handleGenerateMasterSchedule}
              disabled={isGenerating}
              data-testid="generate-master-schedule-btn"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '9px 16px',
                borderRadius: '8px',
                border: 'none',
                background: '#22d3ee',
                color: '#042f2e',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: isGenerating ? 'wait' : 'pointer',
                opacity: isGenerating ? 0.7 : 1,
              }}
            >
              <Sparkles size={15} />
              {isGenerating
                ? 'Generating Master Schedule…'
                : schedule
                  ? 'Regenerate Draft Master Schedule'
                  : 'Generate Project Master Schedule'}
            </button>
          )}

          {schedule && (
            <button
              type="button"
              onClick={() => handleRefreshLiveSchedule(false)}
              disabled={isSyncing}
              data-testid="refresh-live-schedule-btn"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 14px',
                borderRadius: '8px',
                border: '1px solid #475569',
                background: 'rgba(30, 41, 59, 0.9)',
                color: '#e2e8f0',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: isSyncing ? 'wait' : 'pointer',
              }}
            >
              <RefreshCw size={14} />
              {isSyncing ? 'Syncing…' : 'Refresh Schedule'}
            </button>
          )}
        </div>
      </header>

      {/* Banner notifications */}
      {bannerMessage && (
        <div
          role={bannerMessage.type === 'error' ? 'alert' : 'status'}
          style={{
            padding: '12px 16px',
            borderRadius: '10px',
            background:
              bannerMessage.type === 'error'
                ? 'rgba(239, 68, 68, 0.14)'
                : bannerMessage.type === 'success'
                  ? 'rgba(16, 185, 129, 0.14)'
                  : 'rgba(34, 211, 238, 0.12)',
            border:
              bannerMessage.type === 'error'
                ? '1px solid rgba(239, 68, 68, 0.45)'
                : bannerMessage.type === 'success'
                  ? '1px solid rgba(16, 185, 129, 0.45)'
                  : '1px solid rgba(34, 211, 238, 0.4)',
            color:
              bannerMessage.type === 'error'
                ? '#fca5a5'
                : bannerMessage.type === 'success'
                  ? '#6ee7b7'
                  : '#a5f3fc',
            fontSize: '0.88rem',
          }}
        >
          {bannerMessage.text}
        </div>
      )}

      {/* Pending Approval Action Callout */}
      {pendingActionSummary && (
        <div
          data-testid="pending-approval-callout"
          style={{
            padding: '12px 16px',
            borderRadius: '10px',
            background: pendingActionSummary.isMine ? 'rgba(34, 211, 238, 0.14)' : 'rgba(30, 41, 59, 0.75)',
            border: pendingActionSummary.isMine ? '1px solid rgba(34, 211, 238, 0.55)' : '1px solid #334155',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            fontSize: '0.85rem',
          }}
        >
          <div>
            <strong style={{ color: pendingActionSummary.isMine ? '#22d3ee' : '#e2e8f0' }}>
              {pendingActionSummary.isMine ? 'Action Required From Your Role' : 'Workflow In Progress'}:
            </strong>{' '}
            <span style={{ color: '#cbd5e1' }}>{pendingActionSummary.label}</span>
            {wfSchedule && schedule && wfSchedule.id !== schedule.id && (
              <span style={{ marginLeft: '8px', fontSize: '0.76rem', color: '#94a3b8' }}>
                (Pending revision alongside active baseline {schedule.baselineCode || 'BL'})
              </span>
            )}
          </div>
          {activeTab !== 'REPORTS_APPROVAL' && (
            <button
              type="button"
              data-testid="open-workflow-approval-tab-btn"
              onClick={() => setActiveTab('REPORTS_APPROVAL')}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: '1px solid #22d3ee',
                background: pendingActionSummary.isMine ? '#22d3ee' : 'transparent',
                color: pendingActionSummary.isMine ? '#042f2e' : '#22d3ee',
                fontWeight: 700,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              Open Workflow &amp; Approval &rarr;
            </button>
          )}
        </div>
      )}

      {/* Pending Timeline Warning */}
      {!hasTimeline && (
        <div
          role="status"
          style={{
            padding: '12px 16px',
            borderRadius: '10px',
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.4)',
            color: '#fde68a',
            fontSize: '0.85rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <span>
            <strong>Contractual Timeline Pending:</strong> Preliminary planning schedules can be generated now, but official
            contractual dates must be completed before Baseline Approval.
          </span>
        </div>
      )}

      {/* Exact Five Principal Navigation Tabs */}
      <nav
        aria-label="Project Scheduling Tabs"
        style={{
          display: 'flex',
          gap: '8px',
          flexWrap: 'wrap',
          borderBottom: '1px solid #334155',
          paddingBottom: '12px',
        }}
      >
        {tabs.map((t) => {
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                if (t.id === 'REPORTS_APPROVAL' && schedule && !activeReport) {
                  handleLoadReport(selectedReportId);
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '9px 16px',
                borderRadius: '8px',
                border: isActive ? '1px solid #22d3ee' : '1px solid #334155',
                background: isActive ? 'rgba(34, 211, 238, 0.16)' : 'rgba(15, 23, 42, 0.65)',
                color: isActive ? '#22d3ee' : '#cbd5e1',
                fontWeight: isActive ? 700 : 500,
                fontSize: '0.86rem',
                cursor: 'pointer',
              }}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </nav>

      {/* Empty State before first Master Schedule is generated */}
      {!schedule ? (
        <section
          style={{
            padding: '32px',
            borderRadius: '12px',
            background: 'rgba(15, 23, 42, 0.78)',
            border: '1px solid #334155',
            display: 'grid',
            gap: '18px',
          }}
        >
          <div>
            <h2 style={{ margin: 0, color: '#22d3ee', fontSize: '1.25rem' }}>
              Ready to Generate Initial Project Master Schedule
            </h2>
            <p style={{ margin: '6px 0 0', color: '#94a3b8', fontSize: '0.9rem', maxWidth: '760px' }}>
              OneSystemsERP automatically studies your uploaded project documents, approved Working BOQ, and contractual
              timeline to build an industry-standard WBS, activity network, critical path, procurement plan, and S-Curve.
            </p>
          </div>

          {study && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
              <div style={{ padding: '14px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155' }}>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Detected Project Type</div>
                <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#22d3ee', marginTop: '4px' }}>
                  {study?.classification?.primaryType?.replace(/_/g, ' ') || 'General Building'}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                  Disciplines: {study.classification.detectedDisciplines.join(', ')}
                </div>
              </div>
              <div style={{ padding: '14px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155' }}>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Studied Source Documents</div>
                <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>
                  {study.sourceDocuments.length} immutable file(s)
                </div>
                <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                  BOQ Items: {study.boqItems.length} ({formatMoney(study.boqTotalAmount)})
                </div>
              </div>
              <div style={{ padding: '14px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155' }}>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Applicable Phases</div>
                <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>
                  {study.classification.selectedPhases.length} Industry Phases
                </div>
                <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                  Long-Lead Packages: {study.longLeadIndicators.length}
                </div>
              </div>
              <div style={{ padding: '14px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155' }}>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Contractual Timeline</div>
                <div style={{ fontSize: '0.98rem', fontWeight: 700, color: hasTimeline ? '#34d399' : '#fbbf24', marginTop: '4px' }}>
                  {hasTimeline
                    ? `${project.originalContractDuration || '—'} calendar days`
                    : 'Pending NTP / Dates'}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                  {project.startDate ? `${String(project.startDate).slice(0, 10)} → ${String(project.revisedCompletionDate || project.originalCompletionDate || '').slice(0, 10)}` : 'Preliminary planning supported'}
                </div>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            {canAuthorSchedule && (
              <button
                type="button"
                onClick={handleGenerateMasterSchedule}
                disabled={isGenerating}
                style={{
                  padding: '12px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#22d3ee',
                  color: '#042f2e',
                  fontWeight: 700,
                  fontSize: '0.92rem',
                  cursor: isGenerating ? 'wait' : 'pointer',
                }}
              >
                {isGenerating ? 'Studying Documents & Building Schedule…' : 'Generate Project Master Schedule'}
              </button>
            )}
            <Link
              href={`/projects/${project.id}/documents`}
              style={{
                padding: '12px 18px',
                borderRadius: '8px',
                border: '1px solid #475569',
                color: '#e2e8f0',
                textDecoration: 'none',
                fontSize: '0.88rem',
                fontWeight: 600,
              }}
            >
              Upload Supporting Documents / BOQ
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* ================= TAB 1: OVERVIEW ================= */}
          {activeTab === 'OVERVIEW' && liveProjection && (
            <div style={{ display: 'grid', gap: '18px' }}>
              {/* KPI Strip */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '12px' }}>
                {[
                  { label: 'Contractual Start', value: liveProjection.contractualStartDate || 'Pending', accent: '#f8fafc' },
                  {
                    label: 'Contract Duration',
                    value: liveProjection.originalContractDurationDays
                      ? `${liveProjection.originalContractDurationDays} days`
                      : 'Pending',
                    accent: '#f8fafc',
                  },
                  {
                    label: 'Original Target Completion',
                    value: liveProjection.originalContractualCompletionDate || 'Pending',
                    accent: '#cbd5e1',
                  },
                  {
                    label: 'Revised Target Completion',
                    value: liveProjection.revisedContractualCompletionDate || 'None',
                    accent: liveProjection.revisedContractualCompletionDate ? '#fbbf24' : '#64748b',
                  },
                  {
                    label: 'Live Forecast Completion',
                    value: liveProjection.liveForecastCompletionDate || 'Pending',
                    accent: liveProjection.forecastDelayVsContractDays > 0 ? '#f87171' : '#34d399',
                  },
                  {
                    label: 'Planned Progress (Cutoff)',
                    value: `${liveProjection.plannedProgressPctAsOfCutoff.toFixed(1)}%`,
                    accent: '#38bdf8',
                  },
                  {
                    label: 'Actual Approved Progress',
                    value: `${liveProjection.actualApprovedProgressPct.toFixed(1)}%`,
                    accent: '#22d3ee',
                    sub: 'System-derived (read-only)',
                  },
                  {
                    label: 'Progress Variance',
                    value: `${liveProjection.progressVariancePctPoints >= 0 ? '+' : ''}${liveProjection.progressVariancePctPoints.toFixed(1)} pp`,
                    accent: liveProjection.progressVariancePctPoints < 0 ? '#f87171' : '#34d399',
                    sub: liveProjection.forecastDelayVsContractDays > 0 ? `Forecast delay: +${liveProjection.forecastDelayVsContractDays}d` : 'On track vs contract',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    style={{
                      padding: '14px 16px',
                      borderRadius: '10px',
                      background: 'rgba(15, 23, 42, 0.8)',
                      border: '1px solid #334155',
                    }}
                  >
                    <div style={{ fontSize: '0.74rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {kpi.label}
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 700, color: kpi.accent, marginTop: '6px' }}>
                      {kpi.value}
                    </div>
                    {'sub' in kpi && kpi.sub && (
                      <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: '3px' }}>{kpi.sub}</div>
                    )}
                  </div>
                ))}
              </div>

              {/* Sync & Data Limitations Bar */}
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  background: 'rgba(15, 23, 42, 0.65)',
                  border: '1px solid #334155',
                  fontSize: '0.8rem',
                  color: '#94a3b8',
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                }}
              >
                <span>
                  <Clock size={13} style={{ verticalAlign: '-2px', marginRight: '5px' }} />
                  Reporting Cutoff: <strong style={{ color: '#e2e8f0' }}>{liveProjection.reportingDate}</strong> · Last
                  Sync: <strong style={{ color: '#e2e8f0' }} suppressHydrationWarning>{liveProjection.lastSyncedAt ? new Date(liveProjection.lastSyncedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : 'Unverified'}</strong>
                </span>
                <span>
                  Unapproved Accomplishments Excluded:{' '}
                  <strong style={{ color: '#fbbf24' }}>{liveProjection.unapprovedSubmittedProgressCount}</strong>
                </span>
              </div>

              {/* 2-Column Summary: Constraints & Upcoming Milestones/Look-Ahead */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
                <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.8)', border: '1px solid #334155' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: '1rem', color: '#22d3ee' }}>
                    Critical Constraints &amp; Action Queue ({liveProjection.constraints.length})
                  </h3>
                  {liveProjection.constraints.length === 0 ? (
                    <p style={{ color: '#6ee7b7', fontSize: '0.86rem', margin: 0 }}>
                      <CheckCircle2 size={15} style={{ verticalAlign: '-3px', marginRight: '6px' }} />
                      No active schedule or material constraints detected as of {liveProjection.reportingDate}.
                    </p>
                  ) : (
                    <div style={{ display: 'grid', gap: '10px' }}>
                      {liveProjection.constraints.slice(0, 6).map((c) => (
                        <div
                          key={c.id}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '8px',
                            background: 'rgba(239, 68, 68, 0.08)',
                            border: '1px solid rgba(239, 68, 68, 0.28)',
                            fontSize: '0.82rem',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#fca5a5' }}>
                            <span>{c.activityCode ? `${c.activityCode} · ${c.category}` : c.category}</span>
                            <span>{c.estimatedImpactDays > 0 ? `+${c.estimatedImpactDays}d` : c.severity}</span>
                          </div>
                          <div style={{ color: '#e2e8f0', marginTop: '4px' }}>{c.reason}</div>
                          <div style={{ color: '#94a3b8', marginTop: '3px', fontSize: '0.76rem' }}>
                            Owner: {c.actionOwner} · Action: {c.recommendedAction}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.8)', border: '1px solid #334155' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: '1rem', color: '#22d3ee' }}>
                    Upcoming Milestones &amp; 14-Day Look-Ahead
                  </h3>
                  {(schedule.milestones || []).length > 0 && (
                    <div style={{ marginBottom: '12px', display: 'grid', gap: '6px' }}>
                      {(schedule.milestones || []).map((m: any) => (
                        <div
                          key={m.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            padding: '7px 10px',
                            borderRadius: '6px',
                            background: '#0f172a',
                            fontSize: '0.82rem',
                          }}
                        >
                          <span style={{ color: '#f8fafc', fontWeight: 600 }}>{m.name}</span>
                          <span style={{ color: '#22d3ee' }}>
                            {m.targetDate ? String(m.targetDate).slice(0, 10) : 'Pending'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginBottom: '6px' }}>
                    Next 14 Days ({liveProjection.twoWeekLookAhead.length} active/upcoming)
                  </div>
                  {liveProjection.twoWeekLookAhead.length === 0 ? (
                    <p style={{ color: '#94a3b8', fontSize: '0.82rem', margin: 0 }}>
                      No uncompleted activities scheduled within the next 14 days from cutoff.
                    </p>
                  ) : (
                    <div style={{ display: 'grid', gap: '6px' }}>
                      {liveProjection.twoWeekLookAhead.slice(0, 5).map((item) => (
                        <div
                          key={item.activityId}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: '8px',
                            padding: '7px 10px',
                            borderRadius: '6px',
                            background: '#0f172a',
                            fontSize: '0.8rem',
                          }}
                        >
                          <span>
                            <strong style={{ color: '#e2e8f0' }}>{item.activityCode}</strong> {item.name.slice(0, 48)}
                          </span>
                          <span style={{ color: item.isLiveCritical ? '#f87171' : '#94a3b8', whiteSpace: 'nowrap' }}>
                            {item.forecastStartDate} → {item.forecastFinishDate}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 2: SCHEDULE ================= */}
          {activeTab === 'SCHEDULE' && liveProjection && (
            <div style={{ display: 'grid', gap: '14px' }}>
              <div
                data-testid="scheduling-view-switcher"
                style={{
                  position: 'sticky',
                  top: 'calc(var(--header-height) + 46px)',
                  zIndex: 8,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: 'rgba(13, 19, 36, 0.96)',
                  backdropFilter: 'blur(8px)',
                  border: '1px solid #334155',
                }}
              >
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.78rem', color: '#94a3b8', marginRight: '4px' }}>Mode:</span>
                  {(['BASELINE', 'LIVE', 'COMPARISON'] as ScheduleViewMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setScheduleMode(m)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: scheduleMode === m ? '1px solid #22d3ee' : '1px solid #475569',
                        background: scheduleMode === m ? 'rgba(34, 211, 238, 0.16)' : 'transparent',
                        color: scheduleMode === m ? '#22d3ee' : '#cbd5e1',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {m === 'BASELINE' ? 'Baseline' : m === 'LIVE' ? 'Live Schedule' : 'Comparison'}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.78rem', color: '#94a3b8', marginRight: '4px' }}>View:</span>
                  {(['WBS', 'GANTT', 'PERT'] as ScheduleSubView[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setScheduleSubView(v)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: scheduleSubView === v ? '1px solid #38bdf8' : '1px solid #475569',
                        background: scheduleSubView === v ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                        color: scheduleSubView === v ? '#38bdf8' : '#cbd5e1',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {v === 'WBS' ? 'WBS & Activity List' : v === 'GANTT' ? 'Gantt Chart' : 'PERT/CPM Network'}
                    </button>
                  ))}
                </div>
              </div>

              {scheduleSubView === 'WBS' && (
                <div style={{ overflowX: 'auto', borderRadius: '10px', border: '1px solid #334155', background: 'rgba(15, 23, 42, 0.85)' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                        <th style={{ padding: '10px 12px' }}>Code</th>
                        <th style={{ padding: '10px 12px' }}>WBS / Activity</th>
                        <th style={{ padding: '10px 12px' }}>Discipline</th>
                        {(scheduleMode === 'BASELINE' || scheduleMode === 'COMPARISON') && (
                          <th style={{ padding: '10px 12px' }}>Baseline Dates</th>
                        )}
                        {(scheduleMode === 'LIVE' || scheduleMode === 'COMPARISON') && (
                          <th style={{ padding: '10px 12px' }}>Live Forecast</th>
                        )}
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Allocated (PHP)</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actual % (Read-Only)</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Float (d)</th>
                        <th style={{ padding: '10px 12px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liveProjection.activities.map((a) => (
                        <tr
                          key={a.activityId}
                          onClick={() => setSelectedActivity(a)}
                          style={{
                            borderBottom: '1px solid rgba(51, 65, 85, 0.6)',
                            cursor: 'pointer',
                            background:
                              selectedActivity?.activityId === a.activityId
                                ? 'rgba(34, 211, 238, 0.1)'
                                : a.isLiveCritical
                                  ? 'rgba(239, 68, 68, 0.05)'
                                  : 'transparent',
                          }}
                        >
                          <td style={{ padding: '9px 12px', fontWeight: 700, color: a.isLiveCritical ? '#f87171' : '#22d3ee', whiteSpace: 'nowrap' }}>
                            {a.activityCode}
                          </td>
                          <td style={{ padding: '9px 12px' }}>
                            <div style={{ fontWeight: 600, color: '#f8fafc' }}>{a.name}</div>
                            <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
                              {a.wbsName} · {a.isBillable ? `BOQ: ${a.linkedBoqCodes.slice(0, 4).join(', ')}` : 'Non-Billable Execution Gate'}
                            </div>
                          </td>
                          <td style={{ padding: '9px 12px', color: '#cbd5e1' }}>{a.discipline}</td>
                          {(scheduleMode === 'BASELINE' || scheduleMode === 'COMPARISON') && (
                            <td style={{ padding: '9px 12px', whiteSpace: 'nowrap', color: '#cbd5e1' }}>
                              {a.baselineStartDate || '—'} → {a.baselineFinishDate || '—'}
                            </td>
                          )}
                          {(scheduleMode === 'LIVE' || scheduleMode === 'COMPARISON') && (
                            <td style={{ padding: '9px 12px', whiteSpace: 'nowrap', color: a.scheduleVarianceDays < 0 ? '#fca5a5' : '#6ee7b7' }}>
                              {a.forecastStartDate || '—'} → {a.forecastFinishDate || '—'}
                              {a.scheduleVarianceDays !== 0 && (
                                <span style={{ marginLeft: '6px', fontSize: '0.72rem' }}>
                                  ({a.scheduleVarianceDays > 0 ? `+${a.scheduleVarianceDays}d early` : `${Math.abs(a.scheduleVarianceDays)}d slip`})
                                </span>
                              )}
                            </td>
                          )}
                          <td style={{ padding: '9px 12px', textAlign: 'right', whiteSpace: 'nowrap', color: '#e2e8f0' }}>
                            {a.allocatedAmount > 0 ? formatMoney(a.allocatedAmount) : '—'}
                          </td>
                          <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700, color: '#22d3ee' }}>
                            {a.systemDerivedProgressPct.toFixed(1)}%
                          </td>
                          <td style={{ padding: '9px 12px', textAlign: 'right', color: a.isLiveCritical ? '#f87171' : '#94a3b8' }}>
                            {a.liveTotalFloat}
                          </td>
                          <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                background:
                                  a.derivedStatus === 'COMPLETED'
                                    ? 'rgba(16, 185, 129, 0.2)'
                                    : a.derivedStatus === 'BLOCKED'
                                      ? 'rgba(239, 68, 68, 0.2)'
                                      : 'rgba(56, 189, 248, 0.16)',
                                color:
                                  a.derivedStatus === 'COMPLETED'
                                    ? '#6ee7b7'
                                    : a.derivedStatus === 'BLOCKED'
                                      ? '#fca5a5'
                                      : '#7dd3fc',
                              }}
                            >
                              {a.derivedStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      {(() => {
                        const acts = liveProjection.activities || [];
                        const totalAllocated = acts.reduce((sum, a) => sum + Number(a.allocatedAmount || 0), 0);
                        const weightedActual = totalAllocated > 0
                          ? acts.reduce((sum, a) => sum + Number(a.allocatedAmount || 0) * (Number(a.systemDerivedProgressPct || 0) / 100), 0) / totalAllocated * 100
                          : Number(liveProjection.actualApprovedProgressPct || 0);
                        const colSpanLeft =
                          3 +
                          ((scheduleMode === 'BASELINE' || scheduleMode === 'COMPARISON') ? 1 : 0) +
                          ((scheduleMode === 'LIVE' || scheduleMode === 'COMPARISON') ? 1 : 0);
                        return (
                          <tr style={{ background: 'rgba(15, 23, 42, 0.95)', borderTop: '2px solid rgba(34, 211, 238, 0.35)', fontWeight: 700 }}>
                            <td colSpan={colSpanLeft} style={{ padding: '10px 12px', color: '#e2e8f0' }}>
                              Totals ({acts.length} activities · BOQ/value-weighted physical progress)
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', color: '#f8fafc', whiteSpace: 'nowrap' }}>
                              {formatMoney(totalAllocated)}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', color: '#22d3ee', whiteSpace: 'nowrap' }}>
                              {weightedActual.toFixed(1)}%
                            </td>
                            <td colSpan={2} style={{ padding: '10px 12px', color: '#94a3b8', fontSize: '0.74rem' }}>
                              Weighted — never raw sum of %
                            </td>
                          </tr>
                        );
                      })()}
                    </tfoot>
                  </table>
                </div>
              )}

              {scheduleSubView === 'GANTT' && scheduleForVisualizers && (
                <div style={{ width: '100%', maxWidth: '100%', overflowX: 'auto', minWidth: 0 }}>
                  <GanttChartView
                    projectId={project.id}
                    activities={scheduleForVisualizers.activities || []}
                    dependencies={scheduleForVisualizers.dependencies || []}
                    projectStartDate={scheduleForVisualizers.currentStartDate || project.startDate || null}
                    projectFinishDate={scheduleForVisualizers.currentFinishDate || project.revisedCompletionDate || project.originalCompletionDate || null}
                    scheduleStatus={scheduleForVisualizers.workflowStatus || scheduleForVisualizers.status || 'DRAFT'}
                    onRefresh={() => handleRefreshLiveSchedule(true)}
                  />
                </div>
              )}

              {scheduleSubView === 'PERT' && scheduleForVisualizers && (
                <div style={{ width: '100%', maxWidth: '100%', overflowX: 'auto', minWidth: 0 }}>
                  <PERTNetworkDiagram schedule={scheduleForVisualizers} />
                </div>
              )}

              {/* Activity Drill-Down Drawer (Read-Only Accomplishment & Resource Readiness) */}
              {selectedActivity && (
                <div
                  style={{
                    padding: '16px',
                    borderRadius: '10px',
                    background: '#0f172a',
                    border: '1px solid #22d3ee',
                    display: 'grid',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h4 style={{ margin: 0, color: '#22d3ee' }}>
                      Activity Drill-Down: {selectedActivity.activityCode} — {selectedActivity.name}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setSelectedActivity(null)}
                      style={{ background: 'transparent', border: '1px solid #475569', color: '#cbd5e1', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer', fontSize: '0.78rem' }}
                    >
                      Close
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', fontSize: '0.8rem' }}>
                    <div>Ordered: <strong>{selectedActivity.resourceReadiness.orderedPct}%</strong></div>
                    <div>Delivered &amp; Accepted: <strong>{selectedActivity.resourceReadiness.deliveredAcceptedPct}%</strong></div>
                    <div>Issued to Site: <strong>{selectedActivity.resourceReadiness.issuedPct}%</strong></div>
                    <div>Verified Installed: <strong style={{ color: '#22d3ee' }}>{selectedActivity.resourceReadiness.installedVerifiedPct}%</strong></div>
                    <div>Remaining Install Qty: <strong>{selectedActivity.resourceReadiness.remainingInstallQty}</strong></div>
                    <div>Earned Value: <strong>{formatMoney(selectedActivity.earnedValueAmount)}</strong></div>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                    Actual progress is read-only and derived strictly from approved Accomplishments.{' '}
                    <Link href={`/projects/${project.id}?tab=accomplishment`} style={{ color: '#22d3ee' }}>
                      Open Accomplishments &rarr;
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 3: PROGRESS & FORECAST ================= */}
          {activeTab === 'PROGRESS_FORECAST' && liveProjection && (
            <div style={{ display: 'grid', gap: '16px' }}>
              {/* Earned Value vs Actual Billing vs Collection (strictly separate!) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div style={{ padding: '16px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Revised Contract Value</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f8fafc', marginTop: '4px' }}>
                    {formatMoney(liveProjection.revisedContractAmount)}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '3px' }}>
                    Original {formatMoney(liveProjection.awardedContractAmount)} + Approved VOs {formatMoney(liveProjection.approvedVariationNetAmount)}
                  </div>
                </div>
                <div style={{ padding: '16px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>System-Derived Earned Value</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#22d3ee', marginTop: '4px' }}>
                    {formatMoney(liveProjection.earnedValueAmount)}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '3px' }}>
                    Distinct from approved billing &amp; cash collection
                  </div>
                </div>
                <div style={{ padding: '16px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Approved Actual Billings</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                    {formatMoney(liveProjection.approvedBilledAmount)}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '3px' }}>
                    Committed Progress Billing module
                  </div>
                </div>
                <div style={{ padding: '16px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Actual Cash Collections</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#34d399', marginTop: '4px' }}>
                    {formatMoney(liveProjection.actualCollectedAmount)}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '3px' }}>
                    {liveProjection.collectionsReconciliationSource}
                  </div>
                </div>
                <div style={{ padding: '16px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Actual Project Costs</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f59e0b', marginTop: '4px' }}>
                    {formatMoney(liveProjection.actualProjectCostToDate)}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '3px' }}>
                    Expenses ledger (distinct from Earned Value)
                  </div>
                </div>
              </div>

              {/* Planned vs Actual S-Curve & Provisional Monthly Billing/Cash Flow Forecast */}
              <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155', overflowX: 'auto' }}>
                <h3 style={{ margin: '0 0 6px', color: '#22d3ee', fontSize: '1rem' }}>
                  Planned vs Actual S-Curve &amp; Provisional Billing / Cash-Flow Forecast
                </h3>
                <p style={{ margin: '0 0 12px', fontSize: '0.78rem', color: '#94a3b8' }}>
                  {liveProjection.financialAssumptionsDisclosure}
                </p>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'right' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left' }}>Period</th>
                      <th style={{ padding: '8px 10px' }}>Original Baseline %</th>
                      <th style={{ padding: '8px 10px' }}>Current Baseline %</th>
                      <th style={{ padding: '8px 10px' }}>Actual Verified %</th>
                      <th style={{ padding: '8px 10px' }}>Forecast Remaining %</th>
                      <th style={{ padding: '8px 10px' }}>Planned Financial</th>
                      <th style={{ padding: '8px 10px' }}>Provisional Billing Forecast</th>
                      <th style={{ padding: '8px 10px' }}>Provisional Net Collectible</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveProjection.sCurve.map((pt) => (
                      <tr key={pt.periodStart} style={{ borderBottom: '1px solid rgba(51,65,85,0.5)' }}>
                        <td style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600 }}>{pt.periodLabel}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right' }}>{pt.originalBaselineCumulativePct.toFixed(1)}%</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right' }}>{pt.currentBaselineCumulativePct.toFixed(1)}%</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#22d3ee', fontWeight: 700 }}>
                          {pt.actualVerifiedCumulativePct !== null ? `${pt.actualVerifiedCumulativePct.toFixed(1)}%` : '—'}
                        </td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#a5f3fc' }}>{pt.forecastRemainingCumulativePct.toFixed(1)}%</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right' }}>{formatMoney(pt.plannedFinancialCumulative)}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#fbbf24' }}>{formatMoney(pt.forecastBillingIncremental)}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#6ee7b7' }}>{formatMoney(pt.forecastNetCollectibleIncremental)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 30-Day Look-Ahead & Material Readiness */}
              <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                <h3 style={{ margin: '0 0 10px', color: '#22d3ee', fontSize: '1rem' }}>
                  30-Day Look-Ahead &amp; Resource Readiness ({liveProjection.thirtyDayLookAhead.length} Activities)
                </h3>
                <p style={{ margin: '0 0 12px', fontSize: '0.78rem', color: '#94a3b8' }}>
                  {liveProjection.workforceAvailabilityNote}
                </p>
                {liveProjection.thirtyDayLookAhead.length === 0 ? (
                  <p style={{ color: '#94a3b8', fontSize: '0.84rem', margin: 0 }}>No incomplete activities fall inside the 30-day window from cutoff.</p>
                ) : (
                  <div style={{ display: 'grid', gap: '8px' }}>
                    {liveProjection.thirtyDayLookAhead.map((la) => (
                      <div key={la.activityId} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', padding: '9px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155', fontSize: '0.82rem' }}>
                        <span>
                          <strong style={{ color: '#22d3ee' }}>{la.activityCode}</strong> — {la.name}
                        </span>
                        <span style={{ color: '#cbd5e1' }}>
                          {la.forecastStartDate} → {la.forecastFinishDate} · Readiness:{' '}
                          <strong style={{ color: la.readinessStatus === 'READY' ? '#6ee7b7' : '#fbbf24' }}>{la.readinessStatus}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= TAB 4: DELAYS & REVISIONS ================= */}
          {activeTab === 'DELAYS_REVISIONS' && liveProjection && (
            <div style={{ display: 'grid', gap: '16px' }}>
              {/* CPM-Validated Recovery Recommendations */}
              <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                <h3 style={{ margin: '0 0 10px', color: '#22d3ee', fontSize: '1rem' }}>
                  Proposed Recovery Recommendations ({liveProjection.recoveryRecommendations.length})
                </h3>
                {liveProjection.recoveryRecommendations.length === 0 ? (
                  <p style={{ color: '#6ee7b7', fontSize: '0.84rem', margin: 0 }}>
                    No recovery intervention currently required. Forecast aligns with baseline.
                  </p>
                ) : (
                  <div style={{ display: 'grid', gap: '10px' }}>
                    {liveProjection.recoveryRecommendations.map((rec) => (
                      <div key={rec.id} style={{ padding: '12px 14px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155', fontSize: '0.83rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#22d3ee' }}>
                          <span>{rec.title}</span>
                          <span>Est. Recovery: ~{rec.estimatedRecoveredDays}d</span>
                        </div>
                        <div style={{ color: '#cbd5e1', marginTop: '4px' }}>Target Activities: {rec.targetActivityCodes.join(', ')}</div>
                        <div style={{ color: '#94a3b8', marginTop: '4px', fontSize: '0.78rem' }}>
                          <strong>Cost/Resource Disclosure:</strong> {rec.resourceAndCostDisclosure}
                        </div>
                        <div style={{ color: '#94a3b8', marginTop: '2px', fontSize: '0.78rem' }}>
                          <strong>Assumptions:</strong> {rec.assumptions} (Requires authorized schedule revision — never auto-approved.)
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Historical Baseline Comparison */}
              <div style={{ padding: '18px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                <h3 style={{ margin: '0 0 10px', color: '#22d3ee', fontSize: '1rem' }}>
                  Baseline Version &amp; Revision History ({baselineHistory.length})
                </h3>
                {baselineHistory.length === 0 ? (
                  <p style={{ color: '#94a3b8', fontSize: '0.84rem', margin: 0 }}>
                    No baseline has been formally activated yet. Complete review and approval in Tab 5 to lock Original Baseline BL-001.
                  </p>
                ) : (
                  <div style={{ display: 'grid', gap: '8px' }}>
                    {baselineHistory.map((b: any) => (
                      <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155', fontSize: '0.82rem' }}>
                        <span>
                          <strong style={{ color: '#34d399' }}>{b.baselineCode || 'BL'}</strong> ({b.revisionCode || 'REV'}) — {b.name}
                        </span>
                        <span style={{ color: '#94a3b8' }}>
                          {b.workflowStatus} · {b.baselineStartDate ? String(b.baselineStartDate).slice(0, 10) : '—'} → {b.baselineFinishDate ? String(b.baselineFinishDate).slice(0, 10) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Existing Logged Delay Register */}
              <DelayAndRecoveryTab projectId={project.id} activities={schedule.activities || []} />
            </div>
          )}

          {/* ================= TAB 5: REPORTS & APPROVAL ================= */}
          {activeTab === 'REPORTS_APPROVAL' && (
            <div style={{ display: 'grid', gap: '18px' }}>
              {/* Simplified 4-Step Baseline Workflow Progress */}
              <div style={{ padding: '16px 20px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155' }}>
                <div style={{ fontSize: '0.78rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px' }}>
                  Baseline Governance Workflow
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
                  {[
                    { step: 1, title: '1. Prepare', desc: 'Study documents & generate proposal' },
                    { step: 2, title: '2. Review', desc: 'Inspect phases, CPM & exceptions' },
                    { step: 3, title: '3. Approve', desc: 'Technical, financial & baseline sign-off' },
                    { step: 4, title: '4. Monitor', desc: 'Live ERP-driven schedule & S-Curve' },
                  ].map((s) => (
                    <div
                      key={s.step}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: currentWorkflowStep >= s.step ? 'rgba(34, 211, 238, 0.12)' : '#0f172a',
                        border: currentWorkflowStep >= s.step ? '1px solid rgba(34, 211, 238, 0.45)' : '1px solid #334155',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', color: currentWorkflowStep >= s.step ? '#22d3ee' : '#94a3b8' }}>
                        {s.title}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '3px' }}>{s.desc}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Authorized Baseline Governance & Approval Controls */}
              <ScheduleReviewPanel
                projectId={project.id}
                schedule={wfSchedule}
                actor={actor}
              />

              {/* Single 24-Report Selector & Export Engine */}
              <div style={{ padding: '20px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid #334155', display: 'grid', gap: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <div>
                    <h3 style={{ margin: 0, color: '#22d3ee', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <FileSpreadsheet size={18} /> Standardized Project Scheduling Reports (24 Outputs)
                    </h3>
                    <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#94a3b8' }}>
                      Select any Initial Planning (01–13) or Continuous Project Control (14–24) report for live preview, print/PDF, or Excel export.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <a
                      href={`/api/projects/${project.id}/scheduling/reports?reportId=${encodeURIComponent(selectedReportId)}&format=xlsx`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 14px',
                        borderRadius: '8px',
                        background: '#22d3ee',
                        color: '#042f2e',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        textDecoration: 'none',
                      }}
                    >
                      <Download size={14} /> Export Excel (.xlsx)
                    </a>
                    <button
                      type="button"
                      onClick={() => typeof window !== 'undefined' && window.print()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 14px',
                        borderRadius: '8px',
                        background: 'transparent',
                        border: '1px solid #475569',
                        color: '#e2e8f0',
                        fontWeight: 600,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                      }}
                    >
                      <Printer size={14} /> Print / PDF
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <label htmlFor="scheduling-report-selector" style={{ fontSize: '0.84rem', color: '#cbd5e1', fontWeight: 600 }}>
                    Report Output:
                  </label>
                  <select
                    id="scheduling-report-selector"
                    value={selectedReportId}
                    onChange={(e) => handleLoadReport(e.target.value)}
                    style={{
                      flex: '1 1 320px',
                      maxWidth: '520px',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      background: '#0f172a',
                      border: '1px solid #475569',
                      color: '#f8fafc',
                      fontSize: '0.86rem',
                    }}
                  >
                    <optgroup label="Initial Planning Outputs (01–13)">
                      {SCHEDULING_REPORT_CATALOG.filter((r) => r.category === 'INITIAL_PLANNING').map((r) => (
                        <option key={r.id} value={r.id}>
                          {String(r.number).padStart(2, '0')}. {r.title}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Continuous Project Control Outputs (14–24)">
                      {SCHEDULING_REPORT_CATALOG.filter((r) => r.category === 'CONTINUOUS_CONTROL').map((r) => (
                        <option key={r.id} value={r.id}>
                          {String(r.number).padStart(2, '0')}. {r.title}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                {reportLoading ? (
                  <p style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Loading report preview…</p>
                ) : activeReport ? (
                  <div style={{ display: 'grid', gap: '10px' }}>
                    <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#0f172a', border: '1px solid #334155', fontSize: '0.78rem', color: '#94a3b8', display: 'grid', gap: '3px' }}>
                      <div>
                        <strong style={{ color: '#f8fafc' }}>{activeReport.title}</strong> · Schedule:{' '}
                        {activeReport.metadata.scheduleVersion} · Status: {activeReport.metadata.approvalStatus}
                      </div>
                      <div>
                        Approved BOQ: {activeReport.metadata.approvedBoqVersion} · Cutoff: {activeReport.metadata.reportingCutoff}
                      </div>
                      <div>{activeReport.metadata.actualVsForecastDisclosure}</div>
                    </div>
                    <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid #334155' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr style={{ background: '#0f172a', borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                            {activeReport.columns.map((c) => (
                              <th key={c} style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {activeReport.rows.length === 0 ? (
                            <tr>
                              <td colSpan={Math.max(1, activeReport.columns.length)} style={{ padding: '16px', color: '#94a3b8', textAlign: 'center' }}>
                                No records for this report cutoff.
                              </td>
                            </tr>
                          ) : (
                            activeReport.rows.slice(0, 60).map((row, rIdx) => (
                              <tr key={rIdx} style={{ borderBottom: '1px solid rgba(51,65,85,0.5)' }}>
                                {activeReport.columns.map((c) => (
                                  <td key={c} style={{ padding: '7px 10px', color: '#e2e8f0' }}>
                                    {row[c] === null || row[c] === undefined ? '—' : String(row[c])}
                                  </td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleLoadReport(selectedReportId)}
                    style={{ justifySelf: 'start', padding: '8px 14px', borderRadius: '8px', border: '1px solid #22d3ee', background: 'transparent', color: '#22d3ee', cursor: 'pointer', fontSize: '0.82rem' }}
                  >
                    Preview Selected Report
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
