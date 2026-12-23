# OneSystemsERP — Section 62.18.9 V3.0 Data Reconciliation & Root-Cause Report

- **Date (Asia/Manila):** 2026-12-23
- **Database Verified (Read-Only):** `bitter-wave-87411914 / neondb / br-hidden-snow-bmzwam9u` (`62/62` migrations, `184` FORCE RLS tables)
- **Active Protected Projects:** `TRN-A-2027-001` (`080a0f20-8f96-59e1-82c1-be0c65a91933`) & `TRN-B-2027-001` (`c25e07ac-2f5f-5073-937e-428fb95ef72e`)

## 1. Portfolio Financial Summary (Reconciled to Exact Centavo)

| Metric | TRN-A (`Northpoint`) | TRN-B (`Rivergate`) | Portfolio Total |
|---|---:|---:|---:|
| Original Contract | ₱11,200,000.00 | ₱16,800,000.00 | ₱28,000,000.00 |
| Approved Variations (Net) | +₱560,000.00 | +₱280,000.00 *(+₱840k / −₱560k)* | +₱840,000.00 |
| **Revised Contract** | **₱11,760,000.00** | **₱17,080,000.00** | **₱28,840,000.00** |
| Approved Cost Target (BAC) | ₱8,650,000.00 | ₱13,000,000.00 | ₱21,650,000.00 |
| **Actual Cost (Consumption / Accrual)** | **₱344,200.00** | **₱302,700.00** | **₱646,900.00** |
| Delivered Ledger Basis (`ProjectCostLedger`) | ₱371,000.00 | ₱330,000.00 | ₱701,000.00 |
| Total Billed (Approved Progress) | — | — | ₱6,440,000.00 |
| Total Collected (Verified Receipts) | — | — | ₱3,500,000.00 |
| Receivables (AR) | — | — | ₱2,940,000.00 |
| Open Supplier `AccountsPayable` | ₱0.00 | ₱0.00 | ₱0.00 |
| Open Subcontract Payables | ₱26,000.00 | ₱35,000.00 | **₱61,000.00** |
| Inventory On-Hand (`CEM-001`) | ₱60,000.00 *(60 bag_40kg)* | ₱56,000.00 *(70 bag_40kg)* | **₱116,000.00** |

## 2. TRN-A Cost Basis Bridge (`₱344,200.00` vs Legacy `₱388,857.14` = `+₱44,657.14`)

| Component | Amount (PHP) | Source / Explanation |
|---|---:|---|
| **Authoritative Consumption / Accrual Total** | **₱344,200.00** | `CEM-001` consumed (`40 × ₱1,000 = ₱40,000.00`) + Subcontract Gross (`₱280,000.00`) + Equipment & Maint. (`₱12,000 + ₱3,000 = ₱15,000.00`) + Payroll Gross (`₱8,000.00`) + Petty Cash (`₱1,200.00`) |
| + Delivered vs Consumed Materials | +₱60,000.00 | `100` delivered (`₱100,000.00`) minus `40` consumed (`₱40,000.00`); `60` remain on hand in Inventory |
| + Unfiltered PO Settlement Mirror | +₱17,857.14 | `Expense` row `PV-2026-0002-2mub` (`"Simulated Release to NorthBuild Supply Co. for PO: PO-2026-0001-E1215D \| DR: DR-A002"`, net of VAT) missed by legacy filter |
| − Subcontract Retention Timing | −₱24,000.00 | `INV-1797964803549` retention `₱20,000.00` + `SUB-BILL-TRN-A-01` retention `₱4,000.00` (net `₱256,000.00` vs gross `₱280,000.00`) |
| − Omitted Payroll Gross | −₱8,000.00 | Legacy `reportActions.ts` excluded `PAY-2026-12-PROJ-PROJ-139` |
| − Omitted Petty Cash | −₱1,200.00 | Legacy `reportActions.ts` excluded `PettyCashExpense` rows |
| **Legacy Report Total** | **₱388,857.14** | `344,200.00 + 44,657.14 = 388,857.14` (exact `0.00` residual variance!) |

- **Fix Applied (`apps/aws-backend/src/routes/reportActions.ts`):** Excluded `"Simulated Release to "` / `"Payment to "` / `PV-*` PO settlement mirrors, subcontract/JO payment mirrors, payroll funding mirrors, and linked petty cash `Expense` duplicates; separated `actualCostConsumedAccrual` from `deliveredLedgerTotal`; added `globalSupplierPayables` and `globalSubcontractPayables` passthrough in `src/app/actions/reportActions.ts`.

## 3. Payables Reconciliation (`₱0.00` Supplier vs `₱61,000.00` Subcontract)

| Source Record | Project | Gross | Retention | Net Payable | Remaining Balance | Status |
|---|---|---:|---:|---:|---:|---|
| Open `AccountsPayable` (`0` rows) | Portfolio | ₱0.00 | ₱0.00 | ₱0.00 | ₱0.00 | All supplier AP settled |
| `INV-1797964803549` | TRN-A | ₱200,000.00 | ₱20,000.00 | ₱180,000.00 | ₱0.00 | `PAID` |
| `SUB-BILL-TRN-A-01` | TRN-A | ₱80,000.00 | ₱4,000.00 | ₱76,000.00 | **₱26,000.00** | `APPROVED_FOR_PAYMENT` / `PENDING` |
| `SUB-BILL-TRN-B-01` | TRN-B | ₱150,000.00 | ₱15,000.00 | ₱135,000.00 | **₱35,000.00** | `APPROVED_FOR_PAYMENT` / `PENDING` |
| **Total Outstanding Liabilities** | **Portfolio** | — | — | — | **₱61,000.00** | Reconciled across Finance, Reports & Subcontracting |

## 4. Workforce & Payroll Reconciliation (`PROJ_CUTOFF` & `₱19,200.00`)

- **Why legacy UI showed `12/2026 – 2nd Half`:** Both locked `PayrollPeriod` records store `periodType: 'PROJ_CUTOFF'`, `month: 12`, `year: 2026`, while their actual cutoff dates are in February 2027 (Asia/Manila). The legacy formatter collapsed unknown `periodType` values into `"2nd Half"`.
- **Actual Records (Preserved Untouched):**
  - `PAY-2026-12-PROJ-PROJ-139` (`TRN-A`): `PROJ_CUTOFF`, **Feb 01, 2027 – Feb 06, 2027**, `APPROVED` (`₱8,000.00` gross).
  - `PAY-2026-12-PROJ-PROJ-770` (`TRN-B`): `PROJ_CUTOFF`, **Feb 08, 2027 – Feb 13, 2027**, `APPROVED` (`₱11,200.00` gross).
  - Total aggregate across portfolio: **`4` payrolls · `18` DTRs · `₱19,200.00` gross / net**.
- **Fix Applied:** Added `formatPayrollPeriodType()` and `formatPayrollCutoffRange()` in `src/components/erp/formatters.ts`; `CreatePeriodModal.tsx` now auto-syncs `month`/`year` from `startDate`.

## 5. Variation Order BOQ Item Display (`A01`–`A08` / `B01`–`B06`)

- **Root Cause:** Awarded BOQ rows store worksheet-prefixed keys (`Awarded_BOQ:A01..A08` for TRN-A; `PAGE_1:B01..B06` for TRN-B). The old VO create wizard displayed `item.category` (`"Awarded_BOQ"`) instead of the actual item code.
- **Fix Applied:** Added `src/lib/uboq/boq-item-display.ts` (`extractBoqItemDisplay()`) separating actual item codes (`A01`–`A08` / `B01`–`B06`) from worksheet labels, plus remaining-quantity deduction guards inside the 4-stage VO wizard (`src/app/variation-orders/create/page.tsx`).

## 6. Document Intelligence Reconciliation (`DR-A001` / `DR-A002` & `TRN-A_POW.xlsx`)

- **Operational Date Noise:** Delivery receipts (`DR-A001`, `DR-A002`, `POD`) were previously included in contract date consensus checks, creating spurious date conflicts. Fixed in `src/lib/uboq/contract-document-extractor.ts` (`isAuthoritativeContractSourceDoc()`) and `src/lib/uboq/document-processing-overlay.ts` (separated `operationalDateEvidence`).
- **POW Summary vs Awarded BOQ:** `src/app/projects/[id]/page.tsx` now prioritizes priced `TRN-A_AwardedBOQ.xlsx` over summary-only `TRN-A_POW.xlsx` and renders `data-testid="pow-summary-separation-note"`.

## 7. Multi-Project FORCE RLS Reconciliation (`c90f48e` & `05ae627`)

- **Defect 1 (`f9b19fc` → `c90f48e`):** Under consolidated scope (`ALL_COMPANY` / `ALL_ASSIGNED` / `ALL`), `apps/aws-backend/src/middleware/auth.ts` leaves `backendRlsStorage` unbound because no single concrete project ID exists, causing Neon's `184` FORCE RLS tables to return `0` rows on `/finance` and `/reports`. Fixed by resolving authorized project IDs via `phase9_list_authorized_project_ids` and executing each project inside `backendRlsStorage.run(...)` in `reportActions.ts` and `withUboqRlsContext(...)` in `src/app/reports/page.tsx`.
- **Defect 2 (`05ae627`):** `runInProjectRls` passed non-async arrow functions returning lazy `PrismaPromise` objects in `getInventoryReport()` and `getProjectReport()`. Because `PrismaPromise` defers `$allOperations` until `.then()`, `backendRlsStorage.run(...)` exited before execution, causing `/inventory` and `/api/reports/export?group=operational` to return `0` rows under `ALL_COMPANY` while working on single-project `TRN-A` (`₱60,000.00`) and `TRN-B` (`₱56,000.00`). Fixed by wrapping with `async () => await fn()`, and added matching normalized `ALL_COMPANY` handling in `apps/aws-backend/src/routes/variationOrderActions.ts`.
