-- Exact Rollback for Migration #47 (20261221044000_phase9_project_payroll_verifier_ordinary_scope)
ALTER POLICY rls_restrictive_tenant_scope ON public."Project"
  USING (
    CASE
      WHEN current_user = 'oserp_company_payroll_verifier'::name THEN
        (("employerId" IS NOT NULL) AND ("employerOwnershipVerifiedAt" IS NOT NULL))
        OR public.uboq_check_tenant_rls(id)
      ELSE public.uboq_check_tenant_rls(id)
    END
  )
  WITH CHECK (public.uboq_check_tenant_rls(id));
