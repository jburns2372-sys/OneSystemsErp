# OneSystemsERP — MRF_HOSTED_EXECUTION_VERIFIED (Owner Walkthrough Resume Notice)

- **Notification Status**: **`MRF_HOSTED_EXECUTION_VERIFIED`**
- **Manila Timestamp**: `2026-12-22T16:22:50+08:00`
- **Classification**: **`HOSTED_IDENTICAL_BUILD_PASS`** (Identical-Build Hosted Vercel + Neon Execution; Owner live branch untouched)
- **Stable Owner Walkthrough URL**: https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **Tested Identical-Build Hosted URL**: https://one-systems-erp-git-qa-e2e-v11-verify-jburns2372-sys-projects.vercel.app
- **Verified Deployed Commit SHA (Exact Parity)**: `df0867e59c7c005c6e27fb7ce347e8c14ac22e30`
- **Tested Hosted Deployments**: Frontend `dpl_9yZngfTEKLtTc7LpwsaNb7sbzVkr` · Backend `dpl_3saGV4oYkZREsZNuVAuQMKHsm8mC`

## Actual Hosted MRF Execution Evidence (Real UI Clicks, Committed Neon PG18 + FORCE RLS)

| Test Case | Q-ID | Execution Mode | Status | Verified Persisted Result |
| :--- | :--- | :--- | :--- | :--- |
| `ISO-01` | `Q121` | HOSTED_CHECK | **HOSTED_IDENTICAL_BUILD_PASS** | ownerDirHiddenFromQa=true, qaEngIsolated=true, unassignedBlocked=true, liveNeonZeroLeak=true |
| `MRF-01A` | `Q124/Q125` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | mrId=cmxyfof7y0001o3029qmzzfy8, mrNumber=MR-2026-0001-7F472B, status=SUBMITTED, requesterId=qa_enga_RYFMGJA, preparerId=qa_admin_RYFMGJA, onBehalfNotice=true, pickerOk=true, 5xx=0 |
| `MRF-01B` | `Q124` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | mrNumber=MR-2026-0001-7F472B, status=FOR_REVIEW, checkerId=qa_pm_RYFMGJA, badge="FOR REVIEW", 5xx=0 |
| `MRF-02` | `Q126` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | sodVisible=true, prepDisabled=true, reqDisabled=true, guestNoApprove=true, crossProjDenied=true, dbStatus=FOR_REVIEW, ledgers=0, reserved=0 |
| `MRF-03` | `Q127/Q128` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | mrNumber=MR-2026-0001-7F472B, btnEnabled=true, successBanner=true ("✅ Material Request MR-2026-0001-7F472B approved. Physical resource quantities reserved ato"), badgeAfterReload="APPROVED", dbStatus=APPROVED, approverId=qa_dir_RYFMGJA, reserveLedgers=1 (qty=300), reserved=300, remaining=12200, audits=5, 5xx=0 |
| `MRF-04` | `Q129` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | approveBtnRemovedAfterApproval=true, reserveLedgers=1, reserved=300, remaining=12200 |
| `MRF-05` | `Q127/Q128` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | mrNumber=MR-2026-0002-2A286F, approverId=qa_pm_RYFMGJA, status=APPROVED, led2=1 (qty=500), cumulativeReserved=800, remaining=11700, 5xx=0 |
| `MRF-06` | `Q130` | HOSTED_UI_TRANSACTION | **HOSTED_IDENTICAL_BUILD_PASS** | bothVisible=true, canvassId=cmxyfrh0y0001p602lbmqw9h0, canvassNo=CANV-2026-0001-7F68FA, physicalDetailOk=true, noDupAllocation=true, 5xx=0 |
| `PRESERVE-01` | `Q122` | HOSTED_CHECK | **HOSTED_READ_ONLY_PASS** | projects=2, totalMrfs=6, docs=99, ownerMrfs=["MR-2026-0003-05CB41:FOR_REVIEW:null","MR-2026-0004-41CEB7:FOR_REVIEW:null"], aBlkRemaining=12500 |

### Physical Material Accounting Reconciliation (`A-BLK — CHB Concrete Hollow Block 150mm`, unit: `pc`)
- **Starting Approved Procurement Balance**: `12,500 pc` (`0 pc` reserved)
- **After Independent Project Director Final Approval of `MR-2026-0001-7F472B` (`300 pc`)**:
  - Reserved: **`300 pc`** · Remaining: **`12,200 pc`** · Reservation Ledger Entries: **`1`** (single atomic `MRF_RESERVE`)
- **After Independent Project Manager Final Approval of `MR-2026-0002-2A286F` (`500 pc`)**:
  - Cumulative Reserved: **`800 pc`** · Remaining: **`11700 pc`** · Reservation Ledger Entries: **`2`** (zero double-reservation)
- **Canvassing Eligibility Verified Live**: Both `MR-2026-0001-7F472B` and `MR-2026-0002-2A286F` appeared immediately in `/procurement/canvassing` for Purchasing; draft Canvass `CANV-2026-0001-7F68FA` created from `MR-2026-0001-7F472B` displaying `A-BLK / 300 pc` with duplicate allocation blocked.

## Existing Owner Requests 100% Preserved Untouched
- **Live Neon Branch**: `br-hidden-snow-bmzwam9u` (`bitter-wave-87411914 / neondb`)
- `MR-2026-0003-05CB41` (`500 pc A-BLK`): **`FOR_REVIEW`** (`approverId = null`)
- `MR-2026-0004-41CEB7` (`300 pc A-BLK`): **`FOR_REVIEW`** (`approverId = null`)
- Live Northpoint `A-BLK` Remaining Procurement Balance: **`12500 pc`** · Live Projects: **`2`** · Live Documents: **`99`**

## Exact Steps to Resume Your Walkthrough Right Now
1. Open **https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app**.
2. Sign in as **`director@training.onesystemserp.local`** or **`pm@training.onesystemserp.local`** (independent from requester/preparer `admin@`, honoring Maker-Checker SoD `VAL-20`).
3. Open **`MR-2026-0003-05CB41`** or **`MR-2026-0004-41CEB7`** and click **Approve MRF (Final Approval)**.
4. Proceed directly into **Canvassing → Purchase Order → Delivery Receiving → Site Stocks → Billing → Collections → Profitability**.

## Isolation Disclosure
Executed through real Playwright UI clicks on an identical-build Vercel Preview deployment (qa-e2e-v11-verify @ df0867e59c7c) backed by an ephemeral Neon CoW child branch (br-silent-scene-bm0k2xak) under non-privileged oserp_preview_runtime_app + 184 FORCE RLS tables. Direct mutation against the Owner live branch br-hidden-snow-bmzwam9u was structurally avoided because phase9_list_authorized_project_ids grants SUPER_ADMIN global visibility over all Project rows.
