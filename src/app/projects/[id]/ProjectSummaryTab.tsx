import { prisma } from '@/lib/prisma';
import React from 'react';
import { 
  Wallet, DollarSign, Activity, AlertCircle, FileText, Briefcase, Truck, HardHat, Calendar, Clock, BarChart3, Receipt
} from 'lucide-react';
import ProjectTimelineEditor from './ProjectTimelineEditor';
import { computeProjectTimelineMonitoring, formatHumanDateUtc } from '@/lib/projects/timeline';
import {
  buildVariationOrderBridgeItems,
  computeVariationOrderCostBridge,
  DEFAULT_OSIPI_PROFITABILITY_POLICY,
  evaluateProfitabilityHealthTier,
  resolveEffectivePolicy,
  round2,
} from '@/lib/uboq/cost-integrity-engine';

export default async function ProjectSummaryTab({ projectId }: { projectId: string }) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      manager: { select: { id: true, name: true, email: true, role: true } },
      projectSchedule: { select: { id: true, workflowStatus: true } },
    },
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
    pettyCashExpenses,
    costLedgers,
    canonicalAccounts,
    contractorTargetRows,
    agencyBaselines,
    awardedBoqItems,
    policyRows,
    materialRequests,
    activeWorkers,
    activePOs,
  ] = await Promise.all([
    safeQuery('Variation Orders', [], () =>
      prisma.variationOrder.findMany({ where: { projectId, currentStatus: 'APPROVED' }, include: { items: true } })
    ),
    safeQuery('Billings & Payments', [], () =>
      prisma.billing.findMany({
        where: { projectId, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] } },
        include: { payments: true },
      })
    ),
    safeQuery('Approved Expenses', [], () =>
      prisma.expense.findMany({
        where: {
          projectId,
          OR: [{ status: 'APPROVED' }, { receiptRef: { startsWith: 'PC-' } }],
        },
      })
    ),
    safeQuery('Subcontract Billings', [], () =>
      prisma.subcontractBilling.findMany({
        where: {
          projectId,
          OR: [{ approvalStatus: 'APPROVED' }, { status: { in: ['APPROVED_FOR_PAYMENT', 'PAID'] } }],
        },
      })
    ),
    safeQuery('Approved Payrolls', [], () =>
      prisma.payroll.findMany({
        where: {
          OR: [{ projectId }, { payrollPeriod: { projectId } }],
          AND: [
            {
              OR: [
                { paymentStatus: { in: ['APPROVED', 'PAID'] } },
                { payrollPeriod: { status: { in: ['APPROVED', 'PAID', 'POSTED'] } } },
              ],
            },
          ],
        },
      })
    ),
    safeQuery('Petty Cash Liquidations', [], () =>
      prisma.pettyCashExpense.findMany({
        where: { account: { projectId }, status: { in: ['APPROVED', 'LIQUIDATED'] } },
        select: { id: true, amount: true, expenseId: true },
      })
    ),
    safeQuery('Project Cost Ledger', [], () =>
      prisma.projectCostLedger.findMany({ where: { projectId, approvalStatus: 'APPROVED' } })
    ),
    safeQuery('Canonical Material Accounts', [], () =>
      prisma.uboqCanonicalResourceAccount.findMany({
        where: { projectId },
        select: {
          activeApprovedPrId: true,
          consumedIssuedQty: true,
          targetResourceUnitCost: true,
          prrVersions: {
            orderBy: { versionNumber: 'asc' },
            select: {
              id: true,
              versionNumber: true,
              status: true,
              requiredQty: true,
              benchmarkUnitCost: true,
              workItemAllocations: {
                select: {
                  allocatedQty: true,
                  awardedBoqItemId: true,
                  phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
                },
              },
            },
          },
        },
      })
    ),
    safeQuery('Contractor Target Budget', [], () =>
      prisma.uboqContractorTargetBudget.findMany({
        where: { projectId },
        select: { id: true, supersedesId: true, targetTotalCost: true },
      })
    ),
    safeQuery('Agency Direct Estimate', [], () =>
      prisma.uboqAgencyEstimateBaseline.findMany({
        where: { projectId },
        select: {
          estimateMaterialCost: true,
          estimateLaborCost: true,
          estimateEquipmentCost: true,
          phaseLine: { select: { itemCode: true, awardedBoqItemId: true } },
        },
      })
    ),
    safeQuery('Awarded BOQ Items', [], () =>
      prisma.awardedBOQItem.findMany({
        where: { projectId },
        select: { id: true, itemCode: true, quantity: true },
      })
    ),
    safeQuery('Profitability Policy', [], () =>
      prisma.projectProfitabilityPolicy.findMany({
        where: {
          isActive: true,
          OR: [{ projectId }, { projectId: null, policyScope: 'COMPANY_DEFAULT' }],
        },
        orderBy: { updatedAt: 'desc' },
      })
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
  const costState = denied('Approved Expenses', 'Subcontract Billings', 'Approved Payrolls') ? 'Unavailable' : null;
  // Calculate Financials (Gross & Ex-VAT)
  const originalContract = project.contractAmount || 0;
  let approvedAdditive = 0;
  let approvedDeductive = 0;
  variationOrders.forEach(vo => {
    approvedAdditive += (vo.additionalAmount || 0);
    approvedDeductive += (vo.deductiveAmount || 0);
  });
  const revisedContract = originalContract + approvedAdditive - approvedDeductive;
  const vatRate = Number(project.vatRate ?? 12);
  const revisedContractExVat = vatRate > 0 ? revisedContract / (1 + vatRate / 100) : revisedContract;

  const totalBilled = billings.reduce((sum, b) => sum + b.currentBillingAmount, 0);
  const totalCollected = billings.reduce((sum, b) => {
    return sum + b.payments.reduce((psum, p) => psum + p.amountPaid, 0);
  }, 0);
  const financialProgress = revisedContract > 0 ? (totalBilled / revisedContract) * 100 : 0;

  // Deduplicated Consumption-Based Actual Cost (matches Profitability Center exactly!)
  const ledgerEquipment = costLedgers
    .filter((c) => ['EQUIPMENT', 'EQUIPMENT_MAINTENANCE'].includes(String(c.costCategory || '').toUpperCase()))
    .reduce((sum, c) => sum + Number(c.netAmount || 0), 0);
  const ledgerMaterials = costLedgers
    .filter((c) => String(c.costCategory || '').toUpperCase() === 'MATERIALS')
    .reduce((sum, c) => sum + Number(c.netAmount || 0), 0);
  const materialsConsumed = canonicalAccounts.length > 0
    ? canonicalAccounts.reduce((sum, a) => sum + Number(a.consumedIssuedQty || 0) * Number(a.targetResourceUnitCost || 0), 0)
    : ledgerMaterials;
  const totalSubcontract = subcontractBillings.reduce((sum, sb) => sum + Number(sb.currentGross || 0), 0);
  const totalPayroll = payrolls.reduce((sum, pr) => sum + Number(pr.grossPay || pr.netPay || 0), 0);
  const linkedPcIds = new Set(pettyCashExpenses.map((pc) => pc.expenseId).filter(Boolean));
  const totalPettyCash = pettyCashExpenses.reduce((sum, pc) => sum + Number(pc.amount || 0), 0);
  const nonMirroredDirectExpenses = expenses
    .filter((e) => {
      if (linkedPcIds.has(e.id)) return false;
      const cat = String(e.category || '').toUpperCase();
      const desc = String(e.description || '');
      const ref = String(e.receiptRef || '').toUpperCase();
      if ((cat === 'SUBCONTRACT_PAYMENT' || cat === 'JOB_ORDER_PAYMENT') && totalSubcontract > 0) return false;
      if (cat === 'MATERIALS' && (desc.includes(' for PO: ') || ref.startsWith('PV-') || desc.startsWith('Payment to ') || desc.startsWith('Simulated Release to '))) return false;
      if (cat === 'PAYROLL' && (desc.startsWith('Payroll Funding Request ') || totalPayroll > 0)) return false;
      return true;
    })
    .reduce((sum, e) => sum + Number(e.netAmount || e.amount || 0), 0);
  const totalExpenses = totalPettyCash + nonMirroredDirectExpenses;
  const totalCostToDate = materialsConsumed + totalPayroll + totalSubcontract + ledgerEquipment + totalExpenses;

  // Profitability Projection strictly against Contractor Full-Cost Target + Reconciled VO Cost Bridge (Ex-VAT!)
  // NEVER substitutes materials-only ProcurementBenchmarkItem as total project budget!
  const supersededTargets = new Set(contractorTargetRows.map((t) => t.supersedesId).filter(Boolean));
  const activeTargets = contractorTargetRows.filter((t) => !supersededTargets.has(t.id));
  const staticTargetCost = activeTargets.length > 0
    ? activeTargets.reduce((sum, t) => sum + Number(t.targetTotalCost || 0), 0)
    : null;
  const projectPol = policyRows.find((p: any) => p.projectId === projectId) || policyRows.find((p: any) => p.projectId === null) || null;
  const effectivePolicy = resolveEffectivePolicy(
    projectPol
      ? {
          policyName: projectPol.policyName,
          policyScope: projectPol.policyScope as any,
          minTargetMarginPct: Number(projectPol.minTargetMarginPct),
          maxTotalCostRatioPct: Number(projectPol.maxTotalCostRatioPct),
          greenThresholdPct: Number(projectPol.greenThresholdPct),
          amberThresholdPct: Number(projectPol.amberThresholdPct),
          orangeThresholdPct: Number(projectPol.orangeThresholdPct),
          redThresholdPct: Number(projectPol.redThresholdPct),
          taxMode: projectPol.taxMode as any,
          applicableVatRatePct: projectPol.applicableVatRatePct != null ? Number(projectPol.applicableVatRatePct) : vatRate,
        }
      : DEFAULT_OSIPI_PROFITABILITY_POLICY,
    vatRate
  );
  const voBridgeItems = staticTargetCost != null
    ? buildVariationOrderBridgeItems({
        approvedVariationOrders: variationOrders,
        awardedItems: awardedBoqItems,
        agencyBaselines: agencyBaselines.map((b) => ({
          estimateMaterialCost: Number(b.estimateMaterialCost || 0),
          estimateLaborCost: Number(b.estimateLaborCost || 0),
          estimateEquipmentCost: Number(b.estimateEquipmentCost || 0),
          phaseLine: b.phaseLine,
        })),
        canonicalAccounts: canonicalAccounts.map((a) => ({
          activeApprovedPrId: a.activeApprovedPrId,
          targetResourceUnitCost: Number(a.targetResourceUnitCost || 0),
          prrVersions: (a.prrVersions || []).map((pr) => ({
            id: pr.id,
            versionNumber: pr.versionNumber,
            status: pr.status,
            requiredQty: Number(pr.requiredQty || 0),
            benchmarkUnitCost: Number(pr.benchmarkUnitCost || 0),
            workItemAllocations: (pr.workItemAllocations || []).map((al) => ({
              allocatedQty: Number(al.allocatedQty || 0),
              awardedBoqItemId: al.awardedBoqItemId,
              phaseLine: al.phaseLine,
            })),
          })),
        })),
      })
    : [];
  const origExVat = vatRate > 0 ? originalContract / (1 + vatRate / 100) : originalContract;
  const voBridge =
    staticTargetCost != null && voBridgeItems.length > 0
      ? computeVariationOrderCostBridge({
          originalRevenueExVat: origExVat,
          originalCostForecast: staticTargetCost,
          taxMode: effectivePolicy.taxMode,
          vatRatePct: effectivePolicy.applicableVatRatePct,
          items: voBridgeItems,
        })
      : null;
  const targetCost = staticTargetCost != null ? round2(staticTargetCost + (voBridge ? voBridge.voNetCostDelta : 0)) : null;
  const estimateState = contractState ?? (targetCost == null ? 'Executive target required' : null);
  const estimatedProfit = targetCost != null ? round2(revisedContractExVat - targetCost) : 0;
  const margin = revisedContractExVat > 0 && targetCost != null ? round2((estimatedProfit / revisedContractExVat) * 100) : 0;
  const healthTier = evaluateProfitabilityHealthTier(
    targetCost != null && revisedContractExVat > 0 ? margin : null,
    effectivePolicy,
    targetCost != null ? 'COMPLETE' : 'PROVISIONAL_ROLE_RESTRICTED'
  );
  const healthColor =
    healthTier === 'GREEN' ? '#4ade80' : healthTier === 'AMBER' ? '#fbbf24' : healthTier === 'ORANGE' ? '#fb923c' : healthTier === 'INCOMPLETE' ? '#94a3b8' : '#ef4444';

  const pendingMRs = materialRequests.filter(mr => mr.status === 'PENDING').length;
  const approvedMRs = materialRequests.filter(mr => mr.status === 'APPROVED').length;

  // Authoritative UTC Timeline Monitoring (strictly separate from physical accomplishment)
  const timelineMonitor = computeProjectTimelineMonitoring({
    startDate: project.startDate,
    originalContractDuration: project.originalContractDuration,
    originalCompletionDate: project.originalCompletionDate,
    revisedCompletionDate: project.revisedCompletionDate,
    endDate: project.endDate,
  });
  const hasApprovedBaseline =
    Boolean(project.boqLocked) ||
    (Array.isArray(project.projectSchedule) &&
      project.projectSchedule.some((s) => s.workflowStatus === 'ACTIVE_BASELINE'));
  const hasRevisedCompletion =
    Boolean(timelineMonitor.revisedCompletionDate) &&
    formatHumanDateUtc(timelineMonitor.revisedCompletionDate) !==
      formatHumanDateUtc(timelineMonitor.originalCompletionDate);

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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                Forecast Margin (Ex-VAT vs Reconciled EAC · Policy {effectivePolicy.minTargetMarginPct.toFixed(0)}%)
              </span>
              <span data-testid="summary-forecast-margin" style={{ fontSize: '1.15rem', fontWeight: 'bold', color: healthColor }}>
                {estimateState ?? (revisedContractExVat > 0 ? `${margin.toFixed(2)}% [${healthTier}]` : 'N/A')}
              </span>
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
              Ex-VAT Revenue less Reconciled EAC{targetCost != null ? ` (${formatCurrency(targetCost)})` : ''}: {estimateState ?? formatCurrency(estimatedProfit)}
            </div>
          </div>
        </div>

        {/* Project Management & Timeline Status */}
        <div style={{ 
          background: 'var(--glass-bg)', 
          border: '1px solid var(--glass-border)', 
          borderRadius: '12px', 
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
            <div style={{ padding: '10px', background: 'rgba(34, 211, 238, 0.12)', borderRadius: '8px' }}>
              <Calendar size={24} color="#22d3ee" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-secondary)' }}>Project Profile &amp; Timeline</h3>
              <p style={{ margin: 0, fontSize: '1.1rem', fontWeight: 'bold', color: timelineMonitor.isPastDue ? '#f87171' : '#22d3ee' }}>
                {timelineMonitor.hasConfirmedTimeline
                  ? timelineMonitor.isPastDue
                    ? `${timelineMonitor.overdueDays} Days Past Target`
                    : `${timelineMonitor.daysRemaining} Days Remaining`
                  : 'Pending Timeline'}
              </p>
            </div>
            <ProjectTimelineEditor
              projectId={projectId}
              initialStartDate={project.startDate?.toISOString() || null}
              initialDuration={timelineMonitor.originalDurationDays}
              initialCompletionDate={timelineMonitor.effectiveCompletionDate?.toISOString() || null}
              hasApprovedBaseline={hasApprovedBaseline}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px', fontSize: '0.82rem', marginBottom: '14px' }}>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>Project Manager</span>
              <strong style={{ color: 'var(--text-primary)' }}>
                {project.manager?.name || 'Unassigned'}
              </strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>Project Status</span>
              <strong style={{ color: '#22d3ee' }}>{project.status}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>Start Date</span>
              <strong style={{ color: 'var(--text-primary)' }}>{formatHumanDateUtc(timelineMonitor.startDate)}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>Original Duration</span>
              <strong style={{ color: 'var(--text-primary)' }}>
                {timelineMonitor.originalDurationDays ? `${timelineMonitor.originalDurationDays} calendar days` : 'Pending'}
              </strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>Original Completion</span>
              <strong style={{ color: 'var(--text-primary)' }}>{formatHumanDateUtc(timelineMonitor.originalCompletionDate)}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)', display: 'block' }}>
                {hasRevisedCompletion ? 'Revised Completion' : 'Days Remaining'}
              </span>
              <strong style={{ color: hasRevisedCompletion ? '#fbbf24' : 'var(--text-primary)' }}>
                {hasRevisedCompletion
                  ? formatHumanDateUtc(timelineMonitor.revisedCompletionDate)
                  : timelineMonitor.hasConfirmedTimeline
                    ? `${timelineMonitor.daysRemaining} days`
                    : 'Pending'}
              </strong>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '6px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Contractual Time Elapsed (not physical progress)</span>
              <span style={{ fontWeight: 'bold' }}>
                {timelineMonitor.hasConfirmedTimeline && timelineMonitor.timeElapsedPercent !== null
                  ? `${timelineMonitor.daysElapsed} / ${timelineMonitor.effectiveDurationDays}d (${timelineMonitor.timeElapsedPercent.toFixed(1)}%)`
                  : 'Pending'}
              </span>
            </div>
            <div style={{ width: '100%', height: '8px', background: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${timelineMonitor.timeElapsedPercent ?? 0}%`,
                  height: '100%',
                  background: timelineMonitor.isPastDue ? '#ef4444' : '#22d3ee',
                  borderRadius: '4px',
                  transition: 'width 0.6s ease-in-out',
                }}
              />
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
