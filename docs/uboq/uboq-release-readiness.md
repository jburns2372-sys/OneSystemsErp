# Universal BOQ Intake (`OSERP-PROJ-UBOQ-001`) — Release-Readiness Runbook & Technical Record

**Branch:** `release/oserp-proj-uboq-001`  
**Execution Scope:** Isolated Local PostgreSQL 18.4 (`127.0.0.1:55483/oserp_h02b_local_e5e20dc14c`)  
**Stop Boundary:** **Release-Readiness Review Gate** (`previewDeployment = false`, `productionDeployment = false`, `branchMerge = false`, `finalFreeze = false`)

---

## 1. Phase 1 — Phase D2 R3 Local Acceptance Receipt

- **Disposition:** `ACCEPTED_FOR_ISOLATED_LOCAL_DEVELOPMENT` (zero Preview or Production acceptance claimed).
- **Evidence Artifact:** `artifacts/uboq/release-readiness/phase1-d2-r3-local-acceptance-receipt.json`
- **Preserved Artifacts & Baselines:**
  - **11/11** frozen review ZIP archives verified byte-intact, including:
    - `artifacts/uboq/wp3/wp3-batch-d-d2-r2-review.zip` (`6b6509fd3306624530f7a40e4c1c8f327b63f602959ea87a0608e9c80d21db47`)
    - `artifacts/uboq/wp3/wp3-batch-d-d2-r3-delta-review.zip` (`4d1df11342b59524d5a83eed26728f7269bcbbb9ac318acb28f06b118f1e18fa`)
  - **13/13** accepted `T0`–`T12` canonical template/adapter/UI source files (`artifacts/uboq/wp3/batch-d-d2-r3/r2-evidence-references.json`) preserved with zero modifications.
  - **38/38** baseline migrations (`#1`–`#38`) preserved untouched on disk and in `_prisma_migrations`.

---

## 2. Phase 2 — Migration `#14` Provenance Resolution & Preflight Gate

- **Migration:** `20261104193000_add_uboq_engine_and_g01_exc_01`
- **Disposition:** `BLOCKED_WITH_EVIDENCE` (clean isolated local DB `PASS`; any target DB holding historical divergent checksum `FAIL_CLOSED`; Preview/Production pending read-only target-ledger preflight audit).
- **Evidence Artifact:** `artifacts/uboq/release-readiness/phase2-migration14-provenance.json` (`4/4 PASS` via `scripts/uboq/verify-migration14-provenance-gate.cjs`).

### Authoritative Forensic Findings
1. **`origin/main` Baseline:** `origin/main` contains only pre-UBOQ migrations `#1`–`#13` (ending at `20260724125410_reconcile_schema_foreign_keys`). Migration `#14` has never been merged to `main`.
2. **Canonical Reviewed Lineage (`HEAD` & Isolated Local DB):** `prisma/migrations/20261104193000_add_uboq_engine_and_g01_exc_01/migration.sql` on `HEAD` (`79a2c5bd...`), the working tree, and `REVIEWED_HEAD_migration.sql` are byte-identical (`92,792` LF bytes, `SHA-256: a4accf399ceeccd246e98f659dd1057805583e61af247a1a88f6e060a8b2016e`). The isolated local PostgreSQL 18.4 database (`oserp_h02b_local_e5e20dc14c`) matches `a4accf39...` with zero drift.
3. **Quarantined Historical Dev Lineage (`testdb_uboq_001`):** Exhaustive scan of all Git object blobs and historical patch bundles confirmed **zero** repository blobs match `2b26be208ef667ceb135b97a40f0ba73cea0f45c0f5413698d5ce55daa17` or `8f860386...`. Those digests originated from an unversioned pre-commit draft applied manually to `localhost:5432/testdb_uboq_001` on `2026-11-04`, followed by an early script (`2a0d0f7`) that overwrote `_prisma_migrations.checksum` to `8f860386...` (removed in `HEAD`). No historical records were rewritten or fabricated.
4. **Pre-Deploy Read-Only Gate Protocol:** Before running `prisma migrate deploy` against any Preview or Production database, operators must run `evaluateTargetLedgerForMigration14()` (`scripts/uboq/verify-migration14-provenance-gate.cjs`), which permits **only**:
   - `ELIGIBLE_PRE_UBOQ_BASELINE` (`#1`–`#13` exact `origin/main` baseline, `#14` absent), or
   - `ELIGIBLE_CANONICAL_REVIEWED_LINEAGE` (`#14` finished cleanly with checksum `a4accf39...`),
   and fails closed (`BLOCKED_DIVERGENT_MIGRATION_14` / `BLOCKED_INCOMPLETE_OR_ROLLED_BACK_M14`) on any divergent ledger.

---

## 3. Phase 3 — Migration `#23` XID Rollover Remediation (Migration `#39`)

- **Original Migration:** `#23` (`20261113110000_g02_operation_reads_and_worker_projection`)
- **Forward-Only Remediation Migration:** `#39` (`prisma/migrations/20261116020000_uboq_release_readiness_m23_xid_rollover_hardening/migration.sql`, `12,709` LF bytes, `SHA-256: 8a59460606809aa46a835f86ec82cffb076e7b727a60aa65622b4313376fce62`)
- **Disposition:** `PASS` (`5/5 PASS` via `scripts/uboq/verify-phase3-migration23-xid-rollover.ts`, `syntheticResidueCount: 0`).
- **Evidence Artifacts:** `artifacts/uboq/release-readiness/migration39-apply.json`, `artifacts/uboq/release-readiness/phase3-migration23-xid-rollover.json`

### Technical Root Cause & Hardened Design
- **Defect in Migration `#23`:** `h02b_company_read` RLS policies on `"PayrollPeriod"`, `"Payroll"`, and `"DailyTimeRecord"` evaluated `(xmin::text::bigint = txid_current())` to allow `CREATE_PERIOD` (`VIEW = false`) to read back rows inserted within the active transaction. Because `xmin` is a 32-bit `xid` while `txid_current()` (`pg_current_xact_id()`) is a 64-bit epoch-extended XID (`epoch * 2^32 + low32`), that equality fails permanently once the PostgreSQL cluster advances past XID epoch `0` (`>= 2^32` transactions).
- **PostgreSQL 18 `VACUUM (FREEZE)` Subtlety:** In PostgreSQL 18, `VACUUM (FREEZE)` sets `HEAP_XMIN_FROZEN` in `t_infomask` while leaving the original 32-bit `t_xmin` value in the tuple header, meaning modulo-`2^32` `xmin` comparison alone has a `1-in-2^32` collision surface with ancient frozen rows.
- **Migration `#39` Fix:**
  1. Added `created_row_keys text[] NOT NULL DEFAULT '{}'::text[]` to `public._company_payroll_commands` (preserving public base table count at `252`), populated by `company_payroll_guard()` on validated `CREATE_PERIOD` `INSERT`s and cleared by `company_payroll_finish()`.
  2. Added `IMMUTABLE` helper `public.company_payroll_xmin_matches_xid8(p_tuple_xmin xid, p_current_xid8 xid8)` using PostgreSQL's native `(p_current_xid8::xid = p_tuple_xmin)` modulo-`2^32` projection (verified across epochs `0, 1, 2, 42, 1000` including `low32 = 3` and `2^32 - 1`).
  3. Replaced `(xmin::text::bigint = txid_current())` across `"PayrollPeriod"`, `"Payroll"`, and `"DailyTimeRecord"` with `public.company_payroll_created_in_current_xact(table, id, xmin)`, requiring simultaneous:
     - `company_payroll_xmin_matches_xid8(p_tuple_xmin, pg_current_xact_id())`,
     - `age(p_tuple_xmin) = 0`, and
     - verified `created_row_keys` membership in `_company_payroll_commands` bound to 64-bit `txid_current()` and 128-bit cryptographic `nonce`.
  4. Added `public.uboq_inspect_xid_rollover_health()` (`EXECUTE` restricted to `oserp_migrations_owner` and `oserp_dbo_verifier`) to audit `datfrozenxid` age, per-table `relfrozenxid` age, autovacuum configuration, and long-running transactions.

---

## 4. Phase 4 — Statutory Format Separation & Fail-Closed Guard

- **Disposition:** `PASS` (`PASS_INTERNAL_ERP_SEPARATED_EXTERNAL_STATUTORY_DISABLED`, `3/3 PASS` via `scripts/uboq/verify-phase4-statutory-formats.ts`, `syntheticResidueCount: 0`).
- **Evidence Artifact:** `artifacts/uboq/release-readiness/phase4-statutory-format-readiness.json`

### Internal ERP vs. Disabled External Statutory Formats
- **Enabled Internal ERP Formal Contracts (`POST /api/uboq/templates/formal-export`):**
  - `ERP_CANONICAL_T0_FORMAL_V1`, `ERP_CANONICAL_T1_FORMAL_V1`, `ERP_CANONICAL_T4_FORMAL_V1`, `ERP_CANONICAL_T5_FORMAL_V1`, `ERP_CANONICAL_T6_FORMAL_V1`, `ERP_CANONICAL_T11_FORMAL_V1`.
  - Every contract stamps `X-OSERP-External-Agency-Spec: AUTHORITATIVE_SPECIFICATION_ABSENT_GENERIC_RETAINED`, `inventedAgencyOrSignatoryFields: []`, and `statutoryCertificationClaimed: false`.
- **Disabled External Statutory Formats (`409 Conflict`):**
  - `DPWH_POW_PROGRAM_OF_WORKS` (missing official DPWH DO Program of Works / ABC cover layout & district engineering signatory/seal block)
  - `DPWH_DUPA_DETAILED_UNIT_PRICE_ANALYSIS` (missing official DPWH DUPA item print layout & statutory schedule rounding rules)
  - `DPWH_SWA_STATEMENT_OF_WORK_ACCOMPLISHED` (missing official DPWH SWA certificate form & Resident/District Engineer attestation block)
  - `DPWH_VARIATION_ORDER_AGENCY_FORM` (missing official DPWH VO/EWO agency form & statutory legal-basis endorsement block)
  - `COA_DISBURSEMENT_AND_INSPECTION_CERTIFICATE` (missing COA circular disbursement voucher & inspection witness block)
  - `BIR_EXTERNAL_TAX_CERTIFICATE_FORM` (missing BIR Form 2307 print layout & authorized tax-agent TIN signature block)
- **Working Export Route Hardening (`src/app/api/uboq/export/route.ts`):**
  - Removed silent fallback to `T1_PHASE_BOQ` on unknown or statutory `templateCode` values (`DPWH_*`, `COA_*`, `BIR_*`, etc. now fail closed with `409 EXTERNAL_STATUTORY_EXPORT_DISABLED_SPEC_ABSENT`; unknown codes return `400 TEMPLATE_CODE_NOT_SUPPORTED`).
  - Blocked `formal=true` bypass (`409 WORKING_EXPORT_FORMAL_MODE_DISABLED`) and statutory query parameters (`409`).
  - Enforced `SET TRANSACTION READ ONLY`, `APPROVED`-only canonical baseline reads, `VIEWER` assignment redaction, `SensitiveExportLog` attestation for sensitive projections (`T10_EXECUTIVE_MARGIN`, `T8`/`T9`), and non-statutory headers (`X-OSERP-Statutory-Certification: NONE_INTERNAL_ERP_ONLY`).

---

## 5. Phase 5 — Final Local Verification, Backup Readiness & Rollback Model

- **Evidence Artifacts:** `artifacts/uboq/release-readiness/phase5-final-local-verification.json`, `artifacts/uboq/release-readiness/release-readiness-checkpoint.json`
- **Build Safety:** `package.json` `scripts.build` verified strictly as `"prisma generate && next build"` with zero `prisma db push`, `--accept-data-loss`, or `migrate reset` invocations.
- **Logical Backup & Restore Readiness:** Verified PostgreSQL 18 `pg_dump` plain-SQL and custom (`-Fc`) schema archives plus `pg_restore --list` TOC validation across all `252` public base tables, RLS policies, and security functions.
- **Rollback Model:** In-place `_prisma_migrations` row deletion or `checksum`/`finished_at` mutation is permanently blocked (`42501`) by `trg_uboq_guard_prisma_migration_ledger` (Migrations `#37`/`#38`). Failed DDL transactions roll back atomically before `finished_at` is set; post-apply recovery uses pre-deployment logical backup / PITR snapshot restore or a forward-only compensating migration.

---

## 6. Carried Non-Blocking Release Register Items (Section 58–59 Security Reviews)

| ID | Severity | Source Receipt | Exact Description | Disposition | Training Exercise Impact |
|---|---|---|---|---|---|
| **`S59-L03`** | `LOW` | Independent Delta Security Review (`50d0921..4923d12`, `7ed010f7`, verdict `PASS WITH MINOR NOTES`) | Server-side cross-tab drift guard `assertProjectMutationContext` is wired on `generateMRFFromConsolidated`, `logDirectExpense`, and `createIssuanceSlip`; remaining creation modals (Subcontracting, Job Orders, Equipment, Variation Orders, Payroll, Petty Cash) rely on client-side `scopeDrifted` (`useProjectScopeGuard`) plus backend `requireAuth`/PBAC/`FORCE RLS` (no unauthorized or consolidated-scope writes possible). | `NON_BLOCKING_LOW_CARRIED_FOR_HYGIENE` (schedule harmonization in post-training hygiene pass before G11–G15 Production cutover if desired) | **Non-blocking** for Dual-Project Training V1.1 (client-side cross-tab guard + backend PBAC/FORCE RLS prevent wrong-project and consolidated-scope mutations). |
| **`M55-L02`** | `LOW` | Independent Delta Security Review (`309a60d9..50d0921`, `7ed010f7`, verdict `PASS WITH MINOR NOTES`) | Project governance lifecycle cleanup hygiene note carried from Section 58 (`[M55-L01]` closed in `4923d12`). | `NON_BLOCKING_LOW_CARRIED_FOR_HYGIENE` | **Non-blocking** for Dual-Project Training V1.1. |

---

## 7. Section 62.6 — Complete Six-Gate Production Release Reconciliation (`G10`–`G15`) & Rollout Runbook

> **Denominator Reconciliation Note:** Master Ledger Section 61 summarized Production readiness as `1/5` by grouping the remaining work into 5 operational buckets (1 completed technical QA + 4 external/Owner blockers). This Section 62 reconciliation replaces that grouped summary with individual explicit tracking of all **six formal numbered gates (`G10` through `G15`)** — current standing: **`1/6` technical QA complete (pending Owner off-host DR escrow), `5/6` held pending explicit Owner and external release authorization**. Production remains **100% untouched** (`dpl_2PXpnX99qcw4guR9GYJ32LRc2LDB`).

| Gate | Formal Scope | Current Status | Blocking Dependencies / Required Sign-Off |
|---|---|---|---|
| **G10** | Pre-Production Technical QA, Rehearsal, Backup/Restore & Release Package Readiness | **TECHNICAL PASS (Pending Owner Off-Host DR Key Escrow)** | Code, `56/56` migrations (incl. `#46`–`#56` forward/rollback), `13/13` R2 frozen baseline, `OBS-PERM-01..04` (`22/22`), `53/53` dual-project assurance, and disposable backup/restore+vault decryption verified. **Owner Action Required:** Complete independent off-host encrypted escrow of Preview/Production vault keys outside the original Windows profile. |
| **G11** | Owner Practical Dual-Project UAT Sign-Off & Approved PR Merge Authorization | **PENDING OWNER SIGN-OFF** | Owner completes live practical walkthrough on `TRN-A` & `TRN-B`, signs `Owner_Trainee_SignOff_Sheet.pdf`, and authorizes the exact PR merge order (`#32/#35/#36` combined candidate + Sections 56–62) into `main`. |
| **G12** | Production Infrastructure, Secrets, Private Vault & Always-On Scheduler Provisioning | **PENDING INFRA & OWNER APPROVAL** | Provision dedicated always-on cloud scheduler host (Vercel Cron or managed runner using least-privilege `svc_prod_schedule_sync`; workstation Scheduled Task is non-Production only), Production isolated vault namespace/key custody, and verify Production Vercel env bindings (restricted runtime DB role only; never `neondb_owner`). |
| **G13** | DBA-Controlled Production Pre-Cutover Backup, Migrations `#46`–`#56` & Controlled Deployment | **PENDING DBA & OWNER CUTOVER WINDOW** | Execute read-only Migration `#14` provenance gate, capture verified Production PITR + logical `pg_dump -Fc` snapshot, apply reviewed Migrations `#46`–`#56` (including `#56` `OBS-PERM-01..04` permission policy rollout) via DBA custody wrapper, then trigger controlled Vercel Production build (`prisma generate && next build`, zero `db push`). |
| **G14** | Post-Deployment Non-Destructive Production Smoke & Security Verification | **PENDING POST-CUTOVER** | Execute non-destructive smoke tests on live Production: authenticated login, signed project discovery, `FORCE RLS` cross-project isolation, private vault retrieval & SHA-256 verification, `OBS-PERM-01..04` role guards, Level 4 SOC dashboard health, and autonomous scheduling `FRESH` receipt. |
| **G15** | Final Production Operational Sign-Off & Immutable Release Baseline Freeze | **PENDING FINAL FREEZE** | Record Production deployment IDs, final commit SHA, and lock the immutable Production release baseline manifest in the Master Ledger. |

### 7.1 Migration #56 (`OBS-PERM-01..04`) Production Rollout Checklist
1. Capture pre-change Production `RolePermission` snapshot (`PAYMENT_ISSUANCE`, `WORKER_DATABASE`, `PROCUREMENT`, `PURCHASE_ORDER`, `DOCUMENTS`).
2. Verify `prisma/migrations/20261222010000_section62_approved_permission_policy/migration.sql` LF SHA-256 matches `11c5a7c47d9cdc9aa480771b655097c37e0e76e1de0e1344fe10e6bdb7c7545a`.
3. Apply Migration `#56` inside an explicit DBA transaction: creates `PaymentIssuanceRequest` (`FORCE ROW LEVEL SECURITY`, tenant policy `uboq_check_tenant_rls("projectId")`, active-ref uniqueness index), inserts `MATERIAL_REQUEST` module, sets `PAYMENT_ISSUANCE` (`FINANCE_OFFICER` prepare/edit/submit, `PROJECT_DIRECTOR` approve/release), retains `WORKER_DATABASE.canReleasePayment=false` for non-admins, enables `MATERIAL_REQUEST` for `PROJECT_ENGINEER`, and grants category-gated `DOCUMENTS.canDownloadAttachment=true` for Director/Finance/Purchasing/Warehouseman (`GUEST_USER` unchanged).
4. Confirm `FORCE RLS` table count increases by `+1` (`182` tables) and zero existing business records are modified.
5. Retain rollback SQL `prisma/migrations/rollbacks/20261222010000_section62_approved_permission_policy.rollback.sql` alongside the pre-cutover `pg_dump -Fc` backup.

### 7.2 Off-Host Vault Key Custody & Always-On Scheduler Checklists
- **Vault Key Custody:** Never export plaintext keys to chat, Git, logs, or unencrypted files. Establish an independently recoverable encrypted key escrow (e.g., corporate password manager / hardware-backed KMS / encrypted offline vault accessible outside the original Windows user profile) and verify dry-run decryption on a secondary host before G13.
- **Always-On Scheduler:** Bind the existing protected scheduling runner endpoint to a cloud cron / managed worker authenticated strictly as least-privilege non-interactive service actor (never `SUPER_ADMIN` and never an interactive Owner session), confirming two consecutive automated `FRESH` cycles post-G13.

### 7.3 Post-Deployment Non-Destructive Smoke & Final Freeze Protocol
- Verify HTTP `200` on `/login`, `/` (zero `TRAINING ONLY` banner in Production!), `/projects`, `/documents`, `/admin/security`, and backend `/health`.
- Verify zero uncaught errors, zero `5xx`, valid `X-OSERP-Statutory-Certification: NONE_INTERNAL_ERP_ONLY` headers on working exports, and unchanged genuine project balances/documents.
- Upon Owner G15 sign-off, record final Production commit SHA, deployment IDs, and frozen file SHA-256 ledger; prohibit unreviewed edits to frozen modules.
