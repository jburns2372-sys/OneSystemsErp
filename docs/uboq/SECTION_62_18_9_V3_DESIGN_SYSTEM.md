# OneSystemsERP — Section 62.18.9 V3.0 Universal Design System

- **Directive:** Consolidated Section 62.18.9 V3.0 (System-Wide UX, Operational Workflows, Reporting, Document Management & User Access Management)
- **Date (Asia/Manila):** 2026-12-23
- **Primary Stylesheet:** `src/app/globals.css`
- **Shared Component Library:** `src/components/erp/` (12 modules)

## 1. Visual Theme & Color Tokens (`:root` in `src/app/globals.css`)

| Token | Value | Purpose |
|---|---|---|
| `--bg-primary` | `#06060c` | Root dark atmospheric canvas |
| `--bg-secondary` | `#0d0d16` | Surfaces, topbar, sidebar, drawers |
| `--bg-tertiary` | `#151522` | Elevated cards, table headers, scrollbars |
| `--text-primary` | `#f8fafc` | Primary headings & data cells |
| `--text-secondary` | `#94a3b8` | Labels, metadata, subtitles |
| `--text-muted` | `#64748b` | Subtle hints & inactive icons |
| `--accent-color` | `#00f0ff` | Primary cyan accent & active tab indicator |
| `--accent-hover` | `#3bffff` | Hover highlight |
| `--accent-secondary` | `#8a2be2` | Secondary purple highlight |
| `--status-success` | `#34d399` | Approved, paid, verified, complete |
| `--status-warning` | `#fbbf24` | Pending review, partial, warning |
| `--status-danger` | `#f87171` | Rejected, overdue, error, destructive |
| `--status-info` | `#22d3ee` | Informational, in-progress, draft |
| `--status-purple` | `#a78bfa` | Governance, special cutoffs, archive |
| `--glass-bg` | `rgba(13, 13, 22, 0.7)` | Frosted panel background |
| `--glass-panel` | `rgba(21, 21, 34, 0.5)` | Nested card surface |
| `--glass-border` | `rgba(255, 255, 255, 0.1)` | Default hairline border |
| `--glass-border-highlight` | `rgba(0, 240, 255, 0.3)` | Active / drawer border |

## 2. Shell Dimensions, Spacing Scale & Typography

| Category | Token | Value |
|---|---|---|
| Shell | `--sidebar-width` | `232px` |
| Shell | `--sidebar-collapsed-width` | `68px` |
| Shell | `--header-height` | `60px` |
| Spacing | `--sp-1` .. `--sp-8` | `4px / 8px / 12px / 16px / 20px / 24px / 32px` |
| Typography | `--fs-h1` | `1.5rem` (`1.25rem` ≤768px) |
| Typography | `--fs-h2` | `1.125rem` |
| Typography | `--fs-body` | `0.875rem` |
| Typography | `--fs-table` | `0.8125rem` |

- Font stack: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, ...`
- Floating AI Assistant (`src/components/FloatingAIAssistant.tsx`): compact `46px` button positioned with `zIndex: 40` so it never obscures table actions or modals.
- Print surfaces: `.no-print-nav` hides chrome buttons; `.erp-main-content table:not(.light-surface-table)` preserves dark-table readability across all operational views while allowing explicit `.light-surface-table` print layouts.

## 3. Shared Component Catalog (`src/components/erp/`)

| Module | Exports | Responsibility |
|---|---|---|
| `index.ts` | Barrel re-export | Single import surface `@/components/erp` |
| `ErpModuleShell.tsx` | `ErpModuleShell`, `ErpTabBar`, `ErpTabItem`, `ErpBreadcrumbItem` | Full-width module header, scope badge (`Project` / `Portfolio`), breadcrumbs, action slot, sticky tab bar |
| `ErpKpiStrip.tsx` | `ErpKpiStrip`, `ErpKpiItem`, `ErpKpiAccent` | Responsive KPI summary cards with semantic accent bars and optional navigation links |
| `ErpActionCenter.tsx` | `ErpActionCenter`, `ErpActionItem`, `ErpQuickAction` | Dark-theme pending actions and quick-action panel |
| `ErpFilterToolbar.tsx` | `ErpFilterToolbar`, `ErpFilterDef`, `ErpFilterOption` | Consistent search input + dynamic dropdown filters |
| `ErpDataTable.tsx` | `ErpDataTable`, `ErpColumn` | Sortable/scrollable dark-surface data table with empty state & optional summary footer |
| `ErpStatusBadge.tsx` | `ErpStatusBadge`, `inferStatusTone`, `ErpStatusTone` | Unified status pill mapping across procurement, payroll, billing, docs & users |
| `ErpDetailDrawer.tsx` | `ErpDetailDrawer` | Right-hand frosted drawer (`z-index: 1200`, `max-width: 96vw`) for record inspection |
| `ErpStates.tsx` | `ErpEmptyState`, `ErpLoadingState`, `ErpErrorBanner` | Standardized empty, loading spinner & semantic alert surfaces |
| `ErpPermissionSummary.tsx` | `ErpPermissionSummary` | Collapsible role/permission summary replacing misleading "Validated by AI Security Matrix" copy |
| `ErpPermissionMatrix.tsx` | `ErpPermissionMatrix`, `MatrixPermissionRow` | Interactive/read-only RBAC permission preview matrix used in `/users` & Add User Wizard |
| `formatters.ts` | `formatPhp`, `formatNumber`, `formatInteger`, `formatPercent`, `formatDateManila`, `formatRoleLabel`, `formatPayrollPeriodType`, `formatPayrollCutoffRange` | Pure SSR/CSR formatting helpers (Philippine Peso `₱`, `Asia/Manila` dates, human-readable roles & payroll cutoffs) |

## 4. Navigation & Layout Enhancements

- **`NavigationHistoryProvider.tsx`:** Added `markSidebarModuleSwitch()` so switching between unrelated sidebar modules resets the Back stack to `Dashboard` instead of chaining prior unrelated modules (e.g., `/scheduling` → `/payroll` shows `← Back to Dashboard`).
- **`PageTitle.tsx`:** Mapped accurate module titles for all 18 OneSystemsERP module areas, eliminating generic `"Overview"` topbar labels.
- **`MainContentWrapper.tsx` / `Sidebar.tsx` / `Topbar.tsx`:** Unified full-width fluid content area adapting cleanly to `232px` expanded / `68px` collapsed sidebar widths.
- **Responsive Breakpoints (`src/app/globals.css`):**
  - `≤1024px` (Tablet): `.erp-main-content` padding `16px 16px 72px`.
  - `≤768px` (Mobile): `.erp-main-content` padding `12px 12px 76px`, scaled title/KPI typography, full-width search toolbar.
  - Verified live horizontal overflow: `0px` on desktop (`1440×900`), laptop (`1280×800`), tablet (`768×1024`), and mobile (`390×844`).
- **Scheduling Layout Fix (`SchedulingHubClient.tsx`):** Replaced outer `display: grid` with `display: flex` + `overflowX: 'auto'` chart wrappers around `GanttChartView` and `PERTNetworkDiagram`, keeping the sticky WBS / Gantt / PERT-CPM switcher inside viewport bounds.
