import React from 'react';
import Link from 'next/link';
import { getSubcontractors } from '@/app/actions/subcontractingActions';
import { ErpModuleShell } from '@/components/erp';
import SubcontractorListClient from './SubcontractorListClient';

export const dynamic = 'force-dynamic';

export default async function SubcontractorMasterListPage() {
  const subcontractors = await getSubcontractors().catch(() => []);

  return (
    <ErpModuleShell
      title="Subcontractor Master List"
      subtitle="Manage accredited trade subcontractors, contacts, and compliance standing across authorized projects."
      scopeLabel={`${Array.isArray(subcontractors) ? subcontractors.length : 0} Subcontractor${Array.isArray(subcontractors) && subcontractors.length === 1 ? '' : 's'}`}
      scopeMode="Directory"
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Subcontracting', href: '/subcontracting/dashboard' },
        { label: 'Subcontractors' },
      ]}
      testId="subcontractors-master-shell"
      actions={
        <Link href="/subcontracting/subcontractors/create" className="erp-btn erp-btn-primary erp-btn-sm">
          + Add Subcontractor
        </Link>
      }
    >
      <SubcontractorListClient initialData={Array.isArray(subcontractors) ? subcontractors : []} />
    </ErpModuleShell>
  );
}
