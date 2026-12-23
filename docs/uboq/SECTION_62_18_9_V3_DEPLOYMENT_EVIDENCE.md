# OneSystemsERP — Section 62.18.9 V3.0 Deployment Evidence

- **Date (Asia/Manila):** 2026-12-23
- **Promotion Target:** Dedicated Hosted Vercel Training Preview (`gitBranch=training-v11` — Preview-only)
- **Stable Training Preview URL:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **User Management URL:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app/users
- **Neon Training Database:** `bitter-wave-87411914 / neondb / br-hidden-snow-bmzwam9u` (`ep-aged-flower-bmjb61en`)
- **Vault Custody:** Namespace `training-v11-hosted`, key fingerprint prefix `695ef9f72b89` (`authSecretPreserved: true`, `ownerWalkthroughProtected: true`)
- **Schema Impact:** **Zero new migrations** (`62/62` migrations, `184` FORCE RLS tables, `99` vaulted documents, `20` users, `22` assignments preserved)

## 1. Section 62.18.9 V3.0 Deployment Chain (`training-v11`)

| # | Commit SHA | Summary | Frontend Deployment | Backend Deployment | Health |
|---|---|---|---|---|---|
| 1 | `296a2072aa7cd0ef84ad70c1ad68bbd6f5d11af7` | Full V3.0 UX, 18-module command centers, financial/doc/BOQ/VO/payroll fixes & `/users` center | `dpl_DyYYyUKbDXmmPJZR9zWMjnrKidNE` | `dpl_DEYetHSRu9KhVJyqBZJDh5X9PzEp` | `READY` (`200`/`200`) |
| 2 | `f9b19fcf85869c3ad448de0251caf98b584e3463` | Scheduling Gantt flex/overflow fix + initial consolidated scope normalization | `dpl_C1touNx9eV6c6RhiUbwZuEoPAPee` | `dpl_2xGWJMrTQ79URgbKeFSACahq2rFD` | `READY` (`200`/`200`) |
| 3 | `c90f48eea09790f45ee090df4eef0a4369bd3252` | Per-project signed FORCE RLS for `reportActions.ts` & `/reports` + payables sub-total passthrough | `dpl_GnmnqiRntodHcixD8EGRTEz75GGa` | `dpl_GJkbw4w9kw91obV6HfVYdPK4k6tv` | `READY` (`200`/`200`) |
| **4 (FINAL)** | **`05ae627030389b220b86375dd1830acecedc561f`** | **Await lazy `PrismaPromise` inside `backendRlsStorage` (`getInventoryReport` / `getProjectReport`) + normalize `ALL_COMPANY` in `variationOrderActions.ts`** | **`dpl_j1eSCcmT71pndfPNBzeATjcjVGnY`** | **`dpl_FYLhUU5w9pFtyi7vai6ojrhtKkYM`** | **`READY` (`200`/`200`)** |

## 2. Final Deployment Endpoints (`05ae6270`)

- **Frontend Preview URL:** `https://one-systems-7rxkkrq33-jburns2372-sys-projects.vercel.app`
- **Frontend Stable Branch Alias:** `https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app` (HTTP `200`)
- **Backend Preview URL:** `https://one-systems-erp-backend-preview-e2wd38ftm.vercel.app` (`/health` HTTP `200`)
- **Backend Branch Alias:** `https://one-systems-erp-backend-prev-git-6a21b6-jburns2372-sys-projects.vercel.app`
- **Promotion Receipt:** `docs/uboq/section62-18-hosted-promotion-receipt.json`
- **Stable Read-Only Receipt:** `docs/uboq/SECTION_62_18_7_STABLE_READONLY_RECEIPT.json` (`12/12 PASS`)

## 3. Protected & Untouched Environments

- **Production (`main` / `c9240741`):** UNTOUCHED (`productionDeployAuthorized: false`).
- **Genuine Preview (`little-dust-61510840`):** UNTOUCHED.
- **Original Neon (`long-recipe-20782583`):** UNTOUCHED.
- **Frozen R2 Baseline Files:** `13/13` matched (`0` mismatches) via G10 Release Gate (`13/13 PASS`).
- **Credentials & Sessions:** `AUTH_SECRET`, DPAPI escrow keys, and Owner sessions untouched.
- **Owner Protected Transactions:** `PO-2026-0002-550356` (`DRAFT`, `₱220.00`), `A-BLK`, `MR-2026-0002-39209B` / `MR-2026-0003-05CB41` / `MR-2026-0004-41CEB7`, accomplishments, billings, payments, subcontracts, and VOs all verified intact via SHA-256 fingerprints.
