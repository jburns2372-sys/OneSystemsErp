-- Controlled Additive Migration #61: Section 62.18 V1.2 Direct Signed-Proof Check in Executive RLS Helper
--
-- Root Cause Fixed:
--   On Neon Cloud, neondb_owner owns SECURITY DEFINER functions (rolbypassrls = true) AND
--   automatically holds role membership in roles it created (including oserp_legacy_app).
--   Calling public.uboq_check_tenant_rls(p_project_id) from inside SECURITY DEFINER caused
--   pg_has_role(current_user, 'oserp_legacy_app', 'MEMBER') to evaluate true for neondb_owner,
--   falsely denying governed projects even when session_user = oserp_preview_runtime_app held a
--   valid signed HMAC proof and active PROJECT_DIRECTOR / FINANCE_OFFICER / SUPER_ADMIN binding.
--
-- Fix:
--   Verify the exact same signed project scope, cryptographic HMAC proof
--   (public.uboq_verify_signed_rls_proof), and bound actor check
--   (public.uboq_verify_bound_actor_for_project) directly inside
--   public.uboq_actor_has_executive_sensitive_access, while preserving:
--     1. Explicit denial of oserp_legacy_app sessions.
--     2. Separate invoker-level rls_restrictive_uboq_tenant_scope & rls_deny_legacy_on_uboq_native policies.
--     3. Strict executive/finance role & active ProjectUserAssignment checks (PROJECT_MANAGER,
--        PROJECT_ENGINEER, VIEWER, and cross-project actors remain strictly denied).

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
  v_sv text;
  v_proof text;
BEGIN
  IF p_project_id IS NULL OR p_actor_id IS NULL THEN
    RETURN false;
  END IF;

  -- Strictly block oserp_legacy_app runtime sessions (checking session_user, excluding DB owners/superusers)
  IF pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER')
     AND NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     AND session_user NOT IN ('neondb_owner', 'postgres', 'oserp_migrations_owner') THEN
    RETURN false;
  END IF;

  IF p_project_id IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '') THEN
    RETURN false;
  END IF;

  IF p_actor_id IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '') THEN
    RETURN false;
  END IF;

  v_sv := NULLIF(current_setting('app.current_session_version', true), '');
  v_proof := NULLIF(current_setting('app.current_rls_proof', true), '');

  IF public.uboq_verify_signed_rls_proof(p_project_id, p_actor_id, v_sv, v_proof) IS NOT TRUE THEN
    RETURN false;
  END IF;

  IF public.uboq_verify_bound_actor_for_project(p_project_id, p_actor_id, v_sv) IS NOT TRUE THEN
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

  EXECUTE format('ALTER FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) OWNER TO %I', v_target_owner);
END $$;

REVOKE ALL ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) TO oserp_compat_app;
