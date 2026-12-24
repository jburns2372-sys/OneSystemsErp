import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  assertActorAuthorizedForCompany,
  listAuthorizedCompanies,
  resolveAuthoritativeCompanyScope,
  withCompanyRlsContext,
} from '@/lib/company-scope';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * GET /api/companies
 * Returns only contractor companies the authenticated operational actor is authorized to access.
 * Supports optional ?companyId=<id> strict isolation check (returns HTTP 403 on unauthorized company).
 */
export async function GET(request: Request) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json(
        { success: false, error: 'UNAUTHORIZED' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const url = new URL(request.url);
    const requestedCompanyId = (url.searchParams.get('companyId') || '').trim();
    const includeArchived = url.searchParams.get('includeArchived') === '1';

    if (requestedCompanyId) {
      const check = await assertActorAuthorizedForCompany(actor, requestedCompanyId);
      if (!check.ok) {
        return NextResponse.json(
          { success: false, code: check.code, error: check.error },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const detail = await withCompanyRlsContext(actor, () =>
        prisma.company.findUnique({
          where: { id: requestedCompanyId },
          include: {
            bankAccounts: {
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
            },
          },
        })
      );

      return NextResponse.json(
        { success: true, company: detail },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const [scope, discovered] = await Promise.all([
      resolveAuthoritativeCompanyScope({ includeArchived }),
      listAuthorizedCompanies(actor),
    ]);

    return NextResponse.json(
      {
        success: true,
        scope: {
          mode: scope.mode,
          scopeValue: scope.scopeValue,
          scopeLabel: scope.scopeLabel,
          isAllCompanies: scope.isAllCompanies,
          activeCompanyId: scope.activeCompanyId,
          canViewAllCompaniesOption: scope.canViewAllCompaniesOption,
        },
        companies: includeArchived
          ? discovered.companies
          : discovered.companies.filter((c) => String(c.status || '').toUpperCase() !== 'ARCHIVED'),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to list authorized companies' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
