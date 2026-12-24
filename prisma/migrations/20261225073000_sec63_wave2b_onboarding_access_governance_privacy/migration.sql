-- Controlled Additive Migration #66: Section 63 V2.1 Wave 2B (Workstreams 63.5, 63.6 & Section 19)
-- Six-Stage Onboarding, Branding, PCAB/Bond Tracking, OOO Proxy Approvals, MFA, RA 10173 Privacy & Retention Matrix
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected (195 -> 199 FORCE RLS tables).

ALTER TABLE public."User"
  ADD COLUMN IF NOT EXISTS "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "mfaEnforced" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "mfaSecretEncrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "mfaEnrolledAt" TIMESTAMP(3);

ALTER TABLE public."Project"
  ADD COLUMN IF NOT EXISTS "performanceBondProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "performanceBondNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "performanceBondAmount" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "performanceBondExpiryDate" TIMESTAMP(3);

ALTER TABLE public."Company"
  ADD COLUMN IF NOT EXISTS "secondaryLogoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "letterheadUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "accentColor" TEXT,
  ADD COLUMN IF NOT EXISTS "brandingVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "pcabLicenseNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "pcabCategory" TEXT,
  ADD COLUMN IF NOT EXISTS "pcabClassification" TEXT,
  ADD COLUMN IF NOT EXISTS "pcabSizeRangeCap" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "pcabExpiryDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "dpoName" TEXT,
  ADD COLUMN IF NOT EXISTS "dpoEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "dpoPhone" TEXT;

CREATE TABLE IF NOT EXISTS public."OnboardingWizardState" (
  "id"                  TEXT NOT NULL,
  "tenantId"            TEXT NOT NULL,
  "companyId"           TEXT NOT NULL,
  "currentStage"        INTEGER NOT NULL DEFAULT 1,
  "completedStagesJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "deferredStagesJson"  JSONB NOT NULL DEFAULT '[]'::jsonb,
  "draftPayloadJson"    JSONB NOT NULL DEFAULT '{}'::jsonb,
  "orgTemplate"         TEXT NOT NULL DEFAULT 'STANDARD',
  "readinessScore"      INTEGER NOT NULL DEFAULT 0,
  "completedAt"         TIMESTAMP(3),
  "updatedById"         TEXT,
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "OnboardingWizardState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnboardingWizardState_tenantId_companyId_key" UNIQUE ("tenantId", "companyId"),
  CONSTRAINT "OnboardingWizardState_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_onboarding_stage" CHECK ("currentStage" BETWEEN 1 AND 6),
  CONSTRAINT "chk_onboarding_org_template" CHECK ("orgTemplate" IN ('SIMPLIFIED', 'STANDARD', 'COMPREHENSIVE'))
);

CREATE TABLE IF NOT EXISTS public."ApprovalProxyDelegation" (
  "id"                TEXT NOT NULL,
  "tenantId"          TEXT NOT NULL,
  "companyId"         TEXT NOT NULL,
  "projectId"         TEXT,
  "delegatorUserId"   TEXT NOT NULL,
  "proxyUserId"       TEXT NOT NULL,
  "moduleScopeJson"   JSONB NOT NULL DEFAULT '["MRF","CANVASS","PO","BILLING"]'::jsonb,
  "maxApprovalAmount" DECIMAL(18, 2) NOT NULL,
  "reason"            TEXT NOT NULL,
  "validFrom"         TIMESTAMP(3) NOT NULL,
  "validTo"           TIMESTAMP(3) NOT NULL,
  "status"            TEXT NOT NULL DEFAULT 'ACTIVE',
  "revokedAt"         TIMESTAMP(3),
  "revokedById"       TEXT,
  "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ApprovalProxyDelegation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApprovalProxyDelegation_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_proxy_no_self_delegation" CHECK ("delegatorUserId" <> "proxyUserId"),
  CONSTRAINT "chk_proxy_valid_window" CHECK ("validTo" > "validFrom"),
  CONSTRAINT "chk_proxy_status" CHECK ("status" IN ('ACTIVE', 'EXPIRED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS "ApprovalProxyDelegation_tenant_proxy_status_idx"
  ON public."ApprovalProxyDelegation"("tenantId", "proxyUserId", "status");

CREATE TABLE IF NOT EXISTS public."DataSubjectRequest" (
  "id"                     TEXT NOT NULL,
  "tenantId"               TEXT NOT NULL,
  "requesterEmail"         TEXT NOT NULL,
  "requestType"            TEXT NOT NULL,
  "lawfulBasis"            TEXT NOT NULL DEFAULT 'CONSENT',
  "status"                 TEXT NOT NULL DEFAULT 'OPEN',
  "statutoryRetentionHold" BOOLEAN NOT NULL DEFAULT false,
  "notes"                  TEXT,
  "resolvedById"           TEXT,
  "resolvedAt"             TIMESTAMP(3),
  "createdAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DataSubjectRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataSubjectRequest_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_dsr_request_type" CHECK ("requestType" IN ('ACCESS', 'CORRECTION', 'ERASURE', 'PORTABILITY')),
  CONSTRAINT "chk_dsr_status" CHECK ("status" IN ('OPEN', 'IN_REVIEW', 'FULFILLED', 'DEFERRED_STATUTORY_HOLD', 'REJECTED'))
);

CREATE TABLE IF NOT EXISTS public."RetentionPolicyRule" (
  "id"                 TEXT NOT NULL,
  "tenantId"           TEXT,
  "recordCategory"     TEXT NOT NULL,
  "retentionYears"     INTEGER NOT NULL,
  "legalBasis"         TEXT NOT NULL,
  "allowAnonymization" BOOLEAN NOT NULL DEFAULT false,
  "immutableLock"      BOOLEAN NOT NULL DEFAULT true,
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RetentionPolicyRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RetentionPolicyRule_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_retention_years" CHECK ("retentionYears" BETWEEN 1 AND 25)
);

-- Seed configurable default BIR vs RA 10173 retention matrix (idempotent)
INSERT INTO public."RetentionPolicyRule" ("id", "tenantId", "recordCategory", "retentionYears", "legalBasis", "allowAnonymization", "immutableLock")
VALUES
  ('ret_bir_financial_ledgers', NULL, 'FINANCIAL_LEDGERS', 10, 'BIR RR 17-2013 / NIRC Sec. 235 (10-Year Statutory Retention)', false, true),
  ('ret_bir_tax_invoices', NULL, 'TAX_INVOICES_AND_2307', 10, 'BIR Statutory Invoicing & CWT Form 2307 Retention', false, true),
  ('ret_audit_trails', NULL, 'SECURITY_AND_APPROVAL_AUDITS', 10, 'Financial & Governance Audit Integrity', false, true),
  ('ret_ra10173_personal_data', NULL, 'EMPLOYEE_PERSONAL_DATA', 5, 'RA 10173 Data Privacy Act & Labor Code Reconciliation', true, false)
ON CONFLICT ("id") DO NOTHING;

-- Grants to exact runtime roles
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."OnboardingWizardState" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."ApprovalProxyDelegation" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."DataSubjectRequest" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON public."RetentionPolicyRule" TO oserp_compat_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public."OnboardingWizardState" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."ApprovalProxyDelegation" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."DataSubjectRequest" TO oserp_preview_runtime_app;
    GRANT SELECT, INSERT, UPDATE ON public."RetentionPolicyRule" TO oserp_preview_runtime_app;
  END IF;
END $$;

-- FORCE ROW LEVEL SECURITY (195 -> 199)
ALTER TABLE public."OnboardingWizardState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OnboardingWizardState" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ApprovalProxyDelegation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ApprovalProxyDelegation" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."DataSubjectRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DataSubjectRequest" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."RetentionPolicyRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RetentionPolicyRule" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_deny_legacy_on_onboarding ON public."OnboardingWizardState";
CREATE POLICY rls_deny_legacy_on_onboarding ON public."OnboardingWizardState" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_proxy ON public."ApprovalProxyDelegation";
CREATE POLICY rls_deny_legacy_on_proxy ON public."ApprovalProxyDelegation" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_dsr ON public."DataSubjectRequest";
CREATE POLICY rls_deny_legacy_on_dsr ON public."DataSubjectRequest" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS rls_deny_legacy_on_retention ON public."RetentionPolicyRule";
CREATE POLICY rls_deny_legacy_on_retention ON public."RetentionPolicyRule" AS RESTRICTIVE FOR ALL TO oserp_legacy_app USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_onboarding ON public."OnboardingWizardState";
CREATE POLICY rls_permissive_onboarding ON public."OnboardingWizardState" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_proxy ON public."ApprovalProxyDelegation";
CREATE POLICY rls_permissive_proxy ON public."ApprovalProxyDelegation" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_dsr ON public."DataSubjectRequest";
CREATE POLICY rls_permissive_dsr ON public."DataSubjectRequest" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_permissive_retention ON public."RetentionPolicyRule";
CREATE POLICY rls_permissive_retention ON public."RetentionPolicyRule" AS PERMISSIVE FOR ALL TO public USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_onboarding ON public."OnboardingWizardState";
CREATE POLICY rls_restrictive_onboarding ON public."OnboardingWizardState" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_proxy ON public."ApprovalProxyDelegation";
CREATE POLICY rls_restrictive_proxy ON public."ApprovalProxyDelegation" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_dsr ON public."DataSubjectRequest";
CREATE POLICY rls_restrictive_dsr ON public."DataSubjectRequest" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.sec63_actor_has_tenant_access("tenantId"))
  WITH CHECK (public.sec63_actor_has_tenant_access("tenantId"));

DROP POLICY IF EXISTS rls_restrictive_retention ON public."RetentionPolicyRule";
CREATE POLICY rls_restrictive_retention ON public."RetentionPolicyRule" AS RESTRICTIVE FOR SELECT TO oserp_compat_app
  USING ("tenantId" IS NULL OR public.sec63_actor_has_tenant_access("tenantId"));
