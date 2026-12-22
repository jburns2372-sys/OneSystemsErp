# OneSystemsERP — Section 62.18.4 UI & Backend Authorization Parity Report

**Generated (Manila):** 2026-12-22T21:46:35+08:00  
**Live Training Build:** `cea2386a181a873709d56b0761ebe9ebc4323830` (FE `dpl_9VNgHqB1oMBYAzSofKRySSwa8tsW`, BE `dpl_5b8dHuVHnad8w9ZnMKoo71wLqvLb`)

## 1. Core Parity Fixes Completed

1. **Frontend/Backend Permission Engine Synchronization (`apps/aws-backend/src/lib/permissions.ts`):**
   - Eliminated legacy backend drift that fabricated `canView: true` and `canViewAuditLogs: true` across confidential modules (`FINANCE`, `PAYROLL`, `WORKER_DATABASE`, `EXECUTIVE_DASHBOARD`, `EXPENSES`, `PETTY_CASH`) for `GUEST_USER`.
   - Aligned `User.status === 'ACTIVE'` & `lockedUntil` validation, all 22 `PERMISSION_FIELDS`, and `SUPER_ADMIN`/`SYSTEM_ADMIN`-only role simulation with `src/lib/permissions.ts`.
2. **Canvass Detail UI & Backend Parity (`canvassing/[id]/page.tsx`, `CanvassClientTabs.tsx`, `canvass.ts`, `compare-quotations/route.ts`):**
   - Server computes exact role and SoD capabilities and persisted actor lineage (`Prepared by`, `Recommended by`, `Endorsed by`, `Approved by`).
   - Added explicit 60/20/20 AI scoring disclosure (Price 60%, Delivery 20%, Payment 20%; proposes winner without approving/awarding; ties select no winner; editing clears stale results).
   - Added Delivery Period and Payment Terms selectors to quotation encode/edit forms so all 3 weighted dimensions operate through the UI.
   - Added controlled **Return for Revision** modal & `POST /api/canvass/:id/return` endpoint with mandatory reason and `AuditLog` entry.
   - Hid quotation encode/edit and AI comparison buttons from non-purchasing roles (e.g., PM reviews read-only and never overwrites Purchasing's proposal).
3. **Purchase Order Workflow Parity (`purchase-orders/[id]/page.tsx`, `PurchaseOrderWorkflowActions.tsx`, `POWorkflowButtons.tsx`, `procurement.ts`):**
   - Added **Submit PO for Approval** (`DRAFT -> FOR_REVIEW`) for Purchasing Officer and gated **Approve Purchase Order** strictly to independent `PURCHASE_ORDER.canApprove` actors when `FOR_REVIEW` and `preparerId !== actor.userId`.
   - Added next-step workflow guidance banner directing Warehouseman to `/deliveries/new` once approved.
4. **Suppliers, Canvassing List & Direct New PO Guards:**
   - `/procurement/canvassing` gates **Start Canvass** behind `PROCUREMENT.canCreate`.
   - `/procurement/suppliers` enforces session + `PROCUREMENT.canView` and hides `+ Add Supplier` / `Edit` from read-only roles.
   - `/procurement/purchase-orders/new` enforces session + `PURCHASE_ORDER.canCreate` + signed RLS project ownership (`uboq_resolve_mr_project`).
5. **Project Assignment Status Normalization:**
   - Fixed case-sensitive `assignmentStatus !== 'active'` checks in `src/lib/accessControl.ts`, `src/lib/scheduling/authUtils.ts`, and `apps/aws-backend/src/routes/projects.ts` so uppercase `'ACTIVE'` rows (such as live `trn_pur_a`) are never falsely rejected.
6. **MRF Repeat-Submission Guard & Permanent Chain 04 Remediation:**
   - Added synchronous `submittingRef` lock in `NewMRFForm.tsx` (verified by `NEG-13`: rapid double-click creates exactly 1 MRF and 1 reservation).
   - Permanently replaced direct SQL canvass updates in `scripts/assurance/hosted/execute-hosted-18-chains.mjs` Chain 04 with real Playwright UI actions.

## 2. Live Read-Only UI Parity Verification (`training-v11`)

| Account | Role | Verified Read-Only Behavior on Live `training-v11` | 5xx Errors |
|---|---|---|---|
| `pur.a@training.onesystemserp.local` | PURCHASING_OFFICER | Read-only live CANV-2026-0002-B1C3F4 AI Tabulation button enabled, disclosure shown, Endorse/Approve hidden (`runAiVisible=false enabled=false status=COMPLETED endorseBtn=0 approveBtn=0 5xx=0`) | 0 |
| `pm@training.onesystemserp.local` | PROJECT_MANAGER | Read-only live CANV-2026-0002-B1C3F4 hides quotation edit & AI tabulation buttons (shows read-only note) (`encodeBtn=0 editBtn=0 runAiBtn=0 readonlyNote=true 5xx=0`) | 0 |
| `director@training.onesystemserp.local` | PROJECT_DIRECTOR | Read-only live CANV-2026-0002-B1C3F4 hides premature Approve + Executive Home loads cleanly (`bannerOk=true prematureApproveBtn=0 noQaLeak=true 5xx=0`) | 0 |
| `guest.a@training.onesystemserp.local` | GUEST_USER | Read-only live Guest blocked from Executive Home and Suppliers (`execBlk=true supBlk=true 5xx=0`) | 0 |
| `admin@training.onesystemserp.local` | SUPER_ADMIN | Read-only live Projects directory shows ONLY TRN-A & TRN-B (zero QA leakage) (`hasBoth=true noQaLeak=true 5xx=0`) | 0 |
