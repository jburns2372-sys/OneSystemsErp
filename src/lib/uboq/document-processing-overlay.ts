import {
  reconcileProjectContractDocuments,
  type CrossDocumentReconciliationReport,
  type ExtractedContractDocument,
} from './contract-document-extractor';
import type { DocumentRelevanceAssessment } from './project-relevance';

export interface MinimalSourceDocumentForOverlay {
  readonly id: string;
  readonly fileName: string;
  readonly documentRole: string;
  readonly metadataJson: unknown;
}

export interface ProjectContractExtractionSummary {
  readonly overlaysByDocId: Record<string, Record<string, unknown>>;
  readonly reconciliation: CrossDocumentReconciliationReport | null;
  readonly needsConfirmationDocs: ReadonlyArray<{
    readonly id: string;
    readonly fileName: string;
    readonly relevance: DocumentRelevanceAssessment;
  }>;
  readonly boqRecalculatedTotal: number | null;
}

/**
 * Loads the latest append-only AuditLog processing overlays (`moduleName = 'UBOQ_DOCUMENT_PROCESSING'`)
 * for a set of project documents. Because `UboqSourceDocument` is strictly append-only / immutable
 * under least-privilege runtime database roles, idempotent reprocessing and benchmark integration
 * statuses are persisted here and merged consistently across every ERP workspace view.
 */
export async function loadProjectDocumentProcessingOverlays(
  dbClient: {
    auditLog?: {
      findMany?: (args: {
        where: { moduleName: string; transactionId: { in: string[] } };
        orderBy: { createdAt: 'desc' };
        take: number;
        select: { transactionId: true; newValue: true };
      }) => Promise<Array<{ transactionId: string | null; newValue: string | null }>>;
    };
  },
  projectId: string,
  docIds: ReadonlyArray<string>
): Promise<Record<string, Record<string, unknown>>> {
  const overlays: Record<string, Record<string, unknown>> = {};
  if (docIds.length === 0 || typeof dbClient.auditLog?.findMany !== 'function') {
    return overlays;
  }

  const auditRows = await dbClient.auditLog.findMany({
    where: {
      moduleName: 'UBOQ_DOCUMENT_PROCESSING',
      transactionId: { in: [...docIds] },
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(docIds.length * 4, 40), 200),
    select: { transactionId: true, newValue: true },
  });

  for (const row of auditRows) {
    if (!row.transactionId || !row.newValue || overlays[row.transactionId]) continue;
    try {
      const parsed = JSON.parse(row.newValue) as Record<string, unknown>;
      if (parsed && parsed.projectId === projectId) {
        overlays[row.transactionId] = parsed;
      }
    } catch {
      /* ignore malformed audit json */
    }
  }

  return overlays;
}

export function mergeDocumentMetadataWithOverlay(
  metadataJson: unknown,
  overlay: Record<string, unknown> | undefined
): Record<string, unknown> {
  const baseMeta =
    metadataJson && typeof metadataJson === 'object' && !Array.isArray(metadataJson)
      ? (metadataJson as Record<string, unknown>)
      : {};
  return overlay ? { ...baseMeta, ...overlay } : { ...baseMeta };
}

export function buildProjectContractExtractionSummary(
  documents: ReadonlyArray<MinimalSourceDocumentForOverlay>,
  overlaysByDocId: Record<string, Record<string, unknown>>,
  explicitBoqRecalculatedTotal?: number | null
): ProjectContractExtractionSummary {
  const extractedContractDocs: ExtractedContractDocument[] = [];
  const needsConfirmationDocs: Array<{
    id: string;
    fileName: string;
    relevance: DocumentRelevanceAssessment;
  }> = [];
  let boqRecalculatedTotal: number | null =
    typeof explicitBoqRecalculatedTotal === 'number' &&
    Number.isFinite(explicitBoqRecalculatedTotal) &&
    explicitBoqRecalculatedTotal > 0
      ? explicitBoqRecalculatedTotal
      : null;

  for (const doc of documents) {
    const meta = mergeDocumentMetadataWithOverlay(doc.metadataJson, overlaysByDocId[doc.id]);
    if (meta.contractExtraction && typeof meta.contractExtraction === 'object') {
      extractedContractDocs.push(meta.contractExtraction as ExtractedContractDocument);
    }
    if (meta.projectRelevance && typeof meta.projectRelevance === 'object') {
      const rel = meta.projectRelevance as DocumentRelevanceAssessment;
      if (rel.status === 'NEEDS_CONFIRMATION') {
        needsConfirmationDocs.push({ id: doc.id, fileName: doc.fileName, relevance: rel });
      }
    }
    if (
      boqRecalculatedTotal === null &&
      meta.awardedBoqVerification &&
      typeof meta.awardedBoqVerification === 'object'
    ) {
      const rt = (meta.awardedBoqVerification as { recalculatedTotal?: unknown }).recalculatedTotal;
      if (typeof rt === 'number' && Number.isFinite(rt) && rt > 0) {
        boqRecalculatedTotal = rt;
      }
    }
  }

  const reconciliation =
    extractedContractDocs.length > 0
      ? reconcileProjectContractDocuments(extractedContractDocs, { boqRecalculatedTotal })
      : null;

  return {
    overlaysByDocId,
    reconciliation,
    needsConfirmationDocs,
    boqRecalculatedTotal,
  };
}
