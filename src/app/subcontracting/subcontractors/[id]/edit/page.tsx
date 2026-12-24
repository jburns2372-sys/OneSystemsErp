import React from 'react';
import SubcontractorFormClient from '../../create/SubcontractorFormClient';
import { getSubcontractorById } from '@/app/actions/subcontractingActions';
import { notFound } from 'next/navigation';
import { ErpModuleShell } from '@/components/erp';

export default async function EditSubcontractorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subcontractor = await getSubcontractorById(id);

  if (!subcontractor) {
    notFound();
  }

  return (
    <ErpModuleShell
      title={`Edit Subcontractor — ${subcontractor.name}`}
      subtitle="Update company identity, tax compliance, contact, and bank settlement details."
      breadcrumbs={[
        { label: 'Subcontracting', href: '/subcontracting' },
        { label: 'Subcontractors', href: '/subcontracting/subcontractors' },
        { label: 'Edit Subcontractor' },
      ]}
      testId="edit-subcontractor-page"
    >
      <SubcontractorFormClient initialData={subcontractor} id={subcontractor.id} />
    </ErpModuleShell>
  );
}
