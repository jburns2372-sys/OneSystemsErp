import { verifySession } from '@/lib/dal/auth';
import React from 'react';
import type { VariationOrder } from '@prisma/client';
import { cookies } from 'next/headers';
import { getUserPermissions } from '@/lib/permissions';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { getSubcontractPackages } from '@/app/actions/subcontractingActions';
import { getJobOrders } from '@/app/actions/jobOrderActions';
import { getAllSubcontractorVariationOrders } from '@/app/actions/variationOrderActions';
import SubcontractCommandCenterClient from './SubcontractCommandCenterClient';

export default async function SubcontractingDashboard() {
  const [cookieStore, __session, resolvedScope] = await Promise.all([
    cookies(),
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  const rawCookieProject = cookieStore.get('activeProjectId')?.value || undefined;
  const activeProjectId = rawCookieProject && !isConsolidatedScopeValue(rawCookieProject) ? rawCookieProject : undefined;
  const sessionId = __session?.id || '';
  const permissions = await getUserPermissions(sessionId);

  const scopedPkgResult = await runAcrossAuthorizedProjectScope(async (pid) => {
    try {
      const list = await getSubcontractPackages(pid);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, activeProjectId);

  if (scopedPkgResult.projectIds.length === 0 && !permissions.IS_ADMIN) {
    return (
      <div className="erp-card" style={{ textAlign: 'center', padding: '48px 24px' }}>
        <h2 style={{ margin: '0 0 8px' }}>No Authorized Projects Available</h2>
        <p className="erp-empty-inline">You currently have no active project assignments for Subcontracting &amp; Job Orders.</p>
      </div>
    );
  }

  const packages: any[] = scopedPkgResult.items;
  const jobOrders: any[] = [];
  const variationOrders: VariationOrder[] = [];
  for (const pid of scopedPkgResult.projectIds) {
    try {
      const joRes = await getJobOrders(pid);
      const list = Array.isArray(joRes) ? joRes : joRes?.data || [];
      jobOrders.push(...list);
    } catch {
      // ignore
    }
    try {
      const list = (await getAllSubcontractorVariationOrders(pid)) || [];
      variationOrders.push(...list);
    } catch {
      // ignore
    }
  }

  return (
    <SubcontractCommandCenterClient
      packages={packages}
      jobOrders={jobOrders}
      variationOrders={variationOrders}
      scopeLabel={resolvedScope.scopeLabel}
    />
  );
}
