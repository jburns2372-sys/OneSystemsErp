-- Controlled Additive Migration #65: Section 63 V2.1 Wave 2A (Workstreams 63.3 & 63.4)
-- OSIPI Platform Control Center, Break-Glass Support UX Contract, Observe-Only Usage Metering,
-- Public Contractor Registration & Idempotent Provisioning State Machine
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected (191 -> 195 FORCE RLS tables).

CREATE TABLE IF NOT EXISTS public."ContractorRegistration" (
  "id"                         TEXT NOT NULL,
  "companyLegalName"           TEXT NOT NULL,
  "tradeName"                  TEXT,
  "authorizedRepName"          TEXT NOT NULL,
  "authorizedRepTitle"         TEXT NOT NULL,
  "businessEmail"              TEXT NOT NULL,
  "mobileNumber"               TEXT NOT NULL,
  "passwordHash"               TEXT NOT NULL,
  "acceptedTermsAt"            TIMESTAMP(3) NOT NULL,
  "acceptedPrivacyAt"          TIMESTAMP(3) NOT NULL,
  "acknowledgedDpoAt"          TIMESTAMP(3) NOT NULL,
  "emailVerificationTokenHash" TEXT,
  "emailVerificationExpiresAt" TIMESTAMP(3),
  "emailVerifiedAt"            TIMESTAMP(3),
  "corpVerificationStatus"     TEXT NOT NULL DEFAULT 'PENDING',
  "approvalStatus"             TEXT NOT NULL DEFAULT 'PENDING_EMAIL',
  "reviewedById"               TEXT,
  "reviewedAt"                 TIMESTAMP(3),
  "rejectionReason"            TEXT,
  "provisionedTenantId"        TEXT,
  "requestIp"                  TEXT,
  "createdAt"                  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ContractorRegistration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_contractor_reg_approval_status"
    CHECK ("approvalStatus" IN ('PENDING_EMAIL', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PROVISIONED')),
  CONSTRAINT "chk_contractor_reg_corp_status"
    CHECK ("corpVerificationStatus" IN ('PENDING', 'VERIFIED', 'FLAGGED', 'REJECTED'))
);

CREATE INDEX IF NOT EXISTS "ContractorRegistration_businessEmail_idx"
  ON public."ContractorRegistration"("businessEmail");
CREATE INDEX IF NOT EXISTS "ContractorRegistration_approvalStatus_createdAt_idx"
  ON public."ContractorRegistration"("approvalStatus", "createdAt");

CREATE TABLE IF NOT EXISTS public."TenantProvisioningRun" (
  "id"                 TEXT NOT NULL,
  "idempotencyKey"     TEXT NOT NULL,
  "registrationId"     TEXT,
  "tenantId"           TEXT,
  "currentStep"        TEXT NOT NULL DEFAULT 'INIT',
  "completedStepsJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "status"             TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  "lastError"          TEXT,
  "startedById"        TEXT,
  "startedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt"        TIMESTAMP(3),
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantProvisioningRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantProvisioningRun_idempotencyKey_key" UNIQUE ("idempotencyKey"),
  CONSTRAINT "TenantProvisioningRun_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_provisioning_status"
    CHECK ("status" IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'PAUSED'))
);

CREATE INDEX IF NOT EXISTS "TenantProvisioningRun_tenantId_idx" ON public."TenantProvisioningRun"("tenantId");
CREATE INDEX IF NOT EXISTS "TenantProvisioningRun_status_startedAt_idx" ON public."TenantProvisioningRun"("status", "startedAt");

CREATE TABLE IF NOT EXISTS public."SupportAccessGrant" (
  "id"                    TEXT NOT NULL,
  "tenantId"              TEXT NOT NULL,
  "companyId"             TEXT,
  "authorizedByUserId"    TEXT NOT NULL,
  "supportUserId"         TEXT,
  "reasonCode"            TEXT NOT NULL,
  "reasonDetail"          TEXT NOT NULL,
  "scopeType"             TEXT NOT NULL DEFAULT 'READ_ONLY',
  "elevationApprovedById" TEXT,
  "ttlHours"              INTEGER NOT NULL,
  "status"                TEXT NOT NULL DEFAULT 'ACTIVE',
  "startsAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt"             TIMESTAMP(3) NOT NULL,
  "revokedAt"             TIMESTAMP(3),
  "revokedByUserId"       TEXT,
  "accessLogJson"         JSONB NOT NULL DEFAULT '[]'::jsonb,
  "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SupportAccessGrant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportAccessGrant_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_support_grant_ttl"
    CHECK ("ttlHours" BETWEEN 1 AND 24),
  CONSTRAINT "chk_support_grant_scope"
    CHECK ("scopeType" IN ('READ_ONLY', 'ELEVATED_WRITE')),
  CONSTRAINT "chk_support_grant_status"
    CHECK ("status" IN ('ACTIVE', 'EXPIRED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS "SupportAccessGrant_tenantId_status_expiresAt_idx"
  ON public."SupportAccessGrant"("tenantId", "status", "expiresAt");
CREATE INDEX IF NOT EXISTS "SupportAccessGrant_supportUserId_status_idx"
  ON public."SupportAccessGrant"("supportUserId", "status");

CREATE TABLE IF NOT EXISTS public."TenantUsageMetric" (
  "id"                      TEXT NOT NULL,
  "tenantId"                TEXT NOT NULL,
  "periodKey"               TEXT NOT NULL,
  "activeUsersCount"        INTEGER NOT NULL DEFAULT 0,
  "registeredProjectsCount" INTEGER NOT NULL DEFAULT 0,
  "activeProjectsCount"     INTEGER NOT NULL DEFAULT 0,
  "storageBytes"            BIGINT NOT NULL DEFAULT 0,
  "aiQueriesCount"          INTEGER NOT NULL DEFAULT 0,
  "supportEventsCount"      INTEGER NOT NULL DEFAULT 0,
  "enforcementMode"         TEXT NOT NULL DEFAULT 'OBSERVE_ONLY',
  "capturedAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantUsageMetric_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantUsageMetric_tenantId_periodKey_key" UNIQUE ("tenantId", "periodKey"),
  CONSTRAINT "TenantUsageMetric_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_usage_metric_enforcement_mode"
    CHECK ("enforcementMode" = 'OBSERVE_ONLY')
);

CREATE INDEX IF NOT EXISTS "TenantUsageMetric_periodKey_idx" ON public."TenantUsageMetric"("periodKey");

-- Least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."ContractorRegistration" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantProvisioningRun" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."SupportAccessGrant" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantUsageMetric" TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."ContractorRegistration" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantProvisioningRun" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."SupportAccessGrant" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."TenantUsageMetric" TO oserp_preview_runtime_app;
  END IF;
END $$;

-- FORCE ROW LEVEL SECURITY on all 4 new tables (191 -> 195)
ALTER TABLE public."ContractorRegistration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ContractorRegistration" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."TenantProvisioningRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TenantProvisioningRun" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SupportAccessGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SupportAccessGrant" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."TenantUsageMetric" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TenantUsageMetric" FORCE ROW LEVEL SECURITY;

-- Deny legacy role
DROP POLICY IF EXISTS rls_deny_legacy_on_contractor_reg ON public."ContractorRegistration";
CREATE POLICY rls_deny_legacy_on_contractor_reg ON public."ContractorRegistration" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_provisioning_run ON public."TenantProvisioningRun";
CREATE POLICY rls_deny_legacy_on_provisioning_run ON public."TenantProvisioningRun" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_support_grant ON public."SupportAccessGrant";
CREATE POLICY rls_deny_legacy_on_support_grant ON public."SupportAccessGrant" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_usage_metric ON public."TenantUsageMetric";
CREATE POLICY rls_deny_legacy_on_usage_metric ON public."TenantUsageMetric" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);

-- Permissive base policies
DROP POLICY IF EXISTS rls_permissive_contractor_reg ON public."ContractorRegistration";
CREATE POLICY rls_permissive_contractor_reg ON public."ContractorRegistration" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_provisioning_run ON public."TenantProvisioningRun";
CREATE POLICY rls_permissive_provisioning_run ON public."TenantProvisioningRun" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_support_grant ON public."SupportAccessGrant";
CREATE POLICY rls_permissive_support_grant ON public."SupportAccessGrant" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_usage_metric ON public."TenantUsageMetric";
CREATE POLICY rls_permissive_usage_metric ON public."TenantUsageMetric" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);

-- Tenant-scoped restrictive policies for SupportAccessGrant & TenantUsageMetric
DROP POLICY IF EXISTS rls_restrictive_support_grant_select ON public."SupportAccessGrant";
CREATE POLICY rls_restrictive_support_grant_select
  ON public."SupportAccessGrant" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_support_grant_write ON public."SupportAccessGrant";
CREATE POLICY rls_restrictive_support_grant_write
  ON public."SupportAccessGrant" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_is_tenant_admin("tenantId"))
  WITH CHECK (public.sec63_actor_is_tenant_admin("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_usage_metric_select ON public."TenantUsageMetric";
CREATE POLICY rls_restrictive_usage_metric_select
  ON public."TenantUsageMetric" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"));
