/**
 * Remaining Universal Format Acceptance (Delta-only):
 *  1. Scanned BOQ table as PNG image -> OCR -> priced pay items + exact total.
 *  2. Scanned BOQ table as JPEG image -> OCR -> priced pay items + exact total.
 *  3. Image-only (scanned) PDF BOQ table -> OCR -> priced pay items + exact total.
 *  4. Missing OPTIONAL information (no item code, no unit column) still yields a clean Working BOQ.
 *  5. Ambiguous / missing MANDATORY information (no quantity, no rate, no amount) never yields a false PASS
 *     and is routed to human review instead of being treated as verified.
 * Zero project-specific hardcoding: all fixtures are synthetic and generic.
 */
import assert from 'node:assert/strict';
import sharp from 'sharp';
import * as XLSX from 'xlsx';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';

const COLS = [60, 260, 900, 1060, 1220, 1420];
const HEADER = ['Item No.', 'Description', 'Unit', 'Qty', 'Unit Price', 'Amount'];
const ROWS: string[][] = [
  ['A.1', 'Mobilization and Demobilization', 'lot', '1', '120000.00', '120000.00'],
  ['A.2', 'Chilled Water Pipe Insulation', 'm', '80', '3200.00', '256000.00'],
  ['A.3', 'Fan Coil Unit Installation', 'set', '12', '18500.00', '222000.00'],
];
const EXPECTED_TOTAL = 598000;

async function renderBoqTableRaster(format: 'png' | 'jpeg'): Promise<{ buf: Buffer; width: number; height: number }> {
  const width = 1700;
  const lines = [HEADER, ...ROWS, ['', 'GRAND TOTAL', '', '', '', '598000.00']];
  const height = 200 + lines.length * 70;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const texts: string[] = [
    `<text x="60" y="70" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#000">BILL OF QUANTITIES</text>`,
  ];
  lines.forEach((cells, r) => {
    const y = 150 + r * 70;
    cells.forEach((cell, c) => {
      if (!cell) return;
      texts.push(
        `<text x="${COLS[c]}" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="28" font-weight="${r === 0 ? '700' : '400'}" fill="#000">${esc(cell)}</text>`
      );
    });
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${texts.join('')}</svg>`;
  const img = sharp(Buffer.from(svg));
  const buf = format === 'jpeg' ? await img.jpeg({ quality: 95 }).toBuffer() : await img.png().toBuffer();
  return { buf, width, height };
}

function wrapJpegInImageOnlyPdf(jpegBuf: Buffer, width: number, height: number): Buffer {
  const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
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
    `5 0 obj\n<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream\nendobj\n`,
  ];
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'ascii')];
  let offset = chunks[0].length;
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(offset);
    const b = Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'ascii');
    chunks.push(b);
    offset += b.length;
  }
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'ascii'));
  return Buffer.concat(chunks);
}

function summarize(extracted: Awaited<ReturnType<typeof extractUniversalDocumentPackage>>) {
  const priced = extracted.candidates.filter(
    (c) => typeof c.mappedFields.contract_line_amount === 'number' && typeof c.mappedFields.approved_qty === 'number'
  );
  const sum = priced
    .filter((c) => !/total/i.test(String(c.mappedFields.work_description ?? '')))
    .reduce((s, c) => s + Number(c.mappedFields.contract_line_amount), 0);
  return { priced, sum: Math.round(sum * 100) / 100, verif: extracted.awardedBoqVerification };
}

async function assertScannedBoq(label: string, fileName: string, buf: Buffer, mime: string) {
  const extracted = await extractUniversalDocumentPackage(fileName, buf, { declaredMimeType: mime });
  assert.equal(extracted.blockingErrors.length, 0, `${label}: no blocking errors`);
  const { priced, sum, verif } = summarize(extracted);
  assert.ok(
    priced.every((c) => c.extractionMethod === 'OCR_RASTER'),
    `${label}: lineage must record OCR_RASTER extraction`
  );
  assert.ok(priced.length >= 3, `${label}: expected >= 3 OCR priced rows, got ${priced.length}`);
  assert.equal(sum, EXPECTED_TOTAL, `${label}: OCR pay-item total must equal ${EXPECTED_TOTAL}, got ${sum}`);
  if (verif) {
    assert.notEqual(verif.calculationCheck, 'FAIL', `${label}: calculation check must not FAIL`);
  }
  return { priced: priced.length, sum, calc: verif?.calculationCheck ?? 'n/a' };
}

async function testMissingOptionalInformation() {
  // No item code column and no unit column — optional fields absent, mandatory qty/rate/amount present.
  const aoa = [
    ['Description', 'Quantity', 'Unit Rate', 'Amount'],
    ['Supply of Exhaust Fan', 4, 25000, { f: 'B2*C2', v: 100000 }],
    ['Installation Labor', 1, 50000, { f: 'B3*C3', v: 50000 }],
    ['TOTAL', '', '', { f: 'SUM(D2:D3)', v: 150000 }],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
  const buf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const ex = await extractUniversalDocumentPackage('Minimal_Optional_Missing.xlsx', buf);
  const v = ex.awardedBoqVerification!;
  assert.equal(v.counts.payItems, 2, 'Missing optional columns must still yield 2 pay items');
  assert.equal(v.recalculatedTotal, 150000);
  assert.equal(v.calculationCheck, 'PASS');
  return { payItems: v.counts.payItems, total: v.recalculatedTotal };
}

async function testAmbiguousMandatoryInformation() {
  // Description only with no quantity, rate or amount columns: mandatory financial fields missing.
  const aoa = [
    ['Description', 'Remarks'],
    ['Supply of Exhaust Fan', 'per specs'],
    ['Installation Labor', 'TBD'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
  const buf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const ex = await extractUniversalDocumentPackage('Mandatory_Missing.xlsx', buf);
  const v = ex.awardedBoqVerification;
  if (v) {
    assert.notEqual(v.calculationCheck, 'PASS', 'Missing mandatory qty/rate/amount must never report Calculation PASS');
    assert.equal(v.counts.payItems, 0, 'No priced pay items may be fabricated');
    assert.equal(v.outcomeCategory, 'UNABLE_TO_VERIFY');
  }
  return { outcome: v?.outcomeCategory ?? 'NO_VERIFICATION', calc: v?.calculationCheck ?? 'n/a' };
}

async function main() {
  const results: Record<string, unknown> = {};
  const png = await renderBoqTableRaster('png');
  results.png = await assertScannedBoq('PNG', 'Scanned_BOQ.png', png.buf, 'image/png');
  console.log('PASS [1/5]: Scanned BOQ PNG -> OCR priced pay items & exact total', JSON.stringify(results.png));

  const jpg = await renderBoqTableRaster('jpeg');
  results.jpg = await assertScannedBoq('JPEG', 'Scanned_BOQ.jpg', jpg.buf, 'image/jpeg');
  console.log('PASS [2/5]: Scanned BOQ JPEG -> OCR priced pay items & exact total', JSON.stringify(results.jpg));

  const pdf = wrapJpegInImageOnlyPdf(jpg.buf, jpg.width, jpg.height);
  results.pdf = await assertScannedBoq('SCANNED_PDF', 'Scanned_BOQ.pdf', pdf, 'application/pdf');
  console.log('PASS [3/5]: Image-only scanned PDF BOQ -> OCR priced pay items & exact total', JSON.stringify(results.pdf));

  results.optional = await testMissingOptionalInformation();
  console.log('PASS [4/5]: Missing optional information still yields clean Working BOQ', JSON.stringify(results.optional));

  results.mandatory = await testAmbiguousMandatoryInformation();
  console.log('PASS [5/5]: Missing mandatory information never yields false PASS', JSON.stringify(results.mandatory));

  console.log('\nALL 5/5 SCANNED-BOQ OCR & FIELD-COMPLETENESS ACCEPTANCE TESTS PASSED.');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
