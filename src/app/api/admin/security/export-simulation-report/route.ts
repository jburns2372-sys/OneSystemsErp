import { NextResponse } from 'next/server';
import { loadSocWorkspace, requireSocSession, sanitizeSocError } from '@/lib/soc/socService';

export const dynamic = 'force-dynamic';

function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function GET() {
  try {
    const actor = await requireSocSession('VIEW');
    const ws = await loadSocWorkspace(actor, { includeSimulated: true, feedLimit: 10 });

    if (!ws.simulationStats.available) {
      return NextResponse.json(
        {
          error:
            ws.simulationStats.statusMessage ||
            'DBA_CUSTODY_PENDING: Simulation run export awaits Step 5 DBA migration (20261214050000).',
        },
        { status: 503 }
      );
    }

    const headers = [
      'Run ID',
      'Scenario Name',
      'Mode',
      'Environment',
      'Status',
      'Initiated By',
      'Start Time (UTC)',
      'Detection Score',
      'Response Score',
      'Evidence Score',
      'Final Score',
      'Overall Result',
    ];

    const rows = ws.simulationRuns.map((run) => [
      run.id,
      run.scenarioName,
      run.runMode,
      run.environment,
      run.status,
      run.initiatedBy || 'System',
      run.startedAt,
      run.detectionScore !== null ? run.detectionScore : 'N/A',
      run.responseScore !== null ? run.responseScore : 'N/A',
      run.evidenceScore !== null ? run.evidenceScore : 'N/A',
      run.finalScore !== null ? run.finalScore : 'N/A',
      run.overallResult || 'Pending',
    ]);

    const csvContent = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
    ].join('\n');

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="soc_simulation_report.csv"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const msg = sanitizeSocError(err, 'Simulation report export');
    const status = msg.startsWith('UNAUTHORIZED:') ? 401 : msg.startsWith('FORBIDDEN:') ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
