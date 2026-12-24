'use client';

import React, { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import { NavigationHistoryProvider } from '@/components/navigation/NavigationHistoryProvider';
import UniversalBackButton from '@/components/navigation/UniversalBackButton';

const PUBLIC_AUTH_ROUTES = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/change-password',
  '/register',
  '/verify-email',
];

export default function MainContentWrapper({
  children,
  permissions,
  user,
  topbar,
}: {
  children: React.ReactNode;
  permissions: any;
  user: any;
  topbar?: React.ReactNode;
}) {
  const pathname = usePathname() || '/';

  // Render public auth and scoped external portal routes without any protected shell
  const isPublicAuth =
    PUBLIC_AUTH_ROUTES.some(
      (route) => pathname === route || pathname.startsWith(route + '?')
    ) || pathname.startsWith('/portal/');
  if (isPublicAuth) {
    return <>{children}</>;
  }

  const isSecurity = pathname.startsWith('/admin/security');
  const isRootDashboard = pathname === '/';

  // Unified dark ERP shell across ALL modules including Executive Command Center (Section 62.18.9 V5.0 — UX-12).
  // Eliminates nested white sidebar, double TRAINING ONLY banners, double AI buttons & duplicate Back controls.
  const showMainSidebar = true;
  const showTopbar = !isSecurity;
  const sidebarWidthVar = 'var(--sidebar-width)';
  const removePadding = isSecurity;
  const showUniversalBackBar = !isRootDashboard;

  return (
    <Suspense fallback={null}>
      <NavigationHistoryProvider userId={user?.id || null}>
        {showMainSidebar && <Sidebar permissions={permissions} user={user} />}
        <div
          className="erp-shell-content"
          style={{
            marginLeft: sidebarWidthVar,
            display: 'flex',
            flexDirection: 'column',
            minHeight: '100vh',
            minWidth: 0,
            overflowX: 'clip',
            transition: 'margin-left 0.25s ease',
          }}
        >
          {showTopbar && topbar}
          <main
            className={removePadding ? 'erp-main-flush' : 'erp-main-content'}
            style={{ flex: 1, backgroundColor: 'var(--bg-primary)', minWidth: 0 }}
          >
            {showUniversalBackBar && (
              <div
                data-testid="universal-nav-bar"
                className="no-print-nav erp-back-strip"
                style={{
                  position: 'sticky',
                  top: showTopbar ? 'var(--header-height)' : '0px',
                  zIndex: 9,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  gap: '10px',
                  marginBottom: isSecurity ? '0px' : '12px',
                  padding: isSecurity ? '10px 20px' : '4px 0 6px',
                  backgroundColor: isSecurity ? 'rgba(6, 6, 12, 0.94)' : 'rgba(6, 6, 12, 0.88)',
                  backdropFilter: 'blur(8px)',
                }}
              >
                <UniversalBackButton variant="dark" />
              </div>
            )}
            {children}
          </main>
        </div>
      </NavigationHistoryProvider>
    </Suspense>
  );
}
