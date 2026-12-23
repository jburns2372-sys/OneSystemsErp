'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import CreateIssuanceModal from './CreateIssuanceModal';
import IssuanceDetailsModal from './IssuanceDetailsModal';
import ReturnDetailsModal from './ReturnDetailsModal';
import CreateReturnModal from './CreateReturnModal';
import PermissionGuard from '@/components/PermissionGuard';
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

type IssuanceTab = 'OVERVIEW' | 'ISSUANCES' | 'RETURNS' | 'CONSUMPTION' | 'REPORTS';

function getItemUnitPrice(item: any): number {
  return Number(
    item?.unitCost ??
      item?.canonicalResource?.targetResourceUnitCost ??
      item?.consolidatedBoqItem?.unitCost ??
      0
  );
}

function getIssuedItemQty(item: any): number {
  if (item?.releasedQty !== undefined && item?.releasedQty !== null && Number(item.releasedQty) > 0) {
    return Number(item.releasedQty);
  }
  return Number(item?.requestedQty ?? item?.quantity ?? item?.qty ?? 0);
}

function getReturnedItemQty(item: any): number {
  return Number(item?.returnedQty ?? item?.quantity ?? item?.qty ?? 0);
}

function getItemUom(item: any): string {
  return String(
    item?.resourceUomNormalized ||
      item?.canonicalResource?.resourceUomNormalized ||
      item?.consolidatedBoqItem?.unit ||
      item?.unit ||
      'unit'
  ).trim();
}

export default function MaterialIssuanceClient({
  issuances,
  projects,
  users,
  returns = [],
  permissions,
  activeProject = null,
}: {
  issuances: any[];
  projects: any[];
  users: any[];
  returns?: any[];
  permissions?: any;
  activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null;
}) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCreateReturnOpen, setIsCreateReturnOpen] = useState(false);
  const slip = useSearchParams()?.get('slip');
  const requested = slip ? issuances.find((item) => item.id === slip) : null;
  const [selectedIssuance, setSelectedIssuance] = useState<any>(requested ?? null);
  const [selectedReturn, setSelectedReturn] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<IssuanceTab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const summary = useMemo(() => {
    const pendingIssuances = issuances.filter((i) => ['PENDING', 'PROCESSED', 'APPROVED'].includes(String(i.status || '').toUpperCase())).length;
    const releasedIssuances = issuances.filter((i) => ['RELEASED', 'COMPLETED'].includes(String(i.status || '').toUpperCase())).length;
    const issuedVal = issuances.reduce(
      (sum, i) =>
        sum +
        (Array.isArray(i.items)
          ? i.items.reduce((is: number, it: any) => is + getIssuedItemQty(it) * getItemUnitPrice(it), 0)
          : 0),
      0
    );
    const returnedVal = returns.reduce(
      (sum, r) =>
        sum +
        (Array.isArray(r.items)
          ? r.items.reduce((rs: number, it: any) => rs + getReturnedItemQty(it) * getItemUnitPrice(it), 0)
          : 0),
      0
    );
    const uoms = new Set<string>();
    const boqAgg = new Map<string, { code: string; desc: string; uom: string; issued: number; returned: number; unitPrice: number; stockAvail: number | null; projectName: string }>();

    for (const iss of issuances) {
      for (const it of iss.items || []) {
        const uom = getItemUom(it);
        uoms.add(uom);
        const code = String(it.canonicalResource?.resourceCode || it.consolidatedBoqItem?.itemCode || it.resourceCode || it.id).trim();
        const key = `${iss.projectId}:${code}:${uom}`;
        const cur = boqAgg.get(key) || {
          code,
          desc: String(it.canonicalResource?.resourceDescription || it.consolidatedBoqItem?.description || it.description || code),
          uom,
          issued: 0,
          returned: 0,
          unitPrice: getItemUnitPrice(it),
          stockAvail: it.canonicalResource?.availablePhysicalStockQty !== undefined ? Number(it.canonicalResource.availablePhysicalStockQty) : null,
          projectName: iss.project?.name || '—',
        };
        cur.issued += getIssuedItemQty(it);
        boqAgg.set(key, cur);
      }
    }
    for (const ret of returns) {
      for (const it of ret.items || []) {
        const uom = getItemUom(it);
        uoms.add(uom);
        const code = String(it.canonicalResource?.resourceCode || it.consolidatedBoqItem?.itemCode || it.resourceCode || it.id).trim();
        const key = `${ret.projectId}:${code}:${uom}`;
        const cur = boqAgg.get(key) || {
          code,
          desc: String(it.canonicalResource?.resourceDescription || it.consolidatedBoqItem?.description || it.description || code),
          uom,
          issued: 0,
          returned: 0,
          unitPrice: getItemUnitPrice(it),
          stockAvail: it.canonicalResource?.availablePhysicalStockQty !== undefined ? Number(it.canonicalResource.availablePhysicalStockQty) : null,
          projectName: ret.project?.name || '—',
        };
        cur.returned += getReturnedItemQty(it);
        boqAgg.set(key, cur);
      }
    }

    return {
      pendingIssuances,
      releasedIssuances,
      issuedVal,
      returnedVal,
      netIssuedVal: Math.max(0, issuedVal - returnedVal),
      uoms: Array.from(uoms),
      consumptionRows: Array.from(boqAgg.values()).map((row, idx) => ({
        id: `${row.code}-${row.uom}-${idx}`,
        ...row,
        netIssued: Math.max(0, row.issued - row.returned),
        netValue: Math.max(0, row.issued - row.returned) * row.unitPrice,
      })),
    };
  }, [issuances, returns]);

  const filteredIssuances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issuances.filter((i) => {
      if (statusFilter !== 'ALL' && String(i.status || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(i.misNumber || '').toLowerCase().includes(q) ||
        String(i.project?.name || '').toLowerCase().includes(q) ||
        String(i.foreman?.name || '').toLowerCase().includes(q)
      );
    });
  }, [issuances, search, statusFilter]);

  const filteredReturns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return returns.filter((r) => {
      if (statusFilter !== 'ALL' && String(r.status || '').toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(r.mrsNumber || '').toLowerCase().includes(q) ||
        String(r.issuance?.misNumber || '').toLowerCase().includes(q) ||
        String(r.project?.name || '').toLowerCase().includes(q)
      );
    });
  }, [returns, search, statusFilter]);

  const issuanceCols: ErpColumn<any>[] = [
    { key: 'misNumber', label: 'Slip No.', sortable: true, render: (i) => <strong>{i.misNumber}</strong> },
    { key: 'createdAt', label: 'Date', sortable: true, sortValue: (i) => new Date(i.createdAt).getTime(), render: (i) => formatDateManila(i.createdAt) },
    { key: 'project', label: 'Project', sortable: true, sortValue: (i) => i.project?.name || '', render: (i) => i.project?.name || '—' },
    { key: 'foreman', label: 'Receiving Person', render: (i) => i.foreman?.name || '—' },
    { key: 'items', label: 'Items / UOM', align: 'center', render: (i) => `${(i.items || []).length} line(s)` },
    {
      key: 'value',
      label: 'Est. Value',
      align: 'right',
      sortValue: (i) => (i.items || []).reduce((s: number, it: any) => s + getIssuedItemQty(it) * getItemUnitPrice(it), 0),
      sortable: true,
      render: (i) =>
        formatPhp(
          (i.items || []).reduce((s: number, it: any) => s + getIssuedItemQty(it) * getItemUnitPrice(it), 0)
        ),
    },
    { key: 'status', label: 'Status', sortable: true, render: (i) => <ErpStatusBadge label={i.status} size="xs" /> },
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (i) => (
        <button
          type="button"
          className="erp-btn erp-btn-secondary erp-btn-xs"
          onClick={(e) => { e.stopPropagation(); setSelectedIssuance(i); }}
        >
          View
        </button>
      ),
    },
  ];

  const returnCols: ErpColumn<any>[] = [
    { key: 'mrsNumber', label: 'MRS No.', sortable: true, render: (r) => <strong>{r.mrsNumber}</strong> },
    { key: 'createdAt', label: 'Date', sortable: true, sortValue: (r) => new Date(r.createdAt).getTime(), render: (r) => formatDateManila(r.createdAt) },
    { key: 'project', label: 'Project', sortable: true, sortValue: (r) => r.project?.name || '', render: (r) => r.project?.name || '—' },
    { key: 'issuance', label: 'Issuance Ref', render: (r) => r.issuance?.misNumber || '—' },
    { key: 'items', label: 'Items', align: 'center', render: (r) => (r.items || []).length },
    { key: 'status', label: 'Status', sortable: true, render: (r) => <ErpStatusBadge label={r.status} size="xs" /> },
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          className="erp-btn erp-btn-secondary erp-btn-xs"
          onClick={(e) => { e.stopPropagation(); setSelectedReturn(r); }}
        >
          View
        </button>
      ),
    },
  ];

  const consumptionCols: ErpColumn<any>[] = [
    { key: 'code', label: 'BOQ / Resource Code', sortable: true, render: (r) => <strong>{r.code}</strong> },
    { key: 'desc', label: 'Material Description', sortable: true, render: (r) => r.desc },
    { key: 'projectName', label: 'Project', sortable: true, render: (r) => r.projectName },
    { key: 'uom', label: 'UOM', align: 'center', render: (r) => r.uom },
    { key: 'issued', label: 'Issued Qty', align: 'right', sortable: true, render: (r) => r.issued.toLocaleString('en-PH') },
    { key: 'returned', label: 'Returned Qty', align: 'right', sortable: true, render: (r) => r.returned.toLocaleString('en-PH') },
    { key: 'netIssued', label: 'Net Issued Qty', align: 'right', sortable: true, render: (r) => <strong>{r.netIssued.toLocaleString('en-PH')}</strong> },
    { key: 'stockAvail', label: 'Stock Available', align: 'right', render: (r) => (r.stockAvail !== null ? r.stockAvail.toLocaleString('en-PH') : '—') },
    { key: 'netValue', label: 'Net Issued Value', align: 'right', sortable: true, render: (r) => formatPhp(r.netValue) },
  ];

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'ISSUANCES', label: 'Issuances', badge: issuances.length },
    { id: 'RETURNS', label: 'Returns', badge: returns.length },
    { id: 'CONSUMPTION', label: 'BOQ Consumption', badge: summary.consumptionRows.length },
    { id: 'REPORTS', label: 'Reports' },
  ];

  return (
    <ErpModuleShell
      title="Material Issuance Command Center"
      subtitle="Track inventory issuances, material returns, and BOQ consumption. Material issuance alone does not recognize installed physical accomplishment."
      scopeLabel={activeProject ? activeProject.name : 'All Authorized Projects'}
      scopeMode={activeProject ? 'Project' : 'Portfolio'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Material Issuance' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { setActiveTab(id as IssuanceTab); setSearch(''); setStatusFilter('ALL'); }}
      testId="material-issuance-command-center"
      actions={
        <>
          <PermissionGuard permissions={permissions} moduleName="MATERIAL_ISSUANCE" action="canCreate">
            <button type="button" onClick={() => setIsCreateReturnOpen(true)} className="erp-btn erp-btn-secondary erp-btn-sm">
              + New Return Slip
            </button>
          </PermissionGuard>
          <PermissionGuard permissions={permissions} moduleName="MATERIAL_ISSUANCE" action="canCreate">
            <button type="button" onClick={() => setIsCreateOpen(true)} className="erp-btn erp-btn-primary erp-btn-sm">
              + New Issuance Slip
            </button>
          </PermissionGuard>
        </>
      }
    >
      <ErpKpiStrip
        items={[
          { label: 'Total Issuances', value: issuances.length, sublabel: `${summary.releasedIssuances} released · ${summary.pendingIssuances} pending`, accent: 'cyan' },
          { label: 'Material Returns', value: returns.length, sublabel: 'Linked to original issuance slips', accent: 'purple' },
          { label: 'Issued Valuation', value: formatPhp(summary.issuedVal), sublabel: 'Delivered stock released to site', accent: 'blue' },
          { label: 'Returned Valuation', value: formatPhp(summary.returnedVal), sublabel: 'Restored to inventory stock', accent: 'amber' },
          { label: 'Net Issued Value', value: formatPhp(summary.netIssuedVal), sublabel: 'Issued minus returned (≠ Installed %)', accent: 'green' },
          { label: 'Units Tracked', value: summary.uoms.length || 0, sublabel: summary.uoms.length > 1 ? 'Mixed UOMs — never summed together' : summary.uoms[0] || 'No items', accent: 'neutral' },
        ]}
      />

      <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
        <div>
          <strong>Inventory &amp; Progress Separation Rule:</strong> Delivered stock, inventory on hand, issued stock, returned stock, and installed physical accomplishment remain strictly separate. Issuing materials never auto-updates BOQ completion percentages or client billing.
        </div>
      </div>

      {(activeTab === 'OVERVIEW' || activeTab === 'ISSUANCES') && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search slip number, project, or receiving person…"
            filters={[
              {
                id: 'status',
                label: 'Filter status',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'PENDING', label: 'Pending' },
                  { value: 'APPROVED', label: 'Approved' },
                  { value: 'RELEASED', label: 'Released' },
                  { value: 'COMPLETED', label: 'Completed' },
                  { value: 'REJECTED', label: 'Rejected' },
                ],
              },
            ]}
            resultCount={`${filteredIssuances.length} issuance(s)`}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); }}
          />
          <ErpDataTable
            columns={issuanceCols}
            rows={filteredIssuances}
            onRowClick={(i) => setSelectedIssuance(i)}
            emptyMessage="No material issuance slips found."
            testId="material-issuance-table"
            footer={
              <tr>
                <td colSpan={5}>Totals ({filteredIssuances.length} slips — quantities not summed across mixed UOMs)</td>
                <td style={{ textAlign: 'right' }}>
                  {formatPhp(
                    filteredIssuances.reduce(
                      (s, i) => s + (i.items || []).reduce((is: number, it: any) => is + getIssuedItemQty(it) * getItemUnitPrice(it), 0),
                      0
                    )
                  )}
                </td>
                <td colSpan={2} />
              </tr>
            }
          />
        </>
      )}

      {activeTab === 'RETURNS' && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search MRS number, issuance ref, or project…"
            resultCount={`${filteredReturns.length} return(s)`}
          />
          <ErpDataTable
            columns={returnCols}
            rows={filteredReturns}
            onRowClick={(r) => setSelectedReturn(r)}
            emptyMessage="No material return slips found."
            testId="material-returns-table"
          />
        </>
      )}

      {activeTab === 'CONSUMPTION' && (
        <ErpDataTable
          columns={consumptionCols}
          rows={summary.consumptionRows}
          emptyMessage="No issued material consumption records yet."
          testId="boq-consumption-table"
          footer={
            <tr>
              <td colSpan={4}>Totals ({summary.uoms.length > 1 ? 'Mixed UOMs — qty not summed' : summary.uoms[0] || '—'})</td>
              <td colSpan={4} style={{ textAlign: 'right', color: '#94a3b8', fontSize: '0.74rem' }}>
                {summary.uoms.length > 1 ? 'Qty summation suppressed for unit safety' : 'Single UOM basis'}
              </td>
              <td style={{ textAlign: 'right' }}>
                {formatPhp(summary.consumptionRows.reduce((s, r) => s + r.netValue, 0))}
              </td>
            </tr>
          }
        />
      )}

      {activeTab === 'REPORTS' && (
        <div className="erp-card">
          <div className="erp-card-header">
            <h3 className="erp-section-title">Material Issuance &amp; BOQ Consumption Reports</h3>
          </div>
          <p className="erp-empty-inline">Export authorized issuance, return, and BOQ consumption summaries in Excel (.xlsx) or PDF (.pdf) from the consolidated Analytics &amp; Reports Center.</p>
          <div className="erp-quick-actions">
            <Link href="/reports?group=operational" className="erp-btn erp-btn-primary erp-btn-sm">Open Operational Reports →</Link>
            <Link href="/inventory" className="erp-btn erp-btn-secondary erp-btn-sm">Check Inventory Valuation →</Link>
          </div>
        </div>
      )}

      {isCreateOpen && (
        <CreateIssuanceModal
          projects={projects}
          users={users}
          activeProject={activeProject}
          onClose={() => setIsCreateOpen(false)}
        />
      )}

      {slip && !requested && <p role="alert" className="erp-alert erp-alert-warning">This slip is unavailable. Check the active project and your access.</p>}
      {selectedIssuance && (
        <IssuanceDetailsModal
          issuance={selectedIssuance}
          users={users}
          onClose={() => setSelectedIssuance(null)}
        />
      )}

      {selectedReturn && (
        <ReturnDetailsModal
          materialReturn={selectedReturn}
          users={users}
          onClose={() => setSelectedReturn(null)}
        />
      )}
      {isCreateReturnOpen && (
        <CreateReturnModal
          releasedIssuances={issuances.filter((i) => i.status === 'RELEASED')}
          onClose={() => setIsCreateReturnOpen(false)}
        />
      )}
    </ErpModuleShell>
  );
}
