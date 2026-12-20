export type SocMonitoringHealthStatus =
  | 'OPERATIONAL'
  | 'PARTIAL_UNAVAILABLE'
  | 'DB_ERROR'
  | 'UNAUTHORIZED'
  | 'STALE'
  | 'SIMULATION_ONLY';

export type SocSourceAvailability =
  | 'LIVE'
  | 'DBA_CUSTODY_PENDING'
  | 'DB_ERROR'
  | 'UNAUTHORIZED';

export interface SocDataSourceHealth {
  readonly key:
    | 'SecurityEvent'
    | 'SecurityIncident'
    | 'CountermeasureLog'
    | 'SecurityRule'
    | 'SecuritySimulationScenario'
    | 'SecuritySimulationRun'
    | 'SecuritySimulationCampaign'
    | 'SecuritySimulationArchive'
    | 'ThreatIp';
  readonly label: string;
  readonly status: SocSourceAvailability;
  readonly recordCount: number | null;
  readonly message: string | null;
}

export interface SocDashboardStats {
  readonly totalEvents: number | null;
  readonly blockedThreats: number | null;
  readonly criticalThreats: number | null;
  readonly failedLogins: number | null;
  readonly aiAttacks: number | null;
  readonly fileThreats: number | null;
  readonly activeIncidents: number | null;
  readonly simulatedEventsCount: number | null;
  readonly liveEventsCount: number | null;
}

export interface SocEventSummary {
  readonly id: string;
  readonly timestamp: string;
  readonly severity: string;
  readonly category: string | null;
  readonly threatType: string;
  readonly sourceIp: string | null;
  readonly country: string | null;
  readonly city: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly userId: string | null;
  readonly userEmail: string | null;
  readonly userRole: string | null;
  readonly module: string | null;
  readonly endpoint: string | null;
  readonly actionAttempted: string | null;
  readonly systemResponse: string | null;
  readonly result: string | null;
  readonly status: string;
  readonly dataExposure: string | null;
  readonly message: string | null;
  readonly simulated: boolean;
  readonly simulationRunId: string | null;
  readonly expectedResponse: string | null;
  readonly actualResponse: string | null;
  readonly incidentId: string | null;
}

export interface SocIncidentItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly severity: string;
  readonly status: string;
  readonly affectedModule: string | null;
  readonly sourceIp: string | null;
  readonly countermeasure: string | null;
  readonly result: string | null;
  readonly dataExposure: string | null;
  readonly assignedTo: string | null;
  readonly rootCause: string | null;
  readonly resolutionNotes: string | null;
  readonly linkedSimulationRunId: string | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
}

export interface SocCountermeasureItem {
  readonly id: string;
  readonly securityEventId: string;
  readonly countermeasureType: string;
  readonly description: string;
  readonly result: string;
  readonly performedBySystem: boolean;
  readonly performedByUserId: string | null;
  readonly timestamp: string;
  readonly passed: boolean | null;
  readonly responseTimeMs: number | null;
}

export interface SocSecurityRuleItem {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly enabled: boolean;
  readonly severity: string;
  readonly condition: string;
  readonly countermeasure: string;
  readonly notifyAdmins: boolean;
}

export interface SocThreatIpItem {
  readonly id: string;
  readonly ipAddress: string;
  readonly country: string | null;
  readonly city: string | null;
  readonly attemptCount: number;
  readonly severity: string;
  readonly status: string;
  readonly lastSeen: string;
  readonly notes: string | null;
}

export interface SocSimulationScenarioItem {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string;
  readonly severity: string;
  readonly targetModule: string;
  readonly targetRoute: string | null;
  readonly simulatedRole: string | null;
  readonly simulatedSourceIp: string | null;
  readonly simulatedCountry: string | null;
  readonly simulatedCity: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly mitreTechnique: string | null;
  readonly owaspCategory: string | null;
  readonly expectedDetection: string | null;
  readonly expectedCountermeasure: string | null;
  readonly passFailCriteria: string | null;
  readonly enabled: boolean;
  readonly source: 'DATABASE' | 'APPROVED_CATALOG_REFERENCE';
}

export interface SocSimulationRunItem {
  readonly id: string;
  readonly scenarioId: string | null;
  readonly scenarioName: string;
  readonly runMode: string;
  readonly environment: string;
  readonly status: string;
  readonly initiatedBy: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly detectionScore: number | null;
  readonly responseScore: number | null;
  readonly evidenceScore: number | null;
  readonly finalScore: number | null;
  readonly overallResult: string | null;
  readonly notes: string | null;
}

export interface SocSimulationArchiveItem {
  readonly id: string;
  readonly archiveNumber: string;
  readonly simulationRunId: string | null;
  readonly scenarioName: string | null;
  readonly runMode: string | null;
  readonly clearedBy: string | null;
  readonly clearedAt: string;
  readonly totalEventsArchived: number;
  readonly totalIncidentsArchived: number;
  readonly totalCountermeasuresArchived: number;
  readonly finalScore: number | null;
  readonly overallResult: string | null;
}

export interface SocSimulationStatsSummary {
  readonly available: boolean;
  readonly statusMessage: string | null;
  readonly runsToday: number | null;
  readonly passedRuns: number | null;
  readonly failedRuns: number | null;
  readonly readinessScore: number | null;
  readonly detectionScore: number | null;
  readonly responseScore: number | null;
  readonly evidenceScore: number | null;
  readonly syntheticEventsPendingCleanup: number | null;
  readonly syntheticIncidentsPendingCleanup: number | null;
}

export interface SocWorkspacePayload {
  readonly generatedAt: string;
  readonly includeSimulated: boolean;
  readonly monitoringHealth: SocMonitoringHealthStatus;
  readonly healthSummary: string;
  readonly liveSourceCount: number;
  readonly totalSourceCount: number;
  readonly sources: ReadonlyArray<SocDataSourceHealth>;
  readonly actor: {
    readonly userId: string;
    readonly role: string;
    readonly canOperate: boolean;
    readonly canRunMaintenance: boolean;
  };
  readonly stats: SocDashboardStats;
  readonly feed: ReadonlyArray<SocEventSummary>;
  readonly mapData: ReadonlyArray<SocEventSummary>;
  readonly unmappedEventsCount: number;
  readonly incidents: ReadonlyArray<SocIncidentItem>;
  readonly countermeasures: ReadonlyArray<SocCountermeasureItem>;
  readonly rules: ReadonlyArray<SocSecurityRuleItem>;
  readonly threatIps: ReadonlyArray<SocThreatIpItem>;
  readonly scenarios: ReadonlyArray<SocSimulationScenarioItem>;
  readonly simulationRuns: ReadonlyArray<SocSimulationRunItem>;
  readonly simulationStats: SocSimulationStatsSummary;
  readonly archives: ReadonlyArray<SocSimulationArchiveItem>;
}
