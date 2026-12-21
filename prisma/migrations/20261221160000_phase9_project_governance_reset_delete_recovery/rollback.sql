-- Exact Rollback for Migration #53 (20261221160000_phase9_project_governance_reset_delete_recovery)
-- Drops the 7 project-governance RPCs and 2 governance tables, and restores exact
-- prior definitions of uboq_guard_payroll_delete() and uboq_h02_guard_ordinary_write().

DROP FUNCTION IF EXISTS public.phase9_execute_project_recovery(text, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.phase9_execute_project_archive(text, text, text, text);
DROP FUNCTION IF EXISTS public.phase9_execute_project_delete(text, text, text, text);
DROP FUNCTION IF EXISTS public.phase9_execute_project_transaction_reset(text, text, text, text);
DROP FUNCTION IF EXISTS public.phase9_export_project_recovery_payload(text, text, text);
DROP FUNCTION IF EXISTS public.phase9_list_project_recovery_snapshots(text, text, text, text);
DROP FUNCTION IF EXISTS public.phase9_list_project_lifecycle_requests(text, text, text);
DROP FUNCTION IF EXISTS public._phase9_verify_governance_execution_actor(text, text, text, text, text);

DROP TABLE IF EXISTS public."ProjectLifecycleRequest";
DROP TABLE IF EXISTS public."ProjectRecoverySnapshot";

CREATE OR REPLACE FUNCTION public.uboq_guard_payroll_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE period_row public."PayrollPeriod"%ROWTYPE; period_id text;
BEGIN
 IF public.company_payroll_runtime() THEN
  PERFORM public.company_payroll_guard(TG_TABLE_NAME,TG_OP,to_jsonb(OLD),to_jsonb(NEW));
  RETURN OLD;
 END IF;
 period_id:=CASE WHEN TG_TABLE_NAME='PayrollPeriod' THEN OLD.id ELSE to_jsonb(OLD)->>'payrollPeriodId' END;
 SELECT * INTO period_row FROM public."PayrollPeriod" WHERE id=period_id FOR UPDATE;
 IF period_row.id IS NULL OR period_row.status<>'DRAFT' OR period_row."isLocked" OR period_row."dateApproved" IS NOT NULL OR period_row."dateReleased" IS NOT NULL THEN
  RAISE EXCEPTION 'UBOQ_PAYROLL_DELETE_PROTECTED: only unlocked, unapproved DRAFT periods';
 END IF;
 IF TG_TABLE_NAME<>'PayrollPeriod' AND public.uboq_h02_payroll_child_project(to_jsonb(OLD)->>'projectId',period_id) IS DISTINCT FROM period_row."projectId" THEN RAISE EXCEPTION 'UBOQ_PAYROLL_CROSS_PROJECT_DENIED'; END IF;
 IF TG_TABLE_NAME='Payroll' AND upper(COALESCE(to_jsonb(OLD)->>'paymentStatus','')) NOT IN ('UNPAID','PENDING') THEN RAISE EXCEPTION 'UBOQ_PAYROLL_PAID_DELETE_DENIED'; END IF;
 RETURN OLD;
END $function$;

ALTER FUNCTION public.uboq_guard_payroll_delete() OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_guard_payroll_delete() FROM PUBLIC;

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
