BEGIN;
DO $guard$ BEGIN
IF current_database() <> 'oserp_uboq_preview' OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-jolly-bird-bcrfzacf' OR current_user <> 'neondb_owner' THEN RAISE EXCEPTION 'Unexpected Preview identity'; END IF;
END $guard$;
CREATE FUNCTION public.phase9_recent_project_ids(p_user_id text, p_session_version text, p_proof text)
RETURNS TABLE(project_id text)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $recent$
 SELECT a."transactionId"::text
 FROM public."AuditLog" a
 JOIN public."User" u ON u.id = a."userId"
 WHERE current_database() = 'oserp_uboq_preview'
   AND current_setting('neon.branch_id',true) = 'br-jolly-bird-bcrfzacf'
   AND u.id = p_user_id AND u."sessionVersion"::text = p_session_version
   AND u.role IN ('SUPER_ADMIN','SYSTEM_ADMIN')
   AND u.status = 'ACTIVE' AND NOT COALESCE(u."mustChangePassword",false)
   AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= CURRENT_TIMESTAMP)
   AND public.uboq_verify_signed_rls_proof('__PROJECT_DISCOVERY__',p_user_id,p_session_version,p_proof) IS TRUE
   AND a."moduleName" = 'PROCUREMENT_BENCHMARK' AND a."actionType" = 'BENCHMARK_IMPORTED'
   AND a."transactionId" ~ '^[a-zA-Z0-9_-]{1,128}$'
 GROUP BY a."transactionId"
 ORDER BY max(a."createdAt") DESC, a."transactionId"
 LIMIT 12
$recent$;
REVOKE ALL ON FUNCTION public.phase9_recent_project_ids(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase9_recent_project_ids(text,text,text) TO oserp_preview_runtime_app;
COMMIT;
