import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import {
  buildCollectionsComputation,
  computeBillingDeductions,
  fromCents,
  isAdvanceBillingType,
  isRetentionReleaseType,
  normalizeBillingType,
  toCents,
  type RawBillingForCollections,
  type RawProjectForCollections,
} from '@/lib/collections/accounting';
import {
  appendProjectCollectionOverlay,
  loadProjectCollectionsOverlay,
} from '@/lib/collections/overlay-store';
import type {
  BillingScheduleMeta,
  Bir2307AmendmentEntry,
  Bir2307CertificateRecord,
  Bir2307Status,
  Bir2307TaxLine,
  CollectionApprovalStatus,
  CollectionBillingType,
  CollectionPaymentMeta,
  CollectionTaxRuleConfig,
  CollectionsWorkspacePayload,
  PaymentClearanceStatus,
  PaymentMethodType,
} from '@/lib/collections/types';

const COLLECTION_POSTING_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'FINANCE_DIRECTOR',
  'COMMERCIAL_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'SITE_ACCOUNTANT',
  'BILLING_ENGINEER',
]);

const COLLECTION_VERIFIER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'FINANCE_DIRECTOR',
  'COMMERCIAL_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'FINANCE_MANAGER',
  'FINANCE_OFFICER',
  'ACCOUNTANT',
]);

// Mirrors live DB function public.uboq_actor_can_verify_client_receipt
const DB_RECEIPT_TRIGGER_ROLES = new Set([
  'SUPER_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'FINANCE_DIRECTOR',
  'COMMERCIAL_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'ACCOUNTANT',
  'BILLING_ENGINEER',
]);

const BILLING_MANAGEMENT_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'FINANCE_DIRECTOR',
  'COMMERCIAL_DIRECTOR',
  'FINANCE',
  'FINANCE_OFFICER',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'BILLING_ENGINEER',
]);

export interface CollectionActorContext {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion?: number;
  readonly activeProjectId?: string | null;
  readonly activeCompanyId?: string | null;
}

export async function assertCollectionPostingAuthority(actor: CollectionActorContext): Promise<void> {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required.');
  }
  const roleUpper = actor.role.toUpperCase();
  if (COLLECTION_POSTING_ROLES.has(roleUpper)) return;
  const grant = await prisma.rolePermission.findFirst({
    where: {
      moduleName: { in: ['FINANCE', 'COLLECTIONS', 'BILLING'] },
      OR: [{ canCreate: true }, { canApprove: true }],
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!grant) {
    throw new Error('FORBIDDEN: Your role does not have collection posting authority.');
  }
}

export async function assertCollectionVerificationAuthority(actor: CollectionActorContext): Promise<void> {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required.');
  }
  const roleUpper = actor.role.toUpperCase();
  if (COLLECTION_VERIFIER_ROLES.has(roleUpper)) return;
  const grant = await prisma.rolePermission.findFirst({
    where: {
      moduleName: { in: ['FINANCE', 'COLLECTIONS', 'BILLING'] },
      canApprove: true,
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!grant) {
    throw new Error('FORBIDDEN: Your role does not have Finance verification/posting approval authority.');
  }
}

export async function assertBillingManagementAuthority(actor: CollectionActorContext): Promise<void> {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required.');
  }
  const roleUpper = actor.role.toUpperCase();
  if (BILLING_MANAGEMENT_ROLES.has(roleUpper)) return;
  const grant = await prisma.rolePermission.findFirst({
    where: {
      moduleName: { in: ['BILLING', 'PROGRESS_BILLING', 'FINANCE', 'PROJECT_MANAGEMENT'] },
      OR: [{ canCreate: true }, { canApprove: true }],
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!grant) {
    throw new Error('FORBIDDEN: Your role does not have billing management authority.');
  }
}

async function resolveAuthorizedProjectIds(
  actor: CollectionActorContext,
  requestedProjectId?: string | null,
  scope?: 'PROJECT' | 'COMPANY'
): Promise<{
  projectIds: string[];
  resolvedScope: 'PROJECT' | 'COMPANY';
  selectedProjectId: string | null;
  discoveryStatus: string;
}> {
  const sessionVersion = actor.sessionVersion ?? 0;
  const isConsolidatedScopeVal = (v?: string | null) =>
    !v || ['ALL', 'ALL_ASSIGNED', 'ALL_COMPANY'].includes(v.trim().toUpperCase());
  const explicit =
    !isConsolidatedScopeVal(requestedProjectId)
      ? requestedProjectId!.trim()
      : scope === 'COMPANY'
        ? null
        : !isConsolidatedScopeVal(actor.activeProjectId)
          ? actor.activeProjectId!.trim()
          : null;

  const discovered = await listAuthorizedProjectsBasic(
    prisma,
    { userId: actor.userId, sessionVersion },
    { previewRecent: true, fallbackActiveProjectId: explicit }
  );
  const rawActiveCompanyId = (actor.activeCompanyId || '').trim();
  const concreteCompanyId =
    rawActiveCompanyId && !['ALL', 'ALL_COMPANIES'].includes(rawActiveCompanyId.toUpperCase())
      ? rawActiveCompanyId
      : null;
  const companyScopedProjects = concreteCompanyId
    ? discovered.projects.filter((p) => p.companyId === concreteCompanyId)
    : discovered.projects;
  const discoveredIds = [...new Set(companyScopedProjects.map((p) => p.id))];

  if (scope !== 'COMPANY' && explicit && (!concreteCompanyId || discoveredIds.includes(explicit))) {
    return {
      projectIds: [explicit],
      resolvedScope: 'PROJECT',
      selectedProjectId: explicit,
      discoveryStatus: discovered.status,
    };
  }

  return {
    projectIds: discoveredIds,
    resolvedScope: scope === 'COMPANY' || discoveredIds.length > 1 ? 'COMPANY' : 'PROJECT',
    selectedProjectId: scope === 'COMPANY' ? null : (discoveredIds[0] ?? null),
    discoveryStatus: discovered.status,
  };
}

const COLLECTION_VIEW_ROLES = new Set([
  ...COLLECTION_POSTING_ROLES,
  ...COLLECTION_VERIFIER_ROLES,
  ...BILLING_MANAGEMENT_ROLES,
  'EXECUTIVE',
  'DIRECTORS',
  'ADMINISTRATOR',
  'ADMIN',
  'QS_ENGINEER',
  'QUANTITY_SURVEYOR',
  'COST_ENGINEER',
  'PROJECT_ENGINEER',
]);

async function assertCollectionViewAuthority(actor: CollectionActorContext): Promise<void> {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required.');
  }
  const roleUpper = actor.role.toUpperCase();
  if (COLLECTION_VIEW_ROLES.has(roleUpper)) return;
  if (typeof prisma.rolePermission?.findFirst === 'function') {
    const grant = await prisma.rolePermission.findFirst({
      where: {
        moduleName: { in: ['FINANCE', 'COLLECTIONS', 'BILLING', 'REPORTS'] },
        canView: true,
        role: { roleCode: actor.role, isActive: true },
      },
      select: { id: true },
    });
    if (grant) return;
  }
  throw new Error('FORBIDDEN: Your role does not have authorization to view or export Project Collections financial records.');
}

function isPostedPaymentStatus(status: string | null | undefined, meta?: CollectionPaymentMeta): boolean {
  // Authoritative DB paymentStatus terminal/reversal states ALWAYS take precedence over overlay metadata
  const u = String(status || '').trim().toUpperCase();
  if (['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED'].includes(u)) return false;
  if (meta) {
    if (meta.approvalStatus === 'REVERSED' || meta.clearanceStatus === 'BOUNCED' || meta.clearanceStatus === 'CANCELLED') {
      return false;
    }
    if (meta.approvalStatus === 'DRAFT' || meta.approvalStatus === 'FOR_VERIFICATION') return false;
    if (meta.approvalStatus === 'POSTED') return true;
  }
  return u === 'PAID' || u === 'POSTED' || u === 'VERIFIED';
}

export async function loadCollectionsWorkspace(
  actor: CollectionActorContext,
  options?: {
    readonly projectId?: string | null;
    readonly scope?: 'PROJECT' | 'COMPANY';
  }
): Promise<CollectionsWorkspacePayload> {
  await assertCollectionViewAuthority(actor);

  const sessionVersion = actor.sessionVersion ?? 0;
  const { projectIds, resolvedScope, selectedProjectId, discoveryStatus } = await resolveAuthorizedProjectIds(
    actor,
    options?.projectId,
    options?.scope
  );

  const rawProjects: RawProjectForCollections[] = [];
  const rawBillings: RawBillingForCollections[] = [];
  const scheduleMetaByBillingId = new Map<string, BillingScheduleMeta>();
  const paymentMetaByPaymentId = new Map<string, CollectionPaymentMeta>();
  const allCertificates: Bir2307CertificateRecord[] = [];
  const allTaxRules: CollectionTaxRuleConfig[] = [];

  for (const pid of projectIds) {
    try {
      await withUboqRlsContext({ projectId: pid, userId: actor.userId, sessionVersion }, async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId: pid,
        });

        const [project, approvedVos, awardedBoqCount, billings, taxProfiles, overlay] = await Promise.all([
          prisma.project.findUnique({
            where: { id: pid },
            select: {
              id: true,
              name: true,
              client: true,
              contractNumber: true,
              status: true,
              contractAmount: true,
              retentionPercentage: true,
              withholdingTaxPercentage: true,
              mobilizationAdvanceAmount: true,
              paymentTerms: true,
            },
          }),
          prisma.variationOrder.findMany({
            where: { projectId: pid, currentStatus: 'APPROVED' },
            select: { netVariationAmount: true },
          }),
          prisma.awardedBOQItem.count({ where: { projectId: pid } }),
          prisma.billing.findMany({
            where: { projectId: pid },
            include: {
              deductions: true,
              payments: {
                include: {
                  uboqReceiptAllocation: {
                    select: {
                      receiptId: true,
                      receipt: {
                        select: {
                          id: true,
                          receiptReference: true,
                          status: true,
                          verifiedById: true,
                          verifiedAt: true,
                        },
                      },
                    },
                  },
                },
                orderBy: { createdAt: 'asc' },
              },
            },
            orderBy: { billingDate: 'desc' },
          }),
          prisma.uboqTaxPricingProfile.findMany({
            where: { projectId: pid },
            orderBy: { effectiveFrom: 'desc' },
            take: 10,
          }),
          loadProjectCollectionsOverlay(prisma, pid),
        ]);

        if (!project) return;

        const voCents = approvedVos.reduce((sum, v) => sum + toCents(v.netVariationAmount), 0);
        rawProjects.push({
          id: project.id,
          name: project.name,
          client: project.client,
          contractNumber: project.contractNumber,
          status: project.status,
          contractAmount: Number(project.contractAmount || 0),
          retentionPercentage: Number(project.retentionPercentage || 0),
          withholdingTaxPercentage: Number(project.withholdingTaxPercentage || 0),
          mobilizationAdvanceAmount: Number(project.mobilizationAdvanceAmount || 0),
          paymentTerms: project.paymentTerms,
          approvedVariationOrderTotal: fromCents(voCents),
          awardedBoqCount,
        });

        const billingNumberById = new Map(billings.map((b) => [b.id, b.billingNumber]));
        for (const b of billings) {
          rawBillings.push({
            id: b.id,
            projectId: b.projectId,
            billingNumber: b.billingNumber,
            billingType: b.billingType,
            billingDate: b.billingDate,
            billingPeriodFrom: b.billingPeriodFrom,
            billingPeriodTo: b.billingPeriodTo,
            currentBillingAmount: Number(b.currentBillingAmount || 0),
            status: b.status,
            approvedById: b.approvedById,
            deductions: b.deductions.map((d) => ({
              grossBilling: Number(d.grossBilling || 0),
              retention: Number(d.retention || 0),
              withholdingTax: Number(d.withholdingTax || 0),
              vat: Number(d.vat || 0),
              mobilizationAdvanceRecoupment: Number(d.mobilizationAdvanceRecoupment || 0),
              previousOverpayment: Number(d.previousOverpayment || 0),
              liquidatedDamages: Number(d.liquidatedDamages || 0),
              backCharges: Number(d.backCharges || 0),
              otherDeductions: Number(d.otherDeductions || 0),
              netAmountDue: Number(d.netAmountDue || 0),
            })),
            payments: b.payments.map((p) => ({
              id: p.id,
              amountPaid: Number(p.amountPaid || 0),
              paymentDate: p.paymentDate,
              paymentReferenceNumber: p.paymentReferenceNumber,
              bankOrCheckNumber: p.bankOrCheckNumber,
              orNumber: p.orNumber,
              ewtCertificateReference: p.ewtCertificateReference,
              paymentStatus: p.paymentStatus,
              remarks: p.remarks,
              createdAt: p.createdAt,
              uboqReceiptAllocation: p.uboqReceiptAllocation,
            })),
          });
        }

        for (const [k, v] of overlay.scheduleMetaByBillingId.entries()) {
          scheduleMetaByBillingId.set(k, v);
        }
        for (const [k, v] of overlay.paymentMetaByPaymentId.entries()) {
          paymentMetaByPaymentId.set(k, v);
        }
        for (const cert of overlay.certificatesById.values()) {
          allCertificates.push({
            ...cert,
            projectName: project.name,
            billingNumbers: cert.billingIds.map((bid) => billingNumberById.get(bid) || bid),
          });
        }

        // Combine Finance-approved UboqTaxPricingProfile records with TAX_RULE_CONFIG overlays
        const seenRuleIds = new Set<string>();
        for (const rule of overlay.taxRulesById.values()) {
          seenRuleIds.add(rule.id);
          allTaxRules.push(rule);
        }
        for (const tp of taxProfiles) {
          if (seenRuleIds.has(tp.id)) continue;
          allTaxRules.push({
            id: tp.id,
            projectId: tp.projectId,
            sectorType: tp.sectorType === 'GOVERNMENT' ? 'GOVERNMENT' : 'PRIVATE',
            ewtRatePct: Number(tp.ewtRate || 0) * 100,
            creditableVatRatePct: Number(tp.govVatWithholdingRate || 0) * 100,
            retentionRatePct: Number(tp.retentionRate || 0) * 100,
            advanceRecoupmentRatePct: Number(tp.advanceRecoupmentRate || 0) * 100,
            effectiveFrom: tp.effectiveFrom.toISOString().slice(0, 10),
            financeApprovedById: tp.approvedById,
            financeApprovedAt: tp.approvedAt ? tp.approvedAt.toISOString().slice(0, 10) : null,
            notes: `Profile ${tp.profileCode} (${tp.versionCode})`,
          });
        }
      });
    } catch {
      // Skip unauthorized project cleanly
    }
  }

  const computed = buildCollectionsComputation({
    projects: rawProjects,
    billings: rawBillings,
    scheduleMetaByBillingId,
    paymentMetaByPaymentId,
    certificates: allCertificates,
    taxRules: allTaxRules,
  });

  const roleUpper = actor.role.toUpperCase();

  const coverageComplete = discoveryStatus === 'OK';
  return {
    scope: resolvedScope,
    selectedProjectId,
    generatedAt: new Date().toISOString(),
    companyCoverage: {
      complete: coverageComplete,
      discoveryStatus,
      discoveredProjectCount: computed.projectOptions.length,
      disclosureMessage: coverageComplete
        ? null
        : `Partial company coverage (${computed.projectOptions.length} active/recent project shown): full multi-project discovery awaits authorized DBA execution of phase9_list_authorized_project_ids.`,
    },
    actor: {
      userId: actor.userId,
      role: actor.role,
      canRecordCollection: COLLECTION_POSTING_ROLES.has(roleUpper),
      canVerifyCollection: COLLECTION_VERIFIER_ROLES.has(roleUpper),
      canManageBillings: BILLING_MANAGEMENT_ROLES.has(roleUpper),
      canManageTaxRules: COLLECTION_VERIFIER_ROLES.has(roleUpper),
    },
    projects: computed.projectOptions,
    overview: computed.overview,
    billings: computed.billings,
    payments: computed.payments,
    certificates: allCertificates.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    missingCertificateBillings: computed.missingCertificateBillings,
    retentionRegister: computed.retentionRegister,
    advanceRegister: computed.advanceRegister,
    taxRules: allTaxRules.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)),
    aging: computed.aging,
    cashFlowForecast: computed.cashFlowForecast,
    prerequisiteNotices: computed.prerequisiteNotices,
  };
}

export async function createSpecialBilling(
  actor: CollectionActorContext,
  input: {
    readonly projectId: string;
    readonly billingType: CollectionBillingType;
    readonly billingNumber?: string | null;
    readonly billingDate?: string | null;
    readonly dueDate?: string | null;
    readonly expectedCollectionDate?: string | null;
    readonly grossAmount: number;
    readonly advanceRecoupment?: number;
    readonly retention?: number;
    readonly creditableIncomeTaxWithheld?: number;
    readonly creditableVatWithheld?: number;
    readonly otherDeductions?: number;
    readonly retentionReleaseCondition?: string | null;
    readonly approveImmediately?: boolean;
  }
) {
  await assertBillingManagementAuthority(actor);
  const projectId = String(input.projectId || '').trim();
  if (!projectId) throw new Error('Project ID is required.');
  const bType = normalizeBillingType(input.billingType);
  const grossCents = toCents(input.grossAmount);
  if (grossCents <= 0) throw new Error('Gross billing amount must be positive.');

  const deds = computeBillingDeductions({
    grossBilling: fromCents(grossCents),
    advanceRecoupment: input.advanceRecoupment ?? 0,
    retention: input.retention ?? 0,
    creditableIncomeTaxWithheld: input.creditableIncomeTaxWithheld ?? 0,
    creditableVatWithheld: input.creditableVatWithheld ?? 0,
    otherDeductions: input.otherDeductions ?? 0,
  });

  if (input.approveImmediately) {
    await assertCollectionVerificationAuthority(actor);
  }

  const billingDate = input.billingDate ? new Date(input.billingDate) : new Date();
  if (Number.isNaN(billingDate.getTime())) throw new Error('Valid billing date is required.');

  const sessionVersion = actor.sessionVersion ?? 0;
  const rlsCtx = { userId: actor.userId, sessionVersion, projectId };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });

    const workspaceBefore = await loadCollectionsWorkspace(actor, { projectId, scope: 'PROJECT' });

    // Guard 1: Advance recoupment cannot exceed remaining unrecouped advance balance
    if (toCents(deds.advanceRecoupment) > toCents(workspaceBefore.advanceRegister.remainingUnrecoupedBalance)) {
      throw new Error(
        `ADVANCE_RECOUPMENT_EXCEEDS_BALANCE: Requested recoupment (${deds.advanceRecoupment.toFixed(2)}) exceeds available unrecouped advance balance (${workspaceBefore.advanceRegister.remainingUnrecoupedBalance.toFixed(2)}).`
      );
    }

    // Guard 2: Retention release cannot exceed outstanding retention balance
    if (isRetentionReleaseType(bType)) {
      const availableRetCents =
        toCents(workspaceBefore.retentionRegister.totalRetentionDeducted) -
        toCents(workspaceBefore.retentionRegister.totalRetentionReleaseApproved);
      if (grossCents > Math.max(0, availableRetCents)) {
        throw new Error(
          `RETENTION_RELEASE_EXCEEDS_BALANCE: Requested retention release (${fromCents(grossCents).toFixed(2)}) exceeds unreleased retention balance (${fromCents(Math.max(0, availableRetCents)).toFixed(2)}).`
        );
      }
    }

    const prefixMap: Record<CollectionBillingType, string> = {
      DOWNPAYMENT: 'DP',
      MOBILIZATION_ADVANCE: 'MOB',
      PROGRESS: 'PB',
      VARIATION_ORDER: 'VO-PB',
      FINAL: 'FB',
      RETENTION_RELEASE: 'RET',
    };
    const billingNumber =
      input.billingNumber?.trim() ||
      `${prefixMap[bType]}-${new Date().getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const proj = workspaceBefore.projects[0];
    const origContract = proj?.originalContractAmount ?? 0;
    const revContract = proj?.revisedContractAmount ?? origContract;
    const prevProgress = workspaceBefore.overview.totalApprovedProgressBillings;
    const addsToProgress = !isAdvanceBillingType(bType) && !isRetentionReleaseType(bType);

    const created = await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);
      const billing = await tx.billing.create({
        data: {
          projectId,
          billingNumber,
          billingType: bType,
          billingPeriodFrom: billingDate,
          billingPeriodTo: billingDate,
          billingDate,
          contractAmount: origContract,
          revisedContractAmount: revContract,
          totalPreviousBilling: prevProgress,
          currentBillingAmount: deds.grossBilling,
          totalBillingToDate: addsToProgress ? fromCents(toCents(prevProgress) + grossCents) : prevProgress,
          balanceContractAmount: Math.max(
            0,
            fromCents(toCents(revContract) - (addsToProgress ? toCents(prevProgress) + grossCents : toCents(prevProgress)))
          ),
          status: input.approveImmediately ? 'APPROVED' : 'DRAFT',
          preparedById: actor.userId,
          approvedById: input.approveImmediately ? actor.userId : null,
          deductions: {
            create: {
              grossBilling: deds.grossBilling,
              mobilizationAdvanceRecoupment: deds.advanceRecoupment,
              retention: deds.retention,
              withholdingTax: deds.creditableIncomeTaxWithheld,
              vat: deds.creditableVatWithheld,
              otherDeductions: deds.otherDeductions,
              netAmountDue: deds.netCollectibleAmount,
            },
          },
        },
        include: { deductions: true },
      });

      if (input.dueDate || input.expectedCollectionDate || input.retentionReleaseCondition) {
        const scheduleMeta: BillingScheduleMeta = {
          billingId: billing.id,
          projectId,
          dueDate: input.dueDate?.trim() || null,
          expectedCollectionDate: input.expectedCollectionDate?.trim() || null,
          retentionReleaseCondition: input.retentionReleaseCondition?.trim() || null,
          expectedRetentionReleaseDate: null,
          updatedById: actor.userId,
          updatedAt: new Date().toISOString(),
        };
        await appendProjectCollectionOverlay(tx, {
          userId: actor.userId,
          projectId,
          action: 'BILLING_SCHEDULE_META',
          recordKey: billing.id,
          payload: scheduleMeta as unknown as Record<string, unknown>,
        });
      }

      return billing;
    });

    return created;
  });
}

export async function approveProjectBilling(
  actor: CollectionActorContext,
  projectId: string,
  billingId: string
) {
  await assertCollectionVerificationAuthority(actor);
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });

    return await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);
      const billing = await tx.billing.findUnique({ where: { id: billingId } });
      if (!billing || billing.projectId !== projectId) {
        throw new Error('Billing not found in authorized project.');
      }
      if (['APPROVED', 'PARTIALLY_PAID', 'PAID'].includes(billing.status)) {
        return billing;
      }
      if (['REJECTED', 'CANCELLED'].includes(billing.status)) {
        throw new Error(`Cannot approve billing with status ${billing.status}.`);
      }
      const roleUpper = actor.role.toUpperCase();
      const canSingleActorOverride = ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_DIRECTOR', 'FINANCE_MANAGER'].includes(roleUpper);
      if (!canSingleActorOverride && billing.preparedById && billing.preparedById === actor.userId) {
        throw new Error('FORBIDDEN_SOD: Maker-checker violation — preparer cannot self-approve their own billing.');
      }
      return await tx.billing.update({
        where: { id: billingId },
        data: { status: 'APPROVED', approvedById: actor.userId },
      });
    });
  });
}

export interface MultiBillingCollectionAllocationInput {
  readonly billingId: string;
  readonly amountPaid: number;
  readonly updateDeductionsOnce?: {
    readonly advanceRecoupment?: number;
    readonly retention?: number;
    readonly creditableIncomeTaxWithheld?: number;
    readonly creditableVatWithheld?: number;
    readonly otherDeductions?: number;
  } | null;
}

export interface RecordMultiBillingCollectionInput {
  readonly projectId: string;
  readonly allocations: ReadonlyArray<MultiBillingCollectionAllocationInput>;
  readonly collectionDate: string | Date;
  readonly paymentMethod?: PaymentMethodType;
  readonly paymentReferenceNumber?: string | null;
  readonly bankOrCheckNumber?: string | null;
  readonly orNumber?: string | null;
  readonly clearanceStatus?: PaymentClearanceStatus;
  readonly approvalMode?: 'DRAFT' | 'FOR_VERIFICATION' | 'POSTED';
  readonly bir2307Status?: Bir2307Status;
  readonly ewtCertificateReference?: string | null;
  readonly supportingDocName?: string | null;
  readonly supportingDocRef?: string | null;
  readonly remarks?: string | null;
  readonly idempotencyKey?: string | null;
}

/**
 * Records a consolidated client collection transaction (single or multi-billing allocation,
 * full or partial settlement, DRAFT -> FOR_VERIFICATION -> POSTED approval workflow,
 * atomic UboqClientReceipt + UboqClientReceiptAllocation sealing, strict duplicate guards).
 */
export async function recordMultiBillingCollection(
  actor: CollectionActorContext,
  input: RecordMultiBillingCollectionInput
) {
  await assertCollectionPostingAuthority(actor);
  const approvalMode: CollectionApprovalStatus = input.approvalMode ?? 'POSTED';
  if (approvalMode === 'POSTED') {
    await assertCollectionVerificationAuthority(actor);
  }

  const projectId = String(input.projectId || '').trim();
  if (!projectId) throw new Error('Project ID is required.');
  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    throw new Error('At least one approved billing allocation is required.');
  }

  // Prevent duplicate billing IDs in a single receipt submission
  const uniqueBillingIds = new Set(input.allocations.map((a) => String(a.billingId || '').trim()).filter(Boolean));
  if (uniqueBillingIds.size !== input.allocations.length) {
    throw new Error('DUPLICATE_ALLOCATION: Each billing can appear only once per collection receipt.');
  }

  const paymentDate =
    input.collectionDate instanceof Date ? input.collectionDate : new Date(String(input.collectionDate || ''));
  if (Number.isNaN(paymentDate.getTime())) {
    throw new Error('Valid collection date is required.');
  }

  let totalReceiptCents = 0;
  for (const alloc of input.allocations) {
    const c = toCents(alloc.amountPaid);
    if (c <= 0) {
      throw new Error('INVALID_AMOUNT: Every allocated collection amount must be greater than zero.');
    }
    totalReceiptCents += c;
  }

  const sessionVersion = actor.sessionVersion ?? 0;
  const rlsCtx = { userId: actor.userId, sessionVersion, projectId };
  const cleanRef = input.paymentReferenceNumber?.trim() || null;
  const cleanOr = input.orNumber?.trim() || null;
  const cleanCheck = input.bankOrCheckNumber?.trim() || null;
  const cleanIdempotency = input.idempotencyKey?.trim() || null;
  const paymentMethod: PaymentMethodType = input.paymentMethod ?? 'BANK_TRANSFER';
  const clearanceStatus: PaymentClearanceStatus =
    input.clearanceStatus ?? (approvalMode === 'POSTED' ? 'CLEARED' : 'PENDING_CLEARANCE');
  const bir2307Status: Bir2307Status =
    input.bir2307Status ?? (input.ewtCertificateReference?.trim() ? 'RECEIVED' : 'PENDING');

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });

    // Compute remaining unrecouped advance BEFORE transaction if any allocation updates deductions
    const needsAdvanceCheck = input.allocations.some((a) => toCents(a.updateDeductionsOnce?.advanceRecoupment) > 0);
    const workspaceBefore = needsAdvanceCheck
      ? await loadCollectionsWorkspace(actor, { projectId, scope: 'PROJECT' })
      : null;
    let remainingAdvanceBudgetCents = workspaceBefore
      ? toCents(workspaceBefore.advanceRegister.remainingUnrecoupedBalance)
      : 0;

    return await prisma.$transaction(
      async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        // Lock all target billings deterministically FIRST, then read authoritative overlay + idempotency inside transaction
        const sortedIds = [...uniqueBillingIds].sort();
        for (const bid of sortedIds) {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT id FROM public."Billing" WHERE id = ${bid} FOR UPDATE`;
          }
        }

        const overlayBefore = await loadProjectCollectionsOverlay(tx, projectId);
        if (cleanIdempotency && overlayBefore.idempotencyKeys.has(cleanIdempotency.toLowerCase())) {
          throw new Error(`DUPLICATE_SUBMISSION: Collection with idempotency key "${cleanIdempotency}" was already recorded.`);
        }

        const loadedBillings = await tx.billing.findMany({
          where: { id: { in: sortedIds }, projectId },
          include: { deductions: true, payments: true },
        });
        if (loadedBillings.length !== sortedIds.length) {
          throw new Error('FORBIDDEN_OR_NOT_FOUND: One or more billings do not belong to the authorized project.');
        }
        const billingMap = new Map(loadedBillings.map((b) => [b.id, b]));

        // Check project-wide duplicate reference/OR against non-reversed payments
        if (cleanRef) {
          const existingRef = await tx.payment.findFirst({
            where: {
              paymentReferenceNumber: { equals: cleanRef, mode: 'insensitive' },
              billing: { projectId },
              paymentStatus: { notIn: ['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED'] },
            },
            select: { id: true, billingId: true },
          });
          if (existingRef) {
            throw new Error(
              `DUPLICATE_COLLECTION_POSTING: Payment reference "${cleanRef}" has already been recorded for this project.`
            );
          }
        }

        const createdPayments: Array<{ paymentId: string; billingId: string; amountPaid: number }> = [];
        let allBillingsHaveApprovedBy = true;

        for (const alloc of input.allocations) {
          const billing = billingMap.get(alloc.billingId)!;
          if (!['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(billing.status)) {
            throw new Error(
              `INVALID_BILLING_STATUS: Billing ${billing.billingNumber} has status ${billing.status}. Only APPROVED or PARTIALLY_PAID billings can receive collections.`
            );
          }
          if (!billing.approvedById) {
            allBillingsHaveApprovedBy = false;
          }

          if (cleanOr) {
            const dupOr = billing.payments.find(
              (p) =>
                p.orNumber &&
                p.orNumber.trim().toLowerCase() === cleanOr.toLowerCase() &&
                !['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED'].includes(String(p.paymentStatus || '').toUpperCase())
            );
            if (dupOr) {
              throw new Error(
                `DUPLICATE_COLLECTION_POSTING: Official Receipt "${cleanOr}" has already been recorded for billing ${billing.billingNumber}.`
              );
            }
          }

          // Active non-reversed payments already posted or pending verification
          const existingPostedCents = billing.payments.reduce((sum, p) => {
            const meta = overlayBefore.paymentMetaByPaymentId.get(p.id);
            return isPostedPaymentStatus(p.paymentStatus, meta) ? sum + toCents(p.amountPaid) : sum;
          }, 0);

          // Optional one-time deduction recording/update ONLY if no posted cash has settled deductions yet
          let netDueCents = toCents(billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount);
          if (alloc.updateDeductionsOnce) {
            if (existingPostedCents > 0) {
              throw new Error(
                `DUPLICATE_DEDUCTION_BLOCKED: Deductions for ${billing.billingNumber} are locked after initial collection posting to prevent duplicate deductions.`
              );
            }
            const existingAdvRecoupCents = toCents(billing.deductions[0]?.mobilizationAdvanceRecoupment ?? 0);
            const newDeds = computeBillingDeductions({
              grossBilling: Number(billing.currentBillingAmount),
              advanceRecoupment: alloc.updateDeductionsOnce.advanceRecoupment ?? 0,
              retention: alloc.updateDeductionsOnce.retention ?? 0,
              creditableIncomeTaxWithheld: alloc.updateDeductionsOnce.creditableIncomeTaxWithheld ?? 0,
              creditableVatWithheld: alloc.updateDeductionsOnce.creditableVatWithheld ?? 0,
              otherDeductions: alloc.updateDeductionsOnce.otherDeductions ?? 0,
            });
            const deltaAdvCents = toCents(newDeds.advanceRecoupment) - existingAdvRecoupCents;
            if (deltaAdvCents > remainingAdvanceBudgetCents) {
              throw new Error(
                `ADVANCE_RECOUPMENT_EXCEEDS_BALANCE: Advance recoupment (${newDeds.advanceRecoupment.toFixed(2)}) exceeds available unrecouped advance (${fromCents(remainingAdvanceBudgetCents + existingAdvRecoupCents).toFixed(2)}).`
              );
            }
            remainingAdvanceBudgetCents -= Math.max(0, deltaAdvCents);

            if (billing.deductions[0]) {
              await tx.billingDeduction.update({
                where: { id: billing.deductions[0].id },
                data: {
                  grossBilling: newDeds.grossBilling,
                  mobilizationAdvanceRecoupment: newDeds.advanceRecoupment,
                  retention: newDeds.retention,
                  withholdingTax: newDeds.creditableIncomeTaxWithheld,
                  vat: newDeds.creditableVatWithheld,
                  otherDeductions: newDeds.otherDeductions,
                  netAmountDue: newDeds.netCollectibleAmount,
                },
              });
            } else {
              await tx.billingDeduction.create({
                data: {
                  billingId: billing.id,
                  grossBilling: newDeds.grossBilling,
                  mobilizationAdvanceRecoupment: newDeds.advanceRecoupment,
                  retention: newDeds.retention,
                  withholdingTax: newDeds.creditableIncomeTaxWithheld,
                  vat: newDeds.creditableVatWithheld,
                  otherDeductions: newDeds.otherDeductions,
                  netAmountDue: newDeds.netCollectibleAmount,
                },
              });
            }
            netDueCents = toCents(newDeds.netCollectibleAmount);
          }

          const allocCents = toCents(alloc.amountPaid);
          if (existingPostedCents + allocCents > netDueCents) {
            const rem = Math.max(0, netDueCents - existingPostedCents);
            throw new Error(
              `EXCESS_COLLECTION_BLOCKED: Collection of ${fromCents(allocCents).toFixed(2)} for ${billing.billingNumber} exceeds remaining regular receivable of ${fromCents(rem).toFixed(2)}.`
            );
          }

          const dbPaymentStatus =
            approvalMode === 'POSTED'
              ? 'PAID'
              : approvalMode === 'FOR_VERIFICATION'
                ? 'FOR_VERIFICATION'
                : 'DRAFT';

          const payment = await tx.payment.create({
            data: {
              billingId: billing.id,
              billingAmount: billing.currentBillingAmount,
              approvedAmount: billing.currentBillingAmount,
              netAmountDue: fromCents(netDueCents),
              amountPaid: fromCents(allocCents),
              paymentDate,
              paymentReferenceNumber: cleanRef,
              bankOrCheckNumber: cleanCheck,
              orNumber: cleanOr,
              ewtCertificateReference: input.ewtCertificateReference?.trim() || null,
              paymentStatus: dbPaymentStatus,
              remarks: input.remarks?.trim() || null,
            },
          });

          createdPayments.push({
            paymentId: payment.id,
            billingId: billing.id,
            amountPaid: fromCents(allocCents),
          });

          if (approvalMode === 'POSTED') {
            const newPostedCents = existingPostedCents + allocCents;
            const newBillingStatus = newPostedCents >= netDueCents ? 'PAID' : 'PARTIALLY_PAID';
            await tx.billing.update({
              where: { id: billing.id },
              data: { status: newBillingStatus },
            });
          }
        }

        // Seal authoritative UboqClientReceipt + UboqClientReceiptAllocation when eligible for DB trigger
        let receiptId: string | null = null;
        let receiptReference: string | null = null;
        const canWriteDbReceipt =
          DB_RECEIPT_TRIGGER_ROLES.has(actor.role.toUpperCase()) && allBillingsHaveApprovedBy;

        if (canWriteDbReceipt) {
          receiptReference =
            cleanRef ||
            cleanOr ||
            `CR-${new Date().getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

          const receipt = await tx.uboqClientReceipt.create({
            data: {
              projectId,
              receiptReference,
              receiptDate: paymentDate,
              totalReceiptAmount: fromCents(totalReceiptCents),
              status: 'DRAFT',
              remarks: input.remarks?.trim() || null,
            },
          });
          receiptId = receipt.id;

          for (const cp of createdPayments) {
            await tx.uboqClientReceiptAllocation.create({
              data: {
                projectId,
                receiptId: receipt.id,
                billingId: cp.billingId,
                paymentId: cp.paymentId,
                allocatedAmount: cp.amountPaid,
              },
            });
          }

          if (approvalMode === 'POSTED') {
            await tx.uboqClientReceipt.update({
              where: { id: receipt.id },
              data: {
                status: 'VERIFIED',
                verifiedById: actor.userId,
                verifiedAt: new Date(),
              },
            });
          }
        }

        const nowIso = new Date().toISOString();
        for (const cp of createdPayments) {
          const meta: CollectionPaymentMeta = {
            paymentId: cp.paymentId,
            receiptId,
            receiptReference,
            projectId,
            billingId: cp.billingId,
            paymentMethod,
            clearanceStatus,
            approvalStatus: approvalMode,
            bir2307Status,
            supportingDocName: input.supportingDocName?.trim() || null,
            supportingDocRef: input.supportingDocRef?.trim() || null,
            idempotencyKey: cleanIdempotency,
            recordedById: actor.userId,
            verifiedById: approvalMode === 'POSTED' ? actor.userId : null,
            verifiedAt: approvalMode === 'POSTED' ? nowIso : null,
            reversedById: null,
            reversedAt: null,
            reversalReason: null,
            updatedAt: nowIso,
          };
          await appendProjectCollectionOverlay(tx, {
            userId: actor.userId,
            projectId,
            action: 'COLLECTION_PAYMENT_META',
            recordKey: cp.paymentId,
            payload: meta as unknown as Record<string, unknown>,
          });
        }

        return {
          receiptId,
          receiptReference,
          approvalStatus: approvalMode,
          totalReceiptAmount: fromCents(totalReceiptCents),
          payments: createdPayments,
        };
      },
      { maxWait: 10000, timeout: 25000 }
    );
  });
}

/**
 * Finance verification & posting of a DRAFT or FOR_VERIFICATION collection.
 */
export async function verifyAndPostCollection(
  actor: CollectionActorContext,
  input: {
    readonly projectId: string;
    readonly paymentId: string;
    readonly clearanceStatus?: PaymentClearanceStatus;
  }
) {
  await assertCollectionVerificationAuthority(actor);
  const projectId = String(input.projectId || '').trim();
  const paymentId = String(input.paymentId || '').trim();
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });
    return await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);
      // Locate billingId first, acquire FOR UPDATE lock BEFORE reading authoritative payment/billing/overlay state (prevents TOCTOU!)
      const paymentHeader = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { id: true, billingId: true, billing: { select: { projectId: true } } },
      });
      if (!paymentHeader || paymentHeader.billing.projectId !== projectId) {
        throw new Error('Payment not found for authorized project.');
      }
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM public."Billing" WHERE id = ${paymentHeader.billingId} FOR UPDATE`;
      }

      const [payment, overlay] = await Promise.all([
        tx.payment.findUnique({
          where: { id: paymentId },
          include: {
            billing: { include: { deductions: true, payments: true } },
            uboqReceiptAllocation: { include: { receipt: true } },
          },
        }),
        loadProjectCollectionsOverlay(tx, projectId),
      ]);
      if (!payment || payment.billing.projectId !== projectId) {
        throw new Error('Payment not found for authorized project.');
      }

      const prevMeta = overlay.paymentMetaByPaymentId.get(paymentId);
      // Maker-checker SoD: ordinary preparers cannot self-verify their own FOR_VERIFICATION entry
      const roleUpper = actor.role.toUpperCase();
      const canSingleActorOverride = ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_DIRECTOR', 'FINANCE_MANAGER'].includes(roleUpper);
      if (!canSingleActorOverride && prevMeta?.recordedById && prevMeta.recordedById === actor.userId) {
        throw new Error('FORBIDDEN_SOD: Maker-checker violation — preparer cannot self-verify their own collection.');
      }
      if (isPostedPaymentStatus(payment.paymentStatus, prevMeta)) {
        throw new Error('ALREADY_POSTED: This collection has already been verified and posted.');
      }
      if (prevMeta?.approvalStatus === 'REVERSED' || ['REVERSED', 'BOUNCED', 'VOID', 'CANCELLED'].includes(payment.paymentStatus.toUpperCase())) {
        throw new Error('CANNOT_POST_REVERSED: Reversed or bounced payments cannot be posted.');
      }

      const billing = payment.billing;
      const netDueCents = toCents(billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount);
      const alreadyPostedCents = billing.payments.reduce((sum, p) => {
        if (p.id === paymentId) return sum;
        const m = overlay.paymentMetaByPaymentId.get(p.id);
        return isPostedPaymentStatus(p.paymentStatus, m) ? sum + toCents(p.amountPaid) : sum;
      }, 0);
      const payCents = toCents(payment.amountPaid);

      if (alreadyPostedCents + payCents > netDueCents) {
        throw new Error(
          `EXCESS_COLLECTION_BLOCKED: Posting ${fromCents(payCents).toFixed(2)} exceeds remaining receivable ${fromCents(Math.max(0, netDueCents - alreadyPostedCents)).toFixed(2)}.`
        );
      }

      await tx.payment.update({
        where: { id: paymentId },
        data: { paymentStatus: 'PAID' },
      });

      const newPostedCents = alreadyPostedCents + payCents;
      await tx.billing.update({
        where: { id: billing.id },
        data: { status: newPostedCents >= netDueCents ? 'PAID' : 'PARTIALLY_PAID' },
      });

      let receiptId = payment.uboqReceiptAllocation?.receiptId ?? prevMeta?.receiptId ?? null;
      let receiptRef = payment.uboqReceiptAllocation?.receipt?.receiptReference ?? prevMeta?.receiptReference ?? null;
      const canSealReceipt = DB_RECEIPT_TRIGGER_ROLES.has(actor.role.toUpperCase()) && Boolean(billing.approvedById);

      if (canSealReceipt) {
        if (receiptId && payment.uboqReceiptAllocation?.receipt?.status === 'DRAFT') {
          await tx.uboqClientReceipt.update({
            where: { id: receiptId },
            data: { status: 'VERIFIED', verifiedById: actor.userId, verifiedAt: new Date() },
          });
        } else if (!receiptId) {
          receiptRef =
            payment.paymentReferenceNumber ||
            payment.orNumber ||
            `CR-${new Date().getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
          const rec = await tx.uboqClientReceipt.create({
            data: {
              projectId,
              receiptReference: receiptRef,
              receiptDate: payment.paymentDate,
              totalReceiptAmount: fromCents(payCents),
              status: 'DRAFT',
              remarks: payment.remarks,
            },
          });
          receiptId = rec.id;
          await tx.uboqClientReceiptAllocation.create({
            data: {
              projectId,
              receiptId: rec.id,
              billingId: billing.id,
              paymentId: payment.id,
              allocatedAmount: fromCents(payCents),
            },
          });
          await tx.uboqClientReceipt.update({
            where: { id: rec.id },
            data: { status: 'VERIFIED', verifiedById: actor.userId, verifiedAt: new Date() },
          });
        }
      }

      const nowIso = new Date().toISOString();
      const updatedMeta: CollectionPaymentMeta = {
        paymentId,
        receiptId,
        receiptReference: receiptRef,
        projectId,
        billingId: billing.id,
        paymentMethod: prevMeta?.paymentMethod ?? 'BANK_TRANSFER',
        clearanceStatus: input.clearanceStatus ?? 'CLEARED',
        approvalStatus: 'POSTED',
        bir2307Status: prevMeta?.bir2307Status ?? 'PENDING',
        supportingDocName: prevMeta?.supportingDocName ?? null,
        supportingDocRef: prevMeta?.supportingDocRef ?? null,
        idempotencyKey: prevMeta?.idempotencyKey ?? null,
        recordedById: prevMeta?.recordedById ?? actor.userId,
        verifiedById: actor.userId,
        verifiedAt: nowIso,
        reversedById: null,
        reversedAt: null,
        reversalReason: null,
        updatedAt: nowIso,
      };
      await appendProjectCollectionOverlay(tx, {
        userId: actor.userId,
        projectId,
        action: 'COLLECTION_PAYMENT_META',
        recordKey: paymentId,
        payload: updatedMeta as unknown as Record<string, unknown>,
        previousPayload: prevMeta as unknown as Record<string, unknown> | undefined,
      });

      return { paymentId, receiptId, status: 'POSTED' };
    });
  });
}

/**
 * Authorized reversal or bounced-payment handling (NEVER deletes posted financial transactions!).
 */
export async function reverseOrBounceCollection(
  actor: CollectionActorContext,
  input: {
    readonly projectId: string;
    readonly paymentId: string;
    readonly mode: 'REVERSED' | 'BOUNCED';
    readonly reason: string;
  }
) {
  await assertCollectionVerificationAuthority(actor);
  const projectId = String(input.projectId || '').trim();
  const paymentId = String(input.paymentId || '').trim();
  const reason = String(input.reason || '').trim();
  if (!reason) throw new Error('Reversal or bounce reason is required for audit trail.');

  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId };
  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });
    return await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);
      const paymentHeader = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { id: true, billingId: true, billing: { select: { projectId: true } } },
      });
      if (!paymentHeader || paymentHeader.billing.projectId !== projectId) {
        throw new Error('Payment not found for authorized project.');
      }
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM public."Billing" WHERE id = ${paymentHeader.billingId} FOR UPDATE`;
      }

      const [payment, overlay] = await Promise.all([
        tx.payment.findUnique({
          where: { id: paymentId },
          include: {
            billing: { include: { deductions: true, payments: true } },
            uboqReceiptAllocation: { include: { receipt: true } },
          },
        }),
        loadProjectCollectionsOverlay(tx, projectId),
      ]);
      if (!payment || payment.billing.projectId !== projectId) {
        throw new Error('Payment not found for authorized project.');
      }

      const prevMeta = overlay.paymentMetaByPaymentId.get(paymentId);
      if (
        prevMeta?.approvalStatus === 'REVERSED' ||
        ['REVERSED', 'BOUNCED', 'VOID', 'CANCELLED'].includes(String(payment.paymentStatus || '').toUpperCase())
      ) {
        throw new Error('ALREADY_REVERSED: This payment has already been reversed or marked bounced.');
      }

      const newDbStatus = input.mode === 'BOUNCED' ? 'BOUNCED' : 'REVERSED';
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          paymentStatus: newDbStatus,
          remarks: `${payment.remarks ? `${payment.remarks} | ` : ''}[${newDbStatus} by ${actor.userId}]: ${reason}`,
        },
      });

      // If linked UboqClientReceipt is still DRAFT, transition it to governed VOID
      if (
        payment.uboqReceiptAllocation?.receiptId &&
        payment.uboqReceiptAllocation.receipt?.status === 'DRAFT' &&
        DB_RECEIPT_TRIGGER_ROLES.has(actor.role.toUpperCase())
      ) {
        await tx.uboqClientReceipt.update({
          where: { id: payment.uboqReceiptAllocation.receiptId },
          data: { status: 'VOID', remarks: `Voided on payment ${newDbStatus}: ${reason}` },
        });
      }

      // Recalculate billing status strictly from remaining posted payments
      const billing = payment.billing;
      const netDueCents = toCents(billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount);
      const remainingPostedCents = billing.payments.reduce((sum, p) => {
        if (p.id === paymentId) return sum;
        const m = overlay.paymentMetaByPaymentId.get(p.id);
        return isPostedPaymentStatus(p.paymentStatus, m) ? sum + toCents(p.amountPaid) : sum;
      }, 0);

      const recalculatedBillingStatus =
        remainingPostedCents <= 0
          ? 'APPROVED'
          : remainingPostedCents >= netDueCents
            ? 'PAID'
            : 'PARTIALLY_PAID';
      await tx.billing.update({
        where: { id: billing.id },
        data: { status: recalculatedBillingStatus },
      });

      const nowIso = new Date().toISOString();
      const updatedMeta: CollectionPaymentMeta = {
        paymentId,
        receiptId: payment.uboqReceiptAllocation?.receiptId ?? prevMeta?.receiptId ?? null,
        receiptReference: payment.uboqReceiptAllocation?.receipt?.receiptReference ?? prevMeta?.receiptReference ?? null,
        projectId,
        billingId: billing.id,
        paymentMethod: prevMeta?.paymentMethod ?? 'BANK_TRANSFER',
        clearanceStatus: input.mode === 'BOUNCED' ? 'BOUNCED' : 'CANCELLED',
        approvalStatus: 'REVERSED',
        bir2307Status: prevMeta?.bir2307Status ?? 'PENDING',
        supportingDocName: prevMeta?.supportingDocName ?? null,
        supportingDocRef: prevMeta?.supportingDocRef ?? null,
        idempotencyKey: prevMeta?.idempotencyKey ?? null,
        recordedById: prevMeta?.recordedById ?? actor.userId,
        verifiedById: prevMeta?.verifiedById ?? null,
        verifiedAt: prevMeta?.verifiedAt ?? null,
        reversedById: actor.userId,
        reversedAt: nowIso,
        reversalReason: reason,
        updatedAt: nowIso,
      };
      await appendProjectCollectionOverlay(tx, {
        userId: actor.userId,
        projectId,
        action: 'COLLECTION_PAYMENT_META',
        recordKey: paymentId,
        payload: updatedMeta as unknown as Record<string, unknown>,
        previousPayload: prevMeta as unknown as Record<string, unknown> | undefined,
      });

      return { paymentId, status: newDbStatus, recalculatedBillingStatus };
    });
  });
}

/**
 * Records, verifies, disputes, corrects/amends, or marks utilized a BIR Form 2307 Certificate.
 * Supports multi-line tax classifications and multi-billing/multi-payment linking.
 * Strictly prevents duplicate certificate recording and duplicate tax-credit recognition.
 */
export async function recordOrUpdateBir2307Certificate(
  actor: CollectionActorContext,
  input: {
    readonly id?: string | null;
    readonly projectId: string;
    readonly certificateRef: string;
    readonly withholdingAgent: string;
    readonly payorTin: string;
    readonly payeeTin: string;
    readonly contractRef?: string | null;
    readonly billingIds: ReadonlyArray<string>;
    readonly paymentIds?: ReadonlyArray<string>;
    readonly receiptIds?: ReadonlyArray<string>;
    readonly taxableMonthOrQuarter: string;
    readonly taxableYear: number;
    readonly lines: ReadonlyArray<Bir2307TaxLine>;
    readonly issueDate?: string | null;
    readonly receiptDate?: string | null;
    readonly uploadedDocumentName?: string | null;
    readonly uploadedDocumentRef?: string | null;
    readonly verificationStatus: Bir2307Status;
    readonly utilizedAmount?: number;
    readonly remarks?: string | null;
    readonly amendmentReason?: string | null;
  }
) {
  await assertCollectionPostingAuthority(actor);
  if (['VERIFIED', 'UTILIZED', 'CORRECTED'].includes(input.verificationStatus)) {
    await assertCollectionVerificationAuthority(actor);
  }

  const projectId = String(input.projectId || '').trim();
  const certRef = String(input.certificateRef || '').trim();
  if (!projectId || !certRef) throw new Error('Project ID and BIR Form 2307 certificate reference are required.');
  if (!input.withholdingAgent?.trim() || !input.payorTin?.trim() || !input.payeeTin?.trim()) {
    throw new Error('Withholding agent, Payor TIN, and Payee TIN are required.');
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error('At least one BIR Form 2307 tax line (ATC, classification, base, rate, withheld amount) is required.');
  }
  const uniqueBillingIds = [...new Set((input.billingIds || []).map((s) => s.trim()).filter(Boolean))];
  if (uniqueBillingIds.length === 0) {
    throw new Error('Link at least one approved billing to this BIR Form 2307 certificate.');
  }

  let ewtCents = 0;
  let vatCents = 0;
  let otherCents = 0;
  const normalizedLines: Bir2307TaxLine[] = input.lines.map((line) => {
    const whCents = toCents(line.taxWithheld);
    if (whCents <= 0) throw new Error('Tax withheld on every BIR 2307 line must be positive.');
    if (line.taxClassification === 'EWT_INCOME_TAX') ewtCents += whCents;
    else if (line.taxClassification === 'CREDITABLE_VAT') vatCents += whCents;
    else otherCents += whCents;
    return {
      atcCode: String(line.atcCode || '').trim().toUpperCase() || 'WC120',
      taxClassification: line.taxClassification,
      taxableBase: fromCents(toCents(line.taxableBase)),
      taxRate: Number(line.taxRate || 0),
      taxWithheld: fromCents(whCents),
    };
  });
  const totalWithheldCents = ewtCents + vatCents + otherCents;
  const utilizedCents = toCents(input.utilizedAmount ?? 0);
  if (utilizedCents < 0 || utilizedCents > totalWithheldCents) {
    throw new Error('Utilized tax credit cannot be negative or exceed total tax withheld on the certificate.');
  }

  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId };
  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });

    // Atomic advisory-locked transaction for BIR Form 2307 uniqueness & credit reconciliation
    return await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, rlsCtx);
      if (typeof tx.$executeRaw === 'function') {
        const lockKey = `bir2307:${projectId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      }

      // Verify every linked billing belongs to this project AND is approved/settled (blocks DRAFT/REJECTED/CANCELLED)
      const validBillings = await tx.billing.findMany({
        where: { id: { in: uniqueBillingIds }, projectId },
        include: { deductions: true },
      });
      if (validBillings.length !== uniqueBillingIds.length) {
        throw new Error('FORBIDDEN_OR_NOT_FOUND: One or more linked billings do not belong to this project.');
      }
      const unapprovedLinked = validBillings.find(
        (b) => !['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(String(b.status || '').toUpperCase())
      );
      if (unapprovedLinked) {
        throw new Error(
          `INVALID_BILLING_STATUS: Cannot link BIR Form 2307 to unapproved/cancelled billing ${unapprovedLinked.billingNumber} (${unapprovedLinked.status}).`
        );
      }

      const overlay = await loadProjectCollectionsOverlay(tx, projectId);
      const existing = input.id ? overlay.certificatesById.get(input.id) : undefined;

      // Duplicate certificate reference check (serialized under advisory lock!)
      for (const c of overlay.certificatesById.values()) {
        if (existing && c.id === existing.id) continue;
        if (c.certificateRef.trim().toLowerCase() === certRef.toLowerCase()) {
          throw new Error(
            `DUPLICATE_BIR_2307_CERTIFICATE: Certificate reference "${certRef}" is already registered for this project.`
          );
        }
      }

      // Duplicate & zero-withholding tax-credit guard across linked billings
      if (['VERIFIED', 'UTILIZED'].includes(input.verificationStatus)) {
        const roleUpper = actor.role.toUpperCase();
        const canSingleActorOverride = ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'FINANCE_DIRECTOR', 'FINANCE_MANAGER'].includes(roleUpper);
        if (!canSingleActorOverride && existing?.createdById && existing.createdById === actor.userId) {
          throw new Error('FORBIDDEN_SOD: Maker-checker violation — preparer cannot self-verify their own BIR Form 2307 certificate.');
        }
        const totalWithheldAcrossLinkedBillingsCents = validBillings.reduce(
          (sum, b) => sum + toCents(b.deductions[0]?.withholdingTax ?? 0) + toCents(b.deductions[0]?.vat ?? 0),
          0
        );
        if (totalWithheldAcrossLinkedBillingsCents <= 0) {
          throw new Error(
            'INVALID_TAX_CREDIT: Cannot verify BIR Form 2307 tax credits against billing(s) with zero recorded withholding taxes.'
          );
        }
        let existingVerifiedCreditOnSameBillingsCents = 0;
        for (const c of overlay.certificatesById.values()) {
          if (existing && c.id === existing.id) continue;
          if (!['VERIFIED', 'UTILIZED'].includes(c.verificationStatus)) continue;
          const overlaps = c.billingIds.some((bid) => uniqueBillingIds.includes(bid));
          if (overlaps) {
            existingVerifiedCreditOnSameBillingsCents += toCents(c.totalTaxWithheld);
          }
        }
        if (existingVerifiedCreditOnSameBillingsCents + totalWithheldCents > totalWithheldAcrossLinkedBillingsCents) {
          throw new Error(
            `DUPLICATE_TAX_CREDIT_BLOCKED: Total verified BIR 2307 credits (${fromCents(existingVerifiedCreditOnSameBillingsCents + totalWithheldCents).toFixed(2)}) would exceed total tax withheld on the linked billing(s) (${fromCents(totalWithheldAcrossLinkedBillingsCents).toFixed(2)}).`
          );
        }
      }

      const nowIso = new Date().toISOString();
      const amendmentHistory: Bir2307AmendmentEntry[] = existing ? [...existing.amendmentHistory] : [];
      if (existing) {
        amendmentHistory.push({
          amendedAt: nowIso,
          amendedById: actor.userId,
          previousStatus: existing.verificationStatus,
          newStatus: input.verificationStatus,
          previousTotalTaxWithheld: existing.totalTaxWithheld,
          newTotalTaxWithheld: fromCents(totalWithheldCents),
          reason: input.amendmentReason?.trim() || `Status updated to ${input.verificationStatus}`,
        });
      }

      const certId = existing?.id || `bir2307-${crypto.randomBytes(6).toString('hex')}`;
      const record: Bir2307CertificateRecord = {
        id: certId,
        projectId,
        contractRef: input.contractRef?.trim() || existing?.contractRef || null,
        withholdingAgent: input.withholdingAgent.trim(),
        payorTin: input.payorTin.trim(),
        payeeTin: input.payeeTin.trim(),
        billingIds: uniqueBillingIds,
        paymentIds: [...new Set((input.paymentIds ?? existing?.paymentIds ?? []).filter(Boolean))],
        receiptIds: [...new Set((input.receiptIds ?? existing?.receiptIds ?? []).filter(Boolean))],
        taxableMonthOrQuarter: String(input.taxableMonthOrQuarter || '').trim() || 'Q4',
        taxableYear: Number(input.taxableYear || new Date().getUTCFullYear()),
        lines: normalizedLines,
        ewtAmount: fromCents(ewtCents),
        vatWithheldAmount: fromCents(vatCents),
        otherWithheldAmount: fromCents(otherCents),
        totalTaxWithheld: fromCents(totalWithheldCents),
        certificateRef: certRef,
        issueDate: input.issueDate?.trim() || existing?.issueDate || null,
        receiptDate: input.receiptDate?.trim() || existing?.receiptDate || nowIso.slice(0, 10),
        uploadedDocumentName: input.uploadedDocumentName?.trim() || existing?.uploadedDocumentName || null,
        uploadedDocumentRef: input.uploadedDocumentRef?.trim() || existing?.uploadedDocumentRef || null,
        verificationStatus: input.verificationStatus,
        utilizedAmount: fromCents(utilizedCents),
        remainingCredit: fromCents(totalWithheldCents - utilizedCents),
        remarks: input.remarks?.trim() || null,
        amendmentHistory,
        createdById: existing?.createdById ?? actor.userId,
        createdAt: existing?.createdAt ?? nowIso,
        verifiedById: ['VERIFIED', 'UTILIZED'].includes(input.verificationStatus)
          ? actor.userId
          : (existing?.verifiedById ?? null),
        verifiedAt: ['VERIFIED', 'UTILIZED'].includes(input.verificationStatus)
          ? nowIso
          : (existing?.verifiedAt ?? null),
      };

      await appendProjectCollectionOverlay(tx, {
        userId: actor.userId,
        projectId,
        action: 'BIR_2307_UPSERT',
        recordKey: certId,
        payload: record as unknown as Record<string, unknown>,
        previousPayload: existing as unknown as Record<string, unknown> | undefined,
      });

      return record;
    });
  });
}

export async function updateBillingExpectedSchedule(
  actor: CollectionActorContext,
  input: {
    readonly projectId: string;
    readonly billingId: string;
    readonly dueDate?: string | null;
    readonly expectedCollectionDate?: string | null;
    readonly retentionReleaseCondition?: string | null;
    readonly expectedRetentionReleaseDate?: string | null;
  }
) {
  await assertBillingManagementAuthority(actor);
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId: input.projectId };
  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId: input.projectId,
    });
    const billing = await prisma.billing.findUnique({ where: { id: input.billingId }, select: { id: true, projectId: true } });
    if (!billing || billing.projectId !== input.projectId) {
      throw new Error('Billing not found in authorized project.');
    }
    const overlay = await loadProjectCollectionsOverlay(prisma, input.projectId);
    const prev = overlay.scheduleMetaByBillingId.get(input.billingId);
    const next: BillingScheduleMeta = {
      billingId: input.billingId,
      projectId: input.projectId,
      dueDate: input.dueDate !== undefined ? (input.dueDate?.trim() || null) : (prev?.dueDate ?? null),
      expectedCollectionDate:
        input.expectedCollectionDate !== undefined
          ? (input.expectedCollectionDate?.trim() || null)
          : (prev?.expectedCollectionDate ?? null),
      retentionReleaseCondition:
        input.retentionReleaseCondition !== undefined
          ? (input.retentionReleaseCondition?.trim() || null)
          : (prev?.retentionReleaseCondition ?? null),
      expectedRetentionReleaseDate:
        input.expectedRetentionReleaseDate !== undefined
          ? (input.expectedRetentionReleaseDate?.trim() || null)
          : (prev?.expectedRetentionReleaseDate ?? null),
      updatedById: actor.userId,
      updatedAt: new Date().toISOString(),
    };
    await appendProjectCollectionOverlay(prisma, {
      userId: actor.userId,
      projectId: input.projectId,
      action: 'BILLING_SCHEDULE_META',
      recordKey: input.billingId,
      payload: next as unknown as Record<string, unknown>,
      previousPayload: prev as unknown as Record<string, unknown> | undefined,
    });
    return next;
  });
}

export async function upsertCollectionTaxRule(
  actor: CollectionActorContext,
  input: {
    readonly projectId: string;
    readonly sectorType: 'GOVERNMENT' | 'PRIVATE' | 'CORPORATE';
    readonly ewtRatePct: number;
    readonly creditableVatRatePct: number;
    readonly retentionRatePct: number;
    readonly advanceRecoupmentRatePct: number;
    readonly effectiveFrom: string;
    readonly notes?: string | null;
  }
) {
  await assertCollectionVerificationAuthority(actor);
  const projectId = String(input.projectId || '').trim();
  const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion ?? 0, projectId };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId,
    });
    const ruleId = `taxrule-${crypto.randomBytes(5).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const rule: CollectionTaxRuleConfig = {
      id: ruleId,
      projectId,
      sectorType: input.sectorType,
      ewtRatePct: Number(input.ewtRatePct || 0),
      creditableVatRatePct: Number(input.creditableVatRatePct || 0),
      retentionRatePct: Number(input.retentionRatePct || 0),
      advanceRecoupmentRatePct: Number(input.advanceRecoupmentRatePct || 0),
      effectiveFrom: input.effectiveFrom || nowIso.slice(0, 10),
      financeApprovedById: actor.userId,
      financeApprovedAt: nowIso.slice(0, 10),
      notes: input.notes?.trim() || null,
    };

    // Persist into authoritative UboqTaxPricingProfile AND append audit overlay
    const versionCode = `V-${nowIso.replace(/[^0-9]/g, '').slice(0, 14)}`;
    await prisma.uboqTaxPricingProfile.create({
      data: {
        id: ruleId,
        projectId,
        profileCode: `COLLECTIONS_${input.sectorType}`,
        versionCode,
        sectorType: input.sectorType === 'GOVERNMENT' ? 'GOVERNMENT' : 'PRIVATE',
        ewtRate: rule.ewtRatePct / 100,
        govVatWithholdingRate: rule.creditableVatRatePct / 100,
        retentionRate: rule.retentionRatePct / 100,
        advanceRecoupmentRate: rule.advanceRecoupmentRatePct / 100,
        effectiveFrom: new Date(rule.effectiveFrom),
        isImmutableApproved: true,
        approvedById: actor.userId,
        approvedAt: new Date(),
      },
    });

    await appendProjectCollectionOverlay(prisma, {
      userId: actor.userId,
      projectId,
      action: 'TAX_RULE_CONFIG',
      recordKey: ruleId,
      payload: rule as unknown as Record<string, unknown>,
    });

    return rule;
  });
}

// ============================================================================
// Backward-compatible exports preserved for existing routes & Phase 9 tests
// ============================================================================

export async function fetchOutstandingReceivables(actor?: CollectionActorContext | null) {
  if (!actor?.userId) return [];

  const isGlobal = isGlobalTenantAdminRole(actor.role);
  const sessionVersion = actor.sessionVersion ?? 0;
  const preferred =
    actor.activeProjectId && !['ALL', 'ALL_ASSIGNED', 'ALL_COMPANY'].includes(actor.activeProjectId.trim().toUpperCase())
      ? actor.activeProjectId.trim()
      : null;

  let projectIds: string[] = [];
  if (preferred) {
    projectIds = [preferred];
  } else {
    const discovered = await listAuthorizedProjectsBasic(
      prisma,
      { userId: actor.userId, sessionVersion },
      { previewRecent: true }
    );
    projectIds = discovered.projects.map((p) => p.id);
  }

  const results: Array<
    Awaited<ReturnType<typeof prisma.billing.findMany>>[number] & {
      project: { id: string; name: string };
      payments: any[];
      deductions: any[];
    }
  > = [];
  for (const pid of projectIds) {
    try {
      const rows = await withUboqRlsContext(
        { projectId: pid, userId: actor.userId, sessionVersion },
        async () => {
          await assertProjectGraphOwnership(prisma, {
            userId: actor.userId,
            userRole: actor.role,
            projectId: pid,
          });
          return prisma.billing.findMany({
            where: {
              projectId: pid,
              status: { in: ['APPROVED', 'PARTIALLY_PAID'] },
              ...(isGlobal
                ? {}
                : {
                    project: {
                      OR: [
                        { managerId: actor.userId },
                        {
                          userAssignments: {
                            some: {
                              userId: actor.userId,
                              assignmentStatus: { in: ['active', 'ACTIVE'] },
                            },
                          },
                        },
                      ],
                    },
                  }),
            },
            include: {
              project: { select: { id: true, name: true } },
              payments: true,
              deductions: true,
            },
            orderBy: { billingDate: 'desc' },
          });
        }
      );
      results.push(...(rows as any));
    } catch {
      // Skip inaccessible project
    }
  }

  return results.sort((a, b) => new Date(b.billingDate).getTime() - new Date(a.billingDate).getTime());
}

export async function recordCollection(
  billingId: string,
  amountPaid: number,
  paymentDate: Date | string,
  paymentReferenceNumber: string | null,
  bankOrCheckNumber: string | null,
  orNumber: string | null,
  ewtCertificateReference: string | null,
  remarks: string | null,
  actor?: CollectionActorContext
) {
  if (!actor?.userId) {
    throw new Error('UNAUTHORIZED: Active user session is required to record collections.');
  }
  if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
    throw new Error('Payment amount must be a positive number.');
  }
  const normalizedPaymentDate =
    paymentDate instanceof Date
      ? paymentDate
      : typeof (paymentDate as unknown as { getTime?: unknown })?.getTime === 'function'
        ? new Date((paymentDate as unknown as { getTime: () => number }).getTime())
        : typeof paymentDate === 'string'
          ? new Date(paymentDate)
          : new Date(NaN);
  if (Number.isNaN(normalizedPaymentDate.getTime())) {
    throw new Error('Valid payment date is required.');
  }

  await assertCollectionPostingAuthority(actor);
  await assertCollectionVerificationAuthority(actor);

  const sessionVersion = actor.sessionVersion ?? 0;
  let billingHeader: { id: string; projectId: string } | null = null;
  const candidateProjects: string[] = [];
  if (
    actor.activeProjectId &&
    !['ALL', 'ALL_ASSIGNED', 'ALL_COMPANY'].includes(actor.activeProjectId.trim().toUpperCase())
  ) {
    candidateProjects.push(actor.activeProjectId.trim());
  } else {
    const discovered = await listAuthorizedProjectsBasic(
      prisma,
      { userId: actor.userId, sessionVersion },
      { previewRecent: true }
    );
    candidateProjects.push(...discovered.projects.map((p) => p.id));
  }
  for (const pid of candidateProjects) {
    try {
      const found = await withUboqRlsContext(
        { userId: actor.userId, sessionVersion, projectId: pid },
        () => prisma.billing.findUnique({ where: { id: billingId }, select: { id: true, projectId: true } })
      );
      if (found) {
        billingHeader = found;
        break;
      }
    } catch {
      /* continue */
    }
  }
  if (!billingHeader) {
    billingHeader = await prisma.billing.findUnique({
      where: { id: billingId },
      select: { id: true, projectId: true },
    });
  }
  if (!billingHeader) throw new Error('Billing not found');

  const rlsCtx = {
    userId: actor.userId,
    sessionVersion: actor.sessionVersion ?? 0,
    projectId: billingHeader.projectId,
  };

  return await withUboqRlsContext(rlsCtx, async () => {
    await assertProjectGraphOwnership(prisma, {
      userId: actor.userId,
      userRole: actor.role,
      projectId: billingHeader.projectId,
    });

    const cleanRef = paymentReferenceNumber?.trim() || null;
    const cleanOr = orNumber?.trim() || null;

    return await prisma.$transaction(
      async (tx) => {
        await applyProjectRlsSessionVars(tx, rlsCtx);

        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM public."Billing" WHERE id = ${billingId} FOR UPDATE`;
        }

        const billing = await tx.billing.findUnique({
          where: { id: billingId },
          include: { payments: true, deductions: true },
        });
        if (!billing || billing.projectId !== billingHeader.projectId) {
          throw new Error('Billing not found for authorized project');
        }

        if (!['APPROVED', 'PARTIALLY_PAID'].includes(billing.status)) {
          throw new Error(
            `INVALID_BILLING_STATUS: Cannot record payment on billing with status ${billing.status}. Billing must be APPROVED or PARTIALLY_PAID.`
          );
        }

        if (cleanRef) {
          const dupRef = billing.payments.find(
            (p) =>
              p.paymentReferenceNumber &&
              p.paymentReferenceNumber.trim().toLowerCase() === cleanRef.toLowerCase() &&
              !['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED'].includes(String(p.paymentStatus || '').toUpperCase())
          );
          if (dupRef) {
            throw new Error(
              `DUPLICATE_COLLECTION_POSTING: Payment reference "${cleanRef}" has already been recorded for this billing.`
            );
          }
        }
        if (cleanOr) {
          const dupOr = billing.payments.find(
            (p) =>
              p.orNumber &&
              p.orNumber.trim().toLowerCase() === cleanOr.toLowerCase() &&
              !['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED'].includes(String(p.paymentStatus || '').toUpperCase())
          );
          if (dupOr) {
            throw new Error(
              `DUPLICATE_COLLECTION_POSTING: Official Receipt "${cleanOr}" has already been recorded for this billing.`
            );
          }
        }

        const netAmountDueCents = toCents(billing.deductions[0]?.netAmountDue ?? billing.currentBillingAmount);
        const currentTotalPaidCents = billing.payments.reduce((sum, p) => {
          const u = String(p.paymentStatus || '').toUpperCase();
          if (['REVERSED', 'VOID', 'CANCELLED', 'BOUNCED', 'DRAFT', 'FOR_VERIFICATION'].includes(u)) return sum;
          return sum + toCents(p.amountPaid);
        }, 0);
        const amountPaidCents = toCents(amountPaid);

        if (currentTotalPaidCents + amountPaidCents > netAmountDueCents) {
          const remaining = Math.max(0, netAmountDueCents - currentTotalPaidCents);
          throw new Error(`Payment exceeds the net amount due. Remaining balance is ${fromCents(remaining).toFixed(2)}`);
        }

        const payment = await tx.payment.create({
          data: {
            billingId,
            billingAmount: billing.currentBillingAmount,
            approvedAmount: billing.currentBillingAmount,
            netAmountDue: fromCents(netAmountDueCents),
            amountPaid: fromCents(amountPaidCents),
            paymentDate: normalizedPaymentDate,
            paymentReferenceNumber: cleanRef,
            bankOrCheckNumber: bankOrCheckNumber?.trim() || null,
            orNumber: cleanOr,
            ewtCertificateReference: ewtCertificateReference?.trim() || null,
            paymentStatus: 'PAID',
            remarks: remarks?.trim() || null,
          },
        });

        const newTotalPaidCents = currentTotalPaidCents + amountPaidCents;
        const newStatus = newTotalPaidCents >= netAmountDueCents ? 'PAID' : 'PARTIALLY_PAID';

        await tx.billing.update({
          where: { id: billingId },
          data: { status: newStatus },
        });

        return payment;
      },
      { maxWait: 10000, timeout: 20000 }
    );
  });
}
