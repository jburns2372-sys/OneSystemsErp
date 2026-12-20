'use server';

import {
  clearAuthorizedSyntheticSimulations,
  requireSocSession,
  sanitizeSocError,
} from '@/lib/soc/socService';

export async function clearCurrentSimulationRun(
  runId: string,
  archiveBeforeClear: boolean = true,
  confirmationPhrase: string = ''
) {
  const actor = await requireSocSession('MAINTENANCE');
  try {
    const res = await clearAuthorizedSyntheticSimulations(actor, {
      scope: 'RUN',
      runId,
      archiveBeforeClear,
      confirmationPhrase,
    });
    return { success: true, ...res };
  } catch (err) {
    throw new Error(sanitizeSocError(err, 'Simulation run cleanup'));
  }
}

export async function clearAllSimulationData(
  archiveBeforeClear: boolean = true,
  confirmationPhrase: string = ''
) {
  const actor = await requireSocSession('MAINTENANCE');
  try {
    const res = await clearAuthorizedSyntheticSimulations(actor, {
      scope: 'ALL',
      runId: null,
      archiveBeforeClear,
      confirmationPhrase,
    });
    return { success: true, ...res };
  } catch (err) {
    throw new Error(sanitizeSocError(err, 'All simulation data cleanup'));
  }
}
