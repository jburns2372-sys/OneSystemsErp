# Northpoint MRF Final Approval Root Cause & Recovery Report (Section 62.18.2 V2.0)

- **Generated At**: 2026-12-22T05:35:46.737Z
- **Affected Live Records (Preserved Untouched)**:
  - `MR-2026-0003-05CB41` (`cmxy2tjai0001mq027snk57nr`) — `500 pc A-BLK` (`CHB Concrete Hollow Block 150mm load-bearing`), Project `TRN-A-2027-001` (`080a0f20-8f96-59e1-82c1-be0c65a91933`), Status: `FOR_REVIEW`
  - `MR-2026-0004-41CEB7` (`cmxy4ux8d0001me02nl6ixek5`) — `300 pc A-BLK`, Status: `FOR_REVIEW`
- **Batch 1 Priority Fix SHA**: `dd52f379a2f9f7beb308128449cbe48df3e2c7e8`
- **Batch 2 Consolidated System Fix SHA**: `df0867e59c7c005c6e27fb7ce347e8c14ac22e30`

## 1. Confirmed Root Causes (All 6 Fixed & Verified)
1. **MRF-01 — Silent Overwrite of Selected Requester (`src/app/actions/mutations.ts`)**: `generateMRFFromConsolidated` ignored `data.requesterId` (selected as `TRN Shared Project Director`) and overwrote `requesterId` with `actor.id` (`trn_super_admin`), leaving `preparerId = null`. **Fix**: Validated project-assigned requester persistence while ALWAYS storing the authenticated creator in `preparerId` + `AuditLog`.
2. **MRF-02 — Unhandled Server Action Crash & Enabled Self-Approval Button (`MRWorkflowButtons.tsx`, `mutations.ts`)**: The UI left `Approve MRF` enabled when the signed-in user was the requester/preparer and lacked `try/catch`, causing `UBOQ_SOD_VIOLATION` (`VAL-20`) to render Next.js's raw Server Action exception screen. **Fix**: Structured `MrfWorkflowActionResult` with safe diagnostic ref; disabled Approve for creator/requester with a clear Maker-Checker Separation of Duties card naming eligible independent approvers.
3. **MRF-03 — Wrong Work-Group Unit/Balance on Detail Page (`material-requests/[id]/page.tsx`)**: Omitted `canonicalResource` include, showing parent work group `CGRP-004 (Masonry / partitions, m2, 900)` instead of physical material `A-BLK (pc, 12,500)`. **Fix**: Displays physical `resourceCode`, `resourceDescription`, `resourceUomNormalized`, approved & remaining PRR balance, secondary Work Group reference, and 4-column signature block (`Prepared By`, `Requested By`, `Checked & Endorsed By`, `Approved By`).
4. **MRF-04 — Broken Physical Resource Picker & MML Modal (`NewMRFForm.tsx`, `GenerateMRFModal.tsx`, `create/page.tsx`)**: Create form checked against `900 m2` instead of `12,500 pc`, listed cross-project users, and Master Materials List modal omitted `canonicalResourceId` / `uboqResourceRequirementId`. **Fix**: Direct physical resource picker on governed projects, project-scoped user filter, and full UBOQ resource binding in `GenerateMRFModal`.
5. **MRF-05 — Missing State Machine, `checkerId`, PO-Allocated Cancel Guard & `AuditLog` (`procurement-adapter.ts`, `stage-rbac.ts`)**: Enforced valid transition table, dual requester+preparer SoD, `checkerId` capture, atomic `MRF_RELEASE` on unallocated cancel, PO-allocated cancel protection, and atomic `AuditLog` records.
6. **MRF-06 — Canvassing Consolidated Scope Failure (`canvassing/page.tsx`)**: Failed with `Canvassing unavailable` under `ALL_ASSIGNED` / `ALL_COMPANY`. **Fix**: Uses `resolveAuthoritativeProjectScope()`.

## 2. Continuation Path for Both Existing Pending Owner MRFs (Zero Recreation Required)
- Neither MRF was deleted, auto-approved, or modified.
- Sign in to https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app as **`director@training.onesystemserp.local`** (`PROJECT_DIRECTOR`) or **`pm@training.onesystemserp.local`** (`PROJECT_MANAGER`).
- Open `MR-2026-0003-05CB41` or `MR-2026-0004-41CEB7` -> click **`✅ Approve MRF (Final Approval)`** -> system atomically reserves `500 pc` / `300 pc` on `A-BLK` once and immediately routes the approved MRF into `/procurement/canvassing`.

## 3. Independent Verification Evidence
- **Layer A Isolated Non-Privileged PG18 (`verify-mrf-lifecycle-layer-a.mts`)**: **15/15 PASS** (`Q71`–`Q85`), including concurrent dual-approver race, duplicate approval idempotency, cancel/release, and cross-project denial.
- **Layer B Hosted Vercel Training Preview**: **PASS** — live Playwright confirmed both MRFs untouched in `FOR REVIEW`, `A-BLK / pc / 12,500 pc` rendered, `admin@` blocked gracefully with SoD notice, and `director@` + `pm@` Approve button ENABLED.
