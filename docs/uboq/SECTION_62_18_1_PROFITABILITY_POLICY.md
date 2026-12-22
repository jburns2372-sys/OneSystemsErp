# OneSystemsERP — Section 62.18.1 V1.1 Configurable Profitability Policy Specification

**Schema Table:** `public."ProjectProfitabilityPolicy"` (Migration #62, FORCE RLS)  
**Company Default:** `OSIPI Standard 20% Minimum Project Margin Policy` (`pol_osipi_company_default_20pct`)

## 1. Core Policy Parameters (Configurable Company-Level & Project-Level)

| Parameter | OSIPI Default Value | Governing Rule |
| :--- | :--- | :--- |
| Minimum Target Profit Margin | **20.00%** | `(Net Revenue Ex-Tax - Total Cost) / Net Revenue Ex-Tax` |
| Maximum Allowable Total Cost Ratio | **80.00%** | `100.00% - Min Target Margin %` (DB check constraint enforced) |
| Equivalent Markup on Cost | **25.00%** | `Profit / Total Cost = 20 / 80 = 25.00%` (NEVER conflated with 20% markup = 16.67% margin!) |
| Profit Definition | **Before Corporate Income Tax** | Excludes Output VAT / statutory sales tax from revenue and profit |
| Supported Tax Modes | `VAT_INCLUSIVE`, `VAT_EXCLUSIVE`, `NON_VAT`, `ZERO_RATED` | Contract-specific tax rate per project — NEVER hardcoded globally to 12% |
| Reference Indirect Split | Overhead 5% · Admin 3% · Contingency 2% | Configurable reference ratios; never overrides approved project indirect budgets |

## 2. Management Health Tiers & Automated Escalation Thresholds

| Health Tier | Margin Threshold (Default) | Automated System Action |
| :--- | :--- | :--- |
| **GREEN** | `>= 20.00%` | Compliant with OSIPI policy |
| **AMBER** | `15.00% – 19.99%` | Below policy target — management review & value engineering recommended |
| **ORANGE** | `10.00% – 14.99%` | **Active Margin Warning** (TRN-A `13.70%`, TRN-B `12.92%`, Portfolio `13.24%`) — recovery plan required |
| **RED** | `0.00% – 9.99%` | Severe margin erosion — executive intervention required |
| **CRITICAL_LOSS** | `< 0.00%` | Projected loss — immediate executive freeze unless approved loss contract |
| **INCOMPLETE** | Missing / Restricted Costing | Refuses to fabricate a healthy status; requires full costing or executive clearance |

## 3. Role Confidentiality & Access Control (Section 14)

- **Executive / Finance Roles** (`SUPER_ADMIN`, `PROJECT_DIRECTOR`, `FINANCE_OFFICER`, etc.): Authorized to view `UboqContractorTargetBudget`, `ProjectCostScenario`, VO Cost Bridges, Forecast Margin/Markup, and Shortfall Recovery figures (strictly scoped to assigned projects via FORCE RLS).
- **Non-Executive Operational Roles** (`PROJECT_MANAGER`, `PROJECT_ENGINEER`, `GUEST_USER`): Blocked at BOTH PostgreSQL FORCE RLS (`0` rows on `UboqContractorTargetBudget` & `ProjectCostScenario`) AND backend DTO sanitization (zero target cost, scenario, or margin leakage in browser network payloads).
