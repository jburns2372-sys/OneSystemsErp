import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { listEligibleProjectManagers } from '@/lib/projects/manager-eligibility';
import { resolveAuthoritativeCompanyScope } from '@/lib/company-scope';
import ProjectDirectoryClient, { type ProjectDirectoryRow } from './ProjectDirectoryClient';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const roleUpper = String(__session?.role || '').toUpperCase();
  const isGlobalSuperAdmin = ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(roleUpper);

  const [permissions, companyScope] = await Promise.all([
    getUserPermissions(userId),
    resolveAuthoritativeCompanyScope({ includeArchived: false }),
  ]);

  const projectInclude = {
    company: { select: { id: true, code: true, legalName: true } },
    manager: { select: { id: true, name: true, role: true } },
    userAssignments: {
      where: {
        assignmentStatus: { in: ['active', 'ACTIVE'] as string[] },
        projectRole: 'PROJECT_MANAGER',
      },
      include: { user: { select: { id: true, name: true, role: true } } },
      take: 1,
    },
    variationOrders: {
      where: { currentStatus: 'APPROVED' },
      select: { netVariationAmount: true, additionalAmount: true, deductiveAmount: true },
    },
    awardedBoqItems: {
      select: { totalCost: true, amountAccomplished: true, percentageAccomplished: true },
    },
    uboqCanonicalResourceAccounts: {
      select: { activeApprovedQty: true, targetResourceUnitCost: true },
    },
    _count: { select: { uboqSourceDocuments: true } },
  };

  const discovery = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion },
    {
      previewRecent: true,
      fetchById: (projectId) =>
        prisma.project.findUnique({
          where: { id: projectId },
          include: projectInclude,
        }),
      fetchAllNonRls: (isGlobalAdmin) =>
        prisma.project.findMany({
          where: isGlobalAdmin
            ? {}
            : {
                userAssignments: {
                  some: {
                    userId,
                    assignmentStatus: 'active',
                  },
                },
              },
          orderBy: { createdAt: 'desc' },
          include: projectInclude,
        }),
    }
  );

  const recentOnly = discovery.status === 'DISCOVERY_RPC_UNAVAILABLE' && discovery.projects.length > 0;

  const canAssignManager = Boolean(
    !permissions?.IS_GUEST_USER &&
      (permissions?.IS_ADMIN ||
        permissions?.PROJECT_MANAGEMENT?.canEditDraft ||
        permissions?.PROJECT_MANAGEMENT?.canApprove ||
        permissions?.PROJECT_MANAGEMENT?.canUpdate)
  );
  const canCreateProject = Boolean(
    !permissions?.IS_GUEST_USER && (permissions?.IS_ADMIN || permissions?.PROJECT_MANAGEMENT?.canCreate)
  );
  const canEditProject = Boolean(
    !permissions?.IS_GUEST_USER &&
      (permissions?.IS_ADMIN ||
        roleUpper === 'PROJECT_DIRECTOR' ||
        permissions?.PROJECT_MANAGEMENT?.canEdit ||
        permissions?.PROJECT_MANAGEMENT?.canUpdate)
  );

  const eligibleManagers =
    canAssignManager || canCreateProject || canEditProject
      ? await listEligibleProjectManagers(prisma)
      : [];

  const companyById = new Map(companyScope.authorizedCompanies.map((c) => [c.id, c]));

  const rows: ProjectDirectoryRow[] = discovery.projects.map((project: any) => {
    const originalContract = Number(project.contractAmount || 0);
    const approvedVoNet = (project.variationOrders || []).reduce((sum: number, vo: any) => {
      if (vo.netVariationAmount !== null && vo.netVariationAmount !== undefined) {
        return sum + Number(vo.netVariationAmount || 0);
      }
      return sum + Number(vo.additionalAmount || 0) - Number(vo.deductiveAmount || 0);
    }, 0);
    const revisedContract = Math.round((originalContract + approvedVoNet) * 100) / 100;

    const canonicalAccounts = Array.isArray(project.uboqCanonicalResourceAccounts)
      ? project.uboqCanonicalResourceAccounts
      : [];
    const contractorMaterialsBudget =
      canonicalAccounts.length > 0
        ? Math.round(
            canonicalAccounts.reduce(
              (sum: number, acct: any) =>
                sum + Number(acct.activeApprovedQty || 0) * Number(acct.targetResourceUnitCost || 0),
              0
            ) * 100
          ) / 100
        : null;

    const boqItems = Array.isArray(project.awardedBoqItems) ? project.awardedBoqItems : [];
    const totalBoq = boqItems.reduce((s: number, i: any) => s + Number(i.totalCost || 0), 0);
    const earnedBoq = boqItems.reduce((s: number, i: any) => s + Number(i.amountAccomplished || 0), 0);
    let progressPct = 0;
    if (totalBoq > 0 && earnedBoq > 0) {
      progressPct = (earnedBoq / totalBoq) * 100;
    } else if (boqItems.length > 0) {
      progressPct =
        boqItems.reduce((s: number, i: any) => s + Number(i.percentageAccomplished || 0), 0) /
        boqItems.length;
    }

    const effectiveManager = project.manager || project.userAssignments?.[0]?.user || null;
    const comp = project.company || (project.companyId ? companyById.get(project.companyId) : null);

    return {
      id: project.id,
      name: project.name,
      contractNumber: project.contractNumber ?? null,
      client: project.client ?? null,
      location: project.location ?? null,
      projectCategory: project.projectCategory ?? null,
      description: project.description ?? null,
      status: project.status || 'PLANNING',
      companyId: project.companyId ?? null,
      companyCode: comp?.code ?? null,
      companyName: comp?.legalName ?? null,
      managerId: project.managerId ?? effectiveManager?.id ?? null,
      effectiveManager,
      originalContract,
      approvedVoNet,
      revisedContract,
      contractorMaterialsBudget,
      materialsCount: canonicalAccounts.length,
      progressPct: Math.round(progressPct * 10) / 10,
      startDate: project.startDate ? new Date(project.startDate).toISOString() : null,
      targetCompletionDate: (project.revisedCompletionDate || project.originalCompletionDate)
        ? new Date(project.revisedCompletionDate || project.originalCompletionDate).toISOString()
        : null,
      durationDays: project.originalContractDuration ?? null,
      documentCount: Number(project._count?.uboqSourceDocuments || 0),
    };
  });

  const activeCompanyObj = companyScope.activeCompany;
  const scopeLabel = activeCompanyObj
    ? `${activeCompanyObj.legalName} (${activeCompanyObj.code})`
    : `${rows.length} Authorized Project${rows.length === 1 ? '' : 's'}`;

  return (
    <ProjectDirectoryClient
      projects={rows}
      authorizedCompanies={companyScope.authorizedCompanies.map((c) => ({
        id: c.id,
        code: c.code,
        legalName: c.legalName,
        status: c.status,
      }))}
      activeCompanyId={companyScope.activeCompanyId}
      scopeLabel={scopeLabel}
      scopeMode={activeCompanyObj ? 'Company' : 'Portfolio'}
      eligibleManagers={eligibleManagers}
      canCreateProject={canCreateProject}
      canEditProject={canEditProject}
      canAssignManager={canAssignManager}
      isGlobalSuperAdmin={isGlobalSuperAdmin}
      discoveryStatus={discovery.status}
      discoveryMessage={discovery.message}
      discoveryDiagnosticCode={discovery.diagnosticCode}
      recentOnly={recentOnly}
    />
  );
}
