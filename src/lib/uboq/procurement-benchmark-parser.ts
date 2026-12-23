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
  readonly worksheetTotal?: number | null;
  readonly selectedBlockLabel: string | null;
  readonly inspectedSheets: ReadonlyArray<string>;
  readonly items: ReadonlyArray<ParsedBenchmarkItem>;
  readonly totalBenchmarkAmount: number;
  readonly skippedNonPayableRows: number;
  readonly warnings: ReadonlyArray<string>;
}

const SKIP_SHEET_NAME_RE =
  /^(instructions?|readme|notes?|cover|summary\s*only|chart|graph|dashboard|signatories|terms|legend|lookup|reference\s*only)$/i;

const GRAND_TOTAL_STOP_RE =
  /\b(grand\s+total|total\s+project\s+cost|total\s+estimated\s+cost|total\s+bid\s+(amount|price|cost)?|total\s+contract\s+(amount|cost|price)|total\s+benchmark\s+(amount|cost))\b/i;

const SUBTOTAL_SKIP_RE =
  /\b(sub[\s-]*total|total\s+direct\s+cost|total\s+indirect\s+cost|total\s+for\b|total\s+of\b|total\s+section\b|total\s+division\b|total\s+part\b)\b|^total$/i;

const FOOTER_FINANCIAL_ROW_RE =
  /^(contract\s*amount|taxes?\b|vat\b|net\s+collectible|direct\s+cost|indirect\s+cost|sop\b|less\s+\d+%?\s*royalty|royalty\b|net\s+profit|gross\s+profit|profit\s+margin|overhead\b|contingenc(y|ies)\b)/i;

const BENCHMARK_BLOCK_LABEL_RE =
  /\b(budget|benchmark|procurement|forecast|target|direct\s*cost|internal\s*cost|working\s*budget|cost\s*control)\b/i;

const AWARDED_BLOCK_LABEL_RE =
  /\b(awarded|contract\s*(boq|bid|price|amount)?|client\s*bid|bid\s*price|agency\s*estimate|selling\s*price|boq\s*awarded)\b/i;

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

type ColRole =
  | 'itemCode'
  | 'description'
  | 'category'
  | 'unit'
  | 'quantity'
  | 'roundedQuantity'
  | 'unitCost'
  | 'totalCost'
  | 'materialUnitCost'
  | 'materialTotalCost'
  | 'laborUnitCost'
  | 'laborTotalCost'
  | 'equipmentUnitCost'
  | 'equipmentTotalCost';

function normalizeHeaderToken(raw: string): string {
  return toCleanText(raw)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-zA-Z0-9\s/_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function classifyBenchmarkHeader(raw: string): ColRole | null {
  const h = normalizeHeaderToken(raw);
  if (!h) return null;

  if (/^(item(\s*(no|code|id|num|number|ref))?|pay\s*item(\s*(no|code))?|boq\s*(code|item|no)|line\s*(no|id)|code|ref(\s*no)?)$/.test(h)) {
    return 'itemCode';
  }
  if (/^(description(\s*of\s*(work|works|item|items|materials?))?|work\s*description|item\s*description|particulars|scope(\s*of\s*works?)?|material(\s*description|\s*name)?|specification|work\s*item)$/.test(h)) {
    return 'description';
  }
  if (/^(category|trade|discipline|division|section|group|cost\s*center|work\s*category)$/.test(h)) {
    return 'category';
  }
  if (/^(unit|uom|unit\/s|meas(\.|urement)?\s*unit|unit\s*of\s*measure)$/.test(h)) {
    return 'unit';
  }
  if (/^(rounded\s*(qty|quantity)|adj(\.|usted)?\s*(qty|quantity))$/.test(h)) {
    return 'roundedQuantity';
  }
  if (/^(qty|quantity|quantities|est(\.|imated)?\s*qty|benchmark\s*qty|boq\s*qty|total\s*qty|volume|required\s*qty)$/.test(h)) {
    return 'quantity';
  }

  // Component cost columns MUST be distinguished from combined line totals so we never pick
  // "Total Materials Cost" or "Total Labor Cost" over the final combined "AMOUNT" column.
  const isMaterial = /\b(mat(erial)?s?|matl)\b/.test(h);
  const isLabor = /\b(labou?r|manpower|installation)\b/.test(h);
  const isEquipment = /\b(equip(ment)?|plant|tools?)\b/.test(h);
  const hasTotalWord = /\b(total|amount|extended|subtotal|sub-total)\b/.test(h);
  const hasCostOrRate = /\b(cost|price|rate|amount)\b/.test(h);

  if (isMaterial && hasCostOrRate) {
    return hasTotalWord ? 'materialTotalCost' : 'materialUnitCost';
  }
  if (isLabor && hasCostOrRate) {
    return hasTotalWord ? 'laborTotalCost' : 'laborUnitCost';
  }
  if (isEquipment && hasCostOrRate) {
    return hasTotalWord ? 'equipmentTotalCost' : 'equipmentUnitCost';
  }

  if (
    /^(total\s*unit\s*(cost|price|rate)|unit\s*(cost|price|rate)|benchmark\s*(unit\s*)?(cost|price|rate)|budget\s*(unit\s*)?(cost|price|rate)|target\s*(unit\s*)?(cost|price|rate)|direct\s*unit\s*cost|rate|unit\s*bid\s*(price|cost))$/.test(
      h
    )
  ) {
    return 'unitCost';
  }
  if (
    /^(total\s*(cost|amount|price|benchmark|budget)|benchmark\s*(amount|total)|budget\s*(amount|total)|amount|extended\s*(amount|cost)|line\s*(total|amount)|total\s*direct\s*cost|direct\s*cost|total)$/.test(
      h
    )
  ) {
    return 'totalCost';
  }

  // Soft fallbacks for compound client headers (excluding tax/vat/markup/component subtotals)
  if (h.includes('description') || h.includes('particulars')) return 'description';
  if ((h.includes('unit') && (h.includes('cost') || h.includes('price') || h.includes('rate'))) || h.includes('benchmark rate')) {
    return 'unitCost';
  }
  if (
    !isMaterial &&
    !isLabor &&
    !isEquipment &&
    !h.includes('vat') &&
    !h.includes('tax') &&
    !h.includes('ocm') &&
    !h.includes('profit')
  ) {
    if (h.includes('total') && (h.includes('cost') || h.includes('amount') || h.includes('price'))) return 'totalCost';
    if (h.includes('amount')) return 'totalCost';
  }
  if (h.includes('rounded') && (h.includes('qty') || h.includes('quantity'))) return 'roundedQuantity';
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

interface PricingBlock {
  startCol: number;
  endCol: number;
  superHeaderLabel: string | null;
  cols: Partial<Record<ColRole, number>>;
  preferenceScore: number;
}

interface HeaderCandidate {
  effectiveIdx: number;
  identityCols: Partial<Record<'itemCode' | 'description' | 'category', number>>;
  selectedBlock: PricingBlock;
  blockCount: number;
  score: number;
}

function isPricingColRole(role: ColRole): boolean {
  return role !== 'itemCode' && role !== 'description' && role !== 'category';
}

function hasAnyCostCol(cols: Partial<Record<ColRole, number>>): boolean {
  return (
    cols.unitCost !== undefined ||
    cols.totalCost !== undefined ||
    cols.materialUnitCost !== undefined ||
    cols.materialTotalCost !== undefined ||
    cols.laborUnitCost !== undefined ||
    cols.laborTotalCost !== undefined ||
    cols.equipmentUnitCost !== undefined ||
    cols.equipmentTotalCost !== undefined
  );
}

function resolveSuperHeaderForBlock(
  grid: RawSheetGrid,
  headerStartIdx: number,
  startCol: number,
  endCol: number
): string | null {
  const labels: string[] = [];
  for (let offset = 1; offset <= 2; offset++) {
    const rIdx = headerStartIdx - offset;
    if (rIdx < 0) continue;
    const row = grid.rows[rIdx];
    if (!row) continue;
    for (let c = startCol; c <= endCol; c++) {
      const txt = toCleanText(row.cells[c]);
      if (!txt || toFiniteNumber(txt) !== null || txt.length > 60) continue;
      if (!labels.includes(txt)) labels.push(txt);
    }
  }
  return labels.length > 0 ? labels.join(' / ') : null;
}

function extractItemsFromGrid(grid: RawSheetGrid): {
  worksheetTotal?: number | null;
  items: ParsedBenchmarkItem[];
  skippedNonPayableRows: number;
  selectedBlockLabel: string | null;
  score: number;
} {
  let bestCandidate: HeaderCandidate | null = null;

  const scanLimit = Math.min(grid.rows.length, 45);
  for (let i = 0; i < scanLimit; i++) {
    const r = grid.rows[i];
    const next = i + 1 < grid.rows.length ? grid.rows[i + 1] : null;
    const nextIsSubHeader =
      Boolean(next) &&
      next!.cells.filter((c) => toCleanText(c) !== '').length >= 2 &&
      next!.cells.every((c) => toFiniteNumber(c) === null) &&
      !next!.cells.some((c) => /^\(\d+\)$/.test(toCleanText(c)));

    const tryRow = (mergeNext: boolean): HeaderCandidate | null => {
      const identityCols: Partial<Record<'itemCode' | 'description' | 'category', number>> = {};
      const blocks: PricingBlock[] = [];
      let currentBlock: PricingBlock | null = null;

      const maxCols = Math.max(r.cells.length, mergeNext && next ? next.cells.length : 0);
      for (let c = 0; c < maxCols; c++) {
        const top = toCleanText(r.cells[c]);
        const bot = mergeNext && next ? toCleanText(next.cells[c]) : '';
        const combined = bot && bot !== top ? `${top} ${bot}`.trim() : top;
        const role =
          classifyBenchmarkHeader(combined) ??
          (mergeNext ? classifyBenchmarkHeader(bot) : null) ??
          classifyBenchmarkHeader(top);
        if (!role) continue;

        if (role === 'itemCode' || role === 'description' || role === 'category') {
          if (identityCols[role] === undefined) {
            identityCols[role] = c;
          }
          continue;
        }

        if (isPricingColRole(role)) {
          const startsNewBlock =
            currentBlock !== null &&
            ((role === 'unit' || role === 'quantity') &&
              (hasAnyCostCol(currentBlock.cols) || currentBlock.cols[role] !== undefined));

          if (!currentBlock || startsNewBlock) {
            if (currentBlock) blocks.push(currentBlock);
            currentBlock = {
              startCol: c,
              endCol: c,
              superHeaderLabel: null,
              cols: {},
              preferenceScore: 0,
            };
          }
          currentBlock.endCol = c;
          if (currentBlock.cols[role] === undefined) {
            currentBlock.cols[role] = c;
          }
        }
      }
      if (currentBlock) blocks.push(currentBlock);

      if (identityCols.description === undefined || blocks.length === 0) {
        return null;
      }

      // Score each detected pricing block to pick the Procurement Benchmark / Budget block when
      // a workbook displays Awarded/Bid side-by-side with Budget/Benchmark columns.
      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const blk = blocks[bIdx];
        blk.superHeaderLabel = resolveSuperHeaderForBlock(grid, i, blk.startCol, blk.endCol);
        const headerTextsInBlock: string[] = [];
        for (let c = blk.startCol; c <= blk.endCol; c++) {
          const t = toCleanText(r.cells[c]);
          const b = mergeNext && next ? toCleanText(next.cells[c]) : '';
          if (t) headerTextsInBlock.push(t);
          if (b) headerTextsInBlock.push(b);
        }
        const combinedLabel = `${blk.superHeaderLabel ?? ''} ${headerTextsInBlock.join(' ')}`.trim();

        let pref = 0;
        if (blk.cols.totalCost !== undefined) pref += 24;
        if (blk.cols.unitCost !== undefined) pref += 10;
        if (blk.cols.quantity !== undefined || blk.cols.roundedQuantity !== undefined) pref += 10;
        if (blk.cols.unit !== undefined) pref += 6;
        if (blk.cols.materialTotalCost !== undefined || blk.cols.laborTotalCost !== undefined) pref += 6;

        if (BENCHMARK_BLOCK_LABEL_RE.test(combinedLabel)) {
          pref += 120;
        } else if (AWARDED_BLOCK_LABEL_RE.test(combinedLabel)) {
          pref -= 40;
        } else if (blocks.length > 1 && bIdx === blocks.length - 1) {
          // When two side-by-side blocks lack explicit super-headers, the rightmost comparative block
          // in dual-column BOQ/Budget sheets is conventionally the working benchmark/budget.
          pref += 15;
        }

        blk.preferenceScore = pref;
      }

      blocks.sort((a, b) => b.preferenceScore - a.preferenceScore);
      const selectedBlock = blocks[0];
      if (!hasAnyCostCol(selectedBlock.cols) && selectedBlock.cols.quantity === undefined) {
        return null;
      }

      const matchedRoles =
        Object.keys(identityCols).length + Object.keys(selectedBlock.cols).length;
      const score =
        matchedRoles * 10 +
        (selectedBlock.cols.totalCost !== undefined ? 12 : 0) +
        (selectedBlock.cols.unitCost !== undefined ? 4 : 0) +
        (blocks.length > 1 && selectedBlock.superHeaderLabel && BENCHMARK_BLOCK_LABEL_RE.test(selectedBlock.superHeaderLabel) ? 20 : 0);

      return {
        effectiveIdx: mergeNext ? i + 1 : i,
        identityCols,
        selectedBlock,
        blockCount: blocks.length,
        score,
      };
    };

    const single = tryRow(false);
    const merged = nextIsSubHeader ? tryRow(true) : null;
    const chosen =
      merged && (!single || merged.score > single.score) ? merged : single;
    if (chosen && (!bestCandidate || chosen.score > bestCandidate.score)) {
      bestCandidate = chosen;
    }
  }

  if (!bestCandidate || bestCandidate.identityCols.description === undefined) {
    return { items: [], skippedNonPayableRows: 0, selectedBlockLabel: null, score: 0 };
  }

  const { identityCols, selectedBlock, effectiveIdx } = bestCandidate;
  const cols = selectedBlock.cols;
  const descCol = identityCols.description!;
  const items: ParsedBenchmarkItem[] = [];
  let skippedNonPayableRows = 0;
  let currentCategory = '';
  let worksheetTotal: number | null = null;

  for (let i = effectiveIdx + 1; i < grid.rows.length; i++) {
    const r = grid.rows[i];
    const desc = toCleanText(r.cells[descCol]);
    const itemCode = identityCols.itemCode !== undefined ? toCleanText(r.cells[identityCols.itemCode]) : '';
    const catCell = identityCols.category !== undefined ? toCleanText(r.cells[identityCols.category]) : '';
    const unit = cols.unit !== undefined ? toCleanText(r.cells[cols.unit]) : '';

    const qtyPrimary = cols.quantity !== undefined ? toFiniteNumber(r.cells[cols.quantity]) : null;
    const qtyRounded = cols.roundedQuantity !== undefined ? toFiniteNumber(r.cells[cols.roundedQuantity]) : null;
    const qtyRaw = qtyPrimary !== null ? qtyPrimary : qtyRounded;

    const ucRaw = cols.unitCost !== undefined ? toFiniteNumber(r.cells[cols.unitCost]) : null;
    const totRaw = cols.totalCost !== undefined ? toFiniteNumber(r.cells[cols.totalCost]) : null;

    const matUc = cols.materialUnitCost !== undefined ? toFiniteNumber(r.cells[cols.materialUnitCost]) : null;
    const labUc = cols.laborUnitCost !== undefined ? toFiniteNumber(r.cells[cols.laborUnitCost]) : null;
    const eqUc = cols.equipmentUnitCost !== undefined ? toFiniteNumber(r.cells[cols.equipmentUnitCost]) : null;

    const matTot = cols.materialTotalCost !== undefined ? toFiniteNumber(r.cells[cols.materialTotalCost]) : null;
    const labTot = cols.laborTotalCost !== undefined ? toFiniteNumber(r.cells[cols.laborTotalCost]) : null;
    const eqTot = cols.equipmentTotalCost !== undefined ? toFiniteNumber(r.cells[cols.equipmentTotalCost]) : null;

    // Stop cleanly at the project grand total row so post-total P&L / Tax / Net Profit footer rows are never imported.
    if ((GRAND_TOTAL_STOP_RE.test(desc) || GRAND_TOTAL_STOP_RE.test(itemCode)) && items.length > 0) {
      worksheetTotal = totRaw;
      skippedNonPayableRows++;
      break;
    }

    if (!desc) continue;
    // Skip column legend rows like "(1) (2) (3)"
    if (/^\(\d+\)$/.test(desc) || /^\(\d+\)$/.test(itemCode)) {
      skippedNonPayableRows++;
      continue;
    }
    if (SUBTOTAL_SKIP_RE.test(desc)) {
      skippedNonPayableRows++;
      continue;
    }
    // Skip financial summary footer rows without a unit/qty even if no explicit grand total row preceded them
    if (!unit && (qtyRaw === null || qtyRaw === 0) && FOOTER_FINANCIAL_ROW_RE.test(desc)) {
      skippedNonPayableRows++;
      continue;
    }

    const qty = qtyRaw !== null && qtyRaw >= 0 ? qtyRaw : 0;

    // Resolve combined line total: prefer explicit combined AMOUNT/Total Cost column, then sum of component totals.
    const hasComponentTotals = matTot !== null || labTot !== null || eqTot !== null;
    const componentTotalSum =
      (matTot !== null && matTot >= 0 ? matTot : 0) +
      (labTot !== null && labTot >= 0 ? labTot : 0) +
      (eqTot !== null && eqTot >= 0 ? eqTot : 0);

    const hasComponentUnitCosts = matUc !== null || labUc !== null || eqUc !== null;
    const componentUnitCostSum =
      (matUc !== null && matUc >= 0 ? matUc : 0) +
      (labUc !== null && labUc >= 0 ? labUc : 0) +
      (eqUc !== null && eqUc >= 0 ? eqUc : 0);

    let totalCost = totRaw !== null && totRaw >= 0 ? totRaw : hasComponentTotals ? round2(componentTotalSum) : 0;
    let unitCost = ucRaw !== null && ucRaw >= 0 ? ucRaw : 0;

    if (totalCost === 0 && qty > 0) {
      if (unitCost > 0) {
        totalCost = round2(qty * unitCost);
      } else if (hasComponentUnitCosts && componentUnitCostSum > 0) {
        totalCost = round2(qty * componentUnitCostSum);
      }
    }

    if (unitCost === 0) {
      if (qty > 0 && totalCost > 0) {
        unitCost = round2(totalCost / qty);
      } else if (hasComponentUnitCosts && componentUnitCostSum > 0) {
        unitCost = round2(componentUnitCostSum);
      }
    }

    // Track section/division heading rows as active category context without importing them as payable lines
    if (qty === 0 && unitCost === 0 && totalCost === 0) {
      if (desc.length <= 140 && !/^note\b/i.test(desc)) {
        currentCategory = /^(?:for\s+)?(?:ground|grounding|neutral|phase)\s*:?$/i.test(desc) && currentCategory
          ? currentCategory.split(' › ')[0] + ' › ' + desc : desc;
      }
      skippedNonPayableRows++;
      continue;
    }

    // Guard against section/division subtotal rows that carry a subtotal amount in the AMOUNT column
    // without a unit or quantity (e.g., "I. GENERAL REQUIREMENTS" subtotal line).
    if (qty === 0 && !unit && !itemCode && totalCost > 0 && unitCost === 0) {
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
      // Preserve the source amount at workbook precision. Round the sum once.
      totalCost,
      sourceSheet: grid.sheetName,
      sourceRowNumber: r.rowNumber,
    });
  }

  return {
    items,
    skippedNonPayableRows,
    worksheetTotal,
    selectedBlockLabel: selectedBlock.superHeaderLabel,
    score: items.length > 0 ? bestCandidate.score + Math.min(items.length, 500) : 0,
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
  let bestResult: {
    sheetName: string;
    selectedBlockLabel: string | null;
    worksheetTotal?: number | null;
  items: ParsedBenchmarkItem[];
    skippedNonPayableRows: number;
    score: number;
  } | null = null;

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
        worksheetTotal: extracted.worksheetTotal,
        selectedBlockLabel: extracted.selectedBlockLabel,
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
    worksheetTotal: bestResult.worksheetTotal,
    selectedSheet: bestResult.sheetName,
    selectedBlockLabel: bestResult.selectedBlockLabel,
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

export type DirectCostResourceLayer =
  | 'PHYSICAL_MATERIAL'
  | 'LABOR'
  | 'EQUIPMENT'
  | 'INDIRECT_OVERHEAD';

export interface ClassifiedDirectCostRow extends ParsedBenchmarkItem {
  readonly resourceLayer: DirectCostResourceLayer;
  readonly classificationReason: string;
}

export interface DirectCostDiscrepancy {
  readonly severity: 'CRITICAL' | 'WARNING';
  readonly code: string;
  readonly message: string;
  readonly rowNumber?: number;
}

export interface DirectCostPreviewResult {
  readonly fileName: string;
  readonly sha256Hash: string;
  readonly detectedFormat: string;
  readonly inspectedSheets: ReadonlyArray<string>;
  readonly selectedSheet: string;
  readonly selectedBlockLabel: string | null;
  readonly worksheetTotal: number | null;
  readonly materialItems: ReadonlyArray<ClassifiedDirectCostRow>;
  readonly nonMaterialItems: ReadonlyArray<ClassifiedDirectCostRow>;
  readonly materialSubtotal: number;
  readonly laborSubtotal: number;
  readonly equipmentSubtotal: number;
  readonly indirectSubtotal: number;
  readonly totalWorkbookAmount: number;
  readonly discrepancies: ReadonlyArray<DirectCostDiscrepancy>;
  readonly hasCriticalDiscrepancy: boolean;
  readonly reconciliation?: {
    readonly benchmarkTotal: number;
    readonly awardedTotal: number;
    readonly variance: number;
    readonly matchedCount: number;
    readonly unmatchedCount: number;
  };
}

const LABOR_LINE_RE =
  /\b(labou?r(\s+only|\s+cost)?|manpower|skilled\s+worker|unskilled\s+worker|helper|foreman|mason|carpenter|electrician|plumber|welder|payroll|wages?|installation\s+labou?r|man[\s-]*days?)\b/i;
const EQUIPMENT_LINE_RE =
  /\b(equipment(\s+rental|\s+cost)?|heavy\s+equipment|excavator|backhoe|crane|bulldozer|dump\s+truck|mixer\s+rental|vibrator\s+rental|generator\s+rental|scaffolding\s+rental|plant\s+hire|machinery)\b/i;
const INDIRECT_LINE_RE =
  /\b(ocm\b|overhead|contingenc(y|ies)|contractor'?s?\s+profit|profit\s+margin|output\s+vat|value\s+added\s+tax|permits?\s+and\s+licenses?|performance\s+bond|surety\s+bond|all[\s-]*risk\s+insurance|mobilization\s*&?\s*demobilization|demobilization|project\s+supervision|site\s+management|general\s+admin)\b/i;
const LABOR_UOM_RE = /^(md|man[\s-]*day|man[\s-]*hr|man[\s-]*hour|mh|manday|manhour)s?$/i;
const EQUIP_UOM_RE = /^(eq[\s-]*hr|eq[\s-]*day|equip[\s-]*hr|mach[\s-]*hr)s?$/i;

export function classifyDirectCostResourceLayer(
  item: Pick<ParsedBenchmarkItem, 'itemCode' | 'description' | 'category' | 'unit'>
): { layer: DirectCostResourceLayer; reason: string } {
  const combined = `${item.category || ''} ${item.description || ''}`.trim();
  const unit = String(item.unit || '').trim();

  if (INDIRECT_LINE_RE.test(combined)) {
    return {
      layer: 'INDIRECT_OVERHEAD',
      reason: 'Indirect, overhead, tax, bond, or mobilization line excluded from physical procurement materials.',
    };
  }
  if (LABOR_UOM_RE.test(unit) || (LABOR_LINE_RE.test(combined) && !/\b(material|cement|rebar|steel|pipe|cable|tile|paint|concrete|sand|gravel|block)\b/i.test(combined))) {
    return {
      layer: 'LABOR',
      reason: 'Labor / manpower line separated from physical materials.',
    };
  }
  if (EQUIP_UOM_RE.test(unit) || (EQUIPMENT_LINE_RE.test(combined) && !/\b(hvac|panel|breaker|switchgear|fixture|pump|fan|unit\s+supply)\b/i.test(combined))) {
    return {
      layer: 'EQUIPMENT',
      reason: 'Equipment rental / plant cost line separated from physical materials.',
    };
  }
  return {
    layer: 'PHYSICAL_MATERIAL',
    reason: 'Direct physical construction material eligible for Procurement Benchmark & Master Materials List.',
  };
}

export async function previewContractorDirectCostBuffer(
  fileName: string,
  buffer: Buffer,
  declaredMimeType?: string,
  awardedItems?: ReadonlyArray<{ itemCode?: string | null; description: string; totalCost?: number | null }>
): Promise<DirectCostPreviewResult> {
  const parsed = await parseProcurementBenchmarkBuffer(fileName, buffer, declaredMimeType);
  const materialItems: ClassifiedDirectCostRow[] = [];
  const nonMaterialItems: ClassifiedDirectCostRow[] = [];
  const discrepancies: DirectCostDiscrepancy[] = [];

  for (const item of parsed.items) {
    const cls = classifyDirectCostResourceLayer(item);
    const classified: ClassifiedDirectCostRow = {
      ...item,
      resourceLayer: cls.layer,
      classificationReason: cls.reason,
    };
    if (cls.layer === 'PHYSICAL_MATERIAL') {
      materialItems.push(classified);
    } else {
      nonMaterialItems.push(classified);
    }

    if (item.quantity <= 0) {
      discrepancies.push({
        severity: 'CRITICAL',
        code: 'NON_POSITIVE_QTY',
        message: `Row ${item.sourceRowNumber} (${item.itemCode || item.description.slice(0, 32)}): quantity must be greater than 0.`,
        rowNumber: item.sourceRowNumber,
      });
    }
    if (item.unitCost <= 0) {
      discrepancies.push({
        severity: 'CRITICAL',
        code: 'NON_POSITIVE_UNIT_COST',
        message: `Row ${item.sourceRowNumber} (${item.itemCode || item.description.slice(0, 32)}): target unit cost must be greater than 0.`,
        rowNumber: item.sourceRowNumber,
      });
    }
    const calcTotal = round2(item.quantity * item.unitCost);
    if (Math.abs(calcTotal - round2(item.totalCost)) > 0.05) {
      discrepancies.push({
        severity: 'CRITICAL',
        code: 'LINE_MATH_MISMATCH',
        message: `Row ${item.sourceRowNumber} (${item.itemCode || item.description.slice(0, 32)}): Qty × Unit Cost (${calcTotal.toFixed(2)}) disagrees with line total (${round2(item.totalCost).toFixed(2)}).`,
        rowNumber: item.sourceRowNumber,
      });
    }
  }

  if (materialItems.length === 0) {
    discrepancies.push({
      severity: 'CRITICAL',
      code: 'NO_PHYSICAL_MATERIALS_DETECTED',
      message: 'No eligible physical material rows were detected after separating labor, equipment, and indirect items.',
    });
  }

  if (
    parsed.worksheetTotal != null &&
    Math.abs(round2(parsed.worksheetTotal) - round2(parsed.totalBenchmarkAmount)) > 0.05
  ) {
    discrepancies.push({
      severity: 'CRITICAL',
      code: 'WORKSHEET_FOOTER_MISMATCH',
      message: `Extracted rows total (${parsed.totalBenchmarkAmount.toFixed(2)}) disagrees with worksheet grand total (${parsed.worksheetTotal.toFixed(2)}).`,
    });
  }

  const materialSubtotal = round2(materialItems.reduce((s, r) => s + r.totalCost, 0));
  const laborSubtotal = round2(nonMaterialItems.filter((r) => r.resourceLayer === 'LABOR').reduce((s, r) => s + r.totalCost, 0));
  const equipmentSubtotal = round2(nonMaterialItems.filter((r) => r.resourceLayer === 'EQUIPMENT').reduce((s, r) => s + r.totalCost, 0));
  const indirectSubtotal = round2(nonMaterialItems.filter((r) => r.resourceLayer === 'INDIRECT_OVERHEAD').reduce((s, r) => s + r.totalCost, 0));

  const reconciliation =
    awardedItems && awardedItems.length > 0
      ? reconcileBenchmarkAgainstAwardedBoq(materialItems, awardedItems)
      : undefined;

  if (reconciliation && reconciliation.awardedTotal > 0 && materialSubtotal >= reconciliation.awardedTotal) {
    discrepancies.push({
      severity: 'WARNING',
      code: 'MATERIALS_EXCEED_SELLING_VALUE',
      message: `Extracted materials total (PHP ${materialSubtotal.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) meets or exceeds the Awarded Contract selling value (PHP ${reconciliation.awardedTotal.toLocaleString('en-PH', { minimumFractionDigits: 2 })}). Verify that selling prices were not uploaded as direct costs.`,
    });
  }

  return {
    fileName,
    sha256Hash: parsed.sha256Hash,
    detectedFormat: parsed.detectedFormat,
    inspectedSheets: parsed.inspectedSheets,
    selectedSheet: parsed.selectedSheet,
    selectedBlockLabel: parsed.selectedBlockLabel,
    worksheetTotal: parsed.worksheetTotal ?? null,
    materialItems,
    nonMaterialItems,
    materialSubtotal,
    laborSubtotal,
    equipmentSubtotal,
    indirectSubtotal,
    totalWorkbookAmount: parsed.totalBenchmarkAmount,
    discrepancies,
    hasCriticalDiscrepancy: discrepancies.some((d) => d.severity === 'CRITICAL'),
    reconciliation,
  };
}
