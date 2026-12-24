import React from 'react';
import { prisma } from '@/lib/prisma';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import UnifiedSubcontractWizard from './UnifiedSubcontractWizard';
import { ErpModuleShell } from '@/components/erp';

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
    <ErpModuleShell
      title="Create Subcontract Package"
      subtitle="Unified wizard for defining the Subcontract Package, assigning Awarded BOQ items, and establishing the Program of Works."
      scopeLabel={resolvedScope.activeProject?.name}
      scopeMode={resolvedScope.activeProject ? 'Project Scope' : undefined}
      breadcrumbs={[
        { label: 'Subcontracting', href: '/subcontracting' },
        { label: 'Create Subcontract Package' },
      ]}
      testId="create-subcontract-page"
    >
      <UnifiedSubcontractWizard
        projects={projects}
        subcontractors={subcontractors}
        activeProject={resolvedScope.activeProject}
      />
    </ErpModuleShell>
  );
}
