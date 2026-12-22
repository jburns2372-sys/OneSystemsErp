-- Rollback for Migration #60: Restore oserp_migrations_owner ownership where role exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_migrations_owner') THEN
    ALTER FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) OWNER TO oserp_migrations_owner;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.uboq_actor_has_executive_sensitive_access(text, text) TO oserp_compat_app;
