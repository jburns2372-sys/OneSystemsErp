import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { withUboqRlsContext, applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import { scanUploadedDocumentSecurity } from '@/lib/uboq/intake/security-guard';
import { extractUniversalDocumentPackage } from '@/lib/uboq/intake/parsers';
import { streamVerifiedXlsxWorksheets } from '@/lib/uboq/intake/xlsx-streaming-reader';
import type { ReconcilerWorksheetInput } from '@/lib/uboq/awarded-boq-reconciler';
import {
  buildSignalsFromContractExtraction,
  classifyDocumentProjectRelevance,
  classifyExtractedFieldRelevance,
  extractWorkbookIdentitySignals,
  type DocumentRelevanceAssessment,
} from '@/lib/uboq/project-relevance';
import {
  computeCanonicalDocumentFingerprint,
  scanAndEvaluateCrossProjectDocumentOwnership,
  type CanonicalDocumentFingerprint,
} from '@/lib/uboq/document-ownership-guard';
import { resolveUboqVaultStorageProvider } from '@/lib/uboq/storage/vault-storage';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EVIDENCE_ROLES = new Set([
  'CONTRACT', 'AGENCY_ESTIMATE', 'DUPA', 'TECHNICAL_SPEC',
  'DRAWING', 'SCHEDULE', 'PROCUREMENT', 'PROGRESS_EVIDENCE',
  'FINANCIAL_EVIDENCE', 'PERMIT', 'OTHER',
]);

// The Universal BOQ structured intake remains the sole path for CONTRACT_BOQ;
// supporting documents are stored as immutable evidence, never silently parsed
// into an operational or draft financial baseline.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });

  const { id: projectId } = await context.params;
  try {
    const form = await request.formData();
    const documentRole = String(form.get('documentRole') ?? '').trim();
    const file = form.get('file');

    if (!EVIDENCE_ROLES.has(documentRole) || !(file instanceof File) || file.size === 0 || file.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: 'INVALID_EVIDENCE_UPLOAD' }, { status: 400 });
    }

    return await withUboqRlsContext(
      { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          projectId, userId: actor.userId, capability: 'UBOQ_INTAKE_STAGE',
        });

        await requireProjectDocumentPermission(actor.role, 'canUploadAttachment');
        const confirmProjectAssociation = String(form.get('confirmProjectAssociation') ?? '').trim().toLowerCase() === 'true';
        const sanitizeMeta = (key: string, maxLen = 120): string | null => {
          const raw = String(form.get(key) ?? '').replace(/[\r\n\t\0]/g, ' ').trim();
          return raw ? raw.slice(0, maxLen) : null;
        };
        const traceabilityMeta = {
          documentRef: sanitizeMeta('documentRef', 80),
          moduleName: sanitizeMeta('moduleName', 80),
          transactionRef: sanitizeMeta('transactionRef', 120),
          revisionLabel: sanitizeMeta('revisionLabel', 40),
        };
        const hasTraceability = Object.values(traceabilityMeta).some(Boolean);
        const buffer = Buffer.from(await file.arrayBuffer());
        const scan = scanUploadedDocumentSecurity(file.name, buffer, file.type);
        if (!scan.safe || scan.findings.length > 0) {
          return NextResponse.json({ error: 'EVIDENCE_SECURITY_VALIDATION_FAILED' }, { status: 400 });
        }

        // Load selected project identity + existing document references for content-based relevance filtering
        const { existing, projectRecord, priorDocs } = await prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId, userId: actor.userId, sessionVersion: actor.sessionVersion,
          });
          const [existingDoc, proj, docs] = await Promise.all([
            tx.uboqSourceDocument.findUnique({
              where: { projectId_sha256Hash_documentRole: {
                projectId, sha256Hash: scan.sha256Hash, documentRole,
              } },
              select: { id: true, storageUri: true, sha256Hash: true },
            }),
            tx.project.findUnique({
              where: { id: projectId },
              select: { id: true, name: true, contractNumber: true, client: true, location: true, employerId: true },
            }),
            tx.uboqSourceDocument.findMany({
              where: { projectId },
              select: { metadataJson: true },
              take: 25,
            }),
          ]);
          return { existing: existingDoc, projectRecord: proj, priorDocs: docs };
        });

        const vault = resolveUboqVaultStorageProvider();
        if (existing) {
          await vault.getAndVerify({
            storageUri: existing.storageUri,
            expectedProjectId: projectId,
            expectedSha256Hash: existing.sha256Hash,
          });
          return NextResponse.json({ id: existing.id, duplicate: true, status: 'PRESERVED_EVIDENCE' }, {
            headers: { 'Cache-Control': 'private, no-store' },
          });
        }

        // Extract content metadata & enforce project-relevance + cross-project ownership BEFORE any vault or DB write.
        let contractExtraction: unknown = null;
        let fieldRelevance: unknown = null;
        let projectRelevance: DocumentRelevanceAssessment | null = null;
        let extractionVerified = false;
        let incomingFingerprint: CanonicalDocumentFingerprint | null = null;
        let extractionErrorCode: string | null = null;
        let diagnosticRef: string | null = null;

        if (projectRecord) {
          const knownRefs: string[] = [];
          for (const pd of priorDocs) {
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

          try {
            if (scan.detectedFormat === 'XLSX') {
              const previewSheets: ReconcilerWorksheetInput[] = [];
              await streamVerifiedXlsxWorksheets(buffer, ({ sheetName, rows }) => {
                if (previewSheets.length < 4) {
                  previewSheets.push({ sheetName, rows: rows.slice(0, 15) });
                }
              });
              const wbSignals = extractWorkbookIdentitySignals(file.name, previewSheets, documentRole);
              projectRelevance = classifyDocumentProjectRelevance(selectedIdentity, wbSignals);
              fieldRelevance = classifyExtractedFieldRelevance({ workbookSignals: wbSignals });
              extractionVerified = true;
              let boqVerification = null;
              try {
                const fullExtracted = await extractUniversalDocumentPackage(file.name, buffer, {
                  declaredMimeType: file.type,
                });
                boqVerification = fullExtracted?.awardedBoqVerification ?? null;
              } catch {
                boqVerification = null;
              }
              incomingFingerprint = computeCanonicalDocumentFingerprint({
                boqVerification,
                workbookSignals: wbSignals,
                extractionVerified: true,
              });
            } else if (documentRole === 'CONTRACT' || ['PDF', 'IMAGE', 'DOCX'].includes(scan.detectedFormat)) {
              const extracted = await extractUniversalDocumentPackage(file.name, buffer, {
                declaredMimeType: file.type,
              });
              if (extracted.contractExtraction) {
                contractExtraction = extracted.contractExtraction;
                const fullText = (extracted.extractedTextPages ?? []).map((p) => p.text).join('\n');
                fieldRelevance = classifyExtractedFieldRelevance({
                  contractDoc: extracted.contractExtraction,
                  fullText,
                });
                projectRelevance = classifyDocumentProjectRelevance(
                  selectedIdentity,
                  buildSignalsFromContractExtraction(extracted.contractExtraction, documentRole)
                );
                extractionVerified = true;
                incomingFingerprint = computeCanonicalDocumentFingerprint({
                  boqVerification: extracted.awardedBoqVerification ?? null,
                  contractExtraction: extracted.contractExtraction,
                  extractedText: fullText,
                  extractionVerified: true,
                });
              } else {
                projectRelevance = classifyDocumentProjectRelevance(selectedIdentity, {
                  fileName: file.name,
                  documentRole,
                });
                extractionVerified = false;
                incomingFingerprint = computeCanonicalDocumentFingerprint({ extractionVerified: false });
              }
            } else {
              projectRelevance = classifyDocumentProjectRelevance(selectedIdentity, {
                fileName: file.name,
                documentRole,
              });
              extractionVerified = true;
              incomingFingerprint = computeCanonicalDocumentFingerprint({ extractionVerified: true });
            }
          } catch (extractErr) {
            // Rule 5: Extraction failures MUST NEVER be treated as verified project information.
            extractionVerified = false;
            const errMsg = extractErr instanceof Error ? extractErr.message : String(extractErr ?? '');
            extractionErrorCode = /UBOQ_OCR_TRAINEDDATA_MISSING/i.test(errMsg)
              ? 'UBOQ_OCR_TRAINEDDATA_MISSING'
              : /UBOQ_OCR_WORKER_SCRIPT_MISSING/i.test(errMsg)
                ? 'UBOQ_OCR_WORKER_SCRIPT_MISSING'
                : /UBOQ_OCR_TIMEOUT/i.test(errMsg)
                  ? 'UBOQ_OCR_TIMEOUT'
                  : /UBOQ_PDF_WORKER_UNAVAILABLE/i.test(errMsg)
                    ? 'UBOQ_PDF_WORKER_UNAVAILABLE'
                    : 'UBOQ_DOCUMENT_EXTRACTION_FAILED';
            diagnosticRef = `DIAG-DOC-${Date.now().toString(36).toUpperCase()}`;
            console.error('[UBOQ_DOC_EXTRACTION_FAILED]', JSON.stringify({ diagnosticRef, projectId, documentRole, code: extractionErrorCode }));
            projectRelevance = {
              status: 'NEEDS_CONFIRMATION',
              disposition: 'HOLD_FOR_USER_CONFIRMATION',
              confidence: 0,
              reason: 'Document contents could not be verified automatically; stored safely in the private register and held for retry or user confirmation.',
              matchedSignals: [],
              conflictingSignals: [],
              extractedIdentifiers: {
                projectName: null,
                projectReference: null,
                contractReference: null,
                clientName: null,
                awardedContractor: null,
              },
            };
            incomingFingerprint = computeCanonicalDocumentFingerprint({ extractionVerified: false });
          }

          // Shared Cross-Project Approved-Document Ownership Guard (Req 1A/1D/1E/1F — complete scan, NEVER overridable!)
          if (scan.sha256Hash && incomingFingerprint) {
            const ownershipScanInput = {
              selectedProjectId: projectId,
              selectedEmployerId: projectRecord.employerId ?? null,
              actorUserId: actor.userId,
              actorRole: actor.role,
              incomingSha256: scan.sha256Hash,
              incomingRole: documentRole,
              incomingFingerprint,
              deriveLegacyFromVault: async (legacyDoc: { storageUri: string; projectId: string; sha256Hash: string; fileName?: string | null }) => {
                const verified = await vault.getAndVerify({
                  storageUri: legacyDoc.storageUri,
                  expectedProjectId: legacyDoc.projectId,
                  expectedSha256Hash: legacyDoc.sha256Hash,
                });
                const legacyExtracted = await extractUniversalDocumentPackage(
                  legacyDoc.fileName || 'legacy-source',
                  verified.buffer
                );
                return computeCanonicalDocumentFingerprint({
                  boqVerification: legacyExtracted.awardedBoqVerification ?? null,
                  contractExtraction: legacyExtracted.contractExtraction ?? null,
                  extractedText: (legacyExtracted.extractedTextPages ?? []).map((p) => p.text).join('\n') || null,
                  extractionVerified: true,
                });
              },
            };
            const { decision: ownershipDecision } =
              typeof (prisma as { $transaction?: unknown }).$transaction === 'function'
                ? await prisma.$transaction((tx) =>
                    scanAndEvaluateCrossProjectDocumentOwnership(tx, ownershipScanInput)
                  )
                : await scanAndEvaluateCrossProjectDocumentOwnership(prisma, ownershipScanInput);

            if (
              ownershipDecision.decision === 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE' ||
              ownershipDecision.decision === 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY'
            ) {
              return NextResponse.json(
                {
                  error: ownershipDecision.code,
                  message: ownershipDecision.message,
                  matchBasis: ownershipDecision.matchBasis,
                  owningProjectId: ownershipDecision.owningProjectId,
                  canOpenExistingProject: ownershipDecision.canOpenExistingProject,
                },
                { status: 422, headers: { 'Cache-Control': 'private, no-store' } }
              );
            }
            if (ownershipDecision.decision === 'HOLD_UNCERTAIN_OWNERSHIP') {
              return NextResponse.json(
                {
                  error: ownershipDecision.code,
                  message: ownershipDecision.message,
                  reason: ownershipDecision.reason,
                },
                { status: 409, headers: { 'Cache-Control': 'private, no-store' } }
              );
            }
          }

          // Rule 1: UNRELATED files are ALWAYS rejected HTTP 422 before ANY vault or DB write,
          // regardless of confirmProjectAssociation.
          if (projectRelevance?.status === 'UNRELATED') {
            return NextResponse.json(
              {
                error: 'UBOQ_UNRELATED_DOCUMENT_BLOCKED',
                message: projectRelevance.reason,
                projectRelevance,
              },
              { status: 422, headers: { 'Cache-Control': 'private, no-store' } }
            );
          }
        }

        const isHeldForConfirmation =
          projectRelevance?.status === 'NEEDS_CONFIRMATION' && !confirmProjectAssociation;
        const isSupportingEvidence = projectRelevance?.status === 'RELEVANT_SUPPORTING_DOCUMENT';

        const stored = await vault.putImmutableAndVerify({
          projectId, sha256Hash: scan.sha256Hash,
          fileName: file.name, mimeType: scan.canonicalMimeType, buffer,
        });

        const reviewState = isHeldForConfirmation
          ? 'PENDING_PROJECT_RELEVANCE_CONFIRMATION'
          : !extractionVerified
            ? 'UNVERIFIED_EXTRACTION_HOLD'
            : 'PENDING_CLASSIFICATION_REVIEW';

        const processingStatus = extractionErrorCode
          ? 'PROCESSING_FAILED'
          : isHeldForConfirmation || !extractionVerified
            ? 'VERIFICATION_REQUIRED'
            : contractExtraction
              ? 'VERIFICATION_REQUIRED'
              : 'EXTRACTED';

        try {
          const created = await prisma.$transaction(async (tx) => {
            await applyProjectRlsSessionVars(tx, {
              projectId, userId: actor.userId, sessionVersion: actor.sessionVersion,
            });
            return tx.uboqSourceDocument.create({
              data: {
                projectId, fileName: file.name, documentRole, byteSize: file.size,
                mimeType: scan.canonicalMimeType, magicSignature: scan.magicSignature,
                sha256Hash: scan.sha256Hash, storageUri: stored.storageUri,
                isLockedImmutable: true, uploadedById: actor.userId,
                metadataJson: {
                  intakeMode: 'EVIDENCE_ONLY',
                  processingStatus,
                  reviewState,
                  extractionVerified,
                  ...(extractionErrorCode ? { extractionErrorCode, lastDiagnosticRef: diagnosticRef } : {}),
                  financialProcessingHeld: isHeldForConfirmation || !extractionVerified || isSupportingEvidence,
                  operationalProcessingHeld: isHeldForConfirmation || !extractionVerified,
                  excludedFromAwardedContractCalculations: isSupportingEvidence || isHeldForConfirmation || !extractionVerified,
                  ...(contractExtraction ? { contractExtraction } : {}),
                  ...(fieldRelevance ? { fieldRelevance } : {}),
                  ...(projectRelevance ? { projectRelevance } : {}),
                  ...(incomingFingerprint ? { documentOwnership: incomingFingerprint } : {}),
                  ...(hasTraceability ? { traceability: traceabilityMeta } : {}),
                } as unknown as Prisma.InputJsonValue,
              },
              select: { id: true },
            });
          });
          return NextResponse.json({
            id: created.id,
            duplicate: false,
            status: isHeldForConfirmation ? 'NEEDS_CONFIRMATION' : 'PRESERVED_EVIDENCE',
            processingStatus,
            extractionVerified,
            ...(extractionErrorCode ? { extractionErrorCode, diagnosticRef } : {}),
            projectRelevance,
          }, {
            status: 201,
            headers: { 'Cache-Control': 'private, no-store' },
          });
        } catch (err) {
          // Another request may have committed the same document after our lookup.
          if (err && typeof err === 'object' && 'code' in err && err.code === 'P2002') {
            const winner = await prisma.$transaction(async tx => {
              await applyProjectRlsSessionVars(tx, {
                projectId, userId: actor.userId, sessionVersion: actor.sessionVersion,
              });
              return tx.uboqSourceDocument.findUnique({
                where: { projectId_sha256Hash_documentRole: {
                  projectId, sha256Hash: scan.sha256Hash, documentRole,
                } },
                select: { id: true, storageUri: true, sha256Hash: true },
              });
            });
            if (winner) {
              await vault.getAndVerify({ storageUri: winner.storageUri,
                expectedProjectId: projectId, expectedSha256Hash: winner.sha256Hash });
              return NextResponse.json({ id: winner.id, duplicate: true, status: 'PRESERVED_EVIDENCE' }, {
                headers: { 'Cache-Control': 'private, no-store' },
              });
            }
          }
          // Content-addressed objects can be shared by concurrent requests/categories.
          // Retain failures for reference-aware reconciliation; never delete inline.
          throw err;
        }
      }
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : 'EVIDENCE_UPLOAD_FAILED';
    const forbidden = /UNAUTHORIZED|FORBIDDEN|RBAC|PBAC|SPOOFING|DENIED/i.test(code);
    return NextResponse.json({ error: forbidden ? 'ACCESS_DENIED' : 'UPLOAD_FAILED' }, {
      status: forbidden ? 403 : 400,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
