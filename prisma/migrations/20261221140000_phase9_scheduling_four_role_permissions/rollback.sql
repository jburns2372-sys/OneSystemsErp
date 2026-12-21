-- Exact Rollback for Migration #52 (20261221140000_phase9_scheduling_four_role_permissions)
-- Restores the exact pre-migration state where all 22 permission flags on the 8
-- ('PROJECT_ENGINEER', 'PROJECT_MANAGER', 'FINANCE_OFFICER', 'PROJECT_DIRECTOR')
-- x ('Scheduling', 'PROJECT_SCHEDULING') RolePermission rows were false.

UPDATE public."RolePermission" rp
SET
  "canView"                    = false,
  "canCreate"                  = false,
  "canEditDraft"               = false,
  "canSubmit"                  = false,
  "canReview"                  = false,
  "canRecommend"               = false,
  "canApprove"                 = false,
  "canReject"                  = false,
  "canReturnForCorrection"     = false,
  "canCancel"                  = false,
  "canRevise"                  = false,
  "canLock"                    = false,
  "canUnlockWithAuthorization" = false,
  "canReleasePayment"          = false,
  "canMarkAsPaid"              = false,
  "canUploadAttachment"        = false,
  "canDownloadAttachment"      = false,
  "canPrint"                   = false,
  "canExport"                  = false,
  "canDeleteDraft"             = false,
  "canVoidRecord"              = false,
  "canViewAuditLogs"           = false,
  "updatedAt"                  = NOW()
FROM public."Role" r
WHERE rp."roleId" = r.id
  AND r."roleCode" IN ('PROJECT_ENGINEER', 'PROJECT_MANAGER', 'FINANCE_OFFICER', 'PROJECT_DIRECTOR')
  AND rp."moduleName" IN ('Scheduling', 'PROJECT_SCHEDULING');
