import { NextResponse } from 'next/server';
import { requireSocSession, runAuthorizedSimulation, sanitizeSocError } from '@/lib/soc/socService';

export const dynamic = 'force-dynamic';

function mapSocStatus(msg: string): number {
  if (msg.startsWith('UNAUTHORIZED:')) return 401;
  if (msg.startsWith('FORBIDDEN:')) return 403;
  if (msg.startsWith('INVALID_') || msg.startsWith('NOT_FOUND:')) return 400;
  if (msg.startsWith('DBA_CUSTODY_PENDING:')) return 503;
  return 500;
}

export async function POST(req: Request) {
  try {
    const actor = await requireSocSession('OPERATE');
    const body = await req.json().catch(() => ({}));
    const scenarioId = String(body?.scenarioId || '').trim();
    const mode = (body?.mode || 'EVENT_ONLY') as 'EVENT_ONLY' | 'CONTROLLED_NEGATIVE' | 'CAMPAIGN';

    if (!scenarioId) {
      return NextResponse.json({ error: 'INVALID_SCENARIO: scenarioId is required.' }, { status: 400 });
    }

    const result = await runAuthorizedSimulation(actor, scenarioId, mode);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const msg = sanitizeSocError(err, 'Simulation execution');
    return NextResponse.json({ success: false, error: msg }, { status: mapSocStatus(msg) });
  }
}
