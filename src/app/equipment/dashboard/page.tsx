import React from 'react';
import { cookies } from 'next/headers';
import { getEquipmentList, getUtilizationSummary, getMaintenanceSummary, getAIDashboardStats } from '@/app/actions/equipmentActions';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import EquipmentCommandCenterClient from './EquipmentCommandCenterClient';

export default async function EquipmentHub() {
  const [cookieStore, resolvedScope] = await Promise.all([
    cookies(),
    resolveAuthoritativeProjectScope(),
  ]);
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const concreteProjectId =
    activeProjectId && !isConsolidatedScopeValue(activeProjectId) ? activeProjectId : null;

  const [equipment, utilSummary, maintSummary, aiStats] = await Promise.all([
    getEquipmentList().catch(() => []),
    getUtilizationSummary().catch(() => ({ totalHours: 0, totalFuel: 0, totalLogs: 0, totalCost: 0, manualCount: 0, fmsCount: 0, topEquipment: [] })),
    getMaintenanceSummary().catch(() => ({ scheduled: 0, inProgress: 0, completed: 0, overdue: 0, totalCost: 0, preventiveCount: 0, repairCount: 0, totalRecords: 0 })),
    getAIDashboardStats().catch(() => ({ openFindings: 0, resolvedFindings: 0, criticalFindings: 0, highFindings: 0, safetyEvents: 0 })),
  ]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <EquipmentCommandCenterClient
        equipment={equipment}
        utilSummary={utilSummary}
        maintSummary={maintSummary}
        aiStats={aiStats}
        scopeLabel={resolvedScope.scopeLabel}
      />
      {concreteProjectId && (
        <LinkedTransactionDocuments
          projectId={concreteProjectId}
          title="Linked Equipment Deployment & Maintenance Documents"
          matchTerms={['DEPLOYMENT', 'MAINTENANCE', 'EQUIPMENT']}
        />
      )}
    </div>
  );
}
