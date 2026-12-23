'use client';

import React, { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import { NavigationHistoryProvider } from '@/components/navigation/NavigationHistoryProvider';
import UniversalBackButton from '@/components/navigation/UniversalBackButton';

const PUBLIC_AUTH_ROUTES = ['/login', '/forgot-password', '/reset-password', '/change-password'];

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

  // Render public auth routes without any protected shell
  const isPublicAuth = PUBLIC_AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(route + '?')
  );
  if (isPublicAuth) {
    return <>{children}</>;
  }

  const isExecutive = pathname.startsWith('/executive');
  const isSecurity = pathname.startsWith('/admin/security');
  const isRootDashboard = pathname === '/';

  const showMainSidebar = !isExecutive;
  const showTopbar = showMainSidebar && !isSecurity;
  const sidebarWidthVar = showMainSidebar ? 'var(--sidebar-width)' : '0px';
  const removePadding = isExecutive || isSecurity;
  const showUniversalBackBar = !isExecutive && !isRootDashboard;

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
