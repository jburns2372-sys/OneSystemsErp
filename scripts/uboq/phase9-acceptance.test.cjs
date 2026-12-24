'use strict';
// No application imports outside this allowlisted VM loader; no live DB/storage credentials.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
function load(file, deps = {}, env = {}, source, globals = {}) {
  const exports = {};
  const compiled = ts.transpileModule(source ?? fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(compiled.outputText, {
    exports, Buffer, File, FormData, Request, Response, Uint8Array, Error, console,
    ...globals, process: { env }, require: name => {
      if (Object.hasOwn(deps, name)) return deps[name];
      throw Error('Unmocked dependency prohibited: ' + name);
    },
  }, { filename: file });
  return exports;
}
const actor = { userId: 'synthetic-user', role: 'PROJECT_MANAGER', sessionVersion: 1 };
const rls = { withUboqRlsContext: (_ctx, fn) => fn(), applyProjectRlsSessionVars: async () => {}, uboqRlsStorage: { getStore: () => undefined } };
const response = { NextResponse: Response };
const taxEngine = () => load('src/lib/uboq/tax-engine.ts');
const ownershipGuard = () => load('src/lib/uboq/document-ownership-guard.ts', { 'node:crypto': crypto });
function intakeFixture(overrides = {}) {
  const calls = [];
  const approveCalls = [];
  const syncCalls = [];
  const db = { project: { findUnique: async () => ({ projectCategory: 'CORPORATE' }) },
    uboqSourceDocument:{findFirst:async()=>({metadataJson:{stagedIntakeOptions:{sectorType:'CORPORATE',taxProfileCode:'CORP_PH_VAT_EXCL_12'}}})},
    uboqOperationalSnapshot:{findUnique:async()=>({id:'snap-1',projectId:'synthetic-project'})} };
  const deps = {
    'next/server': response, '@/lib/prisma': { prisma: db },
    '@/lib/dal/auth': { verifyOperationalSession: async () => actor },
    '@/lib/uboq/project-ownership': rls,
    '@/lib/uboq/security/stage-rbac': { assertUboqStageAuthorization: async () => {} },
    '@/lib/uboq/security/redact-payload': { redactUboqPayloadForRole: v => v },
    '@/lib/uboq/tax-engine': taxEngine(),
    '@/lib/uboq/intake/security-guard': { scanUploadedDocumentSecurity: () => ({ safe: true, findings: [], detectedFormat: 'CSV', sha256Hash: 'b'.repeat(64) }) },
    '@/lib/uboq/intake/parsers': { extractUniversalDocumentPackage: async () => ({ sections: [], candidates: [], blockingErrors: [] }) },
    '@/lib/uboq/intake/xlsx-streaming-reader': { streamVerifiedXlsxWorksheets: async () => {} },
    '@/lib/uboq/project-relevance': {
      buildSignalsFromContractExtraction: () => ({ fileName: 'boq.csv', documentRole: 'CONTRACT_BOQ' }),
      extractWorkbookIdentitySignals: () => ({ fileName: 'boq.csv', documentRole: 'CONTRACT_BOQ' }),
      classifyDocumentProjectRelevance: () => ({ status: 'BELONGS_TO_PROJECT', disposition: 'ATTACH_AND_PROCESS', confidence: 0.9, reason: 'ok', matchedSignals: [], conflictingSignals: [], extractedIdentifiers: {} }),
    },
    '@/lib/uboq/document-ownership-guard': ownershipGuard(),
    '@/lib/uboq/adapters/snapshot-orchestrator': {
      ingestAndStageProjectUboqPackage: async (_db, p) => { calls.push(p); return { snapshot: { status: 'DRAFT' } }; },
      regenerateDraftSnapshotFromVerifiedDocument:async(_db,p)=>{calls.push(p);return {snapshot:{status:'DRAFT'}};},
      approveOperationalSnapshotAndPrrs: async (_db, p) => { approveCalls.push(p); return { snapshotId: p.snapshotId, status: 'APPROVED' }; },
      resolveExtractionCandidateHumanReview: async () => ({}),
    },
    // Explicit minimal mock (deny-by-default loader preserved): records every schedule-sync invocation.
    '@/lib/uboq/adapters/schedule-link-adapter': {
      tryAutoSyncProjectScheduleLinks: async (_db, p) => { syncCalls.push(p); return { synced: true, scheduleId: 'sched-1', createdCount: 1, updatedCount: 0, unchangedCount: 0, totalLinks: 1, incompletePhaseLineCount: 0 }; },
    },
    ...overrides,
  };
  return { calls, approveCalls, syncCalls, db, post: load('src/app/api/uboq/intake/route.ts', deps).POST };
}
function request(fields = {}) {
  const form = new FormData();
  form.set('projectId', 'synthetic-project');
  form.set('file', new File(['a,b\n1,2'], 'boq.csv', { type: 'text/csv' }));
  for (const [k,v] of Object.entries(fields)) form.set(k,v);
  return new Request('http://fixture/api/uboq/intake', { method: 'POST', body: form });
}
for (const fields of [{}, { sectorType: 'CORPORATE' }, { sectorType: 'CORPORATE', taxProfileCode: 'UNKNOWN' }, { sectorType: 'GOVERNMENT', taxProfileCode: 'CORP_PH_VAT_EXCL_12' }, { sectorType: 'PRIVATE', taxProfileCode: 'PRIVATE_NON_VAT_EXEMPT' }]) {
  test('BOQ rejects missing/invalid/project-incompatible confirmation: ' + JSON.stringify(fields), async () => {
    const f = intakeFixture(); const res = await f.post(request(fields));
    assert.equal(res.status, 400); assert.equal(f.calls.length, 0);
    // Invalid multipart intake must never reach snapshot approval or schedule sync.
    assert.equal(f.approveCalls.length, 0); assert.equal(f.syncCalls.length, 0);
  });
}
const jsonPost = (body) => new Request('http://fixture/intake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
test('APPROVE_SNAPSHOT approves then runs the schedule-link sync with the verified actor and project', async () => {
  const f = intakeFixture();
  const res = await f.post(jsonPost({ action: 'APPROVE_SNAPSHOT', projectId: 'synthetic-project', snapshotId: 'snap-1' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'APPROVED');
  assert.equal(f.approveCalls.length, 1);
  assert.equal(f.syncCalls.length, 1);
  assert.equal(f.syncCalls[0].projectId, 'synthetic-project');
  assert.equal(f.syncCalls[0].actorUserId, 'synthetic-user');
  assert.equal(body.scheduleLinkSync.synced, true);
});
test('APPROVE_SNAPSHOT reports synced:false verbatim and never treats it as success', async () => {
  const f = intakeFixture({ '@/lib/uboq/adapters/schedule-link-adapter': { tryAutoSyncProjectScheduleLinks: async () => ({ synced: false, scheduleId: null, reason: 'NO_ELIGIBLE_SCHEDULE_OR_ALLOCATIONS' }) } });
  const body = await (await f.post(jsonPost({ action: 'APPROVE_SNAPSHOT', projectId: 'synthetic-project', snapshotId: 'snap-1' }))).json();
  assert.equal(body.status, 'APPROVED');
  assert.equal(body.scheduleLinkSync.synced, false);
  assert.equal(body.scheduleLinkSync.reason, 'NO_ELIGIBLE_SCHEDULE_OR_ALLOCATIONS');
});
test('APPROVE_SNAPSHOT denies cross-project snapshots and unauthorized actors before approval or sync', async () => {
  const cross = intakeFixture();
  cross.db.uboqOperationalSnapshot.findUnique = async () => ({ id: 'snap-x', projectId: 'other-project' });
  assert.equal((await cross.post(jsonPost({ action: 'APPROVE_SNAPSHOT', projectId: 'synthetic-project', snapshotId: 'snap-x' }))).status, 403);
  assert.equal(cross.approveCalls.length, 0); assert.equal(cross.syncCalls.length, 0);
  const denied = intakeFixture({ '@/lib/uboq/security/stage-rbac': { assertUboqStageAuthorization: async () => { throw Error('PBAC_DENIED'); } } });
  assert.equal((await denied.post(jsonPost({ action: 'APPROVE_SNAPSHOT', projectId: 'synthetic-project', snapshotId: 'snap-1' }))).status, 403);
  assert.equal(denied.approveCalls.length, 0); assert.equal(denied.syncCalls.length, 0);
});
test('SYNC_SCHEDULE_LINKS (schedule created after approval) is authorized and reports the adapter result', async () => {
  const f = intakeFixture();
  const res = await f.post(jsonPost({ action: 'SYNC_SCHEDULE_LINKS', projectId: 'synthetic-project' }));
  assert.equal(res.status, 200);
  assert.equal(f.syncCalls.length, 1); assert.equal(f.approveCalls.length, 0);
  const denied = intakeFixture({ '@/lib/uboq/security/stage-rbac': { assertUboqStageAuthorization: async () => { throw Error('PBAC_DENIED'); } } });
  assert.equal((await denied.post(jsonPost({ action: 'SYNC_SCHEDULE_LINKS', projectId: 'synthetic-project' }))).status, 403);
  assert.equal(denied.syncCalls.length, 0);
});
test('BOQ passes explicitly confirmed compatible profile and remains DRAFT', async () => {
  const f = intakeFixture(); const res = await f.post(request({ sectorType: 'CORPORATE', taxProfileCode: 'CORP_PH_VAT_INCL_12' }));
  assert.equal(res.status, 201); assert.equal(f.calls[0].taxProfileCode, 'CORP_PH_VAT_INCL_12');
  assert.equal((await res.json()).snapshot.status, 'DRAFT');
});
test('draft regeneration rejects sector-incompatible tax override',async()=>{
  const f=intakeFixture();const res=await f.post(new Request('http://fixture/intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'REGENERATE_DRAFT_SNAPSHOT',projectId:'synthetic-project',sourceDocumentId:'doc',taxProfileCode:'GOV_PH_DUPA_5PCT_EST'})}));
  assert.equal(res.status,400);assert.equal(f.calls.length,0);
});
test('draft regeneration reuses saved explicit compatible tax selection',async()=>{
  const f=intakeFixture();const res=await f.post(new Request('http://fixture/intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'REGENERATE_DRAFT_SNAPSHOT',projectId:'synthetic-project',sourceDocumentId:'doc'})}));
  assert.equal(res.status,200);assert.equal(f.calls[0].taxProfileCode,'CORP_PH_VAT_EXCL_12');
});
test('BOQ rejects unclassified legacy project and denied staging actor',async()=>{
  const f=intakeFixture();f.db.project.findUnique=async()=>({projectCategory:null});
  assert.equal((await f.post(request({sectorType:'CORPORATE',taxProfileCode:'CORP_PH_VAT_EXCL_12'}))).status,400);assert.equal(f.calls.length,0);
  const denied=intakeFixture({'@/lib/uboq/security/stage-rbac':{assertUboqStageAuthorization:async()=>{throw Error('PBAC_DENIED');}}});
  assert.equal((await denied.post(request({sectorType:'CORPORATE',taxProfileCode:'CORP_PH_VAT_EXCL_12'}))).status,403);assert.equal(denied.calls.length,0);
});
function evidenceFixture() {
  let doc = null, deleted = 0, writes = 0, reads = 0;
  const vault = { putImmutableAndVerify: async () => ({ storageUri: 'fixture://object', newlyCreated: true }), getAndVerify: async () => { reads++; return { buffer: Buffer.from('a,b\n1,2') }; }, deleteOrphanIfCreated: async () => { deleted++; } };
  const db = { $transaction: async fn => fn(db),
    project: { findUnique: async () => ({ id: 'synthetic-project', name: 'Synthetic', contractNumber: null, client: null, location: null }) },
    uboqSourceDocument: {
      findUnique: async () => doc,
      findMany: async () => [],
      create: async ({data}) => { writes++; doc = { id: 'document', ...data }; return doc; },
    } };
  const deps = { 'next/server': response, '@/lib/prisma': { prisma: db }, '@/lib/dal/auth': { verifyOperationalSession: async () => actor },
    '@/lib/uboq/security/stage-rbac': { assertUboqStageAuthorization: async () => {} }, '@/lib/uboq/project-ownership': rls,
    '@/lib/uboq/intake/security-guard': { scanUploadedDocumentSecurity: () => ({ safe: true, findings: [], sha256Hash: 'a'.repeat(64), canonicalMimeType: 'text/csv', detectedFormat: 'CSV' }) },
    '@/lib/uboq/intake/parsers': { extractUniversalDocumentPackage: async () => ({ sections: [], candidates: [], blockingErrors: [] }) },
    '@/lib/uboq/intake/xlsx-streaming-reader': { streamVerifiedXlsxWorksheets: async () => {} },
    '@/lib/uboq/project-relevance': {
      buildSignalsFromContractExtraction: () => ({ fileName: 'boq.csv' }),
      extractWorkbookIdentitySignals: () => ({ fileName: 'boq.csv' }),
      classifyDocumentProjectRelevance: () => ({ status: 'BELONGS_TO_PROJECT', disposition: 'ATTACH_AND_PROCESS', confidence: 0.9, reason: 'ok', matchedSignals: [], conflictingSignals: [], extractedIdentifiers: {} }),
      classifyExtractedFieldRelevance: () => ({ usedFields: [], ignoredReferenceFields: [], excludedUnrelatedFields: [] }),
    },
    '@/lib/uboq/document-ownership-guard': ownershipGuard(),
    '@/lib/uboq/storage/vault-storage': { resolveUboqVaultStorageProvider: () => vault },
    '@/lib/uboq/security/document-permissions': { requireProjectDocumentPermission: async () => {} } };
  return { db, vault, deps, counts: () => ({ deleted, writes, reads }), post: () => load('src/app/api/projects/[id]/documents/route.ts', deps).POST, context: { params: Promise.resolve({ id: 'synthetic-project' }) } };
}
test('sequential evidence duplicates verify vault and create one document', async () => {
  const f = evidenceFixture(); const post = f.post();
  assert.equal((await post(request({documentRole:'CONTRACT'}), f.context)).status, 201);
  const replay = await post(request({documentRole:'CONTRACT'}), f.context);
  assert.equal((await replay.json()).duplicate, true);
  assert.deepEqual(f.counts(), { deleted:0, writes:1, reads:1 });
});
test('concurrent evidence insert loser preserves winner vault and replays its ID', async () => {
  const f = evidenceFixture(); let lookups = 0, release;
  const barrier = new Promise(r => release=r);
  let winner;
  f.db.uboqSourceDocument.findUnique = async () => {
    if (++lookups <= 2) { if (lookups===2) release(); await barrier; return null; }
    return winner;
  };
  let inserts=0;
  f.db.uboqSourceDocument.create = async ({data}) => {
    if (++inserts===1) { winner={id:'winner',...data}; return winner; }
    throw Object.assign(Error('unique'),{code:'P2002'});
  };
  const post=f.post(); const results=await Promise.all([post(request({documentRole:'CONTRACT'}),f.context),post(request({documentRole:'CONTRACT'}),f.context)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
  assert.equal(f.counts().deleted,0); assert.ok(f.counts().reads>=1);
});
test('evidence failed insert retains potential shared vault object for reconciliation', async () => {
  const f=evidenceFixture(); f.db.uboqSourceDocument.create=async()=>{throw Error('fixture database unavailable');};
  assert.equal((await f.post()(request({documentRole:'CONTRACT'}),f.context)).status,400);
  assert.equal(f.counts().deleted,0);
});

// --- PR #28 Mandatory Project-Relevance Enforcement Tests (BOTH /api/projects/[id]/documents AND /api/uboq/intake) ---
test('PR28 project-relevance: UNRELATED file is ALWAYS rejected HTTP 422 before vault/DB write on BOTH routes regardless of confirmProjectAssociation', async () => {
  const unrelatedRel = {
    status: 'UNRELATED',
    disposition: 'REJECT_UNRELATED_DO_NOT_ATTACH',
    confidence: 0.95,
    reason: 'Document contract reference 26OA0001 conflicts with selected project CA-DEMO-001.',
    matchedSignals: [],
    conflictingSignals: ['Contract ID mismatch'],
    extractedIdentifiers: { contractReference: '26OA0001' },
  };

  for (const confirmFlag of ['false', 'true']) {
    // 1. /api/projects/[id]/documents
    const ef = evidenceFixture();
    let vaultPutCalls = 0;
    const origPut = ef.vault.putImmutableAndVerify;
    ef.vault.putImmutableAndVerify = async (...args) => { vaultPutCalls++; return origPut(...args); };
    ef.deps['@/lib/uboq/project-relevance'] = {
      ...ef.deps['@/lib/uboq/project-relevance'],
      classifyDocumentProjectRelevance: () => unrelatedRel,
    };
    const resDoc = await ef.post()(request({ documentRole: 'CONTRACT', confirmProjectAssociation: confirmFlag }), ef.context);
    assert.equal(resDoc.status, 422, `/documents must return 422 for UNRELATED with confirm=${confirmFlag}`);
    const bodyDoc = await resDoc.json();
    assert.equal(bodyDoc.error, 'UBOQ_UNRELATED_DOCUMENT_BLOCKED');
    assert.equal(vaultPutCalls, 0, 'Zero vault writes permitted for UNRELATED file');
    assert.equal(ef.counts().writes, 0, 'Zero DB writes permitted for UNRELATED file');

    // 2. /api/uboq/intake
    const inf = intakeFixture({
      '@/lib/uboq/project-relevance': {
        buildSignalsFromContractExtraction: () => ({ fileName: 'foreign.xlsx', documentRole: 'CONTRACT_BOQ' }),
        extractWorkbookIdentitySignals: () => ({ fileName: 'foreign.xlsx', documentRole: 'CONTRACT_BOQ' }),
        classifyDocumentProjectRelevance: () => unrelatedRel,
      },
    });
    const resIntake = await inf.post(request({
      sectorType: 'CORPORATE',
      taxProfileCode: 'CORP_PH_VAT_EXCL_12',
      confirmProjectAssociation: confirmFlag,
    }));
    assert.equal(resIntake.status, 422, `/uboq/intake must return 422 for UNRELATED with confirm=${confirmFlag}`);
    const bodyIntake = await resIntake.json();
    assert.match(bodyIntake.error, /UBOQ_UNRELATED_DOCUMENT_BLOCKED/);
    assert.equal(inf.calls.length, 0, 'Zero vault/DB staging calls permitted for UNRELATED file');
  }
});

test('PR28 project-relevance: NEEDS_CONFIRMATION holds financial/operational processing until confirmed on BOTH routes', async () => {
  const uncertainRel = {
    status: 'NEEDS_CONFIRMATION',
    disposition: 'HOLD_FOR_USER_CONFIRMATION',
    confidence: 0.55,
    reason: 'No matching project reference found; awaiting user confirmation.',
    matchedSignals: [],
    conflictingSignals: [],
    extractedIdentifiers: {},
  };

  // 1. /api/uboq/intake holds staging with HTTP 409 when unconfirmed, then permits when confirmed
  const inf = intakeFixture({
    '@/lib/uboq/project-relevance': {
      buildSignalsFromContractExtraction: () => ({ fileName: 'unlabeled.csv', documentRole: 'CONTRACT_BOQ' }),
      extractWorkbookIdentitySignals: () => ({ fileName: 'unlabeled.csv', documentRole: 'CONTRACT_BOQ' }),
      classifyDocumentProjectRelevance: () => uncertainRel,
    },
  });
  const heldRes = await inf.post(request({ sectorType: 'CORPORATE', taxProfileCode: 'CORP_PH_VAT_EXCL_12', confirmProjectAssociation: 'false' }));
  assert.equal(heldRes.status, 409);
  assert.equal(inf.calls.length, 0, 'Unconfirmed NEEDS_CONFIRMATION must not run financial staging');
  const confirmedRes = await inf.post(request({ sectorType: 'CORPORATE', taxProfileCode: 'CORP_PH_VAT_EXCL_12', confirmProjectAssociation: 'true' }));
  assert.equal(confirmedRes.status, 201);
  assert.equal(inf.calls.length, 1);

  // 2. /api/projects/[id]/documents holds financial & operational processing in metadataJson without populating financial records
  const ef = evidenceFixture();
  let createdMeta = null;
  const origCreate = ef.db.uboqSourceDocument.create;
  ef.db.uboqSourceDocument.create = async (arg) => { createdMeta = arg.data.metadataJson; return origCreate(arg); };
  ef.deps['@/lib/uboq/project-relevance'] = {
    ...ef.deps['@/lib/uboq/project-relevance'],
    classifyDocumentProjectRelevance: () => uncertainRel,
  };
  const docRes = await ef.post()(request({ documentRole: 'CONTRACT', confirmProjectAssociation: 'false' }), ef.context);
  assert.equal(docRes.status, 201);
  const docJson = await docRes.json();
  assert.equal(docJson.status, 'NEEDS_CONFIRMATION');
  assert.equal(createdMeta.financialProcessingHeld, true);
  assert.equal(createdMeta.operationalProcessingHeld, true);
  assert.equal(createdMeta.reviewState, 'PENDING_PROJECT_RELEVANCE_CONFIRMATION');
});

test('PR28 project-relevance: extraction failure NEVER treats document as verified on BOTH routes', async () => {
  // 1. /api/uboq/intake holds financial processing (409) when extraction throws
  const inf = intakeFixture({
    '@/lib/uboq/intake/security-guard': { scanUploadedDocumentSecurity: () => ({ safe: true, findings: [], detectedFormat: 'PDF', sha256Hash: 'c'.repeat(64) }) },
    '@/lib/uboq/intake/parsers': { extractUniversalDocumentPackage: async () => { throw new Error('CORRUPT_PDF_STREAM'); } },
  });
  const intakeRes = await inf.post(request({ sectorType: 'CORPORATE', taxProfileCode: 'CORP_PH_VAT_EXCL_12' }));
  assert.equal(intakeRes.status, 409);
  assert.equal(inf.calls.length, 0);

  // 2. /api/projects/[id]/documents marks extractionVerified=false & holds financial/operational processing
  const ef = evidenceFixture();
  let createdMeta = null;
  const origCreate = ef.db.uboqSourceDocument.create;
  ef.db.uboqSourceDocument.create = async (arg) => { createdMeta = arg.data.metadataJson; return origCreate(arg); };
  ef.deps['@/lib/uboq/intake/security-guard'] = { scanUploadedDocumentSecurity: () => ({ safe: true, findings: [], sha256Hash: 'd'.repeat(64), canonicalMimeType: 'application/pdf', detectedFormat: 'PDF' }) };
  ef.deps['@/lib/uboq/intake/parsers'] = { extractUniversalDocumentPackage: async () => { throw new Error('OCR_FAILED'); } };
  const docRes = await ef.post()(request({ documentRole: 'CONTRACT' }), ef.context);
  assert.equal(docRes.status, 201);
  const docJson = await docRes.json();
  assert.equal(docJson.extractionVerified, false);
  assert.equal(docJson.status, 'NEEDS_CONFIRMATION');
  assert.equal(createdMeta.extractionVerified, false);
  assert.equal(createdMeta.financialProcessingHeld, true);
});

test('PR28 project-relevance: RELEVANT_SUPPORTING_DOCUMENT preserves evidence while excluding supporting amounts from awarded contract calculations', async () => {
  const ef = evidenceFixture();
  let createdMeta = null;
  const origCreate = ef.db.uboqSourceDocument.create;
  ef.db.uboqSourceDocument.create = async (arg) => { createdMeta = arg.data.metadataJson; return origCreate(arg); };
  ef.deps['@/lib/uboq/project-relevance'] = {
    ...ef.deps['@/lib/uboq/project-relevance'],
    classifyDocumentProjectRelevance: () => ({
      status: 'RELEVANT_SUPPORTING_DOCUMENT',
      disposition: 'ATTACH_AND_PROCESS',
      confidence: 0.82,
      reason: 'Supporting DUPA sheet preserved without altering awarded contract amount.',
      matchedSignals: ['Compatible supporting sheet'],
      conflictingSignals: [],
      extractedIdentifiers: {},
    }),
  };
  const docRes = await ef.post()(request({ documentRole: 'DUPA' }), ef.context);
  assert.equal(docRes.status, 201);
  assert.equal(createdMeta.intakeMode, 'EVIDENCE_ONLY');
  assert.equal(createdMeta.excludedFromAwardedContractCalculations, true);
  assert.equal(createdMeta.financialProcessingHeld, true);
});

test('PR28 project-relevance: RBAC/PBAC denial blocks unauthorized upload before relevance check, vault, or DB writes', async () => {
  let relevanceCalled = false;
  const inf = intakeFixture({
    '@/lib/uboq/security/stage-rbac': { assertUboqStageAuthorization: async () => { throw new Error('UBOQ_RBAC_FORBIDDEN'); } },
    '@/lib/uboq/project-relevance': {
      buildSignalsFromContractExtraction: () => { relevanceCalled = true; return {}; },
      extractWorkbookIdentitySignals: () => { relevanceCalled = true; return {}; },
      classifyDocumentProjectRelevance: () => { relevanceCalled = true; return { status: 'BELONGS_TO_PROJECT' }; },
    },
  });
  const res = await inf.post(request({ sectorType: 'CORPORATE', taxProfileCode: 'CORP_PH_VAT_EXCL_12' }));
  assert.equal(res.status, 403);
  assert.equal(relevanceCalled, false);
  assert.equal(inf.calls.length, 0);
});

module.exports = { load, intakeFixture, evidenceFixture, request, actor, rls };

function orchestratorFixture({ concurrent = false, pending = false } = {}) {
  let document=null, snapshots=0, deletes=0, reads=0, lookups=0, release;
  const barrier=new Promise(r=>release=r);
  const vault={ backendName:'LOCAL_DURABLE_TEST', putImmutableAndVerify:async()=>({storageUri:'fixture://object',newlyCreated:true}),
    getAndVerify:async()=>{reads++;}, deleteOrphanIfCreated:async()=>{deletes++;} };
  const fields={work_description:'Concrete',unit:'m3',approved_qty:1,contract_unit_rate:100};
  const candidate={sheetOrPageRef:'P1',sourceRowNumber:1,sourceCellRef:'A1',mappedFields:fields,rawFormulas:{},requiresHumanReview:pending};
  const db={ $transaction:async fn=>fn(db),
    uboqSourceDocument:{findUnique:async()=>{
      if(concurrent && ++lookups<=2){if(lookups===2)release();await barrier;return null;}
      return document;
    },create:async({data})=>{
      if(document)throw Object.assign(Error('unique source'),{code:'P2002'});
      document={id:'source',...data,candidates:[],snapshots:[]}; return document;
    }},
    uboqDocumentSection:{create:async()=>({id:'section'})},
    uboqExtractionCandidate:{create:async({data})=>{const c={id:'candidate',...data,section:{sheetOrPageRef:'P1'}};document.candidates.push(c);return c;}},
    uboqTaxPricingProfile:{upsert:async()=>({id:'profile'})},
    uboqOperationalSnapshot:{findFirst:async()=>null,create:async({data})=>{snapshots++;const s={id:'snapshot',...data};document.snapshots.push(s);return s;}},
    uboqContractAuthority:{create:async({data})=>{assert.equal(data.status,'DRAFT');return {id:'authority'};}},
    uboqAwardedPhaseLine:{create:async()=>({id:'line'})},
  };
  const deps={ 'node:crypto':crypto,'../intake/parsers':{extractUniversalDocumentPackage:async()=>({blockingErrors:[],security:{sha256Hash:'a'.repeat(64),canonicalMimeType:'text/csv'},sections:[],candidates:[candidate]})},
    '../field-catalog':{},'../uom-registry':{normalizeUom:()=>({normalizedCode:'m3',dimensionFamily:'VOLUME'})},
    '../validation-engine':{buildSafePhaseConsolidation:()=>({groups:[],issues:[]}),computeSpecSignatureHash:()=> 'hash'},
    '../tax-engine':taxEngine(),'../resource-ledger':{},'../storage/vault-storage':{resolveUboqVaultStorageProvider:()=>vault},
    '../security/stage-rbac':{assertUboqStageAuthorization:async()=>{}},'../project-ownership':rls,
    '../document-ownership-guard': ownershipGuard() };
  const path='src/lib/uboq/adapters/snapshot-orchestrator.ts';
  const baseline=process.env.PHASE9_COMPARE_BASELINE ? require('node:child_process').execFileSync('git',['show','f7ce05cb3041c23626ba4d3826909b4b6f1b9069:'+path],{encoding:'utf8'}) : undefined;
  const ingest=load(path,deps,{},baseline).ingestAndStageProjectUboqPackage;
  return {vault,db,run:()=>ingest(db,{projectId:'synthetic-project',uploadedByUserId:actor.userId,fileName:'boq.csv',buffer:Buffer.from('fixture'),sectorType:'CORPORATE',taxProfileCode:'CORP_PH_VAT_EXCL_12'}),counts:()=>({snapshots,deletes,reads})};
}
test('BOQ sequential duplicate verifies immutable vault and creates one DRAFT snapshot',async()=>{
  const f=orchestratorFixture();const first=await f.run();assert.equal(first.snapshot.status,'DRAFT');
  const second=await f.run();assert.equal(second.duplicateIdempotentReplay,true);
  assert.deepEqual(f.counts(),{snapshots:1,deletes:0,reads:1});
});
test('BOQ concurrent duplicate creates one snapshot and preserves vault',async()=>{
  const f=orchestratorFixture({concurrent:true});const result=await Promise.all([f.run(),f.run()]);
  assert.equal(result.filter(r=>r.duplicateIdempotentReplay).length,1);
  assert.equal(f.counts().snapshots,1);assert.equal(f.counts().deletes,0);assert.equal(f.counts().reads,1);
});
test('BOQ unresolved human-review candidate cannot create financial snapshot',async()=>{
  const f=orchestratorFixture({pending:true});const r=await f.run();assert.equal(r.snapshot,null);assert.equal(f.counts().snapshots,0);
});

function projectFixture({grant=true,failAssignment=false,session=actor}={}) {
  const rows={commands:[],contexts:[]};
  const tx={$queryRaw:async(strings,...values)=>{
    if(failAssignment)throw Error('fixture assignment failure');
    rows.commands.push({sql:strings.join('?'),values});
  }};
  const db={rolePermission:{findFirst:async()=>grant?{id:'grant'}:null},$transaction:async fn=>fn(tx)};
  const timelineMod=load('src/lib/projects/timeline.ts',{});
  const managerMod=load('src/lib/projects/manager-eligibility.ts',{});
  const headerCtxMod={resolveEffectiveHeaderAccessContext:(role,sim)=>({isSimulating:Boolean(sim&&sim!==role),activePreviewRoleCode:sim||null})};
  const action=load('src/app/actions/project-intake.ts',{'@/lib/prisma':{prisma:db},'@/lib/dal/auth':{verifyOperationalSession:async()=>session},
    'next/headers':{cookies:async()=>({get:()=>undefined})},
    '@/lib/uboq/ux-helpers':headerCtxMod,
    'node:crypto':{randomUUID:()=> 'new-project'},
    '@/lib/uboq/project-ownership':{applyProjectRlsSessionVars:async(client,ctx)=>{assert.equal(client,tx);rows.contexts.push(ctx);}},
    '@/lib/uboq/document-ownership-guard': ownershipGuard(),
    '@/lib/uboq/project-discovery':{listAuthorizedProjects:async()=>({status:'OK',projects:[]})},
    '@/lib/projects/timeline':timelineMod,
    '@/lib/projects/manager-eligibility':managerMod,
    '@/lib/company-scope':{
      assertActorAuthorizedForCompany:async(_a,cid)=>cid==='cmp_jejors_construction'?{ok:true,company:{id:'cmp_jejors_construction',code:'JEJORS',legalName:'Jejors Construction Corporation',status:'ACTIVE'},isGlobalAdmin:true,isCompanyAdmin:true}:{ok:false,error:'Company required',code:'UNAUTHORIZED_COMPANY_ACCESS'},
      listAuthorizedCompanies:async()=>({companies:[{id:'cmp_jejors_construction',code:'JEJORS',legalName:'Jejors Construction Corporation',status:'ACTIVE'}],isGlobalAdmin:true,usedDiscoveryRpc:false}),
    },
    'next/cache':{revalidatePath:()=>{}},
  }).createProjectProfile;
  const form=()=>{const f=new FormData();f.set('name','Synthetic project');f.set('sector','CORPORATE');f.set('companyId','cmp_jejors_construction');return f;};
  return {action,form,rows};
}
test('project creation binds authenticated context and invokes bounded bootstrap command',async()=>{
  const f=projectFixture();const r=await f.action(f.form());assert.equal(r.projectId,'new-project');
  assert.equal(f.rows.contexts.length,1);assert.equal(f.rows.contexts[0].userId,actor.userId);
  assert.equal(f.rows.contexts[0].sessionVersion,actor.sessionVersion);assert.equal(f.rows.contexts[0].projectId,'new-project');
  assert.equal(f.rows.commands.length,1);assert.match(f.rows.commands[0].sql,/SELECT public.phase9_create_project_profile/);
  assert.deepEqual(Array.from(f.rows.commands[0].values),['new-project','Synthetic project',null,null,null,'CORPORATE',null]);
});
test('project command failure propagates without returning success',async()=>{
  const f=projectFixture({failAssignment:true});await assert.rejects(f.action(f.form()),/assignment failure/);
  assert.equal(f.rows.commands.length,0);
});
for(const opts of [{grant:false},{session:null}])test('project creation requires session and create grant '+JSON.stringify(opts),async()=>{
  const f=projectFixture(opts);assert.ok((await f.action(f.form())).error);assert.equal(f.rows.commands.length,0);
});
for(const [key,value] of [['name','ab'],['sector','UNKNOWN'],['description','x'.repeat(2001)],['companyId','']])test('project rejects invalid '+key,async()=>{
  const f=projectFixture();const form=f.form();form.set(key,value);assert.ok((await f.action(form)).error);assert.equal(f.rows.commands.length,0);
});
for(const condition of ['stage','document','corrupt'])test('evidence rejects '+condition+' denial before persistence',async()=>{
  const f=evidenceFixture();
  if(condition==='stage')f.deps['@/lib/uboq/security/stage-rbac'].assertUboqStageAuthorization=async()=>{throw Error('PBAC_DENIED');};
  if(condition==='document')f.deps['@/lib/uboq/security/document-permissions'].requireProjectDocumentPermission=async()=>{throw Error('DOCUMENT_PERMISSION_DENIED');};
  if(condition==='corrupt')f.deps['@/lib/uboq/intake/security-guard'].scanUploadedDocumentSecurity=()=>({safe:false,findings:['MIME_MISMATCH']});
  const res=await f.post()(request({documentRole:'CONTRACT'}),f.context);assert.ok(res.status>=400);assert.equal(f.counts().writes,0);
});
for(const type of ['empty','too-large','string'])test('evidence rejects '+type+' file',async()=>{
  const f=evidenceFixture();const form=new FormData();form.set('documentRole','CONTRACT');
  form.set('file',type==='string'?'bad':new File([type==='empty'?'':Buffer.alloc(25*1024*1024+1)],'test.csv'));
  const res=await f.post()(new Request('http://fixture/documents',{method:'POST',body:form}),f.context);
  assert.equal(res.status,400);assert.equal(f.counts().writes,0);
});
function downloadFixture({denied=false,missing=false,corrupt=false,documentDenied=false}={}) {
  let query,read=0;
  const db={$transaction:async fn=>fn(db),auditLog:{create:async()=>({})},uboqSourceDocument:{findFirst:async args=>{query=args;return missing?null:{id:'synthetic-document',documentRole:'CONTRACT',metadataJson:null,fileName:'report\r\n"/test.csv',mimeType:'text/csv',storageUri:'fixture://object',sha256Hash:'hash'};}}};
  const docPolicy=load('src/lib/uboq/security/document-access-policy.ts',{});
  const deps={'next/server':response,'@/lib/prisma':{prisma:db},'@/lib/dal/auth':{verifyOperationalSession:async()=>actor},'@/lib/uboq/project-ownership':rls,
    '@/lib/uboq/security/stage-rbac':{assertUboqStageAuthorization:async()=>{if(denied)throw Error('PBAC_DENIED');}},
    '@/lib/uboq/security/document-permissions':{requireProjectDocumentPermission:async()=>{if(documentDenied)throw Error('DOCUMENT_PERMISSION_DENIED');}},
    '@/lib/uboq/security/document-access-policy':docPolicy,
    '@/lib/uboq/storage/vault-storage':{resolveUboqVaultStorageProvider:()=>({getAndVerify:async p=>{read++;assert.equal(p.expectedProjectId,'synthetic-project');assert.equal(p.expectedSha256Hash,'hash');if(corrupt)throw Error('INTEGRITY_CORRUPTION');return{buffer:Buffer.from('evidence')};}})}};
  return {get:()=>load('src/app/api/projects/[id]/documents/[docId]/download/route.ts',deps).GET(null,{params:Promise.resolve({id:'synthetic-project',docId:'synthetic-document'})}),inspect:()=>({query,read})};
}
test('download binds project/document, sanitizes filename and returns private attachment bytes',async()=>{
  const f=downloadFixture();const res=await f.get();assert.equal(res.status,200);assert.equal(await res.text(),'evidence');
  assert.equal(f.inspect().query.where.projectId,'synthetic-project');assert.equal(f.inspect().query.where.id,'synthetic-document');
  assert.equal(res.headers.get('cache-control'),'private, no-store');assert.equal(res.headers.get('x-content-type-options'),'nosniff');
  assert.ok(!res.headers.get('content-disposition').includes('\r'));assert.ok(!res.headers.get('content-disposition').includes('/'));
});
for(const [opts,status] of [[{denied:true},403],[{documentDenied:true},403],[{missing:true},404],[{corrupt:true},404]])test('download fails closed '+JSON.stringify(opts),async()=>{
  const f=downloadFixture(opts);const res=await f.get();assert.equal(res.status,status);if(!opts.corrupt)assert.equal(f.inspect().read,0);
});
test('real scanner rejects empty, oversized and magic/extension mismatches',()=>{
  const scan=load('src/lib/uboq/intake/security-guard.ts',{'node:crypto':crypto,'node:path':require('node:path'),'node:zlib':require('node:zlib'),xlsx:require('xlsx')}).scanUploadedDocumentSecurity;
  assert.throws(()=>scan('empty.csv',Buffer.alloc(0)),/EMPTY/);
  assert.throws(()=>scan('large.csv',Buffer.alloc(25*1024*1024+1)),/SIZE_EXCEEDED/);
  assert.throws(()=>scan('fake.csv',Buffer.from('%PDF-1.4 fixture'),'text/csv'),/MISMATCH/);
  assert.throws(()=>scan('valid.csv',Buffer.from('a,b\n1,2'),'application/pdf'),/MIME_MISMATCH/);
  const result=scan('valid.csv',Buffer.from('a,b\n1,2'),'text/csv');assert.equal(result.safe,true);
  for(const mime of [undefined,'','application/octet-stream','application/csv','application/vnd.ms-excel','text/csv; charset=utf-8']) {
    assert.equal(scan('valid.csv',Buffer.from('a,b\n1,2'),mime).safe,true);
  }
});


test('real scanner verifies ZIP central directory, descriptors and bounded inflation',()=>{
  const zlib=require('node:zlib');
  const scan=load('src/lib/uboq/intake/security-guard.ts',{
    'node:crypto':crypto,'node:path':require('node:path'),'node:zlib':zlib,xlsx:require('xlsx'),
  }).scanUploadedDocumentSecurity;
  const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // A valid ordinary workbook must remain supported.
  const XLSX=require('xlsx');
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Item','Qty'],['A',1]]),'BOQ');
  const ordinary=Buffer.from(XLSX.write(workbook,{bookType:'xlsx',type:'buffer'}));
  assert.equal(scan('ordinary.xlsx',ordinary,mime).safe,true);

  // With ZIP flag bit 3, local-header sizes are zero; only central sizes count.
  const descriptorZip=(data,reportedSize=data.length)=>{
    const name=Buffer.from('xl/workbook.xml');
    const compressed=zlib.deflateRawSync(data);
    const local=Buffer.alloc(30+name.length);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
    local.writeUInt16LE(8,6);local.writeUInt16LE(8,8);
    local.writeUInt16LE(name.length,26);name.copy(local,30);
    const descriptor=Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50,0);
    descriptor.writeUInt32LE(compressed.length,8);
    descriptor.writeUInt32LE(data.length,12);
    const central=Buffer.alloc(46+name.length);
    central.writeUInt32LE(0x02014b50,0);
    central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
    central.writeUInt16LE(8,8);central.writeUInt16LE(8,10);
    central.writeUInt32LE(compressed.length,20);
    central.writeUInt32LE(reportedSize,24);
    central.writeUInt16LE(name.length,28);name.copy(central,46);
    const eocd=Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50,0);
    eocd.writeUInt16LE(1,8);eocd.writeUInt16LE(1,10);
    eocd.writeUInt32LE(central.length,12);
    eocd.writeUInt32LE(local.length+compressed.length+descriptor.length,16);
    return Buffer.concat([local,compressed,descriptor,central,eocd]);
  };
  assert.equal(scan('descriptor.xlsx',descriptorZip(Buffer.from('<workbook/>')),mime).safe,true);
  const oversized=descriptorZip(Buffer.alloc(81*1024*1024,32));
  assert.ok(oversized.length<25*1024*1024);
  assert.throws(()=>scan('oversized.xlsx',oversized,mime),/ZIP_BOMB_BLOCKED/);
  const forged=descriptorZip(Buffer.alloc(2*1024*1024,32),1024);
  assert.throws(()=>scan('forged.xlsx',forged,mime),/ZIP_SIZE_MISMATCH/);
  const corrupt=Buffer.from(descriptorZip(Buffer.from('<workbook/>')));
  corrupt.writeUInt32LE(0,corrupt.length-22+16);
  assert.throws(()=>scan('corrupt.xlsx',corrupt,mime),/ZIP_DIRECTORY_INVALID/);
});



function officeZipFixture(entryName, content, { descriptor = false, reportedSize = content.length } = {}) {
  const zlib = require('node:zlib');
  const name = Buffer.from(entryName, 'utf8');
  const compressed = zlib.deflateRawSync(content);
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(descriptor ? 8 : 0, 6);
  local.writeUInt16LE(8, 8);
  if (!descriptor) {
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(reportedSize, 22);
  }
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  const dd = descriptor ? Buffer.alloc(16) : Buffer.alloc(0);
  if (descriptor) {
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(compressed.length, 8);
    dd.writeUInt32LE(content.length, 12);
  }
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(descriptor ? 8 : 0, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(reportedSize, 24);
  central.writeUInt16LE(name.length, 28);
  name.copy(central, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(local.length + compressed.length + dd.length, 16);
  return Buffer.concat([local, compressed, dd, central, eocd]);
}

test('real scanner caps ZIP entry count and preserves old adversarial classifications', () => {
  const guard = load('src/lib/uboq/intake/security-guard.ts', {
    'node:crypto': crypto, 'node:path': require('node:path'),
    'node:zlib': require('node:zlib'), xlsx: require('xlsx'),
  });
  const scan = guard.scanUploadedDocumentSecurity;
  assert.throws(() => scan('nested.xlsx', officeZipFixture('xl/payload.zip', Buffer.from('abc'))), /NESTED_ARCHIVE_BLOCKED/);
  assert.throws(() => scan('macro.xlsx', officeZipFixture('xl/vbaProject.bin', Buffer.from('abc'))), /MACRO_BLOCKED/);
  assert.throws(() => scan('bomb.xlsx', officeZipFixture('xl/workbook.xml', Buffer.from('x'), { reportedSize: 95 * 1024 * 1024 })), /ZIP_BOMB_BLOCKED/);

  const localParts = [], centralParts = [];
  let localOffset = 0;
  for (let i = 0; i < 2049; i++) {
    const name = Buffer.from('xl/e' + i + '.xml');
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    localParts.push(local); centralParts.push(central);
    localOffset += local.length;
  }
  const directory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(2049, 8);
  eocd.writeUInt16LE(2049, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  const tooMany = Buffer.concat([...localParts, directory, eocd]);
  assert.ok(tooMany.length < 25 * 1024 * 1024);
  assert.throws(() => scan('many.xlsx', tooMany), /ZIP_ENTRY_COUNT_EXCEEDED/);
});


test('real scanner rejects duplicate central directory references before inflation', () => {
  const scan = load('src/lib/uboq/intake/security-guard.ts', {
    'node:crypto': crypto, 'node:path': require('node:path'),
    'node:zlib': require('node:zlib'), xlsx: require('xlsx'),
  }).scanUploadedDocumentSecurity;
  const original = officeZipFixture('xl/workbook.xml', Buffer.from('<workbook/>'), {descriptor: true});
  const oldEnd = original.length - 22;
  const cdStart = original.readUInt32LE(oldEnd + 16);
  const cd = original.subarray(cdStart, oldEnd);
  const eocd = Buffer.from(original.subarray(oldEnd));
  eocd.writeUInt16LE(2, 8);
  eocd.writeUInt16LE(2, 10);
  eocd.writeUInt32LE(cd.length * 2, 12);
  const forged = Buffer.concat([original.subarray(0, oldEnd), cd, eocd]);
  assert.throws(
    () => scan('duplicate.xlsx', forged),
    /UBOQ_SEC_ZIP_DUPLICATE_ENTRY/,
  );
});




test('real scanner and XLSX extraction reject central-directory disagreement before streaming XLSX parser', async () => {
  const zlib = require('node:zlib');
  const XLSX = require('xlsx');
  const guard = load('src/lib/uboq/intake/security-guard.ts', {
    'node:crypto': crypto, 'node:path': require('node:path'),
    'node:zlib': zlib, xlsx: XLSX,
  });
  const realReader = load('src/lib/uboq/intake/xlsx-streaming-reader.ts', {
    'node:stream': require('node:stream'),
    'node:zlib': zlib,
    './security-guard': guard,
  });
  let streamInvocations = 0;
  const observedReader = {
    ...realReader,
    streamVerifiedXlsxWorksheets: async (...args) => {
      streamInvocations++;
      return realReader.streamVerifiedXlsxWorksheets(...args);
    },
  };
  const reconciler = load('src/lib/uboq/awarded-boq-reconciler.ts', {});
  const contractExtractor = load('src/lib/uboq/contract-document-extractor.ts', {});
  const parser = load('src/lib/uboq/intake/parsers.ts', {
    xlsx: XLSX, 'csv-parse/sync': require('csv-parse/sync'),
    '../field-catalog': { resolveCanonicalFieldId: () => null },
    './security-guard': guard,
    './xlsx-streaming-reader': observedReader,
    '../awarded-boq-reconciler': reconciler,
    '../contract-document-extractor': contractExtractor,
  });

  // A normal workbook must still reach the REAL streaming XLSX parser and produce BOQ data.
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Item Code', 'Work Description', 'Unit', 'Quantity', 'Unit Rate'],
    ['P1-01', 'Excavation', 'cu.m', 3, 100],
  ]), 'BOQ');
  const ordinary = Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }));
  const ordinaryResult = await parser.extractUniversalDocumentPackage('ordinary.xlsx', ordinary);
  assert.ok(streamInvocations > 0, 'Ordinary XLSX must use real streaming XLSX reader');
  assert.ok(ordinaryResult.candidates.some(c => c.mappedFields.item_code === 'P1-01'),
    'Legitimate BOQ row should remain extractable');

  // The scanner's old EOCD selection chose the outer directory whose ZIP
  // comment ends exactly at EOF, whereas ExcelJS/JSZip picked the last EOCD
  // signature within that comment. Only the latter lists this >100:1 entry.
  const outerEnd = ordinary.length - 22;
  assert.equal(ordinary.readUInt32LE(outerEnd), 0x06054b50);
  assert.equal(ordinary.readUInt16LE(outerEnd + 20), 0);
  const origDirOffset = ordinary.readUInt32LE(outerEnd + 16);
  const origDirSize = ordinary.readUInt32LE(outerEnd + 12);
  assert.equal(origDirOffset + origDirSize, outerEnd);
  const originalDirectory = ordinary.subarray(origDirOffset, outerEnd);
  const originalCount = ordinary.readUInt16LE(outerEnd + 10);

  const hiddenData = Buffer.alloc(1024 * 1024, 65);
  const compressed = zlib.deflateRawSync(hiddenData);
  assert.ok(hiddenData.length / compressed.length > 100);
  const name = Buffer.from('xl/media/unchecked-media.bin');
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(hiddenData.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  const unverifiedRecordOffset = ordinary.length;

  const extraCentral = Buffer.alloc(46 + name.length);
  extraCentral.writeUInt32LE(0x02014b50, 0);
  extraCentral.writeUInt16LE(20, 4);
  extraCentral.writeUInt16LE(20, 6);
  extraCentral.writeUInt16LE(8, 10);
  extraCentral.writeUInt32LE(compressed.length, 20);
  extraCentral.writeUInt32LE(hiddenData.length, 24);
  extraCentral.writeUInt16LE(name.length, 28);
  extraCentral.writeUInt32LE(unverifiedRecordOffset, 42);
  name.copy(extraCentral, 46);

  const alternateDirOffset = ordinary.length + local.length + compressed.length;
  const alternateDirSize = originalDirectory.length + extraCentral.length;
  const alternateEnd = Buffer.alloc(22);
  alternateEnd.writeUInt32LE(0x06054b50, 0);
  alternateEnd.writeUInt16LE(originalCount + 1, 8);
  alternateEnd.writeUInt16LE(originalCount + 1, 10);
  alternateEnd.writeUInt32LE(alternateDirSize, 12);
  alternateEnd.writeUInt32LE(alternateDirOffset, 16);
  // The alternate EOCD must NOT itself terminate at EOF. This is the mismatch.
  const suffix = Buffer.from('AFTER-ALT-EOCD');
  const zipComment = Buffer.concat([
    local, compressed, originalDirectory, extraCentral, alternateEnd, suffix,
  ]);
  assert.ok(zipComment.length < 65535, 'Reproduction remains bounded');
  const outerEocd = Buffer.from(ordinary.subarray(outerEnd));
  outerEocd.writeUInt16LE(zipComment.length, 20);
  const conflicting = Buffer.concat([ordinary.subarray(0, outerEnd), outerEocd, zipComment]);
  assert.ok(conflicting.length < 25 * 1024 * 1024);
  assert.ok(conflicting.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) > outerEnd);

  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  assert.throws(() => guard.scanUploadedDocumentSecurity('disagreement.xlsx', conflicting, mime),
    /UBOQ_SEC_ZIP_AMBIGUOUS_DIRECTORY/);
  const before = streamInvocations;
  await assert.rejects(() => parser.extractUniversalDocumentPackage('disagreement.xlsx', conflicting),
    /UBOQ_SEC_ZIP_AMBIGUOUS_DIRECTORY/);
  assert.equal(streamInvocations, before,
    'The real XLSX extraction path must reject before invoking the streaming XLSX reader, not inflate unverified media');
});


test('real WP2 ZIP fixture helper preserves security classifications', () => {
  // Exercise the actual WP2 generator in isolation; never invoke WP2 live DB checks.
  const file = 'scripts/uboq/run-wp2-local-verification.ts';
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('function buildMinimalZipEntry(');
  const end = source.indexOf('\nasync function generateMultiPageNativePdfBuffer()', start);
  assert.ok(start >= 0 && end > start, 'WP2 archive fixture helper must exist');
  const helperSource = "import zlib from 'node:zlib';\n" +
    source.slice(start, end) + '\nexport { buildMinimalZipEntry };';
  const helper = load(file, { 'node:zlib': require('node:zlib') }, {}, helperSource);
  const guard = load('src/lib/uboq/intake/security-guard.ts', {
    'node:crypto': crypto, 'node:path': require('node:path'),
    'node:zlib': require('node:zlib'), xlsx: require('xlsx'),
  });
  const make = helper.buildMinimalZipEntry;
  assert.equal(typeof make, 'function');
  assert.throws(() => guard.scanUploadedDocumentSecurity(
    'nested.xlsx', make('xl/payload.zip', Buffer.from('nested')),
  ), /UBOQ_SEC_NESTED_ARCHIVE_BLOCKED/);
  assert.throws(() => guard.scanUploadedDocumentSecurity(
    'macro.xlsx', make('xl/vbaProject.bin', Buffer.from('macro')),
  ), /UBOQ_SEC_MACRO_BLOCKED/);
  assert.throws(() => guard.scanUploadedDocumentSecurity(
    'bomb.xlsx', make('xl/workbook.xml', Buffer.from('x'), 95 * 1024 * 1024),
  ), /UBOQ_SEC_ZIP_BOMB_BLOCKED/);
  assert.equal(guard.scanUploadedDocumentSecurity(
    'normal.xlsx', make('xl/workbook.xml', Buffer.from('<workbook/>')),
  ).detectedFormat, 'XLSX');
});


test('DOCX descriptor entry extraction preserves BOQ table candidates', async () => {
  const guard = load('src/lib/uboq/intake/security-guard.ts', {
    'node:crypto': crypto, 'node:path': require('node:path'),
    'node:zlib': require('node:zlib'), xlsx: require('xlsx'),
  });
  const realReader = load('src/lib/uboq/intake/xlsx-streaming-reader.ts', {
    'node:stream': require('node:stream'),
    'node:zlib': require('node:zlib'),
    './security-guard': guard,
  });
  const reconciler = load('src/lib/uboq/awarded-boq-reconciler.ts', {});
  const contractExtractor = load('src/lib/uboq/contract-document-extractor.ts', {});
  const parser = load('src/lib/uboq/intake/parsers.ts', {
    xlsx: require('xlsx'),
    'csv-parse/sync': require('csv-parse/sync'),
    '../field-catalog': { resolveCanonicalFieldId: () => null },
    './security-guard': guard,
    './xlsx-streaming-reader': realReader,
    '../awarded-boq-reconciler': reconciler,
    '../contract-document-extractor': contractExtractor,
  });
  const xml = Buffer.from('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>' +
    '<w:tr><w:tc><w:p><w:t>Item Code</w:t></w:p></w:tc><w:tc><w:p><w:t>Work Description</w:t></w:p></w:tc><w:tc><w:p><w:t>Unit</w:t></w:p></w:tc><w:tc><w:p><w:t>Quantity</w:t></w:p></w:tc><w:tc><w:p><w:t>Unit Rate</w:t></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:t>DOC-01</w:t></w:p></w:tc><w:tc><w:p><w:t>Steel Staircase</w:t></w:p></w:tc><w:tc><w:p><w:t>pcs</w:t></w:p></w:tc><w:tc><w:p><w:t>5</w:t></w:p></w:tc><w:tc><w:p><w:t>700</w:t></w:p></w:tc></w:tr>' +
    '</w:tbl></w:body></w:document>');
  const zip = officeZipFixture('word/document.xml', xml, { descriptor: true });
  assert.equal(guard.scanUploadedDocumentSecurity('table.docx', zip).detectedFormat, 'DOCX');
  const extracted = await parser.extractUniversalDocumentPackage('table.docx', zip);
  assert.equal(extracted.blockingErrors.length, 0);
  assert.equal(extracted.candidates.length, 1);
  assert.equal(extracted.candidates[0].mappedFields.item_code, 'DOC-01');
  assert.equal(extracted.candidates[0].mappedFields.work_description, 'Steel Staircase');
  assert.equal(Number(extracted.candidates[0].mappedFields.approved_qty), 5);
});


function vaultModule(env={},blob={}) {
  return load('src/lib/uboq/storage/vault-storage.ts',{'node:crypto':crypto,'node:fs/promises':require('node:fs/promises'),'node:path':require('node:path'),'@vercel/blob':blob},env);
}
test('private encrypted vault concurrent writes recover verified existing immutable object',async()=>{
  class BlobNotFoundError extends Error {}
  let bytes,pathname,heads=0,release;
  const barrier=new Promise(r=>release=r);
  const blob={BlobNotFoundError,head:async()=>{if(++heads===2)release();await barrier;throw new BlobNotFoundError();},
    put:async(p,b,options)=>{assert.equal(options.allowOverwrite,false);if(bytes)throw Error('blob already exists');pathname=p;bytes=b;},
    get:async()=>({statusCode:200,blob:{pathname},stream:new ReadableStream({start(c){c.enqueue(bytes);c.close();}})})};
  const Provider=vaultModule({UBOQ_VAULT_BLOB_READ_WRITE_TOKEN:'vercel_blob_rw_fixture_secret',UBOQ_VAULT_ENCRYPTION_KEY:'0'.repeat(64),UBOQ_VAULT_ENV_NAMESPACE:'fixture'},blob).VercelBlobPrivateVaultProvider;
  const provider=new Provider();const buffer=Buffer.from('immutable evidence');const sha=crypto.createHash('sha256').update(buffer).digest('hex');
  const params={projectId:'synthetic-project',sha256Hash:sha,buffer,fileName:'evidence.csv',mimeType:'text/csv'};
  const receipts=await Promise.all([provider.putImmutableAndVerify(params),provider.putImmutableAndVerify(params)]);
  assert.equal(receipts.filter(r=>r.newlyCreated).length,1);
  assert.ok(!bytes.includes(buffer));
  await assert.rejects(provider.getAndVerify({storageUri:receipts[0].storageUri,expectedProjectId:'another-project',expectedSha256Hash:sha}),/CROSS_PROJECT/);
  bytes[bytes.length-1]^=1;
  await assert.rejects(provider.getAndVerify({storageUri:receipts[0].storageUri,expectedProjectId:'synthetic-project',expectedSha256Hash:sha}));
});
test('local disposable vault sequential replay, input hash and project binding',async()=>{
  const path=require('node:path');const root=path.resolve('artifacts/phase9-vault-'+crypto.randomUUID());
  assert.ok(root.startsWith(path.resolve('artifacts')+path.sep));
  const provider=vaultModule({UBOQ_VAULT_BACKEND:'local_durable',UBOQ_LOCAL_VAULT_DIR:root,NODE_ENV:'test'}).resolveUboqVaultStorageProvider();
  const buffer=Buffer.from('synthetic fixture');const sha=crypto.createHash('sha256').update(buffer).digest('hex');
  const p={projectId:'synthetic-project',sha256Hash:sha,buffer,fileName:'evidence.csv',mimeType:'text/csv'};
  const first=await provider.putImmutableAndVerify(p);assert.equal(first.newlyCreated,true);
  assert.equal((await provider.putImmutableAndVerify(p)).newlyCreated,false);
  await assert.rejects(provider.putImmutableAndVerify({...p,buffer:Buffer.from('different')}),/HASH_MISMATCH/);
  await assert.rejects(provider.getAndVerify({storageUri:first.storageUri,expectedProjectId:'other',expectedSha256Hash:sha}),/CROSS_PROJECT/);
});

function walk(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of [node.props?.children].flat(Infinity)){const result=walk(child,predicate);if(result)return result;}return null;}
const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
test('document register query and rendered rows stay project-scoped without vault URI',async()=>{
  let query;
  const db={$transaction:async fn=>fn(db),project:{findUnique:async()=>({id:'synthetic-project',name:'Synthetic',projectCategory:'CORPORATE'})},
    uboqSourceDocument:{findMany:async args=>{query=args;return[{id:'doc',fileName:'evidence.csv',documentRole:'CONTRACT',byteSize:5,createdAt:new Date(),sha256Hash:'hash',snapshots:[]}];}},rolePermission:{findFirst:async()=>null}};
  const Client=()=>{};
  const contractExtractor = load('src/lib/uboq/contract-document-extractor.ts', {});
  const page=load('src/app/projects/[id]/documents/page.tsx',{'react/jsx-runtime':jsx,'next/link':{default:()=>{}},'next/navigation':{redirect:()=>{throw Error('redirect');}},
    '@/lib/prisma':{prisma:db},'@/lib/dal/auth':{verifyOperationalSession:async()=>actor},'@/lib/uboq/project-ownership':rls,
    '@/lib/uboq/security/stage-rbac':{assertUboqStageAuthorization:async()=>{},isRolePermittedForUboqStage:()=>true},
    '@/lib/uboq/security/document-permissions':{requireProjectDocumentPermission:async()=>{}},
    '@/lib/uboq/security/document-access-policy':load('src/lib/uboq/security/document-access-policy.ts',{}),
    './ProjectDocumentIntakeClient':Client,
    '../ContractReconciliationBanner':{default:()=>null},
    '@/lib/uboq/contract-document-extractor':contractExtractor,
    '@/lib/uboq/document-processing-overlay':load('src/lib/uboq/document-processing-overlay.ts',{'./contract-document-extractor':contractExtractor})}).default;
  const tree=await page({params:Promise.resolve({id:'synthetic-project'})});const client=walk(tree,n=>n.type===Client);
  assert.equal(query.where.projectId,'synthetic-project');assert.equal(query.select.storageUri,undefined);
  assert.equal(client.props.files.length,1);assert.equal(client.props.canUploadEvidence,false);assert.ok(!JSON.stringify(client.props).includes('storageUri'));
});
test('document UI requires explicit tax confirmation then uploads files individually with partial failure',async()=>{
  let index=0,refreshes=0;const state=[];const requests=[];
  const ref={current:{files:[new File(['a'],'one.csv'),new File(['b'],'two.csv')],value:'selected'}};
  const docClassifier = load('src/lib/uboq/document-classifier.ts', {});
  const component=load('src/app/projects/[id]/documents/ProjectDocumentIntakeClient.tsx',{
    'react/jsx-runtime':jsx,react:{useRef:()=>ref,useState:initial=>{const i=index++;if(!(i in state))state[i]=initial;return[state[i],v=>state[i]=v];}},
    'next/navigation':{useRouter:()=>({refresh:()=>refreshes++})},'next/link':{default:()=>{}},
    '@/lib/uboq/document-classifier':docClassifier}, {},undefined,
    {fetch:async(url,options)=>{requests.push({url,form:options.body});return{ok:requests.length===1,status:requests.length===1?201:400,json:async()=>({error:'synthetic rejection'})};}}).default;
  const props={projectId:'synthetic-project',sector:'CORPORATE',canStageBoq:true,canUploadEvidence:true,files:[]};
  const render=()=>{index=0;return component(props);};
  let tree=render();await walk(tree,n=>n.type==='button').props.onClick();assert.equal(requests.length,0);
  const tax=walk(tree,n=>n.type==='select'&&n.props.required);tax.props.onChange({target:{value:'CORP_PH_VAT_EXCL_12'}});
  tree=render();await walk(tree,n=>n.type==='button').props.onClick();assert.equal(requests.length,2);
  assert.equal(requests[0].form.get('taxProfileCode'),'CORP_PH_VAT_EXCL_12');assert.equal(requests[0].url,'/api/uboq/intake');
  assert.equal(refreshes,1);assert.equal(state[3].length,2);assert.match(state[3][1],/synthetic rejection/);
});


function projectListingFixture(realRole, simulatedRole) {
  const queries = [];
  let cookieReads = 0;
  const prisma = {
    user: {
      findUnique: async ({ where }) => {
        assert.equal(where.id, 'authenticated-user');
        return { id: 'authenticated-user', role: realRole };
      },
      findMany: async () => [],
    },
    project: {
      findMany: async (args) => {
        queries.push(args);
        return [];
      },
    },
  };
  const jsx = (type, props) => ({ type, props });
  const projectOwnership = load('src/lib/uboq/project-ownership.ts', {
    'node:async_hooks': require('node:async_hooks'),
    'node:crypto': require('node:crypto'),
  });
  const projectDiscovery = load('src/lib/uboq/project-discovery.ts', { './project-ownership': projectOwnership });
  const deps = {
    '@/lib/dal/auth': { verifySession: async () => ({ id: 'authenticated-user', role: realRole }) },
    './page.module.css': {},
    '@/lib/prisma': { prisma },
    '@/lib/uboq/project-discovery': projectDiscovery,
    '@/lib/projects/manager-eligibility': load('src/lib/projects/manager-eligibility.ts', {}),
    '@/lib/projects/timeline': load('src/lib/projects/timeline.ts', {}),
    'next/link': () => null,
    'next/headers': { cookies: async () => {
      cookieReads++;
      return { get: key => key === 'simulatedRole' ? { value: simulatedRole } : null };
    } },
    '@/components/PermissionGuard': () => null,
    '@/lib/permissions': { getUserPermissions: async () => ({ PROJECT_MANAGEMENT: { canCreate: true } }) },
    './ProjectStartButton': () => null,
    './ManagerAssigner': () => null,
    './DeleteProjectButton': () => null,
    './ProjectDirectoryClient': () => null,
    '@/lib/company-scope': {
      resolveAuthoritativeCompanyScope: async () => ({
        mode: 'ALL_COMPANIES',
        scopeValue: 'ALL_COMPANIES',
        scopeLabel: 'All Authorized Companies',
        isAllCompanies: true,
        activeCompanyId: null,
        activeCompany: null,
        authorizedCompanies: [{ id: 'cmp_jejors_construction', code: 'JEJORS', legalName: 'Jejors Construction Corporation', status: 'ACTIVE', isDefault: true, defaultCurrency: 'PHP', fiscalYearStartMonth: 1, companyRole: null }],
        authorizedCompanyIds: ['cmp_jejors_construction'],
        isGlobalAdmin: ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(realRole),
        canViewAllCompaniesOption: true,
        staleCompanyCookieDetected: false,
      }),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol('Fragment') },
  };
  return {
    page: load('src/app/projects/page.tsx', deps).default,
    queries,
    getCookieReads: () => cookieReads,
  };
}

test('server project list ignores simulated role for database scope', async () => {
  for (const role of ['PROJECT_MANAGER', 'PROJECT_DIRECTOR', 'DIRECTORS', 'ADMINISTRATOR']) {
    const f = projectListingFixture(role, 'SUPER_ADMIN');
    await f.page();
    assert.equal(f.queries.length, 1, 'exactly one project listing query');
    const where = f.queries[0].where;
    assert.equal(where.userAssignments.some.userId, 'authenticated-user');
    assert.equal(where.userAssignments.some.assignmentStatus, 'active');
    assert.equal(f.getCookieReads(), 0, 'mutable simulation cookie must not drive the data-query boundary');
  }
});

test('real global admin can list projects without simulated cookie escalation', async () => {
  for (const role of ['SUPER_ADMIN', 'SYSTEM_ADMIN']) {
    const f = projectListingFixture(role, 'FINANCE_OFFICER');
    await f.page();
    assert.equal(Object.keys(f.queries[0].where).length, 0, 'global role has no project-assignment query filter');
    assert.equal(f.getCookieReads(), 0);
  }
});


function backendStatsFixture(realRole, simulatedRole, activeProjectId = 'unassigned-project') {
  const captures = { projectCount: null, materialRequest: null };
  let statsHandler;
  const db = {
    project: {
      findUnique: async () => ({ id: activeProjectId }),
      count: async ({ where }) => { captures.projectCount = where; return 0; },
    },
    user: {
      findUnique: async () => ({
        role: realRole,
        projectAssignments: [{ projectId: 'assigned-project', assignmentStatus: 'active' }],
      }),
      count: async () => 0,
    },
    materialRequest: {
      count: async ({ where }) => {
        captures.materialRequest = where;
        throw Error('STOP_AFTER_SCOPE_CAPTURES');
      },
    },
  };
  const router = {
    get(path, handler) {
      if (path === '/dashboard-stats') statsHandler = handler;
    },
    post() {}, delete() {},
  };
  load('apps/aws-backend/src/routes/projects.ts', {
    '../lib/h02ProjectMutation': { invokeH02ProjectMutation: async () => {} },
    '../lib/projectTimeline': load('apps/aws-backend/src/lib/projectTimeline.ts', {}),
    '../lib/prismaRls': { backendPrisma: db },
    'express': { Router: () => router },
    '@prisma/client': { PrismaClient: class { constructor() { return db; } } },
  });
  assert.equal(typeof statsHandler, 'function');
  let status = null;
  const res = { status(code) { status = code; return this; }, json() { return this; } };
  const req = { headers: {
    'x-user-session': 'authenticated-user',
    'x-simulated-role': simulatedRole,
    'x-active-project-id': activeProjectId,
  }};
  return {
    run: async () => { await statsHandler(req, res); return status; },
    captures,
  };
}

test('backend stats ignore forged simulated admin role and unauthorized active project', async () => {
  for (const role of ['PROJECT_DIRECTOR', 'PROJECT_MANAGER', 'DIRECTORS', 'ADMINISTRATOR']) {
    const f = backendStatsFixture(role, 'SUPER_ADMIN', 'unassigned-project');
    assert.equal(await f.run(), 500, 'synthetic stop after project scope capture');
    assert.equal(JSON.stringify(f.captures.projectCount.id), JSON.stringify({ in: ['assigned-project'] }));
    assert.equal(JSON.stringify(f.captures.materialRequest.projectId), JSON.stringify({ in: ['assigned-project'] }));
  }
});

test('backend stats honor real admin and legitimate assigned project selection', async () => {
  const admin = backendStatsFixture('SUPER_ADMIN', 'PROJECT_MANAGER', 'unassigned-project');
  assert.equal(await admin.run(), 500);
  assert.equal(admin.captures.projectCount.id, undefined);
  assert.equal(admin.captures.materialRequest.projectId, 'unassigned-project');
  const assigned = backendStatsFixture('PROJECT_MANAGER', 'SUPER_ADMIN', 'assigned-project');
  assert.equal(await assigned.run(), 500);
  assert.equal(JSON.stringify(assigned.captures.projectCount.id), JSON.stringify({ in: ['assigned-project'] }));
  assert.equal(assigned.captures.materialRequest.projectId, 'assigned-project');
});


// --- PR #32 Hardening Acceptance Tests (Req 1A-1F across project-intake, snapshot-orchestrator, /api/uboq/intake & /api/projects/[id]/documents) ---
test('PR32 Req 1B: createProjectProfile acquires advisory lock and rechecks inside same transaction for concurrent verified contract creations', async () => {
  const storedProjects = [];
  const lockCalls = [];
  let lockQueue = Promise.resolve();
  const acquireLock = () => {
    let release;
    const prev = lockQueue;
    lockQueue = new Promise((r) => { release = r; });
    return prev.then(() => release);
  };

  let createdCount = 0;
  const db = {
    rolePermission: { findFirst: async () => ({ id: 'grant' }) },
    project: { findMany: async () => [...storedProjects] },
    $transaction: async (fn) => {
      let release = null;
      const tx = {
        $executeRaw: async (strings, ...values) => {
          const sql = strings.join('?');
          if (/pg_advisory_xact_lock/i.test(sql)) {
            lockCalls.push(values[0]);
            release = await acquireLock();
            await new Promise((r) => setTimeout(r, 10));
          }
        },
        project: { findMany: async () => [...storedProjects] },
        $queryRaw: async (strings, ...values) => {
          const sql = strings.join('?');
          if (/phase9_check_project_identity_scope/i.test(sql)) {
            throw Object.assign(new Error('function public.phase9_check_project_identity_scope does not exist'), { code: '42883' });
          }
          if (/phase9_create_project_profile/i.test(sql)) {
            createdCount++;
            storedProjects.push({
              id: values[0],
              name: values[1],
              client: values[2],
              contractNumber: values[4],
              projectCategory: values[5],
              contractAmount: 0,
              boqLocked: false,
              managerId: actor.userId,
              userAssignments: [{ id: 'ua-creator' }],
              uboqOperationalSnapshots: [],
              uboqContractAuthorities: [],
              awardedBoqItems: [],
            });
          }
          return [];
        },
      };
      try {
        return await fn(tx);
      } finally {
        if (release) release();
      }
    },
  };

  const timelineMod = load('src/lib/projects/timeline.ts', {});
  const managerMod = load('src/lib/projects/manager-eligibility.ts', {});
  const headerCtxMod = { resolveEffectiveHeaderAccessContext: (role, sim) => ({ isSimulating: Boolean(sim && sim !== role), activePreviewRoleCode: sim || null }) };
  const action = load('src/app/actions/project-intake.ts', {
    '@/lib/prisma': { prisma: db },
    '@/lib/dal/auth': { verifyOperationalSession: async () => actor },
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/uboq/ux-helpers': headerCtxMod,
    'node:crypto': crypto,
    '@/lib/uboq/project-ownership': { applyProjectRlsSessionVars: async () => {} },
    '@/lib/uboq/document-ownership-guard': ownershipGuard(),
    '@/lib/uboq/project-discovery': { listAuthorizedProjects: async () => ({ status: 'OK', projects: [] }) },
    '@/lib/projects/timeline': timelineMod,
    '@/lib/projects/manager-eligibility': managerMod,
    '@/lib/company-scope': {
      assertActorAuthorizedForCompany: async (_a, cid) =>
        cid === 'cmp_jejors_construction'
          ? { ok: true, company: { id: 'cmp_jejors_construction', code: 'JEJORS', legalName: 'Jejors Construction Corporation', status: 'ACTIVE' }, isGlobalAdmin: true, isCompanyAdmin: true }
          : { ok: false, error: 'Unauthorized company', code: 'UNAUTHORIZED_COMPANY_ACCESS' },
      listAuthorizedCompanies: async () => ({ companies: [], isGlobalAdmin: true, usedDiscoveryRpc: false }),
    },
    'next/cache': { revalidatePath: () => {} },
  }).createProjectProfile;

  const makeForm = (name, token) => {
    const f = new FormData();
    f.set('name', name);
    f.set('client', 'UP-Philippine General Hospital');
    f.set('contractNumber', 'PGH-2026-CONC-001');
    f.set('sector', 'GOVERNMENT');
    f.set('companyId', 'cmp_jejors_construction');
    f.set('submissionToken', token);
    return f;
  };

  const [res1, res2] = await Promise.all([
    action(makeForm('PGH HVAC Concurrent One', 'token-concurrent-11111111')),
    action(makeForm('PGH HVAC Concurrent Two', 'token-concurrent-22222222')),
  ]);

  assert.equal(lockCalls.length, 2, 'Both concurrent requests must acquire pg_advisory_xact_lock');
  assert.equal(createdCount, 1, 'Post-lock in-transaction recheck must allow at most ONE created project');
  const winners = [res1, res2].filter((r) => Boolean(r.projectId));
  const blocked = [res1, res2].filter((r) => r.code === 'PROJECT_ALREADY_EXISTS');
  assert.equal(winners.length, 1);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].canOpenExistingProject, true);
  assert.equal(blocked[0].existingProjectId, winners[0].projectId);
});

test('PR32 Req 1C: ingestAndStageProjectUboqPackage persists canonical documentOwnership in metadataJson', async () => {
  let persistedMetadata = null;
  const fakeBoqVerification = {
    calculationCheck: 'PASS',
    formulaCheck: 'PASS',
    workbookStatedGrandTotal: 550000,
    recalculatedTotal: 550000,
    roundingDecimals: 2,
    counts: { totalRows: 2, payItems: 2, subtotals: 0, grandTotals: 0, headersOrNotes: 0 },
    priceComponents: { hasDirectCost: false, hasIndirectCost: false, hasUnitPrice: true },
    discrepancies: [],
    classifiedRows: [
      { rowNumber: 2, classification: 'PAY_ITEM', itemCode: 'M-101', description: 'Chiller', unit: 'unit', quantity: 2, unitPrice: 150000, lineAmount: 300000, recalculatedAmount: 300000 },
      { rowNumber: 3, classification: 'PAY_ITEM', itemCode: 'M-102', description: 'Piping', unit: 'length', quantity: 50, unitPrice: 5000, lineAmount: 250000, recalculatedAmount: 250000 },
    ],
  };

  const vault = {
    backendName: 'LOCAL_DISK_VAULT',
    putImmutableAndVerify: async () => ({ storageUri: 'fixture://boq', backend: 'LOCAL_DISK_VAULT', sha256Hash: 'b'.repeat(64), verifiedReadBackSha256: 'b'.repeat(64), byteSize: 10, newlyCreated: true }),
    getAndVerify: async () => ({ buffer: Buffer.from('fixture') }),
    deleteOrphanIfCreated: async () => {},
  };
  const db = {
    $transaction: async (fn) => fn(db),
    uboqSourceDocument: {
      findUnique: async () => null,
      create: async ({ data }) => {
        persistedMetadata = data.metadataJson;
        return { id: 'doc-persisted-1', ...data };
      },
    },
    uboqDocumentSection: { create: async () => ({ id: 'sec-1' }) },
    uboqExtractionCandidate: { create: async () => ({ id: 'cand-1' }) },
    uboqOperationalSnapshot: { findFirst: async () => null, create: async ({ data }) => ({ id: 'snap-1', ...data }) },
    uboqTaxPricingProfile: { findFirst: async () => ({ id: 'tp-1', profileCode: 'CORP_PH_VAT_EXCL_12', vatRatePct: 12, vatIncludedInUnitRate: false, defaultOcmPct: 0, defaultProfitPct: 0 }) },
    uboqContractAuthority: { findFirst: async () => null, create: async () => ({ id: 'ca-1' }) },
    uboqAwardedPhaseLine: { create: async () => ({ id: 'pl-1' }) },
    uboqConsolidationGroup: { create: async () => ({ id: 'cg-1' }) },
    uboqCanonicalResourceAccount: { findFirst: async () => null, create: async () => ({ id: 'acc-1' }) },
    uboqProcurementResourceRequirement: { create: async () => ({ id: 'prr-1' }) },
    uboqValidationException: { create: async () => ({ id: 'ex-1' }) },
  };

  const deps = {
    'node:crypto': crypto,
    '../intake/parsers': {
      extractUniversalDocumentPackage: async () => ({
        security: { safe: true, findings: [], sha256Hash: 'b'.repeat(64), magicSignature: '504b', canonicalMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', detectedFormat: 'XLSX' },
        blockingErrors: [],
        sections: [{ sectionType: 'WORKSHEET', sheetOrPageRef: 'BOQ', sectionTitle: 'BOQ', displayOrder: 0, headerMap: {} }],
        candidates: [],
        awardedBoqVerification: fakeBoqVerification,
      }),
    },
    '../field-catalog': { CANONICAL_FIELD_MAP: {}, resolveCanonicalFieldId: (x) => x },
    '../uom-registry': { normalizeUom: () => ({ normalizedCode: 'UNIT', dimensionFamily: 'COUNT' }) },
    '../validation-engine': { buildSafePhaseConsolidation: () => ({ groups: [], issues: [] }), computeSpecSignatureHash: () => 'hash' },
    '../tax-engine': taxEngine(),
    '../resource-ledger': {},
    '../storage/vault-storage': { resolveUboqVaultStorageProvider: () => vault },
    '../security/stage-rbac': { assertUboqStageAuthorization: async () => {} },
    '../project-ownership': rls,
    '../document-ownership-guard': ownershipGuard(),
  };

  const { ingestAndStageProjectUboqPackage } = load('src/lib/uboq/adapters/snapshot-orchestrator.ts', deps);
  await ingestAndStageProjectUboqPackage(db, {
    projectId: 'proj-owner-1',
    uploadedByUserId: actor.userId,
    fileName: 'Awarded_BOQ.xlsx',
    buffer: Buffer.from('fixture'),
    sectorType: 'CORPORATE',
    taxProfileCode: 'CORP_PH_VAT_EXCL_12',
  });

  assert.ok(persistedMetadata && persistedMetadata.documentOwnership, 'documentOwnership MUST be persisted in UboqSourceDocument.metadataJson');
  assert.equal(persistedMetadata.documentOwnership.kind, 'BOQ_SUBSTANTIVE');
  assert.ok(persistedMetadata.documentOwnership.boqStructureHash, 'Canonical boqStructureHash MUST be persisted');
  assert.equal(persistedMetadata.documentOwnership.payItemCount, 2);
  assert.equal(persistedMetadata.documentOwnership.recalculatedTotal, 550000);
});

test('PR32 Req 1A/1E/1F: BOTH /api/uboq/intake and /api/projects/[id]/documents consistently hard-block (422) approved cross-project duplicates regardless of confirm/revision flags', async () => {
  const approvedCrossDoc = {
    id: 'doc-approved-other',
    projectId: 'proj-approved-other',
    fileName: 'Approved_PGH_BOQ.xlsx',
    storageUri: 'vault://other/doc',
    sha256Hash: 'a'.repeat(64),
    documentRole: 'CONTRACT_BOQ',
    metadataJson: { documentOwnership: { kind: 'BOQ_SUBSTANTIVE', boqStructureHash: '9'.repeat(64), contractRefs: ['PGH2026001'] } },
    snapshots: [{ id: 'snap-approved-1' }],
    project: {
      contractNumber: 'PGH-2026-001',
      contractAmount: 43106674.89,
      boqLocked: true,
      managerId: 'someone-else',
      userAssignments: [],
      uboqOperationalSnapshots: [{ id: 'snap-approved-1' }],
      uboqContractAuthorities: [],
      awardedBoqItems: [],
    },
  };

  // 1. /api/projects/[id]/documents -> HTTP 422 even with confirmProjectAssociation=true, zero vault/DB writes, zero privacy leak
  const ef = evidenceFixture();
  ef.db.uboqSourceDocument.findMany = async (args) => (args?.where?.projectId?.not ? [approvedCrossDoc] : []);
  const resDoc = await ef.post()(request({ documentRole: 'CONTRACT', confirmProjectAssociation: 'true' }), ef.context);
  assert.equal(resDoc.status, 422);
  const bodyDoc = await resDoc.json();
  assert.equal(bodyDoc.error, 'UBOQ_CROSS_PROJECT_DUPLICATE_BLOCKED');
  assert.equal(bodyDoc.owningProjectId, null, 'Unauthorized actor must not receive confidential owningProjectId');
  assert.equal(bodyDoc.canOpenExistingProject, false);
  assert.equal(ef.counts().writes, 0);

  // 2. /api/uboq/intake -> HTTP 422 even with confirmProjectAssociation=true AND allowDuplicateNewRevision=true, zero staging calls
  const inf = intakeFixture({
    '@/lib/uboq/intake/security-guard': { scanUploadedDocumentSecurity: () => ({ safe: true, findings: [], detectedFormat: 'CSV', sha256Hash: 'a'.repeat(64) }) },
  });
  inf.db.uboqSourceDocument.findMany = async (args) => (args?.where?.projectId?.not ? [approvedCrossDoc] : []);
  const resIntake = await inf.post(request({
    sectorType: 'CORPORATE',
    taxProfileCode: 'CORP_PH_VAT_EXCL_12',
    confirmProjectAssociation: 'true',
    allowDuplicateNewRevision: 'true',
  }));
  assert.equal(resIntake.status, 422);
  const bodyIntake = await resIntake.json();
  assert.equal(bodyIntake.error, 'UBOQ_CROSS_PROJECT_DUPLICATE_BLOCKED');
  assert.equal(bodyIntake.owningProjectId, null, 'Unauthorized actor must not receive confidential owningProjectId');
  assert.equal(bodyIntake.canOpenExistingProject, false);
  assert.equal(inf.calls.length, 0);
});
