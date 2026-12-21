import styles from '../projects/page.module.css';
import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import PettyCashClient from './PettyCashClient';
import PCAccountRow from './PCAccountRow';

export const dynamic = 'force-dynamic';

export default async function PettyCashPage() {
  const [__session, resolvedScope] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  if (!__session?.id) {
    return <div className={styles.container}><p role="alert">Please sign in to view Petty Cash Accounts.</p></div>;
  }
  const users = await prisma.user.findMany({ select: { id: true, name: true } });
  const activeProjectId = resolvedScope.activeProjectId;
  let accounts: any[] = [];
  let accessPendingDba = false;
  try {
    const res = await runAcrossAuthorizedProjectScope(
      (pid) =>
        prisma.pettyCashAccount.findMany({
          where: { projectId: pid },
          include: { project: true, custodian: true },
        }),
      activeProjectId
    );
    accounts = res.items;
  } catch (err: any) {
    if (String(err?.message || '').includes('permission denied') || err?.code === '42501') {
      accessPendingDba = true;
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
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1>Petty Cash Accounts</h1>
          <p>
            Manage project-level petty cash funds · Scope:{' '}
            <strong style={{ color: 'var(--accent-color)' }}>{resolvedScope.scopeLabel}</strong>
          </p>
        </div>
        <PettyCashClient projects={projects} users={users} activeProject={resolvedScope.activeProject} />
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
