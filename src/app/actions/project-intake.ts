'use server';

import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { cookies } from 'next/headers';
import { resolveEffectiveHeaderAccessContext } from '@/lib/uboq/ux-helpers';
import { createHmac, randomUUID } from 'node:crypto';
import { applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import {
  buildCanonicalContractIdentityKey,
  scanAllProjectsForIdentityCheck,
} from '@/lib/uboq/document-ownership-guard';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import {
  reconcileProjectTimelineInput,
  type ContractualCountingConvention,
} from '@/lib/projects/timeline';
import {
  canActorAssignProjectManager,
  validateSelectedProjectManager,
} from '@/lib/projects/manager-eligibility';
import { assertActorAuthorizedForCompany, listAuthorizedCompanies } from '@/lib/company-scope';
import { revalidatePath } from 'next/cache';

export type ProjectCreateResult =
  | {
      error: string;
      code?: 'PROJECT_ALREADY_EXISTS';
      existingProjectId?: string | null;
      canOpenExistingProject?: boolean;
    }
  | {
      warning: string;
      code: 'POSSIBLE_EXISTING_PROJECT';
      similarProjectCount: number;
    }
  | {
      error?: never;
      warning?: never;
      projectId: string;
      managerAssigned?: boolean;
      timelinePersisted?: boolean;
    };

export interface SimilarAuthorizedProjectMatch {
  id: string;
  name: string;
  client: string | null;
  contractNumber: string | null;
  status: string;
  matchReasons: string[];
}

const SUBMISSION_DEDUP_TTL_MS = 60_000;
const recentSubmissions = new Map<string, { createdAt: number; promise: Promise<ProjectCreateResult> }>();

function pruneExpiredSubmissions(now: number) {
  for (const [key, entry] of recentSubmissions.entries()) {
    if (now - entry.createdAt > SUBMISSION_DEDUP_TTL_MS) {
      recentSubmissions.delete(key);
    }
  }
}

/**
 * Derives a server-owned deterministic RFC-4122 UUID bound to the authenticated user and
 * client submissionToken so PostgreSQL's Project_pkey enforces durable idempotency across
 * all serverless function instances (not just one instance's memory).
 */
function deriveServerBoundProjectId(userId: string, submissionToken: string): string {
  const token = submissionToken.trim();
  if (token.length < 16 || typeof createHmac !== 'function') {
    return randomUUID();
  }
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'oserp-p9-idempotency-fallback';
  const digest = createHmac('sha256', secret)
    .update(`phase9-project-create:${userId}:${token}`)
    .digest();
  // Format first 16 bytes as RFC-4122 v5-shaped UUID
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function isUniqueConstraintViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; meta?: { code?: string }; message?: string };
  if (e.code === 'P2002' || e.code === '23505' || e.meta?.code === '23505') return true;
  const msg = String(e.message || '');
  return msg.includes('23505') || msg.includes('duplicate key value violates unique constraint');
}

class DuplicateContractIdentityAbortError extends Error {
  readonly result: ProjectCreateResult;
  constructor(result: ProjectCreateResult) {
    super('PROJECT_ALREADY_EXISTS');
    this.result = result;
  }
}

function normalizeMatchText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.split(' ').filter((w) => w.length >= 2));
  const setB = new Set(b.split(' ').filter((w) => w.length >= 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Privacy-safe, authorization-scoped duplicate warning lookup.
 * Inspects ONLY projects the authenticated actor is already authorized to see
 * via listAuthorizedProjects — never exposes inaccessible project records.
 */
export async function checkSimilarAuthorizedProjects(input: {
  name?: string;
  client?: string;
  contractNumber?: string;
}): Promise<{ matches: SimilarAuthorizedProjectMatch[] }> {
  const actor = await verifyOperationalSession();
  if (!actor) return { matches: [] };

  const normName = normalizeMatchText(input.name);
  const normClient = normalizeMatchText(input.client);
  const normContract = normalizeMatchText(input.contractNumber);

  if (normName.length < 3 && normContract.length < 3) {
    return { matches: [] };
  }

  try {
    let fallbackActiveProjectId: string | null = null;
    try {
      const cookieStore = await cookies();
      fallbackActiveProjectId = cookieStore.get('activeProjectId')?.value || null;
    } catch {
      fallbackActiveProjectId = null;
    }
    const discovery = await listAuthorizedProjects(
      prisma,
      { userId: actor.userId, sessionVersion: actor.sessionVersion },
      {
        previewRecent: true,
        fallbackActiveProjectId,
        fetchById: (pid) =>
          prisma.project.findUnique({
            where: { id: pid },
            select: {
              id: true,
              name: true,
              client: true,
              contractNumber: true,
              status: true,
            },
          }),
        fetchAllNonRls: (isGlobalAdmin) =>
          prisma.project.findMany({
            where: isGlobalAdmin
              ? {}
              : {
                  OR: [
                    { managerId: actor.userId },
                    {
                      userAssignments: {
                        some: {
                          userId: actor.userId,
                          assignmentStatus: { in: ['active', 'ACTIVE'] },
                        },
                      },
                    },
                  ],
                },
            select: {
              id: true,
              name: true,
              client: true,
              contractNumber: true,
              status: true,
            },
            orderBy: { createdAt: 'desc' },
          }),
      }
    );

    const matches: SimilarAuthorizedProjectMatch[] = [];
    for (const p of discovery.projects) {
      const reasons: string[] = [];
      const pName = normalizeMatchText(p.name);
      const pClient = normalizeMatchText(p.client);
      const pContract = normalizeMatchText(p.contractNumber);

      if (normContract.length >= 3 && pContract.length >= 3 && pContract === normContract) {
        reasons.push('Same Contract Reference');
      }
      if (normName.length >= 3 && pName.length >= 3) {
        const sim = tokenJaccardSimilarity(normName, pName);
        if (pName === normName) {
          reasons.push('Same Project Name');
        } else if (sim >= 0.6 || (normName.length >= 6 && (pName.includes(normName) || normName.includes(pName)))) {
          reasons.push('Similar Project Name');
        }
      }
      if (
        reasons.length > 0 &&
        normClient.length >= 3 &&
        pClient.length >= 3 &&
        (pClient === normClient || tokenJaccardSimilarity(normClient, pClient) >= 0.6)
      ) {
        reasons.push('Same Client / Owner');
      }

      if (reasons.length > 0) {
        matches.push({
          id: p.id,
          name: p.name,
          client: p.client ?? null,
          contractNumber: p.contractNumber ?? null,
          status: p.status,
          matchReasons: reasons,
        });
      }
      if (matches.length >= 5) break;
    }

    return { matches };
  } catch {
    return { matches: [] };
  }
}

export async function createProjectProfile(formData: FormData): Promise<ProjectCreateResult> {
  const actor = await verifyOperationalSession();
  if (!actor) return { error: 'Please sign in again.' };

  // Block mutations while presentation-only Role Simulation is active.
  try {
    const cookieStore = await cookies();
    const rawSimulatedRole = cookieStore.get('simulatedRole')?.value || null;
    const accessContext = resolveEffectiveHeaderAccessContext(actor.role, rawSimulatedRole);
    if (accessContext.isSimulating) {
      return {
        error: 'Project creation is disabled while Role Simulation is active. Exit Role Preview to create a project.',
      };
    }
  } catch {
    // Non-request context fallback; real session RBAC still enforced below.
  }

  // Enforce the restored DB permission matrix instead of a new hardcoded role list.
  const mayCreate = await prisma.rolePermission.findFirst({
    where: {
      moduleName: 'PROJECT_MANAGEMENT',
      canCreate: true,
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!mayCreate) return { error: 'Your role cannot create projects.' };

  const name = String(formData.get('name') ?? '').trim();
  const client = String(formData.get('client') ?? '').trim();
  const location = String(formData.get('location') ?? '').trim();
  const contractNumber = String(formData.get('contractNumber') ?? '').trim();
  const sector = String(formData.get('sector') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const rawCompanyId = String(formData.get('companyId') ?? '').trim();
  const employerId = String(formData.get('employerId') ?? '').trim() || null;
  const submissionToken = String(formData.get('submissionToken') ?? '').trim();
  const confirmSimilarName = String(formData.get('confirmSimilarName') ?? '').trim().toLowerCase() === 'true';

  if (!rawCompanyId) {
    return { error: 'Select the responsible Contractor Company for this project.' };
  }
  const companyCheck = await assertActorAuthorizedForCompany(actor, rawCompanyId, { requireActive: true });
  if (!companyCheck.ok) {
    return { error: companyCheck.error };
  }
  const validatedCompanyId = companyCheck.company.id;

  // Optional Section B (Project Manager) & Section C (Project Timeline)
  const rawManagerId = String(formData.get('managerId') ?? '').trim();
  const rawStartDate = String(formData.get('startDate') ?? '').trim();
  const rawDurationDays = String(formData.get('durationDays') ?? '').trim();
  const rawTargetCompletionDate = String(formData.get('targetCompletionDate') ?? '').trim();
  const rawLastEdited = String(formData.get('timelineLastEdited') ?? '').trim();
  const rawConvention = String(formData.get('countingConvention') ?? '').trim();
  const convention: ContractualCountingConvention =
    rawConvention === 'EXCLUSIVE_END' ? 'EXCLUSIVE_END' : 'DAY1_INCLUSIVE';

  if (name.length < 3 || name.length > 180) return { error: 'Enter a project name (3–180 characters).' };
  if (!['GOVERNMENT', 'CORPORATE', 'PRIVATE'].includes(sector)) {
    return { error: 'Select government, corporate or private sector.' };
  }
  if ([client, location, contractNumber].some((v) => v.length > 250) || description.length > 2000) {
    return { error: 'One or more project details exceed the allowed length.' };
  }

  // Server-side validation of Project Timeline (never fabricates startDate if omitted)
  const timeline = reconcileProjectTimelineInput({
    startDateStr: rawStartDate || null,
    durationDays: rawDurationDays || null,
    targetCompletionDateStr: rawTargetCompletionDate || null,
    lastEdited:
      rawLastEdited === 'completion' || rawLastEdited === 'duration' ? rawLastEdited : null,
    convention,
  });
  if ('error' in timeline) {
    return { error: timeline.error };
  }

  // Server-side validation of Project Manager assignment authority and active user eligibility
  let validatedManagerId: string | null = null;
  if (rawManagerId) {
    const canAssign = await canActorAssignProjectManager(prisma, { role: actor.role });
    if (!canAssign) {
      return {
        error:
          'Your role cannot assign a Project Manager during creation. Leave Project Manager as Unassigned to create this Planning project.',
      };
    }
    const mgrCheck = await validateSelectedProjectManager(prisma, rawManagerId);
    if ('error' in mgrCheck) {
      return { error: mgrCheck.error };
    }
    validatedManagerId = mgrCheck.manager.id;
  }

  const hasExtendedProfileFields = Boolean(
    validatedManagerId ||
      timeline.startDate ||
      timeline.durationDays !== null ||
      timeline.targetCompletionDate
  );

  const dedupKey = submissionToken.length >= 16 ? `${actor.userId}:${submissionToken}` : null;
  if (dedupKey) {
    const now = Date.now();
    pruneExpiredSubmissions(now);
    const existing = recentSubmissions.get(dedupKey);
    if (existing) {
      return existing.promise;
    }
  }

  const canonicalContractKey = buildCanonicalContractIdentityKey({
    sector,
    client: client || null,
    contractNumber: contractNumber || null,
  });

  // Creating the project never writes BOQ, contract-authority, tax, or cost baselines.
  // Sector is captured here; a tax profile must be explicitly selected at BOQ intake.
  const projectId =
    submissionToken.length >= 16
      ? deriveServerBoundProjectId(actor.userId, submissionToken)
      : randomUUID();

  // Phase 2 & 3 (Requirement 1A/1E/1F): Complete project identity scan (zero take:500 truncation).
  const preCheck = await scanAllProjectsForIdentityCheck(prisma, {
    actorUserId: actor.userId,
    actorRole: actor.role,
    incoming: { name, sector, employerId, client: client || null, contractNumber: contractNumber || null },
    // Pre-tx check does not hold signed RLS context yet; in-tx check below executes with signed RLS + advisory lock.
  });
  if (preCheck.scopeError) {
    return { error: preCheck.scopeError };
  }
  if (!preCheck.scanComplete) {
    return {
      error: 'Unable to complete project uniqueness verification across all existing projects. Please retry.',
    };
  }
  if (preCheck.decision.decision === 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT') {
    return {
      error: preCheck.decision.message,
      code: 'PROJECT_ALREADY_EXISTS',
      existingProjectId: preCheck.decision.existingProjectId,
      canOpenExistingProject: preCheck.decision.canOpenExistingProject,
    };
  }
  if (preCheck.decision.decision === 'WARN_SIMILAR_NAME' && !confirmSimilarName) {
    return {
      warning: preCheck.decision.message,
      code: 'POSSIBLE_EXISTING_PROJECT',
      similarProjectCount: preCheck.decision.similarProjectCount,
    };
  }

  const work = (async (): Promise<ProjectCreateResult> => {
    try {
      await prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, {
          projectId,
          userId: actor.userId,
          sessionVersion: actor.sessionVersion,
        });
        // Phase 3 Case E (Requirement 1B): Acquire PostgreSQL transaction-scoped advisory lock
        // AND recheck authoritative project identity INSIDE THE SAME TRANSACTION before inserting.
        if (canonicalContractKey) {
          if (typeof tx.$executeRaw === 'function') {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${canonicalContractKey}))`;
          }
          const inTxCheck = await scanAllProjectsForIdentityCheck(tx, {
            actorUserId: actor.userId,
            actorRole: actor.role,
            incoming: { name, sector, employerId, client: client || null, contractNumber: contractNumber || null },
            rlsScopeProjectId: projectId,
          });
          if (inTxCheck.scopeError) {
            throw new DuplicateContractIdentityAbortError({ error: inTxCheck.scopeError });
          }
          if (!inTxCheck.scanComplete) {
            throw new DuplicateContractIdentityAbortError({
              error: 'Unable to complete transactional project uniqueness verification. Please retry.',
            });
          }
          if (inTxCheck.decision.decision === 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT') {
            throw new DuplicateContractIdentityAbortError({
              error: inTxCheck.decision.message,
              code: 'PROJECT_ALREADY_EXISTS',
              existingProjectId: inTxCheck.decision.existingProjectId,
              canOpenExistingProject: inTxCheck.decision.canOpenExistingProject,
            });
          }
        }
        // The bounded command rechecks the DB actor/session/RBAC and creates only
        // this new project + its creator. Runtime PUA write privileges stay denied.
        await tx.$queryRaw`SELECT public.phase9_create_project_profile(
          ${projectId}, ${name}, ${client || null}, ${location || null},
          ${contractNumber || null}, ${sector}, ${description || null})`;

        // Atomically persist authoritative contractor company, validated manager, and initial timeline
        // within the exact same signed RLS transaction so partial failures always roll back.
        const updateData: {
          companyId: string;
          contractor: string;
          managerId?: string;
          startDate?: Date;
          endDate?: Date;
          originalContractDuration?: number;
          originalCompletionDate?: Date;
        } = {
          companyId: validatedCompanyId,
          contractor: companyCheck.company.legalName,
        };
        if (hasExtendedProfileFields) {
          if (validatedManagerId) {
            updateData.managerId = validatedManagerId;
          }
          if (timeline.startDate) {
            updateData.startDate = timeline.startDate;
          }
          if (timeline.durationDays !== null) {
            updateData.originalContractDuration = timeline.durationDays;
          }
          if (timeline.targetCompletionDate) {
            updateData.originalCompletionDate = timeline.targetCompletionDate;
            // Synchronize endDate for Scheduling & Executive consumers; keep revisedCompletionDate null
            // until an authorized schedule revision or time extension occurs.
            updateData.endDate = timeline.targetCompletionDate;
          }
        }
        if (tx.project && typeof tx.project.update === 'function') {
          await tx.project.update({
            where: { id: projectId },
            data: updateData,
          });
        }
      });
      // No approval, sample project, or synthetic BOQ is created.
      return {
        projectId,
        managerAssigned: Boolean(validatedManagerId),
        timelinePersisted: Boolean(
          timeline.startDate || timeline.durationDays !== null || timeline.targetCompletionDate
        ),
      };
    } catch (err) {
      if (err instanceof DuplicateContractIdentityAbortError) {
        return err.result;
      }
      // Durable cross-instance idempotency: if another serverless instance already committed
      // this exact server-derived projectId for the same authenticated creator, replay it
      // ONLY after verifying this actor owns an active creator assignment on that project.
      if (dedupKey && isUniqueConstraintViolation(err) && typeof prisma.project?.findFirst === 'function') {
        const owned = await prisma.project.findFirst({
          where: {
            id: projectId,
            userAssignments: {
              some: {
                userId: actor.userId,
                assignmentStatus: { in: ['active', 'ACTIVE'] },
              },
            },
          },
          select: { id: true },
        });
        if (owned) {
          return { projectId: owned.id };
        }
      }
      throw err;
    }
  })();

  if (dedupKey) {
    recentSubmissions.set(dedupKey, { createdAt: Date.now(), promise: work });
    work.catch(() => {
      recentSubmissions.delete(dedupKey);
    });
  }

  return work;
}

export async function updateProjectProfile(input: {
  projectId: string;
  name: string;
  client?: string | null;
  location?: string | null;
  contractNumber?: string | null;
  sector?: string;
  description?: string | null;
  managerId?: string | null;
  companyId?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const actor = await verifyOperationalSession();
  if (!actor) return { success: false, error: 'Please sign in again.' };

  try {
    const cookieStore = await cookies();
    const rawSim = cookieStore.get('simulatedRole')?.value || null;
    const accessContext = resolveEffectiveHeaderAccessContext(actor.role, rawSim);
    if (accessContext.isSimulating) {
      return { success: false, error: 'Editing projects is disabled while Role Preview is active.' };
    }
  } catch {
    // non-request context
  }

  const mayEdit = await prisma.rolePermission.findFirst({
    where: {
      moduleName: 'PROJECT_MANAGEMENT',
      OR: [{ canEditDraft: true }, { canApprove: true }],
      role: { roleCode: actor.role, isActive: true },
    },
    select: { id: true },
  });
  if (!mayEdit && !['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PROJECT_DIRECTOR'].includes(actor.role.toUpperCase())) {
    return { success: false, error: 'Your role is not authorized to edit project profiles.' };
  }

  const projectId = String(input.projectId || '').trim();
  const name = String(input.name || '').trim();
  if (!projectId) return { success: false, error: 'Project ID is required.' };
  if (name.length < 3 || name.length > 180) {
    return { success: false, error: 'Project name must be 3–180 characters.' };
  }

  const sector = input.sector ? String(input.sector).trim().toUpperCase() : undefined;
  if (sector && !['GOVERNMENT', 'CORPORATE', 'PRIVATE'].includes(sector)) {
    return { success: false, error: 'Invalid sector value.' };
  }

  let validatedManagerId: string | null | undefined = undefined;
  if (input.managerId !== undefined) {
    const trimmedMgr = String(input.managerId || '').trim();
    if (!trimmedMgr) {
      validatedManagerId = null;
    } else {
      const canAssign = await canActorAssignProjectManager(prisma, { role: actor.role });
      if (!canAssign) {
        return { success: false, error: 'Your role cannot reassign the Project Manager.' };
      }
      const mgrCheck = await validateSelectedProjectManager(prisma, trimmedMgr);
      if ('error' in mgrCheck) return { success: false, error: mgrCheck.error };
      validatedManagerId = mgrCheck.manager.id;
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      await applyProjectRlsSessionVars(tx, {
        projectId,
        userId: actor.userId,
        sessionVersion: actor.sessionVersion,
      });

      const existing = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, companyId: true, client: true, location: true, contractNumber: true, projectCategory: true, managerId: true },
      });
      if (!existing) {
        throw new Error('Project not found or you do not have access to edit this project.');
      }

      const updateData: Record<string, any> = {
        name,
        client: input.client !== undefined ? (input.client?.trim() || null) : undefined,
        location: input.location !== undefined ? (input.location?.trim() || null) : undefined,
        contractNumber: input.contractNumber !== undefined ? (input.contractNumber?.trim() || null) : undefined,
        projectCategory: sector ?? undefined,
        description: input.description !== undefined ? (input.description?.trim() || null) : undefined,
      };
      if (validatedManagerId !== undefined) {
        updateData.managerId = validatedManagerId;
      }

      // Company ownership transfer requires explicit Super Administrator authority + active target company
      if (input.companyId && input.companyId !== existing.companyId) {
        if (!['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(actor.role.toUpperCase())) {
          throw new Error('Only a System/Super Administrator can transfer project company ownership.');
        }
        const { companies } = await listAuthorizedCompanies(actor);
        const targetComp = companies.find((c) => c.id === input.companyId && String(c.status).toUpperCase() === 'ACTIVE');
        if (!targetComp) {
          throw new Error('Target contractor company must be registered and ACTIVE.');
        }
        updateData.companyId = targetComp.id;
        updateData.contractor = targetComp.legalName;
      }

      await tx.project.update({ where: { id: projectId }, data: updateData });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'PROJECT_MANAGEMENT',
          actionType: 'PROJECT_PROFILE_UPDATE',
          transactionId: projectId,
          oldValue: JSON.stringify({ name: existing.name, companyId: existing.companyId, managerId: existing.managerId }),
          newValue: JSON.stringify({ name, companyId: updateData.companyId ?? existing.companyId, managerId: updateData.managerId ?? existing.managerId }),
        },
      });
    });

    revalidatePath('/projects');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update project profile.' };
  }
}
