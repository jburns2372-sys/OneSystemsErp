'use client';

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

const PUBLIC_AUTH_PREFIXES = ['/login', '/forgot-password', '/reset-password', '/change-password'];
const TAB_ID_KEY = 'oserp_nav_tab_id_v1';
const STACK_KEY_PREFIX = 'oserp_nav_stack_v1_';
const SCROLL_KEY_PREFIX = 'oserp_nav_scroll_v1_';
const SIDEBAR_SWITCH_FLAG = 'oserp_sidebar_switch_v1';
const MAX_STACK = 40;

/**
 * Marks the next route transition as an explicit top-level sidebar module switch.
 * Prevents unrelated preceding sidebar modules (e.g. Scheduling -> Payroll,
 * Variation Orders -> Reports, Reports -> Documents) from becoming the Back destination (§5).
 */
export function markSidebarModuleSwitch() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SIDEBAR_SWITCH_FLAG, '1');
  } catch {
    // ignore storage errors
  }
}

export interface NavEntry {
  url: string;
  pathname: string;
  label: string;
  scrollY: number;
  ts: number;
}

export interface DirtyFormRegistration {
  isDirty: boolean;
  onSaveDraft?: () => Promise<boolean> | boolean;
}

interface NavigationHistoryContextValue {
  previousEntry: NavEntry | null;
  popAndResolvePrevious: () => NavEntry | null;
  clearHistory: () => void;
  registerDirtyForm: (formId: string, config: DirtyFormRegistration) => void;
  unregisterDirtyForm: (formId: string) => void;
  getActiveDirtyForm: () => { formId: string; onSaveDraft?: () => Promise<boolean> | boolean } | null;
}

const NavigationHistoryContext = createContext<NavigationHistoryContextValue>({
  previousEntry: null,
  popAndResolvePrevious: () => null,
  clearHistory: () => {},
  registerDirtyForm: () => {},
  unregisterDirtyForm: () => {},
  getActiveDirtyForm: () => null,
});

export function isSafeInternalUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  if (!url.startsWith('/') || url.startsWith('//')) return false;
  if (/^\/(javascript|data|vbscript):/i.test(url)) return false;
  const pathname = url.split('?')[0].split('#')[0];
  return !PUBLIC_AUTH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function inferRouteLabel(pathname: string): string {
  if (!pathname || pathname === '/') return 'Dashboard';
  if (pathname.startsWith('/executive/portfolio')) return 'Project Portfolio';
  if (pathname.startsWith('/executive/validation')) return 'AI Validation';
  if (pathname.startsWith('/executive/reports')) return 'AI Reports Library';
  if (pathname.startsWith('/executive')) return 'Executive Command Center';
  if (pathname.startsWith('/procurement/purchase-orders')) return 'Purchase Orders';
  if (pathname.startsWith('/procurement/canvassing')) return 'Canvassing';
  if (pathname.startsWith('/procurement/suppliers')) return 'Suppliers';
  if (pathname.startsWith('/procurement')) return 'Procurement';
  if (pathname.startsWith('/material-requests')) return 'Material Requests';
  if (pathname.startsWith('/deliveries')) return 'Deliveries';
  if (pathname.startsWith('/inventory')) return 'Inventory';
  if (pathname.startsWith('/material-issuance')) return 'Material Issuance';
  if (pathname.startsWith('/supplier-payables')) return 'Supplier Payables';
  if (pathname.startsWith('/collections')) return 'Collections';
  if (pathname.startsWith('/petty-cash')) return 'Petty Cash';
  if (pathname.startsWith('/finance')) return 'Finance';
  if (pathname.startsWith('/subcontracting')) return 'Subcontracting';
  if (pathname.startsWith('/accomplishments')) return 'Accomplishments';
  if (pathname.startsWith('/scheduling')) return 'Project Scheduling';
  if (pathname.startsWith('/payroll')) return 'Payroll';
  if (pathname.startsWith('/workers')) return 'Worker Database';
  if (pathname.startsWith('/equipment')) return 'Equipment';
  if (pathname.startsWith('/variation-orders')) return 'Variation Orders';
  if (pathname.startsWith('/reports')) return 'Reports';
  if (pathname.startsWith('/documents')) return 'Documents';
  if (pathname.startsWith('/knowledge-center')) return 'Knowledge Center';
  if (pathname.startsWith('/admin/security')) return 'Security Operations Center';
  if (pathname.startsWith('/admin/permissions')) return 'Role Permissions';
  if (pathname.startsWith('/admin/user-roles')) return 'User Roles';
  if (pathname.startsWith('/users')) return 'User Management';
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname.startsWith('/projects')) return 'Projects';
  return 'Previous Screen';
}

export function inferParentFallback(pathname: string): { href: string; label: string } {
  if (!pathname || pathname === '/') return { href: '/', label: 'Dashboard' };
  if (pathname.startsWith('/executive/home')) return { href: '/', label: 'Dashboard' };
  if (pathname.startsWith('/executive/')) return { href: '/executive/home', label: 'Executive Command Center' };
  if (/^\/procurement\/purchase-orders\/.+/.test(pathname)) return { href: '/procurement/purchase-orders', label: 'Purchase Orders' };
  if (/^\/procurement\/canvassing\/.+/.test(pathname)) return { href: '/procurement/canvassing', label: 'Canvassing' };
  if (/^\/procurement\/suppliers\/.+/.test(pathname)) return { href: '/procurement/suppliers', label: 'Suppliers' };
  if (/^\/procurement\/.+/.test(pathname)) return { href: '/procurement', label: 'Procurement' };
  if (/^\/material-requests\/.+/.test(pathname)) return { href: '/material-requests', label: 'Material Requests' };
  if (/^\/deliveries\/.+/.test(pathname)) return { href: '/deliveries', label: 'Deliveries' };
  if (/^\/inventory\/.+/.test(pathname)) return { href: '/inventory', label: 'Inventory' };
  if (/^\/supplier-payables\/.+/.test(pathname)) return { href: '/supplier-payables', label: 'Supplier Payables' };
  if (/^\/collections\/.+/.test(pathname)) return { href: '/collections', label: 'Collections' };
  if (/^\/petty-cash\/.+/.test(pathname)) return { href: '/petty-cash', label: 'Petty Cash' };
  if (/^\/expenses\/.+/.test(pathname)) return { href: '/expenses', label: 'Expenses' };
  if (/^\/finance\/.+/.test(pathname)) return { href: '/finance', label: 'Finance' };
  if (/^\/subcontracting\/dashboard/.test(pathname)) return { href: '/', label: 'Dashboard' };
  if (/^\/subcontracting\/.+/.test(pathname)) return { href: '/subcontracting/dashboard', label: 'Subcontracting' };
  if (/^\/job-orders\/.+/.test(pathname)) return { href: '/job-orders', label: 'Job Orders' };
  if (/^\/progress-billings\/.+/.test(pathname)) return { href: '/accomplishments', label: 'Accomplishments' };
  if (/^\/accomplishments\/.+/.test(pathname)) return { href: '/accomplishments', label: 'Accomplishments' };
  if (/^\/payroll\/.+/.test(pathname)) return { href: '/payroll', label: 'Payroll' };
  if (/^\/payroll-payments\/.+/.test(pathname)) return { href: '/payroll', label: 'Payroll' };
  if (/^\/workers\/.+/.test(pathname)) return { href: '/payroll', label: 'Payroll' };
  if (/^\/equipment\/dashboard/.test(pathname)) return { href: '/', label: 'Dashboard' };
  if (/^\/equipment\/.+/.test(pathname)) return { href: '/equipment/dashboard', label: 'Equipment' };
  if (/^\/variation-orders\/.+/.test(pathname)) return { href: '/variation-orders', label: 'Variation Orders' };
  if (/^\/projects\/[^/]+\/.+/.test(pathname)) {
    const projectId = pathname.split('/')[2];
    return { href: `/projects/${projectId}`, label: 'Project Summary' };
  }
  if (/^\/projects\/.+/.test(pathname)) return { href: '/projects', label: 'Projects' };
  if (/^\/users\/.+/.test(pathname)) return { href: '/users', label: 'User Management' };
  if (/^\/admin\/.+/.test(pathname)) return { href: '/settings', label: 'Settings' };
  if (/^\/knowledge-center\/.+/.test(pathname)) return { href: '/knowledge-center', label: 'Knowledge Center' };
  return { href: '/', label: 'Dashboard' };
}

function getTabId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    let tid = window.sessionStorage.getItem(TAB_ID_KEY);
    if (!tid) {
      tid = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem(TAB_ID_KEY, tid);
    }
    return tid;
  } catch {
    return 'default';
  }
}

export function NavigationHistoryProvider({
  userId,
  children,
}: {
  userId: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname() || '/';
  const searchParams = useSearchParams();
  const [previousEntry, setPreviousEntry] = useState<NavEntry | null>(null);
  const dirtyFormsRef = useRef<Map<string, DirtyFormRegistration>>(new Map());
  const lastUserIdRef = useRef<string | null>(userId);
  const poppingRef = useRef<boolean>(false);

  const storageKey = userId ? `${STACK_KEY_PREFIX}${userId}_${getTabId()}` : null;

  const readStack = useCallback((): NavEntry[] => {
    if (typeof window === 'undefined' || !storageKey) return [];
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((e) => e && isSafeInternalUrl(e.url)) : [];
    } catch {
      return [];
    }
  }, [storageKey]);

  const writeStack = useCallback(
    (stack: NavEntry[]) => {
      if (typeof window === 'undefined' || !storageKey) return;
      try {
        window.sessionStorage.setItem(storageKey, JSON.stringify(stack.slice(-MAX_STACK)));
      } catch {
        // ignore storage quota errors
      }
    },
    [storageKey]
  );

  const clearHistory = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && (k.startsWith(STACK_KEY_PREFIX) || k.startsWith(SCROLL_KEY_PREFIX))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
    } catch {}
    setPreviousEntry(null);
  }, []);

  // Clear navigation context on logout or account switch
  useEffect(() => {
    if (lastUserIdRef.current && lastUserIdRef.current !== userId) {
      clearHistory();
    }
    if (!userId) {
      clearHistory();
    }
    lastUserIdRef.current = userId;
  }, [userId, clearHistory]);

  // Track route visits & restore saved scroll position on Back return
  useEffect(() => {
    if (typeof window === 'undefined' || !userId) return;
    const qs = searchParams?.toString();
    const fullUrl = qs ? `${pathname}?${qs}` : pathname;
    if (!isSafeInternalUrl(fullUrl)) return;

    const stack = readStack();

    // If user clicked a top-level sidebar module link, reset stack so unrelated preceding
    // sidebar modules NEVER become the Back destination (§5).
    let isSidebarSwitch = false;
    try {
      if (window.sessionStorage.getItem(SIDEBAR_SWITCH_FLAG) === '1') {
        isSidebarSwitch = true;
        window.sessionStorage.removeItem(SIDEBAR_SWITCH_FLAG);
      }
    } catch {
      // ignore
    }

    // Save scroll position of the previous top entry before pushing new route
    if (poppingRef.current) {
      poppingRef.current = false;
      const savedScroll = window.sessionStorage.getItem(`${SCROLL_KEY_PREFIX}${fullUrl}`);
      if (savedScroll) {
        const y = parseInt(savedScroll, 10);
        if (Number.isFinite(y) && y > 0) {
          requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
        }
      }
    } else if (isSidebarSwitch) {
      if (pathname === '/') {
        const homeStack: NavEntry[] = [{ url: '/', pathname: '/', label: 'Dashboard', scrollY: 0, ts: Date.now() }];
        stack.length = 0;
        stack.push(...homeStack);
      } else {
        stack.length = 0;
        stack.push(
          { url: '/', pathname: '/', label: 'Dashboard', scrollY: 0, ts: Date.now() },
          { url: fullUrl, pathname, label: inferRouteLabel(pathname), scrollY: 0, ts: Date.now() }
        );
      }
      writeStack(stack);
    } else {
      const top = stack[stack.length - 1];
      if (!top || top.url !== fullUrl) {
        // Avoid A -> B -> A loop buildup: if fullUrl already exists near top, truncate back to it
        const existingIdx = stack.findIndex((e) => e.url === fullUrl);
        if (existingIdx >= 0 && existingIdx >= stack.length - 3) {
          stack.splice(existingIdx + 1);
        } else {
          stack.push({
            url: fullUrl,
            pathname,
            label: inferRouteLabel(pathname),
            scrollY: 0,
            ts: Date.now(),
          });
        }
        writeStack(stack);
      }
    }

    const prev = stack.length >= 2 ? stack[stack.length - 2] : null;
    setPreviousEntry(prev && prev.url !== fullUrl ? prev : null);

    // Continuously persist scrollY for current URL so returning restores scroll position
    const onScroll = () => {
      try {
        window.sessionStorage.setItem(`${SCROLL_KEY_PREFIX}${fullUrl}`, String(Math.round(window.scrollY || 0)));
      } catch {}
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [pathname, searchParams, userId, readStack, writeStack]);

  const popAndResolvePrevious = useCallback((): NavEntry | null => {
    const stack = readStack();
    if (stack.length < 2) return null;
    stack.pop(); // remove current
    const target = stack[stack.length - 1] || null;
    writeStack(stack);
    poppingRef.current = true;
    setPreviousEntry(stack.length >= 2 ? stack[stack.length - 2] : null);
    return target;
  }, [readStack, writeStack]);

  const registerDirtyForm = useCallback((formId: string, config: DirtyFormRegistration) => {
    dirtyFormsRef.current.set(formId, config);
  }, []);

  const unregisterDirtyForm = useCallback((formId: string) => {
    dirtyFormsRef.current.delete(formId);
  }, []);

  const getActiveDirtyForm = useCallback(() => {
    for (const [formId, cfg] of dirtyFormsRef.current.entries()) {
      if (cfg.isDirty) return { formId, onSaveDraft: cfg.onSaveDraft };
    }
    return null;
  }, []);

  return (
    <NavigationHistoryContext.Provider
      value={{
        previousEntry,
        popAndResolvePrevious,
        clearHistory,
        registerDirtyForm,
        unregisterDirtyForm,
        getActiveDirtyForm,
      }}
    >
      {children}
    </NavigationHistoryContext.Provider>
  );
}

export function useNavigationHistory() {
  return useContext(NavigationHistoryContext);
}

export function useUnsavedChangesGuard(
  formId: string,
  isDirty: boolean,
  onSaveDraft?: () => Promise<boolean> | boolean
) {
  const { registerDirtyForm, unregisterDirtyForm } = useNavigationHistory();
  useEffect(() => {
    registerDirtyForm(formId, { isDirty, onSaveDraft });
    return () => unregisterDirtyForm(formId);
  }, [formId, isDirty, onSaveDraft, registerDirtyForm, unregisterDirtyForm]);
}
