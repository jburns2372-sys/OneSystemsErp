'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  createAccomplishment,
  createBilling,
  approveAccomplishment,
  submitBillingToPM,
  endorseBillingToPD,
  approvePaymentRequest,
} from '@/app/actions/progressActions';
import { ErpTabBar, ErpFormSection, ErpFormField, ErpStatusBadge, inferStatusTone, formatPhp } from '@/components/erp';

export default function UnifiedProgressHub({ packageData }: { packageData: any }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'accomplishments' | 'billings' | 'payments'>('accomplishments');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Accomplishment State
  const [accDesc, setAccDesc] = useState('');
  const [simulatedFile, setSimulatedFile] = useState<File | null>(null);
  const [isSimulatingAI, setIsSimulatingAI] = useState(false);
  const [aiAnalysisDone, setAiAnalysisDone] = useState(false);
  const [boqBreakdown, setBoqBreakdown] = useState<any[]>([]);
  const [calculatedOverallPercent, setCalculatedOverallPercent] = useState(0);

  const latestCumulative = packageData.accomplishments?.[0]?.cumulativePercent || 0;
  const assignedBoqItems = packageData.subcontractor?.subcontractorBOQItems || [];

  // Billing State
  const [billingGross, setBillingGross] = useState(0);
  const previousBilled = packageData.billings?.reduce((sum: number, b: any) => sum + (b.currentGross || 0), 0) || 0;

  const approvedAccomplishments = packageData.accomplishments?.filter((a: any) => a.status === 'APPROVED') || [];
  const totalApprovedPercent = approvedAccomplishments.reduce((sum: number, a: any) => sum + a.currentPercent, 0);
  const accomplishedValue = (totalApprovedPercent / 100) * packageData.contractAmount;
  const maxBilleable = accomplishedValue - previousBilled;

  const isApproved = !['DRAFT', 'FOR_REVIEW', 'FOR_BUDGET_VALIDATION', 'FOR_TECHNICAL_APPROVAL', 'FOR_FINAL_APPROVAL'].includes(
    packageData.status
  );

  useEffect(() => {
    if (maxBilleable > 0) {
      setBillingGross(maxBilleable);
    }
  }, [maxBilleable]);

  const recalcOverall = (rows: any[]) => {
    const denom = Number(packageData.contractAmount) || 0;
    if (denom <= 0) return 0;
    const totalFinancial = rows.reduce(
      (sum: number, item: any) => sum + (Number(item.totalCost) || 0) * ((Number(item.thisPeriodPercent) || 0) / 100),
      0
    );
    return Number(((totalFinancial / denom) * 100).toFixed(4));
  };

  const handleOpenManualBreakdown = () => {
    setError('');
    const rows =
      assignedBoqItems.length > 0
        ? assignedBoqItems.map((item: any) => ({ ...item, thisPeriodPercent: 0 }))
        : [
            {
              id: `lump-sum-${packageData.id}`,
              totalCost: Number(packageData.contractAmount) || 0,
              thisPeriodPercent: 0,
              awardedBoqItem: {
                itemCode: 'LUMP-SUM',
                description: packageData.scopeOfWork || 'Lump-Sum Subcontract Package Scope',
              },
            },
          ];
    setBoqBreakdown(rows);
    setCalculatedOverallPercent(0);
    setAiAnalysisDone(true);
  };

  const handleItemPercentChange = (itemId: string, rawVal: string) => {
    const parsed = Math.max(0, Math.min(100, parseFloat(rawVal) || 0));
    setBoqBreakdown((prev) => {
      const next = prev.map((row: any) => (row.id === itemId ? { ...row, thisPeriodPercent: parsed } : row));
      setCalculatedOverallPercent(recalcOverall(next));
      return next;
    });
  };

  const handleSimulateAI = () => {
    if (!simulatedFile) {
      setError('Please upload a file first.');
      return;
    }

    setIsSimulatingAI(true);
    setError('');

    setTimeout(() => {
      const mockBreakdown = assignedBoqItems.map((item: any) => {
        let percent = 0;
        const desc = item.awardedBoqItem?.description || '';
        if (desc.includes('Mobilization')) percent = 100;
        else if (desc.includes('Project Management')) percent = 25;
        else if (desc.includes('Admin Support')) percent = 40;
        return { ...item, thisPeriodPercent: percent };
      });

      setBoqBreakdown(mockBreakdown);
      setCalculatedOverallPercent(recalcOverall(mockBreakdown));

      setIsSimulatingAI(false);
      setAiAnalysisDone(true);
      setSuccessMsg('Breakdown ready! Review or adjust item percentages before submitting.');
    }, 800);
  };

  const handleCreateAccomplishment = async () => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const newCumulative = latestCumulative + calculatedOverallPercent;
    if (newCumulative > 100) {
      setError('Cumulative percent cannot exceed 100%');
      setLoading(false);
      return;
    }
    const formData = new FormData();
    formData.append('packageId', packageData.id);
    formData.append('workDescription', accDesc || `AI Evaluated Report: ${simulatedFile?.name || 'Uploaded File'}`);
    formData.append('prevPercent', latestCumulative.toString());
    formData.append('currentPercent', calculatedOverallPercent.toString());
    formData.append('cumulativePercent', newCumulative.toString());
    formData.append(
      'itemBreakdown',
      JSON.stringify(
        boqBreakdown.map((b: any) => ({
          id: b.id,
          itemCode: b.awardedBoqItem.itemCode,
          percent: b.thisPeriodPercent,
        }))
      )
    );

    if (simulatedFile) {
      formData.append('file', simulatedFile);
    }

    const res = await createAccomplishment(formData);
    if (res.success) {
      setSuccessMsg('Accomplishment report submitted successfully.');
      setCalculatedOverallPercent(0);
      setAccDesc('');
      setSimulatedFile(null);
      setAiAnalysisDone(false);
      setBoqBreakdown([]);
      router.refresh();
    } else {
      setError(res.error || 'Failed to submit accomplishment');
    }
    setLoading(false);
  };

  const handleCreateBilling = async () => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    if (billingGross <= 0) {
      setError('Gross amount must be greater than 0');
      setLoading(false);
      return;
    }
    const totalGross = previousBilled + billingGross;
    const retentionRate = Number(packageData.retentionPct ?? 10) / 100;
    const retention = Math.round(billingGross * retentionRate * 100) / 100;
    const netPayable = Math.round((billingGross - retention) * 100) / 100;
    const remaining = netPayable;

    const res = await createBilling({
      projectId: packageData.projectId,
      subcontractorId: packageData.subcontractorId,
      packageId: packageData.id,
      contractAmount: packageData.contractAmount,
      previousGross: previousBilled,
      currentGross: billingGross,
      totalGross,
      remainingBalance: remaining,
      netPayable,
      retentionDeduction: retention,
    });

    if (res.success) {
      setSuccessMsg('Billing created successfully.');
      setBillingGross(0);
      router.refresh();
    } else {
      setError(res.error || 'Failed to create billing');
    }
    setLoading(false);
  };

  const handleApprovePayment = async (billingId: string) => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const res = await approvePaymentRequest(billingId, packageData.id);
    if (res.success) {
      setSuccessMsg('Payment request approved successfully.');
      router.refresh();
    } else {
      setError(res.error || 'Failed to approve payment request');
    }
    setLoading(false);
  };

  const handleApprove = async (id: string) => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const res = await approveAccomplishment(id, packageData.id);
    if (res.success) {
      setSuccessMsg('Accomplishment approved successfully. It is now eligible for billing.');
      router.refresh();
    } else {
      setError(res.error || 'Failed to approve accomplishment');
    }
    setLoading(false);
  };

  const handleSubmitToPM = async (id: string) => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const res = await submitBillingToPM(id, packageData.id);
    if (res.success) {
      setSuccessMsg('Billing successfully submitted to Project Manager.');
      router.refresh();
    } else {
      setError(res.error || 'Failed to submit billing');
    }
    setLoading(false);
  };

  const handleEndorseToPD = async (id: string) => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const res = await endorseBillingToPD(id, packageData.id);
    if (res.success) {
      setSuccessMsg('Billing successfully endorsed to Project Director.');
      router.refresh();
    } else {
      setError(res.error || 'Failed to endorse billing');
    }
    setLoading(false);
  };

  const pendingPayments =
    packageData.billings?.filter((b: any) => b.paymentStatus !== 'PAID' && (b.status === 'FOR_VALIDATION' || b.status === 'APPROVED_FOR_PAYMENT')) || [];
  const completedPayments = packageData.billings?.filter((b: any) => b.paymentStatus === 'PAID') || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }} data-testid="unified-progress-hub">
      <ErpTabBar
        ariaLabel="Subcontract progress workflow tabs"
        activeTab={activeTab}
        onTabChange={(id) => {
          setActiveTab(id as 'accomplishments' | 'billings' | 'payments');
          setError('');
          setSuccessMsg('');
        }}
        tabs={[
          { id: 'accomplishments', label: '1. Accomplishments', badge: packageData.accomplishments?.length || 0 },
          { id: 'billings', label: '2. Billings', badge: packageData.billings?.length || 0 },
          { id: 'payments', label: '3. Payment Requests', badge: pendingPayments.length },
        ]}
      />

      {error && (
        <div className="erp-alert erp-alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="erp-alert erp-alert-success" role="status">
          <span>{successMsg}</span>
        </div>
      )}

      {/* TAB 1: ACCOMPLISHMENTS */}
      {activeTab === 'accomplishments' && (
        <>
          <ErpFormSection
            title="Log New Accomplishment"
            subtitle="Upload a progress report or enter itemized BOQ completion percentages."
          >
            {!isApproved ? (
              <div className="erp-alert erp-alert-warning" role="alert">
                <div>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Subcontract Package Not Approved</strong>
                  <span>
                    This package is currently in <strong>{packageData.status}</strong> status. Accomplishments can only be recorded once approved by the Project Director.
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 280px' }}>
                    <ErpFormField
                      label="Upload Progress Report (PDF / TXT)"
                      htmlFor="subcon-acc-file"
                      help="Optional — or enter itemized % directly."
                    >
                      <input
                        id="subcon-acc-file"
                        type="file"
                        onChange={(e) => setSimulatedFile(e.target.files?.[0] || null)}
                        className="erp-form-input"
                        style={{ padding: '7px 10px', height: 'auto' }}
                      />
                    </ErpFormField>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={handleOpenManualBreakdown}
                      disabled={aiAnalysisDone || (assignedBoqItems.length === 0 && !(Number(packageData.contractAmount) > 0))}
                      className="erp-btn erp-btn-secondary"
                    >
                      Enter Itemized %
                    </button>
                    <button
                      type="button"
                      onClick={handleSimulateAI}
                      disabled={isSimulatingAI || !simulatedFile || aiAnalysisDone}
                      className="erp-btn erp-btn-primary"
                    >
                      {isSimulatingAI ? 'Analyzing Document...' : 'Evaluate with AI'}
                    </button>
                  </div>
                </div>

                {aiAnalysisDone && (
                  <div className="erp-table-scroll" style={{ border: '1px solid var(--glass-border)', borderRadius: '10px' }}>
                    <table className="erp-table">
                      <thead>
                        <tr>
                          <th>BOQ Item</th>
                          <th style={{ textAlign: 'right' }}>Total Cost</th>
                          <th style={{ textAlign: 'right' }}>This Period %</th>
                          <th style={{ textAlign: 'right' }}>Accomplished Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {boqBreakdown.map((item: any) => (
                          <tr key={item.id}>
                            <td>{item.awardedBoqItem.description}</td>
                            <td style={{ textAlign: 'right' }}>{formatPhp(item.totalCost || 0)}</td>
                            <td style={{ textAlign: 'right' }}>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                value={item.thisPeriodPercent}
                                onChange={(e) => handleItemPercentChange(item.id, e.target.value)}
                                className="erp-form-input"
                                style={{ width: '96px', height: '32px', display: 'inline-block', textAlign: 'right', padding: '0 8px' }}
                              />{' '}
                              %
                            </td>
                            <td style={{ textAlign: 'right', color: '#34d399', fontWeight: 700 }}>
                              {formatPhp((item.totalCost || 0) * ((Number(item.thisPeriodPercent) || 0) / 100))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={3} style={{ textAlign: 'right' }}>
                            Weighted Overall %
                          </td>
                          <td style={{ textAlign: 'right', color: '#22d3ee', fontSize: '1rem' }}>
                            {calculatedOverallPercent.toFixed(2)}%
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}

                {aiAnalysisDone && (
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 280px' }}>
                      <ErpFormField label="Work Description (Optional)" htmlFor="subcon-acc-desc">
                        <input
                          id="subcon-acc-desc"
                          type="text"
                          value={accDesc}
                          onChange={(e) => setAccDesc(e.target.value)}
                          className="erp-form-input"
                          placeholder="e.g. June Progress Claim"
                        />
                      </ErpFormField>
                    </div>
                    <button
                      type="button"
                      onClick={handleCreateAccomplishment}
                      disabled={loading || calculatedOverallPercent <= 0}
                      className="erp-btn erp-btn-primary"
                    >
                      {loading ? 'Submitting...' : 'Submit Report'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </ErpFormSection>

          <ErpFormSection title="Accomplishment History" subtitle="Recorded physical progress claims and certification status.">
            {packageData.accomplishments.length === 0 ? (
              <div className="erp-state-box" style={{ padding: '20px' }}>
                <span className="erp-state-desc">No accomplishments recorded yet.</span>
              </div>
            ) : (
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Validation</th>
                      <th style={{ textAlign: 'right' }}>This Period</th>
                      <th style={{ textAlign: 'right' }}>Cumulative</th>
                      <th>Status / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {packageData.accomplishments.map((acc: any) => (
                      <tr key={acc.id}>
                        <td>{new Date(acc.createdAt).toLocaleDateString()}</td>
                        <td>{acc.workDescription}</td>
                        <td>
                          <a
                            href={`/subcontracting/progress-hub/report-viewer?id=${acc.id}`}
                            style={{ color: 'var(--accent-color)', textDecoration: 'underline', fontWeight: 600, fontSize: '0.82rem' }}
                          >
                            View AI Validation
                          </a>
                        </td>
                        <td style={{ textAlign: 'right', color: '#60a5fa', fontWeight: 700 }}>+{acc.currentPercent.toFixed(2)}%</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{acc.cumulativePercent.toFixed(2)}%</td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <ErpStatusBadge label={acc.status || 'FOR_REVIEW'} tone={inferStatusTone(acc.status || 'FOR_REVIEW')} size="xs" />
                            {acc.status !== 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() => handleApprove(acc.id)}
                                disabled={loading}
                                className="erp-btn erp-btn-primary erp-btn-xs"
                              >
                                Approve
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ErpFormSection>
        </>
      )}

      {/* TAB 2: BILLINGS */}
      {activeTab === 'billings' && (
        <>
          <ErpFormSection
            title="Create New Subcontract Billing"
            subtitle="Billings are strictly governed by approved cumulative physical accomplishments."
          >
            {!isApproved ? (
              <div className="erp-alert erp-alert-warning" role="alert">
                <div>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Subcontract Package Not Approved</strong>
                  <span>
                    This package is currently in <strong>{packageData.status}</strong> status. Billings can only be generated once approved.
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div style={{ width: '240px' }}>
                  <ErpFormField label="Gross Amount to Bill (PHP)" htmlFor="subcon-billing-gross">
                    <input
                      id="subcon-billing-gross"
                      type="number"
                      value={billingGross}
                      onChange={(e) => setBillingGross(parseFloat(e.target.value) || 0)}
                      className="erp-form-input"
                      max={maxBilleable > 0 ? maxBilleable : 0}
                      disabled={maxBilleable <= 0}
                    />
                  </ErpFormField>
                </div>

                <div style={{ flex: '1 1 260px', fontSize: '0.84rem' }}>
                  <div style={{ color: '#e2e8f0' }}>
                    <strong>Max Available from Progress:</strong>{' '}
                    <span style={{ color: '#34d399', fontWeight: 700 }}>{formatPhp(maxBilleable > 0 ? maxBilleable : 0)}</span>
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: '0.78rem', marginTop: '2px' }}>
                    Based on {totalApprovedPercent.toFixed(2)}% APPROVED cumulative accomplishment
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCreateBilling}
                  disabled={loading || billingGross <= 0 || billingGross > maxBilleable}
                  className="erp-btn erp-btn-primary"
                >
                  Generate Billing
                </button>
              </div>
            )}
          </ErpFormSection>

          <ErpFormSection title="Billing History" subtitle="Issued subcontractor progress billings, retention deductions, and endorsement status.">
            {packageData.billings.length === 0 ? (
              <div className="erp-state-box" style={{ padding: '20px' }}>
                <span className="erp-state-desc">No billings generated yet.</span>
              </div>
            ) : (
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Invoice No.</th>
                      <th>Date</th>
                      <th style={{ textAlign: 'right' }}>Gross Amount</th>
                      <th style={{ textAlign: 'right' }}>Retention ({packageData.retentionPct ?? 10}%)</th>
                      <th style={{ textAlign: 'right' }}>Net Payable</th>
                      <th>Status / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {packageData.billings.map((bill: any) => (
                      <tr key={bill.id}>
                        <td style={{ fontWeight: 700 }}>{bill.billingNumber}</td>
                        <td>{new Date(bill.createdAt).toLocaleDateString()}</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(bill.currentGross || 0)}</td>
                        <td style={{ textAlign: 'right', color: '#fca5a5' }}>-{formatPhp(bill.retentionDeduction || 0)}</td>
                        <td style={{ textAlign: 'right', color: '#34d399', fontWeight: 700 }}>{formatPhp(bill.netPayable || 0)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <ErpStatusBadge
                              label={
                                bill.status === 'APPROVED_FOR_PAYMENT' || bill.status === 'APPROVED' || bill.paymentStatus === 'PAID'
                                  ? 'APPROVED'
                                  : bill.status === 'FOR_VALIDATION'
                                    ? 'ENDORSED TO PD'
                                    : bill.status || 'DRAFT'
                              }
                              tone={inferStatusTone(bill.paymentStatus === 'PAID' ? 'PAID' : bill.status || 'DRAFT')}
                              size="xs"
                            />
                            {bill.status === 'DRAFT' && (
                              <button
                                type="button"
                                onClick={() => handleSubmitToPM(bill.id)}
                                disabled={loading}
                                className="erp-btn erp-btn-secondary erp-btn-xs"
                              >
                                Submit to PM
                              </button>
                            )}
                            {bill.status === 'SUBMITTED' && (
                              <button
                                type="button"
                                onClick={() => handleEndorseToPD(bill.id)}
                                disabled={loading}
                                className="erp-btn erp-btn-primary erp-btn-xs"
                              >
                                Endorse to PD
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ErpFormSection>
        </>
      )}

      {/* TAB 3: PAYMENTS */}
      {activeTab === 'payments' && (
        <>
          <ErpFormSection
            title="Pending Payment Requests"
            subtitle="Authorize check payment or bank transfer release for endorsed subcontractor billings."
          >
            {pendingPayments.length === 0 ? (
              <div className="erp-state-box" style={{ padding: '20px' }}>
                <span className="erp-state-desc">No endorsed billings waiting for payment approval.</span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {pendingPayments.map((bill: any) => (
                  <div
                    key={bill.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '12px',
                      padding: '16px',
                      borderRadius: '10px',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      background: 'rgba(245, 158, 11, 0.08)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#fde68a' }}>
                        Invoice: {bill.billingNumber}
                      </div>
                      <div style={{ color: '#cbd5e1', fontSize: '0.84rem', marginTop: '4px' }}>
                        Net Payable: <strong style={{ color: '#34d399' }}>{formatPhp(bill.netPayable || 0)}</strong>
                      </div>
                    </div>
                    <div>
                      {bill.status === 'APPROVED_FOR_PAYMENT' ? (
                        <ErpStatusBadge label="APPROVED FOR PAYMENT" tone="success" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleApprovePayment(bill.id)}
                          disabled={loading}
                          className="erp-btn erp-btn-primary erp-btn-sm"
                        >
                          Approve for Payment
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ErpFormSection>

          <ErpFormSection title="Payment History" subtitle="Settled subcontractor progress billings.">
            {completedPayments.length === 0 ? (
              <div className="erp-state-box" style={{ padding: '20px' }}>
                <span className="erp-state-desc">No completed payments yet.</span>
              </div>
            ) : (
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Invoice No.</th>
                      <th style={{ textAlign: 'right' }}>Amount Paid</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {completedPayments.map((bill: any) => (
                      <tr key={bill.id}>
                        <td style={{ fontWeight: 700 }}>{bill.billingNumber}</td>
                        <td style={{ textAlign: 'right', color: '#34d399', fontWeight: 700 }}>{formatPhp(bill.netPayable || 0)}</td>
                        <td>
                          <ErpStatusBadge label="PAID" tone="success" size="xs" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ErpFormSection>
        </>
      )}
    </div>
  );
}
