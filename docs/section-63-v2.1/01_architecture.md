# Section 63 V2.1 — Architecture, Reconciliation & Tenant Foundation (`01_architecture.md`)

**Baseline Commit:** `638cc902bd90fac94bc992a11ce29ff27a68c11b` (`candidate/oserp-p9-combined-32-35-36`)  
**Production Authorization:** `productionDeployAuthorized = false` (`main` untouched)  
**Date:** 25 December 2026

## 1. Before-Implementation Owner Preservation Baseline Receipt
- **Git Baseline:** `638cc902bd90fac94bc992a11ce29ff27a68c11b` verified prior to any Section 63 V2.1 edits.
- **FORCE RLS Coverage:** 188 existing tables (Migration #63) → 191 FORCE RLS tables (Migration #64).
- **32 Authoritative System Roles:** Verified in `roles.json` & `Role`/`RolePermission` tables (0 invented or duplicated roles).
- **Protected Owner Records (Zero Destructive Migrations / Zero Transfers):**
  - `cmp_jejors_construction` (Jejors Construction Corporation) & `cmp_sta4d_development` (STA4D Development Corporation) linked idempotently under `tnt_osipi_owner_workspace` with `WHERE "tenantId" IS NULL`.
  - Preserved untouched: `TRN-A`, `TRN-B`, owner-created STA4D project, `PO-2026-0002-550356` (PHP 220 draft), `PO-2026-0003-B368C7` (PHP 400,000 approved), `PB-2026-001-9731`, collections, vaulted documents, users, assignments, and audit logs.
  - Note: Live Training Neon exact row-count snapshot will be captured against an isolated Neon branch / read-only query in Wave 5 Qualification before `training-v11` preview deployment.

## 2. Requirement Reconciliation Summary (A–E Classification)
- **A (`REUSED / ACCEPTED`):** 32 System Roles & `RolePermission` matrix, V5.0–V5.2 dark design system, Universal BOQ & MML engines, `Company`/`CompanyUserAssignment`/`Employer` foundation, encrypted Vercel Blob vault, Serwist PWA shell, 139+ App Router ERP modules.
- **B (`VERIFY`):** Legacy debug/test API endpoints (now gated in `src/proxy.ts`), PH tax/retention engine (`src/lib/uboq/tax-engine.ts`), statutory payroll tables (`SSSTable`, `BIRWithholdingTaxTable`).
- **C (`PARTIAL`):** Neon PgBouncer `SET LOCAL` (extended with `app.current_tenant_id` & `app.current_company_id`), `RoleConflictRule` SoD, `Company.logoUrl` branding, AI tabulation/alerts, UBOQ round-trip import, 4-group sidebar navigation.
- **D (`MISSING`):** `Tenant`/`TenantMembership`/`DocumentSequence` (implemented in Wave 1), OSIPI Control Center, Break-Glass Support UX, Observe-Only Metering, Public Registration/Provisioning/Sandbox, 6-Stage Onboarding, PCAB/DPO/Starter BOQ, OOO Proxy Approvals, Effective-Permissions Debugger, MFA/Self-Service Sessions, Scoped Client/Subcontractor Portals, Centralized Import Center + Rollback, Offline PWA IndexedDB Draft/Photo Sync.
- **E (`EXTERNAL DEPENDENCY`):** Official BIR EIS accreditation/live submission, bank-certified BDO/BPI/Metrobank/UnionBank live disbursement transmission, external SMS gateway credentials, Production DR key custody.

## 3. Tenant / Legal Company Boundary & PostgreSQL `SET LOCAL` Security
- **Hierarchy:** `Tenant` (1) → `Company` (1..N) → `Project` (0..N), preserving `Employer` & `EmployerPayrollAuthority` internal locks untouched.
- **Neon PgBouncer Transaction Pooling:** Both `src/lib/prisma.ts` / `src/lib/uboq/project-ownership.ts` and `apps/aws-backend/src/lib/prismaRls.ts` execute transaction-local `set_config(..., true)` (`SET LOCAL`) inside explicit transactions, setting `app.enforce_project_rls`, `app.current_tenant_id`, `app.current_company_id`, `app.current_project_id`, `app.current_user_id`, `app.current_session_version`, and `app.current_rls_proof`.
- **SECURITY DEFINER Hardening (Migration #64):** All 4 RPCs (`sec63_actor_has_tenant_access`, `sec63_actor_is_tenant_admin`, `sec63_list_authorized_tenant_ids`, `sec63_next_document_number`) pin `SET search_path = pg_catalog, public`, validate `current_setting(...)`, execute `REVOKE ALL ON FUNCTION ... FROM PUBLIC`, and grant only to `oserp_legacy_app`, `oserp_compat_app`, and `oserp_preview_runtime_app`.
- **Pre-Flight Guard:** `scripts/assurance/sec63-preflight-guard.mjs` blocks execution on `main` or production DB endpoints.

## 4. Row-Locked Atomic Document Numbering
- Implemented via `public."DocumentSequence"` keyed on `UNIQUE ("tenantId", "companyId", "documentType", "fiscalYear")`.
- `sec63_next_document_number` seeds idempotently (`ON CONFLICT DO NOTHING`), locks the counter row with `SELECT ... FOR UPDATE` inside the active transaction, increments `lastNumber`, and returns the formatted number (`PREFIX-YYYY-00001`).

## 5. Async, Cache, Storage & AI Isolation
- **Async Workers:** `apps/aws-backend/src/lib/signedJobContext.ts` (HMAC-SHA256 signed envelopes with replay/expiry check) + `apps/aws-backend/src/jobs/boqWorker.ts` migrated off raw `PrismaClient` onto `backendPrisma` inside `backendRlsStorage.run(...)`.
- **Storage & Cache Namespaces:** `src/lib/tenant-namespace.ts` enforces `tenants/{tenantId}/companies/{companyId}/{category}/...` and tenant/company/user-prefixed cache keys.
- **AI / RAG Isolation:** `src/app/api/chat/route.ts` enforces DB-level `tenantId = activeTenantId OR source.isPlatformGlobal = true` and runs `src/lib/ai/prompt-redactor.ts` before external LLM calls.

## 6. Complete ERP Module Availability Matrix
All 139+ App Router pages and 102 API routes across Management, Project Operations, Procurement & Resources, Finance & Personnel, Intelligence & Records, and Company Administration remain automatically available to every activated tenant with zero commercial module-tier restrictions.
