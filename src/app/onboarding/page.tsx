'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

const STAGES = [
  { id: 1, title: '1. Company Profile & PCAB', desc: 'Legal name, SEC/DTI, TIN, VAT/Non-VAT, PCAB license, DPO contact, and official logo.' },
  { id: 2, title: '2. Organization & Users', desc: 'Simplified/Standard/Comprehensive department template, invitations, roles, and MFA policy.' },
  { id: 3, title: '3. Business Configuration', desc: 'Approvers, transaction limits, OOO proxy rules, BIR tax/CWT/EWT, banks, and numbering.' },
  { id: 4, title: '4. Resources & Starter BOQ', desc: 'Suppliers, subcontractors, materials, warehouses, equipment, and Starter BOQ library.' },
  { id: 5, title: '5. Initial Projects', desc: 'Project registration, contract amount, retention/recoupment, performance bond, and BOQ.' },
  { id: 6, title: '6. Review & Activation', desc: 'Readiness score, deferred items, optional Demo Sandbox, and live workspace activation.' },
];

export default function SixStageOnboardingWizardPage() {
  const [stage, setStage] = useState(1);
  const [completed, setCompleted] = useState<number[]>([]);
  const [deferred, setDeferred] = useState<number[]>([]);
  const [orgTemplate, setOrgTemplate] = useState('STANDARD');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/onboarding', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.wizardState) {
          setStage(data.wizardState.currentStage || 1);
          setCompleted(Array.isArray(data.wizardState.completedStagesJson) ? data.wizardState.completedStagesJson : []);
          setDeferred(Array.isArray(data.wizardState.deferredStagesJson) ? data.wizardState.deferredStagesJson : []);
          setOrgTemplate(data.wizardState.orgTemplate || 'STANDARD');
        }
      })
      .catch(() => {});
  }, []);

  const persist = async (nextStage: number, nextCompleted: number[], nextDeferred: number[], markComplete = false) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentStage: nextStage,
          completedStages: nextCompleted,
          deferredStages: nextDeferred,
          orgTemplate,
          markComplete,
        }),
      });
      if (res.ok) {
        setStage(nextStage);
        setCompleted(nextCompleted);
        setDeferred(nextDeferred);
        setStatusMsg(markComplete ? 'Workspace onboarding completed and activated.' : 'Progress autosaved.');
      }
    } finally {
      setSaving(false);
    }
  };

  const readiness = Math.round((new Set(completed).size / 6) * 100);
  const activeStage = STAGES.find((s) => s.id === stage) || STAGES[0];

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#020617', padding: 24, color: '#f1f5f9' }}>
      <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid #1e293b', paddingBottom: 14 }}>
          <div>
            <p style={{ margin: 0, fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--accent-color, #22d3ee)' }}>
              Settings &gt; Company Setup · Six-Stage Onboarding Wizard
            </p>
            <h1 style={{ margin: '4px 0 0', fontSize: '1.5rem', fontWeight: 700, color: '#ffffff' }}>
              Contractor Workspace Setup
            </h1>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Operational Readiness</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#34d399' }}>{readiness}%</div>
          </div>
        </header>

        <nav style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          {STAGES.map((s) => {
            const isCurrent = stage === s.id;
            const isDone = completed.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStage(s.id)}
                style={{
                  borderRadius: 8,
                  border: `1px solid ${isCurrent ? '#22d3ee' : isDone ? 'rgba(16,185,129,0.45)' : '#1e293b'}`,
                  backgroundColor: isCurrent ? 'rgba(8,51,68,0.55)' : isDone ? 'rgba(6,78,59,0.3)' : '#0f172a',
                  color: isCurrent ? '#ffffff' : isDone ? '#a7f3d0' : '#94a3b8',
                  padding: 10,
                  textAlign: 'left',
                  fontSize: '0.76rem',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: 700 }}>Stage {s.id}</div>
                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.title.replace(/^\d+\.\s*/, '')}
                </div>
              </button>
            );
          })}
        </nav>

        <section style={{ borderRadius: 12, border: '1px solid #1e293b', backgroundColor: '#0f172a', padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600, color: '#ffffff' }}>{activeStage.title}</h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#cbd5e1' }}>{activeStage.desc}</p>

          {stage === 2 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 6 }}>
              {(['SIMPLIFIED', 'STANDARD', 'COMPREHENSIVE'] as const).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setOrgTemplate(tpl)}
                  style={{
                    borderRadius: 8,
                    border: `1px solid ${orgTemplate === tpl ? '#22d3ee' : '#334155'}`,
                    backgroundColor: orgTemplate === tpl ? 'rgba(6,182,212,0.2)' : '#020617',
                    color: orgTemplate === tpl ? '#a5f3fc' : '#94a3b8',
                    padding: '8px 14px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {tpl} Template
                </button>
              ))}
            </div>
          )}

          {statusMsg && (
            <div style={{ borderRadius: 8, border: '1px solid rgba(16,185,129,0.45)', backgroundColor: 'rgba(6,78,59,0.4)', padding: 10, fontSize: '0.8rem', color: '#a7f3d0' }}>
              {statusMsg}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid #1e293b', paddingTop: 14 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                disabled={stage <= 1 || saving}
                onClick={() => setStage(Math.max(1, stage - 1))}
                style={{ borderRadius: 8, border: '1px solid #334155', backgroundColor: 'transparent', color: '#e2e8f0', padding: '8px 12px', fontSize: '0.78rem', cursor: 'pointer', opacity: stage <= 1 ? 0.4 : 1 }}
              >
                Previous
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => persist(Math.min(6, stage + 1), completed, Array.from(new Set([...deferred, stage])))}
                style={{ borderRadius: 8, border: '1px solid #334155', backgroundColor: 'transparent', color: '#cbd5e1', padding: '8px 12px', fontSize: '0.78rem', cursor: 'pointer' }}
              >
                Defer &amp; Continue Later
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Link href="/settings" style={{ borderRadius: 8, border: '1px solid #334155', color: '#cbd5e1', padding: '8px 12px', fontSize: '0.78rem', textDecoration: 'none' }}>
                Save &amp; Exit
              </Link>
              {stage < 6 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persist(stage + 1, Array.from(new Set([...completed, stage])), deferred)}
                  style={{ borderRadius: 8, border: 'none', backgroundColor: '#06b6d4', color: '#020617', padding: '8px 16px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                >
                  Mark Complete &amp; Next
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persist(6, Array.from(new Set([...completed, 6])), deferred, true)}
                  style={{ borderRadius: 8, border: 'none', backgroundColor: '#10b981', color: '#020617', padding: '8px 16px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                >
                  Activate Live Workspace
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
