import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { evaluateWeightedQuotations } from '@/lib/procurement/commercialTerms';

export async function POST(req: Request) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const canvassId = (await req.json().catch(()=>null))?.canvassId;

    if (typeof canvassId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(canvassId)) {
      return NextResponse.json({ success: false, error: 'Missing canvassId' }, { status: 400 });
    }

    const permissions = await getUserPermissions(actor.userId);
    if (!permissions.IS_ADMIN && !(permissions.PROCUREMENT?.canView && permissions.PROCUREMENT?.canRecommend)) {
      return NextResponse.json({success:false,error:'Procurement recommendation access required.'},{status:403});
    }
    // Resolve the owning project from the form, even when opened without a project cookie.
    const [ref] = await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_canvass_project(${canvassId}::text) AS proj`;
    const projectId = ref?.proj;
    if (!projectId) return NextResponse.json({success:false,error:'Canvass unavailable. Reopen it from Canvassing.'},{status:404});
    const ctx = {userId:actor.userId,sessionVersion:actor.sessionVersion,projectId};
    return await withUboqRlsContext(ctx, () => prisma.$transaction(async tx => {
      await assertProjectGraphOwnership(tx, {...ctx,userRole:actor.role,canvassFormId:canvassId});
      const canvass = await tx.canvassForm.findFirst({
        where: { id:canvassId, projectId, mr:{projectId} },
        include: {
          items: {
            include: {
              canonicalResource: { select: { id: true, activeApprovedPrId: true, resourceCode: true } },
              uboqResourceRequirement: { select: { id: true, status: true } }
            }
          },
          quotations: {
            include: { supplier: {select:{name:true}}, items:true },
            orderBy:{id:'asc'}
          }
        }
      });
      if (!canvass || canvass.status !== 'DRAFT') {
        return NextResponse.json({success:false,error:'Only an accessible draft can be compared. Refresh the form.'},{status:409});
      }

      for (const ci of canvass.items) {
        if (ci.canonicalResourceId) {
          if (
            !ci.uboqResourceRequirement ||
            ci.uboqResourceRequirement.status !== 'APPROVED' ||
            ci.canonicalResource?.activeApprovedPrId !== ci.uboqResourceRequirementId
          ) {
            return NextResponse.json(
              {
                success: false,
                error: `UBOQ_INACTIVE_PRR_ON_CANVASS: Canvass item ${ci.id} references non-active PRR ${ci.uboqResourceRequirementId}`,
              },
              { status: 409 }
            );
          }
        }
      }

      if (canvass.quotations.length === 0) {
        return NextResponse.json({ success: false, error: 'No quotations found to compare' }, { status: 400 });
      }

      if (!canvass.items.length || canvass.quotations.some(q =>
        !Number.isFinite(q.totalAmount) || q.totalAmount <= 0 ||
        q.items.length !== canvass.items.length ||
        canvass.items.some(ci => !q.items.some(i => i.canvassItemId === ci.id &&
          i.quantityAvailable === ci.quantityRequired && i.unitCost > 0)))) {
        return NextResponse.json({success:false,error:'Check that every supplier quoted all required quantities with positive prices.'},{status:409});
      }

      const evaluation = evaluateWeightedQuotations(
        canvass.quotations.map((q) => ({
          quotationId: q.id,
          supplierId: q.supplierId,
          supplierName: q.supplier.name,
          totalAmount: q.totalAmount,
          deliveryPeriod: q.deliveryPeriod,
          paymentTerms: q.paymentTerms,
        }))
      );

      if (!evaluation.valid) {
        const detail = evaluation.incomplete
          .map((inc) => `${inc.supplierName}: ${inc.issues.join(' ')}`)
          .join(' | ');
        return NextResponse.json(
          {
            success: false,
            code: 'COMMERCIAL_TERMS_INCOMPLETE',
            error: `Cannot generate final AI supplier recommendation with missing or unrecognized commercial terms. Complete delivery period and payment terms first: ${detail}`,
            incompleteQuotations: evaluation.incomplete,
          },
          { status: 409 }
        );
      }

      const { tied, ranked, recommendedSupplierId } = evaluation;
      const minPrice = Math.min(...canvass.quotations.map((q) => q.totalAmount));
      const money = (value: number) => value.toLocaleString('en-PH', { style: 'currency', currency: 'PHP' });
      const topQuoted = ranked[0];
      const summary = [
        'Supplier comparison · ' + canvass.canvassNumber,
        'Weighted scores use Price (60%), Delivery Period (20%), and Payment Terms (20%).',
        'All supplier delivery commitments and payment terms passed validation. Original supplier documents should still be verified prior to independent endorsement.',
        '',
        ...ranked.map((q) => [
          '#' + q.rank + '  ' + q.supplierName + ' · ' + money(q.totalAmount) + ' · ' + q.totalScore.toFixed(2) + '/100',
          'Delivery: ' + (q.delivery.normalized || q.delivery.raw) + ' · Payment: ' + (q.payment.normalized || q.payment.raw),
          q.rationale + ' · Above lowest quote: ' + money(q.totalAmount - minPrice),
          '',
        ].join('\n')),
        tied
          ? 'Top scores are tied. Review quotations before selecting a supplier.'
          : 'Highest weighted score: ' + topQuoted.supplierName + '. Confirm terms and specifications before independent endorsement.',
      ].join('\n');

      const quoteUpdatedMap = new Map(canvass.quotations.map((q) => [q.id, q.updatedAt]));
      for (const q of ranked) {
        await tx.supplierQuotation.update({
          where: { id: q.quotationId, canvassFormId: canvassId, updatedAt: quoteUpdatedMap.get(q.quotationId) },
          data: { isRecommended: q.isRecommended, aiRank: q.rank, aiRationale: q.rationale },
        });
      }
      await tx.canvassForm.update({
        where: { id: canvassId, projectId, status: 'DRAFT', updatedAt: canvass.updatedAt },
        data: { aiSummary: summary, recommendedSupplierId },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'PROCUREMENT',
          transactionId: canvassId,
          actionType: 'CANVASS_COMPARE_AND_RECOMMEND',
          newValue: JSON.stringify({
            canvassNumber: canvass.canvassNumber,
            projectId,
            recommendedSupplierId,
            recommendedSupplierName: tied ? null : topQuoted.supplierName,
            tied,
            quotationCount: ranked.length,
            topScore: Number(topQuoted.totalScore.toFixed(2)),
            rankings: ranked.map((r) => ({
              rank: r.rank,
              supplierId: r.supplierId,
              supplierName: r.supplierName,
              totalAmount: r.totalAmount,
              deliveryPeriod: r.delivery.normalized,
              paymentTerms: r.payment.normalized,
              paymentTermsDays: r.payment.paymentTermsDays,
              paymentTrigger: r.payment.trigger,
              priceScore: Number(r.priceScore.toFixed(2)),
              deliveryScore: r.deliveryScore,
              paymentScore: r.paymentScore,
              totalScore: Number(r.totalScore.toFixed(2)),
            })),
          }),
          remarks: tied
            ? `AI comparison completed on ${canvass.canvassNumber} with tied top score (${topQuoted.totalScore.toFixed(2)}/100); no winner selected.`
            : `AI comparison proposed ${topQuoted.supplierName} (${topQuoted.totalScore.toFixed(2)}/100) on ${canvass.canvassNumber}; awaiting independent endorsement.`,
        },
      });
      return NextResponse.json({
        success: true,
        summary,
        tied,
        recommendedSupplierId,
        recommendedById: actor.userId,
        rankings: ranked.map((r) => ({
          rank: r.rank,
          supplierId: r.supplierId,
          supplierName: r.supplierName,
          totalScore: Number(r.totalScore.toFixed(2)),
          priceScore: Number(r.priceScore.toFixed(2)),
          deliveryScore: r.deliveryScore,
          paymentScore: r.paymentScore,
        })),
      });
    }, { isolationLevel:'Serializable',timeout:15000 }));
  } catch (error: unknown) {
    const code = (error as {code?:string})?.code;
    if (code==='P2025' || code==='P2034') return NextResponse.json({success:false,error:'The canvass changed. Refresh and compare again.'},{status:409});
    if (error instanceof Error && error.message.startsWith('UBOQ_')) {
      return NextResponse.json({success:false,error:'Unable to verify access to this project and canvass.'},{status:403});
    }
    console.error('Quotation comparison failed',code || 'unexpected');
    return NextResponse.json({success:false,error:'Comparison could not be saved. Refresh and retry.'},{status:500});
  }
}
