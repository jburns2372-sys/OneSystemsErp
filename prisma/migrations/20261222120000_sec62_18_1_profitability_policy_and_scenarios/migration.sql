-- Controlled Additive Migration #62: Section 62.18.1 V1.1 Configurable Profitability Policy & Versioned Cost Scenarios
--
-- Strictly additive, non-destructive, reversible, FORCE-RLS protected:
--   1. public."ProjectProfitabilityPolicy": company-level (projectId IS NULL) and project-level
--      configurable minimum margin / maximum cost ratio / alert thresholds / tax-mode rules.
--   2. public."ProjectCostScenario": separately versioned, explicitly labeled synthetic training
--      scenarios & management recovery plans (NEVER overwrites approved V1.1 baselines or actuals).
--      Protected by strict executive-sensitive RLS (PROJECT_MANAGER / PROJECT_ENGINEER / GUEST /
--      cross-project actors strictly see 0 rows).

CREATE TABLE IF NOT EXISTS public."ProjectProfitabilityPolicy" (
  "id"                      TEXT NOT NULL,
  "projectId"               TEXT,
  "policyScope"             TEXT NOT NULL DEFAULT 'PROJECT_OVERRIDE',
  "policyName"              TEXT NOT NULL,
  "minTargetMarginPct"      DECIMAL(9, 4) NOT NULL DEFAULT 20.0000,
  "maxTotalCostRatioPct"    DECIMAL(9, 4) NOT NULL DEFAULT 80.0000,
  "greenThresholdPct"       DECIMAL(9, 4) NOT NULL DEFAULT 20.0000,
  "amberThresholdPct"       DECIMAL(9, 4) NOT NULL DEFAULT 15.0000,
  "orangeThresholdPct"      DECIMAL(9, 4) NOT NULL DEFAULT 10.0000,
  "redThresholdPct"         DECIMAL(9, 4) NOT NULL DEFAULT 0.0000,
  "taxMode"                 TEXT NOT NULL DEFAULT 'VAT_INCLUSIVE',
  "applicableVatRatePct"    DECIMAL(9, 4),
  "profitDefinition"        TEXT NOT NULL DEFAULT 'BEFORE_CORPORATE_INCOME_TAX',
  "indirectOverheadPctRef"  DECIMAL(9, 4) NOT NULL DEFAULT 5.0000,
  "adminAllocationPctRef"   DECIMAL(9, 4) NOT NULL DEFAULT 3.0000,
  "contingencyPctRef"       DECIMAL(9, 4) NOT NULL DEFAULT 2.0000,
  "isActive"                BOOLEAN NOT NULL DEFAULT true,
  "approvedById"            TEXT,
  "approvedAt"              TIMESTAMP(3),
  "createdAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ProjectProfitabilityPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectProfitabilityPolicy_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES public."Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_profit_policy_scope"
    CHECK ("policyScope" IN ('COMPANY_DEFAULT', 'PROJECT_OVERRIDE')),
  CONSTRAINT "chk_profit_policy_tax_mode"
    CHECK ("taxMode" IN ('VAT_INCLUSIVE', 'VAT_EXCLUSIVE', 'NON_VAT', 'ZERO_RATED')),
  CONSTRAINT "chk_profit_policy_ratio_sum"
    CHECK (ABS(("minTargetMarginPct" + "maxTotalCostRatioPct") - 100.0000) <= 0.01)
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectProfitabilityPolicy_projectId_active_key"
  ON public."ProjectProfitabilityPolicy"("projectId")
  WHERE "projectId" IS NOT NULL AND "isActive" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectProfitabilityPolicy_company_default_active_key"
  ON public."ProjectProfitabilityPolicy"("policyScope")
  WHERE "projectId" IS NULL AND "policyScope" = 'COMPANY_DEFAULT' AND "isActive" = true;

CREATE INDEX IF NOT EXISTS "ProjectProfitabilityPolicy_projectId_idx"
  ON public."ProjectProfitabilityPolicy"("projectId");

CREATE TABLE IF NOT EXISTS public."ProjectCostScenario" (
  "id"                      TEXT NOT NULL,
  "projectId"               TEXT NOT NULL,
  "scenarioCode"            TEXT NOT NULL,
  "scenarioName"            TEXT NOT NULL,
  "scenarioType"            TEXT NOT NULL DEFAULT 'SYNTHETIC_TRAINING_SCENARIO',
  "isSynthetic"             BOOLEAN NOT NULL DEFAULT true,
  "versionNumber"           INTEGER NOT NULL DEFAULT 1,
  "status"                  TEXT NOT NULL DEFAULT 'ACTIVE_SCENARIO',
  "netRevenueBasis"         DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "materialsBudget"         DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "directLaborBudget"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "equipmentBudget"         DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "subcontractBudget"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "otherDirectBudget"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "totalDirectCost"         DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "projectOverheadBudget"   DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "administrationBudget"    DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "contingencyBudget"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "otherIndirectBudget"     DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "totalIndirectCost"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "totalBudgetedCost"       DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "targetProfit"            DECIMAL(18, 2) NOT NULL DEFAULT 0,
  "targetMarginPct"         DECIMAL(9, 4) NOT NULL DEFAULT 0,
  "targetMarkupPct"         DECIMAL(9, 4) NOT NULL DEFAULT 0,
  "assumptionsJson"         JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdById"             TEXT,
  "createdAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ProjectCostScenario_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectCostScenario_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES public."Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_cost_scenario_type"
    CHECK ("scenarioType" IN ('SYNTHETIC_TRAINING_SCENARIO', 'MANAGEMENT_RECOVERY_PLAN', 'APPROVED_REVISION_PROPOSAL')),
  CONSTRAINT "chk_cost_scenario_status"
    CHECK ("status" IN ('DRAFT', 'ACTIVE_SCENARIO', 'SUPERSEDED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectCostScenario_projectId_scenarioCode_version_key"
  ON public."ProjectCostScenario"("projectId", "scenarioCode", "versionNumber");

CREATE INDEX IF NOT EXISTS "ProjectCostScenario_projectId_status_idx"
  ON public."ProjectCostScenario"("projectId", "status");

-- Grants (least privilege — no runtime DELETE, no PUBLIC access)
REVOKE ALL ON TABLE public."ProjectProfitabilityPolicy" FROM PUBLIC;
REVOKE ALL ON TABLE public."ProjectCostScenario" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_compat_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectProfitabilityPolicy" TO oserp_compat_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public."ProjectCostScenario" TO oserp_compat_app;
  END IF;
END $$;

-- Enable FORCE ROW LEVEL SECURITY on both new tables (182 -> 184 FORCE RLS tables)
ALTER TABLE public."ProjectProfitabilityPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectProfitabilityPolicy" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectCostScenario" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectCostScenario" FORCE ROW LEVEL SECURITY;

-- Policies for ProjectProfitabilityPolicy
DROP POLICY IF EXISTS rls_deny_legacy_on_profit_policy ON public."ProjectProfitabilityPolicy";
CREATE POLICY rls_deny_legacy_on_profit_policy
  ON public."ProjectProfitabilityPolicy" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_profit_policy_access ON public."ProjectProfitabilityPolicy";
CREATE POLICY rls_permissive_profit_policy_access
  ON public."ProjectProfitabilityPolicy" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_profit_policy_scope ON public."ProjectProfitabilityPolicy";
CREATE POLICY rls_restrictive_profit_policy_scope
  ON public."ProjectProfitabilityPolicy" AS RESTRICTIVE FOR SELECT TO public
  USING (
    "projectId" IS NULL
    OR public.uboq_check_tenant_rls("projectId")
  );

DROP POLICY IF EXISTS rls_restrictive_profit_policy_write_exec ON public."ProjectProfitabilityPolicy";
CREATE POLICY rls_restrictive_profit_policy_write_exec
  ON public."ProjectProfitabilityPolicy" AS RESTRICTIVE FOR INSERT TO oserp_compat_app
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_actor_has_executive_sensitive_access("projectId", NULLIF(current_setting('app.current_user_id', true), '')))
  );

DROP POLICY IF EXISTS rls_restrictive_profit_policy_upd_exec ON public."ProjectProfitabilityPolicy";
CREATE POLICY rls_restrictive_profit_policy_upd_exec
  ON public."ProjectProfitabilityPolicy" AS RESTRICTIVE FOR UPDATE TO oserp_compat_app
  USING (
    ("projectId" IS NOT NULL AND public.uboq_actor_has_executive_sensitive_access("projectId", NULLIF(current_setting('app.current_user_id', true), '')))
  )
  WITH CHECK (
    ("projectId" IS NOT NULL AND public.uboq_actor_has_executive_sensitive_access("projectId", NULLIF(current_setting('app.current_user_id', true), '')))
  );

-- Policies for ProjectCostScenario (STRICT EXECUTIVE-SENSITIVE — matches UboqContractorTargetBudget)
DROP POLICY IF EXISTS rls_deny_legacy_on_cost_scenario ON public."ProjectCostScenario";
CREATE POLICY rls_deny_legacy_on_cost_scenario
  ON public."ProjectCostScenario" AS RESTRICTIVE FOR ALL TO oserp_legacy_app
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rls_permissive_cost_scenario_access ON public."ProjectCostScenario";
CREATE POLICY rls_permissive_cost_scenario_access
  ON public."ProjectCostScenario" AS PERMISSIVE FOR ALL TO public
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS rls_restrictive_cost_scenario_tenant ON public."ProjectCostScenario";
CREATE POLICY rls_restrictive_cost_scenario_tenant
  ON public."ProjectCostScenario" AS RESTRICTIVE FOR ALL TO public
  USING (public.uboq_check_tenant_rls("projectId"))
  WITH CHECK (public.uboq_check_tenant_rls("projectId"));

DROP POLICY IF EXISTS rls_restrictive_cost_scenario_exec ON public."ProjectCostScenario";
CREATE POLICY rls_restrictive_cost_scenario_exec
  ON public."ProjectCostScenario" AS RESTRICTIVE FOR ALL TO oserp_compat_app
  USING (public.uboq_actor_has_executive_sensitive_access("projectId", NULLIF(current_setting('app.current_user_id', true), '')))
  WITH CHECK (public.uboq_actor_has_executive_sensitive_access("projectId", NULLIF(current_setting('app.current_user_id', true), '')));
