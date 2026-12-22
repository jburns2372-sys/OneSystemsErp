# OneSystemsERP — Permanent Hosted E2E Regression Framework Guide (Section 62.18.3 V1.0)

## Architecture & Safety Guards
All hosted end-to-end verification scripts live permanently under `scripts/assurance/hosted/`:
- `scripts/assurance/hosted/hosted-fixture-lib.mjs`: Hard environment safety guard (aborts immediately if target Neon branch == `br-hidden-snow-bmzwam9u` or URL == `training-v11`), synthetic QA project/user factory (`QA-E2E-A/B/C`), Playwright browser context factory with Vercel bypass + 5xx/pageerror traps, signed HMAC backend API client, and read-only Neon verifier (`default_transaction_read_only=on`).
- `scripts/assurance/hosted/execute-hosted-mrf-priority0.mjs`: Priority Zero live UI MRF creation, accountability, checking, Maker-Checker SoD denial, Project Director & Project Manager final approval clicks, single atomic reservation check, duplicate-approval guard, and Canvassing handoff (`Q121–Q130`).
- `scripts/assurance/hosted/execute-hosted-18-chains.mjs`: Full 18-chain cross-module hosted execution (Procurement, Delivery, Inventory, Issuance, Return, Supplier AP, Governed Subcontracting, Job Orders, Payroll, Equipment, Scheduling, Live `/collections` 3-Step UI Wizard, Variation Orders, Petty Cash, Financial Consolidation, Role/Security Negative Matrix `N01–N20`, and disposable Project Closeout).
- `scripts/assurance/hosted/cleanup-hosted-qa-env.mjs`: Manifest-scoped ephemeral Neon branch & Vercel branch-scoped env var teardown + post-cleanup live preservation verification.
- `scripts/assurance/hosted/build-sec62-18-3-deliverables.mjs`: Deterministic evidence & Q121–Q150 receipt generator.

## Standard Execution Sequence (On-Demand — No Always-On Paid Scheduler)
1. Provision ephemeral Neon CoW child branch (0.25 CU, 60s suspend) & identical-build Preview branch `qa-e2e-v11-verify`.
2. Run `node scripts/assurance/hosted/execute-hosted-mrf-priority0.mjs`
3. Run `node scripts/assurance/hosted/execute-hosted-18-chains.mjs`
4. Run `node scripts/assurance/release-gate-enforcer.mjs` (includes G10 Check `#13`: `HOSTED_TRANSACTION_EXECUTION_AND_Q121_Q150_GUARD`).
5. Promote verified commit to `training-v11` only after 100% PASS, run Layer B read-only check on `training-v11`, then run `node scripts/assurance/hosted/cleanup-hosted-qa-env.mjs`.
