import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeTenantScope, withTenantRlsContext } from '@/lib/tenant-scope';
import { resolveAuthoritativeCompanyScope } from '@/lib/company-scope';
import { prisma } from '@/lib/prisma';
import { canRollbackImportBatch } from '@/lib/sec63/import-center';

export const dynamic = 'force-dynamic';

/**
 * POST /api/imports/rollback
 * Atomic pre-posting `Undo Import` rollback for eligible ImportBatch records (Section 16.2).
 */
export async function POST(request: Request) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { batchId?: string } | null;
  const batchId = String(body?.batchId || '').trim();
  if (!batchId) return NextResponse.json({ success: false, error: 'batchId required' }, { status: 400 });

  const [tenantScope, companyScope] = await Promise.all([
    resolveAuthoritativeTenantScope(),
    resolveAuthoritativeCompanyScope(),
  ]);
  const tenantId = tenantScope.activeTenantId;
  const companyId = companyScope.activeCompanyId || companyScope.authorizedCompanies[0]?.id;
  if (!tenantId || !companyId) {
    return NextResponse.json({ success: false, error: 'Active tenant and company required.' }, { status: 400 });
  }

  return withTenantRlsContext(actor, tenantId, async () => {
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      return NextResponse.json({ success: false, error: 'Import batch not found.' }, { status: 404 });
    }

    const check = canRollbackImportBatch({
      status: batch.status,
      downstreamPosted: batch.downstreamPosted,
      tenantId: batch.tenantId,
      companyId: batch.companyId,
      actorTenantId: tenantId,
      actorCompanyId: companyId,
    });
    if (!check.eligible) {
      return NextResponse.json(
        { success: false, code: check.code, error: check.reason },
        { status: 409 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const rolled = await tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status: 'ROLLED_BACK',
          rolledBackById: actor.userId,
          rolledBackAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'IMPORT_CENTER',
          transactionId: batch.id,
          actionType: 'UNDO_IMPORT_BATCH',
          oldValue: JSON.stringify({ status: batch.status }),
          newValue: JSON.stringify({ status: 'ROLLED_BACK' }),
          remarks: `Atomic pre-posting Undo Import for ${batch.templateType} (${batch.fileName})`,
        },
      });
      return rolled;
    });

    return NextResponse.json({ success: true, batch: updated }, { status: 200 });
  });
}
