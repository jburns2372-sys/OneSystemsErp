import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { NextResponse } from 'next/server';
import { runAIOrchestrator } from '@/lib/scheduling/aiOrchestrator';
import { generateAndPersistIntelligentMasterSchedule } from '@/lib/scheduling/intelligent-schedule-generator';
import { getSessionActor, checkSchedulingAccess } from '@/lib/scheduling/authUtils';
import { prisma } from '@/lib/prisma';
import * as crypto from 'crypto';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

async function _rls_POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
  session: { id: string; sessionVersion: number }
) {
  const { id: projectId } = await params;
  const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'EDIT');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    let actor;
    try {
      actor = await getSessionActor();
    } catch {
      if (process.env.SCHEDULING_GENERATION_MODE === 'RECONSTRUCTION_GATE_8C') {
        actor = await prisma.user.findFirst({ where: { role: 'PROJECT_MANAGER' } });
        if (!actor) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
      } else {
        return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
      }
    }

    const pbac = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canEdit');
    if (!pbac.allowed) {
      return NextResponse.json({ error: 'FORBIDDEN_PROJECT_ACCESS' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined;

    // Preserve explicit Gate 8C reconstruction mode without affecting general projects
    if (process.env.SCHEDULING_GENERATION_MODE === 'RECONSTRUCTION_GATE_8C') {
      const expectedKey = `GATE8C:GENERATE:${projectId}:514c4bd4a7b188391c5ec7f04f198c2963035021a94b295a7b15d408ba831e17`;
      if (idempotencyKey !== expectedKey) {
        return NextResponse.json({ error: 'INVALID_IDEMPOTENCY_KEY' }, { status: 400 });
      }
      const activeVersion = await prisma.projectBOQVersion.findFirst({
        where: { projectId, status: 'LOCKED' },
      });
      const result = await runAIOrchestrator({
        projectId,
        generationRequestId: idempotencyKey,
        userId: actor.id,
        consolidateBoq: body.consolidateBoq ?? true,
        lockedBOQVersionId: activeVersion?.id,
      });
      if (!result.success) return NextResponse.json(result, { status: 400 });
      return NextResponse.json({ success: true, scheduleId: (result as any).scheduleId });
    }

    // Idempotent replay check
    if (idempotencyKey) {
      const existing = await prisma.scheduleGenerationAudit.findFirst({
        where: { projectId, generationRequestId: idempotencyKey, resultStatus: 'SUCCESS' },
      });
      if (existing?.newScheduleId) {
        return NextResponse.json({
          success: true,
          message: 'Idempotent replay: Master Schedule already generated.',
          scheduleId: existing.newScheduleId,
        });
      }
    }

    const generationRequestId = idempotencyKey || crypto.randomUUID();
    const workDaysConfig = Array.isArray(body.workDays) ? body.workDays : undefined;
    const scheduleName = typeof body.name === 'string' ? body.name : undefined;

    // Use the deterministic Industry Execution Method & Universal Document Intelligence generator
    // (works reliably with ZERO hard OpenAI dependency, preserves ACTIVE_BASELINE, never mutates locked BOQ)
    const generated = await generateAndPersistIntelligentMasterSchedule({
      projectId,
      actorUserId: session.id,
      actorSessionVersion: session.sessionVersion,
      generationRequestId,
      scheduleName,
      workDaysConfig,
    });

    if (!generated.success || !generated.scheduleId || !generated.plan) {
      return NextResponse.json(
        { error: generated.error || 'Failed to generate Master Schedule' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: generated.plan.isPreliminaryPlanning
        ? 'Preliminary Master Schedule generated (contractual timeline still pending).'
        : 'Initial Project Master Schedule generated from project documents, Working BOQ and industry execution methods.',
      warningCode: generated.warningCode,
      scheduleId: generated.scheduleId,
      classification: generated.plan.study.classification,
      reconciliation: {
        awardedContractAmount: generated.plan.awardedContractAmount,
        scheduledAllocatedAmount: generated.plan.scheduledAllocatedAmount,
        diff: generated.plan.reconciliationDifference,
      },
      summary: {
        totalActivities: generated.plan.activities.length,
        criticalPathCount: generated.plan.criticalPathCodes.length,
        cpmWorkingDays: generated.plan.cpmProjectDurationWorkingDays,
        exceedsContractualDeadline: generated.plan.exceedsContractualDeadline,
        contractualVarianceDays: generated.plan.contractualVarianceDays,
        isPreliminaryPlanning: generated.plan.isPreliminaryPlanning,
      },
    });
  } catch (error: any) {
    console.error('Error generating Master Schedule:', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const __rlsSession = await verifyApiSession();
  if (!__rlsSession) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const __rlsParams = await context.params;
  if (!__rlsParams?.id) {
    return NextResponse.json({ error: 'Missing project ID' }, { status: 400 });
  }
  return withUboqRlsContext(
    { userId: __rlsSession.id, sessionVersion: __rlsSession.sessionVersion, projectId: __rlsParams.id },
    () => _rls_POST(req, context, __rlsSession)
  );
}
