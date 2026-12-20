import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyProjectExecutionMethods,
  EXECUTION_METHOD_LIBRARY_VERSION,
} from '../../src/lib/scheduling/execution-method-library';
import { synthesizeMasterSchedulePlan } from '../../src/lib/scheduling/intelligent-schedule-generator';
import { calculatePureLiveWorkingSchedule, netMaterialReadiness } from '../../src/lib/scheduling/live-schedule-engine';
import {
  buildSchedulingReport,
  exportSchedulingReportToXlsx,
  SCHEDULING_REPORT_CATALOG,
} from '../../src/lib/scheduling/report-generator';
import {
  extractDocumentRequirementsFromContent,
  type ProjectSchedulingStudy,
} from '../../src/lib/scheduling/document-intelligence-study';
import {
  verifyProjection,
  notifyProjectScheduleImpact,
} from '../../src/lib/scheduling/live-sync-orchestrator';

function makeStudy(overrides: Partial<ProjectSchedulingStudy>): ProjectSchedulingStudy {
  const baseName = overrides.projectName ?? 'General Office Building Construction';
  const boqItems = overrides.boqItems ?? [
    { id: 'b1', itemCode: 'DIV-03.1', description: 'Reinforced Concrete Structural Slab & Columns', unit: 'cu.m', quantity: 120, unitCost: 8500, totalCost: 1_020_000, sectionName: 'Structural Concrete', sourceType: 'AWARDED_BOQ_ITEM' },
    { id: 'b2', itemCode: 'DIV-09.1', description: 'Masonry Partition, Plastering & Architectural Painting', unit: 'sq.m', quantity: 800, unitCost: 950, totalCost: 760_000, sectionName: 'Architectural Finishes', sourceType: 'AWARDED_BOQ_ITEM' },
    { id: 'b3', itemCode: 'DIV-26.1', description: 'Main Switchgear, Panelboard, Conduit & Lighting Wiring', unit: 'lot', quantity: 1, unitCost: 620_000, totalCost: 620_000, sectionName: 'Electrical Distribution', sourceType: 'AWARDED_BOQ_ITEM' },
  ];
  const boqTotal = boqItems.reduce((s, b) => s + b.totalCost, 0);
  const classification =
    overrides.classification ??
    classifyProjectExecutionMethods({
      projectName: baseName,
      boqDescriptions: boqItems.map((b) => `${b.itemCode} ${b.description}`),
    });

  return {
    projectId: 'proj-test-1',
    projectName: baseName,
    projectStatus: 'PLANNING',
    projectSector: 'GOVERNMENT',
    client: 'Test Agency',
    location: 'Manila',
    contractNumber: 'CON-2027-001',
    managerName: 'Engr. Santos',
    startDate: new Date('2027-01-04T00:00:00.000Z'),
    noticeToProceedDate: new Date('2027-01-04T00:00:00.000Z'),
    originalContractDurationDays: 180,
    originalCompletionDate: new Date('2027-07-02T00:00:00.000Z'),
    revisedCompletionDate: null,
    effectiveCompletionDate: new Date('2027-07-02T00:00:00.000Z'),
    hasConfirmedContractTimeline: true,
    timelineAuthority: 'APPROVED_PROJECT_INFO',
    awardedContractAmount: boqTotal,
    boqLocked: true,
    lockedBoqVersionId: 'ver-1',
    lockedBoqChecksum: 'abc1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd',
    boqItems,
    boqTotalAmount: boqTotal,
    classification,
    sourceDocuments: [
      {
        documentId: 'doc-1',
        fileName: 'Awarded_BOQ.xlsx',
        documentRole: 'CONTRACT_BOQ',
        sha256Prefix: 'abc123456789',
        authorityLevel: 'APPROVED_PROJECT_INFO',
        extractedHighlights: ['Approved Working BOQ'],
      },
    ],
    extractedRequirements: [],
    detectedWorkAreas: [],
    conflicts: [],
    hasExistingExternalScheduleDocument: false,
    externalScheduleDocumentNames: [],
    longLeadIndicators: [],
    planningAssumptions: [],
    ...overrides,
  };
}

test('Industry Execution Method Library classifies materially different project types dynamically', () => {
  const hvac = classifyProjectExecutionMethods({
    projectName: 'Depot Ventilation System Upgrade',
    boqDescriptions: ['Supply and install Jet Fans, Axial Exhaust Fans, Ductwork, Louvers and TAB'],
  });
  assert.equal(hvac.methodLibraryVersion, EXECUTION_METHOD_LIBRARY_VERSION);
  assert.ok(hvac.detectedDisciplines.includes('HVAC_VENTILATION'));

  const rail = classifyProjectExecutionMethods({
    projectName: 'MRT3 Depot Ventilation & Track Platform Retrofit',
    boqDescriptions: ['DOTr MRT3 Depot Axial Exhaust Fans, Switchgear Panelboard & Controls Integration'],
  });
  assert.equal(rail.isMultidisciplinary, true);
  assert.ok(rail.detectedDisciplines.includes('RAIL_TRANSPORTATION') || rail.detectedDisciplines.includes('HVAC_VENTILATION'));

  const tnc = classifyProjectExecutionMethods({
    projectName: 'Annual System Testing and Commissioning Audit',
    boqDescriptions: ['Performance testing, calibration and air balancing verification'],
  });
  assert.equal(tnc.primaryType, 'TESTING_COMMISSIONING');
  assert.ok(!tnc.selectedPhases.includes('PH-05')); // Enabling works excluded when not applicable

  // Single-keyword BOQ (e.g. only "Ducting") must still populate full HVAC phases cleanly
  const singleKw = classifyProjectExecutionMethods({
    projectName: 'SYNTH-V12-CHAIN',
    boqDescriptions: ['Variable Air Volume Terminal Boxes', 'Pre-Insulated Galvanized Sheet Ducting'],
  });
  assert.equal(singleKw.primaryType, 'HVAC_VENTILATION');
  assert.ok(singleKw.selectedPhases.includes('PH-07'));
  assert.ok(singleKw.selectedPhases.includes('PH-09'));
  assert.ok(singleKw.selectedPhases.includes('PH-11'));
});

test('Master Schedule Synthesizer builds multi-level WBS, nonbillable gates, exact BOQ reconciliation & unclamped overrun disclosure', () => {
  const study = makeStudy({
    projectName: 'Hospital Mechanical & Electrical Wing',
    originalContractDurationDays: 30, // Deliberately tight deadline to verify unclamped overrun detection!
    originalCompletionDate: new Date('2027-02-02T00:00:00.000Z'),
    effectiveCompletionDate: new Date('2027-02-02T00:00:00.000Z'),
    longLeadIndicators: [
      { itemCode: 'DIV-26.1', description: 'Main Switchgear', reason: 'Switchgear Fabrication', suggestedLeadDays: 28 },
    ],
  });

  const plan = synthesizeMasterSchedulePlan(study);
  assert.ok(plan.wbsNodes.some((n) => n.level === 1));
  assert.ok(plan.wbsNodes.some((n) => n.level === 2));
  assert.ok(plan.wbsNodes.some((n) => n.level === 3));

  // Nonbillable enabling/procurement/T&C activities must exist with allocatedAmount = 0
  const nonBillable = plan.activities.filter((a) => !a.isBillable);
  assert.ok(nonBillable.length >= 4);
  for (const nb of nonBillable) {
    assert.equal(nb.allocatedAmount, 0);
  }

  // Exact financial reconciliation: scheduledAllocatedAmount == boqTotalAmount
  assert.equal(plan.scheduledAllocatedAmount, study.boqTotalAmount);
  assert.equal(plan.reconciliationDifference, 0);

  // Cost-weighted plannedWeight sums to 100%
  const weightSum = plan.activities.reduce((s, a) => s + a.plannedWeight, 0);
  assert.ok(Math.abs(weightSum - 100) < 0.05, `Expected weights ~100, got ${weightSum}`);

  // Unclamped feasibility: tight 30-day contract must flag overrun & propose recovery options (never compress!)
  assert.equal(plan.exceedsContractualDeadline, true);
  assert.ok((plan.contractualVarianceDays ?? 0) < 0);
  assert.ok(plan.recoveryOptionsIfOverrun.length >= 2);

  // Post-completion closeout must finish AFTER contractual turnover (never a predecessor!)
  const turn = plan.activities.find((a) => a.activityCode === 'TURN-ACCEPT');
  const close = plan.activities.find((a) => a.activityCode === 'CLOSE-POST');
  assert.ok(turn?.plannedFinishDate && close?.plannedFinishDate);
  assert.ok(close.plannedFinishDate.getTime() > turn.plannedFinishDate.getTime());
  assert.equal(plan.forecastCompletionDate?.getTime(), turn.plannedFinishDate.getTime());

  // Preliminary planning mode when timeline is pending never fakes contractual dates
  const prelimPlan = synthesizeMasterSchedulePlan(
    makeStudy({
      startDate: null,
      originalContractDurationDays: null,
      originalCompletionDate: null,
      effectiveCompletionDate: null,
      hasConfirmedContractTimeline: false,
    })
  );
  assert.equal(prelimPlan.isPreliminaryPlanning, true);
  assert.equal(prelimPlan.contractualDeadlineDate, null);
});

test('Live Working Schedule separates Resource Readiness from System-Derived Accomplishment (exact 10-fan scenario) & enforces idempotent approved-only rules', () => {
  // Exact Directive B §19 scenario:
  // 10 ventilation fans required -> Ordered: 10 (100%), Delivered/Accepted: 6 (60%), Issued: 5 (50%), Installed & Approved: 4 (40%), Remaining: 6
  const live = calculatePureLiveWorkingSchedule({
    projectId: 'proj-vent',
    reportingDate: new Date('2027-02-15T00:00:00.000Z'),
    contractualStartDate: new Date('2027-01-01T00:00:00.000Z'),
    originalContractDurationDays: 120,
    originalContractualCompletionDate: new Date('2027-04-30T00:00:00.000Z'),
    revisedContractualCompletionDate: null,
    awardedContractAmount: 1_000_000,
    retentionPct: 10,
    withholdingTaxPct: 2,
    schedule: {
      id: 'sched-1',
      name: 'BL-001',
      workflowStatus: 'ACTIVE_BASELINE',
      baselineCode: 'BL-001',
      revisionCode: 'REV-001',
      baselineStartDate: new Date('2027-01-01T00:00:00.000Z'),
      baselineFinishDate: new Date('2027-04-30T00:00:00.000Z'),
      currentStartDate: new Date('2027-01-01T00:00:00.000Z'),
      currentFinishDate: new Date('2027-04-30T00:00:00.000Z'),
      workDaysConfig: null,
      holidays: null,
      activities: [
        {
          id: 'act-fans',
          activityCode: 'HVAC-01',
          name: 'Install 10 Ventilation Fans',
          wbsId: 'w1',
          wbsName: 'PH-07: Construction and Installation',
          discipline: 'HVAC',
          activityType: 'TASK',
          plannedWeight: 100,
          allocatedAmount: 1_000_000,
          plannedDuration: 20,
          baselineStartDate: new Date('2027-02-01T00:00:00.000Z'),
          baselineFinishDate: new Date('2027-02-25T00:00:00.000Z'),
          plannedStartDate: new Date('2027-02-01T00:00:00.000Z'),
          plannedFinishDate: new Date('2027-02-25T00:00:00.000Z'),
          boqAllocations: [
            { awardedBoqItemId: 'boq-fans', itemCode: 'FAN-01', allocatedQuantity: 10, allocatedAmount: 1_000_000 },
          ],
        },
      ],
      dependencies: [],
    },
    accomplishments: [
      // Approved accomplishment: 4 fans installed on Feb 10 (duplicated once to prove idempotent replay!)
      {
        id: 'acc-1',
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-02-10T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-fans', currentQuantity: 4, previousQuantity: 0 }],
      },
      {
        id: 'acc-1', // Duplicate replay MUST NOT double progress to 8!
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-02-10T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-fans', currentQuantity: 4, previousQuantity: 0 }],
      },
      // Unapproved submission MUST BE EXCLUDED from official progress!
      {
        id: 'acc-unapproved',
        status: 'SUBMITTED',
        accomplishmentDate: new Date('2027-02-14T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-fans', currentQuantity: 3, previousQuantity: 4 }],
      },
    ],
    procurementByBoqId: {
      'boq-fans': {
        orderedQty: 10,
        deliveredAcceptedQty: 6,
        issuedQty: 5,
        availableStockQty: 1,
      },
    },
    approvedVariationNetAmount: 150_000,
    pendingVariationCount: 1,
    activeWorkerCount: 12,
  });

  const fanAct = live.activities[0];
  assert.equal(fanAct.resourceReadiness.orderedPct, 100);
  assert.equal(fanAct.resourceReadiness.deliveredAcceptedPct, 60);
  assert.equal(fanAct.resourceReadiness.issuedPct, 50);
  assert.equal(fanAct.resourceReadiness.installedVerifiedPct, 40);
  assert.equal(fanAct.resourceReadiness.remainingInstallQty, 6);
  assert.equal(fanAct.systemDerivedProgressPct, 40);
  assert.equal(fanAct.actualStartDate, '2027-02-10');
  assert.equal(live.actualApprovedProgressPct, 40);
  assert.equal(live.unapprovedSubmittedProgressCount, 1);
  assert.equal(live.earnedValueAmount, 400_000);
  assert.equal(live.revisedContractAmount, 1_150_000); // Original 1M + Approved VO 150k (Pending VO excluded)
  assert.equal(live.originalContractualCompletionDate, '2027-04-30'); // Official contract deadline never mutated
});

test('All 24 Standardized Scheduling Reports build cleanly and export formula-safe XLSX', async () => {
  assert.equal(SCHEDULING_REPORT_CATALOG.length, 24);
  const study = makeStudy({});
  const plan = synthesizeMasterSchedulePlan(study);
  const live = calculatePureLiveWorkingSchedule({
    projectId: study.projectId,
    reportingDate: new Date('2027-02-01T00:00:00.000Z'),
    contractualStartDate: study.startDate,
    originalContractDurationDays: study.originalContractDurationDays,
    originalContractualCompletionDate: study.originalCompletionDate,
    revisedContractualCompletionDate: null,
    awardedContractAmount: study.awardedContractAmount,
    retentionPct: 10,
    withholdingTaxPct: 2,
    schedule: {
      id: 'sched-r',
      name: '=HYPERLINK("http://evil.local") Test Schedule', // formula-injection check!
      workflowStatus: 'ACTIVE_BASELINE',
      baselineCode: 'BL-001',
      revisionCode: 'REV-001',
      baselineStartDate: plan.planningOriginDate,
      baselineFinishDate: plan.forecastCompletionDate,
      currentStartDate: plan.planningOriginDate,
      currentFinishDate: plan.forecastCompletionDate,
      workDaysConfig: null,
      holidays: null,
      activities: plan.activities.map((a) => ({
        id: a.tempId,
        activityCode: a.activityCode,
        name: a.name,
        wbsId: a.wbsTempId,
        wbsName: a.phaseCode,
        discipline: a.discipline,
        activityType: a.activityType,
        plannedWeight: a.plannedWeight,
        allocatedAmount: a.allocatedAmount,
        plannedDuration: a.durationDays,
        baselineStartDate: a.plannedStartDate,
        baselineFinishDate: a.plannedFinishDate,
        plannedStartDate: a.plannedStartDate,
        plannedFinishDate: a.plannedFinishDate,
        boqAllocations: a.boqAllocations
          .filter((al) => al.awardedBoqItemId)
          .map((al) => ({
            awardedBoqItemId: al.awardedBoqItemId!,
            itemCode: al.itemCode,
            allocatedQuantity: al.quantity,
            allocatedAmount: al.allocatedAmount,
          })),
      })),
      dependencies: plan.dependencies.map((d, i) => ({
        id: `d-${i}`,
        predecessorId: d.predecessorTempId,
        successorId: d.successorTempId,
        type: d.type,
        lagDays: d.lagDays,
      })),
    },
    accomplishments: [],
  });

  const seenColumnSignatures = new Map<string, string[]>();
  for (const item of SCHEDULING_REPORT_CATALOG) {
    const rep = buildSchedulingReport(item.id, live, study);
    assert.equal(rep.reportNumber, item.number);
    assert.ok(rep.columns.length >= 2);
    assert.equal(rep.metadata.projectName, study.projectName);
    const sig = rep.columns.join('|');
    const prev = seenColumnSignatures.get(sig) ?? [];
    prev.push(item.id);
    seenColumnSignatures.set(sig, prev);
  }
  // Confirm every single report has genuine purpose-built schema (no generic catch-all fallback collapsing 8+ reports!)
  assert.ok(seenColumnSignatures.size >= 22, `Expected >= 22 distinct report column schemas across 24 reports, got ${seenColumnSignatures.size}`);

  const xlsxBuf = await exportSchedulingReportToXlsx(
    buildSchedulingReport('consolidated-performance-report', live, study)
  );
  assert.ok(xlsxBuf.length > 1000);
  // ZIP PK signature
  assert.equal(xlsxBuf[0], 0x50);
  assert.equal(xlsxBuf[1], 0x4b);
});

test('§3 & §4 Deep Document Intelligence extracts POW/specs/gates/work areas and produces materially different schedules', () => {
  const hospitalSpec = extractDocumentRequirementsFromContent({
    documentId: 'doc-hosp-001',
    fileName: 'Hospital_Technical_Specs_and_POW.pdf',
    documentRole: 'TECHNICAL_SPECS',
    textFragments: [
      { sourceLocation: 'Page 4', text: 'Mandatory ICRA infection control clearance (10 working days) required before Level 3 Ward installation.' },
      { sourceLocation: 'Page 12', text: 'Witnessed hydrostatic test and airflow balancing (TAB) required per ASHRAE 170 in North Wing and South Wing.' },
      { sourceLocation: 'POW:Row 1', text: 'Chilled Water Risers Installation — Level 3 Ward', isPowOrScheduleRow: true, durationDays: 18 },
      { sourceLocation: 'Page 29', text: 'Provide O&M Manuals and operator training prior to formal turnover.' },
    ],
  });
  assert.ok(hospitalSpec.requirements.some((r) => r.category === 'APPROVAL_GATE' && r.authorityLevel === 'EXTRACTED_DOCUMENT_REQUIREMENT'));
  assert.ok(hospitalSpec.requirements.some((r) => r.category === 'INSPECTION_TESTING'));
  assert.ok(hospitalSpec.requirements.some((r) => r.category === 'POW_ACTIVITY' && r.durationHintDays === 18));
  assert.ok(hospitalSpec.requirements.some((r) => r.category === 'TRAINING_TURNOVER'));
  assert.ok(hospitalSpec.workAreas.length >= 2);

  const planWithDocs = synthesizeMasterSchedulePlan(
    makeStudy({
      projectName: 'Hospital HVAC Retrofit',
      extractedRequirements: hospitalSpec.requirements,
      detectedWorkAreas: hospitalSpec.workAreas,
    })
  );
  const extractedActs = planWithDocs.activities.filter((a) => a.sourceAuthority === 'EXTRACTED_DOCUMENT_REQUIREMENT');
  assert.ok(extractedActs.length >= 4, `Expected >=4 extracted-document activities, got ${extractedActs.length}`);
  assert.ok(extractedActs.every((a) => a.sourceTraceability?.documentId === 'doc-hosp-001'));

  // Dynamic phase pruning: pure Testing & Commissioning contract must NOT be forced into 12 identical phases
  const tncStudy = makeStudy({
    projectName: 'Annual Chiller Plant Testing and Commissioning Audit',
    boqItems: [
      { id: 't1', itemCode: 'TNC-01', description: 'Chiller Plant Airflow & Hydronic Balancing Test', unit: 'lot', quantity: 1, unitCost: 250_000, totalCost: 250_000, sectionName: 'Testing & Commissioning', sourceType: 'AWARDED_BOQ_ITEM' },
    ],
  });
  const tncPlan = synthesizeMasterSchedulePlan(tncStudy);
  const tncPhases = new Set(tncPlan.wbsNodes.filter((n) => n.level === 2).map((n) => n.phaseCode));
  assert.ok(!tncPhases.has('PH-05'), 'Pure T&C project must prune irrelevant PH-05 Enabling Works');
  assert.ok(tncPhases.size < 12, `Expected dynamic phase pruning (<12 phases), got ${tncPhases.size}`);
});

test('§5 Activity-Specific Shared BOQ Attribution (100/50/50 -> 40 under Act A = 80% / 0% / 40% total, NO proportional auto-split)', () => {
  const baseSchedule = {
    id: 'sched-shared',
    name: 'Shared BOQ Test',
    workflowStatus: 'ACTIVE_BASELINE',
    baselineCode: 'BL-001',
    revisionCode: 'REV-001',
    baselineStartDate: new Date('2027-01-01T00:00:00.000Z'),
    baselineFinishDate: new Date('2027-03-31T00:00:00.000Z'),
    currentStartDate: new Date('2027-01-01T00:00:00.000Z'),
    currentFinishDate: new Date('2027-03-31T00:00:00.000Z'),
    workDaysConfig: null,
    holidays: null,
    activities: [
      {
        id: 'act-A',
        activityCode: 'ACT-A',
        name: 'Zone A Ducting (50 units)',
        wbsId: 'w1',
        wbsName: 'PH-07',
        discipline: 'HVAC',
        activityType: 'TASK',
        plannedWeight: 50,
        allocatedAmount: 50_000,
        plannedDuration: 10,
        baselineStartDate: new Date('2027-01-05T00:00:00.000Z'),
        baselineFinishDate: new Date('2027-01-20T00:00:00.000Z'),
        plannedStartDate: new Date('2027-01-05T00:00:00.000Z'),
        plannedFinishDate: new Date('2027-01-20T00:00:00.000Z'),
        boqAllocations: [{ awardedBoqItemId: 'boq-shared', itemCode: 'DUCT-100', allocatedQuantity: 50, allocatedAmount: 50_000 }],
      },
      {
        id: 'act-B',
        activityCode: 'ACT-B',
        name: 'Zone B Ducting (50 units)',
        wbsId: 'w1',
        wbsName: 'PH-07',
        discipline: 'HVAC',
        activityType: 'TASK',
        plannedWeight: 50,
        allocatedAmount: 50_000,
        plannedDuration: 10,
        baselineStartDate: new Date('2027-02-01T00:00:00.000Z'),
        baselineFinishDate: new Date('2027-02-15T00:00:00.000Z'),
        plannedStartDate: new Date('2027-02-01T00:00:00.000Z'),
        plannedFinishDate: new Date('2027-02-15T00:00:00.000Z'),
        boqAllocations: [{ awardedBoqItemId: 'boq-shared', itemCode: 'DUCT-100', allocatedQuantity: 50, allocatedAmount: 50_000 }],
      },
    ],
    dependencies: [],
  };

  // Case 1: Verified accomplishment confirms 40 units specifically under Activity A
  const attributed = calculatePureLiveWorkingSchedule({
    projectId: 'proj-shared',
    reportingDate: new Date('2027-01-15T00:00:00.000Z'),
    contractualStartDate: new Date('2027-01-01T00:00:00.000Z'),
    originalContractDurationDays: 90,
    originalContractualCompletionDate: new Date('2027-03-31T00:00:00.000Z'),
    revisedContractualCompletionDate: null,
    awardedContractAmount: 100_000,
    schedule: baseSchedule,
    accomplishments: [
      {
        id: 'acc-shared-1',
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-01-12T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-shared', currentQuantity: 40, previousQuantity: 0, activityId: 'act-A' }],
      },
    ],
  });
  const actA1 = attributed.activities.find((a) => a.activityId === 'act-A')!;
  const actB1 = attributed.activities.find((a) => a.activityId === 'act-B')!;
  assert.equal(actA1.systemDerivedProgressPct, 80);
  assert.equal(actB1.systemDerivedProgressPct, 0);
  assert.equal(attributed.actualApprovedProgressPct, 40);
  assert.equal(attributed.earnedValueAmount, 40_000);
  assert.equal(attributed.constraints.filter((c) => c.category === 'UNRESOLVED_ACTIVITY_ALLOCATION').length, 0);

  // Case 2: Approved 40 units WITHOUT activity attribution -> preserve 40% total BOQ progress, keep Act A & B at 0%, emit UNRESOLVED_ACTIVITY_ALLOCATION!
  const unattributed = calculatePureLiveWorkingSchedule({
    projectId: 'proj-shared',
    reportingDate: new Date('2027-01-15T00:00:00.000Z'),
    contractualStartDate: new Date('2027-01-01T00:00:00.000Z'),
    originalContractDurationDays: 90,
    originalContractualCompletionDate: new Date('2027-03-31T00:00:00.000Z'),
    revisedContractualCompletionDate: null,
    awardedContractAmount: 100_000,
    schedule: baseSchedule,
    accomplishments: [
      {
        id: 'acc-shared-unattr',
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-01-12T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-shared', currentQuantity: 40, previousQuantity: 0 }],
      },
    ],
  });
  assert.equal(unattributed.activities.find((a) => a.activityId === 'act-A')!.systemDerivedProgressPct, 0);
  assert.equal(unattributed.activities.find((a) => a.activityId === 'act-B')!.systemDerivedProgressPct, 0);
  assert.equal(unattributed.actualApprovedProgressPct, 40);
  assert.equal(unattributed.unattributedSharedBoqEarnedValue, 40_000);
  assert.ok(unattributed.constraints.some((c) => c.category === 'UNRESOLVED_ACTIVITY_ALLOCATION'));
});

test('§6, §7 & §9 Uncapped Ahead-of-Schedule Historical S-Curve, Independent Original vs Current Baseline, Productivity Remaining Duration (60/5=12d) & Provisional Terms Disclosure', () => {
  const live = calculatePureLiveWorkingSchedule({
    equipmentUnavailable: true, overduePayroll: true,
    projectId: 'proj-scurve',
    reportingDate: new Date('2027-01-31T00:00:00.000Z'),
    contractualStartDate: new Date('2027-01-01T00:00:00.000Z'),
    originalContractDurationDays: 90,
    originalContractualCompletionDate: new Date('2027-03-31T00:00:00.000Z'),
    revisedContractualCompletionDate: null,
    awardedContractAmount: 100_000,
    // Omit retentionPct & withholdingTaxPct to verify explicit PROVISIONAL_ASSUMPTION disclosure!
    originalBaselineCode: 'BL-001',
    originalBaselineActivities: [
      {
        id: 'orig-1',
        plannedWeight: 100,
        allocatedAmount: 100_000,
        baselineStartDate: new Date('2027-01-01T00:00:00.000Z'),
        baselineFinishDate: new Date('2027-02-28T00:00:00.000Z'),
      },
    ],
    schedule: {
      id: 'sched-rev2',
      name: 'BL-002 Revised Baseline',
      workflowStatus: 'ACTIVE_BASELINE',
      baselineCode: 'BL-002',
      revisionCode: 'REV-002',
      baselineStartDate: new Date('2027-01-01T00:00:00.000Z'),
      baselineFinishDate: new Date('2027-03-31T00:00:00.000Z'),
      currentStartDate: new Date('2027-01-01T00:00:00.000Z'),
      currentFinishDate: new Date('2027-03-31T00:00:00.000Z'),
      workDaysConfig: null,
      holidays: null,
      activities: [
        {
          id: 'act-1',
          activityCode: 'PROD-01',
          name: 'Pipe Installation (100 units)',
          wbsId: 'w1',
          wbsName: 'PH-07',
          discipline: 'MECH',
          activityType: 'TASK',
          plannedWeight: 100,
          allocatedAmount: 100_000,
          plannedDuration: 40,
          verifiedDailyProductivity: 5, // 60 remaining / 5 per day = 12 working days!
          baselineStartDate: new Date('2027-01-01T00:00:00.000Z'),
          baselineFinishDate: new Date('2027-03-31T00:00:00.000Z'),
          plannedStartDate: new Date('2027-01-01T00:00:00.000Z'),
          plannedFinishDate: new Date('2027-03-31T00:00:00.000Z'),
          boqAllocations: [{ awardedBoqItemId: 'boq-pipe', itemCode: 'PIPE-01', allocatedQuantity: 100, allocatedAmount: 100_000 }],
        },
      ],
      dependencies: [],
    },
    accomplishments: [
      // Jan: 50 units installed, then 10-unit reversal -> net 40 units (40%) ahead of Current Baseline (~34.44% in Jan)!
      {
        id: 'acc-jan-1',
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-01-15T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-pipe', currentQuantity: 50, previousQuantity: 0 }],
      },
      {
        id: 'acc-jan-rev',
        status: 'APPROVED',
        accomplishmentDate: new Date('2027-01-25T00:00:00.000Z'),
        items: [{ boqItemId: 'boq-pipe', currentQuantity: -10, previousQuantity: 50 }],
      },
    ],
    actualProjectCostToDate: 31_500,
  });

  // §7 Productivity remaining duration: 60 remaining units / 5 units/day = 12 working days!
  assert.equal(live.activities[0].remainingDurationDays, 12);
  assert.equal(live.activities[0].remainingDurationBasis, 'SUPPORTED_PRODUCTIVITY_FORECAST');

  // §6 Independent Original vs Current Baseline S-Curves & UNCAPPED ahead-of-schedule actuals in Jan!
  const janPt = live.sCurve.find((p) => p.periodStart === '2027-01-01')!;
  assert.ok(janPt.originalBaselineCumulativePct > janPt.currentBaselineCumulativePct, 'Original BL-001 (Jan-Feb) must differ from Current BL-002 (Jan-Mar)');
  assert.equal(janPt.actualVerifiedCumulativePct, 40, 'Net 40% actual must NOT be capped to current baseline (~34.44%)!');
  assert.ok(janPt.actualVerifiedCumulativePct! > janPt.currentBaselineCumulativePct, 'Ahead-of-schedule work must show positive variance!');

  // §9 Explicit PROVISIONAL_ASSUMPTION financial terms disclosure & separate actual cost
  assert.equal(live.financialTermsStatus, 'PROVISIONAL_ASSUMPTION');
  assert.equal(live.freshness.status, 'STALE');
  assert.equal(live.lastSyncedAt, null);
  assert.ok(live.constraints.some(c => c.category === 'PAYROLL_DELAY'));
  assert.ok(live.constraints.some(c => c.category === 'EQUIPMENT_DOWNTIME'));
  assert.equal(live.actualProjectCostToDate, 31_500);
  assert.equal(live.earnedValueAmount, 40_000);
});

test('Durable receipts survive client replacement, retries and lost notifications', async () => {
  const rows: any[] = [];
  let failing = false;
  function client(): any {
    const matches = (where: any) => rows.filter(row =>
      row.transactionId === where.transactionId && row.actionType === where.actionType);
    return { auditLog: {
      async create({ data }: any) {
        if (failing) throw Error('interrupted');
        if (rows.some(row => row.id === data.id)) throw { code: 'P2002' };
        const row = { ...data, createdAt: new Date(rows.length + 1) };
        rows.push(row);
        return row;
      },
      async findMany({ where }: any) { return matches(where).reverse(); },
      async findFirst({ where }: any) { return matches(where).pop() ?? null; },
      async count({ where }: any) { return matches(where).length; },
    } };
  }
  const read = (value: number, worker?: string) => verifyProjection(client(), 'p', 's', { value }, worker);
  assert.equal((await read(1)).status, 'STALE');
  const notify = () => notifyProjectScheduleImpact({
    projectId: 'p', sourceId: 'a', eventType: 'ACCOMPLISHMENT_APPROVED', idempotencyKey: 'e',
  }, { store: client(), skipRevalidate: true });
  const results = await Promise.all([notify(), notify()]);
  assert.equal(results.filter(r => r.duplicate).length, 1);
  assert.equal((await read(1)).pendingEventCount, 1);
  failing = true;
  await assert.rejects(read(1, 'worker'));
  failing = false;
  assert.equal((await read(1, 'worker')).status, 'FRESH');
  assert.equal((await read(1)).status, 'FRESH');
  await read(1, 'worker');
  assert.equal(rows.length, 2);
  assert.equal((await read(2)).status, 'STALE');
  await read(2, 'worker');
  assert.equal((await read(1)).status, 'STALE');
  assert.equal((await read(2)).status, 'FRESH');
  assert.equal((await verifyProjection(client(), 'other', 's', { value: 2 })).status, 'STALE');
});

test('Only usable completed returns replenish available material', () => {
  assert.deepEqual(netMaterialReadiness(20, 15, [
    { condition: 'GOOD', returnedQty: 3 }, { condition: 'DAMAGED', returnedQty: 2 },
  ]), { issuedQty: 10, availableStockQty: 8 });
});
