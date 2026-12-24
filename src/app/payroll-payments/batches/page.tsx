import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export const dynamic = 'force-dynamic';

export default async function PayrollPaymentBatchesRedirectPage() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const permissions = await getUserPermissions(actor.userId);
  const canAccess =
    Boolean(permissions?.IS_ADMIN) ||
    Boolean(permissions?.PAYROLL?.canView) ||
    Boolean(permissions?.FINANCE?.canView) ||
    Boolean(permissions?.PAYMENT_ISSUANCE?.canView);

  if (!canAccess) {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message="Your current role does not have permission to view Payroll Payment Batches."
        variant="dark"
        fallbackHref="/"
        fallbackLabel="Dashboard"
      />
    );
  }

  redirect('/finance/payment-batches');
}
