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
    return NextResponse.json({
      ...ws.simulationStats,
      monitoringHealth: ws.monitoringHealth,
      generatedAt: ws.generatedAt,
    });
  } catch (err) {
    const msg = sanitizeSocError(err, 'Simulation statistics');
    return NextResponse.json({ error: msg }, { status: mapSocStatus(msg) });
  }
}
