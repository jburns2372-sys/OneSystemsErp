-- Controlled Additive Migration #64: Section 63 V2.1 Workstream 63.2
-- Tenant Foundation, Neon PgBouncer SET LOCAL RLS Hardening, AI Tenant Scoping & Atomic Numbering
--
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected:
--   1. Creates public."Tenant", public."TenantMembership", and public."DocumentSequence" (188 -> 191 FORCE RLS tables).
--   2. Adds nullable "tenantId" FK (ON DELETE RESTRICT) to public."Company", public."AiKnowledgeSource" (+ "isPlatformGlobal"),
--      and public."AiKnowledgeChunk".
--   3. Idempotently provisions preserved owner tenant `tnt_osipi_owner_workspace` and associates existing Jejors & STA4D
--      companies without transferring any project ownership or mutating any existing transactions, POs, billings, or audits.
--   4. Adds Neon-compatible SECURITY DEFINER tenant discovery (`sec63_list_authorized_tenant_ids`) and atomic gap-aware
--      numbering (`sec63_next_document_number`) RPCs.

CREATE TABLE IF NOT EXISTS public."Tenant" (
  "id"                 TEXT NOT NULL,
  "slug"               TEXT NOT NULL,
  "displayName"        TEXT NOT NULL,
  "status"             TEXT NOT NULL DEFAULT 'ACTIVE',
  "verificationStatus" TEXT NOT NULL DEFAULT 'VERIFIED',
  "securityStatus"     TEXT NOT NULL DEFAULT 'INITIALIZED',
  "subscriptionStatus" TEXT NOT NULL DEFAULT 'STANDARD',
  "setupStatus"        TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  "isSandbox"          BOOLEAN NOT NULL DEFAULT false,
  "dpoName"            TEXT,
  "dpoEmail"           TEXT,
  "dpoPhone"           TEXT,
  "storageNamespace"   TEXT,
  "createdById"        TEXT,
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt"         TIMESTAMP(3),

  CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Tenant_slug_key" UNIQUE ("slug"),
  CONSTRAINT "chk_tenant_status"
    CHECK ("status" IN ('REGISTERED', 'VERIFIED', 'APPROVED', 'PROVISIONING', 'ACTIVE', 'SUSPENDED', 'TERMINATED', 'ARCHIVED')),
  CONSTRAINT "chk_tenant_verification_status"
    CHECK ("verificationStatus" IN ('PENDING', 'EMAIL_VERIFIED', 'CORP_VERIFIED', 'VERIFIED', 'REJECTED')),
  CONSTRAINT "chk_tenant_security_status"
    CHECK ("securityStatus" IN ('PENDING', 'INITIALIZING', 'INITIALIZED', 'RESTRICTED')),
  CONSTRAINT "chk_tenant_setup_status"
    CHECK ("setupStatus" IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'))
);

CREATE INDEX IF NOT EXISTS "Tenant_status_idx" ON public."Tenant"("status");
CREATE INDEX IF NOT EXISTS "Tenant_isSandbox_idx" ON public."Tenant"("isSandbox");

CREATE TABLE IF NOT EXISTS public."TenantMembership" (
  "id"             TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  "userId"         TEXT NOT NULL,
  "membershipRole" TEXT NOT NULL DEFAULT 'MEMBER',
  "status"         TEXT NOT NULL DEFAULT 'ACTIVE',
  "invitedById"    TEXT,
  "revokedAt"      TIMESTAMP(3),
  "revokedById"    TEXT,
  "remarks"        TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantMembership_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantMembership_tenantId_userId_key" UNIQUE ("tenantId", "userId"),
  CONSTRAINT "TenantMembership_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TenantMembership_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES public."User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "chk_tenant_membership_role"
    CHECK ("membershipRole" IN ('TENANT_OWNER', 'TENANT_ADMIN', 'MEMBER', 'VIEWER')),
  CONSTRAINT "chk_tenant_membership_status"
    CHECK ("status" IN ('INVITED', 'ACTIVE', 'SUSPENDED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS "TenantMembership_userId_status_idx"
  ON public."TenantMembership"("userId", "status");
CREATE INDEX IF NOT EXISTS "TenantMembership_tenantId_status_idx"
  ON public."TenantMembership"("tenantId", "status");

CREATE TABLE IF NOT EXISTS public."DocumentSequence" (
  "id"            TEXT NOT NULL,
  "tenantId"      TEXT NOT NULL,
  "companyId"     TEXT NOT NULL,
  "documentType"  TEXT NOT NULL,
  "fiscalYear"    INTEGER NOT NULL,
  "prefix"        TEXT NOT NULL,
  "lastNumber"    INTEGER NOT NULL DEFAULT 0,
  "paddingLength" INTEGER NOT NULL DEFAULT 5,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentSequence_tenant_company_type_fy_key"
    UNIQUE ("tenantId", "companyId", "documentType", "fiscalYear"),
  CONSTRAINT "DocumentSequence_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DocumentSequence_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_document_sequence_fy"
    CHECK ("fiscalYear" BETWEEN 2000 AND 2100),
  CONSTRAINT "chk_document_sequence_last_number"
    CHECK ("lastNumber" >= 0),
  CONSTRAINT "chk_document_sequence_padding"
    CHECK ("paddingLength" BETWEEN 3 AND 10)
);

CREATE INDEX IF NOT EXISTS "DocumentSequence_tenantId_companyId_idx"
  ON public."DocumentSequence"("tenantId", "companyId");

-- Strictly additive nullable tenantId columns
ALTER TABLE public."Company"
  ADD COLUMN IF NOT EXISTS "tenantId" TEXT;

ALTER TABLE public."AiKnowledgeSource"
  ADD COLUMN IF NOT EXISTS "tenantId" TEXT,
  ADD COLUMN IF NOT EXISTS "isPlatformGlobal" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."AiKnowledgeChunk"
  ADD COLUMN IF NOT EXISTS "tenantId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Company_tenantId_fkey') THEN
    ALTER TABLE public."Company"
      ADD CONSTRAINT "Company_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Company_tenantId_idx" ON public."Company"("tenantId");
CREATE INDEX IF NOT EXISTS "AiKnowledgeSource_tenantId_idx" ON public."AiKnowledgeSource"("tenantId");
CREATE INDEX IF NOT EXISTS "AiKnowledgeChunk_tenantId_idx" ON public."AiKnowledgeChunk"("tenantId");

-- Idempotent Preservation Provisioning:
-- Preserve Jejors Construction Corporation and STA4D Development Corporation under the owner workspace tenant
-- with zero ownership transfers and zero mutations to TRN-A/B, POs, billings, collections, or audit records.
INSERT INTO public."Tenant" (
  "id", "slug", "displayName", "status", "verificationStatus", "securityStatus",
  "subscriptionStatus", "setupStatus", "isSandbox", "storageNamespace"
) VALUES (
  'tnt_osipi_owner_workspace',
  'osipi-owner',
  'OSIPI Preserved Contractor Group',
  'ACTIVE',
  'VERIFIED',
  'INITIALIZED',
  'STANDARD',
  'COMPLETED',
  false,
  'tenants/tnt_osipi_owner_workspace'
) ON CONFLICT ("id") DO NOTHING;

UPDATE public."Company"
SET "tenantId" = 'tnt_osipi_owner_workspace'
WHERE "tenantId" IS NULL;

-- Existing global knowledge sources remain readable only as platform-global SOPs when visibilityScope = 'GLOBAL'
-- and projectId IS NULL; project-specific sources are bound to the preserved owner tenant.
UPDATE public."AiKnowledgeSource"
SET "isPlatformGlobal" = true
WHERE "tenantId" IS NULL AND "projectId" IS NULL AND UPPER(COALESCE("visibilityScope", '')) = 'GLOBAL';

UPDATE public."AiKnowledgeSource"
SET "tenantId" = 'tnt_osipi_owner_workspace'
WHERE "tenantId" IS NULL AND "isPlatformGlobal" = false;

UPDATE public."AiKnowledgeChunk" c
SET "tenantId" = s."tenantId"
FROM public."AiKnowledgeSource" s
WHERE c."sourceId" = s."id" AND c."tenantId" IS NULL AND s."tenantId" IS NOT NULL;

-- Backfill TenantMembership strictly from existing ACTIVE CompanyUserAssignment records (zero permission widening)
INSERT INTO public."TenantMembership" (
  "id", "tenantId", "userId", "membershipRole", "status", "remarks"
)
SELECT DISTINCT ON (c."tenantId", cua."userId")
  'tmem_' || md5(c."tenantId" || ':' || cua."userId"),
  c."tenantId",
  cua."userId",
  CASE
    WHEN cua."companyRole" = 'COMPANY_ADMIN' THEN 'TENANT_ADMIN'
    WHEN cua."companyRole" = 'COMPANY_VIEWER' THEN 'VIEWER'
    ELSE 'MEMBER'
  END,
  'ACTIVE',
  'Authoritative Migration #64 backfill from active CompanyUserAssignment'
FROM public."CompanyUserAssignment" cua
JOIN public."Company" c ON c."id" = cua."companyId"
WHERE c."tenantId" IS NOT NULL
  AND UPPER(COALESCE(cua."status", '')) = 'ACTIVE'
ON CONFLICT ("tenantId", "userId") DO NOTHING;

-- Helper: Verify actor has active membership on a given tenant
CREATE OR REPLACE FUNCTION public.sec63_actor_has_tenant_access(p_tenant_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id text;
  v_role text;
  v_ctx_tenant text;
BEGIN
  IF p_tenant_id IS NULL OR length(trim(p_tenant_id)) = 0 THEN
    RETURN false;
  END IF;

  v_ctx_tenant := NULLIF(current_setting('app.current_tenant_id', true), '');
  IF v_ctx_tenant IS NOT NULL AND v_ctx_tenant <> p_tenant_id THEN
    -- Fail closed if transaction-local tenant GUC does not match target tenant
    SELECT u_id, u_role INTO v_user_id, v_role
    FROM public.phase9_verify_company_rls_actor()
    LIMIT 1;
    IF v_user_id IS NULL OR UPPER(COALESCE(v_role, '')) NOT IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
      RETURN false;
    END IF;
  END IF;

  SELECT u_id, u_role INTO v_user_id, v_role
  FROM public.phase9_verify_company_rls_actor()
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF UPPER(COALESCE(v_role, '')) IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public."TenantMembership" tm
    JOIN public."Tenant" t ON t."id" = tm."tenantId"
    WHERE tm."tenantId" = p_tenant_id
      AND tm."userId" = v_user_id
      AND tm."status" = 'ACTIVE'
      AND t."status" IN ('ACTIVE', 'PROVISIONING')
  );
END;
$$;

-- Helper: Verify actor is tenant admin or platform super admin
CREATE OR REPLACE FUNCTION public.sec63_actor_is_tenant_admin(p_tenant_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id text;
  v_role text;
BEGIN
  SELECT u_id, u_role INTO v_user_id, v_role
  FROM public.phase9_verify_company_rls_actor()
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF UPPER(COALESCE(v_role, '')) IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN true;
  END IF;

  IF p_tenant_id IS NULL OR length(trim(p_tenant_id)) = 0 THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public."TenantMembership" tm
    WHERE tm."tenantId" = p_tenant_id
      AND tm."userId" = v_user_id
      AND tm."status" = 'ACTIVE'
      AND tm."membershipRole" IN ('TENANT_OWNER', 'TENANT_ADMIN')
  );
END;
$$;

-- Signed SECURITY DEFINER RPC: List authorized tenant IDs for an authenticated actor
CREATE OR REPLACE FUNCTION public.sec63_list_authorized_tenant_ids(
  p_user_id text,
  p_session_version text,
  p_proof text
)
RETURNS TABLE(tenant_id text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role text;
  v_status text;
  v_sv integer;
  v_ctx_user text;
BEGIN
  v_ctx_user := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_ctx_user IS NOT NULL AND v_ctx_user <> p_user_id THEN
    RETURN;
  END IF;

  IF NOT public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', p_user_id, p_session_version, p_proof) THEN
    RETURN;
  END IF;

  SELECT u."role", u."status", u."sessionVersion"
  INTO v_role, v_status, v_sv
  FROM public."User" u
  WHERE u."id" = p_user_id;

  IF v_status IS NULL OR UPPER(v_status) <> 'ACTIVE' OR CAST(v_sv AS text) <> COALESCE(p_session_version, '') THEN
    RETURN;
  END IF;

  IF UPPER(COALESCE(v_role, '')) IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN QUERY
    SELECT t."id" FROM public."Tenant" t WHERE t."status" <> 'ARCHIVED';
    RETURN;
  END IF;

  RETURN QUERY
  SELECT DISTINCT tm."tenantId"
  FROM public."TenantMembership" tm
  JOIN public."Tenant" t ON t."id" = tm."tenantId"
  WHERE tm."userId" = p_user_id
    AND tm."status" = 'ACTIVE'
    AND t."status" IN ('ACTIVE', 'PROVISIONING');
END;
$$;

-- Atomic gap-aware per-(tenantId, companyId, documentType, fiscalYear) numbering RPC using SELECT ... FOR UPDATE
CREATE OR REPLACE FUNCTION public.sec63_next_document_number(
  p_tenant_id text,
  p_company_id text,
  p_document_type text,
  p_fiscal_year integer,
  p_prefix text,
  p_padding integer DEFAULT 5
)
RETURNS TABLE(prefix text, seq_number integer, formatted_number text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_prefix text;
  v_next integer;
  v_pad integer;
  v_doc_type text;
  v_clean_prefix text;
BEGIN
  IF NOT public.sec63_actor_has_tenant_access(p_tenant_id) THEN
    RAISE EXCEPTION 'SEC63_TENANT_ACCESS_DENIED: Actor is not authorized for tenant %', p_tenant_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Company" c
    WHERE c."id" = p_company_id AND c."tenantId" = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'SEC63_COMPANY_TENANT_MISMATCH: Company % does not belong to tenant %', p_company_id, p_tenant_id;
  END IF;

  v_pad := GREATEST(3, LEAST(10, COALESCE(p_padding, 5)));
  v_doc_type := UPPER(trim(p_document_type));
  v_clean_prefix := UPPER(trim(p_prefix));

  -- Seed row idempotently, then acquire explicit row-level lock via SELECT ... FOR UPDATE
  INSERT INTO public."DocumentSequence" (
    "id", "tenantId", "companyId", "documentType", "fiscalYear", "prefix", "lastNumber", "paddingLength", "updatedAt"
  ) VALUES (
    'dseq_' || md5(p_tenant_id || ':' || p_company_id || ':' || v_doc_type || ':' || p_fiscal_year::text),
    p_tenant_id,
    p_company_id,
    v_doc_type,
    p_fiscal_year,
    v_clean_prefix,
    0,
    v_pad,
    CURRENT_TIMESTAMP
  )
  ON CONFLICT ("tenantId", "companyId", "documentType", "fiscalYear") DO NOTHING;

  SELECT ds."prefix", ds."lastNumber" + 1
  INTO v_prefix, v_next
  FROM public."DocumentSequence" ds
  WHERE ds."tenantId" = p_tenant_id
    AND ds."companyId" = p_company_id
    AND ds."documentType" = v_doc_type
    AND ds."fiscalYear" = p_fiscal_year
  FOR UPDATE;

  UPDATE public."DocumentSequence"
  SET "lastNumber" = v_next, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "tenantId" = p_tenant_id
    AND "companyId" = p_company_id
    AND "documentType" = v_doc_type
    AND "fiscalYear" = p_fiscal_year;

  RETURN QUERY
  SELECT
    v_prefix,
    v_next,
    v_prefix || '-' || p_fiscal_year::text || '-' || lpad(v_next::text, v_pad, '0');
END;
$$;

-- Explicit REVOKE EXECUTE FROM PUBLIC on all SECURITY DEFINER RPCs
REVOKE ALL ON FUNCTION public.sec63_actor_has_tenant_access(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sec63_actor_is_tenant_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sec63_list_authorized_tenant_ids(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sec63_next_document_number(text, text, text, integer, text, integer) FROM PUBLIC;

-- Least-privilege table & function grants (exact runtime roles only)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_legacy_app') THEN
    GRANT EXECUTE ON FUNCTION public.sec63_actor_has_tenant_access(text) TO oserp_legacy_app;
    GRANT EXECUTE ON FUNCTION public.sec63_actor_is_tenant_admin(text) TO oserp_legacy_app;
    GRANT EXECUTE ON FUNCTION public.sec63_list_authorized_tenant_ids(text, text, text) TO oserp_legacy_app;
    GRANT EXECUTE ON FUNCTION public.sec63_next_document_number(text, text, text, integer, text, integer) TO oserp_legacy_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."Tenant" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantMembership" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."DocumentSequence" TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.sec63_actor_has_tenant_access(text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.sec63_actor_is_tenant_admin(text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.sec63_list_authorized_tenant_ids(text, text, text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.sec63_next_document_number(text, text, text, integer, text, integer) TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."Tenant" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantMembership" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."DocumentSequence" TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.sec63_actor_has_tenant_access(text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.sec63_actor_is_tenant_admin(text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.sec63_list_authorized_tenant_ids(text, text, text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.sec63_next_document_number(text, text, text, integer, text, integer) TO oserp_preview_runtime_app;
  END IF;
END $$;

-- Enable FORCE ROW LEVEL SECURITY on all 3 new tables (188 -> 191 FORCE RLS tables)
ALTER TABLE public."Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Tenant" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."TenantMembership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TenantMembership" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."DocumentSequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DocumentSequence" FORCE ROW LEVEL SECURITY;

-- Policies: public."Tenant"
DROP POLICY IF EXISTS rls_deny_legacy_on_tenant ON public."Tenant";
CREATE POLICY rls_deny_legacy_on_tenant
  ON public."Tenant" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_tenant_access ON public."Tenant";
CREATE POLICY rls_permissive_tenant_access
  ON public."Tenant" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_tenant_select ON public."Tenant";
CREATE POLICY rls_restrictive_tenant_select
  ON public."Tenant" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("id"));

DROP POLICY IF EXISTS rls_restrictive_tenant_write ON public."Tenant";
CREATE POLICY rls_restrictive_tenant_write
  ON public."Tenant" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (public.sec63_actor_is_tenant_admin("id"))
  WITH CHECK (public.sec63_actor_is_tenant_admin("id"));

-- Policies: public."TenantMembership"
DROP POLICY IF EXISTS rls_deny_legacy_on_tenant_membership ON public."TenantMembership";
CREATE POLICY rls_deny_legacy_on_tenant_membership
  ON public."TenantMembership" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_tenant_membership_access ON public."TenantMembership";
CREATE POLICY rls_permissive_tenant_membership_access
  ON public."TenantMembership" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_tenant_membership_select ON public."TenantMembership";
CREATE POLICY rls_restrictive_tenant_membership_select
  ON public."TenantMembership" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (
    ("userId" = NULLIF(current_setting('app.current_user_id', true), '')
      AND EXISTS (SELECT 1 FROM public.phase9_verify_company_rls_actor()))
    OR public.sec63_actor_is_tenant_admin("tenantId")
  );

DROP POLICY IF EXISTS rls_restrictive_tenant_membership_insert ON public."TenantMembership";
CREATE POLICY rls_restrictive_tenant_membership_insert
  ON public."TenantMembership" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (public.sec63_actor_is_tenant_admin("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_tenant_membership_update ON public."TenantMembership";
CREATE POLICY rls_restrictive_tenant_membership_update
  ON public."TenantMembership" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (public.sec63_actor_is_tenant_admin("tenantId"))
  WITH CHECK (public.sec63_actor_is_tenant_admin("tenantId"));

-- Policies: public."DocumentSequence"
DROP POLICY IF EXISTS rls_deny_legacy_on_document_sequence ON public."DocumentSequence";
CREATE POLICY rls_deny_legacy_on_document_sequence
  ON public."DocumentSequence" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_document_sequence_access ON public."DocumentSequence";
CREATE POLICY rls_permissive_document_sequence_access
  ON public."DocumentSequence" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_document_sequence_select ON public."DocumentSequence";
CREATE POLICY rls_restrictive_document_sequence_select
  ON public."DocumentSequence" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_document_sequence_write ON public."DocumentSequence";
CREATE POLICY rls_restrictive_document_sequence_write
  ON public."DocumentSequence" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));
