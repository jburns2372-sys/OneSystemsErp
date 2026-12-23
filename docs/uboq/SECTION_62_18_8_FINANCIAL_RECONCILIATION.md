# OneSystemsERP — Section 62.18.8 Independent Financial & EVM Reconciliation

- **Generated (Asia/Manila):** 2026-12-23T14:14:04+08:00
- **Evidence Source:** `docs/uboq/SECTION_62_18_8_BROWSER_TRANSACTION_RECEIPT.json` (`27/27 PASS`) & `docs/uboq/SECTION_62_18_7_STABLE_READONLY_RECEIPT.json` (`12/12 PASS`)
- **Unexplained Financial Variance:** **PHP 0.00**

## 1. Isolated Hosted Contract, Accomplishment, Billing & Collection Reconciliation

### A. Lump-Sum / Mixed Contract Project (`QA-E2E-A`)
| Financial Stage | Expected Value (Independent) | Actual Persisted / Displayed | Variance | Status |
|---|---:|---:|---:|---|
| Original Awarded BOQ Total | PHP 14,000,000.00 | PHP 14,000,000.00 | PHP 0.00 | RECONCILED |
| Approved Variations (Net: +50k / -80k; Pending +300k Excluded) | -PHP 30,000.00 | -PHP 30,000.00 | PHP 0.00 | RECONCILED |
| Revised Approved Contract | PHP 13,970,000.00 | PHP 13,970,000.00 | PHP 0.00 | RECONCILED |
| Claimed Accomplishment (`LS-01` 25% = 500k + `UR-01` 10 m2 = 50k) | PHP 550,000.00 | PHP 550,000.00 | PHP 0.00 | RECONCILED |
| Partial Inspection & Director Approved (`LS-01` 0.25 + `UR-01` 8 m2, 2 m2 deferred) | PHP 540,000.00 | PHP 540,000.00 | PHP 0.00 | RECONCILED |
| Progress Billing Gross | PHP 540,000.00 | PHP 540,000.00 | PHP 0.00 | RECONCILED |
| Less: Retention (10%) & WHT (2%) | -PHP 64,800.00 | -PHP 64,800.00 | PHP 0.00 | RECONCILED |
| Net Amount Due | **PHP 475,200.00** | **PHP 475,200.00** | PHP 0.00 | RECONCILED |
| Partial Collection #1 (Browser Wizard) -> `PARTIALLY_PAID` | PHP 200,000.00 (Bal 275,200) | PHP 200,000.00 (Bal 275,200) | PHP 0.00 | RECONCILED |
| Authorized Reversal (Inline Modal) -> Reverted to `APPROVED` | PHP 0.00 (Bal 475,200) | PHP 0.00 (Bal 475,200) | PHP 0.00 | RECONCILED |
| Replacement Partial (250k) + Final (225.2k) -> Automatic `PAID` | PHP 475,200.00 (Bal 0.00) | PHP 475,200.00 (Bal 0.00) | PHP 0.00 | RECONCILED |

### B. Unit-Rate Contract Project with Mobilization Advance (`QA-E2E-B`)
| Financial Stage | Expected Value (Independent) | Actual Persisted / Displayed | Variance | Status |
|---|---:|---:|---:|---|
| Approved Accomplishment (`DRN-01`: 50 lm × PHP 4,000) | PHP 200,000.00 | PHP 200,000.00 | PHP 0.00 | RECONCILED |
| Progress Billing Gross | PHP 200,000.00 | PHP 200,000.00 | PHP 0.00 | RECONCILED |
| Less: Retention (20k) + WHT (4k) + Advance Recovery (25k) | -PHP 49,000.00 | -PHP 49,000.00 | PHP 0.00 | RECONCILED |
| Net Amount Due | **PHP 151,000.00** | **PHP 151,000.00** | PHP 0.00 | RECONCILED |
| Partial (100k -> `PARTIALLY_PAID`) + Final (51k -> Automatic `PAID`) | PHP 151,000.00 (Bal 0.00) | PHP 151,000.00 (Bal 0.00) | PHP 0.00 | RECONCILED |

## 2. Schedule & Cost-Based Earned Value Numerical Reconciliation (`B-EVM-01`–`B-EVM-04`)

| Metric | Basis / Formula | Expected | Actual Displayed / DB | Variance |
|---|---|---:|---:|---:|
| Linked `ScheduleActivity` Progress | `(2,000,000 × 25% + 500,000 × 8%) / 2,500,000` | `21.60%` | `21.60%` (`IN_PROGRESS`) | `0.00%` |
| Approved Schedule Baseline Dates & Revision | Immutable baseline preservation check | Unchanged (Rev 1) | Unchanged (Rev 1) | `0` |
| Physical Progress `%` vs. Pre-Billing Financial `%` | `540,000 / 13,970,000` vs `0 / 13,970,000` | `3.87%` vs `0.00%` | `3.87%` vs `0.00%` | `0.00%` |
| Cost Budget at Completion (`BAC`) | `UboqContractorTargetBudget` (**never** selling price `13.97M`) | PHP 9,700,000.00 | PHP 9,700,000.00 | PHP 0.00 |
| Earned Value (`EV = BAC × Physical %`) | `9,700,000 × 3.87%` | PHP 375,390.00 | PHP 375,390.00 | PHP 0.00 |
| Actual Cost (`AC`) | Payroll (`1575`) + Equip (`40000`) + Direct Exp (`90000`) + Subcontract (`100000`) | PHP 231,575.00 | PHP 231,575.00 | PHP 0.00 |
| Cost Variance (`CV = EV - AC`) | `375,390.00 - 231,575.00` | +PHP 143,815.00 | PHP 143,815.00 | PHP 0.00 |
| Cost Performance Index (`CPI = EV / AC`) | `375,390 / 231,575` | `1.62` | `1.62` | `0.00` |
| Estimate at Completion (`EAC = BAC / CPI`) | `9,700,000 / 1.62` | PHP 5,987,654.32 | PHP 5,987,654.32 | PHP 0.00 |
| Planned Value (`PV`) / Schedule Variance (`SV`) / `SPI` | Elapsed time across baseline `2026-10-01 -> 2027-03-31` | Reconciled | PV 4,462,000.00 / SV -4,086,610.00 / SPI `0.08` | Within clock tolerance |
| Project Without Cost Baseline (`QA-E2E-B`) | Zero target budget, selling price PHP 1.2M+ | `Insufficient baseline data` (PHP 0.00) | `Insufficient baseline data` (PHP 0.00) | `0` |

## 3. Live Owner Training Portfolio Preservation (`br-hidden-snow-bmzwam9u`)

- **Northpoint (`TRN-A-2027-001`):** Revised Contract PHP 11,760,000.00 · Approved `TRN-A Claim 1` PHP 2,520,000.00 · `PB-2026-001-9731` Net Due PHP 2,217,600.00 · Collected PHP 1,500,000.00 · Outstanding PHP 717,600.00 (`PARTIALLY_PAID`) · Now also accurately recognizes approved Payroll (PHP 8,000.00) without subcontract double-counting.
- **Rivergate (`TRN-B-2027-001`):** Revised Contract PHP 17,080,000.00 · Approved `TRN-B Claim 1` PHP 3,920,000.00 · `PB-2026-001-6904` Net Due PHP 3,449,600.00 · Collected PHP 2,000,000.00 · Outstanding PHP 1,449,600.00 (`PARTIALLY_PAID`) · Now also accurately recognizes approved Payroll (PHP 11,200.00) without subcontract double-counting.
