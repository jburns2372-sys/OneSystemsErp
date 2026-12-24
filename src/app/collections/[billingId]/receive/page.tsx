import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { computeSingleBillingReceivable } from '@/lib/financial/receivables';
import { ErpModuleShell, formatDateManila } from '@/components/erp';
import ReceivePaymentForm from './ReceivePaymentForm';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

export const dynamic = 'force-dynamic';

export default async function ReceivePaymentPage({
  params,
}: {
  params: Promise<{ billingId: string }>;
}) {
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
    return (
      <ErpModuleShell
        title="Receive Payment"
        subtitle="Record verified client collection receipts against approved progress billings."
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Finance', href: '/finance' },
          { label: 'Collections', href: '/collections' },
          { label: 'Not Found' },
        ]}
      >
        <div className="erp-card" style={{ maxWidth: '640px' }} role="alert">
          <h2 className="erp-form-section-title" style={{ color: '#fca5a5' }}>
            Billing Record Not Found
          </h2>
          <p className="erp-empty-inline">
            The requested billing statement does not exist or is outside your authorized project scope.
          </p>
          <div>
            <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Collections
            </Link>
          </div>
        </div>
      </ErpModuleShell>
    );
  }

  let billing: Awaited<
    ReturnType<
      typeof prisma.billing.findUnique<{
        where: { id: string };
        include: {
          project: { select: { name: true; contractNumber: true; client: true } };
          payments: true;
          deductions: true;
        };
      }>
    >
  > = null;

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
            project: { select: { name: true, contractNumber: true, client: true } },
            payments: { orderBy: { paymentDate: 'desc' } },
            deductions: true,
          },
        });
      }
    );
  } catch {
    return (
      <ErpModuleShell
        title="Receive Payment"
        subtitle="Client collection entry is protected by project-level authorization."
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Finance', href: '/finance' },
          { label: 'Collections', href: '/collections' },
          { label: 'Access Restricted' },
        ]}
      >
        <div className="erp-card" style={{ maxWidth: '640px' }} role="alert" data-testid="access-restricted-screen">
          <h2 className="erp-form-section-title" style={{ color: '#fca5a5' }}>
            ACCESS RESTRICTED
          </h2>
          <p className="erp-empty-inline">
            You are not authorized to access billing collections for this project.
          </p>
          <div>
            <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Collections
            </Link>
          </div>
        </div>
      </ErpModuleShell>
    );
  }

  if (!billing) {
    return (
      <ErpModuleShell
        title="Receive Payment"
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Finance', href: '/finance' },
          { label: 'Collections', href: '/collections' },
        ]}
      >
        <div className="erp-card" style={{ maxWidth: '640px' }} role="alert">
          <h2 className="erp-form-section-title" style={{ color: '#fca5a5' }}>
            Billing Record Not Found
          </h2>
          <div>
            <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Collections
            </Link>
          </div>
        </div>
      </ErpModuleShell>
    );
  }

  // Authoritative dynamic financial breakdown (shared Decision 3 receivables engine)
  const ar = computeSingleBillingReceivable(billing);
  const grossBilled = Number(billing.currentBillingAmount || 0);
  const netAmountDue = ar.netBilled;
  const previousCollected = ar.collected;
  const balance = ar.netCollectibleOutstanding;

  const breadcrumbs = [
    { label: 'Dashboard', href: '/' },
    { label: 'Finance', href: '/finance' },
    { label: 'Collections', href: '/collections' },
    { label: billing.billingNumber },
  ];

  if (balance <= 0.009 || billing.status === 'PAID') {
    return (
      <ErpModuleShell
        title="Receive Payment"
        subtitle={`${billing.billingNumber} · ${billing.project.name}`}
        scopeLabel={billing.project.name}
        scopeMode="Project"
        breadcrumbs={breadcrumbs}
      >
        <div className="erp-alert erp-alert-success" style={{ maxWidth: '720px', flexDirection: 'column', gap: '10px' }}>
          <strong style={{ fontSize: '0.96rem' }}>Billing Fully Settled</strong>
          <span>
            Billing statement <strong>{billing.billingNumber}</strong> has already been fully collected. No further receipts may be posted against it.
          </span>
          <div>
            <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Collections
            </Link>
          </div>
        </div>
      </ErpModuleShell>
    );
  }

  if (!['APPROVED', 'PARTIALLY_PAID'].includes(billing.status)) {
    return (
      <ErpModuleShell
        title="Receive Payment"
        subtitle={`${billing.billingNumber} · ${billing.project.name}`}
        scopeLabel={billing.project.name}
        scopeMode="Project"
        breadcrumbs={breadcrumbs}
      >
        <div className="erp-alert erp-alert-warning" style={{ maxWidth: '720px', flexDirection: 'column', gap: '10px' }}>
          <strong style={{ fontSize: '0.96rem' }}>Billing Awaiting Approval</strong>
          <span>
            Billing statement <strong>{billing.billingNumber}</strong> is currently <strong>{billing.status}</strong>. Collections can only be posted against approved billings.
          </span>
          <div>
            <Link href="/collections" className="erp-btn erp-btn-secondary erp-btn-sm">
              Return to Collections
            </Link>
          </div>
        </div>
      </ErpModuleShell>
    );
  }

  return (
    <ErpModuleShell
      title="Receive Payment"
      subtitle={`Record a full or partial client collection receipt for ${billing.billingNumber}.`}
      scopeLabel={billing.project.name}
      scopeMode="Project"
      breadcrumbs={breadcrumbs}
      testId="receive-payment-page"
    >
      <ReceivePaymentForm
        billingId={billingId}
        billingNumber={billing.billingNumber}
        billingStatus={billing.status}
        billingDateFormatted={formatDateManila(billing.billingDate)}
        projectName={billing.project.name}
        contractNumber={billing.project.contractNumber || null}
        clientName={billing.project.client || null}
        grossBilled={grossBilled}
        retentionHeld={ar.retentionHeld}
        withholdingTax={ar.withholdingTax}
        advanceRecoupment={ar.advanceRecoupment}
        liquidatedDamages={ar.liquidatedDamages}
        backCharges={ar.backCharges}
        otherDeductions={ar.otherDeductions}
        netAmountDue={netAmountDue}
        previousCollected={previousCollected}
        balance={balance}
      />

      <LinkedTransactionDocuments
        projectId={billingHeader.projectId}
        title="Linked Progress Billing, Advance & Retention Collection Documents"
        matchTerms={[billing.billingNumber, 'ADVANCE_AGREEMENT', 'PROGRESS_AND_FINAL_CLAIMS', 'RETENTION_RELEASE']}
        moduleKeywords={['BILLING', 'COLLECTION', 'FINANCE']}
        documentRoles={['FINANCIAL_EVIDENCE']}
      />
    </ErpModuleShell>
  );
}
