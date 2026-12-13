'use server';

import {
  clearAuthorizedSyntheticSimulations,
  createAuthorizedIncidentFromEvent,
  getAuthorizedEventDetails,
  loadSocWorkspace,
  requireSocSession,
  revokeAuthorizedTargetUserSessions,
  runAuthorizedSimulation,
  sanitizeSocError,
  toggleAuthorizedSecurityRule,
  updateAuthorizedIncidentStatus,
  updateAuthorizedThreatIp,
} from '@/lib/soc/socService';
import type { SocWorkspacePayload } from '@/lib/soc/types';

export async function checkSocAccess(): Promise<boolean> {
  try {
    await requireSocSession('VIEW');
    return true;
  } catch {
    return false;
  }
}

export async function getSocWorkspaceAction(includeSimulated: boolean = true): Promise<SocWorkspacePayload> {
  const actor = await requireSocSession('VIEW');
  return loadSocWorkspace(actor, { includeSimulated, feedLimit: 50 });
}

export async function getSocDashboardStats(includeSimulated: boolean = true) {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated, feedLimit: 1 });
  return {
    ...ws.stats,
    monitoringHealth: ws.monitoringHealth,
    healthSummary: ws.healthSummary,
    liveSourceCount: ws.liveSourceCount,
    totalSourceCount: ws.totalSourceCount,
    sources: ws.sources,
    generatedAt: ws.generatedAt,
  };
}

export async function getLiveThreatFeed(limit: number = 50, includeSimulated: boolean = true) {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated, feedLimit: limit });
  return ws.feed;
}

export async function getEventDetails(eventId: string) {
  const actor = await requireSocSession('VIEW');
  return getAuthorizedEventDetails(actor, eventId);
}

export async function getThreatMapData(includeSimulated: boolean = true) {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated, feedLimit: 100 });
  return ws.mapData;
}

export async function getCountermeasuresData() {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 10 });
  return ws.countermeasures;
}

export async function runSocSimulationAction(scenarioId: string): Promise<
  | { success: true; runId: string; message: string }
  | { success: false; error: string }
> {
  try {
    const actor = await requireSocSession('OPERATE');
    const result = await runAuthorizedSimulation(actor, scenarioId, 'EVENT_ONLY');
    return { success: true as const, runId: result.runId, message: result.message };
  } catch (err) {
    return { success: false as const, error: sanitizeSocError(err, 'Simulation execution') };
  }
}

export async function clearSocSimulationsAction(input: {
  scope: 'RUN' | 'ALL';
  runId?: string | null;
  archiveBeforeClear: boolean;
  confirmationPhrase: string;
}): Promise<
  | {
      success: true;
      archiveId: string;
      archiveNumber: string;
      eventsCleared: number;
      incidentsCleared: number;
      countermeasuresCleared: number;
      runsCleared: number;
      message: string;
    }
  | { success: false; error: string }
> {
  try {
    const actor = await requireSocSession('MAINTENANCE');
    const result = await clearAuthorizedSyntheticSimulations(actor, input);
    return { success: true as const, ...result };
  } catch (err) {
    return { success: false as const, error: sanitizeSocError(err, 'Synthetic simulation cleanup') };
  }
}

export async function createIncidentFromEventAction(eventId: string) {
  try {
    const actor = await requireSocSession('OPERATE');
    const incident = await createAuthorizedIncidentFromEvent(actor, eventId);
    return { success: true, incident };
  } catch (err) {
    return { success: false, error: sanitizeSocError(err, 'Incident creation') };
  }
}

export async function updateIncidentStatusAction(input: {
  incidentId: string;
  status: 'OPEN' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
  rootCause?: string | null;
  resolutionNotes?: string | null;
}) {
  try {
    const actor = await requireSocSession('OPERATE');
    const incident = await updateAuthorizedIncidentStatus(actor, input);
    return { success: true, incident };
  } catch (err) {
    return { success: false, error: sanitizeSocError(err, 'Incident status update') };
  }
}

export async function updateThreatIpAction(input: {
  ipAddress: string;
  status: 'Watching' | 'Blocked' | 'Cleared';
  notes?: string | null;
}) {
  try {
    const actor = await requireSocSession('OPERATE');
    const threatIp = await updateAuthorizedThreatIp(actor, input);
    return { success: true, threatIp };
  } catch (err) {
    return { success: false, error: sanitizeSocError(err, 'Threat IP update') };
  }
}

export async function toggleSecurityRuleAction(ruleId: string, enabled: boolean) {
  try {
    const actor = await requireSocSession('MAINTENANCE');
    const rule = await toggleAuthorizedSecurityRule(actor, ruleId, enabled);
    return { success: true, rule };
  } catch (err) {
    return { success: false, error: sanitizeSocError(err, 'Security rule update') };
  }
}

export async function revokeUserSessionsAction(
  targetUserId: string,
  reason: string
): Promise<
  | { success: true; userId: string; newSessionVersion: number }
  | { success: false; error: string }
> {
  try {
    const actor = await requireSocSession('MAINTENANCE');
    const res = await revokeAuthorizedTargetUserSessions(actor, targetUserId, reason);
    return { success: true as const, ...res };
  } catch (err) {
    return { success: false as const, error: sanitizeSocError(err, 'Session revocation') };
  }
}
