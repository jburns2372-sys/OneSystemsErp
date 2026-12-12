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
  const [__session, cookieStore, accounts, users] = await Promise.all([
    verifySession(),
    cookies(),
    prisma.pettyCashAccount.findMany({
      include: { project: true, custodian: true }
    }),
    prisma.user.findMany({ select: { id: true, name: true } }),
  ]);
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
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
