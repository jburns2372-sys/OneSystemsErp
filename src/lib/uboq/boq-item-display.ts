/**
 * Shared Awarded BOQ Item Display Helper (Section 62.18.9 V3.0 — §14)
 *
 * Splits composite stored item codes like "Awarded_BOQ:A01" or "PAGE_1:B03" into
 * their actual item number ("A01", "B03") and source worksheet/page provenance
 * ("Awarded_BOQ", "PAGE_1") without ever fabricating or mutating stored identifiers.
 */

export interface BoqItemDisplay {
  readonly itemNumber: string;
  readonly sourceSheet: string | null;
  readonly rawItemCode: string;
}

export function extractBoqItemDisplay(
  itemCode?: string | null,
  category?: string | null
): BoqItemDisplay {
  const rawCode = String(itemCode || '').trim();
  const rawCat = String(category || '').trim();

  if (rawCode.includes(':')) {
    const idx = rawCode.lastIndexOf(':');
    const prefix = rawCode.slice(0, idx).trim();
    const suffix = rawCode.slice(idx + 1).trim();
    if (suffix) {
      return {
        itemNumber: suffix,
        sourceSheet: prefix || rawCat || null,
        rawItemCode: rawCode,
      };
    }
  }

  // If itemCode is present and does not merely duplicate a worksheet placeholder name, use it.
  if (rawCode) {
    const sourceSheet = rawCat && rawCat !== rawCode ? rawCat : null;
    return {
      itemNumber: rawCode,
      sourceSheet,
      rawItemCode: rawCode,
    };
  }

  return {
    itemNumber: rawCat || '—',
    sourceSheet: null,
    rawItemCode: '',
  };
}
