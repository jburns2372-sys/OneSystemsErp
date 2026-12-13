import ExcelJS from 'exceljs';
import type { CollectionsReportKey, CollectionsWorkspacePayload } from './types';

export interface CollectionReportTableSpec {
  readonly key: CollectionsReportKey;
  readonly title: string;
  readonly subtitle: string;
  readonly columns: ReadonlyArray<{ readonly label: string; readonly align?: 'left' | 'right' }>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly totalsRow?: ReadonlyArray<string>;
  readonly disclaimer: string;
}

function fmtPhp(value: number): string {
  return `PHP ${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildCollectionReportTable(
  workspace: CollectionsWorkspacePayload,
  reportKey: CollectionsReportKey,
  filters?: {
    readonly from?: string | null;
    readonly to?: string | null;
    readonly billingType?: string | null;
    readonly status?: string | null;
    readonly client?: string | null;
  }
): CollectionReportTableSpec {
  const fromDate = filters?.from?.trim() || null;
  const toDate = filters?.to?.trim() || null;
  const billingTypeFilter = filters?.billingType?.trim().toUpperCase() || null;
  const statusFilter = filters?.status?.trim().toUpperCase() || null;
  const clientFilter = filters?.client?.trim().toLowerCase() || null;

  const filteredBillings = workspace.billings.filter((b) => {
    if (fromDate && b.billingDate < fromDate) return false;
    if (toDate && b.billingDate > toDate) return false;
    if (billingTypeFilter && billingTypeFilter !== 'ALL' && b.billingType !== billingTypeFilter) return false;
    if (statusFilter && statusFilter !== 'ALL' && b.collectionStatus !== statusFilter && b.billingStatus !== statusFilter) {
      return false;
    }
    if (clientFilter && !b.client.toLowerCase().includes(clientFilter)) return false;
    return true;
  });

  const scopeLabel =
    workspace.scope === 'COMPANY'
      ? `Company-Wide Authorized Portfolio (${workspace.projects.length} projects)`
      : `Project: ${workspace.projects[0]?.name || workspace.selectedProjectId || 'Selected Project'}`;

  const baseDisclaimer =
    'Internal OneSystemsERP financial schedule reconciled from authoritative posted transactions. Tax schedules require Finance review before official BIR submission.';

  switch (reportKey) {
    case 'BILLING_COLLECTION_STATEMENT': {
      // Only include approved/settled non-cancelled billings in authoritative statement totals
      const approvedRows = filteredBillings.filter((b) =>
        ['APPROVED', 'APPROVED_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(b.billingStatus)
      );
      const totGross = approvedRows.reduce((s, b) => s + b.grossApprovedBilling, 0);
      const totDed = approvedRows.reduce((s, b) => s + b.totalDeductions, 0);
      const totNet = approvedRows.reduce((s, b) => s + b.netCollectibleAmount, 0);
      const totCash = approvedRows.reduce((s, b) => s + b.actualCashCollected, 0);
      const totBal = approvedRows.reduce((s, b) => s + b.outstandingRegularBalance, 0);
      return {
        key: reportKey,
        title: 'Project Billing and Collection Statement',
        subtitle: scopeLabel,
        columns: [
          { label: 'Project' },
          { label: 'Billing Ref' },
          { label: 'Type' },
          { label: 'Billing Date' },
          { label: 'Gross Approved', align: 'right' },
          { label: 'Deductions', align: 'right' },
          { label: 'Net Collectible', align: 'right' },
          { label: 'Cash Collected', align: 'right' },
          { label: 'Balance', align: 'right' },
          { label: 'Status' },
        ],
        rows: approvedRows.map((b) => [
          b.projectName,
          b.billingNumber,
          b.billingType,
          b.billingDate,
          fmtPhp(b.grossApprovedBilling),
          fmtPhp(b.totalDeductions),
          fmtPhp(b.netCollectibleAmount),
          fmtPhp(b.actualCashCollected),
          fmtPhp(b.outstandingRegularBalance),
          b.collectionStatus,
        ]),
        totalsRow: [
          'TOTAL',
          `${approvedRows.length} billing(s)`,
          '',
          '',
          fmtPhp(totGross),
          fmtPhp(totDed),
          fmtPhp(totNet),
          fmtPhp(totCash),
          fmtPhp(totBal),
          '',
        ],
        disclaimer: baseDisclaimer,
      };
    }

    case 'STATEMENT_OF_ACCOUNTS': {
      const openRows = filteredBillings.filter((b) => b.outstandingRegularBalance > 0.009 || b.billingStatus === 'PAID');
      const totNet = openRows.reduce((s, b) => s + b.netCollectibleAmount, 0);
      const totCash = openRows.reduce((s, b) => s + b.actualCashCollected, 0);
      const totBal = openRows.reduce((s, b) => s + b.outstandingRegularBalance, 0);
      return {
        key: reportKey,
        title: 'Statement of Accounts (Client Receivables)',
        subtitle: scopeLabel,
        columns: [
          { label: 'Client / Agency' },
          { label: 'Project' },
          { label: 'Billing Ref' },
          { label: 'Due Date' },
          { label: 'Net Collectible', align: 'right' },
          { label: 'Cash Received', align: 'right' },
          { label: 'Amount Due', align: 'right' },
          { label: 'Days Past Due', align: 'right' },
        ],
        rows: openRows.map((b) => [
          b.client,
          b.projectName,
          b.billingNumber,
          b.dueDate,
          fmtPhp(b.netCollectibleAmount),
          fmtPhp(b.actualCashCollected),
          fmtPhp(b.outstandingRegularBalance),
          String(b.daysPastDue),
        ]),
        totalsRow: ['TOTAL', '', `${openRows.length} item(s)`, '', fmtPhp(totNet), fmtPhp(totCash), fmtPhp(totBal), ''],
        disclaimer: baseDisclaimer,
      };
    }

    case 'AR_AGING': {
      // Exclude RETENTION_RELEASE so AR Aging reconciles 100% with overview.outstandingRegularReceivable; compute filtered totals dynamically
      const openRows = filteredBillings.filter(
        (b) => b.billingType !== 'RETENTION_RELEASE' && b.outstandingRegularBalance > 0.009
      );
      const fCur = openRows.filter((b) => b.agingBucket === 'CURRENT').reduce((s, b) => s + b.outstandingRegularBalance, 0);
      const f1 = openRows.filter((b) => b.agingBucket === '1_30').reduce((s, b) => s + b.outstandingRegularBalance, 0);
      const f31 = openRows.filter((b) => b.agingBucket === '31_60').reduce((s, b) => s + b.outstandingRegularBalance, 0);
      const f61 = openRows.filter((b) => b.agingBucket === '61_90').reduce((s, b) => s + b.outstandingRegularBalance, 0);
      const f90 = openRows.filter((b) => b.agingBucket === 'OVER_90').reduce((s, b) => s + b.outstandingRegularBalance, 0);
      return {
        key: reportKey,
        title: 'Accounts Receivable Aging Report',
        subtitle: scopeLabel,
        columns: [
          { label: 'Project' },
          { label: 'Client / Agency' },
          { label: 'Billing Ref' },
          { label: 'Due Date' },
          { label: 'Current', align: 'right' },
          { label: '1-30 Days', align: 'right' },
          { label: '31-60 Days', align: 'right' },
          { label: '61-90 Days', align: 'right' },
          { label: '90+ Days', align: 'right' },
        ],
        rows: openRows.map((b) => [
          b.projectName,
          b.client,
          b.billingNumber,
          b.dueDate,
          fmtPhp(b.agingBucket === 'CURRENT' ? b.outstandingRegularBalance : 0),
          fmtPhp(b.agingBucket === '1_30' ? b.outstandingRegularBalance : 0),
          fmtPhp(b.agingBucket === '31_60' ? b.outstandingRegularBalance : 0),
          fmtPhp(b.agingBucket === '61_90' ? b.outstandingRegularBalance : 0),
          fmtPhp(b.agingBucket === 'OVER_90' ? b.outstandingRegularBalance : 0),
        ]),
        totalsRow: [
          'TOTAL AR AGING',
          '',
          `${openRows.length} open`,
          '',
          fmtPhp(fCur),
          fmtPhp(f1),
          fmtPhp(f31),
          fmtPhp(f61),
          fmtPhp(f90),
        ],
        disclaimer: baseDisclaimer,
      };
    }

    case 'COLLECTION_FORECAST_CASHFLOW': {
      const totExp = workspace.cashFlowForecast.reduce((s, r) => s + r.expectedCollections, 0);
      const totAct = workspace.cashFlowForecast.reduce((s, r) => s + r.actualCashCollected, 0);
      return {
        key: reportKey,
        title: 'Collection Forecast and Cash Flow Report',
        subtitle: scopeLabel,
        columns: [
          { label: 'Period (YYYY-MM)' },
          { label: 'Open Billings Count', align: 'right' },
          { label: 'Expected Collections', align: 'right' },
          { label: 'Actual Cash Collected', align: 'right' },
          { label: 'Net Period Cash Variance', align: 'right' },
        ],
        rows: workspace.cashFlowForecast.map((r) => [
          r.periodMonth,
          String(r.billingsCount),
          fmtPhp(r.expectedCollections),
          fmtPhp(r.actualCashCollected),
          fmtPhp(r.actualCashCollected - r.expectedCollections),
        ]),
        totalsRow: ['TOTAL', '', fmtPhp(totExp), fmtPhp(totAct), fmtPhp(totAct - totExp)],
        disclaimer: baseDisclaimer,
      };
    }

    case 'WITHHOLDING_TAX_BIR_2307': {
      const certRows = workspace.certificates.map((c) => [
        c.certificateRef,
        c.withholdingAgent,
        c.payorTin,
        `${c.taxableMonthOrQuarter} ${c.taxableYear}`,
        fmtPhp(c.ewtAmount),
        fmtPhp(c.vatWithheldAmount),
        fmtPhp(c.totalTaxWithheld),
        c.verificationStatus,
        fmtPhp(c.remainingCredit),
      ]);
      const missingRows = workspace.missingCertificateBillings.map((m) => [
        `MISSING (${m.billingNumber})`,
        m.client,
        '-',
        m.billingDate,
        fmtPhp(m.ewtWithheld),
        fmtPhp(m.vatWithheld),
        fmtPhp(m.missingCertificateAmount),
        'PENDING_CERT',
        fmtPhp(0),
      ]);
      return {
        key: reportKey,
        title: 'Withholding Tax and BIR Form 2307 Register (Incl. Missing Certificates)',
        subtitle: scopeLabel,
        columns: [
          { label: 'Certificate Ref / Billing' },
          { label: 'Withholding Agent' },
          { label: 'Payor TIN' },
          { label: 'Tax Period' },
          { label: 'EWT (Income Tax)', align: 'right' },
          { label: 'Creditable VAT', align: 'right' },
          { label: 'Total Withheld', align: 'right' },
          { label: 'Status' },
          { label: 'Remaining Credit', align: 'right' },
        ],
        rows: [...certRows, ...missingRows],
        totalsRow: [
          'SUMMARY',
          `${workspace.certificates.length} cert(s), ${workspace.missingCertificateBillings.length} missing`,
          '',
          '',
          fmtPhp(workspace.overview.creditableIncomeTaxWithheld),
          fmtPhp(workspace.overview.creditableVatWithheld),
          fmtPhp(workspace.overview.totalWithholdingTaxes),
          `Verified: ${fmtPhp(workspace.overview.verifiedTaxCredits)}`,
          fmtPhp(workspace.overview.remainingAvailableTaxCredits),
        ],
        disclaimer: baseDisclaimer,
      };
    }

    case 'RETENTION_REGISTER': {
      return {
        key: reportKey,
        title: 'Retention Register and Release Schedule',
        subtitle: scopeLabel,
        columns: [
          { label: 'Project' },
          { label: 'Client / Agency' },
          { label: 'Billing Ref' },
          { label: 'Billing Date' },
          { label: 'Retention Deducted', align: 'right' },
          { label: 'Released & Collected', align: 'right' },
          { label: 'Release Condition' },
          { label: 'Status' },
        ],
        rows: workspace.retentionRegister.entries.map((r) => [
          r.projectName,
          r.client,
          r.billingNumber,
          r.billingDate,
          fmtPhp(r.retentionDeducted),
          fmtPhp(r.retentionReleasedCollected),
          r.releaseCondition || '-',
          r.status,
        ]),
        totalsRow: [
          'TOTAL RETENTION',
          '',
          `${workspace.retentionRegister.entries.length} billing(s)`,
          '',
          fmtPhp(workspace.retentionRegister.totalRetentionDeducted),
          fmtPhp(workspace.retentionRegister.totalRetentionReleasedCollected),
          `Outstanding Balance: ${fmtPhp(workspace.retentionRegister.outstandingRetentionBalance)}`,
          '',
        ],
        disclaimer: baseDisclaimer,
      };
    }

    case 'ADVANCE_RECOUPMENT': {
      const advRows = workspace.advanceRegister.advanceBillings.map((a) => [
        'ADVANCE',
        a.projectName,
        a.billingNumber,
        a.billingDate,
        fmtPhp(a.grossAdvanceAmount),
        fmtPhp(a.actualAdvanceCollected),
        fmtPhp(0),
        a.billingStatus,
      ]);
      const recRows = workspace.advanceRegister.recoupments.map((r) => [
        'RECOUPMENT',
        r.projectName,
        r.billingNumber,
        r.billingDate,
        fmtPhp(0),
        fmtPhp(0),
        fmtPhp(r.recoupmentAmount),
        'RECOUPED',
      ]);
      return {
        key: reportKey,
        title: 'Downpayment and Advance Recoupment Report',
        subtitle: scopeLabel,
        columns: [
          { label: 'Movement' },
          { label: 'Project' },
          { label: 'Billing Ref' },
          { label: 'Date' },
          { label: 'Authorized Advance', align: 'right' },
          { label: 'Advance Collected', align: 'right' },
          { label: 'Advance Recouped', align: 'right' },
          { label: 'Status' },
        ],
        rows: [...advRows, ...recRows],
        totalsRow: [
          'NET UNRECOUPED',
          '',
          '',
          '',
          fmtPhp(workspace.advanceRegister.totalContractualAdvancesAuthorized),
          fmtPhp(workspace.advanceRegister.totalAdvancesCollected),
          fmtPhp(workspace.advanceRegister.totalAdvanceRecouped),
          fmtPhp(workspace.advanceRegister.remainingUnrecoupedBalance),
        ],
        disclaimer: baseDisclaimer,
      };
    }

    case 'CONSOLIDATED_PROJECT_COLLECTIONS':
    default: {
      const ov = workspace.overview;
      const summaryRows: ReadonlyArray<ReadonlyArray<string>> = [
        ['Original Contract Amount', fmtPhp(ov.originalContractAmount)],
        ['Approved Variation Orders', fmtPhp(ov.approvedVariationOrders)],
        ['Revised Contract Amount', fmtPhp(ov.revisedContractAmount)],
        ['Total Approved Progress/VO/Final Billings (Gross)', fmtPhp(ov.totalApprovedProgressBillings)],
        ['Remaining Unbilled Contract Value', fmtPhp(ov.remainingUnbilledContractValue)],
        ['Total Downpayments & Advances Received', fmtPhp(ov.totalDownpaymentsAndAdvancesReceived)],
        ['Total Advance Recouped', fmtPhp(ov.totalAdvanceRecouped)],
        ['Remaining Unrecouped Advances', fmtPhp(ov.remainingUnrecoupedAdvances)],
        ['Total Actual Cash Collections (Posted)', fmtPhp(ov.totalActualCashCollections)],
        ['Outstanding Regular Accounts Receivable', fmtPhp(ov.outstandingRegularReceivable)],
        ['Outstanding Retention Receivables', fmtPhp(ov.outstandingRetentionReceivable)],
        ['Creditable Income Tax Withheld (EWT)', fmtPhp(ov.creditableIncomeTaxWithheld)],
        ['Creditable VAT Withheld', fmtPhp(ov.creditableVatWithheld)],
        ['Verified Tax Credits (BIR Form 2307)', fmtPhp(ov.verifiedTaxCredits)],
        ['Pending Withholding Tax Certificates', fmtPhp(ov.pendingWithholdingTaxCertificates)],
        ['Expected Upcoming Collections', fmtPhp(ov.expectedUpcomingCollections)],
        ['Overdue Collections', fmtPhp(ov.overdueCollections)],
      ];
      return {
        key: 'CONSOLIDATED_PROJECT_COLLECTIONS',
        title: 'Consolidated Project Collections & Financial Reconciliation Report',
        subtitle: scopeLabel,
        columns: [
          { label: 'Financial Reconciliation Line' },
          { label: 'Authoritative Amount', align: 'right' },
        ],
        rows: summaryRows,
        disclaimer: baseDisclaimer,
      };
    }
  }
}

export async function exportCollectionReportToXlsx(spec: CollectionReportTableSpec): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OneSystemsERP Project Collections';
  wb.created = new Date();
  const ws = wb.addWorksheet(spec.title.slice(0, 31));

  ws.addRow([spec.title]);
  ws.getRow(1).font = { bold: true, size: 14 };
  ws.addRow([spec.subtitle]);
  ws.addRow([`Generated: ${new Date().toISOString()}`]);
  ws.addRow([]);

  const headerRow = ws.addRow(spec.columns.map((c) => c.label));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  });

  const safeCell = (val: string) => (/^[=+\-@\t\r]/.test(val) ? `'${val}` : val);
  for (const row of spec.rows) {
    ws.addRow(row.map(safeCell));
  }

  if (spec.totalsRow) {
    const tot = ws.addRow(spec.totalsRow.map(safeCell));
    tot.font = { bold: true };
    tot.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    });
  }

  ws.addRow([]);
  const noteRow = ws.addRow([spec.disclaimer]);
  noteRow.font = { italic: true, size: 9, color: { argb: 'FF475569' } };

  ws.columns.forEach((col, i) => {
    const headerLen = spec.columns[i]?.label.length ?? 14;
    col.width = Math.min(42, Math.max(16, headerLen + 6));
  });

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function pdfEscape(text: string): string {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Pure TypeScript %PDF-1.4 multi-page tabular PDF generator (serverless-safe, zero native binaries).
 */
export function exportCollectionReportToPdf(spec: CollectionReportTableSpec): Buffer {
  const lines: string[] = [
    spec.title,
    spec.subtitle,
    `Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`,
    '----------------------------------------------------------------------------------------------------',
    spec.columns.map((c) => c.label).join(' | '),
    '----------------------------------------------------------------------------------------------------',
    ...spec.rows.map((r) => r.join(' | ')),
  ];
  if (spec.totalsRow) {
    lines.push('----------------------------------------------------------------------------------------------------');
    lines.push(spec.totalsRow.join(' | '));
  }
  lines.push('');
  lines.push(spec.disclaimer);

  const linesPerPage = 44;
  const pageChunks: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pageChunks.push(lines.slice(i, i + linesPerPage));
  }
  if (pageChunks.length === 0) pageChunks.push([spec.title]);

  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(''); // placeholder for 2 0 obj (Pages)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n');

  let nextObj = 4;
  for (let pIdx = 0; pIdx < pageChunks.length; pIdx++) {
    const chunk = pageChunks[pIdx];
    const streamLines: string[] = ['BT', '/F1 7.5 Tf', '36 560 Td', '11 TL'];
    for (const ln of chunk) {
      const clipped = ln.length > 130 ? `${ln.slice(0, 127)}...` : ln;
      streamLines.push(`(${pdfEscape(clipped)}) Tj T*`);
    }
    streamLines.push(`(Page ${pIdx + 1} of ${pageChunks.length}) Tj`);
    streamLines.push('ET');
    const streamBody = streamLines.join('\n');
    const contentObjNum = nextObj++;
    const pageObjNum = nextObj++;
    pageObjNums.push(pageObjNum);

    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );
    // Landscape US Letter (792 x 612)
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
