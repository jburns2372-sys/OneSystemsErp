# OneSystemsERP — Section 62.18.9 V3.0 User & Access Management Center

- **Route:** `/users` (`https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app/users`)
- **Detail Route:** `/users/[id]`
- **Date (Asia/Manila):** 2026-12-23
- **Access Guard:** Strictly Administrator-only (`requireVerifiedAdmin()` on server actions; non-admin roles receive `ACCESS RESTRICTED` screen — live verified for `eng.a@training.onesystemserp.local`).

## 1. Implemented Architecture (5 Tabs + 4-Stage Add User Wizard)

| Component / Action | Path | Purpose |
|---|---|---|
| Server Entry | `src/app/users/page.tsx` | Loads users, roles, permissions, project assignments & audit summary (**zero password/hash/secret fields selected**) |
| Unified Client Center | `src/app/users/UserAccessCenterClient.tsx` | 5 tabs: **Overview**, **Users**, **Roles & Permissions**, **Project Assignments** (By User / By Project), **Activity & Security** + User Detail drawer + confirmation modals |
| 4-Stage Add User Wizard | `src/app/users/AddUserWizardModal.tsx` | Identity → System Role & Live `<ErpPermissionMatrix>` Preview → Project Assignments → Review (duplicate-email check, zero default passwords) |
| Server Actions | `src/app/actions/user.ts` | Added `updateUserAccountStatusAction` & `revokeUserSessionsAction` with `requireVerifiedAdmin()`, self-disable guard, last-active-Super-Admin guard, and `AuditLog` entries |
| User Profile Detail | `src/app/users/[id]/page.tsx` | Upgraded to full-width dark ERP layout |

## 2. Preservation Receipt (20 Training Users & 22 Project Assignments)

- **`ProjectUserAssignment` SHA-256 (`22` rows):** **EXACT MATCH** (`5fb563f4b06266a0853369caab30853aeb5cb18f030160e2a08cbf57f80db29a`).
- **`User` Semantic Preservation (`20` rows):** **0 diffs** across `id`, `name`, `email`, `role`, `status`, `department`, `lastLoginAt`, `failedLoginAttempts` (all `0`), `lockedUntil` (all `null`), and `sessionVersion` (all `3`).
- **Transparent Note on `usersRawShaExact`:** The raw SHA-256 over all columns including `updatedAt` differed solely because `trn_super_admin.updatedAt` reflects the initial Playwright login retry timestamp (`2026-12-22T22:48:40.483Z` UTC driver serialization / `failedLoginAttempts` reset to `0`). No user account, role, credential, status, or assignment was created, modified, or deleted during Section 62.18.9 V3.0.

## 3. Active Project Assignments Matrix (`22` Rows across `TRN-A` & `TRN-B`)

| Project | Email | System Role | Project Role | Access Level | Status |
|---|---|---|---|---|---|
| `TRN-A-2027-001` | `admin@training.onesystemserp.local` | `SUPER_ADMIN` | `SUPER_ADMIN` | `FULL` | `active` |
| `TRN-A-2027-001` | `director@training.onesystemserp.local` | `PROJECT_DIRECTOR` | `PROJECT_DIRECTOR` | `full_project_access` | `active` |
| `TRN-A-2027-001` | `pm@training.onesystemserp.local` | `PROJECT_MANAGER` | `PROJECT_MANAGER` | `full_project_access` | `active` |
| `TRN-A-2027-001` | `eng.a@training.onesystemserp.local` | `PROJECT_ENGINEER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-A-2027-001` | `eqp.a@training.onesystemserp.local` | `EQUIPMENT_MANAGER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-A-2027-001` | `fin.a@training.onesystemserp.local` | `FINANCE_OFFICER` | `FINANCE_OFFICER` | `standard_project_access` | `active` |
| `TRN-A-2027-001` | `guest.a@training.onesystemserp.local` | `GUEST_USER` | `PROJECT_ENGINEER` | `view_only` | `active` |
| `TRN-A-2027-001` | `pay.a@training.onesystemserp.local` | `PAYROLL_OFFICER` | `FINANCE_OFFICER` | `standard_project_access` | `active` |
| `TRN-A-2027-001` | `pur.a@training.onesystemserp.local` | `PURCHASING_OFFICER` | `PURCHASING_OFFICER` | `standard_project_access` | `ACTIVE` |
| `TRN-A-2027-001` | `site.a@training.onesystemserp.local` | `WAREHOUSEMAN` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-A-2027-001` | `svc.sync@training.onesystemserp.local` | `PROJECT_ENGINEER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `admin@training.onesystemserp.local` | `SUPER_ADMIN` | `SUPER_ADMIN` | `FULL` | `active` |
| `TRN-B-2027-001` | `director@training.onesystemserp.local` | `PROJECT_DIRECTOR` | `PROJECT_DIRECTOR` | `full_project_access` | `active` |
| `TRN-B-2027-001` | `pm@training.onesystemserp.local` | `PROJECT_MANAGER` | `PROJECT_MANAGER` | `full_project_access` | `active` |
| `TRN-B-2027-001` | `eng.b@training.onesystemserp.local` | `PROJECT_ENGINEER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `eqp.b@training.onesystemserp.local` | `EQUIPMENT_MANAGER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `fin.b@training.onesystemserp.local` | `FINANCE_OFFICER` | `FINANCE_OFFICER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `guest.b@training.onesystemserp.local` | `GUEST_USER` | `PROJECT_ENGINEER` | `view_only` | `active` |
| `TRN-B-2027-001` | `pay.b@training.onesystemserp.local` | `PAYROLL_OFFICER` | `FINANCE_OFFICER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `pur.b@training.onesystemserp.local` | `PURCHASING_OFFICER` | `PURCHASING_OFFICER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `site.b@training.onesystemserp.local` | `WAREHOUSEMAN` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |
| `TRN-B-2027-001` | `svc.sync@training.onesystemserp.local` | `PROJECT_ENGINEER` | `PROJECT_ENGINEER` | `standard_project_access` | `active` |

**Unassigned Negative-Test Accounts (`2`):**
- `inactive@training.onesystemserp.local` (`PROJECT_MANAGER`, `INACTIVE`)
- `noproj@training.onesystemserp.local` (`PROJECT_ENGINEER`, `ACTIVE`, 0 assignments)

## 4. Owner Walkthrough Guide (`/users`)

1. Sign in as `admin@training.onesystemserp.local` using the authorized local DPAPI credential custody utility (never stored in Git or docs).
2. Navigate to **User & Access Management** (`/users`) from the sidebar or Settings cross-link.
3. Review **Overview** KPIs (`20` Total Users, active/inactive/unassigned counts, assignment coverage).
4. Filter **Users**, click any user row to open the **User Detail Drawer** (profile, effective role, assigned projects, quick link to `/users/[id]`).
5. Review **Roles & Permissions** matrix, switch **Project Assignments** between *By User* and *By Project*, inspect **Activity & Security** audit events, and open **+ Add User** to test the 4-stage validation wizard (cancel without submitting to preserve the training roster).
