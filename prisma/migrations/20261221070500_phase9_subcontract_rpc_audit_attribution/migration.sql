-- Controlled Additive Migration #51: Fix [N-01] in phase9_transition_subcontract_package
-- Removes non-existent "approvedBy" column from UPDATE public."SubcontractPackage" and
-- persists immutable DB-enforced approval/transition attribution in public."AuditLog".

CREATE OR REPLACE FUNCTION public.phase9_transition_subcontract_package(
  p_package_id text,
  p_target_status text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_pkg record;
  v_has_perm boolean := false;
  v_cur text;
  v_allowed boolean := false;
  v_actor_role text;
  v_audit_id text;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_WORKFLOW_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_package_id IS NULL OR p_target_status NOT IN ('DRAFT','FOR_REVIEW','FOR_BUDGET_VALIDATION','FOR_TECHNICAL_APPROVAL','FOR_FINAL_APPROVAL','APPROVED') THEN
    RAISE EXCEPTION 'H02_INVALID_SUBCONTRACT_STATUS' USING ERRCODE = '22023';
  END IF;

  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  SELECT id, "projectId", status::text AS status_text, "isLocked"
  INTO v_pkg
  FROM public."SubcontractPackage"
  WHERE id = p_package_id
  FOR UPDATE;

  IF NOT FOUND OR v_pkg."projectId" IS NULL THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  -- Strictly preserve H02 governed-project protection
  IF public.uboq_is_governed_project(v_pkg."projectId") THEN
    RAISE EXCEPTION 'H02_ORDINARY_WRITE_DENIED' USING ERRCODE = '42501';
  END IF;

  IF v_pkg."projectId" IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(v_pkg."projectId", v_user_id, v_sv, v_proof) IS NOT TRUE
     OR public.uboq_verify_bound_actor_for_project(v_pkg."projectId", v_user_id, v_sv) IS NOT TRUE THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_WORKFLOW_DENIED' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."UserRole" ur JOIN public."Role" r ON r.id = ur."roleId"
    WHERE ur."userId" = v_user_id AND (r."roleCode" = 'GUEST_USER' OR r."roleName" = 'GUEST USER')
  ) THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_WORKFLOW_DENIED' USING ERRCODE = '42501';
  END IF;

  v_cur := v_pkg.status_text;
  IF COALESCE(v_pkg."isLocked", false) THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_LOCKED' USING ERRCODE = 'P0001';
  END IF;

  v_allowed := (
    (v_cur = 'DRAFT' AND p_target_status = 'FOR_REVIEW') OR
    (v_cur = 'FOR_REVIEW' AND p_target_status IN ('FOR_BUDGET_VALIDATION', 'FOR_TECHNICAL_APPROVAL', 'FOR_FINAL_APPROVAL', 'DRAFT')) OR
    (v_cur = 'FOR_BUDGET_VALIDATION' AND p_target_status IN ('FOR_TECHNICAL_APPROVAL', 'FOR_FINAL_APPROVAL', 'DRAFT')) OR
    (v_cur = 'FOR_TECHNICAL_APPROVAL' AND p_target_status IN ('FOR_FINAL_APPROVAL', 'DRAFT')) OR
    (v_cur = 'FOR_FINAL_APPROVAL' AND p_target_status IN ('APPROVED', 'DRAFT'))
  );

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'H02_INVALID_SUBCONTRACT_TRANSITION: % -> %', v_cur, p_target_status USING ERRCODE = 'P0001';
  END IF;

  SELECT u.role INTO v_actor_role
  FROM public."User" u
  WHERE u.id = v_user_id AND UPPER(COALESCE(u.status, '')) = 'ACTIVE';

  SELECT EXISTS (
    SELECT 1 FROM public."User" u
    WHERE u.id = v_user_id
      AND UPPER(COALESCE(u.status, '')) = 'ACTIVE'
      AND (
        u.role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN')
        OR EXISTS (
          SELECT 1 FROM public."Role" r
          JOIN public."RolePermission" rp ON rp."roleId" = r.id
          JOIN public."Module" m ON m.id = rp."moduleId"
          WHERE r."isActive" AND m."isActive" AND rp."moduleName" = 'SUBCONTRACTING' AND m."moduleName" = 'SUBCONTRACTING'
            AND (r."roleCode" = u.role OR r."roleName" = u.role OR EXISTS (
              SELECT 1 FROM public."UserRole" ur WHERE ur."userId" = u.id AND ur."roleId" = r.id
            ))
            AND CASE
              WHEN p_target_status = 'APPROVED' THEN rp."canApprove"
              WHEN v_cur = 'DRAFT' AND p_target_status = 'FOR_REVIEW' THEN (rp."canEditDraft" OR rp."canSubmit" OR rp."canApprove")
              WHEN p_target_status = 'DRAFT' THEN (rp."canReturnForCorrection" OR rp."canReview" OR rp."canApprove")
              ELSE (rp."canReview" OR rp."canRecommend" OR rp."canApprove")
            END
        )
      )
  ) INTO v_has_perm;

  IF NOT v_has_perm THEN
    RAISE EXCEPTION 'H02_SUBCONTRACT_PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
  VALUES (txid_current(), 'phase9_transition_subcontract_package', p_package_id)
  ON CONFLICT (xid, target_id) DO NOTHING;

  UPDATE public."SubcontractPackage"
  SET status = p_target_status::public."PackageStatus",
      "isLocked" = CASE WHEN p_target_status = 'APPROVED' THEN true ELSE "isLocked" END,
      "updatedAt" = clock_timestamp()
  WHERE id = p_package_id;

  DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_package_id;

  v_audit_id := 'subpkg_' || md5(v_user_id || ':' || p_package_id || ':' || v_cur || ':' || p_target_status || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", "createdAt"
  ) VALUES (
    v_audit_id, v_user_id, v_actor_role, 'SUBCONTRACTING', p_package_id,
    CASE WHEN p_target_status = 'APPROVED' THEN 'SUBCONTRACT_PACKAGE_APPROVED' ELSE 'SUBCONTRACT_PACKAGE_TRANSITION' END,
    v_cur, p_target_status, clock_timestamp()
  );

  RETURN jsonb_build_object(
    'id', p_package_id,
    'status', p_target_status,
    'isLocked', (p_target_status = 'APPROVED'),
    'approvedBy', CASE WHEN p_target_status = 'APPROVED' THEN v_user_id ELSE NULL END,
    'auditId', v_audit_id
  );
END $function$;

ALTER FUNCTION public.phase9_transition_subcontract_package(text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_transition_subcontract_package(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_transition_subcontract_package(text, text) TO oserp_compat_app;
