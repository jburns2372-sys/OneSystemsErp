'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

export interface SchedulingDashboardProjectItem {
  id: string;
  name: string;
  status: string;
  managerName: string | null;
  startDate: string | null;
  originalContractDuration: number | null;
  targetCompletionDate: string | null;
  hasSchedule: boolean;
  scheduleCount: number;
  activeScheduleStatus: string;
  baselineCode: string | null;
  forecastFinishDate: string | null;
}

function formatScheduleBadge(status: string): { label: string; color: string; bg: string } {
  switch (status) {
    case 'ACTIVE_BASELINE':
      return { label: 'ACTIVE BASELINE', color: '#34d399', bg: 'rgba(16, 185, 129, 0.16)' };
    case 'READY_FOR_REVIEW':
      return { label: 'READY FOR PM REVIEW', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' };
    case 'UNDER_TECHNICAL_REVIEW':
      return { label: 'PM TECHNICAL REVIEW', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' };
    case 'TECHNICALLY_APPROVED':
      return { label: 'FINANCE / DIRECTOR APPROVAL', color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.16)' };
    case 'PENDING_BASELINE_APPROVAL':
      return { label: 'DIRECTOR ACTIVATION PENDING', color: '#c084fc', bg: 'rgba(192, 132, 252, 0.16)' };
    case 'TECHNICAL_REVISIONS_REQUIRED':
      return { label: 'REVISIONS REQUIRED', color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.16)' };
    case 'AI_GENERATED_DRAFT':
    case 'DRAFT':
      return { label: 'DRAFT SCHEDULE', color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.16)' };
    default:
      return { label: 'NO SCHEDULE YET', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.14)' };
  }
}

export default function SchedulingDashboardClient({
  projects,
  activeProjectId = null,
  discoveryStatus = 'OK',
  discoveryMessage,
  canCreateSchedule = false,
}: {
  projects: SchedulingDashboardProjectItem[];
  activeProjectId?: string | null;
  discoveryStatus?: string;
  discoveryMessage?: string;
  canCreateSchedule?: boolean;
}) {
  const router = useRouter();
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState('');

  // Properly inspect array-derived hasSchedule flag (never !p.projectSchedule on an array!)
  const projectsWithoutSchedule = useMemo(() => projects.filter((p) => !p.hasSchedule), [projects]);
  const activeProject = useMemo(
    () => (activeProjectId ? projects.find((p) => p.id === activeProjectId) ?? null : null),
    [projects, activeProjectId]
  );

  const handleCreateSchedule = () => {
    if (selectedProjectId) {
      router.push(`/projects/${selectedProjectId}/scheduling`);
    }
  };

  return (
    <div style={{ padding: '20px', maxWidth: '1320px', margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <div>
          <h1 style={{ color: '#22d3ee', margin: 0, fontSize: '1.5rem' }}>Project Scheduling Master Dashboard</h1>
          <p style={{ color: '#94a3b8', margin: '4px 0 0', fontSize: '0.9rem' }}>
            Generate industry-standard Initial Master Schedules, lock Baselines, and monitor system-derived Live Schedules.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {activeProject && (
            <Link
              href={`/projects/${activeProject.id}/scheduling`}
              style={{
                padding: '10px 16px',
                borderRadius: '8px',
                background: 'rgba(34, 211, 238, 0.14)',
                border: '1px solid rgba(34, 211, 238, 0.45)',
                color: '#22d3ee',
                fontWeight: 700,
                fontSize: '0.88rem',
                textDecoration: 'none',
              }}
            >
              Open Active Project: {activeProject.name} &rarr;
            </Link>
          )}
          {canCreateSchedule && (
            <button
              type="button"
              onClick={() => {
                if (activeProject) {
                  router.push(`/projects/${activeProject.id}/scheduling`);
                  return;
                }
                if (!selectedProjectId && projectsWithoutSchedule[0]) {
                  setSelectedProjectId(projectsWithoutSchedule[0].id);
                }
                setShowAddModal(true);
              }}
              className="btn-primary"
              style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              + Add Project Schedule
            </button>
          )}
        </div>
      </div>

      {discoveryStatus !== 'OK' && projects.length === 0 && (
        <div
          role="alert"
          style={{
            marginBottom: '18px',
            padding: '14px 16px',
            borderRadius: '10px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fde68a',
            fontSize: '0.88rem',
          }}
        >
          <strong>Project directory discovery incomplete ({discoveryStatus}).</strong>{' '}
          {discoveryMessage || 'Select an Active Project in the top bar or open Scheduling from your project workspace.'}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: '16px' }}>
        {projects.map((project) => {
          const badge = formatScheduleBadge(project.activeScheduleStatus);
          const isActive = activeProjectId === project.id;
          return (
            <Link key={project.id} href={`/projects/${project.id}/scheduling`} style={{ textDecoration: 'none' }}>
              <div
                className="glass-panel hover-effect"
                style={{
                  padding: '20px',
                  borderRadius: '10px',
                  border: isActive ? '1px solid rgba(34, 211, 238, 0.65)' : '1px solid var(--glass-border)',
                  background: isActive ? 'rgba(34, 211, 238, 0.06)' : undefined,
                  display: 'grid',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <h3 style={{ margin: 0, color: '#f8fafc', fontSize: '1.02rem' }}>{project.name}</h3>
                  <span
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: '999px',
                      color: badge.color,
                      background: badge.bg,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {badge.label}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 10px', fontSize: '0.8rem', color: '#94a3b8' }}>
                  <div>
                    Project Status: <strong style={{ color: '#e2e8f0' }}>{project.status}</strong>
                  </div>
                  <div>
                    Manager: <strong style={{ color: '#e2e8f0' }}>{project.managerName || 'Unassigned'}</strong>
                  </div>
                  <div>
                    Start: <strong style={{ color: '#e2e8f0' }}>{project.startDate || 'Pending'}</strong>
                  </div>
                  <div>
                    Target: <strong style={{ color: '#e2e8f0' }}>{project.targetCompletionDate || 'Pending'}</strong>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingTop: '8px',
                    borderTop: '1px solid rgba(148,163,184,0.14)',
                    fontSize: '0.8rem',
                    color: '#22d3ee',
                    fontWeight: 600,
                  }}
                >
                  <span>{project.baselineCode ? `Baseline ${project.baselineCode}` : 'Planning / Draft Ready'}</span>
                  <span>Open Workspace &rarr;</span>
                </div>
              </div>
            </Link>
          );
        })}

        {projects.length === 0 && discoveryStatus === 'OK' && (
          <div style={{ color: '#94a3b8', padding: '24px' }}>
            No active or planning projects found. Create a project first to generate its Master Schedule.
          </div>
        )}
      </div>

      {/* Add Project Schedule Modal */}
      {showAddModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-schedule-heading"
            style={{
              padding: '24px',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '500px',
              background: '#1e293b',
              border: '1px solid #334155',
              color: '#f8fafc',
            }}
          >
            <h2 id="add-schedule-heading" style={{ marginTop: 0, color: '#22d3ee', fontSize: '1.2rem' }}>
              Select Project for Initial Master Schedule
            </h2>
            <p style={{ color: '#94a3b8', marginBottom: '16px', fontSize: '0.88rem' }}>
              Choose an active or planning project that does not have a valid schedule yet.
            </p>

            <div style={{ marginBottom: '20px' }}>
              <label htmlFor="schedule-project-select" style={{ display: 'block', marginBottom: '8px', fontSize: '0.85rem', color: '#cbd5e1' }}>
                Target Project
              </label>
              <select
                id="schedule-project-select"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  backgroundColor: '#0f172a',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                  borderRadius: '8px',
                }}
              >
                <option value="">-- Select a Project --</option>
                {projectsWithoutSchedule.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.status})
                  </option>
                ))}
              </select>
              {projectsWithoutSchedule.length === 0 && (
                <p style={{ color: '#fbbf24', fontSize: '0.82rem', marginTop: '8px' }}>
                  {discoveryStatus !== 'OK'
                    ? 'Project directory discovery is currently partial. Open your project directly from the Projects page or Active Project selector.'
                    : projects.length === 0
                      ? 'No eligible projects found yet. Create a project first.'
                      : 'All currently listed projects already have an active or draft schedule.'}
                </p>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowAddModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!selectedProjectId}
                onClick={handleCreateSchedule}
              >
                Open Scheduling Workspace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
