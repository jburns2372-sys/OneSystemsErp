import React from 'react';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';
import JobOrderFormClient from './JobOrderFormClient';
import { prisma } from '@/lib/prisma';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import styles from '../../page.module.css';

export default async function CreateJobOrderPage() {
  const [__session, cookieStore, subcontractors] = await Promise.all([
    verifySession(),
    cookies(),
    prisma.subcontractor.findMany({ select: { id: true, name: true } }),
  ]);
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const discovered = await listAuthorizedProjects(
    prisma,
    { userId: __session?.id || '', sessionVersion: __session?.sessionVersion ?? 0 },
    {
      fallbackActiveProjectId: activeProjectId,
      fetchById: (pid) => prisma.project.findUnique({ where: { id: pid }, select: { id: true, name: true, contractNumber: true } }),
      fetchAllNonRls: (isGlobal) =>
        prisma.project.findMany({
          where: isGlobal ? {} : { OR: [{ managerId: __session?.id || '' }, { userAssignments: { some: { userId: __session?.id || '', assignmentStatus: { in: ['active', 'ACTIVE'] } } } }] },
          select: { id: true, name: true, contractNumber: true },
        }),
    }
  );
  const projects = discovered.projects;

  return (
    <div className={styles.dashboardContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>Create Job Order</h1>
          <p>Create a short-form subcontract for limited, specific, short-duration works.</p>
        </div>
      </header>

      <div style={{ backgroundColor: '#fff', padding: '24px', borderRadius: '8px', boxShadow: '0 4px 6px rgba(0,0,0,0.1)' }}>
        <JobOrderFormClient projects={projects} subcontractors={subcontractors} />
      </div>
    </div>
  );
}
