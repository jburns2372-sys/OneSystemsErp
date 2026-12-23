import { verifySession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { getUserPermissions } from '@/lib/permissions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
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
  const permissions: Record<string, any> = userId ? await getUserPermissions(userId).catch(() => ({})) : {};
  const isAdmin = Boolean(permissions?.IS_ADMIN);
  const canViewPayroll = Boolean(isAdmin || permissions?.PAYROLL?.canView);
  const canViewEquipment = Boolean(isAdmin || permissions?.EQUIPMENT?.canView);
  const scopedPids = resolvedScope.activeProjectId
    ? [resolvedScope.activeProjectId]
    : resolvedScope.authorizedProjects.map((p) => p.id);

  // Scoped real datasets for Operational, Progress, Resource & Compliance report groups (§16)
  const [
    mrs,
    pos,
    issuances,
    subcontracts,
    vos,
    payrollPeriods,
    equipments,
    vaultDocs,
    adminUsers,
    adminAssignments,
    recentAudits,
  ] = scopedPids.length > 0 || isAdmin
    ? await Promise.all([
        scopedPids.length > 0
          ? prisma.materialRequest.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, mrNumber: true, status: true, createdAt: true, project: { select: { name: true } } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
        scopedPids.length > 0
          ? prisma.purchaseOrder.findMany({
              where: { mr: { projectId: { in: scopedPids } } },
              select: { id: true, poNumber: true, status: true, totalAmount: true, createdAt: true, supplier: { select: { name: true } }, mr: { select: { project: { select: { name: true } } } } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
        scopedPids.length > 0
          ? prisma.materialIssuance.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, misNumber: true, status: true, createdAt: true, project: { select: { name: true } }, _count: { select: { items: true } } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
        scopedPids.length > 0
          ? prisma.subcontractBilling.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, billingNumber: true, status: true, paymentStatus: true, currentGross: true, retentionDeduction: true, netPayable: true, remainingBalance: true, project: { select: { name: true } } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
        scopedPids.length > 0
          ? prisma.variationOrder.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, voNumber: true, currentStatus: true, additionalAmount: true, deductiveAmount: true, netVariationAmount: true, percentageImpact: true, project: { select: { name: true } } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
        canViewPayroll && scopedPids.length > 0
          ? prisma.payrollPeriod.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, payrollBatchNumber: true, periodType: true, month: true, year: true, startDate: true, endDate: true, status: true, _count: { select: { payrolls: true, dtrs: true } } },
              orderBy: { startDate: 'desc' },
              take: 50,
            }).catch(() => [])
          : [],
        canViewEquipment
          ? prisma.equipment.findMany({
              select: { id: true, code: true, name: true, category: true, status: true, ownershipType: true },
              take: 100,
            }).catch(() => [])
          : [],
        scopedPids.length > 0
          ? prisma.uboqSourceDocument.findMany({
              where: { projectId: { in: scopedPids } },
              select: { id: true, fileName: true, documentRole: true, byteSize: true, sha256Hash: true, createdAt: true, project: { select: { name: true } } },
              orderBy: { createdAt: 'desc' },
              take: 200,
            }).catch(() => [])
          : [],
        // Strictly Admin-only, ZERO password/hash/secret fields!
        isAdmin
          ? prisma.user.findMany({
              select: { id: true, name: true, email: true, role: true, status: true, department: true, lastLoginAt: true },
              orderBy: { name: 'asc' },
              take: 200,
            }).catch(() => [])
          : [],
        isAdmin
          ? prisma.projectUserAssignment.findMany({
              select: { id: true, projectRole: true, accessLevel: true, assignmentStatus: true, user: { select: { name: true, email: true } }, project: { select: { name: true, contractNumber: true } } },
              take: 300,
            }).catch(() => [])
          : [],
        isAdmin
          ? prisma.auditLog.findMany({
              select: { id: true, moduleName: true, actionType: true, createdAt: true, userId: true },
              orderBy: { createdAt: 'desc' },
              take: 100,
            }).catch(() => [])
          : [],
      ])
    : [[], [], [], [], [], [], [], [], [], [], []];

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
