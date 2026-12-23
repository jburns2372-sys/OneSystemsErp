import { verifySession } from '@/lib/dal/auth';
import styles from '../projects/page.module.css';
import { prisma } from '@/lib/prisma';
import MaterialIssuanceClient from './MaterialIssuanceClient';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';

export default async function MaterialIssuancePage() {
  const [__session, resolvedScope] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  const sessionId = __session?.id || '';
  let permissions: Record<string, any> = {};
  
  if (sessionId) {
    permissions = await getUserPermissions(sessionId);
  }
  const activeProjectId = resolvedScope.activeProjectId || undefined;

  const user = await prisma.user.findUnique({ where: { id: sessionId } });
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'SYSTEM_ADMIN';

  const baseFilter: any = {};
  if (!isSuperAdmin) {
    baseFilter.project = {
      userAssignments: {
        some: { userId: sessionId, assignmentStatus: { in: ['active', 'ACTIVE'] } }
      }
    };
  }

  const issuancesFilter = { ...baseFilter };
  if (activeProjectId) issuancesFilter.projectId = activeProjectId;

  const returnsFilter = { ...baseFilter };
  if (activeProjectId) returnsFilter.projectId = activeProjectId;

  const { items: issuances } = await runAcrossAuthorizedProjectScope(
    (pid) =>
      prisma.materialIssuance.findMany({
        where: { ...issuancesFilter, projectId: pid },
        include: {
          project: true,
          foreman: true,
          warehouseman: true,
          accountant: true,
          releasedBy: true,
          returns: true,
          items: {
            include: {
              consolidatedBoqItem: true,
              canonicalResource: {
                select: {
                  availablePhysicalStockQty: true,
                  resourceUomNormalized: true,
                  targetResourceUnitCost: true,
                  resourceCode: true,
                  resourceDescription: true,
                },
              },
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
    activeProjectId
  );
  issuances.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const discoveredProjects = await listAuthorizedProjects(
    prisma,
    { userId: sessionId, sessionVersion: __session?.sessionVersion ?? 0 },
    {
      fallbackActiveProjectId: activeProjectId ?? null,
      fetchById: async (pid) => {
        if (activeProjectId && pid !== activeProjectId) return null;
        const p = await prisma.project.findUnique({
          where: { id: pid },
          select: { id: true, name: true, location: true, consolidatedBOQLocked: true },
        });
        if (!p) return null;
        if (!activeProjectId && !permissions.IS_ADMIN && !p.consolidatedBOQLocked) return null;
        return { id: p.id, name: p.name, location: p.location };
      },
      fetchAllNonRls: () =>
        prisma.project.findMany({
          where: activeProjectId ? { id: activeProjectId } : (permissions.IS_ADMIN ? {} : { consolidatedBOQLocked: true }),
          select: { id: true, name: true, location: true },
        }),
    }
  );
  const projects = discoveredProjects.projects;

  const { items: returns } = await runAcrossAuthorizedProjectScope(
    (pid) =>
      prisma.materialReturn.findMany({
        where: { ...returnsFilter, projectId: pid },
        include: {
          project: true,
          foreman: true,
          warehouseman: true,
          issuance: true,
          items: {
            include: {
              consolidatedBoqItem: true,
              canonicalResource: {
                select: {
                  availablePhysicalStockQty: true,
                  resourceUomNormalized: true,
                  targetResourceUnitCost: true,
                  resourceCode: true,
                  resourceDescription: true,
                },
              },
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
    activeProjectId
  );
  returns.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const users = await prisma.user.findMany({
    select: { id: true, name: true, role: true }
  });

  return (
    <div className={styles.pageContainer}>
      <MaterialIssuanceClient
        issuances={issuances}
        projects={projects}
        users={users}
        returns={returns}
        permissions={permissions}
        activeProject={resolvedScope.activeProject}
      />
    </div>
  );
}
