import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { loadSocWorkspace, requireSocSession } from '@/lib/soc/socService';
import { logFullSecurityEvent } from '@/lib/securityLogger';
import SocDashboardClient from './components/SocDashboardClient';
import styles from './soc.module.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Security Operations Center | OneSystemsERP',
};

export default async function SecurityDashboardPage() {
  const session = await verifyOperationalSession();
  if (!session?.userId) {
    redirect('/login');
  }

  let actor;
  try {
    actor = await requireSocSession('VIEW');
  } catch {
    await logFullSecurityEvent({
      userId: session.userId,
      userRole: session.role,
      module: 'SYSTEM_SETTINGS',
      endpoint: '/admin/security',
      method: 'GET',
      actionAttempted: 'VIEW_SOC_DASHBOARD',
      status: 'BLOCKED',
      threatType: 'UNAUTHORIZED_MODULE_ACCESS',
      threatDetected: 'Unauthorized user attempted to access Security Operations Center',
      systemResponse: 'SOC Dashboard access denied (403) and logged',
      result: 'BLOCKED',
      severity: 'HIGH',
      category: 'AUTHORIZATION',
      message: `Role ${session.role} denied access to /admin/security.`,
      simulated: false,
    }).catch(() => {});

    return (
      <div className={styles.accessDeniedWrap} data-testid="soc-access-denied">
        <h1 style={{ margin: '0 0 12px', color: '#f87171', fontSize: '1.5rem' }}>
          Access Denied — Security Operations Center
        </h1>
        <p style={{ margin: '0 0 10px', color: '#cbd5e1', fontSize: '0.92rem' }}>
          Your account role (<strong>{session.role}</strong>) is not authorized to view or operate the Security Operations Center.
        </p>
        <p style={{ margin: 0, color: '#94a3b8', fontSize: '0.8rem' }}>
          This unauthorized access attempt has been recorded in the immutable security telemetry log.
        </p>
      </div>
    );
  }

  const initialWorkspace = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 50 });

  return <SocDashboardClient initialWorkspace={initialWorkspace} />;
}
