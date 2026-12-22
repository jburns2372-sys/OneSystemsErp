# OneSystemsERP — Consolidated Production Cutover, Disaster Recovery & Release Governance Runbook

**Governing Plan:** Universal Master Plan v2.2 Alignment Update A | **Ledger Section:** Section 62.17  
**Authoritative Candidate Branch:** `candidate/oserp-p9-combined-32-35-36`  
**Active Protected Walkthrough Preview:** `https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app` (`training-v11` @ `c304f1a7252f3dc50aea6f44a31d1f0d451238cb`, Neon `bitter-wave-87411914`)  
**Current Untouched Production Deployment:** `dpl_2PXpnX99qcw4guR9GYJ32LRc2LDB` (`main` @ `c9240741d0dcd1dc836647fd58f68c22807bb5ab`)

> [!IMPORTANT]
> **STRICT PROHIBITIONS:**
> 1. **NEVER** transfer training projects (`TRN-A`, `TRN-B`), synthetic training accounts (`*@training.onesystemserp.local`), or training vault objects (`training-v11-hosted`) into Production.
> 2. **NEVER** execute `prisma db push` or `--accept-data-loss` in build scripts or Production.
> 3. **NEVER** commit plaintext secrets, encryption keys, or database passwords into Git, logs, or chat output.
> 4. **NEVER** activate `G11`–`G15` without explicit Owner authorization for each Production/external gate.

---

## 1. End-to-End Release Gate Sequence (`G10` -> `G15`)

| Gate | Title | Pre-Work Status (Section 62.17) | Blocking Dependency / Owner Action Required |
|---|---|---|---|
| **G10** | Release Readiness, Assurance Qualification & Off-Host DR Custody | **CODE & TECHNICAL PREP COMPLETE** (`30/30` qualification, `13/13` frozen baseline, `offhost-key-escrow-utility.mjs` self-test `PASS`, `verify-migrations-46-to-56-package.mjs` `PASS`) | **Owner Action:** Relocate off-host encrypted DR vault key escrow outside Windows user profile (Section 2 below). |
| **G11** | Practical UAT Sign-Off, GitHub Branch Protection & PR Merge | **PAYLOAD & RUNBOOK PREPARED** (`docs/uboq/github-branch-protection-g11-payload.json`, `.github/workflows/continuous-functional-assurance.yml`) | **Owner Action:** Complete live Hosted Training Preview walkthrough (`TRN-A` / `TRN-B`), sign off UAT, apply GitHub `main` required-check branch protection, and authorize PR merge into `main`. |
| **G12** | Production Pre-Cutover Config & Always-On Scheduler Authorization | **RUNNER & WORKFLOW TEMPLATE READY** (`scripts/scheduling/always-on-schedule-sync-runner.mjs`, `.github/workflows/scheduled-sync-template.yml`, `payment-polling` hardened with fail-closed `CRON_SECRET`) | **Owner Action:** Authorize Production Vercel env vars (`CRON_SECRET`, least-privilege `SCHEDULE_SYNC_ACTOR_ID`, `PRODUCTION_SCHEDULE_SYNC_ENABLED='true'`), verify fresh Production DB PITR + `pg_dump -Fc` backup, and enable `.github/workflows/scheduled-sync-template.yml` cron schedule. |
| **G13** | Authorized DBA Production Migration Rollout (`#14`–`#58`) | **MANIFEST & PROVENANCE GATE VERIFIED** (`docs/uboq/migration-rollout-plan-manifest.json`, `58/58` PG18 parity, `182` FORCE RLS, `551` policies, `431` FKs) | **DBA + Owner Action:** Run read-only Migration `#14` provenance preflight against live Production (confirming exact applied prefix: `13` on `c9240741` -> apply `#14`–`#58`, or `8` on `origin/main` -> apply `#9`–`#58`), capture pre-cutover PITR + `pg_dump`, execute approved forward migrations inside maintenance window (never replay already-applied migrations), and verify post-migration checksums & RLS counts. |
| **G14** | Controlled Production Deployment & Non-Destructive Smoke | **CHECKLIST & MONITOR READY** (`scripts/assurance/run-continuous-monitor.mjs --probe-hosted`) | **Owner Action:** Trigger Production Vercel Frontend + Backend deploy from merged `main`, execute read-only health/auth/RLS/document-retrieval smoke checks, verify zero 5xx and zero data loss. |
| **G15** | Final Immutable Baseline Freeze | **FROZEN LEDGER ACTIVE** (`docs/uboq/phase9-accepted-baseline-ledger.json`, `13/13` verified) | **Owner Action:** Tag final Production SHA, archive final freeze manifest, and lock approved baseline ledger. |

---

## 2. G10 — Off-Host Encrypted DR Vault Key Escrow Procedure

The existing DPAPI `.dpapi` sealed backup files are tied to the Owner's Windows user profile. To satisfy `G10` disaster-recovery independence without exposing plaintext keys to AI sessions or logs, the Owner runs the standalone escrow utility locally in an interactive terminal:

```powershell
# 1. Verify utility cryptographic integrity (uses purely synthetic random key; touches ZERO real keys)
node scripts/security/offhost-key-escrow-utility.mjs --self-test

# 2. Owner-only interactive sealing (never echo or log variables; store passphrase in separate password manager)
#    Repeat per vault namespace: preview-p9-recovered (fp 81ce3a78eb5b) and Production namespace.
$env:OSERP_ESCROW_KEY_HEX = "<OWNER_LOCAL_64_HEX_VAULT_KEY>"
$env:OSERP_ESCROW_PASSPHRASE = "<OWNER_STRONG_OFFHOST_PASSPHRASE_MIN_16_CHARS>"
node scripts/security/offhost-key-escrow-utility.mjs --seal --namespace preview-p9-recovered --env preview --out "E:\OffHostVault\preview-p9-recovered.oserp-escrow.enc.json"

# 3. Verify encrypted bundle decrypts cleanly and matches fingerprint prefix WITHOUT printing plaintext
node scripts/security/offhost-key-escrow-utility.mjs --verify --in "E:\OffHostVault\preview-p9-recovered.oserp-escrow.enc.json"

# 4. Immediately scrub terminal environment variables
Remove-Item Env:OSERP_ESCROW_KEY_HEX, Env:OSERP_ESCROW_PASSPHRASE -ErrorAction SilentlyContinue
```

**Off-Host Storage Rule:** Keep the `.oserp-escrow.enc.json` file on offline removable encrypted media or an enterprise secret vault, and store the passphrase in a **separate** Owner-controlled password manager. Never copy `.oserp-escrow.enc.json` into the Git repository.

---

## 3. G11 — Activating Mandatory GitHub Required Status Checks on `main`

Repository workflow `.github/workflows/continuous-functional-assurance.yml` exposes job:
- **Exact Check Context:** `Mandatory G10 Assurance, Frozen Baseline & Release Gate Enforcement`
- **Payload Reference:** `docs/uboq/github-branch-protection-g11-payload.json`

Once the Owner signs off UAT and pushes the authorized PR branch to GitHub:
```powershell
# Apply branch protection to main (requires GitHub Repository Admin permissions; NOT executed prior to G11)
node -e "console.log(JSON.stringify(require('./docs/uboq/github-branch-protection-g11-payload.json').apiPayload))" | `
  gh api --method PUT -H "Accept: application/vnd.github+json" `
  repos/jburns2372-sys/OneSystemsErp/branches/main/protection --input -
```

Verify active protection:
```powershell
gh api repos/jburns2372-sys/OneSystemsErp/branches/main/protection/required_status_checks
```

---

## 4. G12 — Always-On Production Hosted Scheduler & Continuous Monitoring

### 4.1 Always-On Schedule Sync (Zero Extra Paid Infrastructure — `\$0.00/mo`)
- **Runner:** `scripts/scheduling/always-on-schedule-sync-runner.mjs`
- **Workflow Template:** `.github/workflows/scheduled-sync-template.yml` (`schedule:` disabled by default until `G12`).
- **Enforced Guardrails:**
  1. Refuses elevated roles (`SUPER_ADMIN`, `SYSTEM_ADMIN`, `PRESIDENT`, `VP_OPERATIONS`, `PROJECT_DIRECTOR`, `FINANCE_OFFICER`). Requires a dedicated least-privilege `SCHEDULE_SYNC_ACTOR_ID` with `PROJECT_ENGINEER` (or dedicated service role) scoped only to authorized active projects.
  2. Refuses `environment === 'production'` unless `PRODUCTION_SCHEDULE_SYNC_ENABLED='true'`.
  3. Atomic `O_CREAT | O_EXCL` lockfile prevents overlapping executions; stale locks older than 10 minutes self-heal.
  4. Bounded retries (max 3 attempts with linear/exponential backoff) and strict `redirect: 'error'` on allowlisted hosts (`*.vercel.app` / `*.onesystemserp.com`).
- **Activation Steps at G12:**
  1. Configure GitHub Actions repository secrets: `SCHEDULE_SYNC_HOST`, `SCHEDULE_SYNC_ACTOR_ID`, `SCHEDULE_SYNC_PROJECT_IDS`, `SCHEDULE_SYNC_COOKIE` (short-lived / rotated service token), and `PRODUCTION_SCHEDULE_SYNC_ENABLED=true`.
  2. Uncomment `schedule: - cron: '*/30 * * * *'` inside `.github/workflows/scheduled-sync-template.yml` and trigger one manual `workflow_dispatch` smoke test.
  3. Confirm `verdict: "PASS"` and `FRESH_VERIFIED` across all authorized active Production projects.

### 4.2 Continuous Non-Destructive Functional Monitoring (`\$0.00/mo`)
- **Runner:** `scripts/assurance/run-continuous-monitor.mjs`
- **Workflow:** `.github/workflows/continuous-functional-monitoring.yml` (daily `0 22 * * *` UTC / `06:00 Asia/Manila` + manual `workflow_dispatch`).
- **Checks:** Frozen R2 baseline (`13/13`), financial/inventory invariant parity (`9/9` when local DB available), workflow transition integrity, and non-destructive HTTP `/api/health` + `/health` probes.

### 4.3 Payment Polling Cron Endpoint Security
- `src/app/api/cron/payment-polling/route.ts` enforces fail-closed timing-safe `Authorization: Bearer <CRON_SECRET>` verification (`401 Unauthorized` when missing or mismatched). Ensure `CRON_SECRET` is configured in Vercel Production environment variables before `G14`.

---

## 5. G13 — Authoritative Multi-Environment Migration Sequence (`#1`–`#58`) & Rollback

### 5.0 Exact Per-Environment Baseline vs Pending Forward Range (Never Conflate!)
Verify with `node scripts/uboq/verify-migration-rollout-plan.mjs` (`docs/uboq/migration-rollout-plan-manifest.json`):

| Target Environment | Applied Baseline | Pending Forward Range | Pending Count | Migration `#14` Read-Only Preflight |
|---|---:|---:|---:|---|
| **`origin/main` Git Branch** | `#1`–`#8` (`8`) | `#9`–`#58` | `50` | Required |
| **Production (`c9240741` / `dpl_2PXpnX99...`)** | `#1`–`#13` (`13` pre-UBOQ) | **`#14`–`#58`** | **`45`** | **MANDATORY (Read-Only)** |
| **Recovered Preview (`little-dust-61510840`)** | `#1`–`#45` (`45` Sec 49) | **`#46`–`#58`** | **`13`** | Already Verified (`#14` canonical) |
| **Hosted Training (`bitter-wave-87411914`)** | `#1`–`#58` (`58` Sec 62.18 LIVE) | **`0` (In Sync)** | **`0`** | Already Verified (`#14` canonical) |

> [!CAUTION]
> **NEVER** replay already-applied migrations and **NEVER** apply a Preview-scoped range (`#46`–`#58`) to Production (`#1`–`#13`). Always run `verify-migration-rollout-plan.mjs` and `verify-migration14-provenance-gate.cjs --target-read-only` first.

### 5.1 Pre-Cutover Safety Checklist
1. **Verify Authoritative Rollout Manifest & Plan Consistency Locally:**
   ```powershell
   node scripts/uboq/verify-migration-rollout-plan.mjs
   ```
   Confirm `manifestVerdict: "PASS"`, `totalMigrationsInRepo: 58`, `prodCheck.valid: true` (`#14`–`#58`), `previewCheck.valid: true` (`#46`–`#58`), and canonical Migration `#14` SHA-256 `a4accf399ceeccd246e98f659dd1057805583e61af247a1a88f6e060a8b2016e`.
2. **Capture Mandatory Pre-Cutover Backups (BOTH Required):**
   - Create an immutable Neon Point-in-Time Recovery (PITR) snapshot/branch on Production.
   - Capture an external `pg_dump -Fc --no-owner --no-acl` custom-format archive and record its SHA-256 checksum off-host.
3. **Run Read-Only Migration `#14` Provenance Gate Against Production:**
   ```powershell
   $env:MIGRATION14_TARGET_DATABASE_URL = "<PROD_READ_ONLY_OR_MIGRATE_URL>"
   node scripts/uboq/verify-migration14-provenance-gate.cjs --target-read-only
   ```
   Proceed **ONLY** if the gate returns `eligible: true` (`ELIGIBLE_PRE_UBOQ_BASELINE` or `ELIGIBLE_CANONICAL_REVIEWED_LINEAGE`). **STOP IMMEDIATELY** on `BLOCKED_DIVERGENT_MIGRATION14_PROVENANCE`.

### 5.2 Forward Execution Window (`#14`–`#58` on Production; Latest 13 Migrations `#46`–`#58` Highlighted)
Full SHA-256 checksums for all 58 migrations (and latest `#46`–`#58`) are locked in `docs/uboq/migration-rollout-plan-manifest.json` and `docs/uboq/migrations-46-to-56-dba-manifest.json`:
- `#14`–`#45`: Previously verified & applied in Section 49 Preview (`little-dust-61510840`) — pending on Production (`c9240741` has `#1`–`#13`)
- `#46` `20261221043000_phase9_project_payroll_verifier_signed_scope` (`07c8b9fc...`)
- `#47` `20261221044000_phase9_project_payroll_verifier_ordinary_scope` (`fda24141...`)
- `#48` `20261221050000_phase9_h02_workflow_transition_rpcs` (`f7bd0b8d...`)
- `#49` `20261221062000_phase9_soc_session_revocation_rpc` (`5afa5d98...`)
- `#50` `20261221064500_phase9_h02_and_soc_rpc_hardening` (`aff60715...`)
- `#51` `20261221070500_phase9_subcontract_rpc_audit_attribution` (`5c7da222...`)
- `#52` `20261221140000_phase9_scheduling_four_role_permissions` (`8df4c3f7...`)
- `#53` `20261221160000_phase9_project_governance_reset_delete_recovery` (`87e9c6fa...`)
- `#54` `20261221170000_phase9_governance_deleted_project_recovery_rls` (`8fdba558...`)
- `#55` `20261221180000_phase9_governance_security_hardening` (`538d01b8...`)
- `#56` `20261222010000_section62_approved_permission_policy` (`583c081b...` — dedicated rollback SQL `prisma/migrations/rollbacks/20261222010000_section62_approved_permission_policy.rollback.sql`)
- `#57` `20261222090000_section62_18_governed_subcontract_rpcs` (governed UBOQ SubcontractPackage creation & SoD approval RPCs preserving H02 ordinary-write protection — dedicated rollback SQL `prisma/migrations/rollbacks/20261222090000_section62_18_governed_subcontract_rpcs.rollback.sql`)
- `#58` `20261222093000_section62_18_neon_rls_owner_compat` (Neon Cloud BYPASSRLS owner compatibility for governed subcontracting RPCs preserving zero runtime grants on `_uboq_h02_workflow_gate` — dedicated rollback SQL `prisma/migrations/rollbacks/20261222093000_section62_18_neon_rls_owner_compat.rollback.sql`)

Execute strictly via authorized DBA custody (`prisma migrate deploy` using restricted migration owner; **NEVER** runtime app credentials).

### 5.3 Post-Migration Verification Queries (Must ALL Match Before `G14`)
```sql
SELECT
  (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied_migs,
  (SELECT count(*)::int FROM public._prisma_migrations WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migs,
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity) AS force_rls_tables,
  (SELECT count(*)::int FROM pg_policies WHERE schemaname='public') AS rls_policies,
  (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace) AS validated_fks;
```
Expected parity: `applied_migs = 58`, `failed_migs = 0`, `force_rls_tables >= 182`, `rls_policies >= 551`, `validated_fks >= 431`, and all 8 internal trust/auth tables retain `SELECT = false` for the runtime application role.

### 5.4 Rollback Procedure
- **Targeted Rollback of Migration `#58` Only:** Apply `prisma/migrations/rollbacks/20261222093000_section62_18_neon_rls_owner_compat.rollback.sql` inside a single transaction.
- **Targeted Rollback of Migration `#57` Only:** Apply `prisma/migrations/rollbacks/20261222090000_section62_18_governed_subcontract_rpcs.rollback.sql` inside a single transaction.
- **Targeted Rollback of Migration `#56` Only:** Apply `prisma/migrations/rollbacks/20261222010000_section62_approved_permission_policy.rollback.sql` inside a single transaction (rehearsed clean `182 -> 181` with byte-for-byte `RolePermission` restoration).
- **Full Production Cutover Rollback (`#14`–`#58`):** Because Migrations `#37`/`#38` enforce a forward-only ledger guard, execute Neon PITR restore to the pre-cutover snapshot branch (or `pg_restore` from the verified pre-cutover `pg_dump -Fc` archive) and re-point Vercel Production to the prior verified commit `c9240741d0dcd1dc836647fd58f68c22807bb5ab` (`dpl_2PXpnX99qcw4guR9GYJ32LRc2LDB`).

---

## 6. G14 — Controlled Production Deployment & Smoke Verification

1. **Backend First (`one-systems-erp-backend`):** Deploy merged `main` SHA, verify `GET /health` returns HTTP `200`, and confirm restricted runtime DB connection resolves exclusively to Production Neon (never Preview or Training).
2. **Frontend Second (`one-systems-erp`):** Confirm backend URL binding matches exact deployed Backend, deploy merged `main` SHA, verify `GET /api/health` returns HTTP `200` and `projectDiscovery: "ready"`.
3. **Non-Destructive Production Smoke Checklist:**
   - Authenticated Owner/Admin login and authorized project discovery.
   - Read-only verification of existing genuine projects, BOQ snapshots, financial dashboards, and Level 4 SOC health (`9/9`).
   - Authenticated private document download + SHA-256 verification and cross-project unauthorized denial (`403`).
   - Run `node scripts/assurance/run-continuous-monitor.mjs --probe-hosted` against Production host.
   - **Zero** synthetic test records created in Production.

---

## 7. G15 — Final Immutable Baseline Freeze

1. Verify `node scripts/assurance/release-gate-enforcer.mjs --rehearse` (`9/9` controls `PASS`) and `13/13` frozen R2 files intact.
2. Create signed Git release tag (e.g., `v2.2.0-prod-freeze`) on the verified `main` Production SHA.
3. Archive final `G10`–`G15` sign-off receipt in the Master Ledger (`phase9_uboq_masterplan_ledger_and_acceptance.md`).

---

## 8. Operational Troubleshooting Quick Reference

| Symptom | Root Cause / Diagnostic Check | Safe Corrective Action |
|---|---|---|
| `401 Unauthorized` on `/api/cron/payment-polling` | Missing or mismatched `Authorization: Bearer <CRON_SECRET>` header | Set matching `CRON_SECRET` in Vercel env & cron caller; never disable fail-closed guard. |
| Scheduler returns `BLOCKED: PRODUCTION_SCHEDULER_NOT_AUTHORIZED_G12` | `PRODUCTION_SCHEDULE_SYNC_ENABLED` not explicitly `'true'` | Confirm Owner G12 approval before enabling Production schedule sync. |
| Scheduler returns `SKIPPED_OVERLAP_LOCK_ACTIVE` | Previous sync run is still active (< 10 min old) | Normal overlap protection; wait for active run to finish or inspect stuck run if > 10 min. |
| Project remains `PLANNING` after baseline activation | Deployed code older than `42f6e5d0` (lacks `PLANNING -> ACTIVE` transition in `executeBaselineActivationMutation`) | Deploy latest merged candidate SHA (`>= 42f6e5d0`); existing `ACTIVE` projects unaffected. |
| Migration `#14` gate returns `BLOCKED_DIVERGENT_MIGRATION14_PROVENANCE` | Target DB has a non-canonical historical Migration `#14` checksum | **HALT cutover**; escalate to DBA to reconcile checksum lineage before applying `#15`–`#56`. |
| Hosted document download returns `403` | Role lacks `DOCUMENTS.canDownloadAttachment` or document category restricted by `document-access-policy.ts` | Expected least-privilege enforcement (`OBS-PERM-04`); escalate via authorized Project Director / Admin if business-required. |
