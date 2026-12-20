BEGIN;
DO $$ BEGIN IF current_database() <> 'oserp_uboq_preview' OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-jolly-bird-bcrfzacf' THEN RAISE EXCEPTION 'Preview only'; END IF; END $$;
DROP VIEW public.p9_preview_report_index,public.p9_preview_score_index;
COMMIT;
