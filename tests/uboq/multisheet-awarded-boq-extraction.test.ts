import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';
import { reconcileImportedAwardedBoqCandidates } from '../../src/lib/uboq/awarded-boq-reconciler';
import { classifyProjectDocumentFile } from '../../src/lib/uboq/document-classifier';

// Minimal valid ZIP builder (no external zip library required; passes security-guard central directory checks)
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const rawBuf = Buffer.from(e.content, 'utf8');
    const compBuf = deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function xmlStrCell(ref: string, val: string): string {
  const esc = val.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<c r="${ref}" t="inlineStr"><is><t>${esc}</t></is></c>`;
}
function xmlNumCell(ref: string, val: number, formula?: string): string {
  const f = formula ? `<f>${formula.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</f>` : '';
  return `<c r="${ref}">${f}<v>${val}</v></c>`;
}

function buildSyntheticMultiSheetAwardedXlsx(): Buffer {
  // Expected synthetic numbers:
  // General Requirements:
  //   1.2 Scaffolding: 1 lot @ 1,000,000 = 1,000,000
  //   1.1 (float 1.1000000000000001) Health & Safety: 1 lot @ 500,000 = 500,000
  //   1.2 (duplicate code!) Temp Facilities: 1 lot @ 500,000 = 500,000
  //   Sub-Total Gen Requirements = 2,000,000
  // Direct Works:
  //   2.1 Dismantling: 1 lot @ 1,000,000 = 1,000,000
  //   2.5 (parent group header with qty=1, unit=lot, blank rate/amt)
  //     2.5.1 AHU-1 | Air Handling Unit | 45,000 CMH: 2 units @ 1,500,000 = 3,000,000
  //     2.5.2 AHU-2 | Air Handling Unit | 30,000 CMH: 2 units @ 1,000,000 = 2,000,000
  //     Sub-Total Fans = 5,000,000
  //   Sub-Total Direct Works = 6,000,000
  // Estimated Direct Cost = 8,000,000
  // Mobilization/Demobilization (1% of Direct Works) = 60,000
  // OCM & Profit (18% of EDC) = 1,440,000 (on BOQ split: OCM 10% = 800,000, Profit 8% = 640,000, Total Markup = 1,500,000)
  // VAT (12% of EDC + Markup = 9,500,000 * 0.12) = 1,140,000
  // Indirect Works Total = 2,640,000
  // Calculated Total Cost = 10,640,000
  // FINAL NEGOTIATED CONRACT (intentional typo) = 10,500,000 -> variance = 140,000

  const detailedSheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">${xmlStrCell('A1', 'Project Name :')}${xmlStrCell('C1', 'Synthetic Ventilation Depot Upgrade')}</row>
    <row r="2">${xmlStrCell('A2', 'Subject:')}${xmlStrCell('C2', 'PROGRAM OF WORKS & BOQ (AWARDED)')}</row>
    <row r="5">${xmlStrCell('A5', 'Items')}${xmlStrCell('C5', 'DESCRIPTION')}${xmlStrCell('G5', 'QTY')}${xmlStrCell('H5', 'UNIT')}${xmlStrCell('I5', 'UNIT COST')}${xmlStrCell('J5', 'AMOUNT')}</row>
    <row r="7">${xmlStrCell('A7', '1')}${xmlStrCell('B7', 'General Requirements')}</row>
    <row r="8">${xmlStrCell('B8', '1.2')}${xmlStrCell('C8', 'Scaffolding Works')}${xmlNumCell('G8', 1)}${xmlStrCell('H8', 'lot')}${xmlNumCell('I8', 1000000)}${xmlNumCell('J8', 1000000, 'G8*I8')}</row>
    <row r="9"><c r="B9"><v>1.1000000000000001</v></c>${xmlStrCell('C9', 'Health and Safety Program')}${xmlNumCell('G9', 1)}${xmlStrCell('H9', 'lot')}${xmlNumCell('I9', 500000)}${xmlNumCell('J9', 500000, 'G9*I9')}</row>
    <row r="10">${xmlStrCell('B10', '1.2')}${xmlStrCell('C10', 'Temporary Site Facilities')}${xmlNumCell('G10', 1)}${xmlStrCell('H10', 'lot')}${xmlNumCell('I10', 500000)}${xmlNumCell('J10', 500000, 'G10*I10')}</row>
    <row r="11">${xmlStrCell('C11', 'Sub-Total Gen Requirements')}${xmlNumCell('J11', 2000000, 'SUM(J8:J10)')}</row>
    <row r="12">${xmlStrCell('A12', '2')}${xmlStrCell('B12', 'Direct Works')}</row>
    <row r="13">${xmlStrCell('B13', '2.1')}${xmlStrCell('C13', 'Dismantling of Existing Ducts')}${xmlNumCell('G13', 1)}${xmlStrCell('H13', 'lot')}${xmlNumCell('I13', 1000000)}${xmlNumCell('J13', 1000000, 'G13*I13')}</row>
    <row r="14">${xmlStrCell('B14', '2.5')}${xmlStrCell('C14', 'Supply & Installation of Fans')}${xmlNumCell('G14', 1)}${xmlStrCell('H14', 'lot')}</row>
    <row r="15">${xmlStrCell('B15', '2.5.1')}${xmlStrCell('C15', 'AHU-1')}${xmlStrCell('D15', 'Air Handling Unit')}${xmlStrCell('E15', '45,000 CMH')}${xmlNumCell('G15', 2)}${xmlStrCell('H15', 'unit')}${xmlNumCell('I15', 1500000)}${xmlNumCell('J15', 3000000, 'G15*I15')}</row>
    <row r="16">${xmlStrCell('B16', '2.5.2')}${xmlStrCell('C16', 'AHU-2')}${xmlStrCell('D16', 'Air Handling Unit')}${xmlStrCell('E16', '30,000 CMH')}${xmlNumCell('G16', 2)}${xmlStrCell('H16', 'unit')}${xmlNumCell('I16', 1000000)}${xmlNumCell('J16', 2000000, 'G16*I16')}</row>
    <row r="17">${xmlStrCell('C17', 'Sub-Total: Supply & Installation of Fans')}${xmlNumCell('J17', 5000000, 'SUM(J15:J16)')}</row>
    <row r="18">${xmlStrCell('A18', 'Subtotal (direct works)')}${xmlNumCell('J18', 6000000, 'J13+J17')}</row>
    <row r="19">${xmlStrCell('B19', 'ESTMATED DIRECT COST')}${xmlNumCell('J19', 8000000, 'J11+J18')}</row>
    <row r="20">${xmlStrCell('B20', 'MOBILIZATION/DEMOBILIZATION (1% OF DIRECT COST)')}${xmlNumCell('J20', 60000, 'J18*0.01')}</row>
    <row r="21">${xmlStrCell('B21', 'OCM and PROFIT (18%)')}${xmlNumCell('J21', 1440000, 'J19*0.18')}</row>
    <row r="22">${xmlStrCell('B22', 'VAT (12%)')}${xmlNumCell('J22', 1140000, 'SUM(J19:J21)*0.12')}</row>
    <row r="23">${xmlStrCell('B23', ' TOTAL  COST')}${xmlNumCell('J23', 10640000, 'SUM(J19:J22)')}</row>
    <row r="24">${xmlStrCell('B24', 'FINAL NEGOTIATED CONRACT')}${xmlNumCell('J24', 10500000)}</row>
  </sheetData>
  <mergeCells count="2">
    <mergeCell ref="A5:B6"/>
    <mergeCell ref="C5:F6"/>
  </mergeCells>
</worksheet>`;

  const boqSheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="2">${xmlStrCell('B2', 'Project Name :')}${xmlStrCell('D2', 'Synthetic Ventilation Depot Upgrade')}</row>
    <row r="3">${xmlStrCell('B3', 'Subject:')}${xmlStrCell('D3', 'BILL OF QUANTITIES')}</row>
    <row r="6">${xmlStrCell('B6', 'ITEM')}${xmlStrCell('C6', 'DESCRIPTION')}${xmlStrCell('G6', 'QTY')}${xmlStrCell('H6', 'UNIT')}${xmlStrCell('I6', 'UNIT COST')}${xmlStrCell('J6', 'TOTAL AMOUNT')}</row>
    <row r="8">${xmlStrCell('B8', '1.0 General Requirements')}</row>
    <row r="9">${xmlStrCell('B9', '1.2')}${xmlStrCell('C9', 'Scaffolding Works')}${xmlNumCell('G9', 1)}${xmlStrCell('H9', 'lot')}${xmlNumCell('I9', 1000000)}${xmlNumCell('J9', 1000000, 'G9*I9')}</row>
    <row r="10"><c r="B10"><v>1.1000000000000001</v></c>${xmlStrCell('C10', 'Health and Safety Program')}${xmlNumCell('G10', 1)}${xmlStrCell('H10', 'lot')}${xmlNumCell('I10', 500000)}${xmlNumCell('J10', 500000, 'G10*I10')}</row>
    <row r="11">${xmlStrCell('B11', '1.2')}${xmlStrCell('C11', 'Temporary Site Facilities')}${xmlNumCell('G11', 1)}${xmlStrCell('H11', 'lot')}${xmlNumCell('I11', 500000)}${xmlNumCell('J11', 500000, 'G11*I11')}</row>
    <row r="12">${xmlStrCell('C12', 'Sub-Total Gen Requirements')}${xmlNumCell('J12', 2000000, 'SUM(J9:J11)')}</row>
    <row r="13">${xmlStrCell('B13', '2.0 Direct Works')}</row>
    <row r="14">${xmlStrCell('B14', '2.1')}${xmlStrCell('C14', 'Dismantling of Existing Ducts')}${xmlNumCell('G14', 1)}${xmlStrCell('H14', 'lot')}${xmlNumCell('I14', 1000000, "'DETAILED ESTIMATES'!I13")}${xmlNumCell('J14', 1000000, 'G14*I14')}</row>
    <row r="15" hidden="1">${xmlNumCell('G15', 1)}${xmlStrCell('H15', 'lot')}${xmlNumCell('J15', 0, 'G15*I15')}</row>
    <row r="16" hidden="1">${xmlNumCell('G16', 1)}${xmlStrCell('H16', 'lot')}${xmlNumCell('J16', 0, 'G16*I16')}</row>
    <row r="17">${xmlStrCell('B17', '2.5')}${xmlStrCell('C17', 'Supply & Installation of Fans')}${xmlNumCell('G17', 1)}${xmlStrCell('H17', 'lot')}${xmlNumCell('I17', 5000000, "'DETAILED ESTIMATES'!J17")}${xmlNumCell('J17', 5000000, 'G17*I17')}</row>
    <row r="18">${xmlStrCell('C18', 'Sub-Total Direct Works')}${xmlNumCell('J18', 6000000, 'SUM(J14:J17)')}</row>
    <row r="19">${xmlStrCell('B19', '3.0 Indirect Works')}</row>
    <row r="20">${xmlStrCell('B20', 'Mobilization / Demobilization (1% of Direct Works)')}${xmlNumCell('J20', 60000, 'J18*0.01')}</row>
    <row r="21">${xmlStrCell('B21', 'Overhead, Contingencies and Miscellaneous (10%)')}${xmlNumCell('J21', 800000, '(J12+J18)*0.1')}</row>
    <row r="22">${xmlStrCell('B22', "Contractor's Profit (8%)")}${xmlNumCell('J22', 640000, '(J12+J18)*0.08')}</row>
    <row r="23">${xmlStrCell('B23', 'Total Markup')}${xmlNumCell('J23', 1500000, 'SUM(J20:J22)')}</row>
    <row r="24">${xmlStrCell('B24', 'VAT (12%)')}${xmlNumCell('J24', 1140000, '(J12+J18+J23)*0.12')}</row>
    <row r="25">${xmlStrCell('C25', 'Sub-Total Indirect Works')}${xmlNumCell('J25', 2640000, 'J23+J24')}</row>
    <row r="26">${xmlStrCell('B26', ' TOTAL  COST')}${xmlNumCell('J26', 10640000, 'J12+J18+J25')}</row>
  </sheetData>
  <mergeCells count="1"><mergeCell ref="C6:F7"/></mergeCells>
</worksheet>`;

  const sCurveSheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="2">${xmlStrCell('A2', 'Subject:')}${xmlStrCell('D2', 'S-CURVE AND CASH FLOW')}</row>
    <row r="3">${xmlStrCell('A3', 'Work Duration:')}${xmlStrCell('D3', '365 CALENDAR DAYS')}</row>
    <row r="5">${xmlStrCell('M5', 'MONTH1')}${xmlStrCell('Q5', 'MONTH2')}</row>
    <row r="10">${xmlStrCell('B10', 'TOTAL CONTRACT AMOUNT')}${xmlNumCell('J10', 10640000, 'BOQ!J26')}</row>
  </sheetData>
</worksheet>`;

  const dupa1Sheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">${xmlStrCell('A1', 'DETAILED COST ESTIMATE')}</row>
    <row r="6">${xmlStrCell('A6', '1.')}${xmlNumCell('I6', 1, '[1]boq!$H$42')}</row>
    <row r="10">${xmlStrCell('A10', 'TOTAL COST =')}${xmlNumCell('I10', 2000000)}</row>
  </sheetData>
</worksheet>`;

  const hiddenRefSheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">${xmlStrCell('A1', 'HIDDEN REFERENCE SHEET')}</row>
    <row r="8">${xmlNumCell('G8', 1100, "'[2]DE-EXT'!G18")}</row>
  </sheetData>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="DETAILED ESTIMATES" sheetId="1" r:id="rId1"/>
    <sheet name="BOQ" sheetId="2" r:id="rId2"/>
    <sheet name="S-Curve" sheetId="3" r:id="rId3"/>
    <sheet name="DUPA1" sheetId="4" r:id="rId4"/>
    <sheet name="Hidden Material Ref" sheetId="5" state="hidden" r:id="rId5"/>
  </sheets>
</workbook>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet5.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`;

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml },
    { name: 'xl/worksheets/sheet1.xml', content: detailedSheet },
    { name: 'xl/worksheets/sheet2.xml', content: boqSheet },
    { name: 'xl/worksheets/sheet3.xml', content: sCurveSheet },
    { name: 'xl/worksheets/sheet4.xml', content: dupa1Sheet },
    { name: 'xl/worksheets/sheet5.xml', content: hiddenRefSheet },
    { name: 'xl/externalLinks/externalLink1.xml', content: '<externalLink/>' },
    { name: 'xl/externalLinks/externalLink2.xml', content: '<externalLink/>' },
  ]);
}

function buildEmptyUnreadableXlsx(): Buffer {
  const emptySheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">${xmlStrCell('A1', 'Cover Page Only')}</row>
    <row r="2">${xmlStrCell('A2', 'No tabular BOQ rows here')}</row>
  </sheetData>
</worksheet>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Cover" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
  return buildZip([
    { name: '[Content_Types].xml', content: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml },
    { name: 'xl/worksheets/sheet1.xml', content: emptySheet },
  ]);
}

async function runTests() {
  // 1. Document classifier tests
  const clsAwarded = classifyProjectDocumentFile('ABC, POW, S-CURVE SYNTHETIC PROJECT_AWARDED.xlsx');
  assert.equal(clsAwarded.roleCode, 'CONTRACT_BOQ', 'Awarded multi-sheet POW/ABC workbook must classify as CONTRACT_BOQ');
  const clsDraftPow = classifyProjectDocumentFile('POW_Agency_Estimate_Draft.xlsx');
  assert.equal(clsDraftPow.roleCode, 'AGENCY_ESTIMATE', 'Non-awarded POW draft must remain AGENCY_ESTIMATE');

  // 2. Full multi-sheet extraction, dual-layer reconciliation, merged headers, hidden rows/sheets, external links, negotiated contract
  const buf = buildSyntheticMultiSheetAwardedXlsx();
  const extracted = await extractUniversalDocumentPackage('ABC, POW, S-CURVE SYNTHETIC PROJECT_AWARDED.xlsx', buf);
  assert.equal(extracted.blockingErrors.length, 0);

  const ver = extracted.awardedBoqVerification;
  assert.ok(ver, 'awardedBoqVerification must be produced');
  assert.equal(ver.status, 'CONTRACT_AMOUNT_REQUIRED', 'Must require independent official contract amount rather than inventing authority');
  assert.equal(ver.calculationCheck, 'PASS');
  assert.equal(ver.formulaCheck, 'VERIFIED_WITH_WARNINGS');
  assert.equal(ver.counts.discrepancies, 0, 'Supporting-sheet external links and hidden sheets must not create blocking BOQ errors');
  assert.equal(ver.counts.payItems, 5, 'Consolidated BOQ must have exactly 5 visible pay items (2 hidden template rows excluded)');
  assert.equal(ver.recalculatedTotal, 10640000);
  assert.equal(ver.workbookStatedGrandTotal, 10640000);

  const fin = ver.financialSummary;
  assert.ok(fin, 'financialSummary must be present');
  assert.equal(fin.generalRequirementsSubtotal, 2000000);
  assert.equal(fin.directWorksSubtotal, 6000000);
  assert.equal(fin.estimatedDirectCost, 8000000);
  assert.equal(fin.indirectWorksTotal, 2640000);
  assert.equal(fin.calculatedTotalCost, 10640000);
  assert.equal(fin.workbookNegotiatedContractAmount, 10500000);
  assert.equal(fin.workbookNegotiatedContractCellRef, 'DETAILED ESTIMATES!J24');
  assert.equal(fin.negotiatedVariance, 140000);
  assert.equal(fin.consolidatedPayItemCount, 5);
  assert.equal(fin.detailedPayItemCount, 6, 'Detailed Estimates must have 6 priced items (parent group 2.5 excluded as SUBHEADING)');
  assert.equal(fin.consolidatedDirectCost, 8000000);
  assert.equal(fin.detailedDirectCost, 8000000);
  assert.equal(fin.consolidatedVsDetailedDiff, 0, 'Zero double-counting between Consolidated BOQ and Detailed Estimates');
  assert.equal(fin.visibleWorksheetCount, 4);
  assert.equal(fin.hiddenWorksheetCount, 1);
  assert.equal(fin.externalWorkbookLinkCount, 2);
  assert.equal(fin.externalRefFormulaCount, 1);
  assert.equal(fin.hiddenSheetFormulaCount, 1);

  // Verify worksheet role classifications (including DUPA1 and hidden sheet)
  const rolesByName = new Map((ver.worksheetRoles ?? []).map((w) => [w.sheetName, w.role]));
  assert.equal(rolesByName.get('BOQ'), 'PRIMARY_BOQ');
  assert.equal(rolesByName.get('DETAILED ESTIMATES'), 'DETAILED_BOQ');
  assert.equal(rolesByName.get('S-Curve'), 'SCHEDULE');
  assert.equal(rolesByName.get('DUPA1'), 'DUPA_COST_ANALYSIS');
  assert.equal(rolesByName.get('Hidden Material Ref'), 'HIDDEN_EXCLUDED');

  // Verify multi-column C-F description combination, IEEE-754 float item-code cleanup, and duplicate code preservation
  const detailedPayRows = (ver.detailedClassifiedRows ?? []).filter((r) => r.classification === 'PAY_ITEM');
  assert.equal(detailedPayRows.length, 6);
  assert.equal(detailedPayRows.filter((r) => r.itemCode === '1.2').length, 2, 'Duplicate item code 1.2 must be preserved as 2 distinct rows');
  assert.ok(detailedPayRows.some((r) => r.itemCode === '1.1'), 'IEEE-754 float 1.1000000000000001 must normalize to 1.1');
  const ahu1 = detailedPayRows.find((r) => r.itemCode === '2.5.1');
  assert.ok(ahu1, 'Item 2.5.1 must be extracted');
  assert.ok(ahu1.description.includes('AHU-1') && ahu1.description.includes('Air Handling Unit') && ahu1.description.includes('45,000 CMH'),
    `Multi-column C-F specs must be preserved, got: ${ahu1.description}`);

  // Verify hidden sheet produced 0 active candidates
  assert.equal(extracted.candidates.filter((c) => c.sheetOrPageRef === 'Hidden Material Ref').length, 0);

  // 3. Simulated DB round-trip (reconcileImportedAwardedBoqCandidates) matches exact counts & zero blocking discrepancies
  const roundTrip = reconcileImportedAwardedBoqCandidates(
    extracted.candidates.map((c, idx) => ({
      id: `cand-${idx}`,
      sourceRowNumber: c.sourceRowNumber,
      sourceCellRef: c.sourceCellRef,
      sheetOrPageRef: c.sheetOrPageRef,
      rawFormulaText: Object.keys(c.rawFormulas).length > 0 ? JSON.stringify(c.rawFormulas) : null,
      mappedFields: c.mappedFields,
      rowClassification: c.rowClassification ?? null,
    })),
    { persistedWorkbookSummary: ver }
  );
  assert.equal(roundTrip.status, 'CONTRACT_AMOUNT_REQUIRED');
  assert.equal(roundTrip.calculationCheck, 'PASS');
  assert.equal(roundTrip.counts.payItems, 5);
  assert.equal(roundTrip.recalculatedTotal, 10640000);
  assert.equal((roundTrip.detailedClassifiedRows ?? []).filter((r) => r.classification === 'PAY_ITEM').length, 6);
  assert.equal(roundTrip.financialSummary?.workbookNegotiatedContractAmount, 10500000);

  // 4. False-PASS elimination test: unreadable / zero-pay-item workbook MUST report NOT_EVALUATED (NEVER PASS!)
  const emptyExtracted = await extractUniversalDocumentPackage('Cover_Only.xlsx', buildEmptyUnreadableXlsx());
  const emptyVer = emptyExtracted.awardedBoqVerification;
  assert.ok(emptyVer);
  assert.equal(emptyVer.outcomeCategory, 'UNABLE_TO_VERIFY');
  assert.equal(emptyVer.calculationCheck, 'NOT_EVALUATED', 'Zero-item extraction must NEVER report Calculation Check PASS');
  assert.equal(emptyVer.formulaCheck, 'NOT_EVALUATED', 'Zero-item extraction must NEVER report misleading NO_FORMULAS PASS');

  const emptyCandRec = reconcileImportedAwardedBoqCandidates([]);
  assert.equal(emptyCandRec.outcomeCategory, 'UNABLE_TO_VERIFY');
  assert.equal(emptyCandRec.calculationCheck, 'NOT_EVALUATED');
  assert.equal(emptyCandRec.formulaCheck, 'NOT_EVALUATED');

  console.log('ALL 10 MULTI-SHEET AWARDED BOQ EXTRACTION & RECONCILIATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
