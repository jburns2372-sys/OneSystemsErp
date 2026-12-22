# OneSystemsERP — Section 62.18.1 V1.1 Independent Financial Root-Cause Report

**Generated:** 12/22/2026, 12:40:32 PHT (UTC+8)  
**Candidate SHA:** `c56c1c02c467061e1e1132fabedcd9e93d0f14ab`  
**Hosted Target:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app (`bitter-wave-87411914`)

## 1. Executive Summary of Root Causes Identified & Resolved

1. **Unreconciled Variation Order Zero-EAC-Delta Root Cause (TRN-A & TRN-B):**
   - **Finding:** `MasterOracle.xlsx` held static pre-VO full-cost targets (`PHP 8,650,000` for TRN-A; `PHP 13,000,000` for TRN-B) while approved `VariationOrderItem` rows persisted `materialCost = 0`, `laborCost = 0`, `equipmentCost = 0`, `overhead = 0`. Consequently, reported EAC remained completely unchanged (`PHP 0.00` delta) even though `VO-A001` added `+PHP 364,000` of HVAC materials (`+4 sets`) and `VO-B001` added net `+PHP 63,100` of drainage/manhole materials.
   - **Independent Reconstruction (DUPA + PRR v1→v2):**
     - **TRN-A (`VO-A001`, WBS `A06` `10 → 14 sets`):** Net Rev Ex-VAT `+PHP 500,000.00` vs Direct Cost Delta `+PHP 412,000.00` (Materials `+PHP 364,000.00`, Labor `+PHP 40,000.00`, Equipment `+PHP 8,000.00`). Reconciled Post-VO EAC = **`PHP 9,062,000.00`**, Forecast Profit = **`PHP 1,438,000.00`**, Forecast Margin = **`13.70%` (ORANGE ALERT)**, Shortfall vs 20% Policy = **`PHP 662,000.00`** (with +10% EOT indirect sensitivity `+PHP 50,000`: EAC `PHP 9,112,000.00`, Margin `13.22%`).
     - **TRN-B (`VO-B001`, Mixed `B03 -100m` + `B06 +15 pc`):**
       - `B03` Avoidable Direct Cost: Materials `-PHP 272,900.00` (`B-DRN -102`, `CEM-001 -10`, `B-SAND -5`, zero sunk cost), Labor `-PHP 55,000.00`, Equipment `-PHP 50,000.00` = **`-PHP 377,900.00`** (vs `-PHP 500,000.00` Ex-VAT revenue -> `-PHP 122,100.00` profit reduction).
       - `B06` Additional Direct Cost: Materials `+PHP 336,000.00` (`CEM-001 +150`, `B-SAND +15`, `B-AGG +30`, `B-RBAR +1500`, `B-COV +15`), Labor `+PHP 192,857.14`, Equipment `+PHP 128,571.43` = **`+PHP 657,428.57`** (vs `+PHP 750,000.00` Ex-VAT revenue -> `+PHP 92,571.43` profit gain).
       - **Critical Commercial Finding:** Net `VO-B001` adds `+PHP 250,000.00` Ex-VAT revenue but adds **`+PHP 279,528.57`** direct cost — a **`-PHP 29,528.57` direct loss on the variation order itself**! Reconciled Post-VO EAC = **`PHP 13,279,528.57`**, Forecast Profit = **`PHP 1,970,471.43`**, Forecast Margin = **`12.92%` (ORANGE ALERT)**, Shortfall vs 20% Policy = **`PHP 1,079,528.57`**.
   - **Resolution:** Implemented shared universal `buildVariationOrderBridgeItems()` + `computeVariationOrderCostBridge()` + `UNRECONCILED_VO_COST_ZERO_EAC_DELTA` detector across Backend API, Profitability Center, Project Summary, Variation Orders Tab, and Executive Dashboards.

2. **Executive Portfolio Selling-Price Misclassification Bug (`src/app/actions/executiveActions.ts`):**
   - **Finding:** `getProjectPortfolio()` summed `ConsolidatedBOQItem.totalCost` (`PHP 11,200,000` / `PHP 16,800,000` client selling values) and displayed them labeled **"Materials:"** on `/executive/portfolio`.
   - **Resolution:** Replaced with decomposed physical `UboqCanonicalResourceAccount` Revised Target Materials (`PHP 5,434,300` / `PHP 6,864,300`), strictly separated from Revised Contract Selling Value.

3. **Executive Home Double-Counting & Unweighted Portfolio Metrics (`src/app/actions/executiveActions.ts`):**
   - **Finding:** `getCompanyOverview()` summed raw `Expense` rows (mirroring PO/subcontract settlements) alongside `SubcontractBilling`, missed approved payrolls where `Payroll.projectId IS NULL`, and lacked weighted consolidated portfolio profitability.
   - **Resolution:** Unified consumption-based deduplicated actual cost calculation + weighted portfolio formula `SUM(ForecastProfit) / SUM(RevisedNetRevenue) * 100` (**`13.24%` ORANGE**, NEVER naive average `13.31%`) + strict role confidentiality stripping for `PROJECT_MANAGER`.

4. **Legacy Zero-Quantity Deductive VO Falsy Fallback (`ConsolidatedBOQViewer.tsx`):**
   - **Finding:** Legacy non-UBOQ fallback branch used `item.revisedTotalCost > 0 ? item.revisedTotalCost : item.totalCost`, silently reverting 100% omitted deductive lines back to original budget.
   - **Resolution:** Replaced with explicit null/undefined + VO-presence checks (`resolveApprovedRevisedNumber`) preserving `0.00` cleanly.
