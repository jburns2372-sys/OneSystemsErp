import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export const dynamic = 'force-dynamic';

const EXECUTIVE_APPROVAL_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'ADMIN',
  'ADMINISTRATOR',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'PROJECT_MANAGER',
]);

export default async function ExecutiveApprovalsRedirectPage() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const permissions = await getUserPermissions(actor.userId);
  const roleUpper = String(actor.role || '').toUpperCase();
  const canAccess =
    Boolean(permissions?.IS_ADMIN) ||
    (EXECUTIVE_APPROVAL_ROLES.has(roleUpper) && Boolean(permissions?.PROJECT_MANAGEMENT?.canView));

  if (!canAccess) {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message="Your current role does not have permission to access Executive Validation & Approvals."
        variant="dark"
        fallbackHref="/"
        fallbackLabel="Dashboard"
      />
    );
  }

  redirect('/executive/validation');
}
