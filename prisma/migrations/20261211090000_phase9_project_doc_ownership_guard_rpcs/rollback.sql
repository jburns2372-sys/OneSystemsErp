-- Forward-only logical rollback for 20261211090000_phase9_project_doc_ownership_guard_rpcs
-- Execute ONLY via authorized DBA migration custody role (oserp_preview_migrate_admin / oserp_migrations_owner).
-- Preserves all existing project and UboqSourceDocument rows; drops only the two guard RPCs and SHA-256 index.

REVOKE EXECUTE ON FUNCTION public.phase9_check_document_ownership_scope(text,text,text,text,text,text,text[],numeric,integer,boolean)
  FROM oserp_compat_app;
REVOKE EXECUTE ON FUNCTION public.phase9_check_project_identity_scope(text,text,text,text,text,text)
  FROM oserp_compat_app;

DROP FUNCTION IF EXISTS public.phase9_check_document_ownership_scope(text,text,text,text,text,text,text[],numeric,integer,boolean);
DROP FUNCTION IF EXISTS public.phase9_check_project_identity_scope(text,text,text,text,text,text);
DROP INDEX IF EXISTS public."UboqSourceDocument_sha256Hash_idx";
