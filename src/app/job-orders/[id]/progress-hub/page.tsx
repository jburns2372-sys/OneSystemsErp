import React from 'react';
import { getJobOrderProgressHubData } from '@/app/actions/progressActions';
import JobOrderProgressHub from './JobOrderProgressHub';
import Link from 'next/link';
import { ErpModuleShell, ErpKpiStrip, ErpFormSection, formatPhp } from '@/components/erp';

export default async function JobOrderProgressHubPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getJobOrderProgressHubData(id);

  if (!res.success || !res.data) {
    return (
      <ErpModuleShell
        title="Job Order Progress Hub"
        subtitle="Unable to load Job Order progress data."
        breadcrumbs={[
          { label: 'Job Orders', href: '/job-orders' },
          { label: 'Progress Hub' },
        ]}
      >
        <ErpFormSection title="Error Loading Progress Data" badge="UNAVAILABLE" badgeTone="danger">
          <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.88rem' }}>
            {res.error || 'Job Order not found or outside your authorized scope.'}
          </p>
          <div>
            <Link href="/job-orders/dashboard" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Job Orders
            </Link>
          </div>
        </ErpFormSection>
      </ErpModuleShell>
    );
  }

  const jobOrder = res.data;
  const latestCumulative = jobOrder.subcontractAccomplishments?.[0]?.cumulativePercent || 0;
  const totalBilled = jobOrder.subcontractBillings?.reduce((sum: number, b: any) => sum + (b.currentGross || 0), 0) || 0;

  return (
    <ErpModuleShell
      title={`${jobOrder.jobNumber} — Progress & Payments Hub`}
      subtitle={`Subcontractor: ${jobOrder.subcontractor?.name || 'In-House'} · Status: ${jobOrder.status}`}
      breadcrumbs={[
        { label: 'Job Orders', href: '/job-orders' },
        { label: jobOrder.jobNumber, href: `/job-orders/${id}` },
        { label: 'Progress Hub' },
      ]}
      testId="job-order-progress-hub-page"
    >
      <ErpKpiStrip
        items={[
          {
            label: 'Subcontractor',
            value: jobOrder.subcontractor?.name || 'In-House',
            accent: 'cyan',
          },
          {
            label: 'Contract Amount',
            value: formatPhp(jobOrder.contractAmount || 0),
            accent: 'green',
          },
          {
            label: 'Cumulative Progress',
            value: `${latestCumulative.toFixed(2)}%`,
            accent: 'blue',
          },
          {
            label: 'Total Billed (Gross)',
            value: formatPhp(totalBilled),
            accent: 'amber',
          },
        ]}
      />

      <JobOrderProgressHub jobOrderData={jobOrder} />
    </ErpModuleShell>
  );
}
