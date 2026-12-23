import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import PayrollClient from './PayrollClient';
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

  const { items: rawPeriods } = await runAcrossAuthorizedProjectScope(
    (pid) =>
      prisma.payrollPeriod.findMany({
        where: { projectId: pid },
        include: {
          _count: {
            select: { payrolls: true, dtrs: true },
          },
          payrolls: {
            select: {
              grossPay: true,
              totalDeductions: true,
              netPay: true,
              paymentStatus: true,
            },
          },
        },
        orderBy: { startDate: 'desc' },
      }),
    activeProjectId
  );

  const periods = rawPeriods
    .map((p: any) => {
      const payrollRows = Array.isArray(p.payrolls) ? p.payrolls : [];
      const totalGross = payrollRows.reduce((s: number, r: any) => s + Number(r.grossPay || 0), 0);
      const totalDeductions = payrollRows.reduce((s: number, r: any) => s + Number(r.totalDeductions || 0), 0);
      const totalNet = payrollRows.reduce((s: number, r: any) => s + Number(r.netPay || 0), 0);
      const totalPaid = payrollRows
        .filter((r: any) => String(r.paymentStatus || '').toUpperCase() === 'PAID')
        .reduce((s: number, r: any) => s + Number(r.netPay || 0), 0);
      const { payrolls: _omit, ...rest } = p;
      return {
        ...rest,
        totalGross,
        totalDeductions,
        totalNet,
        totalPaid,
      };
    })
    .sort((a: any, b: any) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {workerAccessPendingDba && (
        <div role="alert" className="erp-alert erp-alert-warning" style={{ fontSize: '0.84rem' }}>
          <div>
            <strong>Worker database access requires DBA scoped-RLS migration.</strong> Apply controlled migration{' '}
            <code>20261214010000_phase9_m07_m11_scoped_rls_and_grants</code> under authorized DBA custody. [DB_ACCESS_PENDING_DBA_CUSTODY]
          </div>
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
    </div>
  );
}
