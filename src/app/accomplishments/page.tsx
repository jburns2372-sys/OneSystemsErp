import React from 'react';
import { redirect } from 'next/navigation';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { loadUnifiedAccomplishmentsWorkspace } from '@/lib/accomplishments/unified-service';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';
import AccomplishmentDashboardClient from './AccomplishmentDashboardClient';
import type { AccomplishmentDashboardTab } from '@/lib/accomplishments/unified-types';

export const dynamic = 'force-dynamic';

const VALID_TABS = new Set<AccomplishmentDashboardTab>([
  'overview',
  'record',
  'inspection',
  'billings',
  'documents',
]);

export default async function AccomplishmentDashboard({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string; tab?: string }>;
}) {
  const params = await searchParams;
  const requestedProjectId = params?.projectId ? String(params.projectId).trim() : null;
  const rawTab = String(params?.tab || 'overview').toLowerCase() as AccomplishmentDashboardTab;
  const initialTab: AccomplishmentDashboardTab = VALID_TABS.has(rawTab) ? rawTab : 'overview';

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
        message="You do not have active assignment or permission to view accomplishments for the requested project."
        fallbackHref="/accomplishments"
        fallbackLabel="Accomplishments"
      />
    );
  }

  const workspace = await loadUnifiedAccomplishmentsWorkspace(scope);

  return <AccomplishmentDashboardClient workspace={workspace} initialTab={initialTab} />;
}
