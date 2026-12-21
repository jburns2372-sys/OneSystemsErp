-- Controlled Additive Migration #52: Owner-Authorized Four-Role Scheduling Permission Matrix
-- Reference: Master Ledger Section 56.4 (Owner Express Authorization, 2026-12-21)
-- Scope: Strictly updates ONLY the 8 RolePermission rows for
--   ('PROJECT_ENGINEER', 'PROJECT_MANAGER', 'FINANCE_OFFICER', 'PROJECT_DIRECTOR')
--   x ('Scheduling', 'PROJECT_SCHEDULING').
-- Preserves PROJECT_MANAGEMENT, SUPER_ADMIN, SCHEDULE_SYNC_SERVICE, and all other
-- roles/modules untouched (zero spillover into unrelated PROJECT_MANAGEMENT endpoints).

WITH matrix(role_code, can_view, can_create, can_edit_draft, can_submit, can_review, can_recommend, can_approve, can_reject, can_return, can_revise, can_lock, can_export, can_view_audit) AS (
  VALUES
    ('PROJECT_ENGINEER', true,  true,  true,  true,  false, false, false, false, false, true,  false, true,  false),
    ('PROJECT_MANAGER',  true,  false, false, false, true,  true,  false, false, true,  false, false, true,  false),
    ('FINANCE_OFFICER',  true,  false, false, false, true,  true,  false, false, true,  false, false, true,  false),
    ('PROJECT_DIRECTOR', true,  false, false, false, true,  false, true,  false, true,  false, true,  true,  true)
),
target_pairs AS (
  SELECT
    r.id AS role_id,
    m.id AS module_id,
    m."moduleName" AS module_name,
    mx.*
  FROM matrix mx
  JOIN public."Role" r ON r."roleCode" = mx.role_code AND r."isActive" = true
  JOIN public."Module" m ON m."moduleName" IN ('Scheduling', 'PROJECT_SCHEDULING') AND m."isActive" = true
)
INSERT INTO public."RolePermission" (
  id, "roleId", "moduleId", "moduleName",
  "canView", "canCreate", "canEditDraft", "canSubmit",
  "canReview", "canRecommend", "canApprove", "canReject",
  "canReturnForCorrection", "canCancel", "canRevise",
  "canLock", "canUnlockWithAuthorization", "canReleasePayment",
  "canMarkAsPaid", "canUploadAttachment", "canDownloadAttachment",
  "canPrint", "canExport", "canDeleteDraft", "canVoidRecord",
  "canViewAuditLogs", "createdAt", "updatedAt"
)
SELECT
  'rbac-' || md5(tp.role_id || ':' || tp.module_id),
  tp.role_id,
  tp.module_id,
  tp.module_name,
  tp.can_view,
  tp.can_create,
  tp.can_edit_draft,
  tp.can_submit,
  tp.can_review,
  tp.can_recommend,
  tp.can_approve,
  tp.can_reject,
  tp.can_return,
  false,
  tp.can_revise,
  tp.can_lock,
  false,
  false,
  false,
  false,
  false,
  false,
  tp.can_export,
  false,
  false,
  tp.can_view_audit,
  NOW(),
  NOW()
FROM target_pairs tp
ON CONFLICT ("roleId", "moduleId") DO UPDATE SET
  "canView"                    = EXCLUDED."canView",
  "canCreate"                  = EXCLUDED."canCreate",
  "canEditDraft"               = EXCLUDED."canEditDraft",
  "canSubmit"                  = EXCLUDED."canSubmit",
  "canReview"                  = EXCLUDED."canReview",
  "canRecommend"               = EXCLUDED."canRecommend",
  "canApprove"                 = EXCLUDED."canApprove",
  "canReject"                  = EXCLUDED."canReject",
  "canReturnForCorrection"     = EXCLUDED."canReturnForCorrection",
  "canCancel"                  = false,
  "canRevise"                  = EXCLUDED."canRevise",
  "canLock"                    = EXCLUDED."canLock",
  "canUnlockWithAuthorization" = false,
  "canReleasePayment"          = false,
  "canMarkAsPaid"              = false,
  "canUploadAttachment"        = false,
  "canDownloadAttachment"      = false,
  "canPrint"                   = false,
  "canExport"                  = EXCLUDED."canExport",
  "canDeleteDraft"             = false,
  "canVoidRecord"              = false,
  "canViewAuditLogs"           = EXCLUDED."canViewAuditLogs",
  "updatedAt"                  = NOW();
