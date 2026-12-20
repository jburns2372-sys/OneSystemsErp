-- Exact Rollback for Migration #46 (20261221043000_phase9_project_payroll_verifier_signed_scope)
ALTER POLICY rls_restrictive_tenant_scope ON public."Project"
  USING (
    CASE
      WHEN current_user = 'oserp_company_payroll_verifier'::name THEN
        (("employerId" IS NOT NULL) AND ("employerOwnershipVerifiedAt" IS NOT NULL))
      ELSE public.uboq_check_tenant_rls(id)
    END
  )
  WITH CHECK (public.uboq_check_tenant_rls(id));
