-- Controlled Additive Migration #58: Section 62.18 V1.2 Neon Cloud BYPASSRLS Owner Compatibility
--
-- Root Cause Fixed (discovered during live Hosted Neon verification):
--   On local PG18, oserp_migrations_owner holds rolbypassrls = true. On Neon Cloud (both
--   Preview little-dust-61510840, Hosted Training bitter-wave-87411914, and Production),
--   Neon restricts BYPASSRLS exclusively to neondb_owner while oserp_migrations_owner has
--   rolbypassrls = false. Consequently, SECURITY DEFINER RPCs owned by oserp_migrations_owner
--   cannot read/write FORCE RLS tables (Subcontractor, SubcontractPackage, SubcontractorBOQItem,
--   ProgramOfWorks, _uboq_h02_workflow_gate) on Neon even after passing every HMAC/RBAC/SoD check.
--
-- Security Invariants Preserved 100%:
--   1. Ordinary runtime roles (oserp_compat_app, oserp_training_runtime_app, oserp_preview_runtime_app)
--      remain rolsuper=false, rolbypassrls=false with ZERO grants on _uboq_h02_workflow_gate.
--   2. Direct ordinary SQL INSERT/UPDATE on SubcontractPackage, ProgramOfWorks, and JobOrder
--      remains STRICTLY BLOCKED on UBOQ-governed projects.
--   3. Function ownership dynamically aligns with the BYPASSRLS migration owner on both local PG18
--      (oserp_migrations_owner) and Neon Cloud (neondb_owner), matching existing Neon-compatible RPCs
--      such as phase9_create_project_profile and phase9_transition_payroll_period.

CREATE OR REPLACE FUNCTION public.uboq_h02_guard_ordinary_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE j jsonb:=to_jsonb(NEW); old_j jsonb; p text; old_p text; parent_row record; expected_rpc text;
BEGIN
 IF public.company_payroll_runtime() THEN
  PERFORM public.company_payroll_guard(TG_TABLE_NAME,TG_OP,to_jsonb(OLD),to_jsonb(NEW));
  RETURN NEW;
 END IF;
 -- Narrowly scoped governed INSERT gates (only callable via SECURITY DEFINER RPCs owned by BYPASSRLS migration owner)
 IF TG_OP = 'INSERT' AND current_user IN ('oserp_migrations_owner', 'neondb_owner', 'postgres') THEN
  p := CASE
    WHEN TG_TABLE_NAME = 'ProgramOfWorks' THEN (SELECT "projectId" FROM public."SubcontractPackage" WHERE id = j->>'packageId')
    WHEN TG_TABLE_NAME IN ('SubcontractPackage','JobOrder','PayrollPeriod') THEN j->>'projectId'
    ELSE public.uboq_h02_payroll_child_project(j->>'projectId', j->>'payrollPeriodId')
  END;
  IF p IS NOT NULL AND EXISTS (
    SELECT 1 FROM public._uboq_h02_workflow_gate g
    WHERE g.xid = txid_current()
      AND g.rpc_name = 'phase9_project_governance_recovery'
      AND g.target_id = p
  ) THEN
   RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'SubcontractPackage' AND j->>'id' IS NOT NULL AND EXISTS (
    SELECT 1 FROM public._uboq_h02_workflow_gate g
    WHERE g.xid = txid_current()
      AND g.rpc_name = 'phase9_create_governed_subcontract_package'
      AND g.target_id = j->>'id'
  ) THEN
   RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'ProgramOfWorks' AND j->>'packageId' IS NOT NULL AND EXISTS (
    SELECT 1 FROM public._uboq_h02_workflow_gate g
    WHERE g.xid = txid_current()
      AND g.rpc_name = 'phase9_create_governed_subcontract_package'
      AND g.target_id = j->>'packageId'
  ) THEN
   RETURN NEW;
  END IF;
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
    -- Neon Cloud compatibility: assign SECURITY DEFINER functions to the BYPASSRLS owner (neondb_owner / CURRENT_USER)
    v_target_owner := current_user;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public._uboq_h02_workflow_gate TO %I', v_target_owner);
  END IF;

  EXECUTE format('ALTER FUNCTION public.uboq_h02_guard_ordinary_write() OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) OWNER TO %I', v_target_owner);
  EXECUTE format('ALTER FUNCTION public.phase9_transition_subcontract_package(text, text) OWNER TO %I', v_target_owner);
END $$;

REVOKE ALL ON FUNCTION public.uboq_h02_guard_ordinary_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) TO oserp_compat_app;
REVOKE ALL ON FUNCTION public.phase9_transition_subcontract_package(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_transition_subcontract_package(text, text) TO oserp_compat_app;
