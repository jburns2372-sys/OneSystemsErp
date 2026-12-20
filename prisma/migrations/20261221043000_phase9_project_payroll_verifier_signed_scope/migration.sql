-- Controlled Additive Migration #46: Allow oserp_company_payroll_verifier inside
-- uboq_h02_project_payroll_workers() to read/lock the exact single signed active project
-- (public.uboq_check_tenant_rls(id)) when employerId IS NULL, aligning Project's
-- rls_restrictive_tenant_scope with the explicit IF p."employerId" IS NULL branch in
-- 20261113090000_g02_bounded_cleanup_project_payroll and
-- 20261113093000_g02_project_cutoff_compatibility.
--
-- Security invariants preserved:
--   1. Company payroll (app.current_project_id unset) evaluates uboq_check_tenant_rls(id)=false,
--      so oserp_company_payroll_verifier remains strictly limited to verified-employer projects.
--   2. Cross-project reads remain denied (uboq_check_tenant_rls(id) only matches the single
--      HMAC-signed active project bound to an active verified session).
--   3. uboq_h02_project_payroll_workers() continues enforcing uboq_h02_ordinary_allowed()
--      before and after row lock and continues enforcing Employer verificationState='VERIFIED'
--      whenever employerId IS NOT NULL.
--   4. No change to oserp_compat_app, oserp_legacy_app, oserp_preview_runtime_app, or WITH CHECK.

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
