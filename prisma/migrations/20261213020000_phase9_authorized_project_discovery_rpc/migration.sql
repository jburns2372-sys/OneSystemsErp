-- Controlled Preview/Production Migration: Authorized Multi-Project Discovery RPC under Signed RLS
-- Must be executed by an authorized DBA / migration custody role (oserp_migrations_owner).
-- Does NOT disable RLS, does NOT grant broad table privileges, and enforces signed proof + active user verification.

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

  -- Verify short-lived cryptographic proof bound to '__PROJECT_DISCOVERY__' + userId + sessionVersion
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

  -- Global tenant administrators view all projects within their authorized organizational scope
  -- (preserving legacy projects with NULL employerId and enforcing multi-employer boundaries when configured).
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

  -- Ordinary / restricted users view ONLY projects they manage or have an active ProjectUserAssignment on.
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

ALTER FUNCTION public.phase9_list_authorized_project_ids(text, text, text)
  OWNER TO oserp_migrations_owner;

REVOKE ALL ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) TO oserp_compat_app;
DO $preview_grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) TO oserp_preview_runtime_app';
  END IF;
END $preview_grant$;
