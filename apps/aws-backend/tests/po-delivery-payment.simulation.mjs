// Run with Node 24. Exercises the actual route callbacks with isolated in-memory adapters.
import {readFileSync} from 'node:fs';
const SOURCES=['delivery','finance'].map(name=>{
  const src=readFileSync(new URL('../src/routes/'+name+'.ts',import.meta.url),'utf8');
  const start=src.indexOf('router.post(');
  const end=src.indexOf(name==='delivery'?'export default router':"router.post('/expense");
  if(start<0||end<=start) throw Error('Route boundaries changed');
  return src.slice(start,end);
});
import {stripTypeScriptTypes} from 'node:module';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const routes={},router={get:(path,fn)=>routes[path]=fn,post:(path,fn)=>routes[path]=fn,put:(path,fn)=>routes[path]=fn};
const line={id:'line',quantity:3,unitCost:150000,consolidatedBoqItemId:'c',pendingDeliveryQty:0,deliveredApprovedQty:0};
const boq={id:'c',unit:'units',unitCost:502515,description:'ACCU 18HP RXQ18BYM'};
const po={id:'po',poNumber:'PO-2026-0001-2324E2',status:'APPROVED',items:[line],mr:{projectId:'pgh'},supplierId:'s',supplier:{name:'STA4D DC',paymentTerms:'PDC 30',isVatable:true}};
let ds=[],aps=[],costs=[],expenses=[],uploads=0,match=true;
const update=(rows,{where,data})=>{const row=rows.find(x=>x.id===where.id);for(let [k,v] of Object.entries(where))if(typeof v!=='object')assert.equal(row[k],v);for(let [k,v] of Object.entries(data))row[k]=v?.increment?row[k]+v.increment:v?.decrement?row[k]-v.decrement:v;return row};
const prisma={user:{findUnique:()=>({id:'u',role:'SUPER_ADMIN'})},purchaseOrder:{findUnique:()=>po,update:o=>update([po],o)},purchaseOrderItem:{findMany:()=>[line],update:o=>update([line],o)},delivery:{create:({data})=>{let d={...data,id:'d'+ds.length,po,createdAt:new Date(),items:data.items.create.map(x=>({...x,poItem:line,consolidatedBoqItem:boq}))};ds.push(d);return d},findUnique:({where})=>ds.find(d=>d.id===where.id),findFirst:({where})=>ds.find(d=>d.receiptNumber===where.receiptNumber.equals),update:o=>update(ds,o)},accountsPayable:{count:()=>aps.length,create:({data})=>aps.push({...data,paidAmount:0,id:'a'+aps.length,po,delivery:ds.find(d=>d.id===data.deliveryId)}),findUnique:({where})=>aps.find(d=>d.id===where.id),update:o=>update(aps,o)},expense:{create:({data})=>expenses.push(data)},projectCostLedger:{create:({data})=>costs.push(data)},consolidatedBOQItem:{findMany:()=>[boq],update:()=>{}},$transaction:cb=>cb(prisma),$queryRaw:()=>[]};
const generateDownloadUrl=key=>'test/'+key;
const getPbacContext=()=>({userId:'u'}),requirePermission=()=>{},assertBackendProjectAccess=(db,u,r,p)=>assert.equal(p,'pgh'),submitTransaction=()=>{},approveTransaction=()=>{},logAudit=()=>{},verifyDeliveryDocumentWithAI=()=>({matches:match}),validateTransactionWithAI=()=>({validationStatus:'PASS'}),uploadFileToS3=()=>{uploads++;return 'deliveries/mock'};
for(let src of SOURCES)eval(stripTypeScriptTypes(src));
let n=0;
async function check(path,body,ok=true,id='d0'){let result;const res={status(){return this},json(x){result=x}};await routes[path]({params:{id,payableId:id},body:structuredClone(body)},res);assert.equal(!!result.success,ok,JSON.stringify(result));console.log(++n,path,result.success?'OK':'blocked as expected')}
const proof={fileBase64:'VEVTVA==',mimeType:'image/png',fileName:'mock.png'},dr=(qty,num='TEST1')=>({poId:'po',receiptNumber:num,items:[{poItemId:'line',consolidatedBoqItemId:'c',quantity:qty,drQuantity:qty}],...proof});
const pay=(amount,paymentRef,payableId='a0',paymentMethod='BANK TRANSFER')=>check('/payment/issue',{payableId,paymentData:{amount,paymentRef,paymentMethod,paidAt:'2026-12-13'}},!paymentRef.startsWith('X'));
await check('/encode',dr(4),false);await check('/encode',dr(0),false);match=false;await check('/encode',dr(1),false);match=true;assert.equal(uploads,0);
await check('/encode',{...dr(1),fileBase64:null,noFileReason:'Test delayed receipt'});assert.equal(line.pendingDeliveryQty,1);await check('/encode',dr(3,'2'),false);
await check('/encode',{...dr(1),fileBase64:null,noFileReason:'retry'},false);
await check('/:id/approve',{});assert.equal(po.status,'PARTIAL_DELIVERY');assert.equal(aps[0].amount,150000);await check('/:id/approve',{},false);
await pay(100,'X-no-proof');await check('/:id/upload-proof',proof);await check('/:id/upload-proof',proof,false);
await routes['/:id/proof']({params:{id:'d0'}},{set(){return this},json({url}){assert.equal(url,'test/deliveries/mock');console.log('proof download OK')}});
await pay(50000,'first');assert.equal(aps[0].status,'PARTIALLY_PAID');await pay(100001,'X-over');await pay(100000,'second');assert.equal(aps[0].status,'PAID');await pay(1,'X-repeat');
await check('/encode',dr(2,'TEST2'));await check('/:id/approve',{},true,'d1');assert.equal(po.status,'COMPLETED');assert.equal(line.deliveredApprovedQty,3);assert.equal(line.pendingDeliveryQty,0);await check('/encode',dr(1,'TEST3'),false);
await pay(300000,'PDC-test','a1','PDC 30');assert.equal(aps[1].status,'ACCRUED');await check('/payment/:payableId/clear-accrued',{},true,'a1');assert.equal(aps[1].status,'PAID');
for(const values of [costs.map(c=>c.grossAmount),aps.map(a=>a.amount),aps.map(a=>a.paidAmount),expenses.map(e=>e.amount),expenses.map(e=>e.breakdownItems.create[0].totalCost)])assert.equal(values.reduce((a,b)=>a+b),450000);
console.log('Matched at 450000.00',uploads,aps.map(a=>[a.netAmount,a.vatAmount]))