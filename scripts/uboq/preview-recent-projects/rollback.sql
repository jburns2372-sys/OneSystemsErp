BEGIN;
DO $guard$ BEGIN
IF current_database() <> 'oserp_uboq_preview' OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-jolly-bird-bcrfzacf' OR current_user <> 'neondb_owner' THEN RAISE EXCEPTION 'Unexpected Preview identity'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.phase9_recent_project_ids(text,text,text)')) IS DISTINCT FROM '8f9f62fa7f613bf6c342020f4497238b' THEN RAISE EXCEPTION 'Unexpected function version'; END IF;
END $guard$;
REVOKE EXECUTE ON FUNCTION public.phase9_recent_project_ids(text,text,text) FROM oserp_preview_runtime_app;
DROP FUNCTION public.phase9_recent_project_ids(text,text,text) RESTRICT;
COMMIT;
