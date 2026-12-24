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
  parseAccomplishmentReport,
} from '@/app/actions/progressActions';
import { ErpTabBar, ErpFormSection, ErpFormField, ErpStatusBadge, inferStatusTone, formatPhp } from '@/components/erp';

export default function JobOrderProgressHub({ jobOrderData }: { jobOrderData: any }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'accomplishments' | 'billings' | 'payments'>('accomplishments');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Accomplishment State
  const [accDesc, setAccDesc] = useState('');
  const [currentPercent, setCurrentPercent] = useState<number>(0);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isSimulatingAI, setIsSimulatingAI] = useState(false);
  const [aiAnalysisDone, setAiAnalysisDone] = useState(false);

  const latestCumulative = jobOrderData.subcontractAccomplishments?.[0]?.cumulativePercent || 0;

  // Billing State
  const [billingGross, setBillingGross] = useState(0);
  const previousBilled = jobOrderData.subcontractBillings?.reduce((sum: number, b: any) => sum + (b.currentGross || 0), 0) || 0;

  const approvedAccomplishments = jobOrderData.subcontractAccomplishments?.filter((a: any) => a.status === 'APPROVED') || [];
  const totalApprovedPercent = approvedAccomplishments.reduce((sum: number, a: any) => sum + a.currentPercent, 0);
  const accomplishedValue = (totalApprovedPercent / 100) * jobOrderData.contractAmount;
  const maxBilleable = accomplishedValue - previousBilled;

  const isApproved = !['DRAFT', 'FOR_REVIEW', 'FOR_FINANCIAL_REVIEW', 'FOR_TECHNICAL_REVIEW'].includes(jobOrderData.status);

  useEffect(() => {
    if (maxBilleable > 0) {
      setBillingGross(maxBilleable);
    }
  }, [maxBilleable]);

  const handleSimulateAI = async () => {
    if (!uploadedFile) {
      setError('Please upload a file first.');
      return;
    }

    setIsSimulatingAI(true);
    setError('');

    try {
      const formData = new FormData();
      formData.append('file', uploadedFile);

      const res = await parseAccomplishmentReport(formData);

      if (res.success && res.percent !== undefined) {
        const extractedPercent = res.percent;
        const newCumulative = latestCumulative + extractedPercent;

        if (newCumulative > 100) {
          setCurrentPercent(100 - latestCumulative);
          setSuccessMsg(
            `AI detected ${extractedPercent}% accomplishment, capped at maximum allowable ${(100 - latestCumulative).toFixed(2)}% to prevent exceeding 100%.`
          );
        } else {
          setCurrentPercent(extractedPercent);
          setSuccessMsg(`AI evaluation complete! Extracted ${extractedPercent}% accomplishment from the document.`);
        }
        setAiAnalysisDone(true);
      } else {
        setError(res.error || 'Could not extract accomplishment percentage from the document.');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to process document.');
    } finally {
      setIsSimulatingAI(false);
    }
  };

  const handleCreateAccomplishment = async () => {
    setLoading(true);
    setError('');
    setSuccessMsg('');
    const newCumulative = latestCumulative + currentPercent;
    if (newCumulative > 100) {
      setError('Cumulative percent cannot exceed 100%');
      setLoading(false);
      return;
    }

    if (currentPercent <= 0) {
      setError('Accomplishment percent must be greater than 0%');
      setLoading(false);
      return;
    }

    const formData = new FormData();
    formData.append('jobOrderId', jobOrderData.id);
    formData.append('isJobOrder', 'true');
    formData.append('workDescription', accDesc || `Progress Claim: ${currentPercent}%`);
    formData.append('prevPercent', latestCumulative.toString());
    formData.append('currentPercent', currentPercent.toString());
    formData.append('cumulativePercent', newCumulative.toString());

    if (uploadedFile) {
      formData.append('file', uploadedFile);
    }

    const res = await createAccomplishment(formData);
    if (res.success) {
      setSuccessMsg('Accomplishment report submitted successfully.');
      setCurrentPercent(0);
      setAccDesc('');
      setUploadedFile(null);
      setAiAnalysisDone(false);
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
    const remaining = jobOrderData.contractAmount - totalGross;
    const retention = billingGross * 0.1;
    const netPayable = billingGross - retention;

    const res = await createBilling({
      projectId: jobOrderData.projectId,
      subcontractorId: jobOrderData.subcontractorId,
      jobOrderId: jobOrderData.id,
      isJobOrder: true,
      contractAmount: jobOrderData.contractAmount,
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
    const res = await approvePaymentRequest(billingId, jobOrderData.id, true);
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
    const res = await approveAccomplishment(id, jobOrderData.id, true);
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
    const res = await submitBillingToPM(id, jobOrderData.id, true);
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
    const res = await endorseBillingToPD(id, jobOrderData.id, true);
    if (res.success) {
      setSuccessMsg('Billing successfully endorsed to Project Director.');
      router.refresh();
    } else {
      setError(res.error || 'Failed to endorse billing');
    }
    setLoading(false);
  };

  const pendingPayments =
    jobOrderData.subcontractBillings?.filter((b: any) => b.paymentStatus !== 'PAID' && (b.status === 'FOR_VALIDATION' || b.status === 'APPROVED_FOR_PAYMENT')) || [];
  const completedPayments = jobOrderData.subcontractBillings?.filter((b: any) => b.paymentStatus === 'PAID') || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }} data-testid="job-order-progress-hub">
      <ErpTabBar
        ariaLabel="Job Order progress workflow tabs"
        activeTab={activeTab}
        onTabChange={(id) => {
          setActiveTab(id as 'accomplishments' | 'billings' | 'payments');
          setError('');
          setSuccessMsg('');
        }}
        tabs={[
          { id: 'accomplishments', label: '1. Accomplishments', badge: jobOrderData.subcontractAccomplishments?.length || 0 },
          { id: 'billings', label: '2. Billings', badge: jobOrderData.subcontractBillings?.length || 0 },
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
            subtitle="Record verified physical completion for this Job Order, optionally assisted by AI document parsing."
          >
            {!isApproved ? (
              <div className="erp-alert erp-alert-warning" role="alert">
                <div>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Job Order Not Approved</strong>
                  <span>
                    This job order is currently in <strong>{jobOrderData.status}</strong> status. Accomplishments can only be recorded once approved.
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="erp-form-grid-2">
                  <ErpFormField
                    label="Accomplished Percentage for this Period (%)"
                    htmlFor="jo-acc-pct"
                    help={`Max allowable: ${(100 - latestCumulative).toFixed(2)}% (Cumulative: ${latestCumulative.toFixed(2)}%)`}
                  >
                    <input
                      id="jo-acc-pct"
                      type="number"
                      value={currentPercent}
                      onChange={(e) => setCurrentPercent(parseFloat(e.target.value) || 0)}
                      max={100 - latestCumulative}
                      min={0}
                      step="0.01"
                      className="erp-form-input"
                    />
                  </ErpFormField>

                  <ErpFormField label="Supporting Document / Progress Claim (Optional)" htmlFor="jo-acc-file">
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <input
                        id="jo-acc-file"
                        type="file"
                        onChange={(e) => {
                          setUploadedFile(e.target.files?.[0] || null);
                          setAiAnalysisDone(false);
                        }}
                        className="erp-form-input"
                        style={{ flex: '1 1 180px', padding: '7px 10px', height: 'auto' }}
                      />
                      <button
                        type="button"
                        onClick={handleSimulateAI}
                        disabled={!uploadedFile || isSimulatingAI}
                        className="erp-btn erp-btn-secondary erp-btn-sm"
                      >
                        {isSimulatingAI ? 'Analyzing...' : 'Analyze with AI'}
                      </button>
                    </div>
                  </ErpFormField>
                </div>

                {aiAnalysisDone && (
                  <div className="erp-alert erp-alert-success">
                    <span>
                      <strong>AI Validation Successful:</strong> Extracted <strong>{currentPercent}%</strong> accomplishment from the uploaded document.
                    </span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 280px' }}>
                    <ErpFormField label="Work Description" htmlFor="jo-acc-desc">
                      <input
                        id="jo-acc-desc"
                        type="text"
                        value={accDesc}
                        onChange={(e) => setAccDesc(e.target.value)}
                        className="erp-form-input"
                        placeholder="e.g. 1st Progress Billing for June"
                      />
                    </ErpFormField>
                  </div>
                  <button
                    type="button"
                    onClick={handleCreateAccomplishment}
                    disabled={loading || currentPercent <= 0 || latestCumulative + currentPercent > 100}
                    className="erp-btn erp-btn-primary"
                  >
                    {loading ? 'Submitting...' : 'Submit Accomplishment'}
                  </button>
                </div>
              </div>
            )}
          </ErpFormSection>

          <ErpFormSection title="Accomplishment History" subtitle="Recorded physical progress claims and approval status.">
            {jobOrderData.subcontractAccomplishments?.length === 0 ? (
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
                      <th style={{ textAlign: 'right' }}>This Period</th>
                      <th style={{ textAlign: 'right' }}>Cumulative</th>
                      <th>Status / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobOrderData.subcontractAccomplishments?.map((acc: any) => (
                      <tr key={acc.id}>
                        <td>{new Date(acc.createdAt).toLocaleDateString()}</td>
                        <td>{acc.workDescription}</td>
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
            title="Create New Job Order Billing"
            subtitle="Billings are strictly generated from approved physical accomplishments."
          >
            {!isApproved ? (
              <div className="erp-alert erp-alert-warning" role="alert">
                <div>
                  <strong style={{ display: 'block', marginBottom: '4px' }}>Job Order Not Approved</strong>
                  <span>
                    This job order is currently in <strong>{jobOrderData.status}</strong> status. Billings can only be generated once approved.
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div style={{ width: '240px' }}>
                  <ErpFormField label="Gross Amount to Bill (PHP)" htmlFor="jo-billing-gross">
                    <input
                      id="jo-billing-gross"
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

          <ErpFormSection title="Billing History" subtitle="Issued billings, retention deductions, and approval progress.">
            {jobOrderData.subcontractBillings?.length === 0 ? (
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
                      <th style={{ textAlign: 'right' }}>Retention (10%)</th>
                      <th style={{ textAlign: 'right' }}>Net Payable</th>
                      <th>Status / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobOrderData.subcontractBillings?.map((bill: any) => (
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
            subtitle="Authorize check or bank transfer release for endorsed Job Order billings."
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

          <ErpFormSection title="Payment History" subtitle="Settled Job Order progress billings.">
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
