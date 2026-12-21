-- Rollback for Controlled Additive Migration #54

DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot"
  AS RESTRICTIVE FOR ALL
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest"
  AS RESTRICTIVE FOR ALL
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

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

  UPDATE public."Worker" SET "projectId" = NULL WHERE "projectId" = p_project_id;
  UPDATE public."DocumentTemplate" SET "projectId" = NULL WHERE "projectId" = p_project_id;
  UPDATE public."KnowledgeReference" SET "projectId" = NULL WHERE "projectId" = p_project_id;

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

DROP FUNCTION IF EXISTS public.phase9_check_governance_rls(text);
DROP FUNCTION IF EXISTS public._phase9_check_deleted_project_recovery_rls(text);
DROP TABLE IF EXISTS public._phase9_deleted_project_recovery_registry;
