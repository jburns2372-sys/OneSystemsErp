import fs from 'node:fs'
import assert from 'node:assert/strict'
import {stripTypeScriptTypes} from 'node:module'
const body=stripTypeScriptTypes(fs.readFileSync('src/app/api/ai/compare-quotations/route.ts','utf8').replace(/^import .*$/gm,'').replace('export async','async'))
const NextResponse={json:(data,{status=200}={})=>({data,status})}
for(const [kind,expected] of Object.entries({normal:200,missing:404,denied:403,guest:403,expired:401,empty:400,tie:200,partial:409,invalid:409,stale:409,approved:409,governed:409,malformed:400})){
const cid='canvass-a',pid='project-a'
const quotes=[465000,450000].map((amount,i)=>({id:'q'+i,canvassFormId:cid,supplierId:'s'+i,supplier:{name:'Supplier '+i},totalAmount:kind==='invalid'?0:kind==='tie'?450000:amount,items:[{canvassItemId:'ci',quantityAvailable:kind==='partial'?1:3,unitCost:amount/3}]}))
const form={canvassNumber:'CANV-TEST',id:cid,status:kind==='approved'?'APPROVED':'DRAFT',projectId:pid,items:[{id:'ci',quantityRequired:3,canonicalResourceId:kind==='governed'?'g':null}],quotations:kind==='empty'?[]:quotes}
let bound=false,checked=false,saved,updates=[]
const tx={canvassForm:{findFirst:({where})=>{assert(checked);assert.equal(where.projectId,pid);return form},update:({where,data})=>{assert.equal(where.projectId,pid);if(kind==='stale')throw {code:'P2025'};saved=data}},supplierQuotation:{update:({where,data})=>{assert.equal(where.canvassFormId,cid);updates.push(data)}}}
const mocks={NextResponse,verifyOperationalSession:()=>kind==='expired'?null:{userId:'a',role:'SUPER_ADMIN',sessionVersion:3},getUserPermissions:()=>({IS_ADMIN:kind!=='guest'}),prisma:{$queryRaw:(q,id)=>{assert.equal(id,cid);return [{proj:kind==='missing'?null:pid}]},$transaction:fn=>{assert(bound);return fn(tx)}},withUboqRlsContext:(ctx,fn)=>{assert.equal(ctx.projectId,pid);bound=true;return fn()},assertProjectGraphOwnership:(db,details)=>{assert.equal(db,tx);assert.equal(details.canvassFormId,cid);if(kind==='denied')throw Error('UBOQ_PBAC_PROJECT_ACCESS_DENIED'); checked=true}}
const handler=Function(...Object.keys(mocks),body+';return POST')(...Object.values(mocks))
const res=await handler({json:async()=>({canvassId:kind==='malformed'?{}:cid,projectId:'wrong'})})
assert.equal(res.status,expected,kind)
if(expected===200){assert.equal(updates.length,2);assert.equal(saved.recommendedSupplierId,kind==='tie'?null:'s1');assert.match(saved.aiSummary,/Not provided/);if(kind==='normal')assert.match(saved.aiSummary,/15,000/)}else assert(!saved)
}
console.log('13 simulations passed')
