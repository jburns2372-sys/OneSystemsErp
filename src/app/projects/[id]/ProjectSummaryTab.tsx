import { prisma } from '@/lib/prisma';
import React from 'react';
import { 
  Wallet, DollarSign, Activity, AlertCircle, FileText, Briefcase, Truck, HardHat, Calendar, Clock, BarChart3, Receipt
} from 'lucide-react';
import ProjectTimelineEditor from './ProjectTimelineEditor';

export default async function ProjectSummaryTab({ projectId }: { projectId: string }) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
  });

  if (!project) return null;

  const isPgPermissionDenied = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /42501|permission denied/i.test(msg);
  };

  const restrictedPanels: string[] = [];
  const safeQuery = async <T,>(label: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (isPgPermissionDenied(err)) {
        restrictedPanels.push(label);
        return fallback;
      }
      throw err;
    }
  };

  const [
    variationOrders,
    billings,
    expenses,
    subcontractBillings,
    payrolls,
    materialRequests,
    activeWorkers,
    activePOs,
  ] = await Promise.all([
    safeQuery('Variation Orders', [], () =>
      prisma.variationOrder.findMany({ where: { projectId, currentStatus: 'APPROVED' } })
    ),
    safeQuery('Billings & Payments', [], () =>
      prisma.billing.findMany({
        where: { projectId, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] } },
        include: { payments: true },
      })
    ),
    safeQuery('Approved Expenses', [], () =>
      prisma.expense.findMany({ where: { projectId, status: 'APPROVED' } })
    ),
    safeQuery('Subcontract Billings', [], () =>
      prisma.subcontractBilling.findMany({ where: { projectId, approvalStatus: 'APPROVED' } })
    ),
    safeQuery('Paid Payrolls', [], () =>
      prisma.payroll.findMany({ where: { projectId, paymentStatus: 'PAID' } })
    ),
    safeQuery('Material Requests', [], () =>
      prisma.materialRequest.findMany({ where: { projectId } })
    ),
    safeQuery('Active Workers', 0, () =>
      prisma.worker.count({ where: { projectId, employmentStatus: 'ACTIVE' } })
    ),
    safeQuery('Purchase Orders', 0, () =>
      prisma.purchaseOrder.count({
        where: {
          status: { in: ['APPROVED', 'PARTIAL_DELIVERY'] },
          mr: { projectId },
        },
      })
    ),
  ]);

  const denied = (...labels: string[]) => labels.some(label => restrictedPanels.includes(label));
  const contractState = denied('Variation Orders') ? 'Unavailable' : !project.contractAmount ? 'Pending' : null;
  const billingState = denied('Billings & Payments') ? 'Unavailable' : null;
  const costState = denied('Approved Expenses', 'Subcontract Billings', 'Paid Payrolls') ? 'Unavailable' : null;
  // Calculate Financials
  const originalContract = project.contractAmount || 0;
  let approvedAdditive = 0;
  let approvedDeductive = 0;
  variationOrders.forEach(vo => {
    approvedAdditive += (vo.additionalAmount || 0);
    approvedDeductive += (vo.deductiveAmount || 0);
  });
  const revisedContract = originalContract + approvedAdditive - approvedDeductive;

  const totalBilled = billings.reduce((sum, b) => sum + b.currentBillingAmount, 0);
  const totalCollected = billings.reduce((sum, b) => {
    return sum + b.payments.reduce((psum, p) => psum + p.amountPaid, 0);
  }, 0);
  const financialProgress = revisedContract > 0 ? (totalBilled / revisedContract) * 100 : 0;

  // Calculate Costs (approved expenses + approved/paid subcontract billings + paid payrolls)
  const totalExpenses = expenses.reduce((sum, e) => sum + e.netAmount, 0);
  const totalSubcontract = subcontractBillings.reduce((sum, sb) => sum + sb.currentGross, 0);
  const totalPayroll = payrolls.reduce((sum, pr) => sum + Number(pr.netPay || 0), 0);
  const totalCostToDate = totalExpenses + totalSubcontract + totalPayroll;
  
  // Profitability Projection
  const budget = await safeQuery('Procurement benchmark', null, ()=>
    prisma.procurementBenchmarkItem.aggregate({where:{projectId},_sum:{totalCost:true}}));
  const targetCost=project.procurementBenchmarkLocked ? budget?._sum.totalCost : null;
  const estimateState=contractState ?? (targetCost==null ? 'Awaiting verified benchmark' : null);
  const estimatedProfit = revisedContract - (targetCost ?? 0);
  const margin = revisedContract > 0 ? (estimatedProfit / revisedContract) * 100 : 0;

  const pendingMRs = materialRequests.filter(mr => mr.status === 'PENDING').length;
  const approvedMRs = materialRequests.filter(mr => mr.status === 'APPROVED').length;

  // Timeline Calculations
  const startDate = project.startDate ? new Date(project.startDate) : null;
  const endDate = project.revisedCompletionDate ? new Date(project.revisedCompletionDate) : (project.originalCompletionDate ? new Date(project.originalCompletionDate) : null);
  
  let daysElapsed = 0;
  let totalDays = 0;
  let timeProgress = 0;

  if (startDate && endDate) {
    const now = new Date();
    totalDays = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 3600 * 24)));
    daysElapsed = Math.max(0, Math.ceil((Math.min(now.getTime(), endDate.getTime()) - startDate.getTime()) / (1000 * 3600 * 24)));
    timeProgress = Math.min(100, Math.max(0, (daysElapsed / totalDays) * 100));
  }

  const formatCurrency = (amount: number) => `₱ ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {restrictedPanels.length > 0 && (
        <div
          role="status"
          style={{
            padding: '10px 14px',
            borderRadius: '10px',
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            color: '#fde68a',
            fontSize: '0.82rem',
          }}
        >
          Access restricted for {restrictedPanels.join(', ')}. Affected totals are unavailable.
        </div>
      )}
      
      {/* Top Overview Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
        
        {/* Contract & Financial Progress */}
        <div style={{ 
          background: 'var(--glass-bg)', 
          border: '1px solid var(--glass-border)', 
          borderRadius: '12px', 
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div style={{ padding: '10px', background: 'rgba(0, 240, 255, 0.1)', borderRadius: '8px' }}>
              <Wallet size={24} color="var(--accent-color)" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-secondary)' }}>{approvedAdditive !== approvedDeductive ? 'Revised Contract Value' : 'Awarded Contract Amount'}</h3>
              <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--accent-color)' }}>{contractState ?? formatCurrency(revisedContract)}</p>
            </div>
          </div>
          
          <div style={{ marginTop: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Financial Progress (Billed)</span>
              <span style={{ fontWeight: 'bold' }}>{billingState ?? contractState ?? (revisedContract > 0 ? `${financialProgress.toFixed(1)}%` : 'N/A')}</span>
            </div>
            <div style={{ width: '100%', height: '8px', background: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
              <div style={{ width: billingState || contractState ? 0 : `${Math.max(0, Math.min(100, financialProgress))}%`, height: '100%', background: 'var(--accent-color)', borderRadius: '4px', transition: 'width 1s ease-in-out' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginTop: '8px', color: 'var(--text-secondary)' }}>
              <span>Billed: {billingState ?? formatCurrency(totalBilled)}</span>
              <span>Remaining: {billingState ?? contractState ?? formatCurrency(Math.max(0, revisedContract - totalBilled))}</span>
            </div>
          </div>
        </div>

        {/* Cost & Profitability */}
        <div style={{ 
          background: 'var(--glass-bg)', 
          border: '1px solid var(--glass-border)', 
          borderRadius: '12px', 
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div style={{ padding: '10px', background: 'rgba(255, 100, 100, 0.1)', borderRadius: '8px' }}>
              <Activity size={24} color="#ff6b6b" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-secondary)' }}>Actual Cost to Date</h3>
              <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: '#ff6b6b' }}>{costState ?? formatCurrency(totalCostToDate)}</p>
            </div>
          </div>
          
          <div style={{ marginTop: '20px', padding: '12px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Target margin vs benchmark</span>
              <span style={{ fontSize: '1.2rem', fontWeight: 'bold', color: margin > 15 ? '#4ade80' : margin > 5 ? '#fbbf24' : '#ef4444' }}>
                {estimateState ?? (revisedContract > 0 ? `${margin.toFixed(1)}%` : 'N/A')}
              </span>
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
              Contract less benchmark {estimateState ?? formatCurrency(estimatedProfit)}
            </div>
          </div>
        </div>

        {/* Timeline Status */}
        <div style={{ 
          background: 'var(--glass-bg)', 
          border: '1px solid var(--glass-border)', 
          borderRadius: '12px', 
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div style={{ padding: '10px', background: 'rgba(167, 139, 250, 0.1)', borderRadius: '8px' }}>
              <Calendar size={24} color="#a855f7" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-secondary)' }}>Project Timeline</h3>
              <p style={{ margin: 0, fontSize: '1.2rem', fontWeight: 'bold', color: '#a855f7' }}>
                {totalDays ? `${daysElapsed} / ${totalDays} Days` : 'Pending'}
              </p>
            </div>
            <ProjectTimelineEditor 
              projectId={projectId} 
              initialStartDate={project.startDate?.toISOString() || null} 
              initialDuration={project.originalContractDuration || totalDays || null} 
            />
          </div>
          
          <div style={{ marginTop: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Time Elapsed</span>
              <span style={{ fontWeight: 'bold' }}>{totalDays ? `${timeProgress.toFixed(1)}%` : 'Pending'}</span>
            </div>
            <div style={{ width: '100%', height: '8px', background: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
              <div style={{ width: `${timeProgress}%`, height: '100%', background: '#a855f7', borderRadius: '4px', transition: 'width 1s ease-in-out' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginTop: '8px', color: 'var(--text-secondary)' }}>
              <span>Start: {startDate ? startDate.toLocaleDateString() : 'N/A'}</span>
              <span>Target: {endDate ? endDate.toLocaleDateString() : 'N/A'}</span>
            </div>
          </div>
        </div>

      </div>

      {/* Middle Stats Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        
        {/* Collections */}
        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '20px', display: 'flex', alignItems: 'center', gap: '16px', transition: 'transform 0.2s', cursor: 'pointer' }}>
          <div style={{ background: 'rgba(74, 222, 128, 0.1)', padding: '12px', borderRadius: '50%' }}>
            <DollarSign size={24} color="#4ade80" />
          </div>
          <div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Total Collections</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>{billingState ?? formatCurrency(totalCollected)}</div>
          </div>
        </div>

        {/* Variation Orders */}
        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '20px', display: 'flex', alignItems: 'center', gap: '16px', transition: 'transform 0.2s', cursor: 'pointer' }}>
          <div style={{ background: 'rgba(251, 191, 36, 0.1)', padding: '12px', borderRadius: '50%' }}>
            <FileText size={24} color="#fbbf24" />
          </div>
          <div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Approved VOs</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>{denied('Variation Orders') ? 'Unavailable' : formatCurrency(approvedAdditive - approvedDeductive)}</div>
          </div>
        </div>

        {/* Purchase Orders */}
        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '20px', display: 'flex', alignItems: 'center', gap: '16px', transition: 'transform 0.2s', cursor: 'pointer' }}>
          <div style={{ background: 'rgba(56, 189, 248, 0.1)', padding: '12px', borderRadius: '50%' }}>
            <Truck size={24} color="#38bdf8" />
          </div>
          <div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Active Purchase Orders</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>{denied('Purchase Orders') ? 'Unavailable' : activePOs}</div>
          </div>
        </div>

        {/* Workforce */}
        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '20px', display: 'flex', alignItems: 'center', gap: '16px', transition: 'transform 0.2s', cursor: 'pointer' }}>
          <div style={{ background: 'rgba(244, 114, 182, 0.1)', padding: '12px', borderRadius: '50%' }}>
            <HardHat size={24} color="#f472b6" />
          </div>
          <div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Active Site Workers</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>{denied('Active Workers') ? 'Unavailable' : activeWorkers}</div>
          </div>
        </div>

      </div>

      {/* Bottom Layout - Charts & Logs placeholder */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '24px' }}>
          <h3 style={{ margin: '0 0 16px 0', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <BarChart3 size={20} color="var(--accent-color)" /> Material Requests Activity
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Pending Requests</span>
              <span style={{ fontWeight: 'bold', color: '#fbbf24' }}>{denied('Material Requests') ? 'Unavailable' : pendingMRs}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Approved Requests</span>
              <span style={{ fontWeight: 'bold', color: '#4ade80' }}>{denied('Material Requests') ? 'Unavailable' : approvedMRs}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Total Logged</span>
              <span style={{ fontWeight: 'bold' }}>{denied('Material Requests') ? 'Unavailable' : materialRequests.length}</span>
            </div>
          </div>
        </div>

        <div style={{ background: 'var(--glass-bg)', border: '1px solid var(--glass-border)', borderRadius: '12px', padding: '24px' }}>
          <h3 style={{ margin: '0 0 16px 0', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Receipt size={20} color="#a855f7" /> Ledger Breakdown
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Direct Expenses (Petty Cash/Misc)</span>
              <span style={{ fontWeight: 'bold' }}>{denied('Approved Expenses') ? 'Unavailable' : formatCurrency(totalExpenses)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Subcontractor Billings</span>
              <span style={{ fontWeight: 'bold' }}>{denied('Subcontract Billings') ? 'Unavailable' : formatCurrency(totalSubcontract)}</span>
            </div>
            <div style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px dashed rgba(255,255,255,0.1)', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '10px' }}>
              Detailed breakdowns are available in their respective tabs.
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}
