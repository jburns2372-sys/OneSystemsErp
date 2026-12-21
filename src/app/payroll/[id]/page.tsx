import styles from '../../page.module.css';
import { prisma } from '@/lib/prisma';
import PayrollPeriodClient from './PayrollPeriodClient';
import { notFound } from 'next/navigation';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export default async function PayrollPeriodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [resolved] = await prisma.$queryRaw<Array<{ p: string | null }>>`SELECT public.uboq_resolve_payroll_period_project(${id}::text) AS p`.catch(() => [{ p: null }]);
  const scope = await getActiveProjectScope(resolved?.p ?? null);
  if (!scope) return notFound();

  const { period, boqItems, allWorkers, bankAccounts } = await scope.run(async () => {
    const p = await prisma.payrollPeriod.findUnique({
      where: { id },
      include: {
        dtrs: { include: { worker: true } },
        payrolls: { include: { worker: true } },
        fundingRequests: { include: { destinationAccount: true } },
      },
    });
    const b = await prisma.awardedBOQItem.findMany({
      where: { projectId: scope.projectId },
      orderBy: { description: 'asc' },
    });
    const w = await prisma.worker.findMany({
      orderBy: { lastName: 'asc' }
    });
    const ba = await prisma.payrollBankAccount.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { bankName: 'asc' }
    });
    return { period: p, boqItems: b, allWorkers: w, bankAccounts: ba };
  });

  if (!period) return notFound();

  const workers = allWorkers.filter(w => w.employmentStatus === 'ACTIVE' && w.subjectToPayrollCutoff === true);

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>
            Payroll Period: {period.month}/{period.year} - {period.periodType.replace('_', ' ')}
          </h1>
          <p style={{ color: 'var(--text-secondary)', marginTop: '5px', fontSize: '0.95rem' }}>
            <strong>Cutoff Period:</strong> {new Date(period.startDate).toLocaleDateString()} to {new Date(period.endDate).toLocaleDateString()} &nbsp;|&nbsp; <strong>Payroll Date:</strong> {new Date(period.payrollDate).toLocaleDateString()}
          </p>
        </div>
        <PayrollPeriodClient period={period} workers={workers} boqItems={boqItems} bankAccounts={bankAccounts} />
      </header>
      <LinkedTransactionDocuments
        projectId={scope.projectId}
        title="Linked Confidential Payroll, DTR & Bank Reconciliation Documents"
        matchTerms={['PAYROLL', 'DTR', 'WORKERS.CSV', 'BANK_RECON']}
        moduleKeywords={['PAYROLL']}
      />
    </div>
  );
}
