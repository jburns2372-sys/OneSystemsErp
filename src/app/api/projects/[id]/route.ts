import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';

const RESERVED_PROJECT_SEGMENTS = new Set(['dashboard-stats']);

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: projectId } = await params;
    if (!projectId || RESERVED_PROJECT_SEGMENTS.has(projectId.toLowerCase())) {
      return NextResponse.json({ error: 'Invalid project identifier' }, { status: 400 });
    }

    const body = await req.json();
    const { status } = body;

    if (!status || typeof status !== 'string') {
      return NextResponse.json({ error: 'Status is required' }, { status: 400 });
    }

    const normalizedNextStatus = status.trim().toUpperCase();
    // [S59-H01] Archiving or recovering archived projects MUST go through dual-control Settings governance
    if (normalizedNextStatus === 'ARCHIVED') {
      return NextResponse.json(
        {
          error:
            'GOVERNED_PROJECT_LIFECYCLE_REQUIRED: Direct project archiving via PUT /api/projects/[id] is disabled. Submit a Project Director request under Settings -> Project Reset & Deletion Management.',
          code: 'GOVERNED_PROJECT_LIFECYCLE_REQUIRED',
        },
        { status: 403 }
      );
    }

    return await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });

        const existing = await prisma.project.findUnique({
          where: { id: projectId },
          select: { id: true, status: true },
        });
        if (!existing) {
          return NextResponse.json({ error: 'Project not found' }, { status: 404 });
        }
        if (String(existing.status || '').toUpperCase() === 'ARCHIVED') {
          return NextResponse.json(
            {
              error:
                'GOVERNED_PROJECT_LIFECYCLE_REQUIRED: Archived projects cannot be reactivated via PUT /api/projects/[id]. Use Settings -> Project Reset & Deletion Management (RECOVER_PROJECT).',
              code: 'GOVERNED_PROJECT_LIFECYCLE_REQUIRED',
            },
            { status: 403 }
          );
        }

        const updatedProject = await prisma.project.update({
          where: { id: projectId },
          data: { status: normalizedNextStatus },
        });

        return NextResponse.json({ success: true, project: updatedProject });
      }
    );
  } catch (error: any) {
    console.error('Error updating project');
    const msg = typeof error?.message === 'string' ? error.message : '';
    if (msg.includes('UBOQ_PBAC')) {
      return NextResponse.json({ error: 'Forbidden: Project ownership access denied' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

/**
 * [S59-H01] Direct ungoverned project deletion via Next.js App Router is permanently retired.
 * All project deletions MUST follow the dual-control Project Reset & Deletion Management workflow
 * (Project Director justification + automatic impact assessment + encrypted backup + separate SUPER_ADMIN step-up approval).
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id: projectId } = await params;

    await Promise.allSettled([
      prisma.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role || 'UNKNOWN',
          moduleName: 'PROJECT_MANAGEMENT',
          transactionId: projectId || null,
          actionType: 'UNGOVERNED_PROJECT_DELETE_BLOCKED',
          remarks: `Blocked direct Next.js DELETE /api/projects/${projectId || 'UNKNOWN'} bypassing governed ProjectLifecycleRequest workflow.`,
        },
      }),
      prisma.securityEvent.createMany({
        data: [
          {
            category: 'GOVERNANCE_POLICY_VIOLATION',
            threatType: 'UNGOVERNED_PROJECT_DELETE_ATTEMPT',
            severity: 'HIGH',
            riskScore: 80,
            userId: actor.userId,
            userRole: actor.role || 'UNKNOWN',
            projectId: projectId || null,
            module: 'PROJECT_MANAGEMENT',
            endpoint: `/api/projects/${projectId || 'UNKNOWN'}`,
            method: 'DELETE',
            actionAttempted: 'DIRECT_PROJECT_DELETE',
            status: 'BLOCKED',
            blocked: true,
            message: `Blocked direct Next.js DELETE /api/projects/${projectId || 'UNKNOWN'}; governed dual-control workflow in Settings is mandatory.`,
          },
        ],
      }),
    ]);

    return NextResponse.json(
      {
        error:
          'GOVERNED_PROJECT_DELETE_REQUIRED: Direct project deletion is permanently retired. Use Settings -> Project Reset & Deletion Management with Project Director justification and separate Super Administrator approval.',
        code: 'GOVERNED_PROJECT_DELETE_REQUIRED',
      },
      { status: 410 }
    );
  } catch {
    return NextResponse.json(
      {
        error: 'GOVERNED_PROJECT_DELETE_REQUIRED: Direct project deletion is permanently retired.',
        code: 'GOVERNED_PROJECT_DELETE_REQUIRED',
      },
      { status: 410 }
    );
  }
}
