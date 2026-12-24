import React from 'react';
import { getPackageProgressHubData } from '@/app/actions/progressActions';
import { notFound } from 'next/navigation';
import UnifiedProgressHub from './UnifiedProgressHub';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import { ErpModuleShell, ErpKpiStrip, formatPhp } from '@/components/erp';

export default async function ProgressHubPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getPackageProgressHubData(id);

  if (!result.success || !result.data) {
    notFound();
  }

  const pkg = result.data;
  const totalAccomplishedPct = pkg.accomplishments.length > 0 ? pkg.accomplishments[0].cumulativePercent || 0 : 0;
  const totalBilled = pkg.billings.reduce((sum: number, b: any) => sum + (b.currentGross || 0), 0);
  const totalNetBilled = pkg.billings.reduce((sum: number, b: any) => sum + (b.netPayable || 0), 0);
  const balanceDue = Math.max(0, (pkg.contractAmount || 0) - totalNetBilled);

  return (
    <ErpModuleShell
      title={`${pkg.packageNumber} — Progress & Payments Hub`}
      subtitle={`Subcontractor: ${pkg.subcontractor?.name || 'Unassigned'} · Status: ${pkg.status}`}
      breadcrumbs={[
        { label: 'Subcontracting', href: '/subcontracting' },
        { label: 'Progress Hub', href: '/subcontracting/progress-hub' },
        { label: pkg.packageNumber },
      ]}
      testId="subcontract-progress-hub-page"
    >
      <ErpKpiStrip
        items={[
          {
            label: 'Contract Amount',
            value: formatPhp(pkg.contractAmount || 0),
            accent: 'blue',
          },
          {
            label: 'Total Accomplished',
            value: `${totalAccomplishedPct.toFixed(2)}%`,
            accent: 'green',
          },
          {
            label: 'Total Billed (Gross)',
            value: formatPhp(totalBilled),
            accent: 'amber',
          },
          {
            label: 'Remaining Contract Balance',
            value: formatPhp(balanceDue),
            accent: balanceDue > 0 ? 'cyan' : 'green',
          },
        ]}
      />

      <UnifiedProgressHub packageData={pkg} />

      <LinkedTransactionDocuments
        projectId={pkg.projectId}
        title="Linked Subcontract Progress, Measurement & Retention Documents (Private Vault)"
        matchTerms={[pkg.packageNumber, 'Subcontract', 'LumpSum', 'UnitRate', 'Certified_Progress', 'Measurement_Certificate', 'Retention']}
        moduleKeywords={['SUBCONTRACT']}
      />
    </ErpModuleShell>
  );
}
