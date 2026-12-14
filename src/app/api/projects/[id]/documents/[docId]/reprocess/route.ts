import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { withUboqRlsContext, applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';
import { resolveUboqVaultStorageProvider } from '@/lib/uboq/storage/vault-storage';
import { resolveEffectiveHeaderAccessContext } from '@/lib/uboq/ux-helpers';
import { extractUniversalDocumentPackage } from '@/lib/uboq/intake/parsers';
import { streamVerifiedXlsxWorksheets } from '@/lib/uboq/intake/xlsx-streaming-reader';
import type { Prisma } from '@prisma/client';
import type { ReconcilerWorksheetInput } from '@/lib/uboq/awarded-boq-reconciler';
import {
  buildSignalsFromContractExtraction,
  classifyDocumentProjectRelevance,
  classifyExtractedFieldRelevance,
  extractWorkbookIdentitySignals,
  type DocumentRelevanceAssessment,
} from '@/lib/uboq/project-relevance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_CACHE = { 'Cache-Control': 'private, no-store' };

function makeDiagnosticRef(): string {
  return `DIAG-OCR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function classifySafeExtractionErrorCode(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/UBOQ_OCR_TRAINEDDATA_MISSING/i.test(msg)) return 'UBOQ_OCR_TRAINEDDATA_MISSING';
  if (/UBOQ_OCR_WORKER_SCRIPT_MISSING/i.test(msg)) return 'UBOQ_OCR_WORKER_SCRIPT_MISSING';
  if (/UBOQ_OCR_TIMEOUT/i.test(msg)) return 'UBOQ_OCR_TIMEOUT';
  if (/UBOQ_PDF_WORKER_UNAVAILABLE/i.test(msg)) return 'UBOQ_PDF_WORKER_UNAVAILABLE';
  if (/VAULT|INTEGRITY|HASH/i.test(msg)) return 'UBOQ_VAULT_INTEGRITY_ERROR';
  return 'UBOQ_DOCUMENT_EXTRACTION_FAILED';
}

/**
 * Authorized, idempotent reprocessing of an existing immutable UboqSourceDocument.
 * Retrieves the original bytes from the private encrypted vault, verifies SHA-256 integrity,
 * re-runs OCR / PDF / Office extraction, and updates derived extraction metadata ONLY —
 * preserving original file identity, SHA-256, and immutability without requiring duplicate upload
 * and without auto-approving or locking contractual/financial records.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; docId: string }> }
) {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: NO_CACHE });
  }

  const rawSimulatedRole = request.cookies.get('simulatedRole')?.value || null;
  const accessContext = resolveEffectiveHeaderAccessContext(actor.role, rawSimulatedRole);
  if (accessContext.isSimulating) {
    return NextResponse.json(
      {
        error: 'SIMULATION_WRITE_BLOCKED',
        message: 'Document reprocessing is disabled while previewing another role.',
      },
      { status: 403, headers: NO_CACHE }
    );
  }

  const { id: projectId, docId } = await context.params;
  const diagnosticRef = makeDiagnosticRef();

  try {
    return await withUboqRlsContext(
      { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          projectId,
          userId: actor.userId,
          capability: 'UBOQ_INTAKE_STAGE',
        });
        await requireProjectDocumentPermission(actor.role, 'canUploadAttachment');

        const { doc, projectRecord, priorDocs, boqDoc } = await prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });
          const [targetDoc, proj, docs, latestBoq] = await Promise.all([
            tx.uboqSourceDocument.findFirst({
              where: { id: docId, projectId },
              select: {
                id: true,
                projectId: true,
                fileName: true,
                mimeType: true,
                documentRole: true,
                sha256Hash: true,
                storageUri: true,
                metadataJson: true,
              },
            }),
            tx.project.findUnique({
              where: { id: projectId },
              select: { id: true, name: true, contractNumber: true, client: true, location: true, contractAmount: true },
            }),
            tx.uboqSourceDocument.findMany({
              where: { projectId },
              select: { id: true, metadataJson: true },
              take: 30,
            }),
            tx.uboqSourceDocument.findFirst({
              where: { projectId, documentRole: 'CONTRACT_BOQ' },
              orderBy: { createdAt: 'desc' },
              select: { id: true, metadataJson: true },
            }),
          ]);
          return { doc: targetDoc, projectRecord: proj, priorDocs: docs, boqDoc: latestBoq };
        });

        if (!doc || !projectRecord) {
          return NextResponse.json(
            { error: 'DOCUMENT_NOT_FOUND', diagnosticRef },
            { status: 404, headers: NO_CACHE }
          );
        }

        // Retrieve & verify immutable original bytes from private encrypted vault (no re-upload!)
        const vault = resolveUboqVaultStorageProvider();
        const verified = await vault.getAndVerify({
          storageUri: doc.storageUri,
          expectedProjectId: projectId,
          expectedSha256Hash: doc.sha256Hash,
        });
        const buffer = verified.buffer;

        const knownRefs: string[] = [];
        for (const pd of priorDocs) {
          if (pd.id === doc.id) continue;
          const m = pd.metadataJson && typeof pd.metadataJson === 'object' ? (pd.metadataJson as Record<string, unknown>) : null;
          const ce = m?.contractExtraction && typeof m.contractExtraction === 'object' ? (m.contractExtraction as Record<string, unknown>) : null;
          const f = ce?.fields && typeof ce.fields === 'object' ? (ce.fields as Record<string, { value?: unknown } | null>) : null;
          for (const key of ['projectReference', 'contractReference', 'noticeOfAwardRef', 'noticeToProceedRef']) {
            if (typeof f?.[key]?.value === 'string') knownRefs.push(String(f[key]!.value));
          }
        }

        const selectedIdentity = {
          projectId: projectRecord.id,
          projectName: projectRecord.name,
          contractNumber: projectRecord.contractNumber,
          clientName: projectRecord.client,
          location: projectRecord.location,
          knownReferences: knownRefs,
        };

        const existingMeta =
          doc.metadataJson && typeof doc.metadataJson === 'object'
            ? (doc.metadataJson as Record<string, unknown>)
            : {};

        let contractExtraction: Record<string, unknown> | null = null;
        let fieldRelevance: unknown = existingMeta.fieldRelevance ?? null;
        let projectRelevance: DocumentRelevanceAssessment | null =
          (existingMeta.projectRelevance as DocumentRelevanceAssessment | null) ?? null;
        let compactBoqVerification: Record<string, unknown> | null = null;
        let effectiveDocumentRole: string = doc.documentRole;
        let extractedForStaging: Awaited<ReturnType<typeof extractUniversalDocumentPackage>> | null = null;
        let extractionVerified = false;
        let extractionErrorCode: string | null = null;

        try {
          const isXlsx =
            /\.xlsx$/i.test(doc.fileName) ||
            doc.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          if (isXlsx && doc.documentRole !== 'CONTRACT') {
            const previewSheets: ReconcilerWorksheetInput[] = [];
            await streamVerifiedXlsxWorksheets(buffer, ({ sheetName, isHidden, rows }) => {
              if (!isHidden && previewSheets.length < 4) {
                previewSheets.push({ sheetName, rows: rows.slice(0, 15) });
              }
            });
            const extracted = await extractUniversalDocumentPackage(doc.fileName, buffer, {
              declaredMimeType: doc.mimeType,
            });
            if (extracted.blockingErrors.length > 0) {
              extractionVerified = false;
              extractionErrorCode = 'UBOQ_SEC_FORMULA_INJECTION_BLOCKED';
              extractedForStaging = null;
              compactBoqVerification = null;
            } else {
              extractedForStaging = extracted;

              const ver = extracted.awardedBoqVerification;
              if (ver && (ver.counts.payItems > 0 || (ver.financialSummary?.detailedPayItemCount ?? 0) > 0)) {
                compactBoqVerification = {
                  calculationCheck: ver.calculationCheck,
                  formulaCheck: ver.formulaCheck,
                  workbookStatedGrandTotal: ver.workbookStatedGrandTotal,
                  recalculatedTotal: ver.recalculatedTotal,
                  roundingDecimals: ver.roundingDecimals,
                  counts: ver.counts,
                  ...(ver.worksheetRoles ? { worksheetRoles: ver.worksheetRoles } : {}),
                  ...(ver.financialSummary ? { financialSummary: ver.financialSummary } : {}),
                  priceComponents: ver.priceComponents,
                  discrepancies: ver.discrepancies.slice(0, 100),
                };
                if (
                  doc.documentRole === 'AGENCY_ESTIMATE' &&
                  (/\bawarded\b/i.test(doc.fileName) ||
                    ver.worksheetRoles?.some((w) => w.role === 'PRIMARY_BOQ' && (w.pricedItemCount ?? 0) > 0))
                ) {
                  effectiveDocumentRole = 'CONTRACT_BOQ';
                }
              }

              const wbSignals = extractWorkbookIdentitySignals(doc.fileName, previewSheets, effectiveDocumentRole);
              projectRelevance = classifyDocumentProjectRelevance(selectedIdentity, wbSignals);
              fieldRelevance = classifyExtractedFieldRelevance({ workbookSignals: wbSignals });
              extractionVerified = true;
            }
          } else {
            const extracted = await extractUniversalDocumentPackage(doc.fileName, buffer, {
              declaredMimeType: doc.mimeType,
            });
            if (extracted.blockingErrors.length > 0) {
              extractionVerified = false;
              extractionErrorCode = 'UBOQ_SEC_FORMULA_INJECTION_BLOCKED';
            } else if (extracted.contractExtraction) {
              contractExtraction = {
                ...extracted.contractExtraction,
                sourceDocumentId: doc.id,
                sourceSha256: doc.sha256Hash,
              };
              const fullText = (extracted.extractedTextPages ?? []).map((p) => p.text).join('\n');
              fieldRelevance = classifyExtractedFieldRelevance({
                contractDoc: extracted.contractExtraction,
                fullText,
              });
              projectRelevance = classifyDocumentProjectRelevance(
                selectedIdentity,
                buildSignalsFromContractExtraction(extracted.contractExtraction, doc.documentRole)
              );
              extractionVerified = true;
            } else {
              extractionVerified = false;
              extractionErrorCode = 'UBOQ_NO_EXTRACTABLE_TEXT_FOUND';
            }
          }
        } catch (err) {
          extractionVerified = false;
          extractionErrorCode = classifySafeExtractionErrorCode(err);
          console.error('[UBOQ_REPROCESS_FAILED]', JSON.stringify({ diagnosticRef, projectId, docId, code: extractionErrorCode }));
        }

        // Non-mutating BOQ reconciliation check against stored Awarded BOQ recalculated total
        const boqMeta =
          boqDoc?.metadataJson && typeof boqDoc.metadataJson === 'object'
            ? (boqDoc.metadataJson as Record<string, unknown>)
            : null;
        const boqVer =
          boqMeta?.awardedBoqVerification && typeof boqMeta.awardedBoqVerification === 'object'
            ? (boqMeta.awardedBoqVerification as { recalculatedTotal?: number })
            : null;
        const boqRecalculatedTotal =
          typeof boqVer?.recalculatedTotal === 'number' && Number.isFinite(boqVer.recalculatedTotal)
            ? boqVer.recalculatedTotal
            : null;
        const extractedFields =
          contractExtraction?.fields && typeof contractExtraction.fields === 'object'
            ? (contractExtraction.fields as { awardedAmount?: { value?: number } | null })
            : null;
        const extractedAwardAmount =
          typeof extractedFields?.awardedAmount?.value === 'number' ? extractedFields.awardedAmount.value : null;
        const boqVariance =
          boqRecalculatedTotal !== null && extractedAwardAmount !== null
            ? Math.round((extractedAwardAmount - boqRecalculatedTotal) * 100) / 100
            : null;
        const boqReconciled = boqVariance !== null && Math.abs(boqVariance) <= 0.01;

        const processingStatus = !extractionVerified
          ? 'PROCESSING_FAILED'
          : boqReconciled
            ? 'RECONCILED'
            : contractExtraction
              ? 'VERIFICATION_REQUIRED'
              : 'EXTRACTED';

        const nextMeta: Record<string, unknown> = {
          ...existingMeta,
          processingStatus,
          extractionVerified,
          extractionErrorCode,
          lastDiagnosticRef: extractionErrorCode ? diagnosticRef : null,
          reprocessedAt: new Date().toISOString(),
          reprocessedByUserId: actor.userId,
          effectiveDocumentRole,
          reviewState: extractionVerified ? 'PENDING_AUTHORIZATION_CONFIRMATION' : 'UNVERIFIED_EXTRACTION_HOLD',
          financialProcessingHeld: true, // Always requires explicit authorized confirmation before live contract mutation
          operationalProcessingHeld: !extractionVerified,
          ...(compactBoqVerification ? { awardedBoqVerification: compactBoqVerification } : {}),
          ...(contractExtraction ? { contractExtraction } : {}),
          ...(fieldRelevance ? { fieldRelevance } : {}),
          ...(projectRelevance ? { projectRelevance } : {}),
          ...(boqRecalculatedTotal !== null && extractedAwardAmount !== null
            ? {
                boqReconciliationPreview: {
                  boqRecalculatedTotal,
                  extractedAwardAmount,
                  variance: boqVariance,
                  matches: boqReconciled,
                  requiresAuthorizedConfirmation: true,
                },
              }
            : {}),
        };

        // Persist L1 sections & L2 extraction candidates ONLY if none exist yet for this immutable
        // source document (idempotent backfill when a multi-sheet BOQ was initially stored evidence-only),
        // and persist the derived extraction overlay in append-only AuditLog so UboqSourceDocument remains
        // strictly immutable under least-privilege runtime DB custody (SELECT + INSERT only).
        let persistedCandidateCount = 0;
        await prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });

          if (
            extractionVerified &&
            extractedForStaging &&
            extractedForStaging.blockingErrors.length === 0 &&
            extractedForStaging.candidates.length > 0 &&
            compactBoqVerification
          ) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'uboq_reprocess_' + doc.id}))`;
            const existingCandCount = await tx.uboqExtractionCandidate.count({
              where: { sourceDocumentId: doc.id },
            });
            if (existingCandCount === 0) {
              const existingSections = await tx.uboqDocumentSection.findMany({
                where: { sourceDocumentId: doc.id },
                select: { id: true, sheetOrPageRef: true },
              });
              const sectionByRef = new Map<string, string>(
                existingSections.map((s) => [s.sheetOrPageRef, s.id])
              );
              for (const sec of extractedForStaging.sections) {
                if (!sectionByRef.has(sec.sheetOrPageRef)) {
                  const createdSec = await tx.uboqDocumentSection.create({
                    data: {
                      sourceDocumentId: doc.id,
                      sectionType: sec.sectionType,
                      sheetOrPageRef: sec.sheetOrPageRef,
                      sectionTitle: sec.sectionTitle,
                      displayOrder: sec.displayOrder,
                      layoutMetaJson: sec.headerMap,
                    },
                  });
                  sectionByRef.set(sec.sheetOrPageRef, createdSec.id);
                }
              }

              const isAwardedContractBoq = effectiveDocumentRole === 'CONTRACT_BOQ';
              const rowsToCreate = extractedForStaging.candidates.map((cand) => {
                const alertsCount = Array.isArray(cand.securityAlerts) ? cand.securityAlerts.length : 0;
                const isClassified = Boolean(cand.rowClassification);
                const effectiveRequiresReview =
                  isAwardedContractBoq && isClassified ? alertsCount > 0 : Boolean(cand.requiresHumanReview);
                return {
                  sourceDocumentId: doc.id,
                  sectionId: sectionByRef.get(cand.sheetOrPageRef) ?? null,
                  sourceRowNumber: cand.sourceRowNumber,
                  sourceCellRef: cand.sourceCellRef,
                  mappedCanonicalId: Object.keys(cand.mappedFields).join(','),
                  rawValueText: JSON.stringify(cand.mappedFields),
                  rawFormulaText: Object.keys(cand.rawFormulas).length > 0 ? JSON.stringify(cand.rawFormulas) : null,
                  parsedJson: {
                    mappedFields: cand.mappedFields,
                    cellCoordinates: cand.cellCoordinates ?? {},
                    ...(cand.rowClassification ? { rowClassification: cand.rowClassification } : {}),
                  } as unknown as Prisma.InputJsonValue,
                  confidenceScore: cand.confidenceScore,
                  extractionMethod: cand.extractionMethod,
                  requiresHumanReview: effectiveRequiresReview,
                  reviewDecision: effectiveRequiresReview ? 'PENDING_HUMAN_REVIEW' : 'AUTO_VERIFIED_DETERMINISTIC',
                };
              });

              await tx.uboqExtractionCandidate.createMany({ data: rowsToCreate });
              persistedCandidateCount = rowsToCreate.length;
            }
          }

          await tx.auditLog.create({
            data: {
              userId: actor.userId,
              userRole: actor.role,
              moduleName: 'UBOQ_DOCUMENT_PROCESSING',
              transactionId: doc.id,
              actionType: 'UBOQ_DOCUMENT_REPROCESSED',
              newValue: JSON.stringify({
                projectId,
                sourceSha256Hash: doc.sha256Hash,
                ...nextMeta,
              }),
              remarks: `Idempotent document reprocess (${processingStatus}) for ${doc.fileName}`,
            },
          });
        });

        return NextResponse.json(
          {
            id: doc.id,
            sha256Hash: doc.sha256Hash,
            effectiveDocumentRole,
            processingStatus,
            extractionVerified,
            extractionErrorCode,
            diagnosticRef: extractionErrorCode ? diagnosticRef : null,
            persistedCandidateCount,
            awardedBoqVerification: compactBoqVerification,
            contractExtraction,
            projectRelevance,
            boqReconciliationPreview: nextMeta.boqReconciliationPreview ?? null,
          },
          { status: extractionVerified ? 200 : 422, headers: NO_CACHE }
        );
      }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'REPROCESS_FAILED';
    const forbidden = /UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|SPOOFING|DENIED|CROSS_PROJECT/i.test(msg);
    const code = forbidden ? 'ACCESS_DENIED' : classifySafeExtractionErrorCode(err);
    console.error('[UBOQ_REPROCESS_ROUTE_ERROR]', JSON.stringify({ diagnosticRef, projectId, docId, code }));
    return NextResponse.json(
      {
        error: code,
        message: forbidden
          ? 'You do not have permission to reprocess documents for this project.'
          : 'Document extraction could not be completed. Original stored evidence remains intact; retry or contact support with the diagnostic reference.',
        diagnosticRef,
      },
      { status: forbidden ? 403 : 500, headers: NO_CACHE }
    );
  }
}
