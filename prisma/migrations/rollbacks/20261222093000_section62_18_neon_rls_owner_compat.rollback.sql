-- Rollback for Controlled Additive Migration #58: Section 62.18 V1.2 Neon Cloud BYPASSRLS Owner Compatibility
-- Restores Migration #57 exact function ownership (oserp_migrations_owner) and removes _prisma_migrations ledger row.

ALTER FUNCTION public.uboq_h02_guard_ordinary_write() OWNER TO oserp_migrations_owner;
ALTER FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) OWNER TO oserp_migrations_owner;
ALTER FUNCTION public.phase9_transition_subcontract_package(text, text) OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.uboq_h02_guard_ordinary_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_create_governed_subcontract_package(jsonb, jsonb, jsonb) TO oserp_compat_app;
REVOKE ALL ON FUNCTION public.phase9_transition_subcontract_package(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_transition_subcontract_package(text, text) TO oserp_compat_app;

DELETE FROM public."_prisma_migrations"
WHERE migration_name = '20261222093000_section62_18_neon_rls_owner_compat';
