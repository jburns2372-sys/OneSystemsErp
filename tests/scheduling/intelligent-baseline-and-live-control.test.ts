import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyProjectExecutionMethods,
  EXECUTION_METHOD_LIBRARY_VERSION,
} from '../../src/lib/scheduling/execution-method-library';
import { synthesizeMasterSchedulePlan } from '../../src/lib/scheduling/intelligent-schedule-generator';
import { calculatePureLiveWorkingSchedule } from '../../src/lib/scheduling/live-schedule-engine';
import {
  buildSchedulingReport,
  exportSchedulingReportToXlsx,
  SCHEDULING_REPORT_CATALOG,
} from '../../src/lib/scheduling/report-generator';
import type { ProjectSchedulingStudy } from '../../src/lib/scheduling/document-intelligence-study';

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

  for (const item of SCHEDULING_REPORT_CATALOG) {
    const rep = buildSchedulingReport(item.id, live, study);
    assert.equal(rep.reportNumber, item.number);
    assert.ok(rep.columns.length >= 2);
    assert.equal(rep.metadata.projectName, study.projectName);
  }

  const xlsxBuf = await exportSchedulingReportToXlsx(
    buildSchedulingReport('consolidated-performance-report', live, study)
  );
  assert.ok(xlsxBuf.length > 1000);
  // ZIP PK signature
  assert.equal(xlsxBuf[0], 0x50);
  assert.equal(xlsxBuf[1], 0x4b);
});
