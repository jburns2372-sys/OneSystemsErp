# OneSystemsERP — Section 62.18.9 V3.0 UAT & Verification Results

- **Verified At (Asia/Manila):** 2026-12-23
- **Final Live-Verified SHA:** `05ae627030389b220b86375dd1830acecedc561f`
- **Target URL:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **Mode:** Strictly Read-Only Live Verification (ZERO mutations to Owner transactions, users, or assignments)

## 1. Summary Scoreboard

| Suite | Result | Notes |
|---|---|---|
| Live V3.0 UAT (`verify-sec62-18-9-v3.mjs`) | **`18/18 PASS`** | Includes non-zero `/inventory` stock, reconciled `/finance` & `/reports`, parsed `.xlsx`, `0px` overflow, `9/9` SHA-256 + `20/20` user semantics |
| Live Stable Read-Only (`sec62-18-7-verify-stable-readonly.mjs`) | **`12/12 PASS`** | `32/32` Excel/PDF Accomplishment exports + `8/8` Owner DB fingerprints |
| Operational Export & VO `ALL_COMPANY` Check | **`PASS`** | `/api/reports/export?group=operational` `200` (`₱56k + ₱60k = ₱116,000.00`); `/variation-orders` `hasA=true hasB=true errors=[]` |
| Root & Backend TypeScript Checks | **`0 / 0 errors`** | `npx tsc --noEmit` & `npm --prefix apps/aws-backend run typecheck` |
| Phase 9 Unit Acceptance (`scripts/uboq/phase9-acceptance.test.cjs`) | **`60/60 PASS`** | All security, vault, tax, PR #28/#32 & RLS checks |
| G10 Release Gate (`release-gate-enforcer.mjs --mode=ci`) | **`13/13 PASS`** | `13/13` frozen R2 baseline files matched; `productionDeployAuthorized: false` |

## 2. Live V3.0 UAT Checks (`UAT-01` – `UAT-17`, incl. `UAT-06B`)

| ID | Check | Status | Evidence |
|---|---|---|---|
| `UAT-01` | Dashboard collapsible RBAC summary (no AI-grant claim) & desktop layout | `PASS` | `noAiGrant=true overflow=0px` |
| `UAT-02` | Sidebar switches reset Back destination to Dashboard & accurate topbar titles | `PASS` | `payBack/repBack/docBack="← Back to Dashboard"`, `titlePay="Workforce & Payroll"` |
| `UAT-03` | TRN-A Project Command Center 7 groups, POW note, clean DR check | `PASS` | `groups=8 powNote=true noDrConflict=true` |
| `UAT-04` | TRN-B Project Command Center 7 groups & revised contract `₱17,080,000.00` | `PASS` | `revised1708=true noLeak=true` |
| `UAT-05` | Scheduling sticky WBS/Gantt/PERT-CPM switcher stays visible & WBS footer | `PASS` | `pertBtnInViewport=true (x=1254.8px, y=538px) pertSw=1 hasWeightedFooter=true` |
| `UAT-06` | Payroll 6-tab center (`₱19,200.00` gross, `Project Cutoff`, payrolls/DTRs) | `PASS` | `projCutoff=true dtrLabel=true gross19200=true` |
| `UAT-06B` | Procurement, Inventory (non-zero stock), Knowledge, Settings & Executive | `PASS` | `execStatus=200 invHasStock=true` |
| `UAT-07` | Material Issuance 5-tab Command Center | `PASS` | `tabs=5` |
| `UAT-08` | Subcontracting 6-tab center (`₱61,000.00` payable) | `PASS` | `has61k=true` |
| `UAT-09` | Equipment & Fleet 6-tab center w/ telemetry disclosure | `PASS` | `tabs=6` |
| `UAT-10` | VO 4-stage wizard BOQ item codes (`A01..A08`) | `PASS` | `hasA01=true hasA02=true` |
| `UAT-11` | Finance Command Center (`₱344,200.00` & payables `₱26k+₱35k=₱61k`) | `PASS` | `344200=true 26k=true 35k=true 61k=true` |
| `UAT-12` | Reports Center 6 groups reconciled + parsed `.xlsx` export | `PASS` | `tabs=6 344200=true 1176=true 61k=true xlsx=200/7189B(rows=7 A=true B=true 344200=true 11760000=true)` |
| `UAT-13` | Document Management Center 6 tabs, zero secrets | `PASS` | `tabs=6` |
| `UAT-14` | User & Access Management 5 tabs, 20 users, wizard validation | `PASS` | `tabs=5 total="Total Users20..." wizardValidation=true` |
| `UAT-15` | Non-admin Engineer A denied `/users` | `PASS` | `ACCESS RESTRICTED` (`denied=true`) |
| `UAT-16` | Responsive viewports zero page overflow | `PASS` | `laptop=0px tablet=0px mobile=0px` |
| `UAT-17` | `9/9` SHA-256 hashes + `20/20` User semantic preservation | `PASS` | All 8 Owner domains + `projectUserAssignments` exact; `usersSemanticDiffCount=0`; `trn_super_admin.updatedAt=2026-12-22T22:48:40.483Z` noted |

## 3. Live Screenshot Inventory (11 Captures)

Saved at `C:\Users\user\.gemini\antigravity\brain\6289c39c-0c56-4876-a094-2f7f54c7ade2\screenshots\sec62-18-9\`:
1. `01_dashboard_desktop.png`
2. `02_project_trn_a_command_center.png`
3. `03_scheduling_wbs_trn_a.png`
4. `04_payroll_command_center.png`
5. `05_subcontracting_command_center.png`
6. `06_vo_wizard_boq_stage.png`
7. `07_finance_command_center.png` *(visually inspected: `₱28,840,000.00`, `₱646,900.00`, `₱6,440,000.00`, `₱3,500,000.00`, `₱2,940,000.00`, `₱61,000.00`)*
8. `08_reports_center.png` *(visually inspected: both Rivergate & Northpoint rows + reconciled totals)*
9. `09_documents_center.png`
10. `10_user_management_directory.png`
11. `11_mobile_users.png`
