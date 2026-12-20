-- Controlled Additive Migration #47: Use SECURITY DEFINER public.uboq_h02_ordinary_allowed(id, 'PAYROLL', 'INSERT')
-- (already granted to oserp_company_payroll_verifier in 20261113090000_g02_bounded_cleanup_project_payroll)
-- inside Project's rls_restrictive_tenant_scope for oserp_company_payroll_verifier instead of SECURITY INVOKER
-- uboq_check_tenant_rls(id), avoiding any new EXECUTE grants on internal RLS proof functions while enforcing
-- even stricter signed-project + bound-actor + PAYROLL canCreate + non-GUEST_USER authority.

ALTER POLICY rls_restrictive_tenant_scope ON public."Project"
  USING (
    CASE
      WHEN current_user = 'oserp_company_payroll_verifier'::name THEN
        (("employerId" IS NOT NULL) AND ("employerOwnershipVerifiedAt" IS NOT NULL))
        OR public.uboq_h02_ordinary_allowed(id, 'PAYROLL'::text, 'INSERT'::text)
      ELSE public.uboq_check_tenant_rls(id)
    END
  )
  WITH CHECK (public.uboq_check_tenant_rls(id));
