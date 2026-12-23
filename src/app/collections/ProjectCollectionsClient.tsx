'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import styles from './collections.module.css';
import { buildCollectionReportTable } from '@/lib/collections/report-table';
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

type TabKey = 'overview' | 'billings' | 'collections' | 'deductions' | 'reports';
type CollectionsSubTab = 'register' | 'new';
type DeductionsSubTab = 'tax' | 'retention' | 'advances';

const TAB_DEFS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'billings', label: 'Billings & Receivables' },
  { key: 'collections', label: 'Collections' },
  { key: 'deductions', label: 'Deductions & Credits' },
  { key: 'reports', label: 'Reports' },
];

const REPORT_DEFS: ReadonlyArray<{ key: CollectionsReportKey; label: string; desc: string }> = [
  { key: 'BILLING_COLLECTION_STATEMENT', label: '1. Billing & Collection Statement', desc: 'Approved billings, deductions, net collectible, cash & balances' },
  { key: 'STATEMENT_OF_ACCOUNTS', label: '2. Statement of Accounts', desc: 'Client/agency receivable balances with due dates & days past due' },
  { key: 'AR_AGING', label: '3. Accounts Receivable Aging', desc: 'Current, 1–30, 31–60, 61–90, and 90+ days open receivables' },
  { key: 'COLLECTION_FORECAST_CASHFLOW', label: '4. Collection Forecast & Cash Flow', desc: 'Expected vs actual monthly project cash inflows' },
  { key: 'WITHHOLDING_TAX_BIR_2307', label: '5. Withholding Tax & BIR 2307', desc: 'EWT, Creditable VAT, verified credits & missing certificates' },
  { key: 'RETENTION_REGISTER', label: '6. Retention Register', desc: 'Cumulative retention held, release conditions & settlement' },
  { key: 'ADVANCE_RECOUPMENT', label: '7. Downpayment & Advances', desc: 'Authorized advances, cash collected, recoupments & balance' },
  { key: 'CONSOLIDATED_PROJECT_COLLECTIONS', label: '8. Consolidated Collections', desc: 'Contract-to-cash financial reconciliation summary' },
];

function resolveInitialTab(raw?: string | null): TabKey {
  const norm = String(raw || 'overview').toLowerCase().trim();
  if (norm === 'billings') return 'billings';
  if (norm === 'collections' || norm === 'record') return 'collections';
  if (norm === 'deductions' || norm === 'tax-retention') return 'deductions';
  if (norm === 'reports') return 'reports';
  return 'overview';
}

function fmtPhp(n: number): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(n || 0));
}

function badgeTone(status: string): string {
  const u = String(status || '').toUpperCase();
  if (['FULLY_COLLECTED', 'PAID', 'POSTED', 'VERIFIED', 'UTILIZED', 'CLEARED', 'RELEASED_COLLECTED'].includes(u)) {
    return `${styles.badge} ${styles.badgeSuccess}`;
  }
  if (['PARTIALLY_COLLECTED', 'PARTIALLY_PAID', 'PENDING_VERIFICATION', 'FOR_VERIFICATION', 'PENDING_CLEARANCE', 'RECEIVED', 'CORRECTED', 'RELEASE_APPROVED'].includes(u)) {
    return `${styles.badge} ${styles.badgeWarn}`;
  }
  if (['OVERDUE', 'REVERSED', 'BOUNCED', 'DISPUTED', 'REJECTED', 'CANCELLED'].includes(u)) {
    return `${styles.badge} ${styles.badgeDanger}`;
  }
  return `${styles.badge} ${styles.badgeNeutral}`;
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
  const [activeTab, setActiveTab] = useState<TabKey>(() => resolveInitialTab(initialTab));
  const [collectionsSubTab, setCollectionsSubTab] = useState<CollectionsSubTab>(
    initialTab === 'record' || initialBillingId ? 'new' : 'register'
  );
  const [deductionsSubTab, setDeductionsSubTab] = useState<DeductionsSubTab>('tax');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Tab 2: Billings Filters, Sort, Pagination, Drawer & Schedule Modal
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortField, setSortField] = useState<'billingDate' | 'dueDate' | 'outstandingRegularBalance' | 'netCollectibleAmount'>('billingDate');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [pageIdx, setPageIdx] = useState(1);
  const PAGE_SIZE = 10;
  const [inspectBilling, setInspectBilling] = useState<BillingReceivableRow | null>(null);
  const [scheduleEditBilling, setScheduleEditBilling] = useState<BillingReceivableRow | null>(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editExpectedDate, setEditExpectedDate] = useState('');
  const [editRetCond, setEditRetCond] = useState('');
  const [editRetDate, setEditRetDate] = useState('');

  // Tab 3A: Collection Register Filters & Reversal Modal
  const [regSearch, setRegSearch] = useState('');
  const [regStatus, setRegStatus] = useState('ALL');
  const [reverseTarget, setReverseTarget] = useState<{ id: string; projectId: string; label: string } | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Tab 3B: New Collection 3-Step Form State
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
      : workspace.billings.find(
          (b) => ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(b.billingStatus) && b.outstandingRegularBalance > 0.009
        );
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

  // Tab 4A: BIR Form 2307 Form State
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

  // Tax Rules Drawer
  const [showTaxRuleForm, setShowTaxRuleForm] = useState(false);
  const [ruleSector, setRuleSector] = useState<'GOVERNMENT' | 'PRIVATE' | 'CORPORATE'>('GOVERNMENT');
  const [ruleEwt, setRuleEwt] = useState('2');
  const [ruleVatWh, setRuleVatWh] = useState('5');
  const [ruleRet, setRuleRet] = useState('10');
  const [ruleAdv, setRuleAdv] = useState('15');
  const [ruleEffective, setRuleEffective] = useState(() => new Date().toISOString().slice(0, 10));

  // Tab 4B: Retention Release Form State
  const [retReleaseProjectId, setRetReleaseProjectId] = useState(defaultProjectId);
  const [retReleaseAmount, setRetReleaseAmount] = useState('');
  const [retReleaseCondition, setRetReleaseCondition] = useState('Certificate of Final Acceptance Issued');

  // Advances & Recoupment Form State
  const [advProjectId, setAdvProjectId] = useState(defaultProjectId);
  const [advType, setAdvType] = useState<'DOWNPAYMENT' | 'MOBILIZATION_ADVANCE'>('MOBILIZATION_ADVANCE');
  const [advGross, setAdvGross] = useState('');
  const [advEwt, setAdvEwt] = useState('0');
  const [advVat, setAdvVat] = useState('0');
  const [advApproveNow, setAdvApproveNow] = useState(workspace.actor.canVerifyCollection);

  // Tab 5: Reports State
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

  const activeProject = useMemo(() => {
    if (workspace.scope === 'COMPANY') return null;
    return workspace.projects.find((p) => p.id === workspace.selectedProjectId) || workspace.projects[0] || null;
  }, [workspace.projects, workspace.scope, workspace.selectedProjectId]);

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
        if (sortField === 'outstandingRegularBalance' || sortField === 'netCollectibleAmount') {
          return (a[sortField] - b[sortField]) * dir;
        }
        return a[sortField].localeCompare(b[sortField]) * dir;
      });
  }, [workspace.billings, searchQuery, typeFilter, statusFilter, dateFrom, dateTo, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredBillings.length / PAGE_SIZE));
  const pagedBillings = filteredBillings.slice((pageIdx - 1) * PAGE_SIZE, pageIdx * PAGE_SIZE);

  const filteredPayments = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return workspace.payments.filter((p) => {
      if (regStatus !== 'ALL' && p.approvalStatus !== regStatus && p.clearanceStatus !== regStatus) return false;
      if (q) {
        const hay = `${p.billingNumber} ${p.projectName} ${p.paymentReferenceNumber || ''} ${p.orNumber || ''} ${p.receiptReference || ''} ${p.paymentMethod}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workspace.payments, regSearch, regStatus]);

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

  const reportSpec = useMemo(
    () =>
      buildCollectionReportTable(workspace, selectedReport, {
        from: dateFrom || null,
        to: dateTo || null,
        billingType: typeFilter !== 'ALL' ? typeFilter : null,
        status: statusFilter !== 'ALL' ? statusFilter : null,
        client: repClient.trim() || null,
      }),
    [workspace, selectedReport, dateFrom, dateTo, typeFilter, statusFilter, repClient]
  );

  function jumpToNewCollection(billing?: BillingReceivableRow) {
    if (billing) {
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
      setWizardStep(2);
    } else {
      setWizardStep(1);
    }
    setCollectionsSubTab('new');
    setActiveTab('collections');
  }

  function jumpToRequestAdvance() {
    setDeductionsSubTab('advances');
    setActiveTab('deductions');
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
    setDeductionsSubTab('tax');
    setActiveTab('deductions');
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
    setDeductionsSubTab('tax');
    setActiveTab('deductions');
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
  const billingProgressPct =
    ov.revisedContractAmount > 0
      ? Math.min(100, Math.max(0, (ov.totalApprovedProgressBillings / ov.revisedContractAmount) * 100))
      : 0;
  const approvedBillingsCount = workspace.billings.filter((b) =>
    ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(b.billingStatus)
  ).length;
  const progressBillingHref = activeProject ? `/progress-billings/${activeProject.id}/generate` : '/progress-billings';

  // Wizard Reconciliation Summary Calculations
  const wizardSummary = useMemo(() => {
    let gross = 0;
    let prevCollected = 0;
    let totalDed = 0;
    let netCol = 0;
    let currentCash = 0;
    for (const a of allocations) {
      const b = workspace.billings.find((row) => row.id === a.billingId);
      if (!b) continue;
      gross += b.grossApprovedBilling;
      prevCollected += b.actualCashCollected;
      const ded = a.applyDeductions
        ? Number(a.advanceRecoupment || 0) +
          Number(a.retention || 0) +
          Number(a.ewt || 0) +
          Number(a.vatWithheld || 0) +
          Number(a.otherDeductions || 0)
        : b.totalDeductions;
      totalDed += ded;
      netCol += Math.max(0, b.grossApprovedBilling - ded);
      currentCash += Number(a.amountPaid || 0);
    }
    return {
      gross,
      prevCollected,
      totalDed,
      netCol,
      currentCash,
      remainingAfter: Math.max(0, netCol - prevCollected - currentCash),
    };
  }, [allocations, workspace.billings]);

  return (
    <div className={styles.page} data-testid="project-collections-page">
      {/* ================================================================== */}
      {/* HEADER WITH PROMINENT PRIMARY ACTIONS                              */}
      {/* ================================================================== */}
      <header className={styles.header}>
        <div className={styles.headerTitleGroup}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <Link href="/finance" className={styles.returnLink}>Finance</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Project Collections</span>
          </nav>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>Project Collections</h1>
            <span
              className={`${styles.scopePill} ${
                workspace.scope === 'COMPANY' && !workspace.companyCoverage.complete ? styles.scopePillPartial : ''
              }`}
            >
              {workspace.scope === 'COMPANY'
                ? workspace.companyCoverage.complete
                  ? `Company-Wide (${workspace.projects.length})`
                  : `Company-Wide · Partial (${workspace.projects.length})`
                : 'Project Scope'}
            </span>
          </div>
          <Link href="/finance" className={styles.returnLink}>← Return to Finance</Link>
          <p className={styles.subtitle}>
            {activeProject
              ? `${activeProject.name} — ${activeProject.client}`
              : `Authorized Portfolio (${workspace.projects.length} project${workspace.projects.length === 1 ? '' : 's'})`}
          </p>
          <div className={styles.metaRow}>
            {activeProject?.contractNumber && <span>Contract Ref: {activeProject.contractNumber}</span>}
            <span suppressHydrationWarning>
              Last refreshed: {workspace.generatedAt ? `${workspace.generatedAt.slice(0, 16).replace('T', ' ')} UTC` : '—'}
            </span>
          </div>
        </div>

        <div className={styles.headerActions}>
          <div className={styles.scopeToggle} role="group" aria-label="View Scope">
            <button
              type="button"
              disabled={busy}
              onClick={() => reloadWorkspace('PROJECT', workspace.selectedProjectId || workspace.projects[0]?.id || null)}
              className={`${styles.scopeBtn} ${workspace.scope === 'PROJECT' ? styles.scopeBtnActive : ''}`}
            >
              Project
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => reloadWorkspace('COMPANY', null)}
              className={`${styles.scopeBtn} ${workspace.scope === 'COMPANY' ? styles.scopeBtnActive : ''}`}
            >
              Company-Wide
            </button>
          </div>
          <button
            type="button"
            disabled={busy || !workspace.actor.canRecordCollection}
            onClick={() => jumpToNewCollection()}
            className={styles.btnPrimary}
            data-testid="cta-record-collection"
          >
            + Record Collection
          </button>
          <button
            type="button"
            disabled={busy || !workspace.actor.canManageBillings}
            onClick={jumpToRequestAdvance}
            className={styles.btnSecondary}
            data-testid="cta-request-advance"
          >
            + Request Advance
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('billings')}
            className={styles.btnGhost}
          >
            View Billings
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => reloadWorkspace()}
            className={styles.btnGhost}
          >
            {busy ? 'Syncing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {/* Honest Company-Wide Incomplete Discovery Disclosure (Section 12) */}
      {workspace.scope === 'COMPANY' && !workspace.companyCoverage.complete && workspace.companyCoverage.disclosureMessage && (
        <div className={`${styles.banner} ${styles.bannerWarning}`} role="status" data-testid="company-coverage-disclosure">
          <span>
            <strong>Incomplete Company-Wide Coverage:</strong> {workspace.companyCoverage.disclosureMessage}
          </span>
        </div>
      )}

      {/* Action Feedback Banner */}
      {banner && (
        <div
          role="alert"
          className={`${styles.banner} ${banner.type === 'success' ? styles.bannerSuccess : styles.bannerError}`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className={styles.btnGhost}>
            Dismiss
          </button>
        </div>
      )}

      {/* ================================================================== */}
      {/* FIVE PRINCIPAL NAVIGATION TABS                                     */}
      {/* ================================================================== */}
      <nav aria-label="Project Collections Tabs" className={styles.tabBar} role="tablist">
        {TAB_DEFS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={activeTab === t.key}
            data-testid={`collections-tab-${t.key}`}
            onClick={() => setActiveTab(t.key)}
            className={`${styles.tabBtn} ${activeTab === t.key ? styles.tabBtnActive : ''}`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* ================================================================== */}
      {/* TAB 1 — OVERVIEW DASHBOARD                                         */}
      {/* ================================================================== */}
      {activeTab === 'overview' && (
        <section className={styles.metricList} style={{ gap: '20px' }} data-testid="panel-overview">
          {/* Row 1: 4 Prominent Financial Summary KPI Cards */}
          <div className={styles.kpiGrid4} data-testid="primary-kpi-grid">
            <div className={styles.kpiCard}>
              <div className={styles.kpiHeader}>
                <span className={styles.kpiLabel}>Revised Contract Amount</span>
                <span className={styles.kpiIcon} aria-hidden="true">📋</span>
              </div>
              <div className={styles.kpiValue}>{fmtPhp(ov.revisedContractAmount)}</div>
              <div className={styles.kpiSub}>
                Original {fmtPhp(ov.originalContractAmount)} + VOs {fmtPhp(ov.approvedVariationOrders)}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiHeader}>
                <span className={styles.kpiLabel}>Approved Progress Billings</span>
                <span className={styles.kpiIcon} aria-hidden="true">🧾</span>
              </div>
              <div className={`${styles.kpiValue} ${styles.kpiValueCyan}`}>{fmtPhp(ov.totalApprovedProgressBillings)}</div>
              <div className={styles.kpiSub}>Gross certified progress, VO &amp; final billings</div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiHeader}>
                <span className={styles.kpiLabel}>Total Actual Cash Collected</span>
                <span className={styles.kpiIcon} aria-hidden="true">💵</span>
              </div>
              <div className={`${styles.kpiValue} ${styles.kpiValueGreen}`}>{fmtPhp(ov.totalActualCashCollections)}</div>
              <div className={styles.kpiSub}>Posted &amp; reconciled client cash receipts</div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiHeader}>
                <span className={styles.kpiLabel}>Outstanding Receivables</span>
                <span className={styles.kpiIcon} aria-hidden="true">⏳</span>
              </div>
              <div className={`${styles.kpiValue} ${ov.outstandingRegularReceivable > 0 ? styles.kpiValueAmber : ''}`}>
                {fmtPhp(ov.outstandingRegularReceivable)}
              </div>
              <div className={styles.kpiSub}>
                {ov.openBillingsCount} open billing{ov.openBillingsCount === 1 ? '' : 's'}
                {ov.overdueCollections > 0 ? ` · ${fmtPhp(ov.overdueCollections)} overdue` : ''}
              </div>
            </div>
          </div>

          {/* Row 2: Contract Billing Progress */}
          <div className={styles.card}>
            <div className={styles.progressWrap}>
              <div className={styles.progressTop}>
                <div>
                  <h2 className={styles.cardTitle}>Contract Billing Progress</h2>
                  <p className={styles.cardSubtitle}>
                    Certified progress billings as a share of revised contract amount (distinct from physical accomplishment and cash collection).
                  </p>
                </div>
                <span className={styles.progressPct}>{billingProgressPct.toFixed(1)}%</span>
              </div>
              <div className={styles.progressTrack} role="progressbar" aria-valuenow={Math.round(billingProgressPct)} aria-valuemin={0} aria-valuemax={100}>
                <div className={styles.progressFill} style={{ width: `${billingProgressPct}%` }} />
              </div>
              <div className={styles.progressStats}>
                <div className={styles.statItem}>
                  <span className={styles.statLabel}>Original Contract</span>
                  <span className={styles.statValue}>{fmtPhp(ov.originalContractAmount)}</span>
                </div>
                <div className={styles.statItem}>
                  <span className={styles.statLabel}>Approved Variation Orders</span>
                  <span className={styles.statValue}>{fmtPhp(ov.approvedVariationOrders)}</span>
                </div>
                <div className={styles.statItem}>
                  <span className={styles.statLabel}>Approved Progress Billings</span>
                  <span className={styles.statValue}>{fmtPhp(ov.totalApprovedProgressBillings)}</span>
                </div>
                <div className={styles.statItem}>
                  <span className={styles.statLabel}>Remaining Unbilled Contract</span>
                  <span className={styles.statValue}>{fmtPhp(ov.remainingUnbilledContractValue)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Advances & Retention + Withholding Taxes */}
          <div className={styles.grid2}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Advances &amp; Retention</h2>
                  <p className={styles.cardSubtitle}>Downpayments, mobilization recoupment &amp; retention receivables</p>
                </div>
                <button type="button" onClick={jumpToRequestAdvance} className={styles.btnGhost}>
                  Manage →
                </button>
              </div>
              <div className={styles.metricList}>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Total Advances Received</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.totalDownpaymentsAndAdvancesReceived)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Advances Recouped</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.totalAdvanceRecouped)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Remaining Unrecouped Advances</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.remainingUnrecoupedAdvances)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Outstanding Retention Receivables</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.outstandingRetentionReceivable)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Retention Released &amp; Collected</span>
                  <span className={styles.metricValue}>{fmtPhp(workspace.retentionRegister.totalRetentionReleasedCollected)}</span>
                </div>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Withholding Taxes (BIR Form 2307)</h2>
                  <p className={styles.cardSubtitle}>Creditable income tax (EWT) &amp; creditable VAT tracked separately</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeductionsSubTab('tax');
                    setActiveTab('deductions');
                  }}
                  className={styles.btnGhost}
                >
                  Open Register →
                </button>
              </div>
              <div className={styles.metricList}>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Creditable Income Tax Withheld (EWT)</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.creditableIncomeTaxWithheld)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Creditable VAT Withheld</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.creditableVatWithheld)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>
                    Withholding Awaiting Certificates ({workspace.missingCertificateBillings.length})
                  </span>
                  <span className={styles.metricValue} style={{ color: ov.pendingWithholdingTaxCertificates > 0 ? '#fbbf24' : undefined }}>
                    {fmtPhp(ov.pendingWithholdingTaxCertificates)}
                  </span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Verified Tax Credits</span>
                  <span className={styles.metricValue} style={{ color: '#34d399' }}>
                    {fmtPhp(ov.verifiedTaxCredits)}
                  </span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Available Unutilized Tax Credits</span>
                  <span className={styles.metricValue}>{fmtPhp(ov.remainingAvailableTaxCredits)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Row 4: Collection Tasks & Meaningful Empty State */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>Collection Tasks</h2>
                <p className={styles.cardSubtitle}>Actionable verification, follow-up &amp; billing queue</p>
              </div>
            </div>

            {approvedBillingsCount === 0 ? (
              <div className={styles.emptyBox} data-testid="collections-empty-state">
                <h3 className={styles.emptyTitle}>No approved billings available</h3>
                <p className={styles.emptyText}>
                  {workspace.projects.length === 0
                    ? 'No authorized projects are currently available in this workspace. Select or create an authorized project to manage collections.'
                    : 'Create an advance payment request or generate an approved progress billing from verified accomplishments to begin recording client collections.'}
                </p>
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    disabled={!workspace.actor.canManageBillings}
                    onClick={jumpToRequestAdvance}
                    className={styles.btnPrimary}
                  >
                    + Request Advance
                  </button>
                  <Link href={progressBillingHref} className={styles.btnSecondary}>
                    Go to Progress Billing →
                  </Link>
                </div>
              </div>
            ) : (
              <div className={styles.taskList}>
                {ov.pendingVerificationCollectionsCount > 0 && (
                  <div className={styles.taskItem}>
                    <div>
                      <div className={styles.taskTitle}>
                        {ov.pendingVerificationCollectionsCount} Collection(s) Awaiting Finance Verification
                      </div>
                      <div className={styles.taskDesc}>Review supporting payment advice and post verified receipts to accounts receivable.</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRegStatus('FOR_VERIFICATION');
                        setCollectionsSubTab('register');
                        setActiveTab('collections');
                      }}
                      className={styles.btnSecondary}
                    >
                      Open Verification Queue →
                    </button>
                  </div>
                )}
                {ov.overdueCollections > 0 && (
                  <div className={styles.taskItem}>
                    <div>
                      <div className={styles.taskTitle}>Overdue Receivables: {fmtPhp(ov.overdueCollections)}</div>
                      <div className={styles.taskDesc}>Follow up with client/agency accounting or update expected collection dates.</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('OVERDUE');
                        setActiveTab('billings');
                      }}
                      className={styles.btnSecondary}
                    >
                      View Overdue Billings →
                    </button>
                  </div>
                )}
                {ov.expectedUpcomingCollections > 0 && (
                  <div className={styles.taskItem}>
                    <div>
                      <div className={styles.taskTitle}>Upcoming Expected Collections: {fmtPhp(ov.expectedUpcomingCollections)}</div>
                      <div className={styles.taskDesc}>Approved receivables scheduled for upcoming cash collection.</div>
                    </div>
                    <button type="button" onClick={() => setActiveTab('billings')} className={styles.btnGhost}>
                      View Schedule →
                    </button>
                  </div>
                )}
                {workspace.missingCertificateBillings.length > 0 && (
                  <div className={styles.taskItem}>
                    <div>
                      <div className={styles.taskTitle}>
                        {workspace.missingCertificateBillings.length} Missing BIR Form 2307 Certificate(s) ({fmtPhp(ov.pendingWithholdingTaxCertificates)})
                      </div>
                      <div className={styles.taskDesc}>Upload and verify official withholding tax certificates to recognize verified tax credits.</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDeductionsSubTab('tax');
                        setActiveTab('deductions');
                      }}
                      className={styles.btnSecondary}
                    >
                      Upload Certificates →
                    </button>
                  </div>
                )}
                {ov.outstandingRetentionReceivable > 0 && (
                  <div className={styles.taskItem}>
                    <div>
                      <div className={styles.taskTitle}>Retention Receivable Held: {fmtPhp(ov.outstandingRetentionReceivable)}</div>
                      <div className={styles.taskDesc}>Track release conditions and record authorized retention release when eligible.</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDeductionsSubTab('retention');
                        setActiveTab('deductions');
                      }}
                      className={styles.btnGhost}
                    >
                      Retention Register →
                    </button>
                  </div>
                )}
                {ov.pendingVerificationCollectionsCount === 0 &&
                  ov.overdueCollections === 0 &&
                  ov.expectedUpcomingCollections === 0 &&
                  workspace.missingCertificateBillings.length === 0 &&
                  ov.outstandingRetentionReceivable === 0 && (
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>All approved billings, retention receivables, and BIR Form 2307 tax certificates are fully reconciled.</span>
                      <span className={`${styles.badge} ${styles.badgeSuccess}`}>Up to Date</span>
                    </div>
                  )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 2 — BILLINGS & RECEIVABLES                                     */}
      {/* ================================================================== */}
      {activeTab === 'billings' && (
        <section className={styles.metricList} style={{ gap: '16px' }} data-testid="panel-billings">
          <div className={styles.filterBar}>
            <input
              type="text"
              placeholder="Search billing ref, project, or client…"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPageIdx(1);
              }}
            />
            <select
              aria-label="Filter by Billing Type"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPageIdx(1);
              }}
            >
              <option value="ALL">All Billing Types</option>
              <option value="DOWNPAYMENT">Downpayment</option>
              <option value="MOBILIZATION_ADVANCE">Mobilization Advance</option>
              <option value="PROGRESS">Progress Billing</option>
              <option value="VARIATION_ORDER">Variation Order</option>
              <option value="FINAL">Final Billing</option>
              <option value="RETENTION_RELEASE">Retention Release</option>
            </select>
            <select
              aria-label="Filter by Collection Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPageIdx(1);
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="UNAPPROVED">Unapproved / Draft</option>
              <option value="UNCOLLECTED">Uncollected</option>
              <option value="PARTIALLY_COLLECTED">Partially Collected</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="OVERDUE">Overdue</option>
              <option value="FULLY_COLLECTED">Fully Collected</option>
            </select>
            <input type="date" aria-label="From Billing Date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            <input type="date" aria-label="To Billing Date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>

          <div className={styles.paginationBar}>
            <span>
              Showing <strong>{pagedBillings.length}</strong> of <strong>{filteredBillings.length}</strong> billing(s)
            </span>
            <div className={styles.actionGroup}>
              <select
                aria-label="Sort Billings"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as any)}
                style={{ padding: '6px 10px', fontSize: '0.8rem' }}
              >
                <option value="billingDate">Sort: Billing Date</option>
                <option value="dueDate">Sort: Due Date</option>
                <option value="netCollectibleAmount">Sort: Net Collectible</option>
                <option value="outstandingRegularBalance">Sort: Outstanding Balance</option>
              </select>
              <button type="button" onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))} className={styles.btnGhost}>
                {sortDir === 'desc' ? '↓ Desc' : '↑ Asc'}
              </button>
            </div>
          </div>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Billing Ref</th>
                  <th>Type</th>
                  {workspace.scope === 'COMPANY' && <th>Project</th>}
                  <th>Billing Date</th>
                  <th>Due Date</th>
                  <th className={styles.numCell}>Net Collectible</th>
                  <th className={styles.numCell}>Cash Collected</th>
                  <th className={styles.numCell}>Outstanding</th>
                  <th>Status</th>
                  <th className={styles.actionCell}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedBillings.length === 0 ? (
                  <tr>
                    <td colSpan={workspace.scope === 'COMPANY' ? 10 : 9} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-secondary)' }}>
                      No matching billings found. Use <strong>Request Advance</strong> or open <strong>Progress Billing</strong> to add approved billings.
                    </td>
                  </tr>
                ) : (
                  pagedBillings.map((b) => {
                    const eligibleForCollection =
                      b.outstandingRegularBalance > 0.009 &&
                      ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(b.billingStatus);
                    return (
                      <tr key={b.id}>
                        <td>
                          <button
                            type="button"
                            onClick={() => setInspectBilling(b)}
                            style={{ background: 'none', border: 'none', color: 'var(--accent-color)', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                          >
                            {b.billingNumber}
                          </button>
                        </td>
                        <td>{b.billingType.replace(/_/g, ' ')}</td>
                        {workspace.scope === 'COMPANY' && (
                          <td>
                            <div style={{ fontWeight: 600 }}>{b.projectName}</div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{b.client}</div>
                          </td>
                        )}
                        <td>{b.billingDate}</td>
                        <td>{b.dueDate}</td>
                        <td className={styles.numCell}>{fmtPhp(b.netCollectibleAmount)}</td>
                        <td className={styles.numCell} style={{ color: '#34d399', fontWeight: 600 }}>
                          {fmtPhp(b.actualCashCollected)}
                        </td>
                        <td className={styles.numCell} style={{ fontWeight: 700 }}>
                          {fmtPhp(b.outstandingRegularBalance)}
                        </td>
                        <td>
                          <span className={badgeTone(b.collectionStatus)}>{b.collectionStatus.replace(/_/g, ' ')}</span>
                        </td>
                        <td className={styles.actionCell}>
                          <div className={styles.actionGroup}>
                            {eligibleForCollection && workspace.actor.canRecordCollection && (
                              <button
                                type="button"
                                onClick={() => jumpToNewCollection(b)}
                                className={styles.btnSuccess}
                              >
                                Record Collection
                              </button>
                            )}
                            {b.collectionStatus === 'UNAPPROVED' && workspace.actor.canVerifyCollection && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  postAction('APPROVE_BILLING', { projectId: b.projectId, billingId: b.id }, `Approved billing ${b.billingNumber}.`)
                                }
                                className={styles.btnPrimary}
                                style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                              >
                                Approve
                              </button>
                            )}
                            <details className={styles.menuDetails}>
                              <summary className={styles.menuSummary}>More ▾</summary>
                              <div className={styles.menuDropdown}>
                                <button type="button" onClick={() => setInspectBilling(b)} className={styles.menuItem}>
                                  View Details &amp; History
                                </button>
                                {(b.creditableIncomeTaxWithheld > 0 || b.creditableVatWithheld > 0) && (
                                  <button type="button" onClick={() => jumpToUploadCert(b)} className={styles.menuItem}>
                                    Upload Tax Certificate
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
                                  className={styles.menuItem}
                                >
                                  Update Expected Date
                                </button>
                                <a href={buildExportUrl('pdf', 'STATEMENT_OF_ACCOUNTS')} target="_blank" rel="noreferrer" className={styles.menuItem}>
                                  Print Statement (PDF)
                                </a>
                              </div>
                            </details>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className={styles.paginationBar}>
              <span>
                Page {pageIdx} of {totalPages}
              </span>
              <div className={styles.actionGroup}>
                <button type="button" disabled={pageIdx <= 1} onClick={() => setPageIdx((p) => p - 1)} className={styles.btnGhost}>
                  ← Previous
                </button>
                <button type="button" disabled={pageIdx >= totalPages} onClick={() => setPageIdx((p) => p + 1)} className={styles.btnGhost}>
                  Next →
                </button>
              </div>
            </div>
          )}

          {/* Expandable Billing Detail Drawer */}
          {inspectBilling && (
            <div className={styles.drawer} data-testid="billing-detail-drawer">
              <div className={styles.cardHeader}>
                <div>
                  <h3 className={styles.cardTitle}>
                    {inspectBilling.billingNumber} — {inspectBilling.projectName}
                  </h3>
                  <p className={styles.cardSubtitle}>
                    {inspectBilling.client} · {inspectBilling.billingType.replace(/_/g, ' ')} · Expected Collection:{' '}
                    {inspectBilling.expectedCollectionDate || inspectBilling.dueDate} · BIR 2307: {inspectBilling.bir2307Status}
                  </p>
                </div>
                <button type="button" onClick={() => setInspectBilling(null)} className={styles.btnGhost}>
                  Close ✕
                </button>
              </div>

              <div className={styles.grid3}>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Gross Approved Billing</span>
                  <span className={styles.metricValue}>{fmtPhp(inspectBilling.grossApprovedBilling)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Advance Recoupment</span>
                  <span className={styles.metricValue}>{fmtPhp(inspectBilling.advanceRecoupment)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Retention Deduction</span>
                  <span className={styles.metricValue}>{fmtPhp(inspectBilling.retention)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Creditable Income Tax (EWT)</span>
                  <span className={styles.metricValue}>{fmtPhp(inspectBilling.creditableIncomeTaxWithheld)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Creditable VAT Withheld</span>
                  <span className={styles.metricValue}>{fmtPhp(inspectBilling.creditableVatWithheld)}</span>
                </div>
                <div className={styles.metricRow}>
                  <span className={styles.metricLabel}>Net Collectible Balance</span>
                  <span className={styles.metricValue} style={{ color: 'var(--accent-color)' }}>
                    {fmtPhp(inspectBilling.netCollectibleAmount)}
                  </span>
                </div>
              </div>

              <div>
                <h4 className={styles.fieldLabel} style={{ marginBottom: '8px' }}>
                  Collection &amp; Audit History ({inspectBilling.payments.length})
                </h4>
                {inspectBilling.payments.length === 0 ? (
                  <p className={styles.cardSubtitle}>No collection transactions recorded for this billing yet.</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Method &amp; Ref</th>
                          <th>Receipt Ref</th>
                          <th className={styles.numCell}>Amount</th>
                          <th>Approval</th>
                          <th>Clearance</th>
                          <th>Notes / Reversal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectBilling.payments.map((p) => (
                          <tr key={p.id}>
                            <td>{p.paymentDate}</td>
                            <td>
                              {p.paymentMethod} · {p.paymentReferenceNumber || p.orNumber || '—'}
                            </td>
                            <td>{p.receiptReference || '—'}</td>
                            <td className={styles.numCell}>{fmtPhp(p.amountPaid)}</td>
                            <td>
                              <span className={badgeTone(p.approvalStatus)}>{p.approvalStatus}</span>
                            </td>
                            <td>
                              <span className={badgeTone(p.clearanceStatus)}>{p.clearanceStatus.replace(/_/g, ' ')}</span>
                            </td>
                            <td>{p.reversalReason || p.remarks || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Update Expected Collection Date Panel */}
          {scheduleEditBilling && (
            <div className={styles.drawer}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Update Expected Dates — {scheduleEditBilling.billingNumber}</h3>
                <button type="button" onClick={() => setScheduleEditBilling(null)} className={styles.btnGhost}>
                  Cancel
                </button>
              </div>
              <div className={styles.formGrid4}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Due Date</span>
                  <input type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Expected Collection Date</span>
                  <input type="date" value={editExpectedDate} onChange={(e) => setEditExpectedDate(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Retention Release Condition</span>
                  <input type="text" value={editRetCond} onChange={(e) => setEditRetCond(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Expected Retention Release</span>
                  <input type="date" value={editRetDate} onChange={(e) => setEditRetDate(e.target.value)} />
                </label>
              </div>
              <div>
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
                      `Updated expected schedule for ${scheduleEditBilling.billingNumber}.`
                    );
                    if (ok) setScheduleEditBilling(null);
                  }}
                  className={styles.btnPrimary}
                >
                  Save Schedule Updates
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 3 — COLLECTIONS (REGISTER + 3-STEP NEW COLLECTION WIZARD)      */}
      {/* ================================================================== */}
      {activeTab === 'collections' && (
        <section className={styles.metricList} style={{ gap: '18px' }} data-testid="panel-collections">
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <div className={styles.subTabBar} role="tablist" aria-label="Collections Subviews">
              <button
                type="button"
                data-testid="collections-subtab-register"
                onClick={() => setCollectionsSubTab('register')}
                className={`${styles.subTabBtn} ${collectionsSubTab === 'register' ? styles.subTabBtnActive : ''}`}
              >
                Collection Register ({workspace.payments.length})
              </button>
              <button
                type="button"
                data-testid="collections-subtab-new"
                onClick={() => setCollectionsSubTab('new')}
                className={`${styles.subTabBtn} ${collectionsSubTab === 'new' ? styles.subTabBtnActive : ''}`}
              >
                + New Collection
              </button>
            </div>
          </div>

          {/* 3A. Collection Register */}
          {collectionsSubTab === 'register' && (
            <div className={styles.metricList} style={{ gap: '14px' }}>
              <div className={styles.filterBar} style={{ gridTemplateColumns: '2fr 1fr' }}>
                <input
                  type="text"
                  placeholder="Search receipt ref, billing ref, payment reference, or OR number…"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                />
                <select aria-label="Filter Collection Status" value={regStatus} onChange={(e) => setRegStatus(e.target.value)}>
                  <option value="ALL">All Approval &amp; Clearance Statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="FOR_VERIFICATION">For Verification</option>
                  <option value="POSTED">Posted</option>
                  <option value="PENDING_CLEARANCE">Pending Clearance</option>
                  <option value="CLEARED">Cleared</option>
                  <option value="BOUNCED">Bounced</option>
                  <option value="REVERSED">Reversed</option>
                </select>
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Collection Ref</th>
                      <th>Project &amp; Billing</th>
                      <th>Date</th>
                      <th className={styles.numCell}>Cash Received</th>
                      <th>Method &amp; Ref</th>
                      <th>Approval</th>
                      <th>Clearance</th>
                      <th>Supporting Doc</th>
                      <th className={styles.actionCell}>Governance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayments.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-secondary)' }}>
                          No collection transactions found. Click <strong>+ New Collection</strong> to record a client payment.
                        </td>
                      </tr>
                    ) : (
                      filteredPayments.map((p) => (
                        <tr key={p.id} data-testid={`collection-row-${p.id}`}>
                          <td style={{ fontWeight: 700, color: 'var(--accent-color)' }}>
                            {p.receiptReference || p.paymentReferenceNumber || p.orNumber || p.id.slice(0, 10)}
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{p.billingNumber}</div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{p.projectName}</div>
                          </td>
                          <td>{p.paymentDate}</td>
                          <td className={styles.numCell} style={{ fontWeight: 700 }}>
                            {fmtPhp(p.amountPaid)}
                          </td>
                          <td>
                            <div>{p.paymentMethod.replace(/_/g, ' ')}</div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                              {p.paymentReferenceNumber || '—'} {p.orNumber ? `· OR ${p.orNumber}` : ''}
                            </div>
                          </td>
                          <td>
                            <span className={badgeTone(p.approvalStatus)}>{p.approvalStatus.replace(/_/g, ' ')}</span>
                          </td>
                          <td>
                            <span className={badgeTone(p.clearanceStatus)}>{p.clearanceStatus.replace(/_/g, ' ')}</span>
                          </td>
                          <td style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                            {p.supportingDocName || p.reversalReason || '—'}
                          </td>
                          <td className={styles.actionCell}>
                            <div className={styles.actionGroup}>
                              {workspace.actor.canVerifyCollection && ['DRAFT', 'FOR_VERIFICATION'].includes(p.approvalStatus) && (
                                <button
                                  type="button"
                                  data-testid={`btn-verify-payment-${p.id}`}
                                  disabled={busy}
                                  onClick={() =>
                                    postAction(
                                      'VERIFY_COLLECTION',
                                      { projectId: p.projectId, paymentId: p.id, clearanceStatus: 'CLEARED' },
                                      `Verified and posted collection ${p.paymentReferenceNumber || p.id}.`
                                    )
                                  }
                                  className={styles.btnSuccess}
                                >
                                  Verify &amp; Post
                                </button>
                              )}
                              {workspace.actor.canVerifyCollection && p.approvalStatus !== 'REVERSED' && (
                                <button
                                  type="button"
                                  data-testid={`btn-reverse-payment-${p.id}`}
                                  disabled={busy}
                                  onClick={() => {
                                    setReverseTarget({
                                      id: p.id,
                                      projectId: p.projectId,
                                      label: p.paymentReferenceNumber || p.orNumber || p.id,
                                    });
                                    setReverseReason('');
                                  }}
                                  className={styles.btnDanger}
                                >
                                  Reverse
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {reverseTarget && (
                <div className={styles.drawer} data-testid="modal-reverse-payment" style={{ marginTop: '14px' }}>
                  <div className={styles.cardHeader}>
                    <div>
                      <h3 className={styles.cardTitle}>Reverse Collection — {reverseTarget.label}</h3>
                      <p className={styles.cardSubtitle}>
                        Provide mandatory audit reason. Outstanding receivable and billing status will recalculate automatically.
                      </p>
                    </div>
                    <button type="button" onClick={() => setReverseTarget(null)} className={styles.btnGhost}>
                      Cancel
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <label className={styles.field} style={{ flex: '1 1 320px' }}>
                      <span className={styles.fieldLabel}>Mandatory Reversal / Bounced Check Reason *</span>
                      <input
                        type="text"
                        data-testid="input-reverse-reason"
                        value={reverseReason}
                        onChange={(e) => setReverseReason(e.target.value)}
                        placeholder="e.g. Check returned NSF / erroneous posting reference"
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="btn-confirm-reverse-payment"
                      disabled={busy || !reverseReason.trim()}
                      onClick={async () => {
                        const res = await postAction(
                          'REVERSE_COLLECTION',
                          {
                            projectId: reverseTarget.projectId,
                            paymentId: reverseTarget.id,
                            mode: 'REVERSED',
                            reason: reverseReason.trim(),
                          },
                          `Reversed collection ${reverseTarget.label} with immutable audit trail.`
                        );
                        if (res) {
                          setReverseTarget(null);
                          setReverseReason('');
                        }
                      }}
                      className={styles.btnDanger}
                    >
                      Confirm Reversal
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3B. New Collection — Simplified 3-Step Wizard */}
          {collectionsSubTab === 'new' && (
            <div className={styles.card} data-testid="new-collection-wizard">
              <div className={styles.stepper} role="tablist" aria-label="New Collection Steps">
                <button
                  type="button"
                  data-testid="wizard-step-1"
                  onClick={() => setWizardStep(1)}
                  className={`${styles.stepItem} ${wizardStep === 1 ? styles.stepItemActive : ''}`}
                >
                  <span className={styles.stepNum}>1</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>Select Billing</div>
                    <div style={{ fontSize: '0.74rem' }}>Choose approved billing(s)</div>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="wizard-step-2"
                  onClick={() => setWizardStep(2)}
                  className={`${styles.stepItem} ${wizardStep === 2 ? styles.stepItemActive : ''}`}
                >
                  <span className={styles.stepNum}>2</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>Record Payment</div>
                    <div style={{ fontSize: '0.74rem' }}>Cash, method, refs &amp; deductions</div>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="wizard-step-3"
                  onClick={() => setWizardStep(3)}
                  className={`${styles.stepItem} ${wizardStep === 3 ? styles.stepItemActive : ''}`}
                >
                  <span className={styles.stepNum}>3</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>Review &amp; Submit</div>
                    <div style={{ fontSize: '0.74rem' }}>Reconcile &amp; send for posting</div>
                  </div>
                </button>
              </div>

              {/* STEP 1 — SELECT BILLING */}
              {wizardStep === 1 && (
                <div className={styles.metricList} style={{ gap: '16px' }} data-testid="wizard-panel-1">
                  <div className={styles.formGrid2}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Approved Project</span>
                      <select data-testid="select-collection-project" value={recProjectId} onChange={(e) => setRecProjectId(e.target.value)}>
                        {workspace.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {p.client}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className={styles.field}>
                      <span className={styles.fieldLabel}>Client / Government Agency</span>
                      <div className={styles.readonlyBox}>
                        {workspace.projects.find((p) => p.id === recProjectId)?.client || activeProject?.client || '—'}
                      </div>
                    </div>
                  </div>

                  {allocations.map((alloc, idx) => {
                    const b = workspace.billings.find((row) => row.id === alloc.billingId);
                    return (
                      <div key={idx} className={styles.disclosureBox}>
                        <div className={styles.formGrid2}>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Approved Billing Reference</span>
                            <select
                              data-testid={`select-collection-billing-${idx}`}
                              value={alloc.billingId}
                              onChange={(e) => {
                                const bid = e.target.value;
                                const found = workspace.billings.find((r) => r.id === bid);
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
                            >
                              <option value="">-- Select Approved Billing --</option>
                              {collectibleBillingsForProject.map((cb) => (
                                <option key={cb.id} value={cb.id}>
                                  {cb.billingNumber} ({cb.billingType.replace(/_/g, ' ')}) — Remaining: {fmtPhp(cb.outstandingRegularBalance)}
                                </option>
                              ))}
                            </select>
                          </label>
                          {allocations.length > 1 && (
                            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                              <button
                                type="button"
                                onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== idx))}
                                className={styles.btnDanger}
                              >
                                Remove Billing
                              </button>
                            </div>
                          )}
                        </div>
                        {b && (
                          <div className={styles.formGrid4}>
                            <div className={styles.field}>
                              <span className={styles.fieldLabel}>Gross Approved Billing (Read-Only)</span>
                              <div className={styles.readonlyBox}>{fmtPhp(b.grossApprovedBilling)}</div>
                            </div>
                            <div className={styles.field}>
                              <span className={styles.fieldLabel}>Previous Collections</span>
                              <div className={styles.readonlyBox}>{fmtPhp(b.actualCashCollected)}</div>
                            </div>
                            <div className={styles.field}>
                              <span className={styles.fieldLabel}>Existing Deductions</span>
                              <div className={styles.readonlyBox}>{fmtPhp(b.totalDeductions)}</div>
                            </div>
                            <div className={styles.field}>
                              <span className={styles.fieldLabel}>Remaining Collectible Balance</span>
                              <div className={styles.readonlyBox} style={{ color: 'var(--accent-color)' }}>
                                {fmtPhp(b.outstandingRegularBalance)}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '10px' }}>
                    <button
                      type="button"
                      onClick={() =>
                        setAllocations((prev) => [
                          ...prev,
                          { billingId: '', amountPaid: '', applyDeductions: false, advanceRecoupment: '0', retention: '0', ewt: '0', vatWithheld: '0', otherDeductions: '0' },
                        ])
                      }
                      className={styles.btnGhost}
                    >
                      + Allocate Across Multiple Approved Billings
                    </button>
                    <button type="button" data-testid="btn-wizard-next-2" onClick={() => setWizardStep(2)} className={styles.btnPrimary}>
                      Continue to Record Payment →
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2 — RECORD PAYMENT */}
              {wizardStep === 2 && (
                <div className={styles.metricList} style={{ gap: '16px' }} data-testid="wizard-panel-2">
                  {allocations.map((alloc, idx) => {
                    const b = workspace.billings.find((row) => row.id === alloc.billingId);
                    return (
                      <div key={idx} className={styles.disclosureBox}>
                        <div className={styles.formGrid2}>
                          <div className={styles.field}>
                            <span className={styles.fieldLabel}>Allocated Billing</span>
                            <div className={styles.readonlyBox}>
                              {b ? `${b.billingNumber} — Remaining ${fmtPhp(b.outstandingRegularBalance)}` : 'Select billing in Step 1'}
                            </div>
                          </div>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Actual Cash Received (PHP) *</span>
                            <input
                              type="number"
                              data-testid={`input-collection-amount-${idx}`}
                              step="0.01"
                              min="0.01"
                              value={alloc.amountPaid}
                              onChange={(e) =>
                                setAllocations((prev) => prev.map((r, i) => (i === idx ? { ...r, amountPaid: e.target.value } : r)))
                              }
                            />
                          </label>
                        </div>

                        {b && b.actualCashCollected === 0 && (
                          <details>
                            <summary style={{ cursor: 'pointer', fontSize: '0.82rem', color: 'var(--accent-color)', fontWeight: 600 }}>
                              Advanced: Record / Adjust One-Time Deductions (Advance Recoupment, Retention, EWT, VAT)
                            </summary>
                            <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem' }}>
                                <input
                                  type="checkbox"
                                  checked={alloc.applyDeductions}
                                  onChange={(e) =>
                                    setAllocations((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, applyDeductions: e.target.checked } : r))
                                    )
                                  }
                                />
                                Apply deduction schedule on initial collection (locked once first payment posts)
                              </label>
                              {alloc.applyDeductions && (
                                <div className={styles.formGrid4}>
                                  <label className={styles.field}>
                                    <span className={styles.fieldLabel}>Advance Recoupment</span>
                                    <input type="number" step="0.01" value={alloc.advanceRecoupment} onChange={(e) => setAllocations((p) => p.map((r, i) => (i === idx ? { ...r, advanceRecoupment: e.target.value } : r)))} />
                                  </label>
                                  <label className={styles.field}>
                                    <span className={styles.fieldLabel}>Retention</span>
                                    <input type="number" step="0.01" value={alloc.retention} onChange={(e) => setAllocations((p) => p.map((r, i) => (i === idx ? { ...r, retention: e.target.value } : r)))} />
                                  </label>
                                  <label className={styles.field}>
                                    <span className={styles.fieldLabel}>Creditable EWT</span>
                                    <input type="number" step="0.01" value={alloc.ewt} onChange={(e) => setAllocations((p) => p.map((r, i) => (i === idx ? { ...r, ewt: e.target.value } : r)))} />
                                  </label>
                                  <label className={styles.field}>
                                    <span className={styles.fieldLabel}>Creditable VAT</span>
                                    <input type="number" step="0.01" value={alloc.vatWithheld} onChange={(e) => setAllocations((p) => p.map((r, i) => (i === idx ? { ...r, vatWithheld: e.target.value } : r)))} />
                                  </label>
                                </div>
                              )}
                            </div>
                          </details>
                        )}
                      </div>
                    );
                  })}

                  <div className={styles.formGrid4}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Collection Date *</span>
                      <input type="date" value={collectionDate} onChange={(e) => setCollectionDate(e.target.value)} />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Payment Method</span>
                      <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodType)}>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="LAND_BANK_ADA">LandBank LDDAP-ADA</option>
                        <option value="CHECK">Check</option>
                        <option value="ONLINE_TRANSFER">Online Transfer</option>
                        <option value="CASH">Cash</option>
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Bank / ADA / Payment Ref</span>
                      <input type="text" data-testid="input-collection-ref" value={paymentReferenceNumber} onChange={(e) => setPaymentReferenceNumber(e.target.value)} placeholder="e.g. LDDAP-2026-001" />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Check / Account No.</span>
                      <input type="text" value={bankOrCheckNumber} onChange={(e) => setBankOrCheckNumber(e.target.value)} placeholder="Check # or Bank" />
                    </label>

                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Official Receipt (OR) No.</span>
                      <input type="text" data-testid="input-collection-or" value={orNumber} onChange={(e) => setOrNumber(e.target.value)} placeholder="e.g. OR-10025" />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Payment Clearance Status</span>
                      <select value={clearanceStatus} onChange={(e) => setClearanceStatus(e.target.value as PaymentClearanceStatus)}>
                        <option value="CLEARED">Cleared</option>
                        <option value="PENDING_CLEARANCE">Pending Clearance</option>
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>BIR Form 2307 Status</span>
                      <select value={bir2307Status} onChange={(e) => setBir2307Status(e.target.value as Bir2307Status)}>
                        <option value="PENDING">Pending Certificate (Does Not Block Cash)</option>
                        <option value="RECEIVED">Certificate Received</option>
                        <option value="VERIFIED">Certificate Verified</option>
                        <option value="NOT_APPLICABLE">Not Applicable</option>
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Supporting Payment Advice / Voucher Ref</span>
                      <input type="text" value={supportingDocName} onChange={(e) => setSupportingDocName(e.target.value)} placeholder="DV / Payment Advice / Deposit Slip" />
                    </label>
                  </div>

                  <div className={styles.formGrid2}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>BIR 2307 Ref (Optional)</span>
                      <input type="text" value={ewtCertRef} onChange={(e) => setEwtCertRef(e.target.value)} placeholder="Optional — can upload later in Deductions & Credits" />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Remarks</span>
                      <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Collection remarks…" />
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                    <button type="button" onClick={() => setWizardStep(1)} className={styles.btnGhost}>
                      ← Back to Step 1
                    </button>
                    <button type="button" data-testid="btn-wizard-next-3" onClick={() => setWizardStep(3)} className={styles.btnPrimary}>
                      Review &amp; Reconcile →
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3 — REVIEW AND SUBMIT */}
              {wizardStep === 3 && (
                <div className={styles.metricList} style={{ gap: '16px' }} data-testid="wizard-panel-3">
                  <div className={styles.grid3}>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Gross Approved Billing(s)</span>
                      <span className={styles.metricValue}>{fmtPhp(wizardSummary.gross)}</span>
                    </div>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Previous Collections</span>
                      <span className={styles.metricValue}>{fmtPhp(wizardSummary.prevCollected)}</span>
                    </div>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Applicable Deductions</span>
                      <span className={styles.metricValue}>{fmtPhp(wizardSummary.totalDed)}</span>
                    </div>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Net Collectible Balance</span>
                      <span className={styles.metricValue}>{fmtPhp(wizardSummary.netCol)}</span>
                    </div>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Current Actual Cash Collection</span>
                      <span className={styles.metricValue} style={{ color: '#34d399' }}>
                        {fmtPhp(wizardSummary.currentCash)}
                      </span>
                    </div>
                    <div className={styles.metricRow}>
                      <span className={styles.metricLabel}>Resulting Remaining Receivable</span>
                      <span className={styles.metricValue} style={{ color: 'var(--accent-color)' }}>
                        {fmtPhp(wizardSummary.remainingAfter)}
                      </span>
                    </div>
                  </div>

                  <div className={styles.formGrid2}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Approval Workflow Stage</span>
                      <select value={approvalMode} onChange={(e) => setApprovalMode(e.target.value as any)}>
                        <option value="DRAFT">Save as Draft</option>
                        <option value="FOR_VERIFICATION">Submit For Finance Verification</option>
                        {workspace.actor.canVerifyCollection && <option value="POSTED">Verify &amp; Post Immediately</option>}
                      </select>
                    </label>
                    <div className={styles.field}>
                      <span className={styles.fieldLabel}>BIR Form 2307 Tracking Status</span>
                      <div className={styles.readonlyBox}>{bir2307Status.replace(/_/g, ' ')}</div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                    <button type="button" onClick={() => setWizardStep(2)} className={styles.btnGhost}>
                      ← Back to Step 2
                    </button>
                    <button
                      type="button"
                      data-testid="btn-confirm-post-collection"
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
                          setWizardStep(1);
                          setCollectionsSubTab('register');
                        }
                      }}
                      className={styles.btnPrimary}
                    >
                      {approvalMode === 'POSTED' ? 'Confirm & Post Collection' : 'Submit Collection'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 4 — DEDUCTIONS & CREDITS (3 INTEGRATED SUB-VIEWS)              */}
      {/* ================================================================== */}
      {activeTab === 'deductions' && (
        <section className={styles.metricList} style={{ gap: '18px' }} data-testid="panel-deductions">
          <div className={styles.subTabBar} role="tablist" aria-label="Deductions and Credits Registers">
            <button
              type="button"
              data-testid="deductions-subtab-tax"
              onClick={() => setDeductionsSubTab('tax')}
              className={`${styles.subTabBtn} ${deductionsSubTab === 'tax' ? styles.subTabBtnActive : ''}`}
            >
              Withholding Tax / BIR Form 2307 ({workspace.certificates.length})
            </button>
            <button
              type="button"
              data-testid="deductions-subtab-retention"
              onClick={() => setDeductionsSubTab('retention')}
              className={`${styles.subTabBtn} ${deductionsSubTab === 'retention' ? styles.subTabBtnActive : ''}`}
            >
              Retention ({fmtPhp(workspace.retentionRegister.outstandingRetentionBalance)})
            </button>
            <button
              type="button"
              data-testid="deductions-subtab-advances"
              onClick={() => setDeductionsSubTab('advances')}
              className={`${styles.subTabBtn} ${deductionsSubTab === 'advances' ? styles.subTabBtnActive : ''}`}
            >
              Advances &amp; Recoupment ({fmtPhp(workspace.advanceRegister.remainingUnrecoupedBalance)})
            </button>
          </div>

          {/* 4A. Withholding Tax / BIR Form 2307 */}
          {deductionsSubTab === 'tax' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Withholding Tax &amp; BIR Form 2307 Register</h2>
                  <p className={styles.cardSubtitle}>
                    Separates Creditable Income Tax (EWT) and Creditable VAT Withheld. Pending certificates never block valid cash collection recording.
                  </p>
                </div>
                <button type="button" onClick={() => setShowTaxRuleForm((s) => !s)} className={styles.btnGhost}>
                  {showTaxRuleForm ? 'Hide Tax Rules' : 'Configurable Tax Rules'}
                </button>
              </div>

              {showTaxRuleForm && (
                <div className={styles.disclosureBox}>
                  <div className={styles.fieldLabel}>Finance-Approved Effective-Dated Withholding Tax &amp; Retention Rules</div>
                  <div className={styles.formGrid4}>
                    <select value={ruleSector} onChange={(e) => setRuleSector(e.target.value as any)}>
                      <option value="GOVERNMENT">Government</option>
                      <option value="PRIVATE">Private</option>
                      <option value="CORPORATE">Corporate</option>
                    </select>
                    <input type="number" step="0.1" value={ruleEwt} onChange={(e) => setRuleEwt(e.target.value)} placeholder="EWT %" />
                    <input type="number" step="0.1" value={ruleVatWh} onChange={(e) => setRuleVatWh(e.target.value)} placeholder="VAT WH %" />
                    <input type="number" step="0.1" value={ruleRet} onChange={(e) => setRuleRet(e.target.value)} placeholder="Retention %" />
                    <input type="number" step="0.1" value={ruleAdv} onChange={(e) => setRuleAdv(e.target.value)} placeholder="Advance Recoup %" />
                    <input type="date" value={ruleEffective} onChange={(e) => setRuleEffective(e.target.value)} />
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
                      className={styles.btnPrimary}
                    >
                      Save Rule
                    </button>
                  </div>
                </div>
              )}

              {workspace.missingCertificateBillings.length > 0 && (
                <div className={`${styles.banner} ${styles.bannerWarning}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <strong>Missing BIR Form 2307 Follow-Up ({workspace.missingCertificateBillings.length} billing(s))</strong>
                  {workspace.missingCertificateBillings.map((m) => (
                    <div key={m.billingId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                      <span>
                        {m.billingNumber} ({m.client}) — EWT {fmtPhp(m.ewtWithheld)} + VAT {fmtPhp(m.vatWithheld)}
                      </span>
                      <strong>Pending: {fmtPhp(m.missingCertificateAmount)}</strong>
                    </div>
                  ))}
                </div>
              )}

              <div className={styles.disclosureBox}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={styles.fieldLabel}>
                    {certEditId ? `Verify / Amend BIR Form 2307 (${certRef})` : 'Upload / Register BIR Form 2307 Certificate'}
                  </span>
                  {certEditId && (
                    <button type="button" onClick={() => setCertEditId(null)} className={styles.btnGhost}>
                      New Certificate
                    </button>
                  )}
                </div>
                <div className={styles.formGrid4}>
                  <input type="text" placeholder="Certificate Ref *" value={certRef} onChange={(e) => setCertRef(e.target.value)} />
                  <input type="text" placeholder="Withholding Agent / Agency *" value={certAgent} onChange={(e) => setCertAgent(e.target.value)} />
                  <input type="text" placeholder="Payor TIN *" value={certPayorTin} onChange={(e) => setCertPayorTin(e.target.value)} />
                  <input type="text" placeholder="Payee TIN *" value={certPayeeTin} onChange={(e) => setCertPayeeTin(e.target.value)} />
                  <input type="text" placeholder="Taxable Period (e.g. Q4)" value={certPeriod} onChange={(e) => setCertPeriod(e.target.value)} />
                  <input type="number" placeholder="Taxable Year" value={certYear} onChange={(e) => setCertYear(e.target.value)} />
                  <select value={certStatus} onChange={(e) => setCertStatus(e.target.value as Bir2307Status)}>
                    <option value="PENDING">Pending</option>
                    <option value="RECEIVED">Received</option>
                    {workspace.actor.canVerifyCollection && <option value="VERIFIED">Verified</option>}
                    <option value="DISPUTED">Disputed</option>
                    {workspace.actor.canVerifyCollection && <option value="CORRECTED">Corrected</option>}
                    {workspace.actor.canVerifyCollection && <option value="UTILIZED">Utilized</option>}
                  </select>
                  <input type="text" placeholder="Uploaded Certificate Filename / Ref" value={certDocName} onChange={(e) => setCertDocName(e.target.value)} />
                </div>

                <div className={styles.field}>
                  <span className={styles.fieldLabel}>Linked Approved Billing(s)</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {workspace.billings
                      .filter((b) => !certProjectId || b.projectId === certProjectId)
                      .map((b) => (
                        <label key={b.id} className={styles.btnGhost} style={{ cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={certBillingIds.includes(b.id)}
                            onChange={(e) =>
                              setCertBillingIds((prev) =>
                                e.target.checked ? [...new Set([...prev, b.id])] : prev.filter((id) => id !== b.id)
                              )
                            }
                          />
                          <span>
                            {b.billingNumber} (WHT {fmtPhp(b.creditableIncomeTaxWithheld + b.creditableVatWithheld)})
                          </span>
                        </label>
                      ))}
                  </div>
                </div>

                {certLines.map((line, i) => (
                  <div
                    key={i}
                    className={styles.formGrid4}
                    style={{ gridTemplateColumns: 'minmax(0, 0.85fr) minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 0.75fr) minmax(0, 1fr)' }}
                  >
                    <input type="text" value={line.atcCode} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, atcCode: e.target.value } : r)))} placeholder="ATC" />
                    <select value={line.taxClassification} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxClassification: e.target.value as WithholdingTaxClassification } : r)))}>
                      <option value="EWT_INCOME_TAX">Creditable Income Tax (EWT)</option>
                      <option value="CREDITABLE_VAT">Creditable VAT Withheld</option>
                      <option value="OTHER_WHT">Other WHT</option>
                    </select>
                    <input type="number" step="0.01" value={line.taxableBase} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxableBase: e.target.value } : r)))} placeholder="Taxable Base" />
                    <input type="number" step="0.01" value={line.taxRate} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxRate: e.target.value } : r)))} placeholder="Rate %" />
                    <input type="number" step="0.01" value={line.taxWithheld} onChange={(e) => setCertLines((p) => p.map((r, j) => (j === i ? { ...r, taxWithheld: e.target.value } : r)))} placeholder="Tax Withheld" />
                  </div>
                ))}

                <div className={styles.formGrid3}>
                  <input type="number" step="0.01" value={certUtilized} onChange={(e) => setCertUtilized(e.target.value)} placeholder="Utilized Tax Credit (PHP)" />
                  <input type="text" value={certAmendReason} onChange={(e) => setCertAmendReason(e.target.value)} placeholder="Verification / Amendment reason" />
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
                    className={styles.btnPrimary}
                  >
                    {certEditId ? 'Save Certificate Amendment' : 'Register BIR Form 2307'}
                  </button>
                </div>
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Certificate Ref</th>
                      <th>Withholding Agent &amp; TIN</th>
                      <th>Billings</th>
                      <th>Period</th>
                      <th className={styles.numCell}>EWT</th>
                      <th className={styles.numCell}>VAT WH</th>
                      <th className={styles.numCell}>Verified Credit</th>
                      <th>Status</th>
                      <th className={styles.actionCell}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.certificates.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                          No BIR Form 2307 certificates registered yet.
                        </td>
                      </tr>
                    ) : (
                      workspace.certificates.map((c) => (
                        <tr key={c.id}>
                          <td style={{ fontWeight: 700 }}>{c.certificateRef}</td>
                          <td>
                            {c.withholdingAgent} <span style={{ color: 'var(--text-secondary)' }}>({c.payorTin})</span>
                          </td>
                          <td>{(c.billingNumbers || c.billingIds).join(', ')}</td>
                          <td>
                            {c.taxableMonthOrQuarter} {c.taxableYear}
                          </td>
                          <td className={styles.numCell}>{fmtPhp(c.ewtAmount)}</td>
                          <td className={styles.numCell}>{fmtPhp(c.vatWithheldAmount)}</td>
                          <td className={styles.numCell} style={{ fontWeight: 700, color: '#34d399' }}>
                            {fmtPhp(['VERIFIED', 'UTILIZED'].includes(c.verificationStatus) ? c.totalTaxWithheld : 0)}
                          </td>
                          <td>
                            <span className={badgeTone(c.verificationStatus)}>{c.verificationStatus}</span>
                          </td>
                          <td className={styles.actionCell}>
                            <button type="button" onClick={() => openEditCertificate(c)} className={styles.btnGhost}>
                              Verify / Amend ({c.amendmentHistory.length})
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4B. Retention Register */}
          {deductionsSubTab === 'retention' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Retention Register</h2>
                  <p className={styles.cardSubtitle}>
                    Retention is tracked as a receivable — never treated as an expense or recognized as additional project revenue on release.
                  </p>
                </div>
                <span className={`${styles.badge} ${styles.badgeCyan}`}>
                  Outstanding: {fmtPhp(workspace.retentionRegister.outstandingRetentionBalance)}
                </span>
              </div>

              <div className={styles.disclosureBox}>
                <div className={styles.fieldLabel}>Record Authorized Retention Release</div>
                <div className={styles.formGrid4}>
                  <select value={retReleaseProjectId} onChange={(e) => setRetReleaseProjectId(e.target.value)}>
                    {workspace.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input type="number" step="0.01" placeholder="Release Amount (PHP)" value={retReleaseAmount} onChange={(e) => setRetReleaseAmount(e.target.value)} />
                  <input type="text" placeholder="Release Condition" value={retReleaseCondition} onChange={(e) => setRetReleaseCondition(e.target.value)} />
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
                        'Recorded Retention Release billing. Collect it under Collections to settle the retention balance.'
                      );
                      if (ok) setRetReleaseAmount('');
                    }}
                    className={styles.btnPrimary}
                  >
                    Record Retention Release
                  </button>
                </div>
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Billing Ref</th>
                      <th>Date</th>
                      <th className={styles.numCell}>Retention Deducted</th>
                      <th className={styles.numCell}>Released &amp; Collected</th>
                      <th>Release Condition</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.retentionRegister.entries.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                          No retention deductions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      workspace.retentionRegister.entries.map((r) => (
                        <tr key={r.billingId}>
                          <td style={{ fontWeight: 700 }}>{r.billingNumber}</td>
                          <td>{r.billingDate}</td>
                          <td className={styles.numCell}>{fmtPhp(r.retentionDeducted)}</td>
                          <td className={styles.numCell}>{fmtPhp(r.retentionReleasedCollected)}</td>
                          <td>{r.releaseCondition || '—'}</td>
                          <td>
                            <span className={badgeTone(r.status)}>{r.status.replace(/_/g, ' ')}</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4C. Advances & Recoupment Register */}
          {deductionsSubTab === 'advances' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Advances &amp; Recoupment Register</h2>
                  <p className={styles.cardSubtitle}>
                    Downpayments and mobilization advances are tracked separately from progress revenue and capped at the unrecouped advance balance.
                  </p>
                </div>
                <span className={`${styles.badge} ${styles.badgeCyan}`}>
                  Unrecouped Balance: {fmtPhp(workspace.advanceRegister.remainingUnrecoupedBalance)}
                </span>
              </div>

              <div className={styles.disclosureBox}>
                <div className={styles.fieldLabel}>Request Downpayment or Mobilization Advance</div>
                <div className={styles.formGrid4}>
                  <select value={advProjectId} onChange={(e) => setAdvProjectId(e.target.value)}>
                    {workspace.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select value={advType} onChange={(e) => setAdvType(e.target.value as any)}>
                    <option value="MOBILIZATION_ADVANCE">Mobilization Advance</option>
                    <option value="DOWNPAYMENT">Downpayment</option>
                  </select>
                  <input type="number" step="0.01" placeholder="Gross Advance (PHP)" value={advGross} onChange={(e) => setAdvGross(e.target.value)} />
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
                    className={styles.btnPrimary}
                  >
                    + Request Advance
                  </button>
                </div>
                <div className={styles.formGrid3}>
                  <input type="number" step="0.01" placeholder="EWT Withheld (optional)" value={advEwt} onChange={(e) => setAdvEwt(e.target.value)} />
                  <input type="number" step="0.01" placeholder="VAT Withheld (optional)" value={advVat} onChange={(e) => setAdvVat(e.target.value)} />
                  {workspace.actor.canVerifyCollection && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem' }}>
                      <input type="checkbox" checked={advApproveNow} onChange={(e) => setAdvApproveNow(e.target.checked)} />
                      Approve immediately (authorized approver)
                    </label>
                  )}
                </div>
              </div>

              <div className={styles.grid2}>
                <div className={styles.disclosureBox}>
                  <div className={styles.fieldLabel}>Advances Issued &amp; Collected ({workspace.advanceRegister.advanceBillings.length})</div>
                  {workspace.advanceRegister.advanceBillings.length === 0 ? (
                    <p className={styles.cardSubtitle}>No advance payment requests recorded yet.</p>
                  ) : (
                    workspace.advanceRegister.advanceBillings.map((a) => (
                      <div key={a.billingId} className={styles.metricRow}>
                        <span>
                          <strong>{a.billingNumber}</strong> · {a.billingDate}
                        </span>
                        <span className={styles.metricValue}>
                          {fmtPhp(a.actualAdvanceCollected)} / {fmtPhp(a.grossAdvanceAmount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div className={styles.disclosureBox}>
                  <div className={styles.fieldLabel}>Recoupment History ({workspace.advanceRegister.recoupments.length})</div>
                  {workspace.advanceRegister.recoupments.length === 0 ? (
                    <p className={styles.cardSubtitle}>No advance recoupments applied yet.</p>
                  ) : (
                    workspace.advanceRegister.recoupments.map((r) => (
                      <div key={r.billingId} className={styles.metricRow}>
                        <span>
                          <strong>{r.billingNumber}</strong> · {r.billingDate}
                        </span>
                        <span className={styles.metricValue} style={{ color: '#fbbf24' }}>
                          −{fmtPhp(r.recoupmentAmount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ================================================================== */}
      {/* TAB 5 — REPORTS & RECONCILIATION (8 ESSENTIAL REPORTS + PREVIEW)   */}
      {/* ================================================================== */}
      {activeTab === 'reports' && (
        <section className={styles.metricList} style={{ gap: '18px' }} data-testid="panel-reports">
          <div className={styles.reportGrid}>
            {REPORT_DEFS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setSelectedReport(r.key)}
                className={`${styles.reportCard} ${selectedReport === r.key ? styles.reportCardActive : ''}`}
              >
                <span className={styles.reportCardTitle}>{r.label}</span>
                <span className={styles.reportCardDesc}>{r.desc}</span>
              </button>
            ))}
          </div>

          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h2 className={styles.cardTitle}>{reportSpec.title}</h2>
                <p className={styles.cardSubtitle}>{reportSpec.subtitle}</p>
              </div>
              <div className={styles.actionGroup}>
                <input
                  type="text"
                  placeholder="Filter client/agency…"
                  value={repClient}
                  onChange={(e) => setRepClient(e.target.value)}
                  style={{ padding: '7px 10px', fontSize: '0.8rem' }}
                />
                <button type="button" onClick={() => window.print()} className={styles.btnGhost}>
                  Print
                </button>
                <a href={buildExportUrl('xlsx')} className={styles.btnSecondary} style={{ padding: '8px 14px', fontSize: '0.8rem' }}>
                  Export Excel (.xlsx)
                </a>
                <a href={buildExportUrl('pdf')} className={styles.btnPrimary} style={{ padding: '8px 14px', fontSize: '0.8rem' }}>
                  Export PDF
                </a>
              </div>
            </div>

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {reportSpec.columns.map((c) => (
                      <th key={c.label} className={c.align === 'right' ? styles.numCell : undefined}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {reportSpec.rows.length === 0 ? (
                    <tr>
                      <td colSpan={reportSpec.columns.length} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                        No records match the current report filters.
                      </td>
                    </tr>
                  ) : (
                    reportSpec.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className={reportSpec.columns[cIdx]?.align === 'right' ? styles.numCell : undefined}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                  {reportSpec.totalsRow && (
                    <tr className={styles.totalsRow}>
                      {reportSpec.totalsRow.map((cell, cIdx) => (
                        <td key={cIdx} className={reportSpec.columns[cIdx]?.align === 'right' ? styles.numCell : undefined}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <p className={styles.cardSubtitle} style={{ fontStyle: 'italic' }}>
              {reportSpec.disclaimer}
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
