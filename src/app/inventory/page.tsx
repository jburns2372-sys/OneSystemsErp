import Link from 'next/link';
import { getInventoryReport } from '@/app/actions/reportActions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { ErpModuleShell, ErpKpiStrip, formatPhp } from '@/components/erp';

export const dynamic = 'force-dynamic';

export default async function InventoryHub() {
  const [resolvedScope, inventoryRows] = await Promise.all([
    resolveAuthoritativeProjectScope(),
    getInventoryReport().catch(() => []),
  ]);

  const rows: any[] = Array.isArray(inventoryRows) ? inventoryRows : [];
  const totalValuation = rows.reduce((s, r) => s + Number(r.totalValue || 0), 0);
  const totalLines = rows.length;
  const uoms = Array.from(new Set(rows.map((r) => String(r.unit || '').trim()).filter(Boolean)));
  const governedCount = rows.filter((r) => r.isUboqResourceGoverned).length;
  const damagedCount = rows.filter((r) => Number(r.damagedQty || 0) > 0).length;

  const cards = [
    { title: 'Deliveries & Receiving', desc: 'Track incoming material deliveries, DR receipts, and inspections.', href: '/deliveries', cta: 'Manage Deliveries', accent: '#22d3ee' },
    { title: 'Site Stocks & Valuation', desc: 'View master inventory balances and canonical resource availability.', href: '/inventory/stocks', cta: 'View Stocks', accent: '#34d399' },
    { title: 'Material Issuance & Returns', desc: 'Release materials to site and record approved returns.', href: '/material-issuance', cta: 'Open Issuance', accent: '#a78bfa' },
    { title: 'Inventory Reports', desc: 'Export valuation summaries in Excel (.xlsx), CSV, or Print to PDF.', href: '/reports?group=operational', cta: 'Open Reports', accent: '#fbbf24' },
  ];

  const showProjectColumn = !resolvedScope.activeProjectId;

  return (
    <ErpModuleShell
      title="Inventory Command Center"
      subtitle="Monitor delivered stock balances, canonical material resources, valuations, and receiving workflows. Quantities across mixed units are never summed."
      scopeLabel={resolvedScope.scopeLabel}
      scopeMode={resolvedScope.activeProjectId ? 'Project' : 'Portfolio'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Inventory' }]}
      testId="inventory-command-center"
      actions={
        <>
          <Link href="/deliveries/new" className="erp-btn erp-btn-secondary erp-btn-sm">+ Record Delivery</Link>
          <Link href="/inventory/stocks" className="erp-btn erp-btn-primary erp-btn-sm">Stock Balances</Link>
        </>
      }
    >
      <ErpKpiStrip
        items={[
          { label: 'Total Inventory Valuation', value: formatPhp(totalValuation), sublabel: 'Current on-hand stock value', accent: 'cyan' },
          { label: 'Tracked Stock Lines', value: totalLines, sublabel: `${governedCount} UBOQ canonical resource(s)`, accent: 'green' },
          { label: 'Units of Measure', value: uoms.length, sublabel: uoms.length > 1 ? 'Mixed UOMs (qty not summed)' : uoms[0] || '—', accent: 'purple' },
          { label: 'Lines w/ Damaged Returns', value: damagedCount, sublabel: 'Segregated from usable stock', accent: damagedCount > 0 ? 'amber' : 'neutral' },
        ]}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: '12px' }}>
        {cards.map((c) => (
          <Link key={c.title} href={c.href} className="erp-card" style={{ textDecoration: 'none', borderTop: `2px solid ${c.accent}`, justifyContent: 'space-between' }}>
            <div>
              <h3 style={{ margin: '0 0 6px', fontSize: '0.94rem', color: 'var(--text-primary)' }}>{c.title}</h3>
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{c.desc}</p>
            </div>
            <span style={{ color: c.accent, fontSize: '0.78rem', fontWeight: 700 }}>{c.cta} →</span>
          </Link>
        ))}
      </div>

      <div className="erp-table-wrap">
        <div className="erp-table-scroll">
          <table className="erp-table" data-testid="inventory-summary-table">
            <thead>
              <tr>
                {showProjectColumn && <th>Project</th>}
                <th>Code</th>
                <th>Material Description</th>
                <th>UOM</th>
                <th style={{ textAlign: 'right' }}>Delivered</th>
                <th style={{ textAlign: 'right' }}>Issued / Consumed</th>
                <th style={{ textAlign: 'right' }}>On Hand</th>
                <th style={{ textAlign: 'right' }}>Unit Cost</th>
                <th style={{ textAlign: 'right' }}>Total Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={showProjectColumn ? 9 : 8} className="erp-table-empty">No stock balances available in the active scope.</td></tr>
              ) : rows.map((it: any) => (
                <tr key={it.stockId || `${it.projectId}-${it.itemCode}`}>
                  {showProjectColumn && (
                    <td>
                      <Link href={`/projects/${it.projectId}`} style={{ color: '#67e8f9', fontWeight: 600, textDecoration: 'none' }}>
                        {it.projectName || '—'}
                      </Link>
                    </td>
                  )}
                  <td><strong>{it.itemCode}</strong></td>
                  <td>{it.description}</td>
                  <td>{it.unit}</td>
                  <td style={{ textAlign: 'right' }}>{Number(it.deliveredQty || 0).toLocaleString('en-PH')}</td>
                  <td style={{ textAlign: 'right' }}>{Number(it.consumedQty || 0).toLocaleString('en-PH')}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, color: '#67e8f9' }}>{Number(it.quantityOnHand || 0).toLocaleString('en-PH')}</td>
                  <td style={{ textAlign: 'right' }}>{formatPhp(it.unitCost)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatPhp(it.totalValue)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={showProjectColumn ? 8 : 7}>Total Inventory Valuation ({uoms.length > 1 ? 'Mixed UOMs — qty not summed' : uoms[0] || '—'})</td>
                <td style={{ textAlign: 'right', color: '#22d3ee' }}>{formatPhp(totalValuation)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </ErpModuleShell>
  );
}
