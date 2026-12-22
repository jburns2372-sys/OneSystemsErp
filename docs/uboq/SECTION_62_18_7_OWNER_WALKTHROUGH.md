# OneSystemsERP — Section 62.18.7 Owner Practical Walkthrough Guide

- **Live Stable Training URL:** https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app
- **Deployed Verified Commit SHA:** `197af9eb2ba45cf7f0212ec04f2d94e2b38c1f59`
- **Frontend Deployment:** `dpl_8LzjABS63XtkufQotWKWpnXg55U9` | **Backend Deployment:** `dpl_7HHTW3EDREfYDg2nuCLmJyC5QT57`
- **Credentials:** Use existing Training Preview credentials from the Owner's local DPAPI credential custody (zero passwords stored in repository or reports).

## Step 1 — Unified Portfolio & Single-Project Overview (Director)
1. Log in as `director@training.onesystemserp.local`.
2. Click **Accomplishments** in the left sidebar -> verify the compact Portfolio table shows both **Northpoint** (PHP 2,520,000 approved, PHP 1,500,000 collected, PHP 717,600 balance) and **Rivergate** (PHP 3,920,000 approved, PHP 2,000,000 collected, PHP 1,449,600 balance) once each with zero duplicate cards.
3. Click into **Northpoint** -> inspect `OVERVIEW`, click `Show Cost & EVM Financials` to view cost-based EVM strictly bound to Contractor Target Cost Budget, then click **Progress Billings** to verify `PB-2026-001-9731` deductions and balance.
4. Click **Documents & History** -> test downloading any of the **16 Authoritative Reports** in **XLSX** or **PDF**, and verify the non-misleading legacy template message under *Templates and Legacy Files*.
5. Click the **Universal Back Button** to return cleanly to the Portfolio overview, then inspect **Rivergate**.

## Step 2 — Role Isolation & BOQ Encoding Worksheet (Project Engineer A)
1. Log in as `eng.a@training.onesystemserp.local`.
2. Open **Accomplishments** -> verify Northpoint loads automatically with zero Rivergate visibility.
3. Click **+ RECORD ACCOMPLISHMENT** -> explore the 14-column BOQ encoding worksheet, filters, hideable secondary columns, Lump-Sum `%` helper, Excel paste modal, and **CHECK ACCOMPLISHMENT** (`GREEN`/`AMBER`/`RED`).
4. Optional live test: enter incremental progress on an eligible Northpoint BOQ item, click **Save Draft**, reload the browser to confirm draft persistence, then click **Submit for Inspection**.

## Step 3 — Independent Inspection, Endorsement, Approval & Billing (Multi-Actor SoD)
1. As `pm@training.onesystemserp.local`, open **Inspection & Approval** -> record field inspection (supports partial verification) and **Endorse**.
2. As `director@training.onesystemserp.local`, click **Approve** (note: self-approval is automatically blocked with `HTTP 403`), then navigate to **Progress Billings -> Generate Progress Billing** to review the full financial summary preview before generating the next billing certificate.
