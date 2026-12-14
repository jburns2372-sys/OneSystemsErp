import {test} from 'node:test';
import assert from 'node:assert/strict';
import {materialParts} from '../../src/lib/uboq/material-identity';
test('same dimension keeps copper and insulation separate, including unit distinctions',()=>{
  const pipe={description:'1-1/8"',category:'Copper pipe',unit:'length',itemCode:'',quantity:3,totalCost:6};
  const parts=materialParts([pipe,pipe,{...pipe,category:'Pipe insulation'},{...pipe,unit:'m'},{...pipe,description:'11/8"'}]);
  assert.equal(parts.length,4);
  assert.equal(parts[0].quantity,6);
  assert.equal(parts[1].heading,'Pipe insulation');
  assert.equal(parts.reduce((s,p)=>s+p.amount,0),30);
});
test('ground qualifier keeps wire identity',()=>{
  const [part]=materialParts([{category:'for ground:',description:'14mm² THHN',unit:'m',quantity:100,totalCost:7,itemCode:null}]);
  assert.match(part.heading,/Wire.*ground/);
});
