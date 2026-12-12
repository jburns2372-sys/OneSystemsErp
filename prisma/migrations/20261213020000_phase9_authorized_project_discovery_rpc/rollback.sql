-- Rollback for 20261213020000_phase9_authorized_project_discovery_rpc
-- Non-destructive: drops only the read-only project discovery RPC without altering tables, RLS policies, or data.

REVOKE ALL ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM oserp_preview_runtime_app;
REVOKE ALL ON FUNCTION public.phase9_list_authorized_project_ids(text, text, text) FROM oserp_compat_app;
DROP FUNCTION IF EXISTS public.phase9_list_authorized_project_ids(text, text, text);
