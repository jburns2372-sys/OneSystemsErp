# OneSystemsERP — Hosted Test Isolation & Scoped Cleanup Report (Section 62.18.3 V1.0)

- **Executed At (Manila)**: `2026-12-22T17:05:23+08:00`
- **Test Run ID**: `RYGMD63`
- **Isolation Architecture**: Ephemeral Neon CoW Child Branch (`br-silent-scene-bm0k2xak` / `qa-e2e-sec62-18-3`) + Identical-Build Ephemeral Vercel Preview Branch (`qa-e2e-v11-verify`) inside existing authorized Training infrastructure (`bitter-wave-87411914`).

## 1. Structural Isolation Rationale & Pre-Transaction Proof
- `public.phase9_list_authorized_project_ids` structurally grants `SUPER_ADMIN` (actively used by Owner `admin@training.onesystemserp.local`) visibility across every row in `public."Project"`.
- Placing synthetic `QA-E2E-*` records directly in `br-hidden-snow-bmzwam9u` would leak into the Owner's Project Scope Selector, Executive consolidated totals, approval queues, and shared sequences.
- Therefore, isolating all mutating hosted transactions onto an ephemeral Neon CoW child branch + identical-build Vercel Preview deployment enforced **100% structural zero-leakage** while exercising the exact same Vercel Serverless Next.js frontend, Express backend, non-privileged `oserp_preview_runtime_app` DB role, `62/62` migrations, and `184` FORCE RLS tables.
- Inside the ephemeral branch, dedicated synthetic QA accounts (`qa.*@qa-e2e.onesystemserp.local`) and synthetic projects (`QA-E2E-A/B/C`) were additionally isolated by `ProjectUserAssignment`, verified via `ISO-01 (Q121)` before the first business transaction.

## 2. Manifest-Scoped Cleanup Actions Executed
- Deleted ephemeral Neon branch br-silent-scene-bm0k2xak (qa-e2e-sec62-18-3)
- Removed 22 FE and 17 BE Vercel Preview env vars strictly scoped to gitBranch=qa-e2e-v11-verify
- Deleted remote Git branch origin/qa-e2e-v11-verify
- Deleted local ephemeral DPAPI QA password file

## 3. Post-Cleanup Live Owner Environment Verification
- **Remaining Neon Branches on `bitter-wave-87411914`**: `main` (`br-hidden-snow-bmzwam9u`)
- **Stable Owner Training Preview Health**: https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app → **HTTP `200`**
- **Owner Live Projects Count**: `2` (Baseline: `2`) — Zero QA Projects Present: **`true`**
- **Owner Live Pending MRFs**:
  - `MR-2026-0003-05CB41`: **`FOR_REVIEW`** (`approverId = null`)
  - `MR-2026-0004-41CEB7`: **`FOR_REVIEW`** (`approverId = null`)
- **Owner Live Northpoint `A-BLK` Remaining Balance**: `12500 pc` (`0 pc` reserved)
- **Owner Live Source Documents**: `99` · **Migrations**: `62` · **FORCE RLS Tables**: `184`
- **Owner Live Data 100% Preserved**: **`true`**
