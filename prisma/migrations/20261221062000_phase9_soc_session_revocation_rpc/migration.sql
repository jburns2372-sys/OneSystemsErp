-- Controlled Additive Migration #49: Bounded SECURITY DEFINER RPC for SOC Forced Session Revocation.
--
-- Security invariants preserved:
--   1. public."User" remains 100% protected with ZERO direct UPDATE privileges granted to
--      PUBLIC, oserp_compat_app, oserp_legacy_app, or oserp_preview_runtime_app.
--   2. Only verified active SOC maintenance administrators (SUPER_ADMIN, SYSTEM_ADMIN, SOC_MANAGER)
--      authenticated via HMAC-signed RLS proof (public.uboq_actor_has_soc_admin_access()) may invoke
--      public.phase9_soc_revoke_user_sessions().
--   3. Self-revocation is rejected; revoking SUPER_ADMIN or SYSTEM_ADMIN sessions requires SUPER_ADMIN.
--   4. Mutates ONLY public."User"."sessionVersion" (+1) and "updatedAt" under FOR UPDATE row lock.

CREATE OR REPLACE FUNCTION public.phase9_soc_revoke_user_sessions(
  p_target_user_id text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $soc_revoke$
DECLARE
  v_actor text := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('app.current_user_id', true), '')), '');
  v_target text := NULLIF(pg_catalog.btrim(COALESCE(p_target_user_id, '')), '');
  v_reason text := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_actor_role text;
  v_target_rec record;
  v_new_sv integer;
BEGIN
  IF NOT pg_catalog.pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_catalog.pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER') THEN
    RAISE EXCEPTION 'SOC_REVOKE_DENIED' USING ERRCODE = '42501';
  END IF;

  IF public.uboq_actor_has_soc_admin_access() IS NOT TRUE OR v_actor IS NULL THEN
    RAISE EXCEPTION 'SOC_REVOKE_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT pg_catalog.upper(COALESCE(u.role, ''))
    INTO v_actor_role
  FROM public."User" u
  WHERE u.id = v_actor
    AND pg_catalog.upper(COALESCE(u.status, '')) = 'ACTIVE';

  IF NOT FOUND OR v_actor_role NOT IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'SOC_MANAGER') THEN
    RAISE EXCEPTION 'SOC_REVOKE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF v_target IS NULL THEN
    RAISE EXCEPTION 'INVALID_USER: Target user ID is required.' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'INVALID_REASON: Audit reason is required.' USING ERRCODE = '22023';
  END IF;
  IF v_target = v_actor THEN
    RAISE EXCEPTION 'INVALID_TARGET: Administrators cannot revoke their own active session.' USING ERRCODE = '22023';
  END IF;

  SELECT u.id, pg_catalog.upper(COALESCE(u.role, '')) AS role_upper, COALESCE(u."sessionVersion", 0) AS sv
    INTO v_target_rec
  FROM public."User" u
  WHERE u.id = v_target
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_target_rec.role_upper IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') AND v_actor_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'SOC_REVOKE_FORBIDDEN: Only SUPER_ADMIN may revoke privileged admin sessions.' USING ERRCODE = '42501';
  END IF;

  v_new_sv := v_target_rec.sv + 1;

  UPDATE public."User"
  SET "sessionVersion" = v_new_sv,
      "updatedAt" = pg_catalog.clock_timestamp()
  WHERE id = v_target;

  RETURN pg_catalog.jsonb_build_object(
    'userId', v_target,
    'previousSessionVersion', v_target_rec.sv,
    'newSessionVersion', v_new_sv
  );
END;
$soc_revoke$;

ALTER FUNCTION public.phase9_soc_revoke_user_sessions(text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_soc_revoke_user_sessions(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_soc_revoke_user_sessions(text, text) TO oserp_compat_app;
