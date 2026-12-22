# OneSystemsERP — Section 62.18.7 Financial & Earned Value Reconciliation

- **Generated (Asia/Manila):** 2026-12-23T03:59:50+08:00
- **Live Verification Receipt:** `docs/uboq/SECTION_62_18_7_STABLE_READONLY_RECEIPT.json` (`12/12 PASS`)
- **Isolated Transaction Receipt:** `docs/uboq/SECTION_62_18_7_HOSTED_TRANSACTION_RECEIPT.json` (`80/80 PASS`)

## 1. Live Training Portfolio Reconciliation (`br-hidden-snow-bmzwam9u`)

| Metric | Northpoint (`TRN-A-2027-001`) | Rivergate (`TRN-B-2027-001`) | Combined Portfolio |
|---|---:|---:|---:|
| Original Awarded Contract | PHP 11,200,000.00 | PHP 16,800,000.00 | PHP 28,000,000.00 |
| Net Approved Variation Orders | +PHP 560,000.00 | +PHP 280,000.00 (+840k / -560k) | +PHP 840,000.00 |
| Revised Approved Contract | **PHP 11,760,000.00** | **PHP 17,080,000.00** | **PHP 28,840,000.00** |
| Approved Accomplishment | PHP 2,520,000.00 (`TRN-A Claim 1`) | PHP 3,920,000.00 (`TRN-B Claim 1`) | PHP 6,440,000.00 |
| Gross Progress Billing | PHP 2,520,000.00 (`PB-2026-001-9731`) | PHP 3,920,000.00 (`PB-2026-001-6904`) | PHP 6,440,000.00 |
| Retention Withheld (10%) | -PHP 252,000.00 | -PHP 392,000.00 | -PHP 644,000.00 |
| Withholding Tax (2%) | -PHP 50,400.00 | -PHP 78,400.00 | -PHP 128,800.00 |
| Net Amount Due | **PHP 2,217,600.00** | **PHP 3,449,600.00** | **PHP 5,667,200.00** |
| Recognized Collections (`PAID`) | PHP 1,500,000.00 (`COL-TRNA-001`) | PHP 2,000,000.00 (`COL-TRNB-001`) | PHP 3,500,000.00 |
| Outstanding Receivable | **PHP 717,600.00** | **PHP 1,449,600.00** | **PHP 2,167,200.00** |
| Billing Status | `PARTIALLY_PAID` | `PARTIALLY_PAID` | Reconciled |

## 2. Isolated Hosted Deduction, Advance Recovery & Collection Verification (`A41`–`A53`)

Executed against isolated QA Unit-Rate project `QA-E2E-B` (`mobilizationAdvanceAmount = PHP 500,000`, `Retention = 10%`, `WHT = 2%`):
- **Gross Billing:** `50 lm * PHP 4,000 = PHP 200,000.00` (`A41`)
- **Deductions:** Retention `-PHP 20,000.00` (`A46`), WHT `-PHP 4,000.00`, Advance Recovery `-PHP 25,000.00` (`A47`), Other Deductions `-PHP 5,000.00`
- **Net Amount Due:** `PHP 146,000.00` (`A48`)
- **Partial Collection + Reversed Payment Exclusion (`A50`, `A52`):** `PHP 100,000.00 PAID` + `PHP 20,000.00 REVERSED` -> UI & ledger recognize `PHP 100,000.00` collected and `PHP 46,000.00` outstanding (reversed payment excluded).
- **Full Collection (`A51`, `A53`):** Final `PHP 46,000.00 PAID` -> `PHP 146,000.00` collected, `PHP 0.00` balance, status `PAID`.

## 3. Cost-Based Earned Value & Non-Selling-Price Governance (`A38`–`A40`, `A60`)

- **Strict Layer Separation:** Cost-based EVM (`BAC`, `EV`, `AC`, `CPI`, `CV`, `EAC`) binds exclusively to `UboqContractorTargetBudget.targetTotalCost` / `targetDirectCostAmt`. Client contract selling prices are **never** substituted for Contractor Target Cost Budget.
- **Missing Baseline Graceful Handling:** When a project lacks an approved cost or schedule baseline, the UI and `EVM` report display `Insufficient baseline data` rather than fabricating CPI/SPI metrics (`A40`).
- **Physical vs. Financial Progress Separation:** Overview displays physical completion and billed financial progress independently (`A38`).
