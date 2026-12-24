/**
 * Section 63 V2.1 — Section 15: Deterministic Advisory AI Anomaly & Fraud-Risk Detectors
 * Strictly advisory: never auto-rejects, auto-approves, or asserts legal fraud.
 */

export interface AnomalyFinding {
  readonly alertType: 'SPLIT_PO' | 'DUPLICATE_INVOICE' | 'PRICE_SPIKE' | 'BENCHMARK_DEVIATION' | 'MATERIAL_OVER_ISSUANCE';
  readonly severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string;
  readonly recommendedAction: string;
  readonly comparison: Record<string, unknown>;
}

export function detectSplitPurchaseOrders(params: {
  approvalThreshold: number;
  windowHours?: number;
  purchaseOrders: ReadonlyArray<{
    id: string;
    supplierId: string;
    projectId: string;
    totalAmount: number;
    createdAt: Date;
  }>;
}): AnomalyFinding[] {
  const windowMs = (params.windowHours ?? 48) * 60 * 60 * 1000;
  const groups = new Map<string, typeof params.purchaseOrders[number][]>();

  for (const po of params.purchaseOrders) {
    if (po.totalAmount >= params.approvalThreshold) continue;
    const key = `${po.projectId}:${po.supplierId}`;
    const list = groups.get(key) ?? [];
    list.push(po);
    groups.set(key, list);
  }

  const findings: AnomalyFinding[] = [];
  for (const [, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const spanMs = sorted[sorted.length - 1].createdAt.getTime() - sorted[0].createdAt.getTime();
    const combined = sorted.reduce((acc, p) => acc + p.totalAmount, 0);
    if (spanMs <= windowMs && combined >= params.approvalThreshold) {
      findings.push({
        alertType: 'SPLIT_PO',
        severity: 'HIGH',
        entityType: 'PURCHASE_ORDER',
        entityId: sorted[sorted.length - 1].id,
        reason: `${sorted.length} Purchase Orders to the same supplier within ${params.windowHours ?? 48}h sum to PHP ${combined.toLocaleString('en-PH')}, exceeding the PHP ${params.approvalThreshold.toLocaleString('en-PH')} approval threshold.`,
        recommendedAction: 'Review whether orders should be consolidated under director-level approval.',
        comparison: {
          poIds: sorted.map((p) => p.id),
          combinedAmount: combined,
          approvalThreshold: params.approvalThreshold,
        },
      });
    }
  }
  return findings;
}

export function detectDuplicateSupplierInvoices(
  invoices: ReadonlyArray<{ id: string; supplierId: string; invoiceNumber: string; amount: number }>
): AnomalyFinding[] {
  const seen = new Map<string, string>();
  const findings: AnomalyFinding[] = [];
  for (const inv of invoices) {
    const key = `${inv.supplierId}:${inv.invoiceNumber.trim().toUpperCase()}:${inv.amount.toFixed(2)}`;
    const prev = seen.get(key);
    if (prev) {
      findings.push({
        alertType: 'DUPLICATE_INVOICE',
        severity: 'CRITICAL',
        entityType: 'ACCOUNTS_PAYABLE',
        entityId: inv.id,
        reason: `Potential duplicate supplier invoice "${inv.invoiceNumber}" matching existing record ${prev} for PHP ${inv.amount.toFixed(2)}.`,
        recommendedAction: 'Verify original supplier invoice and hold payment release pending Finance confirmation.',
        comparison: { duplicateOf: prev, invoiceNumber: inv.invoiceNumber, amount: inv.amount },
      });
    } else {
      seen.set(key, inv.id);
    }
  }
  return findings;
}

export function detectBenchmarkPriceSpike(params: {
  entityId: string;
  itemName: string;
  quotedUnitPrice: number;
  benchmarkUnitPrice: number;
  tolerancePct?: number;
}): AnomalyFinding | null {
  if (params.benchmarkUnitPrice <= 0) return null;
  const pctAbove = ((params.quotedUnitPrice - params.benchmarkUnitPrice) / params.benchmarkUnitPrice) * 100;
  const tolerance = params.tolerancePct ?? 15;
  if (pctAbove <= tolerance) return null;

  return {
    alertType: 'BENCHMARK_DEVIATION',
    severity: pctAbove > 30 ? 'HIGH' : 'MEDIUM',
    entityType: 'CANVASS_QUOTATION',
    entityId: params.entityId,
    reason: `Quoted unit price for "${params.itemName}" is ${pctAbove.toFixed(1)}% above locked Procurement Benchmark.`,
    recommendedAction: 'Request supplier price justification or re-canvass before PO issuance.',
    comparison: {
      quotedUnitPrice: params.quotedUnitPrice,
      benchmarkUnitPrice: params.benchmarkUnitPrice,
      variancePct: Number(pctAbove.toFixed(2)),
    },
  };
}

export function detectMaterialOverIssuance(params: {
  entityId: string;
  materialName: string;
  cumulativeIssuedQty: number;
  boqAuthorizedQty: number;
}): AnomalyFinding | null {
  if (params.boqAuthorizedQty <= 0 || params.cumulativeIssuedQty <= params.boqAuthorizedQty) return null;
  const excess = params.cumulativeIssuedQty - params.boqAuthorizedQty;
  return {
    alertType: 'MATERIAL_OVER_ISSUANCE',
    severity: 'HIGH',
    entityType: 'MATERIAL_ISSUANCE',
    entityId: params.entityId,
    reason: `Cumulative issuance (${params.cumulativeIssuedQty}) for "${params.materialName}" exceeds BOQ/MML authorized quantity (${params.boqAuthorizedQty}) by ${excess}.`,
    recommendedAction: 'Verify site wastage/rework and require Project Manager Variation or adjustment review.',
    comparison: {
      cumulativeIssuedQty: params.cumulativeIssuedQty,
      boqAuthorizedQty: params.boqAuthorizedQty,
      excessQty: excess,
    },
  };
}
