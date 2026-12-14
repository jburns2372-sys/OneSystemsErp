-- Rollback for 20261213020000_phase9_authorized_project_discovery_rpc
REVOKE ALL ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM oserp_compat_app;
DO $preview_revoke$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM oserp_preview_runtime_app';
  END IF;
END $preview_revoke$;
DROP FUNCTION IF EXISTS public.phase9_list_authorized_project_ids(text, text, text);
