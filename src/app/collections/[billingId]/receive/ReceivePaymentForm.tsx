'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { processPaymentAction } from '@/app/actions/collectionActions';
import type { PaymentMethodType } from '@/lib/collections/types';
import { useNavigationHistory } from '@/components/navigation/NavigationHistoryProvider';
import {
  ErpFormLayout,
  ErpFormSection,
  ErpFormField,
  ErpFinancialSummaryCard,
  ErpFormActions,
  ErpConfirmDialog,
  ErpStatusBadge,
  formatPhp,
  inferStatusTone,
  type FinancialSummaryRow,
} from '@/components/erp';

const PAYMENT_METHOD_OPTIONS: Array<{ value: PaymentMethodType; label: string }> = [
  { value: 'BANK_TRANSFER', label: 'Bank Transfer / Wire' },
  { value: 'CHECK', label: 'Check' },
  { value: 'LAND_BANK_ADA', label: 'Land Bank ADA (LDDAP-ADA)' },
  { value: 'ONLINE_TRANSFER', label: 'Online Transfer (InstaPay / PESONet)' },
  { value: 'CASH', label: 'Cash' },
  { value: 'OTHER', label: 'Other' },
];

export interface ReceivePaymentFormProps {
  billingId: string;
  billingNumber: string;
  billingStatus: string;
  billingDateFormatted: string;
  projectName: string;
  contractNumber: string | null;
  clientName: string | null;
  grossBilled: number;
  retentionHeld: number;
  withholdingTax: number;
  advanceRecoupment: number;
  liquidatedDamages: number;
  backCharges: number;
  otherDeductions: number;
  netAmountDue: number;
  previousCollected: number;
  balance: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export default function ReceivePaymentForm({
  billingId,
  billingNumber,
  billingStatus,
  billingDateFormatted,
  projectName,
  contractNumber,
  clientName,
  grossBilled,
  retentionHeld,
  withholdingTax,
  advanceRecoupment,
  liquidatedDamages,
  backCharges,
  otherDeductions,
  netAmountDue,
  previousCollected,
  balance,
}: ReceivePaymentFormProps) {
  const router = useRouter();
  const { previousEntry, popAndResolvePrevious } = useNavigationHistory();
  const [paymentMode, setPaymentMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [amountInput, setAmountInput] = useState<string>(balance.toFixed(2));
  const [paymentDate, setPaymentDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('BANK_TRANSFER');
  const [bankOrCheckNumber, setBankOrCheckNumber] = useState<string>('');
  const [paymentReferenceNumber, setPaymentReferenceNumber] = useState<string>('');
  const [orNumber, setOrNumber] = useState<string>('');
  const [ewtCertificateReference, setEwtCertificateReference] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');

  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const parsedAmount = useMemo(() => {
    const n = parseFloat(amountInput);
    return Number.isFinite(n) ? round2(n) : 0;
  }, [amountInput]);

  const exceedsBalance = parsedAmount > round2(balance) + 0.009;
  const projectedRemaining = round2(Math.max(0, balance - Math.max(0, parsedAmount)));
  const willSettleInFull = parsedAmount > 0 && !exceedsBalance && projectedRemaining <= 0.009;

  const amountError = useMemo(() => {
    if (!amountInput.trim()) return 'Payment amount is required.';
    if (parsedAmount <= 0) return 'Enter a payment amount greater than PHP 0.00.';
    if (exceedsBalance) {
      return `Amount exceeds the outstanding balance of ${formatPhp(balance)}.`;
    }
    return null;
  }, [amountInput, parsedAmount, exceedsBalance, balance]);

  const methodLabel =
    PAYMENT_METHOD_OPTIONS.find((m) => m.value === paymentMethod)?.label || paymentMethod;

  const handleSelectMode = (mode: 'FULL' | 'PARTIAL') => {
    setPaymentMode(mode);
    setFormError(null);
    if (mode === 'FULL') {
      setAmountInput(balance.toFixed(2));
    } else if (parsedAmount >= balance - 0.009) {
      setAmountInput('');
    }
  };

  const handleAmountChange = (val: string) => {
    setAmountInput(val);
    setFormError(null);
    const n = parseFloat(val);
    if (Number.isFinite(n)) {
      setPaymentMode(Math.abs(round2(n) - round2(balance)) <= 0.009 ? 'FULL' : 'PARTIAL');
    }
  };

  const handleCancel = () => {
    const prev = popAndResolvePrevious();
    if (prev?.url) {
      router.push(prev.url);
    } else {
      router.push('/collections');
    }
  };

  const handleReviewClick = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    if (amountError) {
      setFormError(amountError);
      return;
    }
    if (!paymentDate) {
      setFormError('Payment date is required.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmPost = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setFormError(null);
    try {
      const formData = new FormData();
      formData.append('billingId', billingId);
      formData.append('amountPaid', parsedAmount.toFixed(2));
      formData.append('paymentDate', paymentDate);
      formData.append('paymentMethod', paymentMethod);
      formData.append('bankOrCheckNumber', bankOrCheckNumber.trim());
      formData.append('paymentReferenceNumber', paymentReferenceNumber.trim());
      formData.append('orNumber', orNumber.trim());
      formData.append('ewtCertificateReference', ewtCertificateReference.trim());
      formData.append('remarks', remarks.trim());

      const res = await processPaymentAction(formData);
      if (res.success) {
        setConfirmOpen(false);
        toast.success(`Payment of ${formatPhp(parsedAmount)} posted for ${billingNumber}.`);
        router.push('/collections');
        router.refresh();
      } else {
        setConfirmOpen(false);
        const errMsg = res.error || 'Failed to record payment.';
        setFormError(errMsg);
        toast.error(errMsg);
      }
    } catch {
      setConfirmOpen(false);
      const errMsg = 'An unexpected error occurred while posting the payment.';
      setFormError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const summaryRows: FinancialSummaryRow[] = [
    { label: 'Gross Billed Amount', value: formatPhp(grossBilled) },
    {
      label: 'Less: Retention Held',
      value: retentionHeld > 0 ? `−${formatPhp(retentionHeld)}` : formatPhp(0),
      tone: retentionHeld > 0 ? 'deduction' : 'muted',
    },
    {
      label: 'Less: Withholding Tax (WHT)',
      value: withholdingTax > 0 ? `−${formatPhp(withholdingTax)}` : formatPhp(0),
      tone: withholdingTax > 0 ? 'deduction' : 'muted',
    },
    ...(advanceRecoupment > 0
      ? [{ label: 'Less: Advance Recoupment', value: `−${formatPhp(advanceRecoupment)}`, tone: 'deduction' as const }]
      : []),
    ...(liquidatedDamages > 0
      ? [{ label: 'Less: Liquidated Damages', value: `−${formatPhp(liquidatedDamages)}`, tone: 'deduction' as const }]
      : []),
    ...(backCharges > 0
      ? [{ label: 'Less: Back Charges', value: `−${formatPhp(backCharges)}`, tone: 'deduction' as const }]
      : []),
    ...(otherDeductions > 0
      ? [{ label: 'Less: Other Deductions', value: `−${formatPhp(otherDeductions)}`, tone: 'deduction' as const }]
      : []),
    { label: 'Net Billed Amount (Collectible)', value: formatPhp(netAmountDue), bold: true, dividerBefore: true },
    {
      label: 'Previous Verified Collections',
      value: previousCollected > 0 ? `−${formatPhp(previousCollected)}` : formatPhp(0),
      tone: previousCollected > 0 ? 'positive' : 'muted',
    },
    {
      label: 'Outstanding Collectible Balance',
      value: formatPhp(balance),
      tone: 'warning',
      bold: true,
      dividerBefore: true,
    },
  ];

  const projectionRows: FinancialSummaryRow[] = [
    {
      label: 'Current Payment Amount',
      value: formatPhp(Math.max(0, parsedAmount)),
      tone: exceedsBalance ? 'danger' : 'accent',
    },
    {
      label: 'Projected Remaining Balance',
      value: exceedsBalance ? 'Exceeds Balance' : formatPhp(projectedRemaining),
      tone: exceedsBalance ? 'danger' : willSettleInFull ? 'positive' : 'warning',
      bold: true,
    },
  ];

  const summaryAside = (
    <ErpFinancialSummaryCard
      title="Billing & Balance Summary"
      subtitle="Authoritative live figures from billing ledger"
      statusLabel={billingStatus.replace(/_/g, ' ')}
      statusTone={inferStatusTone(billingStatus)}
      testId="receive-payment-summary-card"
      metaItems={[
        { label: 'Project', value: projectName },
        ...(contractNumber ? [{ label: 'Contract Ref', value: contractNumber }] : []),
        ...(clientName ? [{ label: 'Client', value: clientName }] : []),
        { label: 'Billing Ref', value: billingNumber },
        { label: 'Billing Date', value: billingDateFormatted },
      ]}
      rows={summaryRows}
      projectionRows={projectionRows}
      projectionNote={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
          <span style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Post-Collection Status</span>
          <ErpStatusBadge
            label={exceedsBalance ? 'OVERCOLLECTION BLOCKED' : willSettleInFull ? 'PAID IN FULL' : 'PARTIALLY PAID'}
            tone={exceedsBalance ? 'danger' : willSettleInFull ? 'success' : 'warning'}
            size="xs"
          />
        </div>
      }
    />
  );

  return (
    <>
      <ErpFormLayout aside={summaryAside} testId="receive-payment-layout">
        <form onSubmit={handleReviewClick} noValidate>
          <ErpFormSection
            title={`Payment Details — ${billingNumber}`}
            subtitle="Choose full or partial settlement, enter receipt and tax references, then review before posting."
            badge={paymentMode === 'FULL' ? 'FULL SETTLEMENT' : 'PARTIAL PAYMENT'}
            badgeTone={paymentMode === 'FULL' ? 'success' : 'info'}
            testId="receive-payment-form-card"
          >
            {formError && (
              <div className="erp-alert erp-alert-error" role="alert" data-testid="receive-payment-error">
                <strong>Validation Error:</strong> {formError}
              </div>
            )}

            {/* Full vs Partial Toggle */}
            <div className="erp-form-field">
              <span className="erp-form-label">Settlement Mode</span>
              <div className="erp-form-segment" role="group" aria-label="Payment settlement mode">
                <button
                  type="button"
                  className={`erp-form-segment-btn ${paymentMode === 'FULL' ? 'active' : ''}`}
                  onClick={() => handleSelectMode('FULL')}
                  data-testid="payment-mode-full"
                >
                  Full Payment ({formatPhp(balance)})
                </button>
                <button
                  type="button"
                  className={`erp-form-segment-btn ${paymentMode === 'PARTIAL' ? 'active' : ''}`}
                  onClick={() => handleSelectMode('PARTIAL')}
                  data-testid="payment-mode-partial"
                >
                  Partial Payment
                </button>
              </div>
            </div>

            {/* Core Payment Inputs */}
            <div className="erp-form-grid-2">
              <ErpFormField
                label="Amount Received (PHP)"
                htmlFor="amountPaid"
                required
                error={amountInput !== '' ? amountError : null}
                help={`Maximum collectible: ${formatPhp(balance)}`}
              >
                <input
                  id="amountPaid"
                  name="amountPaid"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={balance.toFixed(2)}
                  required
                  value={amountInput}
                  onChange={(e) => handleAmountChange(e.target.value)}
                  className={`erp-form-input ${amountError && amountInput !== '' ? 'erp-form-input-error' : ''}`}
                  placeholder="0.00"
                />
              </ErpFormField>

              <ErpFormField
                label="Payment Date"
                htmlFor="paymentDate"
                required
                help="Actual value date credited or received"
              >
                <input
                  id="paymentDate"
                  name="paymentDate"
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="erp-form-input"
                />
              </ErpFormField>

              <ErpFormField
                label="Payment Method"
                htmlFor="paymentMethod"
                required
                help="Supported OneSystemsERP collection channel"
              >
                <select
                  id="paymentMethod"
                  name="paymentMethod"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodType)}
                  className="erp-form-select"
                >
                  {PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </ErpFormField>

              <ErpFormField
                label="Bank / Check Number"
                htmlFor="bankOrCheckNumber"
                help="Issuing bank, account, or check number"
              >
                <input
                  id="bankOrCheckNumber"
                  name="bankOrCheckNumber"
                  type="text"
                  value={bankOrCheckNumber}
                  onChange={(e) => setBankOrCheckNumber(e.target.value)}
                  placeholder="e.g. BDO Check #123456"
                  className="erp-form-input"
                />
              </ErpFormField>

              <ErpFormField
                label="Payment Ref / Transaction Number"
                htmlFor="paymentReferenceNumber"
                help="Checked server-side for duplicate postings"
              >
                <input
                  id="paymentReferenceNumber"
                  name="paymentReferenceNumber"
                  type="text"
                  value={paymentReferenceNumber}
                  onChange={(e) => setPaymentReferenceNumber(e.target.value)}
                  placeholder="e.g. TXN-987654321"
                  className="erp-form-input"
                />
              </ErpFormField>

              <ErpFormField
                label="Official Receipt (OR) / Acknowledgment Ref"
                htmlFor="orNumber"
                help="Checked server-side for duplicate OR numbers"
              >
                <input
                  id="orNumber"
                  name="orNumber"
                  type="text"
                  value={orNumber}
                  onChange={(e) => setOrNumber(e.target.value)}
                  placeholder="e.g. OR-00123"
                  className="erp-form-input"
                />
              </ErpFormField>

              <ErpFormField
                label="Form 2307 (EWT) Certificate Ref"
                htmlFor="ewtCertificateReference"
                help="BIR 2307 reference if withheld by client"
                spanFull
              >
                <input
                  id="ewtCertificateReference"
                  name="ewtCertificateReference"
                  type="text"
                  value={ewtCertificateReference}
                  onChange={(e) => setEwtCertificateReference(e.target.value)}
                  placeholder="e.g. 2307-2026-Q4-001"
                  className="erp-form-input"
                />
              </ErpFormField>

              <ErpFormField
                label="Remarks / Supporting Information"
                htmlFor="remarks"
                spanFull
              >
                <textarea
                  id="remarks"
                  name="remarks"
                  rows={3}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Add deposit slip notes, clearance details, or supporting context..."
                  className="erp-form-textarea"
                />
              </ErpFormField>
            </div>

            <ErpFormActions align="between">
              <button
                type="button"
                onClick={handleCancel}
                className="erp-btn erp-btn-secondary"
                data-testid="receive-payment-cancel"
              >
                {previousEntry?.label ? `Cancel (Back to ${previousEntry.label})` : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || Boolean(amountError)}
                className="erp-btn erp-btn-primary"
                data-testid="receive-payment-review-btn"
              >
                Review &amp; Confirm Payment
              </button>
            </ErpFormActions>
          </ErpFormSection>
        </form>
      </ErpFormLayout>

      <ErpConfirmDialog
        open={confirmOpen}
        title="Confirm Client Collection Posting"
        subtitle="Review all financial figures and references carefully before recording this payment."
        confirmLabel="Confirm & Post Payment"
        cancelLabel="Back to Edit"
        busy={isSubmitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmPost}
        testId="receive-payment-confirm-dialog"
      >
        <div className="erp-summary-highlight">
          <div className="erp-summary-row">
            <span className="erp-summary-row-label">Project</span>
            <span style={{ color: '#f8fafc', fontWeight: 600, textAlign: 'right' }}>{projectName}</span>
          </div>
          <div className="erp-summary-row">
            <span className="erp-summary-row-label">Billing Statement</span>
            <span style={{ color: '#67e8f9', fontWeight: 700 }}>{billingNumber}</span>
          </div>
          <div className="erp-summary-row">
            <span className="erp-summary-row-label">Payment Date &amp; Method</span>
            <span style={{ color: '#e2e8f0', fontWeight: 600 }}>
              {paymentDate} · {methodLabel}
            </span>
          </div>
          {paymentReferenceNumber.trim() && (
            <div className="erp-summary-row">
              <span className="erp-summary-row-label">Transaction Reference</span>
              <span style={{ color: '#e2e8f0' }}>{paymentReferenceNumber.trim()}</span>
            </div>
          )}
          {orNumber.trim() && (
            <div className="erp-summary-row">
              <span className="erp-summary-row-label">Official Receipt (OR)</span>
              <span style={{ color: '#e2e8f0' }}>{orNumber.trim()}</span>
            </div>
          )}
          <div className="erp-summary-divider" />
          <div className="erp-summary-row">
            <span className="erp-summary-row-label" style={{ color: '#f8fafc', fontWeight: 700 }}>
              Amount to Post
            </span>
            <span className="erp-summary-row-value" style={{ color: '#34d399', fontSize: '1.05rem', fontWeight: 800 }}>
              {formatPhp(parsedAmount)}
            </span>
          </div>
          <div className="erp-summary-row">
            <span className="erp-summary-row-label">Projected Remaining Balance</span>
            <span className="erp-summary-row-value" style={{ color: willSettleInFull ? '#34d399' : '#fbbf24' }}>
              {formatPhp(projectedRemaining)} ({willSettleInFull ? 'PAID IN FULL' : 'PARTIALLY PAID'})
            </span>
          </div>
        </div>
        <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8', lineHeight: 1.45 }}>
          Posting will update the billing ledger, reconcile project Net Collectible Receivables (AR), and create an immutable audit entry.
        </p>
      </ErpConfirmDialog>
    </>
  );
}
