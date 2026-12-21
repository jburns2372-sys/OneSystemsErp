import React from 'react';
import JobOrderFormClient from './JobOrderFormClient';
import { prisma } from '@/lib/prisma';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import styles from '../../page.module.css';

export const dynamic = 'force-dynamic';

export default async function CreateJobOrderPage() {
  const resolvedScope = await resolveAuthoritativeProjectScope();
  const rlsScope = await getActiveProjectScope(resolvedScope.activeProjectId);
  const subcontractors = rlsScope
    ? await rlsScope.run(() => prisma.subcontractor.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }))
    : await prisma.subcontractor.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(() => []);

  const projects = resolvedScope.authorizedProjects.map((p) => ({
    id: p.id,
    name: p.name,
    contractNumber: p.contractNumber,
    status: p.status,
  }));

  return (
    <div className={styles.dashboardContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>Create Job Order</h1>
          <p>Create a short-form subcontract for limited, specific, short-duration works.</p>
        </div>
      </header>

      <div style={{ backgroundColor: '#fff', padding: '24px', borderRadius: '8px', boxShadow: '0 4px 6px rgba(0,0,0,0.1)' }}>
        <JobOrderFormClient
          projects={projects}
          subcontractors={subcontractors}
          activeProject={resolvedScope.activeProject}
        />
      </div>
    </div>
  );
}
