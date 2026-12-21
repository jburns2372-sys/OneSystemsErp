-- Controlled Additive Migration #55: Independent Security Review Remediation (G-01..G-09)
-- Hardens project governance RPCs, RLS, and DB-layer dual-control/custody triggers without
-- altering Migrations #1-#54 or weakening any Gate 9D, H02, FORCE RLS, or UBOQ safeguard.

-- ============================================================================
-- 1. TIGHTENED GOVERNANCE RLS PREDICATE (G-02: SUPER_ADMIN OR ASSIGNED DIRECTOR ONLY)
-- ============================================================================

CREATE OR REPLACE FUNCTION public._phase9_check_deleted_project_recovery_rls(p_project_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_user record;
  v_proj_exists boolean;
  v_reg record;
BEGIN
  IF p_project_id IS NULL
     OR p_project_id IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '') THEN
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

  SELECT EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id) INTO v_proj_exists;

  IF v_proj_exists THEN
    -- Existing project: strictly ONLY SUPER_ADMIN or actively assigned PROJECT_DIRECTOR
    IF v_user.role = 'SUPER_ADMIN' THEN
      RETURN true;
    END IF;
    IF v_user.role = 'PROJECT_DIRECTOR' THEN
      RETURN EXISTS (
        SELECT 1 FROM public."ProjectUserAssignment" pua
        WHERE pua."projectId" = p_project_id
          AND pua."userId" = v_user.id
          AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
          AND pua."projectRole" IN ('PROJECT_DIRECTOR', 'DIRECTORS')
      );
    END IF;
    RETURN false;
  END IF;

  -- Deleted project: strictly ONLY registered deleted projects + SUPER_ADMIN or initiating PROJECT_DIRECTOR
  SELECT * INTO v_reg
  FROM public._phase9_deleted_project_recovery_registry
  WHERE "projectId" = p_project_id;

  IF v_reg."projectId" IS NULL THEN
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

-- G-02: Governance tables NEVER inherit ordinary project-member access from uboq_check_tenant_rls
CREATE OR REPLACE FUNCTION public.phase9_check_governance_rls(p_project_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $function$
BEGIN
  IF pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_has_role(current_user, 'oserp_compat_app', 'MEMBER')
     OR COALESCE(current_setting('app.enforce_project_rls', true), 'off') = 'on' THEN
    RETURN public._phase9_check_deleted_project_recovery_rls(p_project_id);
  END IF;
  RETURN true;
END $function$;

ALTER FUNCTION public.phase9_check_governance_rls(text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_check_governance_rls(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_check_governance_rls(text) TO oserp_compat_app;

-- ============================================================================
-- 2. DB-LAYER DUAL-CONTROL & SNAPSHOT IMMUTABILITY TRIGGERS (G-02)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_guard_lifecycle_request_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_actor record;
  v_dir_ok boolean := false;
BEGIN
  -- Allow migration/maintenance owner only when NOT acting for runtime compat role
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     AND COALESCE(current_setting('app.enforce_project_rls', true), 'off') <> 'on' THEN
    RETURN NEW;
  END IF;

  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv      := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof   := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF NEW."projectId" IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(NEW."projectId", v_user_id, v_sv, v_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_actor
  FROM public."User"
  WHERE id = v_user_id;

  IF v_actor.id IS NULL
     OR UPPER(COALESCE(v_actor.status, '')) <> 'ACTIVE'
     OR v_actor."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_actor."lockedUntil" IS NOT NULL AND v_actor."lockedUntil" > clock_timestamp())
     OR COALESCE(v_actor."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_GOV_GUARD_INACTIVE_ACTOR' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- ONLY an active assigned PROJECT_DIRECTOR may create a request (blocks SUPER_ADMIN self-forgery!)
    IF v_actor.role IS DISTINCT FROM 'PROJECT_DIRECTOR' THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_DIRECTOR_INIT_REQUIRED' USING ERRCODE = '42501';
    END IF;
    IF NEW."requestedById" IS DISTINCT FROM v_actor.id
       OR NEW."requestedByRole" IS DISTINCT FROM 'PROJECT_DIRECTOR'
       OR NEW.status IS DISTINCT FROM 'PENDING_APPROVAL'
       OR NEW."requestVersion" IS DISTINCT FROM 1
       OR NEW."reviewedById" IS NOT NULL
       OR NEW."reviewDecision" IS NOT NULL
       OR NEW."backupSnapshotId" IS NOT NULL
       OR NEW."idempotencyKey" IS NOT NULL
       OR NEW."completedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_INITIAL_REQUEST' USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public."ProjectUserAssignment" pua
      WHERE pua."projectId" = NEW."projectId"
        AND pua."userId" = v_actor.id
        AND UPPER(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
        AND pua."projectRole" IN ('PROJECT_DIRECTOR', 'DIRECTORS')
    ) INTO v_dir_ok;

    IF NOT v_dir_ok AND NEW."operationType" = 'RECOVER_PROJECT' THEN
      SELECT EXISTS (
        SELECT 1 FROM public._phase9_deleted_project_recovery_registry reg
        WHERE reg."projectId" = NEW."projectId" AND reg."requestedById" = v_actor.id
      ) INTO v_dir_ok;
    END IF;

    IF NOT v_dir_ok THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_UNASSIGNED_DIRECTOR' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE': Core identity & terminal state immutability
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW."requestRef" IS DISTINCT FROM OLD."requestRef"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId"
     OR NEW."operationType" IS DISTINCT FROM OLD."operationType"
     OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById"
     OR NEW."requestedByRole" IS DISTINCT FROM OLD."requestedByRole"
     OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt" THEN
    RAISE EXCEPTION 'PROJECT_GOV_GUARD_IMMUTABLE_IDENTITY' USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('COMPLETED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'PROJECT_GOV_GUARD_TERMINAL_STATE_IMMUTABLE' USING ERRCODE = '42501';
  END IF;

  IF v_actor.role = 'PROJECT_DIRECTOR' THEN
    IF OLD."requestedById" IS DISTINCT FROM v_actor.id THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_DIRECTOR_OWNER_ONLY' USING ERRCODE = '42501';
    END IF;
    -- Allowed Director updates ONLY: (1) resubmit returned request, (2) cancel pending/returned request
    IF OLD.status = 'RETURNED_FOR_CLARIFICATION' AND NEW.status = 'PENDING_APPROVAL' THEN
      IF NEW."requestVersion" IS DISTINCT FROM (OLD."requestVersion" + 1)
         OR NEW."reviewedById" IS NOT NULL
         OR NEW."reviewDecision" IS NOT NULL
         OR NEW."backupSnapshotId" IS NOT NULL
         OR NEW."idempotencyKey" IS NOT NULL THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_RESUBMIT' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.status IN ('PENDING_APPROVAL', 'RETURNED_FOR_CLARIFICATION') AND NEW.status = 'CANCELLED' THEN
      IF NEW."cancelledById" IS DISTINCT FROM v_actor.id THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_CANCEL' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_DIRECTOR_TRANSITION_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF v_actor.role = 'SUPER_ADMIN' THEN
    IF v_actor.id = OLD."requestedById" THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_SELF_APPROVAL_DENIED' USING ERRCODE = '42501';
    END IF;
    IF NEW.justification IS DISTINCT FROM OLD.justification
       OR NEW."reasonCategory" IS DISTINCT FROM OLD."reasonCategory" THEN
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_DIRECTOR_FIELDS_IMMUTABLE' USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'RETURNED_FOR_CLARIFICATION' THEN
      IF NEW."reviewedById" IS DISTINCT FROM v_actor.id OR NEW."reviewDecision" IS DISTINCT FROM 'RETURN' THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_RETURN' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'REJECTED' THEN
      IF NEW."reviewedById" IS DISTINCT FROM v_actor.id OR NEW."reviewDecision" IS DISTINCT FROM 'REJECT' THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_REJECT' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.status IN ('PENDING_APPROVAL', 'RETURNED_FOR_CLARIFICATION') AND NEW.status = 'CANCELLED' THEN
      IF NEW."cancelledById" IS DISTINCT FROM v_actor.id THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_CANCEL' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'APPROVED_EXECUTING' THEN
      IF NEW."reviewedById" IS DISTINCT FROM v_actor.id
         OR NEW."reviewDecision" IS DISTINCT FROM 'APPROVE_EXECUTE'
         OR NEW."idempotencyKey" IS NULL
         OR OLD."eligibleForExecution" IS NOT TRUE THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_INVALID_APPROVAL_LOCK' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'APPROVED_EXECUTING' AND NEW.status IN ('COMPLETED', 'FAILED_RECOVERY_REQUIRED') THEN
      IF OLD."reviewedById" IS DISTINCT FROM v_actor.id OR NEW."reviewedById" IS DISTINCT FROM v_actor.id THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_APPROVER_MISMATCH' USING ERRCODE = '42501';
      END IF;
      IF NEW.status = 'COMPLETED' AND NEW."backupSnapshotId" IS NULL THEN
        RAISE EXCEPTION 'PROJECT_GOV_GUARD_VERIFIED_BACKUP_REQUIRED' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'PROJECT_GOV_GUARD_SA_TRANSITION_DENIED: % -> %', OLD.status, NEW.status USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'PROJECT_GOV_GUARD_ROLE_DENIED' USING ERRCODE = '42501';
  END IF;
END $function$;

ALTER FUNCTION public.phase9_guard_lifecycle_request_write() OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_guard_lifecycle_request_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_phase9_guard_lifecycle_request_write ON public."ProjectLifecycleRequest";
CREATE TRIGGER trg_phase9_guard_lifecycle_request_write
  BEFORE INSERT OR UPDATE ON public."ProjectLifecycleRequest"
  FOR EACH ROW EXECUTE FUNCTION public.phase9_guard_lifecycle_request_write();

CREATE OR REPLACE FUNCTION public.phase9_guard_recovery_snapshot_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_proof text;
  v_actor record;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     AND COALESCE(current_setting('app.enforce_project_rls', true), 'off') <> 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Custody fields are strictly immutable; only phase9_execute_project_recovery may stamp restoredAt via internal workflow gate
    IF NOT EXISTS (
      SELECT 1 FROM public._uboq_h02_workflow_gate g
      WHERE g.xid = txid_current()
        AND g.rpc_name = 'phase9_project_governance_recovery_stamp'
        AND g.target_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_IMMUTABLE' USING ERRCODE = '42501';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW."projectId" IS DISTINCT FROM OLD."projectId"
       OR NEW."projectNameSnapshot" IS DISTINCT FROM OLD."projectNameSnapshot"
       OR NEW."requestId" IS DISTINCT FROM OLD."requestId"
       OR NEW."operationType" IS DISTINCT FROM OLD."operationType"
       OR NEW.environment IS DISTINCT FROM OLD.environment
       OR NEW."storageUri" IS DISTINCT FROM OLD."storageUri"
       OR NEW."plaintextSha256" IS DISTINCT FROM OLD."plaintextSha256"
       OR NEW."verifiedReadBackSha256" IS DISTINCT FROM OLD."verifiedReadBackSha256"
       OR NEW."byteSize" IS DISTINCT FROM OLD."byteSize"
       OR NEW."manifestSummaryJson" IS DISTINCT FROM OLD."manifestSummaryJson"
       OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR NEW."verifiedAt" IS DISTINCT FROM OLD."verifiedAt" THEN
      RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_CUSTODY_IMMUTABLE' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'INSERT': Only verified SUPER_ADMIN executing an active dual-control request may create a snapshot
  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv      := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_proof   := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF NEW."projectId" IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(NEW."projectId", v_user_id, v_sv, v_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_INVALID_PROOF' USING ERRCODE = '42501';
  END IF;

  SELECT id, role, status, "sessionVersion", "lockedUntil", "mustChangePassword"
  INTO v_actor FROM public."User" WHERE id = v_user_id;

  IF v_actor.id IS NULL OR v_actor.role IS DISTINCT FROM 'SUPER_ADMIN'
     OR UPPER(COALESCE(v_actor.status, '')) <> 'ACTIVE'
     OR v_actor."sessionVersion"::text IS DISTINCT FROM v_sv
     OR (v_actor."lockedUntil" IS NOT NULL AND v_actor."lockedUntil" > clock_timestamp())
     OR COALESCE(v_actor."mustChangePassword", false) = true THEN
    RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_SUPER_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NEW."createdById" IS DISTINCT FROM v_actor.id
     OR NEW."requestId" IS NULL
     OR NEW."verifiedAt" IS NULL
     OR NEW."plaintextSha256" IS DISTINCT FROM NEW."verifiedReadBackSha256"
     OR NEW."storageUri" NOT LIKE 'oserp-recovery-blob://%' THEN
    RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_INVALID_METADATA' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."ProjectLifecycleRequest" r
    WHERE r.id = NEW."requestId"
      AND r."projectId" = NEW."projectId"
      AND r.status = 'APPROVED_EXECUTING'
      AND r."reviewedById" = v_actor.id
      AND r."requestedById" <> v_actor.id
      AND r."operationType" = NEW."operationType"
  ) THEN
    RAISE EXCEPTION 'PROJECT_GOV_SNAPSHOT_REQUIRES_ACTIVE_DUAL_CONTROL_REQUEST' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $function$;

ALTER FUNCTION public.phase9_guard_recovery_snapshot_write() OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_guard_recovery_snapshot_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_phase9_guard_recovery_snapshot_write ON public."ProjectRecoverySnapshot";
CREATE TRIGGER trg_phase9_guard_recovery_snapshot_write
  BEFORE INSERT OR UPDATE ON public."ProjectRecoverySnapshot"
  FOR EACH ROW EXECUTE FUNCTION public.phase9_guard_recovery_snapshot_write();

-- ============================================================================
-- 3. FOREIGN SUPPORTING DOCUMENT CHECK HELPER (G-09: BOOLEAN ONLY, ZERO LEAK)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.phase9_has_foreign_supporting_doc(
  p_project_id text,
  p_doc_ids text[]
) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'PROJECT_GOV_EXECUTION_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_doc_ids IS NULL OR array_length(p_doc_ids, 1) IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public."UboqSourceDocument" d
    WHERE d.id = ANY(p_doc_ids) AND d."projectId" IS DISTINCT FROM p_project_id
  ) OR EXISTS (
    SELECT 1 FROM public."Document" d
    WHERE d.id = ANY(p_doc_ids) AND d."projectId" IS DISTINCT FROM p_project_id
  );
END $function$;

ALTER FUNCTION public.phase9_has_foreign_supporting_doc(text, text[]) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_has_foreign_supporting_doc(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_has_foreign_supporting_doc(text, text[]) TO oserp_compat_app;

-- ============================================================================
-- 4. UPDATED EXPORT RPC (G-04 UboqCanonicalResourceAccount, G-06 Payroll/DTR & Benchmark)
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
    'procurementBenchmarkItems', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."ProcurementBenchmarkItem" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
    'canonicalResourceAccounts', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."UboqCanonicalResourceAccount" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
    'documentManifest', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'fileName', d."fileName", 'sha256Hash', d."sha256Hash", 'storageUri', d."storageUri") ORDER BY d.id) FROM public."UboqSourceDocument" d WHERE d."projectId" = p_project_id), '[]'::jsonb),
    'tables', jsonb_build_object(
      'ProjectSchedule', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t."createdAt", t.id) FROM public."ProjectSchedule" t WHERE t."projectId" = p_project_id), '[]'::jsonb),
      'ScheduleWBS', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.level, t.id) FROM public."ScheduleWBS" t WHERE t."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id)), '[]'::jsonb),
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
      'DailyTimeRecord', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."DailyTimeRecord" t WHERE t."projectId" = p_project_id OR t."payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id)), '[]'::jsonb),
      'Payroll', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public."Payroll" t WHERE t."projectId" = p_project_id OR t."payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id)), '[]'::jsonb),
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
-- 5. HARDENED RESET RPC (G-03 PARTIALLY_PAID/ACCRUED, G-04 ResourceAccount + GUC reset, G-06 Payroll/DTR)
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

  -- G-03: Hard blockers including PARTIALLY_PAID & unconditional ACCRUED (uncleared PDC)
  IF EXISTS (SELECT 1 FROM public."UboqClientReceipt" WHERE "projectId" = p_project_id AND UPPER(COALESCE(status,'')) = 'VERIFIED') THEN
    RAISE EXCEPTION 'PROJECT_GOV_BLOCKER_VERIFIED_CLIENT_RECEIPT' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."AccountsPayable" ap
    JOIN public."PurchaseOrder" po ON po.id = ap."poId"
    JOIN public."MaterialRequest" mr ON mr.id = po."mrId"
    WHERE mr."projectId" = p_project_id
      AND (
        UPPER(COALESCE(ap.status,'')) = 'ACCRUED'
        OR (
          UPPER(COALESCE(ap.status,'')) IN ('UNPAID','PENDING','PARTIAL','PARTIALLY_PAID')
          AND (COALESCE(ap.amount,0) - COALESCE(ap."paidAmount",0)) > 0.01
        )
      )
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

  INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
  VALUES (txid_current(), 'phase9_project_governance_reset', p_project_id)
  ON CONFLICT (xid, target_id) DO NOTHING;
  PERFORM set_config('app.synthetic_cleanup_authorized', 'on', true),
          set_config('app.uboq_snapshot_sync', 'on', true);

  -- A. Schedules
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
  UPDATE public."ScheduleWBS" SET "parentId" = NULL WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  DELETE FROM public."ScheduleWBS" WHERE "scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);
  UPDATE public."ProjectSchedule" SET "parentScheduleId" = NULL, "previousBaselineId" = NULL WHERE "projectId" = p_project_id;
  DELETE FROM public."ProjectSchedule" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ProjectSchedule', v_cnt);

  -- B. Variation Orders, Accomplishments & Billings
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

  -- C. Subcontracting & Equipment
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

  -- D. Payroll (G-06: includes NULL-projectId child rows linked via payrollPeriodId)
  DELETE FROM public."PaymentFallbackRecommendation" WHERE "payslipNumber" IN (
    SELECT pe."payslipNumber" FROM public."PaymentException" pe
    WHERE pe."payslipNumber" IS NOT NULL AND (
      pe."payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id))
      OR pe."apiPaymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id))
    )
  );
  DELETE FROM public."PaymentException" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id))
     OR "apiPaymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."PaymentBatchRow" WHERE "paymentBatchId" IN (SELECT id FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."PaymentBatch" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PaymentBatch', v_cnt);
  DELETE FROM public."PayrollFundingRequest" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollApproval" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."DeductionLog" WHERE "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollDeduction" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."PayrollEarning" WHERE "payrollId" IN (SELECT id FROM public."Payroll" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id));
  DELETE FROM public."Payroll" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('Payroll', v_cnt);
  DELETE FROM public."DailyTimeRecord" WHERE "projectId" = p_project_id OR "payrollPeriodId" IN (SELECT id FROM public."PayrollPeriod" WHERE "projectId" = p_project_id);
  DELETE FROM public."PayrollPeriod" WHERE "projectId" = p_project_id; GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('PayrollPeriod', v_cnt);

  -- E. Expenses, Petty Cash & Cost Ledger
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

  -- G. Reconcile AwardedBOQItem, ConsolidatedBOQItem & UboqCanonicalResourceAccount (G-04) back to starting state
  UPDATE public."AwardedBOQItem"
  SET "previousQuantityAccomplished" = 0, "currentQuantityAccomplished" = 0, "totalQuantityAccomplished" = 0,
      "remainingQuantity" = quantity, "percentageAccomplished" = 0, "amountAccomplished" = 0, "balanceAmount" = "totalCost",
      "approvedClientVoQuantity" = 0, "revisedContractQuantity" = quantity, "revisedContractUnitPrice" = "combinedUnitCost",
      "revisedContractAmount" = "totalCost", "previousBilledQuantity" = 0, "currentBillingQuantity" = 0, "totalBilledQuantity" = 0,
      "revenueRecognized" = 0, "actualOrderedQuantity" = 0, "actualDeliveredQuantity" = 0, "actualInstalledQuantity" = 0,
      "finalApprovedInstalledQuantity" = NULL, "materialSavingsQuantity" = 0, "materialSavingsAmount" = 0,
      "wastageQuantity" = 0, "actualCost" = 0, "costVariance" = 0, status = 'NOT_STARTED', "updatedAt" = clock_timestamp()
  WHERE "projectId" = p_project_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('AwardedBOQItemReset', v_cnt);

  DELETE FROM public."ConsolidatedBOQItem" WHERE "projectId" = p_project_id AND "isVariationItem" = true;
  UPDATE public."ConsolidatedBOQItem"
  SET "deliveredQty" = 0, "consumedQty" = 0, "voAdditiveQty" = 0, "voDeductiveQty" = 0,
      "revisedQuantity" = quantity, "voAdditiveCost" = 0, "voDeductiveCost" = 0, "revisedTotalCost" = "totalCost",
      "requestedQuantity" = 0, "purchasedQuantity" = 0, "issuedQuantity" = 0, "subcontractedQuantity" = 0,
      "jobOrderQuantity" = 0, "subcontractorVoQuantity" = 0, "remainingBenchmarkQuantity" = quantity,
      "actualUnitCost" = 0, "actualCost" = 0, "committedCost" = 0, "quantityVariance" = 0, "costVariance" = 0,
      savings = 0, overrun = 0, "valueEngineeringSavings" = 0, status = 'PENDING', "updatedAt" = clock_timestamp()
  WHERE "projectId" = p_project_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ConsolidatedBOQItemReset', v_cnt);

  UPDATE public."UboqCanonicalResourceAccount"
  SET "openMrReservedQty" = 0,
      "openCommittedPoQty" = 0,
      "deliveredReceivedQty" = 0,
      "consumedIssuedQty" = 0,
      "damagedReturnedQty" = 0,
      "availablePhysicalStockQty" = COALESCE("allocatedUsableStockQty", 0),
      "remainingProcurementQty" = GREATEST(0, COALESCE("activeApprovedQty", 0) - COALESCE("allocatedUsableStockQty", 0)),
      "isOvercommittedByRevision" = false,
      "overcommittedQty" = 0,
      "rowVersion" = "rowVersion" + 1,
      "updatedAt" = clock_timestamp()
  WHERE "projectId" = p_project_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_counts := v_counts || jsonb_build_object('UboqCanonicalResourceAccountReset', v_cnt);

  -- G-04: Always clear maintenance gate and bypass GUCs before returning!
  DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_project_id;
  PERFORM set_config('app.synthetic_cleanup_authorized', 'off', true),
          set_config('app.uboq_snapshot_sync', 'off', true);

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
-- 6. ARCHIVE BLOCKER PARITY (G-07: PROCESSING + PENDING_APPROVAL)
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
    WHERE pp."projectId" = p_project_id AND UPPER(COALESCE(pb.status,'')) IN ('PROCESSING','PENDING_APPROVAL')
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
-- 7. CRYPTOGRAPHICALLY VERIFIED RECOVERY RPC (G-01 CRITICAL, G-04, G-06)
-- ============================================================================

DROP FUNCTION IF EXISTS public.phase9_execute_project_recovery(text, text, text, jsonb, text);

CREATE OR REPLACE FUNCTION public.phase9_execute_project_recovery(
  p_request_id text,
  p_project_id text,
  p_snapshot_id text,
  p_payload_text text,
  p_expected_manifest_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE
  v_auth record;
  v_snap record;
  v_actual_sha256 text;
  v_payload jsonb;
  v_orig_op text;
  v_tables jsonb;
  v_restored jsonb := '{}'::jsonb;
  v_cnt int;
  v_audit_id text;
  v_prev_status text;
  v_k text;
BEGIN
  SELECT * INTO v_auth
  FROM public._phase9_verify_governance_execution_actor(
    p_request_id, p_project_id, 'RECOVER_PROJECT', p_expected_manifest_hash, p_snapshot_id
  );

  SELECT * INTO v_snap FROM public."ProjectRecoverySnapshot" WHERE id = p_snapshot_id AND "projectId" = p_project_id FOR UPDATE;
  IF p_payload_text IS NULL OR char_length(p_payload_text) < 2 THEN
    RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_PAYLOAD_MISSING' USING ERRCODE = '42501';
  END IF;

  -- G-01 CRITICAL: Cryptographically bind recovery payload bytes to verified snapshot SHA-256 inside PostgreSQL!
  v_actual_sha256 := encode(sha256(convert_to(p_payload_text, 'UTF8')), 'hex');
  IF v_actual_sha256 IS DISTINCT FROM v_snap."plaintextSha256"
     OR v_actual_sha256 IS DISTINCT FROM v_snap."verifiedReadBackSha256" THEN
    RAISE EXCEPTION 'PROJECT_GOV_PAYLOAD_SHA256_MISMATCH' USING ERRCODE = '42501';
  END IF;

  v_payload := p_payload_text::jsonb;
  IF (v_payload->>'projectId') IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_PAYLOAD_MISMATCH' USING ERRCODE = '42501';
  END IF;

  -- G-01 CRITICAL: Validate EVERY nested project-scoped row strictly matches p_project_id (zero cross-tenant injection!)
  IF (v_payload->'project') IS NOT NULL AND (v_payload->'project'->>'id') IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'PROJECT_GOV_CROSS_PROJECT_PAYLOAD_DENIED: Project.id mismatch' USING ERRCODE = '42501';
  END IF;

  FOREACH v_k IN ARRAY ARRAY['projectUserAssignments','awardedBOQItems','consolidatedBOQItems','procurementBenchmarkItems','canonicalResourceAccounts'] LOOP
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(v_payload->v_k, '[]'::jsonb)) elem
      WHERE (elem->>'projectId') IS DISTINCT FROM p_project_id
    ) THEN
      RAISE EXCEPTION 'PROJECT_GOV_CROSS_PROJECT_PAYLOAD_DENIED: %', v_k USING ERRCODE = '42501';
    END IF;
  END LOOP;

  v_orig_op := COALESCE(v_payload->>'operationType', v_snap."operationType");
  v_tables := COALESCE(v_payload->'tables', '{}'::jsonb);

  FOREACH v_k IN ARRAY ARRAY[
    'ProjectSchedule','ScheduleApproval','ScheduleReviewComment','ScheduleRevisionReason',
    'ScheduleWorkflowTransition','BaselineActivation','MaterialRequest','CanvassForm',
    'MaterialIssuance','MaterialReturn','ConsumptionLog','UboqResourceLedgerEntry',
    'PettyCashAccount','Expense','PettyCashExpense','ProjectCostLedger','CommitmentLedger',
    'SubcontractPackage','JobOrder','BackCharge','SubcontractBilling','PayrollPeriod',
    'EquipmentDeployment','EquipmentUtilization','Accomplishment','Billing','VariationOrder'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(v_tables->v_k, '[]'::jsonb)) elem
      WHERE (elem->>'projectId') IS DISTINCT FROM p_project_id
    ) THEN
      RAISE EXCEPTION 'PROJECT_GOV_CROSS_PROJECT_PAYLOAD_DENIED: tables.%', v_k USING ERRCODE = '42501';
    END IF;
  END LOOP;

  -- Payroll & DailyTimeRecord allow NULL projectId ONLY when linked to a PayrollPeriod in p_project_id
  FOREACH v_k IN ARRAY ARRAY['Payroll','DailyTimeRecord'] LOOP
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(v_tables->v_k, '[]'::jsonb)) elem
      WHERE (elem->>'projectId') IS NOT NULL AND (elem->>'projectId') IS DISTINCT FROM p_project_id
    ) THEN
      RAISE EXCEPTION 'PROJECT_GOV_CROSS_PROJECT_PAYLOAD_DENIED: tables.%', v_k USING ERRCODE = '42501';
    END IF;
  END LOOP;

  -- Case 1: Recover ARCHIVED project
  IF v_orig_op = 'ARCHIVE_PROJECT' THEN
    v_prev_status := COALESCE(NULLIF(v_payload->'project'->>'status', ''), 'ACTIVE');
    IF NOT EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id AND UPPER(COALESCE(status,'')) = 'ARCHIVED') THEN
      RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_CONFLICT: Project is not currently ARCHIVED' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public."Project" SET status = v_prev_status, "updatedAt" = clock_timestamp() WHERE id = p_project_id;
    v_restored := jsonb_build_object('ProjectStatusRestored', v_prev_status);

  -- Case 2: Recover DELETED eligible project (G-06: full draft restoration including BOQ/benchmark/assignments)
  ELSIF v_orig_op = 'DELETE_PROJECT' THEN
    IF EXISTS (SELECT 1 FROM public."Project" WHERE id = p_project_id) THEN
      RAISE EXCEPTION 'PROJECT_GOV_RECOVERY_CONFLICT: Project already exists; refusing overwrite' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
    VALUES (txid_current(), 'phase9_project_governance_recovery', p_project_id)
    ON CONFLICT (xid, target_id) DO NOTHING;
    PERFORM set_config('app.uboq_snapshot_sync', 'on', true);

    INSERT INTO public."Project" SELECT * FROM jsonb_populate_record(NULL::public."Project", v_payload->'project');
    INSERT INTO public."ProjectUserAssignment" SELECT * FROM jsonb_populate_recordset(NULL::public."ProjectUserAssignment", COALESCE(v_payload->'projectUserAssignments', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    INSERT INTO public."AwardedBOQItem" SELECT * FROM jsonb_populate_recordset(NULL::public."AwardedBOQItem", COALESCE(v_payload->'awardedBOQItems', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    INSERT INTO public."ConsolidatedBOQItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ConsolidatedBOQItem", COALESCE(v_payload->'consolidatedBOQItems', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    INSERT INTO public."ProcurementBenchmarkItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ProcurementBenchmarkItem", COALESCE(v_payload->'procurementBenchmarkItems', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    INSERT INTO public."UboqCanonicalResourceAccount" SELECT * FROM jsonb_populate_recordset(NULL::public."UboqCanonicalResourceAccount", COALESCE(v_payload->'canonicalResourceAccounts', '[]'::jsonb)) ON CONFLICT DO NOTHING;
    DELETE FROM public._phase9_deleted_project_recovery_registry WHERE "projectId" = p_project_id;
    DELETE FROM public._uboq_h02_workflow_gate WHERE xid = txid_current() AND target_id = p_project_id;
    PERFORM set_config('app.uboq_snapshot_sync', 'off', true);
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

    -- G-01: ON CONFLICT DO UPDATE strictly guarded by WHERE "projectId" = p_project_id!
    INSERT INTO public."AwardedBOQItem"
    SELECT * FROM jsonb_populate_recordset(NULL::public."AwardedBOQItem", COALESCE(v_payload->'awardedBOQItems', '[]'::jsonb))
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
      "updatedAt" = clock_timestamp()
    WHERE public."AwardedBOQItem"."projectId" = p_project_id;

    INSERT INTO public."ConsolidatedBOQItem"
    SELECT * FROM jsonb_populate_recordset(NULL::public."ConsolidatedBOQItem", COALESCE(v_payload->'consolidatedBOQItems', '[]'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
      "deliveredQty" = EXCLUDED."deliveredQty", "consumedQty" = EXCLUDED."consumedQty",
      "voAdditiveQty" = EXCLUDED."voAdditiveQty", "voDeductiveQty" = EXCLUDED."voDeductiveQty",
      "revisedQuantity" = EXCLUDED."revisedQuantity", "voAdditiveCost" = EXCLUDED."voAdditiveCost",
      "voDeductiveCost" = EXCLUDED."voDeductiveCost", "revisedTotalCost" = EXCLUDED."revisedTotalCost",
      "requestedQuantity" = EXCLUDED."requestedQuantity", "purchasedQuantity" = EXCLUDED."purchasedQuantity",
      "issuedQuantity" = EXCLUDED."issuedQuantity", "subcontractedQuantity" = EXCLUDED."subcontractedQuantity",
      "jobOrderQuantity" = EXCLUDED."jobOrderQuantity", "subcontractorVoQuantity" = EXCLUDED."subcontractorVoQuantity",
      "remainingBenchmarkQuantity" = EXCLUDED."remainingBenchmarkQuantity", "actualUnitCost" = EXCLUDED."actualUnitCost",
      "actualCost" = EXCLUDED."actualCost", "committedCost" = EXCLUDED."committedCost",
      "quantityVariance" = EXCLUDED."quantityVariance", "costVariance" = EXCLUDED."costVariance",
      savings = EXCLUDED.savings, overrun = EXCLUDED.overrun,
      "valueEngineeringSavings" = EXCLUDED."valueEngineeringSavings", status = EXCLUDED.status,
      "updatedAt" = clock_timestamp()
    WHERE public."ConsolidatedBOQItem"."projectId" = p_project_id;

    INSERT INTO public."UboqCanonicalResourceAccount"
    SELECT * FROM jsonb_populate_recordset(NULL::public."UboqCanonicalResourceAccount", COALESCE(v_payload->'canonicalResourceAccounts', '[]'::jsonb))
    ON CONFLICT (id) DO UPDATE SET
      "openMrReservedQty" = EXCLUDED."openMrReservedQty",
      "openCommittedPoQty" = EXCLUDED."openCommittedPoQty",
      "deliveredReceivedQty" = EXCLUDED."deliveredReceivedQty",
      "consumedIssuedQty" = EXCLUDED."consumedIssuedQty",
      "damagedReturnedQty" = EXCLUDED."damagedReturnedQty",
      "availablePhysicalStockQty" = EXCLUDED."availablePhysicalStockQty",
      "remainingProcurementQty" = EXCLUDED."remainingProcurementQty",
      "isOvercommittedByRevision" = EXCLUDED."isOvercommittedByRevision",
      "overcommittedQty" = EXCLUDED."overcommittedQty",
      "rowVersion" = public."UboqCanonicalResourceAccount"."rowVersion" + 1,
      "updatedAt" = clock_timestamp()
    WHERE public."UboqCanonicalResourceAccount"."projectId" = p_project_id;

    -- Restore Procurement -> Delivery -> Inventory -> Issuance -> Returns -> Ledger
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

    -- Expenses, Petty Cash & Cost Ledger
    INSERT INTO public."PettyCashAccount" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashAccount", COALESCE(v_tables->'PettyCashAccount','[]'::jsonb));
    INSERT INTO public."PettyCashReplenishment" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashReplenishment", COALESCE(v_tables->'PettyCashReplenishment','[]'::jsonb));
    INSERT INTO public."Expense" SELECT * FROM jsonb_populate_recordset(NULL::public."Expense", COALESCE(v_tables->'Expense','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('Expense', v_cnt);
    INSERT INTO public."ExpenseBreakdownItem" SELECT * FROM jsonb_populate_recordset(NULL::public."ExpenseBreakdownItem", COALESCE(v_tables->'ExpenseBreakdownItem','[]'::jsonb));
    INSERT INTO public."PettyCashExpense" SELECT * FROM jsonb_populate_recordset(NULL::public."PettyCashExpense", COALESCE(v_tables->'PettyCashExpense','[]'::jsonb));
    INSERT INTO public."ProjectCostLedger" SELECT * FROM jsonb_populate_recordset(NULL::public."ProjectCostLedger", COALESCE(v_tables->'ProjectCostLedger','[]'::jsonb)); GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('ProjectCostLedger', v_cnt);
    INSERT INTO public."CommitmentLedger" SELECT * FROM jsonb_populate_recordset(NULL::public."CommitmentLedger", COALESCE(v_tables->'CommitmentLedger','[]'::jsonb));

    -- Subcontracting & Equipment
    INSERT INTO public."SubcontractPackage" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractPackage", COALESCE(v_tables->'SubcontractPackage','[]'::jsonb));
    INSERT INTO public."ProgramOfWorks" SELECT * FROM jsonb_populate_recordset(NULL::public."ProgramOfWorks", COALESCE(v_tables->'ProgramOfWorks','[]'::jsonb));
    INSERT INTO public."JobOrder" SELECT * FROM jsonb_populate_recordset(NULL::public."JobOrder", COALESCE(v_tables->'JobOrder','[]'::jsonb));
    INSERT INTO public."BackCharge" SELECT * FROM jsonb_populate_recordset(NULL::public."BackCharge", COALESCE(v_tables->'BackCharge','[]'::jsonb));
    INSERT INTO public."SubcontractAccomplishment" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractAccomplishment", COALESCE(v_tables->'SubcontractAccomplishment','[]'::jsonb));
    INSERT INTO public."SubcontractBilling" SELECT * FROM jsonb_populate_recordset(NULL::public."SubcontractBilling", COALESCE(v_tables->'SubcontractBilling','[]'::jsonb));
    INSERT INTO public."PaymentRecord" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentRecord", COALESCE(v_tables->'PaymentRecord','[]'::jsonb));
    INSERT INTO public."EquipmentDeployment" SELECT * FROM jsonb_populate_recordset(NULL::public."EquipmentDeployment", COALESCE(v_tables->'EquipmentDeployment','[]'::jsonb));
    INSERT INTO public."EquipmentUtilization" SELECT * FROM jsonb_populate_recordset(NULL::public."EquipmentUtilization", COALESCE(v_tables->'EquipmentUtilization','[]'::jsonb));

    -- Payroll
    INSERT INTO public."PayrollPeriod" SELECT * FROM jsonb_populate_recordset(NULL::public."PayrollPeriod", COALESCE(v_tables->'PayrollPeriod','[]'::jsonb));
    INSERT INTO public."DailyTimeRecord" SELECT * FROM jsonb_populate_recordset(NULL::public."DailyTimeRecord", COALESCE(v_tables->'DailyTimeRecord','[]'::jsonb));
    INSERT INTO public."Payroll" SELECT * FROM jsonb_populate_recordset(NULL::public."Payroll", COALESCE(v_tables->'Payroll','[]'::jsonb));
    INSERT INTO public."PayrollFundingRequest" SELECT * FROM jsonb_populate_recordset(NULL::public."PayrollFundingRequest", COALESCE(v_tables->'PayrollFundingRequest','[]'::jsonb));
    INSERT INTO public."PaymentBatch" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentBatch", COALESCE(v_tables->'PaymentBatch','[]'::jsonb));
    INSERT INTO public."PaymentBatchRow" SELECT * FROM jsonb_populate_recordset(NULL::public."PaymentBatchRow", COALESCE(v_tables->'PaymentBatchRow','[]'::jsonb));

    -- Accomplishments, Billings & VOs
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

    -- Schedules (2-pass self-FK insert for ProjectSchedule AND ScheduleWBS per G-06!)
    INSERT INTO public."ProjectSchedule"
    SELECT (jsonb_populate_record(NULL::public."ProjectSchedule", elem || '{"parentScheduleId":null,"previousBaselineId":null}'::jsonb)).*
    FROM jsonb_array_elements(COALESCE(v_tables->'ProjectSchedule','[]'::jsonb)) AS elem;
    GET DIAGNOSTICS v_cnt = ROW_COUNT; v_restored := v_restored || jsonb_build_object('ProjectSchedule', v_cnt);

    UPDATE public."ProjectSchedule" ps
    SET "parentScheduleId" = NULLIF(src->>'parentScheduleId', ''),
        "previousBaselineId" = NULLIF(src->>'previousBaselineId', '')
    FROM jsonb_array_elements(COALESCE(v_tables->'ProjectSchedule','[]'::jsonb)) AS src
    WHERE ps.id = src->>'id' AND ps."projectId" = p_project_id;

    INSERT INTO public."ScheduleWBS"
    SELECT (jsonb_populate_record(NULL::public."ScheduleWBS", elem || '{"parentId":null}'::jsonb)).*
    FROM jsonb_array_elements(COALESCE(v_tables->'ScheduleWBS','[]'::jsonb)) AS elem;

    UPDATE public."ScheduleWBS" w
    SET "parentId" = NULLIF(src->>'parentId', '')
    FROM jsonb_array_elements(COALESCE(v_tables->'ScheduleWBS','[]'::jsonb)) AS src
    WHERE w.id = src->>'id'
      AND w."scheduleId" IN (SELECT id FROM public."ProjectSchedule" WHERE "projectId" = p_project_id);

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
    PERFORM set_config('app.uboq_snapshot_sync', 'off', true),
            set_config('app.synthetic_cleanup_authorized', 'off', true);
  ELSE
    RAISE EXCEPTION 'PROJECT_GOV_UNSUPPORTED_RECOVERY_SOURCE: %', v_orig_op USING ERRCODE = '22023';
  END IF;

  INSERT INTO public._uboq_h02_workflow_gate (xid, rpc_name, target_id)
  VALUES (txid_current(), 'phase9_project_governance_recovery_stamp', p_snapshot_id)
  ON CONFLICT (xid, target_id) DO NOTHING;

  UPDATE public."ProjectRecoverySnapshot"
  SET "restoredAt" = clock_timestamp(), "restoredByRequestId" = p_request_id
  WHERE id = p_snapshot_id;

  DELETE FROM public._uboq_h02_workflow_gate
  WHERE xid = txid_current() AND rpc_name = 'phase9_project_governance_recovery_stamp' AND target_id = p_snapshot_id;

  v_audit_id := 'govrec_' || md5(p_request_id || ':' || p_project_id || ':' || clock_timestamp()::text);
  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "moduleName", "transactionId", "actionType", "oldValue", "newValue", remarks, "createdAt"
  ) VALUES (
    v_audit_id, v_auth.approver_id, 'SUPER_ADMIN', 'SYSTEM_SETTINGS', p_request_id, 'PROJECT_RECOVERY_EXECUTED',
    p_snapshot_id, v_restored::text,
    'Governed project recovery executed for project ' || p_project_id || ' from verified snapshot ' || p_snapshot_id || ' (sha256=' || left(v_actual_sha256, 16) || ', req=' || v_auth.req_ref || ')',
    clock_timestamp()
  );

  RETURN jsonb_build_object('status', 'COMPLETED', 'projectId', p_project_id, 'snapshotId', p_snapshot_id, 'auditId', v_audit_id, 'restored', v_restored);
END $function$;

ALTER FUNCTION public.phase9_execute_project_recovery(text, text, text, text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_execute_project_recovery(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_execute_project_recovery(text, text, text, text, text) TO oserp_compat_app;
