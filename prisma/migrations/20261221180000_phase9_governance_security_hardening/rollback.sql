-- Rollback for Controlled Additive Migration #55 (restores exact #54 state)

DROP TRIGGER IF EXISTS trg_phase9_guard_lifecycle_request_write ON public."ProjectLifecycleRequest";
DROP FUNCTION IF EXISTS public.phase9_guard_lifecycle_request_write();

DROP TRIGGER IF EXISTS trg_phase9_guard_recovery_snapshot_write ON public."ProjectRecoverySnapshot";
DROP FUNCTION IF EXISTS public.phase9_guard_recovery_snapshot_write();

DROP FUNCTION IF EXISTS public.phase9_has_foreign_supporting_doc(text, text[]);
DROP FUNCTION IF EXISTS public.phase9_execute_project_recovery(text, text, text, text, text);

-- Restore #54 _phase9_check_deleted_project_recovery_rls & phase9_check_governance_rls
CREATE OR REPLACE FUNCTION public._phase9_check_deleted_project_recovery_rls(p_project_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_user record;
  v_reg record;
BEGIN
  IF p_project_id IS NULL
     OR p_project_id IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '') THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id) THEN
    RETURN false;
  END IF;
  SELECT * INTO v_reg FROM public._phase9_deleted_project_recovery_registry WHERE "projectId" = p_project_id;
  IF v_reg."projectId" IS NULL THEN RETURN false; END IF;
  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv      := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof   := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');
  IF public.uboq_verify_signed_rls_proof(p_project_id, v_user_id, v_sv, v_proof) IS NOT TRUE THEN RETURN false; END IF;
  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword" INTO v_user FROM public."User" WHERE id = v_user_id;
  IF v_user.id IS NULL OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE' OR v_user."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp()) OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RETURN false;
  END IF;
  IF v_user.role = 'SUPER_ADMIN' THEN RETURN true; END IF;
  IF v_user.role = 'PROJECT_DIRECTOR' AND v_reg."requestedById" = v_user.id THEN RETURN true; END IF;
  RETURN false;
END $function$;

ALTER FUNCTION public._phase9_check_deleted_project_recovery_rls(text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public._phase9_check_deleted_project_recovery_rls(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._phase9_check_deleted_project_recovery_rls(text) TO oserp_compat_app;

CREATE OR REPLACE FUNCTION public.phase9_check_governance_rls(p_project_id text)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $function$
  SELECT public.uboq_check_tenant_rls(p_project_id)
      OR public._phase9_check_deleted_project_recovery_rls(p_project_id);
$function$;

ALTER FUNCTION public.phase9_check_governance_rls(text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_check_governance_rls(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_check_governance_rls(text) TO oserp_compat_app;

-- Restore #53 phase9_execute_project_recovery(jsonb) signature stub for structural parity
CREATE OR REPLACE FUNCTION public.phase9_execute_project_recovery(
  p_request_id text,
  p_project_id text,
  p_snapshot_id text,
  p_payload_jsonb jsonb,
  p_expected_manifest_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
BEGIN
  RAISE EXCEPTION 'ROLLED_BACK_TO_M54_USE_M53_MIGRATION' USING ERRCODE = 'P0001';
END $function$;

ALTER FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) TO oserp_compat_app;
