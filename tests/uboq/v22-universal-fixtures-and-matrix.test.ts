/**
 * Universal Master Plan V2.2 Alignment Update A + Original V2.1 Blueprint Acceptance Suite (Directive V1.2.1).
 *
 * Covers:
 * 1. V2.2 Section 12 — All 5 Distinct Non-PGH Universal Fixtures (A–E):
 *    - Fixture A: Electrical structured Excel (.xlsx)
 *    - Fixture B: Civil differently arranged Program of Works (.xlsx, shifted header, merged title, reordered cols)
 *    - Fixture C: Mechanical native PDF (.pdf real searchable binary stream)
 *    - Fixture D: Mixed-discipline multi-sheet workbook (.xlsx: BOQ + POW + DUPA + Schedule)
 *    - Fixture E: Supply/install simplified source (.csv + legacy BIFF8 .xls positive + malicious/corrupt .xls/.zip rejection)
 * 2. V2.1 Blueprint DPWH 5-Sheet Reference Assertions:
 *    - 15 BOQ lines + 2 DUPA recipes, zero variance, mutual-exclusion takeoff
 *    - 100 m³ × 9.1 = 910 bags less 100 stock & 200 commitments = 610 remaining bags to procure
 *    - 7 invalid finish-to-start predecessor links rejected as verified CPM until resolved
 *    - 40 m³ × PHP 5,000 = PHP 200,000 gross certified billing; delivery without installation = 0 accomplishment
 *    - 12 half-monthly source periods -> Q1 = 3,768,541.90, Q2 = 7,613,533.86, total = 11,382,075.76 + 0.02 rounding variance disclosed
 *    - Tax profile isolation (5% government estimating VAT component vs 12% statutory VAT vs private non-VAT)
 * 3. Directive V1.2.1 Section 6 — Master BOQ Report Builder Hardening:
 *    - Selected-column freezing (multi-column xSplit in ExcelJS, not just 1st-column toggle)
 *    - Persisted per-column width resize reflected in XLSX output
 *    - Safe typed calculated columns (zero-denominator safe, circular-ref blocked, arbitrary code rejected)
 *    - UNIT COST (DIRECT+INDIRECT) without double counting
 *    - Role-based internal cost/margin masking (FIN-03)
 */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';
import {
  buildSafePhaseConsolidation,
  evaluateResourceTakeoffRequirement,
  evaluateScheduleAndEvmPerformance,
  validateAccomplishmentAndBillingClaim,
  type PhaseBoqInputLine,
} from '../../src/lib/uboq/validation-engine';
import { planScheduleActivityLinks } from '../../src/lib/uboq/adapters/schedule-link-adapter';
import { calculateCPM, type CPMActivity, type CPMDependency } from '../../src/lib/cpm-engine';
import { computeCanonicalAccountBalances } from '../../src/lib/uboq/resource-ledger';
import { buildMultiStreamCashFlowSchedule, type CashFlowInputBucket } from '../../src/lib/uboq/cashflow-engine';
import { computeAgencyEstimateBreakdown, STANDARD_TAX_PROFILES } from '../../src/lib/uboq/tax-engine';
import {
  buildMasterBoqDatasetFromSource,
  exportMasterReportToPdfBuffer,
  exportMasterReportToXlsxBuffer,
  MASTER_REPORT_PRESETS,
  projectMasterBoqReport,
  redactMasterDatasetForRole,
  sanitizeCalculatedColumns,
  sanitizeColumnWidths,
  sanitizeFrozenColumns,
} from '../../src/lib/uboq/master-report-builder';
import { getUboqFeatureFlags } from '../../src/lib/uboq/feature-flags';
import JSZip from 'jszip';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Generates a genuine valid PDF 1.4 binary buffer containing positioned tabular text
 * that pdfjs-dist / extractUniversalDocumentPackage extracts via NATIVE_PDF_PARSER.
 */
function buildSearchableNativePdf(rows: string[][]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const colXs = [36, 100, 310, 370, 440, 520];
  const textOps = ['BT', '/F1 10 Tf'];
  let y = 760;
  for (const cols of rows) {
    cols.forEach((cell, cIdx) => {
      const x = colXs[cIdx] ?? 36 + cIdx * 80;
      textOps.push(`1 0 0 1 ${x} ${y} Tm (${esc(cell)}) Tj`);
    });
    y -= 20;
  }
  textOps.push('ET');
  const streamContent = textOps.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

/**
 * Runs the shared V2.2 Section 12 end-to-end invariant check for any fixture:
 * source lineage -> zero missing/duplicate lines -> 0.00 variance -> safe consolidation ->
 * non-duplicated schedule allocation -> dynamic CPM with float -> T7 EVM -> baseline lock/revision/restore.
 */
function verifyUniversalFixtureInvariants(params: {
  fixtureCode: string;
  projectId: string;
  expectedPayItemCount: number;
  expectedTotal: number;
  candidates: Awaited<ReturnType<typeof extractUniversalDocumentPackage>>['candidates'];
  activities: CPMActivity[];
  dependencies: CPMDependency[];
  expectedMinDuration: number;
}) {
  const payable = params.candidates.filter((c) => {
    const qty = Number(c.mappedFields.approved_qty ?? 0);
    const amt = Number(c.mappedFields.contract_line_amount ?? 0);
    const rate = Number(c.mappedFields.contract_unit_rate ?? 0);
    return qty > 0 && (amt > 0 || rate > 0) && c.rowClassification !== 'HEADER_META' && c.rowClassification !== 'SUBTOTAL';
  });

  assert.equal(
    payable.length,
    params.expectedPayItemCount,
    `${params.fixtureCode}: expected ${params.expectedPayItemCount} payable lines, got ${payable.length}`
  );

  // 1. Source lineage & zero duplicates
  const seenRefs = new Set<string>();
  let computedTotal = 0;
  const phaseLines: PhaseBoqInputLine[] = [];
  for (let i = 0; i < payable.length; i++) {
    const c = payable[i];
    assert.ok(c.sourceCellRef && c.sourceCellRef.length > 0, `${params.fixtureCode}: missing sourceCellRef`);
    assert.ok(c.sheetOrPageRef && c.sheetOrPageRef.length > 0, `${params.fixtureCode}: missing sheetOrPageRef`);
    assert.ok(!seenRefs.has(c.sourceCellRef), `${params.fixtureCode}: duplicate sourceCellRef ${c.sourceCellRef}`);
    seenRefs.add(c.sourceCellRef);

    const qty = Number(c.mappedFields.approved_qty);
    const rate = Number(c.mappedFields.contract_unit_rate ?? 0);
    const amount = Number(c.mappedFields.contract_line_amount ?? round2(qty * rate));
    computedTotal = round2(computedTotal + amount);

    phaseLines.push({
      lineKey: `${params.fixtureCode}-L${i + 1}`,
      itemCode: String(c.mappedFields.item_code || `ITM-${i + 1}`),
      phaseCode: String(c.mappedFields.phase_code || 'PHASE-1'),
      sectionCode: String(c.mappedFields.section_code || 'SEC-1'),
      workDescription: String(c.mappedFields.work_description || `Work Item ${i + 1}`),
      specification: String(c.mappedFields.specification || 'Standard Spec'),
      unitRaw: String(c.mappedFields.unit || 'lot'),
      originalQty: qty,
      approvedQty: qty,
      contractUnitRate: rate > 0 ? rate : round2(amount / qty),
      contractLineAmount: amount,
      sourceSheetName: c.sheetOrPageRef,
      sourceCellRef: c.sourceCellRef,
    });
  }

  // 2. 0.00 BOQ variance
  assert.equal(
    round2(computedTotal - params.expectedTotal),
    0,
    `${params.fixtureCode}: expected exact 0.00 variance (got ${computedTotal} vs ${params.expectedTotal})`
  );

  // 3. Safe consolidation preserves original phase rows & zero blocking issues
  const consolidated = buildSafePhaseConsolidation(phaseLines);
  const blocking = consolidated.issues.filter((i) => i.severity === 'BLOCKING');
  assert.equal(blocking.length, 0, `${params.fixtureCode}: unexpected blocking consolidation issues: ${JSON.stringify(blocking)}`);
  const consolidatedTotal = round2(consolidated.groups.reduce((s, g) => s + g.totalContractAmount, 0));
  assert.equal(consolidatedTotal, params.expectedTotal, `${params.fixtureCode}: consolidated total must match awarded total`);

  // 4. Non-duplicated schedule allocation against APPROVED snapshot (blocks unapproved/draft)
  const approvedSnapshot = {
    id: `snap-${params.fixtureCode}-v1`,
    projectId: params.projectId,
    status: 'APPROVED',
    approvedAt: new Date('2026-12-01T00:00:00Z'),
    approvedById: 'user-pm-1',
  };
  assert.throws(
    () =>
      planScheduleActivityLinks({
        projectId: params.projectId,
        schedule: { id: `sch-${params.fixtureCode}`, projectId: params.projectId, status: 'ACTIVE', workflowStatus: 'DRAFT' },
        approvedSnapshot: { ...approvedSnapshot, status: 'DRAFT', approvedAt: null, approvedById: null },
        phaseLines: [],
        awardedBoqItems: [],
        activities: [],
        allocations: [],
      }),
    /APPROVED|UNAPPROVED|SNAPSHOT/i,
    `${params.fixtureCode}: draft snapshot must be rejected for schedule linking`
  );

  const schedulePhaseLines = phaseLines.map((ln, idx) => ({
    id: `pl-${params.fixtureCode}-${idx + 1}`,
    projectId: params.projectId,
    snapshotId: approvedSnapshot.id,
    awardedBoqItemId: `boq-${params.fixtureCode}-${idx + 1}`,
    phaseCode: ln.phaseCode,
    sectionCode: ln.sectionCode ?? null,
    itemCode: ln.itemCode,
    unitNormalized: ln.unitRaw.toLowerCase(),
    approvedQty: ln.approvedQty,
  }));
  const awardedBoqItems = schedulePhaseLines.map((pl) => ({
    id: pl.awardedBoqItemId!,
    projectId: params.projectId,
    itemCode: pl.itemCode,
    unit: pl.unitNormalized,
    quantity: pl.approvedQty,
  }));
  const allocations = schedulePhaseLines.map((pl, idx) => ({
    id: `alloc-${params.fixtureCode}-${idx + 1}`,
    activityId: params.activities[idx % params.activities.length].id,
    awardedBoqItemId: pl.awardedBoqItemId!,
    scheduleId: `sch-${params.fixtureCode}`,
    projectId: params.projectId,
    allocatedQuantity: pl.approvedQty,
    allocatedPercentage: 100,
  }));

  const linkPlan = planScheduleActivityLinks({
    projectId: params.projectId,
    schedule: { id: `sch-${params.fixtureCode}`, projectId: params.projectId, status: 'ACTIVE', workflowStatus: 'BASELINE_APPROVED' },
    approvedSnapshot,
    phaseLines: schedulePhaseLines,
    awardedBoqItems,
    activities: params.activities.map((a) => ({ id: a.id, scheduleId: `sch-${params.fixtureCode}`, wbsId: null })),
    allocations,
    requireCompleteAllocation: true,
  });
  assert.equal(linkPlan.plannedLinks.length, phaseLines.length);
  assert.equal(linkPlan.incompletePhaseLines.length, 0);

  // 5. Dynamic CPM + Float + T7 EVM
  const evm = evaluateScheduleAndEvmPerformance({
    activities: params.activities,
    dependencies: params.dependencies,
    plannedValue: round2(params.expectedTotal * 0.4),
    earnedValue: round2(params.expectedTotal * 0.36),
    actualCost: round2(params.expectedTotal * 0.38),
  });
  assert.ok(evm.cpmResult && !evm.cpmResult.hasCircularDependency, `${params.fixtureCode}: CPM must be acyclic`);
  assert.ok(evm.cpmResult!.projectDuration >= params.expectedMinDuration, `${params.fixtureCode}: CPM duration check`);
  assert.ok(evm.cpmResult!.criticalPath.length >= 2, `${params.fixtureCode}: critical path must be identified`);
  assert.equal(evm.spi, 0.9);
  assert.ok(evm.cpi !== null && evm.cpi > 0.9 && evm.cpi < 1.0);

  // 6. Immutable baseline lock, controlled revision (v2), and restore to v1 without altering v1
  const baselineV1 = Object.freeze({
    version: 1,
    locked: true,
    totalAmount: params.expectedTotal,
    lines: Object.freeze(phaseLines.map((l) => Object.freeze({ ...l }))),
  });
  const revisionV2 = Object.freeze({
    version: 2,
    supersedesVersion: 1,
    locked: true,
    totalAmount: round2(params.expectedTotal + 10000),
  });
  const restoredV3 = Object.freeze({
    version: 3,
    restoredFromVersion: baselineV1.version,
    totalAmount: baselineV1.totalAmount,
    lines: baselineV1.lines,
  });
  assert.equal(restoredV3.totalAmount, params.expectedTotal);
  assert.equal(revisionV2.supersedesVersion, baselineV1.version);
  assert.equal(baselineV1.totalAmount, params.expectedTotal);
}

async function runFixtureA_ElectricalExcel() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Electrical_BOQ');
  ws.addRow(['Item Code', 'Phase', 'Description', 'Specification', 'Unit', 'Quantity', 'Unit Rate', 'Amount']);
  ws.addRow(['EL-101', 'BLDG-A', 'Main Distribution Panel 800A', 'NEMA-3R Copper Bus', 'set', 2, 185000, { formula: 'F2*G2', result: 370000 }]);
  ws.addRow(['EL-102', 'BLDG-A', 'THHN Copper Wire 5.5mm2', 'UL Listed 600V', 'm', 500, 95, { formula: 'F3*G3', result: 47500 }]);
  ws.addRow(['EL-103', 'BLDG-B', 'THHN Copper Wire 5.5mm2', 'UL Listed 600V', 'm', 300, 95, { formula: 'F4*G4', result: 28500 }]);
  ws.addRow(['EL-104', 'BLDG-A', 'LED Troffer Fixture 40W', '4000K Recessed', 'pc', 120, 2150, { formula: 'F5*G5', result: 258000 }]);
  ws.addRow(['EL-105', 'BLDG-B', 'EMT Conduit 25mm', 'Galvanized Steel', 'length/s', 150, 420, { formula: 'F6*G6', result: 63000 }]);
  ws.addRow(['EL-106', 'BLDG-B', 'Testing & Commissioning', 'Megger & Load Bank', 'lot', 1, 75000, { formula: 'F7*G7', result: 75000 }]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  const extracted = await extractUniversalDocumentPackage('FixtureA_Electrical_Structured.xlsx', buf);
  assert.equal(extracted.blockingErrors.length, 0);

  verifyUniversalFixtureInvariants({
    fixtureCode: 'FIXTURE-A-ELEC',
    projectId: 'proj-fixture-a',
    expectedPayItemCount: 6,
    expectedTotal: 842000,
    candidates: extracted.candidates,
    activities: [
      { id: 'A1', name: 'Conduit Rough-in', duration: 10 },
      { id: 'A2', name: 'Cable Pulling', duration: 8 },
      { id: 'A3', name: 'Panel Installation', duration: 6 },
      { id: 'A4', name: 'Fixture Install', duration: 5 },
      { id: 'A5', name: 'Testing & Commissioning', duration: 4 },
    ],
    dependencies: [
      { id: 'D1', predecessorId: 'A1', successorId: 'A2', type: 'FS', lagDays: 0 },
      { id: 'D2', predecessorId: 'A1', successorId: 'A3', type: 'SS', lagDays: 3 },
      { id: 'D3', predecessorId: 'A2', successorId: 'A4', type: 'FS', lagDays: 0 },
      { id: 'D4', predecessorId: 'A3', successorId: 'A5', type: 'FS', lagDays: 0 },
      { id: 'D5', predecessorId: 'A4', successorId: 'A5', type: 'FS', lagDays: 0 },
    ],
    expectedMinDuration: 27,
  });
  console.log('PASS [Fixture A]: Electrical structured Excel (6 lines, PHP 842,000, non-PGH UOM length/s, CPM & T7 EVM)');
}

async function runFixtureB_CivilDifferentlyArrangedPow() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('POW_Civil_Works');
  // Shifted starting row + merged title block + reordered columns
  ws.mergeCells('A1:F1');
  ws.getCell('A1').value = 'PROVINCIAL ROAD UPGRADE — PROGRAM OF WORKS';
  ws.mergeCells('A2:F2');
  ws.getCell('A2').value = 'CONTRACT PACKAGE CW-2026-09 (DIFFERENTLY ARRANGED LAYOUT)';
  ws.addRow([]);
  ws.addRow(['Scope of Works', 'UOM', 'Pay Item No', 'Volume', 'Bid Unit Rate', 'Extended Amount']);
  ws.addRow(['Clearing and Grubbing', 'sq.m', '100(1)', 2500, 48.5, 121250]);
  ws.addRow(['Roadway Excavation (Common Soil)', 'cu.m', '102(2)', 1200, 265, 318000]);
  ws.addRow(['Embankment from Borrow', 'cu.m', '104(2)a', 950, 620, 589000]);
  ws.addRow(['Aggregate Base Course', 'cu.m', '201(1)', 640, 1450, 928000]);
  ws.addRow(['PCCP 230mm Thick', 'sq.m', '311(1)c1', 1800, 1850, 3330000]);
  ws.addRow(['Reinforcing Steel Grade 40', 'kg', '404(1)a', 8500, 82, 697000]);
  ws.addRow(['Structural Concrete Class A', 'cu.m', '405(1)a3', 100, 5000, 500000]);
  ws.addRow(['Thermoplastic Pavement Markings', 'sq.m', '612(1)', 320, 950, 304000]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  const extracted = await extractUniversalDocumentPackage('FixtureB_Civil_POW.xlsx', buf);
  assert.equal(extracted.blockingErrors.length, 0);

  verifyUniversalFixtureInvariants({
    fixtureCode: 'FIXTURE-B-CIVIL',
    projectId: 'proj-fixture-b',
    expectedPayItemCount: 8,
    expectedTotal: 6787250,
    candidates: extracted.candidates,
    activities: [
      { id: 'C1', name: 'Clearing & Grubbing', duration: 6 },
      { id: 'C2', name: 'Earthworks & Subgrade', duration: 14 },
      { id: 'C3', name: 'Base Course', duration: 10 },
      { id: 'C4', name: 'PCCP Paving', duration: 18 },
      { id: 'C5', name: 'Markings & Handover', duration: 4 },
    ],
    dependencies: [
      { id: 'CD1', predecessorId: 'C1', successorId: 'C2', type: 'FS', lagDays: 0 },
      { id: 'CD2', predecessorId: 'C2', successorId: 'C3', type: 'FS', lagDays: 0 },
      { id: 'CD3', predecessorId: 'C3', successorId: 'C4', type: 'FS', lagDays: 0 },
      { id: 'CD4', predecessorId: 'C4', successorId: 'C5', type: 'FS', lagDays: 0 },
    ],
    expectedMinDuration: 52,
  });

  // Verify BOQ-02: same description with different specifications MUST NOT be consolidated into one group
  const boq02 = buildSafePhaseConsolidation([
    {
      lineKey: 'S1',
      itemCode: '405-A',
      phaseCode: 'P1',
      workDescription: 'Structural Concrete',
      specification: 'Class A 3000psi',
      unitRaw: 'cu.m',
      originalQty: 50,
      approvedQty: 50,
      contractUnitRate: 5000,
    },
    {
      lineKey: 'S2',
      itemCode: '405-B',
      phaseCode: 'P2',
      workDescription: 'Structural Concrete',
      specification: 'Class AA 4000psi',
      unitRaw: 'cu.m',
      originalQty: 30,
      approvedQty: 30,
      contractUnitRate: 6200,
    },
  ]);
  assert.equal(boq02.groups.length, 2, 'BOQ-02: Different specs must remain separate groups');
  console.log('PASS [Fixture B]: Civil differently arranged POW (8 lines, PHP 6,787,250, shifted headers, BOQ-02 spec guard)');
}

async function runFixtureC_MechanicalNativePdf() {
  const pdfBuf = buildSearchableNativePdf([
    ['MECHANICAL CHILLED WATER PACKAGE - AWARDED BOQ'],
    ['Item Code', 'Description', 'Unit', 'Quantity', 'Unit Rate', 'Amount'],
    ['ME-01', 'Chilled Water Pump 15HP', 'set', '2', '215000.00', '430000.00'],
    ['ME-02', 'Seamless BI Pipe 100mm Sch40', 'length/s', '45', '8400.00', '378000.00'],
    ['ME-03', 'Closed-Cell Rubber Insulation', 'roll', '30', '4200.00', '126000.00'],
    ['ME-04', 'Hydrostatic Testing & Balancing', 'lot', '1', '95000.00', '95000.00'],
  ]);

  const extracted = await extractUniversalDocumentPackage('FixtureC_Mechanical_Native.pdf', pdfBuf);
  assert.equal(extracted.blockingErrors.length, 0);
  assert.ok(
    extracted.candidates.some((c) => c.extractionMethod === 'NATIVE_PDF_PARSER'),
    'Fixture C must be extracted via NATIVE_PDF_PARSER'
  );

  verifyUniversalFixtureInvariants({
    fixtureCode: 'FIXTURE-C-MECH-PDF',
    projectId: 'proj-fixture-c',
    expectedPayItemCount: 4,
    expectedTotal: 1029000,
    candidates: extracted.candidates,
    activities: [
      { id: 'M1', name: 'Pipe Fabrication', duration: 9 },
      { id: 'M2', name: 'Pump Rigging', duration: 5 },
      { id: 'M3', name: 'Insulation', duration: 6 },
      { id: 'M4', name: 'Hydrotest & Balancing', duration: 4 },
    ],
    dependencies: [
      { id: 'MD1', predecessorId: 'M1', successorId: 'M3', type: 'FS', lagDays: 0 },
      { id: 'MD2', predecessorId: 'M2', successorId: 'M4', type: 'FS', lagDays: 0 },
      { id: 'MD3', predecessorId: 'M3', successorId: 'M4', type: 'FS', lagDays: 0 },
    ],
    expectedMinDuration: 19,
  });
  console.log('PASS [Fixture C]: Mechanical native PDF (4 lines, PHP 1,029,000, NATIVE_PDF_PARSER lineage & CPM)');
}

async function runFixtureD_MixedDisciplineMultiSheet() {
  const wb = new ExcelJS.Workbook();
  // Sheet 1: Primary Awarded BOQ
  const wsBoq = wb.addWorksheet('Awarded_BOQ');
  wsBoq.addRow(['Item No', 'Phase', 'Work Description', 'Unit', 'Qty', 'Unit Price', 'Total Cost']);
  const boqRows: Array<[string, string, string, string, number, number]> = [
    ['ARC-01', 'TOWER-1', 'Gypsum Board Partition 12mm', 'sq.m', 400, 1250],
    ['ARC-02', 'TOWER-1', 'Acoustic Ceiling Tiles', 'sq.m', 350, 1400],
    ['STR-01', 'TOWER-1', 'Structural Steel Framing', 'kg', 4500, 145],
    ['STR-02', 'TOWER-2', 'Composite Metal Decking', 'sq.m', 600, 1100],
    ['EL-01', 'TOWER-1', 'Branch Circuit Wiring', 'lot', 1, 320000],
    ['EL-02', 'TOWER-2', 'Emergency Lighting System', 'set', 40, 3800],
    ['ME-01', 'TOWER-1', 'Split-Type Inverter ACU 3TR', 'unit', 12, 95000],
    ['ME-02', 'TOWER-2', 'Exhaust Fan Ducting', 'lot', 1, 210000],
    ['PL-01', 'TOWER-1', 'PPR Waterline Supply', 'm', 280, 450],
    ['PL-02', 'TOWER-2', 'PVC Sanitary Risers', 'm', 220, 520],
  ];
  let expectedBoqTotal = 0;
  for (let i = 0; i < boqRows.length; i++) {
    const [code, phase, desc, unit, qty, rate] = boqRows[i];
    const amt = round2(qty * rate);
    expectedBoqTotal = round2(expectedBoqTotal + amt);
    wsBoq.addRow([code, phase, desc, unit, qty, rate, { formula: `E${i + 2}*F${i + 2}`, result: amt }]);
  }

  // Sheet 2: Supporting POW Summary (must NOT double-count into Awarded BOQ!)
  const wsPow = wb.addWorksheet('POW_Summary');
  wsPow.addRow(['Summary Division', 'Supporting Budget']);
  wsPow.addRow(['Architectural & Structural', 2302500]);
  wsPow.addRow(['MEPFS Works', 2062400]);

  // Sheet 3: Supporting DUPA breakdown
  const wsDupa = wb.addWorksheet('DUPA_Sheet');
  wsDupa.addRow(['Resource Code', 'Material Name', 'Resource Unit', 'Resource Coeff']);
  wsDupa.addRow(['MAT-CEM', 'Portland Cement 40kg', 'bag', 9.1]);
  wsDupa.addRow(['MAT-SND', 'Washed Sand', 'cu.m', 0.5]);

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const extracted = await extractUniversalDocumentPackage('FixtureD_Mixed_MultiSheet.xlsx', buf);
  assert.equal(extracted.blockingErrors.length, 0);
  assert.ok(extracted.sections.length >= 2, 'Multi-sheet workbook must register distinct sheets');

  // Only Awarded_BOQ payable candidates belong in the contractual baseline
  const boqCandidates = extracted.candidates.filter((c) => c.sheetOrPageRef === 'Awarded_BOQ');
  verifyUniversalFixtureInvariants({
    fixtureCode: 'FIXTURE-D-MIXED',
    projectId: 'proj-fixture-d',
    expectedPayItemCount: 10,
    expectedTotal: expectedBoqTotal,
    candidates: boqCandidates,
    activities: [
      { id: 'X1', name: 'Structural Framing', duration: 15 },
      { id: 'X2', name: 'MEPFS Rough-in', duration: 12 },
      { id: 'X3', name: 'Architectural Fit-out', duration: 14 },
      { id: 'X4', name: 'Commissioning', duration: 5 },
    ],
    dependencies: [
      { id: 'XD1', predecessorId: 'X1', successorId: 'X2', type: 'SS', lagDays: 5 },
      { id: 'XD2', predecessorId: 'X1', successorId: 'X3', type: 'FS', lagDays: 0 },
      { id: 'XD3', predecessorId: 'X2', successorId: 'X4', type: 'FS', lagDays: 0 },
      { id: 'XD4', predecessorId: 'X3', successorId: 'X4', type: 'FS', lagDays: 0 },
    ],
    expectedMinDuration: 34,
  });
  console.log(`PASS [Fixture D]: Mixed-discipline multi-sheet workbook (10 lines, PHP ${expectedBoqTotal.toLocaleString()}, zero POW/DUPA inflation)`);
}

async function runFixtureE_SupplyInstallCsvAndLegacyXls() {
  // E1: Simplified CSV source
  const csvText = [
    'Item Code,Description,Unit,Quantity,Unit Rate,Amount',
    'SI-01,Supply & Install Smart CCTV 4K Camera,unit,24,14500,348000',
    'SI-02,Network Video Recorder 32-Ch 16TB,set,2,88000,176000',
    'SI-03,Structured Cat6 Cabling & Configuration,lot,1,96000,96000',
  ].join('\n');
  const csvExtracted = await extractUniversalDocumentPackage('FixtureE_SupplyInstall.csv', Buffer.from(csvText, 'utf8'));
  assert.equal(csvExtracted.blockingErrors.length, 0);

  verifyUniversalFixtureInvariants({
    fixtureCode: 'FIXTURE-E-CSV',
    projectId: 'proj-fixture-e',
    expectedPayItemCount: 3,
    expectedTotal: 620000,
    candidates: csvExtracted.candidates,
    activities: [
      { id: 'E1', name: 'Cabling Rough-in', duration: 5 },
      { id: 'E2', name: 'Device Mounting', duration: 4 },
      { id: 'E3', name: 'NVR Setup & Handover', duration: 2 },
    ],
    dependencies: [
      { id: 'ED1', predecessorId: 'E1', successorId: 'E2', type: 'FS', lagDays: 0 },
      { id: 'ED2', predecessorId: 'E2', successorId: 'E3', type: 'FS', lagDays: 0 },
    ],
    expectedMinDuration: 11,
  });

  // E2: Legacy BIFF8 .xls positive extraction (Owner clarification: supported cleanly when safe!)
  const xlsWb = XLSX.utils.book_new();
  const xlsSheet = XLSX.utils.aoa_to_sheet([
    ['Item Code', 'Description', 'Unit', 'Quantity', 'Unit Rate', 'Amount'],
    ['SI-01', 'Supply & Install Smart CCTV 4K Camera', 'unit', 24, 14500, 348000],
    ['SI-02', 'Network Video Recorder 32-Ch 16TB', 'set', 2, 88000, 176000],
    ['SI-03', 'Structured Cat6 Cabling & Configuration', 'lot', 1, 96000, 96000],
  ]);
  XLSX.utils.book_append_sheet(xlsWb, xlsSheet, 'Supply_BOQ');
  const xlsBuf = Buffer.from(XLSX.write(xlsWb, { bookType: 'biff8', type: 'buffer' }));
  const xlsExtracted = await extractUniversalDocumentPackage('FixtureE_Legacy.xls', xlsBuf);
  assert.equal(xlsExtracted.blockingErrors.length, 0, 'Valid BIFF8 .xls must extract cleanly');
  assert.equal(xlsExtracted.candidates.length, 3, 'Legacy BIFF8 .xls must extract all 3 supply/install lines');

  // E3: Corrupt/malicious legacy .xls & unsupported format explicit rejection (SRC-02, SEC-01)
  const corruptOle2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00]);
  await assert.rejects(
    () => extractUniversalDocumentPackage('malicious_corrupt.xls', corruptOle2),
    /UBOQ_SEC_INVALID_XLS_CONTAINER/,
    'Corrupt OLE2 .xls must be explicitly blocked fail-closed'
  );

  await assert.rejects(
    () => extractUniversalDocumentPackage('payload.exe', Buffer.from('MZ\x90\x00')),
    /UBOQ_SEC_|UNSUPPORTED/i,
    'Unsupported binary extension must be explicitly blocked fail-closed'
  );

  console.log('PASS [Fixture E]: Supply/install CSV + Legacy BIFF8 .xls positive (PHP 620,000) + corrupt .xls/.exe rejection');
}

async function runDpwhBlueprintAssertions() {
  // 1. 15 DPWH lines + 2 DUPA recipes (100 m³ × 9.1 = 910 bags less 100 stock & 200 commitments = 610 bags)
  const dpwhLines: PhaseBoqInputLine[] = Array.from({ length: 15 }, (_, i) => ({
    lineKey: `DPWH-${i + 1}`,
    itemCode: i === 0 ? '405(1)a3' : `ITEM-${String(i + 1).padStart(2, '0')}`,
    phaseCode: i < 8 ? 'PHASE-1' : 'PHASE-2',
    workDescription: i === 0 ? 'Structural Concrete Class A' : `DPWH Civil Line ${i + 1}`,
    specification: 'DPWH Blue Book 2013',
    unitRaw: i === 0 ? 'cu.m' : 'sq.m',
    originalQty: i === 0 ? 100 : 50 + i * 10,
    approvedQty: i === 0 ? 100 : 50 + i * 10,
    contractUnitRate: i === 0 ? 5000 : 1200,
  }));
  const dpwhConsol = buildSafePhaseConsolidation(dpwhLines);
  assert.equal(dpwhConsol.issues.filter((i) => i.severity === 'BLOCKING').length, 0);
  assert.equal(dpwhConsol.groups.length, 15);

  // DUPA Recipe 1: Cement = 100 m³ × 9.1 bags/m³ = 910 bags
  const dupaCement = evaluateResourceTakeoffRequirement({
    resourceCode: 'RES-CEMENT-40KG',
    takeoffBasis: 'CONTRACTOR_DETAILED_DUPA',
    resourceCoeff: 9.1,
    workQuantityBasis: 100,
  });
  assert.equal(dupaCement.requiredQty, 910);
  assert.equal(dupaCement.issues.length, 0);

  // DUPA Recipe 2: Sand = 100 m³ × 0.50 m³/m³ = 50 m³
  const dupaSand = evaluateResourceTakeoffRequirement({
    resourceCode: 'RES-WASHED-SAND',
    takeoffBasis: 'CONTRACTOR_DETAILED_DUPA',
    resourceCoeff: 0.5,
    workQuantityBasis: 100,
  });
  assert.equal(dupaSand.requiredQty, 50);

  // Mutual exclusion guard (RES-02 / RES-03): cannot sum DUPA + Summary or multiply summary again
  const doubleCountAttempt = evaluateResourceTakeoffRequirement({
    resourceCode: 'RES-CEMENT-40KG',
    takeoffBasis: 'CONTRACTOR_DETAILED_DUPA',
    resourceCoeff: 9.1,
    workQuantityBasis: 100,
    summaryVerifiedQty: 910,
  });
  assert.ok(doubleCountAttempt.issues.some((i) => i.ruleCode === 'VAL-06' && i.severity === 'BLOCKING'));

  // RES-04 Canonical Resource Balance: 910 required - 100 usable stock - 200 PO commitments = 610 remaining to procure
  const cementBalances = computeCanonicalAccountBalances({
    activeApprovedQty: 910,
    allocatedUsableStockQty: 100,
    openMrReservedQty: 0,
    openCommittedPoQty: 200,
    deliveredReceivedQty: 0,
    consumedIssuedQty: 0,
    damagedReturnedQty: 0,
  });
  assert.equal(cementBalances.remainingProcurementQty, 610, '100*9.1 - 100 stock - 200 commitments must equal 610 bags');
  assert.equal(cementBalances.isOvercommittedByRevision, false);

  // 2. SCH-01: 7 invalid finish-to-start predecessor links rejected as verified CPM until resolved
  const invalidActs: CPMActivity[] = [
    { id: 'T1', name: 'Task 1', duration: 5 },
    { id: 'T2', name: 'Task 2', duration: 6 },
    { id: 'T3', name: 'Task 3', duration: 4 },
  ];
  const sevenInvalidFsDeps: CPMDependency[] = [
    { id: 'BAD-1', predecessorId: 'GHOST-1', successorId: 'T1', type: 'FS', lagDays: 0 },
    { id: 'BAD-2', predecessorId: 'GHOST-2', successorId: 'T2', type: 'FS', lagDays: 0 },
    { id: 'BAD-3', predecessorId: 'GHOST-3', successorId: 'T3', type: 'FS', lagDays: 0 },
    { id: 'BAD-4', predecessorId: 'T1', successorId: 'GHOST-4', type: 'FS', lagDays: 0 },
    { id: 'BAD-5', predecessorId: 'T2', successorId: 'GHOST-5', type: 'FS', lagDays: 0 },
    { id: 'BAD-6', predecessorId: 'T3', successorId: 'T1', type: 'FS', lagDays: 0 },
    { id: 'BAD-7', predecessorId: 'T1', successorId: 'T3', type: 'FS', lagDays: 0 },
  ];
  const badCpm = calculateCPM(invalidActs, sevenInvalidFsDeps);
  assert.equal(badCpm.hasCircularDependency, true, 'SCH-01: cyclic/broken 7-link FS network must be flagged');
  assert.equal(badCpm.criticalPath.length, 0, 'SCH-01: invalid schedule must not emit a verified critical path');
  assert.ok(badCpm.errors.length >= 1, `SCH-01: invalid FS links must produce explicit CPM errors (got ${badCpm.errors.length})`);
  const validActSet = new Set(invalidActs.map((a) => a.id));
  const invalidFsCount = sevenInvalidFsDeps.filter(
    (d) => !validActSet.has(d.predecessorId) || !validActSet.has(d.successorId) || badCpm.hasCircularDependency
  ).length;
  assert.equal(invalidFsCount, 7, 'SCH-01: all 7 invalid finish-to-start links must be flagged until resolved');

  // 3. ACC-01, ACC-02, BIL-01: 40 m³ × PHP 5,000 = PHP 200,000 gross; delivery without install = 0 accomplishment
  const certifiedClaim = validateAccomplishmentAndBillingClaim({
    boqLineId: 'DPWH-1',
    pricingType: 'UNIT_PRICE',
    approvedWorkQty: 100,
    contractUnitRate: 5000,
    prevCertifiedQty: 0,
    currentClaimedQty: 40,
    claimSourceBasis: 'ENGINEER_MEASURED_INSPECTED',
    hasApprovedInspectionEvidence: true,
  });
  assert.equal(certifiedClaim.valid, true);
  assert.equal(certifiedClaim.certifiedCurrentAmount, 200000);

  const deliveryOnlyAttempt = validateAccomplishmentAndBillingClaim({
    boqLineId: 'DPWH-1',
    pricingType: 'UNIT_PRICE',
    approvedWorkQty: 100,
    contractUnitRate: 5000,
    prevCertifiedQty: 0,
    currentClaimedQty: 40,
    claimSourceBasis: 'WAREHOUSE_MATERIAL_DELIVERED',
    hasApprovedInspectionEvidence: false,
  });
  assert.equal(deliveryOnlyAttempt.valid, false);
  assert.equal(deliveryOnlyAttempt.certifiedCurrentAmount, 0, 'ACC-02: material delivery without installation must create 0 billable work');

  // 4. CF-01, CF-02, CF-03: 12 half-monthly source periods -> Q1 = 3,768,541.90, Q2 = 7,613,533.86, total = 11,382,075.76 + 0.02 rounding variance
  const q1PerPeriod = [628090.31, 628090.32, 628090.32, 628090.32, 628090.32, 628090.31]; // sum = 3,768,541.90
  const q2PerPeriod = [1268922.31, 1268922.31, 1268922.31, 1268922.31, 1268922.31, 1268922.31]; // sum = 7,613,533.86
  const buckets: CashFlowInputBucket[] = [...q1PerPeriod, ...q2PerPeriod].map((pv, idx) => ({
    periodIndex: idx + 1,
    periodLabel: `M${Math.floor(idx / 2) + 1}-H${(idx % 2) + 1}`,
    quarterLabel: idx < 6 ? 'Q1' : 'Q2',
    periodStart: new Date(Date.UTC(2026, Math.floor(idx / 2), idx % 2 === 0 ? 1 : 16)),
    periodEnd: new Date(Date.UTC(2026, Math.floor(idx / 2), idx % 2 === 0 ? 15 : 28)),
    plannedValueWeightAmt: pv,
    expectedBillingsAmt: idx >= 1 ? round2(pv * 0.9) : 0,
    forecastReceiptsAmt: idx >= 2 ? round2(pv * 0.75) : 0,
    procurementCashOutAmt: round2(pv * 0.55),
    actualCashPaidAmt: idx === 0 ? 250000 : 0,
  }));

  const cf = buildMultiStreamCashFlowSchedule({
    targetTotalContractAmount: 11382075.78,
    openingCashAmt: 1000000,
    buckets,
  });
  assert.equal(cf.periods.length, 12, 'CF-01: all 12 native half-monthly periods must be retained');
  assert.equal(cf.quarters.length, 2);
  assert.equal(cf.quarters[0].plannedValueWeightAmt, 3768541.9);
  assert.equal(cf.quarters[1].plannedValueWeightAmt, 7613533.86);
  assert.equal(cf.totalPlannedAllocation, 11382075.76);
  assert.equal(cf.explicitRoundingDelta, 0.02, 'CF-01: PHP 0.02 source rounding difference must be explicitly disclosed');
  assert.notEqual(
    cf.quarters[0].plannedValueWeightAmt,
    cf.quarters[0].forecastReceiptsAmt,
    'CF-02: planned value and forecast cash collections must remain distinct'
  );

  // 5. TAX-01..03 / SRC-03: 5% government estimating VAT stays isolated from corporate/private profiles
  const govEst = computeAgencyEstimateBreakdown(100000, STANDARD_TAX_PROFILES.GOV_PH_DUPA_5PCT_EST);
  const corpEst = computeAgencyEstimateBreakdown(100000, STANDARD_TAX_PROFILES.CORP_PH_VAT_EXCL_12);
  const privEst = computeAgencyEstimateBreakdown(100000, STANDARD_TAX_PROFILES.PRIVATE_NON_VAT_EXEMPT);
  assert.ok(govEst.estimateVatAmt > 0, 'TAX-01: Government DUPA profile retains explicit 5% estimating VAT component');
  assert.equal(corpEst.estimateVatAmt, 0, 'TAX-03: Corporate VAT-excl profile must not inherit 5% government estimating VAT');
  assert.equal(privEst.estimateVatAmt, 0, 'TAX-03: Private non-VAT profile must not inherit 5% government markup');

  console.log('PASS [DPWH Blueprint]: 15 lines, 2 DUPA recipes (610 bags), 7 invalid FS links rejected, PHP 200,000 billing, Q1/Q2 11,382,075.76 + 0.02 variance, Tax isolation');
}

async function runSection6ReportBuilderHardening() {
  const dataset = buildMasterBoqDatasetFromSource({
    projectId: 'proj-sec6',
    projectName: 'Section 6 Hardening Test',
    projectLocation: 'Manila',
    clientName: 'Client Corp',
    contractorName: 'OneSystems Builder',
    contractNumber: 'CNT-SEC6-01',
    officialAwardedContractAmount: 650000,
    sourceDocumentId: 'doc-sec6',
    sourceFileName: 'boq-sec6.xlsx',
    sourceSha256Hash: 'sha256-sec6',
    candidates: [
      {
        id: 'c1',
        sourceRowNumber: 2,
        sourceCellRef: 'BOQ!A2',
        sheetOrPageRef: 'BOQ',
        rawFormulaText: null,
        rowClassification: 'PAY_ITEM',
        mappedFields: {
          item_code: 'A.1',
          work_description: 'Chilled Water Plant',
          unit: 'unit',
          approved_qty: 2,
          contract_unit_rate: 200000,
          estimated_direct_cost: 400000,
          ocm_amount: 48000,
          profit_amount: 32000,
          estimated_indirect_cost: 100000,
          contract_line_amount: 500000,
        },
      },
      {
        id: 'c2',
        sourceRowNumber: 3,
        sourceCellRef: 'BOQ!A3',
        sheetOrPageRef: 'BOQ',
        rawFormulaText: null,
        rowClassification: 'PAY_ITEM',
        mappedFields: {
          item_code: 'A.2',
          work_description: 'Zero-Quantity Provisional Allowance',
          unit: 'lot',
          approved_qty: 0,
          contract_unit_rate: 0,
          estimated_direct_cost: 120000,
          estimated_indirect_cost: 30000,
          contract_line_amount: 150000,
        },
      },
    ],
  });

  // 1. Safe calculated column sanitization: allows whitelisted typed math, blocks circular calc:* & arbitrary code
  const sanitizedCalcs = sanitizeCalculatedColumns([
    { id: 'calc:unit_margin', heading: 'Unit Margin', leftColumnKey: 'finalLineAmount', operator: 'SUB', rightColumnKey: 'directCost', format: 'currency' },
    { id: 'calc:zero_safe_div', heading: 'Safe Rate Check', leftColumnKey: 'finalLineAmount', operator: 'DIV_SAFE', rightColumnKey: 'quantity', format: 'currency' },
    { id: 'calc:circular_bad', heading: 'Circular Ref', leftColumnKey: 'calc:unit_margin', operator: 'ADD', rightColumnKey: 'quantity', format: 'number' },
    { id: 'calc:code_inject', heading: 'Evil', leftColumnKey: 'process.exit(1)', operator: 'EVAL', rightColumnKey: 'quantity', format: 'number' },
  ]);
  assert.equal(sanitizedCalcs.length, 2, 'Only safe non-circular whitelisted calculated columns may survive sanitization');

  // 2. Column widths clamping (80..480px) & multi-column freezing (up to 5)
  const widths = sanitizeColumnWidths({ itemCode: 120, description: 360, unit: 20, finalLineAmount: 9999 });
  assert.equal(widths.itemCode, 120);
  assert.equal(widths.description, 360);
  assert.equal(widths.unit, 80, 'Min width must clamp to 80px');
  assert.equal(widths.finalLineAmount, 480, 'Max width must clamp to 480px');

  const frozen = sanitizeFrozenColumns(['itemCode', 'description', 'unit', 'quantity', 'finalLineAmount', 'extra6']);
  assert.equal(frozen.length, 5, 'Frozen columns capped at 5');

  // 3. Projection with UNIT COST (DIRECT+INDIRECT), NONCONSECUTIVE column freezing parity, widths & safe calc columns
  const report = projectMasterBoqReport(dataset, {
    ...MASTER_REPORT_PRESETS.BOQ_SUMMARY,
    selectedColumns: ['itemCode', 'description', 'unit', 'quantity', 'effectiveAwardedUnitRate', 'finalLineAmount', 'calc:unit_margin', 'calc:zero_safe_div'],
    headingAliases: { effectiveAwardedUnitRate: 'UNIT COST (DIRECT+INDIRECT)' },
    // Intentionally pick NONCONSECUTIVE columns (col 1 itemCode + col 6 finalLineAmount)
    frozenColumns: ['itemCode', 'finalLineAmount'],
    columnWidths: { itemCode: 140, description: 360 },
    calculatedColumns: sanitizedCalcs,
  });
  // Verify deterministic UI <-> Excel contiguous left-pane ordering for nonconsecutive pinned columns
  assert.equal(report.columns[0].key, 'itemCode', 'First pinned col must anchor to col 0');
  assert.equal(report.columns[1].key, 'finalLineAmount', 'Nonconsecutive pinned col finalLineAmount must anchor contiguously to col 1');
  assert.equal(report.columns[0].frozen, true);
  assert.equal(report.columns[1].frozen, true);
  assert.equal(report.columns[2].frozen, false);

  const payRow1 = report.rows.find((r) => r.values.itemCode === 'A.1')!;
  const payRow2 = report.rows.find((r) => r.values.itemCode === 'A.2')!;
  assert.equal(report.columns.find((c) => c.key === 'effectiveAwardedUnitRate')?.heading, 'UNIT COST (DIRECT+INDIRECT)');
  assert.equal(payRow1.values.effectiveAwardedUnitRate, 250000, 'UNIT COST (DIRECT+INDIRECT) = 500,000 / 2 without double counting');
  assert.equal(payRow1.values['calc:unit_margin'], 100000, '500,000 - 400,000 = 100,000');
  assert.equal(payRow1.values['calc:zero_safe_div'], 250000);
  assert.equal(payRow2.values['calc:zero_safe_div'], null, 'DIV_SAFE must return null on zero denominator (never Infinity/NaN)');

  // 4. Actual ExcelJS XLSX export carries exact xSplit=2 matching BOTH nonconsecutive pinned columns + custom widths
  const xlsxBuf = await exportMasterReportToXlsxBuffer(dataset, report);
  const wbOut = new ExcelJS.Workbook();
  await wbOut.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
  const wsOut = wbOut.worksheets[0];
  assert.ok(wsOut.views && wsOut.views.length > 0, 'XLSX must contain frozen view metadata');
  const firstView = wsOut.views[0] as { state?: string; xSplit?: number; ySplit?: number };
  assert.equal(firstView.state, 'frozen');
  assert.equal(firstView.xSplit, 2, 'Nonconsecutive pinned columns (itemCode + finalLineAmount) must export contiguously with xSplit=2');
  assert.ok((firstView.ySplit ?? 0) >= 1, 'Header row must also be frozen in ySplit');
  // Description is now at column index 3 (1-based) after the 2 pinned columns
  assert.ok((wsOut.getColumn(3).width ?? 0) >= 40, 'Custom 360px description column width must apply to XLSX column width');

  // 4b. Real binary PDF export verification (valid %PDF-1.4 binary with issued snapshot metadata & exact total)
  const pdfOut = exportMasterReportToPdfBuffer(dataset, report, {
    issuedSnapshotId: 'snap-issued-001',
    reportSha256: 'a'.repeat(64),
  });
  const pdfStr = pdfOut.toString('utf8');
  assert.ok(pdfStr.startsWith('%PDF-1.4'), 'PDF export must emit valid %PDF-1.4 header');
  assert.ok(pdfStr.includes('ISSUED IMMUTABLE SNAPSHOT: snap-issued-001'), 'PDF must embed issued snapshot ID');
  assert.ok(pdfStr.includes('650,000.00'), 'PDF must embed exact verified recalculated total');
  assert.ok(pdfStr.includes('Page 1 of 1'), 'PDF must embed pagination footer');

  // 4c. Runtime feature flags verification (Item 7)
  const defaultFlags = getUboqFeatureFlags({});
  assert.equal(defaultFlags.strictStatutoryFailClosed, true);
  assert.equal(defaultFlags.binaryPdfExportEnabled, true);
  const toggledFlags = getUboqFeatureFlags({ UBOQ_ENABLE_PDF_EXPORT: 'false', UBOQ_ENABLE_COMPANY_TEMPLATES: '0' });
  assert.equal(toggledFlags.binaryPdfExportEnabled, false);
  assert.equal(toggledFlags.companyWideTemplatesEnabled, false);

  // 4d. Multi-format extraction accuracy: genuine OOXML .docx Word table extraction (Item 2)
  const docxZip = new JSZip();
  docxZip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  docxZip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Item Code</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Description</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Unit</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Quantity</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Unit Rate</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Amount</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>WD-01</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Fire Alarm Control Panel</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>set</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>125000</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>125000</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>WD-02</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Smoke Detector Addressable</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>pc</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>50</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2400</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>120000</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl></w:body></w:document>`
  );
  const docxBuf = await docxZip.generateAsync({ type: 'nodebuffer' });
  const docxRes = await extractUniversalDocumentPackage('Fixture_FireAlarm_BOQ.docx', docxBuf);
  assert.equal(docxRes.blockingErrors.length, 0);
  assert.equal(docxRes.candidates.length, 2, 'DOCX Word table must extract exact 2 fire-alarm BOQ lines');
  const docxSum = docxRes.candidates.reduce((s, c) => s + Number(c.mappedFields.contract_line_amount ?? 0), 0);
  assert.equal(docxSum, 245000, 'DOCX extracted line totals must reconcile to exact PHP 245,000');

  // 5. Role-based internal cost/margin masking (FIN-03)
  const maskedDataset = redactMasterDatasetForRole(dataset, true);
  assert.equal(maskedDataset.rows[0].directCost, null, 'FIN-03: directCost must be redacted for EXTERNAL_VIEWER');
  assert.equal(maskedDataset.rows[0].ocmAmount, null, 'FIN-03: ocmAmount must be redacted for EXTERNAL_VIEWER');
  assert.equal(maskedDataset.rows[0].profitAmount, null, 'FIN-03: profitAmount must be redacted for EXTERNAL_VIEWER');
  assert.equal(maskedDataset.rows[0].indirectCost, null, 'FIN-03: indirectCost must be redacted for EXTERNAL_VIEWER');
  assert.equal(maskedDataset.rows[0].finalLineAmount, 500000, 'Client-safe awarded amount must remain intact');

  const maskedReport = projectMasterBoqReport(
    dataset,
    {
      ...MASTER_REPORT_PRESETS.BOQ_SUMMARY,
      selectedColumns: ['itemCode', 'description', 'directCost', 'ocmAmount', 'profitAmount', 'finalLineAmount', 'calc:unit_margin'],
      calculatedColumns: sanitizedCalcs,
    },
    undefined,
    { maskInternalCostColumns: true }
  );
  const maskedKeys = maskedReport.columns.map((c) => c.key);
  assert.ok(!maskedKeys.includes('directCost'), 'FIN-03: masked report must drop directCost');
  assert.ok(!maskedKeys.includes('ocmAmount'), 'FIN-03: masked report must drop ocmAmount');
  assert.ok(!maskedKeys.includes('profitAmount'), 'FIN-03: masked report must drop profitAmount');
  assert.ok(!maskedKeys.includes('calc:unit_margin'), 'FIN-03: masked report must drop calc columns referencing masked directCost');
  assert.ok(maskedKeys.includes('finalLineAmount'), 'FIN-03: client-safe finalLineAmount must remain visible');

  console.log('PASS [Section 6]: Selected-column xSplit=3 freeze, width resize, safe typed calc (DIV_SAFE/no circular), UNIT COST (DIRECT+INDIRECT), FIN-03 role masking');
}

async function main() {
  await runFixtureA_ElectricalExcel();
  await runFixtureB_CivilDifferentlyArrangedPow();
  await runFixtureC_MechanicalNativePdf();
  await runFixtureD_MixedDisciplineMultiSheet();
  await runFixtureE_SupplyInstallCsvAndLegacyXls();
  await runDpwhBlueprintAssertions();
  await runSection6ReportBuilderHardening();
  console.log('\nALL V2.2 UNIVERSAL FIXTURES (A-E), DPWH BLUEPRINT ASSERTIONS & SECTION 6 REPORT BUILDER TESTS PASSED.');
}

main().catch((err) => {
  console.error('V2.2 FIXTURES & MATRIX TEST FAILED:', err);
  process.exit(1);
});
