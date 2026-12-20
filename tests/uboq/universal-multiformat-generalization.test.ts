/**
 * Universal Multi-Format Generalization & Unseen BOQ Layout Regression Suite
 *
 * Verifies:
 * 1. Previously unseen, reordered BOQ column headings ("WBS Code", "Scope Particulars", "Meas.", "Contract Vol.",
 *    "Rate/Unit", "Extended Value") extract accurately with zero project-specific hardcoding.
 * 2. CSV BOQ documents with unfamiliar headers extract cleanly with exact totals.
 * 3. DOCX documents containing Word tables (`word/document.xml`) extract structured BOQ items accurately.
 * 4. Corrupted or unsupported files fail explicitly (never silent 0 items + false "PASS").
 * 5. Project Workspace Contract Value & BOQ renders the 4 dark-themed views with no legacy white
 *    "BOQ Data Not Extracted" box, and Awarded BOQ exposes exception-only column mapping recovery.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;
    const sum = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const WORKTREE_ROOT = process.cwd();

async function testUnseenReorderedColumnLayout(): Promise<void> {
  // Completely reversed & unfamiliar column order — zero hardcoding
  const aoa: Array<Array<string | number | { f: string; v: number }>> = [
    ['CUSTOM PRIVATE HOSPITAL RETROFIT — SCHEDULE OF PRICES'],
    ['Extended Value', 'Rate/Unit', 'Contract Vol.', 'Meas.', 'Scope Particulars', 'WBS Code'],
    ['', '', '', '', 'DIV 23 MECHANICAL DUCTWORK', 'DIV-23'],
    [{ f: 'C4*B4', v: 450000 }, 15000, 30, 'sets', 'Variable Air Volume Terminal Boxes', 'WBS-23.1'],
    [{ f: 'C5*B5', v: 312500 }, 1250, 250, 'sq.m.', 'Pre-Insulated Galvanized Sheet Ducting', 'WBS-23.2'],
    [{ f: 'SUM(A4:A5)', v: 762500 }, '', '', '', 'GRAND TOTAL', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Schedule_Of_Prices');
  const buf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

  const extracted = await extractUniversalDocumentPackage('Unseen_Reordered_Client_BOQ.xlsx', buf);
  assert.equal(extracted.blockingErrors.length, 0, 'Unseen reordered BOQ must not fail with blocking errors');

  const verif = extracted.awardedBoqVerification!;
  assert.ok(verif, 'Verification report must be produced');
  assert.equal(verif.counts.payItems, 2, 'Should extract both pay items from reordered columns');
  assert.equal(verif.recalculatedTotal, 762500, 'Recalculated total must equal 762,500');
  assert.equal(verif.calculationCheck, 'PASS');
  assert.equal(verif.formulaCheck, 'PASS');
  assert.equal(verif.counts.discrepancies, 0);
  assert.equal(
    extracted.candidates.filter((c) => c.requiresHumanReview).length,
    0,
    'Valid unseen layout must require zero manual item approvals'
  );
}

async function testCsvUnfamiliarHeadersExtraction(): Promise<void> {
  const csv = [
    'WBS Code,Item Particulars,U/M,Est. Vol.,Cost/Unit,Total Value',
    'EL-01,Main Distribution Panelboard 1600A,assy,2,420000,840000',
    'EL-02,XLPE Feeder Cable 250mm2,m,120,2500,300000',
    ',GRAND TOTAL,,,,1140000',
  ].join('\n');

  const extracted = await extractUniversalDocumentPackage('Electrical_Awarded_BOQ.csv', Buffer.from(csv, 'utf8'));
  assert.equal(extracted.blockingErrors.length, 0);
  const verif = extracted.awardedBoqVerification!;
  assert.ok(verif);
  assert.equal(verif.counts.payItems, 2);
  assert.equal(verif.recalculatedTotal, 1140000);
  assert.equal(verif.calculationCheck, 'PASS');
  assert.equal(verif.counts.discrepancies, 0);
}

async function testDocxWordTableExtraction(): Promise<void> {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>NOTICE OF AWARD - BILL OF QUANTITIES</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>WBS Code</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Scope Particulars</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Meas.</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Contract Vol.</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Rate/Unit</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Extended Value</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>A.1</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Mobilization and Temporary Facilities</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>lot</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>250000</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>250000</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>A.2</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Chilled Water Piping Insulation</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>m</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>80</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3200</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>256000</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

  const buf = buildMinimalZip([
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
        'utf8'
      ),
    },
    { name: 'word/document.xml', content: Buffer.from(xml, 'utf8') },
  ]);

  const extracted = await extractUniversalDocumentPackage('Private_Contract_BOQ.docx', buf);
  assert.equal(extracted.blockingErrors.length, 0, 'Valid DOCX table must extract without blocking errors');
  assert.ok(extracted.candidates.length >= 2, `Expected at least 2 DOCX BOQ rows, got ${extracted.candidates.length}`);
  const verif = extracted.awardedBoqVerification!;
  assert.ok(verif);
  assert.equal(verif.counts.payItems, 2);
  assert.equal(verif.recalculatedTotal, 506000);
}

async function testCorruptedWorkbookFailsExplicitly(): Promise<void> {
  const corruptBuf = Buffer.from('NOT-A-VALID-ZIP-OR-EXCEL-FILE-0000000000', 'utf8');
  await assert.rejects(
    () => extractUniversalDocumentPackage('Corrupted_BOQ.xlsx', corruptBuf),
    /UBOQ_SEC_MAGIC_EXTENSION_MISMATCH/i,
    'Corrupted non-ZIP .xlsx file must be rejected fail-closed by magic-byte security guard'
  );

  // Valid .xlsx ZIP containing only prose notes (no BOQ table) must NEVER falsely claim Calculation Check PASS
  const ws = XLSX.utils.aoa_to_sheet([['GENERAL PROJECT MEMO'], ['No pricing table in this workbook']]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Notes');
  const emptyBoqBuf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const extracted = await extractUniversalDocumentPackage('Empty_Notes_Only.xlsx', emptyBoqBuf);
  assert.ok(extracted.awardedBoqVerification, 'Verification report must exist for valid XLSX');
  assert.equal(extracted.awardedBoqVerification!.outcomeCategory, 'UNABLE_TO_VERIFY');
  assert.equal(extracted.awardedBoqVerification!.calculationCheck, 'NOT_EVALUATED');
  assert.notEqual(
    extracted.awardedBoqVerification!.calculationCheck,
    'PASS',
    'Unreadable BOQ workbook must NEVER falsely claim Calculation Check PASS'
  );
}

async function testWorkspaceAndExceptionRecoveryStaticGuards(): Promise<void> {
  const viewerSrc = fs.readFileSync(
    path.join(WORKTREE_ROOT, 'src/app/projects/[id]/AwardedBOQViewer.tsx'),
    'utf8'
  );
  assert.ok(
    !viewerSrc.includes('BOQ Data Not Extracted'),
    'Legacy white "BOQ Data Not Extracted" error box must be eliminated from AwardedBOQViewer.tsx'
  );
  assert.ok(
    !viewerSrc.includes("backgroundColor: '#f9fafb'"),
    'AwardedBOQViewer must not render legacy white fallback container'
  );

  const workspaceCompSrc = fs.readFileSync(
    path.join(WORKTREE_ROOT, 'src/app/projects/[id]/ContractValueBoqWorkspace.tsx'),
    'utf8'
  );
  for (const requiredView of [
    '1. Source Documents',
    '2. Draft Working BOQ',
    '3. Contract Reconciliation',
    '4. Approved Working BOQ',
    'Reprocess Original Document',
    'Open Visual Mapping Recovery',
  ]) {
    assert.ok(
      workspaceCompSrc.includes(requiredView),
      `ContractValueBoqWorkspace must include required view/action: ${requiredView}`
    );
  }

  const uboqPageSrc = fs.readFileSync(
    path.join(WORKTREE_ROOT, 'src/app/projects/[id]/uboq/page.tsx'),
    'utf8'
  );
  assert.ok(
    uboqPageSrc.includes('awarded-boq-exception-mapping-recovery'),
    'uboq/page.tsx must provide exception-only column mapping recovery for unfamiliar/failed Awarded BOQ layouts'
  );

  const projectPageSrc = fs.readFileSync(
    path.join(WORKTREE_ROOT, 'src/app/projects/[id]/page.tsx'),
    'utf8'
  );
  assert.ok(projectPageSrc.includes('escapeHtml('), 'page.tsx must HTML-escape interpolated AwardedBOQItem fields');
  assert.ok(projectPageSrc.includes('sanitizeSafeDownloadUrl('), 'page.tsx must validate originalFileUrl scheme');

  const reprocessSrc = fs.readFileSync(
    path.join(WORKTREE_ROOT, 'src/app/api/projects/[id]/documents/[docId]/reprocess/route.ts'),
    'utf8'
  );
  assert.ok(reprocessSrc.includes('SIMULATION_WRITE_BLOCKED'), 'reprocess route must block writes during role simulation');
  assert.ok(reprocessSrc.includes('UBOQ_SEC_FORMULA_INJECTION_BLOCKED'), 'reprocess route must fail closed on blockingErrors');
  assert.ok(reprocessSrc.includes('pg_advisory_xact_lock'), 'reprocess route must serialize concurrent candidate backfill');
}

async function main() {
  const tests: Array<[string, () => Promise<void>]> = [
    ['Unseen reordered column headings extract cleanly with zero hardcoding', testUnseenReorderedColumnLayout],
    ['CSV BOQ with unfamiliar headings extracts exact totals', testCsvUnfamiliarHeadersExtraction],
    ['DOCX Word table BOQ extracts structured pay items accurately', testDocxWordTableExtraction],
    ['Corrupted binary workbook fails explicitly (never silent PASS)', testCorruptedWorkbookFailsExplicitly],
    ['4-view dark Contract Value & BOQ workspace + exception-only mapping guards', testWorkspaceAndExceptionRecoveryStaticGuards],
  ];

  let passed = 0;
  for (const [name, fn] of tests) {
    await fn();
    passed++;
    console.log(`PASS [${passed}/${tests.length}]: ${name}`);
  }
  console.log(`\nALL ${passed}/${tests.length} UNIVERSAL MULTI-FORMAT GENERALIZATION TESTS PASSED.`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
