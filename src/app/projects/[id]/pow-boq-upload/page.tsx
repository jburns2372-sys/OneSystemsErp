import { ErpModuleShell } from '@/components/erp';
import TemplateUploadCenter from './TemplateUploadCenter';

export default async function PowBoqUploadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ErpModuleShell
      title="POW & BOQ Template Upload Center"
      subtitle="Upload the official Master Program of Works & Bill of Quantities Excel workbook to preserve formatting and extract structured ERP data."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Projects', href: '/projects' },
        { label: 'Project Workspace', href: `/projects/${id}` },
        { label: 'POW & BOQ Upload' },
      ]}
      testId="pow-boq-upload-page"
    >
      <TemplateUploadCenter projectId={id} />
    </ErpModuleShell>
  );
}
