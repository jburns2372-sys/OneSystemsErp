'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Edit2, X, AlertCircle } from 'lucide-react';
import { updateProjectDates } from '@/app/actions/project';
import {
  calculateCompletionDate,
  calculateDurationFromDates,
  formatDateOnlyUtc,
  formatHumanDateUtc,
  reconcileProjectTimelineInput,
} from '@/lib/projects/timeline';

interface ProjectTimelineEditorProps {
  projectId: string;
  initialStartDate: string | null;
  initialDuration: number | null;
  initialCompletionDate?: string | null;
  hasApprovedBaseline?: boolean;
  triggerLabel?: string;
}

export default function ProjectTimelineEditor({
  projectId,
  initialStartDate,
  initialDuration,
  initialCompletionDate = null,
  hasApprovedBaseline = false,
  triggerLabel = 'Edit Timeline',
}: ProjectTimelineEditorProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [startDate, setStartDate] = useState(formatDateOnlyUtc(initialStartDate));
  const [duration, setDuration] = useState<string>(initialDuration ? String(initialDuration) : '');
  const [targetCompletion, setTargetCompletion] = useState(
    formatDateOnlyUtc(initialCompletionDate) ||
      (initialStartDate && initialDuration
        ? (() => {
            const c = calculateCompletionDate(formatDateOnlyUtc(initialStartDate), initialDuration);
            return 'error' in c ? '' : c.completionDateStr;
          })()
        : '')
  );
  const [lastEdited, setLastEdited] = useState<'duration' | 'completion' | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const timelineCheck = useMemo(
    () =>
      reconcileProjectTimelineInput({
        startDateStr: startDate || null,
        durationDays: duration || null,
        targetCompletionDateStr: targetCompletion || null,
        lastEdited,
      }),
    [startDate, duration, targetCompletion, lastEdited]
  );

  function handleStartChange(val: string) {
    setStartDate(val);
    setError('');
    if (!val) return;
    if (duration.trim()) {
      const calc = calculateCompletionDate(val, Number(duration));
      if (!('error' in calc)) {
        setTargetCompletion(calc.completionDateStr);
        setLastEdited('duration');
      }
    } else if (targetCompletion.trim()) {
      const calc = calculateDurationFromDates(val, targetCompletion);
      if (!('error' in calc)) {
        setDuration(String(calc.durationDays));
        setLastEdited('completion');
      }
    }
  }

  function handleDurationChange(val: string) {
    setDuration(val);
    setLastEdited('duration');
    setError('');
    if (startDate && val.trim()) {
      const calc = calculateCompletionDate(startDate, Number(val));
      if (!('error' in calc)) {
        setTargetCompletion(calc.completionDateStr);
      }
    }
  }

  function handleCompletionChange(val: string) {
    setTargetCompletion(val);
    setLastEdited('completion');
    setError('');
    if (startDate && val.trim()) {
      const calc = calculateDurationFromDates(startDate, val);
      if (!('error' in calc)) {
        setDuration(String(calc.durationDays));
      }
    }
  }

  const handleSave = async () => {
    if (!startDate) {
      setError('Start date is required.');
      return;
    }
    if ('error' in timelineCheck) {
      setError(timelineCheck.error);
      return;
    }
    if (!timelineCheck.durationDays || !timelineCheck.targetCompletionDateStr) {
      setError('Enter a valid contractual duration (calendar days) or Target Completion Date.');
      return;
    }

    setIsLoading(true);
    setError('');

    try {
      const res = await updateProjectDates(projectId, timelineCheck.startDateStr, timelineCheck.durationDays, {
        targetCompletionDateStr: timelineCheck.targetCompletionDateStr,
        mode: hasApprovedBaseline ? 'REVISION' : 'INITIAL',
      });

      if (!res.success) {
        throw new Error(res.error || 'Failed to update dates');
      }

      setStatusMessage(
        res.isRevision
          ? 'Revised completion date saved while preserving original approved baseline.'
          : 'Project timeline saved.'
      );
      setIsOpen(false);
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'An unexpected error occurred.');
    } finally {
      setIsLoading(false);
      setStatusMessage('');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        style={{
          background: 'rgba(34, 211, 238, 0.12)',
          border: '1px solid rgba(34, 211, 238, 0.35)',
          color: '#22d3ee',
          padding: '6px 12px',
          borderRadius: '6px',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          cursor: 'pointer',
          fontSize: '0.82rem',
          fontWeight: 700,
          marginLeft: 'auto',
          whiteSpace: 'nowrap',
        }}
      >
        <Edit2 size={14} /> {triggerLabel}
      </button>

      {isOpen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-timeline-heading"
            style={{
              background: '#1e293b',
              border: '1px solid #334155',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '520px',
              boxShadow: '0 16px 48px rgba(0,0,0,0.55)',
              overflow: 'hidden',
              color: '#f8fafc',
            }}
          >
            <div
              style={{
                padding: '18px 20px',
                borderBottom: '1px solid #334155',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h2 id="edit-timeline-heading" style={{ margin: 0, fontSize: '1.1rem', color: '#f8fafc' }}>
                  {hasApprovedBaseline ? 'Revise Project Completion Timeline' : 'Edit Project Timeline'}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                  Day 1 inclusive calendar days (Completion = Start + Duration − 1 day)
                </p>
              </div>
              <button
                type="button"
                aria-label="Close timeline dialog"
                onClick={() => !isLoading && setIsOpen(false)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                disabled={isLoading}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'grid', gap: '14px' }}>
              {hasApprovedBaseline && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    background: 'rgba(34, 211, 238, 0.1)',
                    border: '1px solid rgba(34, 211, 238, 0.35)',
                    color: '#a5f3fc',
                    fontSize: '0.82rem',
                  }}
                >
                  Original approved contractual dates are preserved. Saving updates the{' '}
                  <strong>Revised Completion Date</strong> only.
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    background: 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    color: '#fca5a5',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '0.85rem',
                  }}
                >
                  <AlertCircle size={16} /> {error}
                </div>
              )}

              {statusMessage && (
                <div
                  style={{
                    padding: '10px 12px',
                    background: 'rgba(34, 211, 238, 0.12)',
                    color: '#22d3ee',
                    borderRadius: '8px',
                    fontSize: '0.85rem',
                    fontWeight: 600,
                  }}
                >
                  {statusMessage}
                </div>
              )}

              <div>
                <label
                  htmlFor="timeline-start-date"
                  style={{ display: 'block', marginBottom: '6px', fontSize: '0.85rem', color: '#cbd5e1' }}
                >
                  Project Start Date
                </label>
                <input
                  id="timeline-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => handleStartChange(e.target.value)}
                  disabled={isLoading || hasApprovedBaseline}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: '#0f172a',
                    border: '1px solid #475569',
                    borderRadius: '8px',
                    color: '#f8fafc',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label
                    htmlFor="timeline-duration-days"
                    style={{ display: 'block', marginBottom: '6px', fontSize: '0.85rem', color: '#cbd5e1' }}
                  >
                    Contract Duration (Days)
                  </label>
                  <input
                    id="timeline-duration-days"
                    type="number"
                    min={1}
                    step={1}
                    value={duration}
                    onChange={(e) => handleDurationChange(e.target.value)}
                    disabled={isLoading}
                    placeholder="e.g., 365"
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      background: '#0f172a',
                      border: '1px solid #475569',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor="timeline-target-completion"
                    style={{ display: 'block', marginBottom: '6px', fontSize: '0.85rem', color: '#cbd5e1' }}
                  >
                    {hasApprovedBaseline ? 'Revised Completion Date' : 'Target Completion Date'}
                  </label>
                  <input
                    id="timeline-target-completion"
                    type="date"
                    min={startDate || undefined}
                    value={targetCompletion}
                    onChange={(e) => handleCompletionChange(e.target.value)}
                    disabled={isLoading}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      background: '#0f172a',
                      border: '1px solid #475569',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  background: '#0f172a',
                  borderRadius: '8px',
                  border: '1px dashed rgba(148, 163, 184, 0.3)',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginBottom: '4px' }}>
                  Verified Contractual Window
                </div>
                <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#22d3ee' }}>
                  {'error' in timelineCheck
                    ? timelineCheck.error
                    : timelineCheck.startDate && timelineCheck.targetCompletionDate
                      ? `${formatHumanDateUtc(timelineCheck.startDate)} → ${formatHumanDateUtc(timelineCheck.targetCompletionDate)} (${timelineCheck.durationDays} calendar days)`
                      : 'Awaiting start date and duration…'}
                </div>
              </div>
            </div>

            <div
              style={{
                padding: '14px 20px',
                borderTop: '1px solid #334155',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '10px',
                background: 'rgba(15, 23, 42, 0.6)',
              }}
            >
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                disabled={isLoading}
                style={{
                  padding: '8px 16px',
                  background: 'transparent',
                  border: '1px solid #64748b',
                  color: '#e2e8f0',
                  borderRadius: '8px',
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isLoading}
                style={{
                  padding: '8px 20px',
                  background: '#22d3ee',
                  border: 'none',
                  color: '#042f2e',
                  fontWeight: 700,
                  borderRadius: '8px',
                  cursor: isLoading ? 'wait' : 'pointer',
                  opacity: isLoading ? 0.65 : 1,
                }}
              >
                {isLoading ? 'Saving…' : hasApprovedBaseline ? 'Save Revised Timeline' : 'Save Timeline'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
