import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { mintSignedRlsProof, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { PROJECT_DISCOVERY_PROOF_SCOPE, listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import { logFullSecurityEvent } from '@/lib/securityLogger';
import {
  computeProjectImpactAssessment,
  getEffectiveEnvironmentName,
  type ProjectGovernanceOperation,
} from './impact-assessment';
import {
  readAndVerifyRecoverySnapshotRaw,
  writeAndVerifyRecoverySnapshot,
  type RecoveryVaultTransport,
} from './recovery-vault';

export const ALLOWED_REASON_CATEGORIES = [
  'DUPLICATE_PROJECT',
  'INCORRECT_CREATION',
  'TRAINING_RESET',
  'CANCELLED_PROJECT',
  'OTHER_JUSTIFIED',
] as const;

export type ProjectGovernanceReasonCategory = (typeof ALLOWED_REASON_CATEGORIES)[number];

export const ALLOWED_OPERATIONS: readonly ProjectGovernanceOperation[] = [
  'RESET_TRANSACTIONS',
  'DELETE_PROJECT',
  'ARCHIVE_PROJECT',
  'RECOVER_PROJECT',
];

export class GovernanceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number = 400,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'GovernanceError';
  }
}

export interface VerifiedGovernanceActor {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly sessionVersion: number;
  readonly passwordHash: string | null;
}

export function expectedConfirmationPhrase(operationType: ProjectGovernanceOperation, projectName: string): string {
  const prefix =
    operationType === 'RESET_TRANSACTIONS'
      ? 'RESET'
      : operationType === 'DELETE_PROJECT'
        ? 'DELETE'
        : operationType === 'ARCHIVE_PROJECT'
          ? 'ARCHIVE'
          : 'RECOVER';
  return `${prefix} ${projectName.trim()}`;
}

async function emitGovernanceSocEvent(params: {
  actor?: Partial<VerifiedGovernanceActor>;
  projectId?: string;
  actionAttempted: string;
  threatType: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  status: 'BLOCKED' | 'ALLOWED';
  message: string;
  resourceId?: string;
}) {
  await logFullSecurityEvent({
    userId: params.actor?.id,
    userEmail: params.actor?.email,
    userRole: params.actor?.role,
    projectId: params.projectId,
    targetProjectId: params.projectId,
    module: 'SYSTEM_SETTINGS',
    endpoint: '/api/settings/project-governance',
    actionAttempted: params.actionAttempted,
    resourceType: 'ProjectLifecycleRequest',
    resourceId: params.resourceId,
    status: params.status,
    threatType: params.threatType,
    severity: params.severity,
    category: 'AUTHORIZATION',
    message: params.message,
    simulated: false,
    environment: getEffectiveEnvironmentName(),
  });
}

/**
 * Resolves the real authenticated actor strictly from DB + verified session.
 * Rejects simulatedRole cookies unconditionally (never allows role spoofing or simulation).
 */
export async function resolveVerifiedGovernanceActor(actionAttempted: string, projectId?: string): Promise<VerifiedGovernanceActor> {
  const op = await verifyOperationalSession();
  if (!op) {
    throw new GovernanceError('UNAUTHORIZED', 'Active authenticated session is required.', 401);
  }

  let simulatedCookie: string | undefined;
  try {
    simulatedCookie = (await cookies()).get('simulatedRole')?.value?.trim() || undefined;
  } catch {
    // Non-request context
  }

  const user = await prisma.user.findUnique({
    where: { id: op.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      sessionVersion: true,
      lockedUntil: true,
      mustChangePassword: true,
      passwordHash: true,
    },
  });

  if (
    !user ||
    String(user.status || '').toUpperCase() !== 'ACTIVE' ||
    (user.lockedUntil && user.lockedUntil > new Date()) ||
    user.mustChangePassword === true ||
    (user.sessionVersion ?? 0) !== op.sessionVersion
  ) {
    throw new GovernanceError('UNAUTHORIZED', 'Account is inactive, locked, or session expired.', 401);
  }

  const actor: VerifiedGovernanceActor = {
    id: user.id,
    name: user.name || user.email || user.id,
    email: user.email || '',
    role: user.role,
    sessionVersion: user.sessionVersion ?? 0,
    passwordHash: user.passwordHash,
  };

  if (simulatedCookie) {
    await emitGovernanceSocEvent({
      actor,
      projectId,
      actionAttempted,
      threatType: 'ROLE_SPOOF_GOVERNANCE_ATTEMPT',
      severity: 'CRITICAL',
      status: 'BLOCKED',
      message: `Blocked project governance action "${actionAttempted}" while simulatedRole="${simulatedCookie}" cookie was active.`,
    });
    throw new GovernanceError(
      'SIMULATED_ROLE_FORBIDDEN',
      'Simulated roles are strictly prohibited for Project Reset, Deletion, Archive, and Recovery operations.',
      403
    );
  }

  return actor;
}

async function assertDirectorAssignedToProject(
  actor: VerifiedGovernanceActor,
  projectId: string,
  allowDeletedRecovery: boolean
): Promise<void> {
  if (actor.role !== 'PROJECT_DIRECTOR') {
    await emitGovernanceSocEvent({
      actor,
      projectId,
      actionAttempted: 'CREATE_PROJECT_LIFECYCLE_REQUEST',
      threatType: 'UNAUTHORIZED_PROJECT_RESET_REQUEST',
      severity: 'HIGH',
      status: 'BLOCKED',
      message: `Role "${actor.role}" attempted to initiate a Project Lifecycle Governance request; only an assigned PROJECT_DIRECTOR may initiate.`,
    });
    throw new GovernanceError(
      'DIRECTOR_ROLE_REQUIRED',
      'Only an actual authenticated PROJECT_DIRECTOR with an active assignment on the selected project may initiate this request.',
      403
    );
  }

  const hasActiveAssignment = await withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId },
    async () => {
      const a = await prisma.projectUserAssignment.findUnique({
        where: { userId_projectId: { userId: actor.id, projectId } },
      });
      return Boolean(
        a &&
          String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE' &&
          ['PROJECT_DIRECTOR', 'DIRECTORS'].includes(a.projectRole)
      );
    }
  );

  if (hasActiveAssignment) return;

  if (allowDeletedRecovery) {
    // Allow original requesting Project Director to request recovery of a deleted project they requested
    const proof = mintSignedRlsProof({
      projectId: PROJECT_DISCOVERY_PROOF_SCOPE,
      userId: actor.id,
      sessionVersion: String(actor.sessionVersion),
    });
    const priorReqs = await prisma.$queryRaw<Array<{ id: string; projectId: string; requestedById: string }>>`
      SELECT id, "projectId", "requestedById"
      FROM public.phase9_list_project_lifecycle_requests(${actor.id}::text, ${String(actor.sessionVersion)}::text, ${proof}::text)
    `;
    if (priorReqs.some((r) => r.projectId === projectId && r.requestedById === actor.id)) {
      return;
    }
  }

  await emitGovernanceSocEvent({
    actor,
    projectId,
    actionAttempted: 'CROSS_PROJECT_RESET_REQUEST',
    threatType: 'CROSS_PROJECT_ACCESS_ATTEMPT',
    severity: 'CRITICAL',
    status: 'BLOCKED',
    message: `PROJECT_DIRECTOR ${actor.email} attempted to initiate a governance request on unassigned project ${projectId}.`,
  });
  throw new GovernanceError(
    'UNASSIGNED_PROJECT_DIRECTOR',
    'You do not hold an active PROJECT_DIRECTOR assignment on the selected project.',
    403
  );
}

async function notifyUsers(userIds: string[], userRole: string, message: string) {
  if (!userIds.length) return;
  try {
    await prisma.aINotification.createMany({
      data: userIds.map((userId) => ({
        userId,
        userRole,
        message,
        moduleName: 'SYSTEM_SETTINGS',
        isRead: false,
      })),
    });
  } catch (err) {
    console.warn('Governance notification write skipped:', err instanceof Error ? err.message : 'unknown');
  }
}

export async function getGovernanceWorkspaceContext() {
  const actor = await resolveVerifiedGovernanceActor('VIEW_PROJECT_GOVERNANCE');
  if (actor.role !== 'PROJECT_DIRECTOR' && actor.role !== 'SUPER_ADMIN') {
    await emitGovernanceSocEvent({
      actor,
      actionAttempted: 'VIEW_PROJECT_GOVERNANCE',
      threatType: 'UNAUTHORIZED_MODULE_ACCESS',
      severity: 'HIGH',
      status: 'BLOCKED',
      message: `Unauthorized role "${actor.role}" attempted to access Project Reset & Deletion Management.`,
    });
    throw new GovernanceError(
      'GOVERNANCE_ACCESS_DENIED',
      'Project Reset, Deletion, and Recovery Management is restricted to assigned Project Directors and Super Administrators.',
      403
    );
  }

  const proof = mintSignedRlsProof({
    projectId: PROJECT_DISCOVERY_PROOF_SCOPE,
    userId: actor.id,
    sessionVersion: String(actor.sessionVersion),
  });

  const [discovered, requests, snapshots] = await Promise.all([
    listAuthorizedProjects(
      prisma,
      { userId: actor.id, sessionVersion: actor.sessionVersion },
      {
        fetchById: async (pid) => {
          const p = await prisma.project.findUnique({
            where: { id: pid },
            select: {
              id: true,
              name: true,
              status: true,
              contractAmount: true,
              uboqGovernanceEnabled: true,
              companyId: true,
              company: { select: { id: true, code: true, legalName: true } },
              userAssignments: {
                where: { userId: actor.id, assignmentStatus: { in: ['active', 'ACTIVE'] } },
                select: { projectRole: true, accessLevel: true },
              },
            },
          });
          if (!p) return null;
          if (actor.role === 'PROJECT_DIRECTOR') {
            const hasDirRole = p.userAssignments.some((a) => ['PROJECT_DIRECTOR', 'DIRECTORS'].includes(a.projectRole));
            if (!hasDirRole) return null;
          }
          return {
            id: p.id,
            name: p.name,
            status: p.status,
            contractAmount: p.contractAmount,
            uboqGovernanceEnabled: p.uboqGovernanceEnabled,
            companyId: p.companyId ?? null,
            companyCode: p.company?.code ?? null,
            companyName: p.company?.legalName ?? null,
          };
        },
        fetchAllNonRls: async (isGlobalAdmin) => {
          const rows = await prisma.project.findMany({
            where: isGlobalAdmin
              ? {}
              : {
                  userAssignments: {
                    some: {
                      userId: actor.id,
                      assignmentStatus: { in: ['active', 'ACTIVE'] },
                      projectRole: { in: ['PROJECT_DIRECTOR', 'DIRECTORS'] },
                    },
                  },
                },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              name: true,
              status: true,
              contractAmount: true,
              uboqGovernanceEnabled: true,
              companyId: true,
              company: { select: { id: true, code: true, legalName: true } },
            },
          });
          return rows.map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            contractAmount: p.contractAmount,
            uboqGovernanceEnabled: p.uboqGovernanceEnabled,
            companyId: p.companyId ?? null,
            companyCode: p.company?.code ?? null,
            companyName: p.company?.legalName ?? null,
          }));
        },
      }
    ),
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM public.phase9_list_project_lifecycle_requests(
        ${actor.id}::text, ${String(actor.sessionVersion)}::text, ${proof}::text
      )
    `,
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM public.phase9_list_project_recovery_snapshots(
        ${actor.id}::text, ${String(actor.sessionVersion)}::text, ${proof}::text, NULL::text
      )
    `,
  ]);

  return {
    actor: { id: actor.id, name: actor.name, email: actor.email, role: actor.role },
    environment: getEffectiveEnvironmentName(),
    projects: discovered.projects,
    requests,
    snapshots,
  };
}

import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';

function assertSingleConcreteProjectId(projectId: string | null | undefined, actionLabel: string): string {
  const clean = String(projectId || '').trim();
  if (!clean || isConsolidatedScopeValue(clean) || clean.includes(',')) {
    throw new GovernanceError(
      'CONSOLIDATED_SCOPE_NOT_ALLOWED_FOR_GOVERNANCE',
      `${actionLabel} cannot execute on consolidated ALL or bulk project scope. Select one specific authorized project.`,
      400
    );
  }
  return clean;
}

export async function assessProjectGovernanceImpact(params: {
  projectId: string;
  operationType: ProjectGovernanceOperation;
  targetRecoverySnapshotId?: string | null;
}) {
  assertSingleConcreteProjectId(params.projectId, 'Impact assessment');
  if (!ALLOWED_OPERATIONS.includes(params.operationType)) {
    throw new GovernanceError('INVALID_OPERATION', 'Unsupported governance operation type.', 400);
  }
  const actor = await resolveVerifiedGovernanceActor('ASSESS_PROJECT_IMPACT', params.projectId);
  if (actor.role === 'PROJECT_DIRECTOR') {
    await assertDirectorAssignedToProject(actor, params.projectId, params.operationType === 'RECOVER_PROJECT');
  } else if (actor.role !== 'SUPER_ADMIN') {
    await emitGovernanceSocEvent({
      actor,
      projectId: params.projectId,
      actionAttempted: 'ASSESS_PROJECT_IMPACT',
      threatType: 'UNAUTHORIZED_ACTION',
      severity: 'HIGH',
      status: 'BLOCKED',
      message: `Unauthorized role "${actor.role}" attempted impact assessment on project ${params.projectId}.`,
    });
    throw new GovernanceError('FORBIDDEN', 'Only assigned Project Directors or Super Administrators may run impact assessments.', 403);
  }

  return computeProjectImpactAssessment({
    projectId: params.projectId,
    operationType: params.operationType,
    actorUserId: actor.id,
    actorSessionVersion: actor.sessionVersion,
    targetRecoverySnapshotId: params.targetRecoverySnapshotId,
  });
}

export async function createOrResubmitLifecycleRequest(params: {
  requestId?: string;
  projectId: string;
  operationType: ProjectGovernanceOperation;
  reasonCategory: ProjectGovernanceReasonCategory;
  justification: string;
  supportingDocumentIds?: string[];
  targetRecoverySnapshotId?: string | null;
}) {
  assertSingleConcreteProjectId(params.projectId, 'Project reset/deletion request');
  if (!ALLOWED_OPERATIONS.includes(params.operationType)) {
    throw new GovernanceError('INVALID_OPERATION', 'Unsupported project lifecycle operation.', 400);
  }
  if (!ALLOWED_REASON_CATEGORIES.includes(params.reasonCategory)) {
    throw new GovernanceError('INVALID_REASON_CATEGORY', 'Please select a valid approved reason category.', 400);
  }
  const cleanJustification = String(params.justification || '').trim();
  if (cleanJustification.length < 25) {
    throw new GovernanceError(
      'INSUFFICIENT_JUSTIFICATION',
      'Detailed justification is required (at least 25 characters explaining why this project operation is necessary).',
      400
    );
  }

  const actor = await resolveVerifiedGovernanceActor('CREATE_PROJECT_LIFECYCLE_REQUEST', params.projectId);
  await assertDirectorAssignedToProject(actor, params.projectId, params.operationType === 'RECOVER_PROJECT');

  const impact = await computeProjectImpactAssessment({
    projectId: params.projectId,
    operationType: params.operationType,
    actorUserId: actor.id,
    actorSessionVersion: actor.sessionVersion,
    targetRecoverySnapshotId: params.targetRecoverySnapshotId,
  });

  const cleanDocs = Array.isArray(params.supportingDocumentIds)
    ? params.supportingDocumentIds.map((d) => String(d).trim()).filter(Boolean).slice(0, 20)
    : [];

  // G-09: Reject foreign-project document IDs referenced in supportingDocumentIds via boolean SECURITY DEFINER helper
  if (cleanDocs.length > 0) {
    const foreignRows = await prisma.$queryRaw<Array<{ has_foreign: boolean }>>`
      SELECT public.phase9_has_foreign_supporting_doc(${params.projectId}::text, ${cleanDocs}::text[]) AS has_foreign
    `;
    if (foreignRows[0]?.has_foreign === true) {
      await emitGovernanceSocEvent({
        actor,
        projectId: params.projectId,
        actionAttempted: 'CREATE_REQUEST_FOREIGN_SUPPORTING_DOC',
        threatType: 'CROSS_PROJECT_DOCUMENT_REFERENCE',
        severity: 'HIGH',
        status: 'BLOCKED',
        message: `Rejected supportingDocumentIds referencing document(s) owned by another project.`,
      });
      throw new GovernanceError(
        'FOREIGN_SUPPORTING_DOCUMENT_DENIED',
        'One or more supporting document IDs belong to a different project and cannot be attached.',
        403
      );
    }
  }

  const saved = await withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId: params.projectId },
    async () => {
      if (params.requestId) {
        const existing = await prisma.projectLifecycleRequest.findUnique({ where: { id: params.requestId } });
        if (!existing || existing.projectId !== params.projectId || existing.requestedById !== actor.id) {
          throw new GovernanceError('REQUEST_NOT_FOUND', 'Governance request not found for resubmission.', 404);
        }
        if (existing.status !== 'RETURNED_FOR_CLARIFICATION') {
          throw new GovernanceError('INVALID_STATE', 'Only requests returned for clarification may be resubmitted.', 409);
        }
        const updated = await prisma.projectLifecycleRequest.update({
          where: { id: existing.id },
          data: {
            reasonCategory: params.reasonCategory,
            justification: cleanJustification,
            supportingDocumentIds: cleanDocs,
            status: 'PENDING_APPROVAL',
            requestVersion: { increment: 1 },
            impactManifestJson: impact as unknown as object,
            impactManifestHash: impact.manifestHash,
            blockingDependenciesJson: impact.blockingDependencies as unknown as object[],
            eligibleForExecution: impact.eligibleForExecution,
            targetRecoverySnapshotId: params.targetRecoverySnapshotId ?? null,
            reviewDecision: null,
            reviewComment: null,
            reviewedById: null,
            reviewedByName: null,
            reviewedAt: null,
          },
        });
        await prisma.auditLog.create({
          data: {
            userId: actor.id,
            userRole: actor.role,
            moduleName: 'SYSTEM_SETTINGS',
            transactionId: updated.id,
            actionType: 'PROJECT_LIFECYCLE_REQUEST_RESUBMITTED',
            oldValue: existing.status,
            newValue: JSON.stringify({ requestRef: updated.requestRef, version: updated.requestVersion, manifestHash: impact.manifestHash }),
            remarks: `Project Director resubmitted ${updated.operationType} request ${updated.requestRef} for ${impact.projectName}`,
          },
        });
        return updated;
      }

      const id = `plr_${crypto.randomBytes(10).toString('hex')}`;
      const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const requestRef = `PLR-${datePart}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const created = await prisma.projectLifecycleRequest.create({
        data: {
          id,
          requestRef,
          projectId: params.projectId,
          projectNameSnapshot: impact.projectName,
          environmentSnapshot: impact.environment,
          operationType: params.operationType,
          status: 'PENDING_APPROVAL',
          reasonCategory: params.reasonCategory,
          justification: cleanJustification,
          supportingDocumentIds: cleanDocs,
          requestedById: actor.id,
          requestedByName: actor.name,
          requestedByRole: 'PROJECT_DIRECTOR',
          requestVersion: 1,
          impactManifestJson: impact as unknown as object,
          impactManifestHash: impact.manifestHash,
          blockingDependenciesJson: impact.blockingDependencies as unknown as object[],
          eligibleForExecution: impact.eligibleForExecution,
          targetRecoverySnapshotId: params.targetRecoverySnapshotId ?? null,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: actor.id,
          userRole: actor.role,
          moduleName: 'SYSTEM_SETTINGS',
          transactionId: created.id,
          actionType: 'PROJECT_LIFECYCLE_REQUEST_CREATED',
          newValue: JSON.stringify({
            requestRef: created.requestRef,
            projectId: params.projectId,
            operationType: params.operationType,
            reasonCategory: params.reasonCategory,
            manifestHash: impact.manifestHash,
            eligibleForExecution: impact.eligibleForExecution,
          }),
          remarks: `Project Director ${actor.name} submitted ${params.operationType} request ${created.requestRef} for project ${impact.projectName}`,
        },
      });

      return created;
    }
  );

  // Notify active SUPER_ADMIN reviewers via existing AINotification table
  const superAdmins = await prisma.user.findMany({
    where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
    select: { id: true },
  });
  await notifyUsers(
    superAdmins.map((u) => u.id).filter((uid) => uid !== actor.id),
    'SUPER_ADMIN',
    `Project Governance Request ${saved.requestRef} (${saved.operationType}) submitted by ${actor.name} for project "${impact.projectName}" requires Super Administrator review.`
  );

  revalidatePath('/settings');
  return { request: saved, impact };
}

export async function cancelLifecycleRequest(params: {
  requestId: string;
  projectId: string;
  reason?: string;
}) {
  const actor = await resolveVerifiedGovernanceActor('CANCEL_PROJECT_LIFECYCLE_REQUEST', params.projectId);
  if (actor.role !== 'PROJECT_DIRECTOR' && actor.role !== 'SUPER_ADMIN') {
    throw new GovernanceError('FORBIDDEN', 'Unauthorized to cancel governance request.', 403);
  }

  return withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId: params.projectId },
    async () => {
      const existing = await prisma.projectLifecycleRequest.findUnique({ where: { id: params.requestId } });
      if (!existing || existing.projectId !== params.projectId) {
        throw new GovernanceError('REQUEST_NOT_FOUND', 'Governance request not found.', 404);
      }
      if (actor.role === 'PROJECT_DIRECTOR' && existing.requestedById !== actor.id) {
        throw new GovernanceError('FORBIDDEN', 'Only the initiating Project Director or a Super Administrator may cancel this request.', 403);
      }
      if (!['PENDING_APPROVAL', 'RETURNED_FOR_CLARIFICATION'].includes(existing.status)) {
        throw new GovernanceError('CANNOT_CANCEL_STATE', `Request in status ${existing.status} can no longer be cancelled.`, 409);
      }
      const cancelled = await prisma.projectLifecycleRequest.update({
        where: { id: existing.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: actor.id,
          reviewComment: params.reason ? String(params.reason).trim() : existing.reviewComment,
        },
      });
      await prisma.auditLog.create({
        data: {
          userId: actor.id,
          userRole: actor.role,
          moduleName: 'SYSTEM_SETTINGS',
          transactionId: cancelled.id,
          actionType: 'PROJECT_LIFECYCLE_REQUEST_CANCELLED',
          oldValue: existing.status,
          newValue: 'CANCELLED',
          remarks: `Governance request ${cancelled.requestRef} cancelled prior to execution.`,
        },
      });
      revalidatePath('/settings');
      return cancelled;
    }
  );
}

export async function reviewOrExecuteLifecycleRequest(
  params: {
    requestId: string;
    projectId: string;
    decision: 'APPROVE_EXECUTE' | 'REJECT' | 'RETURN';
    reviewComment?: string;
    stepUpPassword?: string;
    confirmationPhrase?: string;
    expectedManifestHash?: string;
    idempotencyKey?: string;
  },
  vaultTransportOverride?: RecoveryVaultTransport
) {
  assertSingleConcreteProjectId(params.projectId, 'Governance review/execution');
  const actor = await resolveVerifiedGovernanceActor(`REVIEW_${params.decision}`, params.projectId);
  if (actor.role !== 'SUPER_ADMIN') {
    await emitGovernanceSocEvent({
      actor,
      projectId: params.projectId,
      actionAttempted: `REVIEW_${params.decision}`,
      threatType: 'UNAUTHORIZED_SUPER_ADMIN_APPROVAL_ATTEMPT',
      severity: 'CRITICAL',
      status: 'BLOCKED',
      resourceId: params.requestId,
      message: `Non-SUPER_ADMIN (${actor.role}) attempted "${params.decision}" on governance request ${params.requestId}.`,
    });
    throw new GovernanceError(
      'SUPER_ADMIN_REQUIRED',
      'Only an actual authenticated SUPER_ADMIN may approve, reject, or return project reset/deletion requests.',
      403
    );
  }

  return withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId: params.projectId },
    async () => {
      const reqRow = await prisma.projectLifecycleRequest.findUnique({ where: { id: params.requestId } });
      if (!reqRow || reqRow.projectId !== params.projectId) {
        throw new GovernanceError('REQUEST_NOT_FOUND', 'Governance request not found for the specified project.', 404);
      }

      // Strict Dual-Control: SUPER_ADMIN cannot review/approve their own request
      if (reqRow.requestedById === actor.id) {
        await emitGovernanceSocEvent({
          actor,
          projectId: params.projectId,
          actionAttempted: params.decision,
          threatType: 'SELF_APPROVAL_GOVERNANCE_ATTEMPT',
          severity: 'CRITICAL',
          status: 'BLOCKED',
          resourceId: reqRow.id,
          message: `Blocked self-approval attempt by ${actor.email} on request ${reqRow.requestRef}.`,
        });
        throw new GovernanceError(
          'SELF_APPROVAL_DENIED',
          'Self-approval is strictly prohibited. A separate SUPER_ADMIN must review and approve the Project Director request.',
          403
        );
      }

      // Idempotent replay check for APPROVE_EXECUTE
      if (params.decision === 'APPROVE_EXECUTE' && params.idempotencyKey) {
        const dup = await prisma.projectLifecycleRequest.findUnique({
          where: { idempotencyKey: params.idempotencyKey },
        });
        if (dup) {
          if (dup.id === reqRow.id && dup.status === 'COMPLETED') {
            return { status: 'IDEMPOTENT_REPLAY', request: dup, receipt: dup.executionReceiptJson };
          }
          throw new GovernanceError('IDEMPOTENCY_CONFLICT', 'This idempotency key was already consumed by another execution.', 409);
        }
      }

      if (reqRow.status !== 'PENDING_APPROVAL') {
        throw new GovernanceError(
          'INVALID_REQUEST_STATUS',
          `Request ${reqRow.requestRef} is in status ${reqRow.status} and cannot be processed as ${params.decision}.`,
          409
        );
      }

      // --- REJECT OR RETURN FOR CLARIFICATION ---
      if (params.decision === 'REJECT' || params.decision === 'RETURN') {
        const cleanComment = String(params.reviewComment || '').trim();
        if (cleanComment.length < 10) {
          throw new GovernanceError(
            'REVIEW_REASON_REQUIRED',
            'A clear reason (at least 10 characters) is required when rejecting or returning a request.',
            400
          );
        }
        const nextStatus = params.decision === 'REJECT' ? 'REJECTED' : 'RETURNED_FOR_CLARIFICATION';
        const updated = await prisma.projectLifecycleRequest.update({
          where: { id: reqRow.id },
          data: {
            status: nextStatus,
            reviewedById: actor.id,
            reviewedByName: actor.name,
            reviewedAt: new Date(),
            reviewDecision: params.decision,
            reviewComment: cleanComment,
          },
        });
        await prisma.auditLog.create({
          data: {
            userId: actor.id,
            userRole: actor.role,
            moduleName: 'SYSTEM_SETTINGS',
            transactionId: updated.id,
            actionType: params.decision === 'REJECT' ? 'PROJECT_LIFECYCLE_REQUEST_REJECTED' : 'PROJECT_LIFECYCLE_REQUEST_RETURNED',
            oldValue: 'PENDING_APPROVAL',
            newValue: nextStatus,
            remarks: `${actor.name} ${params.decision === 'REJECT' ? 'rejected' : 'returned'} ${updated.requestRef}: ${cleanComment}`,
          },
        });
        await notifyUsers(
          [reqRow.requestedById],
          'PROJECT_DIRECTOR',
          `Your governance request ${reqRow.requestRef} (${reqRow.operationType}) was ${params.decision === 'REJECT' ? 'REJECTED' : 'RETURNED FOR CLARIFICATION'} by ${actor.name}: ${cleanComment}`
        );
        revalidatePath('/settings');
        return { status: nextStatus, request: updated };
      }

      // --- APPROVE AND EXECUTE ---
      // 1. Step-Up Password Authentication with per-actor rate-limit cooldown (G-08)
      const recentStepUpFailures = await prisma.securityEvent.count({
        where: {
          userId: actor.id,
          threatType: 'GOVERNANCE_STEPUP_AUTH_FAILED',
          timestamp: { gte: new Date(Date.now() - 15 * 60 * 1000) },
        },
      });
      if (recentStepUpFailures >= 5) {
        throw new GovernanceError(
          'STEP_UP_RATE_LIMITED',
          'Too many failed step-up authentication attempts. Please wait 15 minutes before retrying.',
          429
        );
      }

      const stepUpPassword = String(params.stepUpPassword || '');
      if (!stepUpPassword || !actor.passwordHash || !(await bcrypt.compare(stepUpPassword, actor.passwordHash))) {
        await emitGovernanceSocEvent({
          actor,
          projectId: params.projectId,
          actionAttempted: 'APPROVE_EXECUTE_STEPUP',
          threatType: 'GOVERNANCE_STEPUP_AUTH_FAILED',
          severity: 'HIGH',
          status: 'BLOCKED',
          resourceId: reqRow.id,
          message: `Step-up password verification failed for ${actor.email} on request ${reqRow.requestRef}.`,
        });
        throw new GovernanceError(
          'STEP_UP_AUTH_FAILED',
          'Step-up password authentication failed. Re-enter your current SUPER_ADMIN password to authorize execution.',
          403
        );
      }

      // 2. Explicit Project-Specific Confirmation Phrase & Mandatory 64-hex Manifest Hash (G-05)
      const expectedPhrase = expectedConfirmationPhrase(
        reqRow.operationType as ProjectGovernanceOperation,
        reqRow.projectNameSnapshot
      );
      if (String(params.confirmationPhrase || '').trim() !== expectedPhrase) {
        throw new GovernanceError(
          'INVALID_CONFIRMATION_PHRASE',
          `Confirmation phrase mismatch. Type exactly: "${expectedPhrase}".`,
          400
        );
      }

      const expectedManifestHash = String(params.expectedManifestHash || '').trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(expectedManifestHash)) {
        throw new GovernanceError(
          'MANIFEST_HASH_REQUIRED',
          'A valid 64-hex expectedManifestHash binding the reviewed impact assessment is required for execution.',
          400
        );
      }

      const idempotencyKey = String(params.idempotencyKey || '').trim();
      if (!idempotencyKey || idempotencyKey.length < 8) {
        throw new GovernanceError('IDEMPOTENCY_KEY_REQUIRED', 'A unique idempotencyKey is required for governed execution.', 400);
      }

      // 3. Recompute Live Impact Assessment & Strictly Invalidate Stale Approvals -> RETURNED_FOR_CLARIFICATION (G-05)
      const liveImpact = await computeProjectImpactAssessment({
        projectId: reqRow.projectId,
        operationType: reqRow.operationType as ProjectGovernanceOperation,
        actorUserId: actor.id,
        actorSessionVersion: actor.sessionVersion,
        targetRecoverySnapshotId: reqRow.targetRecoverySnapshotId,
      });

      if (
        liveImpact.manifestHash !== reqRow.impactManifestHash ||
        liveImpact.manifestHash !== expectedManifestHash
      ) {
        const staleReason =
          'Stale impact manifest invalidated because project records changed prior to execution. Project Director must review the updated impact and explicitly resubmit.';
        await prisma.projectLifecycleRequest.update({
          where: { id: reqRow.id },
          data: {
            status: 'RETURNED_FOR_CLARIFICATION',
            reviewedById: actor.id,
            reviewedByName: actor.name,
            reviewedAt: new Date(),
            reviewDecision: 'RETURN',
            reviewComment: staleReason,
            impactManifestJson: liveImpact as unknown as object,
            impactManifestHash: liveImpact.manifestHash,
            blockingDependenciesJson: liveImpact.blockingDependencies as unknown as object[],
            eligibleForExecution: liveImpact.eligibleForExecution,
          },
        });
        await emitGovernanceSocEvent({
          actor,
          projectId: reqRow.projectId,
          actionAttempted: 'APPROVE_EXECUTE_STALE_MANIFEST',
          threatType: 'STALE_APPROVAL_SCOPE_REJECTED',
          severity: 'MEDIUM',
          status: 'BLOCKED',
          resourceId: reqRow.id,
          message: `Stale impact manifest rejected on ${reqRow.requestRef}: expected ${expectedManifestHash.slice(0, 12)}, stored ${reqRow.impactManifestHash.slice(0, 12)}, live ${liveImpact.manifestHash.slice(0, 12)}. Returned to Project Director for re-confirmation.`,
        });
        await notifyUsers(
          [reqRow.requestedById],
          'PROJECT_DIRECTOR',
          `Governance request ${reqRow.requestRef} was automatically returned because project data changed before execution. Please review the updated impact assessment and resubmit.`
        );
        throw new GovernanceError(
          'STALE_IMPACT_MANIFEST',
          'Project records changed since this request was reviewed. Request has been returned to the Project Director for explicit re-review and resubmission.',
          409,
          { refreshedImpact: liveImpact, returnedForClarification: true }
        );
      }

      if (!liveImpact.eligibleForExecution) {
        throw new GovernanceError(
          'BLOCKING_DEPENDENCIES_EXIST',
          'Execution blocked due to unresolved blocking dependencies or protected records.',
          409,
          {
            blockingDependencies: liveImpact.blockingDependencies,
            recommendedAlternative: liveImpact.recommendedAlternative,
          }
        );
      }

      // 4. Acquire Single-Flight Concurrency Lock (status -> APPROVED_EXECUTING, partial unique index enforced by DB!)
      let lockAcquiredCount = 0;
      try {
        const upd = await prisma.projectLifecycleRequest.updateMany({
          where: {
            id: reqRow.id,
            projectId: reqRow.projectId,
            status: 'PENDING_APPROVAL',
            impactManifestHash: liveImpact.manifestHash,
          },
          data: {
            status: 'APPROVED_EXECUTING',
            reviewedById: actor.id,
            reviewedByName: actor.name,
            reviewedAt: new Date(),
            reviewDecision: 'APPROVE_EXECUTE',
            reviewComment: params.reviewComment ? String(params.reviewComment).trim() : null,
            idempotencyKey,
          },
        });
        lockAcquiredCount = upd.count;
      } catch (err: any) {
        if (err?.code === 'P2002' || String(err?.message || '').includes('uq_plr_active_execution_per_project')) {
          throw new GovernanceError(
            'CONCURRENT_EXECUTION_IN_PROGRESS',
            'Another governed maintenance operation is already executing on this project.',
            409
          );
        }
        throw err;
      }

      if (lockAcquiredCount !== 1) {
        throw new GovernanceError(
          'CONCURRENT_STATE_CHANGE',
          'Request state changed concurrently before execution could start.',
          409
        );
      }

      // 5. Execute Encrypted Backup + Verification + Governed DB RPC (truthful failure reporting!)
      let createdSnapshotId: string | null = null;
      try {
        let rpcReceipt: unknown;

        if (reqRow.operationType === 'RECOVER_PROJECT') {
          const snapId = reqRow.targetRecoverySnapshotId;
          if (!snapId) {
            throw new GovernanceError('MISSING_RECOVERY_SNAPSHOT', 'Recovery snapshot ID is missing.', 400);
          }
          const snap = await prisma.projectRecoverySnapshot.findUnique({ where: { id: snapId } });
          if (!snap || snap.projectId !== reqRow.projectId) {
            throw new GovernanceError('RECOVERY_SNAPSHOT_NOT_FOUND', 'Recovery snapshot not found for this project.', 404);
          }
          const { rawJsonText } = await readAndVerifyRecoverySnapshotRaw(
            {
              projectId: reqRow.projectId,
              snapshotId: snap.id,
              storageUri: snap.storageUri,
              expectedSha256: snap.plaintextSha256,
            },
            vaultTransportOverride
          );
          const rows = await prisma.$transaction(
            (tx) => tx.$queryRaw<Array<{ res: unknown }>>`
              SELECT public.phase9_execute_project_recovery(
                ${reqRow.id}::text,
                ${reqRow.projectId}::text,
                ${snap.id}::text,
                ${rawJsonText}::text,
                ${liveImpact.manifestHash}::text
              ) AS res
            `,
            { maxWait: 15000, timeout: 60000 }
          );
          rpcReceipt = rows[0]?.res;
          createdSnapshotId = snap.id;
        } else {
          // Export deterministic project backup payload via DB RPC inside signed RLS transaction
          const expRows = await prisma.$transaction(
            (tx) => tx.$queryRaw<Array<{ payload: unknown }>>`
              SELECT public.phase9_export_project_recovery_payload(
                ${reqRow.id}::text,
                ${reqRow.projectId}::text,
                ${reqRow.operationType}::text
              ) AS payload
            `,
            { maxWait: 15000, timeout: 60000 }
          );
          const backupPayload = expRows[0]?.payload;
          if (!backupPayload) {
            throw new Error('RECOVERY_BACKUP_EXPORT_EMPTY');
          }

          // Encrypt, store privately, read back, decrypt, and verify exact SHA-256 BEFORE any destructive SQL!
          const snapshotId = `prs_${crypto.randomBytes(10).toString('hex')}`;
          const vaultReceipt = await writeAndVerifyRecoverySnapshot(
            {
              projectId: reqRow.projectId,
              snapshotId,
              payload: backupPayload,
            },
            vaultTransportOverride
          );

          await prisma.projectRecoverySnapshot.create({
            data: {
              id: snapshotId,
              projectId: reqRow.projectId,
              projectNameSnapshot: reqRow.projectNameSnapshot,
              requestId: reqRow.id,
              operationType: reqRow.operationType,
              environment: vaultReceipt.environment,
              storageUri: vaultReceipt.storageUri,
              plaintextSha256: vaultReceipt.plaintextSha256,
              verifiedReadBackSha256: vaultReceipt.verifiedReadBackSha256,
              byteSize: vaultReceipt.byteSize,
              manifestSummaryJson: {
                manifestHash: liveImpact.manifestHash,
                counts: liveImpact.counts,
                documentHashes: liveImpact.documentHashes,
              } as unknown as object,
              createdById: actor.id,
              verifiedAt: new Date(),
            },
          });
          createdSnapshotId = snapshotId;

          // Execute the exact approved project-scoped maintenance RPC inside signed RLS transaction
          if (reqRow.operationType === 'RESET_TRANSACTIONS') {
            const rows = await prisma.$transaction(
              (tx) => tx.$queryRaw<Array<{ res: unknown }>>`
                SELECT public.phase9_execute_project_transaction_reset(
                  ${reqRow.id}::text,
                  ${reqRow.projectId}::text,
                  ${liveImpact.manifestHash}::text,
                  ${snapshotId}::text
                ) AS res
              `,
              { maxWait: 15000, timeout: 60000 }
            );
            rpcReceipt = rows[0]?.res;
          } else if (reqRow.operationType === 'DELETE_PROJECT') {
            const rows = await prisma.$transaction(
              (tx) => tx.$queryRaw<Array<{ res: unknown }>>`
                SELECT public.phase9_execute_project_delete(
                  ${reqRow.id}::text,
                  ${reqRow.projectId}::text,
                  ${liveImpact.manifestHash}::text,
                  ${snapshotId}::text
                ) AS res
              `,
              { maxWait: 15000, timeout: 60000 }
            );
            rpcReceipt = rows[0]?.res;
          } else if (reqRow.operationType === 'ARCHIVE_PROJECT') {
            const rows = await prisma.$transaction(
              (tx) => tx.$queryRaw<Array<{ res: unknown }>>`
                SELECT public.phase9_execute_project_archive(
                  ${reqRow.id}::text,
                  ${reqRow.projectId}::text,
                  ${liveImpact.manifestHash}::text,
                  ${snapshotId}::text
                ) AS res
              `,
              { maxWait: 15000, timeout: 60000 }
            );
            rpcReceipt = rows[0]?.res;
          }
        }

        const completed = await prisma.projectLifecycleRequest.update({
          where: { id: reqRow.id },
          data: {
            status: 'COMPLETED',
            backupSnapshotId: createdSnapshotId,
            executionReceiptJson: rpcReceipt as object,
            completedAt: new Date(),
          },
        });

        await emitGovernanceSocEvent({
          actor,
          projectId: reqRow.projectId,
          actionAttempted: reqRow.operationType,
          threatType: 'GOVERNED_DESTRUCTIVE_MAINTENANCE_EXECUTED',
          severity: 'MEDIUM',
          status: 'ALLOWED',
          resourceId: reqRow.id,
          message: `Completed governed ${reqRow.operationType} on project ${reqRow.projectNameSnapshot} (req=${reqRow.requestRef}, backup=${createdSnapshotId}).`,
        });

        await notifyUsers(
          [reqRow.requestedById],
          'PROJECT_DIRECTOR',
          `Your governance request ${reqRow.requestRef} (${reqRow.operationType}) for project "${reqRow.projectNameSnapshot}" was approved and completed by ${actor.name}. Verified recovery snapshot: ${createdSnapshotId}.`
        );

        revalidatePath('/', 'layout');
        return { status: 'COMPLETED', request: completed, backupSnapshotId: createdSnapshotId, receipt: rpcReceipt };
      } catch (execErr: any) {
        const failureMsg = String(execErr?.message || 'Execution failed');
        await prisma.projectLifecycleRequest.update({
          where: { id: reqRow.id },
          data: {
            status: 'FAILED_RECOVERY_REQUIRED',
            backupSnapshotId: createdSnapshotId,
            failureDetails: failureMsg.slice(0, 1500),
          },
        });
        await emitGovernanceSocEvent({
          actor,
          projectId: reqRow.projectId,
          actionAttempted: reqRow.operationType,
          threatType: 'GOVERNED_MAINTENANCE_EXECUTION_FAILED',
          severity: 'HIGH',
          status: 'BLOCKED',
          resourceId: reqRow.id,
          message: `Governed ${reqRow.operationType} failed on ${reqRow.requestRef}: ${failureMsg.slice(0, 260)}`,
        });
        if (execErr instanceof GovernanceError) throw execErr;
        throw new GovernanceError(
          failureMsg.includes('RECOVERY_BACKUP') ? 'RECOVERY_BACKUP_VERIFICATION_FAILED' : 'GOVERNED_EXECUTION_FAILED',
          failureMsg,
          failureMsg.includes('INELIGIBLE') || failureMsg.includes('BLOCKER') || failureMsg.includes('CONFLICT') ? 409 : 500,
          { backupSnapshotId: createdSnapshotId }
        );
      }
    }
  );
}
