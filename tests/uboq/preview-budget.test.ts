import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {parseProcurementBenchmarkBuffer} from '../../src/lib/uboq/procurement-benchmark-parser';
import {extractContractDocumentFromPages} from '../../src/lib/uboq/contract-document-extractor';

test('side-by-side estimate uses Budget amount, including labor, at source precision', async()=>{
  const wb=XLSX.utils.book_new();
  const ws=XLSX.utils.aoa_to_sheet([
    ['','','Awarded','','','','Budget'],
    ['Item No.','Description','Unit','Qty','Total Materials Cost','Amount','Unit','Qty','Total Materials Cost','Total Labor Cost','Amount'],
    ...[1,2,3].map(i=>[String(i),'Pipe '+i,'m',1,100,200,'m',1,9,3.004,12.004]),
    ['TOTAL PROJECT COST','','','',300,600,'','',27,9.012,36.012],
  ]);
  XLSX.utils.book_append_sheet(wb,ws,'Estimate');
  const result=await parseProcurementBenchmarkBuffer('test.xlsx',XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(result.worksheetTotal,36.012);
  assert.equal(result.totalBenchmarkAmount,36.01);
  assert.equal(result.items.length,3);
});

test('scope phrase is not an owner',()=>{
  const result=extractContractDocumentFromPages('award.pdf',[{pageNumber:1,text:'NOTICE OF AWARD\nFor delivery',extractionMethod:'PLAIN_TEXT',confidence:1}]);
  assert.equal(result.fields.clientName,null);
});
