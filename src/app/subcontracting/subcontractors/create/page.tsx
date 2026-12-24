import React from 'react';
import SubcontractorFormClient from './SubcontractorFormClient';
import { ErpModuleShell } from '@/components/erp';

export default function CreateSubcontractorPage() {
  return (
    <ErpModuleShell
      title="Register New Subcontractor"
      subtitle="Enter the company, compliance, tax, and payment settlement details to begin accreditation."
      breadcrumbs={[
        { label: 'Subcontracting', href: '/subcontracting' },
        { label: 'Subcontractors', href: '/subcontracting/subcontractors' },
        { label: 'Register Subcontractor' },
      ]}
      testId="create-subcontractor-page"
    >
      <SubcontractorFormClient />
    </ErpModuleShell>
  );
}
