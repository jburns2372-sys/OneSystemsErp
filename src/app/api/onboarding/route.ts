import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeTenantScope, withTenantRlsContext } from '@/lib/tenant-scope';
import { resolveAuthoritativeCompanyScope } from '@/lib/company-scope';
import { prisma } from '@/lib/prisma';
import {
  computeOnboardingReadinessScore,
  evaluatePcabComplianceAdvisory,
  STARTER_BOQ_COST_CODE_LIBRARY,
} from '@/lib/sec63/onboarding';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const [tenantScope, companyScope] = await Promise.all([
    resolveAuthoritativeTenantScope(),
    resolveAuthoritativeCompanyScope(),
  ]);
  const tenantId = tenantScope.activeTenantId;
  const companyId = companyScope.activeCompanyId || companyScope.authorizedCompanies[0]?.id;

  if (!tenantId || !companyId) {
    return NextResponse.json({
      success: true,
      wizardState: null,
      starterBoqLibrary: STARTER_BOQ_COST_CODE_LIBRARY,
    });
  }

  const [state, company] = await withTenantRlsContext(actor, tenantId, () =>
    Promise.all([
      prisma.onboardingWizardState.findUnique({
        where: { tenantId_companyId: { tenantId, companyId } },
      }),
      prisma.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          code: true,
          legalName: true,
          tradeName: true,
          logoUrl: true,
          tin: true,
          taxRegistrationType: true,
          pcabLicenseNumber: true,
          pcabCategory: true,
          pcabSizeRangeCap: true,
          pcabExpiryDate: true,
          dpoName: true,
          dpoEmail: true,
        },
      }),
    ])
  );

  const pcabAdvisory = evaluatePcabComplianceAdvisory({
    pcabExpiryDate: company?.pcabExpiryDate,
    pcabSizeRangeCap: company?.pcabSizeRangeCap,
  });

  return NextResponse.json(
    {
      success: true,
      tenantId,
      company,
      wizardState: state,
      pcabAdvisory,
      starterBoqLibrary: STARTER_BOQ_COST_CODE_LIBRARY,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  const [tenantScope, companyScope] = await Promise.all([
    resolveAuthoritativeTenantScope(),
    resolveAuthoritativeCompanyScope(),
  ]);
  const tenantId = tenantScope.activeTenantId;
  const companyId = companyScope.activeCompanyId || companyScope.authorizedCompanies[0]?.id;
  if (!tenantId || !companyId) {
    return NextResponse.json({ success: false, error: 'Active tenant and company required.' }, { status: 400 });
  }

  const currentStage = Math.max(1, Math.min(6, Number(body?.currentStage ?? 1)));
  const completedStages: number[] = Array.isArray(body?.completedStages)
    ? body.completedStages.map(Number)
    : [];
  const deferredStages: number[] = Array.isArray(body?.deferredStages)
    ? body.deferredStages.map(Number)
    : [];
  const readinessScore = computeOnboardingReadinessScore(completedStages);
  const orgTemplate = ['SIMPLIFIED', 'STANDARD', 'COMPREHENSIVE'].includes(String(body?.orgTemplate || '').toUpperCase())
    ? String(body?.orgTemplate).toUpperCase()
    : 'STANDARD';

  const saved = await withTenantRlsContext(actor, tenantId, async () => {
    const state = await prisma.onboardingWizardState.upsert({
      where: { tenantId_companyId: { tenantId, companyId } },
      create: {
        tenantId,
        companyId,
        currentStage,
        completedStagesJson: completedStages,
        deferredStagesJson: deferredStages,
        draftPayloadJson: body?.draftPayload ?? {},
        orgTemplate,
        readinessScore,
        completedAt: body?.markComplete ? new Date() : null,
        updatedById: actor.userId,
      },
      update: {
        currentStage,
        completedStagesJson: completedStages,
        deferredStagesJson: deferredStages,
        draftPayloadJson: body?.draftPayload ?? {},
        orgTemplate,
        readinessScore,
        completedAt: body?.markComplete ? new Date() : undefined,
        updatedById: actor.userId,
      },
    });

    if (body?.markComplete) {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { setupStatus: 'COMPLETED' },
      });
    }
    return state;
  });

  return NextResponse.json({ success: true, wizardState: saved }, { status: 200 });
}
