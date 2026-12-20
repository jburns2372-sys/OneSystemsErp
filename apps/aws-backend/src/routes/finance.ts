// @ts-nocheck
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
import { requirePermission } from '../lib/permissions';
import { validateTransactionWithAI } from '../lib/aiValidation';
import { logAudit } from '../lib/workflow';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';

const router = Router();
const prisma = backendPrisma;

function getPbacContext(req: any) {
  return {
    userId: (req.user?.id || req.headers['x-user-session']) as string | undefined,
    userRole: req.user?.role as string | undefined,
    activeProjectId: req.headers['x-active-project-id'] as string | undefined,
    simulatedRole: req.headers['x-simulated-role'] as string | undefined,
  };
}

// Proportionally synchronize Delivery ProjectCostLedger rows so SUM(paidAmount) === effectivePaid
// and SUM(unpaidBalance) === Math.max(0, totalLedger - effectivePaid) across single- and multi-line DRs.
async function syncDeliveryLedgerPayment(
  tx: any,
  payable: any,
  resolvedProjectId: string,
  effectiveStatus: 'PAID' | 'PARTIALLY_PAID' | 'ACCRUED',
  effectivePaidAmount: number
) {
  const deliveryItems = Array.isArray(payable?.delivery?.items) ? payable.delivery.items : [];
  const poItemIds = [...new Set(deliveryItems.map((i: any) => i.poItemId).filter(Boolean))];
  const boqItemIds = [...new Set(deliveryItems.map((i: any) => i.consolidatedBoqItemId).filter(Boolean))];
  const receiptNo = payable?.delivery?.receiptNumber ?? null;

  const baseWhere: any = {
    projectId: resolvedProjectId,
    costCategory: 'MATERIALS',
    referenceDocumentType: 'DELIVERY_RECEIPT',
    referenceDocumentNo: receiptNo,
    supplierName: payable?.po?.supplier?.name ?? undefined,
    approvalStatus: 'APPROVED',
  };

  // Match governed rows by poItemId first; fall back to consolidatedBoqItemId (with poItemId IS NULL) for non-governed deliveries
  let candidates: any[] = [];
  if (poItemIds.length > 0) {
    candidates = await tx.projectCostLedger.findMany({
      where: { ...baseWhere, poItemId: { in: poItemIds } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
  if (candidates.length === 0 && boqItemIds.length > 0) {
    candidates = await tx.projectCostLedger.findMany({
      where: { ...baseWhere, consolidatedBoqItemId: { in: boqItemIds }, poItemId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
  if (candidates.length === 0) {
    candidates = await tx.projectCostLedger.findMany({
      where: baseWhere,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
  if (candidates.length === 0) return;

  // Narrow candidates to exact rows created for this specific Delivery (prevents collisions on duplicate DR numbers)
  const delivTs = new Date(payable.delivery.updatedAt || payable.delivery.createdAt).getTime();
  let matched = candidates;
  if (candidates.length > deliveryItems.length && deliveryItems.length > 0) {
    matched = [...candidates]
      .sort((a: any, b: any) => Math.abs(new Date(a.createdAt).getTime() - delivTs) - Math.abs(new Date(b.createdAt).getTime() - delivTs))
      .slice(0, deliveryItems.length)
      .sort((a: any, b: any) => a.id.localeCompare(b.id));
  }

  const rowTotalsCents = matched.map((r: any) => Math.max(0, Math.round(Number(r.netAmount ?? r.grossAmount ?? 0) * 100)));
  const totalLedgerCents = rowTotalsCents.reduce((sum: number, c: number) => sum + c, 0);
  if (totalLedgerCents <= 0) return;

  // PDC (ACCRUED) is not yet cleared cash disbursement -> keep paidAmount=0, paymentStatus='UNPAID' until clear-accrued
  const targetPaidCents = effectiveStatus === 'ACCRUED'
    ? 0
    : Math.min(totalLedgerCents, Math.max(0, Math.round(effectivePaidAmount * 100)));

  // Exact largest-remainder allocation with per-row ceiling guarantees SUM(paidCents) === targetPaidCents for any line distribution
  const exactShares = rowTotalsCents.map((rowTotal: number) => (targetPaidCents * rowTotal) / totalLedgerCents);
  const allocCents = exactShares.map((s: number, idx: number) => Math.min(rowTotalsCents[idx], Math.floor(s)));
  let residual = targetPaidCents - allocCents.reduce((a: number, b: number) => a + b, 0);
  const byRemainder = exactShares
    .map((s: number, idx: number) => ({ idx, rem: s - Math.floor(s) }))
    .sort((a, b) => b.rem - a.rem || a.idx - b.idx);
  while (residual > 0) {
    let progressed = false;
    for (const entry of byRemainder) {
      if (residual <= 0) break;
      if (allocCents[entry.idx] < rowTotalsCents[entry.idx]) {
        allocCents[entry.idx] += 1;
        residual -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  for (let i = 0; i < matched.length; i++) {
    const row = matched[i];
    const rowTotalCents = rowTotalsCents[i];
    const rowPaidCents = allocCents[i];
    const rowUnpaidCents = Math.max(0, rowTotalCents - rowPaidCents);
    const rowStatus = rowPaidCents >= rowTotalCents ? 'PAID' : rowPaidCents > 0 ? 'PARTIALLY_PAID' : 'UNPAID';

    await tx.projectCostLedger.update({
      where: { id: row.id },
      data: {
        paidAmount: Number((rowPaidCents / 100).toFixed(2)),
        unpaidBalance: Number((rowUnpaidCents / 100).toFixed(2)),
        paymentStatus: rowStatus,
      },
    });
  }
}

// Safeguard I-02 & RLB-LEG-02: Settles AccountsPayable for approved AND historic COMPLETED POs (and SUPERSEDED PRRs),
// using original PurchaseOrderItem (poItemId, resourceUnit, unitCost) instead of ConsolidatedBOQItem work-item unit/rate!
router.post('/payment/issue', async (req, res) => {
  try {
    const { userId, userRole, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'PAYMENT_ISSUANCE', 'canCreate', simulatedRole);
    
    const { payableId, paymentData } = req.body;

    const payable = await prisma.accountsPayable.findUnique({
      where: { id: payableId },
      include: {
        po: { include: { supplier: true, mr: true, canvassForm: true, items: true } },
        delivery: {
          include: {
            items: {
              include: {
                consolidatedBoqItem: true,
                poItem: true,
                canonicalResource: true,
              },
            },
          },
        },
      }
    });

    if (!payable) throw new Error('Payable record not found');

    const resolvedProjectId = payable.po.mr?.projectId ?? payable.po.canvassForm?.projectId;
    if (!resolvedProjectId) {
      throw new Error('Payable PO is missing project lineage');
    }
    await assertBackendProjectAccess(prisma, userId, userRole, resolvedProjectId);

    if (!['PENDING','PARTIALLY_PAID'].includes(payable.status) || payable.delivery.status!=='APPROVED' ||
        !payable.delivery.hasProof || !payable.delivery.proofFileUrl || payable.delivery.poId!==payable.poId)
      return res.status(409).json({error:'Check payable status, approved receipt and delivery proof.'});
    const amount=paymentData?.amount;
    if (!Number.isFinite(amount) || amount<=0 || Math.abs(amount*100-Math.round(amount*100))>0.000001 ||
        Math.round(amount*100)>Math.round((payable.amount-payable.paidAmount)*100) ||
        !paymentData.paymentMethod?.trim() || !paymentData.paymentRef?.trim() ||
        !Number.isFinite(Date.parse(paymentData.paidAt)) || payable.paymentRef===paymentData.paymentRef.trim())
      return res.status(409).json({error:'Check amount, date and unique payment reference.'});
    paymentData.paymentRef=paymentData.paymentRef.trim();
    const isGovernedPayable = payable.delivery.items.some((di) => Boolean(di.canonicalResourceId));

    if (isGovernedPayable) {
      // I-02: Verify historic PO approval (permits APPROVED, ISSUED, PARTIAL_DELIVERY, AND COMPLETED!)
      if (
        !payable.po.approvedAt &&
        !['APPROVED', 'ISSUED', 'PARTIAL_DELIVERY', 'COMPLETED'].includes(payable.po.status)
      ) {
        return res.status(409).json({
          error: `UBOQ_PAYMENT_UNAPPROVED_PO: Cannot issue payment for unapproved governed PO ${payable.po.poNumber}`,
        });
      }
      if (payable.paidAmount + paymentData.amount > payable.amount + 0.05) {
        return res.status(409).json({
          error: `UBOQ_PAYMENT_EXCEEDS_AP: Payment (${payable.paidAmount + paymentData.amount}) exceeds payable amount (${payable.amount})`,
        });
      }
    } else {
      const validation = await validateTransactionWithAI(
        'Payment Issuance',
        {
          action: 'Issue Payment to Supplier',
          amount: paymentData.amount,
          paymentMethod: paymentData.paymentMethod,
          paymentRef: paymentData.paymentRef,
        },
        userId!,
        simulatedRole || 'FINANCE_OFFICER'
      );

      if (validation.validationStatus === 'BLOCKING ISSUE') {
        return res.status(400).json({ 
          success: false, 
          error: `AI Blocked Transaction: ${validation.findings}`,
          validationLogId: validation.validationLogId 
        });
      }
    }

    const newPaidAmount = Number((payable.paidAmount + paymentData.amount).toFixed(2));
    let newStatus = 'PAID';
    let isAccrued = false;
    
    if (newPaidAmount < payable.amount - 0.005) {
      newStatus = 'PARTIALLY_PAID';
    } else if (/^PDC\b/i.test(paymentData.paymentMethod)) {
      newStatus = 'ACCRUED';
      isAccrued = true;
    }

    let calculatedNetAmount = newPaidAmount;
    let calculatedVatAmount = 0;
    if (payable.po.supplier.isVatable) {
      calculatedNetAmount = Number((newPaidAmount / 1.12).toFixed(2));
      calculatedVatAmount = Number((newPaidAmount - calculatedNetAmount).toFixed(2));
    }

    await prisma.$transaction(async (tx) => {
      await tx.accountsPayable.update({
        where: { id: payableId,paidAmount:payable.paidAmount,status:payable.status,updatedAt:payable.updatedAt },
        data: {
          status: newStatus,
          paidAmount: newPaidAmount,
          paymentMethod: paymentData.paymentMethod,
          paymentRef: paymentData.paymentRef,
          paidAt: new Date(paymentData.paidAt)
        }
      });

      // Proportionally synchronize matched Delivery ProjectCostLedger rows (multi-line & PDC safe)
      await syncDeliveryLedgerPayment(tx, payable, resolvedProjectId, newStatus as any, newPaidAmount);

      if (newStatus === 'PAID' || newStatus === 'ACCRUED') {
        await tx.expense.create({
          data: {
            amount: newPaidAmount,
            totalBreakdownAmount: newPaidAmount,
            date: new Date(paymentData.paidAt),
            category: 'MATERIALS',
            description: `Payment to ${payable.po.supplier.name} for PO: ${payable.po.poNumber} | DR: ${payable.delivery.receiptNumber || 'N/A'}`,
            receiptRef: payable.voucherNumber || paymentData.paymentRef,
            supplierName: payable.po.supplier.name,
            isAccrued: isAccrued,
            netAmount: calculatedNetAmount,
            vatAmount: calculatedVatAmount,
            billingEligibility: 'BILLABLE',
            status: 'APPROVED',
            projectId: resolvedProjectId,
            loggedById: userId!,
            costType: 'DIRECT',
            breakdownItems: {
              create: payable.delivery.items.map(item => {
                if (item.canonicalResourceId) {
                  const poItem =
                    item.poItem ??
                    payable.po.items.find(
                      (pi) => pi.id === item.poItemId || pi.canonicalResourceId === item.canonicalResourceId
                    );
                  if (!poItem) {
                    throw new Error(`UBOQ_EXPENSE_BREAKDOWN_MISSING_PO_ITEM: Delivery item ${item.id} lacks priced PurchaseOrderItem`);
                  }
                  const desc = item.canonicalResource
                    ? `${item.canonicalResource.resourceCode} - ${item.canonicalResource.resourceDescription} (${item.canonicalResource.resourceSpec})`
                    : item.consolidatedBoqItem.description;
                  return {
                    description: desc,
                    specification: item.canonicalResource?.resourceSpec ?? null,
                    quantity: item.quantity,
                    unit: poItem.resourceUnit || item.resourceUnit,
                    unitCost: poItem.unitCost,
                    totalCost: Number((item.quantity * poItem.unitCost).toFixed(2)),
                    supplierName: payable.po.supplier.name,
                    purchaseReferenceNo: payable.po.poNumber,
                    receiptInvoiceNo: paymentData.paymentRef,
                    purchaseDate: payable.delivery.createdAt,
                    poItemId: poItem.id,
                    canonicalResourceId: item.canonicalResourceId,
                  };
                }

                const matches=payable.po.items.filter(line=>item.poItemId ? line.id===item.poItemId : line.consolidatedBoqItemId===item.consolidatedBoqItemId);
                if(matches.length!==1) throw new Error('UBOQ_MISSING_PO_PRICE');
                const priced=matches[0];
                return {
                  poItemId:priced.id,
                  description: `${item.consolidatedBoqItem.itemCode}\n${item.consolidatedBoqItem.category ? item.consolidatedBoqItem.category.trim() + ' ' : ''}${item.consolidatedBoqItem.description}`.trim(),
                  quantity: item.quantity,
                  unit: item.consolidatedBoqItem.unit,
                  unitCost: priced.unitCost,
                  totalCost: Number((item.quantity * priced.unitCost).toFixed(2)),
                  supplierName: payable.po.supplier.name,
                  purchaseReferenceNo: payable.po.poNumber,
                  receiptInvoiceNo: paymentData.paymentRef,
                  purchaseDate: payable.delivery.createdAt
                };
              })
            }
          }
        });
      }
    });

    await logAudit(
      userId!,
      simulatedRole || 'FINANCE_OFFICER',
      'PAYMENT_ISSUANCE',
      payableId,
      'ISSUE_PAYMENT',
      payable.status,
      newStatus,
      `Issued ${paymentData.paymentMethod} for ${paymentData.amount} (Ref: ${paymentData.paymentRef})`
    );

    res.json({ success: true });
  } catch (error: any) {
    const msg = error.message || 'Payment failed';
    const status = msg.includes('UBOQ_PBAC') ? 403 : msg.includes('UBOQ_') ? 409 : 500;
    res.status(status).json({ error: msg });
  }
});

router.put('/payment/:payableId/clear-accrued', async (req, res) => {
  try {
    const { userId, userRole, simulatedRole } = getPbacContext(req);
    await requirePermission(userId!, 'PAYMENT_ISSUANCE', 'canEdit', simulatedRole);
    
    const { payableId } = req.params;
    const payable = await prisma.accountsPayable.findUnique({
      where: { id: payableId },
      include: {
        po: { include: { supplier: true, mr: true, canvassForm: true } },
        delivery: { include: { items: true } },
      },
    });

    if (!payable || payable.status !== 'ACCRUED') throw new Error('Only accrued payables can be cleared');
    const resolvedProjectId = payable.po?.mr?.projectId ?? payable.po?.canvassForm?.projectId;
    if (!resolvedProjectId) {
      return res.status(400).json({ error: 'Payable PO is missing project lineage' });
    }
    await assertBackendProjectAccess(prisma, userId, userRole, resolvedProjectId);

    await prisma.$transaction(async (tx) => {
      await tx.accountsPayable.update({ where: { id: payableId, status: 'ACCRUED' }, data: { status: 'PAID' } });
      await syncDeliveryLedgerPayment(tx, payable, resolvedProjectId, 'PAID', payable.paidAmount || payable.amount);
    });
    res.json({ success: true });
  } catch (error: any) {
    const status = error.message?.includes('UBOQ_PBAC') ? 403 : 500;
    res.status(status).json({ error: error.message });
  }
});

router.post('/expense/log', async (req, res) => {
  try {
    const { userId, userRole } = getPbacContext(req);
    const { data } = req.body;
    if (userId && data.projectId) {
      await assertBackendProjectAccess(prisma, userId, userRole, data.projectId);
    }

    const totalBreakdownAmount = data.breakdowns.reduce((acc: any, item: any) => acc + (item.quantity * item.unitPrice), 0);
    const totalAmount = data.netAmount + data.vatAmount;

    const expense = await prisma.expense.create({
      data: {
        projectId: data.projectId,
        amount: totalAmount,
        totalBreakdownAmount: totalBreakdownAmount || totalAmount,
        date: new Date(data.date),
        category: data.category,
        description: data.description,
        receiptRef: data.voucherNo,
        supplierName: data.supplierName,
        isAccrued: data.isAccrued,
        netAmount: data.netAmount,
        vatAmount: data.vatAmount,
        status: 'LOGGED',
        loggedById: data.issuedById || userId!,
        breakdownItems: {
          create: data.breakdowns.map((bd: any) => ({
            description: bd.description,
            quantity: bd.quantity,
            unit: bd.unit,
            unitCost: bd.unitPrice,
            totalCost: bd.quantity * bd.unitPrice,
            supplierName: bd.supplierName,
            poItemId: bd.poItemId || null,
            canonicalResourceId: bd.canonicalResourceId || null,
          }))
        }
      }
    });

    if (data.breakdowns.length === 0) {
       await prisma.expenseBreakdownItem.create({
          data: {
             expenseId: expense.id,
             description: data.description,
             quantity: 1,
             unit: 'lot',
             unitCost: data.netAmount,
             totalCost: data.netAmount,
             supplierName: data.supplierName
          }
       });
    }

    res.json({ id: expense.id });
  } catch (error: any) {
    const status = error.message?.includes('UBOQ_PBAC') ? 403 : 500;
    res.status(status).json({ error: error.message });
  }
});

router.get('/consolidated-items/:projectId', async (req, res) => {
  try {
    const items = await prisma.consolidatedBOQItem.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { itemCode: 'asc' }
    });
    const filtered = items.filter(item => item.unit?.toLowerCase().includes('lot') || false);
    res.json(filtered);
  } catch (error: any) { res.status(500).json({ error: error.message }); }
});

export default router;
