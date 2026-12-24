import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { loadCollectionsWorkspace } from '@/services/collectionService';
import ProjectCollectionsClient from './ProjectCollectionsClient';

export const dynamic = 'force-dynamic';

export default async function ProjectCollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string; scope?: string; tab?: string; billingId?: string }>;
}) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const sp = await searchParams;
  const cookieStore = await cookies();
  const cookieProjectId = cookieStore.get('activeProjectId')?.value || null;
  const cookieCompanyId = cookieStore.get('activeCompanyId')?.value || null;
  const requestedScope =
    sp.scope?.toUpperCase() === 'COMPANY'
      ? 'COMPANY'
      : sp.scope?.toUpperCase() === 'PROJECT'
        ? 'PROJECT'
        : undefined;

  const workspace = await loadCollectionsWorkspace(
    {
      userId: actor.userId,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
      activeProjectId: cookieProjectId,
      activeCompanyId: cookieCompanyId,
    },
    {
      projectId: sp.projectId ?? null,
      scope: requestedScope,
    }
  );

  return (
    <ProjectCollectionsClient
      initialWorkspace={workspace}
      initialTab={sp.tab || 'overview'}
      initialBillingId={sp.billingId || null}
    />
  );
}
