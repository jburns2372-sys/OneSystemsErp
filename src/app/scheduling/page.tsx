import { verifySession } from '@/lib/dal/auth';
import React from 'react';
import { prisma } from '@/lib/prisma';
import { getUserPermissions } from '@/lib/permissions';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import SchedulingDashboardClient from './SchedulingDashboardClient';

export const dynamic = 'force-dynamic';

const EXCLUDED_SCHEDULE_STATUSES = [
  'FAILED_GENERATION',
  'FAILED_VALIDATION',
  'INVALID_GENERATED_DRAFT',
  'LEGACY_INVALID_DRAFT',
  'EMPTY_DRAFT',
  'ARCHIVED',
];

export default async function SchedulingDashboard() {
  const [__session, resolvedScope] = await Promise.all([
    verifySession(),
    resolveAuthoritativeProjectScope(),
  ]);
  const activeProjectId = resolvedScope.activeProjectId;
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const userPerms = userId ? await getUserPermissions(userId).catch(() => ({} as Record<string, any>)) : {};
  const canCreateSchedule = Boolean(
    userPerms?.Scheduling?.canCreate === true || userPerms?.PROJECT_SCHEDULING?.canCreate === true
  );

  const schedSelect = {
    id: true,
    name: true,
    contractAmount: true,
    status: true,
    startDate: true,
    originalContractDuration: true,
    originalCompletionDate: true,
    revisedCompletionDate: true,
    manager: { select: { name: true } },
    projectSchedule: {
      where: {
        status: { notIn: EXCLUDED_SCHEDULE_STATUSES },
      },
      orderBy: { createdAt: 'desc' as const },
      select: {
        id: true,
        name: true,
        status: true,
        workflowStatus: true,
        baselineCode: true,
        revisionCode: true,
        currentFinishDate: true,
        _count: { select: { activities: true } },
      },
    },
  } as const;

  const discovered = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion },
    {
      fallbackActiveProjectId: activeProjectId,
      previewRecent: true,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({ where: { id: pid }, select: schedSelect });
        if (!p || ['COMPLETED', 'CLOSED', 'ARCHIVED'].includes(p.status)) return null;
        return p;
      },
      fetchAllNonRls: (isGlobalAdmin) =>
        prisma.project.findMany({
          where: {
            status: { notIn: ['COMPLETED', 'CLOSED', 'ARCHIVED'] },
            ...(isGlobalAdmin
              ? {}
              : {
                  OR: [
                    { managerId: userId },
                    { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } },
                  ],
                }),
          },
          orderBy: { createdAt: 'desc' },
          select: schedSelect,
        }),
    }
  );

  const normalizedProjects = discovered.projects.map((p: any) => {
    const schedules = Array.isArray(p.projectSchedule)
      ? p.projectSchedule.filter((s: any) => (s._count?.activities ?? 0) > 0)
      : p.projectSchedule
        ? [p.projectSchedule]
        : [];

    const pendingWorkflowSchedule =
      schedules.find((s: any) =>
        [
          'PENDING_BASELINE_APPROVAL',
          'TECHNICALLY_APPROVED',
          'UNDER_TECHNICAL_REVIEW',
          'READY_FOR_REVIEW',
          'TECHNICAL_REVISIONS_REQUIRED',
          'AI_GENERATED_DRAFT',
        ].includes(s.workflowStatus)
      ) ?? null;

    const baselineSchedule =
      schedules.find((s: any) => s.workflowStatus === 'ACTIVE_BASELINE') ?? null;

    const activeSchedule = pendingWorkflowSchedule ?? baselineSchedule ?? schedules[0] ?? null;

    return {
      id: p.id,
      name: p.name,
      status: p.status,
      managerName: p.manager?.name ?? null,
      startDate: p.startDate ? new Date(p.startDate).toISOString().slice(0, 10) : null,
      originalContractDuration: p.originalContractDuration ?? null,
      targetCompletionDate: (p.revisedCompletionDate || p.originalCompletionDate)
        ? new Date(p.revisedCompletionDate || p.originalCompletionDate).toISOString().slice(0, 10)
        : null,
      hasSchedule: Boolean(activeSchedule),
      scheduleCount: schedules.length,
      activeScheduleStatus: activeSchedule
        ? activeSchedule.workflowStatus || activeSchedule.status
        : 'NO_SCHEDULE',
      baselineCode: baselineSchedule?.baselineCode ?? activeSchedule?.baselineCode ?? null,
      forecastFinishDate: (baselineSchedule ?? activeSchedule)?.currentFinishDate
        ? new Date((baselineSchedule ?? activeSchedule).currentFinishDate).toISOString().slice(0, 10)
        : null,
    };
  });

  const scopedProjects = activeProjectId
    ? normalizedProjects.filter((p: any) => p.id === activeProjectId)
    : normalizedProjects;

  return (
    <SchedulingDashboardClient
      projects={scopedProjects}
      activeProjectId={activeProjectId}
      discoveryStatus={discovered.status}
      discoveryMessage={discovered.message}
      canCreateSchedule={canCreateSchedule}
    />
  );
}
