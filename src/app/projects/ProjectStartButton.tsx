'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  checkSimilarAuthorizedProjects,
  createProjectProfile,
  type SimilarAuthorizedProjectMatch,
} from '@/app/actions/project-intake';
import { setActiveProjectCookie } from '@/app/actions/activeProject';
import {
  calculateCompletionDate,
  calculateDurationFromDates,
  formatHumanDateUtc,
  reconcileProjectTimelineInput,
} from '@/lib/projects/timeline';
import type { EligibleProjectManager } from '@/lib/projects/manager-eligibility';

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid rgba(148,163,184,.35)',
  background: '#0f172a',
  color: '#f8fafc',
  boxSizing: 'border-box',
  fontSize: 14,
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 12.5,
  fontWeight: 600,
  color: '#cbd5e1',
  marginBottom: 5,
};

const sectionCardStyle: React.CSSProperties = {
  background: 'rgba(15, 23, 42, 0.55)',
  border: '1px solid rgba(71, 85, 105, 0.65)',
  borderRadius: 10,
  padding: 14,
  display: 'grid',
  gap: 12,
};

const sectionHeadingStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: '#22d3ee',
};

function generateSubmissionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `proj-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatRoleLabel(role: string): string {
  return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface EligibleCompanyOption {
  id: string;
  code: string;
  legalName: string;
  status: string;
}

export interface ProjectStartButtonProps {
  eligibleManagers?: EligibleProjectManager[];
  canAssignManager?: boolean;
  authorizedCompanies?: EligibleCompanyOption[];
  defaultCompanyId?: string | null;
}

export default function ProjectStartButton({
  eligibleManagers = [],
  canAssignManager = true,
  authorizedCompanies = [],
  defaultCompanyId = null,
}: ProjectStartButtonProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [duplicateProjectId, setDuplicateProjectId] = useState<string | null>(null);
  const [similarNameWarning, setSimilarNameWarning] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const [submissionToken, setSubmissionToken] = useState<string>('');

  const activeCompanies = useMemo(
    () => authorizedCompanies.filter((c) => String(c.status || 'ACTIVE').toUpperCase() === 'ACTIVE'),
    [authorizedCompanies]
  );

  // Section A — Project Information
  const [companyId, setCompanyId] = useState(
    defaultCompanyId || (activeCompanies.length === 1 ? activeCompanies[0].id : '')
  );
  const [name, setName] = useState('');
  const [sector, setSector] = useState('');
  const [client, setClient] = useState('');
  const [contractNumber, setContractNumber] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');

  // Section B — Project Management (searchable dropdown)
  const [managerId, setManagerId] = useState('');
  const [managerSearch, setManagerSearch] = useState('');
  const [managerDropdownOpen, setManagerDropdownOpen] = useState(false);

  // Section C — Project Timeline (bidirectional UTC Day-1 inclusive calculation)
  const [startDate, setStartDate] = useState('');
  const [durationDays, setDurationDays] = useState('');
  const [targetCompletionDate, setTargetCompletionDate] = useState('');
  const [timelineLastEdited, setTimelineLastEdited] = useState<'duration' | 'completion' | null>(null);

  // Similar authorized projects warning (privacy-safe, non-blocking)
  const [similarMatches, setSimilarMatches] = useState<SimilarAuthorizedProjectMatch[]>([]);

  const inFlightRef = useRef(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const managerPickerRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
      }
    };
  }, []);

  // Close searchable manager dropdown on outside click
  useEffect(() => {
    if (!managerDropdownOpen) return;
    function onDocClick(ev: MouseEvent) {
      if (managerPickerRef.current && !managerPickerRef.current.contains(ev.target as Node)) {
        setManagerDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [managerDropdownOpen]);

  // Debounced privacy-safe similar project lookup
  useEffect(() => {
    if (!open) return;
    const trimmedName = name.trim();
    const trimmedRef = contractNumber.trim();
    if (trimmedName.length < 3 && trimmedRef.length < 3) {
      setSimilarMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await checkSimilarAuthorizedProjects({
          name: trimmedName,
          client: client.trim(),
          contractNumber: trimmedRef,
        });
        if (!cancelled) {
          setSimilarMatches(res.matches || []);
        }
      } catch {
        if (!cancelled) setSimilarMatches([]);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, name, client, contractNumber]);

  const selectedManager = useMemo(
    () => eligibleManagers.find((m) => m.id === managerId) || null,
    [eligibleManagers, managerId]
  );

  const filteredManagers = useMemo(() => {
    const q = managerSearch.trim().toLowerCase();
    if (!q) return eligibleManagers;
    return eligibleManagers.filter((m) => {
      const hay = `${m.name} ${m.role} ${m.email ?? ''} ${m.department ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [eligibleManagers, managerSearch]);

  const timelinePreview = useMemo(() => {
    return reconcileProjectTimelineInput({
      startDateStr: startDate || null,
      durationDays: durationDays || null,
      targetCompletionDateStr: targetCompletionDate || null,
      lastEdited: timelineLastEdited,
    });
  }, [startDate, durationDays, targetCompletionDate, timelineLastEdited]);

  function resetForm() {
    setError('');
    setDuplicateProjectId(null);
    setSimilarNameWarning(null);
    setCreatedProjectId(null);
    setSubmitting(false);
    inFlightRef.current = false;
    setSubmissionToken(generateSubmissionToken());
    setCompanyId(defaultCompanyId || (activeCompanies.length === 1 ? activeCompanies[0].id : ''));
    setName('');
    setSector('');
    setClient('');
    setContractNumber('');
    setLocation('');
    setNotes('');
    setManagerId('');
    setManagerSearch('');
    setManagerDropdownOpen(false);
    setStartDate('');
    setDurationDays('');
    setTargetCompletionDate('');
    setTimelineLastEdited(null);
    setSimilarMatches([]);
  }

  function openModal() {
    resetForm();
    setOpen(true);
  }

  function closeModal() {
    if (submitting) return;
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    setOpen(false);
    setError('');
  }

  function handleStartDateChange(nextStart: string) {
    setStartDate(nextStart);
    setError('');
    if (!nextStart) {
      if (targetCompletionDate) {
        setTargetCompletionDate('');
      }
      return;
    }
    if (durationDays.trim()) {
      const calc = calculateCompletionDate(nextStart, Number(durationDays));
      if (!('error' in calc)) {
        setTargetCompletionDate(calc.completionDateStr);
        setTimelineLastEdited('duration');
      }
    } else if (targetCompletionDate.trim()) {
      const calc = calculateDurationFromDates(nextStart, targetCompletionDate);
      if (!('error' in calc)) {
        setDurationDays(String(calc.durationDays));
        setTimelineLastEdited('completion');
      }
    }
  }

  function handleDurationChange(nextDur: string) {
    setDurationDays(nextDur);
    setTimelineLastEdited('duration');
    setError('');
    if (!nextDur.trim()) {
      setTargetCompletionDate('');
      return;
    }
    if (startDate.trim()) {
      const calc = calculateCompletionDate(startDate, Number(nextDur));
      if (!('error' in calc)) {
        setTargetCompletionDate(calc.completionDateStr);
      } else {
        setTargetCompletionDate('');
      }
    }
  }

  function handleTargetCompletionChange(nextTarget: string) {
    setTargetCompletionDate(nextTarget);
    setTimelineLastEdited('completion');
    setError('');
    if (!nextTarget.trim()) {
      return;
    }
    if (startDate.trim()) {
      const calc = calculateDurationFromDates(startDate, nextTarget);
      if (!('error' in calc)) {
        setDurationDays(String(calc.durationDays));
      }
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlightRef.current || submitting || createdProjectId) {
      return;
    }

    if (!companyId) {
      setError('Please select the responsible Contractor Company for this project.');
      return;
    }

    if ('error' in timelinePreview) {
      setError(timelinePreview.error);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setError('');

    const formData = new FormData();
    const activeToken = submissionToken || generateSubmissionToken();
    formData.set('submissionToken', activeToken);
    if (similarNameWarning) {
      formData.set('confirmSimilarName', 'true');
    }
    formData.set('companyId', companyId);
    formData.set('name', name.trim());
    formData.set('sector', sector);
    formData.set('client', client.trim());
    formData.set('contractNumber', contractNumber.trim());
    formData.set('location', location.trim());
    formData.set('description', notes.trim());
    if (canAssignManager && managerId) {
      formData.set('managerId', managerId);
    }
    if (startDate.trim()) formData.set('startDate', startDate.trim());
    if (durationDays.trim()) formData.set('durationDays', durationDays.trim());
    if (targetCompletionDate.trim()) formData.set('targetCompletionDate', targetCompletionDate.trim());
    if (timelineLastEdited) formData.set('timelineLastEdited', timelineLastEdited);

    try {
      const result = await createProjectProfile(formData);
      if ('warning' in result && result.warning) {
        setSimilarNameWarning(result.warning);
        setSubmitting(false);
        inFlightRef.current = false;
        return;
      }
      if ('error' in result && result.error) {
        setError(result.error);
        setDuplicateProjectId(result.canOpenExistingProject && result.existingProjectId ? result.existingProjectId : null);
        setSubmitting(false);
        inFlightRef.current = false;
        return;
      }

      if ('projectId' in result && result.projectId) {
        const targetUrl = '/projects/' + encodeURIComponent(result.projectId) + '/documents';
        // Bind the active project cookie before navigating so Topbar renders the new project immediately under RLS.
        await setActiveProjectCookie(result.projectId).catch(() => undefined);
        setCreatedProjectId(result.projectId);
        setSubmitting(false);
        // Navigate directly to the new project's Documents page without triggering
        // a competing route refresh in the same transition (which cancels navigation
        // in Next.js 16 / React 19 and traps the modal in a pending state).
        router.push(targetUrl);
        fallbackTimerRef.current = setTimeout(() => {
          if (typeof window !== 'undefined' && window.location.pathname !== targetUrl) {
            window.location.assign(targetUrl);
          }
        }, 3500);
        return;
      }

      setError('Could not confirm project creation. Please check the Projects list before retrying.');
      setSubmitting(false);
      inFlightRef.current = false;
    } catch {
      setError('Could not create project right now. Please check the Projects list before trying again.');
      setSubmitting(false);
      inFlightRef.current = false;
    }
  }

  const createdDocsUrl = createdProjectId
    ? '/projects/' + encodeURIComponent(createdProjectId) + '/documents'
    : null;

  return (
    <>
      <button type="button" onClick={openModal} className="btn-primary">
        + Create Project
      </button>
      {open && (
        <div
          role="presentation"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(2, 6, 23, 0.82)',
            backdropFilter: 'blur(4px)',
            display: 'grid',
            placeItems: 'center',
            padding: 16,
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-create-heading"
            className="oserp-create-project-dialog"
            style={{
              width: 'min(100%, 720px)',
              maxHeight: '92vh',
              overflowY: 'auto',
              padding: 24,
              borderRadius: 14,
              background: '#1e293b',
              color: '#f8fafc',
              border: '1px solid #334155',
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 6 }}>
              <div>
                <h2 id="project-create-heading" style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#f8fafc' }}>
                  Create Project
                </h2>
                <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: 13.5 }}>
                  Start with the project profile. Upload BOQ, contract and notices next; no file is required now.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Create Project dialog"
                onClick={closeModal}
                disabled={submitting}
                style={{
                  background: 'transparent',
                  border: '1px solid rgba(148,163,184,.3)',
                  color: '#94a3b8',
                  borderRadius: 8,
                  width: 32,
                  height: 32,
                  cursor: submitting ? 'not-allowed' : 'pointer',
                  fontSize: 16,
                  lineHeight: 1,
                  flexShrink: 0,
                }}
              >
                ×
              </button>
            </div>

            {createdDocsUrl ? (
              <div role="status" aria-live="polite" style={{ display: 'grid', gap: 14, marginTop: 16 }}>
                <p style={{ margin: 0, color: '#6ee7b7', fontWeight: 600 }}>
                  Project created successfully. Opening Documents &amp; BOQ Upload…
                </p>
                <p style={{ margin: 0, color: '#cbd5e1', fontSize: 14 }}>
                  If the page does not open automatically, click below to continue.
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                  <Link
                    href={createdDocsUrl}
                    style={{
                      padding: '10px 16px',
                      color: '#042f2e',
                      background: '#22d3ee',
                      fontWeight: 700,
                      borderRadius: 8,
                      textDecoration: 'none',
                    }}
                  >
                    Open Project Documents &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate style={{ display: 'grid', gap: 14, marginTop: 14 }}>
                {/* SECTION A — PROJECT INFORMATION */}
                <fieldset style={{ ...sectionCardStyle, margin: 0 }}>
                  <legend style={{ display: 'none' }}>Project Information</legend>
                  <p style={sectionHeadingStyle}>Section A — Project Information</p>
                  <div className="oserp-create-grid">
                    <div className="oserp-create-span-2">
                      <label htmlFor="project-name" style={labelStyle}>
                        Project Name *
                      </label>
                      <input
                        id="project-name"
                        name="name"
                        required
                        minLength={3}
                        maxLength={180}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          setError('');
                        }}
                        placeholder="e.g., Central Facility Mechanical Upgrade"
                        style={inputStyle}
                        autoFocus
                        disabled={submitting}
                      />
                    </div>

                    <div style={{ gridColumn: '1 / -1' }}>
                      <label htmlFor="project-contractor-company" style={labelStyle}>
                        Contractor Company *
                      </label>
                      <select
                        id="project-contractor-company"
                        name="companyId"
                        data-testid="create-project-company-select"
                        required
                        value={companyId}
                        onChange={(e) => {
                          setCompanyId(e.target.value);
                          setError('');
                        }}
                        style={inputStyle}
                        disabled={submitting}
                      >
                        <option value="" disabled>
                          Select responsible contractor company
                        </option>
                        {activeCompanies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.legalName} ({c.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="project-sector" style={labelStyle}>
                        Project Sector *
                      </label>
                      <select
                        id="project-sector"
                        name="sector"
                        required
                        value={sector}
                        onChange={(e) => {
                          setSector(e.target.value);
                          setError('');
                        }}
                        style={inputStyle}
                        disabled={submitting}
                      >
                        <option value="" disabled>
                          Select sector
                        </option>
                        <option value="GOVERNMENT">Government / LGU / Agency</option>
                        <option value="CORPORATE">Corporate</option>
                        <option value="PRIVATE">Private</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="project-client" style={labelStyle}>
                        Client / Owner
                      </label>
                      <input
                        id="project-client"
                        name="client"
                        maxLength={250}
                        value={client}
                        onChange={(e) => setClient(e.target.value)}
                        placeholder="e.g., Public Agency or Corporate Owner"
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>

                    <div>
                      <label htmlFor="project-ref" style={labelStyle}>
                        Contract Reference
                      </label>
                      <input
                        id="project-ref"
                        name="contractNumber"
                        maxLength={250}
                        value={contractNumber}
                        onChange={(e) => setContractNumber(e.target.value)}
                        placeholder="e.g., CONTRACT-2027-001"
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>

                    <div>
                      <label htmlFor="project-location" style={labelStyle}>
                        Location
                      </label>
                      <input
                        id="project-location"
                        name="location"
                        maxLength={250}
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="e.g., Taft Ave., Manila"
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>
                  </div>

                  {similarMatches.length > 0 && (
                    <div
                      role="status"
                      data-testid="similar-projects-warning"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'rgba(245, 158, 11, 0.14)',
                        border: '1px solid rgba(245, 158, 11, 0.45)',
                        color: '#fde68a',
                        fontSize: 12.5,
                        lineHeight: 1.45,
                      }}
                    >
                      <strong>Similar existing project(s) found:</strong> Distinct contracts, packages, or phases may still be created, but confirm this is not a duplicate:
                      <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                        {similarMatches.map((m) => (
                          <li key={m.id}>
                            <strong>{m.name}</strong>
                            {m.contractNumber ? ` (${m.contractNumber})` : ''}
                            {m.client ? ` · ${m.client}` : ''} — {m.matchReasons.join(', ')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </fieldset>

                {/* SECTION B — PROJECT MANAGEMENT */}
                <fieldset style={{ ...sectionCardStyle, margin: 0 }}>
                  <legend style={{ display: 'none' }}>Project Management</legend>
                  <p style={sectionHeadingStyle}>Section B — Project Management</p>

                  {!canAssignManager ? (
                    <div
                      role="note"
                      data-testid="manager-assignment-restricted"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'rgba(148, 163, 184, 0.12)',
                        border: '1px solid rgba(148, 163, 184, 0.3)',
                        color: '#cbd5e1',
                        fontSize: 12.5,
                      }}
                    >
                      Project Manager assignment is restricted for your role. This Planning project will be created as{' '}
                      <strong>Unassigned</strong> and an administrator can designate the Project Manager later.
                    </div>
                  ) : (
                    <div ref={managerPickerRef} style={{ position: 'relative' }}>
                      <label htmlFor="project-manager-search" style={labelStyle}>
                        Project Manager
                      </label>
                      <input type="hidden" name="managerId" value={managerId} />
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input
                          id="project-manager-search"
                          type="text"
                          role="combobox"
                          aria-expanded={managerDropdownOpen}
                          aria-controls="project-manager-listbox"
                          aria-autocomplete="list"
                          placeholder={
                            selectedManager
                              ? `${selectedManager.name} (${formatRoleLabel(selectedManager.role)})`
                              : 'Search active users or leave Unassigned…'
                          }
                          value={
                            managerDropdownOpen
                              ? managerSearch
                              : selectedManager
                                ? `${selectedManager.name} (${formatRoleLabel(selectedManager.role)})`
                                : ''
                          }
                          onFocus={() => {
                            setManagerDropdownOpen(true);
                            setManagerSearch('');
                          }}
                          onChange={(e) => {
                            setManagerSearch(e.target.value);
                            setManagerDropdownOpen(true);
                          }}
                          disabled={submitting}
                          style={inputStyle}
                        />
                        {managerId && (
                          <button
                            type="button"
                            onClick={() => {
                              setManagerId('');
                              setManagerSearch('');
                              setManagerDropdownOpen(false);
                            }}
                            disabled={submitting}
                            style={{
                              padding: '9px 12px',
                              borderRadius: 8,
                              border: '1px solid rgba(148,163,184,.35)',
                              background: 'transparent',
                              color: '#cbd5e1',
                              fontSize: 12,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {managerDropdownOpen && (
                        <ul
                          id="project-manager-listbox"
                          role="listbox"
                          style={{
                            position: 'absolute',
                            left: 0,
                            right: 0,
                            top: 'calc(100% + 4px)',
                            zIndex: 30,
                            margin: 0,
                            padding: 4,
                            listStyle: 'none',
                            maxHeight: 210,
                            overflowY: 'auto',
                            borderRadius: 8,
                            background: '#0f172a',
                            border: '1px solid #38bdf8',
                            boxShadow: '0 14px 32px rgba(0, 0, 0, 0.55)',
                          }}
                        >
                          <li
                            role="option"
                            aria-selected={managerId === ''}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setManagerId('');
                              setManagerSearch('');
                              setManagerDropdownOpen(false);
                            }}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 6,
                              cursor: 'pointer',
                              background: managerId === '' ? 'rgba(34, 211, 238, 0.16)' : 'transparent',
                              color: '#cbd5e1',
                              fontSize: 13,
                            }}
                          >
                            <strong>Unassigned</strong>{' '}
                            <span style={{ color: '#94a3b8', fontSize: 12 }}>— Designate Project Manager later</span>
                          </li>
                          {filteredManagers.length === 0 ? (
                            <li style={{ padding: '8px 10px', color: '#94a3b8', fontSize: 12.5 }}>
                              No matching active users found.
                            </li>
                          ) : (
                            filteredManagers.map((u) => {
                              const isSelected = managerId === u.id;
                              return (
                                <li
                                  key={u.id}
                                  role="option"
                                  aria-selected={isSelected}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setManagerId(u.id);
                                    setManagerSearch('');
                                    setManagerDropdownOpen(false);
                                  }}
                                  style={{
                                    padding: '8px 10px',
                                    borderRadius: 6,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                    background: isSelected ? 'rgba(34, 211, 238, 0.18)' : 'transparent',
                                    color: '#f8fafc',
                                    fontSize: 13,
                                  }}
                                >
                                  <span>
                                    <strong>{u.name}</strong>
                                    {u.email ? (
                                      <span style={{ color: '#94a3b8', fontSize: 12, marginLeft: 6 }}>{u.email}</span>
                                    ) : null}
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 11,
                                      padding: '2px 7px',
                                      borderRadius: 999,
                                      background: 'rgba(56, 189, 248, 0.15)',
                                      color: '#7dd3fc',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {formatRoleLabel(u.role)}
                                  </span>
                                </li>
                              );
                            })
                          )}
                        </ul>
                      )}

                      <div style={{ marginTop: 6, fontSize: 12, color: '#94a3b8' }}>
                        {selectedManager ? (
                          <span>
                            Selected: <strong style={{ color: '#e2e8f0' }}>{selectedManager.name}</strong> ·{' '}
                            {formatRoleLabel(selectedManager.role)}
                          </span>
                        ) : (
                          <span>Currently Unassigned. Only active, eligible users are listed.</span>
                        )}
                      </div>
                    </div>
                  )}
                </fieldset>

                {/* SECTION C — PROJECT TIMELINE */}
                <fieldset style={{ ...sectionCardStyle, margin: 0 }}>
                  <legend style={{ display: 'none' }}>Project Timeline</legend>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <p style={sectionHeadingStyle}>Section C — Project Timeline</p>
                    <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
                      Day 1 inclusive calendar days · Optional if NTP is pending
                    </span>
                  </div>

                  <div className="oserp-create-grid-3">
                    <div>
                      <label htmlFor="project-start-date" style={labelStyle}>
                        Project Start Date
                      </label>
                      <input
                        id="project-start-date"
                        name="startDate"
                        type="date"
                        value={startDate}
                        onChange={(e) => handleStartDateChange(e.target.value)}
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>

                    <div>
                      <label htmlFor="project-duration" style={labelStyle}>
                        Project Duration (Days)
                      </label>
                      <input
                        id="project-duration"
                        name="durationDays"
                        type="number"
                        min={1}
                        max={36500}
                        step={1}
                        inputMode="numeric"
                        placeholder="e.g., 365"
                        value={durationDays}
                        onChange={(e) => handleDurationChange(e.target.value)}
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>

                    <div>
                      <label htmlFor="project-target-completion" style={labelStyle}>
                        Target Completion Date
                      </label>
                      <input
                        id="project-target-completion"
                        name="targetCompletionDate"
                        type="date"
                        min={startDate || undefined}
                        value={targetCompletionDate}
                        onChange={(e) => handleTargetCompletionChange(e.target.value)}
                        style={inputStyle}
                        disabled={submitting}
                      />
                    </div>
                  </div>

                  <div
                    data-testid="timeline-calculation-summary"
                    style={{
                      padding: '9px 12px',
                      borderRadius: 8,
                      background: 'rgba(2, 6, 23, 0.5)',
                      border: '1px dashed rgba(148, 163, 184, 0.28)',
                      fontSize: 12.5,
                      color: 'error' in timelinePreview ? '#fca5a5' : '#cbd5e1',
                    }}
                  >
                    {'error' in timelinePreview ? (
                      <span>{timelinePreview.error}</span>
                    ) : timelinePreview.startDate && timelinePreview.targetCompletionDate ? (
                      <span>
                        Proposed Contractual Window:{' '}
                        <strong style={{ color: '#22d3ee' }}>
                          {formatHumanDateUtc(timelinePreview.startDate)}
                        </strong>{' '}
                        &rarr;{' '}
                        <strong style={{ color: '#22d3ee' }}>
                          {formatHumanDateUtc(timelinePreview.targetCompletionDate)}
                        </strong>{' '}
                        ({timelinePreview.durationDays} calendar{' '}
                        {timelinePreview.durationDays === 1 ? 'day' : 'days'}, Day 1 inclusive)
                      </span>
                    ) : timelinePreview.durationDays ? (
                      <span>
                        Contractual Duration:{' '}
                        <strong style={{ color: '#22d3ee' }}>{timelinePreview.durationDays} days</strong> · Start &amp;
                        Target Completion pending Notice to Proceed.
                      </span>
                    ) : timelinePreview.startDate ? (
                      <span>
                        Start Date:{' '}
                        <strong style={{ color: '#22d3ee' }}>{formatHumanDateUtc(timelinePreview.startDate)}</strong> ·
                        Enter Duration or Target Completion Date, or leave pending.
                      </span>
                    ) : (
                      <span style={{ color: '#94a3b8' }}>
                        Timeline pending — dates can be completed later once the official Notice to Proceed is issued.
                      </span>
                    )}
                  </div>
                </fieldset>

                {/* Optional Notes */}
                <div>
                  <label htmlFor="project-notes" style={labelStyle}>
                    Notes (optional)
                  </label>
                  <textarea
                    id="project-notes"
                    name="description"
                    maxLength={2000}
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Scope summary, package notes, or preliminary remarks…"
                    style={inputStyle}
                    disabled={submitting}
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(239, 68, 68, 0.14)',
                      border: '1px solid rgba(239, 68, 68, 0.45)',
                      color: '#fca5a5',
                      fontSize: 13,
                    }}
                  >
                    <div>{error}</div>
                    {duplicateProjectId && (
                      <div style={{ marginTop: 8 }}>
                        <Link href={`/projects/${encodeURIComponent(duplicateProjectId)}`} style={{ color: '#38bdf8', fontWeight: 700 }}>
                          Open Existing Project &rarr;
                        </Link>
                      </div>
                    )}
                  </div>
                )}

                {similarNameWarning && (
                  <div
                    role="status"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(245,158,11,0.14)',
                      border: '1px solid rgba(245,158,11,0.45)',
                      color: '#fde68a',
                      whiteSpace: 'pre-line',
                      fontSize: 13,
                    }}
                  >
                    {similarNameWarning}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submitting}
                    style={{
                      padding: '10px 18px',
                      color: '#e2e8f0',
                      background: 'transparent',
                      border: '1px solid #64748b',
                      borderRadius: 8,
                      cursor: submitting ? 'not-allowed' : 'pointer',
                      fontWeight: 600,
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    style={{
                      padding: '10px 18px',
                      color: '#042f2e',
                      background: '#22d3ee',
                      fontWeight: 700,
                      border: 0,
                      borderRadius: 8,
                      cursor: submitting ? 'wait' : 'pointer',
                      opacity: submitting ? 0.7 : 1,
                    }}
                  >
                    {submitting ? 'Creating…' : similarNameWarning ? 'Confirm Different Contract & Create' : 'Create & Open Documents'}
                  </button>
                </div>
              </form>
            )}
          </section>
          <style
            dangerouslySetInnerHTML={{
              __html: `
              .oserp-create-grid {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 12px;
              }
              .oserp-create-grid-3 {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 12px;
              }
              .oserp-create-span-2 {
                grid-column: 1 / -1;
              }
              @media (max-width: 640px) {
                .oserp-create-grid,
                .oserp-create-grid-3 {
                  grid-template-columns: minmax(0, 1fr);
                }
                .oserp-create-project-dialog {
                  padding: 16px !important;
                }
              }
            `,
            }}
          />
        </div>
      )}
    </>
  );
}
