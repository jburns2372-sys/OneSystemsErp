/**
 * Awarded BOQ Calculation, Formula Verification & Independent Contract Reconciliation Engine.
 *
 * Business Rule:
 * An Awarded Contract BOQ is already approved for project implementation. The ERP must NOT require
 * manual item-by-item acceptance or reapproval of each imported BOQ row. Instead, it must:
 *  1. Automatically classify rows (priced pay items vs headings, subheadings, notes, subtotals,
 *     grand totals, and price components such as VAT/discounts/provisional sums).
 *  2. Verify pay-item arithmetic (Quantity x Unit Price = Line Amount, plus DPWH Direct/Indirect
 *     columns when present) without silently altering any original source value.
 *  3. Safely verify Excel formulas (including SUM, ROUND, arithmetic operators, ranges, and
 *     cross-sheet references) and detect broken references, formula errors, circular references,
 *     unsupported syntax, and cached-vs-recalculated mismatches.
 *  4. Reconcile the independently recalculated grand total strictly against the authoritative
 *     Official Awarded Contract Amount (never using the workbook grand total as both the
 *     recalculated value and the independent awarded-contract reference).
 *  5. Never assume tax rates, never invent contract amounts, and never auto-post spending,
 *     procurement, payment, or variation transactions.
 */

export type AwardedBoqRowClassification =
  | 'PAY_ITEM'
  | 'HEADING'
  | 'SUBHEADING'
  | 'NOTE'
  | 'SUBTOTAL'
  | 'GRAND_TOTAL'
  | 'PRICE_COMPONENT'
  | 'NEGOTIATED_CONTRACT'
  | 'HEADER_META';

export type AwardedBoqDiscrepancyCode =
  | 'LINE_CALCULATION_MISMATCH'
  | 'FORMULA_SYNTAX_ERROR'
  | 'FORMULA_ERROR_VALUE'
  | 'FORMULA_BROKEN_REFERENCE'
  | 'FORMULA_CIRCULAR_REFERENCE'
  | 'FORMULA_UNSUPPORTED'
  | 'FORMULA_EXTERNAL_REF_UNRESOLVED'
  | 'FORMULA_CACHED_VALUE_MISMATCH'
  | 'SUBTOTAL_MISMATCH'
  | 'GRAND_TOTAL_MISMATCH'
  | 'MISSING_PAYABLE_VALUE'
  | 'CONTRACT_TOTAL_MISMATCH';

export interface AwardedBoqDiscrepancy {
  readonly code: AwardedBoqDiscrepancyCode;
  readonly severity: 'BLOCKING' | 'WARNING';
  readonly item: string;
  readonly worksheet: string;
  readonly cellRef: string;
  readonly expectedValue: number | string | null;
  readonly actualValue: number | string | null;
  readonly difference: number | null;
  readonly formulaText: string | null;
  readonly message: string;
}

export interface AwardedBoqPriceComponent {
  readonly label: string;
  readonly worksheet: string;
  readonly cellRef: string;
  readonly amount: number;
  readonly formulaText: string | null;
}

export interface ClassifiedAwardedBoqRow {
  readonly worksheet: string;
  readonly rowNumber: number;
  readonly classification: AwardedBoqRowClassification;
  readonly itemCode: string | null;
  readonly description: string;
  readonly unit: string | null;
  readonly quantity: number | null;
  readonly unitPrice: number | null;
  readonly directCost: number | null;
  readonly indirectCost: number | null;
  readonly lineAmount: number | null;
  readonly recalculatedAmount: number | null;
  readonly formulaText: string | null;
  readonly cellRef: string;
  readonly hasDiscrepancy: boolean;
}

export type AwardedBoqReconciliationStatus =
  | 'VERIFIED_MATCH'
  | 'CONTRACT_AMOUNT_REQUIRED'
  | 'DISCREPANCY_FOUND';

export type AwardedBoqOutcomeCategory =
  | 'BOQ_VERIFIED'
  | 'CALCULATION_FORMULA_DISCREPANCY'
  | 'CONTRACT_TOTAL_MISMATCH'
  | 'OFFICIAL_CONTRACT_AMOUNT_REQUIRED'
  | 'UNABLE_TO_VERIFY';

export type WorkbookWorksheetRole =
  | 'PRIMARY_BOQ'
  | 'DETAILED_BOQ'
  | 'PROGRAM_OF_WORKS'
  | 'DUPA_COST_ANALYSIS'
  | 'SCHEDULE'
  | 'CASH_FLOW'
  | 'SUPPORTING_INFO'
  | 'HIDDEN_EXCLUDED';

export interface ClassifiedWorkbookWorksheet {
  readonly sheetName: string;
  readonly role: WorkbookWorksheetRole;
  readonly visibility?: 'visible' | 'hidden' | 'veryHidden';
  readonly includedInBoqTotal: boolean;
  readonly reason: string;
  readonly rowCount?: number;
  readonly hiddenRowCount?: number;
  readonly pricedItemCount?: number;
  readonly directCostTotal?: number | null;
  readonly formulaCount?: number;
  readonly externalRefCount?: number;
  readonly summaryNote?: string | null;
}

export interface AwardedBoqFinancialSummary {
  readonly generalRequirementsSubtotal: number | null;
  readonly directWorksSubtotal: number | null;
  readonly estimatedDirectCost: number | null;
  readonly indirectWorksTotal: number | null;
  readonly calculatedTotalCost: number | null;
  readonly workbookNegotiatedContractAmount: number | null;
  readonly workbookNegotiatedContractLabel: string | null;
  readonly workbookNegotiatedContractCellRef: string | null;
  readonly negotiatedVariance: number | null;
  readonly consolidatedSheetName: string | null;
  readonly consolidatedPayItemCount: number;
  readonly consolidatedDirectCost: number | null;
  readonly detailedSheetName: string | null;
  readonly detailedPayItemCount: number;
  readonly detailedDirectCost: number | null;
  readonly consolidatedVsDetailedDiff: number | null;
  readonly externalWorkbookLinkCount: number;
  readonly visibleWorksheetCount: number;
  readonly hiddenWorksheetCount: number;
  readonly totalWorkbookFormulas: number;
  readonly primaryBoqFormulasChecked: number;
  readonly primaryBoqFormulasValid: number;
  readonly externalRefFormulaCount: number;
  readonly hiddenSheetFormulaCount: number;
}

export interface AwardedBoqVerificationReport {
  readonly status: AwardedBoqReconciliationStatus;
  readonly outcomeCategory: AwardedBoqOutcomeCategory;
  readonly outcomeLabel: string;
  readonly unableToVerifyReason: string | null;
  readonly headline: string;
  readonly calculationCheck: 'PASS' | 'FAIL' | 'NOT_EVALUATED';
  readonly formulaCheck: 'PASS' | 'FAIL' | 'NO_FORMULAS' | 'NOT_EVALUATED' | 'VERIFIED_WITH_WARNINGS';
  readonly officialAwardedContractAmount: number | null;
  readonly workbookStatedGrandTotal: number | null;
  readonly recalculatedTotal: number;
  readonly variance: number | null;
  readonly roundingDecimals: number;
  readonly counts: {
    readonly totalRows: number;
    readonly payItems: number;
    readonly headingsAndNotes: number;
    readonly subtotals: number;
    readonly grandTotals: number;
    readonly priceComponents: number;
    readonly totalFormulasChecked: number;
    readonly validFormulas: number;
    readonly brokenFormulas: number;
    readonly cachedValueMismatches: number;
    readonly unsupportedFormulas: number;
    readonly externalRefFormulas?: number;
    readonly hiddenSheetFormulas?: number;
    readonly discrepancies: number;
  };
  readonly worksheetRoles?: ReadonlyArray<ClassifiedWorkbookWorksheet>;
  readonly financialSummary?: AwardedBoqFinancialSummary | null;
  readonly priceComponents: ReadonlyArray<AwardedBoqPriceComponent>;
  readonly discrepancies: ReadonlyArray<AwardedBoqDiscrepancy>;
  readonly classifiedRows: ReadonlyArray<ClassifiedAwardedBoqRow>;
  readonly detailedClassifiedRows?: ReadonlyArray<ClassifiedAwardedBoqRow>;
}

export interface ReconcilerGridCell {
  readonly colNumber: number;
  readonly cellRef: string;
  readonly text: string;
  readonly numOrText: string | number | null;
  readonly formula: string | null;
}

export interface ReconcilerGridRow {
  readonly rowNumber: number;
  readonly hidden?: boolean;
  readonly cells: ReadonlyArray<ReconcilerGridCell>;
}

export interface ReconcilerMergeRange {
  readonly startRow: number;
  readonly endRow: number;
  readonly startCol: number;
  readonly endCol: number;
}

export interface ReconcilerWorksheetInput {
  readonly sheetName: string;
  readonly visibility?: 'visible' | 'hidden' | 'veryHidden';
  readonly isHidden?: boolean;
  readonly mergedRanges?: ReadonlyArray<ReconcilerMergeRange>;
  readonly rows: ReadonlyArray<ReconcilerGridRow>;
}

export const MSG_VERIFIED_MATCH = 'BOQ Verified — Total Matches Awarded Contract.';
export const MSG_CONTRACT_AMOUNT_REQUIRED = 'Awarded contract amount required to complete reconciliation';

const EXCEL_ERROR_REGEX = /^#(REF!|VALUE!|DIV\/0!|NAME\?|N\/A|NUM!|NULL!|CALC!|SPILL!)$/i;
const NEGOTIATED_CONTRACT_LABEL_REGEX =
  /\b(final\s+negotiated\s+con(?:t)?ract|negotiated\s+con(?:t)?ract(?:\s+(?:amount|price|cost))?|awarded\s+negotiated\s+(?:amount|price|contract))\b/i;
const GRAND_TOTAL_LABEL_REGEX =
  /\b(grand\s+total|total\s+project\s+cost|total\s+contract\s+(?:amount|price|cost)|total\s+bid\s+(?:amount|price)|overall\s+total|net\s+contract\s+amount|contract\s+grand\s+total|total\s+estimated\s+cost|total\s+cost)\b/i;
const SUBTOTAL_LABEL_REGEX =
  /^(sub[\s-]?total\b|total\s+(?:for\s+|of\s+|part\b|division\b|section\b|phase\b|direct\s+cost|indirect\s+cost|mark-?ups?\b|items?\b|page\b|carried|brought)|est(?:i)?mated\s+direct\s+cost\b|total$)/i;
const PRICE_COMPONENT_LABEL_REGEX =
  /\b(vat|value[\s-]added\s+tax|e-?vat|output\s+tax|discount|less\s*:|provisional\s+sum|contingency|contingencies|escalation|price\s+adjustment|add\s*:|mobilization|demobilization|\bocm\b|overhead|contractor'?s?\s+profit|profit\s*\(\d)\b/i;
const NON_PAYABLE_NOTE_VALUE_REGEX =
  /^(by\s+client|by\s+owner|included|incl\.?|excluded|excl\.?|n\/a|not\s+applicable|not\s+included|for\s+reference|see\s+note|waived|free\s+of\s+charge|foc|tbd|existing|others?)$/i;
const DESCRIPTIVE_IN_WORDS_NOTE_REGEX =
  /^(unit\s+(?:bid\s+)?price\s+in\s+words|amount\s+in\s+words|total\s+in\s+words)\s*:/i;
const ROMAN_OR_PART_HEADING_REGEX =
  /^([IVXLCDM]{1,6}\.?|[A-Z]\.|PART\s+[A-Z0-9]+|DIV(?:ISION)?\.?\s*[A-Z0-9]+|SECTION\s+[A-Z0-9]+|ITEM\s+[A-Z0-9]+(?:\.[0-9]+)?)$/i;

/**
 * Classifies a worksheet's actual purpose inside a multi-sheet project workbook so ONLY
 * primary BOQ worksheet(s) contribute payable items and totals to BOQ reconciliation,
 * while Detailed Estimates, POW, DUPA, Schedule, Cash Flow, Supporting, and Hidden sheets
 * retain their distinct roles without double-counting.
 */
export function classifyWorkbookWorksheetRole(
  sheetName: string,
  allSheetNames: ReadonlyArray<string>,
  meta?: {
    readonly visibility?: 'visible' | 'hidden' | 'veryHidden';
    readonly isHidden?: boolean;
  }
): ClassifiedWorkbookWorksheet {
  const raw = String(sheetName ?? '').trim();
  const visibility = meta?.visibility ?? (meta?.isHidden ? 'hidden' : 'visible');
  if (meta?.isHidden || visibility === 'hidden' || visibility === 'veryHidden') {
    return {
      sheetName: raw,
      role: 'HIDDEN_EXCLUDED',
      visibility,
      includedInBoqTotal: false,
      reason: 'Hidden worksheet excluded from active financial consolidation and contract totals',
    };
  }

  const normRaw = raw.replace(/_/g, ' ');
  const singleSheet = allSheetNames.length <= 1;

  if (/\bdupa(?:\s*\d+|\b)|\b(detailed\s+unit\s+price|unit\s+price\s+analysis|unit\s+rate\s+analysis)\b/i.test(normRaw)) {
    return {
      sheetName: raw,
      role: 'DUPA_COST_ANALYSIS',
      visibility,
      includedInBoqTotal: false,
      reason: 'Detailed unit price / cost analysis sheet (supporting derivation, excluded from BOQ grand total)',
    };
  }
  if (/\b(program\s+of\s+works|\bpow\b)\b/i.test(normRaw) && !/\b(bill\s+of\s+quantities|\bboq\b)\b/i.test(normRaw)) {
    return {
      sheetName: raw,
      role: 'PROGRAM_OF_WORKS',
      visibility,
      includedInBoqTotal: false,
      reason: 'Program of Works / ABC summary sheet (derived summary, excluded from BOQ pay-item summation)',
    };
  }
  if (/\b(cash\s*flow|financial\s+projection|quarterly\s+cash)\b/i.test(normRaw)) {
    return {
      sheetName: raw,
      role: 'CASH_FLOW',
      visibility,
      includedInBoqTotal: false,
      reason: 'Cash flow / financial projection sheet (excluded from BOQ grand total)',
    };
  }
  if (
    /\b(bill\s+of\s+quantities|\bboq\b|awarded\s+boq|pay\s+items|contract\s+boq|schedule\s+of\s+(?:prices|values|rates)|(?:price|pricing|bid)\s+schedule)\b/i.test(
      normRaw
    )
  ) {
    return {
      sheetName: raw,
      role: 'PRIMARY_BOQ',
      visibility,
      includedInBoqTotal: true,
      reason: 'Primary Consolidated Bill of Quantities / Schedule of Prices worksheet',
    };
  }
  if (/\b(pert|cpm|gantt|s-?curve|manpower|equipment\s+sched|schedule|sched\b|timeline|bar\s+chart)\b/i.test(normRaw)) {
    return {
      sheetName: raw,
      role: 'SCHEDULE',
      visibility,
      includedInBoqTotal: false,
      reason: 'Project schedule / S-curve / manpower plan sheet (excluded from BOQ grand total)',
    };
  }

  const workbookHasExplicitBoq =
    !singleSheet &&
    allSheetNames.some((n) =>
      /\b(bill\s+of\s+quantities|\bboq\b|awarded\s+boq|pay\s+items|schedule\s+of\s+(?:prices|values|rates)|(?:price|pricing|bid)\s+schedule)\b/i.test(
        String(n).replace(/_/g, ' ')
      )
    );

  if (/\b(detailed\s+estimates?|detail(?:ed)?\s+boq|itemized\s+(?:boq|estimate))\b/i.test(raw)) {
    if (workbookHasExplicitBoq) {
      return {
        sheetName: raw,
        role: 'DETAILED_BOQ',
        visibility,
        includedInBoqTotal: false,
        reason: 'Detailed Estimates / itemized BOQ breakdown (cross-reconciled with Consolidated BOQ without double-counting)',
      };
    }
    return {
      sheetName: raw,
      role: 'PRIMARY_BOQ',
      visibility,
      includedInBoqTotal: true,
      reason: 'Detailed Estimates primary BOQ worksheet',
    };
  }

  if (!singleSheet && /\b(summary|cover|abc|approved\s+budget|general\s+notes|notes|reference|appendix|index|instructions|materials\s+list|training|maintenance)\b/i.test(raw)) {
    return {
      sheetName: raw,
      role: 'SUPPORTING_INFO',
      visibility,
      includedInBoqTotal: false,
      reason: 'Supporting project reference / cost breakdown sheet (excluded from BOQ grand total)',
    };
  }

  if (workbookHasExplicitBoq) {
    return {
      sheetName: raw,
      role: 'SUPPORTING_INFO',
      visibility,
      includedInBoqTotal: false,
      reason: 'Companion worksheet alongside explicit Bill of Quantities sheet',
    };
  }

  return {
    sheetName: raw,
    role: 'PRIMARY_BOQ',
    visibility,
    includedInBoqTotal: true,
    reason: singleSheet ? 'Single-worksheet BOQ workbook' : 'Primary BOQ worksheet',
  };
}

export function roundCurrency(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Math.sign(value) * 1e-12) * factor) / factor;
}

export function parseNumericStrictOrNull(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed === '--') return null;
  if (EXCEL_ERROR_REGEX.test(trimmed)) return null;
  // Support accounting parentheses e.g. "(1,250.00)" -> -1250
  const isParenNeg = /^\([\s₱$,0-9.]+\)$/.test(trimmed);
  const cleaned = trimmed.replace(/[₱$,()\s]/g, '');
  if (!cleaned || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isParenNeg ? -num : num;
}

function normalizeSheetKey(name: string): string {
  return name.trim().replace(/^'+|'+$/g, '').replace(/''/g, "'").toLowerCase();
}

function colLettersToNumber(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    const c = letters.charCodeAt(i);
    const u = c >= 97 && c <= 122 ? c - 32 : c;
    if (u < 65 || u > 90) return 0;
    num = num * 26 + (u - 64);
  }
  return num;
}

function colNumberToLetters(colNumber: number): string {
  let n = colNumber;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function parseA1Ref(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Za-z]{1,4})\$?(\d{1,7})$/.exec(ref.trim());
  if (!m) return null;
  const col = colLettersToNumber(m[1]);
  const row = Number.parseInt(m[2], 10);
  if (!col || !Number.isFinite(row) || row <= 0) return null;
  return { col, row };
}

/**
 * Classifies a parsed row into a structured Awarded BOQ role so headings, subheadings,
 * notes, multi-row headers, and summary lines are NEVER falsely flagged as missing quantity/price.
 */
export function classifyAwardedBoqRow(input: {
  itemCode?: string | null;
  description?: string | null;
  unit?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
  lineAmount?: number | null;
  rawTextValues?: ReadonlyArray<string>;
  hasFormula?: boolean;
  amountFormula?: string | null;
  isSummaryZone?: boolean;
  isParentGroupOfNextRow?: boolean;
}): AwardedBoqRowClassification {
  const itemCode = String(input.itemCode ?? '').trim();
  const desc = String(input.description ?? '').replace(/\s+/g, ' ').trim();
  const unit = String(input.unit ?? '').trim();
  const combined = `${itemCode} ${desc}`.replace(/\s+/g, ' ').trim();
  const rawTexts = (input.rawTextValues ?? []).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const amtFormula = String(input.amountFormula ?? '').trim().toUpperCase();

  // 1. Multi-row header / numbering / legend rows like "(1) (2) (3) (4) (5a-1) (5a) = E+F+G (6) = D×M"
  //    or single-cell column legend rows such as "(2)"
  const isParenLegendCell = (t: string): boolean => /^\(\d+[a-z]?(?:-\d+)?\)(?:\s*=\s*.+)?$/i.test(t);
  if (
    (desc && isParenLegendCell(desc) && (!itemCode || isParenLegendCell(itemCode)) && (!unit || isParenLegendCell(unit))) ||
    (rawTexts.length > 0 &&
      (rawTexts.every((t) => /^\(\d+\)$/.test(t) || /^[\[\]()0-9+*xX/\-\s]+$/.test(t)) ||
        (rawTexts.length >= 2 && rawTexts.filter(isParenLegendCell).length >= Math.ceil(rawTexts.length * 0.65))))
  ) {
    return 'HEADER_META';
  }
  if (/^(direct\s+cost|indirect\s+cost|mark-?ups?\s+in\s+percent|project|location|subject)$/i.test(desc) && input.quantity === null && input.unitPrice === null && input.lineAmount === null) {
    return 'HEADER_META';
  }

  // 1b. Workbook-stated Negotiated Contract line (e.g. "FINAL NEGOTIATED CONTRACT" / "FINAL NEGOTIATED CONRACT")
  if (
    (NEGOTIATED_CONTRACT_LABEL_REGEX.test(combined) || rawTexts.some((t) => NEGOTIATED_CONTRACT_LABEL_REGEX.test(t))) &&
    input.quantity === null &&
    input.unitPrice === null
  ) {
    return 'NEGOTIATED_CONTRACT';
  }

  // 2. Subtotal BEFORE Grand Total / Price Component so "Sub-Total Indirect Works", "Total Markup (=SUM(...))",
  //    and "ESTIMATED DIRECT COST" / "ESTMATED DIRECT COST" are never double-counted.
  if (
    ((SUBTOTAL_LABEL_REGEX.test(desc) || SUBTOTAL_LABEL_REGEX.test(combined)) && input.quantity === null) ||
    (/^=\s*(?:SUM|SUBTOTAL)\s*\(/i.test(amtFormula) &&
      input.quantity === null &&
      input.unitPrice === null &&
      !GRAND_TOTAL_LABEL_REGEX.test(combined) &&
      !PRICE_COMPONENT_LABEL_REGEX.test(combined))
  ) {
    return 'SUBTOTAL';
  }

  // 2b. Grand Total / Total Cost (explicit label when quantity is absent)
  if (
    (GRAND_TOTAL_LABEL_REGEX.test(combined) || rawTexts.some((t) => GRAND_TOTAL_LABEL_REGEX.test(t))) &&
    input.quantity === null
  ) {
    return 'GRAND_TOTAL';
  }

  // 3. Price components (Mobilization/Demobilization, OCM, Profit, VAT, Discounts, Provisional Sums, Contingencies)
  //    when not a qty*rate pay item
  if (
    (PRICE_COMPONENT_LABEL_REGEX.test(combined) || rawTexts.some((t) => PRICE_COMPONENT_LABEL_REGEX.test(t))) &&
    input.quantity === null &&
    input.unitPrice === null &&
    (input.lineAmount !== null || input.hasFormula)
  ) {
    return 'PRICE_COMPONENT';
  }

  // 4. Explicit non-payable contractual annotation ("By Client", "Included", "Excluded", "N/A")
  // or DPWH "Unit Bid Price in Words: ..." descriptive sub-line
  if (
    (input.unitPrice === null || input.unitPrice === undefined) &&
    (input.lineAmount === null || input.lineAmount === undefined) &&
    (rawTexts.some((t) => NON_PAYABLE_NOTE_VALUE_REGEX.test(t) || DESCRIPTIVE_IN_WORDS_NOTE_REGEX.test(t)) ||
      DESCRIPTIVE_IN_WORDS_NOTE_REGEX.test(desc))
  ) {
    return 'NOTE';
  }

  // 4b. Parent group heading row that carries a summary quantity/unit (e.g. "2.5 | Installation of Fans | 1 | lot")
  //     without unit price or amount immediately before its itemized children ("2.5.1", "2.5.2", ...)
  if (
    input.isParentGroupOfNextRow &&
    (input.unitPrice === null || input.unitPrice === undefined) &&
    (input.lineAmount === null || input.lineAmount === undefined)
  ) {
    return 'SUBHEADING';
  }

  // 5. Priced Pay Item (has quantity, unitPrice, or lineAmount)
  const hasAnyPayNumber =
    (input.quantity !== null && input.quantity !== undefined) ||
    (input.unitPrice !== null && input.unitPrice !== undefined) ||
    (input.lineAmount !== null && input.lineAmount !== undefined);

  if (hasAnyPayNumber) {
    return 'PAY_ITEM';
  }

  // 6. Headings / Subheadings / Descriptive Notes without payable numbers
  if (itemCode && ROMAN_OR_PART_HEADING_REGEX.test(itemCode) && !unit) {
    return 'HEADING';
  }
  if (desc && !unit) {
    const isAllCapsHeading = desc.length >= 3 && desc === desc.toUpperCase() && /[A-Z]/.test(desc);
    if (isAllCapsHeading) {
      return itemCode ? 'HEADING' : 'SUBHEADING';
    }
    return 'NOTE';
  }

  return 'NOTE';
}

// ---------------------------------------------------------------------------
// Safe Excel Formula Recursive-Descent Evaluator (NO eval / NO Function)
// ---------------------------------------------------------------------------

interface IndexedCell {
  readonly sheetKey: string;
  readonly sheetName: string;
  readonly cellRef: string;
  readonly col: number;
  readonly row: number;
  readonly cachedNum: number | null;
  readonly rawText: string;
  readonly formula: string | null;
}

type EvalResult =
  | {
      readonly ok: true;
      readonly value: number;
      readonly kind?: 'number' | 'string' | 'array';
      readonly textValue?: string;
      readonly arrayValues?: ReadonlyArray<number>;
    }
  | {
      readonly ok: false;
      readonly code:
        | 'FORMULA_SYNTAX_ERROR'
        | 'FORMULA_ERROR_VALUE'
        | 'FORMULA_BROKEN_REFERENCE'
        | 'FORMULA_CIRCULAR_REFERENCE'
        | 'FORMULA_UNSUPPORTED'
        | 'FORMULA_EXTERNAL_REF_UNRESOLVED';
      readonly message: string;
    };

type FormulaToken =
  | { readonly type: 'NUMBER'; readonly value: number }
  | { readonly type: 'STRING'; readonly value: string }
  | { readonly type: 'REF'; readonly sheet: string | null; readonly ref: string }
  | { readonly type: 'RANGE'; readonly sheet: string | null; readonly start: string; readonly end: string }
  | { readonly type: 'IDENT'; readonly value: string }
  | { readonly type: 'ERROR'; readonly value: string }
  | { readonly type: 'OP'; readonly value: string }
  | { readonly type: 'LPAREN' }
  | { readonly type: 'RPAREN' }
  | { readonly type: 'COMMA' };

function tokenizeFormula(rawFormula: string): { ok: true; tokens: FormulaToken[] } | { ok: false; code: 'FORMULA_SYNTAX_ERROR' | 'FORMULA_ERROR_VALUE' | 'FORMULA_EXTERNAL_REF_UNRESOLVED'; message: string } {
  const src = rawFormula.trim().replace(/^=/, '').trim();
  const tokens: FormulaToken[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Excel error literal e.g. #REF!, #DIV/0!, #VALUE!, #N/A, #NAME?
    if (ch === '#') {
      const m = /^#(?:REF!|VALUE!|DIV\/0!|NAME\?|N\/A|NUM!|NULL!|CALC!|SPILL!)/i.exec(src.slice(i));
      if (m) {
        tokens.push({ type: 'ERROR', value: m[0].toUpperCase() });
        i += m[0].length;
        continue;
      }
      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Invalid error token near "${src.slice(i, i + 12)}"` };
    }

    // Quoted string literal "..."
    if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < src.length) {
        if (src[j] === '"' && src[j + 1] === '"') {
          str += '"';
          j += 2;
        } else if (src[j] === '"') {
          break;
        } else {
          str += src[j++];
        }
      }
      if (j >= src.length) {
        return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Unterminated string literal in formula' };
      }
      tokens.push({ type: 'STRING', value: str });
      i = j + 1;
      continue;
    }

    // Quoted cross-sheet reference: 'Sheet Name'!A1 or 'Sheet Name'!A1:B10
    if (ch === "'") {
      let j = i + 1;
      let sheetName = '';
      while (j < src.length) {
        if (src[j] === "'" && src[j + 1] === "'") {
          sheetName += "'";
          j += 2;
        } else if (src[j] === "'") {
          break;
        } else {
          sheetName += src[j++];
        }
      }
      if (j >= src.length || src[j + 1] !== '!') {
        return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Malformed quoted sheet reference near "${src.slice(i, i + 24)}"` };
      }
      if (/^\[\d+\]/.test(sheetName)) {
        return {
          ok: false,
          code: 'FORMULA_EXTERNAL_REF_UNRESOLVED',
          message: `External workbook link "${sheetName}" cannot be independently verified without the linked external workbook (cached value preserved; external link not fetched).`,
        };
      }
      const afterBang = src.slice(j + 2);
      const rangeMatch = /^(\$?[A-Za-z]{1,4}\$?\d{1,7}):(\$?[A-Za-z]{1,4}\$?\d{1,7})/.exec(afterBang);
      if (rangeMatch) {
        tokens.push({ type: 'RANGE', sheet: sheetName, start: rangeMatch[1], end: rangeMatch[2] });
        i = j + 2 + rangeMatch[0].length;
        continue;
      }
      const refMatch = /^(\$?[A-Za-z]{1,4}\$?\d{1,7})/.exec(afterBang);
      if (refMatch) {
        tokens.push({ type: 'REF', sheet: sheetName, ref: refMatch[1] });
        i = j + 2 + refMatch[0].length;
        continue;
      }
      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Invalid cell reference after sheet "${sheetName}!"` };
    }

    // Number literal
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) {
        return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Invalid number near "${src.slice(i, i + 12)}"` };
      }
      tokens.push({ type: 'NUMBER', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }

    // Unquoted cross-sheet reference, range, cell ref, or function/identifier
    if (/[A-Za-z_$]/.test(ch)) {
      const rest = src.slice(i);

      // External workbook reference [1]Sheet!A1 -> unresolved external link (never fetched/executed)
      if (rest.startsWith('[')) {
        return {
          ok: false,
          code: 'FORMULA_EXTERNAL_REF_UNRESOLVED',
          message: 'External workbook link cannot be independently verified without the linked external workbook (cached value preserved; external link not fetched).',
        };
      }

      // Unquoted Sheet!A1:B2 or Sheet!A1
      const crossRange = /^([A-Za-z0-9_.\s-]+)!(\$?[A-Za-z]{1,4}\$?\d{1,7}):(\$?[A-Za-z]{1,4}\$?\d{1,7})/.exec(rest);
      if (crossRange && !crossRange[1].includes(' ')) {
        tokens.push({ type: 'RANGE', sheet: crossRange[1], start: crossRange[2], end: crossRange[3] });
        i += crossRange[0].length;
        continue;
      }
      const crossRef = /^([A-Za-z0-9_.]+)!(\$?[A-Za-z]{1,4}\$?\d{1,7})/.exec(rest);
      if (crossRef) {
        tokens.push({ type: 'REF', sheet: crossRef[1], ref: crossRef[2] });
        i += crossRef[0].length;
        continue;
      }

      // Local range A1:B10
      const localRange = /^(\$?[A-Za-z]{1,4}\$?\d{1,7}):(\$?[A-Za-z]{1,4}\$?\d{1,7})/.exec(rest);
      if (localRange) {
        tokens.push({ type: 'RANGE', sheet: null, start: localRange[1], end: localRange[2] });
        i += localRange[0].length;
        continue;
      }

      // Function name (followed by '(')
      const fnMatch = /^([A-Za-z_][A-Za-z0-9_.]*)(?=\s*\()/.exec(rest);
      if (fnMatch) {
        tokens.push({ type: 'IDENT', value: fnMatch[1].toUpperCase() });
        i += fnMatch[1].length;
        continue;
      }

      // Local cell reference A1 / $A$1
      const localRef = /^(\$?[A-Za-z]{1,4}\$?\d{1,7})(?![A-Za-z0-9_])/.exec(rest);
      if (localRef) {
        tokens.push({ type: 'REF', sheet: null, ref: localRef[1] });
        i += localRef[1].length;
        continue;
      }

      // Named identifier (TRUE / FALSE / unknown name)
      const ident = /^([A-Za-z_][A-Za-z0-9_.]*)/.exec(rest);
      if (ident) {
        tokens.push({ type: 'IDENT', value: ident[1].toUpperCase() });
        i += ident[1].length;
        continue;
      }
    }

    if (ch === '[') {
      return {
        ok: false,
        code: 'FORMULA_EXTERNAL_REF_UNRESOLVED',
        message: 'External workbook link cannot be independently verified without the linked external workbook (cached value preserved; external link not fetched).',
      };
    }
    if (ch === '(') { tokens.push({ type: 'LPAREN' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'RPAREN' }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'COMMA' }); i++; continue; }

    // Two-character comparison operators
    const two = src.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }
    if ('+-*/^%=<>&'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Unexpected character "${ch}" in formula` };
  }

  return { ok: true, tokens };
}

class WorkbookFormulaEvaluator {
  private readonly sheetCells = new Map<string, Map<string, IndexedCell>>();
  private readonly sheetNames = new Map<string, string>();
  private readonly memo = new Map<string, EvalResult>();
  private readonly visiting = new Set<string>();

  constructor(sheets: ReadonlyArray<ReconcilerWorksheetInput>) {
    for (const s of sheets) {
      const sk = normalizeSheetKey(s.sheetName);
      this.sheetNames.set(sk, s.sheetName);
      const cellMap = new Map<string, IndexedCell>();
      for (const r of s.rows) {
        for (const c of r.cells) {
          const refKey = c.cellRef.toUpperCase();
          cellMap.set(refKey, {
            sheetKey: sk,
            sheetName: s.sheetName,
            cellRef: refKey,
            col: c.colNumber,
            row: r.rowNumber,
            cachedNum: parseNumericStrictOrNull(c.numOrText ?? c.text),
            rawText: String(c.text ?? '').trim(),
            formula: c.formula,
          });
        }
      }
      this.sheetCells.set(sk, cellMap);
    }
  }

  evaluateCell(sheetName: string, cellRef: string): EvalResult {
    const sk = normalizeSheetKey(sheetName);
    const refKey = cellRef.replace(/\$/g, '').toUpperCase();
    const memoKey = `${sk}!${refKey}`;

    const cached = this.memo.get(memoKey);
    if (cached) return cached;

    if (this.visiting.has(memoKey)) {
      return {
        ok: false,
        code: 'FORMULA_CIRCULAR_REFERENCE',
        message: `Circular reference detected at ${sheetName}!${refKey}`,
      };
    }

    const sheetMap = this.sheetCells.get(sk);
    if (!sheetMap) {
      return {
        ok: false,
        code: 'FORMULA_BROKEN_REFERENCE',
        message: `Referenced worksheet "${sheetName}" does not exist in workbook`,
      };
    }

    const cell = sheetMap.get(refKey);
    if (!cell) {
      // Standard Excel behavior: empty cell in arithmetic evaluates to 0
      return { ok: true, value: 0 };
    }

    if (EXCEL_ERROR_REGEX.test(cell.rawText)) {
      const err: EvalResult = {
        ok: false,
        code: cell.rawText.toUpperCase() === '#REF!' ? 'FORMULA_BROKEN_REFERENCE' : 'FORMULA_ERROR_VALUE',
        message: `Cell ${cell.sheetName}!${refKey} contains Excel error value ${cell.rawText}`,
      };
      this.memo.set(memoKey, err);
      return err;
    }

    if (!cell.formula) {
      const res: EvalResult =
        cell.cachedNum !== null
          ? { ok: true, kind: 'number', value: cell.cachedNum }
          : cell.rawText
            ? { ok: true, kind: 'string', value: 0, textValue: cell.rawText }
            : { ok: true, kind: 'number', value: 0 };
      this.memo.set(memoKey, res);
      return res;
    }

    this.visiting.add(memoKey);
    const res = this.evaluateFormulaString(cell.sheetName, cell.formula, cell.row);
    this.visiting.delete(memoKey);
    this.memo.set(memoKey, res);
    return res;
  }

  evaluateFormulaString(currentSheetName: string, rawFormula: string, currentRowNumber = 1): EvalResult {
    const tokRes = tokenizeFormula(rawFormula);
    if ('code' in tokRes) {
      return { ok: false, code: tokRes.code, message: tokRes.message };
    }
    const tokens = tokRes.tokens;
    if (tokens.length === 0) {
      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Empty formula expression' };
    }

    let pos = 0;
    const peek = (): FormulaToken | undefined => tokens[pos];
    const next = (): FormulaToken | undefined => tokens[pos++];

    const toExcelString = (ev: Extract<EvalResult, { ok: true }>): string =>
      ev.kind === 'string' ? (ev.textValue ?? '') : String(ev.value);

    const resolveRangeNumbers = (
      sheet: string | null,
      startRef: string,
      endRef: string,
      positional = false
    ): { ok: true; values: number[] } | { ok: false; err: EvalResult } => {
      const targetSheet = sheet ?? currentSheetName;
      const sk = normalizeSheetKey(targetSheet);
      if (!this.sheetCells.has(sk)) {
        return {
          ok: false,
          err: {
            ok: false,
            code: 'FORMULA_BROKEN_REFERENCE',
            message: `Worksheet "${targetSheet}" referenced in ${startRef}:${endRef} does not exist`,
          },
        };
      }
      const sPos = parseA1Ref(startRef);
      const ePos = parseA1Ref(endRef);
      if (!sPos || !ePos) {
        return {
          ok: false,
          err: {
            ok: false,
            code: 'FORMULA_BROKEN_REFERENCE',
            message: `Invalid range ${startRef}:${endRef}`,
          },
        };
      }
      const rMin = Math.min(sPos.row, ePos.row);
      const rMax = Math.max(sPos.row, ePos.row);
      const cMin = Math.min(sPos.col, ePos.col);
      const cMax = Math.max(sPos.col, ePos.col);
      const span = (rMax - rMin + 1) * (cMax - cMin + 1);
      if (span > 100_000) {
        return {
          ok: false,
          err: {
            ok: false,
            code: 'FORMULA_UNSUPPORTED',
            message: `Formula range ${startRef}:${endRef} exceeds safe verification span`,
          },
        };
      }

      const sheetMap = this.sheetCells.get(sk)!;
      if (positional) {
        const values: number[] = [];
        for (let r = rMin; r <= rMax; r++) {
          for (let c = cMin; c <= cMax; c++) {
            const cell = sheetMap.get(`${colNumberToLetters(c)}${r}`);
            if (!cell) {
              values.push(0);
            } else if (cell.formula || cell.cachedNum !== null || EXCEL_ERROR_REGEX.test(cell.rawText)) {
              const ev = this.evaluateCell(targetSheet, cell.cellRef);
              if (!ev.ok) return { ok: false, err: ev };
              values.push(ev.kind === 'string' ? (parseNumericStrictOrNull(ev.textValue ?? '') ?? 0) : ev.value);
            } else {
              values.push(0);
            }
          }
        }
        return { ok: true, values };
      }

      const values: number[] = [];
      for (const cell of sheetMap.values()) {
        if (cell.row >= rMin && cell.row <= rMax && cell.col >= cMin && cell.col <= cMax) {
          if (cell.formula || cell.cachedNum !== null || EXCEL_ERROR_REGEX.test(cell.rawText)) {
            const ev = this.evaluateCell(targetSheet, cell.cellRef);
            if (!ev.ok) return { ok: false, err: ev };
            if (ev.kind !== 'string') values.push(ev.value);
          }
        }
      }
      return { ok: true, values };
    };

    const applyBinaryOp = (
      op: string,
      left: Extract<EvalResult, { ok: true }>,
      right: Extract<EvalResult, { ok: true }>
    ): EvalResult => {
      if (op === '&') {
        return { ok: true, kind: 'string', value: 0, textValue: `${toExcelString(left)}${toExcelString(right)}` };
      }
      const lIsArr = left.kind === 'array' && Array.isArray(left.arrayValues);
      const rIsArr = right.kind === 'array' && Array.isArray(right.arrayValues);
      if (lIsArr || rIsArr) {
        const lArr = lIsArr ? left.arrayValues! : [left.value];
        const rArr = rIsArr ? right.arrayValues! : [right.value];
        const len = Math.max(lArr.length, rArr.length);
        if (lArr.length !== 1 && rArr.length !== 1 && lArr.length !== rArr.length) {
          return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'Mismatched array lengths in formula expression' };
        }
        const out: number[] = [];
        for (let idx = 0; idx < len; idx++) {
          const a = lArr.length === 1 ? lArr[0] : lArr[idx];
          const b = rArr.length === 1 ? rArr[0] : rArr[idx];
          if (op === '+') out.push(a + b);
          else if (op === '-') out.push(a - b);
          else if (op === '*') out.push(a * b);
          else if (op === '/') {
            if (Math.abs(b) < 1e-15) return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'Division by zero (#DIV/0!) in array formula' };
            out.push(a / b);
          } else if (op === '^') out.push(Math.pow(a, b));
          else if (op === '=') out.push(Math.abs(a - b) < 1e-9 ? 1 : 0);
          else if (op === '<>') out.push(Math.abs(a - b) >= 1e-9 ? 1 : 0);
          else if (op === '<') out.push(a < b ? 1 : 0);
          else if (op === '>') out.push(a > b ? 1 : 0);
          else if (op === '<=') out.push(a <= b ? 1 : 0);
          else if (op === '>=') out.push(a >= b ? 1 : 0);
        }
        return { ok: true, kind: 'array', value: out[0] ?? 0, arrayValues: out };
      }
      if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
        if (left.kind === 'string' || right.kind === 'string') {
          const ls = toExcelString(left).toLowerCase();
          const rs = toExcelString(right).toLowerCase();
          const truth =
            op === '=' ? ls === rs : op === '<>' ? ls !== rs : op === '<' ? ls < rs : op === '>' ? ls > rs : op === '<=' ? ls <= rs : ls >= rs;
          return { ok: true, kind: 'number', value: truth ? 1 : 0 };
        }
        const truth =
          op === '=' ? Math.abs(left.value - right.value) < 1e-9 :
          op === '<>' ? Math.abs(left.value - right.value) >= 1e-9 :
          op === '<' ? left.value < right.value :
          op === '>' ? left.value > right.value :
          op === '<=' ? left.value <= right.value : left.value >= right.value;
        return { ok: true, kind: 'number', value: truth ? 1 : 0 };
      }
      if (op === '+') return { ok: true, kind: 'number', value: left.value + right.value };
      if (op === '-') return { ok: true, kind: 'number', value: left.value - right.value };
      if (op === '*') return { ok: true, kind: 'number', value: left.value * right.value };
      if (op === '/') {
        if (Math.abs(right.value) < 1e-15) {
          return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'Division by zero (#DIV/0!) in formula' };
        }
        return { ok: true, kind: 'number', value: left.value / right.value };
      }
      if (op === '^') return { ok: true, kind: 'number', value: Math.pow(left.value, right.value) };
      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Unsupported operator "${op}"` };
    };

    const parseComparison = (): EvalResult => {
      let left = parseConcat();
      if (!left.ok) return left;
      while (peek()?.type === 'OP' && ['=', '<>', '<', '>', '<=', '>='].includes((peek() as { value: string }).value)) {
        const op = (next() as { value: string }).value;
        const right = parseConcat();
        if (!right.ok) return right;
        left = applyBinaryOp(op, left, right);
        if (!left.ok) return left;
      }
      return left;
    };

    const parseConcat = (): EvalResult => {
      let left = parseAddSub();
      if (!left.ok) return left;
      while (peek()?.type === 'OP' && (peek() as { value: string }).value === '&') {
        next();
        const right = parseAddSub();
        if (!right.ok) return right;
        left = applyBinaryOp('&', left, right);
        if (!left.ok) return left;
      }
      return left;
    };

    const parseAddSub = (): EvalResult => {
      let left = parseMulDiv();
      if (!left.ok) return left;
      while (peek()?.type === 'OP' && ['+', '-'].includes((peek() as { value: string }).value)) {
        const op = (next() as { value: string }).value;
        const right = parseMulDiv();
        if (!right.ok) return right;
        left = applyBinaryOp(op, left, right);
        if (!left.ok) return left;
      }
      return left;
    };

    const parseMulDiv = (): EvalResult => {
      let left = parsePower();
      if (!left.ok) return left;
      while (peek()?.type === 'OP' && ['*', '/'].includes((peek() as { value: string }).value)) {
        const op = (next() as { value: string }).value;
        const right = parsePower();
        if (!right.ok) return right;
        left = applyBinaryOp(op, left, right);
        if (!left.ok) return left;
      }
      return left;
    };

    const parsePower = (): EvalResult => {
      let left = parseUnary();
      if (!left.ok) return left;
      while (peek()?.type === 'OP' && (peek() as { value: string }).value === '^') {
        next();
        const right = parseUnary();
        if (!right.ok) return right;
        left = applyBinaryOp('^', left, right);
        if (!left.ok) return left;
      }
      return left;
    };

    const parseUnary = (): EvalResult => {
      if (peek()?.type === 'OP' && ['+', '-'].includes((peek() as { value: string }).value)) {
        const op = (next() as { value: string }).value;
        const val = parseUnary();
        if (!val.ok) return val;
        if (val.kind === 'array' && val.arrayValues) {
          const out = op === '-' ? val.arrayValues.map((v) => -v) : [...val.arrayValues];
          return { ok: true, kind: 'array', value: out[0] ?? 0, arrayValues: out };
        }
        return { ok: true, kind: 'number', value: op === '-' ? -val.value : val.value };
      }
      return parsePostfix();
    };

    const parsePostfix = (): EvalResult => {
      let val = parsePrimary();
      if (!val.ok) return val;
      while (peek()?.type === 'OP' && (peek() as { value: string }).value === '%') {
        next();
        val = { ok: true, value: val.value / 100 };
      }
      return val;
    };

    const skipBalancedArg = (): void => {
      let depth = 0;
      while (pos < tokens.length) {
        const t = peek();
        if (!t) break;
        if (t.type === 'LPAREN') {
          depth++;
          next();
        } else if (t.type === 'RPAREN') {
          if (depth === 0) break;
          depth--;
          next();
        } else if (t.type === 'COMMA' && depth === 0) {
          break;
        } else {
          next();
        }
      }
    };

    const parseFunctionArgs = (
      allowRanges: boolean
    ):
      | { ok: true; flatValues: number[]; argGroups: number[][]; rawResults: Array<Extract<EvalResult, { ok: true }>> }
      | { ok: false; err: EvalResult } => {
      const flatValues: number[] = [];
      const argGroups: number[][] = [];
      const rawResults: Array<Extract<EvalResult, { ok: true }>> = [];
      if (peek()?.type === 'RPAREN') {
        next();
        return { ok: true, flatValues, argGroups, rawResults };
      }
      while (pos < tokens.length) {
        const cur = peek();
        if (allowRanges && cur?.type === 'RANGE') {
          next();
          const r = resolveRangeNumbers(cur.sheet, cur.start, cur.end, false);
          if ('err' in r) return { ok: false, err: r.err };
          flatValues.push(...r.values);
          argGroups.push(r.values);
          rawResults.push({ ok: true, kind: 'array', value: r.values[0] ?? 0, arrayValues: r.values });
        } else {
          const ev = parseComparison();
          if ('code' in ev) return { ok: false, err: ev };
          if (ev.kind === 'array' && ev.arrayValues) {
            flatValues.push(...ev.arrayValues);
            argGroups.push([...ev.arrayValues]);
          } else {
            flatValues.push(ev.value);
            argGroups.push([ev.value]);
          }
          rawResults.push(ev);
        }
        if (peek()?.type === 'COMMA') {
          next();
          continue;
        }
        if (peek()?.type === 'RPAREN') {
          next();
          return { ok: true, flatValues, argGroups, rawResults };
        }
        return { ok: false, err: { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Expected "," or ")" in function arguments' } };
      }
      return { ok: false, err: { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Unclosed function call "("' } };
    };

    const parsePrimary = (): EvalResult => {
      const tok = next();
      if (!tok) {
        return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Unexpected end of formula' };
      }
      if (tok.type === 'ERROR') {
        return {
          ok: false,
          code: tok.value === '#REF!' ? 'FORMULA_BROKEN_REFERENCE' : 'FORMULA_ERROR_VALUE',
          message: `Formula contains Excel error ${tok.value}`,
        };
      }
      if (tok.type === 'NUMBER') {
        return { ok: true, kind: 'number', value: tok.value };
      }
      if (tok.type === 'STRING') {
        const parsed = parseNumericStrictOrNull(tok.value);
        return { ok: true, kind: 'string', value: parsed ?? 0, textValue: tok.value };
      }
      if (tok.type === 'REF') {
        return this.evaluateCell(tok.sheet ?? currentSheetName, tok.ref);
      }
      if (tok.type === 'RANGE') {
        const r = resolveRangeNumbers(tok.sheet, tok.start, tok.end, true);
        if ('err' in r) return r.err;
        return { ok: true, kind: 'array', value: r.values[0] ?? 0, arrayValues: r.values };
      }
      if (tok.type === 'LPAREN') {
        const inner = parseComparison();
        if (!inner.ok) return inner;
        if (peek()?.type !== 'RPAREN') {
          return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Missing closing ")" in formula' };
        }
        next();
        return inner;
      }
      if (tok.type === 'IDENT') {
        if (tok.value === 'TRUE') return { ok: true, kind: 'number', value: 1 };
        if (tok.value === 'FALSE') return { ok: true, kind: 'number', value: 0 };

        if (peek()?.type !== 'LPAREN') {
          return { ok: false, code: 'FORMULA_UNSUPPORTED', message: `Unresolved named reference "${tok.value}"` };
        }
        next(); // consume '('
        const fn = tok.value;

        if (fn === 'ROW') {
          if (peek()?.type === 'RPAREN') {
            next();
            return { ok: true, kind: 'number', value: currentRowNumber };
          }
          const argTok = next();
          if (peek()?.type !== 'RPAREN') {
            return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'ROW() expects a single cell or range argument' };
          }
          next();
          if (argTok?.type === 'REF') {
            const parsedRef = parseA1Ref(argTok.ref);
            if (!parsedRef) return { ok: false, code: 'FORMULA_BROKEN_REFERENCE', message: `Invalid cell reference in ROW(${argTok.ref})` };
            return { ok: true, kind: 'number', value: parsedRef.row };
          }
          if (argTok?.type === 'RANGE') {
            const sPos = parseA1Ref(argTok.start);
            const ePos = parseA1Ref(argTok.end);
            if (!sPos || !ePos) return { ok: false, code: 'FORMULA_BROKEN_REFERENCE', message: `Invalid range in ROW(${argTok.start}:${argTok.end})` };
            const rMin = Math.min(sPos.row, ePos.row);
            const rMax = Math.max(sPos.row, ePos.row);
            const cMin = Math.min(sPos.col, ePos.col);
            const cMax = Math.max(sPos.col, ePos.col);
            if ((rMax - rMin + 1) * (cMax - cMin + 1) > 100_000) {
              return { ok: false, code: 'FORMULA_UNSUPPORTED', message: 'ROW range exceeds safe verification span' };
            }
            const rowsArr: number[] = [];
            for (let r = rMin; r <= rMax; r++) {
              for (let c = cMin; c <= cMax; c++) rowsArr.push(r);
            }
            return { ok: true, kind: 'array', value: rowsArr[0] ?? 0, arrayValues: rowsArr };
          }
          return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Invalid argument to ROW()' };
        }
        if (fn === 'MOD') {
          const args = parseFunctionArgs(false);
          if ('err' in args) return args.err;
          if (args.rawResults.length < 2) return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'MOD requires 2 arguments' };
          const numRes = args.rawResults[0];
          const divRes = args.rawResults[1];
          const lArr = numRes.kind === 'array' && numRes.arrayValues ? numRes.arrayValues : [numRes.value];
          const rArr = divRes.kind === 'array' && divRes.arrayValues ? divRes.arrayValues : [divRes.value];
          const len = Math.max(lArr.length, rArr.length);
          const out: number[] = [];
          for (let idx = 0; idx < len; idx++) {
            const n = lArr.length === 1 ? lArr[0] : lArr[idx];
            const d = rArr.length === 1 ? rArr[0] : rArr[idx];
            if (Math.abs(d) < 1e-15) return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'Division by zero (#DIV/0!) in MOD()' };
            out.push(n - d * Math.floor(n / d));
          }
          return numRes.kind === 'array' || divRes.kind === 'array'
            ? { ok: true, kind: 'array', value: out[0] ?? 0, arrayValues: out }
            : { ok: true, kind: 'number', value: out[0] ?? 0 };
        }
        if (fn === 'SUMPRODUCT') {
          const arrays: number[][] = [];
          if (peek()?.type === 'RPAREN') {
            next();
            return { ok: true, kind: 'number', value: 0 };
          }
          while (pos < tokens.length) {
            const ev = parseComparison();
            if ('code' in ev) return ev;
            arrays.push(ev.kind === 'array' && ev.arrayValues ? [...ev.arrayValues] : [ev.value]);
            if (peek()?.type === 'COMMA') { next(); continue; }
            if (peek()?.type === 'RPAREN') { next(); break; }
            return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Expected "," or ")" in SUMPRODUCT()' };
          }
          if (arrays.length === 0) return { ok: true, kind: 'number', value: 0 };
          const maxLen = Math.max(...arrays.map((a) => a.length));
          for (const a of arrays) {
            if (a.length !== 1 && a.length !== maxLen) {
              return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'SUMPRODUCT array dimensions do not match (#VALUE!)' };
            }
          }
          let total = 0;
          for (let idx = 0; idx < maxLen; idx++) {
            let prod = 1;
            for (const a of arrays) prod *= a.length === 1 ? a[0] : a[idx];
            total += prod;
          }
          return { ok: true, kind: 'number', value: total };
        }
        if (fn === 'SUM') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: args.flatValues.reduce((a, b) => a + b, 0) };
        }
        if (fn === 'AVERAGE') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          if (args.flatValues.length === 0) return { ok: false, code: 'FORMULA_ERROR_VALUE', message: 'AVERAGE of empty range (#DIV/0!)' };
          return { ok: true, kind: 'number', value: args.flatValues.reduce((a, b) => a + b, 0) / args.flatValues.length };
        }
        if (fn === 'COUNT' || fn === 'COUNTA') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: args.flatValues.length };
        }
        if (fn === 'SUBTOTAL') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          const fnCode = args.argGroups[0]?.[0];
          const rest = args.argGroups.slice(1).flat();
          if (fnCode === 9 || fnCode === 109) {
            return { ok: true, kind: 'number', value: rest.reduce((a, b) => a + b, 0) };
          }
          return { ok: false, code: 'FORMULA_UNSUPPORTED', message: `Unsupported SUBTOTAL function code ${String(fnCode)}` };
        }
        if (fn === 'ROUND' || fn === 'ROUNDUP' || fn === 'ROUNDDOWN') {
          const args = parseFunctionArgs(false);
          if ('err' in args) return args.err;
          if (args.flatValues.length < 2) return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `${fn} requires 2 arguments` };
          const num = args.flatValues[0];
          const digits = Math.trunc(args.flatValues[1]);
          const factor = Math.pow(10, digits);
          if (fn === 'ROUND') return { ok: true, kind: 'number', value: roundCurrency(num, digits) };
          if (fn === 'ROUNDUP') return { ok: true, kind: 'number', value: (num >= 0 ? Math.ceil(num * factor - 1e-12) : Math.floor(num * factor + 1e-12)) / factor };
          return { ok: true, kind: 'number', value: (num >= 0 ? Math.floor(num * factor + 1e-12) : Math.ceil(num * factor - 1e-12)) / factor };
        }
        if (fn === 'INT') {
          const args = parseFunctionArgs(false);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: Math.floor(args.flatValues[0] ?? 0) };
        }
        if (fn === 'ABS') {
          const args = parseFunctionArgs(false);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: Math.abs(args.flatValues[0] ?? 0) };
        }
        if (fn === 'MIN') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: args.flatValues.length > 0 ? Math.min(...args.flatValues) : 0 };
        }
        if (fn === 'MAX') {
          const args = parseFunctionArgs(true);
          if ('err' in args) return args.err;
          return { ok: true, kind: 'number', value: args.flatValues.length > 0 ? Math.max(...args.flatValues) : 0 };
        }
        if (fn === 'IF') {
          const cond = parseComparison();
          if (!cond.ok) return cond;
          if (peek()?.type !== 'COMMA') return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'IF requires at least 2 arguments' };
          next();
          let chosen: EvalResult;
          if (cond.value !== 0) {
            chosen = parseComparison();
            if (peek()?.type === 'COMMA') { next(); skipBalancedArg(); }
          } else {
            skipBalancedArg();
            if (peek()?.type === 'COMMA') { next(); chosen = parseComparison(); }
            else { chosen = { ok: true, kind: 'number', value: 0 }; }
          }
          if (peek()?.type !== 'RPAREN') return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: 'Unclosed IF(...) expression' };
          next();
          return chosen;
        }
        if (fn === 'IFERROR') {
          const first = parseComparison();
          if (peek()?.type === 'COMMA') next();
          if (first.ok) {
            skipBalancedArg();
            if (peek()?.type === 'RPAREN') next();
            return first;
          }
          const second = parseComparison();
          if (peek()?.type === 'RPAREN') next();
          return second;
        }

        return { ok: false, code: 'FORMULA_UNSUPPORTED', message: `Unsupported Excel function "${fn}(...)" requires verification` };
      }

      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Unexpected token in formula` };
    };

    const result = parseComparison();
    if (!result.ok) return result;
    if (pos < tokens.length) {
      return { ok: false, code: 'FORMULA_SYNTAX_ERROR', message: `Unexpected trailing tokens in formula "${rawFormula}"` };
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// Header Detection for Worksheet-Level Awarded BOQ Verification
// ---------------------------------------------------------------------------

interface DetectedBoqColumns {
  readonly headerRowIndex: number;
  readonly headerExcelRow: number;
  readonly itemCodeCol: number | null;
  readonly itemCodeCols: ReadonlyArray<number>;
  readonly descriptionCol: number | null;
  readonly descriptionCols: ReadonlyArray<number>;
  readonly unitCol: number | null;
  readonly qtyCol: number | null;
  readonly unitPriceCol: number | null;
  readonly directCostCol: number | null;
  readonly indirectCostCol: number | null;
  readonly totalAmountCol: number | null;
}

function normalizeReconcilerItemCode(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^\d+\.\d{8,}$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return String(Number(n.toPrecision(12)));
  }
  return trimmed;
}

function computeHeaderSpanCols(
  startCol: number,
  headerExcelRow: number,
  nextHeaderExcelRow: number | null,
  allMappedColsSorted: ReadonlyArray<number>,
  mergedRanges?: ReadonlyArray<ReconcilerMergeRange>,
  inferGap = false
): number[] {
  let endCol = startCol;
  const maxHeaderRow = nextHeaderExcelRow ?? headerExcelRow;
  if (mergedRanges && mergedRanges.length > 0) {
    const m = mergedRanges.find(
      (mr) => mr.startCol === startCol && mr.startRow <= maxHeaderRow && mr.endRow >= headerExcelRow
    );
    if (m && m.endCol > startCol) {
      endCol = m.endCol;
    }
  }
  const nextMapped = allMappedColsSorted.find((c) => c > startCol);
  if (inferGap && endCol === startCol && nextMapped !== undefined && nextMapped > startCol + 1) {
    endCol = nextMapped - 1;
  }
  if (nextMapped !== undefined && endCol >= nextMapped) {
    endCol = nextMapped - 1;
  }
  const cols: number[] = [];
  for (let c = startCol; c <= endCol; c++) cols.push(c);
  return cols;
}

function detectWorksheetBoqColumns(
  rows: ReadonlyArray<ReconcilerGridRow>,
  mergedRanges?: ReadonlyArray<ReconcilerMergeRange>
): DetectedBoqColumns | null {
  let bestScore = 0;
  let best: DetectedBoqColumns | null = null;
  const maxScan = Math.min(rows.length, 30);

  for (let i = 0; i < maxScan; i++) {
    const r = rows[i];
    if (r.hidden) continue;
    // Combine current row + next row text per column to handle two-row headers (e.g., DPWH Detailed Estimates)
    const nextRow = i + 1 < rows.length && !rows[i + 1].hidden ? rows[i + 1] : null;
    const colText = new Map<number, string>();
    for (const c of r.cells) {
      colText.set(c.colNumber, String(c.text ?? '').trim());
    }
    const scoreColumns = (colsMap: Map<number, string>) => {
      let itemCodeCol: number | null = null;
      let descriptionCol: number | null = null;
      let unitCol: number | null = null;
      let qtyCol: number | null = null;
      let unitPriceCol: number | null = null;
      let directCostCol: number | null = null;
      let indirectCostCol: number | null = null;
      let totalAmountCol: number | null = null;
      let score = 0;

      for (const [colNum, rawLabel] of colsMap.entries()) {
        const label = rawLabel.replace(/\s+/g, ' ').trim();
        if (!label) continue;
        const isPerUnitCol = /\/\s*unit\b|\bper\s+unit\b/i.test(label);

        if (
          itemCodeCol === null &&
          /^(items?(\s*(no\.?|code|#))?|pay\s+item(\s*no\.?)?|wbs\s*(code|no\.?|id|item)|ref\s*code|line\s*(id|no\.?)|code|boq\s+(line|code|no\.?))$/i.test(
            label
          )
        ) {
          itemCodeCol = colNum;
          score += 2;
        } else if (
          descriptionCol === null &&
          /\b(description|scope\s+of\s+work|scope\s+particulars|particulars|work\s+item|bill\s+item)\b/i.test(label)
        ) {
          descriptionCol = colNum;
          score += 3;
        } else if (unitCol === null && /^(unit|uom|u\/m|meas\.?|unit\s*(of\s*)?measure)$/i.test(label)) {
          unitCol = colNum;
          score += 2;
        } else if (
          qtyCol === null &&
          /\b(boq\s*(?:qty|quantity|vol\.?)|qty\.?|quantity|quantities|(?:contract|awarded|approved|est\.?)?\s*vol(?:ume)?\.?|contract\s+qty|awarded\s+qty)\b/i.test(
            label
          )
        ) {
          qtyCol = colNum;
          score += 3;
        } else if (
          unitPriceCol === null &&
          (/\b(total\s+unit\s+(?:bid\s+)?(?:cost|price|rate)|unit\s*(?:bid\s*)?(?:cost|price|rate))\b/i.test(label) ||
            /^(?:rate|price|cost)\s*\/\s*unit$/i.test(label) ||
            /^(?:rate|price)\s+per\s+unit$/i.test(label)) &&
          !/\b(direct|indirect|ocm|profit|vat|labor|equipment|material)\b/i.test(label)
        ) {
          unitPriceCol = colNum;
          score += 3;
        } else if (directCostCol === null && !isPerUnitCol && /\b(estimated\s+direct\s+cost|direct\s+cost)\b/i.test(label)) {
          directCostCol = colNum;
          score += 2;
        } else if (indirectCostCol === null && !isPerUnitCol && /\b(total\s+indirect\s+cost|indirect\s+cost)\b/i.test(label)) {
          indirectCostCol = colNum;
          score += 1;
        } else if (
          /\b(total\s*(?:bid\s*)?(?:cost|amount|price|value)|line\s+(?:amount|total|value)|contract\s+(?:amount|price|value)|extended\s+(?:amount|amt|price|value)|bid\s+total|amount)\b/i.test(
            label
          ) &&
          !/\b(unit|indirect|direct|mark-?up|vat|labor|equipment|material|ocm|profit)\b/i.test(label)
        ) {
          totalAmountCol = colNum;
          score += 3;
        }
      }

      return {
        itemCodeCol,
        descriptionCol,
        unitCol,
        qtyCol,
        unitPriceCol,
        directCostCol,
        indirectCostCol,
        totalAmountCol,
        score,
      };
    };

    const singleResult = scoreColumns(colText);
    let chosenResult = singleResult;
    let usedNextRow = false;

    if (nextRow) {
      const nextCells = nextRow.cells;
      const looksLikeSubHeader =
        nextCells.length > 0 &&
        nextCells.every((c) => parseNumericStrictOrNull(c.text) === null) &&
        !nextCells.some((c) => /^\(\d+\)$/.test(String(c.text ?? '').trim()));
      if (looksLikeSubHeader) {
        const mergedColText = new Map<number, string>(colText);
        for (const c of nextCells) {
          const prev = mergedColText.get(c.colNumber) ?? '';
          mergedColText.set(c.colNumber, `${prev} ${String(c.text ?? '').trim()}`.trim());
        }
        const mergedResult = scoreColumns(mergedColText);
        if (mergedResult.score > singleResult.score) {
          chosenResult = mergedResult;
          usedNextRow = true;
        }
      }
    }

    const {
      itemCodeCol,
      descriptionCol,
      unitCol,
      qtyCol,
      unitPriceCol,
      directCostCol,
      indirectCostCol,
      totalAmountCol,
      score,
    } = chosenResult;

    if (descriptionCol !== null && (qtyCol !== null || unitPriceCol !== null || totalAmountCol !== null) && score > bestScore) {
      bestScore = score;
      const allMappedCols = [
        itemCodeCol,
        descriptionCol,
        unitCol,
        qtyCol,
        unitPriceCol,
        directCostCol,
        indirectCostCol,
        totalAmountCol,
      ]
        .filter((c): c is number => c !== null)
        .sort((a, b) => a - b);

      const nextExcelRow = usedNextRow && nextRow ? nextRow.rowNumber : null;
      const itemCodeCols =
        itemCodeCol !== null
          ? computeHeaderSpanCols(itemCodeCol, r.rowNumber, nextExcelRow, allMappedCols, mergedRanges, true)
          : [];
      const descriptionCols = computeHeaderSpanCols(
        descriptionCol,
        r.rowNumber,
        nextExcelRow,
        allMappedCols,
        mergedRanges,
        true
      );

      best = {
        headerRowIndex: i,
        headerExcelRow: r.rowNumber,
        itemCodeCol,
        itemCodeCols,
        descriptionCol,
        descriptionCols,
        unitCol,
        qtyCol,
        unitPriceCol,
        directCostCol,
        indirectCostCol,
        totalAmountCol,
      };
    }
  }

  return best;
}

interface SheetBoqExtractionResult {
  readonly sheetName: string;
  readonly classifiedRows: ClassifiedAwardedBoqRow[];
  readonly priceComponents: AwardedBoqPriceComponent[];
  readonly discrepancies: AwardedBoqDiscrepancy[];
  readonly payItemsCount: number;
  readonly headingsAndNotesCount: number;
  readonly subtotalsCount: number;
  readonly grandTotalsCount: number;
  readonly sumOfPayItems: number;
  readonly sumOfPriceComponents: number;
  readonly generalRequirementsSubtotal: number | null;
  readonly directWorksSubtotal: number | null;
  readonly estimatedDirectCost: number | null;
  readonly indirectWorksTotal: number | null;
  readonly workbookStatedGrandTotal: number | null;
  readonly workbookRecalculatedGrandTotal: number | null;
  readonly grandTotalMeta: { worksheet: string; cellRef: string; label: string; formulaText: string | null } | null;
  readonly negotiatedContractAmount: number | null;
  readonly negotiatedContractLabel: string | null;
  readonly negotiatedContractCellRef: string | null;
}

function extractSheetBoqBreakdown(
  sheet: ReconcilerWorksheetInput,
  evaluator: WorkbookFormulaEvaluator,
  roundingDecimals: number
): SheetBoqExtractionResult | null {
  const cols = detectWorksheetBoqColumns(sheet.rows, sheet.mergedRanges);
  if (!cols) return null;

  const effectiveAmountCol = cols.totalAmountCol ?? cols.directCostCol;
  const classifiedRows: ClassifiedAwardedBoqRow[] = [];
  const priceComponents: AwardedBoqPriceComponent[] = [];
  const discrepancies: AwardedBoqDiscrepancy[] = [];

  let payItemsCount = 0;
  let headingsAndNotesCount = 0;
  let subtotalsCount = 0;
  let grandTotalsCount = 0;
  let sumOfPayItems = 0;
  let sumOfPriceComponents = 0;
  let generalRequirementsSubtotal: number | null = null;
  let directWorksSubtotal: number | null = null;
  let estimatedDirectCost: number | null = null;
  let indirectWorksTotal: number | null = null;
  let workbookStatedGrandTotal: number | null = null;
  let workbookRecalculatedGrandTotal: number | null = null;
  let grandTotalMeta: { worksheet: string; cellRef: string; label: string; formulaText: string | null } | null = null;
  let negotiatedContractAmount: number | null = null;
  let negotiatedContractLabel: string | null = null;
  let negotiatedContractCellRef: string | null = null;

  const visibleDataRows = sheet.rows
    .slice(cols.headerRowIndex + 1)
    .filter((r) => !r.hidden);

  const extractRowItemCodeAndHeading = (byCol: Map<number, ReconcilerGridCell>): { itemCode: string | null; extraLabel: string | null } => {
    if (cols.itemCodeCols.length === 0) return { itemCode: null, extraLabel: null };
    const spanCells = cols.itemCodeCols
      .map((c) => byCol.get(c))
      .filter((c): c is ReconcilerGridCell => Boolean(c && String(c.text ?? '').trim() !== ''));
    if (spanCells.length === 0) return { itemCode: null, extraLabel: null };
    if (spanCells.length >= 2) {
      const first = normalizeReconcilerItemCode(spanCells[0].text);
      const second = String(spanCells[1].text ?? '').trim();
      const secondIsCode = /^[A-Za-z0-9][A-Za-z0-9._-]{0,18}$/.test(second) && !/\s/.test(second);
      return secondIsCode
        ? { itemCode: normalizeReconcilerItemCode(second), extraLabel: null }
        : { itemCode: first, extraLabel: second };
    }
    const only = String(spanCells[0].text ?? '').trim();
    const looksLikeCode = /^[A-Za-z0-9][A-Za-z0-9._-]{0,20}$/.test(only) && !/\s/.test(only);
    return looksLikeCode
      ? { itemCode: normalizeReconcilerItemCode(only), extraLabel: null }
      : { itemCode: null, extraLabel: only };
  };

  for (let idx = 0; idx < visibleDataRows.length; idx++) {
    const row = visibleDataRows[idx];
    const byCol = new Map<number, ReconcilerGridCell>();
    for (const c of row.cells) byCol.set(c.colNumber, c);

    const getCell = (col: number | null) => (col !== null ? byCol.get(col) ?? null : null);
    const { itemCode, extraLabel } = extractRowItemCodeAndHeading(byCol);

    const descSpanCells = cols.descriptionCols
      .map((c) => byCol.get(c))
      .filter((c): c is ReconcilerGridCell => Boolean(c && String(c.text ?? '').trim() !== ''));
    const distinctDescParts: string[] = [];
    for (const dc of descSpanCells) {
      const part = String(dc.text ?? '').replace(/\s+/g, ' ').trim();
      if (part && !distinctDescParts.includes(part)) distinctDescParts.push(part);
    }
    const descCell = descSpanCells[0] ?? getCell(cols.descriptionCol);
    const unitCell = getCell(cols.unitCol);
    const qtyCell = getCell(cols.qtyCol);
    const rateCell = getCell(cols.unitPriceCol);
    const directCell = getCell(cols.directCostCol);
    const indirectCell = getCell(cols.indirectCostCol);
    const totalCell = getCell(effectiveAmountCol);

    const rawTexts = row.cells.map((c) => String(c.text ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (rawTexts.length === 0) continue;

    const desc = distinctDescParts.join(' — ') || extraLabel || rawTexts[0] || '';
    const unit = String(unitCell?.text ?? '').trim() || null;
    const qty = qtyCell ? parseNumericStrictOrNull(qtyCell.numOrText ?? qtyCell.text) : null;
    const unitPrice = rateCell ? parseNumericStrictOrNull(rateCell.numOrText ?? rateCell.text) : null;
    const directCost = directCell ? parseNumericStrictOrNull(directCell.numOrText ?? directCell.text) : null;
    const indirectCost = indirectCell ? parseNumericStrictOrNull(indirectCell.numOrText ?? indirectCell.text) : null;
    const lineAmount = totalCell ? parseNumericStrictOrNull(totalCell.numOrText ?? totalCell.text) : null;

    // Detect if this row is a parent group heading immediately preceding itemized sub-rows (e.g. "2.5" -> "2.5.1")
    let isParentGroupOfNextRow = false;
    if (itemCode && unitPrice === null && lineAmount === null && idx + 1 < visibleDataRows.length) {
      const nextByCol = new Map<number, ReconcilerGridCell>();
      for (const c of visibleDataRows[idx + 1].cells) nextByCol.set(c.colNumber, c);
      const nextCode = extractRowItemCodeAndHeading(nextByCol).itemCode;
      if (nextCode && nextCode.startsWith(`${itemCode}.`)) {
        isParentGroupOfNextRow = true;
      }
    }

    const combinedLabel = desc || rawTexts.join(' ');
    const rowHasFormula = row.cells.some((c) => Boolean(c.formula));

    const classification = classifyAwardedBoqRow({
      itemCode,
      description: combinedLabel,
      unit,
      quantity: qty,
      unitPrice,
      lineAmount,
      rawTextValues: rawTexts,
      hasFormula: rowHasFormula,
      amountFormula: totalCell?.formula ?? directCell?.formula ?? null,
      isParentGroupOfNextRow,
    });

    const primaryRef = `${sheet.sheetName}!${(totalCell ?? descCell ?? row.cells[0]).cellRef}`;
    const itemLabel = itemCode ? `${itemCode} — ${desc || combinedLabel}` : (desc || `Row ${row.rowNumber}`);
    let rowHasDiscrepancy = false;
    let recalculatedAmount: number | null = lineAmount;

    if (classification === 'HEADER_META' || classification === 'HEADING' || classification === 'SUBHEADING' || classification === 'NOTE') {
      headingsAndNotesCount++;
    } else if (classification === 'NEGOTIATED_CONTRACT') {
      const negCell =
        totalCell && (lineAmount !== null || totalCell.formula)
          ? totalCell
          : [...row.cells].reverse().find((c) => c.formula || parseNumericStrictOrNull(c.numOrText ?? c.text) !== null) ?? null;
      if (negCell) {
        let negVal = parseNumericStrictOrNull(negCell.numOrText ?? negCell.text);
        if (negCell.formula) {
          const ev = evaluator.evaluateCell(sheet.sheetName, negCell.cellRef);
          if (ev.ok) negVal = roundCurrency(ev.value, roundingDecimals);
        }
        if (negVal !== null) {
          negotiatedContractAmount = roundCurrency(negVal, roundingDecimals);
          negotiatedContractLabel = combinedLabel;
          negotiatedContractCellRef = `${sheet.sheetName}!${negCell.cellRef}`;
          recalculatedAmount = negotiatedContractAmount;
        }
      }
    } else if (classification === 'SUBTOTAL') {
      subtotalsCount++;
      let subVal = lineAmount;
      if (totalCell?.formula) {
        const ev = evaluator.evaluateCell(sheet.sheetName, totalCell.cellRef);
        if (ev.ok) {
          subVal = roundCurrency(ev.value, roundingDecimals);
          recalculatedAmount = subVal;
        }
      }
      if (subVal !== null) {
        const normLbl = combinedLabel.toLowerCase();
        if (/\bgen(?:eral)?\s+req/i.test(normLbl)) generalRequirementsSubtotal = roundCurrency(subVal, roundingDecimals);
        else if (/\bdirect\s+works?\b/i.test(normLbl)) directWorksSubtotal = roundCurrency(subVal, roundingDecimals);
        else if (/\best(?:i)?mated\s+direct\s+cost\b/i.test(normLbl)) estimatedDirectCost = roundCurrency(subVal, roundingDecimals);
        else if (/\bindirect\s+works?\b/i.test(normLbl)) indirectWorksTotal = roundCurrency(subVal, roundingDecimals);
      }
    } else if (classification === 'PRICE_COMPONENT') {
      const compCell =
        totalCell && (lineAmount !== null || totalCell.formula)
          ? totalCell
          : [...row.cells].reverse().find((c) => c.formula || parseNumericStrictOrNull(c.numOrText ?? c.text) !== null) ?? null;

      let compVal: number | null = compCell ? parseNumericStrictOrNull(compCell.numOrText ?? compCell.text) : null;
      if (compCell?.formula) {
        const ev = evaluator.evaluateCell(sheet.sheetName, compCell.cellRef);
        if (ev.ok) compVal = ev.value;
      }
      if (compVal !== null) {
        // Accumulate full Excel floating-point precision so cumulative totals match Excel's =SUM(...) to the exact centavo
        sumOfPriceComponents += compVal;
        const roundedComp = roundCurrency(compVal, roundingDecimals);
        recalculatedAmount = roundedComp;
        priceComponents.push({
          label: combinedLabel,
          worksheet: sheet.sheetName,
          cellRef: `${sheet.sheetName}!${compCell!.cellRef}`,
          amount: roundedComp,
          formulaText: compCell?.formula ?? null,
        });
      }
    } else if (classification === 'GRAND_TOTAL') {
      grandTotalsCount++;
      const gtCell =
        totalCell && (lineAmount !== null || totalCell.formula)
          ? totalCell
          : [...row.cells].reverse().find((c) => c.formula || parseNumericStrictOrNull(c.numOrText ?? c.text) !== null) ?? null;
      if (gtCell) {
        const stated = parseNumericStrictOrNull(gtCell.numOrText ?? gtCell.text);
        let evalGt = stated;
        if (gtCell.formula) {
          const ev = evaluator.evaluateCell(sheet.sheetName, gtCell.cellRef);
          if (ev.ok) evalGt = roundCurrency(ev.value, roundingDecimals);
        }
        if (stated !== null) workbookStatedGrandTotal = roundCurrency(stated, roundingDecimals);
        if (evalGt !== null) {
          workbookRecalculatedGrandTotal = roundCurrency(evalGt, roundingDecimals);
          recalculatedAmount = workbookRecalculatedGrandTotal;
        }
        grandTotalMeta = {
          worksheet: sheet.sheetName,
          cellRef: `${sheet.sheetName}!${gtCell.cellRef}`,
          label: combinedLabel,
          formulaText: gtCell.formula,
        };
      }
    } else if (classification === 'PAY_ITEM') {
      payItemsCount++;

      if ((qty !== null && unitPrice === null && lineAmount === null) || (qty === null && unitPrice !== null && lineAmount === null)) {
        rowHasDiscrepancy = true;
        discrepancies.push({
          code: 'MISSING_PAYABLE_VALUE',
          severity: 'BLOCKING',
          item: itemLabel,
          worksheet: sheet.sheetName,
          cellRef: primaryRef,
          expectedValue: 'Complete quantity, unit price, and line amount',
          actualValue: qty === null ? 'Missing quantity' : 'Missing unit price/amount',
          difference: null,
          formulaText: totalCell?.formula ?? null,
          message: `Payable item "${itemLabel}" at ${primaryRef} is missing a value required to compute its line amount.`,
        });
      }

      if (qty !== null && unitPrice !== null) {
        const rawExpectedProduct = qty * unitPrice;
        const expectedProduct = roundCurrency(rawExpectedProduct, roundingDecimals);

        if (cols.directCostCol !== null && cols.totalAmountCol !== null && cols.directCostCol !== cols.totalAmountCol) {
          if (directCost !== null) {
            const directDiff = roundCurrency(roundCurrency(directCost, roundingDecimals) - expectedProduct, roundingDecimals);
            if (Math.abs(directDiff) > 0 && Math.abs(directCost - rawExpectedProduct) > 0.005) {
              rowHasDiscrepancy = true;
              discrepancies.push({
                code: 'LINE_CALCULATION_MISMATCH',
                severity: 'BLOCKING',
                item: itemLabel,
                worksheet: sheet.sheetName,
                cellRef: `${sheet.sheetName}!${directCell!.cellRef}`,
                expectedValue: expectedProduct,
                actualValue: roundCurrency(directCost, roundingDecimals),
                difference: directDiff,
                formulaText: directCell?.formula ?? null,
                message: `Direct cost mismatch on "${itemLabel}": Qty (${qty}) × Unit Cost (${unitPrice}) = ${expectedProduct.toFixed(roundingDecimals)}, found ${directCost.toFixed(roundingDecimals)}.`,
              });
            }
          }
          if (lineAmount !== null) {
            const rawExpectedTotal =
              indirectCost !== null
                ? rawExpectedProduct + indirectCost
                : totalCell?.formula
                  ? (() => {
                      const ev = evaluator.evaluateCell(sheet.sheetName, totalCell.cellRef);
                      return ev.ok ? ev.value : lineAmount;
                    })()
                  : rawExpectedProduct;
            const expectedTotal = roundCurrency(rawExpectedTotal, roundingDecimals);
            const totalDiff = roundCurrency(roundCurrency(lineAmount, roundingDecimals) - expectedTotal, roundingDecimals);
            if (Math.abs(totalDiff) > 0 && Math.abs(lineAmount - rawExpectedTotal) > 0.005) {
              rowHasDiscrepancy = true;
              discrepancies.push({
                code: 'LINE_CALCULATION_MISMATCH',
                severity: 'BLOCKING',
                item: itemLabel,
                worksheet: sheet.sheetName,
                cellRef: `${sheet.sheetName}!${totalCell!.cellRef}`,
                expectedValue: expectedTotal,
                actualValue: roundCurrency(lineAmount, roundingDecimals),
                difference: totalDiff,
                formulaText: totalCell?.formula ?? null,
                message: `Total cost mismatch on "${itemLabel}": expected ${expectedTotal.toFixed(roundingDecimals)}, found ${lineAmount.toFixed(roundingDecimals)}.`,
              });
            }
            recalculatedAmount = expectedTotal;
          } else {
            recalculatedAmount = indirectCost !== null ? roundCurrency(expectedProduct + indirectCost, roundingDecimals) : expectedProduct;
          }
        } else {
          recalculatedAmount = expectedProduct;
          if (lineAmount !== null) {
            const roundedLine = roundCurrency(lineAmount, roundingDecimals);
            const diff = roundCurrency(roundedLine - expectedProduct, roundingDecimals);
            // Compare raw full-precision Excel product so half-centavo boundary floats (e.g. 12038 * 27.0725 = 325898.755)
            // never trigger false 0.01 discrepancies when Excel's formula already verified exact equality.
            if (Math.abs(diff) > 0 && Math.abs(lineAmount - rawExpectedProduct) > 0.005) {
              rowHasDiscrepancy = true;
              discrepancies.push({
                code: 'LINE_CALCULATION_MISMATCH',
                severity: 'BLOCKING',
                item: itemLabel,
                worksheet: sheet.sheetName,
                cellRef: `${sheet.sheetName}!${totalCell!.cellRef}`,
                expectedValue: expectedProduct,
                actualValue: roundedLine,
                difference: diff,
                formulaText: totalCell?.formula ?? null,
                message: `Line amount mismatch on "${itemLabel}": Qty (${qty}) × Unit Price (${unitPrice}) = ${expectedProduct.toFixed(roundingDecimals)}, found ${roundedLine.toFixed(roundingDecimals)}.`,
              });
            }
          }
        }
      } else if (lineAmount !== null) {
        recalculatedAmount = roundCurrency(lineAmount, roundingDecimals);
      }

      if (recalculatedAmount !== null) {
        sumOfPayItems += lineAmount !== null && !rowHasDiscrepancy ? lineAmount : recalculatedAmount;
      }
    }

    const isHeaderMeta = classification === 'HEADER_META';
    classifiedRows.push({
      worksheet: sheet.sheetName,
      rowNumber: row.rowNumber,
      classification,
      itemCode,
      description: combinedLabel,
      unit: isHeaderMeta ? null : unit,
      quantity: isHeaderMeta ? null : qty,
      unitPrice: isHeaderMeta ? null : unitPrice,
      directCost: isHeaderMeta ? null : directCost,
      indirectCost: isHeaderMeta ? null : indirectCost,
      lineAmount: isHeaderMeta ? null : lineAmount,
      recalculatedAmount: isHeaderMeta ? null : recalculatedAmount,
      formulaText: isHeaderMeta ? null : (totalCell?.formula ?? directCell?.formula ?? null),
      cellRef: primaryRef,
      hasDiscrepancy: isHeaderMeta ? false : rowHasDiscrepancy,
    });
  }

  return {
    sheetName: sheet.sheetName,
    classifiedRows,
    priceComponents,
    discrepancies,
    payItemsCount,
    headingsAndNotesCount,
    subtotalsCount,
    grandTotalsCount,
    sumOfPayItems,
    sumOfPriceComponents,
    generalRequirementsSubtotal,
    directWorksSubtotal,
    estimatedDirectCost,
    indirectWorksTotal: indirectWorksTotal ?? (sumOfPriceComponents > 0 ? roundCurrency(sumOfPriceComponents, roundingDecimals) : null),
    workbookStatedGrandTotal,
    workbookRecalculatedGrandTotal,
    grandTotalMeta,
    negotiatedContractAmount,
    negotiatedContractLabel,
    negotiatedContractCellRef,
  };
}

function summarizeSupportingSheet(sheet: ReconcilerWorksheetInput, role: WorkbookWorksheetRole): string | null {
  if (role === 'HIDDEN_EXCLUDED') return 'Hidden worksheet excluded from active consolidation';
  const flatTexts: string[] = [];
  let maxTotal: number | null = null;
  let durationText: string | null = null;
  let monthCount = 0;

  for (const r of sheet.rows) {
    if (r.hidden) continue;
    const rowText = r.cells.map((c) => String(c.text ?? '').trim()).filter(Boolean).join(' ');
    if (flatTexts.length < 15 && rowText) flatTexts.push(rowText);
    if (!durationText) {
      const dm = /\b(\d{2,4}\s*(?:calendar\s*days|cd|days))\b/i.exec(rowText);
      if (dm) durationText = dm[1];
    }
    if (role === 'SCHEDULE' || role === 'CASH_FLOW') {
      for (const c of r.cells) {
        if (/^month\s*\d+$/i.test(String(c.text ?? '').trim())) monthCount++;
      }
    }
    if (/\btotal\s*(?:cost|contract\s*amount)\b/i.test(rowText)) {
      const numCell = [...r.cells].reverse().find((c) => parseNumericStrictOrNull(c.numOrText ?? c.text) !== null);
      const val = numCell ? parseNumericStrictOrNull(numCell.numOrText ?? numCell.text) : null;
      if (val !== null && val > 0 && (maxTotal === null || val > maxTotal)) maxTotal = roundCurrency(val, 2);
    }
  }

  const parts: string[] = [];
  if (durationText) parts.push(`Duration: ${durationText}`);
  if (monthCount > 0) parts.push(`${monthCount} monthly periods`);
  if (maxTotal !== null) parts.push(`Sheet total: ₱${maxTotal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Full Workbook-Level Awarded BOQ Verification & Independent Contract Reconciliation.
 * Verifies every visible worksheet formula, pay-item calculation, subtotal, grand total,
 * price component, dual Consolidated/Detailed layers, and negotiated contract line,
 * then reconciles independently against `officialAwardedContractAmount`.
 */
export function verifyAwardedBoqWorkbook(
  sheets: ReadonlyArray<ReconcilerWorksheetInput>,
  options?: {
    readonly officialAwardedContractAmount?: number | null;
    readonly roundingDecimals?: number;
    readonly externalLinkCount?: number;
  }
): AwardedBoqVerificationReport {
  const roundingDecimals = options?.roundingDecimals ?? 2;
  const officialAwardedContractAmount =
    typeof options?.officialAwardedContractAmount === 'number' &&
    Number.isFinite(options.officialAwardedContractAmount) &&
    options.officialAwardedContractAmount > 0
      ? roundCurrency(options.officialAwardedContractAmount, roundingDecimals)
      : null;

  const evaluator = new WorkbookFormulaEvaluator(sheets);
  const discrepancies: AwardedBoqDiscrepancy[] = [];
  const classifiedRows: ClassifiedAwardedBoqRow[] = [];
  const detailedClassifiedRows: ClassifiedAwardedBoqRow[] = [];
  const priceComponents: AwardedBoqPriceComponent[] = [];

  let totalFormulasChecked = 0;
  let validFormulas = 0;
  let brokenFormulas = 0;
  let cachedValueMismatches = 0;
  let unsupportedFormulas = 0;
  let externalRefFormulas = 0;
  let blockingExternalRefFormulas = 0;
  let hiddenSheetFormulas = 0;
  let totalWorkbookFormulas = 0;
  let primaryBoqFormulasChecked = 0;
  let primaryBoqFormulasValid = 0;

  let payItemsCount = 0;
  let headingsAndNotesCount = 0;
  let subtotalsCount = 0;
  let grandTotalsCount = 0;

  let sumOfPayItems = 0;
  let sumOfPriceComponents = 0;
  let workbookStatedGrandTotal: number | null = null;
  let workbookRecalculatedGrandTotal: number | null = null;
  let grandTotalMeta: { worksheet: string; cellRef: string; label: string; formulaText: string | null } | null = null;

  const visibleSheetNames = sheets.filter((s) => !s.isHidden && s.visibility !== 'hidden' && s.visibility !== 'veryHidden').map((s) => s.sheetName);
  const baseWorksheetRoles: ClassifiedWorkbookWorksheet[] = sheets.map((s) =>
    classifyWorkbookWorksheetRole(s.sheetName, visibleSheetNames, {
      visibility: s.visibility,
      isHidden: s.isHidden,
    })
  );
  const roleBySheet = new Map<string, ClassifiedWorkbookWorksheet>(baseWorksheetRoles.map((w) => [w.sheetName, w]));

  const primaryBoqSheetNames = new Set(
    baseWorksheetRoles.filter((w) => w.includedInBoqTotal).map((w) => w.sheetName)
  );
  const detailedBoqSheetNames = new Set(
    baseWorksheetRoles.filter((w) => w.role === 'DETAILED_BOQ').map((w) => w.sheetName)
  );
  // Fallback if every visible sheet was classified as supporting in a custom workbook: use first visible sheet with BOQ columns
  if (primaryBoqSheetNames.size === 0) {
    const firstWithCols = sheets.find(
      (s) => !s.isHidden && s.visibility !== 'hidden' && s.visibility !== 'veryHidden' && detectWorksheetBoqColumns(s.rows, s.mergedRanges) !== null
    );
    if (firstWithCols) primaryBoqSheetNames.add(firstWithCols.sheetName);
  }

  const perSheetFormulaCount = new Map<string, number>();
  const perSheetExtRefCount = new Map<string, number>();

  // Step 1: Verify formulas across visible worksheets; isolate hidden/unrelated worksheets safely
  for (const sheet of sheets) {
    const sheetRole = roleBySheet.get(sheet.sheetName)?.role ?? 'SUPPORTING_INFO';
    const isHiddenSheet = sheetRole === 'HIDDEN_EXCLUDED';
    const isActiveBoqSheet = primaryBoqSheetNames.has(sheet.sheetName) || detailedBoqSheetNames.has(sheet.sheetName);
    let sheetFormulas = 0;
    let sheetExtRefs = 0;

    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        if (cell.formula) {
          sheetFormulas++;
          totalWorkbookFormulas++;
        }
        if (isHiddenSheet) {
          if (cell.formula) {
            hiddenSheetFormulas++;
            if (/\[[0-9]+\]/.test(cell.formula)) sheetExtRefs++;
          }
          continue;
        }

        const trimmedText = String(cell.text ?? '').trim();
        if (EXCEL_ERROR_REGEX.test(trimmedText)) {
          brokenFormulas++;
          if (cell.formula) {
            totalFormulasChecked++;
            if (isActiveBoqSheet) primaryBoqFormulasChecked++;
          }
          discrepancies.push({
            code: trimmedText.toUpperCase() === '#REF!' ? 'FORMULA_BROKEN_REFERENCE' : 'FORMULA_ERROR_VALUE',
            severity: isActiveBoqSheet ? 'BLOCKING' : 'WARNING',
            item: `Row ${row.rowNumber}`,
            worksheet: sheet.sheetName,
            cellRef: `${sheet.sheetName}!${cell.cellRef}`,
            expectedValue: 'Valid numeric value',
            actualValue: trimmedText,
            difference: null,
            formulaText: cell.formula,
            message: `Cell ${sheet.sheetName}!${cell.cellRef} has Excel error "${trimmedText}".`,
          });
          continue;
        }

        if (!cell.formula) continue;
        totalFormulasChecked++;
        if (isActiveBoqSheet) primaryBoqFormulasChecked++;
        const ev = evaluator.evaluateCell(sheet.sheetName, cell.cellRef);
        if ('code' in ev) {
          if (ev.code === 'FORMULA_EXTERNAL_REF_UNRESOLVED') {
            externalRefFormulas++;
            sheetExtRefs++;
            if (isActiveBoqSheet) blockingExternalRefFormulas++;
            discrepancies.push({
              code: 'FORMULA_EXTERNAL_REF_UNRESOLVED',
              severity: isActiveBoqSheet ? 'BLOCKING' : 'WARNING',
              item: `Row ${row.rowNumber}`,
              worksheet: sheet.sheetName,
              cellRef: `${sheet.sheetName}!${cell.cellRef}`,
              expectedValue: 'Self-contained workbook formula',
              actualValue: cell.text || null,
              difference: null,
              formulaText: cell.formula,
              message: `${sheet.sheetName}!${cell.cellRef}: ${ev.message}`,
            });
            continue;
          }
          if (ev.code === 'FORMULA_UNSUPPORTED') unsupportedFormulas++;
          else brokenFormulas++;
          discrepancies.push({
            code: ev.code,
            severity: isActiveBoqSheet ? 'BLOCKING' : 'WARNING',
            item: `Row ${row.rowNumber}`,
            worksheet: sheet.sheetName,
            cellRef: `${sheet.sheetName}!${cell.cellRef}`,
            expectedValue: 'Valid formula result',
            actualValue: cell.text || null,
            difference: null,
            formulaText: cell.formula,
            message: `${sheet.sheetName}!${cell.cellRef}: ${ev.message}`,
          });
          continue;
        }

        if (ev.kind === 'string') {
          validFormulas++;
          if (isActiveBoqSheet) primaryBoqFormulasValid++;
          continue;
        }

        const cachedNum = parseNumericStrictOrNull(cell.numOrText ?? cell.text);
        if (cachedNum !== null) {
          const roundedEval = roundCurrency(ev.value, roundingDecimals);
          const roundedCached = roundCurrency(cachedNum, roundingDecimals);
          const diff = roundCurrency(roundedCached - roundedEval, roundingDecimals);
          if (Math.abs(diff) > 0) {
            cachedValueMismatches++;
            discrepancies.push({
              code: 'FORMULA_CACHED_VALUE_MISMATCH',
              severity: isActiveBoqSheet ? 'BLOCKING' : 'WARNING',
              item: `Row ${row.rowNumber}`,
              worksheet: sheet.sheetName,
              cellRef: `${sheet.sheetName}!${cell.cellRef}`,
              expectedValue: roundedEval,
              actualValue: roundedCached,
              difference: diff,
              formulaText: cell.formula,
              message: `Cached value (${roundedCached.toFixed(roundingDecimals)}) disagrees with formula result (${roundedEval.toFixed(roundingDecimals)}) at ${sheet.sheetName}!${cell.cellRef}.`,
            });
            continue;
          }
        }
        validFormulas++;
        if (isActiveBoqSheet) primaryBoqFormulasValid++;
      }
    }
    perSheetFormulaCount.set(sheet.sheetName, sheetFormulas);
    perSheetExtRefCount.set(sheet.sheetName, sheetExtRefs);
  }

  // Step 2: Extract & verify PRIMARY_BOQ worksheet(s) AND companion DETAILED_BOQ worksheet(s) separately
  //         so Consolidated (summary) and Detailed views are BOTH verified without EVER double-counting!
  const primaryExtractions: SheetBoqExtractionResult[] = [];
  const detailedExtractions: SheetBoqExtractionResult[] = [];

  for (const sheet of sheets) {
    if (primaryBoqSheetNames.has(sheet.sheetName)) {
      const ext = extractSheetBoqBreakdown(sheet, evaluator, roundingDecimals);
      if (ext) {
        primaryExtractions.push(ext);
        classifiedRows.push(...ext.classifiedRows);
        priceComponents.push(...ext.priceComponents);
        discrepancies.push(...ext.discrepancies);
        payItemsCount += ext.payItemsCount;
        headingsAndNotesCount += ext.headingsAndNotesCount;
        subtotalsCount += ext.subtotalsCount;
        grandTotalsCount += ext.grandTotalsCount;
        sumOfPayItems += ext.sumOfPayItems;
        sumOfPriceComponents += ext.sumOfPriceComponents;
        if (ext.workbookStatedGrandTotal !== null) workbookStatedGrandTotal = ext.workbookStatedGrandTotal;
        if (ext.workbookRecalculatedGrandTotal !== null) workbookRecalculatedGrandTotal = ext.workbookRecalculatedGrandTotal;
        if (ext.grandTotalMeta) grandTotalMeta = ext.grandTotalMeta;
      }
    } else if (detailedBoqSheetNames.has(sheet.sheetName)) {
      const ext = extractSheetBoqBreakdown(sheet, evaluator, roundingDecimals);
      if (ext) {
        detailedExtractions.push(ext);
        detailedClassifiedRows.push(...ext.classifiedRows);
        discrepancies.push(...ext.discrepancies);
      }
    }
  }

  // Cross-reconcile Consolidated BOQ vs Detailed Estimates direct costs when both exist
  const consolidatedSheet = primaryExtractions[0] ?? null;
  const detailedSheet = detailedExtractions[0] ?? null;
  const consolidatedDirectCost = consolidatedSheet ? roundCurrency(consolidatedSheet.sumOfPayItems, roundingDecimals) : null;
  const detailedDirectCost = detailedSheet ? roundCurrency(detailedSheet.sumOfPayItems, roundingDecimals) : null;
  const consolidatedVsDetailedDiff =
    consolidatedDirectCost !== null && detailedDirectCost !== null
      ? roundCurrency(consolidatedDirectCost - detailedDirectCost, roundingDecimals)
      : null;

  // Consolidate financial summary references across PRIMARY_BOQ & DETAILED_BOQ (without double-counting!)
  const generalRequirementsSubtotal =
    detailedSheet?.generalRequirementsSubtotal ?? consolidatedSheet?.generalRequirementsSubtotal ?? null;
  const directWorksSubtotal =
    detailedSheet?.directWorksSubtotal ?? consolidatedSheet?.directWorksSubtotal ?? null;
  const estimatedDirectCost =
    detailedSheet?.estimatedDirectCost ??
    consolidatedSheet?.estimatedDirectCost ??
    (payItemsCount > 0 ? roundCurrency(sumOfPayItems, roundingDecimals) : null);
  const indirectWorksTotal =
    consolidatedSheet?.indirectWorksTotal ??
    detailedSheet?.indirectWorksTotal ??
    (sumOfPriceComponents > 0 ? roundCurrency(sumOfPriceComponents, roundingDecimals) : null);
  const workbookNegotiatedContractAmount =
    consolidatedSheet?.negotiatedContractAmount ?? detailedSheet?.negotiatedContractAmount ?? null;
  const workbookNegotiatedContractLabel =
    consolidatedSheet?.negotiatedContractLabel ?? detailedSheet?.negotiatedContractLabel ?? null;
  const workbookNegotiatedContractCellRef =
    consolidatedSheet?.negotiatedContractCellRef ?? detailedSheet?.negotiatedContractCellRef ?? null;

  // Step 3: Independently check workbook Grand Total vs sum of pay items + price components
  const independentSumTotal = roundCurrency(sumOfPayItems + sumOfPriceComponents, roundingDecimals);

  if (workbookRecalculatedGrandTotal !== null && payItemsCount > 0) {
    const gtDiff = roundCurrency(workbookRecalculatedGrandTotal - independentSumTotal, roundingDecimals);
    if (Math.abs(gtDiff) > 0 && grandTotalMeta) {
      discrepancies.push({
        code: 'GRAND_TOTAL_MISMATCH',
        severity: 'BLOCKING',
        item: grandTotalMeta.label,
        worksheet: grandTotalMeta.worksheet,
        cellRef: grandTotalMeta.cellRef,
        expectedValue: independentSumTotal,
        actualValue: workbookRecalculatedGrandTotal,
        difference: gtDiff,
        formulaText: grandTotalMeta.formulaText,
        message: `Workbook grand total (${workbookRecalculatedGrandTotal.toFixed(roundingDecimals)}) does not match independent sum of pay items & price components (${independentSumTotal.toFixed(roundingDecimals)}); difference ${gtDiff.toFixed(roundingDecimals)}.`,
      });
    }
  }

  const recalculatedTotal = payItemsCount > 0 ? independentSumTotal : (workbookRecalculatedGrandTotal ?? 0);
  const negotiatedVariance =
    workbookNegotiatedContractAmount !== null && recalculatedTotal > 0
      ? roundCurrency(recalculatedTotal - workbookNegotiatedContractAmount, roundingDecimals)
      : null;

  // Step 4: Reconcile independently against Official Awarded Contract Amount (Rules 9-13)
  let variance: number | null = null;
  if (officialAwardedContractAmount !== null) {
    variance = roundCurrency(recalculatedTotal - officialAwardedContractAmount, roundingDecimals);
    if (Math.abs(variance) > 0) {
      discrepancies.push({
        code: 'CONTRACT_TOTAL_MISMATCH',
        severity: 'BLOCKING',
        item: 'Awarded Contract Reconciliation',
        worksheet: grandTotalMeta?.worksheet ?? (sheets[0]?.sheetName || 'BOQ'),
        cellRef: grandTotalMeta?.cellRef ?? 'GRAND_TOTAL',
        expectedValue: officialAwardedContractAmount,
        actualValue: recalculatedTotal,
        difference: variance,
        formulaText: grandTotalMeta?.formulaText ?? null,
        message: `Recalculated BOQ total (${recalculatedTotal.toFixed(roundingDecimals)}) differs from Official Awarded Contract Amount (${officialAwardedContractAmount.toFixed(roundingDecimals)}) by ${variance.toFixed(roundingDecimals)}.`,
      });
    }
  }

  // Build enriched worksheet inventory
  const extractionBySheet = new Map<string, SheetBoqExtractionResult>(
    [...primaryExtractions, ...detailedExtractions].map((e) => [e.sheetName, e])
  );
  const worksheetRoles: ClassifiedWorkbookWorksheet[] = sheets.map((s) => {
    const base = roleBySheet.get(s.sheetName)!;
    const ext = extractionBySheet.get(s.sheetName);
    const hiddenRowCount = s.rows.filter((r) => r.hidden).length;
    return {
      ...base,
      rowCount: s.rows.length - hiddenRowCount,
      hiddenRowCount,
      pricedItemCount: ext?.payItemsCount ?? 0,
      directCostTotal: ext ? roundCurrency(ext.sumOfPayItems, roundingDecimals) : null,
      formulaCount: perSheetFormulaCount.get(s.sheetName) ?? 0,
      externalRefCount: perSheetExtRefCount.get(s.sheetName) ?? 0,
      summaryNote: ext
        ? `${ext.payItemsCount} priced pay items · Direct Cost ₱${ext.sumOfPayItems.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : summarizeSupportingSheet(s, base.role),
    };
  });

  const blockingDiscrepancies = discrepancies.filter((d) => d.severity === 'BLOCKING');
  const calculationHasErrors = blockingDiscrepancies.some((d) =>
    ['LINE_CALCULATION_MISMATCH', 'SUBTOTAL_MISMATCH', 'GRAND_TOTAL_MISMATCH', 'MISSING_PAYABLE_VALUE', 'CONTRACT_TOTAL_MISMATCH'].includes(d.code)
  );
  const formulaHasBlockingErrors =
    brokenFormulas > 0 || cachedValueMismatches > 0 || unsupportedFormulas > 0 || blockingExternalRefFormulas > 0;

  let status: AwardedBoqReconciliationStatus;
  let outcomeCategory: AwardedBoqOutcomeCategory;
  let outcomeLabel: string;
  let unableToVerifyReason: string | null = null;
  let headline: string;

  const hasBlockingCalcOrFormulaDiscrepancy = blockingDiscrepancies.some((d) => d.code !== 'CONTRACT_TOTAL_MISMATCH');
  const hasContractTotalMismatch = blockingDiscrepancies.some((d) => d.code === 'CONTRACT_TOTAL_MISMATCH');
  const extractionIncomplete = payItemsCount === 0 && workbookRecalculatedGrandTotal === null;

  if (extractionIncomplete) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'UNABLE_TO_VERIFY';
    outcomeLabel = 'Unable to Verify';
    unableToVerifyReason = 'No readable priced BOQ pay items or totals were detected in this file.';
    headline = `Unable to Verify — ${unableToVerifyReason}`;
  } else if (unsupportedFormulas > 0 && !hasBlockingCalcOrFormulaDiscrepancy) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'UNABLE_TO_VERIFY';
    outcomeLabel = 'Unable to Verify';
    unableToVerifyReason = `${unsupportedFormulas} unsupported Excel formula(s) could not be independently evaluated.`;
    headline = `Unable to Verify — ${unableToVerifyReason}`;
  } else if (hasBlockingCalcOrFormulaDiscrepancy) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = unsupportedFormulas > 0 && brokenFormulas === 0 && cachedValueMismatches === 0 && !calculationHasErrors
      ? 'UNABLE_TO_VERIFY'
      : 'CALCULATION_FORMULA_DISCREPANCY';
    outcomeLabel = outcomeCategory === 'UNABLE_TO_VERIFY' ? 'Unable to Verify' : 'Calculation/Formula Discrepancy';
    unableToVerifyReason =
      outcomeCategory === 'UNABLE_TO_VERIFY'
        ? `${unsupportedFormulas} unsupported Excel formula(s) could not be independently evaluated.`
        : null;
    headline =
      outcomeCategory === 'UNABLE_TO_VERIFY'
        ? `Unable to Verify — ${unableToVerifyReason}`
        : `BOQ verification found ${blockingDiscrepancies.length} ${blockingDiscrepancies.length === 1 ? 'discrepancy' : 'discrepancies'} requiring attention.`;
  } else if (hasContractTotalMismatch) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'CONTRACT_TOTAL_MISMATCH';
    outcomeLabel = 'Contract Total Mismatch';
    headline = `Contract Total Mismatch — Recalculated BOQ total differs from the Official Awarded Contract Amount.`;
  } else if (officialAwardedContractAmount === null) {
    status = 'CONTRACT_AMOUNT_REQUIRED';
    outcomeCategory = 'OFFICIAL_CONTRACT_AMOUNT_REQUIRED';
    outcomeLabel = 'Official Contract Amount Required';
    headline = MSG_CONTRACT_AMOUNT_REQUIRED;
  } else {
    status = 'VERIFIED_MATCH';
    outcomeCategory = 'BOQ_VERIFIED';
    outcomeLabel = 'BOQ Verified';
    headline = MSG_VERIFIED_MATCH;
  }

  const calculationCheck: 'PASS' | 'FAIL' | 'NOT_EVALUATED' = extractionIncomplete
    ? 'NOT_EVALUATED'
    : calculationHasErrors
      ? 'FAIL'
      : 'PASS';

  const formulaCheck: 'PASS' | 'FAIL' | 'NO_FORMULAS' | 'NOT_EVALUATED' | 'VERIFIED_WITH_WARNINGS' =
    extractionIncomplete && totalFormulasChecked === 0
      ? 'NOT_EVALUATED'
      : totalFormulasChecked === 0
        ? 'NO_FORMULAS'
        : formulaHasBlockingErrors
          ? 'FAIL'
          : externalRefFormulas > 0
            ? 'VERIFIED_WITH_WARNINGS'
            : 'PASS';

  const financialSummary: AwardedBoqFinancialSummary = {
    generalRequirementsSubtotal,
    directWorksSubtotal,
    estimatedDirectCost,
    indirectWorksTotal,
    calculatedTotalCost: recalculatedTotal > 0 ? recalculatedTotal : null,
    workbookNegotiatedContractAmount,
    workbookNegotiatedContractLabel,
    workbookNegotiatedContractCellRef,
    negotiatedVariance,
    consolidatedSheetName: consolidatedSheet?.sheetName ?? null,
    consolidatedPayItemCount: consolidatedSheet?.payItemsCount ?? 0,
    consolidatedDirectCost,
    detailedSheetName: detailedSheet?.sheetName ?? null,
    detailedPayItemCount: detailedSheet?.payItemsCount ?? 0,
    detailedDirectCost,
    consolidatedVsDetailedDiff,
    externalWorkbookLinkCount: options?.externalLinkCount ?? 0,
    visibleWorksheetCount: visibleSheetNames.length,
    hiddenWorksheetCount: sheets.length - visibleSheetNames.length,
    totalWorkbookFormulas,
    primaryBoqFormulasChecked,
    primaryBoqFormulasValid,
    externalRefFormulaCount: externalRefFormulas,
    hiddenSheetFormulaCount: hiddenSheetFormulas,
  };

  return {
    status,
    outcomeCategory,
    outcomeLabel,
    unableToVerifyReason,
    headline,
    calculationCheck,
    formulaCheck,
    officialAwardedContractAmount,
    workbookStatedGrandTotal,
    recalculatedTotal,
    variance,
    roundingDecimals,
    counts: {
      totalRows: classifiedRows.length,
      payItems: payItemsCount,
      headingsAndNotes: headingsAndNotesCount,
      subtotals: subtotalsCount,
      grandTotals: grandTotalsCount,
      priceComponents: priceComponents.length,
      totalFormulasChecked,
      validFormulas,
      brokenFormulas,
      cachedValueMismatches,
      unsupportedFormulas,
      externalRefFormulas,
      hiddenSheetFormulas,
      discrepancies: blockingDiscrepancies.length,
    },
    worksheetRoles,
    financialSummary,
    priceComponents,
    discrepancies,
    classifiedRows,
    ...(detailedClassifiedRows.length > 0 ? { detailedClassifiedRows } : {}),
  };
}

/**
 * Reconciles already-persisted L2 UboqExtractionCandidate rows (e.g. the 441 imported PGH candidates)
 * without overwriting the immutable source workbook or requiring re-upload.
 */
export function reconcileImportedAwardedBoqCandidates(
  candidates: ReadonlyArray<{
    readonly id: string;
    readonly sourceRowNumber: number | null;
    readonly sourceCellRef: string | null;
    readonly sheetOrPageRef?: string | null;
    readonly rawFormulaText: string | null;
    readonly mappedFields: Record<string, unknown>;
    readonly rowClassification?: AwardedBoqRowClassification | null;
    readonly rawTextValues?: ReadonlyArray<string>;
  }>,
  options?: {
    readonly officialAwardedContractAmount?: number | null;
    readonly roundingDecimals?: number;
    readonly persistedWorkbookSummary?: Partial<AwardedBoqVerificationReport> | null;
  }
): AwardedBoqVerificationReport {
  const roundingDecimals = options?.roundingDecimals ?? 2;
  const officialAwardedContractAmount =
    typeof options?.officialAwardedContractAmount === 'number' &&
    Number.isFinite(options.officialAwardedContractAmount) &&
    options.officialAwardedContractAmount > 0
      ? roundCurrency(options.officialAwardedContractAmount, roundingDecimals)
      : null;

  // Identify primary BOQ vs Detailed BOQ worksheets among candidate sheets so supporting sheets (POW, DUPA, Schedule, Cash Flow)
  // and Detailed Estimates are never double-counted during BOQ candidate reconciliation.
  const distinctSheets = [...new Set(candidates.map((c) => String(c.sheetOrPageRef || (c.sourceCellRef?.split('!')[0] ?? 'BOQ')).trim()))];
  const candidateSheetRoles = distinctSheets.map((s) => classifyWorkbookWorksheetRole(s, distinctSheets));
  const primaryCandidateSheets = new Set(candidateSheetRoles.filter((w) => w.includedInBoqTotal).map((w) => w.sheetName));
  const detailedCandidateSheets = new Set(candidateSheetRoles.filter((w) => w.role === 'DETAILED_BOQ').map((w) => w.sheetName));
  const filterByPrimarySheet = primaryCandidateSheets.size > 0 && primaryCandidateSheets.size < distinctSheets.length;

  const discrepancies: AwardedBoqDiscrepancy[] = [];
  const classifiedRows: ClassifiedAwardedBoqRow[] = [];
  const detailedClassifiedRows: ClassifiedAwardedBoqRow[] = [];
  const priceComponents: AwardedBoqPriceComponent[] = [];

  let payItems = 0;
  let headingsAndNotes = 0;
  let subtotals = 0;
  let grandTotals = 0;
  let totalFormulasChecked = 0;
  let validFormulas = 0;
  let brokenFormulas = 0;
  let sumTotal = 0;

  for (const c of candidates) {
    const worksheet = String(c.sheetOrPageRef || (c.sourceCellRef?.split('!')[0] ?? 'BOQ')).trim();
    const isDetailedCompanion = filterByPrimarySheet && detailedCandidateSheets.has(worksheet);
    if (filterByPrimarySheet && !primaryCandidateSheets.has(worksheet) && !isDetailedCompanion) {
      continue;
    }
    const mf = c.mappedFields ?? {};
    const rawItemCode = String(mf.item_code ?? '').trim() || null;
    const rawDesc = String(mf.work_description ?? mf.description ?? '').trim();
    let itemCode = rawItemCode;
    let desc = rawDesc;
    // Handle single-column heading / price-component rows where descriptive text sits in the Item column (e.g. "1.0 General Requirements", "Mobilization / Demobilization...")
    if (!desc && itemCode && /\s/.test(itemCode)) {
      const splitHeading = /^([A-Za-z0-9][A-Za-z0-9._-]{0,12})\s+(.{3,})$/.exec(itemCode);
      if (splitHeading && /\d/.test(splitHeading[1])) {
        itemCode = splitHeading[1];
        desc = splitHeading[2].trim();
      } else {
        desc = itemCode;
        itemCode = null;
      }
    }
    const unit = String(mf.unit ?? mf.uom ?? '').trim() || null;
    const qty = parseNumericStrictOrNull(mf.approved_qty ?? mf.quantity);
    const unitPrice = parseNumericStrictOrNull(mf.contract_unit_rate ?? mf.unit_price);
    const directCost = parseNumericStrictOrNull(mf.estimated_direct_cost ?? mf.agency_edc_amt);
    const indirectCost = parseNumericStrictOrNull(mf.estimated_indirect_cost);
    const lineAmount = parseNumericStrictOrNull(mf.contract_line_amount ?? mf.amount);
    const cellRef = c.sourceCellRef || `${worksheet}!R${c.sourceRowNumber ?? 0}`;

    const hasFormula = Boolean(c.rawFormulaText && c.rawFormulaText.trim() !== '' && c.rawFormulaText !== '{}');
    if (hasFormula && !isDetailedCompanion) {
      totalFormulasChecked++;
      if (/#(REF!|VALUE!|DIV\/0!|NAME\?|N\/A|NUM!|NULL!)/i.test(c.rawFormulaText || '')) {
        brokenFormulas++;
        discrepancies.push({
          code: 'FORMULA_ERROR_VALUE',
          severity: 'BLOCKING',
          item: itemCode ? `${itemCode} — ${desc}` : desc || cellRef,
          worksheet,
          cellRef,
          expectedValue: 'Valid formula',
          actualValue: c.rawFormulaText,
          difference: null,
          formulaText: c.rawFormulaText,
          message: `Broken formula error detected at ${cellRef}.`,
        });
      } else {
        validFormulas++;
      }
    }

    const storedClassification =
      c.rowClassification ??
      (typeof mf._rowClassification === 'string'
        ? (mf._rowClassification as AwardedBoqRowClassification)
        : null);
    const rawValues = c.rawTextValues
      ? [...c.rawTextValues]
      : [itemCode ?? '', desc, unit ?? ''].filter(Boolean);
    const classification =
      storedClassification ??
      classifyAwardedBoqRow({
        itemCode,
        description: desc,
        unit,
        quantity: qty,
        unitPrice,
        lineAmount,
        rawTextValues: rawValues,
        hasFormula,
      });

    if (isDetailedCompanion) {
      const isHeaderMeta = classification === 'HEADER_META';
      const recalcDet = qty !== null && unitPrice !== null ? roundCurrency(qty * unitPrice, roundingDecimals) : lineAmount;
      detailedClassifiedRows.push({
        worksheet,
        rowNumber: c.sourceRowNumber ?? 0,
        classification,
        itemCode,
        description: desc || cellRef,
        unit: isHeaderMeta ? null : unit,
        quantity: isHeaderMeta ? null : qty,
        unitPrice: isHeaderMeta ? null : unitPrice,
        directCost: isHeaderMeta ? null : directCost,
        indirectCost: isHeaderMeta ? null : indirectCost,
        lineAmount: isHeaderMeta ? null : lineAmount,
        recalculatedAmount: isHeaderMeta ? null : recalcDet,
        formulaText: isHeaderMeta ? null : c.rawFormulaText,
        cellRef,
        hasDiscrepancy: false,
      });
      continue;
    }

    let rowHasDiscrepancy = false;
    let recalc: number | null = lineAmount;

    if (classification === 'HEADER_META' || classification === 'HEADING' || classification === 'SUBHEADING' || classification === 'NOTE') {
      headingsAndNotes++;
    } else if (classification === 'SUBTOTAL') {
      subtotals++;
    } else if (classification === 'GRAND_TOTAL') {
      grandTotals++;
    } else if (classification === 'PRICE_COMPONENT') {
      if (lineAmount !== null) {
        sumTotal = roundCurrency(sumTotal + lineAmount, roundingDecimals);
        priceComponents.push({ label: desc || itemCode || cellRef, worksheet, cellRef, amount: lineAmount, formulaText: c.rawFormulaText });
      }
    } else if (classification === 'PAY_ITEM') {
      payItems++;
      const itemLabel = itemCode ? `${itemCode} — ${desc}` : desc || cellRef;
      if (qty !== null && unitPrice !== null) {
        const expectedProduct = roundCurrency(qty * unitPrice, roundingDecimals);
        if (directCost !== null && lineAmount !== null && indirectCost !== null) {
          const directDiff = roundCurrency(directCost - expectedProduct, roundingDecimals);
          const expectedTotal = roundCurrency(expectedProduct + indirectCost, roundingDecimals);
          const totalDiff = roundCurrency(lineAmount - expectedTotal, roundingDecimals);
          recalc = expectedTotal;
          if (Math.abs(directDiff) > 0 || Math.abs(totalDiff) > 0) {
            rowHasDiscrepancy = true;
            discrepancies.push({
              code: 'LINE_CALCULATION_MISMATCH',
              severity: 'BLOCKING',
              item: itemLabel,
              worksheet,
              cellRef,
              expectedValue: expectedTotal,
              actualValue: roundCurrency(lineAmount, roundingDecimals),
              difference: totalDiff,
              formulaText: c.rawFormulaText,
              message: `Calculation mismatch on "${itemLabel}": expected ${expectedTotal.toFixed(roundingDecimals)}, found ${lineAmount.toFixed(roundingDecimals)}.`,
            });
          }
        } else if (lineAmount !== null) {
          // If lineAmount exceeds qty*unitPrice because of an unmapped DPWH indirect-cost/VAT column AND has a preserved formula,
          // check whether workbook-level summary already validated it; otherwise verify exact Qty*UnitPrice = LineAmount.
          const diff = roundCurrency(lineAmount - expectedProduct, roundingDecimals);
          const hasPreservedDpwhFormula =
            hasFormula && /contract_line_amount/i.test(c.rawFormulaText || '') && /[+]/.test(c.rawFormulaText || '');
          if (Math.abs(diff) > 0 && !hasPreservedDpwhFormula) {
            rowHasDiscrepancy = true;
            recalc = expectedProduct;
            discrepancies.push({
              code: 'LINE_CALCULATION_MISMATCH',
              severity: 'BLOCKING',
              item: itemLabel,
              worksheet,
              cellRef,
              expectedValue: expectedProduct,
              actualValue: roundCurrency(lineAmount, roundingDecimals),
              difference: diff,
              formulaText: c.rawFormulaText,
              message: `Line amount mismatch on "${itemLabel}": Qty (${qty}) × Unit Price (${unitPrice}) = ${expectedProduct.toFixed(roundingDecimals)}, found ${lineAmount.toFixed(roundingDecimals)}.`,
            });
          } else {
            recalc = roundCurrency(lineAmount, roundingDecimals);
          }
        } else {
          recalc = expectedProduct;
        }
      } else if ((qty !== null || unitPrice !== null) && lineAmount === null) {
        rowHasDiscrepancy = true;
        discrepancies.push({
          code: 'MISSING_PAYABLE_VALUE',
          severity: 'BLOCKING',
          item: itemLabel,
          worksheet,
          cellRef,
          expectedValue: 'Complete quantity, unit price, and amount',
          actualValue: qty === null ? 'Missing quantity' : 'Missing unit price/amount',
          difference: null,
          formulaText: c.rawFormulaText,
          message: `Payable item "${itemLabel}" at ${cellRef} is missing a value needed to compute its total.`,
        });
      }

      if (recalc !== null) {
        sumTotal = roundCurrency(sumTotal + recalc, roundingDecimals);
      }
    }

    const isHeaderMeta = classification === 'HEADER_META';
    classifiedRows.push({
      worksheet,
      rowNumber: c.sourceRowNumber ?? 0,
      classification,
      itemCode,
      description: desc || cellRef,
      unit: isHeaderMeta ? null : unit,
      quantity: isHeaderMeta ? null : qty,
      unitPrice: isHeaderMeta ? null : unitPrice,
      directCost: isHeaderMeta ? null : directCost,
      indirectCost: isHeaderMeta ? null : indirectCost,
      lineAmount: isHeaderMeta ? null : lineAmount,
      recalculatedAmount: isHeaderMeta ? null : recalc,
      formulaText: isHeaderMeta ? null : c.rawFormulaText,
      cellRef,
      hasDiscrepancy: isHeaderMeta ? false : rowHasDiscrepancy,
    });
  }

  // Merge any persisted workbook-level formula/subtotal/priceComponent verification results if present
  const persisted = options?.persistedWorkbookSummary ?? null;
  if (persisted?.discrepancies && persisted.discrepancies.length > 0) {
    for (const d of persisted.discrepancies) {
      if (d.code !== 'CONTRACT_TOTAL_MISMATCH' && !discrepancies.some((e) => e.cellRef === d.cellRef && e.code === d.code)) {
        discrepancies.push(d);
      }
    }
  }
  if (priceComponents.length === 0 && Array.isArray(persisted?.priceComponents) && persisted.priceComponents.length > 0) {
    priceComponents.push(...persisted.priceComponents);
  }

  const effectivePayItems = payItems > 0 ? payItems : (persisted?.counts?.payItems ?? 0);
  const effectiveHeadingsAndNotes =
    classifiedRows.length > 0 ? headingsAndNotes : (persisted?.counts?.headingsAndNotes ?? 0);
  const recalculatedTotal =
    typeof persisted?.recalculatedTotal === 'number' && Number.isFinite(persisted.recalculatedTotal) && persisted.recalculatedTotal > 0
      ? roundCurrency(persisted.recalculatedTotal, roundingDecimals)
      : sumTotal;

  let variance: number | null = null;
  if (officialAwardedContractAmount !== null) {
    variance = roundCurrency(recalculatedTotal - officialAwardedContractAmount, roundingDecimals);
    if (Math.abs(variance) > 0) {
      discrepancies.push({
        code: 'CONTRACT_TOTAL_MISMATCH',
        severity: 'BLOCKING',
        item: 'Awarded Contract Reconciliation',
        worksheet: classifiedRows[0]?.worksheet ?? 'BOQ',
        cellRef: 'GRAND_TOTAL',
        expectedValue: officialAwardedContractAmount,
        actualValue: recalculatedTotal,
        difference: variance,
        formulaText: null,
        message: `Recalculated BOQ total (${recalculatedTotal.toFixed(roundingDecimals)}) differs from Official Awarded Contract Amount (${officialAwardedContractAmount.toFixed(roundingDecimals)}) by ${variance.toFixed(roundingDecimals)}.`,
      });
    }
  }

  const blockingDiscrepancies = discrepancies.filter((d) => d.severity === 'BLOCKING');
  const calcFail = blockingDiscrepancies.some((d) =>
    ['LINE_CALCULATION_MISMATCH', 'SUBTOTAL_MISMATCH', 'GRAND_TOTAL_MISMATCH', 'MISSING_PAYABLE_VALUE', 'CONTRACT_TOTAL_MISMATCH'].includes(d.code)
  );
  const formulaFail =
    brokenFormulas > 0 ||
    (persisted?.counts?.brokenFormulas ?? 0) > 0 ||
    (persisted?.counts?.cachedValueMismatches ?? 0) > 0 ||
    (persisted?.counts?.unsupportedFormulas ?? 0) > 0;
  const effectiveFormulaCount = Math.max(totalFormulasChecked, persisted?.counts?.totalFormulasChecked ?? 0);
  const effectiveExternalRefs = persisted?.counts?.externalRefFormulas ?? 0;

  let status: AwardedBoqReconciliationStatus;
  let outcomeCategory: AwardedBoqOutcomeCategory;
  let outcomeLabel: string;
  let unableToVerifyReason: string | null = null;
  let headline: string;

  const persistedUnsupported = persisted?.counts?.unsupportedFormulas ?? 0;
  const hasCalcOrFormulaDiscrepancy = blockingDiscrepancies.some((d) => d.code !== 'CONTRACT_TOTAL_MISMATCH');
  const hasContractTotalMismatch = blockingDiscrepancies.some((d) => d.code === 'CONTRACT_TOTAL_MISMATCH');
  const extractionIncomplete = effectivePayItems === 0 && recalculatedTotal === 0;

  if (extractionIncomplete) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'UNABLE_TO_VERIFY';
    outcomeLabel = 'Unable to Verify';
    unableToVerifyReason = 'No readable priced BOQ pay items or totals were detected in this file.';
    headline = `Unable to Verify — ${unableToVerifyReason}`;
  } else if (persistedUnsupported > 0 && !hasCalcOrFormulaDiscrepancy) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'UNABLE_TO_VERIFY';
    outcomeLabel = 'Unable to Verify';
    unableToVerifyReason = `${persistedUnsupported} unsupported Excel formula(s) could not be independently evaluated.`;
    headline = `Unable to Verify — ${unableToVerifyReason}`;
  } else if (hasCalcOrFormulaDiscrepancy) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = persistedUnsupported > 0 && brokenFormulas === 0 && (persisted?.counts?.cachedValueMismatches ?? 0) === 0 && !calcFail
      ? 'UNABLE_TO_VERIFY'
      : 'CALCULATION_FORMULA_DISCREPANCY';
    outcomeLabel = outcomeCategory === 'UNABLE_TO_VERIFY' ? 'Unable to Verify' : 'Calculation/Formula Discrepancy';
    unableToVerifyReason =
      outcomeCategory === 'UNABLE_TO_VERIFY'
        ? `${persistedUnsupported} unsupported Excel formula(s) could not be independently evaluated.`
        : null;
    headline =
      outcomeCategory === 'UNABLE_TO_VERIFY'
        ? `Unable to Verify — ${unableToVerifyReason}`
        : `BOQ verification found ${blockingDiscrepancies.length} ${blockingDiscrepancies.length === 1 ? 'discrepancy' : 'discrepancies'} requiring attention.`;
  } else if (hasContractTotalMismatch) {
    status = 'DISCREPANCY_FOUND';
    outcomeCategory = 'CONTRACT_TOTAL_MISMATCH';
    outcomeLabel = 'Contract Total Mismatch';
    headline = `Contract Total Mismatch — Recalculated BOQ total differs from the Official Awarded Contract Amount.`;
  } else if (officialAwardedContractAmount === null) {
    status = 'CONTRACT_AMOUNT_REQUIRED';
    outcomeCategory = 'OFFICIAL_CONTRACT_AMOUNT_REQUIRED';
    outcomeLabel = 'Official Contract Amount Required';
    headline = MSG_CONTRACT_AMOUNT_REQUIRED;
  } else {
    status = 'VERIFIED_MATCH';
    outcomeCategory = 'BOQ_VERIFIED';
    outcomeLabel = 'BOQ Verified';
    headline = MSG_VERIFIED_MATCH;
  }

  const calculationCheck: 'PASS' | 'FAIL' | 'NOT_EVALUATED' = extractionIncomplete
    ? 'NOT_EVALUATED'
    : calcFail
      ? 'FAIL'
      : 'PASS';

  const formulaCheck: 'PASS' | 'FAIL' | 'NO_FORMULAS' | 'NOT_EVALUATED' | 'VERIFIED_WITH_WARNINGS' =
    extractionIncomplete && effectiveFormulaCount === 0
      ? 'NOT_EVALUATED'
      : effectiveFormulaCount === 0
        ? 'NO_FORMULAS'
        : formulaFail
          ? 'FAIL'
          : effectiveExternalRefs > 0 || persisted?.formulaCheck === 'VERIFIED_WITH_WARNINGS'
            ? 'VERIFIED_WITH_WARNINGS'
            : 'PASS';

  return {
    status,
    outcomeCategory,
    outcomeLabel,
    unableToVerifyReason,
    headline,
    calculationCheck,
    formulaCheck,
    officialAwardedContractAmount,
    workbookStatedGrandTotal: persisted?.workbookStatedGrandTotal ?? null,
    recalculatedTotal,
    variance,
    roundingDecimals,
    counts: {
      totalRows: classifiedRows.length,
      payItems: effectivePayItems,
      headingsAndNotes: effectiveHeadingsAndNotes,
      subtotals: Math.max(subtotals, persisted?.counts?.subtotals ?? 0),
      grandTotals: Math.max(grandTotals, persisted?.counts?.grandTotals ?? 0),
      priceComponents: priceComponents.length,
      totalFormulasChecked: effectiveFormulaCount,
      validFormulas: Math.max(validFormulas, persisted?.counts?.validFormulas ?? 0),
      brokenFormulas: brokenFormulas + (persisted?.counts?.brokenFormulas ?? 0),
      cachedValueMismatches: persisted?.counts?.cachedValueMismatches ?? 0,
      unsupportedFormulas: persisted?.counts?.unsupportedFormulas ?? 0,
      externalRefFormulas: effectiveExternalRefs,
      hiddenSheetFormulas: persisted?.counts?.hiddenSheetFormulas ?? 0,
      discrepancies: blockingDiscrepancies.length,
    },
    ...(persisted?.worksheetRoles ? { worksheetRoles: persisted.worksheetRoles } : {}),
    ...(persisted?.financialSummary ? { financialSummary: persisted.financialSummary } : {}),
    priceComponents,
    discrepancies,
    classifiedRows,
    ...(detailedClassifiedRows.length > 0 ? { detailedClassifiedRows } : {}),
  };
}

// Re-export helpers for targeted tests
export { colLettersToNumber, colNumberToLetters };
