-- Rollback for Migration #63: Section 62.19 V1.0 Multi-Company Foundation
-- Cleanly removes additive multi-company columns, tables, and functions without touching any pre-existing data.

ALTER TABLE public."ProjectProfitabilityPolicy"
  DROP CONSTRAINT IF EXISTS "ProjectProfitabilityPolicy_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."PayrollBankAccount"
  DROP CONSTRAINT IF EXISTS "PayrollBankAccount_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."Worker"
  DROP CONSTRAINT IF EXISTS "Worker_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."Equipment"
  DROP CONSTRAINT IF EXISTS "Equipment_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."Subcontractor"
  DROP CONSTRAINT IF EXISTS "Subcontractor_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."Supplier"
  DROP CONSTRAINT IF EXISTS "Supplier_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId",
  DROP COLUMN IF EXISTS "isSharedAuthorized";

ALTER TABLE public."Project"
  DROP CONSTRAINT IF EXISTS "Project_companyId_fkey",
  DROP COLUMN IF EXISTS "companyId";

DROP TABLE IF EXISTS public."SystemConfiguration" CASCADE;
DROP TABLE IF EXISTS public."CompanyBankAccount" CASCADE;
DROP TABLE IF EXISTS public."CompanyUserAssignment" CASCADE;
DROP TABLE IF EXISTS public."Company" CASCADE;

DROP FUNCTION IF EXISTS public.phase9_list_authorized_company_ids(text, text, text);
DROP FUNCTION IF EXISTS public.phase9_actor_can_read_company_bank(text);
DROP FUNCTION IF EXISTS public.phase9_actor_is_company_admin(text);
DROP FUNCTION IF EXISTS public.phase9_actor_has_company_access(text);
DROP FUNCTION IF EXISTS public.phase9_verify_company_rls_actor();

-- Restore prior phase9_list_authorized_project_ids definition (Migration #40)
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
  WHERE p."managerId" = v_user.id
     OR EXISTS (
       SELECT 1
       FROM public."ProjectUserAssignment" pua
       WHERE pua."projectId" = p.id
         AND pua."userId" = v_user.id
         AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
     )
  ORDER BY p."createdAt" DESC, p.id ASC;
END;
$function$;
