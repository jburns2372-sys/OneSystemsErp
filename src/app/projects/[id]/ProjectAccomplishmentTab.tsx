import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { Target, TrendingUp, ArrowRightCircle } from 'lucide-react';
import ProjectAccomplishmentRowActions from './ProjectAccomplishmentRowActions';

export default async function ProjectAccomplishmentTab({ projectId }: { projectId: string }) {
  const accomplishments = await prisma.accomplishment.findMany({
    where: { projectId },
    include: {
      _count: { select: { items: true } },
      items: {
        select: {
          id: true,
          inspectionStatus: true,
          inspections: {
            select: { id: true, approvalStatus: true, actualQuantityVerified: true, dateInspected: true, inspectorName: true },
          },
        },
      },
    },
    orderBy: { accomplishmentDate: 'desc' },
  });

  const totalLogs = accomplishments.length;
  const approvedCount = accomplishments.filter((a) => a.status === 'APPROVED' || a.status === 'BILLED').length;
  const unbilledApprovedCount = accomplishments.filter((a) => a.status === 'APPROVED').length;
  const totalValue = accomplishments
    .filter((a) => a.status === 'APPROVED' || a.status === 'BILLED')
    .reduce((sum, a) => sum + Number(a.approvedAmount || 0), 0);

  const recordHref = `/accomplishments/${projectId}/new`;
  const generateBillingHref = `/progress-billings/${projectId}/generate`;

  if (accomplishments.length === 0) {
    return (
      <div style={{
        position: 'relative', minHeight: '360px', display: 'flex', alignItems: 'center', justifyContent: 'center',
        borderRadius: '16px', border: '1px solid rgba(16, 185, 129, 0.25)',
        background: 'rgba(10, 15, 30, 0.65)', padding: '40px',
      }}>
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '18px' }}>
          <div style={{
            width: '80px', height: '80px', borderRadius: '50%', background: 'rgba(16,185,129,0.15)',
            border: '2px solid rgba(16,185,129,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Target size={40} color="#10b981" strokeWidth={1.5} />
          </div>
          <div>
            <h2 style={{ margin: '0 0 8px 0', fontSize: '1.75rem', fontWeight: 800, color: '#fff' }}>
              Project Accomplishment
            </h2>
            <p style={{ color: 'rgba(255,255,255,0.68)', fontSize: '1rem', maxWidth: '440px', lineHeight: 1.5, margin: 0 }}>
              No physical accomplishment or earned value logs have been recorded for this project yet.
            </p>
          </div>
          <Link
            href={recordHref}
            style={{
              backgroundColor: '#10b981', color: '#fff', padding: '12px 28px', borderRadius: '10px',
              fontWeight: 700, fontSize: '0.95rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px',
            }}
          >
            <TrendingUp size={18} /> Log Accomplishment
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', zIndex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '12px', fontSize: '1.5rem', color: '#fff' }}>
          <div style={{ background: 'rgba(16,185,129,0.1)', padding: '10px', borderRadius: '12px', border: '1px solid rgba(16,185,129,0.2)' }}>
            <Target size={22} color="#10b981" />
          </div>
          Accomplishment & Earned Value
        </h2>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {unbilledApprovedCount > 0 && (
            <Link
              href={generateBillingHref}
              style={{
                background: 'linear-gradient(135deg, #2563eb, #3b82f6)', color: '#fff', padding: '10px 18px',
                borderRadius: '8px', fontWeight: 700, textDecoration: 'none', fontSize: '0.9rem',
              }}
            >
              Generate Progress Billing ({unbilledApprovedCount})
            </Link>
          )}
          <Link
            href={recordHref}
            style={{
              background: 'linear-gradient(135deg, #10b981, #34d399)', color: '#fff', padding: '10px 20px',
              borderRadius: '8px', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem',
            }}
          >
            <ArrowRightCircle size={18} /> Record Progress
          </Link>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Total Submissions</div>
          <div style={{ color: '#fff', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>{totalLogs}</div>
        </div>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Approved / Billed</div>
          <div style={{ color: '#34d399', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>{approvedCount}</div>
        </div>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Approved Earned Value</div>
          <div style={{ color: '#fff', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>
            {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(totalValue)}
          </div>
        </div>
      </div>

      <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
              <th style={{ padding: '12px 16px' }}>Period</th>
              <th style={{ padding: '12px 16px' }}>Date</th>
              <th style={{ padding: '12px 16px' }}>Items</th>
              <th style={{ padding: '12px 16px' }}>Inspection</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Amount</th>
              <th style={{ padding: '12px 16px' }}>Status</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {accomplishments.map((acc) => {
              const verifiedItemCount = acc.items.filter((it) =>
                it.inspections.some(
                  (ins) =>
                    ['APPROVED', 'VERIFIED'].includes(String(ins.approvalStatus || '').toUpperCase()) &&
                    Number(ins.actualQuantityVerified || 0) > 0 &&
                    Boolean(ins.dateInspected) &&
                    Boolean(String(ins.inspectorName || '').trim())
                )
              ).length;
              const allItemsInspected = acc.items.length > 0 && verifiedItemCount === acc.items.length;
              return (
              <tr key={acc.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', color: '#e2e8f0' }}>
                <td style={{ padding: '12px 16px', fontWeight: 600 }}>{acc.billingPeriod}</td>
                <td style={{ padding: '12px 16px', color: '#94a3b8' }}>
                  {new Date(acc.accomplishmentDate).toLocaleDateString()}
                </td>
                <td style={{ padding: '12px 16px' }}>{acc._count.items}</td>
                <td style={{ padding: '12px 16px', fontSize: '0.8rem' }}>
                  <span style={{
                    padding: '3px 8px', borderRadius: '999px', fontWeight: 600,
                    background: allItemsInspected ? 'rgba(14,165,233,0.18)' : 'rgba(148,163,184,0.15)',
                    color: allItemsInspected ? '#7dd3fc' : '#cbd5e1',
                  }}>
                    {allItemsInspected ? `VERIFIED (${verifiedItemCount}/${acc.items.length})` : `PENDING (${verifiedItemCount}/${acc.items.length})`}
                  </span>
                </td>
                <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(acc.approvedAmount || 0)}
                </td>
                <td style={{ padding: '12px 16px' }}>
                  <span style={{
                    padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700,
                    background: acc.status === 'APPROVED' || acc.status === 'BILLED' ? 'rgba(16,185,129,0.2)' : acc.status === 'REJECTED' ? 'rgba(239,68,68,0.2)' : 'rgba(245,158,11,0.2)',
                    color: acc.status === 'APPROVED' || acc.status === 'BILLED' ? '#6ee7b7' : acc.status === 'REJECTED' ? '#fca5a5' : '#fcd34d',
                  }}>
                    {acc.status}
                  </span>
                </td>
                <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                  <ProjectAccomplishmentRowActions
                    projectId={projectId}
                    accomplishmentId={acc.id}
                    status={acc.status}
                    allItemsInspected={allItemsInspected}
                  />
                  {acc.status === 'APPROVED' && (
                    <Link href={generateBillingHref} style={{ color: '#60a5fa', fontWeight: 600, fontSize: '0.82rem', textDecoration: 'none' }}>
                      Bill Now &rarr;
                    </Link>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
