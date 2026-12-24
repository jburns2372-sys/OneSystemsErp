import React from 'react';
import { fetchActiveTemplates } from '@/app/actions/documentTemplateActions';
import { ErpModuleShell } from '@/components/erp';
import TemplateUploadClient from './TemplateUploadClient';

export const dynamic = 'force-dynamic';

export default async function ProgressBillingTemplatesPage() {
  const result = await fetchActiveTemplates();
  const templates = result.success ? result.data : [];

  return (
    <ErpModuleShell
      title="Billing & Certificate Templates"
      subtitle="Manage the official Word and Excel templates used for generating Progress Billings and Certificates of Payment."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Accomplishments', href: '/accomplishments' },
        { label: 'Billing Templates' },
      ]}
      testId="billing-templates-page"
    >
      <TemplateUploadClient initialTemplates={templates as any} />
    </ErpModuleShell>
  );
}
