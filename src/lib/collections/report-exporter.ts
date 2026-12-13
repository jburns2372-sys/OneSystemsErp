import ExcelJS from 'exceljs';
import {
  buildCollectionReportTable,
  type CollectionReportTableSpec,
} from './report-table';

export { buildCollectionReportTable, type CollectionReportTableSpec };

export async function exportCollectionReportToXlsx(spec: CollectionReportTableSpec): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OneSystemsERP Project Collections';
  wb.created = new Date();
  const ws = wb.addWorksheet(spec.title.slice(0, 31));

  ws.addRow([spec.title]);
  ws.getRow(1).font = { bold: true, size: 14 };
  ws.addRow([spec.subtitle]);
  ws.addRow([`Generated: ${new Date().toISOString()}`]);
  ws.addRow([]);

  const headerRow = ws.addRow(spec.columns.map((c) => c.label));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  });

  const safeCell = (val: string) => (/^[=+\-@\t\r]/.test(val) ? `'${val}` : val);
  for (const row of spec.rows) {
    ws.addRow(row.map(safeCell));
  }

  if (spec.totalsRow) {
    const tot = ws.addRow(spec.totalsRow.map(safeCell));
    tot.font = { bold: true };
    tot.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    });
  }

  ws.addRow([]);
  const noteRow = ws.addRow([spec.disclaimer]);
  noteRow.font = { italic: true, size: 9, color: { argb: 'FF475569' } };

  ws.columns.forEach((col, i) => {
    const headerLen = spec.columns[i]?.label.length ?? 14;
    col.width = Math.min(42, Math.max(16, headerLen + 6));
  });

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function pdfEscape(text: string): string {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Pure TypeScript %PDF-1.4 multi-page tabular PDF generator (serverless-safe, zero native binaries).
 */
export function exportCollectionReportToPdf(spec: CollectionReportTableSpec): Buffer {
  const lines: string[] = [
    spec.title,
    spec.subtitle,
    `Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`,
    '----------------------------------------------------------------------------------------------------',
    spec.columns.map((c) => c.label).join(' | '),
    '----------------------------------------------------------------------------------------------------',
    ...spec.rows.map((r) => r.join(' | ')),
  ];
  if (spec.totalsRow) {
    lines.push('----------------------------------------------------------------------------------------------------');
    lines.push(spec.totalsRow.join(' | '));
  }
  lines.push('');
  lines.push(spec.disclaimer);

  const linesPerPage = 44;
  const pageChunks: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pageChunks.push(lines.slice(i, i + linesPerPage));
  }
  if (pageChunks.length === 0) pageChunks.push([spec.title]);

  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(''); // placeholder for 2 0 obj (Pages)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n');

  let nextObj = 4;
  for (let pIdx = 0; pIdx < pageChunks.length; pIdx++) {
    const chunk = pageChunks[pIdx];
    const streamLines: string[] = ['BT', '/F1 7.5 Tf', '36 560 Td', '11 TL'];
    for (const ln of chunk) {
      const clipped = ln.length > 130 ? `${ln.slice(0, 127)}...` : ln;
      streamLines.push(`(${pdfEscape(clipped)}) Tj T*`);
    }
    streamLines.push(`(Page ${pIdx + 1} of ${pageChunks.length}) Tj`);
    streamLines.push('ET');
    const streamBody = streamLines.join('\n');
    const contentObjNum = nextObj++;
    const pageObjNum = nextObj++;
    pageObjNums.push(pageObjNum);

    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );
    // Landscape US Letter (792 x 612)
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
