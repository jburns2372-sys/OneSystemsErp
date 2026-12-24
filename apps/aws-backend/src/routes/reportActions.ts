// @ts-nocheck
import { Router } from 'express';
import { backendPrisma, backendPrismaRaw, backendRlsStorage, mintBackendSignedRlsProof } from '../lib/prismaRls';
import { computeReceivablesSummary } from '../../../../src/lib/financial/receivables';
const prisma = backendPrisma;

const router = Router();
const GLOBAL_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS']);
const CONSOLIDATED_SCOPE_TOKENS = new Set(['', 'ALL', 'ALL_COMPANY', 'ALL_ASSIGNED', 'ALL_COMPANIES']);
function normalizeConcreteProjectId(raw: any): string | null {
  const s = String(raw || '').trim();
  if (!s || CONSOLIDATED_SCOPE_TOKENS.has(s.toUpperCase())) return null;
  return s;
}
function normalizeConcreteCompanyId(raw: any): string | null {
  const s = String(raw || '').trim();
  if (!s || CONSOLIDATED_SCOPE_TOKENS.has(s.toUpperCase())) return null;
  return s;
}

async function resolveProjectCompanyMeta(user: any, pid: string): Promise<{ companyId: string | null; companyCode: string; companyName: string }> {
  try {
    const sv = typeof user?.sessionVersion === 'number' ? user.sessionVersion : 0;
    const proof = mintBackendSignedRlsProof({ projectId: pid, userId: user.id, sessionVersion: sv });
    const rows = await backendPrismaRaw.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT
        set_config('app.enforce_project_rls', 'on', true),
        set_config('app.current_project_id', ${pid}, true),
        set_config('app.current_user_id', ${user.id}, true),
        set_config('app.current_session_version', ${String(sv)}, true),
        set_config('app.current_rls_proof', ${proof}, true)`;
      return tx.$queryRaw<Array<{ companyId: string | null; code: string | null; legalName: string | null }>>`
        SELECT p."companyId", c.code, c."legalName"
        FROM public."Project" p
        LEFT JOIN public."Company" c ON c.id = p."companyId"
        WHERE p.id = ${pid}
        LIMIT 1
      `;
    });
    const row = rows[0];
    return {
      companyId: row?.companyId ?? null,
      companyCode: row?.code || 'UNASSIGNED',
      companyName: row?.legalName || 'Unassigned Company',
    };
  } catch {
    return { companyId: null, companyCode: 'UNASSIGNED', companyName: 'Unassigned Company' };
  }
}

function requireVerifiedActor(req: any) {
  const userId = String(req.user?.id || req.headers['x-user-session'] || '').trim();
  if (!userId) {
    throw Object.assign(new Error('UNAUTHORIZED: Authenticated actor session is required'), { statusCode: 401 });
  }
  return userId;
}

async function getUserAuthDetails(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, sessionVersion: true },
  });
  if (!user || String(user.status || '').toUpperCase() !== 'ACTIVE') {
    throw Object.assign(new Error('UNAUTHORIZED: Active user session required'), { statusCode: 401 });
  }
  const isSuperAdmin = GLOBAL_ADMIN_ROLES.has(String(user.role || '').toUpperCase());
  return { user, isSuperAdmin };
}

function runInProjectRls<T>(user: any, pid: string, fn: () => Promise<T>): Promise<T> {
  const sv = typeof user?.sessionVersion === 'number' ? user.sessionVersion : 0;
  return backendRlsStorage.run(
    { userId: user.id, sessionVersion: sv, projectId: pid, inInteractiveTx: false },
    async () => await fn()
  );
}

async function resolveAuthorizedReportProjectIds(
  user: any,
  isSuperAdmin: boolean,
  activeProjectId: string | null
): Promise<string[]> {
  const sv = typeof user?.sessionVersion === 'number' ? user.sessionVersion : 0;
  const concretePid = normalizeConcreteProjectId(activeProjectId);
  const discoveryProof = mintBackendSignedRlsProof({
    projectId: '__PROJECT_DISCOVERY__',
    userId: user.id,
    sessionVersion: sv,
  });

  if (discoveryProof) {
    try {
      const rows = (await backendPrismaRaw.$queryRaw`
        SELECT project_id
        FROM public.phase9_list_authorized_project_ids(
          ${user.id}::text,
          ${String(sv)}::text,
          ${discoveryProof}::text
        )
      `) as Array<{ project_id: string | null }>;
      const discoveredIds = rows.map((r) => r.project_id).filter((id): id is string => Boolean(id));
      if (concretePid) {
        return discoveredIds.includes(concretePid) ? [concretePid] : [];
      }
      return discoveredIds;
    } catch (err) {
      console.error('reportActions discovery RPC failed:', err);
      return [];
    }
  }

  // Fallback for non-RLS local development environments without UBOQ_RLS_CONTEXT_SECRET
  const fallbackProjects = await prisma.project.findMany({
    where: getProjectFilter(isSuperAdmin, user.id, activeProjectId),
    select: { id: true },
  });
  return fallbackProjects.map((p) => p.id);
}

function getProjectFilter(isSuperAdmin: boolean, userId: string, activeProjectId: string | null) {
  const filter: any = {};
  if (!isSuperAdmin) {
    filter.OR = [
      { managerId: userId },
      { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
    ];
  }
  const concretePid = normalizeConcreteProjectId(activeProjectId);
  if (concretePid) {
    filter.id = concretePid;
  }
  return filter;
}

// AWS Express endpoint for getFinancialReport (P0 hardened: verified actor only, project-scoped payables)
router.post('/getFinancialReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;
    const activeCompanyId = normalizeConcreteCompanyId(
      req.body?.activeCompanyId || req.headers['x-active-company-id'] || null
    );

    const { user, isSuperAdmin } = await getUserAuthDetails(userId);
    const targetProjectIds = await resolveAuthorizedReportProjectIds(user, isSuperAdmin, activeProjectId);
    const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

    // Query each authorized project inside its own signed FORCE RLS context so consolidated
    // portfolio scope (ALL_COMPANY / ALL_ASSIGNED / ALL) never returns 0 rows under FORCE RLS.
    const perProjectRows = await Promise.all(
      targetProjectIds.map((pid) =>
        runInProjectRls(user, pid, async () => {
          const [p, compMeta] = await Promise.all([
            prisma.project.findUnique({
              where: { id: pid },
              select: {
                id: true,
                name: true,
                contractNumber: true,
                contractAmount: true,
                vatRate: true,
                status: true,
                expenses: {
                  where: { status: 'APPROVED' },
                  select: { id: true, amount: true, netAmount: true, category: true, description: true, receiptRef: true },
                },
                projectCostLedgers: {
                  where: { approvalStatus: 'APPROVED' },
                  select: { netAmount: true, grossAmount: true, costCategory: true },
                },
                variationOrders: {
                  where: { currentStatus: 'APPROVED' },
                  select: { additionalAmount: true, deductiveAmount: true },
                },
                billings: {
                  where: { status: { in: ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] } },
                  select: {
                    billingType: true,
                    currentBillingAmount: true,
                    deductions: {
                      select: {
                        netAmountDue: true,
                        retention: true,
                        withholdingTax: true,
                        vat: true,
                        mobilizationAdvanceRecoupment: true,
                        liquidatedDamages: true,
                        backCharges: true,
                        otherDeductions: true,
                      },
                    },
                    payments: { select: { amountPaid: true, paymentStatus: true } },
                  },
                },
              },
            }),
            resolveProjectCompanyMeta(user, pid),
          ]);
          if (!p) return null;
          if (activeCompanyId && compMeta.companyId !== activeCompanyId) return null;

          const [openPayables, subcontractBillings, approvedPayrolls, pettyCashRows, canonicalAccounts, targetBudgets] =
            await Promise.all([
              prisma.accountsPayable.findMany({
                where: {
                  status: { in: ['PENDING', 'PARTIALLY_PAID', 'ACCRUED'] },
                  po: {
                    OR: [
                      { mr: { projectId: pid } },
                      { canvassForm: { projectId: pid } },
                    ],
                  },
                },
                select: {
                  amount: true,
                  paidAmount: true,
                  po: { select: { mr: { select: { projectId: true } }, canvassForm: { select: { projectId: true } } } },
                },
              }),
              prisma.subcontractBilling.findMany({
                where: {
                  projectId: pid,
                  OR: [{ approvalStatus: 'APPROVED' }, { status: { in: ['APPROVED_FOR_PAYMENT', 'PAID'] } }],
                },
                select: {
                  projectId: true,
                  currentGross: true,
                  netPayable: true,
                  remainingBalance: true,
                  retentionDeduction: true,
                  whtDeduction: true,
                  paymentStatus: true,
                  status: true,
                },
              }),
              prisma.payroll.findMany({
                where: {
                  OR: [
                    { projectId: pid },
                    { payrollPeriod: { projectId: pid } },
                  ],
                  AND: [
                    {
                      OR: [
                        { paymentStatus: { in: ['APPROVED', 'PAID'] } },
                        { payrollPeriod: { status: { in: ['APPROVED', 'PAID', 'POSTED'] } } },
                      ],
                    },
                  ],
                },
                select: {
                  projectId: true,
                  grossPay: true,
                  netPay: true,
                  paymentStatus: true,
                  payrollPeriod: { select: { projectId: true } },
                },
              }),
              prisma.pettyCashExpense.findMany({
                where: {
                  account: { projectId: pid },
                  status: { in: ['APPROVED', 'LIQUIDATED'] },
                },
                select: {
                  amount: true,
                  expenseId: true,
                  account: { select: { projectId: true } },
                },
              }),
              prisma.uboqCanonicalResourceAccount.findMany({
                where: { projectId: pid },
                select: { projectId: true, consumedIssuedQty: true, targetResourceUnitCost: true },
              }),
              prisma.uboqContractorTargetBudget.findMany({
                where: { projectId: pid },
                select: { id: true, projectId: true, supersedesId: true, targetTotalCost: true },
              }),
            ]);

          const supersededTargetIds = new Set(targetBudgets.map((t: any) => t.supersedesId).filter(Boolean));
          const linkedPcExpenseIds = new Set(pettyCashRows.map((pc: any) => pc.expenseId).filter(Boolean));

          const supplierPayables = round2(
            openPayables.reduce((sum: number, ap: any) => sum + Math.max(0, Number(ap.amount || 0) - Number(ap.paidAmount || 0)), 0)
          );

          const originalContract = round2(Number(p.contractAmount || 0));
          const approvedVariations = round2(
            (p.variationOrders || []).reduce(
              (s: number, vo: any) => s + Number(vo.additionalAmount || 0) - Number(vo.deductiveAmount || 0),
              0
            )
          );
          const revisedContract = round2(originalContract + approvedVariations);

          const projTargets = targetBudgets.filter((t: any) => !supersededTargetIds.has(t.id));
          const approvedCostTarget = projTargets.length > 0
            ? round2(projTargets.reduce((s: number, t: any) => s + Number(t.targetTotalCost || 0), 0))
            : null;

          // Delivered / ProjectCostLedger basis (explicitly distinct from consumption/accrual basis)
          const ledgerRows = p.projectCostLedgers || [];
          const deliveredLedgerTotal = round2(ledgerRows.reduce((sum: number, l: any) => sum + Number(l.netAmount || 0), 0));
          const ledgerEquipment = round2(
            ledgerRows
              .filter((l: any) => ['EQUIPMENT', 'EQUIPMENT_MAINTENANCE'].includes(String(l.costCategory || '').toUpperCase()))
              .reduce((sum: number, l: any) => sum + Number(l.netAmount || 0), 0)
          );
          const ledgerMaterials = round2(
            ledgerRows
              .filter((l: any) => String(l.costCategory || '').toUpperCase() === 'MATERIALS')
              .reduce((sum: number, l: any) => sum + Number(l.netAmount || 0), 0)
          );

          // Consumption / Accrual actual cost (matches ProjectSummaryTab 100% — §15!)
          const materialsConsumed = canonicalAccounts.length > 0
            ? round2(canonicalAccounts.reduce((s: number, a: any) => s + Number(a.consumedIssuedQty || 0) * Number(a.targetResourceUnitCost || 0), 0))
            : ledgerMaterials;

          const totalSubcontractGross = round2(subcontractBillings.reduce((s: number, sb: any) => s + Number(sb.currentGross || 0), 0));
          const subcontractPayables = round2(
            subcontractBillings.reduce((s: number, sb: any) => {
              if (String(sb.paymentStatus || '').toUpperCase() === 'PAID' || String(sb.status || '').toUpperCase() === 'PAID') {
                return s;
              }
              return s + Math.max(0, Number(sb.remainingBalance ?? sb.netPayable ?? 0));
            }, 0)
          );

          const totalPayroll = round2(approvedPayrolls.reduce((s: number, pr: any) => s + Number(pr.grossPay || pr.netPay || 0), 0));
          const unpaidApprovedPayroll = round2(
            approvedPayrolls
              .filter((pr: any) => String(pr.paymentStatus || '').toUpperCase() !== 'PAID')
              .reduce((s: number, pr: any) => s + Number(pr.netPay || pr.grossPay || 0), 0)
          );

          const totalPettyCash = round2(pettyCashRows.reduce((s: number, pc: any) => s + Number(pc.amount || 0), 0));

          // Fixed mirrored-settlement filter: excludes PV-* / "Simulated Release to " / "Payment to " PO releases,
          // subcontract/JO settlement mirrors, payroll funding mirrors, and linked petty cash Expense rows!
          const nonMirroredDirectExpenses = round2(
            (p.expenses || [])
              .filter((exp: any) => {
                if (linkedPcExpenseIds.has(exp.id)) return false;
                const cat = String(exp.category || '').toUpperCase();
                const desc = String(exp.description || '');
                const ref = String(exp.receiptRef || '').toUpperCase();
                if ((cat === 'SUBCONTRACT_PAYMENT' || cat === 'JOB_ORDER_PAYMENT') && totalSubcontractGross > 0) return false;
                if (
                  cat === 'MATERIALS' &&
                  (desc.includes(' for PO: ') || ref.startsWith('PV-') || desc.startsWith('Payment to ') || desc.startsWith('Simulated Release to '))
                ) {
                  return false;
                }
                if (cat === 'PAYROLL' && (desc.startsWith('Payroll Funding Request ') || totalPayroll > 0)) return false;
                return true;
              })
              .reduce((sum: number, exp: any) => sum + Number(exp.netAmount || exp.amount || 0), 0)
          );

          const totalExpenses = round2(totalPettyCash + nonMirroredDirectExpenses);
          const actualCostConsumedAccrual = round2(
            materialsConsumed + totalPayroll + totalSubcontractGross + ledgerEquipment + totalExpenses
          );

          const ar = computeReceivablesSummary(p.billings || []);
          const totalBilled = ar.grossBilled;
          const totalCollected = ar.collected;
          const receivables = ar.netCollectibleReceivables;
          const totalOutstandingLiabilities = round2(supplierPayables + subcontractPayables);

          return {
            projectId: p.id,
            projectName: p.name,
            companyId: compMeta.companyId,
            companyCode: compMeta.companyCode,
            companyName: compMeta.companyName,
            contractNumber: p.contractNumber || null,
            status: p.status,
            // Explicitly separated authoritative financial figures (§15 & V5.0 Decision 3)
            originalContract,
            approvedVariations,
            revisedContract,
            approvedCostTarget,
            actualCostConsumedAccrual,
            deliveredLedgerTotal,
            costBasisVariance: round2(deliveredLedgerTotal - actualCostConsumedAccrual),
            totalBilled,
            totalRetentionHeld: ar.retentionHeld,
            totalWithholdingTax: ar.withholdingTax,
            totalOtherBillingDeductions: round2(ar.advanceRecoupment + ar.liquidatedDamages + ar.backCharges + ar.otherDeductions),
            totalBillingDeductions: ar.totalDeductions,
            totalNetBilled: ar.netBilled,
            totalCollected,
            receivables,
            grossReceivablesBalance: ar.grossOutstandingBalance,
            supplierPayables,
            subcontractPayables,
            unpaidApprovedPayroll,
            totalOutstandingLiabilities,
            costBreakdown: {
              materialsConsumed,
              payrollGross: totalPayroll,
              subcontractGross: totalSubcontractGross,
              equipment: ledgerEquipment,
              directAndPettyCashExpenses: totalExpenses,
            },
            // Backward-compatible legacy keys (now aligned to Revised Contract & Consumption/Accrual Cost)
            budget: revisedContract,
            expenses: actualCostConsumedAccrual,
            balance: round2(revisedContract - actualCostConsumedAccrual),
          };
        })
      )
    );

    const report = perProjectRows.filter(Boolean);
    const globalSupplierPayables = round2(report.reduce((s: number, r: any) => s + r.supplierPayables, 0));
    const globalSubcontractPayables = round2(report.reduce((s: number, r: any) => s + r.subcontractPayables, 0));
    const globalOutstandingPayables = round2(globalSupplierPayables + globalSubcontractPayables);

    // Authoritative Company-Level Breakdown (retains legal-entity separation & prevents double counting)
    const companyMap = new Map<string, any>();
    for (const r of report as any[]) {
      const key = r.companyId || 'UNASSIGNED';
      if (!companyMap.has(key)) {
        companyMap.set(key, {
          companyId: r.companyId || null,
          companyCode: r.companyCode || 'UNASSIGNED',
          companyName: r.companyName || 'Unassigned Company',
          projectCount: 0,
          originalContract: 0,
          approvedVariations: 0,
          revisedContract: 0,
          actualCostConsumedAccrual: 0,
          deliveredLedgerTotal: 0,
          totalBilled: 0,
          totalRetentionHeld: 0,
          totalWithholdingTax: 0,
          totalNetBilled: 0,
          totalCollected: 0,
          receivables: 0,
          supplierPayables: 0,
          subcontractPayables: 0,
          totalOutstandingLiabilities: 0,
        });
      }
      const c = companyMap.get(key);
      c.projectCount += 1;
      c.originalContract = round2(c.originalContract + Number(r.originalContract || 0));
      c.approvedVariations = round2(c.approvedVariations + Number(r.approvedVariations || 0));
      c.revisedContract = round2(c.revisedContract + Number(r.revisedContract || 0));
      c.actualCostConsumedAccrual = round2(c.actualCostConsumedAccrual + Number(r.actualCostConsumedAccrual || 0));
      c.deliveredLedgerTotal = round2(c.deliveredLedgerTotal + Number(r.deliveredLedgerTotal || 0));
      c.totalBilled = round2(c.totalBilled + Number(r.totalBilled || 0));
      c.totalRetentionHeld = round2(c.totalRetentionHeld + Number(r.totalRetentionHeld || 0));
      c.totalWithholdingTax = round2(c.totalWithholdingTax + Number(r.totalWithholdingTax || 0));
      c.totalNetBilled = round2(c.totalNetBilled + Number(r.totalNetBilled || 0));
      c.totalCollected = round2(c.totalCollected + Number(r.totalCollected || 0));
      c.receivables = round2(c.receivables + Number(r.receivables || 0));
      c.supplierPayables = round2(c.supplierPayables + Number(r.supplierPayables || 0));
      c.subcontractPayables = round2(c.subcontractPayables + Number(r.subcontractPayables || 0));
      c.totalOutstandingLiabilities = round2(c.totalOutstandingLiabilities + Number(r.totalOutstandingLiabilities || 0));
    }
    const companyBreakdown = Array.from(companyMap.values()).sort((a, b) =>
      String(a.companyName).localeCompare(String(b.companyName))
    );

    res.json({
      success: true,
      projectFinancials: report,
      companyBreakdown,
      globalOutstandingPayables,
      globalSupplierPayables,
      globalSubcontractPayables,
    });
  } catch (error: any) {
    console.error('Error in getFinancialReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

// AWS Express endpoint for getProjectReport (P0 hardened: verified actor only)
router.post('/getProjectReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;
    const activeCompanyId = normalizeConcreteCompanyId(
      req.body?.activeCompanyId || req.headers['x-active-company-id'] || null
    );

    const { user, isSuperAdmin } = await getUserAuthDetails(userId);
    const targetProjectIds = await resolveAuthorizedReportProjectIds(user, isSuperAdmin, activeProjectId);

    const perProject = await Promise.all(
      targetProjectIds.map((pid) =>
        runInProjectRls(user, pid, async () => {
          const [p, compMeta] = await Promise.all([
            prisma.project.findUnique({
              where: { id: pid },
              select: {
                id: true,
                name: true,
                status: true,
                startDate: true,
                endDate: true,
                awardedBoqItems: {
                  select: { percentageAccomplished: true, totalCost: true, amountAccomplished: true },
                },
              },
            }),
            resolveProjectCompanyMeta(user, pid),
          ]);
          return p ? { ...p, compMeta } : null;
        })
      )
    );
    const projects = perProject.filter((p) => Boolean(p) && (!activeCompanyId || p.compMeta.companyId === activeCompanyId));

    const report = projects.map((p) => {
      let avgAccomplishment = 0;
      const totalContract = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.totalCost || 0), 0);
      const totalEarned = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.amountAccomplished || 0), 0);
      if (totalContract > 0 && totalEarned > 0) {
        avgAccomplishment = (totalEarned / totalContract) * 100;
      } else if (p.awardedBoqItems.length > 0) {
        const sum = p.awardedBoqItems.reduce((acc, item) => acc + Number(item.percentageAccomplished || 0), 0);
        avgAccomplishment = sum / p.awardedBoqItems.length;
      }

      return {
        projectId: p.id,
        projectName: p.name,
        companyId: p.compMeta.companyId,
        companyCode: p.compMeta.companyCode,
        companyName: p.compMeta.companyName,
        status: p.status,
        startDate: p.startDate,
        endDate: p.endDate,
        accomplishment: avgAccomplishment,
      };
    });

    res.json({ success: true, data: report });
  } catch (error: any) {
    console.error('Error in getProjectReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

// AWS Express endpoint for getInventoryReport (P0 hardened: verified actor only + STK-UI-01 stock ledger)
router.post('/getInventoryReport', async (req, res) => {
  try {
    const userId = requireVerifiedActor(req);
    const activeProjectId = req.body?.activeProjectId || req.headers['x-active-project-id'] || null;
    const activeCompanyId = normalizeConcreteCompanyId(
      req.body?.activeCompanyId || req.headers['x-active-company-id'] || null
    );
    const { user, isSuperAdmin } = await getUserAuthDetails(userId);
    const targetProjectIds = await resolveAuthorizedReportProjectIds(user, isSuperAdmin, activeProjectId);

    const perProjectItems = await Promise.all(
      targetProjectIds.map((pid) =>
        runInProjectRls(user, pid, async () => {
          const [rows, compMeta] = await Promise.all([
            prisma.consolidatedBOQItem.findMany({
              where: { projectId: pid },
              include: {
                project: { select: { name: true, contractNumber: true } },
                uboqCanonicalAccounts: true,
              },
            }),
            resolveProjectCompanyMeta(user, pid),
          ]);
          if (activeCompanyId && compMeta.companyId !== activeCompanyId) return [];
          return rows;
        })
      )
    );
    const items = perProjectItems.flat();

    const report: any[] = [];
    for (const item of items) {
      if (item.isUboqResourceGoverned || item.uboqCanonicalAccounts.length > 0) {
        for (const acct of item.uboqCanonicalAccounts) {
          const qoh = Number(acct.availablePhysicalStockQty);
          if (qoh > 0 || Number(acct.damagedReturnedQty) > 0) {
            const unitCost = Number(acct.targetResourceUnitCost);
            report.push({
              stockId: acct.id,
              consolidatedBoqItemId: item.id,
              isUboqResourceGoverned: true,
              projectId: item.projectId,
              projectName: item.project?.name || '—',
              contractNumber: item.project?.contractNumber || null,
              itemCode: acct.resourceCode,
              description: acct.resourceDescription,
              unit: acct.resourceUomNormalized,
              deliveredQty: Number(acct.deliveredReceivedQty),
              openingStockQty: Number(acct.allocatedUsableStockQty),
              consumedQty: Number(acct.consumedIssuedQty),
              damagedQty: Number(acct.damagedReturnedQty),
              quantityOnHand: qoh,
              unitCost,
              totalValue: qoh * unitCost,
            });
          }
        }
      } else {
        const qoh = item.deliveredQty - item.consumedQty;
        if (qoh > 0) {
          report.push({
            stockId: item.id,
            consolidatedBoqItemId: item.id,
            isUboqResourceGoverned: false,
            projectId: item.projectId,
            projectName: item.project?.name || '—',
            contractNumber: item.project?.contractNumber || null,
            itemCode: item.itemCode,
            description: item.description,
            unit: item.unit,
            deliveredQty: item.deliveredQty,
            openingStockQty: 0,
            consumedQty: item.consumedQty,
            damagedQty: 0,
            quantityOnHand: qoh,
            unitCost: item.unitCost,
            totalValue: qoh * item.unitCost,
          });
        }
      }
    }

    res.json({ success: true, data: report });
  } catch (error: any) {
    console.error('Error in getInventoryReport:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

export default router;
