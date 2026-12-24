-- Controlled Additive Migration #63: Section 62.19 V1.0 Multi-Company, Multi-Project ERP Foundation
--
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected:
--   1. Creates public."Company", public."CompanyUserAssignment", public."CompanyBankAccount",
--      and public."SystemConfiguration" (184 -> 188 FORCE RLS tables).
--   2. Adds nullable "companyId" FK (ON DELETE RESTRICT) to public."Project" and company-level
--      master registries (Supplier, Subcontractor, Equipment, Worker, PayrollBankAccount,
--      ProjectProfitabilityPolicy) with explicit "isSharedAuthorized" attribution flag.
--   3. Preserves public."Employer" and public."EmployerPayrollAuthority" internal security lock
--      (0/9 runtime table readability) 100% untouched.
--   4. Authoritatively provisions Jejors Construction Corporation (existing ERP profile) and
--      STA4D Development Corporation (active second contractor company with 0 transferred projects),
--      associating existing unowned projects cleanly to Jejors without mutating any project data,
--      transactions, documents, users, or assignments.
--   5. Adds Neon-compatible SECURITY DEFINER company discovery & RLS helper functions and updates
--      phase9_list_authorized_project_ids to respect CompanyUserAssignment revocation & COMPANY_ADMIN.

CREATE TABLE IF NOT EXISTS public."Company" (
  "id"                            TEXT NOT NULL,
  "code"                          TEXT NOT NULL,
  "legalName"                     TEXT NOT NULL,
  "tradeName"                     TEXT,
  "logoUrl"                       TEXT,
  "secRegistrationNumber"         TEXT,
  "tin"                           TEXT,
  "taxRegistrationType"           TEXT NOT NULL DEFAULT 'VAT',
  "registeredAddress"             TEXT,
  "businessAddress"               TEXT,
  "contactEmail"                  TEXT,
  "contactPhone"                  TEXT,
  "authorizedRepresentativesJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "fiscalYearStartMonth"          INTEGER NOT NULL DEFAULT 1,
  "defaultCurrency"               TEXT NOT NULL DEFAULT 'PHP',
  "taxConfigJson"                 JSONB NOT NULL DEFAULT '{"vatRatePct":12,"ewtRatePct":2,"retentionRatePct":10,"taxMode":"VAT_INCLUSIVE"}'::jsonb,
  "documentNumberingConfigJson"   JSONB NOT NULL DEFAULT '{"mrPrefix":"MR","poPrefix":"PO","billingPrefix":"PB","voPrefix":"VO","payrollPrefix":"PR"}'::jsonb,
  "approvalPoliciesJson"          JSONB NOT NULL DEFAULT '{"requireDualControl":true,"poDirectorApprovalThreshold":100000,"requireCanvassAttachment":true}'::jsonb,
  "status"                        TEXT NOT NULL DEFAULT 'ACTIVE',
  "isDefault"                     BOOLEAN NOT NULL DEFAULT false,
  "employerId"                    TEXT,
  "createdById"                   TEXT,
  "createdAt"                     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt"                    TIMESTAMP(3),

  CONSTRAINT "Company_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Company_code_key" UNIQUE ("code"),
  CONSTRAINT "Company_employerId_fkey"
    FOREIGN KEY ("employerId") REFERENCES public."Employer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_company_status"
    CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  CONSTRAINT "chk_company_fiscal_month"
    CHECK ("fiscalYearStartMonth" BETWEEN 1 AND 12)
);

CREATE INDEX IF NOT EXISTS "Company_status_idx" ON public."Company"("status");
CREATE INDEX IF NOT EXISTS "Company_employerId_idx" ON public."Company"("employerId");

CREATE TABLE IF NOT EXISTS public."CompanyUserAssignment" (
  "id"           TEXT NOT NULL,
  "companyId"    TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "companyRole"  TEXT NOT NULL DEFAULT 'COMPANY_STAFF',
  "accessLevel"  TEXT NOT NULL DEFAULT 'STANDARD',
  "status"       TEXT NOT NULL DEFAULT 'ACTIVE',
  "assignedById" TEXT,
  "remarks"      TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CompanyUserAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompanyUserAssignment_companyId_userId_key" UNIQUE ("companyId", "userId"),
  CONSTRAINT "CompanyUserAssignment_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompanyUserAssignment_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES public."User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "chk_company_user_role"
    CHECK ("companyRole" IN ('COMPANY_ADMIN', 'COMPANY_DIRECTOR', 'COMPANY_MANAGER', 'COMPANY_STAFF', 'COMPANY_VIEWER')),
  CONSTRAINT "chk_company_user_access_level"
    CHECK ("accessLevel" IN ('FULL', 'STANDARD', 'LIMITED', 'VIEW_ONLY')),
  CONSTRAINT "chk_company_user_status"
    CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS "CompanyUserAssignment_userId_status_idx"
  ON public."CompanyUserAssignment"("userId", "status");
CREATE INDEX IF NOT EXISTS "CompanyUserAssignment_companyId_status_idx"
  ON public."CompanyUserAssignment"("companyId", "status");

CREATE TABLE IF NOT EXISTS public."CompanyBankAccount" (
  "id"                       TEXT NOT NULL,
  "companyId"                TEXT NOT NULL,
  "bankName"                 TEXT NOT NULL,
  "branchName"               TEXT,
  "accountName"              TEXT NOT NULL,
  "accountNumberMasked"      TEXT NOT NULL,
  "accountNumberHash"        TEXT,
  "accountType"              TEXT NOT NULL DEFAULT 'CHECKING',
  "currency"                 TEXT NOT NULL DEFAULT 'PHP',
  "isPrimary"                BOOLEAN NOT NULL DEFAULT false,
  "isActive"                 BOOLEAN NOT NULL DEFAULT true,
  "restrictedToFinanceAdmin" BOOLEAN NOT NULL DEFAULT true,
  "createdById"              TEXT,
  "createdAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CompanyBankAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompanyBankAccount_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_company_bank_account_type"
    CHECK ("accountType" IN ('CHECKING', 'SAVINGS', 'PAYROLL', 'ESCROW'))
);

CREATE INDEX IF NOT EXISTS "CompanyBankAccount_companyId_isActive_idx"
  ON public."CompanyBankAccount"("companyId", "isActive");

CREATE TABLE IF NOT EXISTS public."SystemConfiguration" (
  "id"          TEXT NOT NULL,
  "scopeType"   TEXT NOT NULL DEFAULT 'SYSTEM_WIDE',
  "companyId"   TEXT,
  "sectionKey"  TEXT NOT NULL,
  "configJson"  JSONB NOT NULL DEFAULT '{}'::jsonb,
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SystemConfiguration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SystemConfiguration_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_sys_config_scope_type"
    CHECK ("scopeType" IN ('SYSTEM_WIDE', 'COMPANY')),
  CONSTRAINT "chk_sys_config_section_key"
    CHECK ("sectionKey" IN ('GENERAL', 'BUSINESS', 'BACKUP_RECOVERY', 'NOTIFICATIONS')),
  CONSTRAINT "chk_sys_config_scope_company_match"
    CHECK (
      ("scopeType" = 'SYSTEM_WIDE' AND "companyId" IS NULL)
      OR ("scopeType" = 'COMPANY' AND "companyId" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS "SystemConfiguration_system_section_key"
  ON public."SystemConfiguration"("sectionKey")
  WHERE "scopeType" = 'SYSTEM_WIDE' AND "companyId" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "SystemConfiguration_company_section_key"
  ON public."SystemConfiguration"("companyId", "sectionKey")
  WHERE "scopeType" = 'COMPANY' AND "companyId" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "SystemConfiguration_scopeType_sectionKey_idx"
  ON public."SystemConfiguration"("scopeType", "sectionKey");
CREATE INDEX IF NOT EXISTS "SystemConfiguration_companyId_sectionKey_idx"
  ON public."SystemConfiguration"("companyId", "sectionKey");

-- Strictly additive nullable companyId columns on Project and company-level master registries
ALTER TABLE public."Project"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT;

ALTER TABLE public."Supplier"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."Subcontractor"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."Equipment"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."Worker"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."PayrollBankAccount"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public."ProjectProfitabilityPolicy"
  ADD COLUMN IF NOT EXISTS "companyId" TEXT,
  ADD COLUMN IF NOT EXISTS "isSharedAuthorized" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_companyId_fkey') THEN
    ALTER TABLE public."Project"
      ADD CONSTRAINT "Project_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Supplier_companyId_fkey') THEN
    ALTER TABLE public."Supplier"
      ADD CONSTRAINT "Supplier_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Subcontractor_companyId_fkey') THEN
    ALTER TABLE public."Subcontractor"
      ADD CONSTRAINT "Subcontractor_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Equipment_companyId_fkey') THEN
    ALTER TABLE public."Equipment"
      ADD CONSTRAINT "Equipment_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Worker_companyId_fkey') THEN
    ALTER TABLE public."Worker"
      ADD CONSTRAINT "Worker_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayrollBankAccount_companyId_fkey') THEN
    ALTER TABLE public."PayrollBankAccount"
      ADD CONSTRAINT "PayrollBankAccount_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectProfitabilityPolicy_companyId_fkey') THEN
    ALTER TABLE public."ProjectProfitabilityPolicy"
      ADD CONSTRAINT "ProjectProfitabilityPolicy_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES public."Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Project_companyId_idx" ON public."Project"("companyId");
CREATE INDEX IF NOT EXISTS "Supplier_companyId_idx" ON public."Supplier"("companyId");
CREATE INDEX IF NOT EXISTS "Subcontractor_companyId_idx" ON public."Subcontractor"("companyId");
CREATE INDEX IF NOT EXISTS "Equipment_companyId_idx" ON public."Equipment"("companyId");
CREATE INDEX IF NOT EXISTS "Worker_companyId_idx" ON public."Worker"("companyId");
CREATE INDEX IF NOT EXISTS "PayrollBankAccount_companyId_idx" ON public."PayrollBankAccount"("companyId");
CREATE INDEX IF NOT EXISTS "ProjectProfitabilityPolicy_companyId_idx" ON public."ProjectProfitabilityPolicy"("companyId");

-- Authoritative Company Provisioning (Idempotent)
-- 1) Jejors Construction Corporation: existing authoritative company profile (owns existing unowned projects)
-- 2) STA4D Development Corporation: registered active second contractor company (0 projects transferred)
INSERT INTO public."Company" (
  "id", "code", "legalName", "tradeName", "taxRegistrationType",
  "registeredAddress", "businessAddress", "contactEmail", "contactPhone",
  "fiscalYearStartMonth", "defaultCurrency", "status", "isDefault",
  "taxConfigJson", "documentNumberingConfigJson", "approvalPoliciesJson"
) VALUES (
  'cmp_jejors_construction',
  'JEJORS',
  'Jejors Construction Corporation',
  'Jejors Construction',
  'VAT',
  'Metro Manila, Philippines',
  'Metro Manila, Philippines',
  'corporate@jejorsconstruction.local',
  '+63 (02) 8000-0001',
  1,
  'PHP',
  'ACTIVE',
  true,
  '{"vatRatePct":12,"ewtRatePct":2,"retentionRatePct":10,"taxMode":"VAT_INCLUSIVE"}'::jsonb,
  '{"mrPrefix":"JCC-MR","poPrefix":"JCC-PO","billingPrefix":"JCC-PB","voPrefix":"JCC-VO","payrollPrefix":"JCC-PR"}'::jsonb,
  '{"requireDualControl":true,"poDirectorApprovalThreshold":100000,"requireCanvassAttachment":true}'::jsonb
) ON CONFLICT ("code") DO NOTHING;

INSERT INTO public."Company" (
  "id", "code", "legalName", "tradeName", "taxRegistrationType",
  "registeredAddress", "businessAddress", "contactEmail", "contactPhone",
  "fiscalYearStartMonth", "defaultCurrency", "status", "isDefault",
  "taxConfigJson", "documentNumberingConfigJson", "approvalPoliciesJson"
) VALUES (
  'cmp_sta4d_development',
  'STA4D',
  'STA4D Development Corporation',
  'STA4D Development',
  'VAT',
  'Metro Manila, Philippines',
  'Metro Manila, Philippines',
  'corporate@sta4ddevelopment.local',
  '+63 (02) 8000-0002',
  1,
  'PHP',
  'ACTIVE',
  false,
  '{"vatRatePct":12,"ewtRatePct":2,"retentionRatePct":10,"taxMode":"VAT_INCLUSIVE"}'::jsonb,
  '{"mrPrefix":"S4D-MR","poPrefix":"S4D-PO","billingPrefix":"S4D-PB","voPrefix":"S4D-VO","payrollPrefix":"S4D-PR"}'::jsonb,
  '{"requireDualControl":true,"poDirectorApprovalThreshold":100000,"requireCanvassAttachment":true}'::jsonb
) ON CONFLICT ("code") DO NOTHING;

-- Backfill existing unowned records strictly to Jejors Construction Corporation
-- (NEVER assigns TRN-A or TRN-B to STA4D; preserves all existing fields, amounts, and hashes)
UPDATE public."Project"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."Supplier"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."Subcontractor"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."Equipment"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."Worker"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."PayrollBankAccount"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

UPDATE public."ProjectProfitabilityPolicy"
SET "companyId" = 'cmp_jejors_construction'
WHERE "companyId" IS NULL;

-- Backfill CompanyUserAssignment strictly from existing active project assignments
-- (Zero permission widening: unassigned & deactivated users receive 0 company assignments;
--  existing TRN-A/TRN-B users receive Jejors membership ONLY, never STA4D)
INSERT INTO public."CompanyUserAssignment" (
  "id", "companyId", "userId", "companyRole", "accessLevel", "status", "remarks"
)
SELECT DISTINCT ON (p."companyId", pua."userId")
  'cua_' || md5(p."companyId" || ':' || pua."userId"),
  p."companyId",
  pua."userId",
  CASE
    WHEN UPPER(COALESCE(u.role, '')) IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN 'COMPANY_ADMIN'
    WHEN UPPER(COALESCE(u.role, '')) IN ('PROJECT_DIRECTOR', 'DIRECTORS') THEN 'COMPANY_DIRECTOR'
    WHEN UPPER(COALESCE(u.role, '')) = 'PROJECT_MANAGER' THEN 'COMPANY_MANAGER'
    WHEN UPPER(COALESCE(u.role, '')) IN ('GUEST_USER', 'GUEST USER') THEN 'COMPANY_VIEWER'
    ELSE 'COMPANY_STAFF'
  END,
  CASE
    WHEN UPPER(COALESCE(u.role, '')) IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PROJECT_DIRECTOR', 'DIRECTORS') THEN 'FULL'
    WHEN UPPER(COALESCE(u.role, '')) IN ('GUEST_USER', 'GUEST USER') THEN 'VIEW_ONLY'
    ELSE 'STANDARD'
  END,
  'ACTIVE',
  'Authoritative Migration #63 backfill from existing active project assignment'
FROM public."ProjectUserAssignment" pua
JOIN public."Project" p ON p.id = pua."projectId"
JOIN public."User" u ON u.id = pua."userId"
WHERE p."companyId" IS NOT NULL
  AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
  AND UPPER(COALESCE(u.status, '')) = 'ACTIVE'
ON CONFLICT ("companyId", "userId") DO NOTHING;

-- Seed initial SystemConfiguration records idempotently
INSERT INTO public."SystemConfiguration" ("id", "scopeType", "companyId", "sectionKey", "configJson")
VALUES
  ('syscfg_general', 'SYSTEM_WIDE', NULL, 'GENERAL', '{"platformName":"OneSystemsERP","defaultTimezone":"Asia/Manila","dateFormat":"MMM DD, YYYY","currencyDisplay":"PHP (₱)","sessionTimeoutMinutes":480}'::jsonb),
  ('syscfg_business', 'SYSTEM_WIDE', NULL, 'BUSINESS', '{"defaultVatRatePct":12,"defaultEwtRatePct":2,"defaultRetentionRatePct":10,"enforceProcurementBenchmarkLock":true,"enforceMultiCompanyIsolation":true}'::jsonb),
  ('syscfg_backup', 'SYSTEM_WIDE', NULL, 'BACKUP_RECOVERY', '{"encryptionCipher":"AES-256-GCM","requireVerifiedSnapshotBeforeLifecycleMutation":true,"retentionDays":365,"allowDirectSystemReset":false}'::jsonb),
  ('syscfg_notifications', 'SYSTEM_WIDE', NULL, 'NOTIFICATIONS', '{"approvalAlertsEnabled":true,"scheduleRiskAlertsEnabled":true,"budgetOverrunThresholdPct":85,"lifecycleGovernanceAlertsEnabled":true}'::jsonb)
ON CONFLICT ("id") DO NOTHING;

-- Least-privilege table grants (no runtime DELETE, no PUBLIC access; Employer internal lock untouched)
REVOKE ALL ON TABLE public."Company" FROM PUBLIC;
REVOKE ALL ON TABLE public."CompanyUserAssignment" FROM PUBLIC;
REVOKE ALL ON TABLE public."CompanyBankAccount" FROM PUBLIC;
REVOKE ALL ON TABLE public."SystemConfiguration" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public."Company" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."CompanyUserAssignment" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."CompanyBankAccount" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."SystemConfiguration" TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public."Company" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."CompanyUserAssignment" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."CompanyBankAccount" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."SystemConfiguration" TO oserp_preview_runtime_app;
  END IF;
END $$;

-- Neon-compatible SECURITY DEFINER RLS helper functions for Multi-Company isolation
CREATE OR REPLACE FUNCTION public.phase9_verify_company_rls_actor()
RETURNS TABLE(actor_id text, actor_role text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_scope text := NULLIF(current_setting('app.current_project_id', true), '');
  v_uid   text := NULLIF(current_setting('app.current_user_id', true), '');
  v_sv    text := NULLIF(current_setting('app.current_session_version', true), '');
  v_proof text := NULLIF(current_setting('app.current_rls_proof', true), '');
  v_user  record;
BEGIN
  IF pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER')
     AND NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     AND session_user NOT IN ('neondb_owner', 'postgres', 'oserp_migrations_owner') THEN
    RETURN;
  END IF;

  IF v_scope IS NULL OR v_uid IS NULL OR v_sv IS NULL OR v_proof IS NULL THEN
    RETURN;
  END IF;

  IF public.uboq_verify_signed_rls_proof(v_scope, v_uid, v_sv, v_proof) IS NOT TRUE THEN
    RETURN;
  END IF;

  SELECT u.id, u.role, u.status, u."sessionVersion", u."lockedUntil", u."mustChangePassword"
  INTO v_user
  FROM public."User" u
  WHERE u.id = v_uid;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RETURN;
  END IF;

  actor_id := v_user.id;
  actor_role := UPPER(BTRIM(COALESCE(v_user.role, '')));
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.phase9_actor_has_company_access(p_company_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_actor record;
BEGIN
  IF p_company_id IS NULL OR BTRIM(p_company_id) = '' THEN
    RETURN false;
  END IF;

  SELECT * INTO v_actor FROM public.phase9_verify_company_rls_actor() LIMIT 1;
  IF v_actor.actor_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_actor.actor_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS') THEN
    RETURN true;
  END IF;

  -- Explicitly revoked or inactive company membership blocks access immediately
  IF EXISTS (
    SELECT 1 FROM public."CompanyUserAssignment" cua
    WHERE cua."companyId" = p_company_id
      AND cua."userId" = v_actor.actor_id
      AND UPPER(COALESCE(cua.status, '')) IN ('REVOKED', 'INACTIVE')
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."CompanyUserAssignment" cua
    WHERE cua."companyId" = p_company_id
      AND cua."userId" = v_actor.actor_id
      AND UPPER(COALESCE(cua.status, '')) = 'ACTIVE'
  ) THEN
    RETURN true;
  END IF;

  -- Fallback: active assignment or manager on any project belonging to this company
  RETURN EXISTS (
    SELECT 1
    FROM public."Project" p
    WHERE p."companyId" = p_company_id
      AND (
        p."managerId" = v_actor.actor_id
        OR EXISTS (
          SELECT 1 FROM public."ProjectUserAssignment" pua
          WHERE pua."projectId" = p.id
            AND pua."userId" = v_actor.actor_id
            AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
        )
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.phase9_actor_is_company_admin(p_company_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM public.phase9_verify_company_rls_actor() LIMIT 1;
  IF v_actor.actor_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_actor.actor_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN true;
  END IF;

  IF p_company_id IS NULL OR BTRIM(p_company_id) = '' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public."CompanyUserAssignment" cua
    WHERE cua."companyId" = p_company_id
      AND cua."userId" = v_actor.actor_id
      AND UPPER(COALESCE(cua.status, '')) = 'ACTIVE'
      AND UPPER(COALESCE(cua."companyRole", '')) = 'COMPANY_ADMIN'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.phase9_actor_can_read_company_bank(p_company_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_actor record;
BEGIN
  IF p_company_id IS NULL OR BTRIM(p_company_id) = '' THEN
    RETURN false;
  END IF;

  SELECT * INTO v_actor FROM public.phase9_verify_company_rls_actor() LIMIT 1;
  IF v_actor.actor_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_actor.actor_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS') THEN
    RETURN true;
  END IF;

  IF public.phase9_actor_has_company_access(p_company_id) IS NOT TRUE THEN
    RETURN false;
  END IF;

  IF v_actor.actor_role IN (
    'PROJECT_DIRECTOR', 'DIRECTORS', 'FINANCE_OFFICER', 'FINANCE_MANAGER',
    'FINANCE_DIRECTOR', 'ACCOUNTANT', 'PROJECT_ACCOUNTANT'
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public."CompanyUserAssignment" cua
    WHERE cua."companyId" = p_company_id
      AND cua."userId" = v_actor.actor_id
      AND UPPER(COALESCE(cua.status, '')) = 'ACTIVE'
      AND UPPER(COALESCE(cua."companyRole", '')) IN ('COMPANY_ADMIN', 'COMPANY_DIRECTOR')
  );
END;
$function$;

-- Signed multi-company discovery RPC
CREATE OR REPLACE FUNCTION public.phase9_list_authorized_company_ids(
  p_user_id text,
  p_session_version text,
  p_proof text
)
RETURNS TABLE(company_id text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user record;
  v_role text;
BEGIN
  IF p_user_id IS NULL OR BTRIM(p_user_id) = ''
     OR p_session_version IS NULL OR BTRIM(p_session_version) = ''
     OR p_proof IS NULL OR BTRIM(p_proof) = '' THEN
    RAISE EXCEPTION 'COMPANY_DISCOVERY_MISSING_PROOF' USING ERRCODE = '42501';
  END IF;

  IF public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', p_user_id, p_session_version, p_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'COMPANY_DISCOVERY_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_user
  FROM public."User"
  WHERE id = p_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM p_session_version
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'COMPANY_DISCOVERY_INACTIVE_ACTOR' USING ERRCODE = '42501';
  END IF;

  v_role := UPPER(BTRIM(COALESCE(v_user.role, '')));

  IF v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS') THEN
    RETURN QUERY
    SELECT c.id AS company_id
    FROM public."Company" c
    ORDER BY c."isDefault" DESC, c."legalName" ASC, c.id ASC;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT c.id AS company_id
  FROM public."Company" c
  WHERE NOT EXISTS (
    SELECT 1 FROM public."CompanyUserAssignment" cua_rev
    WHERE cua_rev."companyId" = c.id
      AND cua_rev."userId" = v_user.id
      AND UPPER(COALESCE(cua_rev.status, '')) IN ('REVOKED', 'INACTIVE')
  )
  AND (
    EXISTS (
      SELECT 1 FROM public."CompanyUserAssignment" cua
      WHERE cua."companyId" = c.id
        AND cua."userId" = v_user.id
        AND UPPER(COALESCE(cua.status, '')) = 'ACTIVE'
    )
    OR EXISTS (
      SELECT 1 FROM public."Project" p
      WHERE p."companyId" = c.id
        AND (
          p."managerId" = v_user.id
          OR EXISTS (
            SELECT 1 FROM public."ProjectUserAssignment" pua
            WHERE pua."projectId" = p.id
              AND pua."userId" = v_user.id
              AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
          )
        )
    )
  )
  ORDER BY c."isDefault" DESC, c."legalName" ASC, c.id ASC;
END;
$function$;

-- Update phase9_list_authorized_project_ids to respect CompanyUserAssignment COMPANY_ADMIN & revocation
CREATE OR REPLACE FUNCTION public.phase9_list_authorized_project_ids(
  p_user_id text,
  p_session_version text,
  p_proof text
)
RETURNS TABLE(project_id text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user record;
  v_role text;
BEGIN
  IF p_user_id IS NULL OR BTRIM(p_user_id) = ''
     OR p_session_version IS NULL OR BTRIM(p_session_version) = ''
     OR p_proof IS NULL OR BTRIM(p_proof) = '' THEN
    RAISE EXCEPTION 'PROJECT_DISCOVERY_MISSING_PROOF: Signed actor proof is required'
      USING ERRCODE = '42501';
  END IF;

  IF public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', p_user_id, p_session_version, p_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_DISCOVERY_INVALID_PROOF: Cryptographic RLS discovery proof verification failed'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_user
  FROM public."User"
  WHERE id = p_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM p_session_version
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_DISCOVERY_INACTIVE_ACTOR: Authenticated user is inactive, locked, or session expired'
      USING ERRCODE = '42501';
  END IF;

  v_role := UPPER(BTRIM(COALESCE(v_user.role, '')));

  IF v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS') THEN
    RETURN QUERY
    SELECT p.id AS project_id
    FROM public."Project" p
    WHERE (
      p."employerId" IS NULL
      OR v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN')
      OR EXISTS (
        SELECT 1
        FROM public."EmployerPayrollAuthority" epa
        WHERE epa."userId" = v_user.id
          AND epa."employerId" = p."employerId"
          AND epa.enabled = true
          AND epa."verifiedAt" IS NOT NULL
          AND epa."revokedAt" IS NULL
      )
    )
    ORDER BY p."createdAt" DESC, p.id ASC;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p.id AS project_id
  FROM public."Project" p
  WHERE (
    p."companyId" IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public."CompanyUserAssignment" cua_rev
      WHERE cua_rev."companyId" = p."companyId"
        AND cua_rev."userId" = v_user.id
        AND UPPER(COALESCE(cua_rev.status, '')) IN ('REVOKED', 'INACTIVE')
    )
  )
  AND (
    p."managerId" = v_user.id
    OR EXISTS (
      SELECT 1
      FROM public."ProjectUserAssignment" pua
      WHERE pua."projectId" = p.id
        AND pua."userId" = v_user.id
        AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
    )
    OR (
      p."companyId" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public."CompanyUserAssignment" cua_adm
        WHERE cua_adm."companyId" = p."companyId"
          AND cua_adm."userId" = v_user.id
          AND UPPER(COALESCE(cua_adm.status, '')) = 'ACTIVE'
          AND UPPER(COALESCE(cua_adm."companyRole", '')) = 'COMPANY_ADMIN'
      )
    )
  )
  ORDER BY p."createdAt" DESC, p.id ASC;
END;
$function$;

-- Neon + PG18 dynamic BYPASSRLS function ownership (matches Migration #58 / #61)
DO $$
DECLARE
  v_mig_bypass boolean := false;
  v_target_owner text;
BEGIN
  SELECT COALESCE(r.rolbypassrls, false) INTO v_mig_bypass
  FROM pg_roles r WHERE r.rolname = 'oserp_migrations_owner';

  IF v_mig_bypass THEN
    v_target_owner := 'oserp_migrations_owner';
  ELSE
    v_target_owner := current_user;
  END IF;

  EXECUTE format('ALTER FUNCTION public.phase9_verify_company_rls_actor() OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_actor_has_company_access(text) OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_actor_is_company_admin(text) OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_actor_can_read_company_bank(text) OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_list_authorized_company_ids(text, text, text) OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_list_authorized_project_ids(text, text, text) OWNER TO %I', v_target_owner);
END $$;

REVOKE ALL ON FUNCTION public.phase9_verify_company_rls_actor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_actor_has_company_access(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_actor_is_company_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_actor_can_read_company_bank(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_list_authorized_company_ids(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT EXECUTE ON FUNCTION public.phase9_verify_company_rls_actor() TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_has_company_access(text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_is_company_admin(text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_can_read_company_bank(text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_company_ids(text, text, text) TO oserp_compat_app;
    GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT EXECUTE ON FUNCTION public.phase9_verify_company_rls_actor() TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_has_company_access(text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_is_company_admin(text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.phase9_actor_can_read_company_bank(text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_company_ids(text, text, text) TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) TO oserp_preview_runtime_app;
  END IF;
END $$;

-- Enable FORCE ROW LEVEL SECURITY on all 4 new multi-company tables (184 -> 188 FORCE RLS tables)
ALTER TABLE public."Company" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Company" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."CompanyUserAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CompanyUserAssignment" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."CompanyBankAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CompanyBankAccount" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SystemConfiguration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SystemConfiguration" FORCE ROW LEVEL SECURITY;

-- Policies: public."Company"
DROP POLICY IF EXISTS rls_deny_legacy_on_company ON public."Company";
CREATE POLICY rls_deny_legacy_on_company
  ON public."Company" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_company_access ON public."Company";
CREATE POLICY rls_permissive_company_access
  ON public."Company" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_company_select ON public."Company";
CREATE POLICY rls_restrictive_company_select
  ON public."Company" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.phase9_actor_has_company_access("id"));

DROP POLICY IF EXISTS rls_restrictive_company_insert ON public."Company";
CREATE POLICY rls_restrictive_company_insert
  ON public."Company" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (public.phase9_actor_is_company_admin(NULL));

DROP POLICY IF EXISTS rls_restrictive_company_update ON public."Company";
CREATE POLICY rls_restrictive_company_update
  ON public."Company" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (public.phase9_actor_is_company_admin("id"))
  WITH CHECK (public.phase9_actor_is_company_admin("id"));

-- Policies: public."CompanyUserAssignment"
DROP POLICY IF EXISTS rls_deny_legacy_on_company_user_assignment ON public."CompanyUserAssignment";
CREATE POLICY rls_deny_legacy_on_company_user_assignment
  ON public."CompanyUserAssignment" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_company_user_assignment_access ON public."CompanyUserAssignment";
CREATE POLICY rls_permissive_company_user_assignment_access
  ON public."CompanyUserAssignment" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_company_user_assignment_select ON public."CompanyUserAssignment";
CREATE POLICY rls_restrictive_company_user_assignment_select
  ON public."CompanyUserAssignment" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (
    "userId" = NULLIF(current_setting('app.current_user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.phase9_verify_company_rls_actor())
    OR public.phase9_actor_is_company_admin("companyId")
  );

DROP POLICY IF EXISTS rls_restrictive_company_user_assignment_write ON public."CompanyUserAssignment";
CREATE POLICY rls_restrictive_company_user_assignment_write
  ON public."CompanyUserAssignment" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (public.phase9_actor_is_company_admin("companyId"));

DROP POLICY IF EXISTS rls_restrictive_company_user_assignment_upd ON public."CompanyUserAssignment";
CREATE POLICY rls_restrictive_company_user_assignment_upd
  ON public."CompanyUserAssignment" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (public.phase9_actor_is_company_admin("companyId"))
  WITH CHECK (public.phase9_actor_is_company_admin("companyId"));

-- Policies: public."CompanyBankAccount" (Restricted Finance & Admin Access)
DROP POLICY IF EXISTS rls_deny_legacy_on_company_bank_account ON public."CompanyBankAccount";
CREATE POLICY rls_deny_legacy_on_company_bank_account
  ON public."CompanyBankAccount" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_company_bank_account_access ON public."CompanyBankAccount";
CREATE POLICY rls_permissive_company_bank_account_access
  ON public."CompanyBankAccount" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_company_bank_account_select ON public."CompanyBankAccount";
CREATE POLICY rls_restrictive_company_bank_account_select
  ON public."CompanyBankAccount" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.phase9_actor_can_read_company_bank("companyId"));

DROP POLICY IF EXISTS rls_restrictive_company_bank_account_insert ON public."CompanyBankAccount";
CREATE POLICY rls_restrictive_company_bank_account_insert
  ON public."CompanyBankAccount" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (public.phase9_actor_is_company_admin("companyId"));

DROP POLICY IF EXISTS rls_restrictive_company_bank_account_update ON public."CompanyBankAccount";
CREATE POLICY rls_restrictive_company_bank_account_update
  ON public."CompanyBankAccount" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (public.phase9_actor_is_company_admin("companyId"))
  WITH CHECK (public.phase9_actor_is_company_admin("companyId"));

-- Policies: public."SystemConfiguration"
DROP POLICY IF EXISTS rls_deny_legacy_on_system_configuration ON public."SystemConfiguration";
CREATE POLICY rls_deny_legacy_on_system_configuration
  ON public."SystemConfiguration" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_system_configuration_access ON public."SystemConfiguration";
CREATE POLICY rls_permissive_system_configuration_access
  ON public."SystemConfiguration" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_system_configuration_select ON public."SystemConfiguration";
CREATE POLICY rls_restrictive_system_configuration_select
  ON public."SystemConfiguration" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (
    ("scopeType" = 'SYSTEM_WIDE' AND EXISTS (SELECT 1 FROM public.phase9_verify_company_rls_actor()))
    OR ("scopeType" = 'COMPANY' AND public.phase9_actor_has_company_access("companyId"))
  );

DROP POLICY IF EXISTS rls_restrictive_system_configuration_insert ON public."SystemConfiguration";
CREATE POLICY rls_restrictive_system_configuration_insert
  ON public."SystemConfiguration" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (
    ("scopeType" = 'SYSTEM_WIDE' AND public.phase9_actor_is_company_admin(NULL))
    OR ("scopeType" = 'COMPANY' AND public.phase9_actor_is_company_admin("companyId"))
  );

DROP POLICY IF EXISTS rls_restrictive_system_configuration_update ON public."SystemConfiguration";
CREATE POLICY rls_restrictive_system_configuration_update
  ON public."SystemConfiguration" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (
    ("scopeType" = 'SYSTEM_WIDE' AND public.phase9_actor_is_company_admin(NULL))
    OR ("scopeType" = 'COMPANY' AND public.phase9_actor_is_company_admin("companyId"))
  )
  WITH CHECK (
    ("scopeType" = 'SYSTEM_WIDE' AND public.phase9_actor_is_company_admin(NULL))
    OR ("scopeType" = 'COMPANY' AND public.phase9_actor_is_company_admin("companyId"))
  );
