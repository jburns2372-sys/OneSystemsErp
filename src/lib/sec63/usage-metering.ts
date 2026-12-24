import 'server-only';
import { prisma } from '@/lib/prisma';
import { withTenantRlsContext } from '@/lib/tenant-scope';

export const METERING_ENFORCEMENT_MODE = 'OBSERVE_ONLY' as const;

export function getCurrentPeriodKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * Captures observe-only tenant usage metrics (active users, projects, storage, AI queries, support events).
 * Strictly OBSERVE_ONLY: never triggers billing, quotas, module locks, or suspensions.
 */
export async function captureTenantUsageSnapshot(params: {
  actor: { userId: string; sessionVersion?: number };
  tenantId: string;
  periodKey?: string;
}) {
  const periodKey = params.periodKey ?? getCurrentPeriodKey();

  return withTenantRlsContext(params.actor, params.tenantId, async () => {
    const companies = await prisma.company.findMany({
      where: { tenantId: params.tenantId },
      select: { id: true },
    });
    const companyIds = companies.map((c) => c.id);

    const [activeUsersCount, registeredProjectsCount, activeProjectsCount, supportEventsCount] =
      await Promise.all([
        prisma.tenantMembership.count({
          where: { tenantId: params.tenantId, status: 'ACTIVE' },
        }),
        companyIds.length > 0
          ? prisma.project.count({ where: { companyId: { in: companyIds } } })
          : Promise.resolve(0),
        companyIds.length > 0
          ? prisma.project.count({
              where: {
                companyId: { in: companyIds },
                status: { notIn: ['ARCHIVED', 'CANCELLED', 'COMPLETED'] },
              },
            })
          : Promise.resolve(0),
        prisma.supportAccessGrant.count({
          where: { tenantId: params.tenantId },
        }),
      ]);

    const metric = await prisma.tenantUsageMetric.upsert({
      where: {
        tenantId_periodKey: { tenantId: params.tenantId, periodKey },
      },
      create: {
        tenantId: params.tenantId,
        periodKey,
        activeUsersCount,
        registeredProjectsCount,
        activeProjectsCount,
        storageBytes: BigInt(0),
        aiQueriesCount: 0,
        supportEventsCount,
        enforcementMode: METERING_ENFORCEMENT_MODE,
      },
      update: {
        activeUsersCount,
        registeredProjectsCount,
        activeProjectsCount,
        supportEventsCount,
        enforcementMode: METERING_ENFORCEMENT_MODE,
        capturedAt: new Date(),
      },
    });

    return {
      ...metric,
      storageBytes: Number(metric.storageBytes),
    };
  });
}
