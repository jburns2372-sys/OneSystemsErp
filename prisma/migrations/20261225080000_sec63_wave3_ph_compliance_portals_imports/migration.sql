-- Controlled Additive Migration #67: Section 63 V2.1 Wave 3 (Workstreams 63.7, 63.8 & Sections 11-15)
-- Scoped External Portals, Centralized Data Import Center + Atomic Rollback, AI Anomaly Alerts
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected (199 -> 202 FORCE RLS tables).

CREATE TABLE IF NOT EXISTS public."ExternalPortalToken" (
  "id"             TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  "companyId"      TEXT NOT NULL,
  "projectId"      TEXT NOT NULL,
  "portalType"     TEXT NOT NULL,
  "entityType"     TEXT NOT NULL,
  "entityId"       TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "tokenHash"      TEXT NOT NULL,
  "watermarkText"  TEXT NOT NULL,
  "expiresAt"      TIMESTAMP(3) NOT NULL,
  "revokedAt"      TIMESTAMP(3),
  "accessCount"    INTEGER NOT NULL DEFAULT 0,
  "lastAccessedAt" TIMESTAMP(3),
  "createdById"    TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ExternalPortalToken_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExternalPortalToken_tokenHash_key" UNIQUE ("tokenHash"),
  CONSTRAINT "ExternalPortalToken_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_portal_type" CHECK ("portalType" IN ('SUBCONTRACTOR', 'CLIENT'))
);

CREATE TABLE IF NOT EXISTS public."ImportBatch" (
  "id"                    TEXT NOT NULL,
  "tenantId"              TEXT NOT NULL,
  "companyId"             TEXT NOT NULL,
  "templateType"          TEXT NOT NULL,
  "fileName"              TEXT NOT NULL,
  "fileSha256"            TEXT NOT NULL,
  "totalRows"             INTEGER NOT NULL DEFAULT 0,
  "validRows"             INTEGER NOT NULL DEFAULT 0,
  "errorRows"             INTEGER NOT NULL DEFAULT 0,
  "duplicateRows"         INTEGER NOT NULL DEFAULT 0,
  "status"                TEXT NOT NULL DEFAULT 'UPLOADED',
  "downstreamPosted"      BOOLEAN NOT NULL DEFAULT false,
  "authorizedById"        TEXT,
  "authorizedAt"          TIMESTAMP(3),
  "rolledBackById"        TEXT,
  "rolledBackAt"          TIMESTAMP(3),
  "importedRecordIdsJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "errorSummaryJson"      JSONB NOT NULL DEFAULT '[]'::jsonb,
  "createdById"           TEXT NOT NULL,
  "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImportBatch_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_import_batch_status"
    CHECK ("status" IN ('UPLOADED', 'VALIDATED', 'AUTHORIZED', 'IMPORTED', 'ROLLED_BACK', 'FAILED'))
);

CREATE TABLE IF NOT EXISTS public."AiAnomalyAlert" (
  "id"                TEXT NOT NULL,
  "tenantId"          TEXT NOT NULL,
  "companyId"         TEXT NOT NULL,
  "projectId"         TEXT,
  "alertType"         TEXT NOT NULL,
  "severity"          TEXT NOT NULL DEFAULT 'MEDIUM',
  "entityType"        TEXT NOT NULL,
  "entityId"          TEXT NOT NULL,
  "reason"            TEXT NOT NULL,
  "comparisonJson"    JSONB NOT NULL DEFAULT '{}'::jsonb,
  "recommendedAction" TEXT NOT NULL,
  "reviewStatus"      TEXT NOT NULL DEFAULT 'OPEN',
  "reviewedById"      TEXT,
  "reviewedAt"        TIMESTAMP(3),
  "reviewNotes"       TEXT,
  "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AiAnomalyAlert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiAnomalyAlert_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_ai_anomaly_review_status"
    CHECK ("reviewStatus" IN ('OPEN', 'UNDER_REVIEW', 'CONFIRMED', 'DISMISSED'))
);

-- Grants to exact runtime roles
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."ExternalPortalToken" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."ImportBatch" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."AiAnomalyAlert" TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."ExternalPortalToken" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."ImportBatch" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."AiAnomalyAlert" TO oserp_preview_runtime_app;
  END IF;
END $$;

-- FORCE ROW LEVEL SECURITY (199 -> 202)
ALTER TABLE public."ExternalPortalToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ExternalPortalToken" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ImportBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ImportBatch" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AiAnomalyAlert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AiAnomalyAlert" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_deny_legacy_on_portal_token ON public."ExternalPortalToken";
CREATE POLICY rls_deny_legacy_on_portal_token ON public."ExternalPortalToken" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_import_batch ON public."ImportBatch";
CREATE POLICY rls_deny_legacy_on_import_batch ON public."ImportBatch" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_ai_anomaly ON public."AiAnomalyAlert";
CREATE POLICY rls_deny_legacy_on_ai_anomaly ON public."AiAnomalyAlert" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_portal_token ON public."ExternalPortalToken";
CREATE POLICY rls_permissive_portal_token ON public."ExternalPortalToken" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_import_batch ON public."ImportBatch";
CREATE POLICY rls_permissive_import_batch ON public."ImportBatch" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_ai_anomaly ON public."AiAnomalyAlert";
CREATE POLICY rls_permissive_ai_anomaly ON public."AiAnomalyAlert" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_portal_token ON public."ExternalPortalToken";
CREATE POLICY rls_restrictive_portal_token ON public."ExternalPortalToken" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_import_batch ON public."ImportBatch";
CREATE POLICY rls_restrictive_import_batch ON public."ImportBatch" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_ai_anomaly ON public."AiAnomalyAlert";
CREATE POLICY rls_restrictive_ai_anomaly ON public."AiAnomalyAlert" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));
