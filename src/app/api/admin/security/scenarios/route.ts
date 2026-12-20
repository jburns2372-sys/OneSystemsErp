import { NextResponse } from 'next/server';
import { loadSocWorkspace, requireSocSession, sanitizeSocError } from '@/lib/soc/socService';

export const dynamic = 'force-dynamic';

function mapSocStatus(msg: string): number {
  if (msg.startsWith('UNAUTHORIZED:')) return 401;
  if (msg.startsWith('FORBIDDEN:')) return 403;
  if (msg.startsWith('DBA_CUSTODY_PENDING:')) return 503;
  return 500;
}

export async function GET() {
  try {
    const actor = await requireSocSession('VIEW');
    const ws = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 1 });
    const scenarioSource = ws.sources.find((s) => s.key === 'SecuritySimulationScenario');
    return NextResponse.json({
      scenarios: ws.scenarios,
      sourceStatus: scenarioSource?.status ?? 'DB_ERROR',
      sourceMessage: scenarioSource?.message ?? null,
    });
  } catch (err) {
    const msg = sanitizeSocError(err, 'Simulation scenarios');
    return NextResponse.json({ error: msg }, { status: mapSocStatus(msg) });
  }
}
