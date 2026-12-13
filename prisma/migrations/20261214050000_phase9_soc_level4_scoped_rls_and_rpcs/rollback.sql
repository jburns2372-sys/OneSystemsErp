-- Forward-only logical rollback for Step 5: 20261214050000_phase9_soc_level4_scoped_rls_and_rpcs
-- Execute ONLY via authorized DBA custody (oserp_preview_migrate_admin / oserp_migrations_owner).
-- Preserves all existing genuine SecurityEvent, SecurityIncident, CountermeasureLog, and Archive rows.

DO $preview_soc_revokes$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text) FROM oserp_preview_runtime_app';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.uboq_actor_has_soc_admin_access() FROM oserp_preview_runtime_app';
    EXECUTE 'REVOKE ALL ON TABLE public."SecurityIncident", public."SecurityRule", public."SecuritySimulationScenario", public."SecuritySimulationRun", public."SecuritySimulationCampaign", public."ThreatIp", public."CountermeasureLog", public."SecuritySimulationArchive" FROM oserp_preview_runtime_app';
    EXECUTE 'REVOKE UPDATE ON TABLE public."SecurityEvent" FROM oserp_preview_runtime_app';
  END IF;
END $preview_soc_revokes$;

REVOKE EXECUTE ON FUNCTION public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text)
  FROM oserp_compat_app;
DROP FUNCTION IF EXISTS public.phase9_soc_archive_and_cleanup_synthetic(text, text, text, boolean, text);

DO $rb_soc$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'SecurityIncident',
    'SecurityRule',
    'SecuritySimulationScenario',
    'SecuritySimulationRun',
    'SecuritySimulationCampaign',
    'ThreatIp',
    'CountermeasureLog',
    'SecuritySimulationArchive'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM oserp_compat_app', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_soc_admin_only ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_soc_admin_app ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_restrictive_soc_append_only ON public.%I', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rls_permissive_soc_append_app ON public.%I', v_tbl);
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', v_tbl);
  END LOOP;
END $rb_soc$;

DROP POLICY IF EXISTS rls_restrictive_soc_event_select ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_restrictive_soc_event_update ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_app ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_insert ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_select_update ON public."SecurityEvent";
DROP POLICY IF EXISTS rls_permissive_soc_event_update ON public."SecurityEvent";
REVOKE UPDATE ON TABLE public."SecurityEvent" FROM oserp_compat_app;
ALTER TABLE public."SecurityEvent" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SecurityEvent" DISABLE ROW LEVEL SECURITY;

REVOKE EXECUTE ON FUNCTION public.uboq_actor_has_soc_admin_access() FROM oserp_compat_app;
DROP FUNCTION IF EXISTS public.uboq_actor_has_soc_admin_access();
