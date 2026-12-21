-- Exact Rollback for Migration #56 (20261222010000_section62_approved_permission_policy)
-- Restores exact Section 61 pre-change RolePermission state and removes PaymentIssuanceRequest & MATERIAL_REQUEST module.

BEGIN;

-- 1. Revert OBS-PERM-04 DOCUMENTS.canDownloadAttachment back to Section 61 pre-change state
UPDATE public."RolePermission" rp
SET "canDownloadAttachment" = false, "updatedAt" = NOW()
FROM public."Role" r
WHERE rp."roleId" = r.id
  AND rp."moduleName" = 'DOCUMENTS'
  AND r."roleCode" IN ('PROJECT_DIRECTOR', 'FINANCE_OFFICER', 'PURCHASING_OFFICER', 'WAREHOUSEMAN');

-- 2. Revert OBS-PERM-03 MATERIAL_REQUEST granular module & permissions
DELETE FROM public."RolePermission" WHERE "moduleName" = 'MATERIAL_REQUEST';
DELETE FROM public."Module" WHERE "moduleName" = 'MATERIAL_REQUEST';

-- 3. Revert OBS-PERM-01 PAYMENT_ISSUANCE back to Section 61 pre-change state (all false for FINANCE_OFFICER & PROJECT_DIRECTOR)
UPDATE public."RolePermission" rp
SET "canView"                = false,
    "canCreate"              = false,
    "canEditDraft"           = false,
    "canSubmit"              = false,
    "canReview"              = false,
    "canApprove"             = false,
    "canReject"              = false,
    "canReturnForCorrection" = false,
    "canReleasePayment"      = false,
    "canMarkAsPaid"          = false,
    "canViewAuditLogs"       = false,
    "updatedAt"              = NOW()
FROM public."Role" r
WHERE rp."roleId" = r.id
  AND rp."moduleName" = 'PAYMENT_ISSUANCE'
  AND r."roleCode" IN ('FINANCE_OFFICER', 'PROJECT_DIRECTOR');

-- 4. Drop PaymentIssuanceRequest table
DROP TABLE IF EXISTS public."PaymentIssuanceRequest";

-- Note: public._prisma_migrations is append-only under frozen R2 trigger trg_uboq_guard_prisma_migration_ledger
-- (Migrations #37/#38); do NOT DELETE from _prisma_migrations in-place.
COMMIT;
