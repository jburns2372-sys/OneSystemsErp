-- Rollback for Migration #62: Drop Section 62.18.1 profitability policy & cost scenario tables
DROP TABLE IF EXISTS public."ProjectCostScenario" CASCADE;
DROP TABLE IF EXISTS public."ProjectProfitabilityPolicy" CASCADE;
