import Link from 'next/link';
import { getFinancialReport } from '@/app/actions/reportActions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { ErpModuleShell, ErpKpiStrip, formatPhp } from '@/components/erp';

export const dynamic = 'force-dynamic';

export default async function FinanceHub() {
  const [resolvedScope, finData] = await Promise.all([
    resolveAuthoritativeProjectScope(),
    getFinancialReport().catch(() => ({ projectFinancials: [], globalOutstandingPayables: 0 })),
  ]);

  const rows: any[] = Array.isArray(finData?.projectFinancials) ? finData.projectFinancials : [];
  const totalOriginal = rows.reduce((s, r) => s + Number(r.originalContract ?? r.budget ?? 0), 0);
  const totalRevised = rows.reduce((s, r) => s + Number(r.revisedContract ?? r.budget ?? 0), 0);
  const totalActual = rows.reduce((s, r) => s + Number(r.actualCostConsumedAccrual ?? r.expenses ?? 0), 0);
  const totalDeliveredLedger = rows.reduce((s, r) => s + Number(r.deliveredLedgerTotal ?? 0), 0);
  const totalBilled = rows.reduce((s, r) => s + Number(r.totalBilled || 0), 0);
  const totalRetentionHeld = rows.reduce((s, r) => s + Number(r.totalRetentionHeld || 0), 0);
  const totalWithholdingTax = rows.reduce((s, r) => s + Number(r.totalWithholdingTax || 0), 0);
  const totalBillingDeductions = rows.reduce((s, r) => s + Number(r.totalBillingDeductions || 0), 0);
  const totalNetBilled = rows.reduce((s, r) => s + Number(r.totalNetBilled ?? r.totalBilled ?? 0), 0);
  const totalCollected = rows.reduce((s, r) => s + Number(r.totalCollected || 0), 0);
  const totalReceivables = rows.reduce((s, r) => s + Number(r.receivables || 0), 0);
  const totalPayables = Number(finData?.globalOutstandingPayables || 0);
  const supplierPayables = Number((finData as any)?.globalSupplierPayables || 0);
  const subcontractPayables = Number((finData as any)?.globalSubcontractPayables || 0);

  const modules = [
    { title: 'Collections (AR)', desc: 'Record client collections, partial receipts, and authorized reversals linked to progress billings.', href: '/collections', cta: 'Open Collections', accent: '#34d399' },
    { title: 'Supplier & Subcontract Payables (AP)', desc: 'Track unpaid supplier PO invoices and subcontract billing balances.', href: '/supplier-payables', cta: 'Open Payables', accent: '#fbbf24' },
    { title: 'Expenses Ledger', desc: 'Review, approve, and categorize direct site and overhead expenses.', href: '/expenses', cta: 'Manage Expenses', accent: '#22d3ee' },
    { title: 'Petty Cash Funds', desc: 'Manage custodian funds, liquidations, and replenishment requests.', href: '/petty-cash', cta: 'Open Petty Cash', accent: '#a78bfa' },
    { title: 'Payment Batches & Payslips', desc: 'Review approved payroll accounts and disbursement batches.', href: '/finance/payment-batches', cta: 'Open Payment Batches', accent: '#60a5fa' },
    { title: 'Financial Reports Center', desc: 'Contract vs cost target, aging, retention/WHT, and Excel/PDF exports.', href: '/reports?group=financial', cta: 'Open Financial Reports', accent: '#94a3b8' },
  ];

  return (
    <ErpModuleShell
      title="Finance Command Center"
      subtitle="Consolidated receivables, collections, supplier & subcontract payables, expenses, and cash control reconciled with Project Command Center."
      scopeLabel={resolvedScope.scopeLabel}
      scopeMode={resolvedScope.activeProjectId ? 'Project' : 'Portfolio'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Finance' }]}
      testId="finance-command-center"
      actions={
        <>
          <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">Collections</Link>
          <Link href="/supplier-payables" className="erp-btn erp-btn-secondary erp-btn-sm">Payables</Link>
          <Link href="/reports?group=financial" className="erp-btn erp-btn-primary erp-btn-sm">Financial Reports</Link>
        </>
      }
    >
      <ErpKpiStrip
        minCardWidth={210}
        items={[
          { label: 'Revised Contract', value: formatPhp(totalRevised), sublabel: `Original ${formatPhp(totalOriginal)}`, accent: 'cyan' },
          { label: 'Actual Cost (Accrual)', value: formatPhp(totalActual), sublabel: 'Matches Project Summary basis', accent: 'red' },
          { label: 'Gross Billed', value: formatPhp(totalBilled), sublabel: `Net Billed ${formatPhp(totalNetBilled)} (Ret/WHT ${formatPhp(totalBillingDeductions)})`, accent: 'blue' },
          { label: 'Total Collected', value: formatPhp(totalCollected), sublabel: 'Verified posted client receipts', accent: 'green', href: '/collections' },
          { label: 'Net Collectible Receivables (AR)', value: formatPhp(totalReceivables), sublabel: `Ret. Held ${formatPhp(totalRetentionHeld)} · WHT ${formatPhp(totalWithholdingTax)}`, accent: totalReceivables > 0 ? 'amber' : 'green', href: '/collections', testId: 'finance-net-collectible-ar' },
          { label: 'Outstanding Liabilities (AP)', value: formatPhp(totalPayables), sublabel: `Supplier ${formatPhp(supplierPayables)} · Subcon ${formatPhp(subcontractPayables)}`, accent: totalPayables > 0 ? 'amber' : 'green', href: '/supplier-payables' },
        ]}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(270px, 100%), 1fr))', gap: '12px' }}>
        {modules.map((m) => (
          <Link key={m.title} href={m.href} className="erp-card" style={{ textDecoration: 'none', borderTop: `2px solid ${m.accent}`, justifyContent: 'space-between' }}>
            <div>
              <h3 style={{ margin: '0 0 6px', fontSize: '0.96rem', color: 'var(--text-primary)' }}>{m.title}</h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{m.desc}</p>
            </div>
            <span style={{ color: m.accent, fontSize: '0.8rem', fontWeight: 700 }}>{m.cta} →</span>
          </Link>
        ))}
      </div>

      <div className="erp-table-wrap">
        <div className="erp-table-scroll">
          <table className="erp-table" data-testid="finance-project-summary-table">
            <thead>
              <tr>
                <th>Project</th>
                <th style={{ textAlign: 'right' }}>Original Contract</th>
                <th style={{ textAlign: 'right' }}>Revised Contract</th>
                <th style={{ textAlign: 'right' }}>Actual Cost (Accrual)</th>
                <th style={{ textAlign: 'right' }}>Gross / Net Billed</th>
                <th style={{ textAlign: 'right' }}>Ret. &amp; WHT</th>
                <th style={{ textAlign: 'right' }}>Net Collectible AR</th>
                <th style={{ textAlign: 'right' }}>Outstanding AP</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="erp-table-empty">No authorized project financial rows available.</td></tr>
              ) : rows.map((r) => (
                <tr key={r.projectId}>
                  <td>
                    <Link href={`/projects/${r.projectId}`} style={{ color: '#67e8f9', fontWeight: 600, textDecoration: 'none' }}>
                      {r.projectName}
                    </Link>
                  </td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(r.originalContract ?? r.budget)}</td>
                  <td style={{ textAlign: 'right', color: '#67e8f9', fontWeight: 600 }}>{formatPhp(r.revisedContract ?? r.budget)}</td>
                  <td style={{ textAlign: 'right', color: '#fca5a5' }}>{formatPhp(r.actualCostConsumedAccrual ?? r.expenses)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <div>{formatPhp(r.totalBilled ?? 0)}</div>
                    <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Net: {formatPhp(r.totalNetBilled ?? r.totalBilled ?? 0)}</div>
                  </td>
                  <td style={{ textAlign: 'right', color: '#94a3b8' }}>
                    <div>{formatPhp(r.totalBillingDeductions ?? 0)}</div>
                    <div style={{ fontSize: '0.7rem' }}>Ret {formatPhp(r.totalRetentionHeld ?? 0)} · WHT {formatPhp(r.totalWithholdingTax ?? 0)}</div>
                  </td>
                  <td style={{ textAlign: 'right', color: '#fbbf24', fontWeight: 700 }}>{formatPhp(r.receivables ?? 0)}</td>
                  <td style={{ textAlign: 'right', color: Number(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0) > 0 ? '#fbbf24' : '#34d399' }}>
                    {formatPhp(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0)}
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td>Totals ({rows.length} projects · PHP)</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(totalOriginal)}</td>
                  <td style={{ textAlign: 'right', color: '#67e8f9' }}>{formatPhp(totalRevised)}</td>
                  <td style={{ textAlign: 'right', color: '#fca5a5' }}>{formatPhp(totalActual)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <div>{formatPhp(totalBilled)}</div>
                    <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Net: {formatPhp(totalNetBilled)}</div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(totalBillingDeductions)}</td>
                  <td style={{ textAlign: 'right', color: '#fbbf24' }}>{formatPhp(totalReceivables)}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(totalPayables)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </ErpModuleShell>
  );
}
