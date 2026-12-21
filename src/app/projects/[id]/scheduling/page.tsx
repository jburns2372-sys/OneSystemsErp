import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { getActorSchedulingContext } from '@/lib/scheduling/authUtils';
import { studyProjectDocumentsForScheduling } from '@/lib/scheduling/document-intelligence-study';
import { computeLiveWorkingScheduleForProject } from '@/lib/scheduling/live-schedule-engine';
import SchedulingHubClient from './SchedulingHubClient';

export const dynamic = 'force-dynamic';

function serializePrisma(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj?.toNumber === 'function') return obj.toNumber();
  if (obj instanceof Date) return obj.toISOString();
  if (Array.isArray(obj)) return obj.map(serializePrisma);
  if (typeof obj === 'object') {
    const res: any = {};
    for (const key in obj) {
      res[key] = serializePrisma(obj[key]);
    }
    return res;
  }
  return obj;
}

export default async function ProjectSchedulingHub({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ scheduleId?: string; tab?: string }>;
}) {
  const { id: projectId } = await params;
  const resolvedSearch = searchParams ? await searchParams : {};
  const session = await verifyOperationalSession();
  if (!session) {
    redirect('/login');
  }

  const rlsCtx = {
    userId: session.userId,
    sessionVersion: session.sessionVersion,
    projectId,
  };

  let loaded: {
    project: any;
    selectedSchedule: any;
    workflowSchedule: any;
    allBaselines: any[];
    study: any;
    liveProjection: any;
    actor: any;
  } | null = null;

  try {
    loaded = await withUboqRlsContext(rlsCtx, async () => {
      const accessCtx = await getActorSchedulingContext(session.userId, projectId);
      if (!accessCtx.allowed) {
        return null;
      }

      const [project, actorRecord, study] = await Promise.all([
        prisma.project.findUnique({
          where: { id: projectId },
          include: {
            manager: { select: { id: true, name: true, email: true, role: true } },
            projectSchedule: {
              where: {
                status: {
                  notIn: [
                    'FAILED_GENERATION',
                    'FAILED_VALIDATION',
                    'INVALID_GENERATED_DRAFT',
                    'LEGACY_INVALID_DRAFT',
                    'EMPTY_DRAFT',
                    'ARCHIVED',
                  ],
                },
              },
              include: {
                wbsNodes: { orderBy: { orderIndex: 'asc' } },
                activities: {
                  include: {
                    assignedTo: { select: { id: true, name: true, email: true } },
                    wbs: true,
                    boqAllocations: {
                      include: {
                        awardedBoqItem: {
                          select: {
                            id: true,
                            itemCode: true,
                            description: true,
                            quantity: true,
                            totalCost: true,
                            combinedUnitCost: true,
                            directCost: true,
                          },
                        },
                      },
                    },
                    predecessors: true,
                    successors: true,
                  },
                  orderBy: [{ plannedStartDate: 'asc' }, { createdAt: 'asc' }],
                },
                dependencies: true,
                milestones: { orderBy: { targetDate: 'asc' } },
                approvals: { orderBy: { createdAt: 'desc' } },
                reviewComments: { orderBy: { createdAt: 'desc' } },
              },
              orderBy: { createdAt: 'desc' },
            },
          },
        }),
        prisma.user.findUnique({
          where: { id: session.userId },
          select: { id: true, name: true, email: true, role: true },
        }),
        studyProjectDocumentsForScheduling(prisma, projectId).catch(() => null),
      ]);

      if (!project) return null;

      const schedules = (project.projectSchedule || []).filter(
        (s: any) => s.activities && s.activities.length > 0 && s.wbsNodes && s.wbsNodes.length > 0
      );

      const IN_FLIGHT_STATUSES = [
        'PENDING_BASELINE_APPROVAL',
        'TECHNICALLY_APPROVED',
        'UNDER_TECHNICAL_REVIEW',
        'READY_FOR_REVIEW',
        'TECHNICAL_REVISIONS_REQUIRED',
        'AI_GENERATED_DRAFT',
      ];
      const requestedSchedule = resolvedSearch?.scheduleId
        ? schedules.find((s: any) => s.id === resolvedSearch.scheduleId) || null
        : null;
      const pendingRevision =
        schedules.find((s: any) => IN_FLIGHT_STATUSES.includes(s.workflowStatus)) || null;
      const activeBaseline =
        schedules.find((s: any) => s.workflowStatus === 'ACTIVE_BASELINE') || null;

      const selectedSchedule =
        requestedSchedule ||
        activeBaseline ||
        pendingRevision ||
        schedules.find((s: any) => s.workflowStatus === 'SUPERSEDED_BASELINE') ||
        schedules[0] ||
        null;

      const workflowSchedule = requestedSchedule || pendingRevision || selectedSchedule;

      const liveProjection = selectedSchedule
        ? await computeLiveWorkingScheduleForProject(prisma, projectId, selectedSchedule.id).catch(() => null)
        : null;

      const allBaselines = schedules
        .filter((s: any) => ['ACTIVE_BASELINE', 'SUPERSEDED_BASELINE'].includes(s.workflowStatus) || s.baselineCode)
        .map((s: any) => ({
          id: s.id,
          name: s.name,
          baselineCode: s.baselineCode,
          revisionCode: s.revisionCode,
          workflowStatus: s.workflowStatus,
          baselineStartDate: s.baselineStartDate,
          baselineFinishDate: s.baselineFinishDate,
          activatedAt: s.activatedAt,
        }));

      return {
        project,
        selectedSchedule,
        workflowSchedule,
        allBaselines,
        study,
        liveProjection,
        actor: {
          ...(actorRecord || { id: session.userId, role: session.role, name: null, email: null }),
          projectRole: accessCtx.projectRole || null,
          isSystemAdmin: accessCtx.isSystemAdmin,
          permissions: accessCtx.permissions,
        },
      };
    });
  } catch (err) {
    console.error('Error loading ProjectSchedulingHub:', err);
    loaded = null;
  }

  if (!loaded || !loaded.project) {
    return (
      <div style={{ padding: '40px', maxWidth: '680px', margin: '0 auto', color: '#f8fafc', textAlign: 'center' }}>
        <h2 style={{ color: '#fca5a5', marginBottom: '10px' }}>Project Scheduling Unavailable</h2>
        <p style={{ color: '#94a3b8', marginBottom: '16px' }}>
          The project was not found or your account does not have authorized scheduling access for this project.
        </p>
        <Link href="/scheduling" style={{ color: '#22d3ee', fontWeight: 700, textDecoration: 'none' }}>
          &larr; Return to Project Scheduling Dashboard
        </Link>
      </div>
    );
  }

  return (
    <>
      <SchedulingHubClient
        project={serializePrisma(loaded.project)}
        initialSchedule={loaded.selectedSchedule ? serializePrisma(loaded.selectedSchedule) : null}
        initialWorkflowSchedule={loaded.workflowSchedule ? serializePrisma(loaded.workflowSchedule) : null}
        initialTab={resolvedSearch?.tab || undefined}
        initialStudy={loaded.study ? serializePrisma(loaded.study) : null}
        initialLiveProjection={loaded.liveProjection ? serializePrisma(loaded.liveProjection) : null}
        baselineHistory={serializePrisma(loaded.allBaselines)}
        actor={serializePrisma(loaded.actor)}
      />
      <div style={{ maxWidth: '1360px', margin: '0 auto 32px auto', padding: '0 20px' }}>
        <LinkedTransactionDocuments
          projectId={projectId}
          title="Linked Baseline Schedule, WBS & S-Curve Documents"
          matchTerms={['WBS', 'CALENDAR', 'DEPENDENC', 'GANTT', 'SCURVE', 'SCHEDULE']}
          moduleKeywords={['SCHEDUL']}
          documentRoles={['SCHEDULE']}
        />
      </div>
    </>
  );
}
