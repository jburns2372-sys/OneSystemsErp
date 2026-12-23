'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  ErpDetailDrawer,
  formatPhp,
  type ErpColumn,
  type ErpTabItem,
} from '@/components/erp';

type SubTab = 'OVERVIEW' | 'SUBCONTRACTS' | 'JOB_ORDERS' | 'PROGRESS_BILLING' | 'FINANCIAL_CONTROL' | 'CLOSEOUT';

function computePackageFinancials(pkg: any) {
  const original = Number(pkg.originalContractAmount ?? pkg.contractAmount ?? 0);
  const billings: any[] = Array.isArray(pkg.billings) ? pkg.billings : [];
  const vos: any[] = Array.isArray(pkg.variationOrders) ? pkg.variationOrders : [];
  const approvedVos = vos
    .filter((v) => String(v.currentStatus || '').toUpperCase() === 'APPROVED')
    .reduce((s, v) => s + Number(v.netVariationAmount || 0), 0);
  const revised = original + approvedVos;
  const billedGross = billings.length > 0
    ? billings.reduce((s, b) => s + Number(b.currentGross || 0), 0)
    : Number(pkg.totalBilledAmount || 0);
  const retention = billings.reduce((s, b) => s + Number(b.retentionDeduction || 0), 0);
  const wht = billings.reduce((s, b) => s + Number(b.whtDeduction || 0), 0);
  const otherDed = billings.reduce(
    (s, b) => s + Number(b.mobilizationDeduction || 0) + Number(b.backCharges || 0) + Number(b.materialCharges || 0) + Number(b.penalties || 0) + Number(b.otherDeductions || 0),
    0
  );
  const netPayable = billings.reduce((s, b) => s + Number(b.netPayable || 0), 0);
  const outstanding = billings.length > 0
    ? billings.reduce((s, b) => s + Number(b.remainingBalance ?? (b.paymentStatus === 'PAID' ? 0 : b.netPayable ?? 0)), 0)
    : Number(pkg.totalPayable || 0);
  const paid = Math.max(0, netPayable - outstanding);
  return { original, approvedVos, revised, billedGross, retention, wht, otherDed, netPayable, paid, outstanding, billings };
}

export default function SubcontractCommandCenterClient({
  packages,
  jobOrders,
  variationOrders,
  scopeLabel,
}: {
  packages: any[];
  jobOrders: any[];
  variationOrders: any[];
  scopeLabel: string;
}) {
  const [activeTab, setActiveTab] = useState<SubTab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedStatement, setSelectedStatement] = useState<any>(null);

  const enriched = useMemo(
    () => packages.map((p) => ({ ...p, fin: computePackageFinancials(p) })),
    [packages]
  );

  const totals = useMemo(() => {
    const totalContract = enriched.reduce((s, p) => s + p.fin.revised, 0);
    const totalBilled = enriched.reduce((s, p) => s + p.fin.billedGross, 0);
    const totalRetention = enriched.reduce((s, p) => s + p.fin.retention, 0);
    const totalPaid = enriched.reduce((s, p) => s + p.fin.paid, 0);
    const totalPayable = enriched.reduce((s, p) => s + p.fin.outstanding, 0);
    const approvedVoCount = variationOrders.filter((v) => v.currentStatus === 'APPROVED').length;
    return { totalContract, totalBilled, totalRetention, totalPaid, totalPayable, approvedVoCount };
  }, [enriched, variationOrders]);

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((p) => {
      if (statusFilter !== 'ALL' && String(p.status || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(p.packageNumber || '').toLowerCase().includes(q) ||
        String(p.scopeOfWork || '').toLowerCase().includes(q) ||
        String(p.subcontractor?.companyName || p.subcontractor?.name || '').toLowerCase().includes(q) ||
        String(p.project?.name || '').toLowerCase().includes(q)
      );
    });
  }, [enriched, search, statusFilter]);

  const pkgCols: ErpColumn<any>[] = [
    { key: 'packageNumber', label: 'Package No.', sortable: true, render: (p) => <strong>{p.packageNumber}</strong> },
    { key: 'subcontractor', label: 'Subcontractor', sortable: true, sortValue: (p) => p.subcontractor?.companyName || '', render: (p) => p.subcontractor?.companyName || p.subcontractor?.name || '—' },
    { key: 'scopeOfWork', label: 'Scope of Work', render: (p) => p.scopeOfWork || '—' },
    { key: 'contract', label: 'Revised Contract', align: 'right', sortable: true, sortValue: (p) => p.fin.revised, render: (p) => formatPhp(p.fin.revised) },
    { key: 'billed', label: 'Billed Gross', align: 'right', sortable: true, sortValue: (p) => p.fin.billedGross, render: (p) => formatPhp(p.fin.billedGross) },
    { key: 'retention', label: 'Retention', align: 'right', render: (p) => formatPhp(p.fin.retention) },
    { key: 'outstanding', label: 'Outstanding Payable', align: 'right', sortable: true, sortValue: (p) => p.fin.outstanding, render: (p) => <strong style={{ color: p.fin.outstanding > 0 ? '#fbbf24' : '#34d399' }}>{formatPhp(p.fin.outstanding)}</strong> },
    { key: 'status', label: 'Status', sortable: true, render: (p) => <ErpStatusBadge label={p.status} size="xs" /> },
    {
      key: 'action',
      label: 'Actions',
      align: 'right',
      render: (p) => (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
          <button type="button" onClick={(e) => { e.stopPropagation(); setSelectedStatement(p); }} className="erp-btn erp-btn-ghost erp-btn-xs">
            Statement
          </button>
          <Link href={`/subcontracting/packages/${p.id}`} className="erp-btn erp-btn-secondary erp-btn-xs" onClick={(e) => e.stopPropagation()}>
            Open
          </Link>
        </div>
      ),
    },
  ];

  const joCols: ErpColumn<any>[] = [
    { key: 'joNumber', label: 'JO Number', sortable: true, render: (j) => <strong>{j.joNumber || j.referenceNumber || j.id.slice(0, 8)}</strong> },
    { key: 'title', label: 'Scope / Description', render: (j) => j.title || j.scopeOfWork || '—' },
    { key: 'contractAmount', label: 'Amount', align: 'right', sortable: true, sortValue: (j) => Number(j.contractAmount || j.totalAmount || 0), render: (j) => formatPhp(j.contractAmount || j.totalAmount || 0) },
    { key: 'status', label: 'Status', sortable: true, render: (j) => <ErpStatusBadge label={j.status} size="xs" /> },
    { key: 'action', label: 'Action', align: 'right', render: (j) => <Link href={`/job-orders/${j.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">Open</Link> },
  ];

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'SUBCONTRACTS', label: 'Subcontracts', badge: packages.length },
    { id: 'JOB_ORDERS', label: 'Job Orders', badge: jobOrders.length },
    { id: 'PROGRESS_BILLING', label: 'Progress & Billing' },
    { id: 'FINANCIAL_CONTROL', label: 'Financial Control' },
    { id: 'CLOSEOUT', label: 'Closeout' },
  ];

  return (
    <ErpModuleShell
      title="Subcontracting & Job Order Command Center"
      subtitle="Master register, progress billing, retention, deductions, and consolidated account statements reconciled with Finance."
      scopeLabel={scopeLabel}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Subcontracting & Job Orders' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { setActiveTab(id as SubTab); setSearch(''); setStatusFilter('ALL'); }}
      testId="subcontracting-command-center"
      actions={
        <>
          <Link href="/subcontracting/subcontractors" className="erp-btn erp-btn-secondary erp-btn-sm">Subcontractors</Link>
          <Link href="/job-orders/create" className="erp-btn erp-btn-secondary erp-btn-sm">+ New Job Order</Link>
          <Link href="/subcontracting/create" className="erp-btn erp-btn-primary erp-btn-sm">+ New Subcontract</Link>
        </>
      }
    >
      <ErpKpiStrip
        items={[
          { label: 'Active Subcontracts', value: packages.length, sublabel: `${totals.approvedVoCount} approved variation(s)`, accent: 'cyan' },
          { label: 'Active Job Orders', value: jobOrders.length, accent: 'blue' },
          { label: 'Total Revised Value', value: formatPhp(totals.totalContract), sublabel: 'Contract + approved VOs', accent: 'neutral' },
          { label: 'Total Billed (Gross)', value: formatPhp(totals.totalBilled), sublabel: 'Distinct from client billing', accent: 'purple' },
          { label: 'Total Retention Held', value: formatPhp(totals.totalRetention), accent: 'amber' },
          { label: 'Outstanding Payables', value: formatPhp(totals.totalPayable), sublabel: `Paid: ${formatPhp(totals.totalPaid)}`, accent: totals.totalPayable > 0 ? 'amber' : 'green', testId: 'subcontract-total-payable' },
        ]}
      />

      {(activeTab === 'OVERVIEW' || activeTab === 'SUBCONTRACTS') && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search package number, subcontractor, or scope…"
            filters={[
              {
                id: 'status',
                label: 'Filter status',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'DRAFT', label: 'Draft' },
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'COMPLETED', label: 'Completed' },
                ],
              },
            ]}
            resultCount={`${filteredPackages.length} package(s)`}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); }}
          />
          <ErpDataTable
            columns={pkgCols}
            rows={filteredPackages}
            onRowClick={(p) => setSelectedStatement(p)}
            emptyMessage="No subcontract packages found in the active scope."
            testId="subcontract-master-register"
            footer={
              <tr>
                <td colSpan={3}>Totals ({filteredPackages.length} packages)</td>
                <td style={{ textAlign: 'right' }}>{formatPhp(filteredPackages.reduce((s, p) => s + p.fin.revised, 0))}</td>
                <td style={{ textAlign: 'right' }}>{formatPhp(filteredPackages.reduce((s, p) => s + p.fin.billedGross, 0))}</td>
                <td style={{ textAlign: 'right' }}>{formatPhp(filteredPackages.reduce((s, p) => s + p.fin.retention, 0))}</td>
                <td style={{ textAlign: 'right', color: '#fbbf24' }}>{formatPhp(filteredPackages.reduce((s, p) => s + p.fin.outstanding, 0))}</td>
                <td colSpan={2} />
              </tr>
            }
          />
        </>
      )}

      {activeTab === 'JOB_ORDERS' && (
        <ErpDataTable
          columns={joCols}
          rows={jobOrders}
          emptyMessage="No job orders recorded in the active scope."
          testId="job-orders-register"
        />
      )}

      {activeTab === 'PROGRESS_BILLING' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Progress &amp; Billing Hubs</h3>
          <p className="erp-empty-inline">Certified subcontractor progress and billing remain strictly separated from client Progress Billing and physical BOQ accomplishment.</p>
          <div className="erp-quick-actions">
            <Link href="/subcontracting/progress-hub" className="erp-btn erp-btn-primary erp-btn-sm">Subcontract Progress &amp; Payments Hub</Link>
            <Link href="/job-orders/progress-hub" className="erp-btn erp-btn-secondary erp-btn-sm">Job Order Progress Hub</Link>
            <Link href="/subcontracting/variations" className="erp-btn erp-btn-secondary erp-btn-sm">Subcontract Variations</Link>
          </div>
        </div>
      )}

      {activeTab === 'FINANCIAL_CONTROL' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Retention, Advances &amp; Finance Reconciliation</h3>
          <p className="erp-empty-inline">Reconcile subcontractor retention, advance recoupment, back charges, and unpaid balances directly with Finance Payables.</p>
          <div className="erp-quick-actions">
            <Link href="/subcontracting/retention" className="erp-btn erp-btn-primary erp-btn-sm">Retention Payables</Link>
            <Link href="/supplier-payables" className="erp-btn erp-btn-secondary erp-btn-sm">Open Finance Payables</Link>
            <Link href="/reports?group=operational" className="erp-btn erp-btn-secondary erp-btn-sm">Account Statement Reports</Link>
          </div>
        </div>
      )}

      {activeTab === 'CLOSEOUT' && (
        <div className="erp-card">
          <h3 className="erp-section-title">Closeout, Accreditation &amp; Administration</h3>
          <div className="erp-quick-actions">
            <Link href="/subcontracting/subcontractors" className="erp-btn erp-btn-secondary erp-btn-sm">Subcontractors &amp; Accreditation</Link>
            <Link href="/subcontracting/progress-hub/report-viewer" className="erp-btn erp-btn-secondary erp-btn-sm">Report Viewer</Link>
            <Link href="/reports?group=operational" className="erp-btn erp-btn-primary erp-btn-sm">Export Statements</Link>
          </div>
        </div>
      )}

      <ErpDetailDrawer
        open={Boolean(selectedStatement)}
        title={selectedStatement ? `Account Statement — ${selectedStatement.packageNumber}` : ''}
        subtitle={selectedStatement?.subcontractor?.companyName || selectedStatement?.scopeOfWork || ''}
        onClose={() => setSelectedStatement(null)}
        headerActions={
          selectedStatement && (
            <Link href={`/subcontracting/packages/${selectedStatement.id}`} className="erp-btn erp-btn-primary erp-btn-xs">
              Open Package →
            </Link>
          )
        }
        testId="subcontract-account-statement-drawer"
      >
        {selectedStatement && (
          <>
            <ErpKpiStrip
              minCardWidth={160}
              items={[
                { label: 'Original Amount', value: formatPhp(selectedStatement.fin.original) },
                { label: 'Approved VOs', value: formatPhp(selectedStatement.fin.approvedVos, { signed: true }), accent: 'purple' },
                { label: 'Revised Amount', value: formatPhp(selectedStatement.fin.revised), accent: 'cyan' },
                { label: 'Billed (Gross)', value: formatPhp(selectedStatement.fin.billedGross), accent: 'blue' },
                { label: 'Deductions (Ret/WHT/Other)', value: formatPhp(selectedStatement.fin.retention + selectedStatement.fin.wht + selectedStatement.fin.otherDed), accent: 'amber' },
                { label: 'Payments Made', value: formatPhp(selectedStatement.fin.paid), accent: 'green' },
                { label: 'Outstanding Balance', value: formatPhp(selectedStatement.fin.outstanding), accent: selectedStatement.fin.outstanding > 0 ? 'amber' : 'green' },
              ]}
            />
            <h4 className="erp-section-title">Billings Breakdown ({selectedStatement.fin.billings.length})</h4>
            <div className="erp-table-wrap">
              <div className="erp-table-scroll">
                <table className="erp-table erp-table-compact">
                  <thead>
                    <tr>
                      <th>Billing No.</th>
                      <th style={{ textAlign: 'right' }}>Gross</th>
                      <th style={{ textAlign: 'right' }}>Retention</th>
                      <th style={{ textAlign: 'right' }}>Net Payable</th>
                      <th style={{ textAlign: 'right' }}>Remaining</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedStatement.fin.billings.length === 0 ? (
                      <tr><td colSpan={6} className="erp-table-empty">No billings recorded yet.</td></tr>
                    ) : selectedStatement.fin.billings.map((b: any) => (
                      <tr key={b.id}>
                        <td><strong>{b.billingNumber}</strong></td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(b.currentGross)}</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(b.retentionDeduction || 0)}</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(b.netPayable)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: Number(b.remainingBalance || 0) > 0 ? '#fbbf24' : '#34d399' }}>
                          {formatPhp(b.remainingBalance ?? 0)}
                        </td>
                        <td><ErpStatusBadge label={b.paymentStatus || b.status} size="xs" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </ErpDetailDrawer>
    </ErpModuleShell>
  );
}
