import React from 'react';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import UnifiedSubcontractWizard from './UnifiedSubcontractWizard';

export const dynamic = 'force-dynamic';

export default async function CreateSubcontractPage() {
  const [__session, cookieStore] = await Promise.all([
    verifySession(),
    cookies(),
  ]);
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const scope = await getActiveProjectScope(activeProjectId);
  const subcontractors = scope
    ? await scope.run(() => prisma.subcontractor.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }))
    : [];
  const discovered = await listAuthorizedProjects(
    prisma,
    { userId: __session?.id || '', sessionVersion: __session?.sessionVersion ?? 0 },
    {
      fallbackActiveProjectId: activeProjectId,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({ where: { id: pid }, select: { id: true, name: true, contractNumber: true, status: true } });
        if (!p || p.status === 'CANCELLED' || p.status === 'ARCHIVED') return null;
        return { id: p.id, name: p.name, contractNumber: p.contractNumber };
      },
      fetchAllNonRls: (isGlobal) =>
        prisma.project.findMany({
          where: {
            status: { notIn: ['CANCELLED', 'ARCHIVED'] },
            ...(isGlobal ? {} : { OR: [{ managerId: __session?.id || '' }, { userAssignments: { some: { userId: __session?.id || '', assignmentStatus: { in: ['active', 'ACTIVE'] } } } }] }),
          },
          select: { id: true, name: true, contractNumber: true },
        }),
    }
  );
  const projects = discovered.projects;

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '20px' }}>
      <header style={{ marginBottom: '30px' }}>
        <h1 style={{ fontSize: '2rem', color: '#ffffff', margin: 0 }}>Create Subcontract Hub</h1>
        <p style={{ color: '#9ca3af', marginTop: '8px' }}>Unified wizard for creating the Subcontract Package, assigning BOQ, and setting up the Program of Works.</p>
      </header>
      
      <UnifiedSubcontractWizard 
        projects={projects} 
        subcontractors={subcontractors} 
      />
    </div>
  );
}
