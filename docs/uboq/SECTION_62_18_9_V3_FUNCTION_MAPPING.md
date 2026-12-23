# OneSystemsERP — Section 62.18.9 V3.0 Function-to-Route Mapping (Verified)

- **Verified At (Asia/Manila):** 2026-12-23
- **Final Verified Commit SHA:** `05ae627030389b220b86375dd1830acecedc561f` (`training-v11`)
- **Purpose:** Confirm 100% route & authorized-function preservation across all 18 OneSystemsERP module areas.

| # | Sidebar / Module Area | Primary Route(s) | Existing Sub-Routes Preserved | Verified Tabs / Groups (V3.0) | Authorization Key | Status |
|---|---|---|---|---|---|---|
| 1 | Dashboard | `/` | — | Role-appropriate KPIs, Action Center, collapsible `<ErpPermissionSummary>` | `DASHBOARD` | `VERIFIED (UAT-01)` |
| 2 | Executive Center | `/executive/home` | `/executive/portfolio`, `/executive/company`, `/executive/ai-center`, `/executive/reports`, `/executive/validation/**` | Portfolio, Company Overview, AI Validation, Reports | `PROJECT_MANAGEMENT` | `VERIFIED (UAT-06B)` |
| 3 | Projects Command Center | `/projects`, `/projects/[id]` | `/projects/[id]/documents`, `/pow-boq-upload`, `/scheduling`, `/uboq/**`, `/awarded-boq`, `/boq-consolidation` | 7 permanent groups + all 19 legacy `?tab=` IDs preserved + POW note | `PROJECT_MANAGEMENT` | `VERIFIED (UAT-03/04)` |
| 4 | Procurement | `/procurement` | `/procurement/[id]`, `/canvassing/**`, `/purchase-orders/**`, `/suppliers/**`, `/material-requests/**`, `/deliveries/**` | Workflow Overview, MRs, Canvassing, POs, Deliveries, Suppliers | `PROCUREMENT` | `VERIFIED (UAT-06B)` |
| 5 | Inventory | `/inventory` | `/inventory/stocks` | Stock Overview, Canonical Balances (`CEM-001` `₱116k`), Valuation, Ledger | `INVENTORY` | `VERIFIED (UAT-06B + .xlsx)` |
| 6 | Material Issuance | `/material-issuance` | — | 5 tabs: Overview, Issuances, Returns, BOQ Consumption, Reports | `MATERIAL_ISSUANCE` | `VERIFIED (UAT-07)` |
| 7 | Finance | `/finance` | `/collections/**`, `/expenses/**`, `/petty-cash/**`, `/supplier-payables/**`, `/finance/payment-batches/**`, `/payroll-accounts/**`, `/approved-payslips` | Compact Command Center (`₱28.84M` revised, `₱646.9k` accrual, `₱61k` AP) | `FINANCE` | `VERIFIED (UAT-11)` |
| 8 | Subcontracting & Job Orders | `/subcontracting/dashboard` | `/create`, `/packages/**`, `/subcontractors/**`, `/progress-hub/**`, `/invoice/[id]`, `/retention`, `/variations`, `/job-orders/**` | 6 tabs + Consolidated Account Statement drawer (`₱61,000.00` payable) | `SUBCONTRACTING` | `VERIFIED (UAT-08)` |
| 9 | Accomplishments | `/accomplishments` | `/[projectId]/new`, `/view/[id]`, `/progress-billings/**` | Unified 5-tab workspace + 16 Report Exports (`32/32` Excel/PDF) | `ACCOMPLISHMENTS` | `VERIFIED (RO-01..12)` |
| 10 | Project Scheduling | `/scheduling`, `/projects/[id]/scheduling` | — | Sticky WBS / Gantt / PERT-CPM switcher + WBS weighted footer | `PROJECT_MANAGEMENT` / `Scheduling` | `VERIFIED (UAT-05)` |
| 11 | Workforce & Payroll | `/payroll` | `/[id]`, `/[id]/print`, `/company`, `/settings`, `/payroll-payments/**`, `/workers/**`, `/hr` | 6 tabs (`Project Cutoff`, `₱19,200.00` gross, `4` payrolls / `18` DTRs) | `PAYROLL` | `VERIFIED (UAT-06)` |
| 12 | Equipment & Fleet | `/equipment/dashboard` | `/registry`, `/deployments`, `/utilization`, `/maintenance`, `/fms-dashboard`, `/hikvision`, `/fleet-map`, `/ai-center`, `/reports` | 6 tabs + explicit offline telemetry disclosure | `EQUIPMENT` | `VERIFIED (UAT-09)` |
| 13 | Variation Orders | `/variation-orders` | `/create`, `/[id]` | 6 tabs + 4-stage wizard (`A01..A08` / `B01..B06`) + `ALL_COMPANY` RLS | `VARIATION_ORDERS` | `VERIFIED (UAT-10 + VO)` |
| 14 | Analytics & Reports | `/reports` | `/api/reports/export` | 6 report groups, CSV + `.xlsx` (`7,189B` Financial / `₱116k` Operational) + Print PDF | `REPORTS` | `VERIFIED (UAT-12)` |
| 15 | Document Management | `/documents` | `/projects/[id]/documents` | 6 tabs + detail drawer + secure in-app preview, zero secrets | `DOCUMENTS` | `VERIFIED (UAT-13)` |
| 16 | Knowledge Center | `/knowledge-center` | `/admin-center/**`, `/ai-validation-rules`, `/business-rules`, `/chat`, `/manual`, `/notebooks`, `/rbac`, `/sops/**`, `/training`, `/ai-notebook` | Shared full-width dark layout | `KNOWLEDGE_CENTER` | `VERIFIED (UAT-06B)` |
| 17 | User & Access Management | `/users` | `/users/[id]`, `/admin/user-roles`, `/admin/permissions`, `/profile` | 5 tabs + 4-stage Add User wizard (`20` users, `22` assignments) | `SYSTEM_ROLES` (Admin-only) | `VERIFIED (UAT-14/15)` |
| 18 | Security (SOC) & Settings | `/admin/security`, `/settings` | `/admin/database-tools`, `/ai-keyword-registry`, `/ai-rag-test-center`, `/notebook`, `/ai-audit`, `/director-audit`, `/system-audit`, `/boq-template` | Shared shell compatibility + cross-links (SOC internals frozen) | `SYSTEM_SETTINGS` | `VERIFIED (UAT-06B)` |

## Legacy Project Command Center `?tab=` Preservation Map

Every existing deep-link `?tab=<id>` resolves cleanly to its parent group in the 7-group Project Command Center:
- **Overview:** `summary`
- **Contract & BOQ:** `awarded-boq`, `benchmark`, `consolidation`, `variation-orders`
- **Operations:** `materials-control`, `subcontracting`, `job-orders`
- **Schedule & Progress:** `accomplishment`, `scheduling` (links to `/projects/[id]/scheduling`)
- **Finance:** `profitability`, `actual-cost`, `expense-ledger`, `payroll-cost`, `billing`
- **Documents:** `documents` (inline project-scoped vault register + link to `/projects/[id]/documents`)
- **Administration:** `team-access`, `reports`, `audit-trail`, `ai-assistant`, `knowledge`
