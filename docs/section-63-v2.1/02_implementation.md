# Section 63 V2.1 — Implementation Evidence (`02_implementation.md`)

## Wave 2A — OSIPI Platform Control Center, Break-Glass UX, Metering & Provisioning (63.3, 63.4)
- **Additive Migration #65 (191 → 195 FORCE RLS tables):** `prisma/migrations/20261225070000_sec63_wave2a_control_center_breakglass_metering_provisioning/migration.sql` + rollback SQL.
- **OSIPI Platform Control Center:** `src/app/admin/platform/page.tsx` + `src/app/api/platform/registrations/route.ts` (platform-admin-only contractor directory, registration approval/rejection, provisioning queue, and Demo Sandbox visibility).
- **Break-Glass Support UX Contract:** `src/lib/sec63/break-glass.ts`, `src/app/api/security/break-glass/route.ts`, `src/components/layout/BreakGlassBanner.tsx` (denied by default, 1–24h TTL constraint, read-only default, explicit elevation guard, persistent active-session banner, immutable `AuditLog`, auto-expiry & manual revoke).
- **Observe-Only Usage Metering:** `src/lib/sec63/usage-metering.ts` + `src/app/api/platform/metering/route.ts` (`CHECK ("enforcementMode" = 'OBSERVE_ONLY')`; zero billing/quota enforcement).
- **Public Registration & Idempotent Provisioning:** `src/app/(public-auth)/register/page.tsx`, `src/app/api/public/register/route.ts` (rate-limited, duplicate-checked, RA 10173/DPO consent timestamps), `src/app/api/public/verify-email/route.ts`, `src/lib/sec63/provisioning.ts` (durable resumable state machine; workspace inaccessible until `SECURITY_INITIALIZED`), `src/app/api/sandbox/route.ts` (isolated Demo Sandbox creation & governed purge).

## Wave 2B — Onboarding, Universal Access Governance & Privacy/Archival (63.5, 63.6, Sec 19)
- **Additive Migration #66 (195 → 199 FORCE RLS tables):** `prisma/migrations/20261225073000_sec63_wave2b_onboarding_access_governance_privacy/migration.sql` + rollback SQL.
- **Six-Stage Onboarding Wizard, Branding, PCAB & Starter BOQ:** `src/lib/sec63/onboarding.ts`, `src/app/api/onboarding/route.ts`, `src/app/onboarding/page.tsx` (autosave, deferral, readiness score, 5 MB PNG/JPG/WebP validation, PCAB expiry/cap advisory, Civil/Architectural/Structural/MEPF Starter BOQ Cost Code Library).
- **Universal Access Governance:** `src/lib/sec63/access-governance.ts` (32-role platform-only guard, OOO Proxy Delegation validator rejecting self/circular/over-limit proxies, SoD conflict detector, read-only effective-permissions debugger, privileged-role MFA policy) + APIs `src/app/api/governance/{proxy,effective-permissions,sessions,privacy}/route.ts`.
- **RA 10173 vs. BIR 10-Year Retention:** `DataSubjectRequest` & `RetentionPolicyRule` with statutory retention hold preventing erasure of locked financial ledgers/tax invoices/audit trails.

## Wave 3 — PH Regulatory Readiness, Portals, AI Anomaly Alerts & Import Center (63.7, 63.8, Sec 11–15)
- **Additive Migration #67 (199 → 202 FORCE RLS tables):** `prisma/migrations/20261225080000_sec63_wave3_ph_compliance_portals_imports/migration.sql` + rollback SQL.
- **Philippine Taxation, Construction Billing & Bank Exports:** `src/lib/sec63/ph-compliance.ts` (VAT-inclusive/exclusive/Non-VAT, Form 2307 EWT, gov VAT withholding, capped mobilization recoupment, retention release guard, EIS JSON export tagged `TECHNICAL_EXPORT_READY_NOT_BIR_ACCREDITED`, and formula-safe BDO/BPI/Metrobank/UnionBank payroll CSV exports).
- **Scoped External Portals:** `src/app/api/portal/[token]/route.ts` (expiring, revocable, watermarked read-only Subcontractor/Client views without internal ERP roles).
- **Advisory AI Anomaly Alerts:** `src/lib/sec63/ai-anomaly.ts` (split POs, duplicate supplier invoices, benchmark price spikes, material over-issuance — strictly advisory).
- **Centralized Import Center & Rollback:** `src/lib/sec63/import-center.ts` + `src/app/api/imports/rollback/route.ts` (11 templates, spreadsheet formula-injection sanitizer, atomic pre-posting `Undo Import` blocked once `downstreamPosted = true`).
