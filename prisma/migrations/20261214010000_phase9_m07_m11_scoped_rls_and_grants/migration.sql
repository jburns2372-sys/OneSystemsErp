-- Controlled Migration: Scoped FORCE RLS & Least-Privilege Runtime Access for M07/M11 Tables
-- Tables: PettyCashAccount, PaymentBatch, Worker, PayrollBankAccount
-- Reconciled with PR #36 (M07/M11 security) and existing 88-table FORCE RLS architecture.
-- MUST be executed by an authorized DBA / migration custody role (oserp_preview_migrate_admin / oserp_migrations_owner).
-- Does NOT issue blanket grants, does NOT disable RLS, and preserves all H02/Gate-9D guards.

CREATE OR REPLACE FUNCTION public.uboq_actor_has_finance_payroll_access(
  p_scope text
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
BEGIN
  v_user_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_user_id', true), '')), '');
  v_sv := NULLIF(BTRIM(COALESCE(current_setting('app.current_session_version', true), '')), '');
  v_project_id := NULLIF(BTRIM(COALESCE(current_setting('app.current_project_id', true), '')), '');
  v_proof := NULLIF(BTRIM(COALESCE(current_setting('app.current_rls_proof', true), '')), '');

  IF v_user_id IS NULL OR v_sv IS NULL OR v_proof IS NULL THEN
    RETURN false;
  END IF;

  -- Require valid short-lived HMAC/SHA256 RLS proof bound to either current project or company discovery scope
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
    RETURN v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'TREASURY', 'PAYROLL_OFFICER');
  ELSIF p_scope = 'PAYMENT_BATCH' THEN
    RETURN v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'TREASURY', 'PAYROLL_OFFICER');
  ELSIF p_scope = 'PETTY_CASH' THEN
    RETURN v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS', 'FINANCE_OFFICER', 'ACCOUNTANT', 'SITE_ADMIN', 'SITE_ACCOUNTANT', 'PROJECT_MANAGER');
  ELSIF p_scope = 'WORKER_PROJECT' THEN
    RETURN v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS', 'FINANCE_OFFICER', 'ACCOUNTANT', 'PAYROLL_OFFICER', 'HR_ADMIN', 'PROJECT_MANAGER', 'SITE_ADMIN', 'SITE_ACCOUNTANT');
  ELSIF p_scope = 'WORKER_COMPANY' THEN
    RETURN v_role IN ('SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_OFFICER', 'ACCOUNTANT', 'PAYROLL_OFFICER', 'HR_ADMIN');
  END IF;

  RETURN false;
END;
$function$;

ALTER FUNCTION public.uboq_actor_has_finance_payroll_access(text)
  OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_actor_has_finance_payroll_access(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_finance_payroll_access(text) TO oserp_compat_app, oserp_preview_runtime_app;

-- 1. PettyCashAccount: FORCE RLS (project-scoped via uboq_check_tenant_rls; company-level via authorized Finance/Admin or custodian)
ALTER TABLE public."PettyCashAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashAccount" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_petty_cash_scope ON public."PettyCashAccount";
CREATE POLICY rls_restrictive_petty_cash_scope ON public."PettyCashAccount"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId"))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('PETTY_CASH'))
  );

DROP POLICY IF EXISTS rls_permissive_petty_cash_app ON public."PettyCashAccount";
CREATE POLICY rls_permissive_petty_cash_app ON public."PettyCashAccount"
  AS PERMISSIVE FOR ALL TO oserp_compat_app, oserp_preview_runtime_app
  USING (true) WITH CHECK (true);

-- 2. PaymentBatch: FORCE RLS (strict Finance/Payroll/Admin + payrollPeriod project tenant check)
ALTER TABLE public."PaymentBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentBatch" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_payment_batch_scope ON public."PaymentBatch";
CREATE POLICY rls_restrictive_payment_batch_scope ON public."PaymentBatch"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH')
    AND (
      "payrollPeriodId" IS NULL
      OR public.uboq_resolve_payroll_period_project("payrollPeriodId") IS NULL
      OR public.uboq_check_tenant_rls(public.uboq_resolve_payroll_period_project("payrollPeriodId"))
    )
  )
  WITH CHECK (
    public.uboq_actor_has_finance_payroll_access('PAYMENT_BATCH')
    AND (
      "payrollPeriodId" IS NULL
      OR public.uboq_resolve_payroll_period_project("payrollPeriodId") IS NULL
      OR public.uboq_check_tenant_rls(public.uboq_resolve_payroll_period_project("payrollPeriodId"))
    )
  );

DROP POLICY IF EXISTS rls_permissive_payment_batch_app ON public."PaymentBatch";
CREATE POLICY rls_permissive_payment_batch_app ON public."PaymentBatch"
  AS PERMISSIVE FOR ALL TO oserp_compat_app, oserp_preview_runtime_app
  USING (true) WITH CHECK (true);

-- 3. Worker: FORCE RLS (project-scoped workers via uboq_check_tenant_rls + HR/Payroll/PM/SiteAdmin role; company workers HR/Payroll/Admin only)
ALTER TABLE public."Worker" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Worker" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_worker_scope ON public."Worker";
CREATE POLICY rls_restrictive_worker_scope ON public."Worker"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('WORKER_PROJECT'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('WORKER_COMPANY'))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_check_tenant_rls("projectId") AND public.uboq_actor_has_finance_payroll_access('WORKER_PROJECT'))
    OR ("projectId" IS NULL AND public.uboq_actor_has_finance_payroll_access('WORKER_COMPANY'))
  );

DROP POLICY IF EXISTS rls_permissive_worker_app ON public."Worker";
CREATE POLICY rls_permissive_worker_app ON public."Worker"
  AS PERMISSIVE FOR ALL TO oserp_compat_app, oserp_preview_runtime_app
  USING (true) WITH CHECK (true);

-- 4. PayrollBankAccount: FORCE RLS (strict Treasury/Finance/Payroll/Global Admin only — zero access for ordinary project users/guests)
ALTER TABLE public."PayrollBankAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PayrollBankAccount" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_restrictive_payroll_bank_scope ON public."PayrollBankAccount";
CREATE POLICY rls_restrictive_payroll_bank_scope ON public."PayrollBankAccount"
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'))
  WITH CHECK (public.uboq_actor_has_finance_payroll_access('PAYROLL_BANK'));

DROP POLICY IF EXISTS rls_permissive_payroll_bank_app ON public."PayrollBankAccount";
CREATE POLICY rls_permissive_payroll_bank_app ON public."PayrollBankAccount"
  AS PERMISSIVE FOR ALL TO oserp_compat_app, oserp_preview_runtime_app
  USING (true) WITH CHECK (true);

-- Least-privilege DML grants ONLY AFTER FORCE RLS + restrictive policies are active (no DELETE, no TRUNCATE)
GRANT SELECT, INSERT, UPDATE ON public."PettyCashAccount" TO oserp_compat_app, oserp_preview_runtime_app;
GRANT SELECT, INSERT, UPDATE ON public."PaymentBatch" TO oserp_compat_app, oserp_preview_runtime_app;
GRANT SELECT, INSERT, UPDATE ON public."Worker" TO oserp_compat_app, oserp_preview_runtime_app;
GRANT SELECT, INSERT, UPDATE ON public."PayrollBankAccount" TO oserp_compat_app, oserp_preview_runtime_app;
