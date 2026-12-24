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
    <div className="min-h-screen bg-[#020617] p-6 text-slate-100">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">
              Settings &gt; Company Setup · Six-Stage Onboarding Wizard
            </p>
            <h1 className="text-2xl font-bold text-white">Contractor Workspace Setup</h1>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400">Operational Readiness</div>
            <div className="text-xl font-bold text-emerald-400">{readiness}%</div>
          </div>
        </header>

        <nav className="grid grid-cols-2 gap-2 sm:grid-cols-6">
          {STAGES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStage(s.id)}
              className={`rounded-lg border p-2.5 text-left text-xs transition ${
                stage === s.id
                  ? 'border-cyan-400 bg-cyan-950/50 text-white'
                  : completed.includes(s.id)
                    ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                    : 'border-slate-800 bg-slate-900/70 text-slate-400'
              }`}
            >
              <div className="font-semibold">Stage {s.id}</div>
              <div className="truncate">{s.title.replace(/^\d+\.\s*/, '')}</div>
            </button>
          ))}
        </nav>

        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-6 space-y-4">
          <h2 className="text-lg font-semibold text-white">{activeStage.title}</h2>
          <p className="text-sm text-slate-300">{activeStage.desc}</p>

          {stage === 2 && (
            <div className="flex flex-wrap gap-3 pt-2">
              {(['SIMPLIFIED', 'STANDARD', 'COMPREHENSIVE'] as const).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setOrgTemplate(tpl)}
                  className={`rounded-lg border px-4 py-2 text-xs font-semibold ${
                    orgTemplate === tpl
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {tpl} Template
                </button>
              ))}
            </div>
          )}

          {statusMsg && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 p-3 text-xs text-emerald-200">
              {statusMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
            <div className="space-x-2">
              <button
                type="button"
                disabled={stage <= 1 || saving}
                onClick={() => setStage(Math.max(1, stage - 1))}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-40"
              >
                Back
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => persist(Math.min(6, stage + 1), completed, Array.from(new Set([...deferred, stage])))}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300"
              >
                Defer &amp; Continue Later
              </button>
            </div>
            <div className="space-x-2">
              <Link href="/settings" className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300">
                Save &amp; Exit
              </Link>
              {stage < 6 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persist(stage + 1, Array.from(new Set([...completed, stage])), deferred)}
                  className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  Mark Complete &amp; Next
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persist(6, Array.from(new Set([...completed, 6])), deferred, true)}
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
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
