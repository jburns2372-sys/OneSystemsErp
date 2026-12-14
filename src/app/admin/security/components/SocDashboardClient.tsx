'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Archive,
  BarChart2,
  CheckCircle,
  Download,
  FileText,
  Hand,
  Lock,
  Map as MapIcon,
  Play,
  RefreshCw,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  XCircle,
} from 'lucide-react';
import LiveThreatMap from './LiveThreatMap';
import styles from '../soc.module.css';
import {
  clearSocSimulationsAction,
  createIncidentFromEventAction,
  getEventDetails,
  getSocWorkspaceAction,
  revokeUserSessionsAction,
  runSocSimulationAction,
  toggleSecurityRuleAction,
  updateIncidentStatusAction,
  updateThreatIpAction,
} from '@/app/actions/socActions';
import type {
  SocEventSummary,
  SocIncidentItem,
  SocWorkspacePayload,
} from '@/lib/soc/types';

type SocTabKey = 'overview' | 'threats' | 'simulations' | 'countermeasures' | 'maintenance';

function formatUtc(iso: string | null | undefined): string {
  if (!iso) return '—';
  return `${iso.slice(0, 19).replace('T', ' ')} UTC`;
}

function severityPillClass(severity: string): string {
  switch (String(severity || '').toUpperCase()) {
    case 'CRITICAL':
      return `${styles.pill} ${styles.pillRed}`;
    case 'HIGH':
      return `${styles.pill} ${styles.pillAmber}`;
    case 'MEDIUM':
      return `${styles.pill} ${styles.pillCyan}`;
    case 'LOW':
      return `${styles.pill} ${styles.pillGreen}`;
    default:
      return `${styles.pill} ${styles.pillMuted}`;
  }
}

function healthPillClass(status: SocWorkspacePayload['monitoringHealth']): string {
  switch (status) {
    case 'OPERATIONAL':
      return `${styles.pill} ${styles.pillGreen}`;
    case 'SIMULATION_ONLY':
      return `${styles.pill} ${styles.pillPurple}`;
    case 'PARTIAL_UNAVAILABLE':
    case 'STALE':
      return `${styles.pill} ${styles.pillAmber}`;
    default:
      return `${styles.pill} ${styles.pillRed}`;
  }
}

function healthLabel(status: SocWorkspacePayload['monitoringHealth']): string {
  switch (status) {
    case 'OPERATIONAL':
      return 'Monitoring Operational';
    case 'SIMULATION_ONLY':
      return 'Simulation-Only Activity';
    case 'PARTIAL_UNAVAILABLE':
      return 'Partial — DBA Custody Pending';
    case 'STALE':
      return 'Stale Telemetry';
    case 'UNAUTHORIZED':
      return 'Unauthorized';
    default:
      return 'Monitoring Unavailable';
  }
}

function formatLocation(ev: SocEventSummary): string {
  if (ev.city && ev.country) return `${ev.city}, ${ev.country}`;
  if (ev.country) return ev.country;
  return 'Location unavailable';
}

export default function SocDashboardClient({
  initialWorkspace,
}: {
  initialWorkspace: SocWorkspacePayload;
}) {
  const [ws, setWs] = useState<SocWorkspacePayload>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<SocTabKey>('overview');
  const [includeSimulated, setIncludeSimulated] = useState<boolean>(initialWorkspace.includeSimulated);
  const [isLiveMode, setIsLiveMode] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Event selection & forensic details
  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    initialWorkspace.feed[0]?.id ?? null
  );
  const [selectedDetails, setSelectedDetails] = useState<{
    event: SocEventSummary | null;
    incident: SocIncidentItem | null;
    incidentUnavailableReason: string | null;
  } | null>(null);
  const [detailsLoading, setDetailsLoading] = useState<boolean>(false);

  // Threats tab filters
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'ALL' | 'LIVE' | 'SIMULATED'>('ALL');

  // Simulations state
  const [runningScenarioId, setRunningScenarioId] = useState<string | null>(null);
  const [scenarioResults, setScenarioResults] = useState<Record<string, { ok: boolean; msg: string }>>({});

  // Incident resolution draft notes
  const [incidentNotes, setIncidentNotes] = useState<Record<string, string>>({});

  // Threat IP manual watchlist form
  const [newThreatIp, setNewThreatIp] = useState<string>('');
  const [newThreatIpStatus, setNewThreatIpStatus] = useState<'Watching' | 'Blocked' | 'Cleared'>('Blocked');
  const [newThreatIpNotes, setNewThreatIpNotes] = useState<string>('');

  // Maintenance & Cleanup modal state
  const [cleanupScope, setCleanupScope] = useState<'RUN' | 'ALL'>('ALL');
  const [cleanupRunId, setCleanupRunId] = useState<string>('');
  const [showCleanupModal, setShowCleanupModal] = useState<boolean>(false);
  const [typedConfirmation, setTypedConfirmation] = useState<string>('');
  const [cleanupBusy, setCleanupBusy] = useState<boolean>(false);

  const reloadWorkspace = async (nextIncludeSim = includeSimulated) => {
    setBusy(true);
    try {
      const fresh = await getSocWorkspaceAction(nextIncludeSim);
      setWs(fresh);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to refresh SOC telemetry.',
      });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!isLiveMode) return;
    const id = setInterval(() => {
      void reloadWorkspace(includeSimulated);
    }, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLiveMode, includeSimulated]);

  useEffect(() => {
    if (!selectedEventId) {
      setSelectedDetails(null);
      return;
    }
    let active = true;
    setDetailsLoading(true);
    getEventDetails(selectedEventId)
      .then((res) => {
        if (active) setSelectedDetails(res);
      })
      .catch(() => {
        if (active) setSelectedDetails(null);
      })
      .finally(() => {
        if (active) setDetailsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedEventId]);

  const filteredFeed = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return ws.feed.filter((ev) => {
      if (severityFilter !== 'ALL' && ev.severity.toUpperCase() !== severityFilter) return false;
      if (sourceTypeFilter === 'LIVE' && ev.simulated) return false;
      if (sourceTypeFilter === 'SIMULATED' && !ev.simulated) return false;
      if (!q) return true;
      return (
        ev.threatType.toLowerCase().includes(q) ||
        (ev.sourceIp || '').toLowerCase().includes(q) ||
        (ev.module || '').toLowerCase().includes(q) ||
        (ev.userEmail || '').toLowerCase().includes(q) ||
        (ev.message || '').toLowerCase().includes(q)
      );
    });
  }, [ws.feed, searchTerm, severityFilter, sourceTypeFilter]);

  const handleToggleIncludeSim = async (checked: boolean) => {
    setIncludeSimulated(checked);
    await reloadWorkspace(checked);
  };

  const handleRunSimulation = async (scenarioId: string) => {
    setRunningScenarioId(scenarioId);
    setFeedback(null);
    try {
      const res = await runSocSimulationAction(scenarioId);
      if (res.success) {
        setScenarioResults((prev) => ({ ...prev, [scenarioId]: { ok: true, msg: res.message || 'Completed' } }));
        setFeedback({ type: 'success', text: res.message || 'Simulation completed.' });
        await reloadWorkspace(includeSimulated);
      } else {
        setScenarioResults((prev) => ({ ...prev, [scenarioId]: { ok: false, msg: res.error || 'Blocked' } }));
        setFeedback({ type: 'error', text: res.error || 'Simulation could not execute.' });
      }
    } finally {
      setRunningScenarioId(null);
    }
  };

  const handleCreateIncident = async (eventId: string) => {
    setFeedback(null);
    const res = await createIncidentFromEventAction(eventId);
    if (res.success) {
      setFeedback({ type: 'success', text: `Incident opened (${res.incident?.id}).` });
      await reloadWorkspace(includeSimulated);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Unable to create incident.' });
    }
  };

  const handleIncidentStatus = async (
    incidentId: string,
    status: 'OPEN' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED'
  ) => {
    setFeedback(null);
    const res = await updateIncidentStatusAction({
      incidentId,
      status,
      resolutionNotes: incidentNotes[incidentId] || null,
    });
    if (res.success) {
      setFeedback({ type: 'success', text: `Incident updated to ${status}.` });
      await reloadWorkspace(includeSimulated);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Unable to update incident.' });
    }
  };

  const handleBlockIp = async (ip: string, status: 'Watching' | 'Blocked' | 'Cleared' = 'Blocked', notes?: string) => {
    setFeedback(null);
    const res = await updateThreatIpAction({ ipAddress: ip, status, notes: notes || null });
    if (res.success) {
      setFeedback({ type: 'success', text: `Threat IP ${ip} updated to ${status}.` });
      setNewThreatIp('');
      setNewThreatIpNotes('');
      await reloadWorkspace(includeSimulated);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Unable to update Threat IP.' });
    }
  };

  const handleRevokeSessions = async (targetUserId: string) => {
    setFeedback(null);
    const res = await revokeUserSessionsAction(
      targetUserId,
      'Authorized SOC countermeasure: forced session revocation from threat forensic review.'
    );
    if (res.success) {
      setFeedback({
        type: 'success',
        text: `User ${targetUserId} active sessions revoked (sessionVersion=${res.newSessionVersion}).`,
      });
      await reloadWorkspace(includeSimulated);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Unable to revoke user sessions.' });
    }
  };

  const handleToggleRule = async (ruleId: string, enabled: boolean) => {
    setFeedback(null);
    const res = await toggleSecurityRuleAction(ruleId, enabled);
    if (res.success) {
      setFeedback({ type: 'success', text: `Security rule updated (${enabled ? 'Enabled' : 'Disabled'}).` });
      await reloadWorkspace(includeSimulated);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Unable to update security rule.' });
    }
  };

  const handleConfirmCleanup = async () => {
    if (typedConfirmation !== 'CLEAR SIMULATION') return;
    setCleanupBusy(true);
    setFeedback(null);
    try {
      const res = await clearSocSimulationsAction({
        scope: cleanupScope,
        runId: cleanupScope === 'RUN' ? cleanupRunId.trim() : null,
        archiveBeforeClear: true,
        confirmationPhrase: typedConfirmation,
      });
      if (res.success) {
        setFeedback({ type: 'success', text: res.message || 'Synthetic simulations archived and cleared.' });
        setShowCleanupModal(false);
        setTypedConfirmation('');
        await reloadWorkspace(includeSimulated);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Cleanup blocked.' });
        setShowCleanupModal(false);
      }
    } finally {
      setCleanupBusy(false);
    }
  };

  const selectedEvent = selectedDetails?.event ?? ws.feed.find((f) => f.id === selectedEventId) ?? null;

  const tabs: Array<{ key: SocTabKey; label: string; badge?: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'threats', label: 'Threats & Incidents', badge: ws.stats.totalEvents !== null ? String(ws.feed.length) : '!' },
    { key: 'simulations', label: 'Simulations', badge: String(ws.scenarios.length) },
    { key: 'countermeasures', label: 'Countermeasures', badge: ws.countermeasures.length ? String(ws.countermeasures.length) : undefined },
    { key: 'maintenance', label: 'Maintenance' },
  ];

  return (
    <div className={styles.page} data-testid="soc-dashboard-page">
      {/* Header with immediately accessible Run Simulations & Maintenance & Cleanup controls (Sections 13 & 14) */}
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>
              <ShieldCheck size={28} color="#00f0ff" />
              Security Operations Center
            </h1>
            <span className={`${styles.pill} ${styles.pillCyan}`} data-testid="soc-level4-badge">
              Level 4 Security Architecture
            </span>
            <span className={healthPillClass(ws.monitoringHealth)} data-testid="soc-health-pill">
              <Activity size={12} />
              {healthLabel(ws.monitoringHealth)}
            </span>
          </div>
          <p className={styles.subtitle}>
            Real-time threat monitoring, geographic threat map, controlled security simulations, countermeasures, and archive-safe maintenance.
          </p>
          <div className={styles.metaRow}>
            <span suppressHydrationWarning>Last successful refresh: {formatUtc(ws.generatedAt)}</span>
            <span>
              Sources live: <strong style={{ color: '#f8fafc' }}>{ws.liveSourceCount}/{ws.totalSourceCount}</strong>
            </span>
            <span>
              Operator role: <strong style={{ color: '#00f0ff' }}>{ws.actor.role}</strong>
            </span>
          </div>
        </div>

        <div className={styles.actionsBar}>
          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              checked={includeSimulated}
              onChange={(e) => void handleToggleIncludeSim(e.target.checked)}
              style={{ accentColor: '#00f0ff' }}
              data-testid="soc-include-simulations-toggle"
            />
            Include Simulations
          </label>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => setIsLiveMode((v) => !v)}
            data-testid="soc-live-mode-btn"
          >
            <Activity size={14} color={isLiveMode ? '#34d399' : '#94a3b8'} />
            {isLiveMode ? 'Live: ON' : 'Live: Paused'}
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => setActiveTab('simulations')}
            data-testid="soc-cta-run-simulations"
          >
            <Play size={14} /> Run Simulations
          </button>
          <button
            type="button"
            className={styles.btnDanger}
            onClick={() => setActiveTab('maintenance')}
            data-testid="soc-cta-maintenance"
          >
            <Trash2 size={14} /> Maintenance &amp; Cleanup
          </button>
          <button
            type="button"
            className={styles.btnSecondary}
            disabled={busy}
            onClick={() => void reloadWorkspace(includeSimulated)}
            data-testid="soc-refresh-btn"
          >
            <RefreshCw size={14} />
            {busy ? 'Syncing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {/* Honest Monitoring Health Disclosure Banner (Section 8 — NEVER represent unavailable telemetry as 0 threats!) */}
      {ws.monitoringHealth !== 'OPERATIONAL' && (
        <div
          className={`${styles.banner} ${
            ws.monitoringHealth === 'DB_ERROR'
              ? styles.bannerError
              : ws.monitoringHealth === 'SIMULATION_ONLY'
              ? styles.bannerInfo
              : styles.bannerWarning
          }`}
          role="status"
          data-testid="soc-monitoring-health-banner"
        >
          <span>
            <strong>{healthLabel(ws.monitoringHealth)}:</strong> {ws.healthSummary}
          </span>
        </div>
      )}

      {/* Action feedback banner */}
      {feedback && (
        <div
          role="alert"
          data-testid="soc-feedback-banner"
          className={`${styles.banner} ${
            feedback.type === 'success'
              ? styles.bannerSuccess
              : feedback.type === 'error'
              ? styles.bannerError
              : styles.bannerInfo
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" className={styles.btnSecondary} onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Five Principal SOC Views (Section 13) */}
      <nav className={styles.tabsBar} aria-label="Security Operations Center Views">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            data-testid={`soc-tab-${t.key}`}
            className={`${styles.tabBtn} ${activeTab === t.key ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab(t.key)}
          >
            {t.label}
            {t.badge && <span className={`${styles.pill} ${styles.pillMuted}`}>{t.badge}</span>}
          </button>
        ))}
      </nav>

      {/* ====================================================================
          TAB 1: OVERVIEW (Section 14)
      ==================================================================== */}
      {activeTab === 'overview' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} data-testid="soc-panel-overview">
          {/* 6 Reconciled KPI Cards */}
          <div className={styles.kpiGrid6} data-testid="soc-kpi-grid">
            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Events Today</p>
                <Server size={18} color="#00f0ff" />
              </div>
              <p className={styles.kpiValue}>
                {ws.stats.totalEvents === null ? 'Unavailable' : ws.stats.totalEvents.toLocaleString()}
              </p>
              <p className={styles.kpiSub}>
                {ws.stats.liveEventsCount !== null
                  ? `Live: ${ws.stats.liveEventsCount} · Sim: ${ws.stats.simulatedEventsCount ?? 0}`
                  : 'SecurityEvent source unavailable'}
              </p>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Blocked Threats</p>
                <Lock size={18} color="#34d399" />
              </div>
              <p className={styles.kpiValue} style={{ color: '#34d399' }}>
                {ws.stats.blockedThreats === null ? 'Unavailable' : ws.stats.blockedThreats.toLocaleString()}
              </p>
              <p className={styles.kpiSub}>Fail-closed enforcement active</p>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Critical Threats</p>
                <ShieldAlert size={18} color="#f87171" />
              </div>
              <p className={styles.kpiValue} style={{ color: ws.stats.criticalThreats ? '#f87171' : '#ffffff' }}>
                {ws.stats.criticalThreats === null ? 'Unavailable' : ws.stats.criticalThreats.toLocaleString()}
              </p>
              <p className={styles.kpiSub}>Verified today (UTC)</p>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Failed Logins</p>
                <Hand size={18} color="#fbbf24" />
              </div>
              <p className={styles.kpiValue} style={{ color: '#fbbf24' }}>
                {ws.stats.failedLogins === null ? 'Unavailable' : ws.stats.failedLogins.toLocaleString()}
              </p>
              <p className={styles.kpiSub}>Auth &amp; credential blocks today</p>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Active Incidents</p>
                <AlertTriangle size={18} color="#fb7185" />
              </div>
              <p
                className={styles.kpiValue}
                style={{ color: ws.stats.activeIncidents === null ? '#fbbf24' : '#ffffff', fontSize: ws.stats.activeIncidents === null ? '1.15rem' : '1.55rem' }}
                data-testid="soc-kpi-active-incidents"
              >
                {ws.stats.activeIncidents === null ? 'Unavailable' : ws.stats.activeIncidents.toLocaleString()}
              </p>
              <p className={styles.kpiSub}>
                {ws.stats.activeIncidents === null ? 'Awaiting DBA Step 5 custody' : 'Open / Investigating'}
              </p>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <p className={styles.kpiLabel}>Monitoring Source Health</p>
                <Activity size={18} color={ws.liveSourceCount === ws.totalSourceCount ? '#34d399' : '#fbbf24'} />
              </div>
              <p className={styles.kpiValue} style={{ color: ws.liveSourceCount === ws.totalSourceCount ? '#34d399' : '#fbbf24' }}>
                {ws.liveSourceCount}/{ws.totalSourceCount} Live
              </p>
              <p className={styles.kpiSub}>
                {ws.liveSourceCount === ws.totalSourceCount ? 'All 9 telemetry tables live' : `${ws.totalSourceCount - ws.liveSourceCount} pending DBA Step 5`}
              </p>
            </div>
          </div>

          {/* Live Threat Map (always visible!) + Threat Detail Panel */}
          <div className={styles.splitMain}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>
                    <MapIcon size={18} color="#00f0ff" /> Live Geographic Threat Map
                  </h2>
                  <p className={styles.cardSubtitle}>
                    Base map remains active at zero threats. Only verified geographic coordinates are plotted.
                  </p>
                </div>
                <span className={`${styles.pill} ${styles.pillCyan}`}>
                  {ws.mapData.length} Mapped · {ws.unmappedEventsCount} Unmapped
                </span>
              </div>
              <div className={styles.mapFrame}>
                <LiveThreatMap
                  data={ws.mapData}
                  unmappedCount={ws.unmappedEventsCount}
                  onMarkerClick={(id) => setSelectedEventId(id)}
                />
              </div>
            </div>

            {/* Forensic Threat Detail Panel */}
            <div className={styles.card} data-testid="soc-threat-detail-panel">
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>
                    <Shield size={18} color="#00f0ff" /> Threat Detail Panel
                  </h2>
                  <p className={styles.cardSubtitle}>Select any map marker or feed event to inspect.</p>
                </div>
              </div>
              {detailsLoading ? (
                <div className={styles.emptyBox}>Loading forensic event record…</div>
              ) : !selectedEvent ? (
                <div className={styles.emptyBox}>
                  No security event selected. Click any event in the Live Threat Feed or Threat Map to inspect forensic metadata and response actions.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <strong style={{ fontSize: '0.95rem', color: '#ffffff' }}>{selectedEvent.threatType}</strong>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <span className={severityPillClass(selectedEvent.severity)}>{selectedEvent.severity}</span>
                      {selectedEvent.simulated && <span className={`${styles.pill} ${styles.pillPurple}`}>SIMULATED</span>}
                      <span className={`${styles.pill} ${selectedEvent.status === 'BLOCKED' ? styles.pillGreen : styles.pillAmber}`}>
                        {selectedEvent.status}
                      </span>
                    </div>
                  </div>

                  <div className={styles.detailGrid}>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Timestamp</span>
                      <span className={styles.mono}>{formatUtc(selectedEvent.timestamp)}</span>
                    </div>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Target Module</span>
                      <span>{selectedEvent.module || 'System'}</span>
                    </div>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Source IP</span>
                      <span className={styles.mono}>{selectedEvent.sourceIp || 'Unavailable'}</span>
                    </div>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Location</span>
                      <span>{formatLocation(selectedEvent)}</span>
                    </div>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Actor / Role</span>
                      <span>{selectedEvent.userEmail || selectedEvent.userId || 'Unauthenticated'} ({selectedEvent.userRole || 'N/A'})</span>
                    </div>
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>System Response</span>
                      <span style={{ color: '#34d399' }}>{selectedEvent.systemResponse || selectedEvent.result || 'Logged'}</span>
                    </div>
                  </div>

                  {selectedEvent.message && (
                    <div className={styles.detailField}>
                      <span className={styles.detailLabel}>Forensic Summary</span>
                      <span className={styles.mono} style={{ fontSize: '0.76rem', color: '#cbd5e1' }}>
                        {selectedEvent.message}
                      </span>
                    </div>
                  )}

                  {selectedDetails?.incidentUnavailableReason && (
                    <div className={`${styles.banner} ${styles.bannerWarning}`} style={{ padding: '8px 10px', fontSize: '0.76rem' }}>
                      {selectedDetails.incidentUnavailableReason}
                    </div>
                  )}

                  {ws.actor.canOperate && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        onClick={() => void handleCreateIncident(selectedEvent.id)}
                      >
                        Create Incident Report
                      </button>
                      {selectedEvent.sourceIp && selectedEvent.sourceIp !== 'unknown' && (
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          onClick={() => void handleBlockIp(selectedEvent.sourceIp!, 'Blocked', `Blocked from event ${selectedEvent.id}`)}
                        >
                          Block IP
                        </button>
                      )}
                      {selectedEvent.userId && ws.actor.canRunMaintenance && selectedEvent.userId !== ws.actor.userId && (
                        <button
                          type="button"
                          className={styles.btnDanger}
                          onClick={() => void handleRevokeSessions(selectedEvent.userId!)}
                        >
                          Revoke Sessions
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Live Threat Feed + Active Countermeasures */}
          <div className={styles.splitTwo}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Live Threat Feed</h2>
                  <p className={styles.cardSubtitle}>Latest {ws.feed.length} persisted security telemetry events</p>
                </div>
                <button type="button" className={styles.btnSecondary} onClick={() => setActiveTab('threats')}>
                  View All →
                </button>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Time (UTC)</th>
                      <th>Severity</th>
                      <th>Threat</th>
                      <th>Location</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ws.feed.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: '#94a3b8' }}>
                          Verified 0 events matching the current filter in SecurityEvent.
                        </td>
                      </tr>
                    ) : (
                      ws.feed.slice(0, 8).map((ev) => (
                        <tr
                          key={ev.id}
                          onClick={() => setSelectedEventId(ev.id)}
                          className={`${styles.tableRowClickable} ${selectedEventId === ev.id ? styles.tableRowSelected : ''}`}
                        >
                          <td className={styles.mono} style={{ fontSize: '0.73rem', whiteSpace: 'nowrap' }}>
                            {ev.timestamp.slice(11, 19)}
                          </td>
                          <td>
                            <span className={severityPillClass(ev.severity)}>{ev.severity}</span>
                          </td>
                          <td>
                            <strong>{ev.threatType}</strong>
                            {ev.simulated && (
                              <span className={`${styles.pill} ${styles.pillPurple}`} style={{ marginLeft: '6px' }}>
                                SIM
                              </span>
                            )}
                          </td>
                          <td style={{ color: '#94a3b8' }}>{formatLocation(ev)}</td>
                          <td>
                            <span className={`${styles.pill} ${ev.status === 'BLOCKED' ? styles.pillGreen : styles.pillAmber}`}>
                              {ev.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Active Countermeasures &amp; Incidents</h2>
                  <p className={styles.cardSubtitle}>Automated responses and open security investigations</p>
                </div>
                <button type="button" className={styles.btnSecondary} onClick={() => setActiveTab('countermeasures')}>
                  Manage →
                </button>
              </div>
              {ws.sources.find((s) => s.key === 'CountermeasureLog')?.status !== 'LIVE' ? (
                <div className={styles.emptyBox}>
                  <strong style={{ color: '#fbbf24' }}>CountermeasureLog &amp; SecurityIncident Unavailable</strong>
                  <p style={{ margin: '8px 0 0' }}>
                    {ws.sources.find((s) => s.key === 'CountermeasureLog')?.message}
                  </p>
                </div>
              ) : ws.countermeasures.length === 0 ? (
                <div className={styles.emptyBox}>Verified 0 countermeasure logs recorded yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {ws.countermeasures.slice(0, 6).map((cm) => (
                    <div key={cm.id} className={styles.sourceItem}>
                      <div className={styles.sourceTop}>
                        <strong>{cm.countermeasureType}</strong>
                        <span className={`${styles.pill} ${styles.pillGreen}`}>{cm.result}</span>
                      </div>
                      <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{cm.description}</span>
                      <span className={styles.mono} style={{ fontSize: '0.7rem', color: '#64748b' }}>
                        {formatUtc(cm.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Per-Source Monitoring Health Matrix (Section 8) */}
          <div className={styles.card} data-testid="soc-source-health-matrix">
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Telemetry &amp; Database Source Health</h2>
                <p className={styles.cardSubtitle}>
                  Per-table verification — distinguishes verified zero records from DBA-restricted or unavailable sources.
                </p>
              </div>
              <span className={healthPillClass(ws.monitoringHealth)}>
                {ws.liveSourceCount}/{ws.totalSourceCount} Sources Live
              </span>
            </div>
            <div className={styles.sourceGrid}>
              {ws.sources.map((src) => (
                <div key={src.key} className={styles.sourceItem} data-testid={`soc-source-${src.key}`}>
                  <div className={styles.sourceTop}>
                    <strong style={{ fontSize: '0.82rem' }}>{src.label}</strong>
                    <span
                      className={`${styles.pill} ${
                        src.status === 'LIVE'
                          ? styles.pillGreen
                          : src.status === 'DBA_CUSTODY_PENDING'
                          ? styles.pillAmber
                          : styles.pillRed
                      }`}
                    >
                      {src.status === 'LIVE'
                        ? `LIVE (${src.recordCount ?? 0})`
                        : src.status === 'DBA_CUSTODY_PENDING'
                        ? 'DBA STEP 5'
                        : 'ERROR'}
                    </span>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: '#7c8aa5' }}>
                    {src.message || `Verified live access (${src.recordCount ?? 0} row(s))`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ====================================================================
          TAB 2: THREATS & INCIDENTS (Sections 7 & 11)
      ==================================================================== */}
      {activeTab === 'threats' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} data-testid="soc-panel-threats">
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Security Event Telemetry Register</h2>
                <p className={styles.cardSubtitle}>Filter live vs. simulated threats; click any row to inspect.</p>
              </div>
            </div>
            <div className={styles.filterRow}>
              <input
                type="text"
                className={styles.input}
                placeholder="Search threat type, IP, module, actor, or message…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <select className={styles.select} value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
                <option value="ALL">All Severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
                <option value="INFO">Info</option>
              </select>
              <select
                className={styles.select}
                value={sourceTypeFilter}
                onChange={(e) => setSourceTypeFilter(e.target.value as 'ALL' | 'LIVE' | 'SIMULATED')}
              >
                <option value="ALL">All (Live + Simulated)</option>
                <option value="LIVE">Live Security Events Only</option>
                <option value="SIMULATED">Simulated Tests Only</option>
              </select>
            </div>

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Timestamp (UTC)</th>
                    <th>Severity</th>
                    <th>Threat Type</th>
                    <th>Module / Endpoint</th>
                    <th>Source IP</th>
                    <th>Location</th>
                    <th>Response</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFeed.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '24px', color: '#94a3b8' }}>
                        No security events match your filter.
                      </td>
                    </tr>
                  ) : (
                    filteredFeed.map((ev) => (
                      <tr
                        key={ev.id}
                        onClick={() => {
                          setSelectedEventId(ev.id);
                          setActiveTab('overview');
                        }}
                        className={styles.tableRowClickable}
                      >
                        <td className={styles.mono} style={{ fontSize: '0.73rem', whiteSpace: 'nowrap' }}>
                          {formatUtc(ev.timestamp)}
                        </td>
                        <td>
                          <span className={severityPillClass(ev.severity)}>{ev.severity}</span>
                        </td>
                        <td>
                          <strong>{ev.threatType}</strong>
                          {ev.simulated && (
                            <span className={`${styles.pill} ${styles.pillPurple}`} style={{ marginLeft: '6px' }}>
                              SIMULATED
                            </span>
                          )}
                        </td>
                        <td>
                          <div>{ev.module || 'System'}</div>
                          <div className={styles.mono} style={{ fontSize: '0.7rem', color: '#64748b' }}>
                            {ev.endpoint || '—'}
                          </div>
                        </td>
                        <td className={styles.mono} style={{ fontSize: '0.76rem' }}>
                          {ev.sourceIp || 'Unavailable'}
                        </td>
                        <td>{formatLocation(ev)}</td>
                        <td style={{ color: '#94a3b8' }}>{ev.systemResponse || '—'}</td>
                        <td>
                          <span className={`${styles.pill} ${ev.status === 'BLOCKED' ? styles.pillGreen : styles.pillAmber}`}>
                            {ev.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Incident Tracking & Resolution Workflow */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Security Incident Management</h2>
                <p className={styles.cardSubtitle}>
                  Event → Detection → Classification → Authorized Response → Investigation → Resolution → Audit Record
                </p>
              </div>
            </div>

            {ws.sources.find((s) => s.key === 'SecurityIncident')?.status !== 'LIVE' ? (
              <div className={styles.emptyBox}>
                <strong style={{ color: '#fbbf24' }}>SecurityIncident Table Awaiting DBA Step 5 Custody</strong>
                <p style={{ margin: '8px 0 0' }}>
                  {ws.sources.find((s) => s.key === 'SecurityIncident')?.message}
                </p>
              </div>
            ) : ws.incidents.length === 0 ? (
              <div className={styles.emptyBox}>Verified 0 security incidents recorded.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {ws.incidents.map((inc) => (
                  <div key={inc.id} className={styles.scenarioCard}>
                    <div className={styles.sourceTop}>
                      <div>
                        <strong>{inc.title}</strong>
                        {inc.linkedSimulationRunId && (
                          <span className={`${styles.pill} ${styles.pillPurple}`} style={{ marginLeft: '8px' }}>
                            SIMULATION RUN
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <span className={severityPillClass(inc.severity)}>{inc.severity}</span>
                        <span className={`${styles.pill} ${styles.pillCyan}`}>{inc.status}</span>
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#cbd5e1' }}>{inc.description}</p>
                    <div className={styles.metaRow}>
                      <span>Module: {inc.affectedModule || 'N/A'}</span>
                      <span>IP: {inc.sourceIp || 'N/A'}</span>
                      <span>Opened: {formatUtc(inc.openedAt)}</span>
                      {inc.closedAt && <span>Closed: {formatUtc(inc.closedAt)}</span>}
                    </div>
                    {ws.actor.canOperate && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                        <input
                          type="text"
                          className={styles.input}
                          style={{ flex: 1, minWidth: '220px' }}
                          placeholder="Investigation / resolution audit notes…"
                          value={incidentNotes[inc.id] ?? inc.resolutionNotes ?? ''}
                          onChange={(e) => setIncidentNotes((p) => ({ ...p, [inc.id]: e.target.value }))}
                        />
                        <button type="button" className={styles.btnSecondary} onClick={() => void handleIncidentStatus(inc.id, 'INVESTIGATING')}>
                          Investigate
                        </button>
                        <button type="button" className={styles.btnSecondary} onClick={() => void handleIncidentStatus(inc.id, 'MITIGATED')}>
                          Mark Mitigated
                        </button>
                        <button type="button" className={styles.btnPrimary} onClick={() => void handleIncidentStatus(inc.id, 'RESOLVED')}>
                          Resolve
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ====================================================================
          TAB 3: SIMULATIONS (Section 10)
      ==================================================================== */}
      {activeTab === 'simulations' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} data-testid="soc-panel-simulations">
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>
                  <Play size={18} color="#00f0ff" /> Controlled Level 4 Security Simulation Suite
                </h2>
                <p className={styles.cardSubtitle}>
                  Safe synthetic EVENT_ONLY scenarios — clearly labeled SIMULATED; never blocks genuine users or modifies Production rules.
                </p>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => window.open('/api/admin/security/export-simulation-report', '_blank')}
                  disabled={!ws.simulationStats.available}
                  data-testid="soc-export-sim-csv"
                >
                  <Download size={14} /> Export CSV Report
                </button>
                <button type="button" className={styles.btnSecondary} onClick={() => window.print()}>
                  <FileText size={14} /> Print / PDF
                </button>
              </div>
            </div>

            {!ws.simulationStats.available ? (
              <div className={`${styles.banner} ${styles.bannerWarning}`} data-testid="soc-sim-dba-notice">
                <span>
                  <strong>Simulation Persistence Awaiting DBA Step 5:</strong>{' '}
                  {ws.simulationStats.statusMessage} Below is the verified 8-scenario Level 4 catalog ready to execute immediately upon Step 5 DBA custody activation.
                </span>
              </div>
            ) : (
              <div className={styles.metaRow}>
                <span>
                  Runs Today: <strong style={{ color: '#fff' }}>{ws.simulationStats.runsToday}</strong>
                </span>
                <span style={{ color: '#34d399' }}>
                  Passed: <strong>{ws.simulationStats.passedRuns}</strong>
                </span>
                <span style={{ color: '#f87171' }}>
                  Failed: <strong>{ws.simulationStats.failedRuns}</strong>
                </span>
                <span style={{ color: '#00f0ff' }}>
                  SOC Readiness Score:{' '}
                  <strong>
                    {ws.simulationStats.readinessScore !== null
                      ? `${ws.simulationStats.readinessScore.toFixed(1)}%`
                      : 'N/A (0 completed runs)'}
                  </strong>
                </span>
              </div>
            )}

            <div className={styles.scenarioGrid}>
              {ws.scenarios.map((sc) => {
                const res = scenarioResults[sc.id];
                return (
                  <div key={sc.id} className={styles.scenarioCard} data-testid={`soc-scenario-${sc.id}`}>
                    <div className={styles.sourceTop}>
                      <strong style={{ fontSize: '0.9rem' }}>{sc.name}</strong>
                      <span className={severityPillClass(sc.severity)}>{sc.severity}</span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      <span className={`${styles.pill} ${styles.pillMuted}`}>{sc.category}</span>
                      <span className={`${styles.pill} ${styles.pillCyan}`}>{sc.targetModule}</span>
                      {sc.mitreTechnique && <span className={`${styles.pill} ${styles.pillPurple}`}>{sc.mitreTechnique.split(' - ')[0]}</span>}
                    </div>
                    {sc.description && <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8' }}>{sc.description}</p>}
                    <div style={{ fontSize: '0.74rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <span>
                        <strong>Expected Detection:</strong> {sc.expectedDetection || '—'}
                      </span>
                      <span>
                        <strong>Expected Response:</strong> {sc.expectedCountermeasure || '—'}
                      </span>
                    </div>
                    {res && (
                      <div style={{ fontSize: '0.76rem', color: res.ok ? '#34d399' : '#fbbf24', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {res.ok ? <CheckCircle size={14} /> : <XCircle size={14} />}
                        <span>{res.msg}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={!ws.actor.canOperate || runningScenarioId === sc.id}
                      onClick={() => void handleRunSimulation(sc.id)}
                      data-testid={`soc-run-scenario-${sc.id}`}
                    >
                      <Play size={13} />
                      {runningScenarioId === sc.id ? 'Executing Synthetic Scenario…' : 'Run Event-Only Simulation'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Simulation Run History */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>
                  <BarChart2 size={18} color="#00f0ff" /> Simulation Run History
                </h2>
                <p className={styles.cardSubtitle}>Recorded synthetic test runs and SOC readiness scores</p>
              </div>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Run ID</th>
                    <th>Scenario</th>
                    <th>Mode</th>
                    <th>Started (UTC)</th>
                    <th>Detection</th>
                    <th>Response</th>
                    <th>Final Score</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {ws.simulationRuns.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '20px', color: '#94a3b8' }}>
                        {ws.simulationStats.available
                          ? 'No simulation runs recorded yet.'
                          : 'Simulation run history awaits Step 5 DBA migration (20261214050000).'}
                      </td>
                    </tr>
                  ) : (
                    ws.simulationRuns.map((run) => (
                      <tr key={run.id}>
                        <td className={styles.mono} style={{ fontSize: '0.74rem' }}>{run.id}</td>
                        <td><strong>{run.scenarioName}</strong></td>
                        <td>{run.runMode}</td>
                        <td className={styles.mono} style={{ fontSize: '0.73rem' }}>{formatUtc(run.startedAt)}</td>
                        <td>{run.detectionScore ?? '—'}</td>
                        <td>{run.responseScore ?? '—'}</td>
                        <td><strong>{run.finalScore ?? '—'}</strong></td>
                        <td>
                          <span className={`${styles.pill} ${run.overallResult === 'Passed' ? styles.pillGreen : styles.pillRed}`}>
                            {run.overallResult || run.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ====================================================================
          TAB 4: COUNTERMEASURES, RULES & THREAT IPs (Section 11)
      ==================================================================== */}
      {activeTab === 'countermeasures' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} data-testid="soc-panel-countermeasures">
          <div className={styles.splitTwo}>
            {/* Security Rules */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>
                    <Sliders size={18} color="#00f0ff" /> Security Detection Rules
                  </h2>
                  <p className={styles.cardSubtitle}>Human-overseen rules governing automated alerting and responses</p>
                </div>
              </div>
              {ws.sources.find((s) => s.key === 'SecurityRule')?.status !== 'LIVE' ? (
                <div className={styles.emptyBox}>
                  {ws.sources.find((s) => s.key === 'SecurityRule')?.message}
                </div>
              ) : ws.rules.length === 0 ? (
                <div className={styles.emptyBox}>Verified 0 custom security rules configured.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {ws.rules.map((r) => (
                    <div key={r.id} className={styles.sourceItem}>
                      <div className={styles.sourceTop}>
                        <strong>{r.name}</strong>
                        <button
                          type="button"
                          className={r.enabled ? styles.btnPrimary : styles.btnSecondary}
                          disabled={!ws.actor.canRunMaintenance}
                          onClick={() => void handleToggleRule(r.id, !r.enabled)}
                        >
                          {r.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </div>
                      <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{r.description}</span>
                      <span className={styles.mono} style={{ fontSize: '0.72rem', color: '#7c8aa5' }}>
                        Condition: {r.condition} · Response: {r.countermeasure}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Threat IP Watchlist */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>
                    <Lock size={18} color="#00f0ff" /> Threat IP Watchlist &amp; Containment
                  </h2>
                  <p className={styles.cardSubtitle}>Explicit operator approval required for IP containment actions</p>
                </div>
              </div>

              {ws.actor.canOperate && (
                <div className={styles.filterRow}>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder="Public IP (e.g. 203.0.113.55)"
                    value={newThreatIp}
                    onChange={(e) => setNewThreatIp(e.target.value)}
                  />
                  <select
                    className={styles.select}
                    value={newThreatIpStatus}
                    onChange={(e) => setNewThreatIpStatus(e.target.value as 'Watching' | 'Blocked' | 'Cleared')}
                  >
                    <option value="Blocked">Blocked</option>
                    <option value="Watching">Watching</option>
                    <option value="Cleared">Cleared</option>
                  </select>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={!newThreatIp.trim()}
                    onClick={() => void handleBlockIp(newThreatIp.trim(), newThreatIpStatus, newThreatIpNotes)}
                  >
                    Apply Action
                  </button>
                </div>
              )}

              {ws.sources.find((s) => s.key === 'ThreatIp')?.status !== 'LIVE' ? (
                <div className={styles.emptyBox}>
                  {ws.sources.find((s) => s.key === 'ThreatIp')?.message}
                </div>
              ) : ws.threatIps.length === 0 ? (
                <div className={styles.emptyBox}>Verified 0 external threat IPs currently tracked.</div>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>IP Address</th>
                        <th>Attempts</th>
                        <th>Severity</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ws.threatIps.map((t) => (
                        <tr key={t.id}>
                          <td className={styles.mono}>{t.ipAddress}</td>
                          <td>{t.attemptCount}</td>
                          <td><span className={severityPillClass(t.severity)}>{t.severity}</span></td>
                          <td><span className={`${styles.pill} ${styles.pillAmber}`}>{t.status}</span></td>
                          <td>
                            <button
                              type="button"
                              className={styles.btnSecondary}
                              onClick={() => void handleBlockIp(t.ipAddress, t.status === 'Blocked' ? 'Cleared' : 'Blocked')}
                            >
                              {t.status === 'Blocked' ? 'Clear' : 'Block'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Countermeasure Log Table */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Immutable Countermeasure Audit Log</h2>
                <p className={styles.cardSubtitle}>Append-only log of automated and operator-authorized responses</p>
              </div>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Timestamp (UTC)</th>
                    <th>Countermeasure</th>
                    <th>Description</th>
                    <th>Result</th>
                    <th>Response Time</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {ws.countermeasures.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '20px', color: '#94a3b8' }}>
                        {ws.sources.find((s) => s.key === 'CountermeasureLog')?.status === 'LIVE'
                          ? 'Verified 0 countermeasure logs recorded.'
                          : ws.sources.find((s) => s.key === 'CountermeasureLog')?.message}
                      </td>
                    </tr>
                  ) : (
                    ws.countermeasures.map((cm) => (
                      <tr key={cm.id}>
                        <td className={styles.mono} style={{ fontSize: '0.73rem' }}>{formatUtc(cm.timestamp)}</td>
                        <td><strong>{cm.countermeasureType}</strong></td>
                        <td>{cm.description}</td>
                        <td><span className={`${styles.pill} ${styles.pillGreen}`}>{cm.result}</span></td>
                        <td>{cm.responseTimeMs !== null ? `${cm.responseTimeMs} ms` : '—'}</td>
                        <td>{cm.performedBySystem ? 'Automated' : cm.performedByUserId || 'Admin'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ====================================================================
          TAB 5: MAINTENANCE & ARCHIVE-SAFE CLEANUP (Section 12)
      ==================================================================== */}
      {activeTab === 'maintenance' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '20px' }} data-testid="soc-panel-maintenance">
          <div className={`${styles.banner} ${styles.bannerInfo}`}>
            <span>
              <strong>Legal Hold &amp; Genuine Record Protection:</strong> Simulation cleanup executes exclusively via the
              PostgreSQL <span className={styles.mono}>SECURITY DEFINER</span> RPC{' '}
              <span className={styles.mono}>phase9_soc_archive_and_cleanup_synthetic()</span>. Direct database{' '}
              <span className={styles.mono}>DELETE</span> is permanently revoked. Genuine security events, live incidents,
              authentication logs, and audit trails are <strong>never deleted</strong>.
            </span>
          </div>

          <div className={styles.splitTwo}>
            {/* Synthetic Record Preview */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>
                    <Archive size={18} color="#00f0ff" /> Synthetic Simulation Preview
                  </h2>
                  <p className={styles.cardSubtitle}>Records eligible for archive-and-cleanup (simulated = true only)</p>
                </div>
              </div>
              <div className={styles.detailGrid}>
                <div className={styles.detailField}>
                  <span className={styles.detailLabel}>Synthetic Events Eligible</span>
                  <strong style={{ fontSize: '1.25rem', color: '#c084fc' }}>
                    {ws.simulationStats.syntheticEventsPendingCleanup ?? 'Unavailable'}
                  </strong>
                </div>
                <div className={styles.detailField}>
                  <span className={styles.detailLabel}>Synthetic Incidents Eligible</span>
                  <strong style={{ fontSize: '1.25rem', color: '#c084fc' }}>
                    {ws.simulationStats.syntheticIncidentsPendingCleanup ?? 'Unavailable'}
                  </strong>
                </div>
                <div className={styles.detailField}>
                  <span className={styles.detailLabel}>Genuine Live Events (Protected)</span>
                  <strong style={{ fontSize: '1.25rem', color: '#34d399' }}>
                    {ws.stats.liveEventsCount ?? 'Unavailable'}
                  </strong>
                </div>
                <div className={styles.detailField}>
                  <span className={styles.detailLabel}>Immutable Archives Preserved</span>
                  <strong style={{ fontSize: '1.25rem', color: '#00f0ff' }}>
                    {ws.sources.find((s) => s.key === 'SecuritySimulationArchive')?.status === 'LIVE'
                      ? ws.archives.length
                      : 'Unavailable'}
                  </strong>
                </div>
              </div>
            </div>

            {/* Controlled Cleanup Controls */}
            <div className={styles.card} style={{ borderColor: 'rgba(239, 68, 68, 0.35)' }}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle} style={{ color: '#f87171' }}>
                    <AlertOctagon size={18} color="#f87171" /> Controlled Synthetic Cleanup
                  </h2>
                  <p className={styles.cardSubtitle}>Archive-before-cleanup safeguard is mandatory and audit-logged</p>
                </div>
              </div>

              <label className={styles.toggleLabel} style={{ borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                <input type="checkbox" checked readOnly style={{ accentColor: '#10b981' }} />
                Mandatory Archive-Before-Cleanup Safeguard (Enforced in PostgreSQL RPC)
              </label>

              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Optional: Specific Simulation Run ID…"
                  value={cleanupRunId}
                  onChange={(e) => setCleanupRunId(e.target.value)}
                />
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={!ws.actor.canRunMaintenance || !cleanupRunId.trim()}
                  onClick={() => {
                    setCleanupScope('RUN');
                    setTypedConfirmation('');
                    setShowCleanupModal(true);
                  }}
                >
                  Clear Run
                </button>
              </div>

              <button
                type="button"
                className={styles.btnDanger}
                disabled={!ws.actor.canRunMaintenance}
                data-testid="soc-initiate-clear-all-btn"
                onClick={() => {
                  setCleanupScope('ALL');
                  setTypedConfirmation('');
                  setShowCleanupModal(true);
                }}
              >
                <Trash2 size={15} /> Archive &amp; Clear All Synthetic Simulation Data
              </button>
            </div>
          </div>

          {/* Immutable Simulation Archive Register */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Simulation Archive Register</h2>
                <p className={styles.cardSubtitle}>Permanent immutable archive receipts created before synthetic cleanup</p>
              </div>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Archive Ref</th>
                    <th>Scenario / Scope</th>
                    <th>Cleared By</th>
                    <th>Cleared At (UTC)</th>
                    <th>Events</th>
                    <th>Incidents</th>
                    <th>Countermeasures</th>
                  </tr>
                </thead>
                <tbody>
                  {ws.archives.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: '#94a3b8' }}>
                        {ws.sources.find((s) => s.key === 'SecuritySimulationArchive')?.status === 'LIVE'
                          ? 'Verified 0 simulation archives recorded yet.'
                          : ws.sources.find((s) => s.key === 'SecuritySimulationArchive')?.message}
                      </td>
                    </tr>
                  ) : (
                    ws.archives.map((arc) => (
                      <tr key={arc.id}>
                        <td className={styles.mono}><strong>{arc.archiveNumber}</strong></td>
                        <td>{arc.scenarioName || 'ALL_SIMULATIONS'}</td>
                        <td className={styles.mono} style={{ fontSize: '0.74rem' }}>{arc.clearedBy || '—'}</td>
                        <td className={styles.mono} style={{ fontSize: '0.73rem' }}>{formatUtc(arc.clearedAt)}</td>
                        <td>{arc.totalEventsArchived}</td>
                        <td>{arc.totalIncidentsArchived}</td>
                        <td>{arc.totalCountermeasuresArchived}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Explicit Confirmation Modal (Section 12) */}
      {showCleanupModal && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true" data-testid="soc-cleanup-confirm-modal">
          <div className={styles.modalCard}>
            <h2 style={{ margin: 0, color: '#f87171', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.15rem' }}>
              <AlertOctagon size={20} /> Confirm Synthetic Simulation Cleanup
            </h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#cbd5e1', lineHeight: 1.5 }}>
              This will archive and clear <strong>synthetic simulation records only</strong> (
              {cleanupScope === 'RUN' ? `Run ID: ${cleanupRunId}` : 'All simulated runs'}). Genuine security events,
              incidents, authentication logs, and audit trails are protected by PostgreSQL and will not be touched.
            </p>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '6px' }}>
                Type <strong style={{ color: '#fff' }}>CLEAR SIMULATION</strong> to authorize:
              </label>
              <input
                type="text"
                className={styles.input}
                value={typedConfirmation}
                onChange={(e) => setTypedConfirmation(e.target.value)}
                placeholder="CLEAR SIMULATION"
                data-testid="soc-cleanup-confirm-input"
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={cleanupBusy}
                onClick={() => setShowCleanupModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                disabled={typedConfirmation !== 'CLEAR SIMULATION' || cleanupBusy}
                onClick={() => void handleConfirmCleanup()}
                data-testid="soc-cleanup-confirm-submit"
              >
                {cleanupBusy ? 'Archiving & Clearing…' : 'Confirm Archive & Clear'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
