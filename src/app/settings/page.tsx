import { redirect } from 'next/navigation';
import Link from 'next/link';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { listAuthorizedCompanies, withCompanyRlsContext } from '@/lib/company-scope';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import SettingsWorkspaceClient, {
  type SettingsSectionId,
  type SystemConfigRow,
} from './SettingsWorkspaceClient';
import type { CompanyWorkspaceRecord } from './CompanyManagementSection';

export const dynamic = 'force-dynamic';

const VALID_SECTIONS = new Set<SettingsSectionId>([
  'companies',
  'general',
  'business',
  'lifecycle',
  'backup',
  'notifications',
]);

const VALID_OPS = new Set(['RESET_TRANSACTIONS', 'DELETE_PROJECT', 'ARCHIVE_PROJECT', 'RECOVER_PROJECT']);
const BANK_READER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'FINANCE_OFFICER',
  'ACCOUNTANT',
]);

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string; projectId?: string; op?: string }>;
}) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const sp = await searchParams;
  const rawSection = String(sp?.section || '').trim().toLowerCase() as SettingsSectionId;
  const initialSection: SettingsSectionId = VALID_SECTIONS.has(rawSection) ? rawSection : 'companies';
  const initialProjectId = sp?.projectId ? String(sp.projectId).trim() : null;
  const rawOp = sp?.op ? String(sp.op).trim().toUpperCase() : '';
  const initialOperation = VALID_OPS.has(rawOp) ? (rawOp as any) : null;

  const roleUpper = actor.role.toUpperCase();
  const isGlobalSuperAdmin = ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(roleUpper);

  // Check whether actor is authorized for Settings (Global Admin, Company Admin, or Project Director for lifecycle)
  const { companies: authorizedCompanies } = await listAuthorizedCompanies(actor).catch(() => ({
    companies: [],
    isGlobalAdmin: false,
    usedDiscoveryRpc: false,
  }));
  const isAnyCompanyAdmin = authorizedCompanies.some((c) => c.companyRole === 'COMPANY_ADMIN');
  const isProjectDirector = ['PROJECT_DIRECTOR', 'DIRECTORS'].includes(roleUpper);

  if (!isGlobalSuperAdmin && !isAnyCompanyAdmin && !isProjectDirector && initialSection !== 'lifecycle') {
    return (
      <div className="erp-card" style={{ maxWidth: '680px', margin: '32px auto' }} data-testid="settings-access-restricted">
        <h1 style={{ margin: '0 0 8px', color: '#fca5a5', fontSize: '1.2rem' }}>Settings Access Restricted</h1>
        <p className="erp-empty-inline" style={{ lineHeight: 1.55 }}>
          System and Company Settings are restricted to System Administrators, Company Administrators, and assigned Project Directors (for Project Lifecycle Management).
        </p>
        <div style={{ marginTop: '14px', display: 'flex', gap: '8px' }}>
          <Link href="/projects" className="erp-btn erp-btn-secondary erp-btn-sm">Return to Projects</Link>
          <Link href="/settings?section=lifecycle" className="erp-btn erp-btn-ghost erp-btn-sm">View Lifecycle Policy</Link>
        </div>
      </div>
    );
  }

  const canViewBankAccounts = BANK_READER_ROLES.has(roleUpper) || isAnyCompanyAdmin;

  const [companyDetails, configs, projDisc, assignableUsers] = await Promise.all([
    withCompanyRlsContext(actor, () =>
      prisma.company.findMany({
        include: {
          userAssignments: {
            include: { user: { select: { id: true, name: true, email: true, role: true } } },
            orderBy: { createdAt: 'desc' },
          },
          bankAccounts: canViewBankAccounts
            ? {
                select: {
                  id: true,
                  bankName: true,
                  branchName: true,
                  accountName: true,
                  accountNumberMasked: true,
                  accountType: true,
                  currency: true,
                  isPrimary: true,
                  isActive: true,
                },
                orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
              }
            : false,
        },
        orderBy: [{ isDefault: 'desc' }, { legalName: 'asc' }],
      })
    ).catch(() => []),
    withCompanyRlsContext(actor, () =>
      prisma.systemConfiguration.findMany({ orderBy: { sectionKey: 'asc' } })
    ).catch(() => []),
    listAuthorizedProjects(
      prisma,
      { userId: actor.userId, sessionVersion: actor.sessionVersion },
      {
        fetchById: (pid) =>
          prisma.project.findUnique({
            where: { id: pid },
            select: { id: true, name: true, contractNumber: true, status: true, contractAmount: true, companyId: true },
          }),
        fetchAllNonRls: () =>
          prisma.project.findMany({
            select: { id: true, name: true, contractNumber: true, status: true, contractAmount: true, companyId: true },
          }),
      }
    ).catch(() => ({ projects: [] as any[] })),
    isGlobalSuperAdmin || isAnyCompanyAdmin
      ? prisma.user
          .findMany({
            where: { status: 'ACTIVE' },
            select: { id: true, name: true, email: true, role: true },
            orderBy: { name: 'asc' },
            take: 200,
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const projectsByCompany = new Map<string, any[]>();
  for (const p of projDisc.projects) {
    if (!p?.companyId) continue;
    const list = projectsByCompany.get(p.companyId) || [];
    list.push({
      id: p.id,
      name: p.name,
      contractNumber: p.contractNumber ?? null,
      status: p.status,
      contractAmount: Number(p.contractAmount || 0),
    });
    projectsByCompany.set(p.companyId, list);
  }

  const mappedCompanies: CompanyWorkspaceRecord[] = (companyDetails as any[]).map((c) => ({
    id: c.id,
    code: c.code,
    legalName: c.legalName,
    tradeName: c.tradeName ?? null,
    logoUrl: c.logoUrl ?? null,
    secRegistrationNumber: c.secRegistrationNumber ?? null,
    tin: c.tin ?? null,
    taxRegistrationType: c.taxRegistrationType || 'VAT',
    registeredAddress: c.registeredAddress ?? null,
    businessAddress: c.businessAddress ?? null,
    contactEmail: c.contactEmail ?? null,
    contactPhone: c.contactPhone ?? null,
    authorizedRepresentativesJson: Array.isArray(c.authorizedRepresentativesJson) ? c.authorizedRepresentativesJson : [],
    fiscalYearStartMonth: c.fiscalYearStartMonth || 1,
    defaultCurrency: c.defaultCurrency || 'PHP',
    taxConfigJson: (c.taxConfigJson && typeof c.taxConfigJson === 'object' ? c.taxConfigJson : {}) as Record<string, any>,
    documentNumberingConfigJson: (c.documentNumberingConfigJson && typeof c.documentNumberingConfigJson === 'object' ? c.documentNumberingConfigJson : {}) as Record<string, any>,
    approvalPoliciesJson: (c.approvalPoliciesJson && typeof c.approvalPoliciesJson === 'object' ? c.approvalPoliciesJson : {}) as Record<string, any>,
    status: c.status,
    isDefault: Boolean(c.isDefault),
    projects: projectsByCompany.get(c.id) || [],
    userAssignments: Array.isArray(c.userAssignments) ? c.userAssignments : [],
    bankAccounts: Array.isArray(c.bankAccounts) ? c.bankAccounts : [],
  }));

  const mappedConfigs: SystemConfigRow[] = (configs as any[]).map((cfg) => ({
    id: cfg.id,
    scopeType: cfg.scopeType === 'COMPANY' ? 'COMPANY' : 'SYSTEM_WIDE',
    companyId: cfg.companyId ?? null,
    sectionKey: cfg.sectionKey,
    configJson: (cfg.configJson && typeof cfg.configJson === 'object' ? cfg.configJson : {}) as Record<string, any>,
  }));

  return (
    <SettingsWorkspaceClient
      initialSection={initialSection}
      initialProjectId={initialProjectId}
      initialOperation={initialOperation}
      companies={mappedCompanies}
      assignableUsers={assignableUsers}
      configs={mappedConfigs}
      isGlobalSuperAdmin={isGlobalSuperAdmin}
      canViewBankAccounts={canViewBankAccounts}
      scopeLabel={`${mappedCompanies.length} Authorized ${mappedCompanies.length === 1 ? 'Company' : 'Companies'}`}
    />
  );
}
