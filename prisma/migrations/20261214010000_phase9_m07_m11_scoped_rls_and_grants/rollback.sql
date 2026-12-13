-- Rollback for 20261214010000_phase9_m07_m11_scoped_rls_and_grants
-- Revokes runtime grants first (fail-closed), then drops policies and helper function.

REVOKE SELECT, INSERT, UPDATE ON public."PettyCashAccount" FROM oserp_compat_app, oserp_preview_runtime_app;
REVOKE SELECT, INSERT, UPDATE ON public."PaymentBatch" FROM oserp_compat_app, oserp_preview_runtime_app;
REVOKE SELECT, INSERT, UPDATE ON public."Worker" FROM oserp_compat_app, oserp_preview_runtime_app;
REVOKE SELECT, INSERT, UPDATE ON public."PayrollBankAccount" FROM oserp_compat_app, oserp_preview_runtime_app;

DROP POLICY IF EXISTS rls_permissive_petty_cash_app ON public."PettyCashAccount";
DROP POLICY IF EXISTS rls_restrictive_petty_cash_scope ON public."PettyCashAccount";
ALTER TABLE public."PettyCashAccount" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PettyCashAccount" DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_permissive_payment_batch_app ON public."PaymentBatch";
DROP POLICY IF EXISTS rls_restrictive_payment_batch_scope ON public."PaymentBatch";
ALTER TABLE public."PaymentBatch" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentBatch" DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_permissive_worker_app ON public."Worker";
DROP POLICY IF EXISTS rls_restrictive_worker_scope ON public."Worker";
ALTER TABLE public."Worker" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Worker" DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_permissive_payroll_bank_app ON public."PayrollBankAccount";
DROP POLICY IF EXISTS rls_restrictive_payroll_bank_scope ON public."PayrollBankAccount";
ALTER TABLE public."PayrollBankAccount" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PayrollBankAccount" DISABLE ROW LEVEL SECURITY;

DROP FUNCTION IF EXISTS public.uboq_actor_has_finance_payroll_access(text);
