-- Controlled Additive & Reversible Migration #56:
-- Owner-Authorized Section 62 Permission Policies (OBS-PERM-01..04) & Governed Payment Issuance Requests
-- Reference: Master Ledger Section 62.4 (Owner Express Authorization, 2026-12-22)
-- Preserves all 55 prior migrations untouched; full rollback provided in rollbacks/.

-- 1. Create PaymentIssuanceRequest (OBS-PERM-01: Prepare -> Edit Draft -> Submit -> Independent Approve -> Simulated Release)
CREATE TABLE IF NOT EXISTS public."PaymentIssuanceRequest" (
  id                 TEXT PRIMARY KEY,
  "payableId"        TEXT NOT NULL REFERENCES public."AccountsPayable"(id) ON DELETE CASCADE,
  "projectId"        TEXT NOT NULL REFERENCES public."Project"(id) ON DELETE CASCADE,
  amount             DOUBLE PRECISION NOT NULL CHECK (amount > 0),
  "paymentMethod"    TEXT NOT NULL,
  "paymentRef"       TEXT NOT NULL,
  "scheduledPayDate" TIMESTAMP(3) NOT NULL,
  remarks            TEXT,
  status             TEXT NOT NULL DEFAULT 'DRAFT'
                     CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'RELEASED', 'REJECTED')),
  "preparedById"     TEXT NOT NULL,
  "submittedById"    TEXT,
  "submittedAt"      TIMESTAMP(3),
  "approvedById"     TEXT,
  "approvedAt"       TIMESTAMP(3),
  "releasedById"     TEXT,
  "releasedAt"       TIMESTAMP(3),
  "rejectedById"     TEXT,
  "rejectedAt"       TIMESTAMP(3),
  "rejectionReason"  TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentIssuanceRequest_no_self_approve_chk"
    CHECK ("approvedById" IS NULL OR ("approvedById" <> "preparedById" AND ("submittedById" IS NULL OR "approvedById" <> "submittedById"))),
  CONSTRAINT "PaymentIssuanceRequest_no_self_release_chk"
    CHECK ("releasedById" IS NULL OR ("releasedById" <> "preparedById" AND ("submittedById" IS NULL OR "releasedById" <> "submittedById")))
);

CREATE INDEX IF NOT EXISTS "PaymentIssuanceRequest_projectId_status_idx"
  ON public."PaymentIssuanceRequest" ("projectId", status);

CREATE INDEX IF NOT EXISTS "PaymentIssuanceRequest_payableId_status_idx"
  ON public."PaymentIssuanceRequest" ("payableId", status);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIssuanceRequest_active_ref_uq"
  ON public."PaymentIssuanceRequest" ("projectId", "paymentRef")
  WHERE status IN ('SUBMITTED', 'APPROVED', 'RELEASED');

ALTER TABLE public."PaymentIssuanceRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentIssuanceRequest" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."PaymentIssuanceRequest" FROM PUBLIC;

DROP POLICY IF EXISTS rls_permissive_app_access ON public."PaymentIssuanceRequest";
DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."PaymentIssuanceRequest";

CREATE POLICY rls_restrictive_tenant_scope ON public."PaymentIssuanceRequest"
  AS RESTRICTIVE FOR ALL TO public
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

DO $$
DECLARE
  r text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_migrations_owner') THEN
    ALTER TABLE public."PaymentIssuanceRequest" OWNER TO oserp_migrations_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    CREATE POLICY rls_permissive_app_access ON public."PaymentIssuanceRequest"
      AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
  END IF;
  FOREACH r IN ARRAY ARRAY['oserp_compat_app', 'oserp_preview_runtime_app', 'oserp_preview_direct_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."PaymentIssuanceRequest" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public."PaymentIssuanceRequest" TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app')
     AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    CREATE POLICY rls_permissive_app_access ON public."PaymentIssuanceRequest"
      AS PERMISSIVE FOR ALL TO oserp_preview_runtime_app USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 2. Register granular MATERIAL_REQUEST module (OBS-PERM-03) without granting unrestricted PROCUREMENT.canCreate
INSERT INTO public."Module" (id, "moduleName", description, "isActive", "createdAt", "updatedAt")
SELECT 'mod-material-request', 'MATERIAL_REQUEST', 'Granular project-scoped Material Request preparation and submission', true, NOW(), NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM public."Module" WHERE "moduleName" = 'MATERIAL_REQUEST'
);

-- 3. OBS-PERM-01: PAYMENT_ISSUANCE (FINANCE_OFFICER prepares/edits/submits; PROJECT_DIRECTOR approves/releases)
WITH pay_matrix(role_code, can_view, can_create, can_edit_draft, can_submit, can_review, can_approve, can_reject, can_return, can_release, can_mark_paid, can_audit) AS (
  VALUES
    ('FINANCE_OFFICER',  true, true,  true,  true,  false, false, false, false, false, false, false),
    ('PROJECT_DIRECTOR', true, false, false, false, true,  true,  true,  true,  true,  true,  true)
),
pay_pairs AS (
  SELECT r.id AS role_id, m.id AS module_id, m."moduleName" AS module_name, mx.*
  FROM pay_matrix mx
  JOIN public."Role" r ON r."roleCode" = mx.role_code AND r."isActive" = true
  JOIN public."Module" m ON m."moduleName" = 'PAYMENT_ISSUANCE' AND m."isActive" = true
)
INSERT INTO public."RolePermission" (
  id, "roleId", "moduleId", "moduleName",
  "canView", "canCreate", "canEditDraft", "canSubmit",
  "canReview", "canApprove", "canReject", "canReturnForCorrection",
  "canReleasePayment", "canMarkAsPaid", "canViewAuditLogs",
  "createdAt", "updatedAt"
)
SELECT
  'rbac-' || md5(pp.role_id || ':' || pp.module_id),
  pp.role_id, pp.module_id, pp.module_name,
  pp.can_view, pp.can_create, pp.can_edit_draft, pp.can_submit,
  pp.can_review, pp.can_approve, pp.can_reject, pp.can_return,
  pp.can_release, pp.can_mark_paid, pp.can_audit,
  NOW(), NOW()
FROM pay_pairs pp
ON CONFLICT ("roleId", "moduleId") DO UPDATE SET
  "canView"                = EXCLUDED."canView",
  "canCreate"              = EXCLUDED."canCreate",
  "canEditDraft"           = EXCLUDED."canEditDraft",
  "canSubmit"              = EXCLUDED."canSubmit",
  "canReview"              = EXCLUDED."canReview",
  "canApprove"             = EXCLUDED."canApprove",
  "canReject"              = EXCLUDED."canReject",
  "canReturnForCorrection" = EXCLUDED."canReturnForCorrection",
  "canReleasePayment"      = EXCLUDED."canReleasePayment",
  "canMarkAsPaid"          = EXCLUDED."canMarkAsPaid",
  "canViewAuditLogs"       = EXCLUDED."canViewAuditLogs",
  "updatedAt"              = NOW();

-- 4. OBS-PERM-02: Explicitly retain WORKER_DATABASE.canReleasePayment = false for all non-SUPER_ADMIN roles
UPDATE public."RolePermission" rp
SET "canReleasePayment" = false, "updatedAt" = NOW()
FROM public."Role" r
WHERE rp."roleId" = r.id
  AND rp."moduleName" = 'WORKER_DATABASE'
  AND r."roleCode" NOT IN ('SUPER_ADMIN', 'SYSTEM_ADMIN');

-- 5. OBS-PERM-03: Granular MATERIAL_REQUEST permissions (PROJECT_ENGINEER gets MRF only; PROCUREMENT/PURCHASE_ORDER untouched)
WITH mrf_matrix(role_code, can_view, can_create, can_edit_draft, can_submit, can_review, can_approve, can_reject, can_return) AS (
  VALUES
    ('PROJECT_ENGINEER',   true, true,  true,  true,  false, false, false, false),
    ('PURCHASING_OFFICER', true, true,  true,  true,  false, false, false, false),
    ('PROJECT_MANAGER',    true, true,  true,  true,  true,  true,  true,  true),
    ('PROJECT_DIRECTOR',   true, true,  true,  true,  true,  true,  true,  true),
    ('SUPER_ADMIN',        true, true,  true,  true,  true,  true,  true,  true)
),
mrf_pairs AS (
  SELECT r.id AS role_id, m.id AS module_id, m."moduleName" AS module_name, mx.*
  FROM mrf_matrix mx
  JOIN public."Role" r ON r."roleCode" = mx.role_code AND r."isActive" = true
  JOIN public."Module" m ON m."moduleName" = 'MATERIAL_REQUEST' AND m."isActive" = true
)
INSERT INTO public."RolePermission" (
  id, "roleId", "moduleId", "moduleName",
  "canView", "canCreate", "canEditDraft", "canSubmit",
  "canReview", "canApprove", "canReject", "canReturnForCorrection",
  "createdAt", "updatedAt"
)
SELECT
  'rbac-' || md5(mp.role_id || ':' || mp.module_id),
  mp.role_id, mp.module_id, mp.module_name,
  mp.can_view, mp.can_create, mp.can_edit_draft, mp.can_submit,
  mp.can_review, mp.can_approve, mp.can_reject, mp.can_return,
  NOW(), NOW()
FROM mrf_pairs mp
ON CONFLICT ("roleId", "moduleId") DO UPDATE SET
  "canView"                = EXCLUDED."canView",
  "canCreate"              = EXCLUDED."canCreate",
  "canEditDraft"           = EXCLUDED."canEditDraft",
  "canSubmit"              = EXCLUDED."canSubmit",
  "canReview"              = EXCLUDED."canReview",
  "canApprove"             = EXCLUDED."canApprove",
  "canReject"              = EXCLUDED."canReject",
  "canReturnForCorrection" = EXCLUDED."canReturnForCorrection",
  "updatedAt"              = NOW();

-- 6. OBS-PERM-04: Enable DOCUMENTS.canDownloadAttachment strictly for authorized operational roles
-- (Server-side document-access-policy.ts enforces strict per-role category & confidentiality walls; GUEST_USER remains denied)
UPDATE public."RolePermission" rp
SET "canView" = true,
    "canDownloadAttachment" = true,
    "updatedAt" = NOW()
FROM public."Role" r
WHERE rp."roleId" = r.id
  AND rp."moduleName" = 'DOCUMENTS'
  AND r."roleCode" IN ('PROJECT_DIRECTOR', 'FINANCE_OFFICER', 'PURCHASING_OFFICER', 'WAREHOUSEMAN');
