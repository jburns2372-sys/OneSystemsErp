# OneSystemsERP — Section 62.18.7 Universal Measurement & Validation Rules

- **Generated (Asia/Manila):** 2026-12-23T03:59:50+08:00
- **Implementation:** `src/lib/accomplishments/validation-engine.ts`, `src/app/actions/projectAccomplishmentActions.ts`, `src/app/accomplishments/[projectId]/new/AccomplishmentForm.tsx`

## 1. Universal Contract Measurement Logic (No Hardcoded Project Assumptions)

1. **Unit-Rate Lines (`m2`, `m3`, `lm`, `kg`, `pcs`, `sets`, etc.):**
   - Engineer enters physical measured quantity for the current period.
   - Earned Value = `currentQuantityClaimed * revisedContractUnitPrice`.
   - Cumulative Quantity = `previousApprovedQuantity + currentQuantityClaimed`.
   - Verified live in `A11` (`50 lm * PHP 4,000 = PHP 200,000`).
2. **Lump-Sum Lines (`ls`, `lump sum`, `lot`):**
   - Engineer may enter either incremental `%` (e.g., `25%`) or direct proportional quantity (`0.25 ls`).
   - Incremental `%` converts once into `(pct / 100) * revisedContractQuantity` — **never double-applies `%`**.
   - Verified live in `A09`, `A10` (`25%` of `1 ls @ PHP 2,000,000 = PHP 500,000`).
3. **Mixed Contracts:**
   - Projects containing both Lump-Sum and Unit-Rate BOQ lines compute line-by-line cleanly on the same worksheet (`A12`: `PHP 500,000 + PHP 50,000 = PHP 550,000`).
4. **Approved Variations & Scope-Below-Approved Protection:**
   - **Additive VO (`A17`):** Revised ceiling expands (`orig 10 + VO 5 = 15 m2`); claiming `14 m2` passes.
   - **Deductive VO (`A18`):** Revised ceiling shrinks (`orig 20 - VO 8 = 12 m2`); claiming `15 m2` is blocked `HTTP 409`.
   - **Unapproved VO (`A19`):** Excluded from eligible scope and surfaced as `PENDING_VARIATION_ORDERS_EXCLUDED` (`AMBER`).
   - **Scope-Below-Approved Guard:** If a deductive VO lowers revised quantity below already-approved historical quantities, the line is flagged read-only exception without altering historical approved records (`A13`, `A20`).

## 2. Deterministic Pre-Submission Controls (`CHECK ACCOMPLISHMENT`)

| Rule Code | Trigger | Severity | Enforcement |
|---|---|---|---|
| `EXCESS_CONTRACT_QUANTITY` | `prevApproved + currentClaim > revisedContractQty` (`>100%`) | `RED` | Hard-blocked `HTTP 409` (`A14`, `A18`) |
| `PENDING_QUANTITY_CONFLICT` | `prevApproved + openPendingClaims + currentClaim > revisedContractQty` | `RED` | Hard-blocked `HTTP 409` (`A16`) |
| `DUPLICATE_CLAIM_PERIOD` | Duplicate non-rejected `billingPeriod` on same project | `RED` | Hard-blocked `HTTP 409` (`A15`) |
| `PENDING_VARIATION_ORDERS_EXCLUDED` | Unapproved/submitted VOs exist on project | `AMBER` | Warning surfaced; excluded from scope (`A19`, `A68`) |
| `MATERIAL_ISSUANCE_VARIANCE` | Material issuance vs. claimed installation ratio check | `AMBER` | Advisory variance only; issuance never substitutes physical verification (`A54`) |
| `AI_FALLBACK` | Optional AI assistant unavailable/unconfigured | Info | `UNAVAILABLE_DETERMINISTIC_ONLY` — never fabricates output or blocks valid submission (`A67`) |

## 3. Partial Field Inspection & Atomic Approval

- Inspectors may verify `0 <= actualQuantityVerified <= currentQuantityClaimed` per BOQ line (`A24`, `A25`: claimed `10 m2`, verified `8 m2`, deferred `2 m2`).
- Final approval computes approved amounts strictly from verified quantities (`A29`: `PHP 540,000.00` from `0.25 ls @ 2M + 8 m2 @ 5k`), updates `AwardedBOQItem` once inside `prisma.$transaction`, persists `AuditLog`, and rolls back atomically on failure (`A34`) or concurrent submission (`A32`, `A33`).
