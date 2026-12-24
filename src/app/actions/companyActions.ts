'use server';

import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { resolveEffectiveHeaderAccessContext } from '@/lib/uboq/ux-helpers';
import {
  ALL_COMPANIES_SCOPE,
  assertActorAuthorizedForCompany,
  isAllCompaniesToken,
  listAuthorizedCompanies,
  withCompanyRlsContext,
} from '@/lib/company-scope';
import { isGlobalTenantAdminRole } from '@/lib/uboq/project-ownership';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import {
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  isConsolidatedScopeValue,
} from '@/lib/project-scope-constants';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const GLOBAL_SUPER_ADMINS = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN']);

async function requireRealNonSimulatedActor() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return { ok: false as const, error: 'Active authenticated session is required.' };
  }
  try {
    const rawSim = (await cookies()).get('simulatedRole')?.value || null;
    const access = resolveEffectiveHeaderAccessContext(actor.role, rawSim);
    if (access.isSimulating) {
      return {
        ok: false as const,
        error: 'Configuration and Company Management changes are blocked while Role Preview is active. Exit Role Preview first.',
      };
    }
  } catch {
    // non-request context
  }
  return { ok: true as const, actor };
}

function maskBankAccountNumber(raw: string): { masked: string; hash: string } {
  const digits = raw.replace(/\s+/g, '');
  const last4 = digits.slice(-4) || '0000';
  const masked = `****-****-${last4}`;
  const hash = crypto.createHash('sha256').update(digits, 'utf8').digest('hex');
  return { masked, hash };
}

export async function setActiveCompanyCookie(
  companyIdOrAll: string | null
): Promise<{ ok: boolean; companyScopeValue: string; resetProjectScope?: boolean; error?: string }> {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return { ok: false, companyScopeValue: ALL_COMPANIES_SCOPE, error: 'UNAUTHORIZED' };
  }

  const cookieStore = await cookies();
  const isProd = process.env.NODE_ENV === 'production';
  const cookieOpts = {
    maxAge: COOKIE_MAX_AGE_SECONDS,
    path: '/',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
  };

  const { companies, isGlobalAdmin } = await listAuthorizedCompanies(actor);
  const raw = (companyIdOrAll ?? '').trim();

  if (isAllCompaniesToken(raw)) {
    if (!isGlobalAdmin && companies.length <= 1) {
      // Single-company user stays anchored to their sole authorized company
      const sole = companies[0];
      if (!sole) {
        return { ok: false, companyScopeValue: ALL_COMPANIES_SCOPE, error: 'NO_AUTHORIZED_COMPANY' };
      }
      cookieStore.set('activeCompanyId', sole.id, cookieOpts);
      cookieStore.set('companyScopeMode', 'COMPANY', cookieOpts);
      revalidatePath('/', 'layout');
      return { ok: true, companyScopeValue: sole.id };
    }
    cookieStore.delete('activeCompanyId');
    cookieStore.set('companyScopeMode', ALL_COMPANIES_SCOPE, cookieOpts);
    revalidatePath('/', 'layout');
    revalidatePath('/executive', 'layout');
    return { ok: true, companyScopeValue: ALL_COMPANIES_SCOPE };
  }

  const targetCompany = companies.find((c) => c.id === raw);
  if (!targetCompany) {
    return {
      ok: false,
      companyScopeValue: ALL_COMPANIES_SCOPE,
      error: 'UNAUTHORIZED_COMPANY_SCOPE',
    };
  }

  cookieStore.set('activeCompanyId', targetCompany.id, cookieOpts);
  cookieStore.set('companyScopeMode', 'COMPANY', cookieOpts);

  // If current activeProjectId belongs to a DIFFERENT company, automatically reset project scope
  // to consolidated scope within the newly selected company so no cross-company leak can occur!
  let resetProjectScope = false;
  const currentProjectId = (cookieStore.get('activeProjectId')?.value || '').trim();
  if (currentProjectId && !isConsolidatedScopeValue(currentProjectId)) {
    const projDiscovery = await listAuthorizedProjects(
      prisma,
      { userId: actor.userId, sessionVersion: actor.sessionVersion },
      {
        fallbackActiveProjectId: currentProjectId,
        fetchById: (pid) => prisma.project.findUnique({ where: { id: pid }, select: { id: true, companyId: true } }),
        fetchAllNonRls: () => prisma.project.findMany({ where: { id: currentProjectId }, select: { id: true, companyId: true } }),
      }
    );
    const activeProj = projDiscovery.projects.find((p) => p.id === currentProjectId);
    if (!activeProj || activeProj.companyId !== targetCompany.id) {
      const safeConsolidated = isGlobalAdmin ? CONSOLIDATED_COMPANY_SCOPE : CONSOLIDATED_ASSIGNED_SCOPE;
      cookieStore.delete('activeProjectId');
      cookieStore.set('projectScopeMode', safeConsolidated, cookieOpts);
      cookieStore.set('executive_projectId', 'ALL', cookieOpts);
      resetProjectScope = true;
    }
  }

  revalidatePath('/', 'layout');
  revalidatePath('/executive', 'layout');
  return { ok: true, companyScopeValue: targetCompany.id, resetProjectScope };
}

export async function createCompanyAction(input: {
  code: string;
  legalName: string;
  tradeName?: string | null;
  logoUrl?: string | null;
  secRegistrationNumber?: string | null;
  tin?: string | null;
  taxRegistrationType?: string | null;
  registeredAddress?: string | null;
  businessAddress?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  authorizedRepresentatives?: Array<{ name: string; title: string; email?: string }>;
  fiscalYearStartMonth?: number;
  defaultCurrency?: string;
  taxConfig?: Record<string, unknown>;
  documentNumberingConfig?: Record<string, unknown>;
  approvalPolicies?: Record<string, unknown>;
}) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  if (!GLOBAL_SUPER_ADMINS.has(actor.role.toUpperCase())) {
    return { success: false, error: 'Only a System/Super Administrator can register a new contractor company.' };
  }

  const code = String(input.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const legalName = String(input.legalName || '').trim();
  if (code.length < 2 || code.length > 24) {
    return { success: false, error: 'Company code must be 2–24 alphanumeric characters (e.g., JEJORS, STA4D).' };
  }
  if (legalName.length < 3 || legalName.length > 180) {
    return { success: false, error: 'Registered legal company name must be 3–180 characters.' };
  }
  const fyMonth = Number(input.fiscalYearStartMonth ?? 1);
  if (!Number.isInteger(fyMonth) || fyMonth < 1 || fyMonth > 12) {
    return { success: false, error: 'Fiscal year start month must be between 1 and 12.' };
  }

  try {
    const created = await withCompanyRlsContext(actor, async () => {
      const existing = await prisma.company.findUnique({ where: { code }, select: { id: true } });
      if (existing) {
        throw new Error(`DUPLICATE_COMPANY_CODE: Company code "${code}" is already registered.`);
      }
      const id = `cmp_${code.toLowerCase()}_${crypto.randomBytes(4).toString('hex')}`;
      const company = await prisma.company.create({
        data: {
          id,
          code,
          legalName,
          tradeName: input.tradeName?.trim() || null,
          logoUrl: input.logoUrl?.trim() || null,
          secRegistrationNumber: input.secRegistrationNumber?.trim() || null,
          tin: input.tin?.trim() || null,
          taxRegistrationType: (input.taxRegistrationType || 'VAT').trim().toUpperCase(),
          registeredAddress: input.registeredAddress?.trim() || null,
          businessAddress: input.businessAddress?.trim() || null,
          contactEmail: input.contactEmail?.trim() || null,
          contactPhone: input.contactPhone?.trim() || null,
          authorizedRepresentativesJson: (input.authorizedRepresentatives || []) as any,
          fiscalYearStartMonth: fyMonth,
          defaultCurrency: (input.defaultCurrency || 'PHP').trim().toUpperCase(),
          taxConfigJson: (input.taxConfig || {
            vatRatePct: 12,
            ewtRatePct: 2,
            retentionRatePct: 10,
            taxMode: 'VAT_INCLUSIVE',
          }) as any,
          documentNumberingConfigJson: (input.documentNumberingConfig || {
            mrPrefix: `${code}-MR`,
            poPrefix: `${code}-PO`,
            billingPrefix: `${code}-PB`,
            voPrefix: `${code}-VO`,
            payrollPrefix: `${code}-PR`,
          }) as any,
          approvalPoliciesJson: (input.approvalPolicies || {
            requireDualControl: true,
            poDirectorApprovalThreshold: 100000,
            requireCanvassAttachment: true,
          }) as any,
          status: 'ACTIVE',
          isDefault: false,
          createdById: actor.userId,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: 'COMPANY_CREATE',
          transactionId: company.id,
          newValue: JSON.stringify({ code: company.code, legalName: company.legalName, status: company.status }),
        },
      });

      return company;
    });

    revalidatePath('/settings');
    revalidatePath('/projects');
    revalidatePath('/users');
    revalidatePath('/', 'layout');
    return { success: true, company: created };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to register company.' };
  }
}

export async function updateCompanyAction(
  companyId: string,
  input: {
    legalName?: string;
    tradeName?: string | null;
    logoUrl?: string | null;
    secRegistrationNumber?: string | null;
    tin?: string | null;
    taxRegistrationType?: string;
    registeredAddress?: string | null;
    businessAddress?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    authorizedRepresentatives?: Array<{ name: string; title: string; email?: string }>;
    fiscalYearStartMonth?: number;
    defaultCurrency?: string;
    taxConfig?: Record<string, unknown>;
    documentNumberingConfig?: Record<string, unknown>;
    approvalPolicies?: Record<string, unknown>;
  }
) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  const perm = await assertActorAuthorizedForCompany(actor, companyId, { requireAdmin: true });
  if (!perm.ok) return { success: false, error: perm.error };

  if (input.legalName !== undefined && (input.legalName.trim().length < 3 || input.legalName.trim().length > 180)) {
    return { success: false, error: 'Legal name must be 3–180 characters.' };
  }
  if (input.fiscalYearStartMonth !== undefined) {
    const m = Number(input.fiscalYearStartMonth);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      return { success: false, error: 'Fiscal year start month must be between 1 and 12.' };
    }
  }

  try {
    const updated = await withCompanyRlsContext(actor, async () => {
      const before = await prisma.company.findUnique({ where: { id: companyId } });
      if (!before) throw new Error('Company not found.');

      const data: Record<string, any> = {};
      if (input.legalName !== undefined) data.legalName = input.legalName.trim();
      if (input.tradeName !== undefined) data.tradeName = input.tradeName?.trim() || null;
      if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl?.trim() || null;
      if (input.secRegistrationNumber !== undefined) data.secRegistrationNumber = input.secRegistrationNumber?.trim() || null;
      if (input.tin !== undefined) data.tin = input.tin?.trim() || null;
      if (input.taxRegistrationType !== undefined) data.taxRegistrationType = input.taxRegistrationType.trim().toUpperCase();
      if (input.registeredAddress !== undefined) data.registeredAddress = input.registeredAddress?.trim() || null;
      if (input.businessAddress !== undefined) data.businessAddress = input.businessAddress?.trim() || null;
      if (input.contactEmail !== undefined) data.contactEmail = input.contactEmail?.trim() || null;
      if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone?.trim() || null;
      if (input.authorizedRepresentatives !== undefined) data.authorizedRepresentativesJson = input.authorizedRepresentatives;
      if (input.fiscalYearStartMonth !== undefined) data.fiscalYearStartMonth = Number(input.fiscalYearStartMonth);
      if (input.defaultCurrency !== undefined) data.defaultCurrency = input.defaultCurrency.trim().toUpperCase();
      if (input.taxConfig !== undefined) data.taxConfigJson = input.taxConfig;
      if (input.documentNumberingConfig !== undefined) data.documentNumberingConfigJson = input.documentNumberingConfig;
      if (input.approvalPolicies !== undefined) data.approvalPoliciesJson = input.approvalPolicies;

      const comp = await prisma.company.update({ where: { id: companyId }, data });
      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: 'COMPANY_UPDATE',
          transactionId: companyId,
          oldValue: JSON.stringify({ legalName: before.legalName, tin: before.tin, status: before.status }),
          newValue: JSON.stringify({ legalName: comp.legalName, tin: comp.tin, status: comp.status }),
        },
      });
      return comp;
    });

    revalidatePath('/settings');
    revalidatePath('/projects');
    revalidatePath('/', 'layout');
    return { success: true, company: updated };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update company.' };
  }
}

export async function setCompanyStatusAction(
  companyId: string,
  nextStatus: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED',
  reason?: string
) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  if (!GLOBAL_SUPER_ADMINS.has(actor.role.toUpperCase())) {
    return { success: false, error: 'Only a System/Super Administrator can activate, deactivate, or archive a contractor company.' };
  }
  if (!['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(nextStatus)) {
    return { success: false, error: 'Invalid company status.' };
  }

  try {
    const updated = await withCompanyRlsContext(actor, async () => {
      const target = await prisma.company.findUnique({ where: { id: companyId } });
      if (!target) throw new Error('Company not found.');

      if (nextStatus !== 'ACTIVE') {
        const activeOtherCount = await prisma.company.count({
          where: { status: 'ACTIVE', id: { not: companyId } },
        });
        if (activeOtherCount === 0) {
          throw new Error('At least one ACTIVE contractor company must remain available in OneSystemsERP.');
        }
      }

      if (nextStatus === 'ARCHIVED') {
        // Check active non-archived projects via authorized project discovery
        const projDisc = await listAuthorizedProjects(
          prisma,
          { userId: actor.userId, sessionVersion: actor.sessionVersion },
          {
            fetchById: (pid) =>
              prisma.project.findUnique({ where: { id: pid }, select: { id: true, companyId: true, status: true } }),
            fetchAllNonRls: () =>
              prisma.project.findMany({ where: { companyId }, select: { id: true, companyId: true, status: true } }),
          }
        );
        const activeOwnedProjects = projDisc.projects.filter(
          (p) => p.companyId === companyId && !['ARCHIVED', 'COMPLETED', 'CLOSED'].includes(String(p.status || '').toUpperCase())
        );
        if (activeOwnedProjects.length > 0) {
          throw new Error(
            `Cannot archive "${target.legalName}" while ${activeOwnedProjects.length} active project(s) remain under it. Archive or complete those projects first, or deactivate the company without deleting history.`
          );
        }
      }

      // Deactivating/archiving NEVER deletes historical records!
      const comp = await prisma.company.update({
        where: { id: companyId },
        data: {
          status: nextStatus,
          archivedAt: nextStatus === 'ARCHIVED' ? new Date() : nextStatus === 'ACTIVE' ? null : target.archivedAt,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: `COMPANY_STATUS_${nextStatus}`,
          transactionId: companyId,
          oldValue: JSON.stringify({ status: target.status }),
          newValue: JSON.stringify({ status: nextStatus, reason: reason?.trim() || null, historicalRecordsPreserved: true }),
        },
      });
      return comp;
    });

    revalidatePath('/settings');
    revalidatePath('/projects');
    revalidatePath('/', 'layout');
    return { success: true, company: updated };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update company status.' };
  }
}

export async function upsertCompanyUserAssignmentAction(input: {
  companyId: string;
  userId: string;
  companyRole: 'COMPANY_ADMIN' | 'COMPANY_DIRECTOR' | 'COMPANY_MANAGER' | 'COMPANY_STAFF' | 'COMPANY_VIEWER';
  accessLevel?: 'FULL' | 'STANDARD' | 'LIMITED' | 'VIEW_ONLY';
  status?: 'ACTIVE' | 'INACTIVE' | 'REVOKED';
  remarks?: string | null;
}) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  const perm = await assertActorAuthorizedForCompany(actor, input.companyId, { requireAdmin: true });
  if (!perm.ok) return { success: false, error: perm.error };

  const targetUser = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, role: true, status: true },
  });
  if (!targetUser) {
    return { success: false, error: 'Target user not found.' };
  }

  // Only a global Super Admin can modify another Super Admin's company assignments
  if (
    GLOBAL_SUPER_ADMINS.has(targetUser.role.toUpperCase()) &&
    !GLOBAL_SUPER_ADMINS.has(actor.role.toUpperCase())
  ) {
    return { success: false, error: 'Company Administrators cannot modify System/Super Administrator memberships.' };
  }

  const validRoles = ['COMPANY_ADMIN', 'COMPANY_DIRECTOR', 'COMPANY_MANAGER', 'COMPANY_STAFF', 'COMPANY_VIEWER'];
  if (!validRoles.includes(input.companyRole)) {
    return { success: false, error: 'Invalid company role.' };
  }
  const accessLevel = input.accessLevel || (input.companyRole === 'COMPANY_ADMIN' || input.companyRole === 'COMPANY_DIRECTOR' ? 'FULL' : input.companyRole === 'COMPANY_VIEWER' ? 'VIEW_ONLY' : 'STANDARD');
  const status = input.status || 'ACTIVE';

  try {
    const saved = await withCompanyRlsContext(actor, async () => {
      const rec = await prisma.companyUserAssignment.upsert({
        where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
        create: {
          companyId: input.companyId,
          userId: input.userId,
          companyRole: input.companyRole,
          accessLevel,
          status,
          assignedById: actor.userId,
          remarks: input.remarks?.trim() || null,
        },
        update: {
          companyRole: input.companyRole,
          accessLevel,
          status,
          assignedById: actor.userId,
          remarks: input.remarks?.trim() || null,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: 'COMPANY_USER_ASSIGNMENT_UPSERT',
          transactionId: rec.id,
          newValue: JSON.stringify({
            companyId: input.companyId,
            userId: input.userId,
            userEmail: targetUser.email,
            companyRole: input.companyRole,
            accessLevel,
            status,
          }),
        },
      });
      return rec;
    });

    revalidatePath('/settings');
    revalidatePath('/users');
    revalidatePath(`/users/${input.userId}`);
    revalidatePath('/', 'layout');
    return { success: true, assignment: saved };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update company user assignment.' };
  }
}

export async function createCompanyBankAccountAction(input: {
  companyId: string;
  bankName: string;
  branchName?: string | null;
  accountName: string;
  accountNumber: string;
  accountType?: 'CHECKING' | 'SAVINGS' | 'PAYROLL' | 'ESCROW';
  currency?: string;
  isPrimary?: boolean;
}) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  const perm = await assertActorAuthorizedForCompany(actor, input.companyId, { requireAdmin: true });
  if (!perm.ok) return { success: false, error: perm.error };

  const bankName = String(input.bankName || '').trim();
  const accountName = String(input.accountName || '').trim();
  const accountNumber = String(input.accountNumber || '').trim();
  if (bankName.length < 2 || accountName.length < 2 || accountNumber.length < 4) {
    return { success: false, error: 'Bank name, account name, and valid account number are required.' };
  }
  const { masked, hash } = maskBankAccountNumber(accountNumber);

  try {
    const account = await withCompanyRlsContext(actor, async () => {
      if (input.isPrimary) {
        await prisma.companyBankAccount.updateMany({
          where: { companyId: input.companyId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      const created = await prisma.companyBankAccount.create({
        data: {
          companyId: input.companyId,
          bankName,
          branchName: input.branchName?.trim() || null,
          accountName,
          accountNumberMasked: masked,
          accountNumberHash: hash,
          accountType: input.accountType || 'CHECKING',
          currency: (input.currency || 'PHP').trim().toUpperCase(),
          isPrimary: Boolean(input.isPrimary),
          isActive: true,
          restrictedToFinanceAdmin: true,
          createdById: actor.userId,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: 'COMPANY_BANK_ACCOUNT_CREATE',
          transactionId: created.id,
          newValue: JSON.stringify({
            companyId: input.companyId,
            bankName,
            accountNumberMasked: masked,
            accountType: created.accountType,
          }),
        },
      });
      return created;
    });

    revalidatePath('/settings');
    return { success: true, bankAccount: account };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to add company bank account.' };
  }
}

export async function toggleCompanyBankAccountAction(bankAccountId: string, companyId: string, isActive: boolean) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  const perm = await assertActorAuthorizedForCompany(actor, companyId, { requireAdmin: true });
  if (!perm.ok) return { success: false, error: perm.error };

  try {
    const updated = await withCompanyRlsContext(actor, async () => {
      const rec = await prisma.companyBankAccount.update({
        where: { id: bankAccountId },
        data: { isActive },
      });
      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'COMPANY_MANAGEMENT',
          actionType: isActive ? 'COMPANY_BANK_ACCOUNT_ACTIVATE' : 'COMPANY_BANK_ACCOUNT_DEACTIVATE',
          transactionId: bankAccountId,
          newValue: JSON.stringify({ companyId, isActive }),
        },
      });
      return rec;
    });
    revalidatePath('/settings');
    return { success: true, bankAccount: updated };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update bank account.' };
  }
}

export async function saveSystemConfigurationAction(input: {
  scopeType: 'SYSTEM_WIDE' | 'COMPANY';
  companyId?: string | null;
  sectionKey: 'GENERAL' | 'BUSINESS' | 'BACKUP_RECOVERY' | 'NOTIFICATIONS';
  configJson: Record<string, unknown>;
}) {
  const auth = await requireRealNonSimulatedActor();
  if (!auth.ok) return { success: false, error: auth.error };
  const { actor } = auth;

  const validSections = ['GENERAL', 'BUSINESS', 'BACKUP_RECOVERY', 'NOTIFICATIONS'];
  if (!validSections.includes(input.sectionKey)) {
    return { success: false, error: 'Invalid configuration section.' };
  }

  if (input.scopeType === 'SYSTEM_WIDE') {
    if (!GLOBAL_SUPER_ADMINS.has(actor.role.toUpperCase())) {
      return { success: false, error: 'Only a System/Super Administrator can modify system-wide configuration.' };
    }
  } else {
    if (!input.companyId) {
      return { success: false, error: 'Company selection is required for company-specific configuration.' };
    }
    const perm = await assertActorAuthorizedForCompany(actor, input.companyId, { requireAdmin: true });
    if (!perm.ok) return { success: false, error: perm.error };
  }

  try {
    const saved = await withCompanyRlsContext(actor, async () => {
      const existing = await prisma.systemConfiguration.findFirst({
        where: {
          scopeType: input.scopeType,
          companyId: input.scopeType === 'COMPANY' ? input.companyId! : null,
          sectionKey: input.sectionKey,
        },
      });

      const rec = existing
        ? await prisma.systemConfiguration.update({
            where: { id: existing.id },
            data: {
              configJson: input.configJson as any,
              updatedById: actor.userId,
            },
          })
        : await prisma.systemConfiguration.create({
            data: {
              id:
                input.scopeType === 'SYSTEM_WIDE'
                  ? `syscfg_${input.sectionKey.toLowerCase()}`
                  : `cmpcfg_${input.companyId}_${input.sectionKey.toLowerCase()}`,
              scopeType: input.scopeType,
              companyId: input.scopeType === 'COMPANY' ? input.companyId! : null,
              sectionKey: input.sectionKey,
              configJson: input.configJson as any,
              updatedById: actor.userId,
            },
          });

      await prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'SYSTEM_SETTINGS',
          actionType: 'CONFIGURATION_SAVE',
          transactionId: rec.id,
          newValue: JSON.stringify({
            scopeType: input.scopeType,
            companyId: input.companyId || null,
            sectionKey: input.sectionKey,
          }),
        },
      });
      return rec;
    });

    revalidatePath('/settings');
    return { success: true, config: saved };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save configuration.' };
  }
}

export async function isActorSystemAdmin(): Promise<boolean> {
  const actor = await verifyOperationalSession();
  return Boolean(actor && isGlobalTenantAdminRole(actor.role) && GLOBAL_SUPER_ADMINS.has(actor.role.toUpperCase()));
}
