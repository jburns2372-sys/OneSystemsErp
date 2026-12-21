import React from 'react';
import { prisma } from '@/lib/prisma';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import UnifiedSubcontractWizard from './UnifiedSubcontractWizard';

export const dynamic = 'force-dynamic';

export default async function CreateSubcontractPage() {
  const resolvedScope = await resolveAuthoritativeProjectScope();
  const activeProjectId = resolvedScope.activeProjectId;
  const scope = await getActiveProjectScope(activeProjectId);
  const subcontractors = scope
    ? await scope.run(() => prisma.subcontractor.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }))
    : [];
  const projects = resolvedScope.authorizedProjects
    .filter((p) => !['CANCELLED', 'ARCHIVED'].includes(String(p.status || '').toUpperCase()))
    .map((p) => ({
      id: p.id,
      name: p.name,
      contractNumber: p.contractNumber,
      status: p.status,
    }));

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '20px' }}>
      <header style={{ marginBottom: '30px' }}>
        <h1 style={{ fontSize: '2rem', color: '#ffffff', margin: 0 }}>Create Subcontract Hub</h1>
        <p style={{ color: '#9ca3af', marginTop: '8px' }}>Unified wizard for creating the Subcontract Package, assigning BOQ, and setting up the Program of Works.</p>
      </header>
      
      <UnifiedSubcontractWizard 
        projects={projects} 
        subcontractors={subcontractors} 
        activeProject={resolvedScope.activeProject}
      />
    </div>
  );
}
