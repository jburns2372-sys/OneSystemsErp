import { verifySession } from '@/lib/dal/auth';
import Link from 'next/link';
import ApplicableRulesPanel from '@/components/ApplicableRulesPanel';
import PermissionGuard from '@/components/PermissionGuard';
import { getUserPermissions } from '@/lib/permissions';
import { prisma } from '@/lib/prisma';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { ErpModuleShell, ErpKpiStrip, formatPhp } from '@/components/erp';

export default async function ProcurementHub() {
  const [__session, resolvedScope] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const permissions = await getUserPermissions(userId);
  const pids = resolvedScope.authorizedProjects.map((p) => p.id);
  const scopedPids = resolvedScope.activeProjectId ? [resolvedScope.activeProjectId] : pids;

  const perProjectMetrics =
    scopedPids.length > 0
      ? await Promise.all(
          scopedPids.map((pid) =>
            withUboqRlsContext({ projectId: pid, userId, sessionVersion }, async () => {
              const [mrCnt, poCnt, poAgg, draftPoCnt, delCnt] = await Promise.all([
                prisma.materialRequest.count({ where: { projectId: pid } }).catch(() => 0),
                prisma.purchaseOrder.count({ where: { mr: { projectId: pid } } }).catch(() => 0),
                prisma.purchaseOrder
                  .aggregate({
                    where: { mr: { projectId: pid }, status: { notIn: ['CANCELLED', 'REJECTED'] } },
                    _sum: { totalAmount: true },
                  })
                  .then((r) => Number(r._sum.totalAmount || 0))
                  .catch(() => 0),
                prisma.purchaseOrder.count({ where: { mr: { projectId: pid }, status: 'DRAFT' } }).catch(() => 0),
                prisma.delivery.count({ where: { po: { mr: { projectId: pid } } } }).catch(() => 0),
              ]);
              return { mrCnt, poCnt, poVal: poAgg, draftPoCnt, delCnt };
            }).catch(() => ({ mrCnt: 0, poCnt: 0, poVal: 0, draftPoCnt: 0, delCnt: 0 }))
          )
        )
      : [];

  const mrCount = perProjectMetrics.reduce((s, m) => s + m.mrCnt, 0);
  const poCount = perProjectMetrics.reduce((s, m) => s + m.poCnt, 0);
  const poValue = Math.round(perProjectMetrics.reduce((s, m) => s + m.poVal, 0) * 100) / 100;
  const draftPoCount = perProjectMetrics.reduce((s, m) => s + m.draftPoCnt, 0);
  const deliveryCount = perProjectMetrics.reduce((s, m) => s + m.delCnt, 0);
  const supplierCount =
    scopedPids.length > 0
      ? await withUboqRlsContext({ projectId: scopedPids[0], userId, sessionVersion }, () =>
          prisma.supplier.count()
        ).catch(() => prisma.supplier.count().catch(() => 0))
      : 0;

  const workflows = [
    { title: 'Material Requests (MRF)', desc: 'Review, endorse, approve, and track site requisitions.', href: '/material-requests', cta: 'Open MRFs', accent: '#22d3ee' },
    { title: 'Canvassing & Quotations', desc: 'Prepare canvass sheets and compare supplier quotations.', href: '/procurement/canvassing', cta: 'Open Canvassing', accent: '#a78bfa' },
    { title: 'Purchase Orders (PO)', desc: 'Draft, approve, and track supplier purchase orders.', href: '/procurement/purchase-orders', cta: 'Open POs', accent: '#34d399' },
    { title: 'Deliveries & POD Receiving', desc: 'Record deliveries, inspections, and proof of delivery.', href: '/deliveries', cta: 'Open Deliveries', accent: '#fbbf24' },
    { title: 'Vendors & Suppliers', desc: 'Manage supplier directory, accreditation, and VAT settings.', href: '/procurement/suppliers', cta: 'Open Suppliers', accent: '#60a5fa' },
    { title: 'Inventory & Stock Valuation', desc: 'Check delivered stock balances and canonical resources.', href: '/inventory', cta: 'Open Inventory', accent: '#94a3b8' },
  ];

  return (
    <ErpModuleShell
      title="Procurement Command Center"
      subtitle="Manage material requests, supplier canvassing, purchase orders, and delivery receiving across authorized projects."
      scopeLabel={resolvedScope.scopeLabel}
      scopeMode={resolvedScope.activeProjectId ? 'Project' : 'Portfolio'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Procurement' }]}
      testId="procurement-command-center"
      actions={
        <>
          <Link href="/material-requests/create" className="erp-btn erp-btn-secondary erp-btn-sm">
            + New Material Request
          </Link>
          <Link href="/procurement/purchase-orders" className="erp-btn erp-btn-primary erp-btn-sm">
            Purchase Orders
          </Link>
        </>
      }
    >
      <ApplicableRulesPanel moduleName="Procurement" />

      <PermissionGuard
        permissions={permissions}
        moduleName="PROCUREMENT"
        action="canView"
        fallback={<div className="erp-alert erp-alert-error">You do not have permission to view the Procurement Command Center.</div>}
      >
        <ErpKpiStrip
          items={[
            { label: 'Material Requests', value: mrCount, sublabel: 'Scoped site requisitions', accent: 'cyan', href: '/material-requests' },
            { label: 'Purchase Orders', value: poCount, sublabel: `${draftPoCount} draft awaiting action`, accent: 'purple', href: '/procurement/purchase-orders' },
            { label: 'Committed PO Value', value: formatPhp(poValue), sublabel: 'Excluding cancelled/rejected', accent: 'green' },
            { label: 'Deliveries Recorded', value: deliveryCount, sublabel: 'Warehouse DR & POD receipts', accent: 'amber', href: '/deliveries' },
            { label: 'Registered Suppliers', value: supplierCount, sublabel: 'Active vendor directory', accent: 'blue', href: '/procurement/suppliers' },
          ]}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(270px, 100%), 1fr))', gap: '12px' }}>
          {workflows.map((w) => (
            <Link key={w.title} href={w.href} className="erp-card" style={{ textDecoration: 'none', borderTop: `2px solid ${w.accent}`, justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: '0.96rem', color: 'var(--text-primary)' }}>{w.title}</h3>
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{w.desc}</p>
              </div>
              <span style={{ color: w.accent, fontSize: '0.8rem', fontWeight: 700 }}>{w.cta} →</span>
            </Link>
          ))}
        </div>
      </PermissionGuard>
    </ErpModuleShell>
  );
}
