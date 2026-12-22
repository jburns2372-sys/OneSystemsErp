# SECTION 62.18.5 — CENTRALIZED 20-POINT PO PRE-SUBMISSION SAFEGUARD

- **Generated (Asia/Manila):** `2026-12-23T02:38:08+08:00`
- **Validator Module:** `apps/aws-backend/src/lib/poSubmissionValidator.ts`
- **Submission Endpoint:** `POST /api/procurement/po/:poId/submit` (`apps/aws-backend/src/routes/procurement.ts`)
- **Bypass Closure:** `apps/aws-backend/src/routes/poUpdates.ts` blocks direct status transition to `FOR_REVIEW` (`409 UBOQ_USE_DEDICATED_PO_SUBMIT`); `POST /api/procurement/po/from-mrf` now creates direct-purchase POs in `DRAFT` status so they must complete commercial terms and pass the same centralized safeguard before submission.

---

## 1. 20-Point Validation Matrix

| Rule | Safeguard Check | Failure HTTP / Code | Hosted Verification |
| :---: | :--- | :--- | :---: |
| 01–02 | Authenticated active user + `PURCHASE_ORDER.canSubmitForReview` / `canCreate` PBAC + project assignment | `401/403 PROJECT_ACCESS_DENIED` | T22 PASS |
| 03, 18 | PO must be in `DRAFT` status; blocks duplicate submission and duplicate active POs per canvass | `409 PO_ALREADY_SUBMITTED` / `DUPLICATE_PO_FOR_CANVASS` | T18, T19 PASS |
| 04 | Project linkage consistency across PO, MRF, and Canvass | `409 CROSS_PROJECT_LINKAGE_MISMATCH` | T22 PASS |
| 05 | Governed source MRF must be `APPROVED` / `FULLY_PROCURED` | `409 SOURCE_MRF_NOT_APPROVED` | T16, T25 PASS |
| 06 | Originating canvass must be `APPROVED` or `COMPLETED` (valid direct-purchase POs exempt -> `DIRECT_PURCHASE_EXEMPTION`) | `409 CANVASS_NOT_APPROVED` | T16, T25 PASS |
| 07, 15, 16 | Verified supplier delivery commitment & explicit payment terms / due-date trigger (rejects missing/invalid/bare payment methods) | `409 PO_MISSING_DELIVERY_COMMITMENT` / `PO_MISSING_PAYMENT_TERMS` | T02–T05, T17 PASS |
| 08–09 | Persisted canvass endorsement/approval audit chain, valid legacy workflow, or independent present-day ratification + SoD | `409 LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE` / `CANVASS_SOD_INTEGRITY_VIOLATION` | T11–T15, T17 PASS |
| 10 | PO supplier matches approved recommended supplier on originating canvass | `409 SUPPLIER_MISMATCH_WITH_CANVASS` | T16 PASS |
| 11–13, 17 | Non-empty positive line items, physical UOM match, MRF balance ceiling, winning quotation total reconciliation, active PRR | `409 PO_NO_ITEMS` / `PO_UOM_MISMATCH` / `PO_AMOUNT_MISMATCH_WITH_QUOTATION` | T16, T25 PASS |
| 14 | VAT-registered supplier `vatAmount` consistency warning/check | Structured readiness panel & 12% VAT split helper | T16 PASS |
| 19 | Unresolved material commercial supplement ranking change blocks submission until independent Director clears | `409 COMMERCIAL_REVIEW_REQUIRED` | T09, T10 PASS |
| 20 | Atomic `prisma.$transaction`: optimistic `updateMany(id, DRAFT, updatedAt)` + `TransactionWorkflow` upsert + `AuditLog (PO_SUBMITTED)` | `409 CONCURRENT_SUBMISSION_CONFLICT` / `500 AUDIT_PERSISTENCE_FAILED` (full rollback) | T19, T20 PASS |

---

## 2. Atomic Rollback & Concurrency Proof (`HOSTED_ISOLATED_TRANSACTION_PASS`)

- **T19 (Concurrent Double Submit):** Two simultaneous `POST /api/procurement/po/:poId/submit` calls returned `[200, 409]` with exactly `1` `PO_SUBMITTED` audit entry.
- **T20 (Audit Persistence Failure Rollback):** Simulated audit write error inside the transaction on ephemeral `qa-e2e-v11-verify` returned HTTP `500 AUDIT_PERSISTENCE_FAILED`, leaving `PurchaseOrder.status = DRAFT`, `0` `TransactionWorkflow` rows, and `0` `PO_SUBMITTED` audit rows.
