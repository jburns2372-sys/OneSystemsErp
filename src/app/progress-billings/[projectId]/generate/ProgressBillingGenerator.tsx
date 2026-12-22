'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { FiCheckCircle } from 'react-icons/fi';
import { generateProgressBillingAction } from '@/app/actions/progressBillingActions';
import { useUnsavedChangesGuard } from '@/components/navigation/NavigationHistoryProvider';

interface UnbilledAccomplishment {
  id: string;
  billingPeriod: string;
  accomplishmentDate: Date | string;
  approvedAmount: number | null;
}

interface ProjectBillingInfo {
  name: string;
  contractNumber?: string | null;
  retentionPercentage: number;
  withholdingTaxPercentage: number;
  advanceRecoupmentMethod: string;
  mobilizationAdvanceAmount?: number;
  contractAmount: number;
  revisedContractAmount?: number;
  approvedVoAmount?: number;
  previousAccomplishmentTotal?: number;
  previousBillingsGross?: number;
  previousCollectionsTotal?: number;
  previousAdvanceRecovered?: number;
}

const php = (n: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2 }).format(n);

export default function ProgressBillingGenerator({
  projectId,
  unbilledAccomplishments,
  projectInfo,
}: {
  projectId: string;
  unbilledAccomplishments: UnbilledAccomplishment[];
  projectInfo: ProjectBillingInfo;
}) {
  const router = useRouter();
  const submittingRef = useRef(false);
  const [selectedAccs, setSelectedAccs] = useState<string[]>(
    unbilledAccomplishments.map((a) => a.id)
  );
  const [advanceRecoveryInput, setAdvanceRecoveryInput] = useState<string>('');
  const [otherDeductionsInput, setOtherDeductionsInput] = useState<string>('0');
  const [termsConfirmed, setTermsConfirmed] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generated, setGenerated] = useState(false);

  useUnsavedChangesGuard(
    `billing-gen-${projectId}`,
    !generated && selectedAccs.length > 0 && unbilledAccomplishments.length > 0
  );

  const toggleAcc = (id: string) => {
    setSelectedAccs((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const origContract = Number(projectInfo.contractAmount || 0);
  const voAmt = Number(projectInfo.approvedVoAmount || 0);
  const revContract = Number(projectInfo.revisedContractAmount || origContract + voAmt);
  const prevAcc = Number(projectInfo.previousAccomplishmentTotal || 0);
  const prevBillings = Number(projectInfo.previousBillingsGross || 0);
  const prevCollections = Number(projectInfo.previousCollectionsTotal || 0);
  const remAdvance = Math.max(
    0,
    Number(projectInfo.mobilizationAdvanceAmount || 0) - Number(projectInfo.previousAdvanceRecovered || 0)
  );

  const selectedGross = unbilledAccomplishments
    .filter((a) => selectedAccs.includes(a.id))
    .reduce((sum, a) => sum + Number(a.approvedAmount || 0), 0);
  const estRetention = Number(((selectedGross * Number(projectInfo.retentionPercentage || 0)) / 100).toFixed(2));
  const estWht = Number(((selectedGross * Number(projectInfo.withholdingTaxPercentage || 0)) / 100).toFixed(2));
  const defaultProRataAdv =
    remAdvance > 0 && revContract > 0
      ? Number(Math.min(remAdvance, (Number(projectInfo.mobilizationAdvanceAmount || 0) * selectedGross) / revContract).toFixed(2))
      : 0;
  const estAdv =
    advanceRecoveryInput.trim() !== '' && Number.isFinite(parseFloat(advanceRecoveryInput))
      ? Math.max(0, parseFloat(advanceRecoveryInput))
      : defaultProRataAdv;
  const estOther = Math.max(0, Number.isFinite(parseFloat(otherDeductionsInput)) ? parseFloat(otherDeductionsInput) : 0);
  const estNet = Number(Math.max(0, selectedGross - estRetention - estWht - estAdv - estOther).toFixed(2));
  const cumulativeAcc = prevAcc + selectedGross;

  const handleGenerate = async () => {
    if (submittingRef.current) return;
    if (selectedAccs.length === 0) return toast.error('Select at least one approved accomplishment to bill.');
    if (!termsConfirmed) return toast.error('Confirm contractual deduction and tax terms before generating.');

    submittingRef.current = true;
    setIsGenerating(true);
    try {
      const result = await generateProgressBillingAction({
        projectId,
        accomplishmentIds: selectedAccs,
        advanceRecoveryAmount: advanceRecoveryInput.trim() !== '' ? estAdv : null,
        otherDeductions: estOther,
      });

      if (!result.success) {
        toast.error(result.error || 'Failed to generate progress billing.');
        return;
      }

      setGenerated(true);
      toast.success(`Progress Billing ${result.billingNumber} created (Net Due: ${php(result.netAmountDue)}).`);
      router.push(`/accomplishments?projectId=${projectId}&tab=billings`);
      router.refresh();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate billing.');
    } finally {
      submittingRef.current = false;
      setIsGenerating(false);
    }
  };

  return (
    <div
      data-testid="progress-billing-generator"
      style={{
        background: 'var(--bg-secondary)',
        border: '1px solid var(--glass-border)',
        borderRadius: '14px',
        padding: '22px',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
        gap: '22px',
      }}
    >
      {/* Left: Eligible Approved Unbilled Accomplishments */}
      <div>
        <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem', color: '#fff' }}>
          1. Select Approved Unbilled Accomplishments
        </h2>
        {unbilledAccomplishments.length === 0 ? (
          <div style={{ padding: '20px', borderRadius: '10px', border: '1px dashed rgba(148,163,184,0.35)', color: '#94a3b8', fontSize: '0.88rem' }}>
            <p style={{ margin: '0 0 10px' }}>No approved work is currently pending billing.</p>
            <Link href={`/accomplishments/${projectId}/new`} style={{ color: '#38bdf8', fontWeight: 700 }}>
              + Record an Accomplishment →
            </Link>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {unbilledAccomplishments.map((acc) => {
              const checked = selectedAccs.includes(acc.id);
              return (
                <label
                  key={acc.id}
                  data-testid={`unbilled-acc-option-${acc.id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '14px',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    background: checked ? 'rgba(37,99,235,0.16)' : 'rgba(0,0,0,0.22)',
                    border: checked ? '1px solid #3b82f6' : '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <input type="checkbox" checked={checked} onChange={() => toggleAcc(acc.id)} />
                    <div>
                      <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.9rem' }}>{acc.billingPeriod}</div>
                      <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                        Date: {new Date(acc.accomplishmentDate).toLocaleDateString()} · Status: APPROVED
                      </div>
                    </div>
                  </div>
                  <div style={{ fontWeight: 800, color: '#34d399', fontSize: '0.95rem' }}>
                    {php(Number(acc.approvedAmount || 0))}
                  </div>
                </label>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: '18px', padding: '14px', borderRadius: '10px', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.08)' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: '0.9rem', color: '#cbd5e1' }}>
            2. Authorized Deductions &amp; Advance Recovery
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', color: '#94a3b8', marginBottom: '4px' }}>
                Advance Recovery (Rem: {php(remAdvance)})
              </label>
              <input
                data-testid="input-billing-advance-recovery"
                type="number"
                min="0"
                step="0.01"
                placeholder={String(defaultProRataAdv)}
                value={advanceRecoveryInput}
                onChange={(e) => setAdvanceRecoveryInput(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', color: '#94a3b8', marginBottom: '4px' }}>
                Other Authorized Deductions
              </label>
              <input
                data-testid="input-billing-other-deductions"
                type="number"
                min="0"
                step="0.01"
                value={otherDeductionsInput}
                onChange={(e) => setOtherDeductionsInput(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right: Complete Reviewable Billing Preview (§14) */}
      <div
        data-testid="billing-preview-summary"
        style={{
          background: 'rgba(15, 23, 42, 0.72)',
          border: '1px solid var(--glass-border)',
          borderRadius: '12px',
          padding: '18px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '14px',
        }}
      >
        <div>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem', color: '#fff' }}>
            3. Reviewable Progress Billing Statement Preview
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', fontSize: '0.84rem', color: '#cbd5e1' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Original Contract Amount</span><strong>{php(origContract)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Approved Variations (Net)</span><strong>{php(voAmt)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#38bdf8' }}><span>Revised Approved Contract</span><strong>{php(revContract)}</strong></div>
            <hr style={{ borderColor: 'rgba(255,255,255,0.08)', width: '100%' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Previous Cumulative Accomplishment</span><span>{php(prevAcc)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#34d399' }}><span>Current Period Accomplishment (Gross)</span><strong>{php(selectedGross)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Cumulative Accomplishment</span><strong>{php(cumulativeAcc)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Previous Billings (Gross)</span><span>{php(prevBillings)}</span></div>
            <hr style={{ borderColor: 'rgba(255,255,255,0.08)', width: '100%' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fca5a5' }}><span>Less: Retention ({projectInfo.retentionPercentage}%)</span><span>-{php(estRetention)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fca5a5' }}><span>Less: Withholding Tax ({projectInfo.withholdingTaxPercentage}%)</span><span>-{php(estWht)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fca5a5' }}><span>Less: Advance Recovery ({projectInfo.advanceRecoupmentMethod})</span><span>-{php(estAdv)}</span></div>
            {estOther > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fca5a5' }}><span>Less: Approved Deductions</span><span>-{php(estOther)}</span></div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', color: '#fff', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.16)' }}>
              <strong>Net Amount Due (This Billing)</strong>
              <strong style={{ color: '#4ade80' }}>{php(estNet)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#94a3b8', marginTop: '4px' }}>
              <span>Previous Posted Collections</span>
              <span>{php(prevCollections)}</span>
            </div>
          </div>
        </div>

        <div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.78rem', color: '#cbd5e1', marginBottom: '12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={termsConfirmed} onChange={(e) => setTermsConfirmed(e.target.checked)} style={{ marginTop: '2px' }} />
            I confirm retention ({projectInfo.retentionPercentage}%), withholding tax ({projectInfo.withholdingTaxPercentage}%), and deduction terms against the approved project contract.
          </label>
          <button
            type="button"
            data-testid="btn-confirm-generate-billing"
            disabled={isGenerating || selectedAccs.length === 0 || !termsConfirmed}
            onClick={handleGenerate}
            style={{
              width: '100%',
              minHeight: '44px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              borderRadius: '10px',
              border: 'none',
              background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
              color: '#fff',
              fontWeight: 700,
              fontSize: '0.9rem',
              cursor: isGenerating || selectedAccs.length === 0 ? 'not-allowed' : 'pointer',
              opacity: isGenerating || selectedAccs.length === 0 ? 0.55 : 1,
            }}
          >
            <FiCheckCircle size={16} />
            {isGenerating ? 'Generating Progress Billing...' : 'GENERATE PROGRESS BILLING'}
          </button>
        </div>
      </div>
    </div>
  );
}
