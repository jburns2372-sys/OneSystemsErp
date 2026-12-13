import { verifySession } from '@/lib/dal/auth';
import styles from '../page.module.css';
import { prisma } from '@/lib/prisma';
import PayrollClient from './PayrollClient';
import { cookies } from 'next/headers';
import { getUserPermissions } from '@/lib/permissions';

import PayrollSubNav from '@/components/PayrollSubNav';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';

export default async function PayrollPage() {
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const currentUserId = sessionId || 'demo-user-id';
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;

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

  const workers = await prisma.worker.findMany({
    orderBy: { lastName: 'asc' }
  });

  const discoveredProjects = await listAuthorizedProjectsBasic(
    prisma,
    { userId: sessionId, sessionVersion: __session?.sessionVersion ?? 0 },
    { fallbackActiveProjectId: activeProjectId, orderByName: true }
  );
  const projects = discoveredProjects.projects.map((p) => ({ id: p.id, name: p.name }));

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle} style={{ marginBottom: '15px' }}>
          <h1>Payroll Dashboard</h1>
        </div>
        <PayrollSubNav />
        <PayrollClient periods={periods} workers={workers} projects={projects} currentUserId={currentUserId} permissions={permissions} />
      </header>
    </div>
  );
}
