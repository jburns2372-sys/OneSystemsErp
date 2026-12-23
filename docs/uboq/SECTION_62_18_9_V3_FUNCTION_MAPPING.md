# OneSystemsERP — Section 62.18.9 V3.0 Function-to-Route Mapping

- **Captured At (Asia/Manila):** 2026-12-23
- **Baseline Commit SHA:** `648ccb20aa6f545d390523e8c319c90d277c14b7` (Live `training-v11`: `42c1b891e9bc3fc225387134add78386353b10a2`)
- **Purpose:** Guarantee 100% route & authorized-function preservation across all 18 module areas during the Section 62.18.9 V3.0 UX consolidation.

| # | Sidebar / Module Area | Primary Route(s) | Existing Sub-Routes Preserved | Target Tabs / Groups (V3.0) | Authorization Key |
|---|---|---|---|---|---|
| 1 | Dashboard | `/` | — | Role-appropriate KPIs, Action Center, collapsible RBAC summary | `DASHBOARD` |
| 2 | Executive Center | `/executive/home` | `/executive/portfolio`, `/executive/company`, `/executive/ai-center`, `/executive/reports`, `/executive/validation`, `/executive/validation/[projectId]` | Portfolio, Company Overview, AI Validation, Reports | `PROJECT_MANAGEMENT` (Executive roles) |
| 3 | Projects Command Center | `/projects`, `/projects/[id]` | `/projects/[id]/documents`, `/projects/[id]/pow-boq-upload`, `/projects/[id]/scheduling`, `/projects/[id]/uboq`, `/projects/[id]/uboq/templates`, `/projects/awarded-boq`, `/projects/boq-consolidation` | 7 permanent groups: Overview, Contract & BOQ, Operations, Schedule & Progress, Finance, Documents, Administration (all 19 legacy `?tab=` IDs preserved!) | `PROJECT_MANAGEMENT` |
| 4 | Procurement | `/procurement` | `/procurement/[id]`, `/procurement/canvassing/**`, `/procurement/purchase-orders/**`, `/procurement/suppliers/**`, `/material-requests/**`, `/deliveries/**` | Workflow Overview, Material Requests, Canvassing, Purchase Orders, Deliveries, Suppliers | `PROCUREMENT` |
| 5 | Inventory | `/inventory` | `/inventory/stocks` | Stock Overview, Canonical Balances, Valuation, Ledger | `INVENTORY` |
| 6 | Material Issuance | `/material-issuance` | — | 5 tabs: Overview, Issuances, Returns, BOQ Consumption, Reports | `MATERIAL_ISSUANCE` |
| 7 | Finance | `/finance` | `/collections`, `/collections/[billingId]/receive`, `/expenses`, `/expenses/[id]`, `/petty-cash`, `/petty-cash/[id]`, `/supplier-payables`, `/supplier-payables/[id]`, `/supplier-payables/subcontract/[id]`, `/finance/payment-batches/**`, `/finance/payroll-accounts/**`, `/finance/approved-payslips` | Compact Command Center keeping Collections inside Finance alongside Supplier Payables, Expenses, Petty Cash & Payment Batches | `FINANCE` |
| 8 | Subcontracting & Job Orders | `/subcontracting` → `/subcontracting/dashboard` | `/subcontracting/create`, `/subcontracting/packages/**`, `/subcontracting/subcontractors/**`, `/subcontracting/progress-hub/**`, `/subcontracting/invoice/[id]`, `/subcontracting/retention`, `/subcontracting/variations`, `/job-orders/**` | 6 tabs: Overview, Subcontracts, Job Orders, Progress & Billing, Financial Control, Closeout | `SUBCONTRACTING` |
| 9 | Accomplishments | `/accomplishments` | `/accomplishments/[projectId]/new`, `/accomplishments/view/[id]`, `/progress-billings/**` | Unified portfolio & project Accomplishments + Progress Billings + 16 Report Exports (preserved from §62.18.7/8) | `ACCOMPLISHMENTS` |
| 10 | Project Scheduling | `/scheduling` | `/projects/[id]/scheduling` | Overview, Schedule (sticky WBS / Gantt / PERT-CPM), Progress & Forecast, Delays & Revisions, Reports & Approval | `PROJECT_MANAGEMENT` / `Scheduling` |
| 11 | Workforce & Payroll | `/payroll` | `/payroll/[id]`, `/payroll/[id]/print`, `/payroll/company`, `/payroll/settings`, `/payroll-payments/**`, `/workers/**`, `/hr` | 6 tabs: Overview, Workers, Attendance & Timekeeping, Payroll Processing, Payroll Payments, Reports (+ distinct Company Payroll link) | `PAYROLL` |
| 12 | Equipment & Fleet | `/equipment` → `/equipment/dashboard` | `/equipment/registry`, `/equipment/deployments`, `/equipment/utilization`, `/equipment/maintenance`, `/equipment/fms-dashboard`, `/equipment/hikvision`, `/equipment/fleet-map`, `/equipment/ai-center`, `/equipment/reports` | 6 tabs: Overview, Equipment Registry, Deployments & Transfers, Utilization & Costs, Maintenance & Repairs, Fleet Tracking & Diagnostics | `EQUIPMENT` |
| 13 | Variation Orders | `/variation-orders` | `/variation-orders/create`, `/variation-orders/[id]` | 6 tabs: Overview, Variation Register, Create Variation (4-stage wizard), Approvals, Contract Impact, Reports | `VARIATION_ORDERS` |
| 14 | Analytics & Reports | `/reports` | — | 6 report groups: Executive, Financial, Operational, Progress & Scheduling, Resource, Compliance & Administrative (`.xlsx` & `.pdf` exports + Print) | `REPORTS` |
| 15 | Document Management | `/documents` | `/projects/[id]/documents` | 6 tabs: Overview, All Documents, By Project, By Module, Verification, Archive (private encrypted vault + preview) | `DOCUMENTS` |
| 16 | Knowledge Center | `/knowledge-center` | `/knowledge-center/admin-center/**`, `/ai-validation-rules`, `/business-rules`, `/chat`, `/manual`, `/notebooks`, `/rbac`, `/sops/**`, `/training`, `/ai-notebook` | Shared full-width layout preserving all guides, SOPs, AI rules & chat | `KNOWLEDGE_CENTER` |
| 17 | User & Access Management | `/users` | `/users/[id]`, `/admin/user-roles`, `/admin/permissions`, `/profile` | 5 tabs: Overview, Users, Roles & Permissions, Project Assignments, Activity & Security (+ 4-stage Add User wizard) | `SYSTEM_ROLES` (Admin-only) |
| 18 | Security (SOC) & Settings | `/admin/security`, `/settings` | `/admin/database-tools`, `/admin/ai-keyword-registry`, `/admin/ai-rag-test-center`, `/admin/notebook`, `/ai-audit`, `/director-audit`, `/system-audit`, `/boq-template` | Shared shell compatibility + consistent cross-links between Users, Settings, SOC & Compliance Reports (SOC internals frozen) | `SYSTEM_SETTINGS` |

## Legacy Project Command Center `?tab=` Preservation Map

Every existing deep-link `?tab=<id>` resolves cleanly to its parent group in the 7-group Project Command Center:
- **Overview:** `summary`
- **Contract & BOQ:** `awarded-boq`, `benchmark`, `consolidation`, `variation-orders`
- **Operations:** `materials-control`, `subcontracting`, `job-orders`
- **Schedule & Progress:** `accomplishment`, `scheduling` (links to `/projects/[id]/scheduling`)
- **Finance:** `profitability`, `actual-cost`, `expense-ledger`, `payroll-cost`, `billing`
- **Documents:** `documents` (inline project-scoped vault register + link to `/projects/[id]/documents`)
- **Administration:** `team-access`, `reports`, `audit-trail`, `ai-assistant`, `knowledge`
