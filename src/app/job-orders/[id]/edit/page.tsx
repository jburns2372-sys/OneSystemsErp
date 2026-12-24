import React from 'react';
import { getJobOrderById } from '@/app/actions/jobOrderActions';
import { prisma } from '@/lib/prisma';
import JobOrderFormClient from '../../create/JobOrderFormClient';
import Link from 'next/link';
import { ErpModuleShell, ErpFormSection } from '@/components/erp';

export default async function EditJobOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [joRes, projects, subcontractors] = await Promise.all([
    getJobOrderById(id),
    prisma.project.findMany({ select: { id: true, name: true, contractNumber: true } }),
    prisma.subcontractor.findMany({ select: { id: true, name: true } }),
  ]);

  if (!joRes.success || !joRes.data) {
    return (
      <ErpModuleShell
        title="Job Order Not Found"
        subtitle="The requested Job Order could not be located."
        breadcrumbs={[
          { label: 'Job Orders', href: '/job-orders' },
          { label: 'Edit Job Order' },
        ]}
      >
        <ErpFormSection title="Unavailable Record" badge="NOT FOUND" badgeTone="danger">
          <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.88rem' }}>
            The Job Order you are trying to edit does not exist or is outside your authorized project scope.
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

  const initialData = joRes.data;
  const isLocked =
    initialData.subcontractAccomplishments?.some((a: any) => a.status === 'APPROVED') ||
    initialData.subcontractBillings?.some((b: any) => b.status === 'APPROVED_FOR_PAYMENT' || b.paymentStatus === 'PAID');

  return (
    <ErpModuleShell
      title={`Edit Job Order — ${initialData.jobNumber}`}
      subtitle="Update short-form subcontract commercial terms, schedule window, and BOQ reference items."
      breadcrumbs={[
        { label: 'Job Orders', href: '/job-orders' },
        { label: initialData.jobNumber, href: `/job-orders/${id}` },
        { label: 'Edit' },
      ]}
      testId="edit-job-order-page"
    >
      {isLocked ? (
        <div className="erp-alert erp-alert-warning" role="alert">
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>Job Order Locked</strong>
            <span>
              This Job Order can no longer be edited because progress accomplishments or payment billings have already been processed against it.
            </span>
          </div>
        </div>
      ) : (
        <JobOrderFormClient
          projects={projects}
          subcontractors={subcontractors}
          initialData={initialData}
        />
      )}
    </ErpModuleShell>
  );
}
