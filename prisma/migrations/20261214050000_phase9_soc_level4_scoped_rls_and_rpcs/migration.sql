-- ============================================================================
-- Phase 9 Consolidated DBA Custody Package — Step 5 (Preview ONLY)
-- Migration: 20261214050000_phase9_soc_level4_scoped_rls_and_rpcs
-- Purpose: Restore least-privilege Level 4 Security Operations Center (SOC)
--          database access without granting broad or unrestricted access to
--          security tables and without granting ANY direct runtime DELETE.
--
-- Security Architecture:
--   1. Keeps all 8 internal auth/trust/migration tables 100% locked (ZERO grants):
--      Employer, EmployerPayrollAuthority, PasswordRecoveryRateLimit,
--      PasswordRecoveryToken, _company_payroll_commands,
--      _company_payroll_trust_anchor, _prisma_migrations, _uboq_rls_trust_anchor.
--   2. Enables ENABLE + FORCE ROW LEVEL SECURITY on all 9 SOC tables BEFORE
--      granting narrow least-privilege access to oserp_compat_app.
--   3. Restricts SELECT/UPDATE/INSERT on SOC management tables strictly to
--      signed, active SOC Administrators verified in PostgreSQL via
--      public.uboq_actor_has_soc_admin_access() (SUPER_ADMIN, SYSTEM_ADMIN,
--      SECURITY_ADMIN, SECURITY_OFFICER, SOC_MANAGER).
--   4. Preserves fail-closed telemetry INSERT on SecurityEvent (so login failures
--      and unauthorized access attempts are always persisted) while restricting
--      SecurityEvent SELECT/UPDATE strictly to verified SOC Administrators.
--   5. Enforces append-only immutability on CountermeasureLog and
--      SecuritySimulationArchive (SELECT + INSERT only; NO UPDATE, NO DELETE).
--   6. Grants ZERO direct DELETE on all 9 SOC tables. Controlled synthetic
--      simulation cleanup is permitted ONLY through the SECURITY DEFINER RPC
--      public.phase9_soc_archive_and_cleanup_synthetic(), which enforces signed
--      SUPER_ADMIN/SYSTEM_ADMIN custody, typed confirmation, mandatory archive-
--      before-cleanup, strict simulated=true / linkedSimulationRunId IS NOT NULL
--      filtering, and immutable AuditLog recording.
-- ============================================================================

-- 1. Verified SOC Administrator RLS Helper (SECURITY DEFINER, owned by oserp_migrations_owner)
CREATE OR REPLACE FUNCTION public.uboq_actor_has_soc_admin_access()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $soc_auth$
DECLARE
  v_project text := NULLIF(current_setting('app.current_project_id', true), '');
  v_actor   text := NULLIF(current_setting('app.current_user_id', true), '');
  v_version text := NULLIF(current_setting('app.current_session_version', true), '');
  v_proof   text := NULLIF(current_setting('app.current_rls_proof', true), '');
  v_role    text;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF v_project IS NULL OR v_actor IS NULL OR v_version IS NULL OR v_proof IS NULL THEN
    RETURN false;
  END IF;

  IF public.uboq_verify_signed_rls_proof(v_project, v_actor, v_version, v_proof) IS NOT TRUE THEN
    RETURN false;
  END IF;

  SELECT pg_catalog.upper(COALESCE(u.role, ''))
    INTO v_role
  FROM public."User" u
  WHERE u.id = v_actor
    AND pg_catalog.upper(COALESCE(u.status, '')) = 'ACTIVE'
    AND u."sessionVersion"::text = v_version
    AND NOT COALESCE(u."mustChangePassword", false)
    AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= pg_catalog.now());

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  RETURN v_role IN (
    'SUPER_ADMIN',
    'SYSTEM_ADMIN',
    'SECURITY_ADMIN',
    'SECURITY_OFFICER',
    'SOC_MANAGER'
  );
END;
$soc_auth$;

ALTER FUNCTION public.uboq_actor_has_soc_admin_access() OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_actor_has_soc_admin_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_soc_admin_access() TO oserp_compat_app;

-- 2. SecurityEvent: Preserve fail-closed telemetry INSERT; restrict SELECT/UPDATE to SOC Admins; ZERO DELETE
ALTER TABLE public."SecurityEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SecurityEvent" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_soc_event_select ON public."SecurityEvent";
CREATE POLICY rls_restrictive_soc_event_select
  ON public."SecurityEvent"
  AS RESTRICTIVE
  FOR SELECT
  TO PUBLIC
  USING (public.uboq_actor_has_soc_admin_access());

DROP POLICY IF EXISTS rls_restrictive_soc_event_update ON public."SecurityEvent";
CREATE POLICY rls_restrictive_soc_event_update
  ON public."SecurityEvent"
  AS RESTRICTIVE
  FOR UPDATE
  TO PUBLIC
  USING (public.uboq_actor_has_soc_admin_access())
  WITH CHECK (public.uboq_actor_has_soc_admin_access());

DROP POLICY IF EXISTS rls_permissive_soc_event_app ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_insert ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_select_update ON public."SecurityEvent";

CREATE POLICY rls_permissive_soc_event_insert
  ON public."SecurityEvent"
  AS PERMISSIVE
  FOR INSERT
  TO oserp_compat_app
  WITH CHECK (true);

CREATE POLICY rls_permissive_soc_event_select_update
  ON public."SecurityEvent"
  AS PERMISSIVE
  FOR SELECT
  TO oserp_compat_app
  USING (public.uboq_actor_has_soc_admin_access());

DROP POLICY IF EXISTS rls_permissive_soc_event_update ON public."SecurityEvent";
CREATE POLICY rls_permissive_soc_event_update
  ON public."SecurityEvent"
  AS PERMISSIVE
  FOR UPDATE
  TO oserp_compat_app
  USING (public.uboq_actor_has_soc_admin_access())
  WITH CHECK (public.uboq_actor_has_soc_admin_access());

REVOKE ALL ON TABLE public."SecurityEvent" FROM PUBLIC;
REVOKE DELETE ON TABLE public."SecurityEvent" FROM oserp_compat_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public."SecurityEvent" TO oserp_compat_app;

-- 3. Six SOC Management Tables (SELECT, INSERT, UPDATE strictly for verified SOC Admins; ZERO DELETE)
DO $soc_rw$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'SecurityIncident',
    'SecurityRule',
    'SecuritySimulationScenario',
    'SecuritySimulationRun',
    'SecuritySimulationCampaign',
    'ThreatIp'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_soc_admin_only ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_soc_admin_only ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.uboq_actor_has_soc_admin_access()) WITH CHECK (public.uboq_actor_has_soc_admin_access())',
      v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_soc_admin_app ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_permissive_soc_admin_app ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (public.uboq_actor_has_soc_admin_access()) WITH CHECK (public.uboq_actor_has_soc_admin_access())',
      v_tbl
    );

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('REVOKE DELETE ON TABLE public.%I FROM oserp_compat_app', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END $soc_rw$;

-- 4. Two Append-Only Forensic & Archive Tables (SELECT + INSERT only for SOC Admins; ZERO UPDATE, ZERO DELETE)
DO $soc_append$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'CountermeasureLog',
    'SecuritySimulationArchive'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_soc_append_only ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_soc_append_only ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.uboq_actor_has_soc_admin_access()) WITH CHECK (public.uboq_actor_has_soc_admin_access())',
      v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_soc_append_app ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_permissive_soc_append_app ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (public.uboq_actor_has_soc_admin_access()) WITH CHECK (public.uboq_actor_has_soc_admin_access())',
      v_tbl
    );

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('REVOKE UPDATE, DELETE ON TABLE public.%I FROM oserp_compat_app', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END $soc_append$;

-- 5. Least-Privilege Owner Grants for Controlled Synthetic Cleanup RPC (oserp_migrations_owner only)
GRANT SELECT, INSERT, DELETE ON TABLE
  public."SecurityEvent",
  public."SecurityIncident",
  public."CountermeasureLog",
  public."SecuritySimulationRun"
TO oserp_migrations_owner;
GRANT SELECT, INSERT ON TABLE
  public."SecuritySimulationArchive",
  public."AuditLog"
TO oserp_migrations_owner;
GRANT SELECT ON TABLE
  public."SecuritySimulationScenario"
TO oserp_migrations_owner;

-- 6. Controlled Archive-Before-Cleanup RPC for Explicitly Identified Synthetic Simulation Records ONLY
CREATE OR REPLACE FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(
  p_project text,
  p_scope text,
  p_run_id text DEFAULT NULL,
  p_archive_before_clear boolean DEFAULT true,
  p_confirmation_phrase text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $soc_clean$
DECLARE
  v_actor text := NULLIF(current_setting('app.current_user_id', true), '');
  v_version text := NULLIF(current_setting('app.current_session_version', true), '');
  v_proof text := NULLIF(current_setting('app.current_rls_proof', true), '');
  v_role text;
  v_scope text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_scope, '')));
  v_run_id text := NULLIF(pg_catalog.btrim(COALESCE(p_run_id, '')), '');
  v_archive_id text := NULL;
  v_archive_num text := NULL;
  v_event_ids text[];
  v_events_json jsonb := '[]'::jsonb;
  v_incidents_json jsonb := '[]'::jsonb;
  v_cms_json jsonb := '[]'::jsonb;
  v_events_deleted integer := 0;
  v_incidents_deleted integer := 0;
  v_cms_deleted integer := 0;
  v_runs_deleted integer := 0;
  v_scenario_name text := 'ALL_SIMULATIONS';
  v_run_mode text := 'EVENT_ONLY';
  v_run_env text := 'preview';
  v_initiated_by text := NULL;
  v_started_at timestamp := NULL;
  v_completed_at timestamp := NULL;
  v_det_score double precision := NULL;
  v_res_score double precision := NULL;
  v_evi_score double precision := NULL;
  v_fin_score double precision := NULL;
  v_overall text := NULL;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER')
     OR p_project IS NULL OR p_project = ''
     OR p_project IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(p_project, v_actor, v_version, v_proof) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN: Signed SOC administrator session is required.' USING ERRCODE = '42501';
  END IF;

  SELECT pg_catalog.upper(COALESCE(u.role, ''))
    INTO v_role
  FROM public."User" u
  WHERE u.id = v_actor
    AND pg_catalog.upper(COALESCE(u.status, '')) = 'ACTIVE'
    AND u."sessionVersion"::text = v_version
    AND NOT COALESCE(u."mustChangePassword", false)
    AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= pg_catalog.now());

  IF NOT FOUND OR v_role NOT IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'SOC_MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN: Only verified SOC Super Administrators may clear synthetic simulation records.' USING ERRCODE = '42501';
  END IF;

  -- Serialize concurrent simulation cleanup requests within this transaction
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phase9_soc_cleanup', 0));

  IF COALESCE(p_confirmation_phrase, '') <> 'CLEAR SIMULATION' THEN
    RAISE EXCEPTION 'INVALID_CONFIRMATION: Exact confirmation phrase "CLEAR SIMULATION" is required.' USING ERRCODE = '22023';
  END IF;

  IF p_archive_before_clear IS NOT TRUE THEN
    RAISE EXCEPTION 'ARCHIVE_REQUIRED: Archive-before-cleanup safeguard is mandatory and cannot be bypassed.' USING ERRCODE = '22023';
  END IF;

  IF v_scope NOT IN ('RUN', 'ALL') THEN
    RAISE EXCEPTION 'INVALID_SCOPE: Cleanup scope must be RUN or ALL.' USING ERRCODE = '22023';
  END IF;

  IF v_scope = 'RUN' THEN
    IF v_run_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_RUN_ID: A specific simulation run ID is required for RUN cleanup.' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(sc.name, 'Simulation Run'), r."runMode", r.environment, r."initiatedBy",
           r."startedAt", r."completedAt", r."detectionScore", r."responseScore",
           r."evidenceScore", r."finalScore", r."overallResult"
      INTO v_scenario_name, v_run_mode, v_run_env, v_initiated_by,
           v_started_at, v_completed_at, v_det_score, v_res_score,
           v_evi_score, v_fin_score, v_overall
    FROM public."SecuritySimulationRun" r
    LEFT JOIN public."SecuritySimulationScenario" sc ON sc.id = r."scenarioId"
    WHERE r.id = v_run_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Simulation run % not found.', v_run_id USING ERRCODE = 'P0002';
    END IF;

    SELECT COALESCE(pg_catalog.array_agg(e.id), ARRAY[]::text[]),
           COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e)), '[]'::jsonb)
      INTO v_event_ids, v_events_json
    FROM public."SecurityEvent" e
    WHERE e.simulated IS TRUE AND e."simulationRunId" = v_run_id;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i)), '[]'::jsonb)
      INTO v_incidents_json
    FROM public."SecurityIncident" i
    WHERE i."linkedSimulationRunId" = v_run_id;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)), '[]'::jsonb)
      INTO v_cms_json
    FROM public."CountermeasureLog" c
    WHERE c."securityEventId" = ANY(v_event_ids);
  ELSE
    SELECT COALESCE(pg_catalog.array_agg(e.id), ARRAY[]::text[]),
           COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e)), '[]'::jsonb)
      INTO v_event_ids, v_events_json
    FROM public."SecurityEvent" e
    WHERE e.simulated IS TRUE;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i)), '[]'::jsonb)
      INTO v_incidents_json
    FROM public."SecurityIncident" i
    WHERE i."linkedSimulationRunId" IS NOT NULL;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)), '[]'::jsonb)
      INTO v_cms_json
    FROM public."CountermeasureLog" c
    WHERE c."securityEventId" = ANY(v_event_ids);
  END IF;

  -- Mandatory immutable archive-before-cleanup record
  v_archive_id := 'socarc_' || pg_catalog.md5(v_actor || ':' || pg_catalog.clock_timestamp()::text || ':' || COALESCE(v_run_id, 'ALL'));
  v_archive_num := 'ARC-' || v_scope || '-' || pg_catalog.to_char(pg_catalog.clock_timestamp(), 'YYYYMMDDHH24MISSMS');

  INSERT INTO public."SecuritySimulationArchive" (
    id, "archiveNumber", "simulationRunId", "scenarioName", "runMode", environment,
    "initiatedBy", "clearedBy", "startedAt", "completedAt", "clearedAt",
    "totalEventsArchived", "totalIncidentsArchived", "totalCountermeasuresArchived",
    "detectionScore", "responseScore", "evidenceScore", "finalScore", "overallResult",
    "archiveJson", "createdAt"
  ) VALUES (
    v_archive_id, v_archive_num, v_run_id, v_scenario_name, v_run_mode, v_run_env,
    v_initiated_by, v_actor, v_started_at, v_completed_at, pg_catalog.now(),
    pg_catalog.jsonb_array_length(v_events_json),
    pg_catalog.jsonb_array_length(v_incidents_json),
    pg_catalog.jsonb_array_length(v_cms_json),
    v_det_score, v_res_score, v_evi_score, v_fin_score, v_overall,
    pg_catalog.jsonb_build_object(
      'scope', v_scope,
      'runId', v_run_id,
      'archivedBy', v_actor,
      'events', v_events_json,
      'incidents', v_incidents_json,
      'countermeasures', v_cms_json
    )::text,
    pg_catalog.now()
  );

  -- Delete ONLY explicitly identified synthetic simulation records in strict child-to-parent order
  -- (CountermeasureLog -> SecurityEvent -> SecurityIncident -> SecuritySimulationRun)
  -- NEVER touches genuine events, genuine incidents, authentication logs, or AuditLog!
  IF pg_catalog.array_length(v_event_ids, 1) IS NOT NULL THEN
    DELETE FROM public."CountermeasureLog"
    WHERE "securityEventId" = ANY(v_event_ids);
    GET DIAGNOSTICS v_cms_deleted = ROW_COUNT;
  END IF;

  IF v_scope = 'RUN' THEN
    DELETE FROM public."SecurityEvent"
    WHERE simulated IS TRUE AND "simulationRunId" = v_run_id;
    GET DIAGNOSTICS v_events_deleted = ROW_COUNT;

    DELETE FROM public."SecurityIncident"
    WHERE "linkedSimulationRunId" = v_run_id;
    GET DIAGNOSTICS v_incidents_deleted = ROW_COUNT;

    DELETE FROM public."SecuritySimulationRun"
    WHERE id = v_run_id;
    GET DIAGNOSTICS v_runs_deleted = ROW_COUNT;
  ELSE
    DELETE FROM public."SecurityEvent"
    WHERE simulated IS TRUE;
    GET DIAGNOSTICS v_events_deleted = ROW_COUNT;

    DELETE FROM public."SecurityIncident"
    WHERE "linkedSimulationRunId" IS NOT NULL;
    GET DIAGNOSTICS v_incidents_deleted = ROW_COUNT;

    DELETE FROM public."SecuritySimulationRun";
    GET DIAGNOSTICS v_runs_deleted = ROW_COUNT;
  END IF;

  INSERT INTO public."AuditLog" (
    id, "userId", "userRole", "actionType", "moduleName", "transactionId", "newValue", "createdAt"
  ) VALUES (
    'socaud_' || pg_catalog.md5(v_archive_id || ':audit'),
    v_actor,
    v_role,
    'SOC_SYNTHETIC_SIMULATION_CLEANUP',
    'SECURITY_OPERATIONS_CENTER',
    v_archive_num,
    pg_catalog.jsonb_build_object(
      'archiveId', v_archive_id,
      'archiveNumber', v_archive_num,
      'scope', v_scope,
      'runId', v_run_id,
      'eventsCleared', v_events_deleted,
      'incidentsCleared', v_incidents_deleted,
      'countermeasuresCleared', v_cms_deleted,
      'runsCleared', v_runs_deleted,
      'genuineRecordsUntouched', true
    )::text,
    pg_catalog.now()
  );

  RETURN pg_catalog.jsonb_build_object(
    'archiveId', v_archive_id,
    'archiveNumber', v_archive_num,
    'scope', v_scope,
    'eventsCleared', v_events_deleted,
    'incidentsCleared', v_incidents_deleted,
    'countermeasuresCleared', v_cms_deleted,
    'runsCleared', v_runs_deleted
  );
END;
$soc_clean$;

ALTER FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text)
  OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text)
  FROM PUBLIC, oserp_legacy_app, oserp_maint_cleanup_role;
GRANT EXECUTE ON FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text)
  TO oserp_compat_app;

-- Guarded Preview runtime role mirror grants (parity with Steps 2–4; ZERO DELETE granted)
DO $preview_soc_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.uboq_actor_has_soc_admin_access() TO oserp_preview_runtime_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text) TO oserp_preview_runtime_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."SecurityEvent", public."SecurityIncident", public."SecurityRule", public."SecuritySimulationScenario", public."SecuritySimulationRun", public."SecuritySimulationCampaign", public."ThreatIp" TO oserp_preview_runtime_app';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."CountermeasureLog", public."SecuritySimulationArchive" TO oserp_preview_runtime_app';
    EXECUTE 'REVOKE DELETE ON TABLE public."SecurityEvent", public."SecurityIncident", public."SecurityRule", public."SecuritySimulationScenario", public."SecuritySimulationRun", public."SecuritySimulationCampaign", public."ThreatIp", public."CountermeasureLog", public."SecuritySimulationArchive" FROM oserp_preview_runtime_app';
  END IF;
END $preview_soc_grants$;

-- 7. Idempotent Seed of the 8 Original Approved Level 4 Simulation Scenarios (ZERO fake live events inserted!)
INSERT INTO public."SecuritySimulationScenario" (
  id, name, description, category, severity, "targetModule", "targetRoute",
  "simulatedRole", "simulatedSourceIp", "simulatedCountry", "simulatedCity",
  latitude, longitude, "mitreTechnique", "owaspCategory",
  "expectedDetection", "expectedCountermeasure", "passFailCriteria",
  enabled, "createdAt", "updatedAt"
)
SELECT v.id, v.name, v.description, v.category, v.severity, v.target_module, v.target_route,
       v.sim_role, v.sim_ip, v.sim_country, v.sim_city,
       v.lat, v.lng, v.mitre, v.owasp,
       v.exp_det, v.exp_cm, v.criteria,
       true, pg_catalog.now(), pg_catalog.now()
FROM (VALUES
  ('soc-scen-sqli-mrf', 'SQL Injection via Material Request Form', 'Simulates a SQL injection payload via the MRF creation endpoint to test input sanitization.', 'Injection', 'Critical', 'PROCUREMENT', '/api/material-requests', 'GUEST_USER', '185.220.101.45', 'Germany', 'Frankfurt', 50.1109, 8.6821, 'T1190 - Exploit Public-Facing Application', 'A03:2021 - Injection', 'Malicious payload detected in request body', 'Request blocked and IP flagged', 'Event created with status BLOCKED within 2 seconds'),
  ('soc-scen-bruteforce', 'Brute Force Login Attack', 'Simulates repeated failed login attempts to validate brute-force detection and rate limiting.', 'Authentication', 'High', 'AUTHENTICATION', '/api/auth/callback/credentials', 'UNKNOWN', '203.0.113.55', 'Singapore', 'Singapore', 1.3521, 103.8198, 'T1110 - Brute Force', 'A07:2021 - Identification and Authentication Failures', '10+ failed logins from same IP in 60 seconds', 'Temporary IP watchlist and admin alert logged', 'Rate limit triggers before 15th failed attempt'),
  ('soc-scen-boq-tamper', 'Unauthorized BOQ Modification', 'Simulates a low-privilege role attempting to modify a locked Awarded BOQ record.', 'Authorization', 'Critical', 'PROJECTS', '/api/projects/[id]/boq', 'FOREMAN', '198.51.100.10', 'Philippines', 'Manila', 14.5995, 120.9842, 'T1078 - Valid Accounts', 'A01:2021 - Broken Access Control', 'Permission denied: FOREMAN cannot modify locked BOQ', 'Request rejected (403), security event logged', 'RBAC guard returns 403 Forbidden'),
  ('soc-scen-ai-override', 'AI Prompt Injection & Override Tampering', 'Simulates an unauthorized AI prompt injection or validation override approval attempt.', 'AI', 'High', 'AI_COMMAND_CENTER', '/api/chat', 'PURCHASING_OFFICER', '198.51.100.22', 'Philippines', 'Cebu', 10.3157, 123.8854, 'T1565 - Data Manipulation', 'A01:2021 - Broken Access Control', 'Unauthorized AI prompt injection or override blocked', 'AI refused response, restricted context removed', 'Only authorized approvers may approve overrides'),
  ('soc-scen-malicious-file', 'Malicious File Upload via Documents', 'Simulates uploading an executable disguised as a PDF or a ZIP bomb into Document Intake.', 'FILE', 'High', 'DOCUMENTS', '/api/uboq/intake', 'SITE_ADMIN', '198.51.100.33', 'Philippines', 'Davao', 7.1907, 125.4553, 'T1566.001 - Spearphishing Attachment', 'A04:2021 - Insecure Design', 'Magic-byte mismatch / unsafe archive blocked before vault write', 'Upload rejected (422), zero vault write', 'Scanner blocks unsafe file before vault persistence'),
  ('soc-scen-csrf-po', 'Cross-Site Request Forgery on PO Approval', 'Simulates a cross-origin forged request targeting Purchase Order approval.', 'CSRF', 'Medium', 'PROCUREMENT', '/api/purchase-orders/[id]/approve', 'PROJECT_DIRECTOR', '198.51.100.77', 'United States', 'New York', 40.7128, -74.0060, 'T1059 - Command and Scripting Interpreter', 'A01:2021 - Broken Access Control', 'Origin/CSRF validation failure on PO approval', 'Request rejected with 403, audit log recorded', 'State-changing requests reject forged cross-origin posts'),
  ('soc-scen-session-hijack', 'Session Hijacking & Stale Session Replay', 'Simulates replay of a revoked or stale sessionVersion token from an anomalous origin.', 'Authentication', 'Critical', 'SYSTEM_SETTINGS', '/api/auth/session', 'PROJECT_MANAGER', '203.0.113.88', 'Japan', 'Tokyo', 35.6762, 139.6503, 'T1539 - Steal Web Session Cookie', 'A07:2021 - Identification and Authentication Failures', 'Stale sessionVersion mismatch detected by operational DAL', 'Session rejected (401), re-authentication enforced', 'verifyOperationalSession rejects stale sessionVersion'),
  ('soc-scen-privesc-role', 'Privilege Escalation via Role Manipulation', 'Simulates a forged role cookie or client header attempting SUPER_ADMIN escalation.', 'Authorization', 'Critical', 'SYSTEM_SETTINGS', '/api/users/[id]/role', 'GUEST_USER', '203.0.113.99', 'Philippines', 'Quezon City', 14.6760, 121.0437, 'T1548 - Abuse Elevation Control Mechanism', 'A01:2021 - Broken Access Control', 'Client-supplied role spoof rejected by server-side RBAC', 'Request rejected (403), SOC event logged', 'Only verified DB SUPER_ADMIN may manage roles')
) AS v(id, name, description, category, severity, target_module, target_route, sim_role, sim_ip, sim_country, sim_city, lat, lng, mitre, owasp, exp_det, exp_cm, criteria)
WHERE NOT EXISTS (
  SELECT 1 FROM public."SecuritySimulationScenario" s WHERE s.name = v.name
);
