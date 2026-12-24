# Section 63 V2.1 — Release Readiness, G10–G15 Reconciliation & Owner Gate (`05_release_and_owner_gate.md`)

**Active Worktree Branch:** `candidate/oserp-p9-combined-32-35-36`  
**Target Preview Branch:** `training-v11` (`https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app`)  
**Production Branch (`main`):** **UNTOUCHED**  
**Production Authorization:** `productionDeployAuthorized = false`

---

## 1. Separate Status Reporting (Section 29 Mandate)

| Dimension | Current Status | Evidence / Notes |
| :--- | :--- | :--- |
| **A. Section 63 Technical Implementation** | **100% of Waves 1–4 Implemented Locally** | 4 additive FORCE-RLS migrations (#64–#67; 188 → 202 tables), 28/28 unit tests PASS, `tsc --noEmit` 0 errors, UI design-system check 0 blocking errors |
| **B. Section 63 Qualification** | **Partial (Local CI Green; Live Neon & Preview Pending)** | Local CI runner green; live disposable Neon branch migration/fuzz/backup-restore drill and `training-v11` rendered screenshots remain before issuing `ONESYSTEMSERP_SECTION_63_V2_1_QUALIFIED` |
| **C. External Regulatory & Operational Readiness** | **Technical Readiness Complete / External Accreditation Pending** | BIR EIS export format ready (not BIR accredited); BDO/BPI/Metrobank/UnionBank CSVs ready (pending bank-certified template sign-off); SMS gateway optional |
| **D. Universal Master Plan G10–G15 Gates** | **G10–G12 Preserved; G13–G15 Reconciled for Preview** | Existing Section 62.19 V1.2 frozen evidence preserved; Migration #64–#67 expand/contract rollback scripts ready |
| **E. Owner Practical Acceptance** | **Pending Owner Walkthrough on `training-v11`** | 33-point interactive walkthrough checklist below |
| **F. Production Authorization** | **NOT AUTHORIZED (`productionDeployAuthorized = false`)** | `main` untouched; no production merge, migration, or deployment executed |

---

## 2. Final Owner Practical Acceptance Checklist (Section 30 — 33 Points)

- [ ] 1. New contractor registration (`/register`)
- [ ] 2. Corporate verification and OSIPI approval (`/admin/platform`)
- [ ] 3. Automatic independent workspace creation (idempotent provisioning)
- [ ] 4. Six-stage company onboarding (`/onboarding`)
- [ ] 5. Official company logo upload & validation
- [ ] 6. Automatic availability of all standard ERP modules (0 tier locks)
- [ ] 7. Existing 32-role inheritance
- [ ] 8. Contractor user invitations
- [ ] 9. Project assignment
- [ ] 10. Effective permission explanation (`/api/governance/effective-permissions`)
- [ ] 11. Proxy approval configuration (`/api/governance/proxy`)
- [ ] 12. Segregation-of-duties controls
- [ ] 13. Privileged-user MFA and active-session revocation (`/api/governance/sessions`)
- [ ] 14. Project creation
- [ ] 15. Awarded BOQ upload
- [ ] 16. Procurement Benchmark and Master Materials List
- [ ] 17. Supplier and inventory imports
- [ ] 18. Representative procurement transaction
- [ ] 19. Representative delivery and material issuance
- [ ] 20. Representative construction billing with retention and withholding
- [ ] 21. Representative collection and financial reconciliation
- [ ] 22. Applicable payroll configuration and bank CSV export
- [ ] 23. Contractor-branded documents and PDF reports
- [ ] 24. PCAB and performance bond alerts
- [ ] 25. Temporary support access authorization, banner, and revocation (`/api/security/break-glass`)
- [ ] 26. Scoped client and subcontractor portal (`/api/portal/[token]`)
- [ ] 27. Offline PWA draft and synchronization
- [ ] 28. AI anomaly alert review
- [ ] 29. Demo Sandbox isolation and purge (`/api/sandbox`)
- [ ] 30. Jejors and STA4D tenant isolation
- [ ] 31. Existing Owner transaction preservation (`PO-2026-0002-550356`, `PO-2026-0003-B368C7`, `PB-2026-001-9731`)
- [ ] 32. Responsive interface and functional controls (Desktop, Laptop, Tablet, Mobile)
- [ ] 33. Final security and qualification evidence

---

## 3. Recommended Next Process Toward Preview & Production Activation
1. **Run Live Disposable Neon Qualification:** Apply Migrations #64–#67 to an isolated disposable Neon branch and run `SEC63_LIVE_DB_TEST=1 node scripts/assurance/sec63-rls-and-numbering-ci.mjs` + tenant backup/restore drill.
2. **Deploy to `training-v11` Preview Only:** Push verified branch to `training-v11`, capture rendered Desktop/Laptop/Tablet/Mobile screenshots, and record live preview deployment receipt.
3. **Owner Practical Acceptance Gate:** Complete the 33-item walkthrough on `training-v11`.
4. **Separate Production Authorization:** Keep `main` untouched until explicit Owner sign-off authorizes Production migration & deployment.
