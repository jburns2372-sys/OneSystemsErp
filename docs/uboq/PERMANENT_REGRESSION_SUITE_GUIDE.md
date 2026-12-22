# Permanent End-to-End Transaction & Release Gate Regression Suite Guide

All Section 62.18.2 V2.0 regression and qualification assets are permanently committed in the repository and integrated into **G10 Release Gate Enforcer Check #12 (`SYSTEM_WIDE_TRANSACTION_EXECUTION_AND_Q71_Q120_GUARD`)**.

## Reproducible Commands (Zero Production or Live Hosted Impact)
1. **System Functional Discovery Inventory (865 surfaces)**:
   ```powershell
   node scripts/assurance/discover-system-functional-inventory.mjs
   ```
2. **MRF Approval Recovery & Maker-Checker Governance (15/15 checks, Q71-Q85, Non-Privileged PG18 FORCE RLS)**:
   ```powershell
   npx tsx scripts/assurance/verify-mrf-lifecycle-layer-a.mts
   ```
3. **Full 18-Chain Real Backend Transaction Execution (18/18 PASS, Non-Privileged PG18 FORCE RLS)**:
   ```powershell
   npx tsx scripts/assurance/execute-system-transaction-chains-layer-a.mts
   ```
4. **Controlled Failure Qualification Suite Q71-Q120 (50/50 PASS)**:
   ```powershell
   node scripts/assurance/qualify-system-transactions-q71-q120.mjs
   ```
5. **Mandatory G10 Release Gate Enforcer & Non-Deploying A/B/C/D Rehearsal (12/12 PASS)**:
   ```powershell
   node scripts/assurance/release-gate-enforcer.mjs --rehearse
   ```
6. **Core Phase 9 Acceptance Suite (60/60 PASS)**:
   ```powershell
   node scripts/uboq/phase9-acceptance.test.cjs
   ```
