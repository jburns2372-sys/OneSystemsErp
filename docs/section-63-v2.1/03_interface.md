# Section 63 V2.1 — Unified Interface & Offline PWA Report (`03_interface.md`)

## 1. Universal 6-Group Navigation Reconciliation
`src/components/layout/Sidebar.tsx` has been upgraded from 4 groups to the exact 6 V2.1 logical groups while preserving every existing authorized route and the V5.0–V5.2 dark design system:
1. **Management:** `/`, `/executive/home`, `/projects`
2. **Project Operations:** `/accomplishments`, `/scheduling`, `/variation-orders`
3. **Procurement & Resources:** `/procurement`, `/inventory`, `/material-issuance`, `/equipment`, `/subcontracting`
4. **Finance & Personnel:** `/finance`, `/payroll`
5. **Intelligence & Records:** `/reports`, `/documents`, `/knowledge-center`
6. **Company Administration:** `/users`, `/onboarding` (Company Setup), `/admin/platform` (OSIPI Platform Control, admin-only), `/admin/security` (SOC, admin-only), `/settings`

## 2. Active Support Banner, Demo Mode & Offline Sync Indicator
- `src/components/layout/BreakGlassBanner.tsx` renders persistent `TEMPORARY SUPPORT ACCESS ACTIVE` alerts and `DEMO MODE SANDBOX` indicators.
- `src/components/layout/OfflineSyncIndicator.tsx` surfaces real-time Online/Offline PWA status and queued field draft counts.

## 3. Offline-Capable Mobile PWA Field Capture (`src/lib/sec63/offline-pwa.ts`)
- Tenant+user isolated draft keys (`sec63_offline_drafts:{tenantId}:{userId}`) for Accomplishments, MRFs, Delivery Receipts, and Inspection Checklists.
- Client-side photo size cap (`<= 2 MB`), conflict detection (`CONFLICT_FINALIZED_RECORD` & `CONFLICT_STALE_VERSION` — zero silent last-write-wins), and `purgeOfflineFieldDrafts()` for immediate purge on logout/session expiry/tenant switch.
- `src/proxy.ts` `Permissions-Policy` scoped to `camera=(self), microphone=(), geolocation=(self)`.

## 4. Visual Viewport Qualification Status
- **UI Design System Check:** `npm run check:ui-design-system` executed.
- **Rendered Desktop/Laptop/Tablet/Mobile Screenshots:** Pending live hosted `training-v11` Preview deployment verification (Wave 5 / Owner Walkthrough — never claiming visual qualification from source inspection alone).
