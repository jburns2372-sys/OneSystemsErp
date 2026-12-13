-- Phase 9 Consolidated Operational Modules Scoped FORCE RLS & Least-Privilege Grants
-- Target Executor: oserp_preview_migrate_admin (tableowner of all target operational tables)
-- Safety Contract:
--   1. Enables and FORCES Row Level Security BEFORE granting least-privilege SELECT/INSERT/UPDATE
--      (ZERO DELETE grants; ZERO blanket grants; ZERO relaxation of H02/Gate 9D/RLS).
--   2. Strictly excludes all 16 internal security, auth, employer-authority, trust-anchor, and
--      migration-metadata tables (Employer, EmployerPayrollAuthority, PasswordRecovery*, Security*,
--      ThreatIp, CountermeasureLog, _company_payroll_*, _prisma_migrations, _uboq_rls_trust_anchor).
--   3. Schema-validated against live oserp_uboq_preview information_schema.columns on 2026-12-14.
--   4. Depends on 20261214010000_phase9_m07_m11_scoped_rls_and_grants (uboq_actor_has_finance_payroll_access).

-- Helper 1: Verified active authenticated session check (fail-closed if unsigned or inactive)
CREATE OR REPLACE FUNCTION public.uboq_actor_has_verified_session()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id text := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_user record;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT id, status, "lockedUntil"
  INTO v_user
  FROM public."User"
  WHERE id = v_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp()) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

-- Helper 2: Operational write-authority check for company-level equipment/subcontractor catalogs
CREATE OR REPLACE FUNCTION public.uboq_actor_has_operational_write_role(p_allowed_roles text[])
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id text := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_user record;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT id, role, status, "lockedUntil"
  INTO v_user
  FROM public."User"
  WHERE id = v_user_id;

  IF v_user.id IS NULL
     OR UPPER(COALESCE(v_user.status, '')) <> 'ACTIVE'
     OR (v_user."lockedUntil" IS NOT NULL AND v_user."lockedUntil" > clock_timestamp()) THEN
    RETURN false;
  END IF;

  RETURN UPPER(BTRIM(COALESCE(v_user.role, ''))) = ANY(p_allowed_roles);
END;
$$;

REVOKE ALL ON FUNCTION public.uboq_actor_has_verified_session() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_verified_session() TO oserp_compat_app;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) TO oserp_compat_app;

-- ============================================================================
-- GROUP 1: DIRECT PROJECT-SCOPED OPERATIONAL TABLES (uboq_check_tenant_rls("projectId"))
-- ============================================================================
DO $group1$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    -- Petty Cash & Subcontracting
    'PettyCashExpense',
    'BackCharge',
    -- Equipment & Site Operations (project-bound)
    'EquipmentDeployment',
    'EquipmentUtilization',
    'FleetTrip',
    'Geofence',
    'ProjectCamera',
    -- Accomplishments, Evidence & Legacy BOQ / Workbook Support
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
    -- AI Validation, Reports & JBurns RAG (project-bound)
    'AIDuplicatePhotoCheck',
    'AIExecutiveQuery',
    'AIGeneratedReport',
    'AIValidationRun',
    'AiAccessAuditLog',
    'AiChatMessage',
    'AiChatSession',
    'AiKnowledgeChunk',
    'AiKnowledgeSource',
    'AiRagEmbedding',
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
      'CREATE POLICY rls_restrictive_tenant_scope ON public.%I AS RESTRICTIVE FOR ALL TO oserp_compat_app USING (public.uboq_check_tenant_rls("projectId")) WITH CHECK (public.uboq_check_tenant_rls("projectId"))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group1$;

-- ============================================================================
-- GROUP 2: PARENT-LINKED PROJECT CHILD TABLES (derive projectId from parent FK)
-- ============================================================================

-- 2A. PettyCashReplenishment (accountId -> PettyCashAccount.projectId)
ALTER TABLE public."PettyCashReplenishment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashReplenishment" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PettyCashReplenishment";
DROP POLICY IF EXISTS rls_restrictive_petty_cash_replenishment ON public."PettyCashReplenishment";
CREATE POLICY rls_permissive_app_access ON public."PettyCashReplenishment"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_petty_cash_replenishment ON public."PettyCashReplenishment"
  AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (
    EXISTS (
      SELECT 1 FROM public."PettyCashAccount" pca
      WHERE pca.id = "accountId"
        AND public.uboq_check_tenant_rls(pca."projectId")
        AND public.uboq_actor_has_finance_payroll_access(pca."projectId", ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','PROJECT_DIRECTOR','FINANCE','FINANCE_OFFICER','FINANCE_MANAGER','ACCOUNTANT','SITE_ACCOUNTANT','PROJECT_MANAGER','SITE_ADMIN'])
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public."PettyCashAccount" pca
      WHERE pca.id = "accountId"
        AND public.uboq_check_tenant_rls(pca."projectId")
        AND public.uboq_actor_has_finance_payroll_access(pca."projectId", ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','PROJECT_DIRECTOR','FINANCE','FINANCE_OFFICER','FINANCE_MANAGER','ACCOUNTANT','SITE_ACCOUNTANT','PROJECT_MANAGER'])
    )
  );
REVOKE ALL ON TABLE public."PettyCashReplenishment" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PettyCashReplenishment" TO oserp_compat_app;

-- 2B. ProjectAccomplishmentFileVersion (fileId -> ProjectAccomplishmentFile.projectId)
ALTER TABLE public."ProjectAccomplishmentFileVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectAccomplishmentFileVersion" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."ProjectAccomplishmentFileVersion";
DROP POLICY IF EXISTS rls_restrictive_acc_file_version ON public."ProjectAccomplishmentFileVersion";
CREATE POLICY rls_permissive_app_access ON public."ProjectAccomplishmentFileVersion"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_acc_file_version ON public."ProjectAccomplishmentFileVersion"
  AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (EXISTS (SELECT 1 FROM public."ProjectAccomplishmentFile" f WHERE f.id = "fileId" AND public.uboq_check_tenant_rls(f."projectId")))
  WITH CHECK (EXISTS (SELECT 1 FROM public."ProjectAccomplishmentFile" f WHERE f.id = "fileId" AND public.uboq_check_tenant_rls(f."projectId")));
REVOKE ALL ON TABLE public."ProjectAccomplishmentFileVersion" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectAccomplishmentFileVersion" TO oserp_compat_app;

-- 2C. AccomplishmentRecord (jobOrderId -> JobOrder.projectId)
ALTER TABLE public."AccomplishmentRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccomplishmentRecord" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."AccomplishmentRecord";
DROP POLICY IF EXISTS rls_restrictive_acc_record ON public."AccomplishmentRecord";
CREATE POLICY rls_permissive_app_access ON public."AccomplishmentRecord"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_acc_record ON public."AccomplishmentRecord"
  AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (EXISTS (SELECT 1 FROM public."JobOrder" jo WHERE jo.id = "jobOrderId" AND public.uboq_check_tenant_rls(jo."projectId")))
  WITH CHECK (EXISTS (SELECT 1 FROM public."JobOrder" jo WHERE jo.id = "jobOrderId" AND public.uboq_check_tenant_rls(jo."projectId")));
REVOKE ALL ON TABLE public."AccomplishmentRecord" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."AccomplishmentRecord" TO oserp_compat_app;

-- 2D. AIGeneratedReportVersion (reportId -> AIGeneratedReport.projectId)
ALTER TABLE public."AIGeneratedReportVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AIGeneratedReportVersion" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."AIGeneratedReportVersion";
DROP POLICY IF EXISTS rls_restrictive_ai_report_ver ON public."AIGeneratedReportVersion";
CREATE POLICY rls_permissive_app_access ON public."AIGeneratedReportVersion"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_ai_report_ver ON public."AIGeneratedReportVersion"
  AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (EXISTS (SELECT 1 FROM public."AIGeneratedReport" r WHERE r.id = "reportId" AND public.uboq_check_tenant_rls(r."projectId")))
  WITH CHECK (EXISTS (SELECT 1 FROM public."AIGeneratedReport" r WHERE r.id = "reportId" AND public.uboq_check_tenant_rls(r."projectId")));
REVOKE ALL ON TABLE public."AIGeneratedReportVersion" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public."AIGeneratedReportVersion" TO oserp_compat_app;

-- ============================================================================
-- GROUP 3: PAYROLL & PAYMENT BATCH CHILD TABLES (strict Finance/Payroll RLS!)
-- ============================================================================

-- 3A. Payroll-linked child tables (payrollId -> Payroll.projectId)
DO $group3a$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['PayrollDeduction', 'PayrollEarning', 'PaymentBatchRow', 'PaymentException'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_app_access ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_payroll_child ON public.%I', v_tbl);
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_payroll_child ON public.%I AS RESTRICTIVE FOR ALL TO oserp_compat_app USING (EXISTS (SELECT 1 FROM public."Payroll" pr WHERE pr.id = "payrollId" AND public.uboq_check_tenant_rls(pr."projectId") AND public.uboq_actor_has_finance_payroll_access(pr."projectId", ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''SITE_ACCOUNTANT'',''HR'',''PAYROLL_OFFICER'']))) WITH CHECK (EXISTS (SELECT 1 FROM public."Payroll" pr WHERE pr.id = "payrollId" AND public.uboq_check_tenant_rls(pr."projectId") AND public.uboq_actor_has_finance_payroll_access(pr."projectId", ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''HR'',''PAYROLL_OFFICER''])))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3a$;

-- 3B. PayrollPeriod-linked child tables (payrollPeriodId -> PayrollPeriod.projectId)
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
      'CREATE POLICY rls_restrictive_payroll_period_child ON public.%I AS RESTRICTIVE FOR ALL TO oserp_compat_app USING (EXISTS (SELECT 1 FROM public."PayrollPeriod" pp WHERE pp.id = "payrollPeriodId" AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access(pp."projectId", ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''SITE_ACCOUNTANT'',''HR'',''PAYROLL_OFFICER'']))) WITH CHECK (EXISTS (SELECT 1 FROM public."PayrollPeriod" pp WHERE pp.id = "payrollPeriodId" AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access(pp."projectId", ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''HR'',''PAYROLL_OFFICER''])))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3b$;

-- 3C. Worker-linked child tables (workerId -> Worker RLS scope)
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
      'CREATE POLICY rls_restrictive_worker_child ON public.%I AS RESTRICTIVE FOR ALL TO oserp_compat_app USING (EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId")) WITH CHECK (EXISTS (SELECT 1 FROM public."Worker" w WHERE w.id = "workerId"))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group3c$;

-- 3D. PayrollBankLedger (strict Finance/Treasury authority only) + Read-only bank/provider catalogs
ALTER TABLE public."PayrollBankLedger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PayrollBankLedger" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_permissive_app_access ON public."PayrollBankLedger";
DROP POLICY IF EXISTS rls_restrictive_payroll_bank_ledger ON public."PayrollBankLedger";
CREATE POLICY rls_permissive_app_access ON public."PayrollBankLedger"
  AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true);
CREATE POLICY rls_restrictive_payroll_bank_ledger ON public."PayrollBankLedger"
  AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.uboq_actor_has_finance_payroll_access(NULL, ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','FINANCE','FINANCE_OFFICER','FINANCE_MANAGER','ACCOUNTANT']))
  WITH CHECK (public.uboq_actor_has_finance_payroll_access(NULL, ARRAY['SUPER_ADMIN','SYSTEM_ADMIN','PRESIDENT','VP_OPERATIONS','FINANCE','FINANCE_OFFICER','FINANCE_MANAGER','ACCOUNTANT']));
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
      'CREATE POLICY rls_restrictive_finance_ref ON public.%I AS RESTRICTIVE FOR SELECT TO oserp_compat_app USING (public.uboq_actor_has_finance_payroll_access(NULL, ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'',''HR'',''PAYROLL_OFFICER'']))',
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
    'HikvisionDevice',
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
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_select ON public.%I AS RESTRICTIVE FOR SELECT TO oserp_compat_app USING (public.uboq_actor_has_verified_session())',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_write ON public.%I AS RESTRICTIVE FOR INSERT TO oserp_compat_app WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'']))',
      v_tbl
    );
    EXECUTE format(
      'DROP POLICY IF EXISTS rls_restrictive_ops_update ON public.%I',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ops_update ON public.%I AS RESTRICTIVE FOR UPDATE TO oserp_compat_app USING (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT''])) WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''OPERATIONS_MANAGER'',''EQUIPMENT_MANAGER'',''PROCUREMENT_MANAGER'',''PURCHASING_OFFICER'',''PROJECT_ENGINEER'',''SITE_ENGINEER'',''SITE_ADMIN'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'',''ACCOUNTANT'']))',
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
      'CREATE POLICY rls_restrictive_user_self ON public.%I AS RESTRICTIVE FOR ALL TO oserp_compat_app USING (public.uboq_actor_has_verified_session() AND ("userId" = NULLIF(current_setting(''app.current_user_id'', true), '''') OR public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'']))) WITH CHECK (public.uboq_actor_has_verified_session() AND "userId" = NULLIF(current_setting(''app.current_user_id'', true), ''''))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group5a$;

DO $group5b$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'AIHumanReview',
    'AIValidationEvidence',
    'AIValidationFinding',
    'AIValidationResult',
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
    EXECUTE format('CREATE POLICY rls_permissive_app_access ON public.%I AS PERMISSIVE FOR ALL TO oserp_compat_app USING (true) WITH CHECK (true)', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_select ON public.%I AS RESTRICTIVE FOR SELECT TO oserp_compat_app USING (public.uboq_actor_has_verified_session())',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_write ON public.%I AS RESTRICTIVE FOR INSERT TO oserp_compat_app WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'']))',
      v_tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_ai_update ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY rls_restrictive_ai_update ON public.%I AS RESTRICTIVE FOR UPDATE TO oserp_compat_app USING (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER''])) WITH CHECK (public.uboq_actor_has_operational_write_role(ARRAY[''SUPER_ADMIN'',''SYSTEM_ADMIN'',''PRESIDENT'',''VP_OPERATIONS'',''PROJECT_DIRECTOR'',''PROJECT_MANAGER'',''FINANCE'',''FINANCE_OFFICER'',''FINANCE_MANAGER'']))',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO oserp_compat_app', v_tbl);
  END LOOP;
END
$group5b$;

-- Guarded Preview runtime role mirror (portable across non-Preview environments)
DO $preview_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT EXECUTE ON FUNCTION public.uboq_actor_has_verified_session() TO oserp_preview_runtime_app;
    GRANT EXECUTE ON FUNCTION public.uboq_actor_has_operational_write_role(text[]) TO oserp_preview_runtime_app;
  END IF;
END
$preview_grants$;
