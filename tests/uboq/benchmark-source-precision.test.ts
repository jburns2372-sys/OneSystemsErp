import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { parseProcurementBenchmarkBuffer } from '../../src/lib/uboq/procurement-benchmark-parser';

test('benchmark aggregates source amounts before rounding to currency', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Item No.', 'Description', 'Unit', 'Qty', 'Unit Cost', 'Amount'],
    ['A1', 'Duct', 'm', 1, 12.004, 12.004],
    ['A2', 'Insulation', 'm', 1, 10.004, 10.004],
    ['A3', 'Tape', 'm', 1, 2.004, 2.004],
    ['TOTAL PROJECT COST', '', '', '', '', 24.012],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Budget');
  const result = await parseProcurementBenchmarkBuffer(
    'estimate.xlsx', XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(result.items.length, 3);
  assert.equal(result.totalBenchmarkAmount, 24.01);
  assert.equal(result.items[0].totalCost, 12.004);
});
