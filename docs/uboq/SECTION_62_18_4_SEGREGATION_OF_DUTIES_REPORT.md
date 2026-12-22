# OneSystemsERP — Section 62.18.4 Segregation of Duties (SoD) Report

**Generated (Manila):** 2026-12-22T21:46:35+08:00  
**Verified Build SHA:** `b6520bdaab64722825962137fb53dd73f28ddcb2` (Evidence & Live Training Promotion: `cea2386a181a873709d56b0761ebe9ebc4323830`)  
**Verification Verdict:** `HOSTED_ISOLATED_TRANSACTION_PASS` (16/16 negative & SoD controls PASS)

## 1. Persisted Independent Actor Identity Model (Zero Schema Migrations)

To satisfy Section 27 without destructive schema changes, independent actor identity across the Procurement lifecycle is enforced using immutable persisted user IDs rather than transient role labels:

| Stage | Persisted Actor Identity Source | Invalidation Behavior |
|---|---|---|
| Canvass Preparation | `CanvassForm.preparedById` | Immutable creator record |
| AI Comparison & Supplier Recommendation | `AuditLog` (`moduleName='PROCUREMENT'`, `actionType='CANVASS_COMPARE_AND_RECOMMEND'`, `userId`) | Invalidated whenever any quotation is added/edited (`CANVASS_QUOTATION_UPDATED`) or canvass is returned (`CANVASS_RETURNED`) |
| Independent Endorsement | `AuditLog` (`actionType='CANVASS_ENDORSED'`, `userId`) | Requires `PROCUREMENT.canReview`, verified recommender lineage, AND `userId !== preparedById && userId !== recommendedById` |
| Independent Approval | `AuditLog` (`actionType='CANVASS_APPROVED'`, `userId`) | Requires `PROCUREMENT.canApprove`, verified recommender & endorser lineage, AND `userId !== preparedById && userId !== recommendedById && userId !== endorsedById` |
| Purchase Order Approval | `PurchaseOrder.preparerId` vs `approverId` | Requires `PURCHASE_ORDER.canApprove` AND `userId !== po.preparerId` universally (governed and non-governed) |

### Resilience Across Role Changes & Missing Legacy Lineage
- Because SoD compares persisted `userId` values from `CanvassForm`, `PurchaseOrder`, and `AuditLog`, changing a user's role after they prepare, recommend, or endorse a record **cannot** bypass Segregation of Duties.
- If recommender or endorser actor lineage is absent on a historical/incomplete record, both `POST /api/canvass/:id/endorse` and `POST /api/canvass/:id/approve` **fail closed (HTTP 409)** with safe recovery guidance (re-run AI Comparison or return to draft) rather than fabricating history.

## 2. Hosted SoD Verification Evidence (`qa-e2e-v11-verify`)

| Control ID | Scenario Tested | Expected | Actual Result | Status |
|---|---|---|---|---|
| `NEG-13` | MRF rapid double-click produces exactly 1 MRF and 1 reservation | Blocked | createdDelta=1 mr=DRAFT-1797945685791-318 | **PASS** |
| `NEG-11a` | Premature endorse before quotations/AI comparison blocked | Blocked | HTTP=400 {"success":false,"error":"No recommended supplier to endorse. Run AI Comparison first."} | **PASS** |
| `NEG-01` | Purchasing Officer self-endorse blocked HTTP 403 | Blocked | HTTP=403 {"success":false,"error":"Unauthorized Action: You do not have permission to Review in the PROCUREMENT module."} | **PASS** |
| `NEG-02` | Purchasing Officer self-approve blocked HTTP 403 | Blocked | HTTP=403 {"success":false,"error":"Unauthorized Action: You do not have permission to Approve in the PROCUREMENT module."} | **PASS** |
| `NEG-11b` | Premature Director approval on DRAFT before endorsement blocked HTTP 409 | Blocked | HTTP=409 {"success":false,"error":"Canvass must be ENDORSED with a current comparison before approval. Refresh the form."} | **PASS** |
| `NEG-09` | Cross-project Purchasing Officer blocked from editing Project A quotation | Blocked | HTTP=403 | **PASS** |
| `NEG-03` | Project Manager blocked from running AI Comparison HTTP 403 | Blocked | HTTP=403 uiBtn=false | **PASS** |
| `NEG-04` | Project Manager blocked from editing draft quotation HTTP 403 | Blocked | HTTP=403 encodeBtn=false editBtn=false | **PASS** |
| `NEG-05` | Project Manager blocked from approving own endorsement HTTP 403 | Blocked | HTTP=403 | **PASS** |
| `NEG-11c` | Recalculation and quotation edit blocked after endorsement HTTP 409 | Blocked | aiPostEndorse=409 editPostEndorse=409 | **PASS** |
| `NEG-12` | Duplicate PO generation on same canvass blocked HTTP 409 | Blocked | HTTP=409 poCount=1 | **PASS** |
| `NEG-07` | Purchasing Officer self-approval of own PO blocked HTTP 403 | Blocked | HTTP=403 | **PASS** |
| `NEG-06` | Director who endorsed canvass is blocked from approving own endorsement (persisted actor SoD HTTP 403) | Blocked | ai=200 dirEndorse=200 dirSelfApprove=403 body={"success":false,"error":"UBOQ_SOD_VIOLATION: Segregation of Duties — you cannot approve a canvass that you prepared, re | **PASS** |
| `NEG-08` | Guest User blocked from AI comparison, canvass actions, Executive Home, Suppliers, New PO & SOC | Blocked | ai=403 end=403 app=403 genPo=403 execBlk=true supBlk=true newPoBlk=true socBlk=true | **PASS** |
| `NEG-10` | Inactive user blocked from backend mutations | Blocked | user=inactive@training.onesystemserp.local status=INACTIVE HTTP=401 | **PASS** |
| `NEG-14` | Project Engineer sees no Start Canvass, no + Add Supplier, and blocked on /purchase-orders/new | Blocked | noAddSup=true newPoBlocked=true startCanvCount=0 | **PASS** |

## 3. Cross-Module SoD Controls Confirmed
- **MRF Approval (P01–P03):** Engineer preparer cannot see Approve button and cannot self-approve; requires independent PM Check & Director Approval.
- **Payment Issuance (OBS-PERM-01):** Finance Officer holds `PAYMENT_ISSUANCE` create/edit/submit only; self-approval and direct release remain blocked HTTP 403.
- **Worker Payment Release (OBS-PERM-02):** Payroll Officer & Finance Officer remain blocked HTTP 403 from direct worker payment release.
- **Governed Subcontracting (HD-01):** Preparer blocked HTTP 403 (`H02_SUBCONTRACT_SELF_APPROVAL_DENIED`).
