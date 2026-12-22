# OneSystemsERP — Section 62.18.7 Architecture Reconciliation

- **Generated (Asia/Manila):** 2026-12-23T03:59:50+08:00
- **Promoted SHA:** `197af9eb2ba45cf7f0212ec04f2d94e2b38c1f59` (Milestone 2 Early Dashboard: `9999e69239e3574f6d1acc2f3d285517690012ee`)

## 1. Root Cause of Fragmentation Resolved

Prior to Section 62.18.7, the sidebar `/accomplishments` route queried only `ProjectAccomplishmentFile` (optional uploaded Excel templates, which contained `0` rows on both Training projects), creating the false appearance of empty accomplishment and billing tables even though live `Accomplishment`, `Billing`, `BillingDeduction`, and `Payment` transactions existed in PostgreSQL under the Projects module.

## 2. Single Authoritative Source Architecture ("Record Once, Verify Once, Approve Once, Reuse Throughout the ERP")

| Layer | File(s) | Responsibility |
|---|---|---|
| Authoritative Read Engine | `src/lib/accomplishments/unified-service.ts`, `src/lib/accomplishments/unified-types.ts` | RLS-enforced (`withUboqRlsContext` + `assertProjectGraphOwnership`) aggregator loading `Project`, `AwardedBOQItem`, `VariationOrder`, `Accomplishment`, `Inspection`, `Billing`, `BillingDeduction`, `Payment`, `ProjectSchedule`, `UboqContractorTargetBudget`, `SubcontractPackage`, `JobOrder`, Procurement, Payroll, Equipment, `UboqSourceDocument`, `ProjectAccomplishmentFile`, and `AuditLog`. |
| Universal Measurement & Deterministic Validation | `src/lib/accomplishments/validation-engine.ts` | Pure measurement helper supporting Unit Rate, Lump Sum incremental `%`, Mixed contracts, Additive/Deductive VO ceilings, Scope-Below-Approved exception detection, pending quantity overlap checks, and deterministic `GREEN` / `AMBER` / `RED` evaluation with graceful AI unavailable fallback (`UNAVAILABLE_DETERMINISTIC_ONLY`). |
| Unified 5-Tab Workspace | `src/app/accomplishments/page.tsx`, `src/app/accomplishments/AccomplishmentDashboardClient.tsx`, `src/app/progress-billings/page.tsx` | Consolidates Portfolio view (for multi-project roles) and single-project 5-tab workspace: `OVERVIEW`, `RECORD ACCOMPLISHMENT`, `INSPECTION & APPROVAL`, `PROGRESS BILLINGS`, and `DOCUMENTS & HISTORY`. Relocates legacy template tools cleanly under `DOCUMENTS & HISTORY -> Templates and Legacy Files` with non-misleading empty messaging. |
| BOQ Encoding Worksheet | `src/app/accomplishments/[projectId]/new/page.tsx`, `src/app/accomplishments/[projectId]/new/AccomplishmentForm.tsx` | 14-column BOQ encoding table with hideable secondary columns, filters, Lump-Sum `%` helper, Excel TSV/CSV paste modal, Enter/Arrow keyboard navigation, `CHECK ACCOMPLISHMENT`, `Save Draft` + reload persistence, `Submit for Inspection`, `useUnsavedChangesGuard`, double-click guard, and `>=44px` mobile inputs. |
| Atomic Workflow Actions & API | `src/app/actions/projectAccomplishmentActions.ts`, `src/app/actions/progressBillingActions.ts`, `src/app/api/accomplishments/workflow/route.ts`, `src/app/projects/[id]/ProjectAccomplishmentRowActions.tsx` | Canonical lifecycle (`DRAFT -> SUBMITTED -> FOR_REVIEW (Inspected/Endorsed) -> APPROVED -> BILLED`, plus `REJECTED` return-and-resubmit), partial inspection, strict SoD blocking self-approval (including privileged roles), atomic `$transaction` with `AuditLog` persistence, and concurrent approval/billing protection. |
| Reviewable Billing Generator | `src/app/progress-billings/[projectId]/generate/page.tsx`, `src/app/progress-billings/[projectId]/generate/ProgressBillingGenerator.tsx` | Live preview of Original/VO/Revised contract, approved accomplishments, Retention, WHT, Advance Recovery (explicit or pro-rata capped), Liquidated Damages, Back Charges, Other Deductions, VAT, Net Due, and prior collections before generation. |
| 16-Report Automatic Export Engine | `src/lib/accomplishments/report-catalog.ts`, `src/app/api/accomplishments/export/route.ts` | Generates all 16 authoritative reports (`SWA`, `PAR`, `DBW`, `QMS`, `IAR`, `PPR`, `PVAR`, `PBS`, `CPBS`, `RET`, `ADV`, `BCS`, `VOAS`, `SPR`, `EVM`, `CSF`) dynamically in both `.xlsx` (`exceljs`) and `.pdf` (`%PDF-1.4`) with `DRAFT` watermarks, blank signatory placeholders, RBAC EVM protection, and cross-project `HTTP 403` enforcement. |

## 3. Zero-Migration Schema Compatibility

Zero DDL migrations were required. All transactional records, partial inspection counts, advance recoupment, deductions, schedules, contractor target budgets, and immutable audit logs map directly onto existing Prisma models (`62/62` migrations, `184` FORCE RLS tables preserved).
