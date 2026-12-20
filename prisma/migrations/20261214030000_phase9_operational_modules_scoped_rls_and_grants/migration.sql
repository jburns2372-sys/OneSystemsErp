-- Phase 9 Consolidated Operational Modules Scoped FORCE RLS & Least-Privilege Grants
-- Target Executor: oserp_preview_migrate_admin / oserp_migrations_owner
-- Safety Contract:
--   1. Enables and FORCES Row Level Security + RESTRICTIVE TO PUBLIC policies BEFORE any grants
--      (ZERO DELETE grants; ZERO blanket grants; ZERO relaxation of H02/Gate 9D/RLS).
--   2. Enforces signed RLS proof (uboq_verify_signed_rls_proof) + active user + sessionVersion +
--      mustChangePassword checks in all helper functions (identical custody rigor to 20261214010000).
--   3. Calls exact signature public.uboq_actor_has_finance_payroll_access(text, text) from 20261214010000.
--   4. Strictly excludes all 16 internal security, auth, employer-authority, trust-anchor, and
--      migration-metadata tables.
--   5. Handles nullable projectId/payrollId and H02B company-level payroll cleanly.

-- Helper 1: Signed, verified active session check (fail-closed if unsigned, locked, revoked, or mustChangePassword)
CREATE OR REPLACE FUNCTION public.uboq_actor_has_verified_session()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user_id text := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv text := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_scope text := COALESCE(NULLIF(BTRIM(COALESCE(current_setting('app.current_project_id', true), '')), ''), '__PROJECT_DISCOVERY__');
  v_proof text := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');
  v_user record;
BEGIN
  IF v_user_id IS NULL OR v_sv IS NULL OR v_proof IS NULL THEN
    RETURN false;
  END IF;

  IF NOT public.uboq_verify_signed_rls_proof(v_scope, v_user_id, v_sv, v_proof) THEN
    RETURN false;
  END IF;

  SELECT id, status, "sessionVersion", "lockedUntil", "mustChangePassword"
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
  RETURN true;
END;
$function$;

-- Helper 2: Signed, verified operational role check (fail-closed)
CREATE OR REPLACE FUNCTION public.uboq_actor_has_operational_write_role(p_allowed_roles text[])
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user_id text := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_role text;
BEGIN
  IF NOT public.uboq_actor_has_verified_session() THEN
    RETURN false;
  END IF;

  SELECT UPPER(BTRIM(COALESCE(role, '')))
  INTO v_role
  FROM public."User"
  WHERE id = v_user_id;

  RETURN v_role IS NOT NULL AND v_role = ANY(p_allowed_roles);
END;
$function$;

ALTER FUNCTION public.uboq_actor_has_verified_session() OWNER TO oserp_migrations_owner;
ALTER FUNCTION public.uboq_actor_has_operational_write_role(text[]) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_actor_has_verified_session() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_verified_session() TO oserp_compat_app;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) TO oserp_compat_app;

-- ============================================================================
-- GROUP 1A: STRICTLY NON-NULL PROJECT-SCOPED TABLES (uboq_check_tenant_rls("projectId"))
-- ============================================================================
DO $group1a$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'BackCharge',
    'EquipmentDeployment',
    'EquipmentUtilization',
    'ProjectCamera',
    'EvidenceFile',
    'ProjectAccomplishmentFile',
    'ProjectAccomplishmentAIFinding',
    'ProjectBOQVersion',
    'BOQExtractedItem',
    'BOQExtractedSection',
    'UploadedWorkbookFile',
    'WorkbookFormulaValidation',
    'WorkbookTemplateValidation',
    'WorkbookVersion',
    'ValueEngineeringRecord',
    'OnlyOfficeSession',
    'AIDuplicatePhotoCheck',
    'AIValidationRun',
    'ProjectValidationScore',
    'ValidationEvidencePack'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_tenant_scope ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_tenant_scope ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.uboq_check_tenant_rls("projectId")) WITH CHECK (public.uboq_check_tenant_rls("projectId"))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group1a$;

-- ============================================================================
-- GROUP 1B: NULLABLE PROJECT-SCOPED TABLES (project-bound OR verified company-scope)
-- ============================================================================

-- PettyCashExpense: projectId non-null -> project tenant + PETTY_CASH; projectId null -> company Finance only
ALTER TABLE public."PettyCashExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashExpense" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PettyCashExpense";
DROP POLICY IF EXISTS rls_restrictive_petty_cash_expense ON public."PettyCashExpense";
CREATE POLICY rls_permissive_app_access ON public."PettyCashExpense"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_petty_cash_expense ON public."PettyCashExpense"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
  );
REVOKE ALL ON TABLE public."PettyCashExpense" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PettyCashExpense" TO oserp_compat_app;

-- Nullable projectId Fleet / AI / RAG tables
DO $group1b$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'FleetTrip',
    'Geofence',
    'AIExecutiveQuery',
    'AIGeneratedReport',
    'AiAccessAuditLog',
    'AiChatMessage',
    'AiChatSession',
    'AiKnowledgeChunk',
    'AiKnowledgeSource',
    'AiRagEmbedding'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_nullable_tenant_scope ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_nullable_tenant_scope ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId")) OR ("projectId" IS NULL AND public.uboq_actor_has_verified_session())) WITH CHECK (("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId")) OR ("projectId" IS NULL AND public.uboq_actor_has_verified_session()))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group1b$;

-- ============================================================================
-- GROUP 2: PARENT-LINKED PROJECT CHILD TABLES
-- ============================================================================

-- 2A. PettyCashReplenishment (accountId -> PettyCashAccount, handles project + company petty cash)
ALTER TABLE public."PettyCashReplenishment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashReplenishment" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PettyCashReplenishment";
DROP POLICY IF EXISTS rls_restrictive_petty_cash_replenishment ON public."PettyCashReplenishment";
CREATE POLICY rls_permissive_app_access ON public."PettyCashReplenishment"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_petty_cash_replenishment ON public."PettyCashReplenishment"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    EXISTS (
      SELECT 1 FROM public."PettyCashAccount" pca
      WHERE pca.id = "accountId"
        AND (
          (pca."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pca."projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
          OR (pca."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public."PettyCashAccount" pca
      WHERE pca.id = "accountId"
        AND (
          (pca."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pca."projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
          OR (pca."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
        )
    )
  );
REVOKE ALL ON TABLE public."PettyCashReplenishment" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PettyCashReplenishment" TO oserp_compat_app;

-- 2B. ProjectAccomplishmentFileVersion
ALTER TABLE public."ProjectAccomplishmentFileVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectAccomplishmentFileVersion" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."ProjectAccomplishmentFileVersion";
DROP POLICY IF EXISTS rls_restrictive_acc_file_version ON public."ProjectAccomplishmentFileVersion";
CREATE POLICY rls_permissive_app_access ON public."ProjectAccomplishmentFileVersion"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_acc_file_version ON public."ProjectAccomplishmentFileVersion"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (EXISTS (SELECT 1 FROM public."ProjectAccomplishmentFile" f WHERE f.id = "fileId" AND public.uboq_check_tenant_rls(f."projectId")))
  WITH CHECK (EXISTS (SELECT 1 FROM public."ProjectAccomplishmentFile" f WHERE f.id = "fileId" AND public.uboq_check_tenant_rls(f."projectId")));
REVOKE ALL ON TABLE public."ProjectAccomplishmentFileVersion" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectAccomplishmentFileVersion" TO oserp_compat_app;

-- 2C. AccomplishmentRecord
ALTER TABLE public."AccomplishmentRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccomplishmentRecord" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."AccomplishmentRecord";
DROP POLICY IF EXISTS rls_restrictive_acc_record ON public."AccomplishmentRecord";
CREATE POLICY rls_permissive_app_access ON public."AccomplishmentRecord"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_acc_record ON public."AccomplishmentRecord"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (EXISTS (SELECT 1 FROM public."JobOrder" jo WHERE jo.id = "jobOrderId" AND public.uboq_check_tenant_rls(jo."projectId")))
  WITH CHECK (EXISTS (SELECT 1 FROM public."JobOrder" jo WHERE jo.id = "jobOrderId" AND public.uboq_check_tenant_rls(jo."projectId")));
REVOKE ALL ON TABLE public."AccomplishmentRecord" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."AccomplishmentRecord" TO oserp_compat_app;

-- 2D. AIGeneratedReportVersion (handles nullable AIGeneratedReport.projectId)
ALTER TABLE public."AIGeneratedReportVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AIGeneratedReportVersion" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."AIGeneratedReportVersion";
DROP POLICY IF EXISTS rls_restrictive_ai_report_ver ON public."AIGeneratedReportVersion";
CREATE POLICY rls_permissive_app_access ON public."AIGeneratedReportVersion"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_ai_report_ver ON public."AIGeneratedReportVersion"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (EXISTS (SELECT 1 FROM public."AIGeneratedReport" r WHERE r.id = "reportId" AND ((r."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(r."projectId")) OR (r."projectId" IS NULL AND public.uboq_actor_has_verified_session()))))
  WITH CHECK (EXISTS (SELECT 1 FROM public."AIGeneratedReport" r WHERE r.id = "reportId" AND ((r."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(r."projectId")) OR (r."projectId" IS NULL AND public.uboq_actor_has_verified_session()))));
REVOKE ALL ON TABLE public."AIGeneratedReportVersion" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."AIGeneratedReportVersion" TO oserp_compat_app;

-- ============================================================================
-- GROUP 3: PAYROLL & PAYMENT BATCH CHILD TABLES (uses exact (text, text) signature + H02B employerId!)
-- ============================================================================

-- 3A. Payroll-linked child tables (non-null payrollId -> Payroll.projectId / employerId)
DO $group3a$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['PayrollDeduction', 'PayrollEarning', 'PaymentBatchRow'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_payroll_child ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_payroll_child ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public."Payroll" pr LEFT JOIN public."PayrollPeriod" pp ON pp.id = pr."payrollPeriodId" WHERE pr.id = "payrollId" AND ((COALESCE(pr."projectId", pp."projectId") IS NOT NULL AND public.uboq_check_tenant_rls(COALESCE(pr."projectId", pp."projectId")) AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")) OR (COALESCE(pr."projectId", pp."projectId") IS NULL AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId"))))) WITH CHECK (EXISTS (SELECT 1 FROM public."Payroll" pr LEFT JOIN public."PayrollPeriod" pp ON pp.id = pr."payrollPeriodId" WHERE pr.id = "payrollId" AND ((COALESCE(pr."projectId", pp."projectId") IS NOT NULL AND public.uboq_check_tenant_rls(COALESCE(pr."projectId", pp."projectId")) AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")) OR (COALESCE(pr."projectId", pp."projectId") IS NULL AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")))))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3a$;

-- PaymentException (nullable payrollId: falls back cleanly to Worker RLS scope)
ALTER TABLE public."PaymentException" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentException" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PaymentException";
DROP POLICY IF EXISTS rls_restrictive_payment_exception ON public."PaymentException";
CREATE POLICY rls_permissive_app_access ON public."PaymentException"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_payment_exception ON public."PaymentException"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    ("payrollId" IS NOT NULL AND EXISTS (
      SELECT 1 FROM public."Payroll" pr
      LEFT JOIN public."PayrollPeriod" pp ON pp.id = pr."payrollPeriodId"
      WHERE pr.id = "payrollId"
        AND ((COALESCE(pr."projectId", pp."projectId") IS NOT NULL AND public.uboq_check_tenant_rls(COALESCE(pr."projectId", pp."projectId")) AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
             OR (COALESCE(pr."projectId", pp."projectId") IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId")))
    ))
    OR ("payrollId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH') AND EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId"))
  )
  WITH CHECK (
    ("payrollId" IS NOT NULL AND EXISTS (
      SELECT 1 FROM public."Payroll" pr
      LEFT JOIN public."PayrollPeriod" pp ON pp.id = pr."payrollPeriodId"
      WHERE pr.id = "payrollId"
        AND ((COALESCE(pr."projectId", pp."projectId") IS NOT NULL AND public.uboq_check_tenant_rls(COALESCE(pr."projectId", pp."projectId")) AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
             OR (COALESCE(pr."projectId", pp."projectId") IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId")))
    ))
    OR ("payrollId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH') AND EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId"))
  );
REVOKE ALL ON TABLE public."PaymentException" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PaymentException" TO oserp_compat_app;

-- 3B. PayrollPeriod-linked child tables (handles BOTH project-scoped AND H02B company payroll!)
DO $group3b$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['DeductionLog', 'PayrollApproval', 'PayrollFundingRequest'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_payroll_period_child ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_payroll_period_child ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public."PayrollPeriod" pp WHERE pp.id = "payrollPeriodId" AND ((pp."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")) OR (pp."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId"))))) WITH CHECK (EXISTS (SELECT 1 FROM public."PayrollPeriod" pp WHERE pp.id = "payrollPeriodId" AND ((pp."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")) OR (pp."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH'', pp."employerId")))))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3b$;

-- 3C. Worker-linked child tables (inherits Worker FORCE RLS scope from 20261214010000)
DO $group3c$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['Allowance', 'DeductionLedger', 'PaymentFallbackRecommendation', 'WorkerDocument', 'AIWorkerValidationResult'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_worker_child ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_worker_child ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId")) WITH CHECK (EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId"))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3c$;

-- 3D. PayrollBankLedger (exact PAYROLL_BANK role parity with PayrollBankAccount) + Read-only payment catalogs
ALTER TABLE public."PayrollBankLedger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PayrollBankLedger" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PayrollBankLedger";
DROP POLICY IF EXISTS rls_restrictive_payroll_bank_ledger ON public."PayrollBankLedger";
CREATE POLICY rls_permissive_app_access ON public."PayrollBankLedger"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_payroll_bank_ledger ON public."PayrollBankLedger"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'))
  WITH CHECK (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'));
REVOKE ALL ON TABLE public."PayrollBankLedger" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PayrollBankLedger" TO oserp_compat_app;

DO $group3d$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['PaymentProvider', 'ReceivingBank'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_finance_ref ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR SELECT TO oserp_compat_app USING (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_finance_ref ON public.%I AS RESTRICTIVE FOR SELECT TO PUBLIC USING (public.uboq_actor_has_finance_payroll_access(''PAYMENT_BATCH''))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3d$;

-- ============================================================================
-- GROUP 4: COMPANY-LEVEL SUBCONTRACTING & EQUIPMENT FLEET TABLES
-- ============================================================================

-- HikvisionDevice holds encrypted camera credentials & RTSP URLs: strictly Admin/Operations/Equipment only!
ALTER TABLE public."HikvisionDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."HikvisionDevice" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."HikvisionDevice";
DROP POLICY IF EXISTS rls_restrictive_hikvision_restricted ON public."HikvisionDevice";
CREATE POLICY rls_permissive_app_access ON public."HikvisionDevice"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_hikvision_restricted ON public."HikvisionDevice"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (public.uboq_actor_has_operational_write_role(ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','OPERATIONS_MANAGER','EQUIPMENT_MANAGER','PROJECT_MANAGER']))
  WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','OPERATIONS_MANAGER','EQUIPMENT_MANAGER','PROJECT_MANAGER']));
REVOKE ALL ON TABLE public."HikvisionDevice" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."HikvisionDevice" TO oserp_compat_app;

DO $group4$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'Subcontractor',
    'SubcontractorBOQItem',
    'Equipment',
    'EquipmentAIValidation',
    'EquipmentMaintenance',
    'EquipmentTelemetry',
    'FleetAIReview',
    'FleetEvent',
    'LiveCameraSnapshot',
    'VideoEvidence'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ops_select ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ops_write ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ops_update ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_select ON public.%I AS RESTRICTIVE FOR SELECT TO PUBLIC USING (public.uboq_actor_has_verified_session())',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_write ON public.%I AS RESTRICTIVE FOR INSERT TO PUBLIC WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'']))',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_update ON public.%I AS RESTRICTIVE FOR UPDATE TO PUBLIC USING (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT''])) WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'']))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group4$;

-- ============================================================================
-- GROUP 5: USER-SCOPED & AI METADATA REGISTRY TABLES
-- ============================================================================
DO $group5a$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['ExecutiveDashboardPreference', 'ChatbotFeedback'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_user_self ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_user_self ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.uboq_actor_has_verified_session() AND ("userId" = NULLIF(current_setting(''app.current_user_id'', true), '''') OR public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'']))) WITH CHECK (public.uboq_actor_has_verified_session() AND "userId" = NULLIF(current_setting(''app.current_user_id'', true), ''''))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group5a$;

-- AI validation findings & reviews: restricted to Management/Finance/Project Leadership roles (never GUEST_USER/DRIVER)
DO $group5b_restricted$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['AIHumanReview', 'AIValidationEvidence', 'AIValidationFinding', 'AIValidationResult'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ai_val_scope ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_val_scope ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''PROJECT_ENGINEER''])) WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'']))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group5b_restricted$;

-- Global non-sensitive AI catalog registries (signed verified session read; admin/management write)
DO $group5b_catalog$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'AiComparisonMap',
    'AiIndexingJob',
    'AiKnowledgeMap',
    'AiRagKeywordRegistry',
    'AiRagNoiseExclusion',
    'AiRagSchemaMap',
    'AiRegistryCleanupReport',
    'AiSystemEnumRegistry',
    'AiUiActionRegistry'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ai_select ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ai_write ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ai_update ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_select ON public.%I AS RESTRICTIVE FOR SELECT TO PUBLIC USING (public.uboq_actor_has_verified_session())',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_write ON public.%I AS RESTRICTIVE FOR INSERT TO PUBLIC WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'']))',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_update ON public.%I AS RESTRICTIVE FOR UPDATE TO PUBLIC USING (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER''])) WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'']))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group5b_catalog$;

-- Guarded Preview runtime role mirror (portable across non-Preview environments)
DO $preview_grants$
DECLARE
  v_tbl text;
  v_rw_tables text[] := ARRAY[
    'PettyCashExpense','PettyCashReplenishment','BackCharge',
    'EquipmentDeployment','EquipmentUtilization','FleetTrip','Geofence','ProjectCamera',
    'EvidenceFile','ProjectAccomplishmentFile','ProjectAccomplishmentFileVersion','ProjectAccomplishmentAIFinding',
    'AccomplishmentRecord','ProjectBOQVersion','BOQExtractedItem','BOQExtractedSection',
    'UploadedWorkbookFile','WorkbookFormulaValidation','WorkbookTemplateValidation','WorkbookVersion',
    'ValueEngineeringRecord','OnlyOfficeSession',
    'AIDuplicatePhotoCheck','AIExecutiveQuery','AIGeneratedReport','AIGeneratedReportVersion',
    'AIValidationRun','AiAccessAuditLog','AiChatMessage','AiChatSession',
    'AiKnowledgeChunk','AiKnowledgeSource','AiRagEmbedding','ProjectValidationScore','ValidationEvidencePack',
    'PayrollDeduction','PayrollEarning','PaymentBatchRow','PaymentException',
    'DeductionLog','PayrollApproval','PayrollFundingRequest',
    'Allowance','DeductionLedger','PaymentFallbackRecommendation','WorkerDocument','AIWorkerValidationResult',
    'PayrollBankLedger',
    'Subcontractor','SubcontractorBOQItem',
    'Equipment','EquipmentAIValidation','EquipmentMaintenance','EquipmentTelemetry',
    'FleetAIReview','FleetEvent','HikvisionDevice','LiveCameraSnapshot','VideoEvidence',
    'ExecutiveDashboardPreference','ChatbotFeedback',
    'AIHumanReview','AIValidationEvidence','AIValidationFinding','AIValidationResult',
    'AiComparisonMap','AiIndexingJob','AiKnowledgeMap','AiRagKeywordRegistry','AiRagNoiseExclusion',
    'AiRagSchemaMap','AiRegistryCleanupReport','AiSystemEnumRegistry','AiUiActionRegistry'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT EXECUTE ON FUNCTION public.uboq_actor_has_verified_session() TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) TO oserp_preview_runtime_app;
    FOREACH v_tbl IN ARRAY v_rw_tables LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_preview_runtime_app', v_tbl);
    END LOOP;
    GRANT SELECT ON TABLE public."PaymentProvider" TO oserp_preview_runtime_app;
    GRANT SELECT ON TABLE public."ReceivingBank" TO oserp_preview_runtime_app;
  END IF;
END
$preview_grants$;
