'use server';
import { verifySession, verifyOperationalSession } from '@/lib/dal/auth';
import {
  assertProjectGraphOwnership,
  applyProjectRlsSessionVars,
  isGlobalTenantAdminRole,
  withUboqRlsContext,
} from '@/lib/uboq/project-ownership';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { resolveUboqVaultStorageProvider } from '@/lib/uboq/storage/vault-storage';
import {
  parseProcurementBenchmarkBuffer,
  reconcileBenchmarkAgainstAwardedBoq,
} from '@/lib/uboq/procurement-benchmark-parser';
import type { Prisma } from '@prisma/client';
import {
  isProjectOrItemsUboqGoverned,
  validateAndNormalizeGovernedMrfLines,
  computeMrfValidationPassHash,
  transitionGovernedMrfStatusAtomically,
} from '@/lib/uboq/adapters/procurement-adapter';

import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import * as xlsx from 'xlsx';
import { uploadToS3 as put } from '@/lib/s3';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { GoogleGenAI, Type, Schema } from '@google/genai';
import ExcelJS from 'exceljs';
import { cookies } from 'next/headers';

async function parseBoqWithGemini(buffer: Buffer | null, mimeType: string, rawTextContent?: string) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  
  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      name: { type: Type.STRING, description: "The name of the project" },
      location: { type: Type.STRING, description: "The location or address of the project" },
      contractAmount: { type: Type.NUMBER, description: "The total contract amount" },
      items: {
        type: Type.ARRAY,
        description: "List of Bill of Quantities (BOQ) line items",
        items: {
          type: Type.OBJECT,
          properties: {
            itemCode: { type: Type.STRING, description: "Item Number or Code" },
            description: { type: Type.STRING, description: "Description of work or item" },
            unit: { type: Type.STRING, description: "Unit of Measurement (e.g., cu.m, sq.m, lot, ls)" },
            quantity: { type: Type.NUMBER, description: "Quantity" },
            unitCost: { type: Type.NUMBER, description: "Unit Cost or Price" },
            totalCost: { type: Type.NUMBER, description: "Total Cost or Amount for this item" }
          }
        }
      }
    }
  };

  const parts: any[] = [
    { text: 'Extract the project details (name, location, total contract amount) and the detailed Bill of Quantities (BOQ) line items from this data. Ensure you capture all items accurately. STRICT RULES:\n1. Assign the numbering or item code exactly as it appears in the uploaded file to the "itemCode" field (column 1). Do not merge it into the description.\n2. Exclude irrelevant rows like "MATERIAL LABOR EQUIPMENT TOTAL" or standalone multipliers (e.g., 0.08, 0.05). Include header rows (e.g., "I. GENERAL REQUIREMENTS") as items with 0 cost/quantity so they appear as sections.' }
  ];

  if (rawTextContent) {
    parts.push({ text: `RAW EXCEL DATA:\n${rawTextContent}` });
  } else if (buffer && mimeType) {
    parts.push({ inlineData: { mimeType: mimeType, data: buffer.toString('base64') } });
  }

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      {
        role: 'user',
        parts: parts
      }
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: schema
    }
  });

  const rawJson = response.text || '{}';
  const result = JSON.parse(rawJson);

  // Normalize parsed items
  const items = (result.items || []).map((item: any) => {
    const quantity = Number(item.quantity) || 0;
    const unitCost = Number(item.unitCost) || 0;
    let totalCost = Number(item.totalCost) || 0;
    if (totalCost === 0 && quantity > 0 && unitCost > 0) {
      totalCost = quantity * unitCost;
    }
    return {
      itemCode: String(item.itemCode || ''),
      description: String(item.description || ''),
      unit: String(item.unit || ''),
      quantity,
      directCost: 0,
      indirectCost: 0,
      combinedUnitCost: unitCost,
      totalCost,
      status: 'PENDING',
      processingType: 'MATERIAL_EQUIPMENT'
    };
  });

  return {
    name: result.name || '',
    location: result.location || '',
    contractAmount: result.contractAmount || 0,
    items
  };
}


export async function createProject(_formData?: FormData): Promise<never> {
  throw new Error(
    'LEGACY_CREATE_PROJECT_DISABLED: Legacy BOQ-coupled project creation is disabled. Use createProjectProfile (project-first intake) and governed BOQ intake.'
  );
}

export interface BenchmarkActionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
  readonly diagnosticRef?: string;
  readonly itemCount?: number;
  readonly benchmarkTotal?: number;
  readonly selectedSheet?: string;
  readonly selectedBlockLabel?: string | null;
  readonly versionNumber?: number;
  readonly reconciliation?: {
    readonly benchmarkTotal: number;
    readonly awardedTotal: number;
    readonly variance: number;
    readonly matchedCount: number;
    readonly unmatchedCount: number;
  };
}

function makeBenchmarkDiagnosticRef(): string {
  return `DIAG-BM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function formatSafeBenchmarkError(err: unknown, diagnosticRef: string): BenchmarkActionResult {
  const raw = err instanceof Error ? err.message : String(err ?? 'BENCHMARK_OPERATION_FAILED');
  if (/UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|DENIED|CROSS_PROJECT|OWNERSHIP/i.test(raw)) {
    return {
      ok: false,
      code: 'ACCESS_DENIED',
      message: 'You do not have permission to modify the Procurement Benchmark for this project.',
      diagnosticRef,
    };
  }
  if (raw.includes('BENCHMARK_FOOTER_MISMATCH')) {
    return {ok:false,code:'BENCHMARK_FOOTER_MISMATCH',message:'Budget lines disagree with the worksheet total. Import stopped before replacing any rows.',diagnosticRef};
  }
  if (/MATERIALS_LINKED/.test(raw)) return {ok:false,code:'BENCHMARK_LOCKED_PROTECTED',message:'Linked materials must be reconciled before replacement or deletion.',diagnosticRef};
  if (/BENCHMARK_LOCKED_PROTECTED|BENCHMARK_APPROVED_ITEMS_PROTECTED/i.test(raw)) {
    return {
      ok: false,
      code: 'BENCHMARK_LOCKED_PROTECTED',
      message: 'This Procurement Benchmark is locked or contains approved items and cannot be overwritten.',
      diagnosticRef,
    };
  }
  if (/BENCHMARK_EMPTY|BENCHMARK_UNSUPPORTED_FORMAT|BENCHMARK_SECURITY_BLOCKED/i.test(raw)) {
    const clean = raw.replace(/^[A-Z0-9_]+:\s*/, '');
    return {
      ok: false,
      code: raw.split(':')[0] || 'BENCHMARK_VALIDATION_FAILED',
      message: clean,
      diagnosticRef,
    };
  }
  if (/BENCHMARK_DUPLICATE_IMPORT/i.test(raw)) {
    return {
      ok: false,
      code: 'BENCHMARK_DUPLICATE_IMPORT',
      message: 'This exact benchmark file is already imported for this project. No duplicate records were created.',
      diagnosticRef,
    };
  }
  if (/BENCHMARK_SOURCE_NOT_FOUND/i.test(raw)) {
    return {
      ok: false,
      code: 'BENCHMARK_SOURCE_NOT_FOUND',
      message: 'The selected stored document could not be found in this project’s Document Register.',
      diagnosticRef,
    };
  }
  if (/42501|row-level security/i.test(raw)) {
    return {
      ok: false,
      code: 'PROJECT_SCOPE_DENIED',
      message: 'Project-scoped database authorization check rejected this benchmark write. Please refresh and try again with an authorized project role.',
      diagnosticRef,
    };
  }
  console.error('[PROCUREMENT_BENCHMARK_ERROR]', JSON.stringify({ diagnosticRef, raw: raw.slice(0, 240) }));
  return {
    ok: false,
    code: 'BENCHMARK_IMPORT_FAILED',
    message: 'Unable to process the Procurement Benchmark. Prior valid benchmark records remain untouched.',
    diagnosticRef,
  };
}

async function replaceProjectProcurementBenchmarkAtomically(params: {
  projectId: string;
  fileName: string;
  buffer: Buffer;
  declaredMimeType?: string;
  sourceDocumentId?: string | null;
  actor: { userId: string; role: string; sessionVersion: number };
  testFaultHook?: (() => void) | null;
}): Promise<BenchmarkActionResult> {
  const { projectId, fileName, buffer, declaredMimeType, sourceDocumentId, actor, testFaultHook } = params;

  // Step 1: Parse & validate completely BEFORE opening any write transaction (prevents empty/bad file wipe)
  const parsed = await parseProcurementBenchmarkBuffer(fileName, buffer, declaredMimeType);
  if (parsed.worksheetTotal != null && Math.round(parsed.worksheetTotal * 100) !== Math.round(parsed.totalBenchmarkAmount * 100)) {
    throw new Error('BENCHMARK_FOOTER_MISMATCH');
  }

  return withUboqRlsContext(
    { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
    async () => {
      await assertUboqStageAuthorization(prisma, {
        userId: actor.userId,
        projectId,
        capability: 'UBOQ_INTAKE_STAGE',
      });
      await assertProjectGraphOwnership(prisma, {
        userId: actor.userId,
        userRole: actor.role,
        projectId,
      });

      const txResult = await prisma.$transaction(
        async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });

          const project = await tx.project.findUnique({
            where: { id: projectId },
            select: {
              id: true,
              procurementBenchmarkLocked: true,
              awardedBoqItems: {
                select: { itemCode: true, description: true, totalCost: true },
              },
            },
          });
          if (!project) {
            throw new Error('UBOQ_PROJECT_NOT_FOUND');
          }
          if (project.procurementBenchmarkLocked) {
            throw new Error('BENCHMARK_LOCKED_PROTECTED: Project procurement benchmark is locked.');
          }

          const existingItems = await tx.procurementBenchmarkItem.findMany({
            where: { projectId },
            select: { id: true, status: true },
          });
          const hasProtectedExisting = existingItems.some(
            (it) => !['DRAFT', 'PENDING', 'CANCELLED', 'VOID'].includes(String(it.status || '').toUpperCase())
          );
          if (hasProtectedExisting) {
            throw new Error('BENCHMARK_APPROVED_ITEMS_PROTECTED: Existing approved/locked benchmark rows cannot be overwritten.');
          }

          // Check append-only AuditLog version history & prevent accidental identical duplicate re-imports
          const priorAudits = await tx.auditLog.findMany({
            where: {
              moduleName: 'PROCUREMENT_BENCHMARK',
              transactionId: projectId,
              actionType: 'BENCHMARK_IMPORTED',
            },
            orderBy: { createdAt: 'desc' },
            take: 15,
            select: { id: true, newValue: true },
          });
          let latestAuditData: Record<string, unknown> | null = null;
          if (priorAudits[0]?.newValue) {
            try {
              latestAuditData = JSON.parse(priorAudits[0].newValue) as Record<string, unknown>;
            } catch {
              latestAuditData = null;
            }
          }
          if (
            existingItems.length > 0 &&
            latestAuditData &&
            latestAuditData.sourceSha256Hash === parsed.sha256Hash &&
            Number(latestAuditData.itemCount) === parsed.items.length &&
            Math.abs(Number(latestAuditData.benchmarkTotal ?? -1) - parsed.totalBenchmarkAmount) < 0.01 &&
            (latestAuditData.selectedBlockLabel ?? null) === (parsed.selectedBlockLabel ?? null)
          ) {
            throw new Error('BENCHMARK_DUPLICATE_IMPORT');
          }

          const nextVersionNumber = priorAudits.length + 1;

          // Atomic replacement: delete only replaceable draft/pending rows + insert all validated rows in SAME tx
          if (existingItems.length > 0) {
            if (await tx.consolidatedBOQItem.count({where:{projectId}})) throw new Error('MATERIALS_LINKED');
            await tx.procurementBenchmarkItem.deleteMany({
              where: {
                projectId,
                status: { in: ['DRAFT', 'PENDING', 'CANCELLED', 'VOID'] },
              },
            });
          }

          if (typeof testFaultHook === 'function') {
            testFaultHook();
          }

          await tx.procurementBenchmarkItem.createMany({
            data: parsed.items.map((item) => ({
              projectId,
              itemCode: item.itemCode,
              description: item.description,
              category: item.category,
              unit: item.unit,
              quantity: item.quantity,
              unitCost: item.unitCost,
              totalCost: item.totalCost,
              status: 'PENDING',
            })),
          });

          const reconciliation = reconcileBenchmarkAgainstAwardedBoq(parsed.items, project.awardedBoqItems);

          // Record append-only versioned audit trail (NEVER alters contractual VAT settings, awarded prices, or contractAmount!)
          await tx.auditLog.create({
            data: {
              userId: actor.userId,
              userRole: actor.role,
              moduleName: 'PROCUREMENT_BENCHMARK',
              transactionId: projectId,
              actionType: 'BENCHMARK_IMPORTED',
              newValue: JSON.stringify({
                projectId,
                versionNumber: nextVersionNumber,
                fileName: fileName.slice(0, 200),
                sourceDocumentId: sourceDocumentId ?? null,
                sourceSha256Hash: parsed.sha256Hash,
                detectedFormat: parsed.detectedFormat,
                selectedSheet: parsed.selectedSheet,
                selectedBlockLabel: parsed.selectedBlockLabel,
                itemCount: parsed.items.length,
                benchmarkTotal: parsed.totalBenchmarkAmount,
                reconciliation,
                importedAt: new Date().toISOString(),
              }),
              remarks: `Procurement Benchmark v${nextVersionNumber} (${parsed.items.length} items from "${parsed.selectedSheet}")`,
            },
          });

          // If sourced from an existing Document Register entry, append INTEGRATED status in AuditLog
          // (UboqSourceDocument itself remains strictly immutable / append-only under runtime DB privileges).
          if (sourceDocumentId) {
            await tx.auditLog.create({
              data: {
                userId: actor.userId,
                userRole: actor.role,
                moduleName: 'UBOQ_DOCUMENT_PROCESSING',
                transactionId: sourceDocumentId,
                actionType: 'DOCUMENT_BENCHMARK_INTEGRATED',
                newValue: JSON.stringify({
                  projectId,
                  processingStatus: 'INTEGRATED',
                  extractionVerified: true,
                  benchmarkIntegratedAt: new Date().toISOString(),
                  benchmarkVersionNumber: nextVersionNumber,
                  benchmarkItemCount: parsed.items.length,
                  benchmarkTotal: parsed.totalBenchmarkAmount,
                  benchmarkSelectedSheet: parsed.selectedSheet,
                  benchmarkSelectedBlockLabel: parsed.selectedBlockLabel,
                }),
                remarks: `Integrated stored document into Procurement Benchmark v${nextVersionNumber}`,
              },
            });
          }

          return { nextVersionNumber, reconciliation };
        },
        { maxWait: 15000, timeout: 30000 }
      );

      const blockSuffix = parsed.selectedBlockLabel ? ` [${parsed.selectedBlockLabel} block]` : '';
      return {
        ok: true,
        message: `Imported ${parsed.items.length} procurement benchmark items (PHP ${parsed.totalBenchmarkAmount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) from "${parsed.selectedSheet}"${blockSuffix} (v${txResult.nextVersionNumber}) without altering awarded contract pricing or VAT.`,
        itemCount: parsed.items.length,
        benchmarkTotal: parsed.totalBenchmarkAmount,
        selectedSheet: parsed.selectedSheet,
        selectedBlockLabel: parsed.selectedBlockLabel,
        versionNumber: txResult.nextVersionNumber,
        reconciliation: txResult.reconciliation,
      };
    }
  );
}

export async function uploadProcurementBenchmark(formData: FormData): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Active authenticated session required.',
        diagnosticRef,
      };
    }

    const projectId = String(formData.get('projectId') ?? '').trim();
    const boqFile = formData.get('benchmarkFile') as File | null;
    if (!projectId) {
      return { ok: false, code: 'INVALID_PROJECT_ID', message: 'Missing project identifier.', diagnosticRef };
    }
    if (!boqFile || boqFile.size === 0) {
      return {
        ok: false,
        code: 'BENCHMARK_EMPTY_FILE',
        message: 'Please choose a non-empty .xlsx, .xls, or .csv Procurement Benchmark file.',
        diagnosticRef,
      };
    }
    if (boqFile.size > 25 * 1024 * 1024) {
      return {
        ok: false,
        code: 'BENCHMARK_FILE_TOO_LARGE',
        message: 'Benchmark file exceeds the 25 MB upload limit.',
        diagnosticRef,
      };
    }

    const buffer = Buffer.from(await boqFile.arrayBuffer());
    const result = await replaceProjectProcurementBenchmarkAtomically({
      projectId,
      fileName: boqFile.name,
      buffer,
      declaredMimeType: boqFile.type,
      sourceDocumentId: null,
      actor,
    });
    revalidatePath(`/projects/${projectId}`);
    return result;
  } catch (err) {
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

export async function importProcurementBenchmarkFromStoredDocument(
  projectId: string,
  sourceDocumentId: string
): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Active authenticated session required.',
        diagnosticRef,
      };
    }
    if (!projectId || !sourceDocumentId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Project and document IDs are required.', diagnosticRef };
    }

    const storedDoc = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId,
          projectId,
          capability: 'UBOQ_INTAKE_STAGE',
        });
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        return prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });
          return tx.uboqSourceDocument.findFirst({
            where: { id: sourceDocumentId, projectId },
            select: {
              id: true,
              fileName: true,
              mimeType: true,
              sha256Hash: true,
              storageUri: true,
            },
          });
        });
      }
    );

    if (!storedDoc) {
      throw new Error('BENCHMARK_SOURCE_NOT_FOUND');
    }

    const vault = resolveUboqVaultStorageProvider();
    const verified = await vault.getAndVerify({
      storageUri: storedDoc.storageUri,
      expectedProjectId: projectId,
      expectedSha256Hash: storedDoc.sha256Hash,
    });

    const result = await replaceProjectProcurementBenchmarkAtomically({
      projectId,
      fileName: storedDoc.fileName,
      buffer: verified.buffer,
      declaredMimeType: storedDoc.mimeType,
      sourceDocumentId: storedDoc.id,
      actor,
    });
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/documents`);
    return result;
  } catch (err) {
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

export async function createMaterialRequest(formData: FormData) {
  const actor = await verifySession();
  if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

  const projectId = formData.get('projectId') as string;
  const description = formData.get('description') as string;

  await withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId },
    async () => {
      await assertUboqStageAuthorization(prisma, {
        userId: actor.id,
        projectId,
        capability: 'UBOQ_MRF_CREATE',
      });
      await assertProjectGraphOwnership(prisma, {
        userId: actor.id,
        userRole: actor.role,
        projectId,
      });

      const count = await prisma.materialRequest.count({ where: { projectId } });
      const mrNumber = `MR-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, '0')}-${Math.floor(Math.random() * 1000)}`;

      await prisma.materialRequest.create({
        data: {
          mrNumber,
          projectId,
          requesterId: actor.id,
          status: 'DRAFT',
          remarks: description,
        },
      });
    }
  );

  revalidatePath('/material-requests');
  revalidatePath('/');
}

// Generate an MRF from selected Consolidated BOQ items (supports both Legacy & UBOQ Resource-Governed PRRs)
export async function generateMRFFromConsolidated(data: {
  projectId: string;
  requesterId: string;
  purpose: string;
  priority: string;
  locationOfUse: string;
  dateNeeded: string;
  remarks: string;
  items: {
    consolidatedBoqItemId: string;
    quantity: number;
    canonicalResourceId?: string | null;
    uboqResourceRequirementId?: string | null;
    resourceUnit?: string | null;
    breakdownData?: any;
  }[];
}) {
  const actor = await verifySession();
  if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

  const { projectId, purpose, priority, locationOfUse, dateNeeded, remarks, items } = data;

  if (!items || items.length === 0) {
    throw new Error('No items selected for the material request.');
  }

  const consolidatedIds = items.map((i) => i.consolidatedBoqItemId);
  return withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId },
    async () => {
      await assertUboqStageAuthorization(prisma, {
        userId: actor.id,
        projectId,
        capability: 'UBOQ_MRF_CREATE',
      });
      await assertProjectGraphOwnership(prisma, {
        userId: actor.id,
        userRole: actor.role,
        projectId,
        consolidatedBoqItemIds: consolidatedIds,
      });

  const isGoverned = await isProjectOrItemsUboqGoverned(prisma, projectId, consolidatedIds);
  const createItemsPayload = isGoverned
    ? (await validateAndNormalizeGovernedMrfLines(prisma, projectId, items)).map((ln) => ({
        consolidatedBoqItemId: ln.consolidatedBoqItemId,
        canonicalResourceId: ln.canonicalResourceId,
        uboqResourceRequirementId: ln.uboqResourceRequirementId,
        resourceUnit: ln.resourceUnit,
        quantity: ln.quantity,
        breakdownData: (ln.breakdownData as any) || null,
      }))
    : items.map((item) => ({
        consolidatedBoqItemId: item.consolidatedBoqItemId,
        quantity: item.quantity,
        breakdownData: item.breakdownData || null,
      }));

  // Assign a temporary Draft ID until it passes AI Validation
  const mrNumber = `DRAFT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  const mr = await prisma.materialRequest.create({
    data: {
      mrNumber,
      projectId,
      requesterId: actor.id,
      status: 'DRAFT',
      purpose,
      priority,
      locationOfUse,
      remarks,
      dateNeeded: dateNeeded ? new Date(dateNeeded) : null,
      items: {
        create: createItemsPayload,
      },
    },
  });

      revalidatePath('/material-requests');
      revalidatePath(`/projects/${projectId}`);
      return mr.id;
    }
  );
}

// AI Validation for MRF (deterministic checks — PRR resource ceiling for UBOQ, BOQ balance for Legacy)
export async function runMRFAIValidation(mrId: string) {
  const actor = await verifySession();
  if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

  const [resolved]=await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_mr_project(${mrId}::text) AS proj`;
  const projectId=resolved?.proj;
  if(!projectId) throw new Error('Request unavailable');
  return withUboqRlsContext({projectId,userId:actor.id,sessionVersion:actor.sessionVersion},async()=>{
  await assertUboqStageAuthorization(prisma,{projectId,userId:actor.id,capability:'UBOQ_MRF_CREATE'});
  const mr = await prisma.materialRequest.findUnique({
    where: { id: mrId },
    include: {
      items: {
        include: {
          consolidatedBoqItem: true,
          canonicalResource: true,
          uboqResourceRequirement: true,
        },
      },
      project: true,
    },
  });

  if (!mr) throw new Error('Material Request not found');
  await assertProjectGraphOwnership(prisma, {
    userId: actor.id,
    userRole: actor.role,
    projectId: mr.projectId,
    mrId: mr.id,
  });

  const findings: string[] = [];
  let riskLevel = 'LOW';

  const consolidatedBoqItemIds = mr.items
    .map(i => i.consolidatedBoqItemId)
    .filter((id): id is string => id !== null);

  const allExistingMRItems = await prisma.materialRequestItem.findMany({
    where: {
      consolidatedBoqItemId: { in: consolidatedBoqItemIds },
      mr: {
        projectId: mr.projectId,
        status: { in: ['DRAFT', 'SUBMITTED', 'FOR_REVIEW', 'APPROVED'] },
        id: { not: mrId },
      },
    },
  });

  for (const item of mr.items) {
    if (item.canonicalResourceId || mr.project.uboqGovernanceEnabled || item.consolidatedBoqItem?.isUboqResourceGoverned) {
      const acct = item.canonicalResource;
      if (!acct || !item.uboqResourceRequirementId || !item.resourceUnit) {
        findings.push(`🚨 MISSING PRR BINDING: Line ${item.id} on UBOQ-governed project lacks canonicalResourceId / PRR binding.`);
        riskLevel = 'CRITICAL';
        continue;
      }
      if (acct.activeApprovedPrId !== item.uboqResourceRequirementId) {
        findings.push(`🚨 SUPERSEDED PRR: "${acct.resourceDescription}" references non-active PRR ${item.uboqResourceRequirementId}; active PRR is ${acct.activeApprovedPrId ?? 'NONE'}.`);
        riskLevel = 'CRITICAL';
      }
      if (item.resourceUnit !== acct.resourceUomNormalized) {
        findings.push(`🚨 UOM MISMATCH: Requested in ${item.resourceUnit}, resource account requires ${acct.resourceUomNormalized}.`);
        riskLevel = 'CRITICAL';
      }
      if (item.quantity <= 0) {
        findings.push(`❌ INVALID QTY: "${acct.resourceDescription}" — Requested quantity is ${item.quantity}.`);
        riskLevel = 'CRITICAL';
      } else if (item.quantity > Number(acct.remainingProcurementQty) + 0.0001) {
        findings.push(
          `🚨 EXCEEDS RESOURCE CEILING: "${acct.resourceDescription}" — Requested ${item.quantity} ${acct.resourceUomNormalized} exceeds remaining procurement ceiling of ${Number(acct.remainingProcurementQty).toFixed(4)} ${acct.resourceUomNormalized}.`
        );
        riskLevel = 'CRITICAL';
      }
      continue;
    }

    if (!item.consolidatedBoqItem) continue;
    const boqItem = item.consolidatedBoqItem;
    const boqBalance = boqItem.revisedQuantity - boqItem.deliveredQty;

    // Check if requested quantity exceeds BOQ balance
    if (item.quantity > boqBalance) {
      findings.push(
        `⚠️ OVER-REQUEST: "${boqItem.description}" — Requested ${item.quantity} ${boqItem.unit}, but BOQ balance is only ${boqBalance.toFixed(2)} ${boqItem.unit}.`
      );
      riskLevel = 'HIGH';
    }

    // Check if requested quantity exceeds total BOQ quantity
    if (item.quantity > boqItem.revisedQuantity) {
      findings.push(
        `🚨 EXCEEDS BOQ: "${boqItem.description}" — Requested ${item.quantity} ${boqItem.unit} exceeds total revised BOQ quantity of ${boqItem.revisedQuantity} ${boqItem.unit}.`
      );
      riskLevel = 'CRITICAL';
    }

    // Check for zero or negative quantities
    if (item.quantity <= 0) {
      findings.push(
        `❌ INVALID QTY: "${boqItem.description}" — Requested quantity is ${item.quantity}.`
      );
      riskLevel = 'CRITICAL';
    }

    // Check for duplicate requests of same item in other pending MRs
    const existingMRItems = allExistingMRItems.filter(
      (i) => i.consolidatedBoqItemId === item.consolidatedBoqItemId
    );

    if (existingMRItems.length > 0) {
      const totalAlreadyRequested = existingMRItems.reduce((sum, i) => sum + i.quantity, 0);
      findings.push(
        `🔄 DUPLICATE ALERT: "${boqItem.description}" — ${totalAlreadyRequested} ${boqItem.unit} already requested in ${existingMRItems.length} other active MR(s).`
      );
      if (riskLevel === 'LOW') riskLevel = 'MEDIUM';
    }
  }

  if (findings.length === 0) {
    findings.push('✅ All items passed validation. Quantities are within approved ceiling. No blocking issues detected.');
    riskLevel = 'LOW';
  }

  // If it passes (not CRITICAL) and still has a DRAFT number, assign an official MRF Number
  let officialMrNumber = mr.mrNumber;
  if (riskLevel !== 'CRITICAL' && mr.mrNumber.startsWith('DRAFT-')) {
    const currentYear = new Date().getFullYear();
    const prefix = `MR-${currentYear}-`;
    
    const lastMr = await prisma.materialRequest.findFirst({
      where: { mrNumber: { startsWith: prefix } },
      orderBy: { mrNumber: 'desc' },
      select: { mrNumber: true }
    });

    let nextNumber = 1;
    if (lastMr && lastMr.mrNumber) {
      const lastInt = parseInt(lastMr.mrNumber.substring(prefix.length), 10);
      if (!isNaN(lastInt)) {
        nextNumber = lastInt + 1;
      }
    }
    
    officialMrNumber = `${prefix}${nextNumber.toString().padStart(4, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  const activeSnap = await prisma.uboqOperationalSnapshot.findFirst({
    where: { projectId: mr.projectId, status: 'APPROVED' },
    orderBy: { versionNumber: 'desc' },
    select: { versionNumber: true },
  });
  const snapVer = activeSnap?.versionNumber ?? 1;
  const passHash =
    riskLevel !== 'CRITICAL'
      ? computeMrfValidationPassHash(
          mr.id,
          snapVer,
          mr.items.map((i) => ({ id: i.id, quantity: i.quantity, canonicalResourceId: i.canonicalResourceId }))
        )
      : null;

  // Update the MR with AI validation results
  await prisma.materialRequest.update({
    where: { id: mrId },
    data: {
      status: 'AI_CHECKING',
      aiValidationRisk: riskLevel,
      aiValidationNotes: findings.join('\n'),
      mrNumber: officialMrNumber,
      validatedSnapshotVersion: passHash ? snapVer : null,
      validationPassHash: passHash,
    },
  });

  revalidatePath(`/material-requests/${mrId}`);
  revalidatePath('/material-requests');
  return { riskLevel, findings, validationPassHash: passHash };
  });
}

// Update MR status (workflow transitions)
export async function updateMRStatus(mrId: string, newStatus: string, _userId?: string) {
  const actor = await verifySession();
  if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

  const resolvedRows = await prisma.$queryRaw<Array<{ proj: string | null }>>`
    SELECT uboq_resolve_mr_project(${mrId}::text) AS proj
  `;
  const targetProjectId = resolvedRows[0]?.proj;
  if (!targetProjectId) throw new Error('Material Request not found');

  const requiredCapability = ['APPROVED', 'REJECTED', 'CANCELLED', 'VOID'].includes(newStatus)
    ? 'UBOQ_MRF_APPROVE'
    : 'UBOQ_MRF_CREATE';

  await withUboqRlsContext(
    { userId: actor.id, sessionVersion: actor.sessionVersion, projectId: targetProjectId },
    async () => {
      await assertUboqStageAuthorization(prisma, {
        userId: actor.id,
        projectId: targetProjectId,
        capability: requiredCapability,
      });

      const mrCheck = await prisma.materialRequest.findUnique({
        where: { id: mrId },
        select: { id: true, projectId: true, aiValidationRisk: true, validationPassHash: true, project: { select: { uboqGovernanceEnabled: true } } },
      });
      if (!mrCheck) throw new Error('Material Request not found');

      await assertProjectGraphOwnership(prisma, {
        userId: actor.id,
        userRole: actor.role,
        projectId: mrCheck.projectId,
        mrId: mrCheck.id,
      });

      if (mrCheck.project.uboqGovernanceEnabled && newStatus === 'APPROVED' && mrCheck.aiValidationRisk === 'CRITICAL') {
        throw new Error('UBOQ_MRF_VALIDATION_FAILED: Cannot approve MaterialRequest with CRITICAL validation findings');
      }

      const governedResult = await transitionGovernedMrfStatusAtomically(prisma, {
        mrId,
        newStatus,
        actorUserId: actor.id,
      });

      if (!governedResult) {
        const updateData: any = { status: newStatus };
        if (newStatus === 'APPROVED') updateData.approverId = actor.id;
        if (newStatus === 'FOR_REVIEW') updateData.checkerId = actor.id;
        if (newStatus === 'SUBMITTED') updateData.preparerId = actor.id;

        await prisma.materialRequest.update({
          where: { id: mrId },
          data: updateData,
        });
      }
    }
  );

  revalidatePath(`/material-requests/${mrId}`);
  revalidatePath('/material-requests');
}


export async function deleteProcurementBenchmark(projectId: string): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }

    await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId,
          projectId,
          capability: 'UBOQ_INTAKE_STAGE',
        });
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });

        await prisma.$transaction(
          async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });
            const project = await tx.project.findUnique({
              where: { id: projectId },
              select: { procurementBenchmarkLocked: true, uboqGovernanceEnabled: true },
            });
            if (!project) throw new Error('UBOQ_PROJECT_NOT_FOUND');
            if (project.uboqGovernanceEnabled) {
              throw new Error('BENCHMARK_LOCKED_PROTECTED: Cannot delete benchmark on a UBOQ-governed project.');
            }
            if (project.procurementBenchmarkLocked) {
              throw new Error('BENCHMARK_LOCKED_PROTECTED: Cannot delete a locked Procurement Benchmark.');
            }

            if (await tx.consolidatedBOQItem.count({where:{projectId}})) throw new Error('MATERIALS_LINKED');
            await tx.procurementBenchmarkItem.deleteMany({
              where: { projectId, status: { in: ['DRAFT', 'PENDING', 'CANCELLED', 'VOID'] } },
            });
          },
          { maxWait: 15000, timeout: 30000 }
        );
      }
    );

    revalidatePath(`/projects/${projectId}`);
    revalidatePath('/projects');
    return { ok: true, message: 'Draft Procurement Benchmark items removed.' };
  } catch (err) {
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

export async function lockProjectBOQ(projectId: string) {
  await prisma.project.update({
    where: { id: projectId },
    data: { boqLocked: true }
  });
  revalidatePath(`/projects/${projectId}`);
  revalidatePath('/projects');
}

export async function toggleConsolidatedBOQLock(projectId: string, lockState: boolean) {
  return changeBaselineLock(projectId, 'materials', lockState);
}

export async function unlockProcurementBenchmark(projectId: string) {
  return changeBaselineLock(projectId, 'benchmark', false);
}

export async function lockProcurementBenchmark(projectId: string): Promise<BenchmarkActionResult> {
  return changeBaselineLock(projectId, 'benchmark', true);
}

async function changeBaselineLock(projectId: string, kind: 'materials'|'benchmark', lock: boolean): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }

    if (typeof lock !== 'boolean' || (await cookies()).get('simulatedRole')?.value ||
        (!lock && !['SUPER_ADMIN','SYSTEM_ADMIN'].includes(actor.role))) {
      return {ok:false,code:'UNAUTHORIZED',message:'Use an authorized account outside role simulation. Only a system administrator can unlock.',diagnosticRef};
    }
    await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId,
          projectId,
          capability: 'UBOQ_SNAPSHOT_APPROVE',
        });
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });

        await prisma.$transaction(
          async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId,
              userId: actor.userId,
              sessionVersion: actor.sessionVersion,
            });
            const project = await tx.project.findUniqueOrThrow({where:{id:projectId}});
            const master = kind === 'materials';
            if ((!lock && project.uboqGovernanceEnabled) ||
                (!master && !lock && project.consolidatedBOQLocked))
              throw new Error('BASELINE_ORDER');
            const rows = await tx.procurementBenchmarkItem.findMany({where:{projectId}});
            if (!rows.length && (!master || !await tx.consolidatedBOQItem.count({where:{projectId}}))) throw new Error('BENCHMARK_EMPTY_FILE');
            if(master && lock && rows.length && !project.procurementBenchmarkLocked) throw new Error('BASELINE_ORDER');
            if (!lock && (rows.some(r=>!['DRAFT','PENDING','CANCELLED','VOID'].includes(String(r.status))) ||
              await tx.materialRequest.count({where:{projectId}}) ||
              await tx.commitmentLedger.count({where:{projectId}}))) throw new Error('BASELINE_IN_USE');
            if (master && lock && rows.length) {
              const groups = await tx.consolidatedBOQItem.findMany({where:{projectId,isVariationItem:false}});
              const links = await tx.bOQMapping.findMany({where:{consolidatedBoqItemId:{in:groups.map(g=>g.id)}}});
              const byId = new Map(rows.map(r=>[r.id,r] as const));
              if (!groups.length || links.length!==rows.length || new Set(links.map(l=>l.procurementBenchmarkItemId)).size!==rows.length ||
                  groups.some(g=>{
                    const sources=links.filter(l=>l.consolidatedBoqItemId===g.id).map(l=>byId.get(l.procurementBenchmarkItemId || ''));
                    return !sources.length || sources.some(r=>!r) ||
                      new Set(sources.map(r=>JSON.stringify([r?.category,r?.description,r?.unit,r?.itemCode]))).size>1 ||
                      // Preserve the workbook's fractional cent precision. Addition order can
                      // shift a half-cent across a rounding boundary. Compare the delta first.
                      Math.abs(sources.reduce((sum,r)=>sum+(r?.totalCost || 0),0)-g.totalCost)>0.000001 ||
                      Math.abs(sources.reduce((sum,r)=>sum+(r?.quantity || 0),0)-g.quantity)>0.000001;
                  })) throw new Error('BASELINE_MISMATCH');
            }
            const result = await tx.project.updateMany({
              where:{id:projectId,procurementBenchmarkLocked:master ? project.procurementBenchmarkLocked : !lock,
                consolidatedBOQLocked:master ? !lock : project.consolidatedBOQLocked},
              data:master ? {consolidatedBOQLocked:lock} : {procurementBenchmarkLocked:lock}
            });
            if(result.count!==1) throw new Error('BASELINE_CHANGED');
            await tx.auditLog.create({data:{userId:actor.userId,userRole:actor.role,moduleName:master?'MASTER_MATERIALS':'PROCUREMENT_BENCHMARK',
              transactionId:projectId,actionType:lock?'BASELINE_LOCKED':'BASELINE_UNLOCKED',newValue:JSON.stringify({projectId,kind,lock})}});
          },
          { maxWait: 15000, timeout: 30000 }
        );
      }
    );

    revalidatePath(`/projects/${projectId}`);
    revalidatePath('/projects');
    revalidatePath('/material-requests');
    return {ok:true,message:(kind==='benchmark'?'Benchmark':'Master Materials List')+(lock?' locked.':' unlocked.')};
  } catch (err) {
    const reasons: Record<string,string> = {
      BASELINE_ORDER:'Unlock materials first, or lock the benchmark first. Governed baselines require formal revision.',
      BASELINE_IN_USE:'Approvals, requests or commitments protect this baseline.',
      BASELINE_MISMATCH:'Review material groups and source amounts before locking.',
      BASELINE_CHANGED:'The lock state changed. Refresh to see the latest version.'
    };
    if(err instanceof Error && Object.prototype.hasOwnProperty.call(reasons,err.message)) return {ok:false,code:'BENCHMARK_LOCKED_PROTECTED',message:reasons[err.message],diagnosticRef};
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

export async function deleteProject(projectId: string) {
  const actor = await verifySession();
  if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');
  if (!isGlobalTenantAdminRole(actor.role)) {
    throw new Error('UBOQ_FORBIDDEN: Only global system administrators may delete projects');
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      _count: {
        select: {
          uboqCanonicalResourceAccounts: true,
          uboqResourceLedgerEntries: true,
        },
      },
    },
  });

  if (!project) throw new Error('Project not found');
  if (
    project.uboqGovernanceEnabled ||
    project._count.uboqCanonicalResourceAccounts > 0 ||
    project._count.uboqResourceLedgerEntries > 0
  ) {
    throw new Error('UBOQ_PROJECT_DELETE_BLOCKED: UBOQ-governed projects with canonical resource accounts or ledger history cannot be deleted');
  }

  const { deleteProject: deleteEmptyProject } = await import('./project');
  const result = await deleteEmptyProject(projectId);
  if (!result?.success) throw new Error('Only empty projects can be deleted by an administrator.');
}

export async function getLotBreakdowns(boqItemId: string) {
  return await prisma.bOQLotBreakdown.findMany({
    where: { boqItemId },
  });
}

export async function saveLotBreakdown(data: any) {
  const breakdown = await prisma.bOQLotBreakdown.create({
    data: {
      boqItemId: data.boqItemId,
      description: data.description,
      weightPercentage: 0
    }
  });
  return { ...breakdown, ...data };
}

export async function deleteLotBreakdown(breakdownId: string) {
  await prisma.bOQLotBreakdown.delete({
    where: { id: breakdownId }
  });
  return { success: true };
}

import { convertExcelToHtml } from '@/lib/excel/excelToHtml';

export async function getExactExcelHtml(projectId: string) {
  const templateDoc = await prisma.document.findFirst({
    where: { projectId, category: 'AWARDED_BOQ_TEMPLATE' },
    orderBy: { createdAt: 'desc' }
  });

  if (!templateDoc) {
    throw new Error('No Awarded BOQ template found for this project.');
  }

  let arrayBuffer: ArrayBuffer;
  if (templateDoc.fileUrl.startsWith('/uploads/')) {
    const filePath = path.join(process.cwd(), 'public', templateDoc.fileUrl.replace(/^\//, ''));
    const fileBuffer = await fs.promises.readFile(filePath);
    arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength);
  } else {
    const response = await fetch(templateDoc.fileUrl);
    if (!response.ok) {
      throw new Error('Failed to fetch template file from storage.');
    }
    arrayBuffer = await response.arrayBuffer();
  }
  
  return await convertExcelToHtml(arrayBuffer);
}

export async function downloadRawOriginalBOQTemplate(projectId: string) {
  const templateDoc = await prisma.document.findFirst({
    where: { projectId, category: 'AWARDED_BOQ_TEMPLATE' },
    orderBy: { createdAt: 'desc' }
  });

  if (!templateDoc) {
    throw new Error('No Awarded BOQ template found for this project.');
  }

  let arrayBuffer: ArrayBuffer;
  if (templateDoc.fileUrl.startsWith('/uploads/')) {
    const filePath = path.join(process.cwd(), 'public', templateDoc.fileUrl.replace(/^\//, ''));
    const fileBuffer = await fs.promises.readFile(filePath);
    arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength);
  } else {
    const response = await fetch(templateDoc.fileUrl);
    if (!response.ok) {
      throw new Error('Failed to fetch template file from storage.');
    }
    arrayBuffer = await response.arrayBuffer();
  }
  
  const base64String = Buffer.from(arrayBuffer).toString('base64');
  return base64String;
}

import * as jwt from 'jsonwebtoken';
const JWT_SECRET = process.env.ONLYOFFICE_JWT_SECRET || 'super-secret-key-for-dev';

export async function getAwardedBOQOnlyofficeConfig(projectId: string, baseUrl: string) {
  const templateDoc = await prisma.document.findFirst({
    where: { projectId, category: 'AWARDED_BOQ_TEMPLATE' },
    orderBy: { createdAt: 'desc' }
  });

  if (!templateDoc) {
    throw new Error('No Awarded BOQ template found for this project.');
  }

  const documentKey = `awarded-boq-${projectId}-${templateDoc.id}-${Date.now()}`;
  
  // Construct the full URL. If templateDoc.fileUrl is relative, prepend baseUrl.
  let fileUrl = templateDoc.fileUrl;
  if (fileUrl.startsWith('/')) {
    fileUrl = `${baseUrl}${fileUrl}`;
  }

  const config = {
    document: {
      fileType: 'xlsx',
      key: documentKey,
      title: templateDoc.title || `Awarded_BOQ_${projectId}.xlsx`,
      url: fileUrl,
      permissions: {
        edit: false,
        download: true,
      }
    },
    documentType: 'spreadsheet',
    editorConfig: {
      mode: 'view',
      user: {
        id: 'viewer',
        name: 'Viewer'
      },
      customization: {
        forcesave: false,
        autosave: false,
      }
    }
  };

  const token = jwt.sign(config, JWT_SECRET, { expiresIn: '2h' });
  
  return {
    config: { ...config, token },
    documentServerUrl: process.env.ONLYOFFICE_DOCUMENT_SERVER_URL || 'http://localhost:8080'
  };
}

export async function downloadAwardedBOQTemplate(projectId: string) {
  const templateDoc = await prisma.document.findFirst({
    where: { projectId, category: 'AWARDED_BOQ_TEMPLATE' },
    orderBy: { createdAt: 'desc' }
  });

  if (!templateDoc) {
    throw new Error('No Awarded BOQ template found for this project.');
  }

  let arrayBuffer: ArrayBuffer;
  if (templateDoc.fileUrl.startsWith('/uploads/')) {
    const filePath = path.join(process.cwd(), 'public', templateDoc.fileUrl.replace(/^\//, ''));
    const fileBuffer = await fs.promises.readFile(filePath);
    arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength);
  } else {
    const response = await fetch(templateDoc.fileUrl);
    if (!response.ok) {
      throw new Error('Failed to fetch template file from storage.');
    }
    arrayBuffer = await response.arrayBuffer();
  }
  
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);

  const sheet = workbook.worksheets[0];
  
  const awardedItems = await prisma.awardedBOQItem.findMany({
    where: { projectId }
  });

  const itemMap = new Map();
  awardedItems.forEach(item => {
    const descClean = item.description.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    itemMap.set(descClean, item);
  });

  let headerRowIndex = -1;
  let descColIndex = -1;
  let qtyColIndex = -1;
  let costColIndex = -1;

  sheet.eachRow((row, rowNumber) => {
    if (headerRowIndex === -1) {
      let hasDesc = false;
      row.eachCell((cell, colNumber) => {
        const val = cell.text?.toLowerCase() || '';
        if (val.includes('desc') || val.includes('item')) {
          hasDesc = true;
          descColIndex = colNumber;
        } else if (val.includes('qty') || val.includes('quantity')) {
          qtyColIndex = colNumber;
        } else if (val.includes('unit cost') || val.includes('price')) {
          costColIndex = colNumber;
        }
      });
      if (hasDesc) {
        headerRowIndex = rowNumber;
      }
    } else {
      if (descColIndex !== -1) {
        const descCell = row.getCell(descColIndex);
        const descVal = descCell.text?.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        
        if (descVal) {
          let matchedItem = itemMap.get(descVal);
          if (!matchedItem) {
             for (const [key, item] of itemMap.entries()) {
               if (descVal.length > 10 && key.length > 10 && Math.abs(descVal.length - key.length) <= 2) {
                 if (descVal.startsWith(key.substring(0, 10)) || key.startsWith(descVal.substring(0, 10))) {
                   matchedItem = item;
                   break;
                 }
               }
             }
          }

          if (matchedItem) {
            if (qtyColIndex !== -1) {
              row.getCell(qtyColIndex).value = matchedItem.quantity;
            }
            if (costColIndex !== -1) {
              row.getCell(costColIndex).value = matchedItem.combinedUnitCost;
            }
            row.commit();
          }
        }
      }
    }
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer).toString('base64');
}

// Read the exact registered source for the last import. Never unlock or replace a baseline.
export async function compareRegisteredBenchmark(projectId:string) {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return null;
    const latest = await withUboqRlsContext({userId:actor.userId,sessionVersion:actor.sessionVersion,projectId},async () =>
      prisma.auditLog.findFirst({
        where:{moduleName:'PROCUREMENT_BENCHMARK',transactionId:projectId,actionType:'BENCHMARK_IMPORTED'},
        orderBy:{createdAt:'desc'},select:{newValue:true}
      }));
    const audit = JSON.parse(latest?.newValue || '{}');
    if (audit.projectId !== projectId || typeof audit.sourceDocumentId !== 'string') return null;
    const sourceDocumentId = audit.sourceDocumentId;
    const storedDoc = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId,
          projectId,
          capability: 'UBOQ_INTAKE_STAGE',
        });
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });
        return prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });
          return tx.uboqSourceDocument.findFirst({
            where: { id: sourceDocumentId, projectId },
            select: {
              id: true,
              fileName: true,
              mimeType: true,
              sha256Hash: true,
              storageUri: true,
            },
          });
        });
      }
    );

    if (!storedDoc) {
      throw new Error('BENCHMARK_SOURCE_NOT_FOUND');
    }

    const vault = resolveUboqVaultStorageProvider();
    const verified = await vault.getAndVerify({
      storageUri: storedDoc.storageUri,
      expectedProjectId: projectId,
      expectedSha256Hash: storedDoc.sha256Hash,
    });


    if (storedDoc.sha256Hash !== audit.sourceSha256Hash) return null;
    const parsed = await parseProcurementBenchmarkBuffer(storedDoc.fileName,verified.buffer,storedDoc.mimeType);
    return {sheet:parsed.selectedSheet,block:parsed.selectedBlockLabel,items:[...parsed.items],
      amount:parsed.totalBenchmarkAmount,footer:parsed.worksheetTotal ?? null};
  } catch { return null; }
}
