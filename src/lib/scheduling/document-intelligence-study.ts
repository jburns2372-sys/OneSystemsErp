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
  type CanonicalPhaseCode,
  type ProjectClassificationProfile,
} from './execution-method-library';

export type SourceAuthorityLevel =
  | 'CONTRACTUAL_REQUIREMENT'
  | 'APPROVED_PROJECT_INFO'
  | 'EXTRACTED_DOCUMENT_REQUIREMENT'
  | 'EXTRACTED_SUPPORTING_INFO'
  | 'INDUSTRY_PROPOSED_METHOD'
  | 'ESTIMATED_ASSUMPTION';

export type ExtractedRequirementCategory =
  | 'POW_ACTIVITY'
  | 'WORK_AREA'
  | 'TECHNICAL_SPEC'
  | 'APPROVAL_GATE'
  | 'INSPECTION_TESTING'
  | 'MILESTONE'
  | 'COMMISSIONING'
  | 'TRAINING_TURNOVER'
  | 'PRODUCTIVITY_OR_LEAD_TIME'
  | 'SCURVE_BENCHMARK';

export interface ExtractedDocumentRequirement {
  id: string;
  category: ExtractedRequirementCategory;
  title: string;
  detail: string;
  documentId: string;
  fileName: string;
  sourceLocation: string;
  authorityLevel: 'EXTRACTED_DOCUMENT_REQUIREMENT';
  suggestedPhase: CanonicalPhaseCode;
  durationHintDays?: number | null;
  workArea?: string | null;
}

export interface SchedulingSourceEvidence {
  documentId: string;
  fileName: string;
  documentRole: string;
  sha256Prefix: string;
  authorityLevel: SourceAuthorityLevel;
  extractedHighlights: string[];
  inspectedSectionsCount?: number;
  inspectedRowsCount?: number;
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
  // Source evidence, extracted requirements, conflicts, existing external schedule & long-lead signals
  sourceDocuments: SchedulingSourceEvidence[];
  extractedRequirements: ExtractedDocumentRequirement[];
  detectedWorkAreas: string[];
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

const REQUIREMENT_EXTRACTION_RULES: Array<{
  category: ExtractedRequirementCategory;
  suggestedPhase: CanonicalPhaseCode;
  regex: RegExp;
  labelPrefix: string;
}> = [
  {
    category: 'APPROVAL_GATE',
    suggestedPhase: 'PH-03',
    regex: /\b(shop\s*drawings?|material\s*submittal|icra|infection\s*control|track\s*possession|depot\s*safety\s*clearance|bfp\s*permit|building\s*permit|method\s*statement|technical\s*submittal|design\s*approval)\b/i,
    labelPrefix: 'Approval / Submittal Gate',
  },
  {
    category: 'INSPECTION_TESTING',
    suggestedPhase: 'PH-09',
    regex: /\b(hydrostatic\s*test|pressure\s*test|leak\s*test|megger\s*test|insulation\s*resistance|tab\b|testing\s*(?:and|&)\s*balancing|airflow\s*balanc|factory\s*acceptance\s*test|\bfat\b|ultrasonic|ndt\b|witnessed\s*test|thermography|load\s*bank\s*test|smoke\s*test|flushing\s*(?:and|&)\s*chlorination)\b/i,
    labelPrefix: 'Inspection / Testing Gate',
  },
  {
    category: 'COMMISSIONING',
    suggestedPhase: 'PH-09',
    regex: /\b(integrated\s*system\s*test|\bist\b|commissioning|functional\s*performance\s*test|start-?up\s*(?:and|&)\s*commissioning|bms\s*point-?to-?point|scada\s*integration\s*test|burn-?in\s*test)\b/i,
    labelPrefix: 'Commissioning Requirement',
  },
  {
    category: 'TRAINING_TURNOVER',
    suggestedPhase: 'PH-11',
    regex: /\b(o&m\s*manual|operation\s*(?:and|&)\s*maintenance\s*manual|as-?built\s*drawings?|operator\s*training|client\s*training|end-?user\s*training|certificate\s*of\s*completion|defects\s*liability|warranty\s*certificate|formal\s*turnover)\b/i,
    labelPrefix: 'Training & Turnover Requirement',
  },
  {
    category: 'MILESTONE',
    suggestedPhase: 'PH-11',
    regex: /\b(milestone\s*\d*|substantial\s*completion|partial\s*handover|sectional\s*completion|energization\s*milestone|chiller\s*rigging\s*milestone|beneficial\s*occupancy)\b/i,
    labelPrefix: 'Contractual Milestone',
  },
  {
    category: 'TECHNICAL_SPEC',
    suggestedPhase: 'PH-03',
    regex: /\b(ashrae|nfpa\s*\d+|smacna|pec\b|dpwh|astm|ieee|ul\/fm|iso\s*\d+|ansi|en\s*\d+)\b/i,
    labelPrefix: 'Technical Standard / Specification',
  },
  {
    category: 'SCURVE_BENCHMARK',
    suggestedPhase: 'PH-01',
    regex: /\b(s-?curve|cash\s*flow\s*schedule|bar\s*chart|weighted\s*percent|monthly\s*target|cumulative\s*accomplishment)\b/i,
    labelPrefix: 'S-Curve / Schedule Benchmark',
  },
];

const WORK_AREA_REGEX =
  /\b((?:level|floor|storey|basement|bldg|building|wing|zone|area|bay|depot|station|platform|ward|tower|plant\s*room|roof\s*deck|mechanical\s*room|electrical\s*room|pump\s*room|stabling\s*yard)\s*[a-z0-9\-/]{0,16})\b/gi;

function extractDurationHintDays(text: string): number | null {
  const match = /\b(\d{1,3})\s*(?:working|calendar)?\s*days?\b/i.exec(text);
  if (match) {
    const days = Number(match[1]);
    if (days >= 1 && days <= 365) return days;
  }
  const weeksMatch = /\b(\d{1,2})\s*weeks?\b/i.exec(text);
  if (weeksMatch) {
    const days = Number(weeksMatch[1]) * 6;
    if (days >= 1 && days <= 365) return days;
  }
  return null;
}

/**
 * Pure, deterministic content extractor that inspects actual parsed text, worksheets,
 * POW rows, and extraction candidates — NEVER relying solely on filenames.
 * Uploaded text is treated strictly as untrusted data.
 */
export function extractDocumentRequirementsFromContent(input: {
  documentId: string;
  fileName: string;
  documentRole: string;
  textFragments: Array<{ sourceLocation: string; text: string; isPowOrScheduleRow?: boolean; durationDays?: number | null }>;
}): { requirements: ExtractedDocumentRequirement[]; workAreas: string[]; highlights: string[] } {
  const requirements: ExtractedDocumentRequirement[] = [];
  const workAreaSet = new Set<string>();
  const highlightSet = new Set<string>();
  const dedupKeys = new Set<string>();
  let seq = 1;

  for (const frag of input.textFragments) {
    const clean = sanitizeUntrustedText(frag.text, 320);
    if (!clean || clean.length < 4) continue;

    // 1) Detect explicit work areas / zones / buildings / floors / bays
    WORK_AREA_REGEX.lastIndex = 0;
    let waMatch: RegExpExecArray | null;
    while ((waMatch = WORK_AREA_REGEX.exec(clean)) !== null) {
      const candidate = sanitizeUntrustedText(waMatch[1], 48);
      if (candidate.length >= 4 && !/^(area|zone|floor|level|building|wing|bay|station)$/i.test(candidate)) {
        const normalized = candidate.replace(/\s+/g, ' ').trim();
        const key = normalized.toLowerCase();
        if (!workAreaSet.has(key) && workAreaSet.size < 16) {
          workAreaSet.add(key);
          const reqKey = `WORK_AREA::${key}`;
          if (!dedupKeys.has(reqKey)) {
            dedupKeys.add(reqKey);
            requirements.push({
              id: `${input.documentId.slice(0, 8)}-WA-${seq++}`,
              category: 'WORK_AREA',
              title: normalized,
              detail: `Work area/front identified in ${frag.sourceLocation}: ${clean.slice(0, 140)}`,
              documentId: input.documentId,
              fileName: input.fileName,
              sourceLocation: frag.sourceLocation,
              authorityLevel: 'EXTRACTED_DOCUMENT_REQUIREMENT',
              suggestedPhase: 'PH-07',
              workArea: normalized,
            });
          }
        }
      }
    }

    // 2) Explicit POW / Schedule activity rows
    if (frag.isPowOrScheduleRow && clean.length >= 6) {
      const hintDays = frag.durationDays ?? extractDurationHintDays(clean);
      const reqKey = `POW::${clean.toLowerCase().slice(0, 80)}`;
      if (!dedupKeys.has(reqKey) && requirements.filter((r) => r.category === 'POW_ACTIVITY').length < 24) {
        dedupKeys.add(reqKey);
        const suggestedPhase: CanonicalPhaseCode = /\b(test|commission|tab|balanc)/i.test(clean)
          ? 'PH-09'
          : /\b(mobiliz|permit|safety)/i.test(clean)
            ? 'PH-02'
            : /\b(submittal|shop\s*draw|design|survey)/i.test(clean)
              ? 'PH-03'
              : /\b(procure|fabricat|manufactur|order)/i.test(clean)
                ? 'PH-04'
                : /\b(deliver|shipment|receiving)/i.test(clean)
                  ? 'PH-06'
                  : /\b(integrat|bms|scada|controls?)/i.test(clean)
                    ? 'PH-08'
                    : /\b(punch|final\s*inspect)/i.test(clean)
                      ? 'PH-10'
                      : /\b(turnover|handover|training|as-?built|o&m)/i.test(clean)
                        ? 'PH-11'
                        : 'PH-07';
        requirements.push({
          id: `${input.documentId.slice(0, 8)}-POW-${seq++}`,
          category: 'POW_ACTIVITY',
          title: clean.slice(0, 110),
          detail: `Extracted POW/Schedule item from ${frag.sourceLocation}`,
          documentId: input.documentId,
          fileName: input.fileName,
          sourceLocation: frag.sourceLocation,
          authorityLevel: 'EXTRACTED_DOCUMENT_REQUIREMENT',
          suggestedPhase,
          durationHintDays: hintDays,
        });
        highlightSet.add(`POW activity: ${clean.slice(0, 70)}`);
      }
    }

    // 3) Lead-time / productivity hints
    if (/\b(lead\s*time|delivery\s*period|fabrication\s*period|productivity|output\s*per\s*day|units?\s*\/\s*day)\b/i.test(clean)) {
      const hintDays = extractDurationHintDays(clean);
      const reqKey = `LEAD::${clean.toLowerCase().slice(0, 64)}`;
      if (!dedupKeys.has(reqKey)) {
        dedupKeys.add(reqKey);
        requirements.push({
          id: `${input.documentId.slice(0, 8)}-LD-${seq++}`,
          category: 'PRODUCTIVITY_OR_LEAD_TIME',
          title: clean.slice(0, 110),
          detail: `Lead-time / productivity evidence from ${frag.sourceLocation}`,
          documentId: input.documentId,
          fileName: input.fileName,
          sourceLocation: frag.sourceLocation,
          authorityLevel: 'EXTRACTED_DOCUMENT_REQUIREMENT',
          suggestedPhase: /\b(lead\s*time|delivery|fabrication)\b/i.test(clean) ? 'PH-04' : 'PH-07',
          durationHintDays: hintDays,
        });
        highlightSet.add(`Lead-time/productivity note (${frag.sourceLocation})`);
      }
    }

    // 4) Pattern-based technical, inspection, approval, commissioning, milestone & S-Curve extraction
    for (const rule of REQUIREMENT_EXTRACTION_RULES) {
      const match = rule.regex.exec(clean);
      if (match) {
        const matchedTerm = sanitizeUntrustedText(match[0], 60);
        const reqKey = `${rule.category}::${matchedTerm.toLowerCase()}`;
        if (!dedupKeys.has(reqKey) && requirements.length < 60) {
          dedupKeys.add(reqKey);
          const hintDays = extractDurationHintDays(clean);
          requirements.push({
            id: `${input.documentId.slice(0, 8)}-${rule.category.slice(0, 3)}-${seq++}`,
            category: rule.category,
            title: `${rule.labelPrefix}: ${matchedTerm}`,
            detail: `${clean.slice(0, 180)}`,
            documentId: input.documentId,
            fileName: input.fileName,
            sourceLocation: frag.sourceLocation,
            authorityLevel: 'EXTRACTED_DOCUMENT_REQUIREMENT',
            suggestedPhase: rule.suggestedPhase,
            durationHintDays: hintDays,
          });
          highlightSet.add(`${rule.labelPrefix}: ${matchedTerm} (${frag.sourceLocation})`);
        }
      }
    }
  }

  return {
    requirements,
    workAreas: Array.from(workAreaSet).map((w) => w.replace(/\b\w/g, (c) => c.toUpperCase())),
    highlights: Array.from(highlightSet).slice(0, 10),
  };
}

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
  const [project, awardedItems, benchmarkItems, approvedSnapshot, sourceDocs, programOfWorksRows] = await Promise.all([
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
    prisma.uboqOperationalSnapshot.findFirst({
      where: { projectId, status: 'APPROVED', approvedAt: { not: null }, approvedById: { not: null } },
      orderBy: { versionNumber: 'desc' },
      select: {
        id: true,
        canonicalHash: true,
        phaseLines: { orderBy: [{ phaseCode: 'asc' }, { itemCode: 'asc' }, { id: 'asc' }] },
      },
    }),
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
          sections: {
            orderBy: { displayOrder: 'asc' },
            take: 30,
            select: {
              id: true,
              sectionType: true,
              sheetOrPageRef: true,
              sectionTitle: true,
            },
          },
          candidates: {
            orderBy: { sourceRowNumber: 'asc' },
            take: 120,
            select: {
              id: true,
              sectionId: true,
              sourceRowNumber: true,
              sourceCellRef: true,
              rawHeadingText: true,
              rawValueText: true,
              parsedJson: true,
            },
          },
        },
      })
      .catch(() => []),
    prisma.programOfWorks
      .findMany({
        where: { package: { projectId } },
        take: 15,
        select: {
          id: true,
          title: true,
          description: true,
          startDate: true,
          endDate: true,
          activities: true,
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

  // Use snapshot values for scheduling and operative item IDs for allocation relations.
  const boqItems: SchedulingBoqSourceItem[] =
    approvedSnapshot
      ? approvedSnapshot.phaseLines.map((line) => ({
          id: line.awardedBoqItemId ?? line.id,
          itemCode: sanitizeUntrustedText(`${line.phaseCode}:${line.itemCode}`, 60) || 'ITEM',
          description: sanitizeUntrustedText(line.workDescription, 260) || 'Work Item',
          unit: sanitizeUntrustedText(line.unitNormalized, 32) || 'lot',
          quantity: Number(line.approvedQty),
          unitCost: Number(line.contractUnitRate),
          totalCost: Number(line.contractLineAmount),
          sectionName: sanitizeUntrustedText(line.phaseCode, 120) || null,
          sourceType: line.awardedBoqItemId ? 'AWARDED_BOQ_ITEM' : 'PROCUREMENT_BENCHMARK',
        }))
      : awardedItems.length > 0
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

  // Inspect source documents safely — read ACTUAL extracted content, sections, POW/schedule rows & OCR text (untrusted data -> sanitized summaries only)
  const sourceDocuments: SchedulingSourceEvidence[] = [];
  const extractedRequirements: ExtractedDocumentRequirement[] = [];
  const detectedWorkAreaSet = new Set<string>();
  const docSnippets: string[] = [];
  const externalScheduleDocumentNames: string[] = [];

  for (const doc of sourceDocs) {
    const merged = mergeDocumentMetadataWithOverlay(doc.metadataJson, overlays[doc.id]);
    const highlights: string[] = [];
    const safeName = sanitizeUntrustedText(doc.fileName, 180);
    docSnippets.push(safeName);

    const textFragments: Array<{
      sourceLocation: string;
      text: string;
      isPowOrScheduleRow?: boolean;
      durationDays?: number | null;
    }> = [];

    const sectionLookup = new Map<string, { sheetOrPageRef: string; sectionTitle: string | null }>();
    for (const sec of doc.sections ?? []) {
      sectionLookup.set(sec.id, { sheetOrPageRef: sec.sheetOrPageRef, sectionTitle: sec.sectionTitle });
      const secText = sanitizeUntrustedText(`${sec.sheetOrPageRef} ${sec.sectionTitle ?? ''}`, 180);
      if (secText) {
        docSnippets.push(secText);
        textFragments.push({
          sourceLocation: `Section:${sanitizeUntrustedText(sec.sheetOrPageRef, 60)}`,
          text: secText,
          isPowOrScheduleRow: false,
        });
      }
      if (/schedule|gantt|s-?curve|pow|program\s*of\s*works|bar\s*chart/i.test(secText)) {
        if (!externalScheduleDocumentNames.includes(safeName)) {
          externalScheduleDocumentNames.push(safeName);
        }
        highlights.push(`Worksheet/Section detected: ${sanitizeUntrustedText(sec.sheetOrPageRef, 60)}`);
      }
    }

    // Inspect stored extraction candidates (actual row/cell text inside workbooks/PDFs/DOCX)
    for (const cand of doc.candidates ?? []) {
      const sec = cand.sectionId ? sectionLookup.get(cand.sectionId) : null;
      const sheetName = sec?.sheetOrPageRef || 'Document';
      const loc = `${sanitizeUntrustedText(sheetName, 40)}:${cand.sourceCellRef || `Row ${cand.sourceRowNumber ?? '?'}`}`;
      const isPowSheet = /pow|program\s*of\s*works|schedule|gantt|s-?curve|work\s*plan|timeline/i.test(sheetName);
      const parsed = (cand.parsedJson && typeof cand.parsedJson === 'object' ? cand.parsedJson : null) as Record<string, any> | null;
      const rowText = sanitizeUntrustedText(
        [
          cand.rawHeadingText,
          cand.rawValueText,
          typeof parsed?.description === 'string' ? parsed.description : '',
          typeof parsed?.section === 'string' ? parsed.section : '',
          typeof parsed?.activityName === 'string' ? parsed.activityName : '',
        ]
          .filter(Boolean)
          .join(' — '),
        280
      );
      if (rowText) {
        docSnippets.push(rowText.slice(0, 140));
        const durHint =
          typeof parsed?.durationDays === 'number' && parsed.durationDays > 0
            ? parsed.durationDays
            : typeof parsed?.duration === 'number' && parsed.duration > 0
              ? parsed.duration
              : null;
        textFragments.push({
          sourceLocation: loc,
          text: rowText,
          isPowOrScheduleRow: isPowSheet && rowText.length >= 8 && !/^(total|subtotal|item|description|unit|qty)$/i.test(rowText),
          durationDays: durHint,
        });
      }
    }

    // Inspect stored OCR text / extracted document text / worksheet role summaries inside metadataJson + overlay
    const ocrText =
      typeof merged.ocrText === 'string'
        ? merged.ocrText
        : typeof merged.extractedText === 'string'
          ? merged.extractedText
          : typeof (merged.ocrExtraction as any)?.text === 'string'
            ? String((merged.ocrExtraction as any).text)
            : '';
    if (ocrText) {
      const lines = ocrText
        .split(/\r?\n+/)
        .map((l) => sanitizeUntrustedText(l, 260))
        .filter((l) => l.length >= 6)
        .slice(0, 80);
      lines.forEach((line, idx) => {
        docSnippets.push(line.slice(0, 140));
        textFragments.push({
          sourceLocation: `Text Line ${idx + 1}`,
          text: line,
          isPowOrScheduleRow: false,
        });
      });
    }

    // Inspect workbook worksheet role metadata (e.g., S-Curve / POW / ABC / BOQ sheet roles)
    const wsRoles = ((merged.awardedBoqVerification as any)?.worksheetRoles ??
      (merged.workbookSummary as any)?.sheets ??
      []) as Array<Record<string, any>>;
    if (Array.isArray(wsRoles)) {
      for (const ws of wsRoles.slice(0, 24)) {
        const wsName = sanitizeUntrustedText(String(ws?.sheetName || ws?.name || ''), 60);
        const wsRole = sanitizeUntrustedText(String(ws?.role || ws?.classification || ''), 40);
        if (wsName) {
          textFragments.push({
            sourceLocation: `Worksheet:${wsName}`,
            text: `${wsName} ${wsRole}`,
            isPowOrScheduleRow: false,
          });
          if (/schedule|s-?curve|pow|program/i.test(`${wsName} ${wsRole}`)) {
            if (!externalScheduleDocumentNames.includes(safeName)) {
              externalScheduleDocumentNames.push(safeName);
            }
            highlights.push(`Workbook sheet [${wsName}] classified as ${wsRole || 'Schedule/POW Reference'}`);
          }
        }
      }
    }

    if (/schedule|gantt|s-curve|scurve|bar\s*chart|pow|program\s*of\s*works/i.test(safeName)) {
      if (!externalScheduleDocumentNames.includes(safeName)) {
        externalScheduleDocumentNames.push(safeName);
      }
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
        const extractedTitle = sanitizeUntrustedText(String(ce.fields.projectName.value), 200);
        docSnippets.push(extractedTitle);
        textFragments.push({
          sourceLocation: 'ContractExtraction:projectName',
          text: extractedTitle,
        });
      }
      if (ce.fields.scopeSummary?.value) {
        const scopeVal = sanitizeUntrustedText(String(ce.fields.scopeSummary.value), 260);
        docSnippets.push(scopeVal);
        textFragments.push({
          sourceLocation: 'ContractExtraction:scopeSummary',
          text: scopeVal,
        });
      }
    }

    const extractedFromDoc = extractDocumentRequirementsFromContent({
      documentId: doc.id,
      fileName: safeName,
      documentRole: doc.documentRole,
      textFragments,
    });
    for (const req of extractedFromDoc.requirements) {
      if (extractedRequirements.length < 80) extractedRequirements.push(req);
    }
    for (const wa of extractedFromDoc.workAreas) detectedWorkAreaSet.add(wa);
    for (const hl of extractedFromDoc.highlights) {
      if (!highlights.includes(hl) && highlights.length < 12) highlights.push(hl);
    }

    const authorityLevel: SourceAuthorityLevel =
      doc.documentRole === 'CONTRACT'
        ? 'CONTRACTUAL_REQUIREMENT'
        : doc.documentRole === 'CONTRACT_BOQ'
          ? 'APPROVED_PROJECT_INFO'
          : extractedFromDoc.requirements.length > 0
            ? 'EXTRACTED_DOCUMENT_REQUIREMENT'
            : 'EXTRACTED_SUPPORTING_INFO';

    sourceDocuments.push({
      documentId: doc.id,
      fileName: safeName,
      documentRole: doc.documentRole,
      sha256Prefix: doc.sha256Hash.slice(0, 12),
      authorityLevel,
      extractedHighlights: highlights,
      inspectedSectionsCount: (doc.sections ?? []).length,
      inspectedRowsCount: (doc.candidates ?? []).length,
    });
  }

  // Also inspect persisted ProgramOfWorks records (from Subcontracting / POW module)
  for (const pow of programOfWorksRows) {
    const powFrags: Array<{ sourceLocation: string; text: string; isPowOrScheduleRow?: boolean; durationDays?: number | null }> = [];
    if (pow.title) {
      powFrags.push({ sourceLocation: `ProgramOfWorks:${pow.id.slice(0, 8)}`, text: `${pow.title} ${pow.description ?? ''}` });
    }
    if (Array.isArray(pow.activities)) {
      (pow.activities as Array<Record<string, any>>).slice(0, 30).forEach((row, idx) => {
        const actName = sanitizeUntrustedText(String(row?.name || row?.activity || row?.description || ''), 180);
        const dur = typeof row?.durationDays === 'number' ? row.durationDays : typeof row?.duration === 'number' ? row.duration : null;
        if (actName) {
          powFrags.push({
            sourceLocation: `ProgramOfWorks:${sanitizeUntrustedText(pow.title, 40)}#Row${idx + 1}`,
            text: actName,
            isPowOrScheduleRow: true,
            durationDays: dur,
          });
        }
      });
    }
    const powExtracted = extractDocumentRequirementsFromContent({
      documentId: pow.id,
      fileName: sanitizeUntrustedText(pow.title, 120) || 'Program of Works',
      documentRole: 'PROGRAM_OF_WORKS',
      textFragments: powFrags,
    });
    for (const req of powExtracted.requirements) {
      if (extractedRequirements.length < 100) extractedRequirements.push(req);
    }
    for (const wa of powExtracted.workAreas) detectedWorkAreaSet.add(wa);
  }

  // Also detect work areas present inside BOQ section names / descriptions
  for (const item of boqItems) {
    const combined = `${item.sectionName ?? ''} ${item.description}`;
    WORK_AREA_REGEX.lastIndex = 0;
    let waMatch: RegExpExecArray | null;
    while ((waMatch = WORK_AREA_REGEX.exec(combined)) !== null) {
      const candidate = sanitizeUntrustedText(waMatch[1], 48);
      if (candidate.length >= 4 && !/^(area|zone|floor|level|building|wing|bay|station)$/i.test(candidate)) {
        detectedWorkAreaSet.add(candidate.replace(/\b\w/g, (c) => c.toUpperCase()));
      }
    }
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

  if (extractedRequirements.length > 0) {
    planningAssumptions.push(
      `Deep document inspection extracted ${extractedRequirements.length} project-specific requirement(s) across ${detectedWorkAreaSet.size} identified work area(s); extracted requirements are separated from industry-proposed defaults.`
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
    boqLocked: Boolean(project.boqLocked || approvedSnapshot),
    lockedBoqVersionId: approvedSnapshot?.id ?? null,
    lockedBoqChecksum: approvedSnapshot?.canonicalHash ?? null,
    boqItems,
    boqTotalAmount,
    classification,
    sourceDocuments,
    extractedRequirements,
    detectedWorkAreas: Array.from(detectedWorkAreaSet).slice(0, 16),
    conflicts,
    hasExistingExternalScheduleDocument: externalScheduleDocumentNames.length > 0,
    externalScheduleDocumentNames,
    longLeadIndicators: longLeadIndicators.slice(0, 20),
    planningAssumptions,
  };
}
