import fs from 'node:fs';
import path from 'node:path';
import {
  buildBirEisExportPayload,
  computePhConstructionBilling,
  generateBankPayrollCsv,
  validateRetentionRelease,
} from '@/lib/sec63/ph-compliance';
import {
  detectBenchmarkPriceSpike,
  detectDuplicateSupplierInvoices,
  detectMaterialOverIssuance,
  detectSplitPurchaseOrders,
} from '@/lib/sec63/ai-anomaly';
import {
  canRollbackImportBatch,
  IMPORT_TEMPLATES,
  sanitizeSpreadsheetCell,
} from '@/lib/sec63/import-center';

describe('Section 63 V2.1 Wave 3 — PH Tax/Billing/Payroll CSV, AI Anomaly Alerts & Import Rollback (CI Suite)', () => {
  describe('Philippine Taxation, Construction Billing & EIS Readiness', () => {
    test('computes VAT-inclusive billing with 2% EWT (Form 2307), 10% retention, and capped mobilization recoupment', () => {
      const res = computePhConstructionBilling({
        grossCertifiedAmount: 1_120_000,
        taxMode: 'VAT_INCLUSIVE',
        vatRatePct: 12,
        ewtRatePct: 2,
        retentionRatePct: 10,
        mobilizationRecoupmentRatePct: 15,
        outstandingMobilizationAdvance: 100_000, // caps 15% of 1.12M (168k) to 100k
      });

      expect(res.vatableBase).toBe(1_000_000);
      expect(res.outputVatAmount).toBe(120_000);
      expect(res.grossInvoiceTotal).toBe(1_120_000);
      expect(res.ewtForm2307Amount).toBe(20_000);
      expect(res.retentionAmount).toBe(112_000);
      expect(res.mobilizationRecoupmentAmount).toBe(100_000);
      expect(res.netCollectibleAmount).toBe(888_000);

      const eis = buildBirEisExportPayload({
        sellerTin: '123-456-789-000',
        buyerTin: '987-654-321-000',
        salesInvoiceNumber: 'JCC-SI-2026-00001',
        issueDateIso: '2026-12-25',
        billing: res,
      });
      expect(eis.certificationStatus).toBe('TECHNICAL_EXPORT_READY_NOT_BIR_ACCREDITED');
      expect(eis.vatableSales).toBe(1_000_000);
    });

    test('computes VAT-exclusive and Non-VAT billing accurately without double-counting', () => {
      const vatExcl = computePhConstructionBilling({
        grossCertifiedAmount: 500_000,
        taxMode: 'VAT_EXCLUSIVE',
        vatRatePct: 12,
        ewtRatePct: 2,
        govVatWithholdingPct: 5,
        retentionRatePct: 10,
        mobilizationRecoupmentRatePct: 0,
        outstandingMobilizationAdvance: 0,
      });
      expect(vatExcl.vatableBase).toBe(500_000);
      expect(vatExcl.outputVatAmount).toBe(60_000);
      expect(vatExcl.grossInvoiceTotal).toBe(560_000);
      expect(vatExcl.ewtForm2307Amount).toBe(10_000);
      expect(vatExcl.govVatWithholdingAmount).toBe(25_000);
      expect(vatExcl.retentionAmount).toBe(56_000);
      expect(vatExcl.netCollectibleAmount).toBe(469_000);

      const nonVat = computePhConstructionBilling({
        grossCertifiedAmount: 200_000,
        taxMode: 'NON_VAT',
        vatRatePct: 12,
        ewtRatePct: 2,
        retentionRatePct: 5,
        mobilizationRecoupmentRatePct: 0,
        outstandingMobilizationAdvance: 0,
      });
      expect(nonVat.outputVatAmount).toBe(0);
      expect(nonVat.ewtForm2307Amount).toBe(4_000);
      expect(nonVat.retentionAmount).toBe(10_000);
      expect(nonVat.netCollectibleAmount).toBe(186_000);
    });

    test('blocks retention release exceeding accumulated retention balance', () => {
      expect(validateRetentionRelease({ requestedReleaseAmount: 50_000, accumulatedRetentionBalance: 50_000 }).ok).toBe(true);
      expect(validateRetentionRelease({ requestedReleaseAmount: 50_001, accumulatedRetentionBalance: 50_000 }).ok).toBe(false);
    });

    test('generates formula-injection-safe bank payroll CSVs for BDO, BPI, Metrobank, and UnionBank', () => {
      for (const bank of ['BDO', 'BPI', 'METROBANK', 'UNIONBANK'] as const) {
        const out = generateBankPayrollCsv(bank, 'PR-2026-12A', [
          { employeeId: 'e1', employeeName: '=HYPERLINK("evil")', bankAccountNumber: '001234567890', netPayPhp: 18500.5 },
        ]);
        expect(out.csvContent).toContain("'=HYPERLINK");
        expect(out.csvContent).toContain('18500.50');
      }
    });
  });

  describe('Advisory AI Anomaly & Fraud-Risk Detectors', () => {
    test('flags split POs, duplicate supplier invoices, benchmark price spikes, and material over-issuance', () => {
      const split = detectSplitPurchaseOrders({
        approvalThreshold: 100_000,
        purchaseOrders: [
          { id: 'po1', supplierId: 's1', projectId: 'p1', totalAmount: 60_000, createdAt: new Date('2026-12-25T01:00:00Z') },
          { id: 'po2', supplierId: 's1', projectId: 'p1', totalAmount: 55_000, createdAt: new Date('2026-12-25T05:00:00Z') },
        ],
      });
      expect(split.length).toBe(1);
      expect(split[0].alertType).toBe('SPLIT_PO');

      const dups = detectDuplicateSupplierInvoices([
        { id: 'ap1', supplierId: 's1', invoiceNumber: 'SI-0099', amount: 45_000 },
        { id: 'ap2', supplierId: 's1', invoiceNumber: 'si-0099', amount: 45_000 },
      ]);
      expect(dups.length).toBe(1);
      expect(dups[0].severity).toBe('CRITICAL');

      const spike = detectBenchmarkPriceSpike({
        entityId: 'q1',
        itemName: 'Portland Cement',
        quotedUnitPrice: 300,
        benchmarkUnitPrice: 220,
      });
      expect(spike?.alertType).toBe('BENCHMARK_DEVIATION');

      const over = detectMaterialOverIssuance({
        entityId: 'mis1',
        materialName: '16mm Deformed Bar',
        cumulativeIssuedQty: 1200,
        boqAuthorizedQty: 1000,
      });
      expect(over?.alertType).toBe('MATERIAL_OVER_ISSUANCE');
    });
  });

  describe('Centralized Import Center & Atomic Pre-Posting Rollback', () => {
    test('supports all 11 templates, sanitizes formula cells, and blocks rollback after downstream posting', () => {
      expect(IMPORT_TEMPLATES.length).toBe(11);
      expect(sanitizeSpreadsheetCell('=CMD|calc')).toBe("'=CMD|calc");

      const ok = canRollbackImportBatch({
        status: 'IMPORTED',
        downstreamPosted: false,
        tenantId: 't1',
        companyId: 'c1',
        actorTenantId: 't1',
        actorCompanyId: 'c1',
      });
      expect(ok.eligible).toBe(true);

      const blocked = canRollbackImportBatch({
        status: 'IMPORTED',
        downstreamPosted: true,
        tenantId: 't1',
        companyId: 'c1',
        actorTenantId: 't1',
        actorCompanyId: 'c1',
      });
      expect(blocked.eligible).toBe(false);
    });

    test('Migration #67 enables FORCE RLS on ExternalPortalToken, ImportBatch, and AiAnomalyAlert', () => {
      const sql = fs.readFileSync(
        path.join(
          __dirname,
          '../../prisma/migrations/20261225080000_sec63_wave3_ph_compliance_portals_imports/migration.sql'
        ),
        'utf8'
      );
      expect(sql).toContain('ALTER TABLE public."ExternalPortalToken" FORCE ROW LEVEL SECURITY;');
      expect(sql).toContain('ALTER TABLE public."ImportBatch" FORCE ROW LEVEL SECURITY;');
      expect(sql).toContain('ALTER TABLE public."AiAnomalyAlert" FORCE ROW LEVEL SECURITY;');
    });
  });
});
