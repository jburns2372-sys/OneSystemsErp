-- Controlled Additive Migration #53: Governed Project-Specific Reset, Deletion, Archive & Recovery Management
-- Replaces legacy unsafe system-wide Master Reset (which violated GATE9D_DIRECT_MUTATION_REJECTED)
-- with project-scoped, dual-control (PROJECT_DIRECTOR request + separate SUPER_ADMIN step-up approval),
-- encrypted-backup-verified, FORCE-RLS-protected maintenance governance.
-- Preserves all Gate 9D, H02, FORCE RLS, RBAC, PBAC, UBOQ protected-history, and SOC audit controls.

-- ============================================================================
-- 1. GOVERNANCE TABLES (FORCE RLS + PERMANENT HISTORY — NO DELETE GRANT)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public."ProjectRecoverySnapshot" (
  id                       text PRIMARY KEY,
  "projectId"              text NOT NULL,
  "projectNameSnapshot"    text NOT NULL,
  "requestId"              text,
  "operationType"          text NOT NULL CHECK ("operationType" IN ('RESET_TRANSACTIONS','DELETE_PROJECT','ARCHIVE_PROJECT','RECOVER_PROJECT')),
  environment              text NOT NULL,
  "storageUri"             text NOT NULL,
  "plaintextSha256"        text NOT NULL CHECK ("plaintextSha256" ~ '^[0-9a-f]{64}$'),
  "verifiedReadBackSha256" text NOT NULL CHECK ("verifiedReadBackSha256" ~ '^[0-9a-f]{64}$' AND "verifiedReadBackSha256" = "plaintextSha256"),
  "byteSize"               integer NOT NULL CHECK ("byteSize" > 0),
  "manifestSummaryJson"    jsonb NOT NULL DEFAULT '{}'::jsonb,
  "createdById"            text NOT NULL REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "createdAt"              timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedAt"             timestamp(3) without time zone NOT NULL,
  "restoredAt"             timestamp(3) without time zone,
  "restoredByRequestId"    text
);

CREATE INDEX IF NOT EXISTS "ProjectRecoverySnapshot_projectId_createdAt_idx"
  ON public."ProjectRecoverySnapshot" ("projectId", "createdAt" DESC);

CREATE TABLE IF NOT EXISTS public."ProjectLifecycleRequest" (
  id                         text PRIMARY KEY,
  "requestRef"               text NOT NULL UNIQUE,
  "projectId"                text NOT NULL,
  "projectNameSnapshot"      text NOT NULL,
  "environmentSnapshot"      text NOT NULL,
  "operationType"            text NOT NULL CHECK ("operationType" IN ('RESET_TRANSACTIONS','DELETE_PROJECT','ARCHIVE_PROJECT','RECOVER_PROJECT')),
  status                     text NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN (
    'PENDING_APPROVAL',
    'RETURNED_FOR_CLARIFICATION',
    'REJECTED',
    'APPROVED_EXECUTING',
    'COMPLETED',
    'FAILED_RECOVERY_REQUIRED',
    'CANCELLED'
  )),
  "reasonCategory"           text NOT NULL CHECK ("reasonCategory" IN (
    'DUPLICATE_PROJECT',
    'INCORRECT_CREATION',
    'TRAINING_RESET',
    'CANCELLED_PROJECT',
    'OTHER_JUSTIFIED'
  )),
  justification              text NOT NULL CHECK (char_length(BTRIM(justification)) >= 25),
  "supportingDocumentIds"    jsonb NOT NULL DEFAULT '[]'::jsonb,
  "requestedById"            text NOT NULL REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "requestedByName"          text NOT NULL,
  "requestedByRole"          text NOT NULL CHECK ("requestedByRole" = 'PROJECT_DIRECTOR'),
  "requestedAt"              timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "requestVersion"           integer NOT NULL DEFAULT 1 CHECK ("requestVersion" >= 1),
  "impactManifestJson"       jsonb NOT NULL DEFAULT '{}'::jsonb,
  "impactManifestHash"       text NOT NULL CHECK ("impactManifestHash" ~ '^[0-9a-f]{64}$'),
  "blockingDependenciesJson" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "eligibleForExecution"     boolean NOT NULL DEFAULT false,
  "targetRecoverySnapshotId" text REFERENCES public."ProjectRecoverySnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "reviewedById"             text REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "reviewedByName"           text,
  "reviewedAt"               timestamp(3) without time zone,
  "reviewDecision"           text CHECK ("reviewDecision" IS NULL OR "reviewDecision" IN ('APPROVE_EXECUTE','REJECT','RETURN')),
  "reviewComment"            text,
  "idempotencyKey"           text UNIQUE,
  "backupSnapshotId"         text REFERENCES public."ProjectRecoverySnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "executionReceiptJson"     jsonb,
  "failureDetails"           text,
  "completedAt"              timestamp(3) without time zone,
  "cancelledAt"              timestamp(3) without time zone,
  "cancelledById"            text REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "createdAt"                timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectLifecycleRequest_no_self_review_chk" CHECK ("reviewedById" IS NULL OR "reviewedById" <> "requestedById")
);

CREATE INDEX IF NOT EXISTS "ProjectLifecycleRequest_projectId_status_idx"
  ON public."ProjectLifecycleRequest" ("projectId", status, "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ProjectLifecycleRequest_status_createdAt_idx"
  ON public."ProjectLifecycleRequest" (status, "createdAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_plr_active_execution_per_project
  ON public."ProjectLifecycleRequest" ("projectId")
  WHERE status = 'APPROVED_EXECUTING';

ALTER TABLE public."ProjectRecoverySnapshot" OWNER TO oserp_migrations_owner;
ALTER TABLE public."ProjectLifecycleRequest" OWNER TO oserp_migrations_owner;

ALTER TABLE public."ProjectRecoverySnapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectRecoverySnapshot" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectLifecycleRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectLifecycleRequest" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_permissive_app_access ON public."ProjectRecoverySnapshot";
CREATE POLICY rls_permissive_app_access ON public."ProjectRecoverySnapshot"
  FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectRecoverySnapshot"
  AS RESTRICTIVE FOR ALL
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

DROP POLICY IF EXISTS rls_permissive_app_access ON public."ProjectLifecycleRequest";
CREATE POLICY rls_permissive_app_access ON public."ProjectLifecycleRequest"
  FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest";
CREATE POLICY rls_restrictive_tenant_scope ON public."ProjectLifecycleRequest"
  AS RESTRICTIVE FOR ALL
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

REVOKE ALL ON TABLE public."ProjectRecoverySnapshot" FROM PUBLIC;
REVOKE ALL ON TABLE public."ProjectLifecycleRequest" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectRecoverySnapshot" TO oserp_compat_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectLifecycleRequest" TO oserp_compat_app;

-- ============================================================================
-- 2. TIGHTLY GATED MAINTENANCE HOOKS IN EXISTING H02 TRIGGERS (ONLY VIA
--    _uboq_h02_workflow_gate + oserp_migrations_owner — ZERO WEAKENING FOR RUNTIME)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.uboq_guard_payroll_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  period_row public."PayrollPeriod"%ROWTYPE;
  period_id text;
BEGIN
  IF public.company_payroll_runtime() THEN
    PERFORM public.company_payroll_guard(TG_TABLE_NAME, TG_OP, to_jsonb(OLD), to_jsonb(NEW));
    RETURN OLD;
  END IF;

  period_id := CASE WHEN TG_TABLE_NAME = 'PayrollPeriod' THEN OLD.id ELSE to_jsonb(OLD)->>'payrollPeriodId' END;
  SELECT * INTO period_row FROM public."PayrollPeriod" WHERE id = period_id FOR UPDATE;

  -- Narrowly scoped governed project reset gate (only callable via phase9_execute_project_transaction_reset)
  IF current_user = 'oserp_migrations_owner'
     AND period_row."projectId" IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public._uboq_h02_workflow_gate g
       WHERE g.xid = txid_current()
         AND g.rpc_name = 'phase9_project_governance_reset'
         AND g.target_id = period_row."projectId"
     ) THEN
    RETURN OLD;
  END IF;

  IF period_row.id IS NULL OR period_row.status <> 'DRAFT' OR period_row."isLocked" OR period_row."dateApproved" IS NOT NULL OR period_row."dateReleased" IS NOT NULL THEN
    RAISE EXCEPTION 'UBOQ_PAYROLL_DELETE_PROTECTED: only unlocked, unapproved DRAFT periods';
  END IF;
  IF TG_TABLE_NAME <> 'PayrollPeriod' AND public.uboq_h02_payroll_child_project(to_jsonb(OLD)->>'projectId', period_id) IS DISTINCT FROM period_row."projectId" THEN
    RAISE EXCEPTION 'UBOQ_PAYROLL_CROSS_PROJECT_DENIED';
  END IF;
  IF TG_TABLE_NAME = 'Payroll' AND upper(COALESCE(to_jsonb(OLD)->>'paymentStatus', '')) NOT IN ('UNPAID', 'PENDING') THEN
    RAISE EXCEPTION 'UBOQ_PAYROLL_PAID_DELETE_DENIED';
  END IF;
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
 -- Narrowly scoped governed recovery INSERT gate (only callable via phase9_execute_project_recovery)
 IF TG_OP = 'INSERT' AND current_user = 'oserp_migrations_owner' THEN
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

-- ============================================================================
-- 3. INTERNAL DUAL-CONTROL VERIFICATION HELPER (PRIVATE TO oserp_migrations_owner)
-- ============================================================================

CREATE OR REPLACE FUNCTION public._phase9_verify_governance_execution_actor(
  p_request_id text,
  p_project_id text,
  p_expected_operation text,
  p_expected_manifest_hash text,
  p_require_backup_snapshot_id text
) RETURNS TABLE(approver_id text, approver_name text, req_ref text, req_by_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_approver record;
  v_req record;
  v_requester record;
  v_snap record;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'PROJECT_GOV_EXECUTION_DENIED' USING ERRCODE = '42501';
  END IF;

  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv      := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof   := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF p_project_id IS NULL OR p_project_id IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(p_project_id, v_user_id, v_sv, v_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_GOV_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  -- Approver MUST be an active real SUPER_ADMIN matching exact sessionVersion
  SELECT id, name, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_approver
  FROM public."User"
  WHERE id = v_user_id;

  IF v_approver.id IS NULL
     OR v_approver.role IS DISTINCT FROM 'SUPER_ADMIN'
     OR UPPER(COALESCE(v_approver.status, '')) <> 'ACTIVE'
     OR v_approver."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_approver."lockedUntil" IS NOT NULL AND v_approver."lockedUntil" > clock_timestamp())
     OR COALESCE(v_approver."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_GOV_SUPER_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Lock and validate governance request
  SELECT *
  INTO v_req
  FROM public."ProjectLifecycleRequest"
  WHERE id = p_request_id AND "projectId" = p_project_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'PROJECT_GOV_REQUEST_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  IF v_req.status IS DISTINCT FROM 'APPROVED_EXECUTING' THEN
    RAISE EXCEPTION 'PROJECT_GOV_INVALID_REQUEST_STATE: %', v_req.status USING ERRCODE = 'P0001';
  END IF;

  IF v_req."operationType" IS DISTINCT FROM p_expected_operation THEN
    RAISE EXCEPTION 'PROJECT_GOV_OPERATION_MISMATCH' USING ERRCODE = '42501';
  END IF;

  IF v_req."requestedById" = v_approver.id THEN
    RAISE EXCEPTION 'PROJECT_GOV_SELF_APPROVAL_DENIED' USING ERRCODE = '42501';
  END IF;

  IF p_expected_manifest_hash IS NOT NULL AND v_req."impactManifestHash" IS DISTINCT FROM p_expected_manifest_hash THEN
    RAISE EXCEPTION 'PROJECT_GOV_STALE_IMPACT_MANIFEST' USING ERRCODE = 'P0001';
  END IF;

  -- Requester must be an active PROJECT_DIRECTOR (and assigned to project unless already deleted for recovery)
  SELECT id, role, status INTO v_requester FROM public."User" WHERE id = v_req."requestedById";
  IF v_requester.id IS NULL OR v_requester.role IS DISTINCT FROM 'PROJECT_DIRECTOR' OR UPPER(COALESCE(v_requester.status, '')) <> 'ACTIVE' THEN
    RAISE EXCEPTION 'PROJECT_GOV_DIRECTOR_REQUESTER_INVALID' USING ERRCODE = '42501';
  END IF;

  IF p_expected_operation <> 'RECOVER_PROJECT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public."ProjectUserAssignment" pua
      WHERE pua."projectId" = p_project_id
        AND pua."userId" = v_req."requestedById"
        AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
        AND pua."projectRole" IN ('PROJECT_DIRECTOR', 'DIRECTORS')
    ) THEN
      RAISE EXCEPTION 'PROJECT_GOV_DIRECTOR_ASSIGNMENT_REQUIRED' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Verify mandatory encrypted backup snapshot when required
  IF p_require_backup_snapshot_id IS NOT NULL THEN
    SELECT * INTO v_snap FROM public."ProjectRecoverySnapshot"
    WHERE id = p_require_backup_snapshot_id AND "projectId" = p_project_id;
    IF v_snap.id IS NULL OR v_snap."verifiedAt" IS NULL OR v_snap."plaintextSha256" IS DISTINCT FROM v_snap."verifiedReadBackSha256" THEN
      RAISE EXCEPTION 'PROJECT_GOV_VERIFIED_BACKUP_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN QUERY SELECT v_approver.id, COALESCE(v_approver.name, v_approver.id), v_req."requestRef", v_req."requestedById";
END $function$;

ALTER FUNCTION public._phase9_verify_governance_execution_actor(text, text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public._phase9_verify_governance_execution_actor(text, text, text, text, text) FROM PUBLIC;

-- ============================================================================
-- 4. SIGNED QUEUE & SNAPSHOT DISCOVERY RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_list_project_lifecycle_requests(
  p_user_id text,
  p_session_version text,
  p_proof text
) RETURNS SETOF public."ProjectLifecycleRequest"
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user record;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'PROJECT_GOV_LIST_DENIED' USING ERRCODE = '42501';
  END IF;

  IF public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', p_user_id, p_session_version, p_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_GOV_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_user FROM public."User" WHERE id = p_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM p_session_version
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_GOV_INACTIVE_ACTOR' USING ERRCODE = '42501';
  END IF;

  IF v_user.role = 'SUPER_ADMIN' THEN
    RETURN QUERY
    SELECT r.* FROM public."ProjectLifecycleRequest" r
    ORDER BY r."createdAt" DESC;
    RETURN;
  END IF;

  IF v_user.role = 'PROJECT_DIRECTOR' THEN
    RETURN QUERY
    SELECT r.* FROM public."ProjectLifecycleRequest" r
    WHERE r."requestedById" = v_user.id
       OR EXISTS (
         SELECT 1 FROM public."ProjectUserAssignment" pua
         WHERE pua."projectId" = r."projectId"
           AND pua."userId" = v_user.id
           AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
           AND pua."projectRole" IN ('PROJECT_DIRECTOR', 'DIRECTORS')
       )
    ORDER BY r."createdAt" DESC;
    RETURN;
  END IF;

  RAISE EXCEPTION 'PROJECT_GOV_ROLE_DENIED' USING ERRCODE = '42501';
END $function$;

ALTER FUNCTION public.phase9_list_project_lifecycle_requests(text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_list_project_lifecycle_requests(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_list_project_lifecycle_requests(text, text, text) TO oserp_compat_app;

CREATE OR REPLACE FUNCTION public.phase9_list_project_recovery_snapshots(
  p_user_id text,
  p_session_version text,
  p_proof text,
  p_project_id text DEFAULT NULL
) RETURNS SETOF public."ProjectRecoverySnapshot"
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user record;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'PROJECT_GOV_LIST_DENIED' USING ERRCODE = '42501';
  END IF;

  IF public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', p_user_id, p_session_version, p_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_GOV_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_user FROM public."User" WHERE id = p_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR v_user."sessionVersion"::text IS DISTINCT FROM p_session_version
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp())
     OR COALESCE(v_user."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_GOV_INACTIVE_ACTOR' USING ERRCODE = '42501';
  END IF;

  IF v_user.role = 'SUPER_ADMIN' THEN
    RETURN QUERY
    SELECT s.* FROM public."ProjectRecoverySnapshot" s
    WHERE (p_project_id IS NULL OR s."projectId" = p_project_id)
    ORDER BY s."createdAt" DESC;
    RETURN;
  END IF;

  IF v_user.role = 'PROJECT_DIRECTOR' THEN
    RETURN QUERY
    SELECT s.* FROM public."ProjectRecoverySnapshot" s
    WHERE (p_project_id IS NULL OR s."projectId" = p_project_id)
      AND (
        EXISTS (
          SELECT 1 FROM public."ProjectUserAssignment" pua
          WHERE pua."projectId" = s."projectId"
            AND pua."userId" = v_user.id
            AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
            AND pua."projectRole" IN ('PROJECT_DIRECTOR', 'DIRECTORS')
        )
        OR EXISTS (
          SELECT 1 FROM public."ProjectLifecycleRequest" r
          WHERE r."projectId" = s."projectId" AND r."requestedById" = v_user.id
        )
      )
    ORDER BY s."createdAt" DESC;
    RETURN;
  END IF;

  RAISE EXCEPTION 'PROJECT_GOV_ROLE_DENIED' USING ERRCODE = '42501';
END $function$;

ALTER FUNCTION public.phase9_list_project_recovery_snapshots(text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_list_project_recovery_snapshots(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_list_project_recovery_snapshots(text, text, text, text) TO oserp_compat_app;

-- ============================================================================
-- 5. GOVERNED BACKUP PAYLOAD EXPORT RPC (PROJECT-SCOPED ONLY)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_export_project_recovery_payload(
  p_request_id text,
  p_project_id text,
  p_operation_type text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_auth record;
  v_payload jsonb;
BEGIN
  SELECT * INTO v_auth
  FROM public._phase9_verify_governance_execution_actor(p_request_id, p_project_id, p_operation_type, NULL, NULL);

  SELECT jsonb_build_object(
    'schemaVersion', 'OSERP_PROJECT_BACKUP_V1',
    'projectId', p_project_id,
    'operationType', p_operation_type,
    'exportedAt', clock_timestamp(),
    'project', (SELECT to_jsonb(t) FROM public."Project" t WHERE t.id = p_project_id),
    'projectUserAssignments', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ProjectUserAssignment" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
    'awardedBOQItems', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."AwardedBOQItem" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
    'consolidatedBOQItems', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ConsolidatedBOQItem" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
    'documentManifest', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'fileName', d."fileName", 'sha256Hash', d."sha256Hash", 'storageUri', d."storageUri") ORDER BY d.id) FROM public."UboqSourceDocument" d WHERE d."projectId" = p_project_id), '[]'::jsonb),
    'tables', jsonb_build_object(
      'ProjectSchedule', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t."createdAt", t.id) FROM public."ProjectSchedule" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ScheduleWBS', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleWBS" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ScheduleActivity', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleActivity" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ScheduleDependency', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleDependency" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ScheduleMilestone', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleMilestone" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ScheduleBOQAllocation', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleBOQAllocation" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ScheduleApproval', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleApproval" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ScheduleReviewComment', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleReviewComment" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ScheduleRevisionReason', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ScheduleRevisionReason" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ScheduleWorkflowTransition', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t."resultingRowVersion", t.id) FROM public."ScheduleWorkflowTransition" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'BaselineActivation', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."BaselineActivation" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'MaterialRequest', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."MaterialRequest" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'MaterialRequestItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."MaterialRequestItem" t WHERE t."mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'CanvassForm', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."CanvassForm" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'CanvassItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."CanvassItem" t WHERE t."canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'SupplierQuotation', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."SupplierQuotation" t WHERE t."canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'QuotationItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."QuotationItem" t WHERE t."quotationId" IN (SELECT id FROM public."SupplierQuotation" WHERE "canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'PurchaseOrder', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PurchaseOrder" t WHERE t."mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'PurchaseOrderItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PurchaseOrderItem" t WHERE t."poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'Delivery', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Delivery" t WHERE t."poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'DeliveryItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."DeliveryItem" t WHERE t."deliveryId" IN (SELECT id FROM public."Delivery" WHERE "poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)))), '[]'::jsonb),
      'AccountsPayable', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."AccountsPayable" t WHERE t."poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'MaterialIssuance', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."MaterialIssuance" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'IssuanceItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."IssuanceItem" t WHERE t."issuanceId" IN (SELECT id FROM public."MaterialIssuance" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'MaterialReturn', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."MaterialReturn" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ReturnItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ReturnItem" t WHERE t."returnId" IN (SELECT id FROM public."MaterialReturn" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'ConsumptionLog', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ConsumptionLog" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ConsumptionItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ConsumptionItem" t WHERE t."logId" IN (SELECT id FROM public."ConsumptionLog" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'UboqResourceLedgerEntry', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t."createdAt", t.id) FROM public."UboqResourceLedgerEntry" t WHERE t."projectId" = p_project_id AND t."eventType"::text NOT IN ('PRR_APPROVED','PRR_SUPERSEDED','OPENING_STOCK_ALLOCATED')), '[]'::jsonb)
    ) || jsonb_build_object(
      'PettyCashAccount', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PettyCashAccount" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'PettyCashReplenishment', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PettyCashReplenishment" t WHERE t."accountId" IN (SELECT id FROM public."PettyCashAccount" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'Expense', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Expense" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ExpenseBreakdownItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ExpenseBreakdownItem" t WHERE t."expenseId" IN (SELECT id FROM public."Expense" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'PettyCashExpense', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PettyCashExpense" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ProjectCostLedger', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ProjectCostLedger" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'CommitmentLedger', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."CommitmentLedger" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'SubcontractPackage', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."SubcontractPackage" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ProgramOfWorks', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ProgramOfWorks" t WHERE t."packageId" IN (SELECT id FROM public."SubcontractPackage" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'JobOrder', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."JobOrder" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'BackCharge', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."BackCharge" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'SubcontractAccomplishment', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."SubcontractAccomplishment" t WHERE t."packageId" IN (SELECT id FROM public."SubcontractPackage" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'SubcontractBilling', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."SubcontractBilling" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'PaymentRecord', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PaymentRecord" t WHERE t."billingId" IN (SELECT id FROM public."SubcontractBilling" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'PayrollPeriod', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PayrollPeriod" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'DailyTimeRecord', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."DailyTimeRecord" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'Payroll', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Payroll" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'PayrollFundingRequest', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PayrollFundingRequest" t WHERE t."payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'PaymentBatch', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PaymentBatch" t WHERE t."payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'PaymentBatchRow', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."PaymentBatchRow" t WHERE t."paymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'EquipmentDeployment', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."EquipmentDeployment" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'EquipmentUtilization', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."EquipmentUtilization" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'Accomplishment', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Accomplishment" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'AccomplishmentItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."AccomplishmentItem" t WHERE t."accomplishmentId" IN (SELECT id FROM public."Accomplishment" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'Inspection', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Inspection" t WHERE t."accomplishmentItemId" IN (SELECT id FROM public."AccomplishmentItem" WHERE "accomplishmentId" IN (SELECT id FROM public."Accomplishment" WHERE "projectId" = p_project_id))), '[]'::jsonb),
      'Billing', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Billing" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'BillingItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."BillingItem" t WHERE t."billingId" IN (SELECT id FROM public."Billing" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'BillingDeduction', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."BillingDeduction" t WHERE t."billingId" IN (SELECT id FROM public."Billing" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'VariationOrder', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."VariationOrder" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'VariationOrderItem', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."VariationOrderItem" t WHERE t."variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'VariationOrderApproval', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."VariationOrderApproval" t WHERE t."variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'VariationOrderDocument', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."VariationOrderDocument" t WHERE t."variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id)), '[]'::jsonb)
    )
  ) INTO v_payload;

  RETURN v_payload;
END $function$;

ALTER FUNCTION public.phase9_export_project_recovery_payload(text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_export_project_recovery_payload(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_export_project_recovery_payload(text, text, text) TO oserp_compat_app;

-- ============================================================================
-- 6. GOVERNED PROJECT TRANSACTION RESET RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_execute_project_transaction_reset(
  p_request_id text,
  p_project_id text,
  p_expected_manifest_hash text,
  p_backup_snapshot_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_auth record;
  v_proj record;
  v_cnt int;
  v_counts jsonb := '{}'::jsonb;
  v_audit_id text;
BEGIN
  SELECT * INTO v_auth
  FROM public._phase9_verify_governance_execution_actor(
    p_request_id, p_project_id, 'RESET_TRANSACTIONS', p_expected_manifest_hash, p_backup_snapshot_id
  );

  SELECT id, name, status INTO v_proj FROM public."Project" WHERE id = p_project_id FOR UPDATE;
  IF v_proj.id IS NULL THEN
    RAISE EXCEPTION 'PROJECT_GOV_PROJECT_NOT_FOUND' USING ERRCODE = '42501';
  END IF;
  IF UPPER(COALESCE(v_proj.status, '')) = 'ARCHIVED' THEN
    RAISE EXCEPTION 'PROJECT_GOV_PROJECT_ARCHIVED: Recover project before resetting transactions' USING ERRCODE = 'P0001';
  END IF;

  -- Re-check hard blockers inside serializable lock
  IF EXISTS (SELECT 1 FROM public."UboqClientReceipt" WHERE "projectId" = p_project_id AND UPPER(COALESCE(status,'')) = 'VERIFIED') THEN
    RAISE EXCEPTION 'PROJECT_GOV_BLOCKER_VERIFIED_CLIENT_RECEIPT' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."AccountsPayable" ap
    JOIN public."PurchaseOrder" po ON po.id = ap."poId"
    JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
    WHERE mr."projectId" = p_project_id
      AND UPPER(COALESCE(ap.status,'')) IN ('UNPAID','PENDING','PARTIAL')
      AND (COALESCE(ap.amount,0) - COALESCE(ap."paidAmount",0)) > 0.01
  ) THEN
    RAISE EXCEPTION 'PROJECT_GOV_BLOCKER_UNSETTLED_AP' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."PaymentBatch" pb
    JOIN public."PayrollPeriod" pp ON pp.id = pb."payrollPeriodId"
    WHERE pp."projectId" = p_project_id
      AND UPPER(COALESCE(pb.status,'')) IN ('PROCESSING','PENDING_APPROVAL')
  ) THEN
    RAISE EXCEPTION 'PROJECT_GOV_BLOCKER_INFLIGHT_PAYMENT_BATCH' USING ERRCODE = 'P0001';
  END IF;

  -- Narrowly authorize single-tx maintenance gate for ONLY p_project_id
  INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
  VALUES (txid_current(), 'phase9_project_governance_reset', p_project_id)
  ON CONFLICT (xid, target_id) DO NOTHING;
  PERFORM set_config('app.synthetic_cleanup_authorized', 'on', true),
          set_config('app.uboq_snapshot_sync', 'on', true);

  -- A. Schedules (Gate 9D tables in exact RESTRICT-safe FK order)
  DELETE FROM public."BaselineActivation" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('BaselineActivation', v_cnt);
  DELETE FROM public."FinancialDataWaiver" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleWorkflowTransition" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleApproval" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleReviewComment" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleRevisionReason" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleGenerationAudit" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleRevisionRequest" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleRecoveryPlan" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleDelayRecord" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleProgressUpdate" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."SchedulePOWMapping" WHERE "activityId" IN (SELECT id FROM public."ScheduleActivity" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id));
  DELETE FROM public."ScheduleBOQAllocation" WHERE "projectId" = p_project_id;
  DELETE FROM public."ScheduleMilestone" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleDependency" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleActivity" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleWBS" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  UPDATE public."ProjectSchedule" SET "parentScheduleId" = NULL, "previousBaselineId" = NULL WHERE "projectId" = p_project_id;
  DELETE FROM public."ProjectSchedule" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ProjectSchedule', v_cnt);

  -- B. Variation Orders, Accomplishments & Billings (never touching verified UboqClientReceipt)
  DELETE FROM public."VariationOrderDocument" WHERE "variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id);
  DELETE FROM public."VariationOrderApproval" WHERE "variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id);
  DELETE FROM public."VariationOrderItem" WHERE "variationOrderId" IN (SELECT id FROM public."VariationOrder" WHERE "projectId" = p_project_id);
  DELETE FROM public."VariationOrder" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('VariationOrder', v_cnt);

  DELETE FROM public."Payment" WHERE "billingId" IN (SELECT id FROM public."Billing" WHERE "projectId" = p_project_id);
  DELETE FROM public."BillingDeduction" WHERE "billingId" IN (SELECT id FROM public."Billing" WHERE "projectId" = p_project_id);
  DELETE FROM public."BillingItem" WHERE "billingId" IN (SELECT id FROM public."Billing" WHERE "projectId" = p_project_id);
  DELETE FROM public."Billing" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Billing', v_cnt);

  DELETE FROM public."Inspection" WHERE "accomplishmentItemId" IN (SELECT id FROM public."AccomplishmentItem" WHERE "accomplishmentId" IN (SELECT id FROM public."Accomplishment" WHERE "projectId" = p_project_id));
  DELETE FROM public."ProjectAccomplishmentAIFinding" WHERE "projectId" = p_project_id;
  DELETE FROM public."ProjectAccomplishmentFileVersion" WHERE "fileId" IN (SELECT id FROM public."ProjectAccomplishmentFile" WHERE "projectId" = p_project_id);
  DELETE FROM public."ProjectAccomplishmentFile" WHERE "projectId" = p_project_id;
  DELETE FROM public."AccomplishmentItem" WHERE "accomplishmentId" IN (SELECT id FROM public."Accomplishment" WHERE "projectId" = p_project_id);
  DELETE FROM public."Accomplishment" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Accomplishment', v_cnt);

  -- C. Subcontracting & Equipment project operations (preserving shared Subcontractor & Equipment masters)
  DELETE FROM public."PaymentRecord" WHERE "billingId" IN (SELECT id FROM public."SubcontractBilling" WHERE "projectId" = p_project_id);
  DELETE FROM public."SubcontractBilling" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('SubcontractBilling', v_cnt);
  DELETE FROM public."AccomplishmentRecord" WHERE "jobOrderId" IN (SELECT id FROM public."JobOrder" WHERE "projectId" = p_project_id);
  DELETE FROM public."SubcontractAccomplishment" WHERE "packageId" IN (SELECT id FROM public."SubcontractPackage" WHERE "projectId" = p_project_id);
  DELETE FROM public."BackCharge" WHERE "projectId" = p_project_id;
  DELETE FROM public."JobOrder" WHERE "projectId" = p_project_id;
  DELETE FROM public."ProgramOfWorks" WHERE "packageId" IN (SELECT id FROM public."SubcontractPackage" WHERE "projectId" = p_project_id);
  DELETE FROM public."FleetTrip" WHERE "projectId" = p_project_id;
  DELETE FROM public."Geofence" WHERE "projectId" = p_project_id;
  DELETE FROM public."SubcontractPackage" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('SubcontractPackage', v_cnt);

  DELETE FROM public."EquipmentUtilization" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('EquipmentUtilization', v_cnt);
  DELETE FROM public."EquipmentDeployment" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('EquipmentDeployment', v_cnt);

  -- D. Payroll (project-scoped ONLY; preserving shared Worker, PayrollBankAccount & Employer masters)
  DELETE FROM public."PaymentFallbackRecommendation" WHERE "payslipNumber" IN (
    SELECT pe."payslipNumber" FROM public."PaymentException" pe
    WHERE pe."payslipNumber" IS NOT NULL AND (
      pe."payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id)
      OR pe."apiPaymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id))
    )
  );
  DELETE FROM public."PaymentException" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id)
     OR "apiPaymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."PaymentBatchRow" WHERE "paymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PaymentBatch', v_cnt);
  DELETE FROM public."PayrollFundingRequest" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollApproval" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."DeductionLog" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollDeduction" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollEarning" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id);
  DELETE FROM public."Payroll" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Payroll', v_cnt);
  DELETE FROM public."DailyTimeRecord" WHERE "projectId" = p_project_id;
  DELETE FROM public."PayrollPeriod" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PayrollPeriod', v_cnt);

  -- E. Expenses, Petty Cash & Project Cost Ledger
  DELETE FROM public."PettyCashExpense" WHERE "projectId" = p_project_id;
  DELETE FROM public."PettyCashReplenishment" WHERE "accountId" IN (SELECT id FROM public."PettyCashAccount" WHERE "projectId" = p_project_id);
  DELETE FROM public."PettyCashAccount" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PettyCashAccount', v_cnt);
  DELETE FROM public."ExpenseApprovalLog" WHERE "expenseId" IN (SELECT id FROM public."Expense" WHERE "projectId" = p_project_id);
  DELETE FROM public."ExpenseAIValidation" WHERE "expenseId" IN (SELECT id FROM public."Expense" WHERE "projectId" = p_project_id);
  DELETE FROM public."ExpenseProofFile" WHERE "expenseId" IN (SELECT id FROM public."Expense" WHERE "projectId" = p_project_id);
  DELETE FROM public."ExpenseBreakdownItem" WHERE "expenseId" IN (SELECT id FROM public."Expense" WHERE "projectId" = p_project_id);
  DELETE FROM public."Expense" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Expense', v_cnt);
  DELETE FROM public."ProjectCostLedger" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ProjectCostLedger', v_cnt);
  DELETE FROM public."CommitmentLedger" WHERE "projectId" = p_project_id;

  -- F. Procurement, Delivery, Inventory, Issuance, Returns & Transactional UBOQ Ledger
  DELETE FROM public."ReturnItem" WHERE "returnId" IN (SELECT id FROM public."MaterialReturn" WHERE "projectId" = p_project_id);
  DELETE FROM public."MaterialReturn" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('MaterialReturn', v_cnt);
  DELETE FROM public."IssuanceItem" WHERE "issuanceId" IN (SELECT id FROM public."MaterialIssuance" WHERE "projectId" = p_project_id);
  DELETE FROM public."MaterialIssuance" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('MaterialIssuance', v_cnt);
  DELETE FROM public."ConsumptionItem" WHERE "logId" IN (SELECT id FROM public."ConsumptionLog" WHERE "projectId" = p_project_id);
  DELETE FROM public."ConsumptionLog" WHERE "projectId" = p_project_id;
  DELETE FROM public."AccountsPayable" WHERE "poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('AccountsPayable', v_cnt);
  DELETE FROM public."DeliveryItem" WHERE "deliveryId" IN (SELECT id FROM public."Delivery" WHERE "poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)));
  DELETE FROM public."Delivery" WHERE "poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Delivery', v_cnt);
  DELETE FROM public."PurchaseOrderItem" WHERE "poId" IN (SELECT id FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id));
  DELETE FROM public."PurchaseOrder" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PurchaseOrder', v_cnt);
  DELETE FROM public."QuotationItem" WHERE "quotationId" IN (SELECT id FROM public."SupplierQuotation" WHERE "canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id));
  DELETE FROM public."SupplierQuotation" WHERE "canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id);
  DELETE FROM public."CanvassItem" WHERE "canvassFormId" IN (SELECT id FROM public."CanvassForm" WHERE "projectId" = p_project_id);
  DELETE FROM public."CanvassForm" WHERE "projectId" = p_project_id;
  DELETE FROM public."MaterialRequestItem" WHERE "mrId" IN (SELECT id FROM public."MaterialRequest" WHERE "projectId" = p_project_id);
  DELETE FROM public."MaterialRequest" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('MaterialRequest', v_cnt);
  DELETE FROM public."UboqStockLotEvidence" WHERE "projectId" = p_project_id;
  DELETE FROM public."UboqResourceLedgerEntry" WHERE "projectId" = p_project_id AND "eventType"::text NOT IN ('PRR_APPROVED','PRR_SUPERSEDED','OPENING_STOCK_ALLOCATED'); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('UboqResourceLedgerEntry', v_cnt);

  -- G. Reconcile derived AwardedBOQItem & ConsolidatedBOQItem balances back to approved starting state (preserving base BOQ & benchmark!)
  UPDATE public."AwardedBOQItem"
  SET "previousQuantityAccomplished" = 0,
      "currentQuantityAccomplished" = 0,
      "totalQuantityAccomplished" = 0,
      "remainingQuantity" = quantity,
      "percentageAccomplished" = 0,
      "amountAccomplished" = 0,
      "balanceAmount" = "totalCost",
      "approvedClientVoQuantity" = 0,
      "revisedContractQuantity" = quantity,
      "revisedContractUnitPrice" = "combinedUnitCost",
      "revisedContractAmount" = "totalCost",
      "previousBilledQuantity" = 0,
      "currentBillingQuantity" = 0,
      "totalBilledQuantity" = 0,
      "revenueRecognized" = 0,
      "actualOrderedQuantity" = 0,
      "actualDeliveredQuantity" = 0,
      "actualInstalledQuantity" = 0,
      "finalApprovedInstalledQuantity" = NULL,
      "materialSavingsQuantity" = 0,
      "materialSavingsAmount" = 0,
      "wastageQuantity" = 0,
      "actualCost" = 0,
      "costVariance" = 0,
      status = 'NOT_STARTED',
      "updatedAt" = clock_timestamp()
  WHERE "projectId" = p_project_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('AwardedBOQItemReset', v_cnt);

  DELETE FROM public."ConsolidatedBOQItem" WHERE "projectId" = p_project_id AND "isVariationItem" = true;
  UPDATE public."ConsolidatedBOQItem"
  SET "deliveredQty" = 0,
      "consumedQty" = 0,
      "voAdditiveQty" = 0,
      "voDeductiveQty" = 0,
      "revisedQuantity" = quantity,
      "voAdditiveCost" = 0,
      "voDeductiveCost" = 0,
      "revisedTotalCost" = "totalCost",
      "requestedQuantity" = 0,
      "purchasedQuantity" = 0,
      "issuedQuantity" = 0,
      "subcontractedQuantity" = 0,
      "jobOrderQuantity" = 0,
      "subcontractorVoQuantity" = 0,
      "remainingBenchmarkQuantity" = quantity,
      "actualUnitCost" = 0,
      "actualCost" = 0,
      "committedCost" = 0,
      "quantityVariance" = 0,
      "costVariance" = 0,
      "savings" = 0,
      "overrun" = 0,
      "valueEngineeringSavings" = 0,
      status = 'PENDING',
      "updatedAt" = clock_timestamp()
  WHERE "projectId" = p_project_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('ConsolidatedBOQItemReset', v_cnt);

  DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_project_id;

  v_audit_id := 'govrst_' || md5(p_request_id || ':' || p_project_id || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_auth.approver_id, 'SUPER_ADMIN', 'SYSTEM_SETTINGS', p_request_id, 'PROJECT_TRANSACTIONS_RESET_EXECUTED',
    p_expected_manifest_hash, v_counts::text,
    'Governed project transaction reset executed for project ' || p_project_id || ' (req=' || v_auth.req_ref || ', backup=' || p_backup_snapshot_id || ')',
    clock_timestamp()
  );

  RETURN jsonb_build_object('status', 'COMPLETED', 'projectId', p_project_id, 'auditId', v_audit_id, 'counts', v_counts);
END $function$;

ALTER FUNCTION public.phase9_execute_project_transaction_reset(text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_transaction_reset(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_transaction_reset(text, text, text, text) TO oserp_compat_app;

-- ============================================================================
-- 7. GOVERNED ELIGIBLE PROJECT DELETION RPC (STRICTLY BLOCKS PROTECTED RECORDS)
-- ============================================================================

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

-- ============================================================================
-- 8. GOVERNED PROJECT ARCHIVE RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_execute_project_archive(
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
    p_request_id, p_project_id, 'ARCHIVE_PROJECT', p_expected_manifest_hash, p_backup_snapshot_id
  );

  SELECT id, name, status INTO v_proj FROM public."Project" WHERE id = p_project_id FOR UPDATE;
  IF v_proj.id IS NULL THEN
    RAISE EXCEPTION 'PROJECT_GOV_PROJECT_NOT_FOUND' USING ERRCODE = '42501';
  END IF;
  IF UPPER(COALESCE(v_proj.status, '')) = 'ARCHIVED' THEN
    RAISE EXCEPTION 'PROJECT_ALREADY_ARCHIVED' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."PaymentBatch" pb
    JOIN public."PayrollPeriod" pp ON pp.id = pb."payrollPeriodId"
    WHERE pp."projectId" = p_project_id AND UPPER(COALESCE(pb.status,'')) = 'PROCESSING'
  ) THEN
    RAISE EXCEPTION 'PROJECT_GOV_BLOCKER_INFLIGHT_PAYMENT_BATCH' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public."Project"
  SET status = 'ARCHIVED', "updatedAt" = clock_timestamp()
  WHERE id = p_project_id;

  v_audit_id := 'govarc_' || md5(p_request_id || ':' || p_project_id || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_auth.approver_id, 'SUPER_ADMIN', 'SYSTEM_SETTINGS', p_request_id, 'PROJECT_ARCHIVED_EXECUTED',
    v_proj.status, 'ARCHIVED',
    'Governed archive executed for project ' || p_project_id || ' (' || v_proj.name || ', req=' || v_auth.req_ref || ', backup=' || p_backup_snapshot_id || ')',
    clock_timestamp()
  );

  RETURN jsonb_build_object('status', 'COMPLETED', 'projectId', p_project_id, 'previousStatus', v_proj.status, 'newStatus', 'ARCHIVED', 'auditId', v_audit_id);
END $function$;

ALTER FUNCTION public.phase9_execute_project_archive(text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_archive(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_archive(text, text, text, text) TO oserp_compat_app;

-- ============================================================================
-- 9. GOVERNED PROJECT RECOVERY RPC (ATOMIC, PROJECT-SCOPED, NO OVERWRITE)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_execute_project_recovery(
  p_request_id text,
  p_project_id text,
  p_snapshot_id text,
  p_payload_jsonb jsonb,
  p_expected_manifest_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_auth record;
  v_snap record;
  v_orig_op text;
  v_tables jsonb;
  v_restored jsonb := '{}'::jsonb;
  v_cnt int;
  v_audit_id text;
  v_prev_status text;
BEGIN
  SELECT * INTO v_auth
  FROM public._phase9_verify_governance_execution_actor(
    p_request_id, p_project_id, 'RECOVER_PROJECT', p_expected_manifest_hash, p_snapshot_id
  );

  SELECT * INTO v_snap FROM public."ProjectRecoverySnapshot" WHERE id = p_snapshot_id AND "projectId" = p_project_id FOR UPDATE;
  IF p_payload_jsonb IS NULL OR (p_payload_jsonb->>'projectId') IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_PAYLOAD_MISMATCH' USING ERRCODE = '42501';
  END IF;

  v_orig_op := COALESCE(p_payload_jsonb->>'operationType', v_snap."operationType");
  v_tables := COALESCE(p_payload_jsonb->'tables', '{}'::jsonb);

  -- Case 1: Recover ARCHIVED project
  IF v_orig_op = 'ARCHIVE_PROJECT' THEN
    v_prev_status := COALESCE(NULLIF(p_payload_jsonb->'project'->>'status', ''), 'ACTIVE');
    IF NOT EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id AND UPPER(COALESCE(status,'')) = 'ARCHIVED') THEN
      RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_CONFLICT: Project is not currently ARCHIVED' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public."Project" SET status = v_prev_status, "updatedAt" = clock_timestamp() WHERE id = p_project_id;
    v_restored := jsonb_build_object('ProjectStatusRestored', v_prev_status);

  -- Case 2: Recover DELETED eligible project
  ELSIF v_orig_op = 'DELETE_PROJECT' THEN
    IF EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id) THEN
      RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_CONFLICT: Project already exists; refusing overwrite' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public."Project" SELECT * FROM jsonb_populate_record(NULL::public."Project", p_payload_jsonb->'project');
    INSERT INTO public."ProjectUserAssignment" SELECT * FROM jsonb_populate_recordset(NULL::public."ProjectUserAssignment", COALESCE(p_payload_jsonb->'projectUserAssignments', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    v_restored := jsonb_build_object('ProjectRestored', 1);

  -- Case 3: Recover RESET_TRANSACTIONS project (refuse to overwrite subsequent transactions!)
  ELSIF v_orig_op = 'RESET_TRANSACTIONS' THEN
    PERFORM 1 FROM public."Project" WHERE id = p_project_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public."MaterialRequest" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."Expense" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."ProjectCostLedger" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."Accomplishment" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."Billing" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."PayrollPeriod" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."SubcontractPackage" WHERE "projectId" = p_project_id)
       OR EXISTS (SELECT 1 FROM public."VariationOrder" WHERE "projectId" = p_project_id) THEN
      RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_CONFLICT: Subsequent transactions exist on project; refusing overwrite' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
    VALUES (txid_current(), 'phase9_project_governance_recovery', p_project_id)
    ON CONFLICT (xid, target_id) DO NOTHING;
    PERFORM set_config('app.uboq_snapshot_sync', 'on', true);

    -- Restore AwardedBOQItem derived columns
    INSERT INTO public."AwardedBOQItem"
    SELECT * FROM jsonb_populate_recordset(NULL::public."AwardedBOQItem", COALESCE(p_payload_jsonb->'awardedBOQItems', '[]'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
      "previousQuantityAccomplished" = EXCLUDED."previousQuantityAccomplished",
      "currentQuantityAccomplished" = EXCLUDED."currentQuantityAccomplished",
      "totalQuantityAccomplished" = EXCLUDED."totalQuantityAccomplished",
      "remainingQuantity" = EXCLUDED."remainingQuantity",
      "percentageAccomplished" = EXCLUDED."percentageAccomplished",
      "amountAccomplished" = EXCLUDED."amountAccomplished",
      "balanceAmount" = EXCLUDED."balanceAmount",
      "approvedClientVoQuantity" = EXCLUDED."approvedClientVoQuantity",
      "revisedContractQuantity" = EXCLUDED."revisedContractQuantity",
      "revisedContractUnitPrice" = EXCLUDED."revisedContractUnitPrice",
      "revisedContractAmount" = EXCLUDED."revisedContractAmount",
      "previousBilledQuantity" = EXCLUDED."previousBilledQuantity",
      "currentBillingQuantity" = EXCLUDED."currentBillingQuantity",
      "totalBilledQuantity" = EXCLUDED."totalBilledQuantity",
      "revenueRecognized" = EXCLUDED."revenueRecognized",
      "actualOrderedQuantity" = EXCLUDED."actualOrderedQuantity",
      "actualDeliveredQuantity" = EXCLUDED."actualDeliveredQuantity",
      "actualInstalledQuantity" = EXCLUDED."actualInstalledQuantity",
      "finalApprovedInstalledQuantity" = EXCLUDED."finalApprovedInstalledQuantity",
      "materialSavingsQuantity" = EXCLUDED."materialSavingsQuantity",
      "materialSavingsAmount" = EXCLUDED."materialSavingsAmount",
      "wastageQuantity" = EXCLUDED."wastageQuantity",
      "actualCost" = EXCLUDED."actualCost",
      "costVariance" = EXCLUDED."costVariance",
      status = EXCLUDED.status,
      "updatedAt" = clock_timestamp();

    -- Restore ConsolidatedBOQItem derived columns + any deleted VO items
    INSERT INTO public."ConsolidatedBOQItem"
    SELECT * FROM jsonb_populate_recordset(NULL::public."ConsolidatedBOQItem", COALESCE(p_payload_jsonb->'consolidatedBOQItems', '[]'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
      "deliveredQty" = EXCLUDED."deliveredQty",
      "consumedQty" = EXCLUDED."consumedQty",
      "voAdditiveQty" = EXCLUDED."voAdditiveQty",
      "voDeductiveQty" = EXCLUDED."voDeductiveQty",
      "revisedQuantity" = EXCLUDED."revisedQuantity",
      "voAdditiveCost" = EXCLUDED."voAdditiveCost",
      "voDeductiveCost" = EXCLUDED."voDeductiveCost",
      "revisedTotalCost" = EXCLUDED."revisedTotalCost",
      "requestedQuantity" = EXCLUDED."requestedQuantity",
      "purchasedQuantity" = EXCLUDED."purchasedQuantity",
      "issuedQuantity" = EXCLUDED."issuedQuantity",
      "subcontractedQuantity" = EXCLUDED."subcontractedQuantity",
      "jobOrderQuantity" = EXCLUDED."jobOrderQuantity",
      "subcontractorVoQuantity" = EXCLUDED."subcontractorVoQuantity",
      "remainingBenchmarkQuantity" = EXCLUDED."remainingBenchmarkQuantity",
      "actualUnitCost" = EXCLUDED."actualUnitCost",
      "actualCost" = EXCLUDED."actualCost",
      "committedCost" = EXCLUDED."committedCost",
      "quantityVariance" = EXCLUDED."quantityVariance",
      "costVariance" = EXCLUDED."costVariance",
      "savings" = EXCLUDED."savings",
      "overrun" = EXCLUDED."overrun",
      "valueEngineeringSavings" = EXCLUDED."valueEngineeringSavings",
      status = EXCLUDED.status,
      "updatedAt" = clock_timestamp();

    -- Restore Procurement -> Delivery -> Inventory -> Issuance -> Returns -> Ledger in exact parent-before-child order
    INSERT INTO public."MaterialRequest" SELECT * FROM jsonb_populate_recordset(NULL::public."MaterialRequest", COALESCE(v_tables->'MaterialRequest','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('MaterialRequest', v_cnt);
    INSERT INTO public."MaterialRequestItem" SELECT * FROM jsonb_populate_recordset(NULL::public."MaterialRequestItem", COALESCE(v_tables->'MaterialRequestItem','[]'::jsonb));
    INSERT INTO public."CanvassForm" SELECT * FROM jsonb_populate_recordset(NULL::public."CanvassForm", COALESCE(v_tables->'CanvassForm','[]'::jsonb));
    INSERT INTO public."CanvassItem" SELECT * FROM jsonb_populate_recordset(NULL::public."CanvassItem", COALESCE(v_tables->'CanvassItem','[]'::jsonb));
    INSERT INTO public."SupplierQuotation" SELECT * FROM jsonb_populate_recordset(NULL::public."SupplierQuotation", COALESCE(v_tables->'SupplierQuotation','[]'::jsonb));
    INSERT INTO public."QuotationItem" SELECT * FROM jsonb_populate_recordset(NULL::public."QuotationItem", COALESCE(v_tables->'QuotationItem','[]'::jsonb));
    INSERT INTO public."PurchaseOrder" SELECT * FROM jsonb_populate_recordset(NULL::public."PurchaseOrder", COALESCE(v_tables->'PurchaseOrder','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('PurchaseOrder', v_cnt);
    INSERT INTO public."PurchaseOrderItem" SELECT * FROM jsonb_populate_recordset(NULL::public."PurchaseOrderItem", COALESCE(v_tables->'PurchaseOrderItem','[]'::jsonb));
    INSERT INTO public."Delivery" SELECT * FROM jsonb_populate_recordset(NULL::public."Delivery", COALESCE(v_tables->'Delivery','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('Delivery', v_cnt);
    INSERT INTO public."DeliveryItem" SELECT * FROM jsonb_populate_recordset(NULL::public."DeliveryItem", COALESCE(v_tables->'DeliveryItem','[]'::jsonb));
    INSERT INTO public."AccountsPayable" SELECT * FROM jsonb_populate_recordset(NULL::public."AccountsPayable", COALESCE(v_tables->'AccountsPayable','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('AccountsPayable', v_cnt);
    INSERT INTO public."MaterialIssuance" SELECT * FROM jsonb_populate_recordset(NULL::public."MaterialIssuance", COALESCE(v_tables->'MaterialIssuance','[]'::jsonb));
    INSERT INTO public."IssuanceItem" SELECT * FROM jsonb_populate_recordset(NULL::public."IssuanceItem", COALESCE(v_tables->'IssuanceItem','[]'::jsonb));
    INSERT INTO public."MaterialReturn" SELECT * FROM jsonb_populate_recordset(NULL::public."MaterialReturn", COALESCE(v_tables->'MaterialReturn','[]'::jsonb));
    INSERT INTO public."ReturnItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ReturnItem", COALESCE(v_tables->'ReturnItem','[]'::jsonb));
    INSERT INTO public."ConsumptionLog" SELECT * FROM jsonb_populate_recordset(NULL::public."ConsumptionLog", COALESCE(v_tables->'ConsumptionLog','[]'::jsonb));
    INSERT INTO public."ConsumptionItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ConsumptionItem", COALESCE(v_tables->'ConsumptionItem','[]'::jsonb));
    INSERT INTO public."UboqResourceLedgerEntry" SELECT * FROM jsonb_populate_recordset(NULL::public."UboqResourceLedgerEntry", COALESCE(v_tables->'UboqResourceLedgerEntry','[]'::jsonb)) ON CONFLICT DO NOTHING;

    -- Restore Expenses, Petty Cash & Cost Ledger
    INSERT INTO public."PettyCashAccount" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashAccount", COALESCE(v_tables->'PettyCashAccount','[]'::jsonb));
    INSERT INTO public."PettyCashReplenishment" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashReplenishment", COALESCE(v_tables->'PettyCashReplenishment','[]'::jsonb));
    INSERT INTO public."Expense" SELECT * FROM jsonb_populate_recordset(NULL::public."Expense", COALESCE(v_tables->'Expense','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('Expense', v_cnt);
    INSERT INTO public."ExpenseBreakdownItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ExpenseBreakdownItem", COALESCE(v_tables->'ExpenseBreakdownItem','[]'::jsonb));
    INSERT INTO public."PettyCashExpense" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashExpense", COALESCE(v_tables->'PettyCashExpense','[]'::jsonb));
    INSERT INTO public."ProjectCostLedger" SELECT * FROM jsonb_populate_recordset(NULL::public."ProjectCostLedger", COALESCE(v_tables->'ProjectCostLedger','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('ProjectCostLedger', v_cnt);
    INSERT INTO public."CommitmentLedger" SELECT * FROM jsonb_populate_recordset(NULL::public."CommitmentLedger", COALESCE(v_tables->'CommitmentLedger','[]'::jsonb));

    -- Restore Subcontracting & Equipment
    INSERT INTO public."SubcontractPackage" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractPackage", COALESCE(v_tables->'SubcontractPackage','[]'::jsonb));
    INSERT INTO public."ProgramOfWorks" SELECT * FROM jsonb_populate_recordset(NULL::public."ProgramOfWorks", COALESCE(v_tables->'ProgramOfWorks','[]'::jsonb));
    INSERT INTO public."JobOrder" SELECT * FROM jsonb_populate_recordset(NULL::public."JobOrder", COALESCE(v_tables->'JobOrder','[]'::jsonb));
    INSERT INTO public."BackCharge" SELECT * FROM jsonb_populate_recordset(NULL::public."BackCharge", COALESCE(v_tables->'BackCharge','[]'::jsonb));
    INSERT INTO public."SubcontractAccomplishment" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractAccomplishment", COALESCE(v_tables->'SubcontractAccomplishment','[]'::jsonb));
    INSERT INTO public."SubcontractBilling" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractBilling", COALESCE(v_tables->'SubcontractBilling','[]'::jsonb));
    INSERT INTO public."PaymentRecord" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentRecord", COALESCE(v_tables->'PaymentRecord','[]'::jsonb));
    INSERT INTO public."EquipmentDeployment" SELECT * FROM jsonb_populate_recordset(NULL::public."EquipmentDeployment", COALESCE(v_tables->'EquipmentDeployment','[]'::jsonb));
    INSERT INTO public."EquipmentUtilization" SELECT * FROM jsonb_populate_recordset(NULL::public."EquipmentUtilization", COALESCE(v_tables->'EquipmentUtilization','[]'::jsonb));

    -- Restore Payroll
    INSERT INTO public."PayrollPeriod" SELECT * FROM jsonb_populate_recordset(NULL::public."PayrollPeriod", COALESCE(v_tables->'PayrollPeriod','[]'::jsonb));
    INSERT INTO public."DailyTimeRecord" SELECT * FROM jsonb_populate_recordset(NULL::public."DailyTimeRecord", COALESCE(v_tables->'DailyTimeRecord','[]'::jsonb));
    INSERT INTO public."Payroll" SELECT * FROM jsonb_populate_recordset(NULL::public."Payroll", COALESCE(v_tables->'Payroll','[]'::jsonb));
    INSERT INTO public."PayrollFundingRequest" SELECT * FROM jsonb_populate_recordset(NULL::public."PayrollFundingRequest", COALESCE(v_tables->'PayrollFundingRequest','[]'::jsonb));
    INSERT INTO public."PaymentBatch" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentBatch", COALESCE(v_tables->'PaymentBatch','[]'::jsonb));
    INSERT INTO public."PaymentBatchRow" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentBatchRow", COALESCE(v_tables->'PaymentBatchRow','[]'::jsonb));

    -- Restore Accomplishments, Billings & VOs
    INSERT INTO public."Accomplishment" SELECT * FROM jsonb_populate_recordset(NULL::public."Accomplishment", COALESCE(v_tables->'Accomplishment','[]'::jsonb));
    INSERT INTO public."AccomplishmentItem" SELECT * FROM jsonb_populate_recordset(NULL::public."AccomplishmentItem", COALESCE(v_tables->'AccomplishmentItem','[]'::jsonb));
    INSERT INTO public."Inspection" SELECT * FROM jsonb_populate_recordset(NULL::public."Inspection", COALESCE(v_tables->'Inspection','[]'::jsonb));
    INSERT INTO public."Billing" SELECT * FROM jsonb_populate_recordset(NULL::public."Billing", COALESCE(v_tables->'Billing','[]'::jsonb));
    INSERT INTO public."BillingItem" SELECT * FROM jsonb_populate_recordset(NULL::public."BillingItem", COALESCE(v_tables->'BillingItem','[]'::jsonb));
    INSERT INTO public."BillingDeduction" SELECT * FROM jsonb_populate_recordset(NULL::public."BillingDeduction", COALESCE(v_tables->'BillingDeduction','[]'::jsonb));
    INSERT INTO public."VariationOrder" SELECT * FROM jsonb_populate_recordset(NULL::public."VariationOrder", COALESCE(v_tables->'VariationOrder','[]'::jsonb));
    INSERT INTO public."VariationOrderItem" SELECT * FROM jsonb_populate_recordset(NULL::public."VariationOrderItem", COALESCE(v_tables->'VariationOrderItem','[]'::jsonb));
    INSERT INTO public."VariationOrderApproval" SELECT * FROM jsonb_populate_recordset(NULL::public."VariationOrderApproval", COALESCE(v_tables->'VariationOrderApproval','[]'::jsonb));
    INSERT INTO public."VariationOrderDocument" SELECT * FROM jsonb_populate_recordset(NULL::public."VariationOrderDocument", COALESCE(v_tables->'VariationOrderDocument','[]'::jsonb));

    -- Restore Schedules (2-pass self-FK insert for parentScheduleId / previousBaselineId)
    INSERT INTO public."ProjectSchedule"
    SELECT (jsonb_populate_record(NULL::public."ProjectSchedule", elem || '{"parentScheduleId":null,"previousBaselineId":null}'::jsonb)).*
    FROM jsonb_array_elements(COALESCE(v_tables->'ProjectSchedule','[]'::jsonb)) AS elem;
    GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('ProjectSchedule', v_cnt);

    UPDATE public."ProjectSchedule" ps
    SET "parentScheduleId" = NULLIF(src->>'parentScheduleId', ''),
        "previousBaselineId" = NULLIF(src->>'previousBaselineId', '')
    FROM jsonb_array_elements(COALESCE(v_tables->'ProjectSchedule','[]'::jsonb)) AS src
    WHERE ps.id = src->>'id' AND ps."projectId" = p_project_id;

    INSERT INTO public."ScheduleWBS" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleWBS", COALESCE(v_tables->'ScheduleWBS','[]'::jsonb));
    INSERT INTO public."ScheduleActivity" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleActivity", COALESCE(v_tables->'ScheduleActivity','[]'::jsonb));
    INSERT INTO public."ScheduleDependency" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleDependency", COALESCE(v_tables->'ScheduleDependency','[]'::jsonb));
    INSERT INTO public."ScheduleMilestone" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleMilestone", COALESCE(v_tables->'ScheduleMilestone','[]'::jsonb));
    INSERT INTO public."ScheduleBOQAllocation" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleBOQAllocation", COALESCE(v_tables->'ScheduleBOQAllocation','[]'::jsonb));
    INSERT INTO public."ScheduleApproval" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleApproval", COALESCE(v_tables->'ScheduleApproval','[]'::jsonb));
    INSERT INTO public."ScheduleReviewComment" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleReviewComment", COALESCE(v_tables->'ScheduleReviewComment','[]'::jsonb));
    INSERT INTO public."ScheduleRevisionReason" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleRevisionReason", COALESCE(v_tables->'ScheduleRevisionReason','[]'::jsonb));
    INSERT INTO public."ScheduleWorkflowTransition" SELECT * FROM jsonb_populate_recordset(NULL::public."ScheduleWorkflowTransition", COALESCE(v_tables->'ScheduleWorkflowTransition','[]'::jsonb));
    INSERT INTO public."BaselineActivation" SELECT * FROM jsonb_populate_recordset(NULL::public."BaselineActivation", COALESCE(v_tables->'BaselineActivation','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('BaselineActivation', v_cnt);

    DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_project_id;
  ELSE
    RAISE EXCEPTION 'PROJECT_GOV_UNSUPPORTED_RECOVERY_SOURCE: %', v_orig_op USING ERRCODE = '22023';
  END IF;

  UPDATE public."ProjectRecoverySnapshot"
  SET "restoredAt" = clock_timestamp(), "restoredByRequestId" = p_request_id
  WHERE id = p_snapshot_id;

  v_audit_id := 'govrec_' || md5(p_request_id || ':' || p_project_id || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_auth.approver_id, 'SUPER_ADMIN', 'SYSTEM_SETTINGS', p_request_id, 'PROJECT_RECOVERY_EXECUTED',
    p_snapshot_id, v_restored::text,
    'Governed project recovery executed for project ' || p_project_id || ' from snapshot ' || p_snapshot_id || ' (req=' || v_auth.req_ref || ')',
    clock_timestamp()
  );

  RETURN jsonb_build_object('status', 'COMPLETED', 'projectId', p_project_id, 'snapshotId', p_snapshot_id, 'auditId', v_audit_id, 'restored', v_restored);
END $function$;

ALTER FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_recovery(text, text, text, jsonb, text) TO oserp_compat_app;
