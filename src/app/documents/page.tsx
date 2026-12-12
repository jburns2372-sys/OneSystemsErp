import styles from '../page.module.css';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';
import { getAllDocuments } from '@/app/actions/documentActions';
import { prisma } from '@/lib/prisma';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import DocumentDashboardClient from './DocumentDashboardClient';

export const dynamic = 'force-dynamic';

export default async function DocumentsPage() {
  const [docs, __session, cookieStore] = await Promise.all([
    getAllDocuments(),
    verifySession(),
    cookies(),
  ]);
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const discovered = await listAuthorizedProjectsBasic(
    prisma,
    { userId: __session?.id || '', sessionVersion: __session?.sessionVersion ?? 0 },
    { fallbackActiveProjectId: activeProjectId, orderByName: true }
  );
  const projects = discovered.projects.map((p) => ({ id: p.id, name: p.name }));

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>Centralized Documents</h1>
          <p>Manage, upload, and track all system files securely.</p>
        </div>
      </header>
      
      <DocumentDashboardClient initialDocs={docs} projects={projects} />
    </div>
  );
}
