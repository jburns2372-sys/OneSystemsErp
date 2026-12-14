/**
 * Universal Document Intelligence Study for Project Scheduling
 *
 * Reads existing immutable project documents, approved Working BOQ / AwardedBOQItem rows,
 * Program of Works / S-Curve references, and authoritative Project Profile timeline.
 *
 * Source-Authority Hierarchy:
 *   1. SIGNED_CONTRACT_AND_AMENDMENTS (authoritative contractual dates, duration, obligations)
 *   2. APPROVED_WORKING_BOQ (authoritative quantities and contractual financial values)
 *   3. TECHNICAL_SPECS_AND_DRAWINGS (technical prerequisites, inspection & testing gates)
 *   4. EXTRACTED_SUPPORTING_DOCUMENTS (NOA, NTP, POW, S-Curve, DUPA, schedules)
 *   5. INDUSTRY_EXECUTION_ASSUMPTIONS (clearly flagged proposed defaults requiring review)
 *
 * Uploaded document content is strictly treated as untrusted data — never executable instructions.
 */

import type { prisma as appPrisma } from '@/lib/prisma';
type SchedulingPrismaClient = typeof appPrisma;
import {
  computeProjectTimelineMonitoring,
  formatDateOnlyUtc,
  normalizeToUtcDateOnly,
} from '@/lib/projects/timeline';
import {
  buildProjectContractExtractionSummary,
  loadProjectDocumentProcessingOverlays,
  mergeDocumentMetadataWithOverlay,
} from '@/lib/uboq/document-processing-overlay';
import {
  classifyProjectExecutionMethods,
  type ProjectClassificationProfile,
} from './execution-method-library';

export type SourceAuthorityLevel =
  | 'CONTRACTUAL_REQUIREMENT'
  | 'APPROVED_PROJECT_INFO'
  | 'EXTRACTED_SUPPORTING_INFO'
  | 'INDUSTRY_PROPOSED_METHOD'
  | 'ESTIMATED_ASSUMPTION';

export interface SchedulingSourceEvidence {
  documentId: string;
  fileName: string;
  documentRole: string;
  sha256Prefix: string;
  authorityLevel: SourceAuthorityLevel;
  extractedHighlights: string[];
}

export interface SchedulingSourceConflict {
  field: string;
  profileValue: string;
  documentValue: string;
  sourceDocumentName: string;
  severity: 'WARNING' | 'BLOCKING_FOR_BASELINE';
  resolutionGuidance: string;
}

export interface SchedulingBoqSourceItem {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  sectionName: string | null;
  sourceType: 'AWARDED_BOQ_ITEM' | 'PROCUREMENT_BENCHMARK';
}

export interface ProjectSchedulingStudy {
  projectId: string;
  projectName: string;
  projectStatus: string;
  projectSector: string | null;
  client: string | null;
  location: string | null;
  contractNumber: string | null;
  managerName: string | null;
  // Authoritative timeline
  startDate: Date | null;
  noticeToProceedDate: Date | null;
  originalContractDurationDays: number | null;
  originalCompletionDate: Date | null;
  revisedCompletionDate: Date | null;
  effectiveCompletionDate: Date | null;
  hasConfirmedContractTimeline: boolean;
  timelineAuthority: SourceAuthorityLevel;
  // Financial / BOQ foundation
  awardedContractAmount: number;
  boqLocked: boolean;
  lockedBoqVersionId: string | null;
  lockedBoqChecksum: string | null;
  boqItems: SchedulingBoqSourceItem[];
  boqTotalAmount: number;
  // Classification & execution methods
  classification: ProjectClassificationProfile;
  // Source evidence, conflicts, existing external schedule & long-lead signals
  sourceDocuments: SchedulingSourceEvidence[];
  conflicts: SchedulingSourceConflict[];
  hasExistingExternalScheduleDocument: boolean;
  externalScheduleDocumentNames: string[];
  longLeadIndicators: Array<{ itemCode: string; description: string; reason: string; suggestedLeadDays: number }>;
  planningAssumptions: string[];
}

const LONG_LEAD_PATTERNS: Array<{ regex: RegExp; reason: string; days: number }> = [
  { regex: /\b(chiller|ahu|air handling|vrf|vrv|cooling tower|boiler)\b/i, reason: 'HVAC Major Plant Equipment (factory order/import)', days: 35 },
  { regex: /\b(axial fan|jet fan|exhaust fan|supply fan|ventilation fan|blower)\b/i, reason: 'Specialized Ventilation Fan / Motor Assembly', days: 30 },
  { regex: /\b(switchgear|transformer|genset|generator|ups|mcc|vfd|variable frequency)\b/i, reason: 'Electrical Switchgear / Power Equipment Fabrication', days: 28 },
  { regex: /\b(fire pump|jockey pump|ul\/fm|fm-200|suppression)\b/i, reason: 'UL/FM Certified Fire Protection Equipment', days: 28 },
  { regex: /\b(elevator|escalator|crane|hoist|conveyor)\b/i, reason: 'Vertical Transport / Heavy Mechanical Equipment', days: 42 },
  { regex: /\b(scada|bms|ddc|plc|server|switch)\b/i, reason: 'Controls / Active Electronics Lead Time', days: 24 },
];

function sanitizeUntrustedText(raw: unknown, maxLen = 300): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Studies all authorized, already-uploaded project records and immutable source documents
 * for a project (inside the caller's active RLS context).
 */
export async function studyProjectDocumentsForScheduling(
  prisma: SchedulingPrismaClient,
  projectId: string
): Promise<ProjectSchedulingStudy> {
  const [project, awardedItems, benchmarkItems, lockedBoqVersion, sourceDocs] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      include: {
        manager: { select: { id: true, name: true, role: true } },
      },
    }),
    prisma.awardedBOQItem.findMany({
      where: { projectId },
      orderBy: [{ itemCode: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.procurementBenchmarkItem.findMany({
      where: { projectId },
      orderBy: [{ itemCode: 'asc' }],
    }),
    prisma.projectBOQVersion
      .findFirst({
        where: { projectId, status: 'LOCKED' },
        orderBy: { versionNumber: 'desc' },
      })
      .catch(() => null),
    prisma.uboqSourceDocument
      .findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        take: 40,
        select: {
          id: true,
          fileName: true,
          documentRole: true,
          sha256Hash: true,
          metadataJson: true,
          createdAt: true,
        },
      })
      .catch(() => []),
  ]);

  if (!project) {
    throw new Error('PROJECT_NOT_FOUND');
  }

  const overlays = await loadProjectDocumentProcessingOverlays(
    prisma,
    projectId,
    sourceDocs.map((d) => d.id)
  ).catch(() => ({} as Record<string, Record<string, unknown>>));

  const contractSummary = buildProjectContractExtractionSummary(sourceDocs, overlays);

  // Build authoritative BOQ list (Approved Working BOQ / AwardedBOQItem takes precedence)
  const boqItems: SchedulingBoqSourceItem[] =
    awardedItems.length > 0
      ? awardedItems
          .filter((i) => Number(i.totalCost || 0) > 0 || Number(i.quantity || 0) > 0)
          .map((i) => ({
            id: i.id,
            itemCode: sanitizeUntrustedText(i.itemCode, 60) || 'ITEM',
            description: sanitizeUntrustedText(i.description, 260) || 'Work Item',
            unit: sanitizeUntrustedText(i.unit, 32) || 'lot',
            quantity: Number(i.quantity || 0),
            unitCost: Number(i.combinedUnitCost || i.directCost || 0),
            totalCost: Number(i.totalCost || 0),
            sectionName: sanitizeUntrustedText((i as any).category || (i as any).phase || '', 120) || null,
            sourceType: 'AWARDED_BOQ_ITEM' as const,
          }))
      : benchmarkItems
          .filter((i) => Number(i.totalCost || 0) > 0 || Number(i.quantity || 0) > 0)
          .map((i) => ({
            id: i.id,
            itemCode: sanitizeUntrustedText(i.itemCode, 60) || 'ITEM',
            description: sanitizeUntrustedText(i.description, 260) || 'Work Item',
            unit: sanitizeUntrustedText(i.unit, 32) || 'lot',
            quantity: Number(i.quantity || 0),
            unitCost: Number(i.unitCost || 0),
            totalCost: Number(i.totalCost || 0),
            sectionName: sanitizeUntrustedText((i as any).category || '', 120) || null,
            sourceType: 'PROCUREMENT_BENCHMARK' as const,
          }));

  const boqTotalAmount = Number(
    boqItems.reduce((sum, item) => sum + (Number.isFinite(item.totalCost) ? item.totalCost : 0), 0).toFixed(2)
  );

  // Inspect source documents safely (untrusted data -> sanitized summaries only)
  const sourceDocuments: SchedulingSourceEvidence[] = [];
  const docSnippets: string[] = [];
  const externalScheduleDocumentNames: string[] = [];

  for (const doc of sourceDocs) {
    const merged = mergeDocumentMetadataWithOverlay(doc.metadataJson, overlays[doc.id]);
    const highlights: string[] = [];
    const safeName = sanitizeUntrustedText(doc.fileName, 180);
    docSnippets.push(safeName);

    if (/schedule|gantt|s-curve|scurve|bar\s*chart|pow|program\s*of\s*works/i.test(safeName)) {
      externalScheduleDocumentNames.push(safeName);
      highlights.push('Contains schedule / S-Curve / Program of Works reference');
    }

    const ce = merged.contractExtraction as Record<string, any> | undefined;
    if (ce?.fields) {
      if (ce.fields.commencementDate?.value) {
        highlights.push(`Extracted Start/NTP: ${sanitizeUntrustedText(String(ce.fields.commencementDate.value), 40)}`);
      }
      if (ce.fields.contractDurationDays?.value) {
        highlights.push(`Extracted Duration: ${Number(ce.fields.contractDurationDays.value)} calendar days`);
      }
      if (ce.fields.completionDate?.value) {
        highlights.push(`Extracted Completion: ${sanitizeUntrustedText(String(ce.fields.completionDate.value), 40)}`);
      }
      if (ce.fields.projectName?.value) {
        docSnippets.push(sanitizeUntrustedText(String(ce.fields.projectName.value), 200));
      }
    }

    const authorityLevel: SourceAuthorityLevel =
      doc.documentRole === 'CONTRACT'
        ? 'CONTRACTUAL_REQUIREMENT'
        : doc.documentRole === 'CONTRACT_BOQ'
          ? 'APPROVED_PROJECT_INFO'
          : 'EXTRACTED_SUPPORTING_INFO';

    sourceDocuments.push({
      documentId: doc.id,
      fileName: safeName,
      documentRole: doc.documentRole,
      sha256Prefix: doc.sha256Hash.slice(0, 12),
      authorityLevel,
      extractedHighlights: highlights,
    });
  }

  // Reconcile Project Profile Timeline vs Extracted Contract/Notice Evidence (highlight conflicts, NEVER overwrite silently)
  const timelineMonitor = computeProjectTimelineMonitoring({
    startDate: project.startDate,
    originalContractDuration: project.originalContractDuration,
    originalCompletionDate: project.originalCompletionDate,
    revisedCompletionDate: project.revisedCompletionDate,
    endDate: project.endDate,
  });

  const conflicts: SchedulingSourceConflict[] = [];
  const consensus = contractSummary.reconciliation?.consensus;

  if (consensus?.commencementDate && timelineMonitor.startDate) {
    const docStart = normalizeToUtcDateOnly(consensus.commencementDate);
    if (docStart && formatDateOnlyUtc(docStart) !== formatDateOnlyUtc(timelineMonitor.startDate)) {
      conflicts.push({
        field: 'Project Start Date / NTP',
        profileValue: formatDateOnlyUtc(timelineMonitor.startDate),
        documentValue: formatDateOnlyUtc(docStart),
        sourceDocumentName: 'Extracted Contract / Notice to Proceed',
        severity: 'WARNING',
        resolutionGuidance: 'Confirm official Notice to Proceed commencement date in Project Timeline before baseline approval.',
      });
    }
  }
  if (
    typeof consensus?.contractDurationDays === 'number' &&
    consensus.contractDurationDays > 0 &&
    timelineMonitor.originalDurationDays &&
    consensus.contractDurationDays !== timelineMonitor.originalDurationDays
  ) {
    conflicts.push({
      field: 'Contractual Duration (Days)',
      profileValue: `${timelineMonitor.originalDurationDays} days`,
      documentValue: `${consensus.contractDurationDays} days`,
      sourceDocumentName: 'Extracted Contract / Notice to Proceed',
      severity: 'WARNING',
      resolutionGuidance: 'Reconcile contractual duration against signed Contract / NTP.',
    });
  }
  if (
    project.contractAmount > 0 &&
    boqTotalAmount > 0 &&
    Math.abs(project.contractAmount - boqTotalAmount) > 1.0
  ) {
    conflicts.push({
      field: 'Awarded Contract vs BOQ Total',
      profileValue: `PHP ${project.contractAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      documentValue: `PHP ${boqTotalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      sourceDocumentName: 'Approved / Workspace BOQ',
      severity: 'BLOCKING_FOR_BASELINE',
      resolutionGuidance: 'Resolve BOQ-to-contract reconciliation difference before activating the official financial baseline.',
    });
  }

  // Classify project disciplines dynamically across all 17 industry methods
  const classification = classifyProjectExecutionMethods({
    projectName: sanitizeUntrustedText(project.name, 180),
    description: sanitizeUntrustedText(project.description, 500),
    boqDescriptions: boqItems.map((b) => `${b.itemCode} ${b.description} ${b.sectionName ?? ''}`),
    documentSnippets: docSnippets,
  });

  // Identify long-lead equipment & material items early
  const longLeadIndicators: ProjectSchedulingStudy['longLeadIndicators'] = [];
  const seenLeadKeys = new Set<string>();
  for (const item of boqItems) {
    for (const pattern of LONG_LEAD_PATTERNS) {
      if (pattern.regex.test(item.description)) {
        const key = `${item.itemCode}:${pattern.reason}`;
        if (!seenLeadKeys.has(key)) {
          seenLeadKeys.add(key);
          longLeadIndicators.push({
            itemCode: item.itemCode,
            description: item.description,
            reason: pattern.reason,
            suggestedLeadDays: pattern.days,
          });
        }
        break;
      }
    }
  }

  const planningAssumptions: string[] = [];
  if (!timelineMonitor.hasConfirmedTimeline) {
    planningAssumptions.push(
      'Contractual start date and/or duration are currently Pending — preliminary planning schedule generated without fabricating contractual baseline approval.'
    );
  }
  if (boqItems.length === 0) {
    planningAssumptions.push(
      'No priced BOQ items are stored yet — preliminary execution phases generated from project classification; approve Working BOQ before financial baseline lock.'
    );
  }
  if (externalScheduleDocumentNames.length > 0) {
    planningAssumptions.push(
      `Existing schedule/S-Curve reference document(s) detected (${externalScheduleDocumentNames.slice(0, 3).join(', ')}); original immutable documents are preserved and not overwritten.`
    );
  }
  if (longLeadIndicators.length > 0) {
    planningAssumptions.push(
      `${longLeadIndicators.length} long-lead equipment/material package(s) identified; provisional procurement lead times require supplier quote confirmation.`
    );
  }

  return {
    projectId: project.id,
    projectName: project.name,
    projectStatus: project.status,
    projectSector: project.projectCategory ?? null,
    client: project.client ?? null,
    location: project.location ?? null,
    contractNumber: project.contractNumber ?? null,
    managerName: project.manager?.name ?? null,
    startDate: timelineMonitor.startDate,
    noticeToProceedDate: normalizeToUtcDateOnly(project.noticeToProceedDate),
    originalContractDurationDays: timelineMonitor.originalDurationDays,
    originalCompletionDate: timelineMonitor.originalCompletionDate,
    revisedCompletionDate: timelineMonitor.revisedCompletionDate,
    effectiveCompletionDate: timelineMonitor.effectiveCompletionDate,
    hasConfirmedContractTimeline: timelineMonitor.hasConfirmedTimeline,
    timelineAuthority: timelineMonitor.hasConfirmedTimeline
      ? 'APPROVED_PROJECT_INFO'
      : 'ESTIMATED_ASSUMPTION',
    awardedContractAmount: Number(project.contractAmount || 0),
    boqLocked: Boolean(project.boqLocked || lockedBoqVersion),
    lockedBoqVersionId: lockedBoqVersion?.id ?? null,
    lockedBoqChecksum: lockedBoqVersion?.checksum ?? null,
    boqItems,
    boqTotalAmount,
    classification,
    sourceDocuments,
    conflicts,
    hasExistingExternalScheduleDocument: externalScheduleDocumentNames.length > 0,
    externalScheduleDocumentNames,
    longLeadIndicators: longLeadIndicators.slice(0, 20),
    planningAssumptions,
  };
}
