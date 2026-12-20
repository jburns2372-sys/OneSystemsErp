export type SchedulingReportCategory = 'INITIAL_PLANNING' | 'CONTINUOUS_CONTROL';

export interface SchedulingReportCatalogItem {
  id: string;
  number: number;
  category: SchedulingReportCategory;
  title: string;
  description: string;
}

export interface GeneratedSchedulingReport {
  reportId: string;
  reportNumber: number;
  category: SchedulingReportCategory;
  title: string;
  metadata: {
    projectId: string;
    projectName: string;
    approvedBoqVersion: string;
    scheduleVersion: string;
    approvalStatus: string;
    reportingCutoff: string;
    lastSyncedAt: string;
    actualVsForecastDisclosure: string;
    assumptionsAndLimitations: string[];
  };
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
  summaryNotes: string[];
}

export const SCHEDULING_REPORT_CATALOG: SchedulingReportCatalogItem[] = [
  // Initial Planning Outputs (1–13)
  { id: 'execution-strategy', number: 1, category: 'INITIAL_PLANNING', title: 'Project Execution Strategy', description: 'Project classification, detected disciplines, execution methods and applicable phases.' },
  { id: 'schedule-basis', number: 2, category: 'INITIAL_PLANNING', title: 'Schedule Basis and Assumptions Report', description: 'Source-authority hierarchy, document references, conflicts and planning assumptions.' },
  { id: 'initial-master-schedule', number: 3, category: 'INITIAL_PLANNING', title: 'Initial Project Master Schedule', description: 'Complete activity schedule with baseline dates, durations, weights and allocations.' },
  { id: 'wbs-register', number: 4, category: 'INITIAL_PLANNING', title: 'Work Breakdown Structure (WBS)', description: 'Multi-level WBS hierarchy linking execution phases to work packages and activities.' },
  { id: 'activity-dependency-register', number: 5, category: 'INITIAL_PLANNING', title: 'Activity and Dependency Register', description: 'Logical predecessor/successor relationships, types (FS/SS/FF/SF) and float values.' },
  { id: 'gantt-summary', number: 6, category: 'INITIAL_PLANNING', title: 'Gantt Chart Schedule Table', description: 'Time-scaled baseline & live bars with critical-path markers.' },
  { id: 'pert-cpm-critical-path', number: 7, category: 'INITIAL_PLANNING', title: 'PERT/CPM and Critical Path Report', description: 'Critical path, near-critical paths, total float, free float and deadline feasibility.' },
  { id: 'contractual-milestones', number: 8, category: 'INITIAL_PLANNING', title: 'Contractual Milestone Schedule', description: 'NTP, mobilization, testing/commissioning and contractual completion milestones.' },
  { id: 'procurement-delivery-plan', number: 9, category: 'INITIAL_PLANNING', title: 'Procurement and Materials Delivery Plan', description: 'Long-lead items, required-on-site dates and latest procurement initiation targets.' },
  { id: 'manpower-equipment-plan', number: 10, category: 'INITIAL_PLANNING', title: 'Manpower and Equipment Requirements', description: 'Planned crews, equipment profiles and current workforce availability disclosures.' },
  { id: 'planned-physical-scurve', number: 11, category: 'INITIAL_PLANNING', title: 'Planned Physical S-Curve', description: 'Time-phased planned cumulative physical progress (%).' },
  { id: 'planned-financial-scurve', number: 12, category: 'INITIAL_PLANNING', title: 'Planned Financial S-Curve', description: 'Time-phased planned cumulative contractual earnings (PHP).' },
  { id: 'initial-billing-cashflow', number: 13, category: 'INITIAL_PLANNING', title: 'Initial Billing and Cash Flow Forecast', description: 'Provisional monthly billing and net collectible cash-flow schedule.' },
  // Continuous Project Control Outputs (14–24)
  { id: 'live-working-schedule', number: 14, category: 'CONTINUOUS_CONTROL', title: 'Live Working Schedule', description: 'Current derived operational schedule with system-derived actuals and live forecast.' },
  { id: 'baseline-vs-live', number: 15, category: 'CONTINUOUS_CONTROL', title: 'Baseline versus Live Schedule Comparison', description: 'Activity-level variance between locked baseline and current forecast dates.' },
  { id: 'actual-accomplishment-report', number: 16, category: 'CONTINUOUS_CONTROL', title: 'Actual Accomplishment Report', description: 'System-derived physical & financial progress strictly from approved accomplishments.' },
  { id: 'planned-vs-actual-scurve', number: 17, category: 'CONTINUOUS_CONTROL', title: 'Planned versus Actual S-Curve', description: 'Side-by-side baseline, actual verified and remaining forecast curves.' },
  { id: 'forecast-completion-cpm', number: 18, category: 'CONTINUOUS_CONTROL', title: 'Forecast Completion and Critical Path Report', description: 'Recalculated live critical path and contractual completion variance.' },
  { id: 'lookahead-14-30', number: 19, category: 'CONTINUOUS_CONTROL', title: 'Two-Week and Thirty-Day Look-Ahead', description: 'Upcoming activities within 14 and 30 days with readiness and constraint flags.' },
  { id: 'procurement-material-readiness', number: 20, category: 'CONTINUOUS_CONTROL', title: 'Procurement and Material Readiness Report', description: 'Separate tracking of Ordered, Delivered/Accepted, Issued and Installed quantities.' },
  { id: 'delay-constraint-register', number: 21, category: 'CONTINUOUS_CONTROL', title: 'Delay and Constraint Register', description: 'Auto-detected and logged delays, owners, impact days and mitigation status.' },
  { id: 'proposed-recovery-schedule', number: 22, category: 'CONTINUOUS_CONTROL', title: 'Proposed Recovery Schedule', description: 'CPM-informed recovery recommendations with resource, cost and approval disclosures.' },
  { id: 'revised-schedule-comparison', number: 23, category: 'CONTINUOUS_CONTROL', title: 'Revised Schedule Comparison', description: 'Original baseline vs authorized revised contractual timeline and forecast.' },
  { id: 'consolidated-performance-report', number: 24, category: 'CONTINUOUS_CONTROL', title: 'Consolidated Project Performance Report', description: 'Executive KPI summary combining schedule, earned value, billing, collections and risks.' },
];
