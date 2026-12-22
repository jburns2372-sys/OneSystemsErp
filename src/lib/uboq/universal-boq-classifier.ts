/**
 * OneSystemsERP Section 62.18.1 (Section 8) — Universal BOQ & Document Costing Semantic Classifier
 *
 * Pure deterministic, format-agnostic semantic normalizer operating across XLSX, XLS, CSV,
 * Native PDF, OCR PDF, and DOCX tabular extracts.
 *
 * Enforces:
 *  - Semantic column matching across renamed / reordered headers & multi-level headings
 *  - Multi-sheet deduplication & embedded subtotal / summary-sheet double-count prevention
 *  - Strict separation of Client Selling Price vs Contractor Direct / Indirect / Material Cost
 *  - Zero fabrication: selling-price-only BOQs NEVER manufacture approved contractor or material budgets
 *  - Lump-sum, unit-rate, supply-only, supply-and-install, labor-only, subcontracted, owner-supplied,
 *    provisional sums, optional/alternative, and deductive/negative/zero line handling
 *  - Safe quarantine (`REVIEW_REQUIRED`) for unrecognized or unsupported layouts
 */

export type BoqContractArrangement =
  | 'LUMP_SUM'
  | 'UNIT_RATE'
  | 'SUPPLY_ONLY'
  | 'SUPPLY_AND_INSTALL'
  | 'LABOR_ONLY'
  | 'MIXED';

export type BoqTaxTreatmentMode =
  | 'VAT_INCLUSIVE'
  | 'VAT_EXCLUSIVE'
  | 'NON_VAT'
  | 'ZERO_RATED';

export type BoqLineCostClassification =
  | 'WORK_ACTIVITY_SELLING_ONLY'
  | 'DECOMPOSED_PHYSICAL_MATERIAL'
  | 'EQUIPMENT_SUPPLY_PERMANENT'
  | 'EQUIPMENT_OPERATING_RENTAL'
  | 'DIRECT_LABOR_SCOPE'
  | 'SUBCONTRACT_INCLUSIVE'
  | 'SUBCONTRACT_LABOR_ONLY'
  | 'OWNER_SUPPLIED_MATERIAL'
  | 'PROVISIONAL_SUM_ALLOWANCE'
  | 'OPTIONAL_ALTERNATIVE_ITEM'
  | 'PRELIMINARIES_INDIRECT'
  | 'CONSUMABLE_NON_STOCK'
  | 'SUBTOTAL_EXCLUDED'
  | 'UNCLASSIFIED_REVIEW_REQUIRED';

export interface RawSheetInput {
  sheetName: string;
  sourceDocument: string;
  sourceRevision?: string;
  pageNumber?: number;
  rows: Array<Array<unknown>>;
}

export interface NormalizedFinancialBoqLine {
  sourceDocument: string;
  sheet: string;
  page: number | null;
  row: number;
  cellRef: string;
  originalItemCode: string;
  wbsReference: string;
  originalDescription: string;
  standardizedDescription: string;
  parentHeading: string | null;
  unitOfMeasure: string;
  quantity: number;
  sellingUnitPrice: number | null;
  sellingLineAmount: number | null;
  directMaterialCost: number | null;
  directLaborCost: number | null;
  equipmentCost: number | null;
  subcontractCost: number | null;
  indirectCost: number | null;
  totalExecutionCost: number | null;
  profitOrMarkupAmount: number | null;
  taxTreatment: BoqTaxTreatmentMode;
  vatRatePct: number;
  classification: BoqLineCostClassification;
  isDeductive: boolean;
  isPhysicalInventoryEligible: boolean;
  isExcludedFromTotal: boolean;
  exclusionReason: string | null;
  mappingMethod: 'EXACT_HEADER' | 'SYNONYM_HEADER' | 'REVIEW_REQUIRED';
  mappingConfidence: number;
  approvalStatus: 'EXTRACTED_PENDING_REVIEW' | 'UNSUPPORTED_LAYOUT_QUARANTINED';
  sourceRevision: string;
}

export interface UniversalBoqNormalizationResult {
  status: 'NORMALIZED' | 'NORMALIZED_SELLING_ONLY_COSTING_REQUIRED' | 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT';
  arrangementDetected: BoqContractArrangement;
  taxTreatment: BoqTaxTreatmentMode;
  vatRatePct: number;
  detectedColumns: Record<string, { index: number; headerText: string; method: 'EXACT_HEADER' | 'SYNONYM_HEADER' }>;
  normalizedLines: NormalizedFinancialBoqLine[];
  excludedSubtotalCount: number;
  suppressedDuplicateSheetCount: number;
  unresolvedItems: Array<{ sheet: string; row: number; reason: string; rawText: string }>;
  totals: {
    sellingGrossTotal: number;
    sellingNetExVatTotal: number;
    supportedDirectMaterialTotal: number | null;
    supportedDirectLaborTotal: number | null;
    supportedEquipmentTotal: number | null;
    supportedSubcontractTotal: number | null;
    supportedIndirectTotal: number | null;
    supportedTotalExecutionCost: number | null;
    hasSupportedCostDecomposition: boolean;
    canCertifyContractorBudget: boolean;
    canGeneratePhysicalMaterialsList: boolean;
  };
  warnings: string[];
}

const COLUMN_SYNONYMS: Record<string, RegExp[]> = {
  itemCode: [/^(item\s*(no\.?|code|#|id)?|wbs(\s*id|\s*code)?|pay\s*item|boq\s*code|ref\.?|code)$/i],
  description: [/^(description|work\s*description|item\s*description|scope(\s*of\s*work)?|particulars|material(\s*name|\s*\/\s*spec.*)?|specification|activity)$/i],
  unit: [/^(unit|uom|u\/m|unit\s*of\s*measure|meas\.?)$/i],
  quantity: [/^(qty|quantity|est\.?\s*qty|approved\s*qty|boq\s*qty|contract\s*qty|vol\.?)$/i],
  sellingUnitPrice: [/^(unit\s*price|unit\s*rate|contract\s*rate|selling\s*rate|bid\s*rate|rate(\s*\(php\))?|unit\s*cost(\s*\(php\))?|price\s*\/\s*unit)$/i],
  sellingAmount: [/^(amount|total\s*amount|line\s*amount|contract\s*amount|total\s*price|awarded(\s*gross)?(\s*contract)?|total(\s*\(php\))?|extended\s*amount|bid\s*amount)$/i],
  directMaterialCost: [/^(material(s)?(\s*cost|\s*direct|\s*\(ade\)|\s*\(php\))?|direct\s*material(s)?)$/i],
  directLaborCost: [/^(labor(\s*cost|\s*direct|\s*\(ade\)|\s*\(php\))?|direct\s*labor|labour(\s*cost)?)$/i],
  equipmentCost: [/^(equipment(\s*cost|\s*ops|\s*\(ade\)|\s*\(php\))?|plant(\s*&\s*equipment)?)$/i],
  subcontractCost: [/^(subcontract(\s*cost|\s*amount|\s*\(php\))?|subcon(\s*cost)?)$/i],
  indirectCost: [/^(indirect(\s*cost|\s*\/\s*ocm.*)?|ocm|overhead(\s*&\s*admin)?)$/i],
  totalExecutionCost: [/^(total\s*(direct\s*)?cost|execution\s*cost|ade(\s*total)?|total\s*ade|contractor\s*(target|direct|full[\s-]*cost)(\s*cost|\s*target)?|full[\s-]*cost\s*target)$/i],
};

const SUBTOTAL_ROW_RE =
  /^\s*(sub[\s-]*total|total\b|grand\s*total|carried\s*forward|brought\s*forward|page\s*total|section\s*total|summary\s*total|add\s*:?\s*vat|output\s*vat|12%\s*vat|net\s*total)\b/i;

const SUMMARY_SHEET_RE = /(^|\b)(executive\s*)?(grand\s*)?(summary|recap|recapitulation|abstract|overview|cover|index|notes)(\b|$)/i;

const WORK_ACTIVITY_RE =
  /\b(excavation|earthworks|mobilization|demobilization|preliminaries|installation|reinstatement|paving|testing|commissioning|turnover|manholes?\s*\/?\s*structures|drainage\s*installation|structural\s*concrete|masonry\s*\/?\s*partitions|granular\s*bedding|hauling|clearing|grubbing|demolition)\b/i;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t || t === '-' || t === '—' || /^n\/?a$/i.test(t)) return null;
    // Support accounting parentheses e.g. "(560,000.00)" as negative deductive numbers!
    const isParenNeg = /^\(.*\)$/.test(t);
    const cleaned = t.replace(/[₱$,()\s]/g, '');
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return null;
    return isParenNeg ? -Math.abs(n) : n;
  }
  return null;
}

function classifyBoqLine(params: {
  description: string;
  unit: string;
  hasDirectBreakdown: boolean;
  subcontractCost: number | null;
  directMaterialCost: number | null;
  directLaborCost: number | null;
  equipmentCost: number | null;
  arrangement: BoqContractArrangement;
}): { classification: BoqLineCostClassification; physicalEligible: boolean } {
  const d = params.description.toLowerCase();
  const u = params.unit.toLowerCase();

  if (/\b(owner[\s-]*supplied|client[\s-]*supplied|osm|free[\s-]*issue)\b/i.test(d)) {
    return { classification: 'OWNER_SUPPLIED_MATERIAL', physicalEligible: false };
  }
  if (/\b(provisional\s*sum|prime\s*cost|pc\s*sum|allowance|contingency)\b/i.test(d)) {
    return { classification: 'PROVISIONAL_SUM_ALLOWANCE', physicalEligible: false };
  }
  if (/\b(optional|alternative|alternate\s*item)\b/i.test(d)) {
    return { classification: 'OPTIONAL_ALTERNATIVE_ITEM', physicalEligible: false };
  }
  if (/\b(mobilization|demobilization|preliminaries|bonds?\b|insurance|permits?|site\s*overhead|general\s*requirements)\b/i.test(d)) {
    return { classification: 'PRELIMINARIES_INDIRECT', physicalEligible: false };
  }
  if (/\bsubcontract/i.test(d) || (params.subcontractCost !== null && params.subcontractCost > 0)) {
    if (/\blabor[\s-]*only\b/i.test(d)) {
      return { classification: 'SUBCONTRACT_LABOR_ONLY', physicalEligible: false };
    }
    return { classification: 'SUBCONTRACT_INCLUSIVE', physicalEligible: false };
  }
  if (/\b(rental|equipment\s*operat|backhoe\s*hours|crane\s*hire)\b/i.test(d)) {
    return { classification: 'EQUIPMENT_OPERATING_RENTAL', physicalEligible: false };
  }
  if (/\blabor[\s-]*only\b/i.test(d) || params.arrangement === 'LABOR_ONLY') {
    return { classification: 'DIRECT_LABOR_SCOPE', physicalEligible: false };
  }
  if (/\b(hvac\s*(unit|equipment)|chiller|generator|elevator|transformer|pump\s*set|switchgear)\b/i.test(d) && !/\binstallation\b/i.test(d)) {
    return { classification: 'EQUIPMENT_SUPPLY_PERMANENT', physicalEligible: params.hasDirectBreakdown || params.arrangement === 'SUPPLY_ONLY' };
  }
  if (WORK_ACTIVITY_RE.test(d)) {
    return { classification: 'WORK_ACTIVITY_SELLING_ONLY', physicalEligible: false };
  }
  // Never classify an awarded BOQ selling line as physical inventory unless explicit material decomposition or pure supply-only cost basis exists!
  if (params.arrangement === 'SUPPLY_ONLY' && params.directMaterialCost !== null) {
    return { classification: 'DECOMPOSED_PHYSICAL_MATERIAL', physicalEligible: true };
  }
  if (u === 'lot' || u === 'ls' || u === 'lump sum') {
    return { classification: 'WORK_ACTIVITY_SELLING_ONLY', physicalEligible: false };
  }
  return {
    classification: params.hasDirectBreakdown ? 'DECOMPOSED_PHYSICAL_MATERIAL' : 'WORK_ACTIVITY_SELLING_ONLY',
    physicalEligible: Boolean(params.hasDirectBreakdown && params.directMaterialCost !== null && params.directMaterialCost > 0 && !WORK_ACTIVITY_RE.test(d)),
  };
}

export function normalizeUniversalBoqWorkbook(params: {
  sheets: RawSheetInput[];
  taxTreatment?: BoqTaxTreatmentMode;
  vatRatePct?: number;
  arrangementHint?: BoqContractArrangement;
}): UniversalBoqNormalizationResult {
  const taxTreatment: BoqTaxTreatmentMode = params.taxTreatment || 'VAT_INCLUSIVE';
  const vatRatePct =
    taxTreatment === 'NON_VAT' || taxTreatment === 'ZERO_RATED'
      ? 0
      : Number.isFinite(params.vatRatePct)
        ? Number(params.vatRatePct)
        : 12;

  const warnings: string[] = [];
  const unresolvedItems: Array<{ sheet: string; row: number; reason: string; rawText: string }> = [];
  const normalizedLines: NormalizedFinancialBoqLine[] = [];
  const detectedColumns: Record<string, { index: number; headerText: string; method: 'EXACT_HEADER' | 'SYNONYM_HEADER' }> = {};

  let excludedSubtotalCount = 0;
  let suppressedDuplicateSheetCount = 0;

  // Multi-sheet duplicate summary suppression: if both detailed sheets and a Summary/Recap sheet exist, skip Summary sheet totals!
  const hasDetailedSheets = params.sheets.some((s) => !SUMMARY_SHEET_RE.test(s.sheetName.trim()));
  const seenItemKeys = new Set<string>();

  for (const sheet of params.sheets) {
    const isSummarySheet = SUMMARY_SHEET_RE.test(sheet.sheetName.trim());
    if (isSummarySheet && hasDetailedSheets) {
      suppressedDuplicateSheetCount++;
      warnings.push(`Suppressed summary sheet "${sheet.sheetName}" to prevent multi-sheet double-counting against detailed BOQ sheets.`);
      continue;
    }

    // Locate header row (handles multi-level / merged headings by scanning top 15 rows and coalescing adjacent header rows!)
    let headerRowIdx = -1;
    let colMap: Record<string, { index: number; headerText: string; method: 'EXACT_HEADER' | 'SYNONYM_HEADER' }> = {};

    const scanLimit = Math.min(sheet.rows.length, 15);
    for (let r = 0; r < scanLimit; r++) {
      const row = sheet.rows[r] || [];
      const prevRow = r > 0 ? sheet.rows[r - 1] || [] : [];
      const candidateMap: typeof colMap = {};

      for (let c = 0; c < row.length; c++) {
        const cellText = String(row[c] ?? '').replace(/\s+/g, ' ').trim();
        const combinedText = `${String(prevRow[c] ?? '').trim()} ${cellText}`.replace(/\s+/g, ' ').trim();
        for (const [field, patterns] of Object.entries(COLUMN_SYNONYMS)) {
          if (candidateMap[field]) continue;
          if (cellText && patterns.some((re) => re.test(cellText))) {
            candidateMap[field] = { index: c, headerText: cellText, method: 'EXACT_HEADER' };
          } else if (combinedText && combinedText !== cellText && patterns.some((re) => re.test(combinedText))) {
            candidateMap[field] = { index: c, headerText: combinedText, method: 'SYNONYM_HEADER' };
          }
        }
      }

      if (candidateMap.description && (candidateMap.sellingAmount || candidateMap.sellingUnitPrice || candidateMap.directMaterialCost || candidateMap.totalExecutionCost)) {
        headerRowIdx = r;
        colMap = candidateMap;
        Object.assign(detectedColumns, candidateMap);
        break;
      }
    }

    if (headerRowIdx === -1) {
      unresolvedItems.push({
        sheet: sheet.sheetName,
        row: 1,
        reason: 'UNSUPPORTED_OR_UNRECOGNIZED_LAYOUT: No recognizable BOQ/estimate header columns found; quarantined for manual review without corrupting approved data.',
        rawText: JSON.stringify((sheet.rows[0] || []).slice(0, 6)),
      });
      continue;
    }

    let currentHeading: string | null = null;
    for (let r = headerRowIdx + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] || [];
      const nonEmpty = row.filter((x) => x !== null && x !== undefined && String(x).trim() !== '');
      if (nonEmpty.length === 0) continue;

      const rawCode = colMap.itemCode ? String(row[colMap.itemCode.index] ?? '').trim() : '';
      const rawDesc = colMap.description ? String(row[colMap.description.index] ?? '').replace(/\s+/g, ' ').trim() : '';
      const rawUnit = colMap.unit ? String(row[colMap.unit.index] ?? '').trim() : '';
      const qtyVal = colMap.quantity ? parseNum(row[colMap.quantity.index]) : null;
      const sellRate = colMap.sellingUnitPrice ? parseNum(row[colMap.sellingUnitPrice.index]) : null;
      const sellAmtRaw = colMap.sellingAmount ? parseNum(row[colMap.sellingAmount.index]) : null;
      const matCost = colMap.directMaterialCost ? parseNum(row[colMap.directMaterialCost.index]) : null;
      const labCost = colMap.directLaborCost ? parseNum(row[colMap.directLaborCost.index]) : null;
      const eqpCost = colMap.equipmentCost ? parseNum(row[colMap.equipmentCost.index]) : null;
      const subCost = colMap.subcontractCost ? parseNum(row[colMap.subcontractCost.index]) : null;
      const indCost = colMap.indirectCost ? parseNum(row[colMap.indirectCost.index]) : null;
      const execTotalRaw = colMap.totalExecutionCost ? parseNum(row[colMap.totalExecutionCost.index]) : null;

      if (!rawDesc && !rawCode) continue;

      // Exclude subtotals / totals / carried-forward rows
      if (SUBTOTAL_ROW_RE.test(rawDesc) || SUBTOTAL_ROW_RE.test(rawCode)) {
        excludedSubtotalCount++;
        continue;
      }

      // Detect hierarchical section headings (text present, no numeric pricing/qty)
      const hasAnyNum =
        qtyVal !== null ||
        sellRate !== null ||
        sellAmtRaw !== null ||
        matCost !== null ||
        labCost !== null ||
        eqpCost !== null ||
        execTotalRaw !== null;
      if (!hasAnyNum && rawDesc) {
        currentHeading = rawCode ? `${rawCode} — ${rawDesc}` : rawDesc;
        continue;
      }

      const quantity = qtyVal ?? (rawUnit.toLowerCase() === 'lot' || rawUnit.toLowerCase() === 'ls' ? 1 : 0);
      const sellingLineAmount =
        sellAmtRaw !== null
          ? round2(sellAmtRaw)
          : sellRate !== null
            ? round2(quantity * sellRate)
            : null;
      const sellingUnitPrice =
        sellRate !== null
          ? sellRate
          : sellingLineAmount !== null && quantity !== 0
            ? round2(sellingLineAmount / quantity)
            : null;

      const hasDirectBreakdown =
        matCost !== null || labCost !== null || eqpCost !== null || subCost !== null || execTotalRaw !== null;
      const computedDirectSum =
        matCost !== null || labCost !== null || eqpCost !== null || subCost !== null
          ? round2((matCost || 0) + (labCost || 0) + (eqpCost || 0) + (subCost || 0))
          : null;
      const totalExecutionCost =
        execTotalRaw !== null
          ? round2(execTotalRaw)
          : computedDirectSum !== null
            ? round2(computedDirectSum + (indCost || 0))
            : null;

      const dedupKey = `${rawCode.toUpperCase()}|${rawDesc.toLowerCase()}|${rawUnit.toLowerCase()}|${quantity}|${sellingLineAmount ?? ''}`;
      if (seenItemKeys.has(dedupKey)) {
        suppressedDuplicateSheetCount++;
        warnings.push(`Suppressed duplicate line "${rawCode || rawDesc}" on sheet "${sheet.sheetName}" row ${r + 1}.`);
        continue;
      }
      seenItemKeys.add(dedupKey);

      const arrangement: BoqContractArrangement =
        params.arrangementHint ||
        (rawUnit.toLowerCase() === 'lot' || rawUnit.toLowerCase() === 'ls' ? 'LUMP_SUM' : 'UNIT_RATE');

      const { classification, physicalEligible } = classifyBoqLine({
        description: rawDesc,
        unit: rawUnit,
        hasDirectBreakdown,
        subcontractCost: subCost,
        directMaterialCost: matCost,
        directLaborCost: labCost,
        equipmentCost: eqpCost,
        arrangement,
      });

      const isOptional = classification === 'OPTIONAL_ALTERNATIVE_ITEM';
      const isOsm = classification === 'OWNER_SUPPLIED_MATERIAL';
      const isPureFreeIssueOsm =
        isOsm &&
        (sellingLineAmount === null || sellingLineAmount === 0) &&
        !((labCost ?? 0) > 0 || (eqpCost ?? 0) > 0 || (subCost ?? 0) > 0);
      const effectiveMatCost = isOsm ? 0 : matCost !== null ? round2(matCost) : null;
      const effectiveTotalExec = isOsm && matCost !== null && matCost > 0 && totalExecutionCost !== null
        ? round2(totalExecutionCost - matCost)
        : totalExecutionCost;
      const isDeductive = (sellingLineAmount !== null && sellingLineAmount < 0) || quantity < 0;

      const sellExVat =
        sellingLineAmount !== null
          ? taxTreatment === 'VAT_INCLUSIVE' && vatRatePct > 0
            ? round2(sellingLineAmount / (1 + vatRatePct / 100))
            : round2(sellingLineAmount)
          : null;
      const profitOrMarkupAmount =
        sellExVat !== null && effectiveTotalExec !== null ? round2(sellExVat - effectiveTotalExec) : null;

      normalizedLines.push({
        sourceDocument: sheet.sourceDocument,
        sheet: sheet.sheetName,
        page: sheet.pageNumber ?? null,
        row: r + 1,
        cellRef: `${sheet.sheetName}!R${r + 1}`,
        originalItemCode: rawCode || `ROW-${r + 1}`,
        wbsReference: rawCode || `ROW-${r + 1}`,
        originalDescription: rawDesc,
        standardizedDescription: rawDesc,
        parentHeading: currentHeading,
        unitOfMeasure: rawUnit || 'lot',
        quantity,
        sellingUnitPrice,
        sellingLineAmount,
        directMaterialCost: effectiveMatCost,
        directLaborCost: labCost !== null ? round2(labCost) : null,
        equipmentCost: eqpCost !== null ? round2(eqpCost) : null,
        subcontractCost: subCost !== null ? round2(subCost) : null,
        indirectCost: indCost !== null ? round2(indCost) : null,
        totalExecutionCost: effectiveTotalExec,
        profitOrMarkupAmount,
        taxTreatment,
        vatRatePct,
        classification,
        isDeductive,
        isPhysicalInventoryEligible: physicalEligible,
        isExcludedFromTotal: isOptional || isPureFreeIssueOsm,
        exclusionReason: isOptional
          ? 'Optional/alternative item excluded from base contract total until exercised'
          : isPureFreeIssueOsm
            ? 'Free-issue owner-supplied material excluded from contractor contract & purchase totals'
            : isOsm
              ? 'Owner-supplied material purchase excluded (installation labor/equipment retained)'
              : null,
        mappingMethod: Object.values(colMap).some((m) => m.method === 'SYNONYM_HEADER')
          ? 'SYNONYM_HEADER'
          : 'EXACT_HEADER',
        mappingConfidence: Object.values(colMap).some((m) => m.method === 'SYNONYM_HEADER') ? 0.92 : 0.99,
        approvalStatus: 'EXTRACTED_PENDING_REVIEW',
        sourceRevision: sheet.sourceRevision || 'v1',
      });
    }
  }

  if (normalizedLines.length === 0) {
    return {
      status: 'REVIEW_REQUIRED_UNSUPPORTED_LAYOUT',
      arrangementDetected: params.arrangementHint || 'MIXED',
      taxTreatment,
      vatRatePct,
      detectedColumns,
      normalizedLines: [],
      excludedSubtotalCount,
      suppressedDuplicateSheetCount,
      unresolvedItems,
      totals: {
        sellingGrossTotal: 0,
        sellingNetExVatTotal: 0,
        supportedDirectMaterialTotal: null,
        supportedDirectLaborTotal: null,
        supportedEquipmentTotal: null,
        supportedSubcontractTotal: null,
        supportedIndirectTotal: null,
        supportedTotalExecutionCost: null,
        hasSupportedCostDecomposition: false,
        canCertifyContractorBudget: false,
        canGeneratePhysicalMaterialsList: false,
      },
      warnings: [
        ...warnings,
        'Unrecognized or unsupported BOQ layout quarantined for review. Zero selling or cost records were fabricated.',
      ],
    };
  }

  const included = normalizedLines.filter((l) => !l.isExcludedFromTotal);
  const sellingGrossTotal = round2(included.reduce((s, l) => s + (l.sellingLineAmount ?? 0), 0));
  const sellingNetExVatTotal =
    taxTreatment === 'VAT_INCLUSIVE' && vatRatePct > 0
      ? round2(sellingGrossTotal / (1 + vatRatePct / 100))
      : sellingGrossTotal;

  const hasMat = included.some((l) => l.directMaterialCost !== null);
  const hasLab = included.some((l) => l.directLaborCost !== null);
  const hasEqp = included.some((l) => l.equipmentCost !== null);
  const hasSub = included.some((l) => l.subcontractCost !== null);
  const hasInd = included.some((l) => l.indirectCost !== null);
  const hasExec = included.some((l) => l.totalExecutionCost !== null);

  const supportedDirectMaterialTotal = hasMat ? round2(included.reduce((s, l) => s + (l.directMaterialCost ?? 0), 0)) : null;
  const supportedDirectLaborTotal = hasLab ? round2(included.reduce((s, l) => s + (l.directLaborCost ?? 0), 0)) : null;
  const supportedEquipmentTotal = hasEqp ? round2(included.reduce((s, l) => s + (l.equipmentCost ?? 0), 0)) : null;
  const supportedSubcontractTotal = hasSub ? round2(included.reduce((s, l) => s + (l.subcontractCost ?? 0), 0)) : null;
  const supportedIndirectTotal = hasInd ? round2(included.reduce((s, l) => s + (l.indirectCost ?? 0), 0)) : null;
  const supportedTotalExecutionCost = hasExec ? round2(included.reduce((s, l) => s + (l.totalExecutionCost ?? 0), 0)) : null;

  const hasSupportedCostDecomposition = Boolean(hasExec || (hasMat && (hasLab || hasEqp || hasSub)));
  const unitSet = new Set(included.map((l) => l.unitOfMeasure.toLowerCase()));
  const arrangementDetected: BoqContractArrangement =
    params.arrangementHint ||
    (unitSet.size === 1 && (unitSet.has('lot') || unitSet.has('ls'))
      ? 'LUMP_SUM'
      : unitSet.has('lot') || unitSet.has('ls')
        ? 'MIXED'
        : 'UNIT_RATE');

  if (!hasSupportedCostDecomposition) {
    warnings.push(
      'Selling-price-only BOQ detected: contractor execution budget and physical Master Materials List cannot be manufactured from selling prices alone; supporting DUPA/estimate or resource takeoff is required.'
    );
  }

  return {
    status: hasSupportedCostDecomposition ? 'NORMALIZED' : 'NORMALIZED_SELLING_ONLY_COSTING_REQUIRED',
    arrangementDetected,
    taxTreatment,
    vatRatePct,
    detectedColumns,
    normalizedLines,
    excludedSubtotalCount,
    suppressedDuplicateSheetCount,
    unresolvedItems,
    totals: {
      sellingGrossTotal,
      sellingNetExVatTotal,
      supportedDirectMaterialTotal,
      supportedDirectLaborTotal,
      supportedEquipmentTotal,
      supportedSubcontractTotal,
      supportedIndirectTotal,
      supportedTotalExecutionCost,
      hasSupportedCostDecomposition,
      canCertifyContractorBudget: hasSupportedCostDecomposition && supportedTotalExecutionCost !== null && supportedTotalExecutionCost > 0,
      canGeneratePhysicalMaterialsList: Boolean(hasMat && supportedDirectMaterialTotal !== null),
    },
    warnings,
  };
}
