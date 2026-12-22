# OneSystemsERP — Section 62.18.7 Role Access & Segregation of Duties Matrix

- **Generated (Asia/Manila):** 2026-12-23T03:59:50+08:00
- **Enforcement Layers:** Next.js Server Component scope check (`resolveAuthoritativeProjectScope`), Server Actions & Workflow API (`/api/accomplishments/workflow`), Export API (`/api/accomplishments/export`), and PostgreSQL 18 FORCE RLS (`withUboqRlsContext` + `assertProjectGraphOwnership`).

## 1. Role Capability Matrix

| Role | Portfolio / Scope | View Accomplishments & Billings | Record / Edit Draft / Submit | Inspect (Field / Partial) | Endorse | Final Approve Accomplishment (SoD) | Generate Billing | Approve Billing (SoD) | View Cost-Based EVM & Payroll/Equip | Export 16 Reports |
|---|---|---|---|---|---|---|---|---|---|---|
| `SUPER_ADMIN` / `SYSTEM_ADMIN` | All Authorized | Yes | Yes | Yes | Yes | Yes (non-self only) | Yes | Yes (non-self only) | Yes | All 16 (XLSX/PDF) |
| `PROJECT_DIRECTOR` / `PRESIDENT` / `VP_OPERATIONS` | Assigned Portfolio | Yes | Yes | Yes | Yes | Yes (non-self only) | Yes | Yes (non-self only) | Yes | All 16 (XLSX/PDF) |
| `PROJECT_MANAGER` | Assigned Projects | Yes | Yes | Yes | Yes | No (Endorser only) | Yes | Yes (non-self only) | Yes | All 16 (XLSX/PDF) |
| `PROJECT_ENGINEER` / `SITE_ENGINEER` / `QS_ENGINEER` | Assigned Project Only | Yes | Yes | Yes (non-self verification) | No | **BLOCKED (403)** | No (`QS_ENGINEER` billing prep allowed) | **BLOCKED (403)** | **BLOCKED (403)** | 15/16 (`EVM` returns **403**) |
| `FINANCE` / `FINANCE_OFFICER` / `ACCOUNTANT` | Assigned Projects | Yes | No | No | No | **BLOCKED (403)** | Yes | Yes (non-self only) | Yes | All 16 (XLSX/PDF) |
| `GUEST` / `VIEWER` / `OBSERVER` | Assigned Project (Read-Only) | View Only | **BLOCKED (403)** | **BLOCKED (403)** | **BLOCKED (403)** | **BLOCKED (403)** | **BLOCKED (403)** | **BLOCKED (403)** | **BLOCKED (403)** | Read-only non-cost exports |

## 2. Hosted Enforcement Proof

- **Cross-Project UI Denial (`A05`, `DASH-07`, `RO-07`):** `eng.a` requesting Rivergate URL renders `ACCESS RESTRICTED` recovery screen with zero Rivergate data leakage.
- **Cross-Project Export Denial (`A65`, `RO-11`):** `eng.a` calling `GET /api/accomplishments/export?projectId=<TRN-B>&report=SWA&format=xlsx` receives deterministic `HTTP 403`.
- **Cost-Based EVM RBAC Denial (`A65`, `RO-11`):** `eng.a` calling `GET /api/accomplishments/export?projectId=<TRN-A>&report=EVM&format=pdf` receives deterministic `HTTP 403`.
- **Read-Only Guest Write Denial (`A31`):** Guest navigating to `/accomplishments/[id]/new` sees `ACCESS RESTRICTED`; direct `POST /api/accomplishments/workflow` receives `HTTP 403`.
- **Strict Separation of Duties (`A30`, `A49`):** Self-approval of accomplishments and progress billings is rejected with `HTTP 403` even for `PROJECT_DIRECTOR` and `SUPER_ADMIN` when `preparedById === actor.userId`.
