// @ts-nocheck
import React from 'react';
import { getSubcontractPackageById } from '@/app/actions/subcontractingActions';
import { prisma } from '@/lib/prisma';
import UnifiedSubcontractWizard from '../../../create/UnifiedSubcontractWizard';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getActiveProjectScope } from '@/lib/uboq/module-scope';
import { ErpModuleShell, ErpFormSection } from '@/components/erp';

export const dynamic = 'force-dynamic';

export default async function EditSubcontractPackagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initialData = await getSubcontractPackageById(id);

  if (!initialData) {
    notFound();
  }

  const scope = await getActiveProjectScope(initialData.projectId ?? null);
  const [projects, subcontractors] = scope
    ? await scope.run(() =>
        Promise.all([
          prisma.project.findMany({
            where: { status: { notIn: ['CANCELLED', 'ARCHIVED'] } },
            select: { id: true, name: true, contractNumber: true },
          }),
          prisma.subcontractor.findMany({
            select: { id: true, name: true },
          }),
        ])
      )
    : [[], []];

  if (initialData.isLocked) {
    return (
      <ErpModuleShell
        title="Subcontract Package Locked"
        subtitle={`Package ${initialData.packageNumber} is approved and protected against unauthorized modification.`}
        breadcrumbs={[
          { label: 'Subcontracting', href: '/subcontracting' },
          { label: initialData.packageNumber, href: `/subcontracting/packages/${id}` },
          { label: 'Edit' },
        ]}
      >
        <ErpFormSection
          title="Package Editing Restricted"
          badge="LOCKED"
          badgeTone="danger"
        >
          <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.9rem', lineHeight: 1.6 }}>
            This package (<strong style={{ color: '#22d3ee' }}>{initialData.packageNumber}</strong>) is approved and locked to protect financial commitments and certified accomplishments.
          </p>
          <p style={{ margin: 0, color: '#94a3b8', fontSize: '0.84rem', lineHeight: 1.6 }}>
            To modify this package, request a Project Manager or Project Director to unlock it from the package details view.
          </p>
          <div>
            <Link href={`/subcontracting/packages/${id}`} className="erp-btn erp-btn-primary erp-btn-sm">
              Return to Package Details
            </Link>
          </div>
        </ErpFormSection>
      </ErpModuleShell>
    );
  }

  const populatedInitialData = {
    ...initialData,
    projectId: initialData.projectId,
    subcontractorId: initialData.subcontractorId,
  };

  return (
    <ErpModuleShell
      title={`Edit Subcontract Package — ${initialData.packageNumber}`}
      subtitle="Update package commercial details, re-assign Awarded BOQ items, or modify the Program of Works."
      breadcrumbs={[
        { label: 'Subcontracting', href: '/subcontracting' },
        { label: initialData.packageNumber, href: `/subcontracting/packages/${id}` },
        { label: 'Edit' },
      ]}
      testId="edit-subcontract-page"
    >
      <UnifiedSubcontractWizard
        projects={projects}
        subcontractors={subcontractors}
        initialData={populatedInitialData}
        isEdit={true}
      />
    </ErpModuleShell>
  );
}
