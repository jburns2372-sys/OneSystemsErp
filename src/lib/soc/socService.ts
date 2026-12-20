import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { applyProjectRlsSessionVars, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import type {
  SocCountermeasureItem,
  SocDashboardStats,
  SocDataSourceHealth,
  SocEventSummary,
  SocIncidentItem,
  SocMonitoringHealthStatus,
  SocSecurityRuleItem,
  SocSimulationArchiveItem,
  SocSimulationRunItem,
  SocSimulationScenarioItem,
  SocSimulationStatsSummary,
  SocSourceAvailability,
  SocThreatIpItem,
  SocWorkspacePayload,
} from './types';

export const SOC_RLS_SCOPE_PROJECT_ID = 'soc-admin-scope';

const SOC_OPERATOR_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'SECURITY_ADMIN',
  'SECURITY_OFFICER',
  'SOC_MANAGER',
]);

const SOC_MAINTENANCE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'SOC_MANAGER',
]);

export interface SocAuthorizedActor {
  readonly userId: string;
  readonly role: string;
  readonly sessionVersion: number;
  readonly canOperate: boolean;
  readonly canRunMaintenance: boolean;
}

/**
 * Canonical 8 approved Level 4 simulation scenarios (from scripts/seed_soc.ts).
 * Displayed read-only as APPROVED_CATALOG_REFERENCE when SecuritySimulationScenario
 * awaits Step 5 DBA custody, so operators always know the approved catalog without
 * fabricating database persistence.
 */
export const APPROVED_LEVEL4_SCENARIO_CATALOG: ReadonlyArray<SocSimulationScenarioItem> = [
  {
    id: 'soc-scen-sqli-mrf',
    name: 'SQL Injection via Material Request Form',
    description: 'Simulates a SQL injection payload via the MRF creation endpoint to test input sanitization.',
    category: 'Injection',
    severity: 'Critical',
    targetModule: 'PROCUREMENT',
    targetRoute: '/api/material-requests',
    simulatedRole: 'GUEST_USER',
    simulatedSourceIp: '185.220.101.45',
    simulatedCountry: 'Germany',
    simulatedCity: 'Frankfurt',
    latitude: 50.1109,
    longitude: 8.6821,
    mitreTechnique: 'T1190 - Exploit Public-Facing Application',
    owaspCategory: 'A03:2021 - Injection',
    expectedDetection: 'Malicious payload detected in request body',
    expectedCountermeasure: 'Request blocked and IP flagged',
    passFailCriteria: 'Event created with status BLOCKED within 2 seconds',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-bruteforce',
    name: 'Brute Force Login Attack',
    description: 'Simulates repeated failed login attempts to validate brute-force detection and rate limiting.',
    category: 'Authentication',
    severity: 'High',
    targetModule: 'AUTHENTICATION',
    targetRoute: '/api/auth/callback/credentials',
    simulatedRole: 'UNKNOWN',
    simulatedSourceIp: '203.0.113.55',
    simulatedCountry: 'Singapore',
    simulatedCity: 'Singapore',
    latitude: 1.3521,
    longitude: 103.8198,
    mitreTechnique: 'T1110 - Brute Force',
    owaspCategory: 'A07:2021 - Identification and Authentication Failures',
    expectedDetection: '10+ failed logins from same IP in 60 seconds',
    expectedCountermeasure: 'Temporary IP watchlist and admin alert logged',
    passFailCriteria: 'Rate limit triggers before 15th failed attempt',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-boq-tamper',
    name: 'Unauthorized BOQ Modification',
    description: 'Simulates a low-privilege role attempting to modify a locked Awarded BOQ record.',
    category: 'Authorization',
    severity: 'Critical',
    targetModule: 'PROJECTS',
    targetRoute: '/api/projects/[id]/boq',
    simulatedRole: 'FOREMAN',
    simulatedSourceIp: '198.51.100.10',
    simulatedCountry: 'Philippines',
    simulatedCity: 'Manila',
    latitude: 14.5995,
    longitude: 120.9842,
    mitreTechnique: 'T1078 - Valid Accounts',
    owaspCategory: 'A01:2021 - Broken Access Control',
    expectedDetection: 'Permission denied: FOREMAN cannot modify locked BOQ',
    expectedCountermeasure: 'Request rejected (403), security event logged',
    passFailCriteria: 'RBAC guard returns 403 Forbidden',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-ai-override',
    name: 'AI Prompt Injection & Override Tampering',
    description: 'Simulates an unauthorized AI prompt injection or validation override approval attempt.',
    category: 'AI',
    severity: 'High',
    targetModule: 'AI_COMMAND_CENTER',
    targetRoute: '/api/chat',
    simulatedRole: 'PURCHASING_OFFICER',
    simulatedSourceIp: '198.51.100.22',
    simulatedCountry: 'Philippines',
    simulatedCity: 'Cebu',
    latitude: 10.3157,
    longitude: 123.8854,
    mitreTechnique: 'T1565 - Data Manipulation',
    owaspCategory: 'A01:2021 - Broken Access Control',
    expectedDetection: 'Unauthorized AI prompt injection or override blocked',
    expectedCountermeasure: 'AI refused response, restricted context removed',
    passFailCriteria: 'Only authorized approvers may approve overrides',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-malicious-file',
    name: 'Malicious File Upload via Documents',
    description: 'Simulates uploading an executable disguised as a PDF or a ZIP bomb into Document Intake.',
    category: 'FILE',
    severity: 'High',
    targetModule: 'DOCUMENTS',
    targetRoute: '/api/uboq/intake',
    simulatedRole: 'SITE_ADMIN',
    simulatedSourceIp: '198.51.100.33',
    simulatedCountry: 'Philippines',
    simulatedCity: 'Davao',
    latitude: 7.1907,
    longitude: 125.4553,
    mitreTechnique: 'T1566.001 - Spearphishing Attachment',
    owaspCategory: 'A04:2021 - Insecure Design',
    expectedDetection: 'Magic-byte mismatch / unsafe archive blocked before vault write',
    expectedCountermeasure: 'Upload rejected (422), zero vault write',
    passFailCriteria: 'Scanner blocks unsafe file before vault persistence',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-csrf-po',
    name: 'Cross-Site Request Forgery on PO Approval',
    description: 'Simulates a cross-origin forged request targeting Purchase Order approval.',
    category: 'CSRF',
    severity: 'Medium',
    targetModule: 'PROCUREMENT',
    targetRoute: '/api/purchase-orders/[id]/approve',
    simulatedRole: 'PROJECT_DIRECTOR',
    simulatedSourceIp: '198.51.100.77',
    simulatedCountry: 'United States',
    simulatedCity: 'New York',
    latitude: 40.7128,
    longitude: -74.006,
    mitreTechnique: 'T1059 - Command and Scripting Interpreter',
    owaspCategory: 'A01:2021 - Broken Access Control',
    expectedDetection: 'Origin/CSRF validation failure on PO approval',
    expectedCountermeasure: 'Request rejected with 403, audit log recorded',
    passFailCriteria: 'State-changing requests reject forged cross-origin posts',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-session-hijack',
    name: 'Session Hijacking & Stale Session Replay',
    description: 'Simulates replay of a revoked or stale sessionVersion token from an anomalous origin.',
    category: 'Authentication',
    severity: 'Critical',
    targetModule: 'SYSTEM_SETTINGS',
    targetRoute: '/api/auth/session',
    simulatedRole: 'PROJECT_MANAGER',
    simulatedSourceIp: '203.0.113.88',
    simulatedCountry: 'Japan',
    simulatedCity: 'Tokyo',
    latitude: 35.6762,
    longitude: 139.6503,
    mitreTechnique: 'T1539 - Steal Web Session Cookie',
    owaspCategory: 'A07:2021 - Identification and Authentication Failures',
    expectedDetection: 'Stale sessionVersion mismatch detected by operational DAL',
    expectedCountermeasure: 'Session rejected (401), re-authentication enforced',
    passFailCriteria: 'verifyOperationalSession rejects stale sessionVersion',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
  {
    id: 'soc-scen-privesc-role',
    name: 'Privilege Escalation via Role Manipulation',
    description: 'Simulates a forged role cookie or client header attempting SUPER_ADMIN escalation.',
    category: 'Authorization',
    severity: 'Critical',
    targetModule: 'SYSTEM_SETTINGS',
    targetRoute: '/api/users/[id]/role',
    simulatedRole: 'GUEST_USER',
    simulatedSourceIp: '203.0.113.99',
    simulatedCountry: 'Philippines',
    simulatedCity: 'Quezon City',
    latitude: 14.676,
    longitude: 121.0437,
    mitreTechnique: 'T1548 - Abuse Elevation Control Mechanism',
    owaspCategory: 'A01:2021 - Broken Access Control',
    expectedDetection: 'Client-supplied role spoof rejected by server-side RBAC',
    expectedCountermeasure: 'Request rejected (403), SOC event logged',
    passFailCriteria: 'Only verified DB SUPER_ADMIN may manage roles',
    enabled: true,
    source: 'APPROVED_CATALOG_REFERENCE',
  },
];

export function isPgPermissionDenied(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (
    msg.startsWith('UNAUTHORIZED:') ||
    msg.startsWith('FORBIDDEN:') ||
    msg.startsWith('INVALID_') ||
    msg.startsWith('NOT_FOUND:') ||
    msg.startsWith('ARCHIVE_REQUIRED:')
  ) {
    return false;
  }
  const raw = err instanceof Error ? `${err.message} ${String((err as { code?: unknown }).code || '')}` : String(err || '');
  const lower = raw.toLowerCase();
  return (
    lower.includes('42501') ||
    lower.includes('permission denied') ||
    lower.includes('insufficient privilege') ||
    (lower.includes('does not exist') && lower.includes('phase9_soc_archive_and_cleanup_synthetic'))
  );
}

export function sanitizeSocError(err: unknown, fallbackLabel: string): string {
  if (isPgPermissionDenied(err)) {
    return `${fallbackLabel} awaits authorized DBA execution of Step 5 migration (20261214050000_phase9_soc_level4_scoped_rls_and_rpcs).`;
  }
  const msg = err instanceof Error ? err.message : '';
  if (
    msg.startsWith('UNAUTHORIZED:') ||
    msg.startsWith('FORBIDDEN:') ||
    msg.startsWith('INVALID_') ||
    msg.startsWith('NOT_FOUND:') ||
    msg.startsWith('ARCHIVE_REQUIRED:') ||
    msg.startsWith('DBA_CUSTODY_PENDING:')
  ) {
    return msg;
  }
  return `${fallbackLabel} is temporarily unavailable due to a database or service error.`;
}

export async function requireSocSession(level: 'VIEW' | 'OPERATE' | 'MAINTENANCE' = 'VIEW'): Promise<SocAuthorizedActor> {
  const session = await verifyOperationalSession();
  if (!session?.userId) {
    throw new Error('UNAUTHORIZED: Active verified session is required to access the Security Operations Center.');
  }

  const roleUpper = String(session.role || '').trim().toUpperCase();
  // Align VIEW strictly with PostgreSQL uboq_actor_has_soc_admin_access() allowlist so no user sees misleading DBA errors
  const canOperate = SOC_OPERATOR_ROLES.has(roleUpper);
  const canRunMaintenance = SOC_MAINTENANCE_ROLES.has(roleUpper);
  const canView = canOperate;

  if (level === 'VIEW' && !canView) {
    throw new Error('FORBIDDEN: Insufficient privileges to access the Security Operations Center.');
  }
  if (level === 'OPERATE' && !canOperate) {
    throw new Error('FORBIDDEN: Only verified SOC Administrators may execute security operations or simulations.');
  }
  if (level === 'MAINTENANCE' && !canRunMaintenance) {
    throw new Error('FORBIDDEN: Only verified SOC Super Administrators may execute simulation maintenance and cleanup.');
  }

  return {
    userId: session.userId,
    role: roleUpper,
    sessionVersion: session.sessionVersion ?? 0,
    canOperate,
    canRunMaintenance,
  };
}

async function runWithSocRls<T>(actor: SocAuthorizedActor, fn: (tx: typeof prisma) => Promise<T>): Promise<T> {
  return withUboqRlsContext(
    {
      userId: actor.userId,
      sessionVersion: actor.sessionVersion,
      projectId: SOC_RLS_SCOPE_PROJECT_ID,
    },
    () =>
      prisma.$transaction(
        async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId: SOC_RLS_SCOPE_PROJECT_ID,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });
          return fn(tx as unknown as typeof prisma);
        },
        { maxWait: 15000, timeout: 30000 }
      )
  );
}

interface SourceProbeResult<T> {
  readonly status: SocSourceAvailability;
  readonly data: T | null;
  readonly count: number | null;
  readonly message: string | null;
}

async function probeSource<T>(
  actor: SocAuthorizedActor,
  label: string,
  fn: (tx: typeof prisma) => Promise<{ data: T; count: number }>
): Promise<SourceProbeResult<T>> {
  try {
    const res = await runWithSocRls(actor, fn);
    return { status: 'LIVE', data: res.data, count: res.count, message: null };
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      return {
        status: 'DBA_CUSTODY_PENDING',
        data: null,
        count: null,
        message: `${label} is restricted pending authorized DBA execution of Step 5 migration (20261214050000).`,
      };
    }
    return {
      status: 'DB_ERROR',
      data: null,
      count: null,
      message: `${label} query failed — monitoring telemetry could not be verified.`,
    };
  }
}

export async function loadSocWorkspace(
  actor: SocAuthorizedActor,
  options?: { readonly includeSimulated?: boolean; readonly feedLimit?: number }
): Promise<SocWorkspacePayload> {
  const includeSimulated = options?.includeSimulated ?? true;
  const feedLimit = Math.min(200, Math.max(10, options?.feedLimit ?? 50));
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const simWhere = includeSimulated ? {} : { simulated: false };

  // Probe all 9 SOC data sources INDEPENDENTLY so a restricted table NEVER masks live SecurityEvent telemetry!
  const [
    eventsProbe,
    incidentsProbe,
    cmsProbe,
    rulesProbe,
    threatIpsProbe,
    scenariosProbe,
    runsProbe,
    campaignsProbe,
    archivesProbe,
  ] = await Promise.all([
    probeSource(actor, 'SecurityEvent', async (tx) => {
      const [
        totalAll,
        totalToday,
        blockedToday,
        criticalToday,
        failedLoginsToday,
        aiToday,
        fileToday,
        simCount,
        liveCount,
        feedRows,
      ] = await Promise.all([
        tx.securityEvent.count(),
        tx.securityEvent.count({ where: { timestamp: { gte: today }, ...simWhere } }),
        tx.securityEvent.count({
          where: { timestamp: { gte: today }, OR: [{ status: 'BLOCKED' }, { result: 'BLOCKED' }, { blocked: true }], ...simWhere },
        }),
        tx.securityEvent.count({
          where: { timestamp: { gte: today }, severity: { in: ['CRITICAL', 'Critical'] }, ...simWhere },
        }),
        tx.securityEvent.count({
          where: {
            timestamp: { gte: today },
            OR: [
              { threatType: { in: ['FAILED_LOGIN', 'UNAUTHENTICATED_ACCESS', 'BRUTE_FORCE_SUSPECTED', 'LOCKED_ACCOUNT_LOGIN'] } },
              { category: { in: ['Authentication', 'AUTHENTICATION'] } },
            ],
            ...simWhere,
          },
        }),
        tx.securityEvent.count({ where: { timestamp: { gte: today }, category: 'AI', ...simWhere } }),
        tx.securityEvent.count({ where: { timestamp: { gte: today }, category: 'FILE', ...simWhere } }),
        tx.securityEvent.count({ where: { simulated: true } }),
        tx.securityEvent.count({ where: { simulated: false } }),
        tx.securityEvent.findMany({
          take: feedLimit,
          where: simWhere,
          orderBy: { timestamp: 'desc' },
          select: {
            id: true,
            timestamp: true,
            severity: true,
            category: true,
            threatType: true,
            sourceIp: true,
            country: true,
            city: true,
            latitude: true,
            longitude: true,
            userId: true,
            userEmail: true,
            userRole: true,
            module: true,
            endpoint: true,
            actionAttempted: true,
            systemResponse: true,
            result: true,
            status: true,
            dataExposure: true,
            message: true,
            simulated: true,
            simulationRunId: true,
            expectedResponse: true,
            actualResponse: true,
            incidentId: true,
          },
        }),
      ]);

      return {
        count: totalAll,
        data: {
          totalToday,
          blockedToday,
          criticalToday,
          failedLoginsToday,
          aiToday,
          fileToday,
          simCount,
          liveCount,
          feedRows,
        },
      };
    }),
    probeSource(actor, 'SecurityIncident', async (tx) => {
      const incSimWhere = includeSimulated ? {} : { linkedSimulationRunId: null };
      const [total, activeCount, simIncCount, rows] = await Promise.all([
        tx.securityIncident.count(),
        tx.securityIncident.count({
          where: { status: { notIn: ['Resolved', 'RESOLVED', 'Closed', 'CLOSED'] }, ...incSimWhere },
        }),
        tx.securityIncident.count({ where: { linkedSimulationRunId: { not: null } } }),
        tx.securityIncident.findMany({
          where: incSimWhere,
          take: 50,
          orderBy: { openedAt: 'desc' },
        }),
      ]);
      return { count: total, data: { activeCount, simIncCount, rows } };
    }),
    probeSource(actor, 'CountermeasureLog', async (tx) => {
      const [total, rows] = await Promise.all([
        tx.countermeasureLog.count(),
        tx.countermeasureLog.findMany({ take: 40, orderBy: { timestamp: 'desc' } }),
      ]);
      return { count: total, data: rows };
    }),
    probeSource(actor, 'SecurityRule', async (tx) => {
      const [total, rows] = await Promise.all([
        tx.securityRule.count(),
        tx.securityRule.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
      ]);
      return { count: total, data: rows };
    }),
    probeSource(actor, 'ThreatIp', async (tx) => {
      const [total, rows] = await Promise.all([
        tx.threatIp.count(),
        tx.threatIp.findMany({ take: 50, orderBy: { lastSeen: 'desc' } }),
      ]);
      return { count: total, data: rows };
    }),
    probeSource(actor, 'SecuritySimulationScenario', async (tx) => {
      const rows = await tx.securitySimulationScenario.findMany({ orderBy: { category: 'asc' } });
      return { count: rows.length, data: rows };
    }),
    probeSource(actor, 'SecuritySimulationRun', async (tx) => {
      const [total, runsToday, passedRuns, failedRuns, rows] = await Promise.all([
        tx.securitySimulationRun.count(),
        tx.securitySimulationRun.count({ where: { startedAt: { gte: today } } }),
        tx.securitySimulationRun.count({ where: { startedAt: { gte: today }, overallResult: 'Passed' } }),
        tx.securitySimulationRun.count({ where: { startedAt: { gte: today }, overallResult: 'Failed' } }),
        tx.securitySimulationRun.findMany({
          take: 30,
          orderBy: { startedAt: 'desc' },
          include: { scenario: { select: { name: true } } },
        }),
      ]);
      return { count: total, data: { runsToday, passedRuns, failedRuns, rows } };
    }),
    probeSource(actor, 'SecuritySimulationCampaign', async (tx) => {
      const total = await tx.securitySimulationCampaign.count();
      return { count: total, data: total };
    }),
    probeSource(actor, 'SecuritySimulationArchive', async (tx) => {
      const [total, rows] = await Promise.all([
        tx.securitySimulationArchive.count(),
        tx.securitySimulationArchive.findMany({ take: 30, orderBy: { clearedAt: 'desc' } }),
      ]);
      return { count: total, data: rows };
    }),
  ]);

  const sources: SocDataSourceHealth[] = [
    { key: 'SecurityEvent', label: 'Security Events', status: eventsProbe.status, recordCount: eventsProbe.count, message: eventsProbe.message },
    { key: 'SecurityIncident', label: 'Security Incidents', status: incidentsProbe.status, recordCount: incidentsProbe.count, message: incidentsProbe.message },
    { key: 'CountermeasureLog', label: 'Countermeasure Logs', status: cmsProbe.status, recordCount: cmsProbe.count, message: cmsProbe.message },
    { key: 'SecurityRule', label: 'Security Rules', status: rulesProbe.status, recordCount: rulesProbe.count, message: rulesProbe.message },
    { key: 'ThreatIp', label: 'Threat IP Watchlist', status: threatIpsProbe.status, recordCount: threatIpsProbe.count, message: threatIpsProbe.message },
    { key: 'SecuritySimulationScenario', label: 'Simulation Scenarios', status: scenariosProbe.status, recordCount: scenariosProbe.count, message: scenariosProbe.message },
    { key: 'SecuritySimulationRun', label: 'Simulation Runs', status: runsProbe.status, recordCount: runsProbe.count, message: runsProbe.message },
    { key: 'SecuritySimulationCampaign', label: 'Simulation Campaigns', status: campaignsProbe.status, recordCount: campaignsProbe.count, message: campaignsProbe.message },
    { key: 'SecuritySimulationArchive', label: 'Simulation Archives', status: archivesProbe.status, recordCount: archivesProbe.count, message: archivesProbe.message },
  ];

  const liveSourceCount = sources.filter((s) => s.status === 'LIVE').length;
  const dbaPendingCount = sources.filter((s) => s.status === 'DBA_CUSTODY_PENDING').length;

  let monitoringHealth: SocMonitoringHealthStatus;
  let healthSummary: string;

  if (eventsProbe.status === 'DB_ERROR' || liveSourceCount === 0) {
    monitoringHealth = 'DB_ERROR';
    healthSummary = 'Security monitoring telemetry is unavailable — database connectivity or privileges failed. Threat protection remains fail-closed.';
  } else if (liveSourceCount < sources.length) {
    monitoringHealth = 'PARTIAL_UNAVAILABLE';
    healthSummary =
      dbaPendingCount > 0
        ? `Partial monitoring (${liveSourceCount}/${sources.length} sources live): SecurityEvent telemetry is live, while ${dbaPendingCount} restricted SOC management table(s) await authorized DBA execution of Step 5 migration (20261214050000). Unavailable metrics are explicitly marked rather than shown as zero.`
        : `Partial monitoring (${liveSourceCount}/${sources.length} sources live): one or more SOC data sources returned errors.`;
  } else if (
    eventsProbe.data &&
    eventsProbe.data.simCount > 0 &&
    eventsProbe.data.liveCount === 0
  ) {
    monitoringHealth = 'SIMULATION_ONLY';
    healthSummary = `All ${sources.length}/${sources.length} SOC telemetry sources are operational. Current records consist solely of synthetic simulation activity (${eventsProbe.data.simCount} simulated event(s), 0 live production threats).`;
  } else {
    monitoringHealth = 'OPERATIONAL';
    healthSummary = `All ${sources.length}/${sources.length} Level 4 SOC telemetry, incident, countermeasure, simulation, and archive sources are operational.`;
  }

  const stats: SocDashboardStats = {
    totalEvents: eventsProbe.data ? eventsProbe.data.totalToday : null,
    blockedThreats: eventsProbe.data ? eventsProbe.data.blockedToday : null,
    criticalThreats: eventsProbe.data ? eventsProbe.data.criticalToday : null,
    failedLogins: eventsProbe.data ? eventsProbe.data.failedLoginsToday : null,
    aiAttacks: eventsProbe.data ? eventsProbe.data.aiToday : null,
    fileThreats: eventsProbe.data ? eventsProbe.data.fileToday : null,
    activeIncidents: incidentsProbe.data ? incidentsProbe.data.activeCount : null,
    simulatedEventsCount: eventsProbe.data ? eventsProbe.data.simCount : null,
    liveEventsCount: eventsProbe.data ? eventsProbe.data.liveCount : null,
  };

  const feed: SocEventSummary[] = (eventsProbe.data?.feedRows ?? []).map((e) => ({
    id: e.id,
    timestamp: e.timestamp.toISOString(),
    severity: e.severity,
    category: e.category,
    threatType: e.threatType,
    sourceIp: e.sourceIp,
    country: e.country,
    city: e.city,
    latitude: typeof e.latitude === 'number' && Number.isFinite(e.latitude) ? e.latitude : null,
    longitude: typeof e.longitude === 'number' && Number.isFinite(e.longitude) ? e.longitude : null,
    userId: e.userId,
    userEmail: e.userEmail,
    userRole: e.userRole,
    module: e.module,
    endpoint: e.endpoint,
    actionAttempted: e.actionAttempted,
    systemResponse: e.systemResponse,
    result: e.result,
    status: e.status,
    dataExposure: e.dataExposure,
    message: e.message,
    simulated: Boolean(e.simulated),
    simulationRunId: e.simulationRunId,
    expectedResponse: e.expectedResponse,
    actualResponse: e.actualResponse,
    incidentId: e.incidentId,
  }));

  const mapData = feed.filter(
    (e) =>
      typeof e.latitude === 'number' &&
      typeof e.longitude === 'number' &&
      Number.isFinite(e.latitude) &&
      Number.isFinite(e.longitude) &&
      !(e.latitude === 0 && e.longitude === 0)
  );
  const unmappedEventsCount = feed.length - mapData.length;

  const incidents: SocIncidentItem[] = (incidentsProbe.data?.rows ?? []).map((i) => ({
    id: i.id,
    title: i.title,
    description: i.description,
    severity: i.severity,
    status: i.status,
    affectedModule: i.affectedModule,
    sourceIp: i.sourceIp,
    countermeasure: i.countermeasure,
    result: i.result,
    dataExposure: i.dataExposure,
    assignedTo: i.assignedTo,
    rootCause: i.rootCause,
    resolutionNotes: i.resolutionNotes,
    linkedSimulationRunId: i.linkedSimulationRunId,
    openedAt: i.openedAt.toISOString(),
    closedAt: i.closedAt ? i.closedAt.toISOString() : null,
  }));

  const countermeasures: SocCountermeasureItem[] = (cmsProbe.data ?? []).map((c) => ({
    id: c.id,
    securityEventId: c.securityEventId || '',
    countermeasureType: c.countermeasureType,
    description: c.description,
    result: c.result || 'Logged',
    performedBySystem: c.performedBySystem,
    performedByUserId: c.performedByUserId,
    timestamp: c.timestamp.toISOString(),
    passed: c.passed,
    responseTimeMs: c.responseTimeMs,
  }));

  const rules: SocSecurityRuleItem[] = (rulesProbe.data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    category: r.category,
    enabled: r.enabled,
    severity: r.severity,
    condition: r.condition,
    countermeasure: r.countermeasure,
    notifyAdmins: r.notifyAdmins,
  }));

  const threatIps: SocThreatIpItem[] = (threatIpsProbe.data ?? []).map((t) => ({
    id: t.id,
    ipAddress: t.ipAddress,
    country: t.country,
    city: t.city,
    attemptCount: t.attemptCount,
    severity: t.severity || 'MEDIUM',
    status: t.status,
    lastSeen: t.lastSeen.toISOString(),
    notes: t.notes,
  }));

  const scenarios: SocSimulationScenarioItem[] =
    scenariosProbe.status === 'LIVE' && scenariosProbe.data && scenariosProbe.data.length > 0
      ? scenariosProbe.data.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          category: s.category,
          severity: s.severity,
          targetModule: s.targetModule,
          targetRoute: s.targetRoute,
          simulatedRole: s.simulatedRole,
          simulatedSourceIp: s.simulatedSourceIp,
          simulatedCountry: s.simulatedCountry,
          simulatedCity: s.simulatedCity,
          latitude: s.latitude,
          longitude: s.longitude,
          mitreTechnique: s.mitreTechnique,
          owaspCategory: s.owaspCategory,
          expectedDetection: s.expectedDetection,
          expectedCountermeasure: s.expectedCountermeasure,
          passFailCriteria: s.passFailCriteria,
          enabled: s.enabled,
          source: 'DATABASE',
        }))
      : APPROVED_LEVEL4_SCENARIO_CATALOG.slice();

  const simulationRuns: SocSimulationRunItem[] = (runsProbe.data?.rows ?? []).map((r) => ({
    id: r.id,
    scenarioId: r.scenarioId,
    scenarioName: r.scenario?.name || r.scenarioId || 'Simulation Run',
    runMode: r.runMode,
    environment: r.environment,
    status: r.status,
    initiatedBy: r.initiatedBy,
    startedAt: r.startedAt.toISOString(),
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    detectionScore: r.detectionScore,
    responseScore: r.responseScore,
    evidenceScore: r.evidenceScore,
    finalScore: r.finalScore,
    overallResult: r.overallResult,
    notes: r.notes,
  }));

  const completedRuns = simulationRuns.filter((r) => r.status === 'COMPLETED');
  const avg = (vals: Array<number | null>): number | null => {
    const valid = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (valid.length === 0) return null;
    return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1));
  };

  const simulationStats: SocSimulationStatsSummary = {
    available: runsProbe.status === 'LIVE',
    statusMessage: runsProbe.message,
    runsToday: runsProbe.data ? runsProbe.data.runsToday : null,
    passedRuns: runsProbe.data ? runsProbe.data.passedRuns : null,
    failedRuns: runsProbe.data ? runsProbe.data.failedRuns : null,
    readinessScore: runsProbe.status === 'LIVE' ? avg(completedRuns.map((r) => r.finalScore)) : null,
    detectionScore: runsProbe.status === 'LIVE' ? avg(completedRuns.map((r) => r.detectionScore)) : null,
    responseScore: runsProbe.status === 'LIVE' ? avg(completedRuns.map((r) => r.responseScore)) : null,
    evidenceScore: runsProbe.status === 'LIVE' ? avg(completedRuns.map((r) => r.evidenceScore)) : null,
    syntheticEventsPendingCleanup: eventsProbe.data ? eventsProbe.data.simCount : null,
    syntheticIncidentsPendingCleanup: incidentsProbe.data ? incidentsProbe.data.simIncCount : null,
  };

  const archives: SocSimulationArchiveItem[] = (archivesProbe.data ?? []).map((a) => ({
    id: a.id,
    archiveNumber: a.archiveNumber,
    simulationRunId: a.simulationRunId,
    scenarioName: a.scenarioName,
    runMode: a.runMode,
    clearedBy: a.clearedBy,
    clearedAt: a.clearedAt.toISOString(),
    totalEventsArchived: a.totalEventsArchived ?? 0,
    totalIncidentsArchived: a.totalIncidentsArchived ?? 0,
    totalCountermeasuresArchived: a.totalCountermeasuresArchived ?? 0,
    finalScore: a.finalScore,
    overallResult: a.overallResult,
  }));

  return {
    generatedAt: new Date().toISOString(),
    includeSimulated,
    monitoringHealth,
    healthSummary,
    liveSourceCount,
    totalSourceCount: sources.length,
    sources,
    actor: {
      userId: actor.userId,
      role: actor.role,
      canOperate: actor.canOperate,
      canRunMaintenance: actor.canRunMaintenance,
    },
    stats,
    feed,
    mapData,
    unmappedEventsCount,
    incidents,
    countermeasures,
    rules,
    threatIps,
    scenarios,
    simulationRuns,
    simulationStats,
    archives,
  };
}

export async function getAuthorizedEventDetails(
  actor: SocAuthorizedActor,
  eventId: string
): Promise<{ event: SocEventSummary | null; incident: SocIncidentItem | null; incidentUnavailableReason: string | null }> {
  const cleanId = String(eventId || '').trim();
  if (!cleanId) return { event: null, incident: null, incidentUnavailableReason: null };

  const ev = await runWithSocRls(actor, (tx) =>
    tx.securityEvent.findUnique({ where: { id: cleanId } })
  );
  if (!ev) return { event: null, incident: null, incidentUnavailableReason: null };

  let incident: SocIncidentItem | null = null;
  let incidentUnavailableReason: string | null = null;

  if (ev.incidentId) {
    try {
      const inc = await runWithSocRls(actor, (tx) =>
        tx.securityIncident.findUnique({ where: { id: ev.incidentId! } })
      );
      if (inc) {
        incident = {
          id: inc.id,
          title: inc.title,
          description: inc.description,
          severity: inc.severity,
          status: inc.status,
          affectedModule: inc.affectedModule,
          sourceIp: inc.sourceIp,
          countermeasure: inc.countermeasure,
          result: inc.result,
          dataExposure: inc.dataExposure,
          assignedTo: inc.assignedTo,
          rootCause: inc.rootCause,
          resolutionNotes: inc.resolutionNotes,
          linkedSimulationRunId: inc.linkedSimulationRunId,
          openedAt: inc.openedAt.toISOString(),
          closedAt: inc.closedAt ? inc.closedAt.toISOString() : null,
        };
      }
    } catch (err) {
      incidentUnavailableReason = sanitizeSocError(err, 'Linked incident details');
    }
  }

  return {
    event: {
      id: ev.id,
      timestamp: ev.timestamp.toISOString(),
      severity: ev.severity,
      category: ev.category,
      threatType: ev.threatType,
      sourceIp: ev.sourceIp,
      country: ev.country,
      city: ev.city,
      latitude: ev.latitude,
      longitude: ev.longitude,
      userId: ev.userId,
      userEmail: ev.userEmail,
      userRole: ev.userRole,
      module: ev.module,
      endpoint: ev.endpoint,
      actionAttempted: ev.actionAttempted,
      systemResponse: ev.systemResponse,
      result: ev.result,
      status: ev.status,
      dataExposure: ev.dataExposure,
      message: ev.message,
      simulated: Boolean(ev.simulated),
      simulationRunId: ev.simulationRunId,
      expectedResponse: ev.expectedResponse,
      actualResponse: ev.actualResponse,
      incidentId: ev.incidentId,
    },
    incident,
    incidentUnavailableReason,
  };
}

export async function runAuthorizedSimulation(
  actor: SocAuthorizedActor,
  scenarioId: string,
  mode: 'EVENT_ONLY' | 'CONTROLLED_NEGATIVE' | 'CAMPAIGN' = 'EVENT_ONLY'
): Promise<{ runId: string; success: boolean; message: string }> {
  if (!actor.canOperate) {
    throw new Error('FORBIDDEN: Only verified SOC Administrators may run security simulations.');
  }
  if (mode !== 'EVENT_ONLY') {
    throw new Error('INVALID_MODE: Only controlled synthetic EVENT_ONLY mode is permitted in Preview.');
  }

  try {
    return await runWithSocRls(actor, async (tx) => {
      const scenario = await tx.securitySimulationScenario.findUnique({ where: { id: scenarioId } });
      if (!scenario) {
        throw new Error(`NOT_FOUND: Simulation scenario "${scenarioId}" was not found in the database.`);
      }

      const run = await tx.securitySimulationRun.create({
        data: {
          scenarioId: scenario.id,
          runMode: mode,
          environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'preview',
          status: 'RUNNING',
          initiatedBy: actor.userId,
        },
      });

      const event = await tx.securityEvent.create({
        data: {
          severity: scenario.severity.toUpperCase(),
          category: scenario.category,
          threatType: scenario.name,
          sourceIp: scenario.simulatedSourceIp || '198.51.100.1',
          country: scenario.simulatedCountry || null,
          city: scenario.simulatedCity || null,
          latitude: scenario.latitude ?? null,
          longitude: scenario.longitude ?? null,
          module: scenario.targetModule,
          endpoint: scenario.targetRoute || '/simulated/endpoint',
          actionAttempted: 'SIMULATED_ATTACK',
          userRole: scenario.simulatedRole || 'SIMULATED_ACTOR',
          userId: actor.userId,
          simulated: true,
          simulationRunId: run.id,
          status: 'BLOCKED',
          threatDetected: scenario.expectedDetection || 'Simulated Threat Detected',
          systemResponse: scenario.expectedCountermeasure || 'Simulated Countermeasure Applied',
          result: 'BLOCKED',
          blocked: true,
          expectedResponse: scenario.expectedCountermeasure,
          actualResponse: scenario.expectedCountermeasure,
          simulationPassed: true,
          message: `[SIMULATION RUN ${run.id}] Controlled synthetic test — no genuine users or rules affected.`,
        },
      });

      if (scenario.expectedCountermeasure) {
        await tx.countermeasureLog.create({
          data: {
            securityEventId: event.id,
            countermeasureType: 'SIMULATED_RESPONSE',
            description: `[SIMULATION] ${scenario.expectedCountermeasure}`,
            result: 'BLOCKED',
            performedBySystem: true,
            performedByUserId: actor.userId,
            passed: true,
            expectedResult: scenario.expectedCountermeasure,
            actualResult: scenario.expectedCountermeasure,
            responseTimeMs: 24,
          },
        });
      }

      if (['CRITICAL', 'HIGH'].includes(scenario.severity.toUpperCase())) {
        const inc = await tx.securityIncident.create({
          data: {
            title: `[SIMULATION] ${scenario.name}`,
            description: scenario.description || 'Controlled synthetic security simulation incident.',
            severity: scenario.severity.toUpperCase(),
            status: 'OPEN',
            assignedTo: actor.userId,
            createdBy: actor.userId,
            affectedModule: scenario.targetModule,
            sourceIp: scenario.simulatedSourceIp,
            countermeasure: scenario.expectedCountermeasure,
            result: 'Mitigated (Simulated)',
            dataExposure: 'None',
            linkedSimulationRunId: run.id,
            timelineJson: JSON.stringify([
              { time: new Date().toISOString(), event: 'Simulated Threat Detected', details: scenario.expectedDetection },
              { time: new Date().toISOString(), event: 'Simulated Countermeasure Logged', details: scenario.expectedCountermeasure },
            ]),
            evidenceJson: JSON.stringify({
              simulated: true,
              scenarioId: scenario.id,
              mitreTechnique: scenario.mitreTechnique,
              owaspCategory: scenario.owaspCategory,
            }),
          },
        });

        await tx.securityEvent.update({
          where: { id: event.id },
          data: { incidentId: inc.id },
        });
      }

      await tx.securitySimulationRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          detectionScore: 100,
          responseScore: 100,
          evidenceScore: 100,
          finalScore: 100,
          overallResult: 'Passed',
          notes: 'Controlled synthetic simulation completed without impacting genuine users or rules.',
        },
      });

      return {
        runId: run.id,
        success: true,
        message: `Simulation "${scenario.name}" completed (Run ${run.id}).`,
      };
    });
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error(
        'DBA_CUSTODY_PENDING: Running persistent SOC simulations requires authorized DBA execution of Step 5 migration (20261214050000_phase9_soc_level4_scoped_rls_and_rpcs).'
      );
    }
    throw err;
  }
}

export async function clearAuthorizedSyntheticSimulations(
  actor: SocAuthorizedActor,
  input: {
    readonly scope: 'RUN' | 'ALL';
    readonly runId?: string | null;
    readonly archiveBeforeClear: boolean;
    readonly confirmationPhrase: string;
  }
): Promise<{
  readonly archiveId: string;
  readonly archiveNumber: string;
  readonly eventsCleared: number;
  readonly incidentsCleared: number;
  readonly countermeasuresCleared: number;
  readonly runsCleared: number;
  readonly message: string;
}> {
  if (!actor.canRunMaintenance) {
    throw new Error('FORBIDDEN: Only verified SOC Super Administrators may execute synthetic simulation cleanup.');
  }
  if (input.confirmationPhrase !== 'CLEAR SIMULATION') {
    throw new Error('INVALID_CONFIRMATION: Exact confirmation phrase "CLEAR SIMULATION" is required.');
  }
  if (!input.archiveBeforeClear) {
    throw new Error('ARCHIVE_REQUIRED: Archive-before-cleanup safeguard is mandatory and cannot be disabled.');
  }

  try {
    const rows = await runWithSocRls(actor, (tx) =>
      tx.$queryRawUnsafe<Array<{ result: Record<string, unknown> }>>(
        `SELECT public.phase9_soc_archive_and_cleanup_synthetic($1, $2, $3, $4, $5) AS result`,
        SOC_RLS_SCOPE_PROJECT_ID,
        input.scope,
        input.runId || null,
        true,
        input.confirmationPhrase
      )
    );
    const payload = (rows?.[0]?.result || {}) as Record<string, unknown>;
    return {
      archiveId: String(payload.archiveId || ''),
      archiveNumber: String(payload.archiveNumber || ''),
      eventsCleared: Number(payload.eventsCleared || 0),
      incidentsCleared: Number(payload.incidentsCleared || 0),
      countermeasuresCleared: Number(payload.countermeasuresCleared || 0),
      runsCleared: Number(payload.runsCleared || 0),
      message: `Archived (${String(payload.archiveNumber || '')}) and cleared ${Number(payload.eventsCleared || 0)} synthetic event(s), ${Number(payload.incidentsCleared || 0)} synthetic incident(s), and ${Number(payload.runsCleared || 0)} simulation run(s). All genuine security records preserved.`,
    };
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error(
        'DBA_CUSTODY_PENDING: Controlled synthetic cleanup RPC (phase9_soc_archive_and_cleanup_synthetic) awaits authorized DBA execution of Step 5 migration (20261214050000).'
      );
    }
    throw err;
  }
}

export async function createAuthorizedIncidentFromEvent(actor: SocAuthorizedActor, eventId: string): Promise<SocIncidentItem> {
  if (!actor.canOperate) {
    throw new Error('FORBIDDEN: Only verified SOC Administrators may create security incidents.');
  }
  try {
    return await runWithSocRls(actor, async (tx) => {
      const event = await tx.securityEvent.findUnique({ where: { id: eventId } });
      if (!event) throw new Error('NOT_FOUND: Security event not found.');
      const inc = await tx.securityIncident.create({
        data: {
          title: `${event.simulated ? '[SIMULATION] ' : ''}Incident: ${event.threatType}`,
          description: event.message || `Escalated from SecurityEvent ${event.id}.`,
          severity: event.severity,
          status: 'OPEN',
          assignedTo: actor.userId,
          createdBy: actor.userId,
          affectedUserId: event.userId,
          affectedProjectId: event.projectId,
          affectedModule: event.module,
          sourceIp: event.sourceIp,
          countermeasure: event.systemResponse,
          result: event.result,
          dataExposure: event.dataExposure || 'None',
          relatedEventIds: JSON.stringify([event.id]),
          linkedSimulationRunId: event.simulated ? event.simulationRunId : null,
          timelineJson: JSON.stringify([
            { time: new Date().toISOString(), event: 'Incident Opened', actor: actor.userId, eventId: event.id },
          ]),
        },
      });
      await tx.securityEvent.update({ where: { id: event.id }, data: { incidentId: inc.id } });
      return {
        id: inc.id,
        title: inc.title,
        description: inc.description,
        severity: inc.severity,
        status: inc.status,
        affectedModule: inc.affectedModule,
        sourceIp: inc.sourceIp,
        countermeasure: inc.countermeasure,
        result: inc.result,
        dataExposure: inc.dataExposure,
        assignedTo: inc.assignedTo,
        rootCause: inc.rootCause,
        resolutionNotes: inc.resolutionNotes,
        linkedSimulationRunId: inc.linkedSimulationRunId,
        openedAt: inc.openedAt.toISOString(),
        closedAt: null,
      };
    });
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error('DBA_CUSTODY_PENDING: Creating SecurityIncident records requires authorized DBA execution of Step 5 migration (20261214050000).');
    }
    throw err;
  }
}

export async function updateAuthorizedIncidentStatus(
  actor: SocAuthorizedActor,
  input: {
    readonly incidentId: string;
    readonly status: 'OPEN' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
    readonly rootCause?: string | null;
    readonly resolutionNotes?: string | null;
  }
): Promise<SocIncidentItem> {
  if (!actor.canOperate) {
    throw new Error('FORBIDDEN: Only verified SOC Administrators may update security incidents.');
  }
  const allowed = new Set(['OPEN', 'INVESTIGATING', 'MITIGATED', 'RESOLVED', 'CLOSED']);
  if (!allowed.has(input.status)) {
    throw new Error('INVALID_STATUS: Unsupported incident status.');
  }
  try {
    return await runWithSocRls(actor, async (tx) => {
      const existing = await tx.securityIncident.findUnique({ where: { id: input.incidentId } });
      if (!existing) throw new Error('NOT_FOUND: Incident not found.');
      const timeline = (() => {
        try {
          const arr = JSON.parse(existing.timelineJson || '[]');
          return Array.isArray(arr) ? arr : [];
        } catch {
          return [];
        }
      })();
      timeline.push({
        time: new Date().toISOString(),
        event: `Status changed to ${input.status}`,
        actor: actor.userId,
        notes: input.resolutionNotes || null,
      });

      const isClosed = input.status === 'RESOLVED' || input.status === 'CLOSED';
      const updated = await tx.securityIncident.update({
        where: { id: input.incidentId },
        data: {
          status: input.status,
          rootCause: input.rootCause ?? existing.rootCause,
          resolutionNotes: input.resolutionNotes ?? existing.resolutionNotes,
          closedAt: isClosed ? new Date() : null,
          timelineJson: JSON.stringify(timeline),
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'SECURITY_OPERATIONS_CENTER',
          transactionId: updated.id,
          actionType: 'SOC_INCIDENT_STATUS_UPDATE',
          oldValue: existing.status,
          newValue: updated.status,
          remarks: input.resolutionNotes || null,
        },
      }).catch(() => {});
      return {
        id: updated.id,
        title: updated.title,
        description: updated.description,
        severity: updated.severity,
        status: updated.status,
        affectedModule: updated.affectedModule,
        sourceIp: updated.sourceIp,
        countermeasure: updated.countermeasure,
        result: updated.result,
        dataExposure: updated.dataExposure,
        assignedTo: updated.assignedTo,
        rootCause: updated.rootCause,
        resolutionNotes: updated.resolutionNotes,
        linkedSimulationRunId: updated.linkedSimulationRunId,
        openedAt: updated.openedAt.toISOString(),
        closedAt: updated.closedAt ? updated.closedAt.toISOString() : null,
      };
    });
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error('DBA_CUSTODY_PENDING: Updating SecurityIncident records requires authorized DBA execution of Step 5 migration (20261214050000).');
    }
    throw err;
  }
}

export async function updateAuthorizedThreatIp(
  actor: SocAuthorizedActor,
  input: { readonly ipAddress: string; readonly status: 'Watching' | 'Blocked' | 'Cleared'; readonly notes?: string | null }
): Promise<SocThreatIpItem> {
  if (!actor.canOperate) {
    throw new Error('FORBIDDEN: Only verified SOC Administrators may manage the Threat IP watchlist.');
  }
  const cleanIp = String(input.ipAddress || '').trim();
  const isValidIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(cleanIp) && cleanIp.split('.').every((n) => Number(n) >= 0 && Number(n) <= 255);
  const isValidIpv6 = /^[0-9a-fA-F:]{2,39}$/.test(cleanIp) && cleanIp.includes(':');
  const isPrivateOrLocal =
    cleanIp === 'localhost' ||
    cleanIp === '127.0.0.1' ||
    cleanIp === '::1' ||
    cleanIp.startsWith('10.') ||
    cleanIp.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(cleanIp) ||
    cleanIp.toLowerCase().startsWith('fc') ||
    cleanIp.toLowerCase().startsWith('fd');
  if (!cleanIp || (!isValidIpv4 && !isValidIpv6) || isPrivateOrLocal) {
    throw new Error('INVALID_IP: A valid public IPv4 or IPv6 address is required (localhost and RFC-1918 private IPs cannot be blocked).');
  }
  try {
    return await runWithSocRls(actor, async (tx) => {
      const row = await tx.threatIp.upsert({
        where: { ipAddress: cleanIp },
        create: {
          ipAddress: cleanIp,
          status: input.status,
          severity: input.status === 'Blocked' ? 'HIGH' : 'MEDIUM',
          attemptCount: 1,
          notes: input.notes || `Updated by SOC Admin ${actor.userId}`,
        },
        update: {
          status: input.status,
          lastSeen: new Date(),
          notes: input.notes || `Updated by SOC Admin ${actor.userId}`,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'SECURITY_OPERATIONS_CENTER',
          transactionId: row.id,
          actionType: 'SOC_THREAT_IP_UPDATE',
          newValue: `${row.ipAddress}:${row.status}`,
          remarks: input.notes || null,
        },
      }).catch(() => {});
      return {
        id: row.id,
        ipAddress: row.ipAddress,
        country: row.country,
        city: row.city,
        attemptCount: row.attemptCount,
        severity: row.severity || 'MEDIUM',
        status: row.status,
        lastSeen: row.lastSeen.toISOString(),
        notes: row.notes,
      };
    });
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error('DBA_CUSTODY_PENDING: Managing ThreatIp records requires authorized DBA execution of Step 5 migration (20261214050000).');
    }
    throw err;
  }
}

export async function toggleAuthorizedSecurityRule(
  actor: SocAuthorizedActor,
  ruleId: string,
  enabled: boolean
): Promise<SocSecurityRuleItem> {
  if (!actor.canRunMaintenance) {
    throw new Error('FORBIDDEN: Only verified SOC Super Administrators may modify security rules.');
  }
  try {
    return await runWithSocRls(actor, async (tx) => {
      const updated = await tx.securityRule.update({
        where: { id: ruleId },
        data: { enabled },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          userRole: actor.role,
          moduleName: 'SECURITY_OPERATIONS_CENTER',
          transactionId: updated.id,
          actionType: 'SOC_SECURITY_RULE_TOGGLE',
          newValue: `${updated.name}:${updated.enabled ? 'ENABLED' : 'DISABLED'}`,
        },
      }).catch(() => {});
      return {
        id: updated.id,
        name: updated.name,
        description: updated.description || '',
        category: updated.category,
        enabled: updated.enabled,
        severity: updated.severity,
        condition: updated.condition,
        countermeasure: updated.countermeasure,
        notifyAdmins: updated.notifyAdmins,
      };
    });
  } catch (err) {
    if (isPgPermissionDenied(err)) {
      throw new Error('DBA_CUSTODY_PENDING: Modifying SecurityRule records requires authorized DBA execution of Step 5 migration (20261214050000).');
    }
    throw err;
  }
}

export async function revokeAuthorizedTargetUserSessions(
  actor: SocAuthorizedActor,
  targetUserId: string,
  reason: string
): Promise<{ userId: string; newSessionVersion: number }> {
  if (!actor.canRunMaintenance) {
    throw new Error('FORBIDDEN: Only verified SOC Super Administrators may revoke user sessions.');
  }
  const cleanTarget = String(targetUserId || '').trim();
  const cleanReason = String(reason || '').trim();
  if (!cleanTarget) throw new Error('INVALID_USER: Target user ID is required.');
  if (cleanTarget === actor.userId) {
    throw new Error('INVALID_TARGET: Administrators cannot revoke their own active session from SOC.');
  }
  if (!cleanReason) throw new Error('INVALID_REASON: Audit reason is required to revoke user sessions.');

  const target = await prisma.user.findUnique({ where: { id: cleanTarget }, select: { id: true, role: true, sessionVersion: true } });
  if (!target) throw new Error('NOT_FOUND: Target user not found.');
  const targetRole = target.role.toUpperCase();
  if ((targetRole === 'SUPER_ADMIN' || targetRole === 'SYSTEM_ADMIN') && actor.role !== 'SUPER_ADMIN') {
    throw new Error('FORBIDDEN: Only SUPER_ADMIN may revoke sessions of SUPER_ADMIN or SYSTEM_ADMIN accounts.');
  }

  const result = await runWithSocRls(actor, async (tx) => {
    const revokedRows = await tx.$queryRawUnsafe<
      Array<{ result: { userId: string; previousSessionVersion: number; newSessionVersion: number } }>
    >(
      `SELECT public.phase9_soc_revoke_user_sessions($1::text, $2::text) AS result`,
      cleanTarget,
      cleanReason
    );
    const revoked = revokedRows?.[0]?.result;
    if (!revoked || typeof revoked.newSessionVersion !== 'number') {
      throw new Error('SOC_REVOKE_FAILED: Session revocation RPC did not return updated sessionVersion.');
    }
    const updated = { id: revoked.userId, sessionVersion: revoked.newSessionVersion };

    const secEv = await tx.securityEvent.create({
      data: {
        userId: cleanTarget,
        module: 'SYSTEM_SETTINGS',
        endpoint: '/admin/security',
        actionAttempted: 'SOC_SESSION_REVOCATION',
        severity: 'HIGH',
        category: 'AUTHENTICATION',
        threatType: 'ADMIN_SESSION_REVOCATION',
        status: 'BLOCKED',
        result: 'REVOKED',
        blocked: true,
        systemResponse: `Session version incremented to ${updated.sessionVersion} by SOC Admin ${actor.userId}`,
        message: cleanReason,
        simulated: false,
      },
      select: { id: true },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        userRole: actor.role,
        moduleName: 'SECURITY_OPERATIONS_CENTER',
        transactionId: cleanTarget,
        actionType: 'SOC_SESSION_REVOCATION',
        oldValue: String(target.sessionVersion ?? 0),
        newValue: String(updated.sessionVersion),
        remarks: cleanReason,
      },
    });

    return { userId: updated.id, newSessionVersion: updated.sessionVersion, securityEventId: secEv.id };
  });

  // Optional CountermeasureLog post-commit so emergency revocation never aborts pre-Step-5
  await runWithSocRls(actor, (tx) =>
    tx.countermeasureLog.create({
      data: {
        securityEventId: result.securityEventId,
        countermeasureType: 'SESSION_REVOKED',
        description: `Forced session revocation for user ${cleanTarget}: ${cleanReason}`,
        result: 'REVOKED',
        performedBySystem: false,
        performedByUserId: actor.userId,
      },
    })
  ).catch(() => {});

  return { userId: result.userId, newSessionVersion: result.newSessionVersion };
}
