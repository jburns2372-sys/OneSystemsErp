-- Controlled Additive Migration #54: Deleted-Project Recovery RLS Registry & Policy
-- Allows completing DELETE_PROJECT status updates and executing RECOVER_PROJECT on an
-- eligible deleted project without weakening uboq_check_tenant_rls on any existing table
-- and without RLS recursion on FORCE-RLS governance tables.

CREATE TABLE IF NOT EXISTS public._phase9_deleted_project_recovery_registry (
  "projectId"     text PRIMARY KEY,
  "requestedById" text NOT NULL,
  "snapshotId"    text NOT NULL,
  "deletedAt"     timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public._phase9_deleted_project_recovery_registry OWNER TO oserp_migrations_owner;
REVOKE ALL ON TABLE public._phase9_deleted_project_recovery_registry FROM PUBLIC;
REVOKE ALL ON TABLE public._phase9_deleted_project_recovery_registry FROM oserp_compat_app;

ALTER TABLE public._phase9_deleted_project_recovery_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public._phase9_deleted_project_recovery_registry FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_internal_migrations_owner_only ON public._phase9_deleted_project_recovery_registry;
CREATE POLICY rls_internal_migrations_owner_only
  ON public._phase9_deleted_project_recovery_registry
  FOR ALL
  TO oserp_migrations_owner
  USING (true)
  WITH CHECK (true);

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

  -- Strictly ONLY for deleted projects (active/archived projects must pass uboq_check_tenant_rls)
  IF EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_reg
  FROM public._phase9_deleted_project_recovery_registry
  WHERE "projectId" = p_project_id;

  IF v_reg."projectId" IS NULL THEN
    RETURN false;
  END IF;

  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv      := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof   := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF public.uboq_verify_signed_rls_proof(p_project_id, v_user_id, v_sv, v_proof) IS NOT TRUE THEN
    RETURN false;
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_user
  FROM public."User"
  WHERE id = v_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RETURN false;
  END IF;

  IF v_user.role = 'SUPER_ADMIN' THEN
    RETURN true;
  END IF;

  IF v_user.role = 'PROJECT_DIRECTOR' AND v_reg."requestedById" = v_user.id THEN
    RETURN true;
  END IF;

  RETURN false;
END $function$;

ALTER FUNCTION public._phase9_check_deleted_project_recovery_rls(text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public._phase9_check_deleted_project_recovery_rls(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._phase9_check_deleted_project_recovery_rls(text) TO oserp_compat_app;

-- SECURITY INVOKER wrapper preserves exact caller role semantics for uboq_check_tenant_rls!
CREATE OR REPLACE FUNCTION public.phase9_check_governance_rls(p_project_id text)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $function$
  SELECT public.uboq_check_tenant_rls(p_project_id)
      OR public._phase9_check_deleted_project_recovery_rls(p_project_id);
$function$;

ALTER FUNCTION public.phase9_check_governance_rls(text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_check_governance_rls(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_check_governance_rls(text) TO oserp_compat_app;

-- Update ONLY the two governance tables' restrictive tenant policy to use phase9_check_governance_rls
DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot"
  AS RESTRICTIVE FOR ALL
  USING (public.phase9_check_governance_rls("projectId"))
  WITH CHECK (public.phase9_check_governance_rls("projectId"));

DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest"
  AS RESTRICTIVE FOR ALL
  USING (public.phase9_check_governance_rls("projectId"))
  WITH CHECK (public.phase9_check_governance_rls("projectId"));

-- Update phase9_execute_project_delete to record deleted project in internal recovery registry
CREATE OR REPLACE FUNCTION public.phase9_execute_project_delete(
  p_request_id text,
  p_project_id text,
  p_expected_manifest_hash text,
  p_backup_snapshot_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_auth record;
  v_proj record;
  v_audit_id text;
BEGIN
  SELECT * INTO v_auth
  FROM public._phase9_verify_governance_execution_actor(
    p_request_id, p_project_id, 'DELETE_PROJECT', p_expected_manifest_hash, p_backup_snapshot_id
  );

  SELECT id, name, status, "uboqGovernanceEnabled" INTO v_proj FROM public."Project" WHERE id = p_project_id FOR UPDATE;
  IF v_proj.id IS NULL THEN
    RAISE EXCEPTION 'PROJECT_GOV_PROJECT_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  -- HARD PROTECTION CHECK: Never permanently purge protected contractual, financial, or immutable evidence
  IF COALESCE(v_proj."uboqGovernanceEnabled", false) = true
     OR EXISTS (SELECT 1 FROM public."UboqOperationalSnapshot" WHERE "projectId" = p_project_id AND status IN ('APPROVED','SUPERSEDED'))
     OR EXISTS (SELECT 1 FROM public."UboqSourceDocument" WHERE "projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."BaselineActivation" WHERE "projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."UboqClientReceipt" WHERE "projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."Billing" WHERE "projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."Expense" WHERE "projectId" = p_project_id AND UPPER(COALESCE(status,'')) IN ('APPROVED','PAID'))
     OR EXISTS (SELECT 1 FROM public."AccountsPayable" ap JOIN public."PurchaseOrder" po ON po.id = ap."poId" JOIN public."MaterialRequest" mr ON mr.id = po."mrId" WHERE mr."projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."PayrollPeriod" WHERE "projectId" = p_project_id AND (status <> 'DRAFT' OR "isLocked" = true))
     OR EXISTS (SELECT 1 FROM public."SubcontractBilling" WHERE "projectId" = p_project_id)
     OR EXISTS (SELECT 1 FROM public."PaymentBatch" pb JOIN public."PayrollPeriod" pp ON pp.id = pb."payrollPeriodId" WHERE pp."projectId" = p_project_id) THEN
    RAISE EXCEPTION 'PROJECT_DELETE_INELIGIBLE: Protected contractual, financial, or immutable records exist; use ARCHIVE_PROJECT instead'
      USING ERRCODE = '42501';
  END IF;

  -- Record deleted project in internal recovery registry BEFORE deleting Project row
  INSERT INTO public._phase9_deleted_project_recovery_registry ("projectId", "requestedById", "snapshotId", "deletedAt")
  VALUES (p_project_id, v_auth.req_by_id, p_backup_snapshot_id, clock_timestamp())
  ON CONFLICT ("projectId") DO UPDATE
  SET "requestedById" = EXCLUDED."requestedById",
      "snapshotId" = EXCLUDED."snapshotId",
      "deletedAt" = EXCLUDED."deletedAt";

  -- Detach shared / reusable master records BEFORE delete so ON DELETE CASCADE never destroys them!
  UPDATE public."Worker" SET "projectId" = NULL WHERE "projectId" = p_project_id;
  UPDATE public."DocumentTemplate" SET "projectId" = NULL WHERE "projectId" = p_project_id;
  UPDATE public."KnowledgeReference" SET "projectId" = NULL WHERE "projectId" = p_project_id;

  -- Clear RESTRICT child tables for draft/empty projects in exact order
  DELETE FROM public."ScheduleWorkflowTransition" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleApproval" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleReviewComment" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleRevisionReason" WHERE "projectId" = p_project_id;
  DELETE FROM public."FinancialDataWaiver" WHERE "projectId" = p_project_id;
  UPDATE public."ProjectSchedule" SET "parentScheduleId" = NULL, "previousBaselineId" = NULL WHERE "projectId" = p_project_id;
  DELETE FROM public."ProjectSchedule" WHERE "projectId" = p_project_id;
  DELETE FROM public."ProjectUserAssignment" WHERE "projectId" = p_project_id;
  DELETE FROM public."Project" WHERE id = p_project_id;

  v_audit_id := 'govdel_' || md5(p_request_id || ':' || p_project_id || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_auth.approver_id, 'SUPER_ADMIN', 'SYSTEM_SETTINGS', p_request_id, 'PROJECT_DELETED_EXECUTED',
    v_proj.name, 'DELETED',
    'Governed deletion of eligible project ' || p_project_id || ' (' || v_proj.name || ', req=' || v_auth.req_ref || ', backup=' || p_backup_snapshot_id || ')',
    clock_timestamp()
  );

  RETURN jsonb_build_object('status', 'COMPLETED', 'projectId', p_project_id, 'deletedProjectName', v_proj.name, 'auditId', v_audit_id);
END $function$;

ALTER FUNCTION public.phase9_execute_project_delete(text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_delete(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_delete(text, text, text, text) TO oserp_compat_app;
