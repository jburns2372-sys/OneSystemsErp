import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { getUserPermissions } from '@/lib/permissions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getFinancialReport, getProjectReport, getInventoryReport } from '@/app/actions/reportActions';
import ReportsClient from './ReportsClient';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const [__session, resolvedScope, financialData, projectData, inventoryData] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
    getFinancialReport().catch(() => ({ projectFinancials: [], globalOutstandingPayables: 0 })),
    getProjectReport().catch(() => []),
    getInventoryReport().catch(() => []),
  ]);

  const userId = __session?.id || '';
  const sessionVersion = typeof (__session as any)?.sessionVersion === 'number' ? (__session as any).sessionVersion : 0;
  const permissions: Record<string, any> = userId ? await getUserPermissions(userId).catch(() => ({})) : {};
  const isAdmin = Boolean(permissions?.IS_ADMIN);
  const canViewPayroll = Boolean(isAdmin || permissions?.PAYROLL?.canView);
  const canViewEquipment = Boolean(isAdmin || permissions?.EQUIPMENT?.canView);
  const scopedPids = resolvedScope.activeProjectId
    ? [resolvedScope.activeProjectId]
    : resolvedScope.authorizedProjects.map((p) => p.id);

  // Scoped real datasets for Operational, Progress, Resource & Compliance report groups (§16)
  // Run each project-scoped FORCE RLS query inside its signed project RLS context.
  const perProjectResults =
    userId && scopedPids.length > 0
      ? await Promise.all(
          scopedPids.map((pid) =>
            withUboqRlsContext({ userId, sessionVersion, projectId: pid }, async () => {
              const [pMrs, pPos, pIssuances, pSubcontracts, pVos, pPayrollPeriods, pVaultDocs] = await Promise.all([
                prisma.materialRequest.findMany({
                  where: { projectId: pid },
                  select: { id: true, mrNumber: true, status: true, createdAt: true, project: { select: { name: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 100,
                }).catch(() => []),
                prisma.purchaseOrder.findMany({
                  where: { mr: { projectId: pid } },
                  select: { id: true, poNumber: true, status: true, totalAmount: true, createdAt: true, supplier: { select: { name: true } }, mr: { select: { project: { select: { name: true } } } } },
                  orderBy: { createdAt: 'desc' },
                  take: 100,
                }).catch(() => []),
                prisma.materialIssuance.findMany({
                  where: { projectId: pid },
                  select: { id: true, misNumber: true, status: true, createdAt: true, project: { select: { name: true } }, _count: { select: { items: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 100,
                }).catch(() => []),
                prisma.subcontractBilling.findMany({
                  where: { projectId: pid },
                  select: { id: true, billingNumber: true, status: true, paymentStatus: true, currentGross: true, retentionDeduction: true, netPayable: true, remainingBalance: true, project: { select: { name: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 100,
                }).catch(() => []),
                prisma.variationOrder.findMany({
                  where: { projectId: pid },
                  select: { id: true, voNumber: true, currentStatus: true, additionalAmount: true, deductiveAmount: true, netVariationAmount: true, percentageImpact: true, project: { select: { name: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 100,
                }).catch(() => []),
                canViewPayroll
                  ? prisma.payrollPeriod.findMany({
                      where: { projectId: pid },
                      select: { id: true, payrollBatchNumber: true, periodType: true, month: true, year: true, startDate: true, endDate: true, status: true, _count: { select: { payrolls: true, dtrs: true } } },
                      orderBy: { startDate: 'desc' },
                      take: 50,
                    }).catch(() => [])
                  : Promise.resolve([]),
                prisma.uboqSourceDocument.findMany({
                  where: { projectId: pid },
                  select: { id: true, fileName: true, documentRole: true, byteSize: true, sha256Hash: true, createdAt: true, project: { select: { name: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 200,
                }).catch(() => []),
              ]);
              return { pMrs, pPos, pIssuances, pSubcontracts, pVos, pPayrollPeriods, pVaultDocs };
            })
          )
        )
      : [];

  const byDateDesc = (a: any, b: any) =>
    new Date(b?.createdAt || b?.startDate || 0).getTime() - new Date(a?.createdAt || a?.startDate || 0).getTime();

  const mrs = perProjectResults.flatMap((r) => r.pMrs).sort(byDateDesc).slice(0, 100);
  const pos = perProjectResults.flatMap((r) => r.pPos).sort(byDateDesc).slice(0, 100);
  const issuances = perProjectResults.flatMap((r) => r.pIssuances).sort(byDateDesc).slice(0, 100);
  const subcontracts = perProjectResults.flatMap((r) => r.pSubcontracts).slice(0, 100);
  const vos = perProjectResults.flatMap((r) => r.pVos).slice(0, 100);
  const payrollPeriods = perProjectResults.flatMap((r) => r.pPayrollPeriods).sort(byDateDesc).slice(0, 50);
  const vaultDocs = perProjectResults.flatMap((r) => r.pVaultDocs).sort(byDateDesc).slice(0, 200);

  const [equipments, adminUsers, adminAssignments, recentAudits] = await Promise.all([
    canViewEquipment
      ? prisma.equipment.findMany({
          select: { id: true, code: true, name: true, category: true, status: true, ownershipType: true },
          take: 100,
        }).catch(() => [])
      : Promise.resolve([]),
    // Strictly Admin-only, ZERO password/hash/secret fields!
    isAdmin
      ? prisma.user.findMany({
          select: { id: true, name: true, email: true, role: true, status: true, department: true, lastLoginAt: true },
          orderBy: { name: 'asc' },
          take: 200,
        }).catch(() => [])
      : Promise.resolve([]),
    isAdmin
      ? prisma.projectUserAssignment.findMany({
          select: { id: true, projectRole: true, accessLevel: true, assignmentStatus: true, user: { select: { name: true, email: true } }, project: { select: { name: true, contractNumber: true } } },
          take: 300,
        }).catch(() => [])
      : Promise.resolve([]),
    isAdmin
      ? prisma.auditLog.findMany({
          select: { id: true, moduleName: true, actionType: true, createdAt: true, userId: true },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }).catch(() => [])
      : Promise.resolve([]),
  ]);

  return (
    <ReportsClient
      financialData={financialData}
      projectData={projectData}
      inventoryData={inventoryData}
      scopeLabel={resolvedScope.scopeLabel}
      scopeMode={resolvedScope.activeProjectId ? 'Project' : 'Portfolio'}
      activeProjectId={resolvedScope.activeProjectId}
      authorizedProjects={resolvedScope.authorizedProjects.map((p) => ({ id: p.id, name: p.name }))}
      access={{ isAdmin, canViewPayroll, canViewEquipment }}
      extraData={{
        mrs,
        pos,
        issuances,
        subcontracts,
        vos,
        payrollPeriods,
        equipments,
        vaultDocs: vaultDocs.map((d: any) => ({ ...d, sha256Prefix: String(d.sha256Hash || '').slice(0, 12) })),
        adminUsers,
        adminAssignments,
        recentAudits,
      }}
    />
  );
}
