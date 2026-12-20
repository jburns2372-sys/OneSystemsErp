// Run with tsx and BL001_TEST_ADMIN_DATABASE_URL set to a disposable, migrated local database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { provisionEphemeralRestrictedLogins } from '../../scripts/uboq/provision-local-restricted-logins';

async function main() {
  const url = process.env.BL001_TEST_ADMIN_DATABASE_URL;
  assert.ok(url, 'Set BL001_TEST_ADMIN_DATABASE_URL for a disposable local PostgreSQL database');
  const target = new URL(url);
  const name = target.pathname.slice(1);
  assert.ok(
    ['postgres:', 'postgresql:'].includes(target.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) &&
      !target.search &&
      /^testdb_uboq_[a-z0-9_]+$/.test(name),
    'BL-001 regression requires a disposable local testdb_uboq_* database',
  );
  const admin = new PrismaClient({ datasourceUrl: url });
  const [destination] = await admin.$queryRaw<Array<{ db: string; actor: string }>>`
    SELECT current_database() AS db, current_user AS actor`;
  assert.deepEqual(destination, { db: name, actor: 'postgres' });
  const creds = await provisionEphemeralRestrictedLogins(url);
  process.env.DATABASE_URL = creds.compatDbUrl;
  process.env.DIRECT_URL = creds.compatDbUrl;
  process.env.UBOQ_RLS_CONTEXT_SECRET = creds.rlsContextSecretHex;
  process.env.UBOQ_VAULT_BACKEND = 'local_durable';
  process.env.UBOQ_LOCAL_VAULT_DIR = mkdtempSync(join(tmpdir(), 'oserp-section471-vault-'));
  process.env.NODE_ENV = 'test';
  const { prisma } = await import('../../src/lib/prisma');
  const { prismaBase } = await import('../../src/lib/prisma-base');
  const { withUboqRlsContext } = await import('../../src/lib/uboq/project-ownership');
  const boq = await import('../../src/lib/uboq/adapters/snapshot-orchestrator');
  const { generateAndPersistIntelligentMasterSchedule } = await import('../../src/lib/scheduling/intelligent-schedule-generator');
  const workflow = await import('../../src/lib/services/schedule-workflow.service');
  const gateway = await import('../../src/lib/services/schedule-gateway');
  const guard = await import('../../src/lib/scheduling/scheduleWorkflow');
  const { checkUserAccess } = await import('../../src/lib/accessControl');
  const { checkSchedulingAccess } = await import('../../src/lib/scheduling/authUtils');
  try {
    const [identity] = await prismaBase.$queryRaw<Array<{ db: string; actor: string; privileged: boolean }>>`
      SELECT current_database() AS db, current_user AS actor,
        (rolsuper OR rolbypassrls) AS privileged FROM pg_roles WHERE rolname = current_user`;
    assert.deepEqual(identity, { db: name, actor: 'oserp_compat_login', privileged: false });
    console.log('Verified restricted PostgreSQL destination', identity);
    const run = randomUUID().slice(0, 8);
    const roleNames = ['PROJECT_ENGINEER', 'PROJECT_MANAGER', 'FINANCE_OFFICER', 'PROJECT_DIRECTOR'] as const;
    const [engineer, manager, finance, director] = await Promise.all(roleNames.map((role) =>
      admin.user.create({ data: { name: 'Synthetic ' + role, email: run + '-' + role + '@synth.local',
        role, status: 'ACTIVE', sessionVersion: 1, mustChangePassword: false } })));
    for (const roleCode of roleNames) {
      const role = await admin.role.upsert({ where: { roleCode }, update: { isActive: true },
        create: { roleCode, roleName: roleCode } });
      for (const moduleName of ['Scheduling', 'PROJECT_MANAGEMENT']) {
        const schedulingModule = await admin.module.upsert({ where: { moduleName }, update: { isActive: true },
          create: { moduleName } });
        const grants = { canView: true, canCreate: roleCode === 'PROJECT_ENGINEER',
          canApprove: roleCode !== 'PROJECT_ENGINEER', canEditDraft: roleCode === 'PROJECT_DIRECTOR' };
        await admin.rolePermission.upsert({ where: { roleId_moduleId: { roleId: role.id, moduleId: schedulingModule.id } },
          update: grants, create: { roleId: role.id, moduleId: schedulingModule.id, moduleName, ...grants } });
      }
    }
    const start = new Date('2027-01-04T00:00:00Z');
    const finish = new Date('2027-12-31T00:00:00Z');
    const total = 600000;
    const createProject = (suffix: string) => admin.project.create({ data: {
      name: 'Synthetic Civic Office Building ' + suffix, description: 'New civic office building construction',
      isSyntheticTestFixture: true, managerId: manager.id, startDate: start, endDate: finish,
      originalCompletionDate: finish, noticeToProceedDate: start, originalContractDuration: 362,
      contractNumber: 'SYNTH-471-' + run + suffix, contractAmount: total,
      userAssignments: { create: [engineer, manager, finance, director].map((user) => ({
        userId: user.id, projectRole: user.role, accessLevel: 'FULL', assignmentStatus: 'active',
      })) },
    } });
    const project = await createProject('Main');
    const other = await createProject('Other');
    const { id: projectId } = project;
    type Actor = typeof engineer;
    const inProject = <T>(actor: Actor, id: string, fn: () => Promise<T>) =>
      withUboqRlsContext({ projectId: id, userId: actor.id, sessionVersion: actor.sessionVersion }, fn);
    const workbook = async (rate: number) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Civic Office BOQ');
      ws.addRow(['Item Code', 'Description of Works', 'Spec', 'UOM', 'Approved Quantity', 'Unit Price', 'Total Amount']);
      ws.addRow(['A-101', 'Structural Concrete Pouring', 'Class A 4000 psi', 'm3', 60, rate, 60 * rate]);
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    const stage = async (id: string, rate = 10000) => {
      const buffer = await workbook(rate);
      await inProject(engineer, id, () => boq.ingestAndStageProjectUboqPackage(prisma, {
        projectId: id, uploadedByUserId: engineer.id, fileName: 'section471-boq.xlsx',
        buffer, sectorType: 'GOVERNMENT', taxProfileCode: 'GOV_PH_DUPA_5PCT_EST',
      }));
      const source = await admin.uboqSourceDocument.findFirstOrThrow({ where: { projectId: id }, orderBy: { createdAt: 'desc' } });
      const pending = await admin.uboqExtractionCandidate.findMany({ where: { sourceDocumentId: source.id } });
      assert.ok(pending.length);
      for (const candidate of pending) {
        if (candidate.reviewDecision === 'HUMAN_VERIFIED') continue;
        await inProject(manager, id, () => boq.resolveExtractionCandidateHumanReview(prisma, {
          projectId: id, candidateId: candidate.id, reviewerUserId: manager.id,
          decision: 'HUMAN_VERIFIED', reviewNotes: 'Checked rate, unit and quantity against the synthetic contractual workbook.',
        }));
      }
      await inProject(engineer, id, () => boq.regenerateDraftSnapshotFromVerifiedDocument(prisma, {
        projectId: id, sourceDocumentId: source.id, preparedByUserId: engineer.id,
      }));
      const snapshot = await admin.uboqOperationalSnapshot.findFirstOrThrow({
        where: { projectId: id, sourceDocumentId: source.id }, orderBy: { versionNumber: 'desc' },
      });
      assert.equal(snapshot.approvedAt, null);
      return snapshot;
    };
    const approve = (snapshot: Awaited<ReturnType<typeof stage>>) =>
      inProject(manager, snapshot.projectId, () => boq.approveOperationalSnapshotAndPrrs(prisma, {
        snapshotId: snapshot.id, approverUserId: manager.id,
      })).then(() => admin.uboqOperationalSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } }));
    const draft = await stage(projectId);
    console.log('Intake and human review persisted', { projectId, snapshotId: draft.id });
    await assert.rejects(() => inProject(engineer, projectId, () => boq.approveOperationalSnapshotAndPrrs(prisma, {
      snapshotId: draft.id, approverUserId: engineer.id,
    })), /UBOQ_RBAC_FORBIDDEN|UBOQ_SOD_VIOLATION/);
    const approved = await approve(draft);
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.approvedById, manager.id);
    assert.match(approved.canonicalHash, /^[a-f0-9]{64}$/);
    console.log('Universal BOQ approved', approved.id);
    const generated = await inProject(engineer, projectId, () => generateAndPersistIntelligentMasterSchedule({
      projectId, actorUserId: engineer.id, actorSessionVersion: engineer.sessionVersion,
    }));
    assert.ok(generated.success && generated.scheduleId, generated.error);
    const scheduleId = generated.scheduleId;
    const record = () => admin.projectSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
    const initial = await record();
    assert.equal(initial.projectId, projectId);
    assert.equal(initial.lockedBOQVersionId, approved.id);
    assert.equal(initial.lockedBOQChecksum, approved.canonicalHash);
    assert.deepEqual(initial.projectStartDate, start);
    assert.deepEqual(initial.projectCompletionDate, finish);
    assert.equal(initial.awardedContractAmount?.toNumber(), total);
    assert.equal(initial.scheduledAmount?.toNumber(), total);
    assert.equal(initial.differenceAmount?.toNumber(), 0);
    console.log('Intelligent draft reconciled', scheduleId);
    const session = (actor: Actor) => ({
      userId: actor.id,
      email: actor.email!,
      sessionVersion: actor.sessionVersion,
      accountActive: true,
      accountLocked: false,
      mustChangePassword: false,
    });
    const details = async (actor: Actor) => ({
      projectId,
      scheduleId,
      expectedRowVersion: (await record()).rowVersion,
      actorUserId: actor.id,
      actorRoleSnapshot: actor.role,
      actorNameSnapshot: actor.name!,
    });
    await inProject(engineer, projectId, () => workflow.submitDraftForReview(projectId, scheduleId, initial.rowVersion, randomUUID(), session(engineer)));
    await inProject(manager, projectId, async () => workflow.startTechnicalReview(projectId, scheduleId, (await record()).rowVersion, randomUUID(), session(manager)));
    const approveSchedule = <T>(actor: Actor, action: () => Promise<T>) => inProject(actor, projectId, async () => {
      const access = await checkUserAccess(actor.id, projectId, 'Scheduling', 'APPROVE');
      assert.ok(access.allowed, access.denialReason);
      const scope = await checkSchedulingAccess(actor.id, actor.role, projectId, 'canApprove');
      assert.ok(scope.allowed, JSON.stringify(scope));
      return action();
    });
    await approveSchedule(manager, async () => gateway.executeTechnicalApprovalMutation({
      ...await details(manager), comments: 'Verified synthetic contractual dates and fully allocated BOQ.',
    }));
    await approveSchedule(finance, async () => gateway.executeFinanceApprovalMutation(await details(finance)));
    await approveSchedule(director, async () => gateway.executeFinalBaselineRecommendationMutation(await details(director)));
    console.log('Engineer, technical, financial and director workflow persisted');
    const activate = (actor = director, key = randomUUID()) => inProject(actor, projectId, async () =>
      workflow.activateScheduleBaseline(projectId, scheduleId, (await record()).rowVersion, key, session(actor)));
    if (process.env.SECTION471_SUPERSEDED === '1') {
      const replacement = await approve(await stage(projectId, 10001));
      assert.equal(replacement.status, 'APPROVED');
      const oldSnapshot = () => admin.uboqOperationalSnapshot.findUniqueOrThrow({ where: { id: approved.id } });
      assert.equal((await oldSnapshot()).status, 'SUPERSEDED');
      await assert.rejects(() => activate(), /does not match the project current approved/);
      await assert.rejects(() => admin.uboqOperationalSnapshot.update({
        where: { id: approved.id }, data: { canonicalHash: '0'.repeat(64) },
      }), /UBOQ_APPROVED_SNAPSHOT_IMMUTABLE/);
      assert.equal((await oldSnapshot()).canonicalHash, approved.canonicalHash);
      assert.equal(await admin.baselineActivation.count({ where: { scheduleId } }), 0);
      console.log('Superseded snapshot rejected and immutable', { projectId, scheduleId, superseded: approved.id, current: replacement.id });
      return;
    }
    await assert.rejects(() => activate(engineer), /not authorized to activate baseline/i);
    const wrong = await approve(await stage(other.id));
    const updateReference = (ref: string | null, checksum: string | null) => admin.projectSchedule.update({
      where: { id: scheduleId }, data: { lockedBOQVersionId: ref, lockedBOQChecksum: checksum },
    });
    await updateReference(null, approved.canonicalHash);
    await assert.rejects(() => activate(), /requires an approved Universal BOQ snapshot/);
    await updateReference(wrong.id, wrong.canonicalHash);
    await assert.rejects(() => activate(), /does not match the project current approved/);
    await updateReference(approved.id, '0'.repeat(64));
    await assert.rejects(() => activate(), /does not match the project current approved/);
    const replacementDraft = await stage(projectId, 10001);
    await updateReference(replacementDraft.id, replacementDraft.canonicalHash);
    await assert.rejects(() => activate(), /does not match the project current approved/);
    assert.equal(await admin.baselineActivation.count({ where: { scheduleId } }), 0);
    console.log('Rejected missing, unapproved, foreign, stale checksum and unauthorized activation attempts');
    await updateReference(approved.id, approved.canonicalHash);
    const activationKey = randomUUID();
    const beforeActivation = await record();
    const result = await activate(director, activationKey);
    assert.equal(result.schedule?.baselineCode, 'BL-001');
    const baseline = await admin.projectSchedule.findUniqueOrThrow({ where: { id: scheduleId },
      include: { activities: { include: { boqAllocations: true } }, approvals: true } });
    assert.equal(baseline.workflowStatus, 'ACTIVE_BASELINE');
    assert.equal(baseline.activatedById, director.id);
    assert.equal(baseline.lockedBOQVersionId, approved.id);
    assert.equal(baseline.lockedBOQChecksum, approved.canonicalHash);
    assert.deepEqual(baseline.approvals.map((item) => item.reviewerId).sort(), [manager.id, finance.id].sort());
    const activation = await admin.baselineActivation.findUniqueOrThrow({ where: { idempotencyKey: activationKey } });
    assert.equal(activation.scheduleId, baseline.id);
    assert.equal(activation.isAuthoritative, true);
    assert.equal(activation.scheduleSnapshotHash, baseline.activationSnapshotHash);
    let allocated = 0;
    for (const activity of baseline.activities) {
      assert.deepEqual(activity.baselineStartDate, activity.plannedStartDate);
      assert.deepEqual(activity.baselineFinishDate, activity.plannedFinishDate);
      allocated += activity.boqAllocations.reduce((sum, item) => sum + Number(item.allocatedAmount), 0);
    }
    assert.equal(allocated, total);
    assert.throws(() => guard.assertScheduleEditable(baseline));
    const replay = await inProject(director, projectId, () => workflow.activateScheduleBaseline(
      projectId, scheduleId, beforeActivation.rowVersion, activationKey, session(director)));
    assert.equal(replay.status, 'IDEMPOTENT_SUCCESS');
    assert.equal(await admin.baselineActivation.count({ where: { scheduleId } }), 1);
    console.log('Verified persisted activation', { projectId, scheduleId, snapshotId: approved.id, activationId: activation.id,
      baseline: baseline.baselineCode, total, activityCount: baseline.activities.length, hash: activation.scheduleSnapshotHash });
  } finally {
    await prismaBase.$disconnect();
    await admin.$disconnect();
    await creds.revokeEphemeralLogins();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
