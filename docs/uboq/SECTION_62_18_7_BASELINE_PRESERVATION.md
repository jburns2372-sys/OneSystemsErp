# OneSystemsERP — Section 62.18.7 Baseline Preservation Report

- **Generated (Asia/Manila):** 2026-12-23T03:59:50+08:00
- **Directive:** ONESYSTEMSERP — SECTION 62.18.7 V1.0 (Unified Accomplishment, Earned Value, Progress Billing and Project Performance Management)
- **Authoritative Neon Training Branch:** `bitter-wave-87411914 / neondb / br-hidden-snow-bmzwam9u` (`ep-aged-flower-bmjb61en`)
- **Pre-Change Baseline Captured At:** `2026-12-23T02:57:10+08:00` (`default_transaction_read_only=on`)
- **Post-Promotion Read-Only Verification:** `2026-12-23T03:56:41+08:00` (`12/12 PASS`)

## 1. Environment & Schema Baseline Integrity

| Control | Pre-Change Value | Post-Promotion Value | Status |
|---|---|---|---|
| Schema Migrations | `62` | `62` (`0` added) | PRESERVED |
| FORCE RLS Tables | `184` | `184` | PRESERVED |
| Training Projects | `2` (`TRN-A`, `TRN-B`) | `2` | PRESERVED |
| Training Users | `20` | `20` | PRESERVED |
| Vaulted UBOQ Documents | `99` | `99` | PRESERVED |
| Frozen R2 Baseline Files | `13/13` | `13/13` (G10 Verified) | PRESERVED |
| Ephemeral QA Branches Left | `0` | `0` (`main` only) | CLEAN |

## 2. Live Owner Transaction Fingerprint Comparison (SHA-256)

Every protected domain was captured read-only prior to Milestone 2 and re-hashed read-only after final `training-v11` promotion (`197af9eb2ba45cf7f0212ec04f2d94e2b38c1f59`):

| Protected Domain | Baseline SHA-256 Prefix | Post-Promotion Match | Live Count |
|---|---|---|---|
| Accomplishments (`Accomplishment`) | `8f4cbf86a318b0df` | `true` | `2` |
| Progress Billings (`Billing`) | `5116476733e81d55` | `true` | `2` |
| Finance Collections (`Payment`) | `ebad45c97bc9da4b` | `true` | `2` |
| Subcontract Packages (`SubcontractPackage`) | `6247be2778d1971c` | `true` | `3` |
| Protected Owner PO (`PO-2026-0002-550356`) | `0c734739c227cda0` | `true` | `1` (`DRAFT`, PHP 220.00) |
| Canonical Material Account (`A-BLK`) | `778856bc9b498e18` | `true` | `12,500 / 800 / 11,700` |
| Protected Northpoint MRFs | `a53131e92dcfcfd6` | `true` | `3` (`MR-2026-0002/0003/0004`) |
| Approved Variation Orders | `de6a6d1e773a33c2` | `true` | `2` |

## 3. Protected External Environments Untouched

- Production (`main`, DB `c9240741`): **100% Untouched** (`productionDeployAuthorized: false`)
- Genuine Preview (`little-dust-61510840`): **100% Untouched**
- Original Neon (`long-recipe-20782583`): **100% Untouched**
- Owner Sessions, `AUTH_SECRET`, Vault Keys, and `POL-01`–`POL-09`: **100% Preserved**
