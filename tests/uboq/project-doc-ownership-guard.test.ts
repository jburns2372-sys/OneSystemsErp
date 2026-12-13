/**
 * Phase 11 Comprehensive 28-Scenario Acceptance Test Suite:
 * Project Identity Uniqueness, Approved-Document Ownership & Cross-Project Duplicate Prevention.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { extractUniversalDocumentPackage } from '../../src/lib/uboq/intake/parsers';
import { extractContractDocumentFromPages } from '../../src/lib/uboq/contract-document-extractor';
import {
  buildCanonicalContractIdentityKey,
  computeCanonicalDocumentFingerprint,
  deriveLegacyDocumentFingerprintFromPersistedData,
  evaluateCrossProjectDocumentOwnership,
  evaluateProjectCreationIdentity,
  isAuthoritativeOwnedDocument,
  MSG_DOCUMENT_ALREADY_USED,
  MSG_DUPLICATE_PROJECT,
  MSG_SIMILAR_PROJECT_NAME,
  resolveAuthoritativeProjectApprovalState,
  resolveVerifiedActorEmployerScope,
  scanAllProjectsForIdentityCheck,
  scanAndEvaluateCrossProjectDocumentOwnership,
  type ExistingDocumentOwnershipRecord,
  type ExistingProjectIdentityRecord,
} from '../../src/lib/uboq/document-ownership-guard';

function makeBoqWorkbookBuffer(rows: Array<Array<string | number>>, reorderCols = false): Buffer {
  const aoa = reorderCols
    ? rows.map((r) => [r[1], r[0], r[3], r[2], r[4], r[5]]) // Reorder Description/Item and Qty/Unit
    : rows;
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const existingProjects: ExistingProjectIdentityRecord[] = [
    {
      id: 'proj-approved-1',
      name: 'PGH HVAC Modernization',
      projectCategory: 'GOVERNMENT',
      client: 'UP-Philippine General Hospital',
      contractNumber: 'PGH-2026-HVAC-001',
      contractAmount: 43106674.89,
      boqLocked: true,
      hasApprovedBaseline: true,
      actorCanAccess: true,
    },
    {
      id: 'proj-secret-2',
      name: 'Confidential Hospital Wing',
      projectCategory: 'GOVERNMENT',
      client: 'DOH Central Office',
      contractNumber: 'DOH-2026-CONF-999',
      contractAmount: 12000000,
      boqLocked: true,
      hasApprovedBaseline: true,
      actorCanAccess: false,
    },
  ];

  // 01 & 02: Same verified contract entered twice (same name OR changed project name) -> BLOCK
  const dupSameName = evaluateProjectCreationIdentity(
    { name: 'PGH HVAC Modernization', sector: 'GOVERNMENT', client: 'UP-Philippine General Hospital', contractNumber: 'PGH-2026-HVAC-001' },
    existingProjects
  );
  assert.equal(dupSameName.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');
  assert.equal(dupSameName.message, MSG_DUPLICATE_PROJECT);
  assert.equal(dupSameName.existingProjectId, 'proj-approved-1');

  const dupChangedName = evaluateProjectCreationIdentity(
    { name: 'Completely Renamed HVAC Contract', sector: 'GOVERNMENT', client: 'UP-Philippine General Hospital', contractNumber: 'PGH-2026-HVAC-001' },
    existingProjects
  );
  assert.equal(dupChangedName.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');

  // 03 & 04: Similar name / same client with DIFFERENT verified contract lot -> ALLOW
  const diffLot = evaluateProjectCreationIdentity(
    { name: 'PGH HVAC Modernization Phase 2', sector: 'GOVERNMENT', client: 'UP-Philippine General Hospital', contractNumber: 'PGH-2026-HVAC-002' },
    existingProjects
  );
  assert.equal(diffLot.decision, 'ALLOW_DIFFERENT_CONTRACT');

  // Similar name WITHOUT distinct verified contract ref -> WARN (not hard-block!)
  const simNameWarn = evaluateProjectCreationIdentity(
    { name: 'PGH HVAC Modernization Improvement', sector: 'GOVERNMENT', client: 'UP-Philippine General Hospital', contractNumber: '' },
    existingProjects
  );
  assert.equal(simNameWarn.decision, 'WARN_SIMILAR_NAME');
  assert.equal(simNameWarn.message, MSG_SIMILAR_PROJECT_NAME);

  // 05: Missing contract info & distinct name -> ALLOW safe provisional creation
  const provisional = evaluateProjectCreationIdentity(
    { name: 'New Regional Warehouse', sector: 'PRIVATE', client: 'Acme Logistics', contractNumber: '' },
    existingProjects
  );
  assert.equal(provisional.decision, 'ALLOW_PROVISIONAL');
  assert.equal(provisional.identityState, 'PROVISIONAL');

  // 21 (Project Privacy): Unauthorized user blocked on confidential project gets NO existingProjectId leakage
  const unauthDup = evaluateProjectCreationIdentity(
    { name: 'Other Name', sector: 'GOVERNMENT', client: 'DOH Central Office', contractNumber: 'DOH-2026-CONF-999' },
    existingProjects
  );
  assert.equal(unauthDup.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');
  assert.equal(unauthDup.existingProjectId, null, 'Must NOT leak unauthorized project ID');
  assert.equal(unauthDup.canOpenExistingProject, false);
  console.log('PASS [1/4]: Project identity rules (duplicate block, similar-name warn, different lot allow, provisional allow, privacy)');

  // Build canonical BOQ + reordered/reformatted variant + generic blank template
  const baseRows: Array<Array<string | number>> = [
    ['Item No.', 'Description', 'Unit', 'Qty', 'Unit Price', 'Amount'],
    ['A.1', 'Supply & Install VRF Outdoor Unit 20HP', 'units', 4, 250000, 1000000],
    ['A.2', 'Supply & Install Copper Refrigerant Piping', 'm', 200, 1500, 300000],
  ];
  const boqBuf1 = makeBoqWorkbookBuffer(baseRows, false);
  const boqBufReordered = makeBoqWorkbookBuffer(baseRows, true);
  assert.notEqual(sha256(boqBuf1), sha256(boqBufReordered), 'Reordered workbook must have different binary SHA-256');

  const ext1 = await extractUniversalDocumentPackage('Original_Awarded_BOQ.xlsx', boqBuf1);
  const extReordered = await extractUniversalDocumentPackage('Renamed_Reordered_Copy.xlsx', boqBufReordered);
  const fp1 = computeCanonicalDocumentFingerprint({ boqVerification: ext1.awardedBoqVerification, extractionVerified: true });
  const fpReordered = computeCanonicalDocumentFingerprint({ boqVerification: extReordered.awardedBoqVerification, extractionVerified: true });
  assert.ok(fp1.boqStructureHash && fp1.boqStructureHash === fpReordered.boqStructureHash, 'Reordered/renamed BOQ must produce identical canonical BOQ fingerprint');

  const existingDocs: ExistingDocumentOwnershipRecord[] = [
    {
      documentId: 'doc-approved-boq',
      projectId: 'proj-approved-1',
      sha256Hash: sha256(boqBuf1),
      documentRole: 'CONTRACT_BOQ',
      isProjectApprovedOrVerified: true,
      actorCanAccessOwningProject: true,
      projectContractRefs: ['PGH-2026-HVAC-001'],
      fingerprint: fp1,
    },
    {
      documentId: 'doc-secret-boq',
      projectId: 'proj-secret-2',
      sha256Hash: 'b'.repeat(64),
      documentRole: 'CONTRACT_BOQ',
      isProjectApprovedOrVerified: true,
      actorCanAccessOwningProject: false,
      projectContractRefs: ['DOH-2026-CONF-999'],
      fingerprint: null,
    },
    {
      documentId: 'doc-provisional-boq',
      projectId: 'proj-provisional-3',
      sha256Hash: 'c'.repeat(64),
      documentRole: 'CONTRACT_BOQ',
      isProjectApprovedOrVerified: false,
      actorCanAccessOwningProject: true,
      projectContractRefs: [],
      fingerprint: null,
    },
  ];

  // 07 & 08: Same file reuploaded (even renamed) to SAME project -> idempotent reuse
  const sameProj = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-approved-1',
    incomingSha256: sha256(boqBuf1),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    existingDocuments: existingDocs,
  });
  assert.equal(sameProj.decision, 'ALLOW_SAME_PROJECT_IDEMPOTENT');

  // 09, 10, 11: Exact file OR renamed OR column-reordered BOQ uploaded to ANOTHER project -> HARD BLOCK (HTTP 422, no override!)
  const crossExact = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: sha256(boqBuf1),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    allowDuplicateNewRevision: true,
    existingDocuments: existingDocs,
  });
  assert.equal(crossExact.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE');
  assert.equal(crossExact.httpStatus, 422);
  assert.equal(crossExact.overridePermitted, false);
  assert.equal(crossExact.message, MSG_DOCUMENT_ALREADY_USED);

  const crossReordered = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: sha256(boqBufReordered),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fpReordered,
    existingDocuments: existingDocs,
  });
  assert.equal(crossReordered.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE');
  assert.equal(crossReordered.matchBasis, 'CANONICAL_BOQ_CONTENT');
  assert.equal(crossReordered.httpStatus, 422);
  console.log('PASS [2/4]: Exact, renamed, and column-reordered cross-project BOQ duplicates HARD BLOCKED (HTTP 422, zero override)');

  // 12, 13, 14: Cross-format PDF -> JPEG/OCR contract match AND foreign contract ID -> HARD BLOCK
  const contractPdfText =
    'CONTRACT AGREEMENT\nContract Reference: PGH-2026-HVAC-001\nClient: UP-Philippine General Hospital\nAwarded Contractor: JEJORS CONSTRUCTION CORPORATION\nContract Amount: PHP 43,106,674.89\nCommencement Date: 2026-11-23';
  const pdfDoc = extractContractDocumentFromPages(
    'Contract_Agreement.pdf',
    [{ pageNumber: 1, text: contractPdfText, extractionMethod: 'NATIVE_PDF' }]
  );
  const jpgDoc = extractContractDocumentFromPages(
    'Rescanned_Contract_Page1.jpg',
    [{ pageNumber: 1, text: contractPdfText, extractionMethod: 'OCR_RASTER' }]
  );
  const fpPdf = computeCanonicalDocumentFingerprint({ contractExtraction: pdfDoc, extractedText: contractPdfText, extractionVerified: true });
  const fpJpg = computeCanonicalDocumentFingerprint({ contractExtraction: jpgDoc, extractedText: contractPdfText, extractionVerified: true });
  assert.ok(fpPdf.contractIdentityHash && fpPdf.contractIdentityHash === fpJpg.contractIdentityHash, 'PDF and rescanned JPEG must share canonical contract identity hash');

  const crossFormatBlock = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: 'd'.repeat(64),
    incomingRole: 'CONTRACT',
    incomingFingerprint: fpJpg,
    existingDocuments: [
      ...existingDocs,
      {
        documentId: 'doc-approved-pdf',
        projectId: 'proj-approved-1',
        sha256Hash: 'e'.repeat(64),
        documentRole: 'CONTRACT',
        isProjectApprovedOrVerified: true,
        actorCanAccessOwningProject: true,
        projectContractRefs: ['PGH-2026-HVAC-001'],
        fingerprint: fpPdf,
      },
    ],
  });
  assert.equal(crossFormatBlock.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE');
  assert.equal(crossFormatBlock.matchBasis, 'CANONICAL_CONTRACT_CONTENT');

  // Foreign approved contract ID with unauthorized owning project -> HARD BLOCK with ZERO privacy leakage
  const foreignRefBlock = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: 'f'.repeat(64),
    incomingRole: 'CONTRACT',
    incomingFingerprint: {
      kind: 'CONTRACT_SUBSTANTIVE',
      boqStructureHash: null,
      contractIdentityHash: null,
      normalizedTextHash: null,
      contractRefs: ['DOH2026CONF999'],
      payItemCount: 0,
      recalculatedTotal: null,
      isGenericTemplate: false,
      substantiveSignalsCount: 2,
    },
    existingDocuments: existingDocs,
  });
  assert.equal(foreignRefBlock.decision, 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY');
  assert.equal(foreignRefBlock.owningProjectId, null, 'Unauthorized user must NOT see confidential owningProjectId');
  assert.equal(foreignRefBlock.canOpenExistingProject, false);
  console.log('PASS [3/4]: Cross-format PDF->JPEG contract duplicate & foreign contract ID HARD BLOCKED with zero privacy leakage');

  // 15, 16: Generic blank template (headings only, zero priced contract items) -> ALLOWED
  const blankTemplateBuf = makeBoqWorkbookBuffer([['Item No.', 'Description', 'Unit', 'Qty', 'Unit Price', 'Amount']], false);
  const extBlank = await extractUniversalDocumentPackage('Blank_BOQ_Template.xlsx', blankTemplateBuf);
  const fpBlank = computeCanonicalDocumentFingerprint({ boqVerification: extBlank.awardedBoqVerification, extractionVerified: true });
  assert.equal(fpBlank.isGenericTemplate, true);
  const blankDecision = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: sha256(blankTemplateBuf),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fpBlank,
    existingDocuments: existingDocs,
  });
  assert.equal(blankDecision.decision, 'ALLOW_GENERIC_TEMPLATE');

  // 17 & Case H: Match in an UNAPPROVED/provisional project -> HOLD (HTTP 409), never silent accept
  const provisionalHold = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: 'c'.repeat(64),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    existingDocuments: existingDocs,
  });
  assert.equal(provisionalHold.decision, 'HOLD_UNCERTAIN_OWNERSHIP');
  assert.equal(provisionalHold.httpStatus, 409);

  // 19: Legitimate new revision on SAME project -> ALLOWED
  const newRev = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-approved-1',
    incomingSha256: '9'.repeat(64),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: { ...fp1, boqStructureHash: '8'.repeat(64) },
    allowDuplicateNewRevision: true,
    existingDocuments: existingDocs,
  });
  assert.equal(newRev.decision, 'ALLOW_SAME_PROJECT_REVISION');
  console.log('PASS [4/8]: Generic blank template allowed, provisional conflict held (409), same-project revision allowed');

  // ---------------------------------------------------------------------------
  // SUITE 5 (Req 1A): Complete Paginated Scans BEYOND 500 Projects & BEYOND 200 Documents + Fail-Closed Incomplete Scan
  // ---------------------------------------------------------------------------
  const largeProjectTable: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 650; i++) {
    largeProjectTable.push({
      id: `proj-${String(i).padStart(4, '0')}`,
      name: `Synthetic Road Package ${i}`,
      projectCategory: 'GOVERNMENT',
      client: `Regional Office ${i}`,
      contractNumber: `DPWH-2026-ROAD-${String(i).padStart(4, '0')}`,
      contractAmount: 0,
      boqLocked: false,
      managerId: 'user-other',
      userAssignments: [],
      uboqOperationalSnapshots: [],
      uboqContractAuthorities: [],
      awardedBoqItems: [],
    });
  }
  // Place confirmed duplicate at index 649 (WELL BEYOND previous 500-project cap!)
  largeProjectTable.push({
    id: 'proj-0650',
    name: 'UP-PGH Main Chiller Plant',
    projectCategory: 'GOVERNMENT',
    client: 'UP-Philippine General Hospital',
    contractNumber: 'PGH-2026-BEYOND500',
    contractAmount: 50_000_000,
    boqLocked: true,
    managerId: 'user-other',
    userAssignments: [],
    uboqOperationalSnapshots: [{ id: 'snap-approved-650' }],
    uboqContractAuthorities: [],
    awardedBoqItems: [],
  });

  const mockPagedProjectDb = {
    project: {
      findMany: async (args: { cursor?: { id: string }; skip?: number; take?: number }) => {
        let start = 0;
        if (args.cursor?.id) {
          const idx = largeProjectTable.findIndex((r) => r.id === args.cursor!.id);
          start = idx >= 0 ? idx + (args.skip ?? 0) : largeProjectTable.length;
        }
        return largeProjectTable.slice(start, start + (args.take ?? 250));
      },
    },
  };

  const beyond500Result = await scanAllProjectsForIdentityCheck(mockPagedProjectDb, {
    actorUserId: 'user-pm-unassigned',
    actorRole: 'PROJECT_MANAGER',
    incoming: {
      name: 'Renamed Duplicate Beyond 500',
      sector: 'GOVERNMENT',
      client: 'UP-Philippine General Hospital',
      contractNumber: 'PGH-2026-BEYOND500',
    },
  });
  assert.equal(beyond500Result.scanComplete, true);
  assert.equal(beyond500Result.scannedCount, 651, 'Must scan all 651 projects beyond previous 500 cap');
  assert.equal(beyond500Result.decision.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');
  assert.equal(beyond500Result.decision.existingProjectId, null, 'Unauthorized actor must not discover confidential project beyond 500');

  // Verify fail-closed if scan hits maxPages without completing
  const truncatedProjScan = await scanAllProjectsForIdentityCheck(mockPagedProjectDb, {
    actorUserId: 'user-pm-unassigned',
    actorRole: 'PROJECT_MANAGER',
    incoming: { name: 'Unique Project', sector: 'CORPORATE', client: 'New Client', contractNumber: 'NEW-2026-999' },
    pageSize: 100,
    maxPages: 2,
  });
  assert.equal(truncatedProjScan.scanComplete, false, 'Truncated project scan must report scanComplete=false');
  assert.equal(truncatedProjScan.scanMode, 'INCOMPLETE_FAIL_CLOSED');

  // Beyond 200 documents: place matching approved BOQ at index 340 out of 350 cross-project docs
  const largeDocTable: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 340; i++) {
    largeDocTable.push({
      id: `doc-${String(i).padStart(4, '0')}`,
      projectId: `proj-other-${i}`,
      fileName: `other_${i}.xlsx`,
      storageUri: `vault://other/${i}`,
      sha256Hash: crypto.createHash('sha256').update(`other-${i}`).digest('hex'),
      documentRole: 'CONTRACT_BOQ',
      metadataJson: { documentOwnership: { boqStructureHash: crypto.createHash('sha256').update(`boq-${i}`).digest('hex') } },
      snapshots: [],
      project: {
        contractNumber: `OTH-${i}`,
        contractAmount: 0,
        boqLocked: false,
        managerId: 'user-other',
        userAssignments: [],
        uboqOperationalSnapshots: [],
        uboqContractAuthorities: [],
        awardedBoqItems: [],
      },
    });
  }
  largeDocTable.push({
    id: 'doc-0340',
    projectId: 'proj-approved-340',
    fileName: 'Original_Approved_BOQ.xlsx',
    storageUri: 'vault://approved/340',
    sha256Hash: sha256(boqBuf1),
    documentRole: 'CONTRACT_BOQ',
    metadataJson: { documentOwnership: fp1 },
    snapshots: [{ id: 'snap-approved-340' }],
    project: {
      contractNumber: 'PGH-2026-HVAC-340',
      contractAmount: 550000,
      boqLocked: true,
      managerId: 'user-other',
      userAssignments: [],
      uboqOperationalSnapshots: [{ id: 'snap-approved-340' }],
      uboqContractAuthorities: [],
      awardedBoqItems: [],
    },
  });

  const mockPagedDocDb = {
    uboqSourceDocument: {
      findMany: async (args: { cursor?: { id: string }; skip?: number; take?: number }) => {
        let start = 0;
        if (args.cursor?.id) {
          const idx = largeDocTable.findIndex((r) => r.id === args.cursor!.id);
          start = idx >= 0 ? idx + (args.skip ?? 0) : largeDocTable.length;
        }
        return largeDocTable.slice(start, start + (args.take ?? 200));
      },
    },
  };

  const beyond200Result = await scanAndEvaluateCrossProjectDocumentOwnership(mockPagedDocDb, {
    selectedProjectId: 'proj-target-new',
    actorUserId: 'user-pm-unassigned',
    actorRole: 'PROJECT_MANAGER',
    incomingSha256: sha256(boqBufReordered), // different binary hash, column-reordered!
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fpReordered,
  });
  assert.equal(beyond200Result.scanComplete, true);
  assert.equal(beyond200Result.scannedCount, 341, 'Must scan all 341 documents beyond previous 200 cap');
  assert.equal(beyond200Result.decision.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE');
  assert.equal(beyond200Result.decision.httpStatus, 422);
  assert.equal(beyond200Result.decision.owningProjectId, null, 'Privacy-safe: unauthorized user cannot see owningProjectId');

  // Verify fail-closed HTTP 409 when document scan cannot complete
  const truncatedDocScan = await scanAndEvaluateCrossProjectDocumentOwnership(mockPagedDocDb, {
    selectedProjectId: 'proj-target-new',
    actorUserId: 'user-pm-unassigned',
    actorRole: 'PROJECT_MANAGER',
    incomingSha256: '1'.repeat(64),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: { ...fp1, boqStructureHash: '2'.repeat(64) },
    pageSize: 100,
    maxPages: 2,
  });
  assert.equal(truncatedDocScan.scanComplete, false);
  assert.equal(truncatedDocScan.decision.decision, 'HOLD_UNCERTAIN_OWNERSHIP');
  assert.equal(truncatedDocScan.decision.httpStatus, 409);
  console.log('PASS [5/8]: Scans beyond 500 projects & 200 documents catch duplicates; incomplete scans fail closed (409)');

  // ---------------------------------------------------------------------------
  // SUITE 6 (Req 1D): Existing Legacy Approved Documents Without Stored documentOwnership
  // ---------------------------------------------------------------------------
  // 6a. Read-only derivation from persisted L2 UboqExtractionCandidate rows (zero DB writes) -> HARD BLOCK 422!
  const legacyPersistedCandidates = [
    {
      parsedJson: {
        rowClassification: 'PAY_ITEM',
        effectiveCanonicalFields: {
          item_code: 'A.1',
          work_description: 'Supply & Install VRF Outdoor Unit 20HP',
          unit_raw: 'units',
          original_qty: 4,
          contract_unit_rate: 250000,
          contract_line_amount: 1000000,
        },
      },
    },
    {
      parsedJson: {
        rowClassification: 'PAY_ITEM',
        effectiveCanonicalFields: {
          item_code: 'A.2',
          work_description: 'Supply & Install Copper Refrigerant Piping',
          unit_raw: 'm',
          original_qty: 200,
          contract_unit_rate: 1500,
          contract_line_amount: 300000,
        },
      },
    },
    {
      parsedJson: {
        rowClassification: 'HEADER_META',
        effectiveCanonicalFields: { work_description: '(2)' },
      },
    },
  ];
  const derivedFromCands = deriveLegacyDocumentFingerprintFromPersistedData({
    metadataJson: { awardedBoqVerification: { recalculatedTotal: 1300000, counts: { payItems: 2 } } },
    candidates: legacyPersistedCandidates,
  });
  assert.equal(derivedFromCands.derivedFrom, 'PERSISTED_CANDIDATES');
  assert.equal(
    derivedFromCands.fingerprint?.boqStructureHash,
    fp1.boqStructureHash,
    'Read-only legacy candidate derivation MUST match fresh BOQ canonical hash byte-for-byte!'
  );

  const mockLegacyCandidateDb = {
    uboqSourceDocument: {
      findMany: async () => [
        {
          id: 'doc-legacy-approved-1',
          projectId: 'proj-legacy-approved',
          fileName: 'Legacy_PGH_BOQ.xlsx',
          storageUri: 'vault://legacy/1',
          sha256Hash: 'a'.repeat(64), // different binary hash than reordered upload
          documentRole: 'CONTRACT_BOQ',
          metadataJson: { awardedBoqVerification: { recalculatedTotal: 1300000, counts: { payItems: 2 } } }, // NO documentOwnership!
          snapshots: [{ id: 'snap-legacy-approved' }],
          project: {
            contractNumber: 'LEGACY-PGH-001',
            contractAmount: 1300000,
            boqLocked: true,
            managerId: 'user-other',
            userAssignments: [],
            uboqOperationalSnapshots: [{ id: 'snap-legacy-approved' }],
            uboqContractAuthorities: [],
            awardedBoqItems: [],
          },
        },
      ],
    },
    uboqExtractionCandidate: {
      findMany: async () => legacyPersistedCandidates,
    },
  };

  const legacyBlockRes = await scanAndEvaluateCrossProjectDocumentOwnership(mockLegacyCandidateDb, {
    selectedProjectId: 'proj-new-target',
    actorUserId: 'user-other',
    actorRole: 'PROJECT_MANAGER',
    incomingSha256: sha256(boqBufReordered),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fpReordered,
  });
  assert.equal(legacyBlockRes.decision.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE');
  assert.equal(legacyBlockRes.decision.matchBasis, 'CANONICAL_BOQ_CONTENT');
  assert.equal(legacyBlockRes.decision.httpStatus, 422);

  // 6b. Unverifiable legacy approved BOQ (no stored fingerprint, no candidates, vault unavailable) -> FAIL CLOSED HTTP 409!
  const mockUnverifiableLegacyDb = {
    uboqSourceDocument: {
      findMany: async () => [
        {
          id: 'doc-legacy-unverifiable',
          projectId: 'proj-legacy-approved',
          fileName: 'Legacy_NoMeta_BOQ.xlsx',
          storageUri: 'vault://legacy/missing',
          sha256Hash: '7'.repeat(64),
          documentRole: 'CONTRACT_BOQ',
          metadataJson: {}, // NO documentOwnership, NO awardedBoqVerification
          snapshots: [{ id: 'snap-legacy-approved' }],
          project: {
            contractNumber: 'LEGACY-PGH-002',
            contractAmount: 550000,
            boqLocked: true,
            managerId: 'user-other',
            userAssignments: [],
            uboqOperationalSnapshots: [{ id: 'snap-legacy-approved' }],
            uboqContractAuthorities: [],
            awardedBoqItems: [],
          },
        },
      ],
    },
    uboqExtractionCandidate: { findMany: async () => [] },
  };
  const legacyHoldRes = await scanAndEvaluateCrossProjectDocumentOwnership(mockUnverifiableLegacyDb, {
    selectedProjectId: 'proj-new-target',
    actorUserId: 'user-other',
    actorRole: 'PROJECT_MANAGER',
    incomingSha256: sha256(boqBufReordered),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fpReordered,
    deriveLegacyFromVault: async () => null,
  });
  assert.equal(legacyHoldRes.decision.decision, 'HOLD_UNCERTAIN_OWNERSHIP');
  assert.equal(legacyHoldRes.decision.httpStatus, 409);

  // 6c (Preflight Check 5): Missing legacy fingerprint MUST NOT falsely hold a verifiably distinct unrelated project!
  const distinctProjectContractDecision = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-distinct-new',
    incomingSha256: '4'.repeat(64),
    incomingRole: 'CONTRACT',
    incomingFingerprint: {
      kind: 'CONTRACT_SUBSTANTIVE',
      boqStructureHash: null,
      contractIdentityHash: '5'.repeat(64),
      normalizedTextHash: null,
      contractRefs: ['NEWCLIENT2026999'],
      payItemCount: 0,
      recalculatedTotal: 2500000,
      isGenericTemplate: false,
      substantiveSignalsCount: 4,
    },
    existingDocuments: [
      {
        documentId: 'doc-legacy-contract-nometa',
        projectId: 'proj-legacy-approved',
        sha256Hash: '6'.repeat(64),
        documentRole: 'CONTRACT',
        isProjectApprovedOrVerified: true,
        isAuthoritativeDocument: true,
        actorCanAccessOwningProject: false,
        projectContractRefs: ['LEGACY-PGH-2025-001'],
        fingerprint: null,
        isLegacyFingerprintMissing: true,
        legacyBoqTotal: 43106674.89,
      },
    ],
  });
  assert.equal(
    distinctProjectContractDecision.decision,
    'ALLOW_NEW_OWNERSHIP',
    'Missing legacy fingerprint must NOT falsely hold an unrelated project with verifiably distinct contract ref / total'
  );
  console.log('PASS [6/8]: Legacy approved docs without stored fingerprints blocked via read-only derivation (422), held fail-closed (409) when indistinguishable, and NEVER falsely block verifiably distinct projects');

  // ---------------------------------------------------------------------------
  // SUITE 7 (Req 1F): Authoritative Approval State vs Misleading Proxy Fields
  // ---------------------------------------------------------------------------
  // Bare contractAmount > 0 WITHOUT approved snapshot / contract authority / locked BOQ / AwardedBOQItem is NOT approved!
  assert.equal(
    resolveAuthoritativeProjectApprovalState({
      contractAmount: 500000,
      boqLocked: false,
      approvedSnapshotCount: 0,
      approvedContractAuthorityCount: 0,
      awardedBoqItemCount: 0,
    }),
    false,
    'Bare contractAmount > 0 without governance approval must NOT be treated as approved'
  );
  assert.equal(
    resolveAuthoritativeProjectApprovalState({ approvedSnapshotCount: 1, contractAmount: 0 }),
    true,
    'Approved UboqOperationalSnapshot proves authoritative approval'
  );
  assert.equal(
    resolveAuthoritativeProjectApprovalState({ approvedContractAuthorityCount: 1, contractAmount: 0 }),
    true,
    'Approved UboqContractAuthority proves authoritative approval'
  );
  assert.equal(
    resolveAuthoritativeProjectApprovalState({ awardedBoqItemCount: 10, contractAmount: 1000000 }),
    true,
    'Legacy July Production AwardedBOQItem baseline + contractAmount proves authoritative approval'
  );
  // Held/unconfirmed document on an approved project must NOT be treated as authoritative owned evidence
  assert.equal(isAuthoritativeOwnedDocument({ reviewState: 'PENDING_PROJECT_RELEVANCE_CONFIRMATION' }, false), false);
  assert.equal(isAuthoritativeOwnedDocument({ operationalProcessingHeld: true }, false), false);
  assert.equal(isAuthoritativeOwnedDocument({ superseded: true }, false), false);
  assert.equal(isAuthoritativeOwnedDocument({ reviewState: 'VERIFIED' }, false), true);

  // Confirm a held upload on an approved project yields HOLD (409), NOT false HARD BLOCK (422)
  const heldDocDecision = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-new-99',
    incomingSha256: 'e'.repeat(64),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    existingDocuments: [
      {
        documentId: 'doc-held-on-approved',
        projectId: 'proj-approved-1',
        sha256Hash: 'e'.repeat(64),
        documentRole: 'CONTRACT_BOQ',
        isProjectApprovedOrVerified: true,
        isAuthoritativeDocument: false,
        actorCanAccessOwningProject: true,
        projectContractRefs: ['PGH-2026-HVAC-001'],
        fingerprint: fp1,
      },
    ],
  });
  assert.equal(heldDocDecision.decision, 'HOLD_UNCERTAIN_OWNERSHIP');
  assert.equal(heldDocDecision.httpStatus, 409);
  console.log('PASS [7/8]: Authoritative approval state (snapshots/authority/awarded BOQ) and non-held doc checks verified');

  // ---------------------------------------------------------------------------
  // SUITE 8 (Req 1B): Concurrent Project Creation Serialization (Advisory Lock + In-Tx Recheck)
  // ---------------------------------------------------------------------------
  // Simulate PostgreSQL pg_advisory_xact_lock serialization between two simultaneous requests
  // carrying DIFFERENT submissionTokens for the EXACT SAME verified contract identity.
  const persistedProjects: Array<Record<string, unknown>> = [];
  let lockChain = Promise.resolve();
  const acquireSimulatedAdvisoryLock = () => {
    let release!: () => void;
    const prev = lockChain;
    lockChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(() => release);
  };

  async function simulatedCreateVerifiedProject(reqName: string, token: string) {
    const incoming = {
      name: reqName,
      sector: 'GOVERNMENT',
      client: 'UP-Philippine General Hospital',
      contractNumber: 'PGH-2026-CONC-777',
    };
    const key = buildCanonicalContractIdentityKey(incoming);
    assert.ok(key, 'Verified contract must produce canonical lock key');
    const release = await acquireSimulatedAdvisoryLock();
    try {
      // Simulate brief async delay inside locked transaction before recheck + insert
      await new Promise((r) => setTimeout(r, 15));
      const inTxRecheck = await scanAllProjectsForIdentityCheck(
        { project: { findMany: async () => [...persistedProjects] } },
        { actorUserId: 'user-pm-1', actorRole: 'PROJECT_MANAGER', incoming }
      );
      if (inTxRecheck.decision.decision === 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT') {
        return { blocked: true, code: inTxRecheck.decision.code, projectId: null };
      }
      const newId = `proj-${token}`;
      persistedProjects.push({
        id: newId,
        name: incoming.name,
        projectCategory: incoming.sector,
        client: incoming.client,
        contractNumber: incoming.contractNumber,
        contractAmount: 0,
        boqLocked: false,
        managerId: 'user-pm-1',
        userAssignments: [{ id: 'ua-1' }],
        uboqOperationalSnapshots: [],
        uboqContractAuthorities: [],
        awardedBoqItems: [],
      });
      return { blocked: false, code: 'CREATED', projectId: newId };
    } finally {
      release();
    }
  }

  const [rA, rB] = await Promise.all([
    simulatedCreateVerifiedProject('PGH Chiller Concurrent A', 'token-aaaa-1111'),
    simulatedCreateVerifiedProject('PGH Chiller Concurrent B', 'token-bbbb-2222'),
  ]);
  const created = [rA, rB].filter((r) => !r.blocked);
  const blocked = [rA, rB].filter((r) => r.blocked);
  assert.equal(created.length, 1, 'Exactly ONE concurrent request may create the verified contract project');
  assert.equal(blocked.length, 1, 'Second concurrent request with different token must be blocked by post-lock recheck');
  assert.equal(blocked[0].code, 'PROJECT_ALREADY_EXISTS');
  assert.equal(persistedProjects.length, 1);
  console.log('PASS [8/9]: Concurrent identical contract creations with distinct submissionTokens produce exactly ONE project');

  // ---------------------------------------------------------------------------
  // SUITE 9 (Section B Organizational Scope): Legacy NULL-employer compatibility + strict multi-employer isolation
  // ---------------------------------------------------------------------------
  const multiOrgProjects: ExistingProjectIdentityRecord[] = [
    {
      id: 'proj-legacy-null',
      name: 'Legacy Single-Org HVAC',
      employerId: null,
      projectCategory: 'GOVERNMENT',
      client: 'UP-PGH',
      contractNumber: 'LEGACY-2026-001',
      hasApprovedBaseline: true,
      actorCanAccess: true,
    },
    {
      id: 'proj-emp-a',
      name: 'Employer A Hospital Wing',
      employerId: 'emp-A',
      projectCategory: 'GOVERNMENT',
      client: 'DOH Region 4',
      contractNumber: 'MULTI-2026-888',
      hasApprovedBaseline: true,
      actorCanAccess: false,
    },
  ];

  // Legacy NULL-employer still blocks duplicate within NULL-employer legacy pool
  const legacyDup = evaluateProjectCreationIdentity(
    { name: 'Legacy Copy', sector: 'GOVERNMENT', employerId: null, client: 'UP-PGH', contractNumber: 'LEGACY-2026-001' },
    multiOrgProjects
  );
  assert.equal(legacyDup.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');

  // Legacy NULL-employer MUST NOT see or cross-match Employer A's assigned project
  const legacyVsEmpA = evaluateProjectCreationIdentity(
    { name: 'Employer A Hospital Wing', sector: 'GOVERNMENT', employerId: null, client: 'DOH Region 4', contractNumber: 'MULTI-2026-888' },
    multiOrgProjects
  );
  assert.equal(legacyVsEmpA.decision, 'ALLOW_DIFFERENT_CONTRACT', 'NULL-employer legacy scope must not pull in assigned Employer A records');

  // Employer B MUST NOT see or cross-match Employer A or Legacy NULL records
  const empBVsEmpA = evaluateProjectCreationIdentity(
    { name: 'Employer A Hospital Wing', sector: 'GOVERNMENT', employerId: 'emp-B', client: 'DOH Region 4', contractNumber: 'MULTI-2026-888' },
    multiOrgProjects
  );
  assert.equal(empBVsEmpA.decision, 'ALLOW_DIFFERENT_CONTRACT', 'Employer B must be strictly isolated from Employer A');

  // Same employer (Employer A) MUST hard-block duplicate contract inside Employer A
  const empADup = evaluateProjectCreationIdentity(
    { name: 'Renamed Copy In Emp A', sector: 'GOVERNMENT', employerId: 'emp-A', client: 'DOH Region 4', contractNumber: 'MULTI-2026-888' },
    multiOrgProjects
  );
  assert.equal(empADup.decision, 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT');
  assert.equal(empADup.existingProjectId, null, 'Unauthorized user in Employer A still gets zero ID leakage');

  // Document ownership: Employer B document check must NOT see Employer A or Legacy NULL documents
  const multiOrgDocs: ExistingDocumentOwnershipRecord[] = [
    {
      documentId: 'doc-emp-a',
      projectId: 'proj-emp-a',
      employerId: 'emp-A',
      sha256Hash: sha256(boqBuf1),
      documentRole: 'CONTRACT_BOQ',
      isProjectApprovedOrVerified: true,
      actorCanAccessOwningProject: false,
      projectContractRefs: ['MULTI-2026-888'],
      fingerprint: fp1,
    },
  ];
  const docEmpB = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-emp-b',
    selectedEmployerId: 'emp-B',
    incomingSha256: sha256(boqBuf1),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    existingDocuments: multiOrgDocs,
  });
  assert.equal(docEmpB.decision, 'ALLOW_NEW_OWNERSHIP', 'Employer B must not cross-match Employer A documents');

  const docEmpA = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: 'proj-emp-a-2',
    selectedEmployerId: 'emp-A',
    incomingSha256: sha256(boqBuf1),
    incomingRole: 'CONTRACT_BOQ',
    incomingFingerprint: fp1,
    existingDocuments: multiOrgDocs,
  });
  assert.equal(docEmpA.decision, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE', 'Duplicate within same Employer A must HARD BLOCK (422)');

  // Pre-create verified actor employer scope resolution (never reads non-existent pre-create project!)
  assert.deepEqual(
    resolveVerifiedActorEmployerScope({
      requestedEmployerId: null,
      isGlobalAdmin: false,
      authorizedEmployerIds: [],
      actorHasLegacyNullScope: true,
    }),
    { ok: true, employerId: null },
    'Legacy single-company actor resolves to NULL scope'
  );
  assert.deepEqual(
    resolveVerifiedActorEmployerScope({
      requestedEmployerId: null,
      isGlobalAdmin: false,
      authorizedEmployerIds: ['emp-A'],
      actorHasLegacyNullScope: false,
    }),
    { ok: true, employerId: 'emp-A' },
    'Single-employer actor auto-resolves to verified employerId even before project creation'
  );
  const unauthEmp = resolveVerifiedActorEmployerScope({
    requestedEmployerId: 'emp-B',
    isGlobalAdmin: false,
    authorizedEmployerIds: ['emp-A'],
    actorHasLegacyNullScope: false,
  });
  assert.equal(unauthEmp.ok, false);
  assert.equal(unauthEmp.code, 'EMPLOYER_SCOPE_UNAUTHORIZED');

  const ambigEmp = resolveVerifiedActorEmployerScope({
    requestedEmployerId: null,
    isGlobalAdmin: false,
    authorizedEmployerIds: ['emp-A', 'emp-B'],
    actorHasLegacyNullScope: false,
  });
  assert.equal(ambigEmp.ok, false);
  assert.equal(ambigEmp.code, 'EMPLOYER_SCOPE_AMBIGUOUS');

  console.log('PASS [9/9]: Organizational scope preserves legacy NULL compatibility, resolves pre-create actor authority, and isolates distinct employers');

  console.log('\nALL 9 PROJECT IDENTITY & APPROVED-DOCUMENT OWNERSHIP GUARD SUITES PASSED.');
}

main().catch((err) => {
  console.error('OWNERSHIP GUARD TEST FAILED:', err);
  process.exit(1);
});
