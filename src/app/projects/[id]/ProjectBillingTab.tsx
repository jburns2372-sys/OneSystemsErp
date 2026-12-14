import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { Landmark, ArrowRightCircle, CircleDollarSign } from 'lucide-react';
import ProjectBillingRowActions from './ProjectBillingRowActions';

export default async function ProjectBillingTab({ projectId }: { projectId: string }) {
  const billings = await prisma.billing.findMany({
    where: { projectId },
    include: { deductions: true, payments: true },
    orderBy: { billingDate: 'desc' },
  });

  const generateBillingHref = `/progress-billings/${projectId}/generate`;

  if (billings.length === 0) {
    return (
      <div style={{
        position: 'relative', minHeight: '360px', display: 'flex', alignItems: 'center', justifyContent: 'center',
        borderRadius: '16px', border: '1px solid rgba(59, 130, 246, 0.25)',
        background: 'rgba(10, 15, 30, 0.65)', padding: '40px',
      }}>
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '18px' }}>
          <div style={{
            width: '80px', height: '80px', borderRadius: '50%', background: 'rgba(59,130,246,0.15)',
            border: '2px solid rgba(59,130,246,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Landmark size={40} color="#3b82f6" strokeWidth={1.5} />
          </div>
          <div>
            <h2 style={{ margin: '0 0 8px 0', fontSize: '1.75rem', fontWeight: 800, color: '#fff' }}>
              Billing & Collection
            </h2>
            <p style={{ color: 'rgba(255,255,255,0.68)', fontSize: '1rem', maxWidth: '440px', lineHeight: 1.5, margin: 0 }}>
              No project progress billings or payment collections have been created yet.
            </p>
          </div>
          <Link
            href={generateBillingHref}
            style={{
              backgroundColor: '#3b82f6', color: '#fff', padding: '12px 28px', borderRadius: '10px',
              fontWeight: 700, fontSize: '0.95rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px',
            }}
          >
            <CircleDollarSign size={18} /> Generate Progress Billing
          </Link>
        </div>
      </div>
    );
  }

  let totalNetBilled = 0;
  let totalCollected = 0;
  const rows = billings.map((b) => {
    const netDue = Number(b.deductions[0]?.netAmountDue ?? b.currentBillingAmount ?? 0);
    const paid = b.payments.reduce((sum, p) => {
      const st = String(p.paymentStatus || '').toUpperCase();
      if (['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED', 'DRAFT', 'FOR_VERIFICATION'].includes(st)) return sum;
      return sum + Number(p.amountPaid || 0);
    }, 0);
    const balance = Math.max(0, Number((netDue - paid).toFixed(2)));
    if (['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(b.status)) {
      totalNetBilled += netDue;
      totalCollected += paid;
    }
    return { ...b, netDue, paid, balance };
  });

  return (
    <div style={{ position: 'relative', zIndex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '12px', fontSize: '1.5rem', color: '#fff' }}>
          <div style={{ background: 'rgba(59,130,246,0.1)', padding: '10px', borderRadius: '12px', border: '1px solid rgba(59,130,246,0.2)' }}>
            <Landmark size={22} color="#3b82f6" />
          </div>
          Billing & Collection
        </h2>
        <div style={{ display: 'flex', gap: '10px' }}>
          <Link
            href={`/collections?projectId=${projectId}`}
            style={{
              background: 'rgba(16,185,129,0.15)', border: '1px solid rgba(16,185,129,0.4)', color: '#6ee7b7',
              padding: '10px 18px', borderRadius: '8px', fontWeight: 700, textDecoration: 'none', fontSize: '0.9rem',
            }}
          >
            Project Collections
          </Link>
          <Link
            href={generateBillingHref}
            style={{
              background: 'linear-gradient(135deg, #3b82f6, #60a5fa)', color: '#fff', padding: '10px 20px',
              borderRadius: '8px', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem',
            }}
          >
            <ArrowRightCircle size={18} /> Generate Billing
          </Link>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Total Net Billed</div>
          <div style={{ color: '#fff', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>
            {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(totalNetBilled)}
          </div>
        </div>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Total Collected</div>
          <div style={{ color: '#34d399', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>
            {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(totalCollected)}
          </div>
        </div>
        <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', padding: '16px' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Outstanding Receivable</div>
          <div style={{ color: '#fbbf24', fontSize: '1.5rem', fontWeight: 800, marginTop: '4px' }}>
            {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(Math.max(0, totalNetBilled - totalCollected))}
          </div>
        </div>
      </div>

      <div style={{ background: 'rgba(10,15,30,0.7)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', textAlign: 'left' }}>
              <th style={{ padding: '12px 16px' }}>Billing No.</th>
              <th style={{ padding: '12px 16px' }}>Date</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Gross</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Net Due</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Balance</th>
              <th style={{ padding: '12px 16px' }}>Status</th>
              <th style={{ padding: '12px 16px', textAlign: 'right' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', color: '#e2e8f0' }}>
                <td style={{ padding: '12px 16px', fontWeight: 700, color: '#60a5fa' }}>{b.billingNumber}</td>
                <td style={{ padding: '12px 16px', color: '#94a3b8' }}>{new Date(b.billingDate).toLocaleDateString()}</td>
                <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(b.currentBillingAmount)}
                </td>
                <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(b.netDue)}
                </td>
                <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700 }}>
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(b.balance)}
                </td>
                <td style={{ padding: '12px 16px' }}>
                  <span style={{
                    padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700,
                    background: b.status === 'PAID' ? 'rgba(16,185,129,0.2)' : b.status === 'APPROVED' || b.status === 'PARTIALLY_PAID' ? 'rgba(59,130,246,0.2)' : 'rgba(245,158,11,0.2)',
                    color: b.status === 'PAID' ? '#6ee7b7' : b.status === 'APPROVED' || b.status === 'PARTIALLY_PAID' ? '#93c5fd' : '#fcd34d',
                  }}>
                    {b.status.replace('_', ' ')}
                  </span>
                </td>
                <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                  <ProjectBillingRowActions projectId={projectId} billingId={b.id} status={b.status} />
                  {['APPROVED', 'PARTIALLY_PAID'].includes(b.status) && b.balance > 0.009 && (
                    <Link
                      href={`/collections/${b.id}/receive`}
                      style={{
                        background: '#10b981', color: '#fff', padding: '6px 12px', borderRadius: '6px',
                        fontSize: '0.8rem', fontWeight: 700, textDecoration: 'none', marginLeft: '8px',
                      }}
                    >
                      Receive Payment
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
