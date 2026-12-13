'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  BillingReceivableRow,
  Bir2307CertificateRecord,
  Bir2307Status,
  CollectionBillingType,
  CollectionsReportKey,
  CollectionsWorkspacePayload,
  PaymentClearanceStatus,
  PaymentMethodType,
  WithholdingTaxClassification,
} from '@/lib/collections/types';

type TabKey = 'overview' | 'billings' | 'record' | 'tax-retention' | 'reports';

const TAB_DEFS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: 'overview', label: '1. Collection Overview' },
  { key: 'billings', label: '2. Billings & Receivables' },
  { key: 'record', label: '3. Record Collection' },
  { key: 'tax-retention', label: '4. Tax Certificates & Retention' },
  { key: 'reports', label: '5. Reports & Reconciliation' },
];

const REPORT_DEFS: ReadonlyArray<{ key: CollectionsReportKey; label: string; desc: string }> = [
  { key: 'BILLING_COLLECTION_STATEMENT', label: '1. Project Billing & Collection Statement', desc: 'Gross billings, deductions, net collectible, cash collected & balances' },
  { key: 'STATEMENT_OF_ACCOUNTS', label: '2. Statement of Accounts', desc: 'Client/agency receivable summary with due dates & days past due' },
  { key: 'AR_AGING', label: '3. Accounts Receivable Aging Report', desc: 'Current, 1-30, 31-60, 61-90, and 90+ days open receivables' },
  { key: 'COLLECTION_FORECAST_CASHFLOW', label: '4. Collection Forecast & Cash Flow', desc: 'Expected vs actual monthly project cash inflows' },
  { key: 'WITHHOLDING_TAX_BIR_2307', label: '5. Withholding Tax & BIR Form 2307 Register', desc: 'EWT, Creditable VAT, verified credits & missing certificate monitor' },
  { key: 'RETENTION_REGISTER', label: '6. Retention Register', desc: 'Cumulative retention held, release conditions & settlement status' },
  { key: 'ADVANCE_RECOUPMENT', label: '7. Downpayment & Advance Recoupment', desc: 'Authorized advances, cash collected, recoupments & unrecouped balance' },
  { key: 'CONSOLIDATED_PROJECT_COLLECTIONS', label: '8. Consolidated Project Collections Report', desc: 'Complete contract-to-cash financial reconciliation summary' },
];

function fmtPhp(n: number): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(n || 0));
}

function statusBadgeClass(status: string): string {
  const u = String(status || '').toUpperCase();
  if (['FULLY_COLLECTED', 'PAID', 'POSTED', 'VERIFIED', 'UTILIZED', 'CLEARED', 'RELEASED_COLLECTED'].includes(u)) {
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  }
  if (['PARTIALLY_COLLECTED', 'PARTIALLY_PAID', 'PENDING_VERIFICATION', 'FOR_VERIFICATION', 'RECEIVED', 'CORRECTED', 'RELEASE_APPROVED'].includes(u)) {
    return 'bg-amber-100 text-amber-800 border-amber-200';
  }
  if (['OVERDUE', 'REVERSED', 'BOUNCED', 'DISPUTED', 'REJECTED', 'CANCELLED'].includes(u)) {
    return 'bg-rose-100 text-rose-800 border-rose-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export default function ProjectCollectionsClient({
  initialWorkspace,
  initialTab = 'overview',
  initialBillingId = null,
}: {
  initialWorkspace: CollectionsWorkspacePayload;
  initialTab?: string;
  initialBillingId?: string | null;
}) {
  const [workspace, setWorkspace] = useState<CollectionsWorkspacePayload>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<TabKey>(
    TAB_DEFS.some((t) => t.key === initialTab) ? (initialTab as TabKey) : 'overview'
  );
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Tab 2 Filters & Modals
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortField, setSortField] = useState<'billingDate' | 'dueDate' | 'outstandingRegularBalance' | 'grossApprovedBilling'>('billingDate');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [inspectBilling, setInspectBilling] = useState<BillingReceivableRow | null>(null);
  const [scheduleEditBilling, setScheduleEditBilling] = useState<BillingReceivableRow | null>(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editExpectedDate, setEditExpectedDate] = useState('');
  const [editRetCond, setEditRetCond] = useState('');
  const [editRetDate, setEditRetDate] = useState('');

  // Tab 3 Record Collection Form State
  const defaultProjectId = workspace.selectedProjectId || workspace.projects[0]?.id || '';
  const [recProjectId, setRecProjectId] = useState(defaultProjectId);
  const [allocations, setAllocations] = useState<
    Array<{
      billingId: string;
      amountPaid: string;
      applyDeductions: boolean;
      advanceRecoupment: string;
      retention: string;
      ewt: string;
      vatWithheld: string;
      otherDeductions: string;
    }>
  >(() => {
    const pre = initialBillingId
      ? workspace.billings.find((b) => b.id === initialBillingId)
      : workspace.billings.find((b) => ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(b.billingStatus) && b.outstandingRegularBalance > 0.009);
    return [
      {
        billingId: pre?.id || '',
        amountPaid: pre ? String(pre.outstandingRegularBalance) : '',
        applyDeductions: false,
        advanceRecoupment: pre ? String(pre.advanceRecoupment) : '0',
        retention: pre ? String(pre.retention) : '0',
        ewt: pre ? String(pre.creditableIncomeTaxWithheld) : '0',
        vatWithheld: pre ? String(pre.creditableVatWithheld) : '0',
        otherDeductions: pre ? String(pre.otherDeductions) : '0',
      },
    ];
  });
  const [collectionDate, setCollectionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('BANK_TRANSFER');
  const [paymentReferenceNumber, setPaymentReferenceNumber] = useState('');
  const [bankOrCheckNumber, setBankOrCheckNumber] = useState('');
  const [orNumber, setOrNumber] = useState('');
  const [clearanceStatus, setClearanceStatus] = useState<PaymentClearanceStatus>('CLEARED');
  const [approvalMode, setApprovalMode] = useState<'DRAFT' | 'FOR_VERIFICATION' | 'POSTED'>(
    workspace.actor.canVerifyCollection ? 'POSTED' : 'FOR_VERIFICATION'
  );
  const [bir2307Status, setBir2307Status] = useState<Bir2307Status>('PENDING');
  const [ewtCertRef, setEwtCertRef] = useState('');
  const [supportingDocName, setSupportingDocName] = useState('');
  const [remarks, setRemarks] = useState('');

  // Tab 4A BIR Form 2307 Form State
  const [certEditId, setCertEditId] = useState<string | null>(null);
  const [certProjectId, setCertProjectId] = useState(defaultProjectId);
  const [certRef, setCertRef] = useState('');
  const [certAgent, setCertAgent] = useState(workspace.projects[0]?.client || '');
  const [certPayorTin, setCertPayorTin] = useState('');
  const [certPayeeTin, setCertPayeeTin] = useState('');
  const [certBillingIds, setCertBillingIds] = useState<string[]>([]);
  const [certPeriod, setCertPeriod] = useState('Q4');
  const [certYear, setCertYear] = useState(String(new Date().getFullYear()));
  const [certStatus, setCertStatus] = useState<Bir2307Status>('RECEIVED');
  const [certUtilized, setCertUtilized] = useState('0');
  const [certDocName, setCertDocName] = useState('');
  const [certAmendReason, setCertAmendReason] = useState('');
  const [certLines, setCertLines] = useState<
    Array<{ atcCode: string; taxClassification: WithholdingTaxClassification; taxableBase: string; taxRate: string; taxWithheld: string }>
  >([
    { atcCode: 'WC120', taxClassification: 'EWT_INCOME_TAX', taxableBase: '1000000', taxRate: '2', taxWithheld: '20000' },
    { atcCode: 'WV010', taxClassification: 'CREDITABLE_VAT', taxableBase: '1000000', taxRate: '5', taxWithheld: '50000' },
  ]);

  // Tab 4A Tax Rule State
  const [showTaxRuleForm, setShowTaxRuleForm] = useState(false);
  const [ruleSector, setRuleSector] = useState<'GOVERNMENT' | 'PRIVATE' | 'CORPORATE'>('GOVERNMENT');
  const [ruleEwt, setRuleEwt] = useState('2');
  const [ruleVatWh, setRuleVatWh] = useState('5');
  const [ruleRet, setRuleRet] = useState('10');
  const [ruleAdv, setRuleAdv] = useState('15');
  const [ruleEffective, setRuleEffective] = useState(() => new Date().toISOString().slice(0, 10));

  // Tab 4B Retention Release Form State
  const [retReleaseProjectId, setRetReleaseProjectId] = useState(defaultProjectId);
  const [retReleaseAmount, setRetReleaseAmount] = useState('');
  const [retReleaseCondition, setRetReleaseCondition] = useState('Certificate of Final Acceptance Issued');

  // Tab 4C Advance Payment Form State
  const [advProjectId, setAdvProjectId] = useState(defaultProjectId);
  const [advType, setAdvType] = useState<'DOWNPAYMENT' | 'MOBILIZATION_ADVANCE'>('MOBILIZATION_ADVANCE');
  const [advGross, setAdvGross] = useState('');
  const [advEwt, setAdvEwt] = useState('0');
  const [advVat, setAdvVat] = useState('0');
  const [advApproveNow, setAdvApproveNow] = useState(workspace.actor.canVerifyCollection);

  // Tab 5 Reports State
  const [selectedReport, setSelectedReport] = useState<CollectionsReportKey>('BILLING_COLLECTION_STATEMENT');
  const [repClient, setRepClient] = useState('');

  async function reloadWorkspace(nextScope?: 'PROJECT' | 'COMPANY', nextProjectId?: string | null) {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      const s = nextScope ?? workspace.scope;
      const p = nextProjectId !== undefined ? nextProjectId : workspace.selectedProjectId;
      qs.set('scope', s);
      if (s === 'PROJECT' && p) qs.set('projectId', p);
      const res = await fetch(`/api/collections/workspace?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to refresh workspace');
      setWorkspace(data);
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to refresh collections.' });
    } finally {
      setBusy(false);
    }
  }

  async function postAction(action: string, payload: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/collections/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload, ...payload }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Action ${action} failed.`);
      }
      setBanner({ type: 'success', text: successMsg });
      await reloadWorkspace();
      return json.data;
    } catch (err: unknown) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Operation failed.' });
      return null;
    } finally {
      setBusy(false);
    }
  }

  const filteredBillings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workspace.billings
      .filter((b) => {
        if (typeFilter !== 'ALL' && b.billingType !== typeFilter) return false;
        if (statusFilter !== 'ALL' && b.collectionStatus !== statusFilter && b.billingStatus !== statusFilter) return false;
        if (dateFrom && b.billingDate < dateFrom) return false;
        if (dateTo && b.billingDate > dateTo) return false;
        if (q) {
          const hay = `${b.projectName} ${b.client} ${b.billingNumber} ${b.billingType} ${b.collectionStatus}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dir = sortDir === 'asc' ? 1 : -1;
        if (sortField === 'outstandingRegularBalance' || sortField === 'grossApprovedBilling') {
          return (a[sortField] - b[sortField]) * dir;
        }
        return a[sortField].localeCompare(b[sortField]) * dir;
      });
  }, [workspace.billings, searchQuery, typeFilter, statusFilter, dateFrom, dateTo, sortField, sortDir]);

  const collectibleBillingsForProject = useMemo(
    () =>
      workspace.billings.filter(
        (b) =>
          (!recProjectId || b.projectId === recProjectId) &&
          ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(b.billingStatus) &&
          b.outstandingRegularBalance > 0.009
      ),
    [workspace.billings, recProjectId]
  );

  function jumpToRecordCollection(billing: BillingReceivableRow) {
    setRecProjectId(billing.projectId);
    setAllocations([
      {
        billingId: billing.id,
        amountPaid: String(billing.outstandingRegularBalance),
        applyDeductions: false,
        advanceRecoupment: String(billing.advanceRecoupment),
        retention: String(billing.retention),
        ewt: String(billing.creditableIncomeTaxWithheld),
        vatWithheld: String(billing.creditableVatWithheld),
        otherDeductions: String(billing.otherDeductions),
      },
    ]);
    setActiveTab('record');
  }

  function jumpToUploadCert(billing: BillingReceivableRow) {
    setCertEditId(null);
    setCertProjectId(billing.projectId);
    setCertAgent(billing.client);
    setCertBillingIds([billing.id]);
    const lines: Array<{ atcCode: string; taxClassification: WithholdingTaxClassification; taxableBase: string; taxRate: string; taxWithheld: string }> = [];
    if (billing.creditableIncomeTaxWithheld > 0) {
      lines.push({
        atcCode: 'WC120',
        taxClassification: 'EWT_INCOME_TAX',
        taxableBase: String(billing.grossApprovedBilling),
        taxRate: billing.grossApprovedBilling > 0 ? String(((billing.creditableIncomeTaxWithheld / billing.grossApprovedBilling) * 100).toFixed(2)) : '2',
        taxWithheld: String(billing.creditableIncomeTaxWithheld),
      });
    }
    if (billing.creditableVatWithheld > 0) {
      lines.push({
        atcCode: 'WV010',
        taxClassification: 'CREDITABLE_VAT',
        taxableBase: String(billing.grossApprovedBilling),
        taxRate: billing.grossApprovedBilling > 0 ? String(((billing.creditableVatWithheld / billing.grossApprovedBilling) * 100).toFixed(2)) : '5',
        taxWithheld: String(billing.creditableVatWithheld),
      });
    }
    if (lines.length > 0) setCertLines(lines);
    setActiveTab('tax-retention');
  }

  function openEditCertificate(cert: Bir2307CertificateRecord) {
    setCertEditId(cert.id);
    setCertProjectId(cert.projectId);
    setCertRef(cert.certificateRef);
    setCertAgent(cert.withholdingAgent);
    setCertPayorTin(cert.payorTin);
    setCertPayeeTin(cert.payeeTin);
    setCertBillingIds([...cert.billingIds]);
    setCertPeriod(cert.taxableMonthOrQuarter);
    setCertYear(String(cert.taxableYear));
    setCertStatus(cert.verificationStatus);
    setCertUtilized(String(cert.utilizedAmount));
    setCertDocName(cert.uploadedDocumentName || '');
    setCertAmendReason('');
    setCertLines(
      cert.lines.map((l) => ({
        atcCode: l.atcCode,
        taxClassification: l.taxClassification,
        taxableBase: String(l.taxableBase),
        taxRate: String(l.taxRate),
        taxWithheld: String(l.taxWithheld),
      }))
    );
  }

  function buildExportUrl(format: 'xlsx' | 'pdf', reportKey: CollectionsReportKey = selectedReport) {
    const qs = new URLSearchParams();
    qs.set('report', reportKey);
    qs.set('format', format);
    qs.set('scope', workspace.scope);
    if (workspace.scope === 'PROJECT' && workspace.selectedProjectId) qs.set('projectId', workspace.selectedProjectId);
    if (dateFrom) qs.set('from', dateFrom);
    if (dateTo) qs.set('to', dateTo);
    if (typeFilter !== 'ALL') qs.set('billingType', typeFilter);
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);
    if (repClient.trim()) qs.set('client', repClient.trim());
    return `/api/collections/export?${qs.toString()}`;
  }

  const ov = workspace.overview;

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6 text-slate-900">
      {/* Header & Scope Controls */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Project Collections</h1>
          <p className="text-sm text-slate-600 mt-1">
            Simplified client receivables, cash collections, advances, retention, and BIR Form 2307 withholding tax control.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => reloadWorkspace('PROJECT', workspace.selectedProjectId || workspace.projects[0]?.id || null)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition ${
                workspace.scope === 'PROJECT' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Project View
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => reloadWorkspace('COMPANY', null)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition ${
                workspace.scope === 'COMPANY' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Company-Wide ({workspace.projects.length})
            </button>
          </div>
          {workspace.projects.length > 0 && (
            <select
              aria-label="Select Project"
              value={workspace.scope === 'COMPANY' ? 'ALL' : (workspace.selectedProjectId || workspace.projects[0]?.id || '')}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'ALL') reloadWorkspace('COMPANY', null);
                else {
                  setRecProjectId(v);
                  setCertProjectId(v);
                  setRetReleaseProjectId(v);
                  setAdvProjectId(v);
                  reloadWorkspace('PROJECT', v);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800"
            >
              <option value="ALL">All Authorized Projects</option>
              {workspace.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.client})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => reloadWorkspace()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {busy ? 'Syncing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="alert"
          className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="text-xs underline ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* Upstream Prerequisite Notices (Section 5: explicit, actionable, never misleading empty states) */}
      {workspace.prerequisiteNotices.length > 0 && (
        <div className="space-y-2">
          {workspace.prerequisiteNotices.map((n) => (
            <div
              key={n.code}
              className={`rounded-xl border px-4 py-3 text-sm flex flex-col md:flex-row md:items-center md:justify-between gap-2 ${
                n.severity === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-blue-50 border-blue-200 text-blue-900'
              }`}
            >
              <div>
                <span className="font-bold">{n.missingItem}</span>{' '}
                <span className="text-xs opacity-80">({n.originatingModule})</span>
                <p className="text-xs mt-0.5">{n.requiredTransaction}</p>
              </div>
              <Link
                href={n.actionHref}
                className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-semibold hover:opacity-90 shrink-0"
              >
                {n.authorizedAction} →
              </Link>
            </div>
          ))}
        </div>
      )}

      {/* Five Principal Tabs */}
      <nav aria-label="Project Collections Tabs" className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {TAB_DEFS.map((t) => (
          <button
            key={t.key}
            type="button"
            data-testid={`collections-tab-${t.key}`}
            onClick={() => setActiveTab(t.key)}
            className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition ${
              activeTab === t.key
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* ================================================================== */}
      {/* TAB 1 — COLLECTION OVERVIEW                                        */}
      {/* ================================================================== */}
      {activeTab === 'overview' && (
        <section className="space-y-6" data-testid="panel-overview">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiTile label="Original Contract Amount" value={fmtPhp(ov.originalContractAmount)} />
            <KpiTile label="Approved Variation Orders" value={fmtPhp(ov.approvedVariationOrders)} accent="text-indigo-700" />
            <KpiTile label="Revised Contract Amount" value={fmtPhp(ov.revisedContractAmount)} accent="text-slate-900" />
            <KpiTile label="Remaining Unbilled Contract Value" value={fmtPhp(ov.remainingUnbilledContractValue)} accent="text-slate-700" />

            <KpiTile label="Total Approved Progress Billings" value={fmtPhp(ov.totalApprovedProgressBillings)} accent="text-blue-700" />
            <KpiTile label="Total Downpayments & Advances Received" value={fmtPhp(ov.totalDownpaymentsAndAdvancesReceived)} accent="text-cyan-700" />
            <KpiTile label="Total Actual Cash Collections" value={fmtPhp(ov.totalActualCashCollections)} accent="text-emerald-700" />
            <KpiTile label="Remaining Unrecouped Advances" value={fmtPhp(ov.remainingUnrecoupedAdvances)} sub={`Recouped: ${fmtPhp(ov.totalAdvanceRecouped)}`} />

            <KpiTile label="Outstanding Regular Receivable" value={fmtPhp(ov.outstandingRegularReceivable)} accent="text-amber-700" sub={`${ov.openBillingsCount} open billing(s)`} />
            <KpiTile label="Outstanding Retention Receivable" value={fmtPhp(ov.outstandingRetentionReceivable)} accent="text-purple-700" />
            <KpiTile label="Expected Upcoming Collections" value={fmtPhp(ov.expectedUpcomingCollections)} accent="text-teal-700" />
            <KpiTile label="Overdue Collections" value={fmtPhp(ov.overdueCollections)} accent={ov.overdueCollections > 0 ? 'text-rose-700' : 'text-slate-600'} />

            <KpiTile label="Creditable Income Tax Withheld (EWT)" value={fmtPhp(ov.creditableIncomeTaxWithheld)} accent="text-sky-700" />
            <KpiTile label="Creditable VAT Withheld" value={fmtPhp(ov.creditableVatWithheld)} accent="text-sky-700" />
            <KpiTile
              label="Pending Withholding Tax Certificates"
              value={fmtPhp(ov.pendingWithholdingTaxCertificates)}
              accent={ov.pendingWithholdingTaxCertificates > 0 ? 'text-amber-700' : 'text-emerald-700'}
              sub={`Verified Credits: ${fmtPhp(ov.verifiedTaxCredits)}`}
            />
            <KpiTile
              label="Pending Verification Collections"
              value={String(ov.pendingVerificationCollectionsCount)}
              sub="Draft / For Finance Verification"
            />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Quick Actions</h2>
              <p className="text-xs text-slate-500">All figures above are automatically reconciled from authoritative Billings, Payments, Receipts & BIR 2307 entries.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setActiveTab('billings')} className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold">
                View Billings & Receivables
              </button>
              <button type="button" onClick={() => setActiveTab('record')} className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">
                + Record Collection
              </button>
              <button type="button" onClick={() => setActiveTab('tax-retention')} className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
                BIR 2307 / Retention / Advances
              </button>
              <button type="button" onClick={() => setActiveTab('reports')} className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold">
                Reports & Exports
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 2 — BILLINGS & RECEIVABLES                                     */}
      {/* ================================================================== */}
      {activeTab === 'billings' && (
        <section className="space-y-4" data-testid="panel-billings">
          <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-6 gap-3">
            <input
              type="text"
              placeholder="Search project, client, billing ref..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="md:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="ALL">All Billing Types</option>
              <option value="DOWNPAYMENT">Downpayment</option>
              <option value="MOBILIZATION_ADVANCE">Mobilization Advance</option>
              <option value="PROGRESS">Progress Billing</option>
              <option value="VARIATION_ORDER">Variation Order Billing</option>
              <option value="FINAL">Final Billing</option>
              <option value="RETENTION_RELEASE">Retention Release</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="ALL">All Statuses</option>
              <option value="UNAPPROVED">Unapproved / Draft</option>
              <option value="UNCOLLECTED">Uncollected</option>
              <option value="PARTIALLY_COLLECTED">Partially Collected</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="OVERDUE">Overdue</option>
              <option value="FULLY_COLLECTED">Fully Collected</option>
            </select>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" title="From Billing Date" />
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" title="To Billing Date" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>Showing <strong>{filteredBillings.length}</strong> billing record(s)</span>
            <div className="flex items-center gap-2">
              <span>Sort by:</span>
              <select value={sortField} onChange={(e) => setSortField(e.target.value as any)} className="rounded border border-slate-300 px-2 py-1 bg-white">
                <option value="billingDate">Billing Date</option>
                <option value="dueDate">Due Date</option>
                <option value="grossApprovedBilling">Gross Approved</option>
                <option value="outstandingRegularBalance">Outstanding Balance</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                className="rounded border border-slate-300 px-2 py-1 bg-white font-semibold"
              >
                {sortDir === 'desc' ? '↓ Desc' : '↑ Asc'}
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase">
                <tr>
                  <th className="px-3 py-3 text-left">Project</th>
                  <th className="px-3 py-3 text-left">Billing Ref</th>
                  <th className="px-3 py-3 text-left">Type</th>
                  <th className="px-3 py-3 text-left">Billing Date</th>
                  <th className="px-3 py-3 text-left">Due Date</th>
                  <th className="px-3 py-3 text-right">Gross Approved</th>
                  <th className="px-3 py-3 text-right">Deductions</th>
                  <th className="px-3 py-3 text-right">Net Collectible</th>
                  <th className="px-3 py-3 text-right">Cash Collected</th>
                  <th className="px-3 py-3 text-right">Outstanding</th>
                  <th className="px-3 py-3 text-left">Expected Date</th>
                  <th className="px-3 py-3 text-left">Status</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBillings.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="px-4 py-8 text-center text-slate-500">
                      No matching billings found. Use Tab 4C to record a Downpayment/Advance or generate an approved Progress Billing in your Project Workspace.
                    </td>
                  </tr>
                ) : (
                  filteredBillings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-3 py-3 font-medium text-slate-900">
                        <div>{b.projectName}</div>
                        <div className="text-[11px] text-slate-500">{b.client}</div>
                      </td>
                      <td className="px-3 py-3 font-semibold text-blue-700">{b.billingNumber}</td>
                      <td className="px-3 py-3">{b.billingType.replace(/_/g, ' ')}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{b.billingDate}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{b.dueDate}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">{fmtPhp(b.grossApprovedBilling)}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap text-slate-600">{fmtPhp(b.totalDeductions)}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap font-semibold">{fmtPhp(b.netCollectibleAmount)}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-semibold">{fmtPhp(b.actualCashCollected)}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap font-bold">{fmtPhp(b.outstandingRegularBalance)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{b.expectedCollectionDate || '-'}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusBadgeClass(b.collectionStatus)}`}>
                          {b.collectionStatus.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          <button type="button" onClick={() => setInspectBilling(b)} className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100">
                            View / History
                          </button>
                          {b.collectionStatus === 'UNAPPROVED' && workspace.actor.canVerifyCollection && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => postAction('APPROVE_BILLING', { projectId: b.projectId, billingId: b.id }, `Approved billing ${b.billingNumber}.`)}
                              className="px-2 py-1 rounded bg-blue-600 text-white font-semibold hover:bg-blue-700"
                            >
                              Approve
                            </button>
                          )}
                          {b.outstandingRegularBalance > 0.009 && ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(b.billingStatus) && (
                            <button type="button" onClick={() => jumpToRecordCollection(b)} className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700">
                              Record Collection
                            </button>
                          )}
                          {(b.creditableIncomeTaxWithheld > 0 || b.creditableVatWithheld > 0) && (
                            <button type="button" onClick={() => jumpToUploadCert(b)} className="px-2 py-1 rounded border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100">
                              Tax Cert
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setScheduleEditBilling(b);
                              setEditDueDate(b.dueDate);
                              setEditExpectedDate(b.expectedCollectionDate || b.dueDate);
                              setEditRetCond(b.retentionReleaseCondition || '');
                              setEditRetDate(b.expectedRetentionReleaseDate || '');
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100"
                          >
                            Expected Date
                          </button>
                          <a
                            href={buildExportUrl('pdf', 'STATEMENT_OF_ACCOUNTS')}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100"
                          >
                            Print
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Billing Detail & Collection History Drawer */}
          {inspectBilling && (
            <div className="bg-white rounded-xl border-2 border-slate-900 p-5 space-y-4">
              <div className="flex items-center justify-between border-b pb-3">
                <div>
                  <h3 className="text-lg font-bold">{inspectBilling.billingNumber} — {inspectBilling.projectName}</h3>
                  <p className="text-xs text-slate-500">Client: {inspectBilling.client} · Type: {inspectBilling.billingType} · BIR 2307: {inspectBilling.bir2307Status}</p>
                </div>
                <button type="button" onClick={() => setInspectBilling(null)} className="text-xs font-semibold px-3 py-1 rounded bg-slate-100">Close</button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
                <div className="p-2.5 bg-slate-50 rounded-lg"><div className="text-slate-500">Gross Approved</div><div className="font-bold">{fmtPhp(inspectBilling.grossApprovedBilling)}</div></div>
                <div className="p-2.5 bg-slate-50 rounded-lg"><div className="text-slate-500">Advance Recoupment</div><div className="font-bold">{fmtPhp(inspectBilling.advanceRecoupment)}</div></div>
                <div className="p-2.5 bg-slate-50 rounded-lg"><div className="text-slate-500">Retention</div><div className="font-bold">{fmtPhp(inspectBilling.retention)}</div></div>
                <div className="p-2.5 bg-slate-50 rounded-lg"><div className="text-slate-500">EWT (Income Tax)</div><div className="font-bold">{fmtPhp(inspectBilling.creditableIncomeTaxWithheld)}</div></div>
                <div className="p-2.5 bg-slate-50 rounded-lg"><div className="text-slate-500">Creditable VAT</div><div className="font-bold">{fmtPhp(inspectBilling.creditableVatWithheld)}</div></div>
                <div className="p-2.5 bg-emerald-50 rounded-lg"><div className="text-emerald-700">Net Collectible</div><div className="font-bold text-emerald-900">{fmtPhp(inspectBilling.netCollectibleAmount)}</div></div>
              </div>
              <div>
                <h4 className="text-xs font-bold uppercase text-slate-500 mb-2">Collection History ({inspectBilling.payments.length})</h4>
                {inspectBilling.payments.length === 0 ? (
                  <p className="text-xs text-slate-500">No payments recorded yet.</p>
                ) : (
                  <table className="min-w-full text-xs border border-slate-200">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="p-2 text-left">Date</th>
                        <th className="p-2 text-left">Method / Ref</th>
                        <th className="p-2 text-left">Receipt Ref</th>
                        <th className="p-2 text-right">Amount</th>
                        <th className="p-2 text-left">Approval</th>
                        <th className="p-2 text-left">Clearance</th>
                        <th className="p-2 text-left">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {inspectBilling.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="p-2">{p.paymentDate}</td>
                          <td className="p-2">{p.paymentMethod} · {p.paymentReferenceNumber || p.orNumber || '-'}</td>
                          <td className="p-2">{p.receiptReference || '-'}</td>
                          <td className="p-2 text-right font-semibold">{fmtPhp(p.amountPaid)}</td>
                          <td className="p-2">{p.approvalStatus}</td>
                          <td className="p-2">{p.clearanceStatus}</td>
                          <td className="p-2">{p.reversalReason || p.remarks || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* Update Expected Collection Date Modal */}
          {scheduleEditBilling && (
            <div className="bg-white rounded-xl border-2 border-blue-600 p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold">Update Dates & Retention Conditions — {scheduleEditBilling.billingNumber}</h3>
                <button type="button" onClick={() => setScheduleEditBilling(null)} className="text-xs underline">Cancel</button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-semibold">Due Date</span>
                  <input type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Expected Collection Date</span>
                  <input type="date" value={editExpectedDate} onChange={(e) => setEditExpectedDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Retention Release Condition</span>
                  <input type="text" value={editRetCond} onChange={(e) => setEditRetCond(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Expected Retention Release</span>
                  <input type="date" value={editRetDate} onChange={(e) => setEditRetDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                </label>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await postAction(
                    'UPDATE_BILLING_SCHEDULE',
                    {
                      projectId: scheduleEditBilling.projectId,
                      billingId: scheduleEditBilling.id,
                      dueDate: editDueDate,
                      expectedCollectionDate: editExpectedDate,
                      retentionReleaseCondition: editRetCond,
                      expectedRetentionReleaseDate: editRetDate || null,
                    },
                    `Updated schedule for ${scheduleEditBilling.billingNumber}.`
                  );
                  if (ok) setScheduleEditBilling(null);
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                Save Schedule Updates
              </button>
            </div>
          )}
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 3 — RECORD COLLECTION                                          */}
      {/* ================================================================== */}
      {activeTab === 'record' && (
        <section className="space-y-6" data-testid="panel-record">
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Record Client Collection</h2>
                <p className="text-xs text-slate-500">Supports full, partial, and multi-billing allocation in a single receipt. Missing BIR Form 2307 will not block recording valid cash receipts.</p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded bg-slate-100 text-slate-700">
                Workflow: Draft → For Verification → Posted
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-slate-700">Project</span>
                <select
                  value={recProjectId}
                  onChange={(e) => setRecProjectId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                >
                  {workspace.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.client}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-slate-700">Collection Date</span>
                <input type="date" value={collectionDate} onChange={(e) => setCollectionDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-slate-700">Submission / Approval Stage</span>
                <select value={approvalMode} onChange={(e) => setApprovalMode(e.target.value as any)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="DRAFT">Save as Draft</option>
                  <option value="FOR_VERIFICATION">Submit For Finance Verification</option>
                  {workspace.actor.canVerifyCollection && <option value="POSTED">Verify & Post Immediately</option>}
                </select>
              </label>
            </div>

            {/* Multi-billing Allocations */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase text-slate-600">Approved Billing Allocation(s)</h3>
                <button
                  type="button"
                  onClick={() =>
                    setAllocations((prev) => [
                      ...prev,
                      { billingId: '', amountPaid: '', applyDeductions: false, advanceRecoupment: '0', retention: '0', ewt: '0', vatWithheld: '0', otherDeductions: '0' },
                    ])
                  }
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  + Add Another Approved Billing (Multi-Billing Receipt)
                </button>
              </div>

              {allocations.map((alloc, idx) => {
                const selectedBilling = workspace.billings.find((b) => b.id === alloc.billingId);
                const enteredCash = Number(alloc.amountPaid || 0);
                const dedTotal = alloc.applyDeductions
                  ? Number(alloc.advanceRecoupment || 0) +
                    Number(alloc.retention || 0) +
                    Number(alloc.ewt || 0) +
                    Number(alloc.vatWithheld || 0) +
                    Number(alloc.otherDeductions || 0)
                  : selectedBilling?.totalDeductions ?? 0;
                const effectiveNet = alloc.applyDeductions && selectedBilling
                  ? Math.max(0, selectedBilling.grossApprovedBilling - dedTotal)
                  : selectedBilling?.netCollectibleAmount ?? 0;
                const remainingAfter = selectedBilling
                  ? Math.max(0, effectiveNet - selectedBilling.actualCashCollected - enteredCash)
                  : 0;

                return (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                      <label className="md:col-span-2 space-y-1">
                        <span className="font-semibold">Approved Billing</span>
                        <select
                          value={alloc.billingId}
                          onChange={(e) => {
                            const bid = e.target.value;
                            const found = workspace.billings.find((b) => b.id === bid);
                            setAllocations((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      billingId: bid,
                                      amountPaid: found ? String(found.outstandingRegularBalance) : '',
                                      advanceRecoupment: found ? String(found.advanceRecoupment) : '0',
                                      retention: found ? String(found.retention) : '0',
                                      ewt: found ? String(found.creditableIncomeTaxWithheld) : '0',
                                      vatWithheld: found ? String(found.creditableVatWithheld) : '0',
                                      otherDeductions: found ? String(found.otherDeductions) : '0',
                                    }
                                  : row
                              )
                            );
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-2"
                        >
                          <option value="">-- Select Approved Billing --</option>
                          {collectibleBillingsForProject.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.billingNumber} ({b.billingType}) — Bal: {fmtPhp(b.outstandingRegularBalance)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Actual Cash Received (PHP)</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={alloc.amountPaid}
                          onChange={(e) =>
                            setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, amountPaid: e.target.value } : r)))
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 font-semibold"
                        />
                      </label>
                      <div className="flex flex-col justify-between">
                        <div className="text-[11px] text-slate-600">
                          Net Collectible: <strong>{fmtPhp(effectiveNet)}</strong>
                          <br />
                          Resulting Balance: <strong className="text-emerald-700">{fmtPhp(remainingAfter)}</strong>
                        </div>
                        {allocations.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-rose-600 text-xs underline text-left"
                          >
                            Remove line
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedBilling && selectedBilling.actualCashCollected === 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-200">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={alloc.applyDeductions}
                            onChange={(e) =>
                              setAllocations((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, applyDeductions: e.target.checked } : r))
                              )
                            }
                          />
                          Record / adjust official deductions on this billing (applied ONCE — locked after first collection)
                        </label>
                        {alloc.applyDeductions && (
                          <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                            <label className="space-y-1">
                              <span>Advance Recoupment</span>
                              <input type="number" step="0.01" value={alloc.advanceRecoupment} onChange={(e) => setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, advanceRecoupment: e.target.value } : r)))} className="w-full rounded border px-2 py-1 bg-white" />
                            </label>
                            <label className="space-y-1">
                              <span>Retention</span>
                              <input type="number" step="0.01" value={alloc.retention} onChange={(e) => setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, retention: e.target.value } : r)))} className="w-full rounded border px-2 py-1 bg-white" />
                            </label>
                            <label className="space-y-1">
                              <span>Creditable EWT</span>
                              <input type="number" step="0.01" value={alloc.ewt} onChange={(e) => setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, ewt: e.target.value } : r)))} className="w-full rounded border px-2 py-1 bg-white" />
                            </label>
                            <label className="space-y-1">
                              <span>Creditable VAT</span>
                              <input type="number" step="0.01" value={alloc.vatWithheld} onChange={(e) => setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, vatWithheld: e.target.value } : r)))} className="w-full rounded border px-2 py-1 bg-white" />
                            </label>
                            <label className="space-y-1">
                              <span>Other Deductions</span>
                              <input type="number" step="0.01" value={alloc.otherDeductions} onChange={(e) => setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, otherDeductions: e.target.value } : r)))} className="w-full rounded border px-2 py-1 bg-white" />
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Payment & Tax Details */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
              <label className="space-y-1">
                <span className="font-semibold">Payment Method</span>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodType)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="LAND_BANK_ADA">LandBank ADA / LDDAP-ADA</option>
                  <option value="CHECK">Check</option>
                  <option value="ONLINE_TRANSFER">Online Transfer</option>
                  <option value="CASH">Cash</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Bank / Payment Ref No.</span>
                <input type="text" value={paymentReferenceNumber} onChange={(e) => setPaymentReferenceNumber(e.target.value)} placeholder="e.g. ADA-2026-001" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Check / Account Ref</span>
                <input type="text" value={bankOrCheckNumber} onChange={(e) => setBankOrCheckNumber(e.target.value)} placeholder="Check # or Bank" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Official Receipt (OR) No.</span>
                <input type="text" value={orNumber} onChange={(e) => setOrNumber(e.target.value)} placeholder="e.g. OR-10021" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>

              <label className="space-y-1">
                <span className="font-semibold">Payment Clearance Status</span>
                <select value={clearanceStatus} onChange={(e) => setClearanceStatus(e.target.value as PaymentClearanceStatus)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="CLEARED">Cleared</option>
                  <option value="PENDING_CLEARANCE">Pending Clearance</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">BIR Form 2307 Status</span>
                <select value={bir2307Status} onChange={(e) => setBir2307Status(e.target.value as Bir2307Status)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="PENDING">Pending Supporting Certificate</option>
                  <option value="RECEIVED">Certificate Received</option>
                  <option value="VERIFIED">Certificate Verified</option>
                  <option value="NOT_APPLICABLE">Not Applicable</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">BIR 2307 Ref (if available)</span>
                <input type="text" value={ewtCertRef} onChange={(e) => setEwtCertRef(e.target.value)} placeholder="Optional — record later in Tab 4A" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Supporting Document Ref</span>
                <input type="text" value={supportingDocName} onChange={(e) => setSupportingDocName(e.target.value)} placeholder="Deposit slip / Advice filename" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold">Remarks</span>
              <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Collection remarks..." className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={busy || !workspace.actor.canRecordCollection}
                onClick={async () => {
                  const res = await postAction(
                    'RECORD_COLLECTION',
                    {
                      projectId: recProjectId,
                      collectionDate,
                      paymentMethod,
                      paymentReferenceNumber,
                      bankOrCheckNumber,
                      orNumber,
                      clearanceStatus,
                      approvalMode,
                      bir2307Status,
                      ewtCertificateReference: ewtCertRef,
                      supportingDocName,
                      remarks,
                      allocations: allocations
                        .filter((a) => a.billingId && Number(a.amountPaid) > 0)
                        .map((a) => ({
                          billingId: a.billingId,
                          amountPaid: Number(a.amountPaid),
                          updateDeductionsOnce: a.applyDeductions
                            ? {
                                advanceRecoupment: Number(a.advanceRecoupment || 0),
                                retention: Number(a.retention || 0),
                                creditableIncomeTaxWithheld: Number(a.ewt || 0),
                                creditableVatWithheld: Number(a.vatWithheld || 0),
                                otherDeductions: Number(a.otherDeductions || 0),
                              }
                            : null,
                        })),
                    },
                    `Collection recorded (${approvalMode}).`
                  );
                  if (res) {
                    setPaymentReferenceNumber('');
                    setOrNumber('');
                    setRemarks('');
                  }
                }}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold disabled:opacity-50"
              >
                {approvalMode === 'POSTED' ? 'Record & Post Collection' : 'Save Collection Entry'}
              </button>
            </div>
          </div>

          {/* Finance Verification & Reversal Ledger */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <div className="px-5 py-3 border-b bg-slate-50 flex items-center justify-between">
              <h3 className="text-sm font-bold">Recorded Collections, Verification Queue & Audit Ledger</h3>
              <span className="text-xs text-slate-500">Posted entries cannot be deleted; use authorized Reversal/Bounce.</span>
            </div>
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-white text-slate-600 uppercase">
                <tr>
                  <th className="px-3 py-2.5 text-left">Date</th>
                  <th className="px-3 py-2.5 text-left">Project / Billing</th>
                  <th className="px-3 py-2.5 text-left">Receipt / Ref</th>
                  <th className="px-3 py-2.5 text-right">Cash Amount</th>
                  <th className="px-3 py-2.5 text-left">Approval</th>
                  <th className="px-3 py-2.5 text-left">Clearance</th>
                  <th className="px-3 py-2.5 text-left">BIR 2307</th>
                  <th className="px-3 py-2.5 text-right">Governance Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.payments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">No collection entries recorded yet.</td>
                  </tr>
                ) : (
                  workspace.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2.5">{p.paymentDate}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold">{p.billingNumber}</div>
                        <div className="text-[11px] text-slate-500">{p.projectName}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div>{p.receiptReference || p.paymentReferenceNumber || '-'}</div>
                        <div className="text-[11px] text-slate-500">{p.paymentMethod} {p.orNumber ? `· OR ${p.orNumber}` : ''}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold">{fmtPhp(p.amountPaid)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusBadgeClass(p.approvalStatus)}`}>
                          {p.approvalStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">{p.clearanceStatus}</td>
                      <td className="px-3 py-2.5">{p.bir2307Status}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        {workspace.actor.canVerifyCollection && ['DRAFT', 'FOR_VERIFICATION'].includes(p.approvalStatus) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAction(
                                'VERIFY_COLLECTION',
                                { projectId: p.projectId, paymentId: p.id, clearanceStatus: 'CLEARED' },
                                `Verified and posted collection ${p.paymentReferenceNumber || p.id}.`
                              )
                            }
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                          >
                            Verify & Post
                          </button>
                        )}
                        {workspace.actor.canVerifyCollection && p.approvalStatus !== 'REVERSED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const reason = window.prompt('Enter mandatory audit reason for reversal/bounced check:');
                              if (reason && reason.trim()) {
                                postAction(
                                  'REVERSE_COLLECTION',
                                  { projectId: p.projectId, paymentId: p.id, mode: 'REVERSED', reason: reason.trim() },
                                  `Reversed collection ${p.paymentReferenceNumber || p.id} with audit trail.`
                                );
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                          >
                            Reverse
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 4 — TAX CERTIFICATES & RETENTION (3 INTEGRATED SUB-REGISTERS)  */}
      {/* ================================================================== */}
      {activeTab === 'tax-retention' && (
        <section className="space-y-8" data-testid="panel-tax-retention">
          {/* 4A. Withholding Tax & BIR Form 2307 Register */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-bold">A. Withholding Tax & BIR Form 2307 Register</h2>
                <p className="text-xs text-slate-500">
                  Separately tracks Creditable Income Tax (EWT) and Creditable VAT Withheld. Supports multi-line & multi-billing certificates, amendment history, and missing-certificate monitoring.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTaxRuleForm((s) => !s)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
              >
                {showTaxRuleForm ? 'Hide Tax Rules' : 'Configurable Tax Rules'}
              </button>
            </div>

            {showTaxRuleForm && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-3 text-xs">
                <div className="font-bold text-slate-800">Finance-Approved Effective-Dated Withholding Tax & Retention Rules</div>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                  <select value={ruleSector} onChange={(e) => setRuleSector(e.target.value as any)} className="rounded border px-2 py-1.5 bg-white">
                    <option value="GOVERNMENT">Government</option>
                    <option value="PRIVATE">Private</option>
                    <option value="CORPORATE">Corporate</option>
                  </select>
                  <input type="number" step="0.1" value={ruleEwt} onChange={(e) => setRuleEwt(e.target.value)} placeholder="EWT %" className="rounded border px-2 py-1.5 bg-white" />
                  <input type="number" step="0.1" value={ruleVatWh} onChange={(e) => setRuleVatWh(e.target.value)} placeholder="VAT WH %" className="rounded border px-2 py-1.5 bg-white" />
                  <input type="number" step="0.1" value={ruleRet} onChange={(e) => setRuleRet(e.target.value)} placeholder="Retention %" className="rounded border px-2 py-1.5 bg-white" />
                  <input type="date" value={ruleEffective} onChange={(e) => setRuleEffective(e.target.value)} className="rounded border px-2 py-1.5 bg-white" />
                  <button
                    type="button"
                    disabled={busy || !workspace.actor.canManageTaxRules}
                    onClick={() =>
                      postAction(
                        'UPSERT_TAX_RULE',
                        {
                          projectId: certProjectId || defaultProjectId,
                          sectorType: ruleSector,
                          ewtRatePct: Number(ruleEwt),
                          creditableVatRatePct: Number(ruleVatWh),
                          retentionRatePct: Number(ruleRet),
                          advanceRecoupmentRatePct: Number(ruleAdv),
                          effectiveFrom: ruleEffective,
                        },
                        'Saved Finance-approved effective-dated tax rule.'
                      )
                    }
                    className="rounded bg-slate-900 text-white font-semibold px-3 py-1.5"
                  >
                    Save Rule
                  </button>
                </div>
                {workspace.taxRules.length > 0 && (
                  <div className="text-[11px] text-slate-600">
                    Active Rules: {workspace.taxRules.map((r) => `${r.sectorType} (EWT ${r.ewtRatePct}%, VAT WH ${r.creditableVatRatePct}%, eff. ${r.effectiveFrom})`).join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* Missing Certificates Monitor */}
            {workspace.missingCertificateBillings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs space-y-1">
                <div className="font-bold text-amber-900">Missing BIR Form 2307 Follow-Up ({workspace.missingCertificateBillings.length} billing(s))</div>
                {workspace.missingCertificateBillings.map((m) => (
                  <div key={m.billingId} className="flex flex-wrap justify-between gap-2 text-amber-800">
                    <span>{m.billingNumber} ({m.client}) — EWT {fmtPhp(m.ewtWithheld)} + VAT {fmtPhp(m.vatWithheld)}</span>
                    <span className="font-semibold">Pending Certificate: {fmtPhp(m.missingCertificateAmount)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Record / Verify / Amend BIR Form 2307 Form */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">{certEditId ? `Amend / Verify BIR Form 2307 (${certRef})` : 'Record BIR Form 2307 Certificate'}</span>
                {certEditId && (
                  <button type="button" onClick={() => setCertEditId(null)} className="underline text-slate-600">
                    New Certificate
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input type="text" placeholder="Certificate Ref *" value={certRef} onChange={(e) => setCertRef(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="text" placeholder="Withholding Agent / Agency *" value={certAgent} onChange={(e) => setCertAgent(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="text" placeholder="Payor TIN *" value={certPayorTin} onChange={(e) => setCertPayorTin(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="text" placeholder="Payee TIN *" value={certPayeeTin} onChange={(e) => setCertPayeeTin(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="text" placeholder="Taxable Month/Quarter (e.g. Q4)" value={certPeriod} onChange={(e) => setCertPeriod(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="number" placeholder="Taxable Year" value={certYear} onChange={(e) => setCertYear(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
                <select value={certStatus} onChange={(e) => setCertStatus(e.target.value as Bir2307Status)} className="rounded border px-2.5 py-1.5 bg-white">
                  <option value="PENDING">Pending</option>
                  <option value="RECEIVED">Received</option>
                  {workspace.actor.canVerifyCollection && <option value="VERIFIED">Verified</option>}
                  <option value="DISPUTED">Disputed</option>
                  {workspace.actor.canVerifyCollection && <option value="CORRECTED">Corrected</option>}
                  {workspace.actor.canVerifyCollection && <option value="UTILIZED">Utilized</option>}
                </select>
                <input type="text" placeholder="Uploaded Certificate File Ref" value={certDocName} onChange={(e) => setCertDocName(e.target.value)} className="rounded border px-2.5 py-1.5 bg-white" />
              </div>

              <div className="space-y-1">
                <div className="font-semibold text-slate-700">Linked Approved Billing(s) (select one or more)</div>
                <div className="flex flex-wrap gap-2">
                  {workspace.billings
                    .filter((b) => !certProjectId || b.projectId === certProjectId)
                    .map((b) => {
                      const checked = certBillingIds.includes(b.id);
                      return (
                        <label key={b.id} className="inline-flex items-center gap-1.5 bg-white border rounded px-2.5 py-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCertBillingIds((prev) =>
                                e.target.checked ? [...new Set([...prev, b.id])] : prev.filter((id) => id !== b.id)
                              )
                            }
                          />
                          <span>{b.billingNumber} (WHT {fmtPhp(b.creditableIncomeTaxWithheld + b.creditableVatWithheld)})</span>
                        </label>
                      );
                    })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-semibold">Tax Lines (ATC, Classification, Base, Rate %, Tax Withheld)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setCertLines((prev) => [
                        ...prev,
                        { atcCode: 'WC120', taxClassification: 'EWT_INCOME_TAX', taxableBase: '0', taxRate: '2', taxWithheld: '0' },
                      ])
                    }
                    className="text-blue-700 font-semibold hover:underline"
                  >
                    + Add Tax Line
                  </button>
                </div>
                {certLines.map((line, i) => (
                  <div key={i} className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    <input type="text" value={line.atcCode} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, atcCode: e.target.value } : r)))} placeholder="ATC" className="rounded border px-2 py-1 bg-white" />
                    <select value={line.taxClassification} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxClassification: e.target.value as WithholdingTaxClassification } : r)))} className="rounded border px-2 py-1 bg-white">
                      <option value="EWT_INCOME_TAX">Creditable Income Tax (EWT)</option>
                      <option value="CREDITABLE_VAT">Creditable VAT Withheld</option>
                      <option value="OTHER_WHT">Other WHT</option>
                    </select>
                    <input type="number" step="0.01" value={line.taxableBase} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxableBase: e.target.value } : r)))} placeholder="Taxable Base" className="rounded border px-2 py-1 bg-white" />
                    <input type="number" step="0.01" value={line.taxRate} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxRate: e.target.value } : r)))} placeholder="Rate %" className="rounded border px-2 py-1 bg-white" />
                    <input type="number" step="0.01" value={line.taxWithheld} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxWithheld: e.target.value } : r)))} placeholder="Tax Withheld" className="rounded border px-2 py-1 bg-white font-semibold" />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <input type="number" step="0.01" value={certUtilized} onChange={(e) => setCertUtilized(e.target.value)} placeholder="Utilized Tax Credit (PHP)" className="rounded border px-2.5 py-1.5 bg-white" />
                <input type="text" value={certAmendReason} onChange={(e) => setCertAmendReason(e.target.value)} placeholder="Verification / Amendment reason" className="rounded border px-2.5 py-1.5 bg-white" />
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await postAction(
                      'UPSERT_BIR_2307',
                      {
                        id: certEditId,
                        projectId: certProjectId || defaultProjectId,
                        certificateRef: certRef,
                        withholdingAgent: certAgent,
                        payorTin: certPayorTin,
                        payeeTin: certPayeeTin,
                        billingIds: certBillingIds,
                        taxableMonthOrQuarter: certPeriod,
                        taxableYear: Number(certYear),
                        lines: certLines.map((l) => ({
                          atcCode: l.atcCode,
                          taxClassification: l.taxClassification,
                          taxableBase: Number(l.taxableBase || 0),
                          taxRate: Number(l.taxRate || 0),
                          taxWithheld: Number(l.taxWithheld || 0),
                        })),
                        uploadedDocumentName: certDocName || null,
                        verificationStatus: certStatus,
                        utilizedAmount: Number(certUtilized || 0),
                        amendmentReason: certAmendReason || null,
                      },
                      `Saved BIR Form 2307 certificate ${certRef}.`
                    );
                    if (ok) {
                      setCertEditId(null);
                      setCertRef('');
                    }
                  }}
                  className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold px-4 py-2"
                >
                  {certEditId ? 'Save Certificate Amendment' : 'Register BIR Form 2307'}
                </button>
              </div>
            </div>

            {/* Registered Certificates Table */}
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Certificate Ref</th>
                    <th className="px-3 py-2 text-left">Withholding Agent & TIN</th>
                    <th className="px-3 py-2 text-left">Billings</th>
                    <th className="px-3 py-2 text-left">Period</th>
                    <th className="px-3 py-2 text-right">EWT</th>
                    <th className="px-3 py-2 text-right">VAT WH</th>
                    <th className="px-3 py-2 text-right">Remaining Credit</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {workspace.certificates.length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-5 text-center text-slate-500">No BIR Form 2307 certificates registered yet.</td></tr>
                  ) : (
                    workspace.certificates.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-semibold">{c.certificateRef}</td>
                        <td className="px-3 py-2">{c.withholdingAgent} <span className="text-slate-500">({c.payorTin})</span></td>
                        <td className="px-3 py-2">{(c.billingNumbers || c.billingIds).join(', ')}</td>
                        <td className="px-3 py-2">{c.taxableMonthOrQuarter} {c.taxableYear}</td>
                        <td className="px-3 py-2 text-right">{fmtPhp(c.ewtAmount)}</td>
                        <td className="px-3 py-2 text-right">{fmtPhp(c.vatWithheldAmount)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{fmtPhp(c.remainingCredit)}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusBadgeClass(c.verificationStatus)}`}>
                            {c.verificationStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button type="button" onClick={() => openEditCertificate(c)} className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100">
                            Verify / Amend
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 4B. Retention Register */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap justify-between items-center border-b pb-3 gap-2">
              <div>
                <h2 className="text-lg font-bold">B. Retention Register</h2>
                <p className="text-xs text-slate-500">Retention is tracked as a receivable — never treated as an expense or recognized as additional project revenue on release.</p>
              </div>
              <div className="text-xs font-semibold text-purple-900 bg-purple-50 border border-purple-200 px-3 py-1.5 rounded-lg">
                Outstanding Retention: {fmtPhp(workspace.retentionRegister.outstandingRetentionBalance)}
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <select value={retReleaseProjectId} onChange={(e) => setRetReleaseProjectId(e.target.value)} className="rounded border px-2.5 py-2 bg-white">
                {workspace.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input type="number" step="0.01" placeholder="Retention Release Amount (PHP)" value={retReleaseAmount} onChange={(e) => setRetReleaseAmount(e.target.value)} className="rounded border px-2.5 py-2 bg-white" />
              <input type="text" placeholder="Release Condition" value={retReleaseCondition} onChange={(e) => setRetReleaseCondition(e.target.value)} className="rounded border px-2.5 py-2 bg-white" />
              <button
                type="button"
                disabled={busy || !workspace.actor.canManageBillings}
                onClick={async () => {
                  const ok = await postAction(
                    'CREATE_SPECIAL_BILLING',
                    {
                      projectId: retReleaseProjectId || defaultProjectId,
                      billingType: 'RETENTION_RELEASE' as CollectionBillingType,
                      grossAmount: Number(retReleaseAmount),
                      retentionReleaseCondition: retReleaseCondition,
                      approveImmediately: workspace.actor.canVerifyCollection,
                    },
                    'Recorded Retention Release billing. Collect it in Tab 3 to settle retention receivable.'
                  );
                  if (ok) setRetReleaseAmount('');
                }}
                className="rounded-lg bg-purple-700 hover:bg-purple-800 text-white font-semibold px-4 py-2"
              >
                Record Retention Release
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Project</th>
                    <th className="px-3 py-2 text-left">Billing Ref</th>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-right">Retention Deducted</th>
                    <th className="px-3 py-2 text-left">Release Condition</th>
                    <th className="px-3 py-2 text-left">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {workspace.retentionRegister.entries.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-5 text-center text-slate-500">No retention deductions recorded yet.</td></tr>
                  ) : (
                    workspace.retentionRegister.entries.map((r) => (
                      <tr key={r.billingId}>
                        <td className="px-3 py-2 font-medium">{r.projectName}</td>
                        <td className="px-3 py-2 font-semibold">{r.billingNumber}</td>
                        <td className="px-3 py-2">{r.billingDate}</td>
                        <td className="px-3 py-2 text-right font-semibold">{fmtPhp(r.retentionDeducted)}</td>
                        <td className="px-3 py-2">{r.releaseCondition || '-'}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusBadgeClass(r.status)}`}>{r.status}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 4C. Downpayment & Advance Recoupment Register */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap justify-between items-center border-b pb-3 gap-2">
              <div>
                <h2 className="text-lg font-bold">C. Downpayment & Advance Recoupment Register</h2>
                <p className="text-xs text-slate-500">Tracks mobilization advances & downpayments separately from progress revenue and caps recoupments at the unrecouped balance.</p>
              </div>
              <div className="text-xs font-semibold text-cyan-900 bg-cyan-50 border border-cyan-200 px-3 py-1.5 rounded-lg">
                Unrecouped Balance: {fmtPhp(workspace.advanceRegister.remainingUnrecoupedBalance)}
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-6 gap-2 text-xs">
              <select value={advProjectId} onChange={(e) => setAdvProjectId(e.target.value)} className="rounded border px-2 py-2 bg-white">
                {workspace.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={advType} onChange={(e) => setAdvType(e.target.value as any)} className="rounded border px-2 py-2 bg-white">
                <option value="MOBILIZATION_ADVANCE">Mobilization Advance</option>
                <option value="DOWNPAYMENT">Downpayment</option>
              </select>
              <input type="number" step="0.01" placeholder="Gross Advance (PHP)" value={advGross} onChange={(e) => setAdvGross(e.target.value)} className="rounded border px-2 py-2 bg-white" />
              <input type="number" step="0.01" placeholder="EWT Withheld" value={advEwt} onChange={(e) => setAdvEwt(e.target.value)} className="rounded border px-2 py-2 bg-white" />
              <input type="number" step="0.01" placeholder="VAT Withheld" value={advVat} onChange={(e) => setAdvVat(e.target.value)} className="rounded border px-2 py-2 bg-white" />
              <button
                type="button"
                disabled={busy || !workspace.actor.canManageBillings}
                onClick={async () => {
                  const ok = await postAction(
                    'CREATE_SPECIAL_BILLING',
                    {
                      projectId: advProjectId || defaultProjectId,
                      billingType: advType,
                      grossAmount: Number(advGross),
                      creditableIncomeTaxWithheld: Number(advEwt || 0),
                      creditableVatWithheld: Number(advVat || 0),
                      approveImmediately: advApproveNow && workspace.actor.canVerifyCollection,
                    },
                    `Created ${advType.replace(/_/g, ' ')} request.`
                  );
                  if (ok) setAdvGross('');
                }}
                className="rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white font-semibold px-3 py-2"
              >
                + Record Advance
              </button>
            </div>
            {workspace.actor.canVerifyCollection && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={advApproveNow} onChange={(e) => setAdvApproveNow(e.target.checked)} />
                Approve advance payment request immediately (authorized approver)
              </label>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border rounded-lg p-3">
                <div className="font-bold mb-2">Advances Issued & Collected ({workspace.advanceRegister.advanceBillings.length})</div>
                {workspace.advanceRegister.advanceBillings.length === 0 ? (
                  <p className="text-slate-500">No advance payment billings recorded.</p>
                ) : (
                  workspace.advanceRegister.advanceBillings.map((a) => (
                    <div key={a.billingId} className="flex justify-between py-1.5 border-b last:border-0">
                      <span><strong>{a.billingNumber}</strong> ({a.billingDate})</span>
                      <span>Collected: <strong className="text-emerald-700">{fmtPhp(a.actualAdvanceCollected)}</strong> / {fmtPhp(a.grossAdvanceAmount)}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="border rounded-lg p-3">
                <div className="font-bold mb-2">Advance Recoupments Applied ({workspace.advanceRegister.recoupments.length})</div>
                {workspace.advanceRegister.recoupments.length === 0 ? (
                  <p className="text-slate-500">No advance recoupments recorded yet.</p>
                ) : (
                  workspace.advanceRegister.recoupments.map((r) => (
                    <div key={r.billingId} className="flex justify-between py-1.5 border-b last:border-0">
                      <span><strong>{r.billingNumber}</strong> ({r.billingDate})</span>
                      <span className="font-semibold text-amber-800">-{fmtPhp(r.recoupmentAmount)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 5 — REPORTS & RECONCILIATION (ALL 8 ESSENTIAL REPORTS)         */}
      {/* ================================================================== */}
      {activeTab === 'reports' && (
        <section className="space-y-5" data-testid="panel-reports">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {REPORT_DEFS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setSelectedReport(r.key)}
                className={`text-left p-4 rounded-xl border transition ${
                  selectedReport === r.key
                    ? 'border-slate-900 bg-slate-900 text-white shadow'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-900'
                }`}
              >
                <div className="text-xs font-bold">{r.label}</div>
                <div className={`text-[11px] mt-1 ${selectedReport === r.key ? 'text-slate-300' : 'text-slate-500'}`}>
                  {r.desc}
                </div>
              </button>
            ))}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
              <div>
                <h2 className="text-base font-bold">{REPORT_DEFS.find((r) => r.key === selectedReport)?.label}</h2>
                <p className="text-xs text-slate-500">
                  Reconciled directly from authoritative posted records. Internal tax schedules require Finance validation prior to official BIR filing.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Filter client/agency..."
                  value={repClient}
                  onChange={(e) => setRepClient(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button type="button" onClick={() => window.print()} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50">
                  Print
                </button>
                <a href={buildExportUrl('xlsx')} className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold">
                  Export Excel (.xlsx)
                </a>
                <a href={buildExportUrl('pdf')} className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold">
                  Export PDF
                </a>
              </div>
            </div>

            {/* Live Reconciled Preview Snapshot */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50"><div className="text-slate-500">Aging Current</div><div className="font-bold">{fmtPhp(workspace.aging.current)}</div></div>
              <div className="p-3 rounded-lg bg-slate-50"><div className="text-slate-500">1–30 Days</div><div className="font-bold">{fmtPhp(workspace.aging.days1to30)}</div></div>
              <div className="p-3 rounded-lg bg-slate-50"><div className="text-slate-500">31–60 Days</div><div className="font-bold">{fmtPhp(workspace.aging.days31to60)}</div></div>
              <div className="p-3 rounded-lg bg-slate-50"><div className="text-slate-500">61–90 Days</div><div className="font-bold">{fmtPhp(workspace.aging.days61to90)}</div></div>
              <div className="p-3 rounded-lg bg-rose-50"><div className="text-rose-700">90+ Days</div><div className="font-bold text-rose-900">{fmtPhp(workspace.aging.over90)}</div></div>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Period (YYYY-MM)</th>
                    <th className="px-3 py-2 text-right">Open Billings</th>
                    <th className="px-3 py-2 text-right">Expected Collections</th>
                    <th className="px-3 py-2 text-right">Actual Cash Collected</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {workspace.cashFlowForecast.length === 0 ? (
                    <tr><td colSpan={4} className="px-4 py-4 text-center text-slate-500">No cash flow forecast periods yet.</td></tr>
                  ) : (
                    workspace.cashFlowForecast.map((row) => (
                      <tr key={row.periodMonth}>
                        <td className="px-3 py-2 font-semibold">{row.periodMonth}</td>
                        <td className="px-3 py-2 text-right">{row.billingsCount}</td>
                        <td className="px-3 py-2 text-right">{fmtPhp(row.expectedCollections)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">{fmtPhp(row.actualCashCollected)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function KpiTile({ label, value, accent = 'text-slate-900', sub }: { label: string; value: string; accent?: string; sub?: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`text-xl font-bold mt-1 ${accent}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-1">{sub}</div>}
    </div>
  );
}
