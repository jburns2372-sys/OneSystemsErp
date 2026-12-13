-- Controlled Migration: Scoped FORCE RLS & Least-Privilege Runtime Access for M07/M11 Tables
-- Tables: PettyCashAccount, PaymentBatch, Worker, PayrollBankAccount
-- Reconciled with PR #36 (M07/M11 security), H02B multi-employer isolation, and existing 88-table FORCE RLS.
-- Portable across Preview & Production (targets oserp_compat_app; guards optional oserp_preview_runtime_app).
-- MUST be executed by an authorized DBA / migration custody role (oserp_preview_migrate_admin / oserp_migrations_owner).

CREATE OR REPLACE FUNCTION public.uboq_actor_has_finance_payroll_access(
  p_scope text,
  p_employer_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user_id text;
  v_sv text;
  v_project_id text;
  v_proof text;
  v_user record;
  v_role text;
  v_role_allowed boolean := false;
BEGIN
  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_project_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_project_id', true), '')), '');
  v_proof := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF v_user_id IS NULL OR v_sv IS NULL OR v_proof IS NULL THEN
    RETURN false;
  END IF;

  IF v_project_id IS NOT NULL THEN
    IF public.uboq_verify_signed_rls_proof(v_project_id, v_user_id, v_sv, v_proof) IS NOT TRUE THEN
      RETURN false;
    END IF;
  ELSE
    IF public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__', v_user_id, v_sv, v_proof) IS NOT TRUE THEN
      RETURN false;
    END IF;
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

  v_role := UPPER(BTRIM(COALESCE(v_user.role, '')));

  IF p_scope = 'PAYROLL_BANK' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'TREASURY', 'PAYROLL_OFFICER');
  ELSIF p_scope = 'PAYMENT_BATCH' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'TREASURY', 'PAYROLL_OFFICER');
  ELSIF p_scope = 'PETTY_CASH' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS', 'FINANCE_OFFICER', 'ACCOUNTANT', 'SITE_ADMIN', 'SITE_ACCOUNTANT', 'PROJECT_MANAGER');
  ELSIF p_scope = 'PETTY_CASH_COMPANY' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'FINANCE_MANAGER', 'FINANCE_DIRECTOR', 'ACCOUNTANT', 'TREASURY');
  ELSIF p_scope = 'WORKER_PROJECT' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS', 'FINANCE_OFFICER', 'ACCOUNTANT', 'PAYROLL_OFFICER', 'HR_ADMIN', 'PROJECT_MANAGER', 'SITE_ADMIN', 'SITE_ACCOUNTANT');
  ELSIF p_scope = 'WORKER_COMPANY' THEN
    v_role_allowed := v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'PAYROLL_OFFICER', 'HR_ADMIN');
  END IF;

  IF NOT v_role_allowed THEN
    RETURN false;
  END IF;

  -- Enforce H02B multi-employer boundary when an employerId is specified on company-level records
  IF p_employer_id IS NOT NULL AND v_role NOT IN ('SUPER_ADMIN', 'SYSTEM_ADMIN') THEN
    RETURN EXISTS (
      SELECT 1
      FROM public."EmployerPayrollAuthority" epa
      WHERE epa."userId" = v_user.id
        AND epa."employerId" = p_employer_id
        AND epa.enabled = true
        AND epa."verifiedAt" IS NOT NULL
        AND epa."revokedAt" IS NULL
    );
  END IF;

  RETURN true;
END;
$function$;

ALTER FUNCTION public.uboq_actor_has_finance_payroll_access(text, text)
  OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_actor_has_finance_payroll_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_finance_payroll_access(text, text) TO oserp_compat_app;

-- 1. PettyCashAccount: FORCE RLS (project-scoped + finance/PM/site-admin OR assigned custodian; company-level finance/admin only)
ALTER TABLE public."PettyCashAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashAccount" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_petty_cash_scope ON public."PettyCashAccount";
CREATE POLICY rls_restrictive_petty_cash_scope ON public."PettyCashAccount"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    (
      "projectId" IS NOT NULL
      AND public.uboq_check_tenant_rls("projectId")
      AND (
        public.uboq_actor_has_finance_payroll_access('PETTY_CASH')
        OR "custodianId" = NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '')
      )
    )
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH_COMPANY'))
  );

DROP POLICY IF EXISTS rls_permissive_petty_cash_app ON public."PettyCashAccount";
CREATE POLICY rls_permissive_petty_cash_app ON public."PettyCashAccount"
  AS PERMISSIVE FOR ALL TO oserp_compat_app
  USING (true) WITH CHECK (true);

-- 2. PaymentBatch: FORCE RLS (Finance/Payroll/Admin + payrollPeriod project tenant check)
ALTER TABLE public."PaymentBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentBatch" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_payment_batch_scope ON public."PaymentBatch";
CREATE POLICY rls_restrictive_payment_batch_scope ON public."PaymentBatch"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    (
      "payrollPeriodId" IS NULL
      AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH')
    )
    OR (
      "payrollPeriodId" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public."PayrollPeriod" pp
        WHERE pp.id = "payrollPeriodId"
          AND (
            (pp."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
            OR (pp."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
          )
      )
    )
  )
  WITH CHECK (
    (
      "payrollPeriodId" IS NULL
      AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH')
    )
    OR (
      "payrollPeriodId" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public."PayrollPeriod" pp
        WHERE pp.id = "payrollPeriodId"
          AND (
            (pp."projectId" IS NOT NULL AND public.uboq_check_tenant_rls(pp."projectId") AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
            OR (pp."projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH', pp."employerId"))
          )
      )
    )
  );

DROP POLICY IF EXISTS rls_permissive_payment_batch_app ON public."PaymentBatch";
CREATE POLICY rls_permissive_payment_batch_app ON public."PaymentBatch"
  AS PERMISSIVE FOR ALL TO oserp_compat_app
  USING (true) WITH CHECK (true);

-- 3. Worker: FORCE RLS (project-scoped via uboq_check_tenant_rls + role; company-scoped via HR/Payroll/Admin + employerId check)
ALTER TABLE public."Worker" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Worker" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_worker_scope ON public."Worker";
CREATE POLICY rls_restrictive_worker_scope ON public."Worker"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('WORKER_PROJECT', "employerId"))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('WORKER_COMPANY', "employerId"))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('WORKER_PROJECT', "employerId"))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('WORKER_COMPANY', "employerId"))
  );

DROP POLICY IF EXISTS rls_permissive_worker_app ON public."Worker";
CREATE POLICY rls_permissive_worker_app ON public."Worker"
  AS PERMISSIVE FOR ALL TO oserp_compat_app
  USING (true) WITH CHECK (true);

-- 4. PayrollBankAccount: FORCE RLS (strict Treasury/Finance/Payroll/Global Admin only)
ALTER TABLE public."PayrollBankAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PayrollBankAccount" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_payroll_bank_scope ON public."PayrollBankAccount";
CREATE POLICY rls_restrictive_payroll_bank_scope ON public."PayrollBankAccount"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'))
  WITH CHECK (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'));

DROP POLICY IF EXISTS rls_permissive_payroll_bank_app ON public."PayrollBankAccount";
CREATE POLICY rls_permissive_payroll_bank_app ON public."PayrollBankAccount"
  AS PERMISSIVE FOR ALL TO oserp_compat_app
  USING (true) WITH CHECK (true);

-- Least-privilege DML grants ONLY AFTER FORCE RLS + restrictive policies are active (portable via oserp_compat_app)
GRANT SELECT, INSERT, UPDATE ON public."PettyCashAccount" TO oserp_compat_app;
GRANT SELECT, INSERT, UPDATE ON public."PaymentBatch" TO oserp_compat_app;
GRANT SELECT, INSERT, UPDATE ON public."Worker" TO oserp_compat_app;
GRANT SELECT, INSERT, UPDATE ON public."PayrollBankAccount" TO oserp_compat_app;

DO $preview_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.uboq_actor_has_finance_payroll_access(text, text) TO oserp_preview_runtime_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public."PettyCashAccount", public."PaymentBatch", public."Worker", public."PayrollBankAccount" TO oserp_preview_runtime_app';
  END IF;
END $preview_grants$;
