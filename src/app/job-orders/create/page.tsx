import React from 'react';
import JobOrderFormClient from './JobOrderFormClient';
import { prisma } from '@/lib/prisma';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import { ErpModuleShell } from '@/components/erp';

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
    <ErpModuleShell
      title="Create Job Order"
      subtitle="Issue a short-form subcontract for specific, bounded, short-duration site works."
      scopeLabel={resolvedScope.activeProject?.name}
      scopeMode={resolvedScope.activeProject ? 'Project Scope' : undefined}
      breadcrumbs={[
        { label: 'Job Orders', href: '/job-orders' },
        { label: 'Create Job Order' },
      ]}
      testId="create-job-order-page"
    >
      <JobOrderFormClient
        projects={projects}
        subcontractors={subcontractors}
        activeProject={resolvedScope.activeProject}
      />
    </ErpModuleShell>
  );
}
