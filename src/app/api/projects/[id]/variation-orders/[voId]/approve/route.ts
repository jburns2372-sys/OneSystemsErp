import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import {
  applyProjectRlsSessionVars,
  assertProjectGraphOwnership,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import { notifyProjectScheduleImpact } from '@/lib/scheduling/live-sync-orchestrator';

const VO_APPROVAL_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'EXECUTIVE',
  'PROJECT_DIRECTOR',
]);

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; voId: string }> }
) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  try {
    const { id: projectId, voId } = await params;
    if (!projectId || !voId) {
      return NextResponse.json({ error: 'Project ID and Variation Order ID are required' }, { status: 400 });
    }

    // Verify DB approval capability (RolePermission or verified executive/director role)
    const roleUpper = actor.role.toUpperCase();
    let hasApprovalCapability = VO_APPROVAL_ROLES.has(roleUpper);
    if (!hasApprovalCapability) {
      const grant = await prisma.rolePermission.findFirst({
        where: {
          moduleName: { in: ['VARIATION_ORDERS', 'PROJECT_MANAGEMENT'] },
          canApprove: true,
          role: { roleCode: actor.role, isActive: true },
        },
        select: { id: true },
      });
      hasApprovalCapability = Boolean(grant);
    }
    if (!hasApprovalCapability) {
      return NextResponse.json(
        { error: 'FORBIDDEN: Your role does not have Variation Order approval authority.' },
        { status: 403 }
      );
    }

    const rlsCtx = { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId };

    return await withUboqRlsContext(rlsCtx, async () => {
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });

      const outcome = await prisma.$transaction(
        async (tx) => {
          await applyProjectRlsSessionVars(tx, rlsCtx);

          const variationOrder = await tx.variationOrder.findUnique({
            where: { id: voId },
            include: { items: true },
          });

          if (!variationOrder) {
            return { status: 404 as const, body: { error: 'Variation Order not found' } };
          }
          if (variationOrder.projectId !== projectId) {
            return { status: 403 as const, body: { error: 'Variation Order does not belong to this project' } };
          }
          if (variationOrder.currentStatus === 'APPROVED') {
            return { status: 409 as const, body: { error: 'VO_ALREADY_APPROVED', message: 'Variation Order is already approved' } };
          }
          if (variationOrder.currentStatus === 'REJECTED') {
            return { status: 409 as const, body: { error: 'VO_REJECTED_CANNOT_APPROVE', message: 'Rejected Variation Orders cannot be approved' } };
          }

          // Atomic state-transition guard: prevents concurrent replay from double-incrementing BOQ / contractAmount
          const claimed = await tx.variationOrder.updateMany({
            where: {
              id: voId,
              projectId,
              currentStatus: { notIn: ['APPROVED', 'REJECTED'] },
            },
            data: {
              currentStatus: 'APPROVED',
              approvedForImplementation: true,
              approvedForProcurement: true,
              approvedForBilling: true,
            },
          });

          if (claimed.count !== 1) {
            return { status: 409 as const, body: { error: 'VO_ALREADY_PROCESSED', message: 'Variation Order was already processed concurrently' } };
          }

          for (const item of variationOrder.items) {
            if (item.originalBoqItemId) {
              // Verify original BOQ item belongs strictly to this project before mutating
              const existingBoq = await tx.awardedBOQItem.findFirst({
                where: { id: item.originalBoqItemId, projectId },
                select: { id: true },
              });
              if (!existingBoq) {
                throw new Error(`CROSS_PROJECT_BOQ_ITEM_DENIED: AwardedBOQItem ${item.originalBoqItemId} does not belong to project ${projectId}`);
              }

              const isAdditive = item.itemClassification === 'ADDITIVE';
              const isDeductive = item.itemClassification === 'DEDUCTIVE';
              const qtyDelta = isDeductive ? -item.currentProposedQuantity : item.currentProposedQuantity;

              await tx.awardedBOQItem.update({
                where: { id: item.originalBoqItemId },
                data: {
                  approvedClientVoQuantity: { increment: qtyDelta },
                  revisedContractQuantity: { increment: qtyDelta },
                  revisedContractAmount: { increment: item.netAmount },
                },
              });

              const mapping = await tx.bOQMapping.findFirst({
                where: { awardedBoqItemId: item.originalBoqItemId },
                include: { consolidatedBoqItem: true },
              });

              if (mapping && mapping.consolidatedBoqItemId && mapping.consolidatedBoqItem?.projectId === projectId) {
                await tx.consolidatedBOQItem.update({
                  where: { id: mapping.consolidatedBoqItemId },
                  data: {
                    voAdditiveQty: isAdditive ? { increment: item.currentProposedQuantity } : undefined,
                    voDeductiveQty: isDeductive ? { increment: item.currentProposedQuantity } : undefined,
                    revisedQuantity: { increment: qtyDelta },
                    voAdditiveCost: isAdditive ? { increment: item.additionalAmount } : undefined,
                    voDeductiveCost: isDeductive ? { increment: item.deductiveAmount } : undefined,
                    revisedTotalCost: { increment: item.netAmount },
                  },
                });
              }
            } else {
              const newAwardedItem = await tx.awardedBOQItem.create({
                data: {
                  projectId,
                  itemCode: item.voItemNumber,
                  description: item.description + ' (VO)',
                  unit: item.unit,
                  quantity: item.currentProposedQuantity,
                  totalCost: item.netAmount,
                  revisedContractQuantity: item.currentProposedQuantity,
                  revisedContractAmount: item.netAmount,
                  status: 'APPROVED',
                  processingType: 'MATERIAL_EQUIPMENT',
                },
              });

              const newConsolidatedItem = await tx.consolidatedBOQItem.create({
                data: {
                  projectId,
                  itemCode: item.voItemNumber,
                  description: item.description + ' (VO)',
                  unit: item.unit,
                  quantity: item.currentProposedQuantity,
                  unitCost: item.proposedUnitCost,
                  totalCost: item.netAmount,
                  revisedQuantity: item.currentProposedQuantity,
                  revisedTotalCost: item.netAmount,
                  isVariationItem: true,
                  sourceVoNumber: variationOrder.voNumber,
                  status: 'APPROVED',
                },
              });

              await tx.bOQMapping.create({
                data: {
                  mappingType: '1-to-1',
                  status: 'APPROVED',
                  awardedBoqItemId: newAwardedItem.id,
                  consolidatedBoqItemId: newConsolidatedItem.id,
                },
              });
            }

            await tx.variationOrderItem.update({
              where: { id: item.id },
              data: {
                approvalStatus: 'APPROVED',
                procurementStatus: 'APPROVED',
                accomplishmentStatus: 'APPROVED',
              },
            });
          }

          // Preserve Project.contractAmount as the immutable Original Awarded Contract Amount;
          // Project Workspace, Progress Billing, Profitability, and Project Collections compute
          // Revised Contract = Original Contract + Approved VOs without double-counting.
          if (variationOrder.additionalCalendarDaysRequested > 0) {
            const project = await tx.project.findUnique({ where: { id: projectId } });
            if (project && project.endDate) {
              const newEndDate = new Date(project.endDate);
              newEndDate.setDate(newEndDate.getDate() + variationOrder.additionalCalendarDaysRequested);

              await tx.project.update({
                where: { id: projectId },
                data: {
                  revisedCompletionDate: newEndDate,
                  endDate: newEndDate,
                },
              });
            }
          }

          return {
            status: 200 as const,
            body: {
              success: true,
              message: 'Variation Order successfully approved and integrated into Project BOQ, Benchmark, and Contract Value.',
              approvedById: actor.userId,
            },
          };
        },
        { maxWait: 5000, timeout: 20000 }
      );

      if (outcome.status === 200) {
        await notifyProjectScheduleImpact({
          projectId,
          eventType: 'VARIATION_ORDER_APPROVED',
          sourceId: voId,
          idempotencyKey: `VARIATION_ORDER_APPROVED:${voId}`,
        });
      }

      return NextResponse.json(outcome.body, {
        status: outcome.status,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to approve Variation Order';
    const status = /UNAUTHORIZED|FORBIDDEN|DENIED|PBAC|SPOOFING/i.test(msg) ? 403 : 500;
    return NextResponse.json({ error: msg }, { status, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
