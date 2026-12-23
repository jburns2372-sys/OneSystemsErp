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
  previewContractorDirectCostBuffer,
  classifyDirectCostResourceLayer,
  reconcileBenchmarkAgainstAwardedBoq,
  type DirectCostPreviewResult,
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
  readonly lifecycleStage?: 'DRAFT' | 'VALIDATED' | 'FOR_APPROVAL' | 'APPROVED' | 'LOCKED';
  readonly autoGeneratedMmlCount?: number;
  readonly excludedNonMaterialCount?: number;
  readonly discrepancies?: ReadonlyArray<{ severity: 'CRITICAL' | 'WARNING'; code: string; message: string; rowNumber?: number }>;
  readonly reconciliation?: {
    readonly benchmarkTotal: number;
    readonly awardedTotal: number;
    readonly variance: number;
    readonly matchedCount: number;
    readonly unmatchedCount: number;
  };
}

export interface DirectCostPreviewActionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
  readonly diagnosticRef?: string;
  readonly preview?: DirectCostPreviewResult;
}

function inferUomDimensionFamilyForBenchmark(
  rawUnit: string
): 'VOLUME' | 'MASS' | 'LENGTH' | 'AREA' | 'COUNT' | 'PACK' | 'LUMP_SCOPE' {
  const u = String(rawUnit || '').trim().toLowerCase();
  if (/^(m3|cu\.?\s*m|cum|l|liter|litre|gal|gallon)s?$/.test(u)) return 'VOLUME';
  if (/^(kg|kgs|g|gram|mt|ton|tonne|lb|lbs)$/.test(u)) return 'MASS';
  if (/^(m|lm|ln\.?\s*m|mm|cm|ft|in|km)$/.test(u)) return 'LENGTH';
  if (/^(m2|sq\.?\s*m|sqm|sqft|ha)$/.test(u)) return 'AREA';
  if (/^(bag|bags|bag_\d+kg|box|boxes|drum|drums|pail|pails|roll|rolls|pack|packs|bundle|bundles|sack|sacks|can|cans|sheet|sheets)$/.test(u)) return 'PACK';
  if (/^(lot|ls|l\.?s\.?|lump\s*sum)$/.test(u)) return 'LUMP_SCOPE';
  return 'COUNT';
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
  if (/UBOQ_SOD_VIOLATION/i.test(raw)) {
    return {
      ok: false,
      code: 'UBOQ_SOD_VIOLATION',
      message: raw.replace(/^UBOQ_SOD_VIOLATION:\s*/i, ''),
      diagnosticRef,
    };
  }
  if (/BENCHMARK_VALIDATION_DISCREPANCY/i.test(raw)) {
    return {
      ok: false,
      code: 'BENCHMARK_VALIDATION_DISCREPANCY',
      message: raw.replace(/^BENCHMARK_VALIDATION_DISCREPANCY:\s*/i, ''),
      diagnosticRef,
    };
  }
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
  physicalMaterialsOnly?: boolean;
  actor: { userId: string; role: string; sessionVersion: number };
  testFaultHook?: (() => void) | null;
}): Promise<BenchmarkActionResult> {
  const { projectId, fileName, buffer, declaredMimeType, sourceDocumentId, physicalMaterialsOnly = false, actor, testFaultHook } = params;

  // Step 1: Parse & validate completely BEFORE opening any write transaction (prevents empty/bad file wipe)
  const parsed = await parseProcurementBenchmarkBuffer(fileName, buffer, declaredMimeType);
  if (parsed.worksheetTotal != null && Math.round(parsed.worksheetTotal * 100) !== Math.round(parsed.totalBenchmarkAmount * 100)) {
    throw new Error('BENCHMARK_FOOTER_MISMATCH');
  }

  let effectiveItems = [...parsed.items];
  let excludedNonMaterialCount = 0;
  if (physicalMaterialsOnly) {
    const filtered = effectiveItems.filter((it) => classifyDirectCostResourceLayer(it).layer === 'PHYSICAL_MATERIAL');
    excludedNonMaterialCount = effectiveItems.length - filtered.length;
    if (filtered.length > 0) {
      effectiveItems = filtered;
    }
  }
  const effectiveBenchmarkTotal = Math.round(effectiveItems.reduce((s, it) => s + it.totalCost, 0) * 100) / 100;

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
            data: effectiveItems.map((item) => ({
              projectId,
              itemCode: item.itemCode,
              description: item.description,
              category: item.category,
              unit: item.unit,
              quantity: item.quantity,
              unitCost: item.unitCost,
              totalCost: item.totalCost,
              status: 'DRAFT',
            })),
          });

          const reconciliation = reconcileBenchmarkAgainstAwardedBoq(effectiveItems, project.awardedBoqItems);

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
                itemCount: effectiveItems.length,
                excludedNonMaterialCount,
                benchmarkTotal: effectiveBenchmarkTotal,
                reconciliation,
                importedAt: new Date().toISOString(),
              }),
              remarks: `Procurement Benchmark v${nextVersionNumber} (${effectiveItems.length} physical material items from "${parsed.selectedSheet}")`,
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
                  benchmarkItemCount: effectiveItems.length,
                  benchmarkTotal: effectiveBenchmarkTotal,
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
      const exclSuffix = excludedNonMaterialCount > 0 ? ` (${excludedNonMaterialCount} non-material labor/equipment/indirect row(s) separated)` : '';
      return {
        ok: true,
        message: `Imported ${effectiveItems.length} contractor material benchmark item(s) (PHP ${effectiveBenchmarkTotal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) from "${parsed.selectedSheet}"${blockSuffix}${exclSuffix} (v${txResult.nextVersionNumber}) without altering awarded contract pricing or VAT.`,
        itemCount: effectiveItems.length,
        benchmarkTotal: effectiveBenchmarkTotal,
        excludedNonMaterialCount,
        lifecycleStage: 'DRAFT',
        selectedSheet: parsed.selectedSheet,
        selectedBlockLabel: parsed.selectedBlockLabel,
        versionNumber: txResult.nextVersionNumber,
        reconciliation: txResult.reconciliation,
      };
    }
  );
}

export async function previewContractorDirectCostUpload(
  formData: FormData
): Promise<DirectCostPreviewActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }
    const projectId = String(formData.get('projectId') ?? '').trim();
    const file = formData.get('benchmarkFile') as File | null;
    if (!projectId) {
      return { ok: false, code: 'INVALID_PROJECT_ID', message: 'Missing project identifier.', diagnosticRef };
    }
    if (!file || file.size === 0) {
      return { ok: false, code: 'BENCHMARK_EMPTY_FILE', message: 'Select a non-empty .xlsx, .xls, or .csv workbook.', diagnosticRef };
    }
    if (file.size > 25 * 1024 * 1024) {
      return { ok: false, code: 'BENCHMARK_FILE_TOO_LARGE', message: 'Workbook exceeds the 25 MB upload limit.', diagnosticRef };
    }

    const awardedItems = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, { userId: actor.userId, projectId, capability: 'UBOQ_INTAKE_STAGE' });
        await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId });
        return prisma.awardedBOQItem.findMany({
          where: { projectId },
          select: { itemCode: true, description: true, totalCost: true },
        });
      }
    );

    const buffer = Buffer.from(await file.arrayBuffer());
    const preview = await previewContractorDirectCostBuffer(file.name, buffer, file.type, awardedItems);
    return {
      ok: true,
      message: `Preview ready: ${preview.materialItems.length} physical materials detected from "${preview.selectedSheet}" (${preview.nonMaterialItems.length} non-material rows separated).`,
      preview,
    };
  } catch (err) {
    const safe = formatSafeBenchmarkError(err, diagnosticRef);
    return { ok: false, code: safe.code, message: safe.message, diagnosticRef };
  }
}

export async function previewStoredContractorDirectCost(
  projectId: string,
  sourceDocumentId: string
): Promise<DirectCostPreviewActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }
    const { storedDoc, awardedItems } = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, { userId: actor.userId, projectId, capability: 'UBOQ_INTAKE_STAGE' });
        await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId });
        const [doc, awarded] = await Promise.all([
          prisma.uboqSourceDocument.findFirst({
            where: { id: sourceDocumentId, projectId },
            select: { id: true, fileName: true, mimeType: true, sha256Hash: true, storageUri: true },
          }),
          prisma.awardedBOQItem.findMany({
            where: { projectId },
            select: { itemCode: true, description: true, totalCost: true },
          }),
        ]);
        return { storedDoc: doc, awardedItems: awarded };
      }
    );
    if (!storedDoc) {
      return { ok: false, code: 'BENCHMARK_SOURCE_NOT_FOUND', message: 'Stored document not found in this project vault.', diagnosticRef };
    }
    const vault = resolveUboqVaultStorageProvider();
    const verified = await vault.getAndVerify({
      storageUri: storedDoc.storageUri,
      expectedProjectId: projectId,
      expectedSha256Hash: storedDoc.sha256Hash,
    });
    const preview = await previewContractorDirectCostBuffer(storedDoc.fileName, verified.buffer, storedDoc.mimeType, awardedItems);
    return {
      ok: true,
      message: `Vaulted document "${storedDoc.fileName}" verified (SHA-256 ${storedDoc.sha256Hash.slice(0, 12)}…): ${preview.materialItems.length} physical materials detected.`,
      preview,
    };
  } catch (err) {
    const safe = formatSafeBenchmarkError(err, diagnosticRef);
    return { ok: false, code: safe.code, message: safe.message, diagnosticRef };
  }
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

    const physicalMaterialsOnly = String(formData.get('physicalMaterialsOnly') ?? 'true') !== 'false';
    const buffer = Buffer.from(await boqFile.arrayBuffer());
    const result = await replaceProjectProcurementBenchmarkAtomically({
      projectId,
      fileName: boqFile.name,
      buffer,
      declaredMimeType: boqFile.type,
      sourceDocumentId: null,
      physicalMaterialsOnly,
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
      physicalMaterialsOnly: true,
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
  expectedActiveProjectId?: string;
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

  const { projectId, expectedActiveProjectId, purpose, priority, locationOfUse, dateNeeded, remarks, items } = data;
  const { assertProjectMutationContext } = await import('@/lib/project-scope');
  await assertProjectMutationContext({
    submittedProjectId: projectId,
    expectedActiveProjectId: expectedActiveProjectId || projectId,
  });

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

  // Validate selected requester belongs to this project (or is a global tenant admin),
  // while ALWAYS recording the authenticated creator in preparerId for Maker-Checker SoD accountability.
  let validatedRequesterId = actor.id;
  if (data.requesterId && data.requesterId.trim() && data.requesterId.trim() !== actor.id) {
    const candidateId = data.requesterId.trim();
    const candidateUser = await prisma.user.findUnique({
      where: { id: candidateId },
      select: { id: true, status: true, role: true },
    });
    if (!candidateUser || candidateUser.status.toUpperCase() !== 'ACTIVE') {
      throw new Error('UBOQ_INVALID_REQUESTER: Selected requester is not an active user.');
    }
    const candidateRole = (candidateUser.role || '').toUpperCase();
    const isCandidateGlobalAdmin = ['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'].includes(candidateRole);
    if (!isCandidateGlobalAdmin) {
      const [projMgr, projAssignment] = await Promise.all([
        prisma.project.findUnique({ where: { id: projectId }, select: { managerId: true } }),
        prisma.projectUserAssignment.findFirst({
          where: {
            projectId,
            userId: candidateId,
            assignmentStatus: { in: ['active', 'ACTIVE'] },
          },
          select: { id: true, accessLevel: true },
        }),
      ]);
      const isReadOnly = ['VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST'].includes(
        (projAssignment?.accessLevel || '').toUpperCase()
      );
      if (projMgr?.managerId !== candidateId && (!projAssignment || isReadOnly)) {
        throw new Error(
          'UBOQ_INVALID_REQUESTER: Selected requester does not have active operational assignment on this project.'
        );
      }
    }
    validatedRequesterId = candidateUser.id;
  }

  // Assign a temporary Draft ID until it passes AI Validation
  const mrNumber = `DRAFT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  const mr = await prisma.materialRequest.create({
    data: {
      mrNumber,
      projectId,
      requesterId: validatedRequesterId,
      preparerId: actor.id,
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

  await prisma.auditLog.create({
    data: {
      userId: actor.id,
      userRole: actor.role,
      moduleName: 'MATERIAL_REQUEST',
      transactionId: mr.id,
      actionType: 'MRF_CREATE',
      newValue: JSON.stringify({
        mrNumber: mr.mrNumber,
        projectId,
        requesterId: validatedRequesterId,
        preparerId: actor.id,
        onBehalfOf: validatedRequesterId !== actor.id,
        itemCount: createItemsPayload.length,
        governed: isGoverned,
      }),
      remarks:
        validatedRequesterId !== actor.id
          ? `MRF ${mr.mrNumber} drafted by ${actor.id} on behalf of requester ${validatedRequesterId}`
          : `MRF ${mr.mrNumber} drafted by ${actor.id}`,
    },
  });

      revalidatePath('/material-requests');
      revalidatePath(`/projects/${projectId}`);
      return mr.id;
    }
  );
}

export interface MrfWorkflowActionResult {
  ok: boolean;
  code: string;
  message: string;
  diagnosticRef?: string;
  retryable?: boolean;
  requiredAction?: string;
  status?: string;
  mrNumber?: string;
  riskLevel?: string;
  findings?: string[];
  validationPassHash?: string | null;
}

function makeMrfDiagnosticRef(): string {
  return `MRF-WF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function formatSafeMrfWorkflowError(err: unknown, diagnosticRef: string): MrfWorkflowActionResult {
  const raw = err instanceof Error ? err.message : String(err || '');
  console.error(`[MRF_WORKFLOW_ERROR] ref=${diagnosticRef}`, raw.slice(0, 320));

  if (raw.includes('UBOQ_SOD_VIOLATION')) {
    return {
      ok: false,
      code: 'MAKER_CHECKER_SOD_VIOLATION',
      message:
        'Maker-Checker Separation of Duties (VAL-20): The requester or authenticated preparer of this Material Request cannot self-approve it.',
      diagnosticRef,
      retryable: false,
      requiredAction:
        'Have an independent authorized Project Manager or Project Director assigned to this project sign in and approve this MRF.',
    };
  }
  if (raw.includes('UBOQ_RBAC_FORBIDDEN')) {
    return {
      ok: false,
      code: 'ROLE_AUTHORIZATION_DENIED',
      message: 'Your role is not authorized to perform this Material Request workflow action.',
      diagnosticRef,
      retryable: false,
      requiredAction: 'Route this request to a user with the required approval or checking role for this project.',
    };
  }
  if (raw.includes('UBOQ_PBAC_PROJECT_ACCESS_DENIED') || raw.includes('UBOQ_CROSS_PROJECT_ACCESS_DENIED')) {
    return {
      ok: false,
      code: 'PROJECT_ACCESS_DENIED',
      message: 'You do not have active operational authorization for the project owning this Material Request.',
      diagnosticRef,
      retryable: false,
      requiredAction: 'Confirm your active project assignment with the Project Director or System Administrator.',
    };
  }
  if (raw.includes('UBOQ_MRF_APPROVAL_CEILING_EXCEEDED') || raw.includes('UBOQ_CEILING_EXCEEDED')) {
    return {
      ok: false,
      code: 'RESOURCE_CEILING_EXCEEDED',
      message:
        'Requested quantity exceeds the remaining approved Procurement Resource Requirement (PRR) balance for one or more materials.',
      diagnosticRef,
      retryable: false,
      requiredAction:
        'Return this MRF to the preparer to reduce the requested quantity or approve an updated PRR / Variation Order baseline.',
    };
  }
  if (raw.includes('UBOQ_SUPERSEDED_PRR_APPROVAL_BLOCKED') || raw.includes('UBOQ_INACTIVE_PRR_FOR_NEW_COMMITMENT')) {
    return {
      ok: false,
      code: 'SUPERSEDED_RESOURCE_BASELINE',
      message:
        'One or more MRF lines reference a superseded Procurement Resource Requirement (PRR) snapshot.',
      diagnosticRef,
      retryable: false,
      requiredAction: 'Return this MRF for revision so lines are bound to the latest active approved PRR.',
    };
  }
  if (raw.includes('UBOQ_MRF_VALIDATION_FAILED')) {
    return {
      ok: false,
      code: 'AI_VALIDATION_BLOCKED',
      message: 'This Material Request has CRITICAL validation findings and cannot be approved until resolved.',
      diagnosticRef,
      retryable: false,
      requiredAction: 'Return this MRF to the preparer, resolve all CRITICAL findings, and re-run AI Validation.',
    };
  }
  if (raw.includes('UBOQ_INVALID_STATUS_TRANSITION')) {
    return {
      ok: false,
      code: 'INVALID_STATUS_TRANSITION',
      message: 'This status change is not permitted from the Material Request’s current workflow stage. Refresh to see the latest status.',
      diagnosticRef,
      retryable: true,
      requiredAction: 'Refresh the page to load the current MRF state before taking the next valid action.',
    };
  }
  if (raw.includes('UBOQ_MRF_PO_ALLOCATED_BLOCKED')) {
    return {
      ok: false,
      code: 'MRF_PO_ALLOCATED_LOCKED',
      message: 'This Material Request already has Purchase Order allocations and cannot be cancelled directly.',
      diagnosticRef,
      retryable: false,
      requiredAction: 'Cancel or reverse linked Purchase Orders first before cancelling this Material Request.',
    };
  }
  if (raw.includes('UBOQ_UNAUTHORIZED')) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Your session is no longer active. Sign in again to continue.',
      diagnosticRef,
      retryable: true,
      requiredAction: 'Sign in again and retry the action.',
    };
  }

  return {
    ok: false,
    code: 'MRF_WORKFLOW_ERROR',
    message: 'Unable to complete the Material Request workflow action. No inventory or ledger balance was changed.',
    diagnosticRef,
    retryable: true,
    requiredAction: `Refresh the page and retry. If the issue persists, reference code ${diagnosticRef}.`,
  };
}

// AI Validation for MRF (deterministic checks — PRR resource ceiling for UBOQ, BOQ balance for Legacy)
export async function runMRFAIValidation(mrId: string): Promise<MrfWorkflowActionResult> {
  const diagnosticRef = makeMrfDiagnosticRef();
  try {
    const actor = await verifySession();
    if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

    const [resolved] = await prisma.$queryRaw<Array<{ proj: string | null }>>`SELECT public.uboq_resolve_mr_project(${mrId}::text) AS proj`;
    const projectId = resolved?.proj;
    if (!projectId) {
      return {
        ok: false,
        code: 'MRF_NOT_FOUND',
        message: 'Material Request could not be located or you do not have access to its project.',
        diagnosticRef,
        retryable: false,
      };
    }

    return await withUboqRlsContext({ projectId, userId: actor.id, sessionVersion: actor.sessionVersion }, async () => {
      await assertUboqStageAuthorization(prisma, { projectId, userId: actor.id, capability: 'UBOQ_MRF_CREATE' });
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

      if (!mr) {
        return {
          ok: false,
          code: 'MRF_NOT_FOUND',
          message: 'Material Request not found.',
          diagnosticRef,
          retryable: false,
        };
      }
      await assertProjectGraphOwnership(prisma, {
        userId: actor.id,
        userRole: actor.role,
        projectId: mr.projectId,
        mrId: mr.id,
      });

      if (!['DRAFT', 'AI_CHECKING', 'RETURNED'].includes(mr.status)) {
        throw new Error(`UBOQ_INVALID_STATUS_TRANSITION: Cannot run AI check while MRF is in ${mr.status}`);
      }

      const findings: string[] = [];
      let riskLevel = 'LOW';

      const consolidatedBoqItemIds = mr.items
        .map((i) => i.consolidatedBoqItemId)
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

        if (item.quantity > boqBalance) {
          findings.push(
            `⚠️ OVER-REQUEST: "${boqItem.description}" — Requested ${item.quantity} ${boqItem.unit}, but BOQ balance is only ${boqBalance.toFixed(2)} ${boqItem.unit}.`
          );
          riskLevel = 'HIGH';
        }
        if (item.quantity > boqItem.revisedQuantity) {
          findings.push(
            `🚨 EXCEEDS BOQ: "${boqItem.description}" — Requested ${item.quantity} ${boqItem.unit} exceeds total revised BOQ quantity of ${boqItem.revisedQuantity} ${boqItem.unit}.`
          );
          riskLevel = 'CRITICAL';
        }
        if (item.quantity <= 0) {
          findings.push(`❌ INVALID QTY: "${boqItem.description}" — Requested quantity is ${item.quantity}.`);
          riskLevel = 'CRITICAL';
        }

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

      let officialMrNumber = mr.mrNumber;
      if (riskLevel !== 'CRITICAL' && mr.mrNumber.startsWith('DRAFT-')) {
        const currentYear = new Date().getFullYear();
        const prefix = `MR-${currentYear}-`;

        const lastMr = await prisma.materialRequest.findFirst({
          where: { mrNumber: { startsWith: prefix } },
          orderBy: { mrNumber: 'desc' },
          select: { mrNumber: true },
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

      await prisma.auditLog.create({
        data: {
          userId: actor.id,
          userRole: actor.role,
          moduleName: 'MATERIAL_REQUEST',
          transactionId: mr.id,
          actionType: 'MRF_AI_VALIDATION',
          oldValue: JSON.stringify({ status: mr.status, mrNumber: mr.mrNumber }),
          newValue: JSON.stringify({ status: 'AI_CHECKING', mrNumber: officialMrNumber, riskLevel }),
          remarks: `AI Validation completed (${riskLevel}) on ${officialMrNumber}`,
        },
      });

      revalidatePath(`/material-requests/${mrId}`);
      revalidatePath('/material-requests');
      return {
        ok: true,
        code: riskLevel === 'CRITICAL' ? 'AI_VALIDATION_CRITICAL' : 'AI_VALIDATION_PASSED',
        message:
          riskLevel === 'CRITICAL'
            ? 'AI Validation completed with CRITICAL blocking findings. Review the validation notes before submitting.'
            : `AI Validation passed (${riskLevel} risk). MRF ${officialMrNumber} is ready to submit for review.`,
        status: 'AI_CHECKING',
        mrNumber: officialMrNumber,
        riskLevel,
        findings,
        validationPassHash: passHash,
      };
    });
  } catch (err) {
    return formatSafeMrfWorkflowError(err, diagnosticRef);
  }
}

// Update MR status (workflow transitions) — always returns structured safe result, never crashes Server Action
export async function updateMRStatus(
  mrId: string,
  newStatus: string,
  _userId?: string,
  remarks?: string
): Promise<MrfWorkflowActionResult> {
  const diagnosticRef = makeMrfDiagnosticRef();
  try {
    const actor = await verifySession();
    if (!actor) throw new Error('UBOQ_UNAUTHORIZED: Active authenticated session required');

    const targetStatus = (newStatus || '').trim().toUpperCase();
    const resolvedRows = await prisma.$queryRaw<Array<{ proj: string | null }>>`
      SELECT uboq_resolve_mr_project(${mrId}::text) AS proj
    `;
    const targetProjectId = resolvedRows[0]?.proj;
    if (!targetProjectId) {
      return {
        ok: false,
        code: 'MRF_NOT_FOUND',
        message: 'Material Request could not be located or you do not have access to its project.',
        diagnosticRef,
        retryable: false,
      };
    }

    const result = await withUboqRlsContext(
      { userId: actor.id, sessionVersion: actor.sessionVersion, projectId: targetProjectId },
      async (): Promise<MrfWorkflowActionResult> => {
        const mrCheck = await prisma.materialRequest.findUnique({
          where: { id: mrId },
          select: {
            id: true,
            mrNumber: true,
            status: true,
            projectId: true,
            requesterId: true,
            preparerId: true,
            aiValidationRisk: true,
            validationPassHash: true,
            project: { select: { uboqGovernanceEnabled: true } },
          },
        });
        if (!mrCheck) {
          return {
            ok: false,
            code: 'MRF_NOT_FOUND',
            message: 'Material Request not found.',
            diagnosticRef,
            retryable: false,
          };
        }

        await assertProjectGraphOwnership(prisma, {
          userId: actor.id,
          userRole: actor.role,
          projectId: mrCheck.projectId,
          mrId: mrCheck.id,
        });

        const isSelfCancellingUnapproved =
          targetStatus === 'CANCELLED' &&
          ['DRAFT', 'AI_CHECKING', 'RETURNED'].includes(mrCheck.status) &&
          (mrCheck.requesterId === actor.id || mrCheck.preparerId === actor.id);

        const requiredCapability =
          isSelfCancellingUnapproved
            ? 'UBOQ_MRF_CREATE'
            : ['APPROVED', 'REJECTED', 'CANCELLED', 'VOID'].includes(targetStatus) ||
                (mrCheck.status === 'FOR_REVIEW' && targetStatus === 'RETURNED')
              ? 'UBOQ_MRF_APPROVE'
              : 'UBOQ_MRF_CREATE';

        await assertUboqStageAuthorization(prisma, {
          userId: actor.id,
          projectId: targetProjectId,
          capability: requiredCapability,
        });

        if (mrCheck.status === targetStatus) {
          return {
            ok: true,
            code: 'ALREADY_IN_TARGET_STATUS',
            message: `Material Request ${mrCheck.mrNumber} is already in ${targetStatus.replace('_', ' ')} status. No duplicate reservation was recorded.`,
            status: mrCheck.status,
            mrNumber: mrCheck.mrNumber,
          };
        }

        if (mrCheck.project.uboqGovernanceEnabled && targetStatus === 'APPROVED' && mrCheck.aiValidationRisk === 'CRITICAL') {
          throw new Error('UBOQ_MRF_VALIDATION_FAILED: Cannot approve MaterialRequest with CRITICAL validation findings');
        }

        const governedResult = await transitionGovernedMrfStatusAtomically(prisma, {
          mrId,
          newStatus: targetStatus,
          actorUserId: actor.id,
          actorRole: actor.role,
          remarks,
        });

        if (!governedResult) {
          if (targetStatus === 'APPROVED' && (mrCheck.requesterId === actor.id || mrCheck.preparerId === actor.id)) {
            throw new Error('UBOQ_SOD_VIOLATION: MRF requester/preparer cannot self-approve MaterialRequest (VAL-20)');
          }
          const updateData: Record<string, unknown> = { status: targetStatus };
          if (targetStatus === 'APPROVED') updateData.approverId = actor.id;
          if (targetStatus === 'FOR_REVIEW') updateData.checkerId = actor.id;
          if (targetStatus === 'SUBMITTED' && !mrCheck.preparerId) updateData.preparerId = actor.id;
          if (remarks) updateData.remarks = remarks;

          await prisma.materialRequest.update({
            where: { id: mrId },
            data: updateData,
          });
          await prisma.auditLog.create({
            data: {
              userId: actor.id,
              userRole: actor.role,
              moduleName: 'MATERIAL_REQUEST',
              transactionId: mrId,
              actionType: `MRF_STATUS_${targetStatus}`,
              oldValue: JSON.stringify({ status: mrCheck.status, mrNumber: mrCheck.mrNumber }),
              newValue: JSON.stringify({ status: targetStatus, mrNumber: mrCheck.mrNumber }),
              remarks: remarks ?? `MRF ${mrCheck.mrNumber} transitioned from ${mrCheck.status} to ${targetStatus}`,
            },
          });
        }

        const friendlyStatusMsg: Record<string, string> = {
          SUBMITTED: `Material Request ${mrCheck.mrNumber} submitted for checking.`,
          FOR_REVIEW: `Material Request ${mrCheck.mrNumber} checked and endorsed for final approval.`,
          APPROVED: `Material Request ${mrCheck.mrNumber} approved. Physical resource quantities reserved atomically and routed to Canvassing.`,
          RETURNED: `Material Request ${mrCheck.mrNumber} returned to the preparer for revision.`,
          REJECTED: `Material Request ${mrCheck.mrNumber} rejected.`,
          CANCELLED:
            mrCheck.status === 'APPROVED'
              ? `Material Request ${mrCheck.mrNumber} cancelled and unallocated procurement reservations released.`
              : `Material Request ${mrCheck.mrNumber} cancelled.`,
        };

        return {
          ok: true,
          code: `MRF_${targetStatus}`,
          message: friendlyStatusMsg[targetStatus] ?? `Material Request ${mrCheck.mrNumber} updated to ${targetStatus}.`,
          status: targetStatus,
          mrNumber: mrCheck.mrNumber,
        };
      }
    );

    revalidatePath(`/material-requests/${mrId}`);
    revalidatePath('/material-requests');
    revalidatePath('/procurement/canvassing');
    revalidatePath(`/projects/${targetProjectId}`);
    return result;
  } catch (err) {
    return formatSafeMrfWorkflowError(err, diagnosticRef);
  }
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

/**
 * Addendum D Controlled Benchmark Lifecycle — Step 2: Validate draft benchmark rows & math.
 */
export async function validateProcurementBenchmarkAction(projectId: string): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }
    if ((await cookies()).get('simulatedRole')?.value) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Disable role simulation before validating benchmarks.', diagnosticRef };
    }

    const res = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, { userId: actor.userId, projectId, capability: 'UBOQ_INTAKE_STAGE' });
        await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId });
        return prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion });
          const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { procurementBenchmarkLocked: true } });
          if (project.procurementBenchmarkLocked) {
            throw new Error('BENCHMARK_LOCKED_PROTECTED');
          }
          const rows = await tx.procurementBenchmarkItem.findMany({ where: { projectId } });
          if (rows.length === 0) throw new Error('BENCHMARK_EMPTY_FILE');

          const discrepancies: Array<{ severity: 'CRITICAL' | 'WARNING'; code: string; message: string }> = [];
          for (const row of rows) {
            if (!(Number(row.quantity) > 0)) {
              discrepancies.push({ severity: 'CRITICAL', code: 'NON_POSITIVE_QTY', message: `${row.itemCode || row.description}: quantity must be > 0.` });
            }
            if (!(Number(row.unitCost) > 0)) {
              discrepancies.push({ severity: 'CRITICAL', code: 'NON_POSITIVE_UNIT_COST', message: `${row.itemCode || row.description}: target unit cost must be > 0.` });
            }
            const expectedTotal = Math.round(Number(row.quantity) * Number(row.unitCost) * 100) / 100;
            if (Math.abs(expectedTotal - Math.round(Number(row.totalCost) * 100) / 100) > 0.05) {
              discrepancies.push({
                severity: 'CRITICAL',
                code: 'LINE_MATH_MISMATCH',
                message: `${row.itemCode || row.description}: Qty × Unit Cost (${expectedTotal.toFixed(2)}) disagrees with line total (${Number(row.totalCost).toFixed(2)}).`,
              });
            }
          }
          if (discrepancies.some((d) => d.severity === 'CRITICAL')) {
            return { ok: false as const, discrepancies, itemCount: rows.length, benchmarkTotal: 0 };
          }

          const benchmarkTotal = Math.round(rows.reduce((s, r) => s + Number(r.totalCost || 0), 0) * 100) / 100;
          await tx.procurementBenchmarkItem.updateMany({
            where: { projectId, status: { in: ['DRAFT', 'PENDING', 'VALIDATED'] } },
            data: { status: 'VALIDATED' },
          });
          await tx.auditLog.create({
            data: {
              userId: actor.userId,
              userRole: actor.role,
              moduleName: 'PROCUREMENT_BENCHMARK',
              transactionId: projectId,
              actionType: 'BENCHMARK_VALIDATED',
              newValue: JSON.stringify({ projectId, itemCount: rows.length, benchmarkTotal, validatedAt: new Date().toISOString() }),
              remarks: `Procurement Benchmark validated (${rows.length} items, PHP ${benchmarkTotal.toFixed(2)}).`,
            },
          });
          return { ok: true as const, discrepancies: [], itemCount: rows.length, benchmarkTotal };
        });
      }
    );

    if (!res.ok) {
      return {
        ok: false,
        code: 'BENCHMARK_VALIDATION_DISCREPANCY',
        message: `Validation blocked: ${res.discrepancies.length} critical discrepancy(ies) found. Correct the source workbook before submission.`,
        discrepancies: res.discrepancies,
        diagnosticRef,
      };
    }

    revalidatePath(`/projects/${projectId}`);
    return {
      ok: true,
      lifecycleStage: 'VALIDATED',
      itemCount: res.itemCount,
      benchmarkTotal: res.benchmarkTotal,
      message: `Procurement Benchmark validated (${res.itemCount} physical materials · PHP ${res.benchmarkTotal.toLocaleString('en-PH', { minimumFractionDigits: 2 })}). Ready to submit for approval.`,
    };
  } catch (err) {
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

/**
 * Addendum D Controlled Benchmark Lifecycle — Step 3: Submit validated benchmark for independent approval.
 */
export async function submitProcurementBenchmarkForApprovalAction(projectId: string): Promise<BenchmarkActionResult> {
  const diagnosticRef = makeBenchmarkDiagnosticRef();
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Active authenticated session required.', diagnosticRef };
    }
    if ((await cookies()).get('simulatedRole')?.value) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Disable role simulation before submitting benchmarks.', diagnosticRef };
    }

    const result = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertUboqStageAuthorization(prisma, { userId: actor.userId, projectId, capability: 'UBOQ_INTAKE_STAGE' });
        await assertProjectGraphOwnership(prisma, { userId: actor.userId, userRole: actor.role, projectId });
        return prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion });
          const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { procurementBenchmarkLocked: true } });
          if (project.procurementBenchmarkLocked) throw new Error('BENCHMARK_LOCKED_PROTECTED');

          const rows = await tx.procurementBenchmarkItem.findMany({ where: { projectId } });
          if (rows.length === 0) throw new Error('BENCHMARK_EMPTY_FILE');
          for (const row of rows) {
            if (!(Number(row.quantity) > 0) || !(Number(row.unitCost) > 0)) {
              throw new Error('BENCHMARK_VALIDATION_DISCREPANCY: Cannot submit benchmark with non-positive quantities or unit costs.');
            }
            const expectedTotal = Math.round(Number(row.quantity) * Number(row.unitCost) * 100) / 100;
            if (Math.abs(expectedTotal - Math.round(Number(row.totalCost) * 100) / 100) > 0.05) {
              throw new Error('BENCHMARK_VALIDATION_DISCREPANCY: Resolve line-item calculation mismatches before submitting.');
            }
          }

          const benchmarkTotal = Math.round(rows.reduce((s, r) => s + Number(r.totalCost || 0), 0) * 100) / 100;
          await tx.procurementBenchmarkItem.updateMany({
            where: { projectId, status: { in: ['DRAFT', 'PENDING', 'VALIDATED', 'FOR_APPROVAL'] } },
            data: { status: 'FOR_APPROVAL' },
          });
          await tx.auditLog.create({
            data: {
              userId: actor.userId,
              userRole: actor.role,
              moduleName: 'PROCUREMENT_BENCHMARK',
              transactionId: projectId,
              actionType: 'BENCHMARK_SUBMITTED_FOR_APPROVAL',
              newValue: JSON.stringify({
                projectId,
                submitterUserId: actor.userId,
                submitterRole: actor.role,
                itemCount: rows.length,
                benchmarkTotal,
                submittedAt: new Date().toISOString(),
              }),
              remarks: `Procurement Benchmark submitted for independent approval (${rows.length} items, PHP ${benchmarkTotal.toFixed(2)}).`,
            },
          });
          return { itemCount: rows.length, benchmarkTotal };
        });
      }
    );

    revalidatePath(`/projects/${projectId}`);
    return {
      ok: true,
      lifecycleStage: 'FOR_APPROVAL',
      itemCount: result.itemCount,
      benchmarkTotal: result.benchmarkTotal,
      message: `Procurement Benchmark submitted for independent approval (${result.itemCount} items). An independent authorized approver must approve and lock it.`,
    };
  } catch (err) {
    return formatSafeBenchmarkError(err, diagnosticRef);
  }
}

/**
 * Addendum D Controlled Benchmark Lifecycle — Step 4 & 5:
 * Approve & Lock Procurement Benchmark (with SoD enforcement) + Automatic Idempotent Master Materials List Generation.
 */
export async function approveAndLockProcurementBenchmarkAction(projectId: string): Promise<BenchmarkActionResult> {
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
    let autoGeneratedMmlCount = 0;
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
            if (!lock && (rows.some(r=>!['DRAFT','PENDING','VALIDATED','FOR_APPROVAL','CANCELLED','VOID'].includes(String(r.status))) ||
              await tx.materialRequest.count({where:{projectId}}) ||
              await tx.commitmentLedger.count({where:{projectId}}))) throw new Error('BASELINE_IN_USE');

            // Addendum D SoD & discrepancy enforcement when approving & locking Procurement Benchmark
            let submitterIdForAudit: string | null = null;
            if (!master && lock) {
              const latestSubmission = await tx.auditLog.findFirst({
                where: {
                  moduleName: 'PROCUREMENT_BENCHMARK',
                  transactionId: projectId,
                  actionType: 'BENCHMARK_SUBMITTED_FOR_APPROVAL',
                },
                orderBy: { createdAt: 'desc' },
                select: { userId: true },
              });
              submitterIdForAudit = latestSubmission?.userId || null;
              if (submitterIdForAudit && submitterIdForAudit === actor.userId) {
                throw new Error(
                  'UBOQ_SOD_VIOLATION: The preparer/submitter cannot self-approve and lock the Procurement Benchmark. An independent authorized approver is required.'
                );
              }
              for (const row of rows) {
                if (!(Number(row.quantity) > 0) || !(Number(row.unitCost) > 0)) {
                  throw new Error('BENCHMARK_VALIDATION_DISCREPANCY: Cannot lock benchmark while items have zero/negative quantities or unit costs.');
                }
                const expectedTotal = Math.round(Number(row.quantity) * Number(row.unitCost) * 100) / 100;
                if (Math.abs(expectedTotal - Math.round(Number(row.totalCost) * 100) / 100) > 0.05) {
                  throw new Error('BENCHMARK_VALIDATION_DISCREPANCY: Unresolved line-item math discrepancy blocks locking.');
                }
              }
            }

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

            if (!master && lock) {
              // Mark all benchmark items APPROVED
              await tx.procurementBenchmarkItem.updateMany({
                where: { projectId },
                data: { status: 'APPROVED' },
              });

              // Addendum D Step 5 (W2.3): Automatic, transactional, idempotent Master Materials List generation upon lock.
              // Preserves existing approved VOs and never creates duplicate resources on repeat lock/sync.
              const [existingCanonicalCount, existingNonVoConsCount] = await Promise.all([
                tx.uboqCanonicalResourceAccount.count({ where: { projectId } }),
                tx.consolidatedBOQItem.count({ where: { projectId, isVariationItem: false } }),
              ]);

              if (existingCanonicalCount === 0 && existingNonVoConsCount === 0 && rows.length > 0) {
                const latestImportAudit = await tx.auditLog.findFirst({
                  where: {
                    moduleName: 'PROCUREMENT_BENCHMARK',
                    transactionId: projectId,
                    actionType: 'BENCHMARK_IMPORTED',
                  },
                  orderBy: { createdAt: 'desc' },
                  select: { newValue: true },
                });
                let importedMeta: Record<string, any> = {};
                try {
                  importedMeta = JSON.parse(latestImportAudit?.newValue || '{}');
                } catch {
                  importedMeta = {};
                }
                const sourceDocId = typeof importedMeta.sourceDocumentId === 'string' ? importedMeta.sourceDocumentId : null;
                const sourceSheet = typeof importedMeta.selectedSheet === 'string' ? importedMeta.selectedSheet : 'Procurement_Benchmark';

                // Consolidate identical material specifications and units while preserving full traceability
                const groups = new Map<
                  string,
                  {
                    itemCode: string;
                    category: string;
                    description: string;
                    unit: string;
                    quantity: number;
                    totalCost: number;
                    rows: typeof rows;
                  }
                >();

                for (const r of rows) {
                  const cleanCode = String(r.itemCode || '').trim();
                  const cleanDesc = String(r.description || '').trim();
                  const cleanUnit = String(r.unit || 'unit').trim();
                  const cleanCat = String(r.category || '').trim();
                  const key = `${cleanCode.toLowerCase()}||${cleanDesc.toLowerCase()}||${cleanUnit.toLowerCase()}`;
                  const existing = groups.get(key);
                  if (existing) {
                    existing.quantity = Math.round((existing.quantity + Number(r.quantity || 0)) * 10000) / 10000;
                    existing.totalCost = Math.round((existing.totalCost + Number(r.totalCost || 0)) * 100) / 100;
                    existing.rows.push(r);
                  } else {
                    groups.set(key, {
                      itemCode: cleanCode,
                      category: cleanCat || 'Materials',
                      description: cleanDesc,
                      unit: cleanUnit,
                      quantity: Math.round(Number(r.quantity || 0) * 10000) / 10000,
                      totalCost: Math.round(Number(r.totalCost || 0) * 100) / 100,
                      rows: [r],
                    });
                  }
                }

                let idx = 1;
                for (const grp of groups.values()) {
                  const unitCost = grp.quantity > 0 ? Math.round((grp.totalCost / grp.quantity) * 10000) / 10000 : 0;
                  const code = grp.itemCode || `MAT-${String(idx).padStart(3, '0')}`;
                  idx++;

                  const cons = await tx.consolidatedBOQItem.create({
                    data: {
                      projectId,
                      itemCode: code,
                      category: grp.category,
                      description: grp.description,
                      unit: grp.unit,
                      quantity: grp.quantity,
                      revisedQuantity: grp.quantity,
                      unitCost,
                      totalCost: grp.totalCost,
                      revisedTotalCost: grp.totalCost,
                      remainingBenchmarkQuantity: grp.quantity,
                      status: 'APPROVED',
                      isVariationItem: false,
                      isUboqResourceGoverned: true,
                    },
                  });

                  for (const srcRow of grp.rows) {
                    await tx.bOQMapping.create({
                      data: {
                        mappingType: grp.rows.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
                        allocationPercentage: 100,
                        allocationQuantity: srcRow.quantity,
                        aiConfidenceScore: 100,
                        status: 'APPROVED',
                        procurementBenchmarkItemId: srcRow.id,
                        consolidatedBoqItemId: cons.id,
                      },
                    });
                  }

                  const specSig = crypto
                    .createHash('sha256')
                    .update(`${code.toLowerCase()}|${grp.description.toLowerCase()}|${grp.unit.toLowerCase()}`)
                    .digest('hex');

                  const acct = await tx.uboqCanonicalResourceAccount.create({
                    data: {
                      projectId,
                      consolidatedBoqItemId: cons.id,
                      resourceCode: code,
                      resourceDescription: grp.description,
                      resourceSpec: grp.category ? `${grp.category} — ${grp.description}` : grp.description,
                      specSignatureHash: specSig,
                      resourceClass: 'MATERIAL',
                      fulfillmentChannel: 'SUPPLIER_PO',
                      resourceUomNormalized: grp.unit,
                      uomDimensionFamily: inferUomDimensionFamilyForBenchmark(grp.unit),
                      activeApprovedQty: grp.quantity,
                      remainingProcurementQty: grp.quantity,
                      targetResourceUnitCost: unitCost,
                    },
                  });

                  const prr = await tx.uboqProcurementResourceRequirement.create({
                    data: {
                      canonicalResourceId: acct.id,
                      projectId,
                      consolidatedBoqItemId: cons.id,
                      versionNumber: 1,
                      status: 'APPROVED',
                      takeoffBasis: 'SUMMARY_ONLY_VERIFIED',
                      requiredQty: grp.quantity,
                      benchmarkUnitCost: unitCost,
                      procurementBudget: grp.totalCost,
                      sourceDocumentId: sourceDocId,
                      sourceSheetName: sourceSheet,
                      preparedById: submitterIdForAudit || actor.userId,
                      approvedById: actor.userId,
                      approvedAt: new Date(),
                    },
                  });

                  await tx.uboqCanonicalResourceAccount.update({
                    where: { id: acct.id },
                    data: { activeApprovedPrId: prr.id },
                  });

                  autoGeneratedMmlCount++;
                }

                await tx.project.update({
                  where: { id: projectId },
                  data: { consolidatedBOQLocked: true },
                });

                await tx.auditLog.create({
                  data: {
                    userId: actor.userId,
                    userRole: actor.role,
                    moduleName: 'MASTER_MATERIALS',
                    transactionId: projectId,
                    actionType: 'MML_AUTO_GENERATED_ON_BENCHMARK_LOCK',
                    newValue: JSON.stringify({
                      projectId,
                      generatedMaterialCount: autoGeneratedMmlCount,
                      sourceBenchmarkItems: rows.length,
                      autoLocked: true,
                    }),
                    remarks: `Automatically generated and locked Master Materials List (${autoGeneratedMmlCount} consolidated physical materials) upon Procurement Benchmark lock.`,
                  },
                });
              } else {
                // Idempotent sync: existing MML preserved with zero duplicate records
                if (!project.consolidatedBOQLocked) {
                  await tx.project.update({
                    where: { id: projectId },
                    data: { consolidatedBOQLocked: true },
                  });
                }
                await tx.auditLog.create({
                  data: {
                    userId: actor.userId,
                    userRole: actor.role,
                    moduleName: 'MASTER_MATERIALS',
                    transactionId: projectId,
                    actionType: 'MML_AUTO_SYNC_IDEMPOTENT',
                    newValue: JSON.stringify({
                      projectId,
                      existingCanonicalCount,
                      existingNonVoConsCount,
                    }),
                    remarks: 'Master Materials List already populated; preserved idempotently with zero duplicates.',
                  },
                });
              }
            }

            await tx.auditLog.create({data:{userId:actor.userId,userRole:actor.role,moduleName:master?'MASTER_MATERIALS':'PROCUREMENT_BENCHMARK',
              transactionId:projectId,actionType:lock?(!master?'BENCHMARK_APPROVED_AND_LOCKED':'BASELINE_LOCKED'):'BASELINE_UNLOCKED',newValue:JSON.stringify({projectId,kind,lock,autoGeneratedMmlCount})}});
          },
          { maxWait: 15000, timeout: 60000 }
        );
      }
    );

    revalidatePath(`/projects/${projectId}`);
    revalidatePath('/projects');
    revalidatePath('/material-requests');
    const autoSuffix =
      kind === 'benchmark' && lock && autoGeneratedMmlCount > 0
        ? ` Master Materials List automatically generated and locked (${autoGeneratedMmlCount} consolidated materials).`
        : kind === 'benchmark' && lock
          ? ' Master Materials List synchronized and locked.'
          : '';
    return {
      ok: true,
      lifecycleStage: lock ? 'LOCKED' : 'DRAFT',
      autoGeneratedMmlCount,
      message: (kind === 'benchmark' ? 'Procurement Benchmark' : 'Master Materials List') + (lock ? ' approved and locked.' : ' unlocked.') + autoSuffix,
    };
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

export async function deleteProject(_projectId: string) {
  throw new Error(
    'GOVERNED_PROJECT_DELETE_REQUIRED: Direct project deletion has been retired. Submit a Project Director request under Settings -> Project Reset, Deletion & Recovery Management for independent Super Administrator approval.'
  );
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

// Read and verify the registered source workbook for the Procurement Benchmark.
// Works across ALL environments (Local, QA, Preview, Production) and resolves either the explicit
// BENCHMARK_IMPORTED AuditLog document OR the project's vaulted ProcurementBenchmark / DirectCost spreadsheet.
export async function compareRegisteredBenchmark(projectId: string) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return null;

    const resolved = await withUboqRlsContext(
      { userId: actor.userId, sessionVersion: actor.sessionVersion, projectId },
      async () => {
        await assertProjectGraphOwnership(prisma, {
          userId: actor.userId,
          userRole: actor.role,
          projectId,
        });

        const latest = await prisma.auditLog
          .findFirst({
            where: {
              moduleName: 'PROCUREMENT_BENCHMARK',
              transactionId: projectId,
              actionType: 'BENCHMARK_IMPORTED',
            },
            orderBy: { createdAt: 'desc' },
            select: { newValue: true },
          })
          .catch(() => null);

        let audit: Record<string, any> = {};
        try {
          audit = JSON.parse(latest?.newValue || '{}');
        } catch {
          audit = {};
        }

        const auditDocId =
          audit.projectId === projectId && typeof audit.sourceDocumentId === 'string'
            ? audit.sourceDocumentId
            : null;
        const expectedAuditHash =
          typeof audit.sourceSha256Hash === 'string' ? audit.sourceSha256Hash : null;

        if (auditDocId) {
          const doc = await prisma.uboqSourceDocument.findFirst({
            where: { id: auditDocId, projectId },
            select: { id: true, fileName: true, mimeType: true, sha256Hash: true, storageUri: true },
          });
          if (doc && (!expectedAuditHash || doc.sha256Hash === expectedAuditHash)) {
            return { doc, matchedSource: 'AUDIT_LINKED' as const };
          }
        }

        // Vault fallback: locate the project's stored Procurement Benchmark / Contractor Direct Cost workbook
        const candidates = await prisma.uboqSourceDocument.findMany({
          where: {
            projectId,
            documentRole: { in: ['PROCUREMENT', 'AGENCY_ESTIMATE', 'DUPA', 'OTHER'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: { id: true, fileName: true, documentRole: true, mimeType: true, sha256Hash: true, storageUri: true },
        });

        const spreadsheets = candidates.filter((d) => /\.(xlsx|xls|csv)$/i.test(d.fileName));
        if (spreadsheets.length === 0) return null;

        // Prioritize explicit Procurement Benchmark / Direct Cost / Contractor Target workbooks
        const scored = spreadsheets
          .map((d) => {
            const fn = d.fileName.toLowerCase();
            let score = 0;
            if (/procurement.*benchmark|benchmark/i.test(fn)) score += 100;
            else if (/contractor.*direct|direct.*cost|target.*budget/i.test(fn)) score += 80;
            else if (/master.*material|materials.*list/i.test(fn)) score += 50;
            else if (/agency.*direct|ade|dupa/i.test(fn)) score += 30;
            if (d.documentRole === 'PROCUREMENT') score += 40;
            return { doc: d, score };
          })
          .sort((a, b) => b.score - a.score);

        return { doc: scored[0].doc, matchedSource: 'VAULT_MATCHED' as const };
      }
    );

    if (!resolved?.doc) return null;
    const { doc: storedDoc, matchedSource } = resolved;

    const vault = resolveUboqVaultStorageProvider();
    const verified = await vault.getAndVerify({
      storageUri: storedDoc.storageUri,
      expectedProjectId: projectId,
      expectedSha256Hash: storedDoc.sha256Hash,
    });

    const parsed = await parseProcurementBenchmarkBuffer(
      storedDoc.fileName,
      verified.buffer,
      storedDoc.mimeType
    );
    return {
      sourceDocumentId: storedDoc.id,
      fileName: storedDoc.fileName,
      sha256Prefix: storedDoc.sha256Hash.slice(0, 12),
      matchedSource,
      sheet: parsed.selectedSheet,
      block: parsed.selectedBlockLabel,
      items: [...parsed.items],
      amount: parsed.totalBenchmarkAmount,
      footer: parsed.worksheetTotal ?? null,
    };
  } catch {
    return null;
  }
}
