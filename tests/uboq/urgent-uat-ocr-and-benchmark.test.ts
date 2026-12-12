import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';
import {
  extractContractDocumentFromPages,
  reconcileProjectContractDocuments,
} from '../../src/lib/uboq/contract-document-extractor';
import {
  parseProcurementBenchmarkBuffer,
  reconcileBenchmarkAgainstAwardedBoq,
} from '../../src/lib/uboq/procurement-benchmark-parser';
import {
  checkOcrWorkerRuntimeDependencies,
  verifyOcrWorkerRuntimeSelfTest,
} from '../../src/lib/uboq/intake/ocr-engine';
import { buildProjectContractExtractionSummary } from '../../src/lib/uboq/document-processing-overlay';

async function renderTextLinesToRaster(lines: string[], format: 'jpeg' | 'png'): Promise<Buffer> {
  const width = 1400;
  const height = 180 + lines.length * 46;
  const escaped = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tspans = lines
    .map(
      (ln, idx) =>
        `<text x="60" y="${90 + idx * 44}" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="${idx < 2 ? '700' : '400'}" fill="#000000">${escaped(ln)}</text>`
    )
    .join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#ffffff"/>
    ${tspans}
  </svg>`;
  const img = sharp(Buffer.from(svg));
  return format === 'jpeg' ? img.jpeg({ quality: 95 }).toBuffer() : img.png().toBuffer();
}

/**
 * Builds a minimal valid 1-page image-only (scanned) PDF embedding a raw JPEG stream
 * with zero native PDF text operators so extractUniversalDocumentPackage MUST execute
 * scanned-PDF image extraction -> offline Tesseract OCR -> contract extraction.
 */
function wrapJpegInImageOnlyPdf(jpegBuf: Buffer, width: number, height: number): Buffer {
  const objects: Array<string | Buffer> = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    Buffer.concat([
      Buffer.from(
        `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBuf.length} >>\nstream\n`,
        'binary'
      ),
      jpegBuf,
      Buffer.from('\nendstream\nendobj\n', 'binary'),
    ]),
    `5 0 obj\n<< /Length ${Buffer.byteLength(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`, 'ascii')} >>\nstream\nq ${width} 0 0 ${height} 0 0 cm /Im0 Do Q\nendstream\nendobj\n`,
  ];

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'ascii')];
  let offset = chunks[0].length;
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(offset);
    const b = Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'ascii');
    chunks.push(b);
    offset += b.length;
  }
  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(chunks);
}

async function run() {
  // 1. Verify next.config.ts escaped-glob OCR tracing for dynamic /api/projects/[id]/documents & reprocess routes
  const nextCfg = fs.readFileSync(path.resolve(__dirname, '../../next.config.ts'), 'utf8');
  assert.ok(nextCfg.includes("'/api/projects/\\\\[id\\\\]/documents'"), 'next.config.ts must escape [id] in outputFileTracingIncludes');
  assert.ok(
    nextCfg.includes("'/api/projects/\\\\[id\\\\]/documents/\\\\[docId\\\\]/reprocess'"),
    'next.config.ts must trace OCR assets for reprocess route'
  );
  assert.ok(nextCfg.includes('@tesseract.js-data/eng'), 'next.config.ts must include @tesseract.js-data/eng');
  assert.ok(nextCfg.includes('regenerator-runtime'), 'next.config.ts must trace regenerator-runtime for Tesseract Node worker');
  assert.ok(nextCfg.includes('bmp-js'), 'next.config.ts must trace bmp-js for Tesseract Node worker');
  assert.ok(nextCfg.includes('zlibjs'), 'next.config.ts must trace zlibjs for Tesseract Node worker');
  assert.ok(nextCfg.includes("'/api/health'"), 'next.config.ts must trace OCR worker assets for /api/health self-test');
  console.log('PASS [1]: next.config.ts escaped dynamic route & complete transitive OCR worker asset tracing verified');

  // 2. Real Scanned Image-Only NOA PDF -> OCR -> ABC vs Awarded Contract Separation -> BOQ Reconciliation (0.00 variance)
  const noaLines = [
    'NOTICE OF AWARD',
    'NOA No. 26-04-9901',
    'April 27, 2026',
    'Project Reference: BAC-2026-02-9901',
    'Project Name: SYNTHETIC CHILLED WATER PLANT UPGRADE',
    'Approved Budget for the Contract (ABC): PHP 12,500,000.00',
    'The contract is hereby awarded to ACME MECHANICAL CORP in the total contract amount of PHP 12,150,450.50.',
  ];
  const noaJpeg = await renderTextLinesToRaster(noaLines, 'jpeg');
  const noaMeta = await sharp(noaJpeg).metadata();
  const scannedNoaPdf = wrapJpegInImageOnlyPdf(noaJpeg, noaMeta.width || 1400, noaMeta.height || 600);

  const noaExtracted = await extractUniversalDocumentPackage('SYNTH_NOA_SCAN.pdf', scannedNoaPdf, {
    declaredMimeType: 'application/pdf',
  });
  assert.ok(noaExtracted.contractExtraction, 'Scanned PDF MUST populate contractExtraction via extractedTextPages');
  assert.equal(noaExtracted.contractExtraction.detectedKind, 'NOTICE_OF_AWARD');
  assert.equal(noaExtracted.contractExtraction.extractionMethod, 'OCR_RASTER');
  assert.equal(noaExtracted.contractExtraction.fields.projectReference?.value, 'BAC-2026-02-9901');
  assert.equal(noaExtracted.contractExtraction.fields.noticeOfAwardRef?.value, '26-04-9901');
  assert.equal(noaExtracted.contractExtraction.fields.awardDate?.value, '2026-04-27');
  assert.equal(noaExtracted.contractExtraction.fields.approvedBudgetAmount?.value, 12500000);
  assert.equal(noaExtracted.contractExtraction.fields.awardedAmount?.value, 12150450.5);
  assert.notEqual(
    noaExtracted.contractExtraction.fields.awardedAmount?.value,
    noaExtracted.contractExtraction.fields.approvedBudgetAmount?.value,
    'Awarded amount must be strictly separated from Approved Budget (ABC)'
  );
  console.log('PASS [2]: Scanned image-only NOA PDF OCR extraction & ABC vs Awarded separation verified');

  // 3. Real JPEG Notice to Proceed -> OCR -> Commencement & Duration -> Cross-Doc BOQ Reconciliation
  const ntpLines = [
    'NOTICE TO PROCEED',
    'NTP No. NTP-2026-9901',
    'Project Reference: BAC-2026-02-9901',
    'Commencement Date: May 4, 2026',
    'Contract Duration: 180 calendar days from receipt of this Notice to Proceed.',
  ];
  const ntpJpeg = await renderTextLinesToRaster(ntpLines, 'jpeg');
  const ntpExtracted = await extractUniversalDocumentPackage('SYNTH_NTP_SCAN.jpg', ntpJpeg, {
    declaredMimeType: 'image/jpeg',
  });
  assert.ok(ntpExtracted.contractExtraction, 'JPEG NTP MUST populate contractExtraction');
  assert.equal(ntpExtracted.contractExtraction.detectedKind, 'NOTICE_TO_PROCEED');
  assert.equal(ntpExtracted.contractExtraction.fields.commencementDate?.value, '2026-05-04');
  assert.equal(ntpExtracted.contractExtraction.fields.contractDurationDays?.value, 180);

  const recon = reconcileProjectContractDocuments(
    [noaExtracted.contractExtraction, ntpExtracted.contractExtraction],
    { boqRecalculatedTotal: 12150450.5 }
  );
  assert.equal(recon.boqReconciliation.variance, 0);
  assert.equal(recon.boqReconciliation.matches, true);
  console.log('PASS [3]: JPEG NTP OCR extraction & cross-document BOQ reconciliation (variance=0.00) verified');

  // 4. Generic Procurement Benchmark Parser (Multi-sheet, shifted headers, empty-file rejection, BOQ reconciliation)
  const wb = new ExcelJS.Workbook();
  const cover = wb.addWorksheet('Instructions');
  cover.addRow(['INTERNAL ESTIMATING GUIDE — DO NOT IMPORT']);
  const bmSheet = wb.addWorksheet('Forecast Benchmark');
  bmSheet.addRow(['CLIENT: Generic Industrial Owner']);
  bmSheet.addRow([]);
  bmSheet.addRow(['Trade', 'Pay Item Code', 'Particulars', 'UOM', 'Benchmark Qty', 'Benchmark Unit Rate', 'Extended Amount']);
  bmSheet.addRow(['', 'DIV 1', 'MECHANICAL WORKS', '', '', '', '']);
  bmSheet.addRow(['HVAC', 'M-101', 'Chilled Water Pump 50HP', 'set', 2, 420000, { formula: 'E5*F5', result: 840000 }]);
  bmSheet.addRow(['HVAC', 'M-102', 'Insulated Chilled Water Pipe 150mm', 'm', 150, 2200, { formula: 'E6*F6', result: 330000 }]);
  bmSheet.addRow(['', '', 'GRAND TOTAL', '', '', '', 1170000]);
  const bmBuf = Buffer.from(await wb.xlsx.writeBuffer());

  const parsedBm = await parseProcurementBenchmarkBuffer('Generic_Benchmark.xlsx', bmBuf);
  assert.equal(parsedBm.selectedSheet, 'Forecast Benchmark');
  assert.equal(parsedBm.items.length, 2);
  assert.equal(parsedBm.totalBenchmarkAmount, 1170000);
  assert.equal(parsedBm.items[0].category, 'HVAC');
  assert.equal(parsedBm.items[0].itemCode, 'M-101');

  const bmRecon = reconcileBenchmarkAgainstAwardedBoq(parsedBm.items, [
    { itemCode: 'M-101', description: 'Chilled Water Pump 50HP', totalCost: 950000 },
    { itemCode: 'M-102', description: 'Insulated Chilled Water Pipe 150mm', totalCost: 400000 },
  ]);
  assert.equal(bmRecon.matchedCount, 2);
  assert.equal(bmRecon.unmatchedCount, 0);
  assert.equal(bmRecon.variance, 180000);

  // Empty/unparseable workbook must throw BEFORE any DB replacement
  const emptyWb = new ExcelJS.Workbook();
  emptyWb.addWorksheet('Blank').addRow(['No header columns here']);
  const emptyBuf = Buffer.from(await emptyWb.xlsx.writeBuffer());
  await assert.rejects(
    () => parseProcurementBenchmarkBuffer('Empty_Benchmark.xlsx', emptyBuf),
    /BENCHMARK_EMPTY_OR_UNPARSEABLE_FILE/
  );

  // Prose ABC vs Awarded separation direct check (generic procurement letter)
  const proseDoc = extractContractDocumentFromPages('Generic_NOA.pdf', [
    {
      pageNumber: 1,
      extractionMethod: 'OCR_RASTER',
      text: [
        'Republic of the Philippines',
        'NOTICE OF AWARD',
        'No. 26-04-0242',
        'April 27, 2026',
        'Project Ref: BAC-2026-02-0084',
        'With an Approved Budget for the Contract (ABC) of Php 43,253,879.72, we are pleased to notify you that your bid is hereby accepted and awarded in the total contract price of Forty-Three Million One Hundred Six Thousand Six Hundred Seventy-Four Pesos and 89/100 (Php 43,106,674.89).',
      ].join('\n'),
    },
  ]);
  assert.equal(proseDoc.fields.projectReference?.value, 'BAC-2026-02-0084');
  assert.equal(proseDoc.fields.noticeOfAwardRef?.value, '26-04-0242');
  assert.equal(proseDoc.fields.awardDate?.value, '2026-04-27');
  assert.equal(proseDoc.fields.approvedBudgetAmount?.value, 43253879.72);
  assert.equal(proseDoc.fields.awardedAmount?.value, 43106674.89);
  console.log('PASS [4]: Generic multi-sheet benchmark parser, empty-file guard & prose NOA ABC-vs-Award separation verified');

  // 5. Complete OCR worker transitive dependency check + actual controlled PNG worker self-test
  const depCheck = checkOcrWorkerRuntimeDependencies();
  assert.equal(depCheck.ok, true, `All required OCR worker transitive packages must be present (missing: ${depCheck.missingPackages.join(', ')})`);
  const selfTest = await verifyOcrWorkerRuntimeSelfTest();
  assert.equal(selfTest.status, 'verified', `OCR worker self-test must pass (got: ${JSON.stringify(selfTest)})`);
  assert.equal(selfTest.matchedExpected, true);
  console.log(`PASS [5]: OCR worker transitive dependency audit (${depCheck.checkedCount}/${depCheck.checkedCount}) & live worker self-test ("${selfTest.recognizedText}") verified`);

  // 6. Side-by-side multi-block Procurement Benchmark (Awarded vs Budget) with Material/Labor split + P&L footer
  const dualWb = new ExcelJS.Workbook();
  const dualSheet = dualWb.addWorksheet('PROJECT COST ESTIMATE');
  dualSheet.addRow(['PROJECT: Synthetic HVAC Dual-Block Benchmark']);
  dualSheet.addRow([]);
  dualSheet.addRow([]);
  const superRow = dualSheet.addRow([]);
  superRow.getCell(5).value = 'Awarded';
  superRow.getCell(13).value = 'Budget';
  dualSheet.addRow([
    'Item No.',
    'Description',
    '',
    '',
    'Unit',
    'Qty',
    'Material Cost',
    'Total Materials Cost',
    'Labor Cost',
    'Total Labor Cost',
    'AMOUNT',
    '',
    'Unit',
    'Qty',
    'ROUNDED QTY',
    'Material Cost',
    'Total Materials Cost',
    'Labor Cost',
    'Total Labor Cost',
    'AMOUNT',
  ]);
  dualSheet.addRow(['A.', 'GENERAL REQUIREMENTS']);
  // Labor-only item (Material Cost = 0, Labor Cost > 0) — previously wrongly read as 0 from Total Materials Cost!
  dualSheet.addRow([
    'A.1',
    'Mobilization and Demobilization',
    '',
    '',
    'lot',
    1,
    0,
    0,
    180000,
    180000,
    180000,
    '',
    'lot',
    1,
    1,
    0,
    0,
    103229,
    103229,
    103229,
  ]);
  // Mixed material + labor item
  dualSheet.addRow([
    'B.1',
    'FCU Chilled Water Unit 5TR',
    '',
    '',
    'units',
    4,
    95000,
    380000,
    15000,
    60000,
    440000,
    '',
    'units',
    4,
    4,
    62500,
    250000,
    8000,
    32000,
    282000,
  ]);
  dualSheet.addRow(['', 'TOTAL PROJECT COST', '', '', '', '', '', 380000, '', 240000, 620000, '', '', '', '', '', 250000, '', 135229, 385229]);
  // Post-total P&L footer rows that MUST NOT be imported as benchmark line items
  dualSheet.addRow(['', 'CONTRACT AMOUNT', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 620000]);
  dualSheet.addRow(['', 'Taxes 7%', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 43400]);
  dualSheet.addRow(['', 'Direct Cost', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 385229]);
  dualSheet.addRow(['', 'Net Profit', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 191371]);
  const dualBuf = Buffer.from(await dualWb.xlsx.writeBuffer());

  const parsedDual = await parseProcurementBenchmarkBuffer('Dual_Block_Benchmark.xlsx', dualBuf);
  assert.equal(parsedDual.selectedBlockLabel, 'Budget', 'Must select Budget/Benchmark block over Awarded block');
  assert.equal(parsedDual.items.length, 2, 'Must stop before post-total P&L footer rows');
  const mobItem = parsedDual.items.find((i) => /mobilization/i.test(i.description));
  assert.ok(mobItem, 'Mobilization labor-only row must be preserved');
  assert.equal(mobItem.unitCost, 103229, 'Labor-only item unitCost must come from Budget AMOUNT, not 0 Material Cost');
  assert.equal(mobItem.totalCost, 103229, 'Labor-only item totalCost must come from Budget AMOUNT, not 0 Material Cost');
  const fcuItem = parsedDual.items.find((i) => /FCU/i.test(i.description));
  assert.ok(fcuItem);
  assert.equal(fcuItem.totalCost, 282000, 'Mixed item totalCost must equal Budget combined AMOUNT (250k + 32k = 282k)');
  assert.equal(fcuItem.unitCost, 70500, 'Mixed item unitCost must equal combined unit cost (282k / 4 = 70.5k)');
  assert.equal(parsedDual.totalBenchmarkAmount, 385229, 'Total must equal exact Budget block grand total (385,229.00)');
  console.log('PASS [6]: Multi-block side-by-side Budget vs Awarded column selection, labor-only pricing & P&L footer stop verified');

  // 7. Reprocessed AuditLog overlay consistency across Documents, BOQ Verification & Project Workspace
  const summary = buildProjectContractExtractionSummary(
    [
      { id: 'doc-noa', fileName: 'SYNTH_NOA_SCAN.pdf', documentRole: 'CONTRACT', metadataJson: { processingStatus: 'PROCESSING_FAILED' } },
      { id: 'doc-ntp', fileName: 'SYNTH_NTP_SCAN.jpg', documentRole: 'CONTRACT', metadataJson: { processingStatus: 'PROCESSING_FAILED' } },
    ],
    {
      'doc-noa': { projectId: 'proj-1', processingStatus: 'VERIFICATION_REQUIRED', contractExtraction: noaExtracted.contractExtraction },
      'doc-ntp': { projectId: 'proj-1', processingStatus: 'VERIFICATION_REQUIRED', contractExtraction: ntpExtracted.contractExtraction },
    },
    12150450.5
  );
  assert.ok(summary.reconciliation, 'Reprocessed AuditLog overlays must produce cross-document reconciliation across views');
  assert.equal(summary.reconciliation.consensus.awardedAmount, 12150450.5);
  assert.equal(summary.reconciliation.consensus.approvedBudgetAmount, 12500000);
  assert.equal(summary.reconciliation.boqReconciliation.variance, 0);
  console.log('PASS [7]: Reprocessed AuditLog overlay reconciliation consistency verified');

  console.log('\nALL URGENT OWNER UAT OCR & PROCUREMENT BENCHMARK UNIT TESTS PASSED (7/7).');
}

run().catch((err) => {
  console.error('URGENT_UAT_TEST_FAILED:', err);
  process.exit(1);
});
