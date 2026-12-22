-- Controlled Additive Migration #60: Section 62.18 V1.2 Neon Cloud BYPASSRLS Owner Compatibility
-- Aligns public.uboq_actor_has_executive_sensitive_access(text, text) ownership with the
-- database BYPASSRLS migration owner (oserp_migrations_owner on local PG18; neondb_owner on Neon Cloud)
-- matching Migration #58, so PROJECT_DIRECTOR and FINANCE_OFFICER executive target-budget RLS checks
-- succeed cleanly under oserp_preview_runtime_app on Neon Cloud while keeping PROJECT_MANAGER,
-- PROJECT_ENGINEER, and cross-project access strictly denied.

DO $$
DECLARE
  v_mig_bypass boolean := false;
  v_target_owner text;
BEGIN
  SELECT COALESCE(r.rolbypassrls, false) INTO v_mig_bypass
  FROM pg_roles r WHERE r.rolname = 'oserp_migrations_owner';

  IF v_mig_bypass THEN
    v_target_owner := 'oserp_migrations_owner';
  ELSE
    v_target_owner := current_user;
  END IF;

  EXECUTE format('ALTER FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) OWNER TO %I', v_target_owner);
END $$;

REVOKE ALL ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) TO oserp_compat_app;
