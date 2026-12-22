# OneSystemsERP — Section 62.18.1 V1.1 Universal BOQ & Document Costing Mapping Report

**Implementation:** `src/lib/uboq/universal-boq-classifier.ts` (synced to `apps/aws-backend/src/lib/uboq/universalBoqClassifier.ts`)

## 1. Format-Agnostic Semantic Normalization Capabilities
- **Supported Tabular Inputs:** XLSX, XLS, CSV, Native PDF table extracts, OCR PDF table extracts, DOCX tables.
- **Synonym & Reordered Column Resolution:** Automatically detects renamed and reordered columns (`Pay Item`, `Particulars`, `Est. Qty`, `U/M`, `Contract Unit Price`, `Direct Material`, `Direct Labor`, `Plant & Equipment`, `Subcontract Cost`, `Indirect Cost`).
- **Multi-Sheet & Subtotal Deduplication:** Suppresses `Executive Summary` / `Grand Summary` / `Recap` sheets whenever detailed BOQ sheets exist and excludes embedded `Subtotal` / `Grand Total` / `VAT` rows to eliminate double-counting.
- **Zero-Fabrication Selling-Price-Only Guard:** Selling-price-only BOQs return `NORMALIZED_SELLING_ONLY_COSTING_REQUIRED` with `canCertifyContractorBudget = false` and `canGeneratePhysicalMaterialsList = false`.
- **Safe Quarantine for Unrecognized Layouts:** Corrupted or unsupported files return `REVIEW_REQUIRED_UNSUPPORTED_LAYOUT` with `0` fabricated records.
- **Commercial Scope Classification:** Distinguishes `WORK_ACTIVITY_SELLING_ONLY`, `DECOMPOSED_PHYSICAL_MATERIAL`, `SUBCONTRACT_INCLUSIVE` (`isPhysicalInventoryEligible = false`), `OWNER_SUPPLIED_MATERIAL` (excludes material purchase while retaining contractor installation labor/equipment), `PROVISIONAL_SUM_ALLOWANCE`, `OPTIONAL_ALTERNATIVE_ITEM`, and deductive/zero lines.

## 2. Unseen Disposable 3rd Project End-to-End Verification (`PRJ-SYNTH-C-2027-099`)
- **Tax Mode:** `VAT_EXCLUSIVE` at **10%** (non-12% verification!)
- **Custom Policy:** `18%` Min Margin / `82%` Max Cost
- **Verified Results:**
  - Multi-sheet duplicate suppression: `suppressedDuplicateSheetCount = 1`, `excludedSubtotalCount = 1`
  - Exact Selling Gross Total: `PHP 5,400,000`
  - Exact Supported Execution Cost: `PHP 4,280,000`
  - Subcontract Inclusive (`C-300`): `isPhysicalInventoryEligible = false`
  - 100% Deductive VO (`C-400A`, `2 → 0 set`): `zeroDeductQty = 0` (no falsy fallback!)
  - Reconciled Post-VO EAC: `PHP 4,060,000`, Forecast Profit: `PHP 1,040,000`, Margin: `20.39%` (`GREEN`), Variance: `PHP 0.00`
  - Corrupted Scan Quarantine: `REVIEW_REQUIRED_UNSUPPORTED_LAYOUT`
  - **Verdict:** **PASS**
