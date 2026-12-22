# SECTION 62.18.5 — PROCUREMENT COMMERCIAL TERMS RECOVERY REPORT

- **Generated (Asia/Manila):** `2026-12-23T02:38:08+08:00`
- **Governing Baseline:** Section 62.18.4 V2.0 -> Promoted Verified Training SHA `23edee547c58bd80f621b5d5757ddd280a5e48e6` (FE `dpl_75LPM6kqwrcLe8xY5ZYFQ2TzHYTz`, BE `dpl_2CLWRuuhBPxbcvG7ywrjFzQ8ASma`)
- **Live Protected Database:** `bitter-wave-87411914 / neondb / br-hidden-snow-bmzwam9u` (Read-only inspection; ZERO live mutations)
- **Disposition:** `OWNER_COMMERCIAL_CONFIRMATION_REQUIRED` (No missing supplier terms were invented or substituted from supplier master defaults or unrelated PDFs)

---

## 1. Authoritative Forensic Findings — `CANV-2026-0002-B1C3F4` & `PO-2026-0002-550356`

- **Project:** `TRN-A-2027-001` — Northpoint Training Commercial Building (`080a0f20-8f96-59e1-82c1-be0c65a91933`)
- **Material Request:** `MR-2026-0002-39209B` (`cmxxlzwrq001lvcbw9weiwxsg`, `APPROVED`, `1 bag_40kg CEM-001`)
- **Canvass Form:** `CANV-2026-0002-B1C3F4` (`cmxynu7gr0001qc02vc1hjwai`, `COMPLETED`, prepared by `pur.a@training.onesystemserp.local`)
- **Purchase Order:** `PO-2026-0002-550356` (`cmxyp9dq40001ov02l8kat39x`, `DRAFT`, `1 bag_40kg CEM-001`, PHP 220.00, `netAmount = 220`, `vatAmount = 0`, `deliveryDate = null`, `paymentTermsDays = null`, `dueDate = null`)

### Source Document Relevance Check (Prevented Mismatched Association)
Inspection of all 3 immutable local PDFs (`TRN-A_Quote_1_NorthBuild.pdf`, `TRN-A_Quote_2_MetroMat.pdf`, `TRN-A_Quote_3_ApexSupply.pdf`) and `TRN-A_Quote_Comparison_REFERENCE_ONLY.xlsx` established:
1. All 3 PDFs belong **exclusively to the earlier 100-bag `CEM-001` call-off (`CANV-2026-0001-C970A9` / `MR-2026-0001-428301`, PHP 100,000 / 104,000 / 106,500)** — NOT `CANV-2026-0002-B1C3F4` (`1 bag_40kg`, PHP 220 / 225 / 245).
2. None of those 3 PDFs state delivery period or payment terms.
3. Consequently, they were **not** associated with `CANV-2026-0002-B1C3F4`.

### Supplier-by-Supplier Commercial Field Audit

| Rank | Supplier | Quoted Total | Quote `deliveryPeriod` | Quote `paymentTerms` | Quote `fileUrl` | Supplier Master `paymentTerms` (Non-Confirmed) | VAT Status |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- | :---: |
| #1 | NorthBuild Supply Co. | PHP 220.00 | `null` (Missing) | `null` (Missing) | `null` | `BANK TRANSFER` *(payment method, NOT payment terms)* | VAT-registered (`isVatable = true`) |
| #2 | MetroMat Hardware | PHP 225.00 | `null` (Missing) | `null` (Missing) | `null` | `BANK TRANSFER` *(payment method, NOT payment terms)* | VAT-registered (`isVatable = true`) |
| #3 | Apex Builders Supply | PHP 245.00 | `null` (Missing) | `null` (Missing) | `null` | `PDC 30` *(master default only, NOT confirmed quote terms)* | VAT-registered (`isVatable = true`) |

---

## 2. Historical Comparison vs. Non-Mutating Sensitivity Analysis

- **Historical Comparison Result:** Weighted 60% Price / 20% Delivery / 20% Payment scored `NorthBuild 80.00 > MetroMat 78.67 > Apex 73.88` by silently assigning neutral `50/100` scores to missing Delivery and Payment fields.
- **Sensitivity Finding:** Because NorthBuild's lead is only **1.33 points** over MetroMat and **6.12 points** over Apex, supplier-confirmed delivery or payment terms (for example, if Apex confirms `PDC 30` = `90/100` payment = +8.0 weighted points over COD `50/100`, or MetroMat offers faster delivery) **can flip the winning supplier**.
- **Control Implemented:** `POST /api/canvass/:id/commercial-supplement` performs an isolated, non-mutating weighted sensitivity comparison whenever confirmed terms are supplemented on a completed canvass. If the ranking or winner changes, it automatically raises `COMMERCIAL_REVIEW_REQUIRED` and blocks PO submission until an independent Project Director clears it via `POST /api/canvass/:id/commercial-review`.

---

## 3. Permanent Preventive Controls Implemented (All Current & Future Projects)

1. **Deterministic Parser (`src/lib/procurement/commercialTerms.ts` & `apps/aws-backend/src/lib/commercialTerms.ts`):** Rejects missing, vague (`"TBA"`), and bare payment-method strings (`"BANK TRANSFER"`, `"CHECK"`, `"GCASH"`) with explicit HTTP `400` on quotation save and HTTP `409 COMMERCIAL_TERMS_INCOMPLETE` on AI comparison (`/api/ai/compare-quotations`).
2. **Zero Neutral Fallback Scoring:** AI supplier comparison refuses to assign silent `50/100` scores to missing or unrecognized terms.
3. **VAT & Payment-Terms Propagation:** `POST /api/canvass/:id/generate-po` automatically computes 12% VAT-inclusive Net/VAT split for VAT-registered suppliers and copies confirmed `paymentTermsDays` onto the generated `DRAFT` PO.
4. **Non-Destructive DRAFT PO Completion (`PATCH /api/procurement/po/:poId/commercial-terms`):** Preserves immutable fields (PO number, supplier, quantities, prices, total, `DRAFT` status) with optimistic `expectedUpdatedAt` concurrency protection and full `AuditLog` recording.
5. **Downstream AP Due-Date Propagation (`apps/aws-backend/src/routes/delivery.ts`):** Delivery approval prioritizes `PurchaseOrder.paymentTermsDays` over supplier master defaults when computing `AccountsPayable.dueDate` from delivery date (verified in isolated hosted **T24**: 30-day exact match).
