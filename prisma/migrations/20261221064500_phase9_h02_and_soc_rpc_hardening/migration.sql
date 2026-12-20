-- Controlled Additive Migration #50: Independent Security Review Remediation
-- Hardens Migrations #48 and #49 RPCs and trigger gate without mutating applied migration checksums:
--   [H-01] phase9_settle_payroll_batch_rows: enforce H02B employerId authority, explicit GUEST_USER
--          denial, DRAFT batch status & unlinked paymentBatchId on LINK_BATCH, exact PaymentBatchRow
--          membership & batch-ownership binding on RECONCILE_ROWS, ON_HOLD/EXCEPTION rejection, and
--          fail-closed status allowlist ('SUCCESSFUL', 'FAILED').
--   [M-01] phase9_transition_subcontract_package: separate review/reversion permissions from
--          canEditDraft and record approvedBy on final approval.
--   [L-03] uboq_h02_guard_ordinary_write: enforce OLD.id immutability before gate bypass and bind
--          gate lookup strictly to matching (TG_TABLE_NAME, rpc_name).
--   [L-02] phase9_soc_revoke_user_sessions: persist immutable DB-level AuditLog inside the RPC.

CREATE OR REPLACE FUNCTION public.uboq_h02_guard_ordinary_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE j jsonb:=to_jsonb(NEW); old_j jsonb; p text; old_p text; parent_row record; expected_rpc text;
BEGIN
 IF public.company_payroll_runtime() THEN
  PERFORM public.company_payroll_guard(TG_TABLE_NAME,TG_OP,to_jsonb(OLD),to_jsonb(NEW));
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' THEN
  old_j:=to_jsonb(OLD);
  IF j->>'id' IS DISTINCT FROM old_j->>'id' THEN RAISE EXCEPTION 'H02_ORDINARY_ID_CHANGE_DENIED'; END IF;
  expected_rpc := CASE TG_TABLE_NAME
    WHEN 'PayrollPeriod' THEN 'phase9_transition_payroll_period'
    WHEN 'Payroll' THEN 'phase9_settle_payroll_batch_rows'
    WHEN 'SubcontractPackage' THEN 'phase9_transition_subcontract_package'
    ELSE NULL
  END;
  IF expected_rpc IS NOT NULL AND EXISTS (
    SELECT 1 FROM public._uboq_h02_workflow_gate g
    WHERE g.xid = txid_current() AND g.rpc_name = expected_rpc AND g.target_id = j->>'id'
  ) THEN
   RETURN NEW;
  END IF;
 END IF;
 IF TG_TABLE_NAME='ProgramOfWorks' THEN
  SELECT "projectId",status,"isLocked" INTO parent_row FROM public."SubcontractPackage" WHERE id=j->>'packageId' FOR UPDATE;
  p:=parent_row."projectId";
  IF p IS NULL OR parent_row.status<>'DRAFT' OR parent_row."isLocked" THEN RAISE EXCEPTION 'H02_PACKAGE_NOT_EDITABLE'; END IF;
  IF TG_OP='UPDATE' AND j->>'packageId' IS DISTINCT FROM old_j->>'packageId' THEN RAISE EXCEPTION 'H02_ORDINARY_REPARENT_DENIED'; END IF;
 ELSIF TG_TABLE_NAME IN ('SubcontractPackage','JobOrder') THEN
  p:=j->>'projectId';
  IF TG_OP='UPDATE' AND p IS DISTINCT FROM old_j->>'projectId' THEN RAISE EXCEPTION 'H02_ORDINARY_REPARENT_DENIED'; END IF;
  IF j->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE((j->>'isLocked')::boolean,false) OR NULLIF(j->>'approvedBy','') IS NOT NULL
   OR (TG_OP='UPDATE' AND (old_j->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE((old_j->>'isLocked')::boolean,false) OR NULLIF(old_j->>'approvedBy','') IS NOT NULL)) THEN RAISE EXCEPTION 'H02_ORDINARY_WORKFLOW_DENIED'; END IF;
  IF TG_TABLE_NAME='JobOrder' AND j->>'packageId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public."SubcontractPackage" WHERE id=j->>'packageId' AND "projectId"=p) THEN RAISE EXCEPTION 'H02_FOREIGN_PACKAGE_DENIED'; END IF;
  IF j->>'consolidatedBoqItemId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public."ConsolidatedBOQItem" WHERE id=j->>'consolidatedBoqItemId' AND "projectId"=p AND "isUboqResourceGoverned" IS NOT TRUE) THEN RAISE EXCEPTION 'H02_FOREIGN_OR_GOVERNED_RESOURCE_DENIED'; END IF;
  IF j->>'awardedBoqItemId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public."AwardedBOQItem" WHERE id=j->>'awardedBoqItemId' AND "projectId"=p) THEN RAISE EXCEPTION 'H02_FOREIGN_AWARDED_ITEM_DENIED'; END IF;
 ELSE
  p:=CASE WHEN TG_TABLE_NAME='PayrollPeriod' THEN j->>'projectId' ELSE public.uboq_h02_payroll_child_project(j->>'projectId',j->>'payrollPeriodId') END;
  IF p IS NULL THEN RAISE EXCEPTION 'H02_PAYROLL_OWNERSHIP_REQUIRED'; END IF;
  IF TG_OP='UPDATE' THEN
   old_p:=CASE WHEN TG_TABLE_NAME='PayrollPeriod' THEN old_j->>'projectId' ELSE public.uboq_h02_payroll_child_project(old_j->>'projectId',old_j->>'payrollPeriodId') END;
   IF p IS DISTINCT FROM old_p OR (TG_TABLE_NAME<>'PayrollPeriod' AND j->>'workerId' IS DISTINCT FROM old_j->>'workerId')
    OR (TG_TABLE_NAME<>'PayrollPeriod' AND old_j->>'payrollPeriodId' IS NOT NULL AND j->>'payrollPeriodId' IS DISTINCT FROM old_j->>'payrollPeriodId') THEN RAISE EXCEPTION 'H02_ORDINARY_REPARENT_DENIED'; END IF;
  END IF;
  IF TG_TABLE_NAME='PayrollPeriod' THEN
   IF TG_OP='INSERT' THEN
    IF NEW."createdById" IS NOT NULL AND NEW."createdById" IS DISTINCT FROM current_setting('app.current_user_id',true) THEN RAISE EXCEPTION 'H02_PAYROLL_CREATOR_DENIED'; END IF;
    NEW."createdById":=current_setting('app.current_user_id',true);
   ELSIF j->>'createdById' IS DISTINCT FROM old_j->>'createdById' THEN RAISE EXCEPTION 'H02_PAYROLL_CREATOR_DENIED'; END IF;
   IF j->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE((j->>'isLocked')::boolean,false) OR j->>'dateApproved' IS NOT NULL OR j->>'dateReleased' IS NOT NULL OR j->>'approvedById' IS NOT NULL
    OR (TG_OP='UPDATE' AND (old_j->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE((old_j->>'isLocked')::boolean,false) OR old_j->>'dateApproved' IS NOT NULL OR old_j->>'dateReleased' IS NOT NULL)) THEN RAISE EXCEPTION 'H02_PAYROLL_WORKFLOW_DENIED'; END IF;
  ELSIF j->>'payrollPeriodId' IS NOT NULL THEN
   SELECT "projectId",status,"isLocked","dateApproved","dateReleased" INTO parent_row FROM public."PayrollPeriod" WHERE id=j->>'payrollPeriodId' FOR UPDATE;
   IF parent_row."projectId" IS DISTINCT FROM p OR parent_row.status IS DISTINCT FROM 'DRAFT' OR parent_row."isLocked" OR parent_row."dateApproved" IS NOT NULL OR parent_row."dateReleased" IS NOT NULL THEN RAISE EXCEPTION 'H02_PAYROLL_WORKFLOW_DENIED'; END IF;
  END IF;
  IF TG_TABLE_NAME<>'PayrollPeriod' AND NOT EXISTS(SELECT 1 FROM public."Worker" WHERE id=j->>'workerId' AND ("projectId" IS NULL OR "projectId"=p)) THEN RAISE EXCEPTION 'H02_PAYROLL_WORKER_SCOPE_DENIED'; END IF;
  IF TG_TABLE_NAME='Payroll' AND (COALESCE(j->>'paymentStatus','') NOT IN ('PENDING','UNPAID','ON_HOLD','EXCEPTION') OR (TG_OP='UPDATE' AND COALESCE(old_j->>'paymentStatus','') NOT IN ('PENDING','UNPAID','ON_HOLD','EXCEPTION'))) THEN RAISE EXCEPTION 'H02_PAID_PAYROLL_WRITE_DENIED'; END IF;
  IF TG_TABLE_NAME='DailyTimeRecord' AND (j->>'status' IS DISTINCT FROM 'DRAFT' OR (TG_OP='UPDATE' AND old_j->>'status' IS DISTINCT FROM 'DRAFT')) THEN RAISE EXCEPTION 'H02_DTR_WORKFLOW_DENIED'; END IF;
 END IF;
 IF public.uboq_h02_ordinary_allowed(p,CASE WHEN TG_TABLE_NAME IN ('SubcontractPackage','ProgramOfWorks','JobOrder') THEN 'SUBCONTRACTING' ELSE 'PAYROLL' END,TG_OP) IS NOT TRUE THEN RAISE EXCEPTION 'H02_ORDINARY_WRITE_DENIED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $function$;

ALTER FUNCTION public.uboq_h02_guard_ordinary_write() OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_h02_guard_ordinary_write() FROM PUBLIC;

-- Hardened RPC 2 [H-01]: Link or reconcile Payroll rows inside an authorized PaymentBatch
CREATE OR REPLACE FUNCTION public.phase9_settle_payroll_batch_rows(
  p_batch_id text,
  p_action text,
  p_rows jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_batch record;
  v_period record;
  v_item jsonb;
  v_pid text;
  v_pay record;
  v_updated integer := 0;
  v_raw_status text;
  v_next_status text;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'H02_PAYROLL_BATCH_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_batch_id IS NULL OR p_action NOT IN ('LINK_BATCH', 'RECONCILE_ROWS') OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'H02_INVALID_BATCH_ACTION' USING ERRCODE = '22023';
  END IF;

  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF EXISTS (
    SELECT 1 FROM public."UserRole" ur JOIN public."Role" r ON r.id = ur."roleId"
    WHERE ur."userId" = v_user_id AND (r."roleCode" = 'GUEST_USER' OR r."roleName" = 'GUEST USER')
  ) THEN
    RAISE EXCEPTION 'H02_PAYROLL_BATCH_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT id, "payrollPeriodId", status INTO v_batch FROM public."PaymentBatch" WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND OR v_batch."payrollPeriodId" IS NULL THEN
    RAISE EXCEPTION 'H02_PAYMENT_BATCH_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  SELECT id, "projectId", "employerId", status, "isLocked"
  INTO v_period
  FROM public."PayrollPeriod"
  WHERE id = v_batch."payrollPeriodId"
  FOR SHARE;
  IF NOT FOUND OR v_period."projectId" IS NULL OR NOT COALESCE(v_period."isLocked", false) THEN
    RAISE EXCEPTION 'H02_PAYROLL_PERIOD_MUST_BE_LOCKED' USING ERRCODE = '42501';
  END IF;

  IF v_period."projectId" IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(v_period."projectId", v_user_id, v_sv, v_proof) IS NOT TRUE
     OR public.uboq_verify_bound_actor_for_project(v_period."projectId", v_user_id, v_sv) IS NOT TRUE
     OR public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', v_period."employerId") IS NOT TRUE THEN
    RAISE EXCEPTION 'H02_PAYROLL_BATCH_DENIED' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'LINK_BATCH' AND v_batch.status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'H02_PAYMENT_BATCH_NOT_DRAFT' USING ERRCODE = 'P0001';
  END IF;
  IF p_action = 'RECONCILE_ROWS' AND v_batch.status = 'RELEASED' THEN
    RAISE EXCEPTION 'H02_PAYMENT_BATCH_REPLAY_DENIED' USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_pid := NULLIF(BTRIM(COALESCE(v_item->>'payrollId', '')), '');
    IF v_pid IS NULL THEN
      RAISE EXCEPTION 'H02_PAYROLL_ROW_ID_REQUIRED' USING ERRCODE = '22023';
    END IF;

    SELECT id, "payrollPeriodId", "paymentStatus", "paymentBatchId"
    INTO v_pay
    FROM public."Payroll"
    WHERE id = v_pid AND "payrollPeriodId" = v_period.id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'H02_PAYROLL_ROW_NOT_IN_PERIOD' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public."PaymentBatchRow" pbr
      WHERE pbr."paymentBatchId" = p_batch_id AND pbr."payrollId" = v_pid
    ) THEN
      RAISE EXCEPTION 'H02_PAYROLL_ROW_NOT_IN_BATCH' USING ERRCODE = '42501';
    END IF;

    IF p_action = 'LINK_BATCH' THEN
      IF COALESCE(v_pay."paymentStatus", '') NOT IN ('PENDING', 'UNPAID') THEN
        RAISE EXCEPTION 'H02_PAYROLL_ALREADY_SETTLED' USING ERRCODE = 'P0001';
      END IF;
      IF v_pay."paymentBatchId" IS NOT NULL THEN
        RAISE EXCEPTION 'H02_PAYROLL_ALREADY_BATCHED' USING ERRCODE = 'P0001';
      END IF;
      INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
      VALUES (txid_current(), 'phase9_settle_payroll_batch_rows', v_pid)
      ON CONFLICT (xid, target_id) DO NOTHING;

      UPDATE public."Payroll"
      SET "paymentBatchId" = p_batch_id, "updatedAt" = clock_timestamp()
      WHERE id = v_pid;

      DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = v_pid;
      v_updated := v_updated + 1;
    ELSE
      IF v_pay."paymentBatchId" IS DISTINCT FROM p_batch_id THEN
        RAISE EXCEPTION 'H02_PAYROLL_BATCH_MISMATCH' USING ERRCODE = '42501';
      END IF;
      IF COALESCE(v_pay."paymentStatus", '') NOT IN ('PENDING', 'UNPAID') THEN
        RAISE EXCEPTION 'H02_PAYMENT_BATCH_REPLAY_DENIED' USING ERRCODE = 'P0001';
      END IF;
      v_raw_status := UPPER(BTRIM(COALESCE(v_item->>'status', '')));
      IF v_raw_status NOT IN ('SUCCESSFUL', 'FAILED') THEN
        RAISE EXCEPTION 'H02_INVALID_RECONCILE_STATUS' USING ERRCODE = '22023';
      END IF;
      v_next_status := CASE WHEN v_raw_status = 'SUCCESSFUL' THEN 'PAID' ELSE 'FAILED' END;

      INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
      VALUES (txid_current(), 'phase9_settle_payroll_batch_rows', v_pid)
      ON CONFLICT (xid, target_id) DO NOTHING;

      UPDATE public."Payroll"
      SET "paymentStatus" = v_next_status,
          "transactionReference" = NULLIF(v_item->>'reference', ''),
          "updatedAt" = clock_timestamp()
      WHERE id = v_pid;

      DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = v_pid;
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('batchId', p_batch_id, 'action', p_action, 'updatedCount', v_updated);
END $function$;

ALTER FUNCTION public.phase9_settle_payroll_batch_rows(text, text, jsonb) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_settle_payroll_batch_rows(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_settle_payroll_batch_rows(text, text, jsonb) TO oserp_compat_app;

-- Hardened RPC 3 [M-01]: Stage-separated SubcontractPackage approval transition + approvedBy attribution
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

  -- Enforce distinct stage-level RBAC: canEditDraft may ONLY submit DRAFT -> FOR_REVIEW;
  -- advancing review stages or returning requires canReview/canRecommend/canReturnForCorrection/canApprove;
  -- final approval requires canApprove.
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
      "approvedBy" = CASE WHEN p_target_status = 'APPROVED' THEN v_user_id ELSE "approvedBy" END,
      "updatedAt" = clock_timestamp()
  WHERE id = p_package_id;

  DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_package_id;

  RETURN jsonb_build_object('id', p_package_id, 'status', p_target_status, 'isLocked', (p_target_status = 'APPROVED'), 'approvedBy', CASE WHEN p_target_status = 'APPROVED' THEN v_user_id ELSE NULL END);
END $function$;

ALTER FUNCTION public.phase9_transition_subcontract_package(text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_transition_subcontract_package(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_transition_subcontract_package(text, text) TO oserp_compat_app;

-- Hardened RPC 4 [L-02]: SOC Session Revocation with DB-enforced AuditLog insertion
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
  v_audit_id text;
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

  v_audit_id := 'socrev_' || pg_catalog.md5(v_actor || ':' || v_target || ':' || v_new_sv::text || ':' || pg_catalog.clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_actor, v_actor_role, 'SECURITY_OPERATIONS_CENTER', v_target,
    'SOC_SESSION_REVOCATION_RPC', v_target_rec.sv::text, v_new_sv::text, pg_catalog.left(v_reason, 500), pg_catalog.clock_timestamp()
  );

  RETURN pg_catalog.jsonb_build_object(
    'userId', v_target,
    'previousSessionVersion', v_target_rec.sv,
    'newSessionVersion', v_new_sv,
    'auditId', v_audit_id
  );
END;
$soc_revoke$;

ALTER FUNCTION public.phase9_soc_revoke_user_sessions(text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_soc_revoke_user_sessions(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_soc_revoke_user_sessions(text, text) TO oserp_compat_app;
