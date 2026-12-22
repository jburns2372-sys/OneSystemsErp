# OneSystemsERP — Remaining G11–G15 Production Release Dependency Register

All non-Production engineering, hosted verification (`Q01–Q150` = `150/150`), defect remediation (`HD-01/HD-02/HD-03`), Training Preview promotion, and ephemeral cleanup are **COMPLETE**. Remaining items require explicit Owner action or Production authorization:

| Gate / Item | Classification | Exact Dependency & Owner Action |
| :--- | :--- | :--- |
| **Owner Business Walkthrough Sign-Off** | `OWNER_AUTHORIZATION_REQUIRED` | Approve `MR-2026-0003-05CB41` & `MR-2026-0004-41CEB7` on `training-v11` and confirm business acceptance across Northpoint (`TRN-A`) & Rivergate (`TRN-B`). |
| **Governance Policy: Governed Job Orders (`DEF-JO-H02`)** | `OWNER_AUTHORIZATION_REQUIRED` | Retain current H02 boundary (`HTTP 403 H02_GOVERNED_JOB_ORDER_RESTRICTED`, routing governed projects to Subcontract Packages) OR authorize a future DBA additive migration for `phase9_create_governed_job_order`. |
| **Security Policy: Runtime User Provisioning (`HO-01`)** | `OWNER_AUTHORIZATION_REQUIRED` | Confirm whether Production `oserp_compat_app` keeps `User` INSERT restricted to DBA-only (`HTTP 403 DBA_LEAST_PRIVILEGE_USER_PROVISIONING_REQUIRED`) or allows `SUPER_ADMIN` runtime creation as in Hosted Training. |
| **G11 — GitHub Required Branch Protection Checks** | `OWNER_AUTHORIZATION_REQUIRED` | Configure GitHub branch protection rules on `main` enforcing mandatory required CI / G10 status checks. |
| **G12 — PR Merge into `main`** | `OWNER_AUTHORIZATION_REQUIRED` | Explicitly authorize merging verified candidate branch into `main`. |
| **G13 — Production Migration Rollout (`#14–#62`) & Backup Custody** | `OWNER_AUTHORIZATION_REQUIRED` | Execute DBA-approved pre-migration backup and Production migration rollout window. |
| **G14 — Production Deployment & Post-Deploy Smoke** | `OWNER_AUTHORIZATION_REQUIRED` | Authorize Production Vercel deployment & smoke verification against `c9240741`. |
| **G15 — Final System Freeze & Handover** | `OWNER_AUTHORIZATION_REQUIRED` | Issue final Production freeze certificate after G14 sign-off. |
