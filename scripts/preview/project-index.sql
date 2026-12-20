BEGIN;
DO $$ BEGIN IF current_database() <> 'oserp_uboq_preview' OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-jolly-bird-bcrfzacf' THEN RAISE EXCEPTION 'Preview only'; END IF; END $$;
CREATE VIEW public.p9_preview_report_index WITH (security_barrier=true) AS
SELECT t."projectId",t."reportCode",t.title,t.status,t."createdAt"
FROM public."AIGeneratedReport" t
JOIN public."User" u ON u.id=current_setting('app.current_user_id',true)
WHERE current_database()='oserp_uboq_preview' AND current_setting('neon.branch_id',true)='br-jolly-bird-bcrfzacf'
AND u.role IN ('SUPER_ADMIN','SYSTEM_ADMIN')
AND t."projectId"=current_setting('app.current_project_id',true)
AND public.uboq_verify_signed_rls_proof(t."projectId",u.id,current_setting('app.current_session_version',true),current_setting('app.current_rls_proof',true)) IS TRUE
AND public.uboq_verify_bound_actor_for_project(t."projectId",u.id,current_setting('app.current_session_version',true)) IS TRUE;
REVOKE ALL ON public.p9_preview_report_index FROM PUBLIC;
GRANT SELECT ON public.p9_preview_report_index TO oserp_preview_runtime_app;

CREATE VIEW public.p9_preview_score_index WITH (security_barrier=true) AS
SELECT t."projectId",t."riskLevel",t."validationConfidenceScore",t."latestValidationDate"
FROM public."ProjectValidationScore" t
JOIN public."User" u ON u.id=current_setting('app.current_user_id',true)
WHERE current_database()='oserp_uboq_preview' AND current_setting('neon.branch_id',true)='br-jolly-bird-bcrfzacf'
AND u.role IN ('SUPER_ADMIN','SYSTEM_ADMIN')
AND t."projectId"=current_setting('app.current_project_id',true)
AND public.uboq_verify_signed_rls_proof(t."projectId",u.id,current_setting('app.current_session_version',true),current_setting('app.current_rls_proof',true)) IS TRUE
AND public.uboq_verify_bound_actor_for_project(t."projectId",u.id,current_setting('app.current_session_version',true)) IS TRUE;
REVOKE ALL ON public.p9_preview_score_index FROM PUBLIC;
GRANT SELECT ON public.p9_preview_score_index TO oserp_preview_runtime_app;
COMMIT;
