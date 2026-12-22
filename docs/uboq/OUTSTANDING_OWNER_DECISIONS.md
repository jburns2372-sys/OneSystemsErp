# Outstanding Owner Business Decisions & Release Sign-Off Items

All authorized non-Production engineering, testing, defect correction, qualification (`Q01`–`Q120`), and Hosted Training Preview promotion tasks are **COMPLETE**. The only remaining items require genuine Owner business evaluation or explicit Production governance authorization:

1. **Owner Practical Walkthrough & Business Acceptance (Hosted Vercel Training Preview)**:
   - Approve the two preserved Northpoint MRFs (`MR-2026-0003-05CB41` and `MR-2026-0004-41CEB7`) as `director@training.onesystemserp.local` or `pm@training.onesystemserp.local` and continue through Canvassing -> PO -> Delivery -> Stocks -> Billing -> Collections -> Profitability.
2. **Governance Decision — Governed-Project Job Order RPC (`DEF-JO-H02`, P2 Optional Enhancement)**:
   - Currently, H02 blocks direct `INSERT/UPDATE` to `JobOrder` on UBOQ-governed projects (`HTTP 403 H02_GOVERNED_JOB_ORDER_RESTRICTED`), directing users to governed Subcontract Packages. Decide whether to keep this H02 restriction or authorize a future DBA-reviewed additive migration adding `phase9_create_governed_job_order`.
3. **Security Decision — Runtime User Provisioning Policy (`DEF-SEC-USER-DBA`, P2 Security Boundary)**:
   - Least-privilege runtime role `oserp_preview_runtime_app` has no `INSERT/UPDATE/DELETE` privilege on `"User"` (now returns clean `HTTP 403 DBA_LEAST_PRIVILEGE_USER_PROVISIONING_REQUIRED`). Decide whether user provisioning remains DBA-controlled or receives a dedicated audited `SECURITY DEFINER` RPC in a future migration.
4. **G11–G15 Production Release Authorization & GitHub Required Branch Checks**:
   - Explicitly enable GitHub branch protection required status checks on `main`.
   - Authorize Production deployment window, Production migration rollout (`#14`–`#62`), and final release freeze after walkthrough sign-off.
