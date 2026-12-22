-- Migration #59: Section 62.18 V1.2 Supplemental Financial Integrity
-- Narrowly extend public.uboq_actor_has_executive_sensitive_access to recognize the ERP's
-- authoritative executive/financial oversight roles ('PROJECT_DIRECTOR', 'FINANCE_OFFICER')
-- alongside the existing corporate executive roles, while strictly preserving:
--   1. Signed tenant/project RLS (uboq_check_tenant_rls)
--   2. Active user & non-locked status
--   3. Mandatory active ProjectUserAssignment for PROJECT_DIRECTOR and FINANCE_OFFICER (no cross-project access!)
--   4. Explicit denial of PROJECT_MANAGER, PROJECT_ENGINEER, PURCHASING_OFFICER, WAREHOUSEMAN,
--      EQUIPMENT_MANAGER, PAYROLL_OFFICER, GUEST_USER, VIEWER, READ_ONLY, OBSERVER, and role-narrowed actors.

CREATE OR REPLACE FUNCTION public.uboq_actor_has_executive_sensitive_access(
  p_project_id text,
  p_actor_id text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user record;
  v_proj record;
  v_assign record;
  v_role text;
  v_proj_role text;
  v_access text;
BEGIN
  IF p_project_id IS NULL OR p_actor_id IS NULL THEN
    RETURN false;
  END IF;

  IF p_actor_id IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '') THEN
    RETURN false;
  END IF;

  IF public.uboq_check_tenant_rls(p_project_id) IS NOT TRUE THEN
    RETURN false;
  END IF;

  SELECT id, role, status, "lockedUntil"
  INTO v_user
  FROM public."User"
  WHERE id = p_actor_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp()) THEN
    RETURN false;
  END IF;

  v_role := UPPER(BTRIM(COALESCE(v_user.role, '')));
  IF v_role NOT IN (
    'SUPER_ADMIN',
    'PRESIDENT',
    'VP_OPERATIONS',
    'FINANCE_DIRECTOR',
    'COST_CONTROL_MANAGER',
    'COMMERCIAL_DIRECTOR',
    'CHIEF_ESTIMATOR',
    'PROJECT_DIRECTOR',
    'FINANCE_OFFICER'
  ) THEN
    RETURN false;
  END IF;

  SELECT id, "managerId"
  INTO v_proj
  FROM public."Project"
  WHERE id = p_project_id;

  IF v_proj.id IS NULL THEN
    RETURN false;
  END IF;

  IF v_role IN ('SUPER_ADMIN', 'PRESIDENT', 'VP_OPERATIONS')
     OR v_proj."managerId" = p_actor_id THEN
    RETURN true;
  END IF;

  SELECT id, "projectRole", "accessLevel"
  INTO v_assign
  FROM public."ProjectUserAssignment"
  WHERE "projectId" = p_project_id
    AND "userId" = p_actor_id
    AND UPPER(COALESCE("assignmentStatus", '')) = 'ACTIVE'
  ORDER BY id ASC
  LIMIT 1;

  IF v_assign.id IS NULL THEN
    RETURN false;
  END IF;

  v_access := UPPER(BTRIM(COALESCE(v_assign."accessLevel", '')));
  v_proj_role := UPPER(BTRIM(COALESCE(v_assign."projectRole", '')));

  IF v_access IN ('VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST', 'EXTERNAL_VIEWER')
     OR v_proj_role IN ('VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST', 'EXTERNAL_VIEWER') THEN
    RETURN false;
  END IF;

  -- Enforce strict role narrowing: if a projectRole is specified beyond generic membership,
  -- it must ALSO be an authorized executive/finance role to retain sensitive field & target-budget access.
  IF v_proj_role NOT IN ('', 'MEMBER', 'STANDARD', 'FULL')
     AND v_proj_role NOT IN (
       'SUPER_ADMIN',
       'PRESIDENT',
       'VP_OPERATIONS',
       'FINANCE_DIRECTOR',
       'COST_CONTROL_MANAGER',
       'COMMERCIAL_DIRECTOR',
       'CHIEF_ESTIMATOR',
       'PROJECT_DIRECTOR',
       'FINANCE_OFFICER'
     ) THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$function$;

ALTER FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text)
  SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) TO oserp_compat_app;
