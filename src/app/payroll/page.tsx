import { verifySession } from '@/lib/dal/auth';
import styles from '../page.module.css';
import { prisma } from '@/lib/prisma';
import PayrollClient from './PayrollClient';
import { cookies } from 'next/headers';
import { getUserPermissions } from '@/lib/permissions';

import PayrollSubNav from '@/components/PayrollSubNav';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';

export default async function PayrollPage() {
  const [__session, resolvedScope] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  const sessionId = __session?.id || '';
  const currentUserId = sessionId || 'demo-user-id';
  const activeProjectId = resolvedScope.activeProjectId;

  const permissions = await getUserPermissions(currentUserId);

  const { items: periods } = await runAcrossAuthorizedProjectScope(
    (pid) =>
      prisma.payrollPeriod.findMany({
        where: { projectId: pid },
        include: {
          _count: {
            select: { payrolls: true, dtrs: true }
          }
        },
        orderBy: { startDate: 'desc' }
      }),
    activeProjectId
  );
  periods.sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());

  let workers: any[] = [];
  let workerAccessPendingDba = false;
  try {
    const scope = await import('@/lib/uboq/module-scope').then((m) => m.getActiveProjectScope(activeProjectId));
    if (scope) {
      workers = await scope.run(() => prisma.worker.findMany({ orderBy: { lastName: 'asc' } }));
    }
  } catch (err: any) {
    if (String(err?.message || '').includes('permission denied') || err?.code === '42501') {
      workerAccessPendingDba = true;
    } else if (!String(err?.message || '').includes('UBOQ_PBAC_PROJECT_ACCESS_DENIED')) {
      throw err;
    }
  }

  const projects = resolvedScope.authorizedProjects.map((p) => ({
    id: p.id,
    name: p.name,
    status: p.status,
    contractNumber: p.contractNumber,
  }));

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle} style={{ marginBottom: '15px' }}>
          <h1>Payroll Dashboard</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginTop: '4px' }}>
            Scope: <strong style={{ color: 'var(--accent-color)' }}>{resolvedScope.scopeLabel}</strong>
          </p>
        </div>
        {workerAccessPendingDba && (
          <div role="alert" style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#fde68a', fontSize: '0.88rem' }}>
            <strong>Worker database access requires DBA scoped-RLS migration.</strong> Apply controlled migration <code>20261214010000_phase9_m07_m11_scoped_rls_and_grants</code> under authorized DBA custody. [DB_ACCESS_PENDING_DBA_CUSTODY]
          </div>
        )}
        <PayrollSubNav />
        <PayrollClient
          periods={periods}
          workers={workers}
          projects={projects}
          currentUserId={currentUserId}
          permissions={permissions}
          activeProject={resolvedScope.activeProject}
        />
      </header>
    </div>
  );
}
