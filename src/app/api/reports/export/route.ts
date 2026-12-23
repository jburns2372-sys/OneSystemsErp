import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getUserPermissions } from '@/lib/permissions';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { getFinancialReport, getInventoryReport } from '@/app/actions/reportActions';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const group = String(req.nextUrl.searchParams.get('group') || 'financial').trim().toLowerCase();
    const [permissions, scope] = await Promise.all([
      getUserPermissions(actor.userId).catch(() => ({} as Record<string, any>)),
      resolveAuthoritativeProjectScope(),
    ]);
    const isAdmin = Boolean((permissions as Record<string, any>)?.IS_ADMIN);
    const manilaTimestamp = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'OneSystemsERP';
    wb.created = new Date();

    const addMetaHeader = (ws: ExcelJS.Worksheet, title: string) => {
      ws.addRow([title]).font = { bold: true, size: 14 };
      ws.addRow([`Scope: ${scope.scopeLabel} (${scope.activeProjectId ? 'Project' : 'Portfolio'})`]);
      ws.addRow([`Generated (Asia/Manila): ${manilaTimestamp} | Currency: PHP`]);
      ws.addRow([]);
    };

    if (group === 'operational') {
      const rows = (await getInventoryReport().catch(() => [])) as any[];
      const ws = wb.addWorksheet('Inventory Valuation');
      addMetaHeader(ws, 'OneSystemsERP — Operational Inventory Valuation Report');
      const header = ws.addRow(['Project', 'Item Code', 'Description', 'UOM', 'Delivered', 'Issued/Consumed', 'On Hand', 'Unit Cost (PHP)', 'Total Value (PHP)']);
      header.font = { bold: true };
      let totalVal = 0;
      for (const r of rows) {
        totalVal += Number(r.totalValue || 0);
        ws.addRow([
          r.projectName || '',
          r.itemCode || '',
          r.description || '',
          r.unit || '',
          Number(r.deliveredQty || 0),
          Number(r.consumedQty || 0),
          Number(r.quantityOnHand || 0),
          Number(r.unitCost || 0),
          Number(r.totalValue || 0),
        ]);
      }
      const tot = ws.addRow(['TOTAL', '', '', 'Mixed UOMs', '', '', '', '', totalVal]);
      tot.font = { bold: true };
      ws.columns.forEach((col) => { col.width = 20; });
    } else if (group === 'compliance') {
      if (!isAdmin) {
        return NextResponse.json({ error: 'Forbidden: Administrator authority required for Compliance export.' }, { status: 403 });
      }
      const users = await prisma.user.findMany({
        select: { name: true, email: true, role: true, status: true, department: true, lastLoginAt: true },
        orderBy: { name: 'asc' },
      });
      const ws = wb.addWorksheet('User Directory');
      addMetaHeader(ws, 'OneSystemsERP — Compliance User Directory (No Secrets Exported)');
      const header = ws.addRow(['Name', 'Email', 'Role', 'Status', 'Department', 'Last Login']);
      header.font = { bold: true };
      for (const u of users) {
        ws.addRow([
          u.name || '',
          u.email || '',
          u.role || '',
          u.status || 'ACTIVE',
          u.department || '',
          u.lastLoginAt ? u.lastLoginAt.toISOString() : '',
        ]);
      }
      ws.columns.forEach((col) => { col.width = 24; });
    } else {
      // Financial / Executive / Progress / Resource default to reconciled Financial Overview
      const fin = await getFinancialReport().catch(() => ({ projectFinancials: [], globalOutstandingPayables: 0 }));
      const rows: any[] = Array.isArray(fin?.projectFinancials) ? fin.projectFinancials : [];
      const ws = wb.addWorksheet('Financial Overview');
      addMetaHeader(ws, 'OneSystemsERP — Reconciled Financial Overview Report');
      const header = ws.addRow([
        'Project',
        'Status',
        'Original Contract (PHP)',
        'Approved VOs (PHP)',
        'Revised Contract (PHP)',
        'Approved Cost Target (PHP)',
        'Actual Cost Accrual (PHP)',
        'Delivered Ledger Basis (PHP)',
        'Gross Billed (PHP)',
        'Retention Held (PHP)',
        'Withholding Tax (PHP)',
        'Net Billed (PHP)',
        'Total Collected (PHP)',
        'Net Collectible Receivables (PHP)',
        'Subcontract Payables (PHP)',
        'Total Liabilities (PHP)',
      ]);
      header.font = { bold: true };
      for (const r of rows) {
        ws.addRow([
          r.projectName || '',
          r.status || '',
          Number(r.originalContract ?? r.budget ?? 0),
          Number(r.approvedVariations ?? 0),
          Number(r.revisedContract ?? r.budget ?? 0),
          r.approvedCostTarget != null ? Number(r.approvedCostTarget) : '',
          Number(r.actualCostConsumedAccrual ?? r.expenses ?? 0),
          Number(r.deliveredLedgerTotal ?? 0),
          Number(r.totalBilled ?? 0),
          Number(r.totalRetentionHeld ?? 0),
          Number(r.totalWithholdingTax ?? 0),
          Number(r.totalNetBilled ?? r.totalBilled ?? 0),
          Number(r.totalCollected ?? 0),
          Number(r.receivables ?? 0),
          Number(r.subcontractPayables ?? 0),
          Number(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0),
        ]);
      }
      const tot = ws.addRow([
        'TOTALS',
        '',
        rows.reduce((s, r) => s + Number(r.originalContract ?? r.budget ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.approvedVariations ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.revisedContract ?? r.budget ?? 0), 0),
        '',
        rows.reduce((s, r) => s + Number(r.actualCostConsumedAccrual ?? r.expenses ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.deliveredLedgerTotal ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalBilled ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalRetentionHeld ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalWithholdingTax ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalNetBilled ?? r.totalBilled ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalCollected ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.receivables ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.subcontractPayables ?? 0), 0),
        rows.reduce((s, r) => s + Number(r.totalOutstandingLiabilities ?? r.subcontractPayables ?? 0), 0),
      ]);
      tot.font = { bold: true };
      ws.columns.forEach((col) => { col.width = 22; });
    }

    const buffer = await wb.xlsx.writeBuffer();
    const safeGroup = ['financial', 'operational', 'compliance'].includes(group) ? group : 'financial';
    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="OneSystemsERP_${safeGroup}_report.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.error('[reports/export] error:', err?.message || err);
    return NextResponse.json({ error: 'Failed to generate Excel export' }, { status: 500 });
  }
}
