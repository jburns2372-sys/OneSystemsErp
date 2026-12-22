import React from 'react';
import { redirect } from 'next/navigation';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { loadUnifiedAccomplishmentsWorkspace } from '@/lib/accomplishments/unified-service';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import AccomplishmentDashboardClient from '../accomplishments/AccomplishmentDashboardClient';

export const dynamic = 'force-dynamic';

export default async function ProgressBillingsDashboard({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string }>;
}) {
  const params = await searchParams;
  const requestedProjectId = params?.projectId ? String(params.projectId).trim() : null;

  const scope = await resolveAuthoritativeProjectScope({
    urlProjectId: requestedProjectId,
  });

  if (!scope.actor) {
    redirect('/login');
  }

  if (scope.unauthorizedRequestedProjectId) {
    return (
      <AccessRestrictedScreen
        title="ACCESS RESTRICTED"
        message="You do not have active assignment or permission to view progress billings for the requested project."
        fallbackHref="/accomplishments"
        fallbackLabel="Accomplishments"
      />
    );
  }

  const workspace = await loadUnifiedAccomplishmentsWorkspace(scope);

  return <AccomplishmentDashboardClient workspace={workspace} initialTab="billings" />;
}
