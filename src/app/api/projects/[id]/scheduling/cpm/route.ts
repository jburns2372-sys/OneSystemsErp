import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { calculateCPM, resolveWorkingDayDates, type CPMActivity, type CPMDependency } from '@/lib/cpm-engine';
import { assertScheduleEditable } from '@/lib/scheduling/scheduleWorkflow';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';

// POST: Run unclamped deterministic CPM calculation and update planned dates & floats
// NEVER clamps forecast dates to the contract end and NEVER fabricates actualProgressPercent from elapsed wall-clock days.
async function _rls_POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyApiSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const _authParams = await params;
  const access = await checkUserAccess(session.id, _authParams.id, 'Scheduling', 'EDIT');
  if (!access.allowed) {
    return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
  }

  try {
    const { id: projectId } = await params;

    const schedule = await prisma.projectSchedule.findFirst({
      where: {
        projectId,
        status: {
          notIn: ['FAILED_GENERATION', 'FAILED_VALIDATION', 'INVALID_GENERATED_DRAFT', 'LEGACY_INVALID_DRAFT', 'EMPTY_DRAFT', 'ARCHIVED'],
        },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        activities: true,
        dependencies: true,
      },
    });

    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found' }, { status: 404 });
    }

    assertScheduleEditable(schedule);

    const cpmActivities: CPMActivity[] = schedule.activities.map((a) => ({
      id: a.id,
      name: a.name,
      duration: a.plannedDuration || 1,
      plannedStart: a.plannedStartDate,
      plannedFinish: a.plannedFinishDate,
    }));

    const cpmDependencies: CPMDependency[] = schedule.dependencies.map((d) => ({
      id: d.id,
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      type: d.type as 'FS' | 'SS' | 'FF' | 'SF',
      lagDays: d.lagDays,
    }));

    let cpmResult = calculateCPM(cpmActivities, cpmDependencies);
    if (cpmResult.hasCircularDependency) {
      return NextResponse.json(
        { error: 'Circular dependency detected', errors: cpmResult.errors },
        { status: 400 }
      );
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { startDate: true, originalCompletionDate: true, revisedCompletionDate: true, endDate: true },
    });

    const projectStartDate =
      project?.startDate || schedule.currentStartDate || schedule.baselineStartDate || new Date();
    const workDays = schedule.workDaysConfig
      ? JSON.parse(schedule.workDaysConfig)
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const holidays = schedule.holidays
      ? JSON.parse(schedule.holidays).map((d: string) => new Date(d))
      : [];

    cpmResult = resolveWorkingDayDates(cpmResult, projectStartDate, workDays, holidays);

    const contractEndDate = project?.revisedCompletionDate
      ? new Date(project.revisedCompletionDate)
      : project?.originalCompletionDate
        ? new Date(project.originalCompletionDate)
        : project?.endDate
          ? new Date(project.endDate)
          : null;

    const updatePromises = [];
    for (const [actId, result] of cpmResult.results) {
      let computedFloat = result.totalFloat;
      let isCritical = result.isCritical;
      if (contractEndDate && result.earlyFinishDate && result.earlyFinishDate > contractEndDate) {
        const overrunDays = Math.ceil(
          (result.earlyFinishDate.getTime() - contractEndDate.getTime()) / (1000 * 60 * 60 * 24)
        );
        computedFloat = -overrunDays;
        isCritical = true;
      }

      updatePromises.push(
        prisma.scheduleActivity.update({
          where: { id: actId },
          data: {
            plannedStartDate: result.earlyStartDate || null,
            plannedFinishDate: result.earlyFinishDate || null,
            totalFloat: computedFloat,
            freeFloat: result.freeFloat,
            criticalPath: isCritical,
          },
        })
      );
    }

    await Promise.all(updatePromises);

    let maxFinishDate: Date | null = null;
    for (const result of cpmResult.results.values()) {
      if (result.earlyFinishDate && (!maxFinishDate || result.earlyFinishDate > maxFinishDate)) {
        maxFinishDate = result.earlyFinishDate;
      }
    }

    if (maxFinishDate) {
      await prisma.projectSchedule.update({
        where: { id: schedule.id },
        data: { currentFinishDate: maxFinishDate },
      });
    }

    return NextResponse.json({
      success: true,
      projectDuration: cpmResult.projectDuration,
      criticalPathCount: cpmResult.criticalPath.length,
      totalActivities: cpmActivities.length,
      forecastFinishDate: maxFinishDate?.toISOString().slice(0, 10) ?? null,
    });
  } catch (error: any) {
    console.error('Error running CPM:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: any, context: any) {
  const __rlsSession = await verifyApiSession();
  if (!__rlsSession) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const __rlsParams = await context.params;
  if (!__rlsParams?.id) {
    return NextResponse.json({ error: 'Missing project ID' }, { status: 400 });
  }
  try {
    return await executeAuthorizedGate9dScheduleMutation(
      {
        projectId: __rlsParams.id,
        actorUserId: __rlsSession.id,
        actorSessionVersion: __rlsSession.sessionVersion,
        action: 'UPDATE',
      },
      () => _rls_POST(req, context)
    );
  } catch (err: any) {
    if (
      String(err?.message || '').includes('Access Denied') ||
      String(err?.message || '').includes('SCHEDULING_ACCESS_DENIED')
    ) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    throw err;
  }
}
