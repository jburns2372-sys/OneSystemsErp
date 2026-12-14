import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyApiSession } from '@/lib/dal/auth';
import { checkUserAccess } from '@/lib/accessControl';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { computeLiveWorkingScheduleForProject } from '@/lib/scheduling/live-schedule-engine';
import { studyProjectDocumentsForScheduling } from '@/lib/scheduling/document-intelligence-study';
import {
  buildSchedulingReport,
  exportSchedulingReportToXlsx,
  SCHEDULING_REPORT_CATALOG,
} from '@/lib/scheduling/report-generator';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const session = await verifyApiSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id: projectId } = await context.params;

  try {
    return await withUboqRlsContext(
      { userId: session.id, sessionVersion: session.sessionVersion, projectId },
      async () => {
        const access = await checkUserAccess(session.id, projectId, 'Scheduling', 'VIEW');
        if (!access.allowed) {
          return NextResponse.json({ error: access.denialReason || 'Access Denied' }, { status: 403 });
        }

        const url = new URL(req.url);
        const reportId = url.searchParams.get('reportId') || 'consolidated-performance-report';
        const format = (url.searchParams.get('format') || 'json').toLowerCase();
        const scheduleId = url.searchParams.get('scheduleId') || undefined;

        const [study, live] = await Promise.all([
          studyProjectDocumentsForScheduling(prisma, projectId),
          computeLiveWorkingScheduleForProject(prisma, projectId, scheduleId),
        ]);

        if (!live) {
          return NextResponse.json(
            { error: 'No project schedule available yet. Generate a Project Master Schedule first.', catalog: SCHEDULING_REPORT_CATALOG },
            { status: 404 }
          );
        }

        const report = buildSchedulingReport(reportId, live, study);

        if (format === 'xlsx') {
          const buf = await exportSchedulingReportToXlsx(report);
          const safeFile = `${study.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}_${report.reportId}.xlsx`;
          return new NextResponse(new Uint8Array(buf), {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="${safeFile}"`,
              'Cache-Control': 'no-store',
            },
          });
        }

        return NextResponse.json({
          success: true,
          catalog: SCHEDULING_REPORT_CATALOG,
          report,
        });
      }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to generate scheduling report' }, { status: 500 });
  }
}
