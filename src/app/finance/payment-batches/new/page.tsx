import { prisma } from '@/lib/prisma';
import BatchGeneratorClient from './BatchGeneratorClient';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';

export const dynamic = 'force-dynamic';

export default async function NewBatchPage() {
  const { items: lockedPeriods } = await runAcrossAuthorizedProjectScope((pid) =>
    prisma.payrollPeriod.findMany({
      where: { projectId: pid, isLocked: true },
      orderBy: { endDate: 'desc' }
    })
  );

  let accounts: any[] = [];
  let accessPendingDba = false;
  try {
    const scope = await import('@/lib/uboq/module-scope').then((m) => m.getActiveProjectScope());
    if (scope) {
      accounts = await scope.run(() => prisma.payrollBankAccount.findMany({ where: { status: 'ACTIVE' } }));
    }
  } catch (err: any) {
    if (String(err?.message || '').includes('permission denied') || err?.code === '42501') {
      accessPendingDba = true;
    } else if (!String(err?.message || '').includes('UBOQ_PBAC_PROJECT_ACCESS_DENIED')) {
      throw err;
    }
  }

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto', color: '#fff' }}>
      <h1 style={{ marginBottom: '10px' }}>Generate Payment Batch</h1>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '30px' }}>
        Select a locked payroll period and an active funding account to generate a new GCash or Bank Transfer payment batch.
      </p>
      {accessPendingDba && (
        <div role="alert" style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#fde68a', fontSize: '0.88rem' }}>
          <strong>Payroll bank account access requires DBA scoped-RLS migration.</strong> Apply controlled migration <code>20261214010000_phase9_m07_m11_scoped_rls_and_grants</code> under authorized DBA custody. [DB_ACCESS_PENDING_DBA_CUSTODY]
        </div>
      )}

      <BatchGeneratorClient periods={lockedPeriods} accounts={accounts} />
    </div>
  );
}
