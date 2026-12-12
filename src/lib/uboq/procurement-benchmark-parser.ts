import * as XLSX from 'xlsx';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { scanUploadedDocumentSecurity, neutralizeSpreadsheetFormulaForCsv } from './intake/security-guard';
import { streamVerifiedXlsxWorksheets } from './intake/xlsx-streaming-reader';

export interface ParsedBenchmarkItem {
  readonly itemCode: string;
  readonly description: string;
  readonly category: string;
  readonly unit: string;
  readonly quantity: number;
  readonly unitCost: number;
  readonly totalCost: number;
  readonly sourceSheet: string;
  readonly sourceRowNumber: number;
}

export interface BenchmarkParseResult {
  readonly sha256Hash: string;
  readonly detectedFormat: string;
  readonly selectedSheet: string;
  readonly inspectedSheets: ReadonlyArray<string>;
  readonly items: ReadonlyArray<ParsedBenchmarkItem>;
  readonly totalBenchmarkAmount: number;
  readonly skippedNonPayableRows: number;
  readonly warnings: ReadonlyArray<string>;
}

const SKIP_SHEET_NAME_RE =
  /^(instructions?|readme|notes?|cover|summary\s*only|chart|graph|dashboard|signatories|terms|legend|lookup|reference\s*only)$/i;

const SUMMARY_ROW_RE =
  /\b(grand\s+total|total\s+project\s+cost|total\s+estimated\s+cost|total\s+bid|total\s+direct\s+cost|total\s+indirect\s+cost|sub[\s-]*total)\b|^total$/i;

function toCleanText(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₱$,\s]/g, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === '—' || /[a-zA-Z]/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

type ColRole = 'itemCode' | 'description' | 'unit' | 'quantity' | 'unitCost' | 'totalCost' | 'category';

function classifyBenchmarkHeader(raw: string): ColRole | null {
  const h = toCleanText(raw)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-zA-Z0-9\s/_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!h) return null;

  if (/^(item(\s*(no|code|id|num|number|ref))?|pay\s*item(\s*(no|code))?|boq\s*(code|item|no)|line\s*(no|id)|code|ref(\s*no)?)$/.test(h)) {
    return 'itemCode';
  }
  if (/^(description(\s*of\s*(work|works|item|items|materials?))?|work\s*description|item\s*description|particulars|scope(\s*of\s*works?)?|material(\s*description|\s*name)?|specification|work\s*item)$/.test(h)) {
    return 'description';
  }
  if (/^(unit|uom|unit\/s|meas(\.|urement)?\s*unit|unit\s*of\s*measure)$/.test(h)) {
    return 'unit';
  }
  if (/^(qty|quantity|quantities|est(\.|imated)?\s*qty|benchmark\s*qty|boq\s*qty|total\s*qty|volume|required\s*qty)$/.test(h)) {
    return 'quantity';
  }
  if (
    /^(total\s*unit\s*(cost|price|rate)|unit\s*(cost|price|rate)|benchmark\s*(unit\s*)?(cost|price|rate)|target\s*(unit\s*)?(cost|price|rate)|material\s*unit\s*(cost|price|rate)|direct\s*unit\s*cost|rate|unit\s*bid\s*(price|cost))$/.test(
      h
    )
  ) {
    return 'unitCost';
  }
  if (
    /^(total\s*(cost|amount|price|benchmark)|benchmark\s*(amount|total)|amount|extended\s*(amount|cost)|line\s*(total|amount)|total\s*direct\s*cost|direct\s*cost|total)$/.test(
      h
    )
  ) {
    return 'totalCost';
  }
  if (/^(category|trade|discipline|division|section|group|cost\s*center|work\s*category)$/.test(h)) {
    return 'category';
  }

  // Soft fallbacks for compound client headers (e.g. "PROCUREMENT UNIT COST", "ESTIMATED TOTAL AMOUNT")
  if (h.includes('description') || h.includes('particulars')) return 'description';
  if ((h.includes('unit') && (h.includes('cost') || h.includes('price') || h.includes('rate'))) || h.includes('benchmark rate')) {
    return 'unitCost';
  }
  if (h.includes('total') && (h.includes('cost') || h.includes('amount') || h.includes('price'))) return 'totalCost';
  if (h.includes('amount') && !h.includes('vat') && !h.includes('tax') && !h.includes('ocm') && !h.includes('profit')) {
    return 'totalCost';
  }
  if (h.includes('qty') || h.includes('quantity')) return 'quantity';
  if (h.includes('uom') || (h.includes('unit') && !h.includes('cost') && !h.includes('price') && !h.includes('rate'))) {
    return 'unit';
  }
  if (h.includes('item') && (h.includes('no') || h.includes('code') || h.includes('id'))) return 'itemCode';
  if (h.includes('category') || h.includes('trade') || h.includes('discipline')) return 'category';

  return null;
}

interface RawSheetGrid {
  sheetName: string;
  rows: Array<{ rowNumber: number; cells: Array<string | number | null> }>;
}

function extractItemsFromGrid(grid: RawSheetGrid): {
  items: ParsedBenchmarkItem[];
  skippedNonPayableRows: number;
  score: number;
} {
  let bestHeaderIdx = -1;
  let bestColMap: Partial<Record<ColRole, number>> = {};
  let bestScore = 0;

  const scanLimit = Math.min(grid.rows.length, 45);
  for (let i = 0; i < scanLimit; i++) {
    const r = grid.rows[i];
    const next = i + 1 < grid.rows.length ? grid.rows[i + 1] : null;
    const nextIsSubHeader =
      Boolean(next) &&
      next!.cells.filter((c) => toCleanText(c) !== '').length >= 2 &&
      next!.cells.every((c) => toFiniteNumber(c) === null) &&
      !next!.cells.some((c) => /^\(\d+\)$/.test(toCleanText(c)));

    const tryRow = (mergeNext: boolean) => {
      const colMap: Partial<Record<ColRole, number>> = {};
      const maxCols = Math.max(r.cells.length, mergeNext && next ? next.cells.length : 0);
      for (let c = 0; c < maxCols; c++) {
        const top = toCleanText(r.cells[c]);
        const bot = mergeNext && next ? toCleanText(next.cells[c]) : '';
        const combined = bot && bot !== top ? `${top} ${bot}`.trim() : top;
        const role = classifyBenchmarkHeader(combined) ?? (mergeNext ? classifyBenchmarkHeader(bot) : null) ?? classifyBenchmarkHeader(top);
        if (role && colMap[role] === undefined) {
          colMap[role] = c;
        }
      }
      const matched = Object.keys(colMap).length;
      const hasDesc = colMap.description !== undefined;
      const hasNumeric = colMap.quantity !== undefined || colMap.unitCost !== undefined || colMap.totalCost !== undefined;
      const score = hasDesc && hasNumeric ? matched * 10 + (colMap.totalCost !== undefined ? 4 : 0) + (colMap.unitCost !== undefined ? 3 : 0) : 0;
      return { colMap, score };
    };

    const single = tryRow(false);
    const merged = nextIsSubHeader ? tryRow(true) : { colMap: {}, score: 0 };
    const chosen = merged.score > single.score ? merged : single;
    const effectiveIdx = merged.score > single.score ? i + 1 : i;
    if (chosen.score > bestScore) {
      bestScore = chosen.score;
      bestHeaderIdx = effectiveIdx;
      bestColMap = chosen.colMap;
    }
  }

  if (bestHeaderIdx === -1 || bestColMap.description === undefined) {
    return { items: [], skippedNonPayableRows: 0, score: 0 };
  }

  const items: ParsedBenchmarkItem[] = [];
  let skippedNonPayableRows = 0;
  let currentCategory = '';

  for (let i = bestHeaderIdx + 1; i < grid.rows.length; i++) {
    const r = grid.rows[i];
    const desc = toCleanText(r.cells[bestColMap.description]);
    const itemCode = bestColMap.itemCode !== undefined ? toCleanText(r.cells[bestColMap.itemCode]) : '';
    const unit = bestColMap.unit !== undefined ? toCleanText(r.cells[bestColMap.unit]) : '';
    const catCell = bestColMap.category !== undefined ? toCleanText(r.cells[bestColMap.category]) : '';
    const qtyRaw = bestColMap.quantity !== undefined ? toFiniteNumber(r.cells[bestColMap.quantity]) : null;
    const ucRaw = bestColMap.unitCost !== undefined ? toFiniteNumber(r.cells[bestColMap.unitCost]) : null;
    const totRaw = bestColMap.totalCost !== undefined ? toFiniteNumber(r.cells[bestColMap.totalCost]) : null;

    if (!desc) continue;
    // Skip column legend rows like "(1) (2) (3)"
    if (/^\(\d+\)$/.test(desc) || /^\(\d+\)$/.test(itemCode)) {
      skippedNonPayableRows++;
      continue;
    }
    if (SUMMARY_ROW_RE.test(desc)) {
      skippedNonPayableRows++;
      continue;
    }

    const qty = qtyRaw !== null && qtyRaw >= 0 ? qtyRaw : 0;
    let unitCost = ucRaw !== null && ucRaw >= 0 ? ucRaw : 0;
    let totalCost = totRaw !== null && totRaw >= 0 ? totRaw : 0;

    if (totalCost === 0 && qty > 0 && unitCost > 0) {
      totalCost = round2(qty * unitCost);
    } else if (unitCost === 0 && qty > 0 && totalCost > 0) {
      unitCost = round2(totalCost / qty);
    }

    // Track section/division heading rows as active category context without importing them as payable lines
    if (qty === 0 && unitCost === 0 && totalCost === 0) {
      if (desc.length <= 140 && !/^note\b/i.test(desc)) {
        currentCategory = desc;
      }
      skippedNonPayableRows++;
      continue;
    }

    items.push({
      itemCode: neutralizeSpreadsheetFormulaForCsv(itemCode.slice(0, 80)),
      description: neutralizeSpreadsheetFormulaForCsv(desc.slice(0, 500)),
      category: neutralizeSpreadsheetFormulaForCsv((catCell || currentCategory).slice(0, 120)),
      unit: neutralizeSpreadsheetFormulaForCsv((unit || 'LOT').slice(0, 40)),
      quantity: qty,
      unitCost: round2(unitCost),
      totalCost: round2(totalCost),
      sourceSheet: grid.sheetName,
      sourceRowNumber: r.rowNumber,
    });
  }

  return {
    items,
    skippedNonPayableRows,
    score: items.length > 0 ? bestScore + Math.min(items.length, 500) : 0,
  };
}

/**
 * Generic, format-agnostic Procurement Benchmark workbook parser (.xlsx, .xls, .csv).
 * Supports varied client layouts, multi-sheet workbooks, shifted/merged headers, and
 * enforces strict security scanning and empty-file rejection before any database write.
 */
export async function parseProcurementBenchmarkBuffer(
  fileName: string,
  buffer: Buffer,
  declaredMimeType?: string
): Promise<BenchmarkParseResult> {
  if (!buffer || buffer.length === 0) {
    throw new Error('BENCHMARK_EMPTY_FILE: Uploaded benchmark file is empty.');
  }

  const scan = scanUploadedDocumentSecurity(fileName, buffer, declaredMimeType);
  if (!scan.safe || scan.findings.length > 0) {
    throw new Error('BENCHMARK_SECURITY_BLOCKED: File failed security inspection.');
  }
  if (!['XLSX', 'XLS', 'CSV'].includes(scan.detectedFormat)) {
    throw new Error(
      `BENCHMARK_UNSUPPORTED_FORMAT: Procurement benchmark extraction requires .xlsx, .xls, or .csv (received ${scan.detectedFormat}).`
    );
  }

  const grids: RawSheetGrid[] = [];
  if (scan.detectedFormat === 'XLSX') {
    await streamVerifiedXlsxWorksheets(buffer, ({ sheetName, rows }) => {
      const mappedRows = rows.map((row) => {
        const dense: Array<string | number | null> = [];
        for (const cell of row.cells) {
          dense[cell.colNumber - 1] = cell.numOrText ?? cell.text ?? null;
        }
        return { rowNumber: row.rowNumber, cells: dense };
      });
      grids.push({ sheetName, rows: mappedRows });
    });
  } else if (scan.detectedFormat === 'XLS') {
    const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false, sheetRows: 10000 });
    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      if (!ws) continue;
      const aoa = XLSX.utils.sheet_to_json<Array<string | number | null>>(ws, { header: 1, defval: null });
      grids.push({
        sheetName,
        rows: aoa.map((cells, idx) => ({ rowNumber: idx + 1, cells: Array.isArray(cells) ? cells : [] })),
      });
    }
  } else {
    const records: string[][] = parseCsvSync(buffer.toString('utf8'), {
      relax_column_count: true,
      skip_empty_lines: true,
    });
    grids.push({
      sheetName: 'CSV_SHEET_1',
      rows: records.map((cells, idx) => ({ rowNumber: idx + 1, cells })),
    });
  }

  const inspectedSheets = grids.map((g) => g.sheetName);
  const warnings: string[] = [];
  let bestResult: { sheetName: string; items: ParsedBenchmarkItem[]; skippedNonPayableRows: number; score: number } | null = null;

  for (const g of grids) {
    if (SKIP_SHEET_NAME_RE.test(g.sheetName.trim())) {
      warnings.push(`Skipped non-item reference sheet "${g.sheetName}".`);
      continue;
    }
    const extracted = extractItemsFromGrid(g);
    // Prefer explicitly named benchmark/BOQ worksheets when scores tie
    const nameBonus = /benchmark|boq|bill\s*of\s*quantit|cost\s*breakdown|forecast|procurement/i.test(g.sheetName) ? 25 : 0;
    const totalScore = extracted.score + (extracted.items.length > 0 ? nameBonus : 0);
    if (!bestResult || totalScore > bestResult.score) {
      bestResult = {
        sheetName: g.sheetName,
        items: extracted.items,
        skippedNonPayableRows: extracted.skippedNonPayableRows,
        score: totalScore,
      };
    }
  }

  if (!bestResult || bestResult.items.length === 0) {
    throw new Error(
      'BENCHMARK_EMPTY_OR_UNPARSEABLE_FILE: No valid procurement benchmark line items (Description + Quantity/Unit Cost/Total Cost) were found. Existing benchmark records were preserved.'
    );
  }

  const totalBenchmarkAmount = round2(bestResult.items.reduce((sum, item) => sum + item.totalCost, 0));

  return {
    sha256Hash: scan.sha256Hash,
    detectedFormat: scan.detectedFormat,
    selectedSheet: bestResult.sheetName,
    inspectedSheets,
    items: bestResult.items,
    totalBenchmarkAmount,
    skippedNonPayableRows: bestResult.skippedNonPayableRows,
    warnings,
  };
}

export function reconcileBenchmarkAgainstAwardedBoq(
  benchmarkItems: ReadonlyArray<Pick<ParsedBenchmarkItem, 'itemCode' | 'description' | 'totalCost'>>,
  awardedItems: ReadonlyArray<{ itemCode?: string | null; description: string; totalCost?: number | null }>
): {
  readonly benchmarkTotal: number;
  readonly awardedTotal: number;
  readonly variance: number;
  readonly matchedCount: number;
  readonly unmatchedCount: number;
} {
  const norm = (s: string | null | undefined) =>
    String(s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .trim();

  const awardedCodes = new Set(awardedItems.map((a) => norm(a.itemCode)).filter(Boolean));
  const awardedDescs = new Set(awardedItems.map((a) => norm(a.description).slice(0, 40)).filter(Boolean));

  let matchedCount = 0;
  for (const bi of benchmarkItems) {
    const codeKey = norm(bi.itemCode);
    const descKey = norm(bi.description).slice(0, 40);
    if ((codeKey && awardedCodes.has(codeKey)) || (descKey && awardedDescs.has(descKey))) {
      matchedCount++;
    }
  }

  const benchmarkTotal = round2(benchmarkItems.reduce((s, i) => s + i.totalCost, 0));
  const awardedTotal = round2(awardedItems.reduce((s, a) => s + Number(a.totalCost || 0), 0));

  return {
    benchmarkTotal,
    awardedTotal,
    variance: round2(awardedTotal - benchmarkTotal),
    matchedCount,
    unmatchedCount: benchmarkItems.length - matchedCount,
  };
}
