# OneSystemsERP — Section 62.18.4 Future Project & Environment Provisioning Standard

**Generated (Manila):** 2026-12-22T21:46:35+08:00

## 1. Versioned Role-Template Verification Gate

Every new environment (Local, Preview, Training, or Production upon separate G11–G15 authorization) MUST run the non-destructive baseline check:

```bash
DATABASE_URL="<target-read-only-or-runtime-url>" node scripts/assurance/verify-section62-18-4-role-templates.mjs
```

This verifies all **9 mandatory operational baselines** without overwriting service accounts, inactive accounts, or policy-pending permissions:
1. `PURCHASING_OFFICER / PROCUREMENT`: `canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canRecommend=true, canReview=false, canApprove=false`
2. `PURCHASING_OFFICER / PURCHASE_ORDER`: `canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false`
3. `PROJECT_MANAGER / PROCUREMENT`: `canView=true, canReview=true, canCreate=false, canRecommend=false, canApprove=false`
4. `PROJECT_DIRECTOR / PROCUREMENT`: `canView=true, canReview=true, canApprove=true, canCreate=false`
5. `PROJECT_DIRECTOR / PURCHASE_ORDER`: `canView=true, canApprove=true, canCreate=false`
6. `PROJECT_ENGINEER / MATERIAL_REQUEST`: `canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false`
7. `FINANCE_OFFICER / PAYMENT_ISSUANCE`: `canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false, canReleasePayment=false, canMarkAsPaid=false`
8. `WAREHOUSEMAN / DELIVERY_RECEIVING`: `canView=true, canCreate=true, canEditDraft=true, canSubmit=true, canApprove=false`
9. `GUEST_USER / PAYMENT_ISSUANCE`: all `false`

## 2. Project Assignment Provisioning Checklist (New Projects)

1. Assign one authenticated account per operational person (never share logins across roles).
2. Set `ProjectUserAssignment.assignmentStatus = 'active'` (lowercase standard; backend/frontend guards also normalize uppercase `'ACTIVE'`).
3. Match `ProjectUserAssignment.projectRole` to the user's primary operational `User.role` (avoid mapping `EQUIPMENT_MANAGER`, `WAREHOUSEMAN`, `PAYROLL_OFFICER`, or `GUEST_USER` to generic `PROJECT_ENGINEER`/`FINANCE_OFFICER` project roles on future projects).
4. Set `accessLevel = 'view_only'` for `GUEST_USER` and share only explicitly approved non-confidential documents (`sharedWithGuest: true, guestDownloadAllowed: false`).
5. Never assign operational human permissions to `svc_*` automation identities; bind automation identities strictly to required read/sync scopes.
6. Approve the project's Universal BOQ Snapshot, Contractor Target Budget, and Procurement Resource Requirements (PRRs) before opening Material Requests.
