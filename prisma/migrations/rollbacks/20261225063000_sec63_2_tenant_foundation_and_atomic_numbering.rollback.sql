-- Reversible Rollback for Migration #64: Section 63 V2.1 Workstream 63.2
-- Preserves all existing Company, Project, User, and transaction data untouched.
-- Drop dependent tables/policies first, then drop SECURITY DEFINER helper functions.

ALTER TABLE public."Company" DROP CONSTRAINT IF EXISTS "Company_tenantId_fkey";
DROP INDEX IF EXISTS "Company_tenantId_idx";
DROP INDEX IF EXISTS "AiKnowledgeSource_tenantId_idx";
DROP INDEX IF EXISTS "AiKnowledgeChunk_tenantId_idx";

ALTER TABLE public."Company" DROP COLUMN IF EXISTS "tenantId";
ALTER TABLE public."AiKnowledgeSource" DROP COLUMN IF EXISTS "tenantId";
ALTER TABLE public."AiKnowledgeSource" DROP COLUMN IF EXISTS "isPlatformGlobal";
ALTER TABLE public."AiKnowledgeChunk" DROP COLUMN IF EXISTS "tenantId";

DROP TABLE IF EXISTS public."DocumentSequence";
DROP TABLE IF EXISTS public."TenantMembership";
DROP TABLE IF EXISTS public."Tenant";

DROP FUNCTION IF EXISTS public.sec63_next_document_number(text, text, text, integer, text, integer);
DROP FUNCTION IF EXISTS public.sec63_list_authorized_tenant_ids(text, text, text);
DROP FUNCTION IF EXISTS public.sec63_actor_is_tenant_admin(text);
DROP FUNCTION IF EXISTS public.sec63_actor_has_tenant_access(text);
