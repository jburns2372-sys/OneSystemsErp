import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';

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

      // Helper functions for scoring
      const parseDeliveryScore = (d: string | null) => {
        if (!d) return 50;
        if (d.includes('On-hand')) return 100;
        if (/\b7 Days\b/i.test(d)) return 90;
        if (d.includes('14 Days')) return 80;
        if (d.includes('30 Days')) return 60;
        if (d.includes('45 Days')) return 40;
        return 50;
      };

      const parsePaymentScore = (p: string | null) => {
        if (!p) return 50;
        if (p.includes('60 Days')) return 100;
        if (p.includes('30 Days')) return 90;
        if (p.includes('15 Days')) return 80;
        if (p.includes('50%')) return 70;
        if (p.includes('COD')) return 50;
        return 50;
      };

      const minPrice = Math.min(...canvass.quotations.map(q => q.totalAmount));

      // Calculate score for each
      const scoredQuotations = canvass.quotations.map(q => {
        const priceScore = (minPrice / q.totalAmount) * 100;
        const deliveryScore = parseDeliveryScore(q.deliveryPeriod);
        const paymentScore = parsePaymentScore(q.paymentTerms);
      
        const totalScore = (priceScore * 0.6) + (deliveryScore * 0.2) + (paymentScore * 0.2);
        return { ...q, score: totalScore, priceScore, deliveryScore, paymentScore };
      });

      // Sort by score descending
      scoredQuotations.sort((a, b) => b.score - a.score);
      const recommendedQuotation = scoredQuotations[0];

      const money = (value:number) => value.toLocaleString('en-PH',{style:'currency',currency:'PHP'});
      const tied = scoredQuotations.filter(q=>q.score===recommendedQuotation.score).length>1;
      const ranked = scoredQuotations.map(q=>({
        ...q,
        rank:1+scoredQuotations.filter(other=>other.score>q.score).length,
        rationale:'Price '+q.priceScore.toFixed(2)+'/100 · Delivery '+q.deliveryScore+'/100 · Payment '+q.paymentScore+'/100'
      }));
      const summary = [
        'Supplier comparison · '+canvass.canvassNumber,
        'Weighted scores use price (60%), delivery (20%) and payment (20%).',
        'Missing or unrecognized terms receive 50/100. Original documents have not been verified by this comparison.',
        '',
        ...ranked.map(q=>[
          '#'+q.rank+'  '+q.supplier.name+' · '+money(q.totalAmount)+' · '+q.score.toFixed(2)+'/100',
          'Delivery: '+(q.deliveryPeriod || 'Not provided')+' · Payment: '+(q.paymentTerms || 'Not provided'),
          q.rationale+' · Above lowest quote: '+money(q.totalAmount-minPrice),''
        ].join('\n')),
        tied ? 'Top scores are tied. Review quotations before selecting a supplier.' :
          'Highest weighted score: '+recommendedQuotation.supplier.name+'. Confirm terms and specifications before endorsement.'
      ].join('\n');

      for (const q of ranked) {
        await tx.supplierQuotation.update({
          where:{id:q.id,canvassFormId:canvassId,updatedAt:q.updatedAt},
          data:{isRecommended:!tied && q.rank===1,aiRank:q.rank,aiRationale:q.rationale}
        });
      }
      await tx.canvassForm.update({
        where:{id:canvassId,projectId,status:'DRAFT',updatedAt:canvass.updatedAt},
        data:{aiSummary:summary,recommendedSupplierId:tied ? null : recommendedQuotation.supplierId}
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
            recommendedSupplierId: tied ? null : recommendedQuotation.supplierId,
            recommendedSupplierName: tied ? null : recommendedQuotation.supplier.name,
            tied,
            quotationCount: ranked.length,
            topScore: Number(recommendedQuotation.score.toFixed(2)),
          }),
          remarks: tied
            ? `AI comparison completed on ${canvass.canvassNumber} with tied top score (${recommendedQuotation.score.toFixed(2)}/100); no winner selected.`
            : `AI comparison proposed ${recommendedQuotation.supplier.name} (${recommendedQuotation.score.toFixed(2)}/100) on ${canvass.canvassNumber}; awaiting independent endorsement.`,
        },
      });
      return NextResponse.json({
        success: true,
        summary,
        tied,
        recommendedSupplierId: tied ? null : recommendedQuotation.supplierId,
        recommendedById: actor.userId,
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
