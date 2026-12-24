# Section 63 V2.1 — Unified Interface & Offline PWA Report (`03_interface.md`)

**Date:** 25 December 2026  
**UI Design System Check:** `PASS` (`407` TSX files scanned, `0` blocking violations)

## 1. Universal 6-Group Navigation & Mounted Shell Controls
- **`src/components/layout/Sidebar.tsx`:** Upgraded to the exact 6 V2.1 groups (`Management`, `Project Operations`, `Procurement & Resources`, `Finance & Personnel`, `Intelligence & Records`, `Company Administration`), preserving every authorized route and calling `purgeOfflineFieldDrafts()` on logout.
- **`src/components/layout/MainContentWrapper.tsx`:** Excludes public routes (`/login`, `/forgot-password`, `/reset-password`, `/change-password`, `/register`, `/verify-email`, `/portal/*`) so public contractor applicants see a clean standalone dark registration page without authenticated sidebar, topbar, or back-bar chrome.
- **`src/app/layout.tsx`:** Mounts `<BreakGlassBanner />` directly below `<TrainingEnvironmentBanner />` for authenticated sessions.
- **`src/components/layout/Topbar.tsx`:** Mounts `<OfflineSyncIndicator />` alongside `<ActiveProjectSelector />` in the sticky authenticated header.

## 2. Actual Rendered Viewport Verification (Desktop, Laptop, Tablet, Mobile)
Captured via `scripts/assurance/sec63-viewport-qa.mjs` against the compiled production build (`next build --webpack` + `next start`, commit `8f5f319`):

| Viewport | Dimensions | Route | HTTP | Horizontal Overflow | Screenshot Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Desktop** | `1440x900` | `/register` (`Register Contractor Organization`) | `200` | **0 (`scrollWidth=1440`)** | `docs/section-63-v2.1/screenshots/register-desktop.png` |
| **Desktop** | `1440x900` | `/login` (`OneSystemsERP`) | `200` | **0 (`scrollWidth=1440`)** | `docs/section-63-v2.1/screenshots/login-desktop.png` |
| **Laptop** | `1280x800` | `/register` | `200` | **0 (`scrollWidth=1280`)** | `docs/section-63-v2.1/screenshots/register-laptop.png` |
| **Laptop** | `1280x800` | `/login` | `200` | **0 (`scrollWidth=1280`)** | `docs/section-63-v2.1/screenshots/login-laptop.png` |
| **Tablet** | `768x1024` | `/register` | `200` | **0 (`scrollWidth=768`)** | `docs/section-63-v2.1/screenshots/register-tablet.png` |
| **Tablet** | `768x1024` | `/login` | `200` | **0 (`scrollWidth=768`)** | `docs/section-63-v2.1/screenshots/login-tablet.png` |
| **Mobile** | `390x844` | `/register` | `200` | **0 (`scrollWidth=390`)** | `docs/section-63-v2.1/screenshots/register-mobile.png` |
| **Mobile** | `390x844` | `/login` | `200` | **0 (`scrollWidth=390`)** | `docs/section-63-v2.1/screenshots/login-mobile.png` |

### Fail-Closed & Security Route Verification
- `/onboarding` (unauthenticated) → redirected to `/login` (**PASS**)
- `/admin/platform` (unauthenticated) → redirected to `/login` (**PASS**)
- `/api/debug-db` (production mode) → `HTTP 404 Not Found` (**PASS**)

> **Note on Hosted `training-v11` Preview SSO Gate:** Hosted `https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app` (`one-systems-qleayzhtw` frontend + `one-systems-erp-backend-preview-e0bd5iywy` backend, both `● Ready`) enforces Vercel Deployment Protection (SSO), so authenticated hosted screens (`/onboarding`, `/admin/platform`, 6-group Sidebar, header banners) are ready for the Owner's authenticated browser session during the 33-point Practical Acceptance Walkthrough.
