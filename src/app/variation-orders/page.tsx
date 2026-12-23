'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getAllClientVariationOrders } from '@/app/actions/variationOrderActions';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  formatPhp,
  formatDateManila,
  type ErpColumn,
  type ErpTabItem,
} from '@/components/erp';

type VoTab = 'OVERVIEW' | 'REGISTER' | 'APPROVALS' | 'IMPACT' | 'REPORTS';

export default function VariationOrderDashboard() {
  const [vos, setVos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<VoTab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  useEffect(() => {
    getAllClientVariationOrders()
      .then((data) => setVos(Array.isArray(data) ? data : []))
      .catch((e) => console.error(e))
      .finally(() => setLoading(false));
  }, []);

  const metrics = useMemo(() => {
    const approved = vos.filter((v) => v.currentStatus === 'APPROVED');
    const pending = vos.filter((v) => v.currentStatus !== 'APPROVED' && v.currentStatus !== 'REJECTED');
    const highRisk = vos.filter((v) => v.aiRiskRating === 'HIGH' || v.aiRiskRating === 'CRITICAL');
    const approvedAdditive = approved.reduce((s, v) => s + Number(v.additionalAmount || 0), 0);
    const approvedDeductive = approved.reduce((s, v) => s + Number(v.deductiveAmount || 0), 0);
    const approvedNet = approved.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0);
    return { approved, pending, highRisk, approvedAdditive, approvedDeductive, approvedNet };
  }, [vos]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vos.filter((v) => {
      if (activeTab === 'APPROVALS' && ['APPROVED', 'REJECTED'].includes(String(v.currentStatus || '').toUpperCase())) return false;
      if (statusFilter !== 'ALL' && String(v.currentStatus || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(v.voNumber || '').toLowerCase().includes(q) ||
        String(v.variationType || '').toLowerCase().includes(q) ||
        String(v.detailedDescription || '').toLowerCase().includes(q) ||
        String(v.project?.name || '').toLowerCase().includes(q)
      );
    });
  }, [vos, activeTab, search, statusFilter]);

  const cols: ErpColumn<any>[] = [
    { key: 'voNumber', label: 'VO Number', sortable: true, render: (v) => <strong>{v.voNumber}</strong> },
    { key: 'variationType', label: 'Type', sortable: true, render: (v) => v.variationType || 'Change Order' },
    { key: 'createdAt', label: 'Date', sortable: true, sortValue: (v) => new Date(v.createdAt).getTime(), render: (v) => formatDateManila(v.createdAt) },
    {
      key: 'additionalAmount',
      label: 'Additive',
      align: 'right',
      sortable: true,
      sortValue: (v) => Number(v.additionalAmount || 0),
      render: (v) => <span style={{ color: '#34d399' }}>{formatPhp(v.additionalAmount || 0)}</span>,
    },
    {
      key: 'deductiveAmount',
      label: 'Deductive',
      align: 'right',
      sortable: true,
      sortValue: (v) => Number(v.deductiveAmount || 0),
      render: (v) => <span style={{ color: '#fca5a5' }}>{Number(v.deductiveAmount || 0) > 0 ? `-${formatPhp(v.deductiveAmount)}` : formatPhp(0)}</span>,
    },
    {
      key: 'netVariationAmount',
      label: 'Net Variation',
      align: 'right',
      sortable: true,
      sortValue: (v) => Number(v.netVariationAmount || 0),
      render: (v) => (
        <strong style={{ color: Number(v.netVariationAmount || 0) < 0 ? '#f87171' : '#22d3ee' }}>
          {formatPhp(v.netVariationAmount || 0, { signed: true })}
        </strong>
      ),
    },
    { key: 'aiRiskRating', label: 'Risk', render: (v) => <ErpStatusBadge label={v.aiRiskRating || 'PENDING'} size="xs" /> },
    { key: 'currentStatus', label: 'Status', sortable: true, render: (v) => <ErpStatusBadge label={v.currentStatus} size="xs" /> },
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (v) => (
        <Link href={`/variation-orders/${v.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">
          View
        </Link>
      ),
    },
  ];

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'REGISTER', label: 'Variation Register', badge: vos.length },
    { id: 'CREATE', label: 'Create Variation', href: '/variation-orders/create' },
    { id: 'APPROVALS', label: 'Approvals', badge: metrics.pending.length },
    { id: 'IMPACT', label: 'Contract Impact' },
    { id: 'REPORTS', label: 'Reports' },
  ];

  return (
    <ErpModuleShell
      title="Variation Order Command Center"
      subtitle="Manage additive, deductive, and new work variations with authoritative BOQ pricing and controlled contract impact synchronization."
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Variation Orders' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { if (id !== 'CREATE') { setActiveTab(id as VoTab); setSearch(''); setStatusFilter('ALL'); } }}
      testId="variation-orders-command-center"
      actions={
        <Link href="/variation-orders/create" className="erp-btn erp-btn-primary erp-btn-sm">
          + New Variation Order
        </Link>
      }
    >
      <ErpKpiStrip
        items={[
          { label: 'Total Variations', value: vos.length, sublabel: `${metrics.approved.length} approved · ${metrics.pending.length} pending`, accent: 'cyan' },
          { label: 'Approved Additive', value: formatPhp(metrics.approvedAdditive), sublabel: 'Approved additions only', accent: 'green' },
          { label: 'Approved Deductive', value: formatPhp(metrics.approvedDeductive), sublabel: 'Approved deductions only', accent: 'red' },
          { label: 'Net Approved Impact', value: formatPhp(metrics.approvedNet, { signed: true }), sublabel: 'Draft/pending excluded from contract', accent: 'purple' },
          { label: 'Pending Approvals', value: metrics.pending.length, sublabel: 'Awaiting authorized approval', accent: metrics.pending.length > 0 ? 'amber' : 'neutral' },
          { label: 'High Risk Flags', value: metrics.highRisk.length, sublabel: 'Requires executive scrutiny', accent: metrics.highRisk.length > 0 ? 'red' : 'green' },
        ]}
      />

      {activeTab !== 'IMPACT' && activeTab !== 'REPORTS' && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search VO number, type, or description…"
            filters={[
              {
                id: 'status',
                label: 'Filter status',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'DRAFT', label: 'Draft' },
                  { value: 'SUBMITTED', label: 'Submitted' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'REJECTED', label: 'Rejected' },
                ],
              },
            ]}
            resultCount={`${filtered.length} variation order(s)`}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); }}
          />
          <ErpDataTable
            columns={cols}
            rows={filtered}
            emptyMessage={loading ? 'Loading variation orders…' : 'No variation orders found in the active scope.'}
            testId="variation-orders-table"
            footer={
              <tr>
                <td colSpan={3}>Totals ({filtered.length} variation order(s))</td>
                <td style={{ textAlign: 'right', color: '#34d399' }}>
                  {formatPhp(filtered.reduce((s, v) => s + Number(v.additionalAmount || 0), 0))}
                </td>
                <td style={{ textAlign: 'right', color: '#fca5a5' }}>
                  {formatPhp(filtered.reduce((s, v) => s + Number(v.deductiveAmount || 0), 0))}
                </td>
                <td style={{ textAlign: 'right', color: '#22d3ee' }}>
                  {formatPhp(filtered.reduce((s, v) => s + Number(v.netVariationAmount || 0), 0), { signed: true })}
                </td>
                <td colSpan={3} />
              </tr>
            }
          />
        </>
      )}

      {activeTab === 'IMPACT' && (
        <div className="erp-card">
          <div className="erp-card-header">
            <h3 className="erp-section-title">Approved Contract Impact Summary</h3>
          </div>
          <p className="erp-empty-inline">
            Draft and pending variation orders do <strong>not</strong> alter approved contract values or contractual completion dates. Only approved variations synchronize with Awarded BOQ, Procurement Benchmarks, Accomplishments, Billing, and Finance.
          </p>
          <ErpDataTable
            columns={[
              { key: 'voNumber', label: 'Approved VO', render: (v) => <strong>{v.voNumber}</strong> },
              { key: 'originalContractAmount', label: 'Original Contract', align: 'right', render: (v) => formatPhp(v.originalContractAmount) },
              { key: 'netVariationAmount', label: 'Net Change', align: 'right', render: (v) => formatPhp(v.netVariationAmount, { signed: true }) },
              { key: 'currentRevisedContractAmount', label: 'Revised Contract', align: 'right', render: (v) => <strong>{formatPhp(v.currentRevisedContractAmount)}</strong> },
              { key: 'percentageImpact', label: '% Impact', align: 'right', render: (v) => `${Number(v.percentageImpact || 0).toFixed(2)}%` },
              { key: 'timeImpact', label: 'Time Impact', render: (v) => <ErpStatusBadge label={v.timeImpact || 'TO_BE_EVALUATED'} size="xs" /> },
            ]}
            rows={metrics.approved}
            emptyMessage="No approved variations yet."
          />
        </div>
      )}

      {activeTab === 'REPORTS' && (
        <div className="erp-card">
          <div className="erp-card-header">
            <h3 className="erp-section-title">Variation Order Reports</h3>
          </div>
          <p className="erp-empty-inline">Export authoritative Variation Order Impact and Summary reports (Excel / PDF) from the consolidated Analytics &amp; Reports Center.</p>
          <div className="erp-quick-actions">
            <Link href="/reports?group=progress" className="erp-btn erp-btn-primary erp-btn-sm">Open Progress &amp; VO Reports →</Link>
            <Link href="/accomplishments" className="erp-btn erp-btn-secondary erp-btn-sm">Accomplishments &amp; VOAS Export →</Link>
          </div>
        </div>
      )}
    </ErpModuleShell>
  );
}
