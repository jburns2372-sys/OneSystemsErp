/**
 * Version-Controlled Industry Execution Method Library (v2.2.0)
 *
 * Technical design references (used as general planning best practices, not rigid legal rules):
 *  - GAO Schedule Assessment Guide (GAO-16-89G)
 *  - UFGS 01 32 01.00 10 (Project Schedule)
 *
 * Governs dynamic phase selection, WBS work packages, nonbillable enabling/procurement/T&C
 * activities, technical dependency rules, lead-time profiles, and transparent planning
 * assumptions across 17 materially different construction & engineering project types.
 * Never hardcodes any single project (e.g., PGH) and never fabricates verified productivity rates.
 */

export const EXECUTION_METHOD_LIBRARY_VERSION = '2.2.0';

export type IndustryProjectType =
  | 'GENERAL_BUILDING'
  | 'CIVIL_STRUCTURAL'
  | 'MECHANICAL'
  | 'HVAC_VENTILATION'
  | 'ELECTRICAL'
  | 'PLUMBING_SANITARY'
  | 'FIRE_PROTECTION'
  | 'ICT_TELECOMS'
  | 'SECURITY_ELECTRONICS'
  | 'RAIL_TRANSPORTATION'
  | 'INDUSTRIAL_FACILITIES'
  | 'EQUIPMENT_SUPPLY_INSTALL'
  | 'RENOVATION_REHAB'
  | 'DESIGN_AND_BUILD'
  | 'TESTING_COMMISSIONING'
  | 'MAINTENANCE_SERVICE'
  | 'MULTIDISCIPLINARY';

export type CanonicalPhaseCode =
  | 'PH-01' // Preconstruction and Planning
  | 'PH-02' // Mobilization
  | 'PH-03' // Engineering and Technical Approvals
  | 'PH-04' // Procurement and Fabrication
  | 'PH-05' // Site Preparation and Enabling Works
  | 'PH-06' // Materials Delivery and Acceptance
  | 'PH-07' // Construction and Installation
  | 'PH-08' // Systems Integration
  | 'PH-09' // Testing and Commissioning
  | 'PH-10' // Final Inspection and Correction
  | 'PH-11' // Turnover and Acceptance (Contractual Completion Milestone)
  | 'PH-12'; // Post-Completion Project Closeout (non-predecessor of contractual completion)

export interface CanonicalPhaseDefinition {
  code: CanonicalPhaseCode;
  orderIndex: number;
  name: string;
  postCompletionOnly: boolean;
  description: string;
}

export const CANONICAL_PHASES: Record<CanonicalPhaseCode, CanonicalPhaseDefinition> = {
  'PH-01': {
    code: 'PH-01',
    orderIndex: 1,
    name: 'Preconstruction and Planning',
    postCompletionOnly: false,
    description: 'Contract review, project kickoff, scope verification, site assessment and execution plan.',
  },
  'PH-02': {
    code: 'PH-02',
    orderIndex: 2,
    name: 'Mobilization',
    postCompletionOnly: false,
    description: 'Personnel & equipment mobilization, temporary facilities, safety & site access setup.',
  },
  'PH-03': {
    code: 'PH-03',
    orderIndex: 3,
    name: 'Engineering and Technical Approvals',
    postCompletionOnly: false,
    description: 'Site survey, engineering calculations, shop drawings, material submittals and permits.',
  },
  'PH-04': {
    code: 'PH-04',
    orderIndex: 4,
    name: 'Procurement and Fabrication',
    postCompletionOnly: false,
    description: 'Requisitions, canvassing, PO issuance, long-lead manufacturing/fabrication and FAT.',
  },
  'PH-05': {
    code: 'PH-05',
    orderIndex: 5,
    name: 'Site Preparation and Enabling Works',
    postCompletionOnly: false,
    description: 'Work-area readiness, protection, demolition, excavation, structural supports and rough-in access.',
  },
  'PH-06': {
    code: 'PH-06',
    orderIndex: 6,
    name: 'Materials Delivery and Acceptance',
    postCompletionOnly: false,
    description: 'Scheduled deliveries, receiving, quantity verification, quality inspection and site storage.',
  },
  'PH-07': {
    code: 'PH-07',
    orderIndex: 7,
    name: 'Construction and Installation',
    postCompletionOnly: false,
    description: 'Primary physical construction, fabrication assembly and multi-discipline installation works.',
  },
  'PH-08': {
    code: 'PH-08',
    orderIndex: 8,
    name: 'Systems Integration',
    postCompletionOnly: false,
    description: 'Equipment tie-ins, power & controls integration, BMS/interdisciplinary interface completion.',
  },
  'PH-09': {
    code: 'PH-09',
    orderIndex: 9,
    name: 'Testing and Commissioning',
    postCompletionOnly: false,
    description: 'Pre-commissioning checks, functional tests, TAB/performance verification and IST.',
  },
  'PH-10': {
    code: 'PH-10',
    orderIndex: 10,
    name: 'Final Inspection and Correction',
    postCompletionOnly: false,
    description: 'Pre-final walk-through, punch-listing, rectification and client acceptance inspection.',
  },
  'PH-11': {
    code: 'PH-11',
    orderIndex: 11,
    name: 'Turnover and Acceptance',
    postCompletionOnly: false,
    description: 'As-built drawings, O&M manuals, operator training, certificates and contractual completion.',
  },
  'PH-12': {
    code: 'PH-12',
    orderIndex: 12,
    name: 'Project Closeout (Post-Completion)',
    postCompletionOnly: true,
    description: 'Demobilization, final documentation, final billing closeout and post-turnover obligations.',
  },
};

export interface DisciplineExecutionMethod {
  projectType: IndustryProjectType;
  label: string;
  disciplineCode: string;
  keywords: string[];
  applicablePhases: CanonicalPhaseCode[];
  requiresShopDrawings: boolean;
  requiresLongLeadProcurement: boolean;
  typicalLongLeadDays: number;
  requiresSystemsIntegration: boolean;
  requiresTABOrCommissioning: boolean;
  defaultCrewSize: number;
  defaultEquipmentProfile: string[];
  inspectionGates: string[];
  nonBillableTemplates: Array<{
    phase: CanonicalPhaseCode;
    codeSuffix: string;
    name: string;
    activityType: 'ENABLING' | 'SUBMITTAL' | 'PROCUREMENT' | 'INSPECTION' | 'COMMISSIONING' | 'MILESTONE';
    defaultDurationDays: number;
    predecessorRefs: string[];
    dependencyType?: 'FS' | 'SS' | 'FF';
    lagDays?: number;
    assumptionNote: string;
  }>;
  sourceReference: string;
}

export const INDUSTRY_EXECUTION_METHODS: Record<IndustryProjectType, DisciplineExecutionMethod> = {
  GENERAL_BUILDING: {
    projectType: 'GENERAL_BUILDING',
    label: 'General Building Construction',
    disciplineCode: 'BLDG',
    keywords: ['building', 'masonry', 'concrete', 'formwork', 'rebar', 'roofing', 'painting', 'tile', 'partition', 'ceiling', 'architectural', 'drywall', 'plastering', 'door', 'window'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 21,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 8,
    defaultEquipmentProfile: ['Concrete Mixer / Vibrator', 'Scaffolding & Hoist', 'Survey Level'],
    inspectionGates: ['Rebar & Formwork Inspection', 'Concrete Pour / Curing Verification', 'Architectural Quality Walk'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-BLDG', name: 'Architectural & Structural Shop Drawings and Material Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 10, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Proposed industry review cycle; verify against contract submittal clauses.' },
      { phase: 'PH-04', codeSuffix: 'PROC-BLDG', name: 'Procurement of Structural & Architectural Materials', activityType: 'PROCUREMENT', defaultDurationDays: 14, predecessorRefs: ['SUB-BLDG'], assumptionNote: 'Estimated local supplier lead time.' },
      { phase: 'PH-06', codeSuffix: 'DEL-BLDG', name: 'Site Material Delivery, Receiving & Quality Inspection', activityType: 'INSPECTION', defaultDurationDays: 5, predecessorRefs: ['PROC-BLDG'], assumptionNote: 'Receiving and acceptance prior to bulk installation.' },
    ],
    sourceReference: 'GAO-16-89G / UFGS 01 32 01.00 10 General Building Reference',
  },
  CIVIL_STRUCTURAL: {
    projectType: 'CIVIL_STRUCTURAL',
    label: 'Civil and Structural Works',
    disciplineCode: 'CIV',
    keywords: ['excavation', 'earthwork', 'foundation', 'pile', 'piling', 'footing', 'beam', 'column', 'slab', 'structural steel', 'asphalt', 'road', 'drainage', 'culvert', 'retaining wall', 'concrete'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 20,
    requiresSystemsIntegration: false,
    requiresTABOrCommissioning: false,
    defaultCrewSize: 10,
    defaultEquipmentProfile: ['Excavator / Backhoe', 'Plate Compactor', 'Mobile Crane', 'Total Station'],
    inspectionGates: ['Soil Bearing / Compaction Test', 'Rebar & Structural Weld Inspection', '28-Day Compressive Strength Verification'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-CIV', name: 'Geotechnical Verification, Mix Design & Structural Shop Drawings', activityType: 'SUBMITTAL', defaultDurationDays: 10, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Proposed structural approval cycle.' },
      { phase: 'PH-04', codeSuffix: 'PROC-CIV', name: 'Rebar, Structural Steel & Ready-Mix Supplier Commitment', activityType: 'PROCUREMENT', defaultDurationDays: 14, predecessorRefs: ['SUB-CIV'], assumptionNote: 'Estimated steel/batching lead time.' },
      { phase: 'PH-06', codeSuffix: 'DEL-CIV', name: 'Civil Materials Delivery & Mill Certificate Verification', activityType: 'INSPECTION', defaultDurationDays: 4, predecessorRefs: ['PROC-CIV'], assumptionNote: 'Required prior to structural erection.' },
    ],
    sourceReference: 'GAO-16-89G / Civil-Structural Execution Reference',
  },
  MECHANICAL: {
    projectType: 'MECHANICAL',
    label: 'Mechanical Works',
    disciplineCode: 'MECH',
    keywords: ['mechanical', 'pump', 'piping', 'valve', 'compressor', 'chiller', 'boiler', 'cooling tower', 'tank', 'heat exchanger', 'hoist', 'crane', 'conveyor'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 35,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 6,
    defaultEquipmentProfile: ['Chain Hoist / Rigging', 'Welding Machine', 'Hydrostatic Test Pump', 'Laser Alignment Kit'],
    inspectionGates: ['Hydrostatic / Pressure Test', 'Equipment Alignment & Vibration Check', 'Mechanical Performance Acceptance'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-MECH', name: 'Mechanical Equipment Submittals & Coordination Shop Drawings', activityType: 'SUBMITTAL', defaultDurationDays: 12, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Technical approval prerequisite prior to equipment PO release.' },
      { phase: 'PH-04', codeSuffix: 'PROC-MECH', name: 'Long-Lead Mechanical Equipment Procurement & Fabrication', activityType: 'PROCUREMENT', defaultDurationDays: 28, predecessorRefs: ['SUB-MECH'], assumptionNote: 'Provisional equipment manufacturing/import lead time — verify against supplier quote.' },
      { phase: 'PH-06', codeSuffix: 'DEL-MECH', name: 'Mechanical Equipment Shipment, Receiving & Site Inspection', activityType: 'INSPECTION', defaultDurationDays: 5, predecessorRefs: ['PROC-MECH'], assumptionNote: 'Verify unit model, nameplate & integrity prior to rigging.' },
    ],
    sourceReference: 'ASHRAE / UFGS Mechanical Execution Reference',
  },
  HVAC_VENTILATION: {
    projectType: 'HVAC_VENTILATION',
    label: 'HVAC and Ventilation Systems',
    disciplineCode: 'HVAC',
    keywords: ['hvac', 'ventilation', 'vrf', 'ahu', 'fcu', 'duct', 'ductwork', 'exhaust fan', 'supply fan', 'jet fan', 'axial fan', 'air conditioning', 'accu', 'refrigerant', 'damper', 'louver', 'grille', 'diffuser', 'blower', 'chilled water'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 35,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 6,
    defaultEquipmentProfile: ['Scissor Lift / Scaffolding', 'Duct Fabrication & Sealing Tools', 'Brazing & Vacuum Pump Kit', 'Anemometer / TAB Instruments'],
    inspectionGates: ['Duct Leakage / Light Test', 'Nitrogen Pressure & Vacuum Hold Test', 'Testing, Adjusting & Balancing (TAB)', 'Integrated Airflow & BMS Verification'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-HVAC', name: 'HVAC / Ventilation Site Survey, Airflow Calcs & Equipment Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 12, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Required prior to fan/AHU/VRF equipment fabrication release.' },
      { phase: 'PH-04', codeSuffix: 'PROC-HVAC', name: 'HVAC / Ventilation Equipment Fabrication & Long-Lead Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 30, predecessorRefs: ['SUB-HVAC'], assumptionNote: 'Provisional factory & shipping lead time for fans/units — confirm with awarded supplier.' },
      { phase: 'PH-06', codeSuffix: 'DEL-HVAC', name: 'HVAC Equipment & Ducting Delivery, Receiving & QA Acceptance', activityType: 'INSPECTION', defaultDurationDays: 5, predecessorRefs: ['PROC-HVAC'], assumptionNote: 'Accepted material readiness prerequisite before mounting & duct installation.' },
      { phase: 'PH-09', codeSuffix: 'TAB-HVAC', name: 'Testing, Adjusting & Balancing (TAB) and Performance Verification', activityType: 'COMMISSIONING', defaultDurationDays: 7, predecessorRefs: ['INT-SYS'], assumptionNote: 'Required after mechanical, electrical & controls integration.' },
    ],
    sourceReference: 'SMACNA / NEBB / ASHRAE HVAC & Ventilation Execution Reference',
  },
  ELECTRICAL: {
    projectType: 'ELECTRICAL',
    label: 'Electrical Works',
    disciplineCode: 'ELEC',
    keywords: ['electrical', 'panelboard', 'switchgear', 'transformer', 'feeder', 'conduit', 'cable', 'wiring', 'lighting', 'breaker', 'mcc', 'vfd', 'generator', 'genset', 'ups', 'grounding', 'busduct', 'sub-panel'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 25,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 6,
    defaultEquipmentProfile: ['Megger / Insulation Tester', 'Cable Puller', 'Hydraulic Crimper', 'Thermal Imager'],
    inspectionGates: ['Conduit Rough-In Inspection', 'Insulation Resistance (Megger) Test', 'Energization & Load Balancing Test'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-ELEC', name: 'Electrical Single-Line Diagrams, Panel Schedules & Material Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 10, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Required before switchgear/VFD/panel fabrication.' },
      { phase: 'PH-04', codeSuffix: 'PROC-ELEC', name: 'Switchgear, Panelboards, VFDs & Feeder Cable Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 21, predecessorRefs: ['SUB-ELEC'], assumptionNote: 'Provisional panel assembly & cable lead time.' },
      { phase: 'PH-06', codeSuffix: 'DEL-ELEC', name: 'Electrical Materials Delivery & FAT/QA Verification', activityType: 'INSPECTION', defaultDurationDays: 4, predecessorRefs: ['PROC-ELEC'], assumptionNote: 'Verify breakers, cable gauges and test certificates.' },
    ],
    sourceReference: 'PEC / NFPA 70 Electrical Execution Reference',
  },
  PLUMBING_SANITARY: {
    projectType: 'PLUMBING_SANITARY',
    label: 'Plumbing and Sanitary Works',
    disciplineCode: 'PLMB',
    keywords: ['plumbing', 'sanitary', 'waterline', 'sewer', 'drain', 'ppr', 'pvc pipe', 'water closet', 'lavatory', 'faucet', 'cistern', 'septic', 'booster pump', 'grease trap'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: false,
    typicalLongLeadDays: 14,
    requiresSystemsIntegration: false,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 5,
    defaultEquipmentProfile: ['PPR Fusion Welder', 'Hydrostatic Test Pump', 'Pipe Threader'],
    inspectionGates: ['Gravity Flood / Leak Test', 'Hydrostatic Pressure Test', 'Disinfection & Flushing Certificate'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-PLMB', name: 'Plumbing Isometric Drawings & Fixture Material Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 8, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Coordination with structural sleeves and architectural finishes.' },
      { phase: 'PH-04', codeSuffix: 'PROC-PLMB', name: 'Pipes, Fittings, Valves & Sanitary Fixtures Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 12, predecessorRefs: ['SUB-PLMB'], assumptionNote: 'Estimated local supply lead time.' },
    ],
    sourceReference: 'Revised National Plumbing Code Execution Reference',
  },
  FIRE_PROTECTION: {
    projectType: 'FIRE_PROTECTION',
    label: 'Fire Protection Systems',
    disciplineCode: 'FIRE',
    keywords: ['fire protection', 'sprinkler', 'fdas', 'fire alarm', 'fire pump', 'jockey pump', 'standpipe', 'fire hose', 'smoke detector', 'fm-200', 'suppression'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 28,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 5,
    defaultEquipmentProfile: ['Pipe Grooving Machine', 'Hydrostatic Test Pump', 'Smoke/Heat Test Kit'],
    inspectionGates: ['200 psi Hydrostatic Test', 'Alarm & Interlock Witness Test', 'BFP / Authority Acceptance'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-FIRE', name: 'Hydraulic Calculations, Fire Shop Drawings & UL/FM Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 10, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Required prior to UL/FM pump & sprinkler ordering.' },
      { phase: 'PH-04', codeSuffix: 'PROC-FIRE', name: 'UL/FM Fire Protection Equipment & Pipe Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 24, predecessorRefs: ['SUB-FIRE'], assumptionNote: 'Provisional UL/FM equipment lead time.' },
    ],
    sourceReference: 'NFPA 13 / 20 / 72 Fire Protection Execution Reference',
  },
  ICT_TELECOMS: {
    projectType: 'ICT_TELECOMS',
    label: 'ICT and Telecommunications',
    disciplineCode: 'ICT',
    keywords: ['ict', 'structured cabling', 'fiber optic', 'cat6', 'network switch', 'server rack', 'data center', 'pabx', 'telecom', 'wifi', 'patch panel', 'bms', 'scada', 'ddc', 'plc'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 25,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 4,
    defaultEquipmentProfile: ['OTDR / Fluke Certifier', 'Fusion Splicer', 'Network Commissioning Laptop'],
    inspectionGates: ['Cable Fluke / OTDR Certification', 'Point-to-Point Telemetry / BMS Test', 'User Acceptance Test (UAT)'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-ICT', name: 'Network/Controls Architecture & Hardware Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 8, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Approval prior to active hardware procurement.' },
      { phase: 'PH-04', codeSuffix: 'PROC-ICT', name: 'Active Equipment, Controllers & Cabling Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 20, predecessorRefs: ['SUB-ICT'], assumptionNote: 'Provisional active-hardware lead time.' },
    ],
    sourceReference: 'TIA/EIA & ISA Controls Execution Reference',
  },
  SECURITY_ELECTRONICS: {
    projectType: 'SECURITY_ELECTRONICS',
    label: 'Security and Electronic Systems',
    disciplineCode: 'SEC',
    keywords: ['cctv', 'access control', 'biometric', 'pa system', 'public address', 'turnstile', 'intercom', 'intrusion', 'nvr', 'camera'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 20,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 4,
    defaultEquipmentProfile: ['Cable Tester', 'PoE Diagnostics', 'Commissioning Workstation'],
    inspectionGates: ['Camera Coverage & Recording Test', 'Access Control Fail-Safe Test'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-SEC', name: 'Security Layout & Device Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 7, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Device & coverage verification.' },
      { phase: 'PH-04', codeSuffix: 'PROC-SEC', name: 'Electronic Security Hardware Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 18, predecessorRefs: ['SUB-SEC'], assumptionNote: 'Estimated device delivery cycle.' },
    ],
    sourceReference: 'Auxiliaries & Electronic Security Execution Reference',
  },
  RAIL_TRANSPORTATION: {
    projectType: 'RAIL_TRANSPORTATION',
    label: 'Rail and Transportation Infrastructure',
    disciplineCode: 'RAIL',
    keywords: ['mrt', 'lrt', 'rail', 'depot', 'station', 'track', 'tunnel', 'catenary', 'rolling stock', 'signaling', 'viaduct', 'platform', 'dotr'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 40,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 8,
    defaultEquipmentProfile: ['Rail Safety Barricades', 'Scissor / Boom Lifts', 'Rigging & Crane Gear', 'Certified Safety Gear'],
    inspectionGates: ['Depot/Station Track Access & Safety Clearance', 'Interface & Night-Possession QA', 'Integrated System & Safety Acceptance Test'],
    nonBillableTemplates: [
      { phase: 'PH-02', codeSuffix: 'PERM-RAIL', name: 'Depot / Station Safety Orientation, Track Access & Work Permits', activityType: 'ENABLING', defaultDurationDays: 7, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Mandatory transit safety clearance before site execution.' },
      { phase: 'PH-03', codeSuffix: 'SUB-RAIL', name: 'Transit Interface Shop Drawings & Technical Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 14, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Agency technical approval cycle.' },
      { phase: 'PH-04', codeSuffix: 'PROC-RAIL', name: 'Specialized Transit Equipment Procurement & Factory Inspection', activityType: 'PROCUREMENT', defaultDurationDays: 35, predecessorRefs: ['SUB-RAIL'], assumptionNote: 'Provisional long-lead equipment manufacturing & shipping.' },
    ],
    sourceReference: 'Transit Infrastructure & Depot Execution Reference',
  },
  INDUSTRIAL_FACILITIES: {
    projectType: 'INDUSTRIAL_FACILITIES',
    label: 'Industrial Facilities',
    disciplineCode: 'IND',
    keywords: ['plant', 'factory', 'warehouse', 'industrial', 'substation', 'silo', 'process pipe', 'compressed air', 'cleanroom', 'cold storage'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 35,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 8,
    defaultEquipmentProfile: ['Heavy Rigging / Forklift', 'Welding & NDT Equipment', 'Commissioning Meters'],
    inspectionGates: ['NDT / Weld Quality Check', 'Process Pressure & Safety Interlock Test', 'Performance Run-In'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-IND', name: 'Process P&IDs, Shop Drawings & Equipment Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 12, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Engineering freeze before fabrication.' },
      { phase: 'PH-04', codeSuffix: 'PROC-IND', name: 'Industrial Process Equipment Fabrication & FAT', activityType: 'PROCUREMENT', defaultDurationDays: 30, predecessorRefs: ['SUB-IND'], assumptionNote: 'Provisional vendor lead time.' },
    ],
    sourceReference: 'Industrial Plant & Process Execution Reference',
  },
  EQUIPMENT_SUPPLY_INSTALL: {
    projectType: 'EQUIPMENT_SUPPLY_INSTALL',
    label: 'Equipment Supply and Installation',
    disciplineCode: 'EQP',
    keywords: ['supply and install', 'supply, delivery', 'installation of', 'equipment', 'unit', 'set', 'assembly', 'commissioning of'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 30,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 5,
    defaultEquipmentProfile: ['Rigging & Hoisting Gear', 'Calibration & Commissioning Tools'],
    inspectionGates: ['Factory / Receiving Inspection', 'Installation Verification', 'Site Acceptance Test (SAT)'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-EQP', name: 'Equipment Technical Data Sheets & Installation Drawings', activityType: 'SUBMITTAL', defaultDurationDays: 10, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Client technical approval prior to factory release.' },
      { phase: 'PH-04', codeSuffix: 'PROC-EQP', name: 'Equipment Manufacturing, Shipment & Customs Clearance', activityType: 'PROCUREMENT', defaultDurationDays: 28, predecessorRefs: ['SUB-EQP'], assumptionNote: 'Provisional equipment lead time.' },
      { phase: 'PH-06', codeSuffix: 'DEL-EQP', name: 'Equipment Delivery, Uncrating & Site Receiving Acceptance', activityType: 'INSPECTION', defaultDurationDays: 4, predecessorRefs: ['PROC-EQP'], assumptionNote: 'Mandatory receiving check before installation.' },
    ],
    sourceReference: 'Equipment Supply & SAT Execution Reference',
  },
  RENOVATION_REHAB: {
    projectType: 'RENOVATION_REHAB',
    label: 'Renovation and Rehabilitation',
    disciplineCode: 'RENO',
    keywords: ['renovation', 'rehabilitation', 'retrofit', 'remodel', 'demolition', 'dismantling', 'replacement', 'upgrade', 'fit-out', 'fitout', 'repair'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 20,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 6,
    defaultEquipmentProfile: ['Dust Containment & Protection', 'Demolition Tools', 'Scaffolding'],
    inspectionGates: ['Existing Condition Survey & Isolation Check', 'Demolition & Clearing Sign-Off', 'Final Quality Restoration Check'],
    nonBillableTemplates: [
      { phase: 'PH-05', codeSuffix: 'ENAB-RENO', name: 'Existing Area Protection, Isolation & Selective Dismantling Prep', activityType: 'ENABLING', defaultDurationDays: 6, predecessorRefs: ['MOB-SITE'], assumptionNote: 'Protects live/adjacent occupied areas prior to retrofit.' },
    ],
    sourceReference: 'Retrofit & Occupied Facility Execution Reference',
  },
  DESIGN_AND_BUILD: {
    projectType: 'DESIGN_AND_BUILD',
    label: 'Design-and-Build Project',
    disciplineCode: 'DB',
    keywords: ['design and build', 'design-and-build', 'detailed engineering design', 'ded', 'turnkey', 'epc'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 30,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 8,
    defaultEquipmentProfile: ['Survey & BIM/CAD Tools', 'Construction Fleet'],
    inspectionGates: ['Preliminary Design Approval', 'For-Construction (IFC) Sign-Off', 'Final Performance Acceptance'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'DED-DB', name: 'Detailed Engineering Design (DED) & For-Construction Approvals', activityType: 'SUBMITTAL', defaultDurationDays: 20, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Design approval gate before permanent construction.' },
    ],
    sourceReference: 'Design-Build / EPC Execution Reference',
  },
  TESTING_COMMISSIONING: {
    projectType: 'TESTING_COMMISSIONING',
    label: 'Testing and Commissioning Contract',
    disciplineCode: 'TNC',
    keywords: ['testing and commissioning', 'balancing', 'tab', 'commissioning', 'calibration', 'audit', 'performance test'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: false,
    requiresLongLeadProcurement: false,
    typicalLongLeadDays: 5,
    requiresSystemsIntegration: false,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 4,
    defaultEquipmentProfile: ['Calibrated Testing Instruments', 'Data Loggers'],
    inspectionGates: ['Method Statement Approval', 'Witnessed Functional Test', 'Final Commissioning Report Sign-Off'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-TNC', name: 'Commissioning Method Statements & Calibration Certificates', activityType: 'SUBMITTAL', defaultDurationDays: 5, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Pre-test documentation approval.' },
    ],
    sourceReference: 'ASHRAE Guideline 0 / Commissioning Execution Reference',
  },
  MAINTENANCE_SERVICE: {
    projectType: 'MAINTENANCE_SERVICE',
    label: 'Maintenance and Service Contract',
    disciplineCode: 'MAINT',
    keywords: ['preventive maintenance', 'pms', 'service contract', 'overhaul', 'cleaning', 'servicing', 'periodic maintenance'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-04', 'PH-06', 'PH-07', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: false,
    requiresLongLeadProcurement: false,
    typicalLongLeadDays: 10,
    requiresSystemsIntegration: false,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 4,
    defaultEquipmentProfile: ['Service Toolkits', 'Diagnostic Meters'],
    inspectionGates: ['Pre-Service Asset Audit', 'Post-Service Functional Check'],
    nonBillableTemplates: [
      { phase: 'PH-04', codeSuffix: 'PROC-MAINT', name: 'Consumables & Spare Parts Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 7, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Spare parts readiness prior to service execution.' },
    ],
    sourceReference: 'Facility Maintenance Execution Reference',
  },
  MULTIDISCIPLINARY: {
    projectType: 'MULTIDISCIPLINARY',
    label: 'Multidisciplinary Engineering & Construction',
    disciplineCode: 'MULTI',
    keywords: ['mep', 'mepf', 'civil and mechanical', 'multidisciplinary', 'general requirements'],
    applicablePhases: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'PH-05', 'PH-06', 'PH-07', 'PH-08', 'PH-09', 'PH-10', 'PH-11', 'PH-12'],
    requiresShopDrawings: true,
    requiresLongLeadProcurement: true,
    typicalLongLeadDays: 28,
    requiresSystemsIntegration: true,
    requiresTABOrCommissioning: true,
    defaultCrewSize: 8,
    defaultEquipmentProfile: ['Multi-Trade Access Equipment', 'Lifting & Rigging', 'MEP Testing Instruments'],
    inspectionGates: ['Combined Services Coordination (CSD) Sign-Off', 'Inter-Discipline Interface Inspection', 'Integrated Systems Test (IST)'],
    nonBillableTemplates: [
      { phase: 'PH-03', codeSuffix: 'SUB-CSD', name: 'Combined Services Drawings (CSD) & Multi-Discipline Submittals', activityType: 'SUBMITTAL', defaultDurationDays: 12, predecessorRefs: ['PRE-KICKOFF'], assumptionNote: 'Resolves spatial clashes across trades before installation.' },
      { phase: 'PH-04', codeSuffix: 'PROC-MULTI', name: 'Multi-Discipline Long-Lead Materials & Equipment Procurement', activityType: 'PROCUREMENT', defaultDurationDays: 24, predecessorRefs: ['SUB-CSD'], assumptionNote: 'Provisional combined procurement lead time.' },
      { phase: 'PH-06', codeSuffix: 'DEL-MULTI', name: 'Staged Materials Delivery, Receiving & QA Acceptance', activityType: 'INSPECTION', defaultDurationDays: 5, predecessorRefs: ['PROC-MULTI'], assumptionNote: 'Verify accepted stock prior to trade mobilization.' },
    ],
    sourceReference: 'GAO-16-89G / Multi-Discipline MEPF & Civil Reference',
  },
};

export interface ProjectClassificationProfile {
  primaryType: IndustryProjectType;
  detectedDisciplines: IndustryProjectType[];
  isMultidisciplinary: boolean;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  methodLibraryVersion: string;
  matchedSignals: Array<{ projectType: IndustryProjectType; score: number; matchedTerms: string[] }>;
  selectedPhases: CanonicalPhaseCode[];
}

/**
 * Dynamically classifies a project across the 17 execution methods using actual project profile
 * text, document corpus, and BOQ item descriptions — zero hardcoded single-project rules.
 */
export function classifyProjectExecutionMethods(input: {
  projectName: string;
  description?: string | null;
  boqDescriptions: string[];
  documentSnippets?: string[];
}): ProjectClassificationProfile {
  const combinedCorpus = [
    input.projectName,
    input.description ?? '',
    ...input.boqDescriptions,
    ...(input.documentSnippets ?? []),
  ]
    .join(' \n ')
    .toLowerCase();

  const scores: Array<{ projectType: IndustryProjectType; score: number; matchedTerms: string[] }> = [];

  for (const method of Object.values(INDUSTRY_EXECUTION_METHODS)) {
    if (method.projectType === 'MULTIDISCIPLINARY') continue;
    let score = 0;
    const matchedTerms: string[] = [];
    for (const kw of method.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escaped}`, 'gi');
      const hits = combinedCorpus.match(regex);
      if (hits && hits.length > 0) {
        matchedTerms.push(kw);
        // Weight title hits slightly stronger without allowing a single term to dominate
        const titleBonus = input.projectName.toLowerCase().includes(kw) ? 3 : 0;
        score += Math.min(10, hits.length) + titleBonus;
      }
    }
    if (score > 0) {
      scores.push({ projectType: method.projectType, score, matchedTerms: matchedTerms.slice(0, 6) });
    }
  }

  scores.sort((a, b) => b.score - a.score);

  if (scores.length === 0) {
    return {
      primaryType: 'GENERAL_BUILDING',
      detectedDisciplines: ['GENERAL_BUILDING'],
      isMultidisciplinary: false,
      confidence: 'LOW',
      methodLibraryVersion: EXECUTION_METHOD_LIBRARY_VERSION,
      matchedSignals: [],
      selectedPhases: INDUSTRY_EXECUTION_METHODS.GENERAL_BUILDING.applicablePhases,
    };
  }

  const topScore = scores[0].score;
  const minThreshold = topScore >= 2 ? Math.max(2, Math.min(3, topScore * 0.15)) : 1;
  const significant = scores.filter((s) => s.score >= minThreshold).slice(0, 5);
  const detectedDisciplines =
    significant.length > 0 ? significant.map((s) => s.projectType) : [scores[0].projectType];
  const coreTradeTypes = detectedDisciplines.filter(
    (d) => !['EQUIPMENT_SUPPLY_INSTALL', 'RENOVATION_REHAB', 'DESIGN_AND_BUILD'].includes(d)
  );
  const isMultidisciplinary = coreTradeTypes.length >= 2;
  const primaryType: IndustryProjectType = isMultidisciplinary ? 'MULTIDISCIPLINARY' : detectedDisciplines[0];

  // Union of applicable phases across detected disciplines in canonical order
  const phaseSet = new Set<CanonicalPhaseCode>();
  const methodsToUnion = isMultidisciplinary
    ? [INDUSTRY_EXECUTION_METHODS.MULTIDISCIPLINARY, ...detectedDisciplines.map((d) => INDUSTRY_EXECUTION_METHODS[d])]
    : detectedDisciplines.map((d) => INDUSTRY_EXECUTION_METHODS[d]);

  for (const m of methodsToUnion) {
    for (const ph of m.applicablePhases) {
      phaseSet.add(ph);
    }
  }

  const selectedPhases = (Object.keys(CANONICAL_PHASES) as CanonicalPhaseCode[]).filter((p) =>
    phaseSet.has(p)
  );

  return {
    primaryType,
    detectedDisciplines,
    isMultidisciplinary,
    confidence: topScore >= 8 ? 'HIGH' : topScore >= 3 ? 'MEDIUM' : 'LOW',
    methodLibraryVersion: EXECUTION_METHOD_LIBRARY_VERSION,
    matchedSignals: significant,
    selectedPhases,
  };
}
