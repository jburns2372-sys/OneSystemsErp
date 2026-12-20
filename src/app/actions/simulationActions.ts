'use server';

import {
  loadSocWorkspace,
  requireSocSession,
  runAuthorizedSimulation,
  sanitizeSocError,
} from '@/lib/soc/socService';

export async function runSimulationScenario(scenarioId: string, mode: 'EVENT_ONLY' | 'CONTROLLED_NEGATIVE' | 'CAMPAIGN' = 'EVENT_ONLY') {
  const actor = await requireSocSession('OPERATE');
  try {
    return await runAuthorizedSimulation(actor, scenarioId, mode);
  } catch (err) {
    throw new Error(sanitizeSocError(err, 'Simulation execution'));
  }
}

export async function getSimulationScenarios() {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 1 });
  return ws.scenarios;
}

export async function getSimulationStats() {
  const actor = await requireSocSession('VIEW');
  const ws = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 1 });
  return ws.simulationStats;
}
