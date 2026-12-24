import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { loadCollectionsWorkspace } from '@/services/collectionService';
import {
  buildCollectionReportTable,
  exportCollectionReportToPdf,
  exportCollectionReportToXlsx,
} from '@/lib/collections/report-exporter';
import type { CollectionsReportKey } from '@/lib/collections/types';

export const dynamic = 'force-dynamic';

const VALID_REPORT_KEYS = new Set<CollectionsReportKey>([
  'BILLING_COLLECTION_STATEMENT',
  'STATEMENT_OF_ACCOUNTS',
  'AR_AGING',
  'COLLECTION_FORECAST_CASHFLOW',
  'WITHHOLDING_TAX_BIR_2307',
  'RETENTION_REGISTER',
  'ADVANCE_RECOUPMENT',
  'CONSOLIDATED_PROJECT_COLLECTIONS',
]);

export async function GET(request: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'UNAUTHORIZED: Active user session required.' }, { status: 401 });
    }
    const { searchParams } = new URL(request.url);
    const rawReport = (searchParams.get('report') || 'CONSOLIDATED_PROJECT_COLLECTIONS').toUpperCase() as CollectionsReportKey;
    const reportKey: CollectionsReportKey = VALID_REPORT_KEYS.has(rawReport)
      ? rawReport
      : 'CONSOLIDATED_PROJECT_COLLECTIONS';
    const format = (searchParams.get('format') || 'xlsx').toLowerCase();
    const scopeParam = (searchParams.get('scope') || '').toUpperCase();
    const projectId = searchParams.get('projectId');
    const cookieStore = await cookies();
    const cookieProjectId = cookieStore.get('activeProjectId')?.value || null;
    const cookieCompanyId = cookieStore.get('activeCompanyId')?.value || null;

    const workspace = await loadCollectionsWorkspace(
      {
        userId: actor.userId,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
        activeProjectId: cookieProjectId,
        activeCompanyId: cookieCompanyId,
      },
      {
        projectId,
        scope: scopeParam === 'COMPANY' ? 'COMPANY' : scopeParam === 'PROJECT' ? 'PROJECT' : undefined,
      }
    );

    const spec = buildCollectionReportTable(workspace, reportKey, {
      from: searchParams.get('from'),
      to: searchParams.get('to'),
      billingType: searchParams.get('billingType'),
      status: searchParams.get('status'),
      client: searchParams.get('client'),
    });

    const fileBase = `OneSystemsERP_${reportKey.toLowerCase()}_${new Date().toISOString().slice(0, 10)}`;

    if (format === 'pdf') {
      const pdfBuf = exportCollectionReportToPdf(spec);
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${fileBase}.pdf"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const xlsxBuf = await exportCollectionReportToXlsx(spec);
    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileBase}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to export Project Collections report.';
    const status = message.toUpperCase().includes('FORBIDDEN') ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
