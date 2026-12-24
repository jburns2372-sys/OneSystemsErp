'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpStatusBadge,
  formatPhp,
  formatDateManila,
  formatRoleLabel,
  formatPayrollPeriodType,
  type ErpTabItem,
} from '@/components/erp';

type ReportGroup = 'executive' | 'financial' | 'operational' | 'progress' | 'resource' | 'compliance';

export default function ReportsClient({
  financialData,
  projectData = [],
  inventoryData = [],
  scopeLabel = 'All Authorized Projects',
  scopeMode = 'Portfolio',
  activeProjectId = null,
  authorizedProjects = [],
  access = { isAdmin: false, canViewPayroll: false, canViewEquipment: false },
  extraData = {},
}: {
  financialData: any;
  projectData: any[];
  inventoryData: any[];
  scopeLabel?: string;
  scopeMode?: string;
  activeProjectId?: string | null;
  authorizedProjects?: Array<{ id: string; name: string }>;
  access?: { isAdmin: boolean; canViewPayroll: boolean; canViewEquipment: boolean };
  extraData?: Record<string, any[]>;
}) {
  const searchParams = useSearchParams();
  const initialParam = (searchParams?.get('group') || 'financial').toLowerCase() as ReportGroup;
  const validGroups: ReportGroup[] = ['executive', 'financial', 'operational', 'progress', 'resource', 'compliance'];
  const [group, setGroup] = useState<ReportGroup>(validGroups.includes(initialParam) ? initialParam : 'financial');
  const [search, setSearch] = useState('');
  const [opView, setOpView] = useState<'PROCUREMENT' | 'INVENTORY' | 'ISSUANCE' | 'SUBCONTRACT'>('PROCUREMENT');
  const [compView, setCompView] = useState<'DOCUMENTS' | 'USERS' | 'ASSIGNMENTS' | 'AUDIT'>('DOCUMENTS');

  const finRows: any[] = Array.isArray(financialData?.projectFinancials) ? financialData.projectFinancials : [];
  const companyBreakdown: any[] = Array.isArray(financialData?.companyBreakdown) ? financialData.companyBreakdown : [];
  const totalRevised = finRows.reduce((s, r) => s + Number(r.revisedContract ?? r.budget ?? 0), 0);
  const totalActual = finRows.reduce((s, r) => s + Number(r.actualCostConsumedAccrual ?? r.expenses ?? 0), 0);
  const totalLedger = finRows.reduce((s, r) => s + Number(r.deliveredLedgerTotal ?? 0), 0);
  const totalBilled = finRows.reduce((s, r) => s + Number(r.totalBilled ?? 0), 0);
  const totalRetentionHeld = finRows.reduce((s, r) => s + Number(r.totalRetentionHeld ?? 0), 0);
  const totalWithholdingTax = finRows.reduce((s, r) => s + Number(r.totalWithholdingTax ?? 0), 0);
  const totalNetBilled = finRows.reduce((s, r) => s + Number(r.totalNetBilled ?? r.totalBilled ?? 0), 0);
  const totalCollected = finRows.reduce((s, r) => s + Number(r.totalCollected ?? 0), 0);
  const totalReceivables = finRows.reduce((s, r) => s + Number(r.receivables ?? 0), 0);
  const totalPayables = Number(financialData?.globalOutstandingPayables || 0);
  const supplierPayables = Number(financialData?.globalSupplierPayables || 0);
  const subcontractPayables = Number(financialData?.globalSubcontractPayables || 0);

  const exportCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const metaHeader = [
      [`OneSystemsERP Report: ${filename}`],
      [`Scope: ${scopeLabel} (${scopeMode})`],
      [`Generated (Asia/Manila): ${new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}`],
      [`Currency: PHP`],
      [],
    ];
    const body = [headers, ...rows];
    const csv = [...metaHeader, ...body]
      .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename.replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const tabs: ErpTabItem[] = [
    { id: 'executive', label: '1. Executive Reports' },
    { id: 'financial', label: '2. Financial Reports' },
    { id: 'operational', label: '3. Operational Reports' },
    { id: 'progress', label: '4. Progress & Scheduling' },
    { id: 'resource', label: '5. Resource Reports' },
    { id: 'compliance', label: '6. Compliance & Admin' },
  ];

  const q = search.trim().toLowerCase();
  const matchQ = (obj: any) => !q || JSON.stringify(obj).toLowerCase().includes(q);
  const exportTargetPid = activeProjectId || authorizedProjects[0]?.id || '';

  const filteredFin = useMemo(() => finRows.filter(matchQ), [finRows, q]);
  const filteredProj = useMemo(() => (projectData || []).filter(matchQ), [projectData, q]);
  const filteredInv = useMemo(() => (inventoryData || []).filter(matchQ), [inventoryData, q]);

  return (
    <ErpModuleShell
      title="Analytics & Reports Center"
      subtitle="Six authoritative report groups reconciled with live ERP records. Print to PDF or export CSV/Excel/PDF matching on-screen scope and filters."
      scopeLabel={scopeLabel}
      scopeMode={scopeMode}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Reports' }]}
      tabs={tabs}
      activeTab={group}
      onTabChange={(id) => { setGroup(id as ReportGroup); setSearch(''); }}
      testId="reports-command-center"
      actions={
        <>
          <a
            href={`/api/reports/export?group=${encodeURIComponent(group === 'operational' ? 'operational' : group === 'compliance' ? 'compliance' : 'financial')}`}
            className="erp-btn erp-btn-secondary erp-btn-sm no-print-nav"
            data-testid="btn-export-reports-xlsx"
          >
            Export Excel (.xlsx)
          </a>
          <button
            type="button"
            className="erp-btn erp-btn-secondary erp-btn-sm no-print-nav"
            onClick={() =>
              exportCsv(
                `OneSystemsERP_${group}_report`,
                group === 'financial' || group === 'executive'
                  ? ['Project', 'Status', 'Original Contract', 'Approved VOs', 'Revised Contract', 'Actual Cost (Accrual)', 'Delivered Ledger Basis', 'Gross Billed', 'Retention Held', 'Withholding Tax', 'Net Billed', 'Collected', 'Net Collectible Receivables (AR)', 'Subcon Payables']
                  : ['Project', 'Status', 'Accomplishment %'],
                group === 'financial' || group === 'executive'
                  ? filteredFin.map((r) => [r.projectName, r.status, r.originalContract ?? r.budget, r.approvedVariations ?? 0, r.revisedContract ?? r.budget, r.actualCostConsumedAccrual ?? r.expenses, r.deliveredLedgerTotal ?? 0, r.totalBilled ?? 0, r.totalRetentionHeld ?? 0, r.totalWithholdingTax ?? 0, r.totalNetBilled ?? r.totalBilled ?? 0, r.totalCollected ?? 0, r.receivables ?? 0, r.subcontractPayables ?? 0])
                  : filteredProj.map((p) => [p.projectName, p.status, Number(p.accomplishment || 0).toFixed(2)])
              )
            }
          >
            Export CSV
          </button>
          <button type="button" className="erp-btn erp-btn-primary erp-btn-sm no-print-nav" onClick={() => window.print()}>
            Print to PDF
          </button>
        </>
      }
    >
      <style dangerouslySetInnerHTML={{
        __html: `
          @media print {
            .no-print-nav, .erp-tabs, .erp-toolbar { display: none !important; }
            .erp-table-wrap, .erp-card, .erp-kpi-card { background: #fff !important; color: #000 !important; border-color: #cbd5e1 !important; }
            .erp-table th, .erp-table td { color: #000 !important; border-color: #cbd5e1 !important; }
          }
        `,
      }} />

      <ErpKpiStrip
        items={[
          { label: 'Revised Contract', value: formatPhp(totalRevised), sublabel: 'Original + approved VOs', accent: 'cyan' },
          { label: 'Actual Cost (Accrual)', value: formatPhp(totalActual), sublabel: 'Matches Project Summary', accent: 'red' },
          { label: 'Delivered Ledger Basis', value: formatPhp(totalLedger), sublabel: 'Distinct from consumed cost', accent: 'neutral' },
          { label: 'Gross Billed', value: formatPhp(totalBilled), sublabel: `Net ${formatPhp(totalNetBilled)} · Collected ${formatPhp(totalCollected)}`, accent: 'green' },
          { label: 'Net Collectible Receivables (AR)', value: formatPhp(totalReceivables), sublabel: `Ret. ${formatPhp(totalRetentionHeld)} · WHT ${formatPhp(totalWithholdingTax)}`, accent: totalReceivables > 0 ? 'amber' : 'green', testId: 'reports-net-collectible-ar' },
          { label: 'Outstanding Payables', value: formatPhp(totalPayables), sublabel: `Supplier ${formatPhp(supplierPayables)} · Subcon ${formatPhp(subcontractPayables)}`, accent: totalPayables > 0 ? 'amber' : 'green', testId: 'reports-outstanding-payables' },
        ]}
      />

      <ErpFilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={`Filter ${group} reports by project, number, or keyword…`}
      />

      {/* GROUP 1 & 2: EXECUTIVE & FINANCIAL */}
      {(group === 'executive' || group === 'financial') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {companyBreakdown.length > 0 && (
            <div className="erp-table-wrap" data-testid="reports-company-breakdown">
              <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--glass-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <strong style={{ color: '#f8fafc', fontSize: '0.9rem' }}>Company-Level Consolidated Breakdown</strong>
                  <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                    Independent legal-entity ledgers retained — zero double counting across contractor companies.
                  </div>
                </div>
                <ErpStatusBadge label={`${companyBreakdown.length} ${companyBreakdown.length === 1 ? 'Company' : 'Companies'}`} tone="info" size="xs" />
              </div>
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Contractor Company</th>
                      <th style={{ textAlign: 'center' }}>Projects</th>
                      <th style={{ textAlign: 'right' }}>Revised Contract</th>
                      <th style={{ textAlign: 'right' }}>Actual Cost (Accrual)</th>
                      <th style={{ textAlign: 'right' }}>Gross Billed</th>
                      <th style={{ textAlign: 'right' }}>Collected</th>
                      <th style={{ textAlign: 'right' }}>Net Collectible AR</th>
                      <th style={{ textAlign: 'right' }}>Outstanding Payables</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companyBreakdown.map((c: any) => (
                      <tr key={c.companyId || c.companyCode}>
                        <td>
                          <strong style={{ color: '#f8fafc' }}>{c.companyName}</strong>
                          <span style={{ marginLeft: '6px', fontSize: '0.72rem', color: '#38bdf8' }}>({c.companyCode})</span>
                        </td>
                        <td style={{ textAlign: 'center' }}>{c.projectCount}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatPhp(c.revisedContract)}</td>
                        <td style={{ textAlign: 'right', color: '#fca5a5' }}>{formatPhp(c.actualCostConsumedAccrual)}</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(c.totalBilled)}</td>
                        <td style={{ textAlign: 'right', color: '#34d399' }}>{formatPhp(c.totalCollected)}</td>
                        <td style={{ textAlign: 'right', color: '#fbbf24' }}>{formatPhp(c.receivables)}</td>
                        <td style={{ textAlign: 'right', color: Number(c.totalOutstandingLiabilities || 0) > 0 ? '#fbbf24' : '#34d399' }}>
                          {formatPhp(c.totalOutstandingLiabilities)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="erp-table-wrap" data-testid="reports-financial-table">
          <div className="erp-table-scroll">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Company</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Original Contract</th>
                  <th style={{ textAlign: 'right' }}>Approved VOs</th>
                  <th style={{ textAlign: 'right' }}>Revised Contract</th>
                  <th style={{ textAlign: 'right' }}>Cost Target (BAC)</th>
                  <th style={{ textAlign: 'right' }}>Actual Cost (Accrual)</th>
                  <th style={{ textAlign: 'right' }}>Delivered Ledger Basis</th>
                  <th style={{ textAlign: 'right' }}>Net Collectible AR</th>
                  <th style={{ textAlign: 'right' }}>Payables (AP)</th>
                </tr>
              </thead>
              <tbody>
                {filteredFin.length === 0 ? (
                  <tr><td colSpan={11} className="erp-table-empty">No project financial rows match your filter.</td></tr>
                ) : filteredFin.map((r) => (
                  <tr key={r.projectId}>
                    <td><Link href={`/projects/${r.projectId}`} style={{ color: '#67e8f9', fontWeight: 600 }}>{r.projectName}</Link></td>
                    <td style={{ fontSize: '0.78rem', color: '#cbd5e1', whiteSpace: 'nowrap' }}>{r.companyCode || '—'}</td>
                    <td><ErpStatusBadge label={r.status} size="xs" /></td>
                    <td style={{ textAlign: 'right' }}>{formatPhp(r.originalContract ?? r.budget)}</td>
                    <td style={{ textAlign: 'right', color: '#a78bfa' }}>{formatPhp(r.approvedVariations ?? 0, { signed: true })}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatPhp(r.revisedContract ?? r.budget)}</td>
                    <td style={{ textAlign: 'right', color: '#94a3b8' }}>{r.approvedCostTarget != null ? formatPhp(r.approvedCostTarget) : 'Not Set'}</td>
                    <td style={{ textAlign: 'right', color: '#fca5a5', fontWeight: 700 }}>{formatPhp(r.actualCostConsumedAccrual ?? r.expenses)}</td>
                    <td style={{ textAlign: 'right', color: '#94a3b8' }}>{formatPhp(r.deliveredLedgerTotal ?? 0)}</td>
                    <td style={{ textAlign: 'right', color: '#fbbf24' }}>{formatPhp(r.receivables ?? 0)}</td>
                    <td style={{ textAlign: 'right', color: Number(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0) > 0 ? '#fbbf24' : '#34d399' }}>
                      {formatPhp(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>Totals ({filteredFin.length} projects · PHP)</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.originalContract ?? r.budget ?? 0), 0))}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.approvedVariations ?? 0), 0), { signed: true })}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.revisedContract ?? r.budget ?? 0), 0))}</td>
                  <td style={{ textAlign: 'right' }}>—</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.actualCostConsumedAccrual ?? r.expenses ?? 0), 0))}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.deliveredLedgerTotal ?? 0), 0))}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.receivables ?? 0), 0))}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(filteredFin.reduce((s, r) => s + Number(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0), 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
        </div>
      )}

      {/* GROUP 3: OPERATIONAL REPORTS */}
      {group === 'operational' && (
        <>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {(['PROCUREMENT', 'INVENTORY', 'ISSUANCE', 'SUBCONTRACT'] as const).map((v) => (
              <button key={v} type="button" onClick={() => setOpView(v)} className={`erp-btn erp-btn-sm ${opView === v ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>
                {v === 'PROCUREMENT' ? `POs & MRFs (${(extraData.pos || []).length})` : v === 'INVENTORY' ? `Inventory Valuation (${filteredInv.length})` : v === 'ISSUANCE' ? `Material Issuances (${(extraData.issuances || []).length})` : `Subcontract Statements (${(extraData.subcontracts || []).length})`}
              </button>
            ))}
          </div>

          {opView === 'PROCUREMENT' && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>PO Number</th><th>Project</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Total Amount</th><th>Status</th><th>Date</th></tr></thead>
              <tbody>{(extraData.pos || []).filter(matchQ).map((po: any) => (
                <tr key={po.id}><td><strong>{po.poNumber}</strong></td><td>{po.mr?.project?.name || '—'}</td><td>{po.supplier?.name || '—'}</td><td style={{ textAlign: 'right' }}>{formatPhp(po.totalAmount)}</td><td><ErpStatusBadge label={po.status} size="xs" /></td><td>{formatDateManila(po.createdAt)}</td></tr>
              ))}</tbody>
            </table></div></div>
          )}

          {opView === 'INVENTORY' && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Project</th><th>Code</th><th>Description</th><th>UOM</th><th style={{ textAlign: 'right' }}>On Hand</th><th style={{ textAlign: 'right' }}>Unit Cost</th><th style={{ textAlign: 'right' }}>Total Value</th></tr></thead>
              <tbody>{filteredInv.map((it: any) => (
                <tr key={it.stockId || `${it.projectId}-${it.itemCode}`}><td>{it.projectName || '—'}</td><td><strong>{it.itemCode}</strong></td><td>{it.description}</td><td>{it.unit}</td><td style={{ textAlign: 'right' }}>{Number(it.quantityOnHand || 0).toLocaleString('en-PH')}</td><td style={{ textAlign: 'right' }}>{formatPhp(it.unitCost)}</td><td style={{ textAlign: 'right' }}>{formatPhp(it.totalValue)}</td></tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={6}>Total Inventory Valuation (Mixed UOMs — Qty not summed)</td><td style={{ textAlign: 'right' }}>{formatPhp(filteredInv.reduce((s, i) => s + Number(i.totalValue || 0), 0))}</td></tr></tfoot>
            </table></div></div>
          )}

          {opView === 'ISSUANCE' && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Slip No.</th><th>Project</th><th style={{ textAlign: 'center' }}>Lines</th><th>Status</th><th>Date</th></tr></thead>
              <tbody>{(extraData.issuances || []).filter(matchQ).map((iss: any) => (
                <tr key={iss.id}><td><strong>{iss.misNumber}</strong></td><td>{iss.project?.name || '—'}</td><td style={{ textAlign: 'center' }}>{iss._count?.items || 0}</td><td><ErpStatusBadge label={iss.status} size="xs" /></td><td>{formatDateManila(iss.createdAt)}</td></tr>
              ))}</tbody>
            </table></div></div>
          )}

          {opView === 'SUBCONTRACT' && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Billing No.</th><th>Project</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>Retention</th><th style={{ textAlign: 'right' }}>Net Payable</th><th style={{ textAlign: 'right' }}>Balance</th><th>Status</th></tr></thead>
              <tbody>{(extraData.subcontracts || []).filter(matchQ).map((sb: any) => (
                <tr key={sb.id}><td><strong>{sb.billingNumber}</strong></td><td>{sb.project?.name || '—'}</td><td style={{ textAlign: 'right' }}>{formatPhp(sb.currentGross)}</td><td style={{ textAlign: 'right' }}>{formatPhp(sb.retentionDeduction || 0)}</td><td style={{ textAlign: 'right' }}>{formatPhp(sb.netPayable)}</td><td style={{ textAlign: 'right', fontWeight: 700, color: Number(sb.remainingBalance || 0) > 0 ? '#fbbf24' : '#34d399' }}>{formatPhp(sb.remainingBalance ?? 0)}</td><td><ErpStatusBadge label={sb.paymentStatus || sb.status} size="xs" /></td></tr>
              ))}</tbody>
            </table></div></div>
          )}
        </>
      )}

      {/* GROUP 4: PROGRESS & SCHEDULING (LINKS TO 16 ACCOMPLISHMENT + 24 SCHEDULING EXPORTS) */}
      {group === 'progress' && (
        <>
          <div className="erp-card">
            <h3 className="erp-section-title">Authoritative Excel (.xlsx) &amp; PDF (.pdf) Progress / EVM Exports</h3>
            <p className="erp-empty-inline">Download directly from the verified Accomplishment &amp; Scheduling report engines (respecting RBAC &amp; project scope).</p>
            {exportTargetPid && (
              <div className="erp-quick-actions">
                {(['SWA', 'PAR', 'PPR', 'PBS', 'VOAS', 'EVM', 'CSF'] as const).map((code) => (
                  <span key={code} style={{ display: 'inline-flex', gap: '4px' }}>
                    <a href={`/api/accomplishments/export?projectId=${encodeURIComponent(exportTargetPid)}&report=${code}&format=xlsx`} className="erp-btn erp-btn-secondary erp-btn-xs">{code} .xlsx</a>
                    <a href={`/api/accomplishments/export?projectId=${encodeURIComponent(exportTargetPid)}&report=${code}&format=pdf`} className="erp-btn erp-btn-ghost erp-btn-xs">{code} .pdf</a>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
            <thead><tr><th>Project</th><th>Status</th><th>Start Date</th><th>End Date</th><th style={{ textAlign: 'right' }}>Physical %</th></tr></thead>
            <tbody>{filteredProj.map((p: any) => (
              <tr key={p.projectId}><td><strong>{p.projectName}</strong></td><td><ErpStatusBadge label={p.status} size="xs" /></td><td>{formatDateManila(p.startDate)}</td><td>{formatDateManila(p.endDate)}</td><td style={{ textAlign: 'right', fontWeight: 700, color: '#22d3ee' }}>{Number(p.accomplishment || 0).toFixed(2)}%</td></tr>
            ))}</tbody>
          </table></div></div>
        </>
      )}

      {/* GROUP 5: RESOURCE REPORTS (STRICT RBAC GATED) */}
      {group === 'resource' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {access.canViewPayroll ? (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Payroll Batch</th><th>Type</th><th>Cutoff Start</th><th>Cutoff End</th><th style={{ textAlign: 'center' }}>Payrolls / DTRs</th><th>Status</th></tr></thead>
              <tbody>{(extraData.payrollPeriods || []).filter(matchQ).map((pp: any) => (
                <tr key={pp.id}><td><strong>{pp.payrollBatchNumber || pp.id}</strong></td><td>{formatPayrollPeriodType(pp.periodType)}</td><td>{formatDateManila(pp.startDate)}</td><td>{formatDateManila(pp.endDate)}</td><td style={{ textAlign: 'center' }}>{pp._count?.payrolls || 0} / {pp._count?.dtrs || 0}</td><td><ErpStatusBadge label={pp.status} size="xs" /></td></tr>
              ))}</tbody>
            </table></div></div>
          ) : (
            <div className="erp-alert erp-alert-warning">Payroll reports are restricted to authorized HR, Payroll, Finance, and Administrative roles.</div>
          )}
          {access.canViewEquipment && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Asset Code</th><th>Name</th><th>Category</th><th>Ownership</th><th>Status</th></tr></thead>
              <tbody>{(extraData.equipments || []).filter(matchQ).map((eq: any) => (
                <tr key={eq.id}><td><strong>{eq.code || eq.equipmentCode || '—'}</strong></td><td>{eq.name}</td><td>{eq.category || '—'}</td><td>{eq.ownershipType || 'OWNED'}</td><td><ErpStatusBadge label={eq.status} size="xs" /></td></tr>
              ))}</tbody>
            </table></div></div>
          )}
        </div>
      )}

      {/* GROUP 6: COMPLIANCE & ADMINISTRATIVE REPORTS */}
      {group === 'compliance' && (
        <>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setCompView('DOCUMENTS')} className={`erp-btn erp-btn-sm ${compView === 'DOCUMENTS' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>Document Register ({(extraData.vaultDocs || []).length})</button>
            {access.isAdmin && (
              <>
                <button type="button" onClick={() => setCompView('USERS')} className={`erp-btn erp-btn-sm ${compView === 'USERS' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>User Directory ({(extraData.adminUsers || []).length})</button>
                <button type="button" onClick={() => setCompView('ASSIGNMENTS')} className={`erp-btn erp-btn-sm ${compView === 'ASSIGNMENTS' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>Project Assignments ({(extraData.adminAssignments || []).length})</button>
                <button type="button" onClick={() => setCompView('AUDIT')} className={`erp-btn erp-btn-sm ${compView === 'AUDIT' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>Audit History ({(extraData.recentAudits || []).length})</button>
                <Link href="/admin/security" className="erp-btn erp-btn-secondary erp-btn-sm">Security (SOC) →</Link>
              </>
            )}
          </div>

          {compView === 'DOCUMENTS' && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Filename</th><th>Project</th><th>Role</th><th>Size</th><th>SHA-256 Prefix</th><th>Uploaded</th></tr></thead>
              <tbody>{(extraData.vaultDocs || []).filter(matchQ).map((d: any) => (
                <tr key={d.id}><td><strong>{d.fileName}</strong></td><td>{d.project?.name || '—'}</td><td>{d.documentRole}</td><td>{Math.max(1, Math.round(Number(d.byteSize || 0) / 1024))} KB</td><td><code>{d.sha256Prefix}</code></td><td>{formatDateManila(d.createdAt)}</td></tr>
              ))}</tbody>
            </table></div></div>
          )}
          {compView === 'USERS' && access.isAdmin && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th></tr></thead>
              <tbody>{(extraData.adminUsers || []).filter(matchQ).map((u: any) => (
                <tr key={u.id}><td><strong>{u.name}</strong></td><td>{u.email}</td><td>{formatRoleLabel(u.role)}</td><td><ErpStatusBadge label={u.status || 'ACTIVE'} size="xs" /></td><td>{formatDateManila(u.lastLoginAt, true)}</td></tr>
              ))}</tbody>
            </table></div></div>
          )}
          {compView === 'ASSIGNMENTS' && access.isAdmin && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>User</th><th>Project</th><th>Project Role</th><th>Access Level</th><th>Status</th></tr></thead>
              <tbody>{(extraData.adminAssignments || []).filter(matchQ).map((a: any) => (
                <tr key={a.id}><td><strong>{a.user?.name || a.user?.email}</strong></td><td>{a.project?.name}</td><td>{formatRoleLabel(a.projectRole)}</td><td>{a.accessLevel}</td><td><ErpStatusBadge label={a.assignmentStatus} size="xs" /></td></tr>
              ))}</tbody>
            </table></div></div>
          )}
          {compView === 'AUDIT' && access.isAdmin && (
            <div className="erp-table-wrap"><div className="erp-table-scroll"><table className="erp-table">
              <thead><tr><th>Timestamp</th><th>Module</th><th>Action</th><th>Actor ID</th></tr></thead>
              <tbody>{(extraData.recentAudits || []).filter(matchQ).map((l: any) => (
                <tr key={l.id}><td>{formatDateManila(l.createdAt, true)}</td><td><strong>{l.moduleName}</strong></td><td>{l.actionType}</td><td><code>{l.userId || '—'}</code></td></tr>
              ))}</tbody>
            </table></div></div>
          )}
        </>
      )}
    </ErpModuleShell>
  );
}
