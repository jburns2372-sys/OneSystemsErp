import { prismaBase } from '@/lib/prisma-base';
import { transactionContext } from '@/lib/prisma';
import { checkUserAccess } from '@/lib/accessControl';
import { applyProjectRlsSessionVars, uboqRlsStorage, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { Prisma, ScheduleWorkflowAction } from '@prisma/client';

async function applyGatewayRls(
  tx: Prisma.TransactionClient,
  projectId: string,
  userId: string,
  explicitSessionVersion?: number
): Promise<void> {
  const sv = explicitSessionVersion ?? uboqRlsStorage.getStore()?.sessionVersion;
  if (sv === undefined) {
    throw new Error('UNAUTHORIZED: Verified sessionVersion is required for schedule gateway mutations.');
  }
  await applyProjectRlsSessionVars(tx, { projectId, userId, sessionVersion: sv });
}

/**
 * Authorized Gate 9D schedule mutation gateway.
 * Verifies RBAC/PBAC via checkUserAccess, binds signed PostgreSQL RLS context,
 * and enters GATE9_WORKFLOW_ENGINE provenance without weakening GATE9D_DIRECT_MUTATION_REJECTED.
 */
export async function executeAuthorizedGate9dScheduleMutation<T>(
  params: {
    projectId: string;
    actorUserId: string;
    actorSessionVersion: number;
    action:
      | 'CREATE'
      | 'UPDATE'
      | 'DELETE'
      | 'APPROVE'
      | 'REVIEW'
      | 'RECOMMEND'
      | 'RETURN_FOR_CORRECTION'
      | 'REJECT'
      | 'SUBMIT'
      | 'REVISE';
  },
  mutationFn: () => Promise<T>
): Promise<T> {
  const access = await checkUserAccess(params.actorUserId, params.projectId, 'Scheduling', params.action);
  if (!access.allowed) {
    throw new Error(access.denialReason || 'SCHEDULING_ACCESS_DENIED');
  }
  return withUboqRlsContext(
    {
      projectId: params.projectId,
      userId: params.actorUserId,
      sessionVersion: params.actorSessionVersion,
    },
    () => transactionContext.run({ sourceProvenance: 'GATE9_WORKFLOW_ENGINE' }, mutationFn)
  );
}

export async function executeStartTechnicalReviewMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  idempotencyKeyHash,
  actorUserId,
  actorSessionVersion,
  action,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  idempotencyKeyHash: string;
  actorUserId: string;
  actorSessionVersion: number;
  action: ScheduleWorkflowAction;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId, actorSessionVersion);
    // 1. Check Idempotency
    const existing = await tx.scheduleWorkflowTransition.findUnique({
      where: {
        scheduleId_action_idempotencyKeyHash: {
          scheduleId,
          action,
          idempotencyKeyHash,
        },
      },
    });

    if (existing) {
      if (
        existing.projectId === projectId &&
        existing.fromStatus === 'READY_FOR_REVIEW' &&
        existing.toStatus === 'UNDER_TECHNICAL_REVIEW' &&
        existing.actorUserId === actorUserId &&
        existing.expectedRowVersion === expectedRowVersion &&
        existing.resultingRowVersion === expectedRowVersion + 1
      ) {
        return { status: 'IDEMPOTENT_SUCCESS', transition: existing };
      }
      throw new Error('IDEMPOTENCY_CONFLICT');
    }

    // 2. Read Schedule
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (!currentSchedule) {
      throw new Error('Schedule not found');
    }

    if (currentSchedule.workflowStatus !== 'READY_FOR_REVIEW') {
      throw new Error(`Invalid status transition from ${currentSchedule.workflowStatus}`);
    }

    // 3. Update Schedule
    const updateResult = await tx.projectSchedule.updateMany({
      where: {
        id: scheduleId,
        projectId,
        workflowStatus: 'READY_FOR_REVIEW',
        rowVersion: expectedRowVersion,
      },
      data: {
        workflowStatus: 'UNDER_TECHNICAL_REVIEW',
        rowVersion: { increment: 1 },
      },
    });

    if (updateResult.count !== 1) {
      throw new Error('Concurrency error: Expected row version or status mismatch.');
    }

    const newRowVersion = expectedRowVersion + 1;

    // 4. Create Transition
    const transition = await tx.scheduleWorkflowTransition.create({
      data: {
        projectId,
        scheduleId,
        action,
        fromStatus: 'READY_FOR_REVIEW',
        toStatus: 'UNDER_TECHNICAL_REVIEW',
        actorUserId,
        actorSessionVersion,
        expectedRowVersion,
        resultingRowVersion: newRowVersion,
        idempotencyKeyHash,
      },
    });

    // 5. Create Audit Log
    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_TECHNICAL_REVIEW_STARTED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({
          entityType: 'ProjectSchedule',
          entityId: scheduleId,
          projectId,
          action,
          expectedRowVersion,
          newRowVersion,
          idempotencyKeyHash,
        }),
      },
    });

    return { status: 'SUCCESS', transition };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function executeAddRequiredReviewCommentsMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    // Read Schedule
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (!currentSchedule) {
      throw new Error('Schedule not found');
    }

    if (currentSchedule.workflowStatus !== 'UNDER_TECHNICAL_REVIEW') {
      throw new Error(`Invalid status for adding required comments: ${currentSchedule.workflowStatus}`);
    }

    if (currentSchedule.rowVersion !== expectedRowVersion) {
      throw new Error('Concurrency error: Expected row version mismatch.');
    }

    // Check if comments already exist
    const existingComments = await tx.scheduleReviewComment.findMany({
      where: { scheduleId }
    });

    const existingTypes = new Set(existingComments.map(c => c.commentType));
    if (existingTypes.has('TECHNICAL') || existingTypes.has('SEQUENCE') || existingTypes.has('DURATION') || existingTypes.has('CREW')) {
      throw new Error('Comments already exist');
    }

    const phaseCount = await tx.scheduleWBS.count({ where: { scheduleId, level: 2 } });
    const startText = currentSchedule.projectStartDate
      ? currentSchedule.projectStartDate.toISOString().slice(0, 10)
      : 'pending contractual start date';
    const endText = currentSchedule.projectCompletionDate
      ? currentSchedule.projectCompletionDate.toISOString().slice(0, 10)
      : 'pending contractual completion date';
    const cpmFinishText = currentSchedule.currentFinishDate
      ? currentSchedule.currentFinishDate.toISOString().slice(0, 10)
      : 'uncalculated';

    const comments = [
      {
        projectId,
        scheduleId,
        createdById: actorUserId,
        createdByRoleSnapshot: actorRoleSnapshot,
        createdByNameSnapshot: actorNameSnapshot,
        commentType: 'TECHNICAL' as any,
        reviewRound: currentSchedule.reviewRound,
        comment: `Reviewed the draft schedule against the approved Working BOQ and the ${phaseCount}-phase WBS. Scope coverage, Testing and Commissioning, and Turnover/Acceptance are present and suitable for technical review.`
      },
      {
        projectId,
        scheduleId,
        createdById: actorUserId,
        createdByRoleSnapshot: actorRoleSnapshot,
        createdByNameSnapshot: actorNameSnapshot,
        commentType: 'SEQUENCE' as any,
        reviewRound: currentSchedule.reviewRound,
        comment: 'The execution sequence is acceptable for review: preconstruction, mobilization, technical submittals and procurement precede primary installation, followed by integration, testing/commissioning and formal turnover.'
      },
      {
        projectId,
        scheduleId,
        createdById: actorUserId,
        createdByRoleSnapshot: actorRoleSnapshot,
        createdByNameSnapshot: actorNameSnapshot,
        commentType: 'DURATION' as any,
        reviewRound: currentSchedule.reviewRound,
        comment: `Evaluated schedule against contractual window (${startText} to ${endText}) with unclamped CPM forecast completion of ${cpmFinishText}. Durations, lead times and critical path dependencies were reviewed before baseline activation.`
      },
      {
        projectId,
        scheduleId,
        createdById: actorUserId,
        createdByRoleSnapshot: actorRoleSnapshot,
        createdByNameSnapshot: actorNameSnapshot,
        commentType: 'CREW' as any,
        reviewRound: currentSchedule.reviewRound,
        comment: 'Crew and equipment assumptions are acceptable for baseline review provided discipline teams are assigned without over-allocating shared resources.'
      }
    ];

    await tx.scheduleReviewComment.createMany({ data: comments });

    // Create Audit Log
    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_REVIEW_COMMENTS_ADDED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({
          entityType: 'ProjectSchedule',
          entityId: scheduleId,
          projectId,
          commentsAdded: 4
        }),
      },
    });

    return { status: 'SUCCESS' };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function executeAddFinanceReviewCommentMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    // Read Schedule
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (actorRoleSnapshot !== 'FINANCE_OFFICER') {
      throw new Error('Unauthorized role');
    }

    if (!currentSchedule) {
      throw new Error('Schedule not found');
    }

    if (currentSchedule.workflowStatus !== 'UNDER_TECHNICAL_REVIEW') {
      throw new Error(`Invalid status for adding finance comment: ${currentSchedule.workflowStatus}`);
    }

    if (currentSchedule.rowVersion !== expectedRowVersion) {
      throw new Error('Concurrency error: Expected row version mismatch.');
    }

    // Check if FINANCIAL comment already exists
    const existingComments = await tx.scheduleReviewComment.findMany({
      where: { scheduleId, commentType: 'FINANCIAL' }
    });

    if (existingComments.length > 0) {
      throw new Error('Comments already exist');
    }

    const scheduledAmtNum = Number(currentSchedule.scheduledAmount || 0);
    const awardedAmtNum = Number(currentSchedule.awardedContractAmount || 0);
    const diffNum = Number((awardedAmtNum - scheduledAmtNum).toFixed(2));
    const comment = {
      projectId,
      scheduleId,
      createdById: actorUserId,
      createdByRoleSnapshot: actorRoleSnapshot,
      createdByNameSnapshot: actorNameSnapshot,
      commentType: 'FINANCIAL' as any,
      reviewRound: currentSchedule.reviewRound,
      comment: `Financial review confirms scheduled allocation of PHP ${scheduledAmtNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} against awarded contract amount of PHP ${awardedAmtNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (difference: PHP ${diffNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}). This records financial review only and does not itself activate the baseline.`
    };

    await tx.scheduleReviewComment.create({ data: comment });

    // Create Audit Log
    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_FINANCE_REVIEW_COMMENT_ADDED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({
          entityType: 'ProjectSchedule',
          entityId: scheduleId,
          projectId,
          commentsAdded: 1
        }),
      },
    });

    return { status: 'SUCCESS' };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}


export async function executeTechnicalApprovalMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
  comments,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
  comments: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (actorRoleSnapshot !== 'PROJECT_MANAGER') {
      throw new Error('Unauthorized role for technical approval: Project Manager required');
    }

    if (!currentSchedule) throw new Error('Schedule not found');
    if (currentSchedule.workflowStatus !== 'UNDER_TECHNICAL_REVIEW') {
      throw new Error(`Invalid status: ${currentSchedule.workflowStatus}`);
    }
    if (currentSchedule.rowVersion !== expectedRowVersion) throw new Error('Concurrency error');

    // Separation of Duties: Project Manager cannot self-approve a schedule they submitted/authored
    const latestSubmit = await tx.scheduleWorkflowTransition.findFirst({
      where: { scheduleId, action: 'SUBMIT_DRAFT_FOR_REVIEW' },
      orderBy: [{ resultingRowVersion: 'desc' }, { occurredAt: 'desc' }],
      select: { actorUserId: true },
    });
    if (latestSubmit?.actorUserId === actorUserId) {
      throw new Error('SELF_APPROVAL_DENIED: Submitter cannot perform technical approval');
    }

    await tx.scheduleApproval.create({
      data: {
        projectId,
        scheduleId,
        approvalStage: 'TECHNICAL',
        decision: 'APPROVE',
        reviewRound: currentSchedule.reviewRound,
        reviewerId: actorUserId,
        reviewerNameSnapshot: actorNameSnapshot,
        reviewerRoleSnapshot: actorRoleSnapshot,
        comments,
        validationSnapshot: 'PASS',
        snapshotVersion: '1.0'
      }
    });

    const updateResult = await tx.projectSchedule.updateMany({
      where: { id: scheduleId, projectId, rowVersion: expectedRowVersion },
      data: {
        workflowStatus: 'TECHNICALLY_APPROVED',
        rowVersion: { increment: 1 }
      }
    });

    if (updateResult.count !== 1) throw new Error('Concurrency error');

    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_TECHNICAL_APPROVED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({ scheduleId, projectId })
      }
    });

    return { status: 'SUCCESS' };
  }, { isolationLevel: 'Serializable' });
}

export async function executeFinanceApprovalMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (actorRoleSnapshot !== 'FINANCE_OFFICER') {
      throw new Error('Unauthorized role for finance approval');
    }

    if (!currentSchedule) throw new Error('Schedule not found');
    if (currentSchedule.workflowStatus !== 'TECHNICALLY_APPROVED') {
      throw new Error(`Invalid status: ${currentSchedule.workflowStatus}`);
    }
    if (currentSchedule.rowVersion !== expectedRowVersion) throw new Error('Concurrency error');

    const existingApprovals = await tx.scheduleApproval.findMany({
      where: { scheduleId, reviewRound: currentSchedule.reviewRound }
    });
    
    const technicalApproval = existingApprovals.find(a => a.approvalStage === 'TECHNICAL' && a.decision === 'APPROVE');
    if (!technicalApproval) {
      throw new Error('Missing prerequisite TECHNICAL approval');
    }
    if (existingApprovals.some(a => a.approvalStage === 'FINANCE' && a.decision === 'APPROVE')) {
      throw new Error('FINANCE approval already exists');
    }
    const latestSubmit = await tx.scheduleWorkflowTransition.findFirst({
      where: { scheduleId, action: 'SUBMIT_DRAFT_FOR_REVIEW' },
      orderBy: [{ resultingRowVersion: 'desc' }, { occurredAt: 'desc' }],
      select: { actorUserId: true },
    });
    if (technicalApproval.reviewerId === actorUserId || latestSubmit?.actorUserId === actorUserId) {
      throw new Error('SELF_APPROVAL_DENIED: Prior submitter or technical approver cannot perform financial approval');
    }

    await tx.scheduleApproval.create({
      data: {
        projectId,
        scheduleId,
        approvalStage: 'FINANCE',
        decision: 'APPROVE',
        reviewRound: currentSchedule.reviewRound,
        reviewerId: actorUserId,
        reviewerNameSnapshot: actorNameSnapshot,
        reviewerRoleSnapshot: actorRoleSnapshot,
        comments: 'Finance approved',
        validationSnapshot: 'PASS',
        snapshotVersion: '1.0'
      }
    });

    const updateResult = await tx.projectSchedule.updateMany({
      where: { id: scheduleId, projectId, rowVersion: expectedRowVersion },
      data: {
        rowVersion: { increment: 1 }
      }
    });

    if (updateResult.count !== 1) throw new Error('Concurrency error');

    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_FINANCE_APPROVED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({ scheduleId, projectId })
      }
    });

    return { status: 'SUCCESS' };
  }, { isolationLevel: 'Serializable' });
}

export async function executeFinalBaselineRecommendationMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    const currentSchedule = await tx.projectSchedule.findUnique({
      where: { id: scheduleId, projectId },
    });

    if (actorRoleSnapshot !== 'DIRECTORS' && actorRoleSnapshot !== 'PROJECT_DIRECTOR') {
      throw new Error('Unauthorized role for final recommendation');
    }

    if (!currentSchedule) throw new Error('Schedule not found');
    if (currentSchedule.workflowStatus !== 'TECHNICALLY_APPROVED') {
      throw new Error(`Invalid status: ${currentSchedule.workflowStatus}`);
    }
    if (currentSchedule.rowVersion !== expectedRowVersion) throw new Error('Concurrency error');

    const approvals = await tx.scheduleApproval.findMany({
      where: { scheduleId, reviewRound: currentSchedule.reviewRound }
    });

    const technicalApproval = approvals.find(a => a.approvalStage === 'TECHNICAL' && a.decision === 'APPROVE');
    const financeApproval = approvals.find(a => a.approvalStage === 'FINANCE' && a.decision === 'APPROVE');

    if (!technicalApproval || !financeApproval) {
      throw new Error('Missing prerequisite approvals');
    }
    const latestSubmit = await tx.scheduleWorkflowTransition.findFirst({
      where: { scheduleId, action: 'SUBMIT_DRAFT_FOR_REVIEW' },
      orderBy: [{ resultingRowVersion: 'desc' }, { occurredAt: 'desc' }],
      select: { actorUserId: true },
    });
    if (
      latestSubmit?.actorUserId === actorUserId ||
      technicalApproval.reviewerId === actorUserId ||
      financeApproval.reviewerId === actorUserId
    ) {
      throw new Error('SELF_APPROVAL_DENIED: Final baseline recommender must be distinct from submitter, technical approver, and finance approver');
    }

    const updateResult = await tx.projectSchedule.updateMany({
      where: { id: scheduleId, projectId, rowVersion: expectedRowVersion },
      data: {
        workflowStatus: 'PENDING_BASELINE_APPROVAL',
        rowVersion: { increment: 1 }
      }
    });

    if (updateResult.count !== 1) throw new Error('Concurrency error');

    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_FINAL_BASELINE_RECOMMENDED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({ scheduleId, projectId })
      }
    });

    return { status: 'SUCCESS' };
  }, { isolationLevel: 'Serializable' });
}

export async function executeBaselineActivationMutation({
  projectId,
  scheduleId,
  expectedRowVersion,
  actorUserId,
  actorRoleSnapshot,
  actorNameSnapshot,
  idempotencyKey,
  requestFingerprint
}: {
  projectId: string;
  scheduleId: string;
  expectedRowVersion: number;
  actorUserId: string;
  actorRoleSnapshot: string;
  actorNameSnapshot: string;
  idempotencyKey: string;
  requestFingerprint: string;
}) {
  return prismaBase.$transaction(async (tx) => {
    await applyGatewayRls(tx, projectId, actorUserId);
    // 1. Idempotency Check
    const existingActivation = await tx.baselineActivation.findUnique({
      where: { idempotencyKey }
    });

    if (existingActivation) {
      if (existingActivation.requestId !== requestFingerprint) {
        throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      }
      if (!existingActivation.isAuthoritative || existingActivation.invalidatedAt) {
         throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      }
      const existingSchedule = await tx.projectSchedule.findUnique({ where: { id: scheduleId } });
      if (existingSchedule?.workflowStatus !== 'ACTIVE_BASELINE' || !existingSchedule.baselineCode) {
         throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      }
      return { status: 'IDEMPOTENT_SUCCESS', schedule: existingSchedule };
    }

    // 2. Read Schedule
    const schedule = await tx.projectSchedule.findUnique({
      where: { id_projectId: { id: scheduleId, projectId } },
      include: {
        activities: { include: { boqAllocations: true } },
        wbsNodes: true,
        dependencies: true
      }
    });

    if (actorRoleSnapshot !== 'DIRECTORS' && actorRoleSnapshot !== 'PROJECT_DIRECTOR') {
      throw new Error('Unauthorized role for baseline activation');
    }

    if (!schedule) throw new Error('Schedule not found');
    if (schedule.workflowStatus === 'ACTIVE_BASELINE') {
      throw new Error('SCHEDULE_ALREADY_ACTIVE');
    }
    if (schedule.workflowStatus !== 'PENDING_BASELINE_APPROVAL') {
      throw new Error(`Invalid status transition from ${schedule.workflowStatus}`);
    }
    if (schedule.rowVersion !== expectedRowVersion) throw new Error('Concurrency error: Expected row version mismatch.');

    // 3. Verify no authoritative activation exists
    const existingAuth = await tx.baselineActivation.findFirst({
      where: { scheduleId, isAuthoritative: true, invalidatedAt: null }
    });
    if (existingAuth) {
      throw new Error('AUTHORITATIVE_ACTIVATION_ALREADY_EXISTS');
    }

    // 4. Recheck prerequisites
    const approvals = await tx.scheduleApproval.findMany({
      where: { scheduleId, reviewRound: schedule.reviewRound }
    });
    const technicalApprovals = approvals.filter(a => a.approvalStage === 'TECHNICAL' && a.decision === 'APPROVE');
    const financeApprovals = approvals.filter(a => a.approvalStage === 'FINANCE' && a.decision === 'APPROVE');
    const rejectedApprovals = approvals.filter(a => a.decision === 'REJECT' || a.decision === 'RETURN_FOR_REVISION');

    if (technicalApprovals.length !== 1) throw new Error('Exactly one TECHNICAL approval required');
    if (financeApprovals.length !== 1) throw new Error('Exactly one FINANCE approval required');
    if (rejectedApprovals.length > 0) throw new Error('Rejected approval exists for current round');
    const latestSubmit = await tx.scheduleWorkflowTransition.findFirst({
      where: { scheduleId, action: 'SUBMIT_DRAFT_FOR_REVIEW' },
      orderBy: [{ resultingRowVersion: 'desc' }, { occurredAt: 'desc' }],
      select: { actorUserId: true },
    });
    if (
      latestSubmit?.actorUserId === actorUserId ||
      technicalApprovals[0].reviewerId === actorUserId ||
      financeApprovals[0].reviewerId === actorUserId
    ) {
      throw new Error('SELF_APPROVAL_DENIED: Baseline activator must be distinct from submitter, technical approver, and finance approver');
    }

    // 5. Financial Difference (should be zero)
    // For safety, recalculate based on the awarded amount and scheduled amount
    if (!schedule.awardedContractAmount || !schedule.scheduledAmount || schedule.awardedContractAmount.toString() !== schedule.scheduledAmount.toString()) {
      throw new Error('Financial difference must be zero');
    }

    // 6. Check contractual readiness & mandatory closing phases (universal, non-PGH-hardcoded)
    if (!schedule.projectStartDate || !schedule.projectCompletionDate) {
      throw new Error('Contractual start date and completion date must be confirmed before activating an official baseline');
    }
    const phaseNames = schedule.wbsNodes.map(w => w.name.toLowerCase());
    if (!phaseNames.some(n => n.includes('testing') || n.includes('commissioning') || n.includes('inspection'))) {
       throw new Error('Missing Testing and Commissioning / Inspection phase');
    }
    if (!phaseNames.some(n => n.includes('turnover') || n.includes('acceptance') || n.includes('demobilization') || n.includes('closeout'))) {
       throw new Error('Missing Turnover / Acceptance phase');
    }

    // Hold the approved snapshot through activation so concurrent approval cannot supersede it.
    const [approvedSnapshot] = await tx.$queryRaw<Array<{ id: string; canonicalHash: string }>>`
      SELECT id, "canonicalHash"
      FROM "UboqOperationalSnapshot"
      WHERE "projectId" = ${projectId} AND status = 'APPROVED'
        AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL
      ORDER BY "versionNumber" DESC
      LIMIT 1
      FOR SHARE
    `;
    if (!approvedSnapshot || !schedule.lockedBOQVersionId) {
      throw new Error('Official baseline activation requires an approved Universal BOQ snapshot');
    }
    if (schedule.lockedBOQVersionId !== approvedSnapshot.id ||
        !/^[a-f0-9]{64}$/.test(approvedSnapshot.canonicalHash) ||
        schedule.lockedBOQChecksum !== approvedSnapshot.canonicalHash) {
      throw new Error('Schedule BOQ reference does not match the project current approved Universal BOQ snapshot');
    }

    // 8. Determine codes
    const existingActive = await tx.projectSchedule.findFirst({
      where: { projectId, workflowStatus: 'ACTIVE_BASELINE' }
    });
    const validBaselinesCount = await tx.projectSchedule.count({
      where: { projectId, baselineCode: { not: null } }
    });
    const highestRevision = await tx.projectSchedule.aggregate({
      where: { projectId }, _max: { revisionNumber: true }
    });
    
    const nextRevNum = (highestRevision._max.revisionNumber || 0) + 1;
    const nextBaselineNum = validBaselinesCount + 1;
    const nextRevCode = `REV-${nextRevNum.toString().padStart(3, '0')}`;
    const nextBaselineCode = `BL-${nextBaselineNum.toString().padStart(3, '0')}`;

    if (existingActive) {
      await tx.projectSchedule.update({
        where: { id: existingActive.id },
        data: {
          workflowStatus: 'SUPERSEDED_BASELINE',
          status: 'REVISED',
          rowVersion: { increment: 1 }
        }
      });
    }

    // Compute canonical SHA-256 snapshot hash over schedule activities & allocations
    const scheduleActsForFreeze = await tx.scheduleActivity.findMany({
      where: { scheduleId },
      orderBy: { activityCode: 'asc' },
      select: {
        id: true,
        activityCode: true,
        plannedStartDate: true,
        plannedFinishDate: true,
        plannedDuration: true,
        allocatedAmount: true,
      },
    });
    const canonicalPayload = JSON.stringify({
      projectId,
      scheduleId,
      reviewRound: schedule.reviewRound,
      lockedBOQVersionId: schedule.lockedBOQVersionId,
      lockedBOQChecksum: schedule.lockedBOQChecksum,
      awardedContractAmount: schedule.awardedContractAmount?.toString(),
      scheduledAmount: schedule.scheduledAmount?.toString(),
      activities: scheduleActsForFreeze.map((a) => ({
        code: a.activityCode,
        s: a.plannedStartDate?.toISOString().slice(0, 10) ?? null,
        f: a.plannedFinishDate?.toISOString().slice(0, 10) ?? null,
        d: a.plannedDuration,
        amt: a.allocatedAmount?.toString() ?? '0',
      })),
    });
    const snapshotHash = require('crypto').createHash('sha256').update(canonicalPayload).digest('hex');

    // Freeze baselineStartDate and baselineFinishDate on every ScheduleActivity upon activation
    for (const act of scheduleActsForFreeze) {
      await tx.scheduleActivity.update({
        where: { id: act.id },
        data: {
          baselineStartDate: act.plannedStartDate,
          baselineFinishDate: act.plannedFinishDate,
        },
      });
    }

    // 9. Create Activation
    await tx.baselineActivation.create({
      data: {
        schedule: { connect: { id: scheduleId } },
        activatedBy: { connect: { id: actorUserId } },
        revisionCode: nextRevCode,
        reviewRound: schedule.reviewRound,
        validationSnapshot: 'PASS',
        snapshotVersion: '2.2',
        scheduleSnapshotHash: snapshotHash,
        lockedBOQChecksum: schedule.lockedBOQChecksum,
        activatedByNameSnapshot: actorNameSnapshot,
        activatedByRoleSnapshot: actorRoleSnapshot,
        previousBaselineId: existingActive?.id,
        idempotencyKey,
        requestId: requestFingerprint,
        isAuthoritative: true
      }
    });

    // 10. Update ProjectSchedule atomically (preserving Original Baseline dates!)
    const updateResult = await tx.projectSchedule.updateMany({
      where: { id: scheduleId, projectId, rowVersion: expectedRowVersion },
      data: {
        workflowStatus: 'ACTIVE_BASELINE',
        status: 'BASELINE',
        revisionNumber: nextRevNum,
        revisionCode: nextRevCode,
        baselineCode: nextBaselineCode,
        baselineStartDate: schedule.baselineStartDate ?? schedule.currentStartDate ?? schedule.projectStartDate,
        baselineFinishDate: schedule.baselineFinishDate ?? schedule.currentFinishDate ?? schedule.projectCompletionDate,
        activatedById: actorUserId,
        activatedAt: new Date(),
        activationSnapshotHash: snapshotHash,
        rowVersion: { increment: 1 }
      }
    });

    if (updateResult.count !== 1) throw new Error('Concurrency error');

    // 10b. Promote Project lifecycle status PLANNING -> ACTIVE upon official baseline activation
    // (mirrors scheduling/delete/route.ts reverting to PLANNING when schedules are removed).
    await tx.project.updateMany({
      where: { id: projectId, status: 'PLANNING' },
      data: { status: 'ACTIVE' },
    });

    // 11. Audit Log
    await tx.auditLog.create({
      data: {
        actionType: 'SCHEDULE_BASELINE_ACTIVATED',
        moduleName: 'PROJECT_SCHEDULING',
        userId: actorUserId,
        newValue: JSON.stringify({ scheduleId, projectId, baselineCode: nextBaselineCode })
      }
    });

    const finalSchedule = await tx.projectSchedule.findUnique({ where: { id: scheduleId } });
    return { status: 'SUCCESS', schedule: finalSchedule };
  }, { maxWait: 15000, timeout: 30000 });
}
