import { NextRequest, NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import {
  loadProjectAccomplishmentSnapshot,
  resolveAccomplishmentCapabilities,
} from '@/lib/accomplishments/unified-service';
import { buildAccomplishmentReportTable } from '@/lib/accomplishments/report-catalog';
import {
  exportCollectionReportToPdf,
  exportCollectionReportToXlsx,
} from '@/lib/collections/report-exporter';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized: active authenticated session required.' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const projectId = String(searchParams.get('projectId') || '').trim();
    const reportCode = String(searchParams.get('report') || 'SWA').trim().toUpperCase();
    const format = String(searchParams.get('format') || 'xlsx').trim().toLowerCase();

    if (!projectId) {
      return NextResponse.json({ error: 'projectId query parameter is required.' }, { status: 400 });
    }
    if (!['xlsx', 'pdf'].includes(format)) {
      return NextResponse.json({ error: 'format must be xlsx or pdf.' }, { status: 400 });
    }

    const scope = await resolveAuthoritativeProjectScope({ urlProjectId: projectId });
    const authorized =
      scope &&
      scope.authorizedProjects.some((p) => p.id === projectId);
    if (!authorized) {
      return NextResponse.json(
        { error: 'Forbidden: Cross-project export access denied.' },
        { status: 403 }
      );
    }

    const capabilities = await resolveAccomplishmentCapabilities(
      { userId: actor.userId, role: actor.role },
      projectId
    );

    if (reportCode === 'EVM' && !capabilities.canViewCostingAndEvm) {
      return NextResponse.json(
        { error: 'Forbidden: Cost-based Earned Value reports are restricted to authorized management/cost roles.' },
        { status: 403 }
      );
    }

    const snap = await loadProjectAccomplishmentSnapshot(
      { userId: actor.userId, role: actor.role, sessionVersion: actor.sessionVersion },
      projectId,
      capabilities
    );
    if (!snap) {
      return NextResponse.json({ error: 'Project not found or access denied.' }, { status: 403 });
    }

    const { spec, fileSlug } = buildAccomplishmentReportTable(
      snap,
      reportCode,
      actor.email || actor.userId
    );

    const safeSlug = fileSlug.replace(/[^A-Za-z0-9._-]/g, '_');

    if (format === 'pdf') {
      const pdfBuf = exportCollectionReportToPdf(spec);
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${safeSlug}.pdf"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const xlsxBuf = await exportCollectionReportToXlsx(spec);
    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${safeSlug}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Export failed';
    const status = /FORBIDDEN|UNAUTHORIZED|ACCESS_DENIED|OWNERSHIP|CROSS_PROJECT|UBOQ_PBAC|UBOQ_PROJECT_NOT_FOUND/i.test(msg) ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
