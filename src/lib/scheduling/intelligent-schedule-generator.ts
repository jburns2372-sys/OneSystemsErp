/**
 * Deterministic Industry-Standard Initial Master Schedule Generator
 *
 * Synthesizes an authoritative, traceable Initial Project Master Schedule directly from:
 *   1. ProjectSchedulingStudy (authoritative Project Profile timeline, immutable uploaded
 *      documents, approved Working BOQ, and dynamic 17-type Industry Execution Method Library).
 *   2. Deterministic work-package grouping (never 1 activity per BOQ row blindly) + necessary
 *      nonbillable enabling, submittal, long-lead procurement, inspection, T&C, and turnover
 *      activities (with allocatedAmount = 0).
 *   3. Pure CPM calculation (src/lib/cpm-engine.ts) with working-day date resolution and
 *      unclamped contractual deadline feasibility analysis (never artificially compressing
 *      durations to fit a deadline, never fabricating start dates when timeline is pending).
 *   4. Exact BOQ-to-Schedule financial reconciliation (zero mutation of locked AwardedBOQItem).
 */

import * as crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import {
  calculateCPM,
  resolveWorkingDayDates,
  wouldCreateCycle,
  type CPMActivity,
  type CPMDependency,
} from '@/lib/cpm-engine';
import { estimateDuration } from '@/lib/scheduling/durationEstimator';
import { toMoney } from '@/lib/scheduling/moneyUtils';
import { executeAuthorizedGate9dScheduleMutation } from '@/lib/services/schedule-gateway';
import {
  CANONICAL_PHASES,
  EXECUTION_METHOD_LIBRARY_VERSION,
  INDUSTRY_EXECUTION_METHODS,
  type CanonicalPhaseCode,
  type IndustryProjectType,
} from './execution-method-library';
import {
  studyProjectDocumentsForScheduling,
  type ProjectSchedulingStudy,
  type SchedulingBoqSourceItem,
} from './document-intelligence-study';
import { formatDateOnlyUtc } from '@/lib/projects/timeline';

export type DurationSourceBasis =
  | 'VERIFIED_SOURCE_DURATION'
  | 'HISTORICAL_REFERENCE'
  | 'CALCULATED_DURATION'
  | 'PROPOSED_INDUSTRY_ASSUMPTION'
  | 'USER_CONFIRMED_ESTIMATE'
  | 'UNRESOLVED_ASSUMPTION';

export interface SynthesizedWbsNode {
  tempId: string;
  parentTempId: string | null;
  code: string;
  name: string;
  level: number;
  orderIndex: number;
  phaseCode: CanonicalPhaseCode | null;
}

export interface SynthesizedActivity {
  tempId: string;
  wbsTempId: string;
  phaseCode: CanonicalPhaseCode;
  activityCode: string;
  name: string;
  discipline: string;
  activityType: 'TASK' | 'MILESTONE' | 'ENABLING' | 'SUBMITTAL' | 'PROCUREMENT' | 'INSPECTION' | 'COMMISSIONING';
  durationDays: number;
  durationBasis: DurationSourceBasis;
  sourceAuthority: 'EXTRACTED_DOCUMENT_REQUIREMENT' | 'APPROVED_PROJECT_INFO' | 'PROPOSED_INDUSTRY_ASSUMPTION';
  sourceTraceability?: { documentId: string; fileName: string; sourceLocation: string } | null;
  crewCount: number;
  equipmentProfile: string[];
  workFront: string;
  assumptionNote: string;
  isBillable: boolean;
  allocatedAmount: number;
  plannedWeight: number;
  boqAllocations: Array<{
    awardedBoqItemId: string | null;
    itemCode: string;
    description: string;
    unit: string;
    quantity: number;
    allocatedAmount: number;
  }>;
  // Populated by CPM
  plannedStartDate: Date | null;
  plannedFinishDate: Date | null;
  earlyStartDay: number;
  earlyFinishDay: number;
  lateStartDay: number;
  lateFinishDay: number;
  totalFloat: number;
  freeFloat: number;
  isCritical: boolean;
  isNearCritical: boolean;
}

export interface SynthesizedDependency {
  predecessorTempId: string;
  successorTempId: string;
  type: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
  remarks: string;
}

export interface SynthesizedMilestone {
  code: string;
  name: string;
  targetDate: Date | null;
  linkedActivityCode: string;
  isContractual: boolean;
}

export interface SynthesizedProcurementPlanItem {
  activityCode: string;
  packageName: string;
  discipline: string;
  estimatedLeadDays: number;
  requiredOnSiteDate: string | null;
  latestOrderStartDate: string | null;
  basis: string;
  isLongLead: boolean;
}

export interface SynthesizedSCurvePoint {
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  plannedPhysicalIncrementalPct: number;
  plannedPhysicalCumulativePct: number;
  plannedFinancialIncremental: number;
  plannedFinancialCumulative: number;
}

export interface SynthesizedMasterSchedulePlan {
  methodLibraryVersion: string;
  study: ProjectSchedulingStudy;
  isPreliminaryPlanning: boolean;
  planningOriginDate: Date;
  workDaysConfig: string[];
  wbsNodes: SynthesizedWbsNode[];
  activities: SynthesizedActivity[];
  dependencies: SynthesizedDependency[];
  milestones: SynthesizedMilestone[];
  procurementPlan: SynthesizedProcurementPlanItem[];
  plannedSCurve: SynthesizedSCurvePoint[];
  cpmProjectDurationWorkingDays: number;
  forecastCompletionDate: Date | null;
  contractualDeadlineDate: Date | null;
  contractualVarianceDays: number | null; // negative = overrun past contractual deadline
  exceedsContractualDeadline: boolean;
  awardedContractAmount: number;
  scheduledAllocatedAmount: number;
  reconciliationDifference: number;
  criticalPathCodes: string[];
  nearCriticalCodes: string[];
  recoveryOptionsIfOverrun: string[];
  boqChecksum: string;
}

const DEFAULT_WORK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MS_PER_DAY = 86_400_000;

function inferBoqDiscipline(item: SchedulingBoqSourceItem, fallback: IndustryProjectType): IndustryProjectType {
  const hay = `${item.itemCode} ${item.sectionName ?? ''} ${item.description}`.toLowerCase();
  for (const [typeKey, method] of Object.entries(INDUSTRY_EXECUTION_METHODS)) {
    if (typeKey === 'MULTIDISCIPLINARY' || typeKey === 'GENERAL_BUILDING' || typeKey === 'EQUIPMENT_SUPPLY_INSTALL') {
      continue;
    }
    if (method.keywords.some((kw) => hay.includes(kw))) {
      return typeKey as IndustryProjectType;
    }
  }
  return fallback;
}

function classifyBoqPhase(item: SchedulingBoqSourceItem): CanonicalPhaseCode {
  const hay = `${item.itemCode} ${item.sectionName ?? ''} ${item.description}`.toLowerCase();
  if (/\b(mobiliz|temp\s*fac|bunkhouse|barricade|safety|permits?|bond|insurance|general\s*req)\b/i.test(hay)) {
    return 'PH-02';
  }
  if (/\b(shop\s*draw|design|survey|as-built|submittal|engineering)\b/i.test(hay)) {
    return 'PH-03';
  }
  if (/\b(demolit|dismantl|excavat|site\s*prep|clearing|chipping|coring|scaffold|support)\b/i.test(hay)) {
    return 'PH-05';
  }
  if (/\b(integrat|bms|scada|controls?|interlock|tie-?in)\b/i.test(hay)) {
    return 'PH-08';
  }
  if (/\b(test|commission|balancing|tab\b|flushing|hydrostatic|megger|startup)\b/i.test(hay)) {
    return 'PH-09';
  }
  if (/\b(training|manual|turnover|handover|demobiliz)\b/i.test(hay)) {
    return 'PH-11';
  }
  return 'PH-07';
}

function extractWorkAreaTag(item: SchedulingBoqSourceItem, detectedAreas: string[]): string | null {
  const hay = `${item.sectionName ?? ''} ${item.description}`.toLowerCase();
  for (const area of detectedAreas) {
    if (area.length >= 4 && hay.includes(area.toLowerCase())) {
      return area;
    }
  }
  return null;
}

function buildWorkPackageKey(
  item: SchedulingBoqSourceItem,
  phase: CanonicalPhaseCode,
  disc: IndustryProjectType,
  detectedAreas: string[] = []
): string {
  const areaTag = extractWorkAreaTag(item, detectedAreas);
  if (item.sectionName && item.sectionName.trim().length >= 3) {
    const cleanSection = item.sectionName.trim().slice(0, 48);
    return areaTag && !cleanSection.toLowerCase().includes(areaTag.toLowerCase())
      ? `${phase}::${disc}::${areaTag} — ${cleanSection}`
      : `${phase}::${disc}::${cleanSection}`;
  }
  if (areaTag) {
    return `${phase}::${disc}::${areaTag}`;
  }
  // Group by item code prefix (e.g. DIV-23, PART-B, WBS-1) or discipline so 300+ BOQ rows form clean work packages
  const prefixMatch = /^([A-Za-z]+[-.\s]?\d+|\d+\.\d+|\d+|[IVXLC]+)\b/.exec(item.itemCode.trim());
  const prefix = prefixMatch ? prefixMatch[1].toUpperCase() : INDUSTRY_EXECUTION_METHODS[disc].disciplineCode;
  return `${phase}::${disc}::${prefix}`;
}

/**
 * Pure deterministic synthesizer — testable without a database and reusable for both
 * initial Master Schedule generation and scenario previews.
 */
export function synthesizeMasterSchedulePlan(
  study: ProjectSchedulingStudy,
  options?: { workDaysConfig?: string[]; referenceNow?: Date }
): SynthesizedMasterSchedulePlan {
  const workDaysConfig =
    options?.workDaysConfig && options.workDaysConfig.length > 0
      ? options.workDaysConfig
      : DEFAULT_WORK_DAYS;

  const isPreliminaryPlanning = !study.hasConfirmedContractTimeline;
  // Never store a fabricated contractual start date; use a clearly tagged preliminary planning anchor for CPM math only
  const referenceNow = options?.referenceNow ?? new Date();
  const planningOriginDate =
    study.startDate ??
    new Date(Date.UTC(referenceNow.getUTCFullYear(), referenceNow.getUTCMonth(), referenceNow.getUTCDate()));

  const extractedReqs = study.extractedRequirements ?? [];
  const detectedWorkAreas = study.detectedWorkAreas ?? [];

  // Dynamic Phase Pruning: do NOT force every project into 12 identical phases!
  // Include phases genuinely required by detected disciplines, BOQ items, or extracted document requirements.
  const boqPhasesPresent = new Set<CanonicalPhaseCode>(study.boqItems.map((b) => classifyBoqPhase(b)));
  const extractedPhasesPresent = new Set<CanonicalPhaseCode>(extractedReqs.map((r) => r.suggestedPhase));
  const hasConstructionBoqScope = boqPhasesPresent.has('PH-05') || boqPhasesPresent.has('PH-07');
  const isNonConstructionServiceScope =
    ((study.classification.primaryType === 'TESTING_COMMISSIONING' ||
      study.classification.primaryType === 'MAINTENANCE_SERVICE') &&
      !hasConstructionBoqScope) ||
    (study.boqItems.length > 0 &&
      !hasConstructionBoqScope &&
      !boqPhasesPresent.has('PH-04') &&
      !boqPhasesPresent.has('PH-06') &&
      !extractedPhasesPresent.has('PH-05') &&
      !extractedPhasesPresent.has('PH-07'));
  const hasIntegrationDiscipline = study.classification.detectedDisciplines.some(
    (d) => INDUSTRY_EXECUTION_METHODS[d].requiresSystemsIntegration
  );
  const hasLongLeadOrMaterialScope =
    !isNonConstructionServiceScope &&
    (study.longLeadIndicators.length > 0 ||
      study.classification.detectedDisciplines.some((d) => INDUSTRY_EXECUTION_METHODS[d].requiresLongLeadProcurement) ||
      boqPhasesPresent.has('PH-04') ||
      extractedPhasesPresent.has('PH-04'));

  const candidatePhases = new Set<CanonicalPhaseCode>(study.classification.selectedPhases);
  for (const ph of boqPhasesPresent) candidatePhases.add(ph);
  for (const ph of extractedPhasesPresent) candidatePhases.add(ph);

  // Prune phases that are genuinely irrelevant to this project type & scope
  if (isNonConstructionServiceScope && !hasLongLeadOrMaterialScope) {
    candidatePhases.delete('PH-04');
    candidatePhases.delete('PH-05');
    candidatePhases.delete('PH-06');
    candidatePhases.delete('PH-07');
  }
  if (
    !hasIntegrationDiscipline &&
    study.classification.detectedDisciplines.length <= 1 &&
    !boqPhasesPresent.has('PH-08') &&
    !extractedPhasesPresent.has('PH-08')
  ) {
    candidatePhases.delete('PH-08');
  }

  const selectedPhases = (Object.keys(CANONICAL_PHASES) as CanonicalPhaseCode[])
    .filter((ph) => candidatePhases.has(ph))
    .sort((a, b) => CANONICAL_PHASES[a].orderIndex - CANONICAL_PHASES[b].orderIndex);

  const wbsNodes: SynthesizedWbsNode[] = [];
  const activities: SynthesizedActivity[] = [];
  const dependencies: SynthesizedDependency[] = [];
  const phaseWbsMap = new Map<CanonicalPhaseCode, string>();
  const codeToTempId = new Map<string, string>();
  const phaseActivityTempIds = new Map<CanonicalPhaseCode, string[]>();

  // Level 1 — Project Root WBS
  const rootWbsId = 'WBS-ROOT';
  wbsNodes.push({
    tempId: rootWbsId,
    parentTempId: null,
    code: '1',
    name: study.projectName,
    level: 1,
    orderIndex: 0,
    phaseCode: null,
  });

  // Level 2 — Applicable Execution Phases
  selectedPhases.forEach((phCode, idx) => {
    const def = CANONICAL_PHASES[phCode];
    const wbsId = `WBS-${phCode}`;
    phaseWbsMap.set(phCode, wbsId);
    phaseActivityTempIds.set(phCode, []);
    wbsNodes.push({
      tempId: wbsId,
      parentTempId: rootWbsId,
      code: `1.${idx + 1}`,
      name: `${phCode}: ${def.name}`,
      level: 2,
      orderIndex: idx + 1,
      phaseCode: phCode,
    });
  });

  let actSeq = 1;
  const registerActivity = (
    act: Omit<
      SynthesizedActivity,
      | 'tempId'
      | 'sourceAuthority'
      | 'sourceTraceability'
      | 'plannedWeight'
      | 'plannedStartDate'
      | 'plannedFinishDate'
      | 'earlyStartDay'
      | 'earlyFinishDay'
      | 'lateStartDay'
      | 'lateFinishDay'
      | 'totalFloat'
      | 'freeFloat'
      | 'isCritical'
      | 'isNearCritical'
    > & {
      sourceAuthority?: SynthesizedActivity['sourceAuthority'];
      sourceTraceability?: SynthesizedActivity['sourceTraceability'];
    }
  ): SynthesizedActivity => {
    const tempId = `ACT-T-${actSeq++}`;
    const full: SynthesizedActivity = {
      ...act,
      sourceAuthority:
        act.sourceAuthority ??
        (act.isBillable ? 'APPROVED_PROJECT_INFO' : 'PROPOSED_INDUSTRY_ASSUMPTION'),
      sourceTraceability: act.sourceTraceability ?? null,
      tempId,
      plannedWeight: 0,
      plannedStartDate: null,
      plannedFinishDate: null,
      earlyStartDay: 0,
      earlyFinishDay: 0,
      lateStartDay: 0,
      lateFinishDay: 0,
      totalFloat: 0,
      freeFloat: 0,
      isCritical: false,
      isNearCritical: false,
    };
    activities.push(full);
    codeToTempId.set(full.activityCode, tempId);
    const list = phaseActivityTempIds.get(full.phaseCode) ?? [];
    list.push(tempId);
    phaseActivityTempIds.set(full.phaseCode, list);
    return full;
  };

  const addDepSafe = (
    predId: string | undefined,
    succId: string | undefined,
    type: 'FS' | 'SS' | 'FF' | 'SF' = 'FS',
    lagDays = 0,
    remarks = ''
  ) => {
    if (!predId || !succId || predId === succId) return;
    if (dependencies.some((d) => d.predecessorTempId === predId && d.successorTempId === succId)) return;
    const cpmDeps: CPMDependency[] = dependencies.map((d, i) => ({
      id: `d-${i}`,
      predecessorId: d.predecessorTempId,
      successorId: d.successorTempId,
      type: d.type,
      lagDays: d.lagDays,
    }));
    if (wouldCreateCycle(cpmDeps, predId, succId, activities.map((a) => a.tempId))) return;
    dependencies.push({ predecessorTempId: predId, successorTempId: succId, type, lagDays, remarks });
  };

  // 1) Phase 1 — Preconstruction & Kickoff (nonbillable anchor)
  const kickoffAct = registerActivity({
    wbsTempId: phaseWbsMap.get('PH-01') ?? rootWbsId,
    phaseCode: 'PH-01',
    activityCode: 'PRE-KICKOFF',
    name: 'Contract Review, Kickoff & Project Execution Planning',
    discipline: 'GENERAL',
    activityType: 'ENABLING',
    durationDays: 5,
    durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
    crewCount: 2,
    equipmentProfile: ['Project Planning & Survey Kit'],
    workFront: 'Project Office / Site',
    assumptionNote: 'Standard preconstruction kickoff prior to site mobilization and submittals.',
    isBillable: false,
    allocatedAmount: 0,
    boqAllocations: [],
  });

  // 2) Phase 2 — Site Mobilization (nonbillable anchor)
  const mobAct = phaseWbsMap.has('PH-02')
    ? registerActivity({
        wbsTempId: phaseWbsMap.get('PH-02')!,
        phaseCode: 'PH-02',
        activityCode: 'MOB-SITE',
        name: 'Site Mobilization, Safety Setup & Work-Area Access',
        discipline: 'GENERAL',
        activityType: 'ENABLING',
        durationDays: 5,
        durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
        crewCount: 4,
        equipmentProfile: ['Temporary Facilities', 'Site Safety Barricades'],
        workFront: 'Site-Wide',
        assumptionNote: 'Site mobilization runs in parallel with initial technical submittals.',
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      })
    : kickoffAct;
  if (mobAct.tempId !== kickoffAct.tempId) {
    addDepSafe(kickoffAct.tempId, mobAct.tempId, 'FS', 0, 'Kickoff precedes site mobilization');
  }

  // 3) Discipline-specific nonbillable templates (submittals, procurement, deliveries, enabling gates)
  const disciplineProcurementGate = new Map<IndustryProjectType, string>();
  const disciplineDeliveryGate = new Map<IndustryProjectType, string>();
  const activeDisciplines = study.classification.detectedDisciplines.slice(0, 4);

  for (const discType of activeDisciplines) {
    const method = INDUSTRY_EXECUTION_METHODS[discType];
    for (const tmpl of method.nonBillableTemplates) {
      if (!phaseWbsMap.has(tmpl.phase)) continue;
      if (codeToTempId.has(tmpl.codeSuffix)) continue;
      // Scale procurement duration if long-lead equipment was explicitly detected in BOQ
      let dur = tmpl.defaultDurationDays;
      if (tmpl.activityType === 'PROCUREMENT' && study.longLeadIndicators.length > 0) {
        const maxLead = Math.max(...study.longLeadIndicators.map((l) => l.suggestedLeadDays));
        dur = Math.max(dur, maxLead);
      }
      const created = registerActivity({
        wbsTempId: phaseWbsMap.get(tmpl.phase)!,
        phaseCode: tmpl.phase,
        activityCode: tmpl.codeSuffix,
        name: tmpl.name,
        discipline: method.disciplineCode,
        activityType: tmpl.activityType,
        durationDays: dur,
        durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
        crewCount: method.defaultCrewSize,
        equipmentProfile: method.defaultEquipmentProfile,
        workFront: `${method.label} Front`,
        assumptionNote: `${tmpl.assumptionNote} (Ref: ${method.sourceReference})`,
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      });
      if (tmpl.activityType === 'PROCUREMENT') {
        disciplineProcurementGate.set(discType, created.tempId);
      }
      if (tmpl.phase === 'PH-06') {
        disciplineDeliveryGate.set(discType, created.tempId);
      }
      for (const predCode of tmpl.predecessorRefs) {
        const predId = codeToTempId.get(predCode);
        if (predId) {
          addDepSafe(predId, created.tempId, tmpl.dependencyType ?? 'FS', tmpl.lagDays ?? 0, `Technical prerequisite (${predCode})`);
        }
      }
    }
  }

  // 3B) Materialize extracted document approval/submittal gates & POW activities (tagged EXTRACTED_DOCUMENT_REQUIREMENT)
  const extractedApprovalGateIds: string[] = [];
  let docReqSeq = 1;
  for (const req of extractedReqs.filter((r) => r.category === 'APPROVAL_GATE').slice(0, 6)) {
    const targetPhase: CanonicalPhaseCode = phaseWbsMap.has(req.suggestedPhase) ? req.suggestedPhase : 'PH-03';
    if (!phaseWbsMap.has(targetPhase)) continue;
    const gateAct = registerActivity({
      wbsTempId: phaseWbsMap.get(targetPhase)!,
      phaseCode: targetPhase,
      activityCode: `DOC-APR-${String(docReqSeq++).padStart(2, '0')}`,
      name: req.title.slice(0, 120),
      discipline: 'ENGINEERING',
      activityType: 'SUBMITTAL',
      durationDays: req.durationHintDays && req.durationHintDays > 0 ? Math.min(30, req.durationHintDays) : 7,
      durationBasis: req.durationHintDays ? 'VERIFIED_SOURCE_DURATION' : 'PROPOSED_INDUSTRY_ASSUMPTION',
      sourceAuthority: 'EXTRACTED_DOCUMENT_REQUIREMENT',
      sourceTraceability: {
        documentId: req.documentId,
        fileName: req.fileName,
        sourceLocation: req.sourceLocation,
      },
      crewCount: 2,
      equipmentProfile: ['Engineering & Submittal Documentation'],
      workFront: req.workArea || 'Project Technical Office',
      assumptionNote: `Extracted from ${req.fileName} (${req.sourceLocation}): ${req.detail.slice(0, 140)}`,
      isBillable: false,
      allocatedAmount: 0,
      boqAllocations: [],
    });
    addDepSafe(kickoffAct.tempId, gateAct.tempId, 'FS', 0, `Document requirement (${req.sourceLocation})`);
    extractedApprovalGateIds.push(gateAct.tempId);
  }

  const extractedPowActivityIds: string[] = [];
  for (const req of extractedReqs.filter((r) => r.category === 'POW_ACTIVITY').slice(0, 12)) {
    const targetPhase: CanonicalPhaseCode = phaseWbsMap.has(req.suggestedPhase)
      ? req.suggestedPhase
      : phaseWbsMap.has('PH-07')
        ? 'PH-07'
        : selectedPhases[selectedPhases.length - 1];
    if (!phaseWbsMap.has(targetPhase)) continue;
    const powAct = registerActivity({
      wbsTempId: phaseWbsMap.get(targetPhase)!,
      phaseCode: targetPhase,
      activityCode: `DOC-POW-${String(docReqSeq++).padStart(2, '0')}`,
      name: req.title.slice(0, 120),
      discipline: INDUSTRY_EXECUTION_METHODS[activeDisciplines[0] ?? 'GENERAL_BUILDING'].disciplineCode,
      activityType: targetPhase === 'PH-09' ? 'COMMISSIONING' : targetPhase === 'PH-03' ? 'SUBMITTAL' : 'TASK',
      durationDays: req.durationHintDays && req.durationHintDays > 0 ? Math.min(60, req.durationHintDays) : 10,
      durationBasis: req.durationHintDays ? 'VERIFIED_SOURCE_DURATION' : 'PROPOSED_INDUSTRY_ASSUMPTION',
      sourceAuthority: 'EXTRACTED_DOCUMENT_REQUIREMENT',
      sourceTraceability: {
        documentId: req.documentId,
        fileName: req.fileName,
        sourceLocation: req.sourceLocation,
      },
      crewCount: INDUSTRY_EXECUTION_METHODS[activeDisciplines[0] ?? 'GENERAL_BUILDING'].defaultCrewSize,
      equipmentProfile: INDUSTRY_EXECUTION_METHODS[activeDisciplines[0] ?? 'GENERAL_BUILDING'].defaultEquipmentProfile,
      workFront: req.workArea || 'Program of Works Scope',
      assumptionNote: `Extracted Program of Works item from ${req.fileName} (${req.sourceLocation}).`,
      isBillable: false,
      allocatedAmount: 0,
      boqAllocations: [],
    });
    if (targetPhase === 'PH-02' || targetPhase === 'PH-03') {
      addDepSafe(kickoffAct.tempId, powAct.tempId, 'FS', 0, 'Kickoff precedes POW activity');
    } else if (targetPhase === 'PH-07') {
      if (extractedApprovalGateIds.length > 0) {
        addDepSafe(extractedApprovalGateIds[0], powAct.tempId, 'FS', 0, 'Extracted approval gate precedes POW execution');
      } else {
        addDepSafe(mobAct.tempId, powAct.tempId, 'FS', 0, 'Mobilization precedes POW execution');
      }
      if (extractedPowActivityIds.length > 0) {
        addDepSafe(extractedPowActivityIds[extractedPowActivityIds.length - 1], powAct.tempId, 'SS', 3, 'Staggered POW execution progression');
      }
    }
    extractedPowActivityIds.push(powAct.tempId);
  }

  // Ensure PH-05 enabling works anchor if phase is selected
  let enablingActId: string | undefined;
  if (phaseWbsMap.has('PH-05') && (phaseActivityTempIds.get('PH-05')?.length ?? 0) === 0) {
    const enab = registerActivity({
      wbsTempId: phaseWbsMap.get('PH-05')!,
      phaseCode: 'PH-05',
      activityCode: 'ENAB-PREP',
      name: 'Site Preparation, Layout Staking & Installation Supports',
      discipline: 'GENERAL',
      activityType: 'ENABLING',
      durationDays: 6,
      durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
      crewCount: 4,
      equipmentProfile: ['Survey & Layout Tools', 'Access Scaffolding'],
      workFront: 'Primary Work Areas',
      assumptionNote: 'Enabling preparation runs concurrently with procurement.',
      isBillable: false,
      allocatedAmount: 0,
      boqAllocations: [],
    });
    addDepSafe(mobAct.tempId, enab.tempId, 'FS', 0, 'Mobilization precedes site preparation');
    enablingActId = enab.tempId;
  } else {
    enablingActId = phaseActivityTempIds.get('PH-05')?.[0];
  }

  // 4) Group priced BOQ items into meaningful WBS Level 3 Work Packages & Level 5 Executable Activities (preserving work areas!)
  const packageGroups = new Map<
    string,
    {
      phase: CanonicalPhaseCode;
      discipline: IndustryProjectType;
      title: string;
      workArea: string | null;
      items: SchedulingBoqSourceItem[];
      totalCost: number;
    }
  >();

  const fallbackDisc = activeDisciplines[0] ?? 'GENERAL_BUILDING';
  for (const item of study.boqItems) {
    let phase = classifyBoqPhase(item);
    if (!phaseWbsMap.has(phase)) phase = 'PH-07';
    if (!phaseWbsMap.has(phase)) phase = selectedPhases[selectedPhases.length - 1];
    const disc = inferBoqDiscipline(item, fallbackDisc);
    const areaTag = extractWorkAreaTag(item, detectedWorkAreas);
    const key = buildWorkPackageKey(item, phase, disc, detectedWorkAreas);
    const existing = packageGroups.get(key);
    if (existing) {
      existing.items.push(item);
      existing.totalCost = Number((existing.totalCost + item.totalCost).toFixed(2));
    } else {
      const labelTail = key.split('::')[2] || item.itemCode;
      const cleanTitle =
        item.sectionName && item.sectionName.trim().length >= 3
          ? areaTag && !item.sectionName.toLowerCase().includes(areaTag.toLowerCase())
            ? `${areaTag} — ${item.sectionName.trim()}`
            : item.sectionName.trim()
          : areaTag
            ? `${INDUSTRY_EXECUTION_METHODS[disc].label} — ${areaTag}`
            : `${INDUSTRY_EXECUTION_METHODS[disc].label} — Package ${labelTail}`;
      packageGroups.set(key, {
        phase,
        discipline: disc,
        title: cleanTitle,
        workArea: areaTag,
        items: [item],
        totalCost: Number(item.totalCost.toFixed(2)),
      });
    }
  }

  // Preserve realistic work-package granularity up to 36 distinct packages while guaranteeing 100% BOQ traceability
  const groupedEntries = Array.from(packageGroups.values());
  const finalPackages: typeof groupedEntries = [];
  if (groupedEntries.length <= 36) {
    finalPackages.push(...groupedEntries);
  } else {
    const mergedByPhaseDiscArea = new Map<string, (typeof groupedEntries)[number]>();
    for (const pkg of groupedEntries) {
      const mKey = `${pkg.phase}::${pkg.discipline}::${pkg.workArea || 'GENERAL'}`;
      const existing = mergedByPhaseDiscArea.get(mKey);
      if (existing) {
        existing.items.push(...pkg.items);
        existing.totalCost = Number((existing.totalCost + pkg.totalCost).toFixed(2));
      } else {
        mergedByPhaseDiscArea.set(mKey, {
          ...pkg,
          title: pkg.workArea
            ? `${INDUSTRY_EXECUTION_METHODS[pkg.discipline].label} — ${pkg.workArea}`
            : `${INDUSTRY_EXECUTION_METHODS[pkg.discipline].label} (${CANONICAL_PHASES[pkg.phase].name})`,
          items: [...pkg.items],
        });
      }
    }
    finalPackages.push(...mergedByPhaseDiscArea.values());
  }

  let pkgIdx = 1;
  const constructionActivityIdsByDisc = new Map<IndustryProjectType, string[]>();

  if (finalPackages.length > 0) {
    for (const pkg of finalPackages) {
      const phaseWbsId = phaseWbsMap.get(pkg.phase) ?? rootWbsId;
      const pkgWbsId = `WBS-PKG-${pkgIdx}`;
      const method = INDUSTRY_EXECUTION_METHODS[pkg.discipline];
      wbsNodes.push({
        tempId: pkgWbsId,
        parentTempId: phaseWbsId,
        code: `${pkg.phase}.${pkgIdx}`,
        name: pkg.title,
        level: 3,
        orderIndex: wbsNodes.length,
        phaseCode: pkg.phase,
      });

      // Estimate duration deterministically from quantities/units (never arbitrary compression)
      let maxItemEst = 0;
      let sumWeightedEst = 0;
      for (const bi of pkg.items) {
        const est = estimateDuration(Math.max(1, bi.quantity), bi.unit || 'lot', 1);
        maxItemEst = Math.max(maxItemEst, est.durationDays);
        sumWeightedEst += est.durationDays;
      }
      // Parallel crew execution within a package: realistic envelope bounded between 5 and 45 working days
      const computedDuration = Math.max(
        5,
        Math.min(45, Math.round(maxItemEst + Math.sqrt(Math.max(0, sumWeightedEst - maxItemEst)) * 1.4))
      );

      const actCode = `${method.disciplineCode}-WP-${String(pkgIdx).padStart(2, '0')}`;
      const created = registerActivity({
        wbsTempId: pkgWbsId,
        phaseCode: pkg.phase,
        activityCode: actCode,
        name: pkg.items.length === 1 ? pkg.items[0].description.slice(0, 120) : `${pkg.title} (${pkg.items.length} BOQ items)`,
        discipline: method.disciplineCode,
        activityType: 'TASK',
        durationDays: computedDuration,
        durationBasis: 'CALCULATED_DURATION',
        crewCount: method.defaultCrewSize,
        equipmentProfile: method.defaultEquipmentProfile,
        workFront: pkg.title,
        assumptionNote: `Calculated from ${pkg.items.length} BOQ item(s) using deterministic productivity basis; verify crew count and work-front access.`,
        isBillable: true,
        allocatedAmount: pkg.totalCost,
        boqAllocations: pkg.items.map((bi) => ({
          awardedBoqItemId: bi.sourceType === 'AWARDED_BOQ_ITEM' ? bi.id : null,
          itemCode: bi.itemCode,
          description: bi.description,
          unit: bi.unit,
          quantity: bi.quantity,
          allocatedAmount: Number(bi.totalCost.toFixed(2)),
        })),
      });

      // Sequence logically: delivery/enabling gate precedes installation; same-discipline packages chain with realistic overlap (SS/FS)
      const delGate =
        disciplineDeliveryGate.get(pkg.discipline) ??
        disciplineProcurementGate.get(pkg.discipline) ??
        Array.from(disciplineDeliveryGate.values())[0] ??
        Array.from(disciplineProcurementGate.values())[0];

      if (pkg.phase === 'PH-02') {
        addDepSafe(kickoffAct.tempId, created.tempId, 'FS', 0, 'Kickoff precedes mobilization work package');
      } else if (pkg.phase === 'PH-03') {
        addDepSafe(kickoffAct.tempId, created.tempId, 'FS', 0, 'Kickoff precedes engineering work package');
      } else if (pkg.phase === 'PH-05') {
        addDepSafe(mobAct.tempId, created.tempId, 'FS', 0, 'Mobilization precedes site preparation');
      } else if (pkg.phase === 'PH-07') {
        if (enablingActId) addDepSafe(enablingActId, created.tempId, 'FS', 0, 'Site preparation precedes installation');
        if (delGate) addDepSafe(delGate, created.tempId, 'FS', 0, 'Accepted materials delivery precedes installation');
        for (const gateId of extractedApprovalGateIds.slice(0, 2)) {
          addDepSafe(gateId, created.tempId, 'FS', 0, 'Extracted technical/safety approval gate precedes installation');
        }
        if (!enablingActId && !delGate && extractedApprovalGateIds.length === 0) {
          addDepSafe(mobAct.tempId, created.tempId, 'FS', 0, 'Mobilization precedes installation');
        }

        // Parallel independent disciplines AND distinct work areas run concurrently!
        // Only stagger packages that share BOTH the same discipline AND same work area.
        const discAreaKey = `${pkg.discipline}::${pkg.workArea || 'PRIMARY'}` as unknown as IndustryProjectType;
        const prevSameDisc = constructionActivityIdsByDisc.get(discAreaKey) ?? [];
        if (prevSameDisc.length > 0) {
          const prevId = prevSameDisc[prevSameDisc.length - 1];
          const prevAct = activities.find((a) => a.tempId === prevId);
          const staggerLag = Math.max(2, Math.floor((prevAct?.durationDays ?? 8) * 0.4));
          addDepSafe(prevId, created.tempId, 'SS', staggerLag, 'Staggered same-discipline crew progression');
        }
        prevSameDisc.push(created.tempId);
        constructionActivityIdsByDisc.set(discAreaKey, prevSameDisc);
      } else if (pkg.phase === 'PH-08' || pkg.phase === 'PH-09') {
        // Wired after PH-07 below
      }
      pkgIdx++;
    }
  } else {
    // Preliminary project with zero BOQ rows yet: create 1 provisional construction package per detected discipline
    for (const discType of activeDisciplines.slice(0, 3)) {
      const method = INDUSTRY_EXECUTION_METHODS[discType];
      const created = registerActivity({
        wbsTempId: phaseWbsMap.get('PH-07') ?? rootWbsId,
        phaseCode: 'PH-07',
        activityCode: `${method.disciplineCode}-PRELIM-${pkgIdx++}`,
        name: `${method.label} — Preliminary Execution Scope (Awaiting Working BOQ)`,
        discipline: method.disciplineCode,
        activityType: 'TASK',
        durationDays: 20,
        durationBasis: 'UNRESOLVED_ASSUMPTION',
        crewCount: method.defaultCrewSize,
        equipmentProfile: method.defaultEquipmentProfile,
        workFront: method.label,
        assumptionNote: 'Provisional duration pending approved Working BOQ quantities.',
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      });
      if (enablingActId) addDepSafe(enablingActId, created.tempId, 'FS', 0, 'Site preparation precedes execution');
      const delGate = disciplineDeliveryGate.get(discType) ?? disciplineProcurementGate.get(discType);
      if (delGate) addDepSafe(delGate, created.tempId, 'FS', 0, 'Procurement/delivery precedes execution');
    }
  }

  // 5) Phase 8 — Systems Integration (if applicable)
  const ph7Ids = phaseActivityTempIds.get('PH-07') ?? [];
  let integrationAnchorId: string | undefined;
  if (phaseWbsMap.has('PH-08')) {
    const existingPh8 = phaseActivityTempIds.get('PH-08') ?? [];
    if (existingPh8.length > 0) {
      integrationAnchorId = existingPh8[existingPh8.length - 1];
      for (const p8 of existingPh8) {
        for (const p7 of ph7Ids) addDepSafe(p7, p8, 'FS', 0, 'Installation precedes systems integration');
      }
    } else {
      const intAct = registerActivity({
        wbsTempId: phaseWbsMap.get('PH-08')!,
        phaseCode: 'PH-08',
        activityCode: 'INT-SYS',
        name: 'Systems Integration, Controls & Interdisciplinary Interface Tie-In',
        discipline: 'GENERAL',
        activityType: 'COMMISSIONING',
        durationDays: 6,
        durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
        crewCount: 4,
        equipmentProfile: ['Commissioning & Controls Diagnostic Kit'],
        workFront: 'Integrated Systems',
        assumptionNote: 'Completes mechanical, electrical and controls tie-ins before integrated testing.',
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      });
      for (const p7 of ph7Ids) addDepSafe(p7, intAct.tempId, 'FS', 0, 'Primary installation precedes integration');
      integrationAnchorId = intAct.tempId;
    }
  }

  // 6) Phase 9 — Testing & Commissioning (incorporating extracted inspection/testing/commissioning document requirements!)
  const preTestingAnchors = integrationAnchorId ? [integrationAnchorId] : ph7Ids.length > 0 ? ph7Ids : [mobAct.tempId];
  let testingAnchors = [...(phaseActivityTempIds.get('PH-09') ?? [])];
  if (phaseWbsMap.has('PH-09')) {
    const extractedTestingReqs = extractedReqs
      .filter((r) => r.category === 'INSPECTION_TESTING' || r.category === 'COMMISSIONING')
      .slice(0, 6);
    for (const req of extractedTestingReqs) {
      const testAct = registerActivity({
        wbsTempId: phaseWbsMap.get('PH-09')!,
        phaseCode: 'PH-09',
        activityCode: `DOC-TNC-${String(docReqSeq++).padStart(2, '0')}`,
        name: req.title.slice(0, 120),
        discipline: 'COMMISSIONING',
        activityType: req.category === 'INSPECTION_TESTING' ? 'INSPECTION' : 'COMMISSIONING',
        durationDays: req.durationHintDays && req.durationHintDays > 0 ? Math.min(25, req.durationHintDays) : 4,
        durationBasis: req.durationHintDays ? 'VERIFIED_SOURCE_DURATION' : 'PROPOSED_INDUSTRY_ASSUMPTION',
        sourceAuthority: 'EXTRACTED_DOCUMENT_REQUIREMENT',
        sourceTraceability: {
          documentId: req.documentId,
          fileName: req.fileName,
          sourceLocation: req.sourceLocation,
        },
        crewCount: 4,
        equipmentProfile: ['Calibrated Testing & Commissioning Instruments'],
        workFront: req.workArea || 'Installed Systems',
        assumptionNote: `Extracted from ${req.fileName} (${req.sourceLocation}): ${req.detail.slice(0, 140)}`,
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      });
      testingAnchors.push(testAct.tempId);
    }

    if (testingAnchors.length === 0) {
      const tcAct = registerActivity({
        wbsTempId: phaseWbsMap.get('PH-09')!,
        phaseCode: 'PH-09',
        activityCode: 'TNC-MAIN',
        name: 'Testing, Commissioning & Performance Acceptance Verification',
        discipline: 'COMMISSIONING',
        activityType: 'COMMISSIONING',
        durationDays: 7,
        durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
        crewCount: 4,
        equipmentProfile: ['Calibrated Testing & Commissioning Instruments'],
        workFront: 'All Installed Systems',
        assumptionNote: 'Witnessed functional and performance verification prior to final inspection.',
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      });
      testingAnchors.push(tcAct.tempId);
    }
    for (const tcId of testingAnchors) {
      for (const pre of preTestingAnchors) {
        addDepSafe(pre, tcId, 'FS', 0, 'Installation/integration precedes testing & commissioning');
      }
    }
  }

  // 7) Phase 10 — Final Inspection & Punch-List Correction
  const preInspectionAnchors = testingAnchors.length > 0 ? testingAnchors : preTestingAnchors;
  const punchAct = phaseWbsMap.has('PH-10')
    ? registerActivity({
        wbsTempId: phaseWbsMap.get('PH-10')!,
        phaseCode: 'PH-10',
        activityCode: 'INSP-PUNCH',
        name: 'Pre-Final Inspection, Punch-Listing & Rectification',
        discipline: 'QAQC',
        activityType: 'INSPECTION',
        durationDays: 6,
        durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
        crewCount: 4,
        equipmentProfile: ['QA/QC Inspection Checklist Tools'],
        workFront: 'Site-Wide',
        assumptionNote: 'Punch-list rectification prior to formal client turnover.',
        isBillable: false,
        allocatedAmount: 0,
        boqAllocations: [],
      })
    : null;
  if (punchAct) {
    for (const pre of preInspectionAnchors) {
      addDepSafe(pre, punchAct.tempId, 'FS', 0, 'Testing precedes final inspection & punch-listing');
    }
  }

  // 8) Phase 11 — Extracted Training / Turnover Requirements & Contractual Completion Milestone
  const preTurnoverAnchors = punchAct
    ? [punchAct.tempId]
    : preInspectionAnchors.length > 0
      ? preInspectionAnchors
      : activities.filter((a) => a.isBillable).map((a) => a.tempId);

  const extractedTurnoverIds: string[] = [];
  for (const req of extractedReqs.filter((r) => r.category === 'TRAINING_TURNOVER').slice(0, 4)) {
    const trAct = registerActivity({
      wbsTempId: phaseWbsMap.get('PH-11') ?? rootWbsId,
      phaseCode: 'PH-11',
      activityCode: `DOC-TRN-${String(docReqSeq++).padStart(2, '0')}`,
      name: req.title.slice(0, 120),
      discipline: 'GENERAL',
      activityType: 'ENABLING',
      durationDays: req.durationHintDays && req.durationHintDays > 0 ? Math.min(14, req.durationHintDays) : 3,
      durationBasis: req.durationHintDays ? 'VERIFIED_SOURCE_DURATION' : 'PROPOSED_INDUSTRY_ASSUMPTION',
      sourceAuthority: 'EXTRACTED_DOCUMENT_REQUIREMENT',
      sourceTraceability: {
        documentId: req.documentId,
        fileName: req.fileName,
        sourceLocation: req.sourceLocation,
      },
      crewCount: 2,
      equipmentProfile: ['Training & As-Built Turnover Package'],
      workFront: 'Client Handover',
      assumptionNote: `Extracted from ${req.fileName} (${req.sourceLocation}): ${req.detail.slice(0, 140)}`,
      isBillable: false,
      allocatedAmount: 0,
      boqAllocations: [],
    });
    for (const anchor of preTurnoverAnchors) {
      addDepSafe(anchor, trAct.tempId, 'FS', 0, 'Inspection precedes extracted training/turnover deliverable');
    }
    extractedTurnoverIds.push(trAct.tempId);
  }

  const turnoverAct = registerActivity({
    wbsTempId: phaseWbsMap.get('PH-11') ?? rootWbsId,
    phaseCode: 'PH-11',
    activityCode: 'TURN-ACCEPT',
    name: 'As-Built Drawings, O&M Manuals, Training & Formal Project Turnover',
    discipline: 'GENERAL',
    activityType: 'MILESTONE',
    durationDays: 4,
    durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
    crewCount: 2,
    equipmentProfile: ['Documentation & Training Package'],
    workFront: 'Client Handover',
    assumptionNote: 'Establishes the Contractual Completion Milestone.',
    isBillable: false,
    allocatedAmount: 0,
    boqAllocations: [],
  });
  for (const anchor of extractedTurnoverIds.length > 0 ? extractedTurnoverIds : preTurnoverAnchors) {
    addDepSafe(anchor, turnoverAct.tempId, 'FS', 0, 'Final inspection & turnover deliverables precede formal completion');
  }
  // Safety guarantee: every billable work package must finish before formal contractual turnover
  for (const billAct of activities.filter((a) => a.isBillable)) {
    if (!punchAct && testingAnchors.length === 0) {
      addDepSafe(billAct.tempId, turnoverAct.tempId, 'FS', 0, 'Billable work completion precedes formal turnover');
    }
  }

  // 9) Phase 12 — Post-Completion Closeout (explicitly AFTER Contractual Completion — NOT a predecessor!)
  if (phaseWbsMap.has('PH-12')) {
    const closeoutAct = registerActivity({
      wbsTempId: phaseWbsMap.get('PH-12')!,
      phaseCode: 'PH-12',
      activityCode: 'CLOSE-POST',
      name: 'Demobilization & Post-Turnover Administrative Closeout (Post-Completion)',
      discipline: 'GENERAL',
      activityType: 'ENABLING',
      durationDays: 5,
      durationBasis: 'PROPOSED_INDUSTRY_ASSUMPTION',
      crewCount: 2,
      equipmentProfile: ['Demobilization Transport'],
      workFront: 'Post-Completion',
      assumptionNote: 'Post-completion obligation; does NOT artificially delay the Contractual Completion Milestone.',
      isBillable: false,
      allocatedAmount: 0,
      boqAllocations: [],
    });
    addDepSafe(turnoverAct.tempId, closeoutAct.tempId, 'FS', 0, 'Post-completion closeout follows contractual turnover');
  }

  // 10) Compute exact cost-weighted plannedWeight summing to 100.00% across billable activities
  const totalBillableAmount = Number(
    activities.reduce((sum, a) => sum + (a.isBillable ? a.allocatedAmount : 0), 0).toFixed(2)
  );
  if (totalBillableAmount > 0) {
    let runningWeight = 0;
    const billableActs = activities.filter((a) => a.isBillable && a.allocatedAmount > 0);
    billableActs.forEach((a, idx) => {
      if (idx === billableActs.length - 1) {
        a.plannedWeight = Number(Math.max(0, 100 - runningWeight).toFixed(4));
      } else {
        const w = Number(((a.allocatedAmount / totalBillableAmount) * 100).toFixed(4));
        a.plannedWeight = w;
        runningWeight += w;
      }
    });
  } else {
    // Duration-weighted fallback strictly for preliminary planning with zero priced BOQ items
    const nonCloseout = activities.filter((a) => a.phaseCode !== 'PH-12');
    const totalDur = nonCloseout.reduce((s, a) => s + a.durationDays, 0) || 1;
    nonCloseout.forEach((a) => {
      a.plannedWeight = Number(((a.durationDays / totalDur) * 100).toFixed(4));
    });
  }

  // 11) Run pure deterministic CPM (unclamped!) on pre-completion contractual network + full network
  const cpmActivities: CPMActivity[] = activities.map((a) => ({
    id: a.tempId,
    name: a.name,
    duration: a.durationDays,
  }));
  const cpmDeps: CPMDependency[] = dependencies.map((d, idx) => ({
    id: `dep-${idx}`,
    predecessorId: d.predecessorTempId,
    successorId: d.successorTempId,
    type: d.type,
    lagDays: d.lagDays,
  }));

  const rawCpm = calculateCPM(cpmActivities, cpmDeps);
  const resolvedCpm = resolveWorkingDayDates(rawCpm, planningOriginDate, workDaysConfig, []);

  for (const act of activities) {
    const res = resolvedCpm.results.get(act.tempId);
    if (res) {
      act.plannedStartDate = res.earlyStartDate ?? null;
      act.plannedFinishDate = res.earlyFinishDate ?? null;
      act.earlyStartDay = res.earlyStart;
      act.earlyFinishDay = res.earlyFinish;
      act.lateStartDay = res.lateStart;
      act.lateFinishDay = res.lateFinish;
      act.totalFloat = res.totalFloat;
      act.freeFloat = res.freeFloat;
      act.isCritical = res.isCritical;
      act.isNearCritical = !res.isCritical && res.totalFloat > 0 && res.totalFloat <= 5;
    }
  }

  // Contractual completion forecast is the finish of TURN-ACCEPT (excluding post-completion PH-12)
  const forecastCompletionDate = turnoverAct.plannedFinishDate ?? null;
  const contractualDeadlineDate = study.effectiveCompletionDate ?? null;
  let contractualVarianceDays: number | null = null;
  let exceedsContractualDeadline = false;

  if (forecastCompletionDate && contractualDeadlineDate) {
    contractualVarianceDays = Math.round(
      (contractualDeadlineDate.getTime() - forecastCompletionDate.getTime()) / MS_PER_DAY
    );
    exceedsContractualDeadline = contractualVarianceDays < 0;
  }

  const recoveryOptionsIfOverrun: string[] = [];
  if (exceedsContractualDeadline && contractualVarianceDays !== null) {
    const overrun = Math.abs(contractualVarianceDays);
    recoveryOptionsIfOverrun.push(
      `Forecast contractual completion (${formatDateOnlyUtc(forecastCompletionDate)}) exceeds contractual deadline (${formatDateOnlyUtc(contractualDeadlineDate)}) by ${overrun} calendar day(s) — schedule has NOT been artificially compressed.`
    );
    recoveryOptionsIfOverrun.push(
      'Evaluate expediting critical long-lead procurement & factory submittals via early partial material releases.'
    );
    recoveryOptionsIfOverrun.push(
      'Evaluate adding parallel work fronts or verified second-shift crews on critical-path installation packages (requires authorized cost/resource review).'
    );
    recoveryOptionsIfOverrun.push(
      'Review non-critical sequencing overlap (SS/FF with confirmed technical prerequisites) before proposing a formal Recovery Schedule.'
    );
  }

  // 12) Extract Contractual & Operational Milestones
  const milestones: SynthesizedMilestone[] = [
    {
      code: 'MS-01',
      name: 'Notice to Proceed / Project Kickoff',
      targetDate: kickoffAct.plannedStartDate,
      linkedActivityCode: kickoffAct.activityCode,
      isContractual: true,
    },
    {
      code: 'MS-02',
      name: 'Site Mobilization Complete',
      targetDate: mobAct.plannedFinishDate,
      linkedActivityCode: mobAct.activityCode,
      isContractual: false,
    },
    {
      code: 'MS-03',
      name: 'Testing & Commissioning Complete',
      targetDate:
        testingAnchors.length > 0
          ? activities.find((a) => a.tempId === testingAnchors[testingAnchors.length - 1])?.plannedFinishDate ?? null
          : null,
      linkedActivityCode:
        testingAnchors.length > 0
          ? activities.find((a) => a.tempId === testingAnchors[testingAnchors.length - 1])?.activityCode ?? 'TNC-MAIN'
          : 'TNC-MAIN',
      isContractual: false,
    },
    {
      code: 'MS-04',
      name: 'Contractual Completion & Formal Turnover',
      targetDate: turnoverAct.plannedFinishDate,
      linkedActivityCode: turnoverAct.activityCode,
      isContractual: true,
    },
  ];

  // 13) Extract Preliminary Procurement & Delivery Plan
  const procurementPlan: SynthesizedProcurementPlanItem[] = activities
    .filter((a) => a.activityType === 'PROCUREMENT' || a.phaseCode === 'PH-04')
    .map((a) => ({
      activityCode: a.activityCode,
      packageName: a.name,
      discipline: a.discipline,
      estimatedLeadDays: a.durationDays,
      requiredOnSiteDate: a.plannedFinishDate ? formatDateOnlyUtc(a.plannedFinishDate) : null,
      latestOrderStartDate: a.plannedStartDate ? formatDateOnlyUtc(a.plannedStartDate) : null,
      basis: a.assumptionNote,
      isLongLead: a.durationDays >= 21 || study.longLeadIndicators.length > 0,
    }));

  // 14) Build Time-Phased Planned Physical & Financial S-Curve (monthly periods across actual activity spans — NEVER evenly smeared!)
  const plannedSCurve = buildTimePhasedPlannedSCurve(activities);

  // Compute deterministic BOQ checksum from current BOQ scope (never hardcoded to PGH!)
  const boqChecksum =
    study.lockedBoqChecksum ||
    crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          study.boqItems.map((b) => ({
            code: b.itemCode,
            qty: b.quantity,
            total: b.totalCost,
          }))
        )
      )
      .digest('hex');

  const awardedContractAmount =
    study.awardedContractAmount > 0 ? study.awardedContractAmount : totalBillableAmount;
  const reconciliationDifference = Number((awardedContractAmount - totalBillableAmount).toFixed(2));

  return {
    methodLibraryVersion: EXECUTION_METHOD_LIBRARY_VERSION,
    study,
    isPreliminaryPlanning,
    planningOriginDate,
    workDaysConfig,
    wbsNodes,
    activities,
    dependencies,
    milestones,
    procurementPlan,
    plannedSCurve,
    cpmProjectDurationWorkingDays: resolvedCpm.projectDuration,
    forecastCompletionDate,
    contractualDeadlineDate,
    contractualVarianceDays,
    exceedsContractualDeadline,
    awardedContractAmount,
    scheduledAllocatedAmount: totalBillableAmount,
    reconciliationDifference,
    criticalPathCodes: activities.filter((a) => a.isCritical).map((a) => a.activityCode),
    nearCriticalCodes: activities.filter((a) => a.isNearCritical).map((a) => a.activityCode),
    recoveryOptionsIfOverrun,
    boqChecksum,
  };
}

export function buildTimePhasedPlannedSCurve(activities: SynthesizedActivity[]): SynthesizedSCurvePoint[] {
  const dated = activities.filter(
    (a) => a.plannedStartDate && a.plannedFinishDate && a.phaseCode !== 'PH-12'
  );
  if (dated.length === 0) return [];

  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const a of dated) {
    const s = a.plannedStartDate!.getTime();
    const f = a.plannedFinishDate!.getTime();
    if (s < minMs) minMs = s;
    if (f > maxMs) maxMs = f;
  }

  const startD = new Date(minMs);
  const endD = new Date(maxMs);
  const periods: Array<{ label: string; start: Date; end: Date }> = [];
  let cursor = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth(), 1));
  const endLimit = new Date(Date.UTC(endD.getUTCFullYear(), endD.getUTCMonth() + 1, 0));

  while (cursor.getTime() <= endLimit.getTime() && periods.length < 120) {
    const pStart = new Date(cursor.getTime());
    const pEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    const label = pStart.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    periods.push({ label, start: pStart, end: pEnd });
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }

  let cumPhys = 0;
  let cumFin = 0;

  return periods.map((p) => {
    let incPhys = 0;
    let incFin = 0;
    const pStartMs = p.start.getTime();
    const pEndMs = p.end.getTime();

    for (const a of dated) {
      const aStart = a.plannedStartDate!.getTime();
      const aEnd = a.plannedFinishDate!.getTime();
      const totalSpanDays = Math.max(1, Math.round((aEnd - aStart) / MS_PER_DAY) + 1);
      const ovStart = Math.max(pStartMs, aStart);
      const ovEnd = Math.min(pEndMs, aEnd);
      if (ovEnd >= ovStart) {
        const overlapDays = Math.round((ovEnd - ovStart) / MS_PER_DAY) + 1;
        const frac = Math.min(1, overlapDays / totalSpanDays);
        incPhys += a.plannedWeight * frac;
        incFin += (a.isBillable ? a.allocatedAmount : 0) * frac;
      }
    }

    cumPhys = Math.min(100, cumPhys + incPhys);
    cumFin += incFin;

    return {
      periodLabel: p.label,
      periodStart: formatDateOnlyUtc(p.start),
      periodEnd: formatDateOnlyUtc(p.end),
      plannedPhysicalIncrementalPct: Number(incPhys.toFixed(2)),
      plannedPhysicalCumulativePct: Number(cumPhys.toFixed(2)),
      plannedFinancialIncremental: Number(incFin.toFixed(2)),
      plannedFinancialCumulative: Number(cumFin.toFixed(2)),
    };
  });
}

/**
 * Generates and persists an Initial Project Master Schedule Draft inside Gate 9D
 * (`GATE9_WORKFLOW_ENGINE` provenance) without mutating any locked AwardedBOQItem or
 * overwriting any existing ACTIVE_BASELINE schedule.
 */
export async function generateAndPersistIntelligentMasterSchedule(input: {
  projectId: string;
  actorUserId: string;
  actorSessionVersion: number;
  generationRequestId?: string;
  scheduleName?: string;
  workDaysConfig?: string[];
}): Promise<{
  success: boolean;
  scheduleId?: string;
  plan?: SynthesizedMasterSchedulePlan;
  error?: string;
  warningCode?: string;
}> {
  const study = await studyProjectDocumentsForScheduling(prisma, input.projectId);
  const plan = synthesizeMasterSchedulePlan(study, {
    workDaysConfig: input.workDaysConfig,
  });

  const generationRequestId = input.generationRequestId || crypto.randomUUID();
  const scheduleName =
    input.scheduleName?.trim() ||
    `${study.projectName} — Master Schedule (${plan.isPreliminaryPlanning ? 'Preliminary Draft' : 'Draft'})`;

  const persistedSchedule = await executeAuthorizedGate9dScheduleMutation(
    {
      projectId: input.projectId,
      actorUserId: input.actorUserId,
      actorSessionVersion: input.actorSessionVersion,
      action: 'CREATE',
    },
    async () => {
      return prisma.$transaction(
        async (tx) => {
          // Preserve ACTIVE_BASELINE and SUPERSEDED_BASELINE — only archive old AI_GENERATED_DRAFT / FAILED drafts atomically
          await tx.projectSchedule.updateMany({
            where: {
              projectId: input.projectId,
              workflowStatus: { in: ['AI_GENERATED_DRAFT', 'INVALID_GENERATED_DRAFT'] },
            },
            data: {
              workflowStatus: 'ARCHIVED_BASELINE',
              status: 'ARCHIVED',
            },
          });

          const highestRev = await tx.projectSchedule.aggregate({
            where: { projectId: input.projectId },
            _max: { revisionNumber: true },
          });
          const nextRevisionNumber = (highestRev._max.revisionNumber ?? 0) + 1;

          const createdSchedule = await tx.projectSchedule.create({
            data: {
              projectId: input.projectId,
              name: scheduleName,
              status: 'DRAFT',
              workflowStatus: 'AI_GENERATED_DRAFT',
              reviewRound: 1,
              revisionNumber: nextRevisionNumber,
              lockedBOQVersionId: study.lockedBoqVersionId,
              lockedBOQChecksum: plan.boqChecksum,
              awardedContractAmount: toMoney(plan.awardedContractAmount),
              scheduledAmount: toMoney(plan.scheduledAllocatedAmount),
              differenceAmount: toMoney(plan.reconciliationDifference),
              projectStartDate: study.startDate,
              projectCompletionDate: study.effectiveCompletionDate,
              currentStartDate: plan.planningOriginDate,
              currentFinishDate: plan.forecastCompletionDate,
              calendarDays: study.originalContractDurationDays ?? undefined,
              workingDays: plan.cpmProjectDurationWorkingDays,
              workDaysConfig: JSON.stringify(plan.workDaysConfig),
              validationMetrics: JSON.stringify({
                methodLibraryVersion: plan.methodLibraryVersion,
                primaryProjectType: study.classification.primaryType,
                detectedDisciplines: study.classification.detectedDisciplines,
                isPreliminaryPlanning: plan.isPreliminaryPlanning,
                totalActivities: plan.activities.length,
                billablePackages: plan.activities.filter((a) => a.isBillable).length,
                nonBillableActivities: plan.activities.filter((a) => !a.isBillable).length,
                criticalPathCount: plan.criticalPathCodes.length,
                nearCriticalCount: plan.nearCriticalCodes.length,
                cpmWorkingDays: plan.cpmProjectDurationWorkingDays,
                sourceDocumentCount: study.sourceDocuments.length,
                extractedRequirementCount: (study.extractedRequirements ?? []).length,
                detectedWorkAreas: study.detectedWorkAreas ?? [],
                sourceConflicts: study.conflicts,
                longLeadCount: study.longLeadIndicators.length,
                planningAssumptions: study.planningAssumptions,
              }),
              feasibilityFlags: JSON.stringify({
                exceedsContractualDeadline: plan.exceedsContractualDeadline,
                contractualVarianceDays: plan.contractualVarianceDays,
                isPreliminaryPlanning: plan.isPreliminaryPlanning,
                hasBlockingFinancialGap: Math.abs(plan.reconciliationDifference) > 1.0 && study.boqItems.length > 0,
                recoveryOptions: plan.recoveryOptionsIfOverrun,
              }),
            },
          });

          // Persist WBS hierarchy (parent-first order)
          const wbsIdMap = new Map<string, string>();
          for (const node of plan.wbsNodes) {
            const createdWbs = await tx.scheduleWBS.create({
              data: {
                scheduleId: createdSchedule.id,
                parentId: node.parentTempId ? wbsIdMap.get(node.parentTempId) ?? null : null,
                code: node.code,
                name: node.name,
                level: node.level,
                orderIndex: node.orderIndex,
              },
            });
            wbsIdMap.set(node.tempId, createdWbs.id);
          }

          // Persist Activities & collect BOQ Allocations for batched insert
          const actIdMap = new Map<string, string>();
          const allocRows: Array<{
            scheduleId: string;
            projectId: string;
            activityId: string;
            awardedBoqItemId: string;
            mappedQuantity: number;
            mappedWeight: number;
            awardedQuantity: number;
            allocatedQuantity: number;
            awardedAmount: ReturnType<typeof toMoney>;
            allocatedAmount: ReturnType<typeof toMoney>;
            allocatedPercentage: number;
            allocationMode: string;
          }> = [];

          for (const act of plan.activities) {
            const createdAct = await tx.scheduleActivity.create({
              data: {
                scheduleId: createdSchedule.id,
                wbsId: wbsIdMap.get(act.wbsTempId) ?? null,
                activityCode: act.activityCode,
                name: act.name,
                discipline: act.discipline,
                activityType: act.activityType,
                plannedStartDate: act.plannedStartDate,
                plannedFinishDate: act.plannedFinishDate,
                plannedDuration: act.durationDays,
                plannedWeight: act.plannedWeight,
                actualProgressPercent: 0, // Strictly 0 until derived from verified ERP accomplishments
                status: 'NOT_STARTED',
                priority: act.isCritical ? 'CRITICAL' : act.isNearCritical ? 'HIGH' : 'MEDIUM',
                criticalPath: act.isCritical,
                totalFloat: act.totalFloat,
                freeFloat: act.freeFloat,
                systemOrArea: act.workFront,
                allocatedAmount: toMoney(act.allocatedAmount),
                durationMethod: act.durationBasis,
                aiRationale: act.assumptionNote,
                crewCountAssumption: act.crewCount,
                workFrontAssumption: 1,
              },
            });
            actIdMap.set(act.tempId, createdAct.id);

            for (const alloc of act.boqAllocations) {
              if (!alloc.awardedBoqItemId) continue;
              const pct =
                plan.scheduledAllocatedAmount > 0
                  ? Number(((alloc.allocatedAmount / plan.scheduledAllocatedAmount) * 100).toFixed(4))
                  : 0;
              allocRows.push({
                scheduleId: createdSchedule.id,
                projectId: input.projectId,
                activityId: createdAct.id,
                awardedBoqItemId: alloc.awardedBoqItemId,
                mappedQuantity: alloc.quantity,
                mappedWeight: pct,
                awardedQuantity: alloc.quantity,
                allocatedQuantity: alloc.quantity,
                awardedAmount: toMoney(alloc.allocatedAmount),
                allocatedAmount: toMoney(alloc.allocatedAmount),
                allocatedPercentage: pct,
                allocationMode: 'WORK_PACKAGE_GROUPED',
              });
            }
          }

          if (allocRows.length > 0) {
            await tx.scheduleBOQAllocation.createMany({ data: allocRows });
          }

          const depRows = plan.dependencies
            .map((dep) => {
              const predId = actIdMap.get(dep.predecessorTempId);
              const succId = actIdMap.get(dep.successorTempId);
              if (!predId || !succId) return null;
              return {
                scheduleId: createdSchedule.id,
                predecessorId: predId,
                successorId: succId,
                type: dep.type,
                lagDays: dep.lagDays,
                remarks: dep.remarks,
              };
            })
            .filter((d): d is NonNullable<typeof d> => Boolean(d));

          if (depRows.length > 0) {
            await tx.scheduleDependency.createMany({ data: depRows });
          }

          const milestoneRows = plan.milestones
            .filter((ms) => Boolean(ms.targetDate))
            .map((ms) => ({
              scheduleId: createdSchedule.id,
              name: `${ms.code}: ${ms.name}`,
              targetDate: ms.targetDate!,
              status: 'PENDING',
            }));

          if (milestoneRows.length > 0) {
            await tx.scheduleMilestone.createMany({ data: milestoneRows });
          }

          await tx.scheduleGenerationAudit.create({
            data: {
              projectId: input.projectId,
              newScheduleId: createdSchedule.id,
              action: 'INTELLIGENT_MASTER_SCHEDULE_GENERATED',
              generationRequestId,
              modelIdentifier: `deterministic-industry-v${plan.methodLibraryVersion}`,
              resultStatus: 'SUCCESS',
              validationResults: JSON.stringify({
                primaryType: study.classification.primaryType,
                activities: plan.activities.length,
                exceedsContractualDeadline: plan.exceedsContractualDeadline,
                isPreliminaryPlanning: plan.isPreliminaryPlanning,
              }),
            },
          });

          return createdSchedule;
        },
        { maxWait: 15_000, timeout: 45_000 }
      );
    }
  );

  return {
    success: true,
    scheduleId: persistedSchedule.id,
    plan,
    warningCode: plan.isPreliminaryPlanning
      ? 'PRELIMINARY_TIMELINE_PENDING'
      : plan.exceedsContractualDeadline
        ? 'CONTRACTUAL_DEADLINE_OVERRUN'
        : undefined,
  };
}
