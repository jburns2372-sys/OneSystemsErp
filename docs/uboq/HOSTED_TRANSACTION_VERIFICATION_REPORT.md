# Hosted Vercel Training Preview Verification Report (Layer B — Section 62.18.2 V2.0)

- **Verified At**: 2026-12-22T05:35:45.867Z
- **Stable Hosted URL**: https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **Deployed Candidate SHA (`training-v11`)**: `df0867e59c7c005c6e27fb7ce347e8c14ac22e30`
- **Backend Deployment**: `dpl_7yA6jTByy2EHCzPBfThnhJVYi8So` (`https://one-systems-erp-backend-preview-i4st5o231.vercel.app`)
- **Frontend Deployment**: `dpl_6ywmCrompLa6QfuJPdHdn7HJq1KR` (`https://one-systems-1e7kvkuac-jburns2372-sys-projects.vercel.app`)
- **Layer Distinction Notice**: All mutating end-to-end 18-chain transactions were executed in **Layer A** (isolated disposable PG18 `oserp_sec62_18_2_layer_a_test` under non-privileged `oserp_preview_runtime_app` + real Express backend + FORCE RLS). **Layer B** executes strictly **read-only & non-mutating live Playwright UI/role/scope verification** against the active Hosted Vercel Training Preview so zero Owner walkthrough data is contaminated.

## Layer B Live Verification Results: 24/24 PASS

| Check ID | Status | Detail |
| --- | --- | --- |
| `LB_PRESERVE_01_LIVE_NEON_OWNER_TRANSACTIONS` | **PASS** | ownerMrfs=[{"id":"cmxy2tjai0001mq027snk57nr","mrNumber":"MR-2026-0003-05CB41","status":"FOR_REVIEW","requesterId":"trn_super_admin","approverId":null},{"id":"cmxy4ux8d0001me02nl6ixek5","mrNumber":"MR-2026-0004-41CEB7","status":"FOR_REVIEW","requesterId":"trn_super_admin","approverId":null}], docs=99, migs=62, forceRls=184 |
| `LB_01_EXEC_HOME` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_02_EXEC_PORTFOLIO` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_03_PROJECTS` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_04_TRN_A_MML` | **PASS** | HTTP=200, hasExpected=true, noForbid=true, mmlRevisedBudget="₱ 5,434,300.00" |
| `LB_05_MRF_LIST` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_06_MRF_0003_DIRECTOR_READY` | **PASS** | HTTP=200, hasExpected=true, noForbid=true, approveEnabled=true |
| `LB_07_CANVASSING_CONSOLIDATED_SCOPE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_08_PO_CONSOLIDATED_SCOPE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_09_DELIVERIES_CONSOLIDATED_SCOPE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_10_STOCKS_PHYSICAL_RESOURCES` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_11_SUBCONTRACTING` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_12_SUBCON_RETENTION_SCOPE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_13_COLLECTIONS_CONSOLIDATED_SCOPE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_14_FINANCE` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_15_VARIATION_ORDERS` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_16_DOCUMENTS` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_17_EQUIPMENT` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_18_PAYROLL` | **PASS** | HTTP=200, hasExpected=true, noForbid=true |
| `LB_19_DIRECTOR_ZERO_5XX_AND_PAGE_ERRORS` | **PASS** | serverErrors=0, pageErrors=0 |
| `LB_20_ADMIN_MR0003_SOD_ENFORCED_NO_CRASH` | **PASS** | sodVisible=true, approveDisabled=true |
| `LB_21_ADMIN_SOC_SECURITY_CONSOLE` | **PASS** | serverErrors=0 |
| `LB_22_PM_MR0003_APPROVE_ENABLED` | **PASS** | approveEnabled=true, serverErrors=0 |
| `LB_23_GUEST_READONLY_AND_CROSS_PROJECT_DENIED` | **PASS** | noApproveBtn=true, trnBDenied=true |
