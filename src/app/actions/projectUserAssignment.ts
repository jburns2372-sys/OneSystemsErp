'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';

type H02Result = { success?: boolean; id?: string; projectId?: string; error?: string };

async function requireRealSuperAdminSession() {
  const actor = await verifyOperationalSession();
  if (!actor || actor.role !== 'SUPER_ADMIN') {
    return null;
  }
  const sim = (await cookies()).get('simulatedRole')?.value;
  if (sim) {
    return null;
  }
  return actor;
}

async function runH02AssignmentRpc(
  actor: { userId: string; role: string; sessionVersion: number },
  projectId: string,
  operation: 'ASSIGNMENT_CREATE' | 'ASSIGNMENT_UPDATE' | 'ASSIGNMENT_DELETE',
  id: string | null,
  data: Record<string, unknown>
): Promise<H02Result> {
  return withUboqRlsContext(
    { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
    () =>
      prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ result: H02Result }>>`
          SELECT public.uboq_h02_project_mutation(
            ${operation}::text,
            ${id}::text,
            ${JSON.stringify(data)}::jsonb
          ) AS result
        `;
        const payload = rows[0]?.result;
        if (!payload || payload.success !== true) {
          throw new Error(payload?.error || `H02_${operation}_FAILED`);
        }
        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            userRole: actor.role,
            moduleName: 'PROJECT_USER_ASSIGNMENT',
            actionType: operation,
            transactionId: payload.id || id || projectId,
            newValue: JSON.stringify({ ...data, projectId, operationSource: 'UI' }),
          },
        });
        return payload;
      })
  );
}

export async function addProjectAssignment(data: {
  userId: string;
  projectId: string;
  projectRole: string;
  accessLevel: string;
  remarks?: string;
}) {
  try {
    const actor = await requireRealSuperAdminSession();
    if (!actor) {
      return { success: false, error: 'UNAUTHORIZED: Real Super Admin session required' };
    }

    const result = await runH02AssignmentRpc(
      actor,
      data.projectId,
      'ASSIGNMENT_CREATE',
      null,
      {
        userId: data.userId,
        projectId: data.projectId,
        projectRole: data.projectRole,
        accessLevel: data.accessLevel,
        remarks: data.remarks || null,
        assignmentStatus: 'active',
      }
    );

    revalidatePath('/users/[id]', 'page');
    revalidatePath('/projects/[id]', 'page');

    return { success: true, data: result };
  } catch (error: any) {
    console.error('Error adding project assignment:', error.message);
    return { success: false, error: error.message };
  }
}

export async function updateProjectAssignment(assignmentId: string, data: {
  projectRole?: string;
  accessLevel?: string;
  assignmentStatus?: string;
}) {
  try {
    const actor = await requireRealSuperAdminSession();
    if (!actor) {
      return { success: false, error: 'UNAUTHORIZED' };
    }

    const existing = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: '' },
      () =>
        prisma.projectUserAssignment.findUnique({
          where: { id: assignmentId },
          select: { projectId: true },
        })
    );
    if (!existing?.projectId) {
      return { success: false, error: 'ASSIGNMENT_NOT_FOUND' };
    }

    const result = await runH02AssignmentRpc(
      actor,
      existing.projectId,
      'ASSIGNMENT_UPDATE',
      assignmentId,
      { ...data, projectId: existing.projectId }
    );

    revalidatePath('/users/[id]', 'page');
    revalidatePath('/projects/[id]', 'page');
    return { success: true, data: result };
  } catch (error: any) {
    console.error('Error updating project assignment:', error.message);
    return { success: false, error: error.message };
  }
}

export async function deleteProjectAssignment(assignmentId: string) {
  try {
    const actor = await requireRealSuperAdminSession();
    if (!actor) {
      return { success: false, error: 'UNAUTHORIZED' };
    }

    const existing = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: '' },
      () =>
        prisma.projectUserAssignment.findUnique({
          where: { id: assignmentId },
          select: { projectId: true },
        })
    );
    if (!existing?.projectId) {
      return { success: false, error: 'ASSIGNMENT_NOT_FOUND' };
    }

    const result = await runH02AssignmentRpc(
      actor,
      existing.projectId,
      'ASSIGNMENT_DELETE',
      assignmentId,
      { projectId: existing.projectId }
    );

    revalidatePath('/users/[id]', 'page');
    revalidatePath('/projects/[id]', 'page');
    return { success: true, data: result };
  } catch (error: any) {
    console.error('Error deleting project assignment:', error.message);
    return { success: false, error: error.message };
  }
}

export async function updateProjectUserRoleAction(data: {
  assignmentId: string;
  expectedCurrentProjectRole: string;
  newProjectRole: string;
  reason: string;
}) {
  try {
    const actor = await requireRealSuperAdminSession();
    if (!actor) {
      return { success: false, error: 'UNAUTHORIZED: Real Super Admin session required' };
    }

    const VALID_ROLES = ['PROJECT_MANAGER', 'PROJECT_ENGINEER', 'FINANCE_OFFICER', 'PROJECT_DIRECTOR', 'PURCHASING_OFFICER', 'REVIEWER'];
    if (!VALID_ROLES.includes(data.newProjectRole)) {
      return { success: false, error: 'INVALID_NEW_ROLE' };
    }
    if (!data.reason || !data.reason.trim()) {
      return { success: false, error: 'REASON_REQUIRED' };
    }

    const existing = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId: '' },
      () =>
        prisma.projectUserAssignment.findUnique({
          where: { id: data.assignmentId },
          select: { projectId: true, projectRole: true },
        })
    );
    if (!existing?.projectId) {
      return { success: false, error: 'ASSIGNMENT_NOT_FOUND' };
    }
    if (existing.projectRole !== data.expectedCurrentProjectRole) {
      return { success: false, error: 'STALE_ROLE_CONFLICT' };
    }

    const result = await runH02AssignmentRpc(
      actor,
      existing.projectId,
      'ASSIGNMENT_UPDATE',
      data.assignmentId,
      { projectId: existing.projectId, projectRole: data.newProjectRole, remarks: data.reason.trim() }
    );

    revalidatePath('/users/[id]', 'page');
    revalidatePath('/projects/[id]', 'page');

    return { success: true, data: result };
  } catch (error: any) {
    console.error('Error updating project role:', error.message);
    return { success: false, error: error.message };
  }
}
