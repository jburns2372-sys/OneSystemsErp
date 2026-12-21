import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import ReceivePaymentForm from './ReceivePaymentForm';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export const dynamic = 'force-dynamic';

export default async function ReceivePaymentPage({ params }: { params: Promise<{ billingId: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const { billingId } = await params;

  const { items: matchedHeaders } = await runAcrossAuthorizedProjectScope(
    async (pid) => {
      const row = await prisma.billing.findFirst({
        where: { id: billingId, projectId: pid },
        select: { id: true, projectId: true },
      });
      return row ? [row] : [];
    },
    null
  );
  const billingHeader = matchedHeaders[0] ?? null;

  if (!billingHeader) {
    return <div className="p-6 text-gray-500">Billing record not found.</div>;
  }

  let billing: Awaited<ReturnType<typeof prisma.billing.findUnique<{
    where: { id: string };
    include: { project: { select: { name: true } }; payments: true; deductions: true };
  }>>> = null;

  try {
    billing = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: billingHeader.projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId: billingHeader.projectId,
        });
        return await prisma.billing.findUnique({
          where: { id: billingId },
          include: {
            project: { select: { name: true } },
            payments: true,
            deductions: true,
          },
        });
      }
    );
  } catch {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-red-50 border border-red-200 text-red-800 p-5 rounded-lg">
          <h2 className="font-semibold mb-1">Access Restricted</h2>
          <p className="text-sm">You are not authorized to access billing collections for this project.</p>
          <Link href="/collections" className="text-blue-600 hover:underline mt-3 inline-block text-sm">
            &larr; Back to Collections
          </Link>
        </div>
      </div>
    );
  }

  if (!billing) {
    return <div className="p-6 text-gray-500">Billing record not found.</div>;
  }

  const netAmountDue = billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount;
  const currentTotalPaid = billing.payments.reduce((sum, p) => sum + p.amountPaid, 0);
  const balance = Math.max(0, netAmountDue - currentTotalPaid);

  if (balance <= 0.009 || billing.status === 'PAID') {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <div className="bg-green-50 border border-green-200 text-green-800 p-6 rounded-lg">
          <h2 className="text-lg font-bold mb-2">Billing Fully Paid</h2>
          <p>This billing statement (<strong>{billing.billingNumber}</strong>) has already been fully collected.</p>
          <Link href="/collections" className="text-blue-600 hover:underline mt-4 inline-block">
            &larr; Back to Collections
          </Link>
        </div>
      </div>
    );
  }

  if (!['APPROVED', 'PARTIALLY_PAID'].includes(billing.status)) {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <div className="bg-amber-50 border border-amber-200 text-amber-900 p-6 rounded-lg">
          <h2 className="text-lg font-bold mb-2">Billing Awaiting Approval</h2>
          <p>
            Billing statement <strong>{billing.billingNumber}</strong> is currently <strong>{billing.status}</strong>.
            Collections can only be posted against approved billings.
          </p>
          <Link href="/collections" className="text-blue-600 hover:underline mt-4 inline-block">
            &larr; Back to Collections
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center mb-2">
        <div>
          <div className="flex items-center space-x-2 text-sm text-gray-500 mb-2">
            <Link href="/collections" className="hover:text-blue-600">Collections</Link>
            <span>/</span>
            <span className="text-gray-900">{billing.billingNumber}</span>
          </div>
          <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Receive Payment</h1>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <ReceivePaymentForm
            billingId={billingId}
            netAmountDue={netAmountDue}
            balance={balance}
            billingNumber={billing.billingNumber}
          />
        </div>

        <div className="lg:col-span-1 space-y-6">
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-5">
            <h3 className="font-semibold text-gray-900 mb-4">Billing Summary</h3>
            <ul className="space-y-3 text-sm">
              <li className="flex justify-between border-b pb-2">
                <span className="text-gray-500">Project</span>
                <span className="font-medium text-gray-900">{billing.project.name}</span>
              </li>
              <li className="flex justify-between border-b pb-2">
                <span className="text-gray-500">Billing Date</span>
                <span className="font-medium text-gray-900">{new Date(billing.billingDate).toLocaleDateString()}</span>
              </li>
              <li className="flex justify-between border-b pb-2">
                <span className="text-gray-500">Gross Amount</span>
                <span className="font-medium text-gray-900">
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(billing.currentBillingAmount)}
                </span>
              </li>
              <li className="flex justify-between border-b pb-2">
                <span className="text-gray-500">Net Due</span>
                <span className="font-medium text-gray-900">
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(netAmountDue)}
                </span>
              </li>
              <li className="flex justify-between text-green-600 pt-1">
                <span>Already Paid</span>
                <span className="font-medium">
                  {new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(currentTotalPaid)}
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <LinkedTransactionDocuments
        projectId={billingHeader.projectId}
        title="Linked Progress Billing, Advance & Retention Collection Documents"
        matchTerms={[billing.billingNumber, 'ADVANCE_AGREEMENT', 'PROGRESS_AND_FINAL_CLAIMS', 'RETENTION_RELEASE']}
        moduleKeywords={['BILLING', 'COLLECTION', 'FINANCE']}
        documentRoles={['FINANCIAL_EVIDENCE']}
      />
    </div>
  );
}
