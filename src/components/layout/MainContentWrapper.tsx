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

  // Show main sidebar everywhere except inside the executive command center (and we keep sidebar for security, but hide topbar)
  const showMainSidebar = !isExecutive;
  const showTopbar = showMainSidebar && !isSecurity;
  const sidebarWidthVar = showMainSidebar ? 'var(--sidebar-width)' : '0px';
  const removePadding = isExecutive || isSecurity;
  // Automatic universal Back navigation bar on every non-root, non-executive authenticated page (including SOC)
  const showUniversalBackBar = !isExecutive && !isRootDashboard;

  return (
    <Suspense fallback={null}>
      <NavigationHistoryProvider userId={user?.id || null}>
        {showMainSidebar && <Sidebar permissions={permissions} user={user} />}
        <div style={{ marginLeft: sidebarWidthVar, display: 'flex', flexDirection: 'column', minHeight: '100vh', transition: 'margin-left 0.3s ease' }}>
          {showTopbar && topbar}
          <main style={{ padding: removePadding ? '0px' : '30px', flex: 1, backgroundColor: 'var(--bg-primary)' }}>
            {showUniversalBackBar && (
              <div
                data-testid="universal-nav-bar"
                className="no-print-nav"
                style={{
                  position: 'sticky',
                  top: showTopbar ? 'calc(var(--header-height) + 4px)' : '8px',
                  zIndex: 9,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  gap: '12px',
                  marginBottom: isSecurity ? '0px' : '16px',
                  padding: isSecurity ? '12px 20px' : '4px 0',
                  backgroundColor: isSecurity ? 'rgba(6, 6, 12, 0.92)' : 'transparent',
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
