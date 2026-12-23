'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import CreatePeriodModal from './CreatePeriodModal';
import WorkerFormModal from './WorkerFormModal';
import AIPayrollAssistant from './AIPayrollAssistant';
import { deletePayrollPeriod } from '../actions/payrollEngine';
import ApplicableRulesPanel from '@/components/ApplicableRulesPanel';
import PermissionGuard from '@/components/PermissionGuard';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  formatPhp,
  formatDateManila,
  formatPayrollPeriodType,
  formatPayrollCutoffRange,
  type ErpColumn,
  type ErpTabItem,
} from '@/components/erp';

type PayrollTab = 'OVERVIEW' | 'WORKERS' | 'ATTENDANCE' | 'PROCESSING' | 'PAYMENTS' | 'REPORTS';

export default function PayrollClient({
  periods,
  workers,
  projects,
  currentUserId,
  permissions,
  activeProject = null,
}: {
  periods: any[];
  workers: any[];
  projects: any[];
  currentUserId: string;
  permissions?: any;
  activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<PayrollTab>('OVERVIEW');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isWorkerModalOpen, setIsWorkerModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const handleDeletePeriod = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (confirm('Are you sure you want to delete this payroll period? All associated DTRs will be removed. This action cannot be undone.')) {
      try {
        const res = await deletePayrollPeriod(id);
        if (res.success) {
          router.refresh();
        } else {
          alert(res.error || 'Failed to delete period');
        }
      } catch (err: any) {
        alert(err.message || 'An error occurred');
      }
    }
  };

  const metrics = useMemo(() => {
    const activeWorkers = workers.filter((w) => String(w.employmentStatus || 'ACTIVE').toUpperCase() === 'ACTIVE').length;
    const totalPayrolls = periods.reduce((s, p) => s + Number(p._count?.payrolls || 0), 0);
    const totalDtrs = periods.reduce((s, p) => s + Number(p._count?.dtrs || 0), 0);
    const approvedPeriods = periods.filter((p) => ['APPROVED', 'RELEASED', 'LOCKED', 'POSTED'].includes(String(p.status || '').toUpperCase())).length;
    const grossTotal = periods.reduce((s, p) => s + Number(p.totalGross || 0), 0);
    const netTotal = periods.reduce((s, p) => s + Number(p.totalNet || 0), 0);
    const deductionsTotal = periods.reduce((s, p) => s + Number(p.totalDeductions || 0), 0);
    const paidTotal = periods.reduce((s, p) => s + Number(p.totalPaid || 0), 0);
    return {
      activeWorkers,
      totalPayrolls,
      totalDtrs,
      approvedPeriods,
      grossTotal,
      netTotal,
      deductionsTotal,
      paidTotal,
      outstandingTotal: Math.max(0, netTotal - paidTotal),
    };
  }, [periods, workers]);

  const filteredPeriods = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periods.filter((p) => {
      if (statusFilter !== 'ALL' && String(p.status || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(p.payrollBatchNumber || '').toLowerCase().includes(q) ||
        formatPayrollPeriodType(p.periodType).toLowerCase().includes(q) ||
        formatPayrollCutoffRange(p.startDate, p.endDate).toLowerCase().includes(q) ||
        String(p.status || '').toLowerCase().includes(q)
      );
    });
  }, [periods, search, statusFilter]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      if (!q) return true;
      return (
        String(w.workerId || '').toLowerCase().includes(q) ||
        `${w.firstName || ''} ${w.lastName || ''}`.toLowerCase().includes(q) ||
        String(w.designation || '').toLowerCase().includes(q) ||
        String(w.employmentType || '').toLowerCase().includes(q)
      );
    });
  }, [workers, search]);

  const downloadWorkersCSV = () => {
    const headers = ['ID / EMP NO', 'FIRST NAME', 'LAST NAME', 'DESIGNATION', 'TYPE', 'PAYMENT BASIS', 'DAILY RATE'];
    const rows = workers.map((w) => [
      w.workerId || 'N/A',
      w.firstName || '',
      w.lastName || '',
      w.designation || '',
      w.workerType || '',
      w.paymentBasis || '',
      w.dailyRate || 0,
    ]);
    const csvContent = [headers.join(','), ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Workers_Directory_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'WORKERS', label: 'Workers', badge: workers.length },
    { id: 'ATTENDANCE', label: 'Attendance & Timekeeping', badge: metrics.totalDtrs },
    { id: 'PROCESSING', label: 'Payroll Processing', badge: periods.length },
    { id: 'PAYMENTS', label: 'Payroll Payments' },
    { id: 'REPORTS', label: 'Reports' },
  ];

  const periodColumns: ErpColumn<any>[] = [
    {
      key: 'cutoff',
      label: 'Cutoff Window & Batch',
      sortable: true,
      sortValue: (p) => new Date(p.startDate).getTime(),
      render: (period) => {
        const s = new Date(period.startDate);
        const startMonth = s.getMonth() + 1;
        const startYear = s.getFullYear();
        const hasLabelMismatch =
          Number(period.month) !== startMonth || Number(period.year) !== startYear;
        const typeLabel = formatPayrollPeriodType(period.periodType);
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <strong style={{ color: '#f8fafc' }}>
              {formatPayrollCutoffRange(period.startDate, period.endDate)}
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '0.75rem', color: '#94a3b8' }}>
              <span>{typeLabel}</span>
              <span>·</span>
              <span>Batch {String(period.month).padStart(2, '0')}/{period.year}</span>
              {period.payrollBatchNumber && (
                <>
                  <span>·</span>
                  <code>{period.payrollBatchNumber}</code>
                </>
              )}
              {hasLabelMismatch && (
                <span
                  title={`Historical batch tag (${period.month}/${period.year}) reflects when the period record was opened, while actual cutoff dates span ${formatPayrollCutoffRange(period.startDate, period.endDate)}.`}
                  className="erp-badge"
                  style={{ background: 'rgba(245,158,11,0.12)', borderColor: 'rgba(245,158,11,0.35)', color: '#fde68a', fontSize: '0.65rem', padding: '1px 6px' }}
                >
                  Batch Tag ≠ Cutoff Month
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'startDate',
      label: 'Start Date',
      sortable: true,
      sortValue: (p) => new Date(p.startDate).getTime(),
      render: (p) => formatDateManila(p.startDate),
    },
    {
      key: 'payrollDate',
      label: 'Payroll Date',
      sortable: true,
      sortValue: (p) => new Date(p.payrollDate).getTime(),
      render: (p) => formatDateManila(p.payrollDate),
    },
    {
      key: 'records',
      label: 'Payrolls / DTRs',
      align: 'center',
      sortable: true,
      sortValue: (p) => Number(p._count?.payrolls || 0),
      render: (p) => (
        <span title={`${p._count?.payrolls || 0} computed worker payroll record(s) from ${p._count?.dtrs || 0} daily time record (DTR) log(s)`}>
          <strong style={{ color: '#67e8f9' }}>{p._count?.payrolls || 0} payroll{(p._count?.payrolls || 0) === 1 ? '' : 's'}</strong>
          <span style={{ color: '#64748b' }}> · </span>
          <span style={{ color: '#cbd5e1' }}>{p._count?.dtrs || 0} DTR{(p._count?.dtrs || 0) === 1 ? '' : 's'}</span>
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      sortValue: (p) => p.status,
      render: (p) => <ErpStatusBadge label={p.status} size="xs" />,
    },
    {
      key: 'actions',
      label: 'Action',
      align: 'right',
      render: (period) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              router.push(`/payroll/${period.id}`);
            }}
            className="erp-btn erp-btn-secondary erp-btn-xs"
          >
            Manage
          </button>
          {period.status === 'DRAFT' && (
            <button
              type="button"
              onClick={(e) => handleDeletePeriod(e, period.id)}
              className="erp-btn erp-btn-danger erp-btn-xs"
            >
              Delete
            </button>
          )}
        </div>
      ),
    },
  ];

  const workerColumns: ErpColumn<any>[] = [
    { key: 'workerId', label: 'Emp No.', sortable: true, render: (w) => <strong>{w.workerId || 'N/A'}</strong> },
    { key: 'lastName', label: 'Worker Name', sortable: true, render: (w) => `${w.lastName}, ${w.firstName} ${w.middleName || ''}` },
    { key: 'designation', label: 'Designation', sortable: true, render: (w) => w.designation || '—' },
    { key: 'employmentType', label: 'Type', sortable: true, render: (w) => <ErpStatusBadge label={w.employmentType} tone="info" size="xs" /> },
    {
      key: 'dailyRate',
      label: 'Daily Rate',
      align: 'right',
      sortable: true,
      sortValue: (w) => Number(w.dailyRate || 0),
      render: (w) => (permissions?.IS_GUEST_USER ? '****' : formatPhp(w.dailyRate)),
    },
    {
      key: 'actions',
      label: 'Action',
      align: 'right',
      render: (w) =>
        !permissions?.IS_GUEST_USER ? (
          <button
            type="button"
            onClick={() => router.push(`/workers/${w.id}/edit`)}
            className="erp-btn erp-btn-secondary erp-btn-xs"
          >
            Edit
          </button>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <ErpModuleShell
      title="Workforce & Payroll Command Center"
      subtitle="Manage payroll periods, daily time records, labor cost allocations, and site workers. Payroll workers are distinct from authenticated ERP login accounts."
      scopeLabel={activeProject ? activeProject.name : 'All Authorized Projects'}
      scopeMode={activeProject ? 'Project' : 'Portfolio'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Workforce & Payroll' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { setActiveTab(id as PayrollTab); setSearch(''); setStatusFilter('ALL'); }}
      testId="payroll-command-center"
      actions={
        <>
          <Link href="/payroll/company" className="erp-btn erp-btn-secondary erp-btn-sm">
            Company Payroll
          </Link>
          <Link href="/payroll/settings" className="erp-btn erp-btn-secondary erp-btn-sm">
            Settings
          </Link>
          <PermissionGuard permissions={permissions} moduleName="PAYROLL" action="canCreate">
            <button type="button" onClick={() => setIsCreateOpen(true)} className="erp-btn erp-btn-primary erp-btn-sm">
              + Open New Period
            </button>
          </PermissionGuard>
        </>
      }
    >
      <ApplicableRulesPanel moduleName="Payroll" />

      <ErpKpiStrip
        items={[
          { label: 'Active Workers', value: metrics.activeWorkers, sublabel: 'Site/project workforce (non-login)', accent: 'cyan' },
          { label: 'Payroll Periods', value: periods.length, sublabel: `${metrics.approvedPeriods} approved / locked`, accent: 'blue' },
          { label: 'Computed Payrolls / DTRs', value: `${metrics.totalPayrolls} / ${metrics.totalDtrs}`, sublabel: 'Worker payroll rows · DTR entries', accent: 'purple' },
          { label: 'Gross Payroll', value: permissions?.IS_GUEST_USER ? '****' : formatPhp(metrics.grossTotal), sublabel: 'Sum of scoped periods', accent: 'neutral' },
          { label: 'Total Deductions', value: permissions?.IS_GUEST_USER ? '****' : formatPhp(metrics.deductionsTotal), sublabel: 'SSS, PhilHealth, Pag-IBIG, Tax', accent: 'amber' },
          { label: 'Net / Outstanding', value: permissions?.IS_GUEST_USER ? '****' : formatPhp(metrics.netTotal), sublabel: `Paid: ${permissions?.IS_GUEST_USER ? '****' : formatPhp(metrics.paidTotal)} · Bal: ${permissions?.IS_GUEST_USER ? '****' : formatPhp(metrics.outstandingTotal)}`, accent: metrics.outstandingTotal > 0 ? 'amber' : 'green' },
        ]}
      />

      {(activeTab === 'OVERVIEW' || activeTab === 'PROCESSING' || activeTab === 'ATTENDANCE') && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search batch number, cutoff dates, or period type…"
            filters={[
              {
                id: 'status',
                label: 'Filter by status',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'DRAFT', label: 'Draft' },
                  { value: 'FOR_REVIEW', label: 'For Review' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'RELEASED', label: 'Released' },
                  { value: 'LOCKED', label: 'Locked' },
                ],
              },
            ]}
            resultCount={`${filteredPeriods.length} period(s)`}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); }}
          />
          <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
            <div>
              <strong>Period &amp; Record Count Note:</strong> Records labeled <code>Batch 12/2026 · Project Cutoff</code> reflect the historical batch creation month while actual attendance cutoffs (e.g., <strong>Feb 1–6, 2027</strong>, paid <strong>Feb 8, 2027</strong>) govern calculations. The counts column displays computed worker payroll rows alongside daily time record (DTR) logs (e.g., <strong>2 payrolls · 8 DTRs</strong>). Locked payroll records are never silently altered.
            </div>
          </div>
          <ErpDataTable
            columns={periodColumns}
            rows={filteredPeriods}
            onRowClick={(p) => router.push(`/payroll/${p.id}`)}
            emptyMessage="No payroll periods found in the active scope."
            testId="payroll-periods-table"
          />
        </>
      )}

      {activeTab === 'WORKERS' && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search worker ID, name, designation, or type…"
            resultCount={`${filteredWorkers.length} worker(s)`}
            rightSlot={
              <div style={{ display: 'flex', gap: '8px' }}>
                <PermissionGuard permissions={permissions} moduleName="WORKER_DATABASE" action="canExport">
                  <button type="button" onClick={downloadWorkersCSV} className="erp-btn erp-btn-secondary erp-btn-sm">
                    Export CSV
                  </button>
                </PermissionGuard>
                <PermissionGuard permissions={permissions} moduleName="WORKER_DATABASE" action="canCreate">
                  <button type="button" onClick={() => { setEditingWorker(null); setIsWorkerModalOpen(true); }} className="erp-btn erp-btn-primary erp-btn-sm">
                    + Add Worker
                  </button>
                </PermissionGuard>
              </div>
            }
          />
          <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
            <div>
              <strong>Workforce Separation:</strong> Payroll workers listed here are employee/field records for DTR and payroll computation only. Adding a worker does <em>not</em> automatically create an authenticated ERP login account.
            </div>
          </div>
          <ErpDataTable
            columns={workerColumns}
            rows={filteredWorkers}
            emptyMessage="No workers found in the active project scope."
            testId="payroll-workers-table"
          />
        </>
      )}

      {activeTab === 'PAYMENTS' && (
        <div className="erp-card">
          <div className="erp-card-header">
            <h3 className="erp-section-title">Payroll Disbursement &amp; Payment Queues</h3>
          </div>
          <p className="erp-empty-inline">Use the authorized payroll payment engines below to manage approved payslips, bank batches, and payment exceptions. Duplicate payroll payments are prevented server-side.</p>
          <div className="erp-quick-actions">
            <Link href="/payroll-payments/dashboard" className="erp-btn erp-btn-primary erp-btn-sm">Payment Dashboard</Link>
            <Link href="/payroll-payments/queue" className="erp-btn erp-btn-secondary erp-btn-sm">Payment Queue</Link>
            <Link href="/payroll-payments/exceptions" className="erp-btn erp-btn-secondary erp-btn-sm">Exceptions</Link>
            <Link href="/finance/approved-payslips" className="erp-btn erp-btn-secondary erp-btn-sm">Approved Payslips</Link>
            <Link href="/finance/payment-batches" className="erp-btn erp-btn-secondary erp-btn-sm">Payment Batches</Link>
          </div>
        </div>
      )}

      {activeTab === 'REPORTS' && (
        <div className="erp-card">
          <div className="erp-card-header">
            <h3 className="erp-section-title">Workforce &amp; Labor Cost Reports</h3>
          </div>
          <p className="erp-empty-inline">Generate authorized Excel/PDF payroll summaries and labor cost allocation reports from the consolidated Analytics &amp; Reports Center.</p>
          <div className="erp-quick-actions">
            <Link href="/reports?group=resource" className="erp-btn erp-btn-primary erp-btn-sm">Open Resource Reports →</Link>
            <Link href="/payroll/company" className="erp-btn erp-btn-secondary erp-btn-sm">Company Payroll Scope →</Link>
          </div>
        </div>
      )}

      {isCreateOpen && (
        <CreatePeriodModal
          onClose={() => setIsCreateOpen(false)}
          currentUserId={currentUserId}
          projects={projects}
          activeProject={activeProject}
        />
      )}

      {isWorkerModalOpen && (
        <WorkerFormModal
          worker={editingWorker}
          onClose={() => { setIsWorkerModalOpen(false); setEditingWorker(null); }}
        />
      )}

      <AIPayrollAssistant />
    </ErpModuleShell>
  );
}
