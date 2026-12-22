# SECTION 62.18.5 — OWNER RESUME & PRACTICAL WALKTHROUGH GUIDE

- **Timestamp (Asia/Manila):** `2026-12-23T02:38:08+08:00`
- **Status Classification:** `OWNER_COMMERCIAL_CONFIRMATION_REQUIRED` · `OWNER_APPROVAL_EVIDENCE_REVIEW_REQUIRED` (Technical remediation **PROMOTED & READY** on `training-v11` at SHA `23edee547c58bd80f621b5d5757ddd280a5e48e6`)
- **Live Training Preview URL:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **Direct Link to Protected PO:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app/procurement/purchase-orders/cmxyp9dq40001ov02l8kat39x
- **Direct Link to Originating Canvass:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app/procurement/canvassing/cmxynu7gr0001qc02vc1hjwai

---

## Safe Owner Continuation Steps for `PO-2026-0002-550356`

`PO-2026-0002-550356` remains in **`DRAFT`** status with all original fields intact (`1 bag_40kg CEM-001`, PHP 220.00, NorthBuild Supply Co.). The new safeguards and UI controls are now live on `training-v11`:

1. **Step 1 — Record Supplier-Confirmed Commercial Terms (`pur.a@training.onesystemserp.local`):**
   - Open https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app/procurement/purchase-orders/cmxyp9dq40001ov02l8kat39x.
   - Click **`Complete Commercial Terms`** and enter the supplier-confirmed **Delivery Commitment** (e.g., `"On-hand"` or `"7 Days after PO"`), **Payment Terms** (e.g., `"COD"` or `"30 Days after Delivery"`), supporting evidence reference, and reason. Optionally check the 12% VAT-inclusive breakdown checkbox for VAT-registered NorthBuild Supply Co.
   - *(Optional)* To evaluate whether confirmed commercial terms across all 3 suppliers alter the original ranking on `CANV-2026-0002-B1C3F4`, record a non-destructive Commercial Supplement on the canvass page.
2. **Step 2 — Independent Present-Day Legacy Ratification (`director@training.onesystemserp.local`):**
   - Open the same PO (or `CANV-2026-0002-B1C3F4`) as Project Director.
   - Click **`Independent Legacy Ratification`** and record the verification rationale (`CANVASS_LEGACY_APPROVAL_RATIFIED`, preserving the historical pre-62.18.4 gap without fabricating past events).
   - If a Commercial Supplement changed supplier rankings (`COMMERCIAL_REVIEW_REQUIRED`), clear the commercial review as independent Project Director.
3. **Step 3 — Submit & Independently Approve PO:**
   - As **Purchasing Officer (`pur.a`)**: click **`Submit PO for Approval`** (`DRAFT -> FOR_REVIEW`).
   - As **Project Director (`director`)**: click **`Approve Purchase Order`** (`FOR_REVIEW -> APPROVED`), then proceed with Warehouse Delivery Receiving and Accounts Payable verification.
