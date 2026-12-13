import styles from '../projects/page.module.css';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import PettyCashClient from './PettyCashClient';
import PCAccountRow from './PCAccountRow';

export const dynamic = 'force-dynamic';

export default async function PettyCashPage() {
  const [__session, cookieStore] = await Promise.all([
    verifySession(),
    cookies(),
  ]);
  if (!__session?.id) {
    return <div className={styles.container}><p role="alert">Please sign in to view Petty Cash Accounts.</p></div>;
  }
  const users = await prisma.user.findMany({ select: { id: true, name: true } });
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  let accounts: any[] = [];
  let accessPendingDba = false;
  try {
    const scope = await import('@/lib/uboq/module-scope').then((m) => m.getActiveProjectScope(activeProjectId));
    if (scope) {
      accounts = await scope.run(() =>
        prisma.pettyCashAccount.findMany({
          include: { project: true, custodian: true },
        })
      );
    }
  } catch (err: any) {
    if (String(err?.message || '').includes('permission denied') || err?.code === '42501') {
      accessPendingDba = true;
    } else if (!String(err?.message || '').includes('UBOQ_PBAC_PROJECT_ACCESS_DENIED')) {
      throw err;
    }
  }
  const discoveredProjects = await listAuthorizedProjectsBasic(
    prisma,
    { userId: __session?.id || '', sessionVersion: __session?.sessionVersion ?? 0 },
    { fallbackActiveProjectId: activeProjectId, orderByName: true }
  );
  const projects = discoveredProjects.projects.map((p) => ({ id: p.id, name: p.name }));

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Petty Cash Accounts</h1>
          <p>Manage project-level petty cash funds.</p>
        </div>
        <PettyCashClient projects={projects} users={users} />
      </header>
      {accessPendingDba && (
        <div role="alert" style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#fde68a', fontSize: '0.88rem' }}>
          <strong>Petty Cash database access requires DBA scoped-RLS migration.</strong> Apply controlled migration <code>20261214010000_phase9_m07_m11_scoped_rls_and_grants</code> under authorized DBA custody. [DB_ACCESS_PENDING_DBA_CUSTODY]
        </div>
      )}

      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Account Details</th>
              <th>Project</th>
              <th>Custodian</th>
              <th>Balance</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className={styles.emptyState}>No petty cash accounts found.</td>
              </tr>
            ) : accounts.map(account => (
              <PCAccountRow key={account.id} account={account} projects={projects} users={users} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
