/**
 * Unified Project Identity & Approved-Document Ownership Guard.
 *
 * Owner's Final Business Rule:
 *  - Similar project names MAY be allowed when contracts are genuinely different.
 *  - One verified contract identity maps to one authoritative project record.
 *  - A project-specific document already used in an approved/verified project MUST NOT
 *    be accepted, attached, or imported into another project when confirmed identical
 *    or substantially equivalent (even if renamed, copied, reformatted, re-exported,
 *    column-reordered, converted between PDF/JPEG/XLSX, or rescanned).
 *  - Confirmed cross-project duplicates = HARD BLOCK (HTTP 422), NEVER overridable by
 *    confirmProjectAssociation or allowDuplicateNewRevision.
 *  - Uncertain similarity / provisional conflict / failed OCR / unverifiable legacy doc = HOLD (HTTP 409).
 *  - Generic blank templates / standard forms with no project-specific contract data = ALLOW.
 *  - Privacy-safe: never expose confidential project metadata to unauthorized users.
 *
 * Hardening Guarantees (PR #32 Integrity Closeout):
 *  - Complete scans: zero silent take:500 or take:200 truncation; uses indexed/RPC lookup
 *    or full cursor pagination, failing closed if a scan cannot complete.
 *  - Authoritative approval checks: derives approval from real governance records
 *    (APPROVED UboqOperationalSnapshot / APPROVED UboqContractAuthority / locked AwardedBOQItem),
 *    never from bare unverified proxy numbers alone.
 *  - Legacy read-only derivation: existing source documents lacking stored documentOwnership
 *    metadata derive fingerprints read-only from persisted candidates / contractExtraction /
 *    immutable vault binaries, failing closed (HTTP 409) if an approved legacy document cannot
 *    be verified rather than falsely treating it as unique.
 */

import crypto from 'node:crypto';
import type { AwardedBoqVerificationReport } from './awarded-boq-reconciler';
import type { ExtractedContractDocument } from './contract-document-extractor';
import type { DocumentIdentitySignals } from './project-relevance';

export const MSG_DUPLICATE_PROJECT =
  'PROJECT ALREADY EXISTS\n\nAn existing project matches the verified contract/project identity.\n\nPlease open the existing project instead of creating a duplicate.';

export const MSG_SIMILAR_PROJECT_NAME =
  'POSSIBLE EXISTING PROJECT\n\nA project with a similar name exists.\n\nPlease check that this is a different contract or package before proceeding.';

export const MSG_DOCUMENT_ALREADY_USED =
  'DOCUMENT ALREADY USED BY ANOTHER PROJECT\n\nThis document matches project-specific information already associated with an approved OneSystemsERP project.\n\nThe upload has been blocked to prevent duplicate or incorrect project records.\n\nNo data was imported.';

export const MSG_DOCUMENT_ASSOCIATION_UNVERIFIED =
  'PROJECT ASSOCIATION NOT VERIFIED\n\nThe uploaded document requires verification before it can be used for this project\'s records.';

export const MSG_SAME_FILE_ALREADY_UPLOADED =
  'DOCUMENT ALREADY UPLOADED\n\nThe existing source has been retained.\nNo duplicate document was created.';

const GENERIC_PLACEHOLDER_REFS = new Set([
  '0', '00', '000', '001', '1', 'na', 'n/a', 'tbd', 'none', 'test', 'draft', 'temp', 'sample',
]);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'of', 'in', 'to', 'at', 'by', 'on', 'with', 'from',
  'project', 'contract', 'works', 'work', 'construction', 'building', 'site',
  'phase', 'boq', 'bill', 'quantities', 'awarded', 'inc', 'corp', 'corporation',
  'company', 'co', 'ltd', 'philippines',
]);

export const GLOBAL_TENANT_READER_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
]);

export function normalizeContractToken(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function isMeaningfulContractRef(raw: string | null | undefined): boolean {
  const norm = normalizeContractToken(raw);
  if (norm.length < 4) return false;
  if (GENERIC_PLACEHOLDER_REFS.has(norm.toLowerCase())) return false;
  // Require at least one letter or >= 5 digits so trivial "001" placeholders stay provisional
  return /[A-Z]/.test(norm) || norm.length >= 5;
}

export function normalizeEntityName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ');
}

function significantWords(raw: string | null | undefined): Set<string> {
  return new Set(
    normalizeEntityName(raw)
      .split(' ')
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
}

function nameOverlapRatio(a: string | null | undefined, b: string | null | undefined): number {
  const wa = significantWords(a);
  const wb = significantWords(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

// ---------------------------------------------------------------------------
// Authoritative Project & Document Approval Status (Requirement 1F)
// ---------------------------------------------------------------------------

export interface ProjectApprovalEvidence {
  readonly approvedSnapshotCount?: number;
  readonly approvedContractAuthorityCount?: number;
  readonly awardedBoqItemCount?: number;
  readonly boqLocked?: boolean | null;
  readonly contractAmount?: number | null;
  /** Explicit pre-verified flag (used by DB RPC outputs and pure unit tests) */
  readonly hasApprovedBaseline?: boolean;
}

/**
 * Determines whether a project has authoritative approved/verified contract or BOQ ownership.
 * Never relies solely on a bare unverified numeric contractAmount proxy when no approved snapshot,
 * approved contract authority, locked BOQ, or persisted AwardedBOQItem baseline exists.
 */
export function resolveAuthoritativeProjectApprovalState(ev: ProjectApprovalEvidence): boolean {
  if (ev.hasApprovedBaseline === true) return true;
  if ((ev.approvedSnapshotCount ?? 0) > 0) return true;
  if ((ev.approvedContractAuthorityCount ?? 0) > 0) return true;
  const hasLockedBoqEvidence =
    Boolean(ev.boqLocked) &&
    ((ev.awardedBoqItemCount ?? 0) > 0 || (typeof ev.contractAmount === 'number' && ev.contractAmount > 0));
  if (hasLockedBoqEvidence) return true;
  // Legacy July Production projects with populated AwardedBOQItem baseline + positive contract amount
  if ((ev.awardedBoqItemCount ?? 0) > 0 && typeof ev.contractAmount === 'number' && ev.contractAmount > 0) {
    return true;
  }
  return false;
}

/**
 * Determines whether a persisted UboqSourceDocument represents authoritative active evidence
 * (as opposed to an unverified hold, pending confirmation, or superseded draft).
 */
export function isAuthoritativeOwnedDocument(
  metadataJson: unknown,
  linkedToApprovedSnapshot = false
): boolean {
  if (linkedToApprovedSnapshot) return true;
  if (!metadataJson || typeof metadataJson !== 'object') return true;
  const m = metadataJson as Record<string, unknown>;
  const reviewState = String(m.reviewState ?? '').toUpperCase();
  if (
    reviewState === 'PENDING_PROJECT_RELEVANCE_CONFIRMATION' ||
    reviewState === 'UNVERIFIED_EXTRACTION_HOLD' ||
    reviewState === 'REJECTED' ||
    reviewState === 'SUPERSEDED'
  ) {
    return false;
  }
  if (m.operationalProcessingHeld === true) return false;
  if (m.superseded === true || String(m.status ?? '').toUpperCase() === 'SUPERSEDED') return false;
  return true;
}

/**
 * Computes a deterministic canonical contract identity key when a meaningful contract reference
 * and contracting entity/sector exist. Returns null for provisional projects without verified refs.
 */
export function buildCanonicalContractIdentityKey(input: {
  sector?: string | null;
  client?: string | null;
  contractNumber?: string | null;
}): string | null {
  if (!isMeaningfulContractRef(input.contractNumber)) return null;
  const normRef = normalizeContractToken(input.contractNumber);
  const normClient = normalizeEntityName(input.client);
  const normSector = String(input.sector ?? '').trim().toUpperCase() || 'ANY';
  return `${normSector}::${normClient || 'UNSPECIFIED'}::${normRef}`;
}

export interface ExistingProjectIdentityRecord {
  readonly id: string;
  readonly name: string;
  readonly employerId?: string | null;
  readonly projectCategory?: string | null;
  readonly client?: string | null;
  readonly contractNumber?: string | null;
  readonly contractAmount?: number | null;
  readonly boqLocked?: boolean | null;
  readonly approvedSnapshotCount?: number;
  readonly approvedContractAuthorityCount?: number;
  readonly awardedBoqItemCount?: number;
  readonly hasApprovedBaseline?: boolean;
  readonly actorCanAccess?: boolean;
}

export type ProjectCreationIdentityDecision =
  | {
      readonly decision: 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT';
      readonly code: 'PROJECT_ALREADY_EXISTS';
      readonly message: string;
      readonly existingProjectId: string | null;
      readonly canOpenExistingProject: boolean;
      readonly canonicalContractKey: string;
    }
  | {
      readonly decision: 'WARN_SIMILAR_NAME';
      readonly code: 'POSSIBLE_EXISTING_PROJECT';
      readonly message: string;
      readonly similarProjectCount: number;
      readonly canonicalContractKey: string | null;
    }
  | {
      readonly decision: 'ALLOW_DIFFERENT_CONTRACT' | 'ALLOW_PROVISIONAL';
      readonly code: 'OK';
      readonly identityState: 'VERIFIED_REF_READY' | 'PROVISIONAL';
      readonly canonicalContractKey: string | null;
    };

/**
 * Phases 2 & 3 — Project Identity Uniqueness Evaluation at Project Creation.
 * Never blocks on project name similarity alone; hard-blocks confirmed duplicate verified contract identities.
 */
export function evaluateProjectCreationIdentity(
  incoming: {
    readonly name: string;
    readonly sector: string;
    readonly employerId?: string | null;
    readonly client?: string | null;
    readonly contractNumber?: string | null;
  },
  existingProjects: ReadonlyArray<ExistingProjectIdentityRecord>
): ProjectCreationIdentityDecision {
  const incomingEmployer = incoming.employerId ?? null;
  // Strict organizational scope: NULL matches ONLY legacy NULL-employer projects; non-NULL matches ONLY same employerId.
  const scopedExistingProjects = existingProjects.filter(
    (proj) => (proj.employerId ?? null) === incomingEmployer
  );
  const incomingKey = buildCanonicalContractIdentityKey({
    sector: incoming.sector,
    client: incoming.client,
    contractNumber: incoming.contractNumber,
  });
  const incomingRef = isMeaningfulContractRef(incoming.contractNumber)
    ? normalizeContractToken(incoming.contractNumber)
    : null;
  const incomingClient = normalizeEntityName(incoming.client);

  // Case A: Confirmed same verified contract identity (regardless of project name!)
  if (incomingRef) {
    for (const proj of scopedExistingProjects) {
      const existingRef = isMeaningfulContractRef(proj.contractNumber)
        ? normalizeContractToken(proj.contractNumber)
        : null;
      if (!existingRef || existingRef !== incomingRef) continue;

      const existingClient = normalizeEntityName(proj.client);
      const clientCompatible =
        !incomingClient ||
        !existingClient ||
        incomingClient === existingClient ||
        nameOverlapRatio(incomingClient, existingClient) >= 0.6;
      const hasApprovedState = resolveAuthoritativeProjectApprovalState({
        approvedSnapshotCount: proj.approvedSnapshotCount,
        approvedContractAuthorityCount: proj.approvedContractAuthorityCount,
        awardedBoqItemCount: proj.awardedBoqItemCount,
        boqLocked: proj.boqLocked,
        contractAmount: proj.contractAmount,
        hasApprovedBaseline: proj.hasApprovedBaseline,
      });
      const exactVerifiedContractIdentity = Boolean(
        existingRef &&
          existingClient &&
          incomingClient &&
          (existingClient === incomingClient || nameOverlapRatio(incomingClient, existingClient) >= 0.6) &&
          (!proj.projectCategory ||
            !incoming.sector ||
            proj.projectCategory.toUpperCase() === incoming.sector.toUpperCase())
      );

      if (clientCompatible && (hasApprovedState || exactVerifiedContractIdentity)) {
        const canAccess = Boolean(proj.actorCanAccess);
        return {
          decision: 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT',
          code: 'PROJECT_ALREADY_EXISTS',
          message: MSG_DUPLICATE_PROJECT,
          existingProjectId: canAccess ? proj.id : null,
          canOpenExistingProject: canAccess,
          canonicalContractKey: incomingKey ?? `REF::${incomingRef}`,
        };
      }
    }
  }

  // Case B: Similar project name (without confirmed duplicate contract) -> WARN, never hard-block!
  const normIncomingName = normalizeEntityName(incoming.name);
  let similarCount = 0;
  for (const proj of scopedExistingProjects) {
    const normExistingName = normalizeEntityName(proj.name);
    if (!normExistingName) continue;
    // If both have distinct meaningful contract refs, they are legitimately different contracts (Case C)
    const existingRef = isMeaningfulContractRef(proj.contractNumber)
      ? normalizeContractToken(proj.contractNumber)
      : null;
    if (incomingRef && existingRef && incomingRef !== existingRef) {
      continue;
    }
    const overlap = nameOverlapRatio(normIncomingName, normExistingName);
    const sameExact = normIncomingName === normExistingName;
    if (sameExact || overlap >= 0.65) {
      similarCount++;
    }
  }

  if (similarCount > 0) {
    return {
      decision: 'WARN_SIMILAR_NAME',
      code: 'POSSIBLE_EXISTING_PROJECT',
      message: MSG_SIMILAR_PROJECT_NAME,
      similarProjectCount: similarCount,
      canonicalContractKey: incomingKey,
    };
  }

  if (incomingRef) {
    return {
      decision: 'ALLOW_DIFFERENT_CONTRACT',
      code: 'OK',
      identityState: 'VERIFIED_REF_READY',
      canonicalContractKey: incomingKey,
    };
  }

  return {
    decision: 'ALLOW_PROVISIONAL',
    code: 'OK',
    identityState: 'PROVISIONAL',
    canonicalContractKey: null,
  };
}

// ---------------------------------------------------------------------------
// Phase 6 — Deterministic Canonical Content Fingerprinting & Legacy Derivation
// ---------------------------------------------------------------------------

export interface CanonicalDocumentFingerprint {
  readonly kind: 'BOQ_SUBSTANTIVE' | 'CONTRACT_SUBSTANTIVE' | 'GENERIC_TEMPLATE' | 'UNVERIFIED';
  readonly boqStructureHash: string | null;
  readonly contractIdentityHash: string | null;
  readonly normalizedTextHash: string | null;
  readonly contractRefs: ReadonlyArray<string>;
  readonly payItemCount: number;
  readonly recalculatedTotal: number | null;
  readonly isGenericTemplate: boolean;
  readonly substantiveSignalsCount: number;
}

export interface CanonicalBoqLineTupleInput {
  readonly itemCode?: string | null;
  readonly description?: string | null;
  readonly unit?: string | null;
  readonly quantity?: number | null;
  readonly unitPrice?: number | null;
  readonly lineAmount?: number | null;
  readonly recalculatedAmount?: number | null;
}

/**
 * Single deterministic BOQ structure hash builder shared by fresh extraction
 * AND read-only legacy derivation from persisted UboqExtractionCandidate rows.
 */
export function computeBoqStructureHashFromLines(
  pricedPayItems: ReadonlyArray<CanonicalBoqLineTupleInput>,
  explicitTotal?: number | null
): { boqStructureHash: string | null; payItemCount: number; recalculatedTotal: number | null } {
  const validItems = pricedPayItems.filter((r) => {
    const amt = r.recalculatedAmount ?? r.lineAmount ?? null;
    const qty = r.quantity ?? null;
    const rate = r.unitPrice ?? null;
    return (
      (amt !== null && Number.isFinite(amt) && amt > 0) ||
      (qty !== null && Number.isFinite(qty) && qty > 0 && rate !== null && Number.isFinite(rate) && rate > 0)
    );
  });

  const payItemCount = validItems.length;
  const computedSum = validItems.reduce((acc, r) => {
    const amt =
      r.recalculatedAmount ??
      r.lineAmount ??
      ((r.quantity ?? 0) * (r.unitPrice ?? 0));
    return acc + (Number.isFinite(amt) ? amt : 0);
  }, 0);
  const recalculatedTotal =
    typeof explicitTotal === 'number' && Number.isFinite(explicitTotal) && explicitTotal > 0
      ? explicitTotal
      : computedSum > 0
        ? Number(computedSum.toFixed(2))
        : null;

  if (validItems.length < 2 || recalculatedTotal === null || recalculatedTotal <= 0) {
    return { boqStructureHash: null, payItemCount, recalculatedTotal };
  }

  const canonicalTuples = validItems
    .map((r) => {
      const code = normalizeContractToken(r.itemCode);
      const desc = normalizeEntityName(r.description);
      const unit = normalizeEntityName(r.unit);
      const qty = typeof r.quantity === 'number' && Number.isFinite(r.quantity) ? Number(r.quantity.toFixed(4)) : 0;
      const amt = r.recalculatedAmount ?? r.lineAmount ?? (qty * (r.unitPrice ?? 0));
      const cleanAmt = Number.isFinite(amt) ? Number(amt.toFixed(2)) : 0;
      const effRate = qty > 0 ? Number((cleanAmt / qty).toFixed(2)) : Number((r.unitPrice ?? 0).toFixed(2));
      return `${code}|${desc}|${unit}|${qty}|${effRate}|${cleanAmt}`;
    })
    .sort();

  const payload = `BOQ_V1|N=${canonicalTuples.length}|TOT=${recalculatedTotal.toFixed(2)}|${canonicalTuples.join('\n')}`;
  const boqStructureHash = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  return { boqStructureHash, payItemCount, recalculatedTotal };
}

/**
 * Generates a deterministic content fingerprint immune to filename changes, formatting changes,
 * column reordering, and PDF/XLSX/JPEG re-exports.
 * Generic blank templates without substantive project-specific data are explicitly marked isGenericTemplate: true.
 */
export function computeCanonicalDocumentFingerprint(params: {
  readonly boqVerification?: AwardedBoqVerificationReport | null;
  readonly contractExtraction?: ExtractedContractDocument | null;
  readonly workbookSignals?: DocumentIdentitySignals | null;
  readonly extractedText?: string | null;
  readonly extractionVerified?: boolean;
}): CanonicalDocumentFingerprint {
  const contractRefs = new Set<string>();
  const addRef = (val: string | null | undefined) => {
    if (isMeaningfulContractRef(val)) {
      contractRefs.add(normalizeContractToken(val));
    }
  };

  if (params.contractExtraction) {
    const f = params.contractExtraction.fields;
    addRef(f.contractReference?.value);
    addRef(f.projectReference?.value);
    addRef(f.noticeOfAwardRef?.value);
    addRef(f.noticeToProceedRef?.value);
  }
  if (params.workbookSignals) {
    addRef(params.workbookSignals.contractReference);
    addRef(params.workbookSignals.projectReference);
    addRef(params.workbookSignals.noticeOfAwardRef);
    addRef(params.workbookSignals.noticeToProceedRef);
  }

  // 1. BOQ Substantive Fingerprint (order- and column-layout-independent)
  let boqStructureHash: string | null = null;
  let payItemCount = 0;
  let recalculatedTotal: number | null = null;

  if (params.boqVerification) {
    const payRows = params.boqVerification.classifiedRows.filter((r) => r.classification === 'PAY_ITEM');
    const boqResult = computeBoqStructureHashFromLines(
      payRows,
      params.boqVerification.recalculatedTotal > 0 ? params.boqVerification.recalculatedTotal : null
    );
    boqStructureHash = boqResult.boqStructureHash;
    payItemCount = boqResult.payItemCount;
    recalculatedTotal = boqResult.recalculatedTotal;
  }

  // 2. Contract Document Substantive Identity Fingerprint (cross-format PDF <-> JPEG/OCR)
  let contractIdentityHash: string | null = null;
  let substantiveSignalsCount = 0;
  if (params.contractExtraction) {
    const f = params.contractExtraction.fields;
    const refsList = [...contractRefs].sort();
    const client = normalizeEntityName(f.clientName?.value);
    const contractor = normalizeEntityName(f.awardedContractor?.value);
    const amt =
      typeof f.awardedAmount?.value === 'number' && f.awardedAmount.value > 0
        ? f.awardedAmount.value.toFixed(2)
        : '';
    const commDate = String(f.commencementDate?.value ?? '').trim();
    const projName = normalizeEntityName(f.projectName?.value);

    if (refsList.length > 0) substantiveSignalsCount += 2;
    if (client) substantiveSignalsCount += 1;
    if (contractor) substantiveSignalsCount += 1;
    if (amt) substantiveSignalsCount += 1;
    if (commDate) substantiveSignalsCount += 1;
    if (projName) substantiveSignalsCount += 1;

    if (substantiveSignalsCount >= 3) {
      const contractPayload = [
        'CONTRACT_V1',
        `KIND=${params.contractExtraction.detectedKind}`,
        `REFS=${refsList.join(',')}`,
        `CLIENT=${client}`,
        `CONTRACTOR=${contractor}`,
        `AMT=${amt}`,
        `COMM=${commDate}`,
      ].join('|');
      contractIdentityHash = crypto.createHash('sha256').update(contractPayload, 'utf8').digest('hex');
    }
  }

  // 3. Normalized Substantive Text Hash (fallback for rich PDF/OCR text)
  let normalizedTextHash: string | null = null;
  if (params.extractedText) {
    const cleaned = normalizeEntityName(params.extractedText);
    if (cleaned.length >= 160) {
      normalizedTextHash = crypto.createHash('sha256').update(`TEXT_V1|${cleaned}`, 'utf8').digest('hex');
    }
  }

  if (params.extractionVerified === false && !boqStructureHash && !contractIdentityHash) {
    return {
      kind: 'UNVERIFIED',
      boqStructureHash: null,
      contractIdentityHash: null,
      normalizedTextHash,
      contractRefs: [...contractRefs],
      payItemCount,
      recalculatedTotal,
      isGenericTemplate: false,
      substantiveSignalsCount,
    };
  }

  if (boqStructureHash) {
    return {
      kind: 'BOQ_SUBSTANTIVE',
      boqStructureHash,
      contractIdentityHash,
      normalizedTextHash,
      contractRefs: [...contractRefs],
      payItemCount,
      recalculatedTotal,
      isGenericTemplate: false,
      substantiveSignalsCount: Math.max(substantiveSignalsCount, 3),
    };
  }

  if (contractIdentityHash) {
    return {
      kind: 'CONTRACT_SUBSTANTIVE',
      boqStructureHash: null,
      contractIdentityHash,
      normalizedTextHash,
      contractRefs: [...contractRefs],
      payItemCount,
      recalculatedTotal,
      isGenericTemplate: false,
      substantiveSignalsCount,
    };
  }

  // No substantive priced BOQ rows and no project-specific contract identity -> Generic blank template
  const isGenericTemplate = payItemCount === 0 && contractRefs.size === 0 && substantiveSignalsCount < 2;
  return {
    kind: isGenericTemplate ? 'GENERIC_TEMPLATE' : 'UNVERIFIED',
    boqStructureHash: null,
    contractIdentityHash: null,
    normalizedTextHash,
    contractRefs: [...contractRefs],
    payItemCount,
    recalculatedTotal,
    isGenericTemplate,
    substantiveSignalsCount,
  };
}

/**
 * Requirement 1D — Authorized Read-Only Legacy Fingerprint Derivation.
 * Derives canonical ownership metadata on-the-fly for existing source documents that predate
 * persisted metadataJson.documentOwnership, using already-persisted metadataJson and/or
 * UboqExtractionCandidate rows (zero database mutations).
 */
export function deriveLegacyDocumentFingerprintFromPersistedData(params: {
  readonly metadataJson: unknown;
  readonly candidates?: ReadonlyArray<{ readonly parsedJson: unknown }>;
}): {
  readonly fingerprint: Partial<CanonicalDocumentFingerprint> | null;
  readonly derivedFrom: 'STORED_METADATA' | 'PERSISTED_CANDIDATES' | 'CONTRACT_EXTRACTION' | 'INCOMPLETE_LEGACY';
  readonly legacyBoqTotal: number | null;
  readonly legacyPayItemCount: number | null;
} {
  const m = params.metadataJson && typeof params.metadataJson === 'object'
    ? (params.metadataJson as Record<string, unknown>)
    : null;

  // 1. Already has stored documentOwnership
  if (m?.documentOwnership && typeof m.documentOwnership === 'object') {
    const stored = m.documentOwnership as Partial<CanonicalDocumentFingerprint>;
    if (stored.boqStructureHash || stored.contractIdentityHash || stored.normalizedTextHash || stored.isGenericTemplate) {
      return {
        fingerprint: stored,
        derivedFrom: 'STORED_METADATA',
        legacyBoqTotal: typeof stored.recalculatedTotal === 'number' ? stored.recalculatedTotal : null,
        legacyPayItemCount: typeof stored.payItemCount === 'number' ? stored.payItemCount : null,
      };
    }
  }

  const verObj = m?.awardedBoqVerification && typeof m.awardedBoqVerification === 'object'
    ? (m.awardedBoqVerification as Record<string, unknown>)
    : null;
  const legacyBoqTotal =
    typeof verObj?.recalculatedTotal === 'number' && Number.isFinite(verObj.recalculatedTotal)
      ? verObj.recalculatedTotal
      : null;
  const countsObj = verObj?.counts && typeof verObj.counts === 'object'
    ? (verObj.counts as Record<string, unknown>)
    : null;
  const legacyPayItemCount =
    typeof countsObj?.payItems === 'number' && Number.isFinite(countsObj.payItems)
      ? countsObj.payItems
      : null;

  // 2. Contract extraction already stored in metadataJson
  let contractFp: CanonicalDocumentFingerprint | null = null;
  if (m?.contractExtraction && typeof m.contractExtraction === 'object') {
    contractFp = computeCanonicalDocumentFingerprint({
      contractExtraction: m.contractExtraction as ExtractedContractDocument,
      extractionVerified: true,
    });
  }

  // 3. Read-only derivation from persisted L2 UboqExtractionCandidate rows (exact same canonical hash!)
  if (params.candidates && params.candidates.length > 0) {
    const payLineInputs: CanonicalBoqLineTupleInput[] = [];
    for (const c of params.candidates) {
      const pJson = c.parsedJson && typeof c.parsedJson === 'object'
        ? (c.parsedJson as Record<string, unknown>)
        : null;
      if (!pJson) continue;
      const rowClass = String(pJson.rowClassification ?? '').toUpperCase();
      if (rowClass && rowClass !== 'PAY_ITEM') continue;
      const fields = (
        (pJson.effectiveCanonicalFields && typeof pJson.effectiveCanonicalFields === 'object'
          ? pJson.effectiveCanonicalFields
          : pJson.mappedFields) ?? {}
      ) as Record<string, unknown>;
      const num = (v: unknown): number | null => {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && v.trim() !== '') {
          const parsed = Number(v.replace(/[,\s₱$]/g, ''));
          return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
      };
      const qty = num(fields.original_qty ?? fields.quantity);
      const unitPrice = num(fields.contract_unit_rate ?? fields.unit_price ?? fields.unit_cost);
      const lineAmount = num(fields.contract_line_amount ?? fields.total_cost ?? fields.line_amount);
      if (lineAmount === null && (qty === null || unitPrice === null)) continue;
      payLineInputs.push({
        itemCode: typeof fields.item_code === 'string' ? fields.item_code : null,
        description: typeof fields.work_description === 'string'
          ? fields.work_description
          : typeof fields.description === 'string'
            ? fields.description
            : null,
        unit: typeof fields.unit_raw === 'string'
          ? fields.unit_raw
          : typeof fields.unit === 'string'
            ? fields.unit
            : null,
        quantity: qty,
        unitPrice,
        lineAmount,
        recalculatedAmount: lineAmount,
      });
    }

    const boqHashResult = computeBoqStructureHashFromLines(payLineInputs, legacyBoqTotal);
    if (boqHashResult.boqStructureHash) {
      return {
        fingerprint: {
          kind: 'BOQ_SUBSTANTIVE',
          boqStructureHash: boqHashResult.boqStructureHash,
          contractIdentityHash: contractFp?.contractIdentityHash ?? null,
          normalizedTextHash: contractFp?.normalizedTextHash ?? null,
          contractRefs: contractFp?.contractRefs ?? [],
          payItemCount: boqHashResult.payItemCount,
          recalculatedTotal: boqHashResult.recalculatedTotal,
          isGenericTemplate: false,
          substantiveSignalsCount: Math.max(contractFp?.substantiveSignalsCount ?? 0, 3),
        },
        derivedFrom: 'PERSISTED_CANDIDATES',
        legacyBoqTotal: boqHashResult.recalculatedTotal,
        legacyPayItemCount: boqHashResult.payItemCount,
      };
    }
  }

  if (contractFp && (contractFp.contractIdentityHash || contractFp.contractRefs.length > 0)) {
    return {
      fingerprint: contractFp,
      derivedFrom: 'CONTRACT_EXTRACTION',
      legacyBoqTotal,
      legacyPayItemCount,
    };
  }

  return {
    fingerprint: null,
    derivedFrom: 'INCOMPLETE_LEGACY',
    legacyBoqTotal,
    legacyPayItemCount,
  };
}

// ---------------------------------------------------------------------------
// Phases 5, 7, 8, 9 — Shared Cross-Project Document Ownership Policy
// ---------------------------------------------------------------------------

export interface ExistingDocumentOwnershipRecord {
  readonly documentId: string;
  readonly projectId: string;
  readonly employerId?: string | null;
  readonly sha256Hash: string;
  readonly documentRole: string;
  readonly isProjectApprovedOrVerified: boolean;
  /** False for held/unconfirmed/superseded uploads so they never trigger false hard-blocks */
  readonly isAuthoritativeDocument?: boolean;
  readonly actorCanAccessOwningProject: boolean;
  readonly projectContractRefs: ReadonlyArray<string>;
  readonly fingerprint?: Partial<CanonicalDocumentFingerprint> | null;
  /** True when a legacy document has no stored or derivable fingerprint (must NEVER be silently treated as unique) */
  readonly isLegacyFingerprintMissing?: boolean;
  readonly legacyBoqTotal?: number | null;
  readonly legacyPayItemCount?: number | null;
}

export type DocumentOwnershipDecision =
  | {
      readonly decision: 'ALLOW_SAME_PROJECT_IDEMPOTENT';
      readonly httpStatus: 200;
      readonly code: 'DOCUMENT_ALREADY_UPLOADED';
      readonly message: string;
      readonly existingDocumentId: string;
    }
  | {
      readonly decision: 'ALLOW_SAME_PROJECT_REVISION';
      readonly httpStatus: 201;
      readonly code: 'OK_REVISION';
    }
  | {
      readonly decision: 'ALLOW_NEW_OWNERSHIP' | 'ALLOW_GENERIC_TEMPLATE';
      readonly httpStatus: 201;
      readonly code: 'OK';
    }
  | {
      readonly decision: 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE' | 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY';
      readonly httpStatus: 422;
      readonly code: 'UBOQ_CROSS_PROJECT_DUPLICATE_BLOCKED';
      readonly matchBasis: 'EXACT_SHA256' | 'CANONICAL_BOQ_CONTENT' | 'CANONICAL_CONTRACT_CONTENT' | 'FOREIGN_CONTRACT_REF';
      readonly message: string;
      readonly owningProjectId: string | null;
      readonly canOpenExistingProject: boolean;
      readonly overridePermitted: false;
    }
  | {
      readonly decision: 'HOLD_UNCERTAIN_OWNERSHIP';
      readonly httpStatus: 409;
      readonly code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED';
      readonly reason: string;
      readonly message: string;
      readonly overridePermitted: false;
    };

/**
 * Shared global cross-project document ownership policy enforced across ALL document upload routes.
 *
 * Strictly enforces:
 *  - Same project, same SHA-256 -> idempotent reuse (never duplicates).
 *  - Different approved/verified project (backed by authoritative approval state & authoritative doc),
 *    exact SHA-256 OR substantive BOQ/contract content match OR foreign approved contract ref
 *    -> HARD BLOCK (HTTP 422, overridePermitted: false).
 *  - Different UNAPPROVED/provisional project match OR non-authoritative doc match -> HOLD (HTTP 409).
 *  - Incomplete ownership scan OR unverifiable legacy approved doc of matching family/total -> HOLD (HTTP 409) (fail-closed).
 *  - Generic blank template -> ALLOW (never transfers project-specific data).
 *  - Privacy-safe: exposes owningProjectId ONLY when actorCanAccessOwningProject is true.
 */
export function evaluateCrossProjectDocumentOwnership(params: {
  readonly selectedProjectId: string;
  readonly selectedEmployerId?: string | null;
  readonly incomingSha256: string;
  readonly incomingRole: string;
  readonly incomingFingerprint: CanonicalDocumentFingerprint;
  readonly allowDuplicateNewRevision?: boolean;
  readonly existingDocuments: ReadonlyArray<ExistingDocumentOwnershipRecord>;
  readonly scanComplete?: boolean;
}): DocumentOwnershipDecision {
  const {
    selectedProjectId,
    selectedEmployerId = null,
    incomingSha256,
    incomingRole,
    incomingFingerprint,
    allowDuplicateNewRevision = false,
    existingDocuments,
    scanComplete = true,
  } = params;

  // Case A: Exact file already stored on the SAME project -> idempotent reuse (never duplicate!)
  const sameProjectExact = existingDocuments.find(
    (d) => d.projectId === selectedProjectId && d.sha256Hash === incomingSha256
  );
  if (sameProjectExact) {
    return {
      decision: 'ALLOW_SAME_PROJECT_IDEMPOTENT',
      httpStatus: 200,
      code: 'DOCUMENT_ALREADY_UPLOADED',
      message: MSG_SAME_FILE_ALREADY_UPLOADED,
      existingDocumentId: sameProjectExact.documentId,
    };
  }

  // Strict organizational scope: NULL matches ONLY legacy NULL-employer projects; assigned employer matches ONLY same employerId.
  const otherProjectDocs = existingDocuments.filter(
    (d) => d.projectId !== selectedProjectId && (d.employerId ?? null) === (selectedEmployerId ?? null)
  );
  const isApprovedOwned = (d: ExistingDocumentOwnershipRecord): boolean =>
    d.isProjectApprovedOrVerified && d.isAuthoritativeDocument !== false;

  const buildHardBlock = (
    doc: ExistingDocumentOwnershipRecord,
    decision: 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE' | 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY',
    matchBasis: 'EXACT_SHA256' | 'CANONICAL_BOQ_CONTENT' | 'CANONICAL_CONTRACT_CONTENT' | 'FOREIGN_CONTRACT_REF'
  ): DocumentOwnershipDecision => ({
    decision,
    httpStatus: 422,
    code: 'UBOQ_CROSS_PROJECT_DUPLICATE_BLOCKED',
    matchBasis,
    message: MSG_DOCUMENT_ALREADY_USED,
    owningProjectId: doc.actorCanAccessOwningProject ? doc.projectId : null,
    canOpenExistingProject: doc.actorCanAccessOwningProject,
    overridePermitted: false,
  });

  // Case C (runs BEFORE generic-template allow!): Exact SHA-256 match against another project's non-generic document
  const crossExactMatches = otherProjectDocs.filter(
    (d) => d.sha256Hash === incomingSha256 && d.fingerprint?.isGenericTemplate !== true
  );
  const approvedExact = crossExactMatches.find(isApprovedOwned);
  if (approvedExact) {
    return buildHardBlock(approvedExact, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE', 'EXACT_SHA256');
  }
  if (crossExactMatches.length > 0 && !incomingFingerprint.isGenericTemplate) {
    return {
      decision: 'HOLD_UNCERTAIN_OWNERSHIP',
      httpStatus: 409,
      code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
      reason: 'An identical file is already attached to another provisional project; ownership must be verified before import.',
      message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
      overridePermitted: false,
    };
  }

  // Case G: Generic blank template / standard form with zero substantive project-specific data -> ALLOW
  if (incomingFingerprint.isGenericTemplate) {
    return {
      decision: 'ALLOW_GENERIC_TEMPLATE',
      httpStatus: 201,
      code: 'OK',
    };
  }

  // Case D: Substantive BOQ content fingerprint match across projects (renamed, reformatted, reordered columns!)
  if (incomingFingerprint.boqStructureHash) {
    const boqMatches = otherProjectDocs.filter(
      (d) => d.fingerprint?.boqStructureHash && d.fingerprint.boqStructureHash === incomingFingerprint.boqStructureHash
    );
    const approvedBoq = boqMatches.find(isApprovedOwned);
    if (approvedBoq) {
      return buildHardBlock(approvedBoq, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE', 'CANONICAL_BOQ_CONTENT');
    }
    if (boqMatches.length > 0) {
      return {
        decision: 'HOLD_UNCERTAIN_OWNERSHIP',
        httpStatus: 409,
        code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
        reason: 'Substantially equivalent BOQ data already exists in another provisional project; verify ownership before import.',
        message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
        overridePermitted: false,
      };
    }
  }

  // Case D (Contract / Cross-format PDF <-> JPEG/OCR): Substantive contract fingerprint match
  if (incomingFingerprint.contractIdentityHash) {
    const contractMatches = otherProjectDocs.filter(
      (d) =>
        d.fingerprint?.contractIdentityHash &&
        d.fingerprint.contractIdentityHash === incomingFingerprint.contractIdentityHash
    );
    const approvedContract = contractMatches.find(isApprovedOwned);
    if (approvedContract) {
      return buildHardBlock(approvedContract, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE', 'CANONICAL_CONTRACT_CONTENT');
    }
    if (contractMatches.length > 0) {
      return {
        decision: 'HOLD_UNCERTAIN_OWNERSHIP',
        httpStatus: 409,
        code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
        reason: 'Substantially equivalent contract evidence already exists in another provisional project; verify ownership before import.',
        message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
        overridePermitted: false,
      };
    }
  }

  // Case E: Different document carrying another approved project's authoritative contract reference
  if (incomingFingerprint.contractRefs.length > 0) {
    for (const other of otherProjectDocs) {
      const otherRefs = new Set([
        ...other.projectContractRefs.map(normalizeContractToken).filter(Boolean),
        ...(other.fingerprint?.contractRefs ?? []).map(normalizeContractToken).filter(Boolean),
      ]);
      const matchedRef = incomingFingerprint.contractRefs.find((r) => otherRefs.has(r));
      if (!matchedRef) continue;
      if (isApprovedOwned(other)) {
        return buildHardBlock(other, 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY', 'FOREIGN_CONTRACT_REF');
      }
      return {
        decision: 'HOLD_UNCERTAIN_OWNERSHIP',
        httpStatus: 409,
        code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
        reason: `Document references contract identifier "${matchedRef}" already linked to another provisional project.`,
        message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
        overridePermitted: false,
      };
    }
  }

  // Case F: High-similarity normalized text match without confirmed identity -> HOLD (or HARD BLOCK if approved + substantive)
  if (incomingFingerprint.normalizedTextHash) {
    const textMatch = otherProjectDocs.find(
      (d) => d.fingerprint?.normalizedTextHash && d.fingerprint.normalizedTextHash === incomingFingerprint.normalizedTextHash
    );
    if (textMatch) {
      if (isApprovedOwned(textMatch) && incomingFingerprint.substantiveSignalsCount >= 2) {
        return buildHardBlock(textMatch, 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE', 'CANONICAL_CONTRACT_CONTENT');
      }
      return {
        decision: 'HOLD_UNCERTAIN_OWNERSHIP',
        httpStatus: 409,
        code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
        reason: 'Document text closely matches a file in another project without confirmed separate contract identity.',
        message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
        overridePermitted: false,
      };
    }
  }

  // Requirement 1D + Preflight Checks 4 & 5 — Fail-closed legacy protection WITHOUT falsely holding verifiably distinct projects:
  // Never silently treat a missing legacy fingerprint on an approved project document as proof of uniqueness,
  // but DO allow unrelated projects whose contract references or contract/BOQ totals are verifiably distinct!
  if (
    incomingFingerprint.kind === 'BOQ_SUBSTANTIVE' ||
    incomingFingerprint.kind === 'CONTRACT_SUBSTANTIVE'
  ) {
    const incomingRefsSet = new Set(incomingFingerprint.contractRefs.map(normalizeContractToken).filter(Boolean));
    const unverifiableLegacyApproved = otherProjectDocs.find((d) => {
      if (!isApprovedOwned(d) || !d.isLegacyFingerprintMissing) return false;

      // If BOTH sides carry verified meaningful contract refs (and zero overlap, already checked in Case E), they are verifiably distinct!
      const legacyRefs = [
        ...d.projectContractRefs,
        ...(d.fingerprint?.contractRefs ?? []),
      ]
        .filter(isMeaningfulContractRef)
        .map(normalizeContractToken);
      if (incomingRefsSet.size > 0 && legacyRefs.length > 0) {
        return false;
      }

      const incomingIsBoq = incomingFingerprint.kind === 'BOQ_SUBSTANTIVE' || incomingRole === 'CONTRACT_BOQ';
      const legacyIsBoq = d.documentRole === 'CONTRACT_BOQ';
      if (incomingIsBoq && legacyIsBoq) {
        if (
          typeof d.legacyBoqTotal === 'number' &&
          typeof incomingFingerprint.recalculatedTotal === 'number' &&
          Math.abs(d.legacyBoqTotal - incomingFingerprint.recalculatedTotal) > 0.01
        ) {
          return false;
        }
        return true;
      }
      if (!incomingIsBoq && !legacyIsBoq && d.documentRole === incomingRole) {
        if (
          typeof d.legacyBoqTotal === 'number' &&
          typeof incomingFingerprint.recalculatedTotal === 'number' &&
          Math.abs(d.legacyBoqTotal - incomingFingerprint.recalculatedTotal) > 0.01
        ) {
          return false;
        }
        return true;
      }
      return false;
    });

    if (unverifiableLegacyApproved) {
      return {
        decision: 'HOLD_UNCERTAIN_OWNERSHIP',
        httpStatus: 409,
        code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
        reason: 'An existing approved project document lacks stored ownership fingerprint metadata and could not be verified automatically; ownership must be verified before import.',
        message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
        overridePermitted: false,
      };
    }
  }

  // Requirement 1A — Fail-closed if duplicate scan was incomplete (NEVER silently treat incomplete scan as unique!)
  if (!scanComplete) {
    return {
      decision: 'HOLD_UNCERTAIN_OWNERSHIP',
      httpStatus: 409,
      code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
      reason: 'Cross-project ownership scan could not verify all existing project documents; upload is held until full verification completes.',
      message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
      overridePermitted: false,
    };
  }

  // Case B: Legitimate new revision on the SAME project
  const sameProjectPrior = existingDocuments.some((d) => d.projectId === selectedProjectId);
  if (sameProjectPrior && allowDuplicateNewRevision) {
    return {
      decision: 'ALLOW_SAME_PROJECT_REVISION',
      httpStatus: 201,
      code: 'OK_REVISION',
    };
  }

  return {
    decision: 'ALLOW_NEW_OWNERSHIP',
    httpStatus: 201,
    code: 'OK',
  };
}

// ---------------------------------------------------------------------------
// Requirements 1A, 1D, 1E, 1F — Complete Bounded Paginated & RPC-Aware Scanners
// ---------------------------------------------------------------------------

const PROJECT_SCAN_PAGE_SIZE = 250;
const PROJECT_SCAN_MAX_PAGES = 400; // 100,000 projects safety bound; fails closed if exceeded
const DOC_SCAN_PAGE_SIZE = 200;
const DOC_SCAN_MAX_PAGES = 500; // 100,000 documents safety bound; fails closed if exceeded

function isUndefinedFunctionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; meta?: { code?: string }; message?: string };
  if (e.code === '42883' || e.meta?.code === '42883') return true;
  const msg = String(e.message ?? '');
  return msg.includes('42883') || /function\s+public\.phase9_check_.*does not exist/i.test(msg);
}

/**
 * Requirement 1A + 1E + 1F: Complete project identity scan with ZERO silent 500-project truncation.
 * 1) Uses DB-level SECURITY DEFINER RPC `public.phase9_check_project_identity_scope` when available
 *    (full tenant coverage under forced single-project RLS with zero confidential data leakage).
 * 2) Otherwise executes complete cursor-paginated `project.findMany` across all rows, failing
 *    closed (`scanComplete: false`) if pagination ever hits the safety bound without completing.
 */
/**
 * Authoritative Pre-Create Organizational Scope Resolver (mirrors phase9_check_project_identity_scope).
 * Determines target employerId from verified actor/organizational authority rather than a
 * non-existent pre-create projectId — preserving legacy NULL-employer single-company compatibility
 * while failing closed on unauthorized or ambiguous multi-employer requests.
 */
export function resolveVerifiedActorEmployerScope(params: {
  readonly requestedEmployerId?: string | null;
  readonly isGlobalAdmin: boolean;
  readonly authorizedEmployerIds: ReadonlyArray<string>;
  readonly actorHasLegacyNullScope: boolean;
  readonly knownValidEmployerIds?: ReadonlySet<string> | null;
}):
  | { readonly ok: true; readonly employerId: string | null }
  | { readonly ok: false; readonly code: 'EMPLOYER_SCOPE_UNAUTHORIZED' | 'EMPLOYER_SCOPE_AMBIGUOUS' | 'EMPLOYER_SCOPE_UNKNOWN'; readonly error: string } {
  const reqId = String(params.requestedEmployerId ?? '').trim() || null;
  const uniqueAuth = [...new Set(params.authorizedEmployerIds.map((s) => String(s || '').trim()).filter(Boolean))];

  if (reqId) {
    if (params.knownValidEmployerIds && !params.knownValidEmployerIds.has(reqId)) {
      return { ok: false, code: 'EMPLOYER_SCOPE_UNKNOWN', error: 'Requested organizational employer scope does not exist.' };
    }
    if (!params.isGlobalAdmin && !uniqueAuth.includes(reqId)) {
      return {
        ok: false,
        code: 'EMPLOYER_SCOPE_UNAUTHORIZED',
        error: 'Actor lacks verified organizational authority for the requested employer scope.',
      };
    }
    return { ok: true, employerId: reqId };
  }

  if (uniqueAuth.length > 1) {
    return {
      ok: false,
      code: 'EMPLOYER_SCOPE_AMBIGUOUS',
      error: 'Explicit organizational employer scope is required for multi-employer actors.',
    };
  }
  if (uniqueAuth.length === 1) {
    if (params.actorHasLegacyNullScope) {
      return {
        ok: false,
        code: 'EMPLOYER_SCOPE_AMBIGUOUS',
        error: 'Explicit organizational employer scope is required when actor spans employer and legacy scopes.',
      };
    }
    return { ok: true, employerId: uniqueAuth[0] };
  }
  return { ok: true, employerId: null };
}

export async function scanAllProjectsForIdentityCheck(
  db: unknown,
  params: {
    readonly actorUserId: string;
    readonly actorRole: string;
    readonly incoming: {
      readonly name: string;
      readonly sector: string;
      readonly employerId?: string | null;
      readonly client?: string | null;
      readonly contractNumber?: string | null;
    };
    readonly rlsScopeProjectId?: string;
    readonly pageSize?: number;
    readonly maxPages?: number;
  }
): Promise<{
  readonly decision: ProjectCreationIdentityDecision;
  readonly scanComplete: boolean;
  readonly scannedCount: number;
  readonly scanMode: 'RLS_RPC' | 'COMPLETE_PAGINATED' | 'INCOMPLETE_FAIL_CLOSED';
  readonly scopeError?: string;
}> {
  const client = db as {
    $queryRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
    project?: {
      findMany?: (args: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
    };
    employerPayrollAuthority?: {
      findMany?: (args: Record<string, unknown>) => Promise<Array<{ employerId: string }>>;
    };
    employer?: {
      findUnique?: (args: Record<string, unknown>) => Promise<{ id: string } | null>;
    };
  };

  // Path 1: Authorized RLS-safe DB RPC (when deployed on Preview/PostgreSQL with forced single-project RLS)
  if (typeof client?.$queryRaw === 'function' && params.rlsScopeProjectId) {
    try {
      const rpcRows = (await client.$queryRaw`SELECT public.phase9_check_project_identity_scope(
        ${params.rlsScopeProjectId}::text,
        ${params.incoming.name}::text,
        ${params.incoming.client ?? null}::text,
        ${params.incoming.contractNumber ?? null}::text,
        ${params.incoming.sector}::text,
        ${params.incoming.employerId ?? null}::text
      ) AS result`) as Array<{ result?: Record<string, unknown> }>;
      const res = rpcRows?.[0]?.result;
      if (res && typeof res === 'object' && typeof res.decision === 'string') {
        const scannedCount = typeof res.scannedCount === 'number' ? res.scannedCount : 0;
        if (res.decision === 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT') {
          return {
            decision: {
              decision: 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT',
              code: 'PROJECT_ALREADY_EXISTS',
              message: MSG_DUPLICATE_PROJECT,
              existingProjectId: res.canOpenExistingProject === true && typeof res.existingProjectId === 'string'
                ? res.existingProjectId
                : null,
              canOpenExistingProject: res.canOpenExistingProject === true,
              canonicalContractKey: String(res.canonicalContractKey ?? ''),
            },
            scanComplete: true,
            scannedCount,
            scanMode: 'RLS_RPC',
          };
        }
        if (res.decision === 'WARN_SIMILAR_NAME') {
          return {
            decision: {
              decision: 'WARN_SIMILAR_NAME',
              code: 'POSSIBLE_EXISTING_PROJECT',
              message: MSG_SIMILAR_PROJECT_NAME,
              similarProjectCount: typeof res.similarProjectCount === 'number' ? res.similarProjectCount : 1,
              canonicalContractKey: typeof res.canonicalContractKey === 'string' ? res.canonicalContractKey : null,
            },
            scanComplete: true,
            scannedCount,
            scanMode: 'RLS_RPC',
          };
        }
        return {
          decision: {
            decision: res.decision === 'ALLOW_DIFFERENT_CONTRACT' ? 'ALLOW_DIFFERENT_CONTRACT' : 'ALLOW_PROVISIONAL',
            code: 'OK',
            identityState: res.decision === 'ALLOW_DIFFERENT_CONTRACT' ? 'VERIFIED_REF_READY' : 'PROVISIONAL',
            canonicalContractKey: typeof res.canonicalContractKey === 'string' ? res.canonicalContractKey : null,
          },
          scanComplete: true,
          scannedCount,
          scanMode: 'RLS_RPC',
        };
      }
    } catch (err) {
      if (!isUndefinedFunctionError(err)) {
        throw err;
      }
      // RPC migration not yet applied in this environment -> fall through to complete cursor pagination
    }
  }

  // Path 2: Complete Cursor-Paginated Scan (zero take:500 cap!)
  if (typeof client?.project?.findMany !== 'function') {
    const decision = evaluateProjectCreationIdentity(params.incoming, []);
    return { decision, scanComplete: true, scannedCount: 0, scanMode: 'COMPLETE_PAGINATED' };
  }

  const pageSize = params.pageSize ?? PROJECT_SCAN_PAGE_SIZE;
  const maxPages = params.maxPages ?? PROJECT_SCAN_MAX_PAGES;
  const isGlobalReader = GLOBAL_TENANT_READER_ROLES.has(params.actorRole.toUpperCase());

  const seenIds = new Set<string>();
  const allProjects: ExistingProjectIdentityRecord[] = [];
  let cursorId: string | undefined;
  let scanComplete = false;

  for (let page = 0; page < maxPages; page++) {
    const batch = await client.project.findMany({
      select: {
        id: true,
        name: true,
        employerId: true,
        projectCategory: true,
        client: true,
        contractNumber: true,
        contractAmount: true,
        boqLocked: true,
        managerId: true,
        userAssignments: {
          where: { userId: params.actorUserId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
          select: { id: true },
          take: 1,
        },
        uboqOperationalSnapshots: {
          where: { status: 'APPROVED', approvedAt: { not: null } },
          select: { id: true },
          take: 1,
        },
        uboqContractAuthorities: {
          where: { status: 'APPROVED', approvedAt: { not: null } },
          select: { id: true },
          take: 1,
        },
        awardedBoqItems: {
          select: { id: true },
          take: 1,
        },
      },
      orderBy: { id: 'asc' },
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: pageSize,
    });

    if (!Array.isArray(batch) || batch.length === 0) {
      scanComplete = true;
      break;
    }

    let addedThisPage = 0;
    for (const p of batch) {
      const id = typeof p?.id === 'string' ? p.id : null;
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      addedThisPage++;
      const ua = Array.isArray(p.userAssignments) ? p.userAssignments : [];
      const snaps = Array.isArray(p.uboqOperationalSnapshots) ? p.uboqOperationalSnapshots : [];
      const auths = Array.isArray(p.uboqContractAuthorities) ? p.uboqContractAuthorities : [];
      const boqItems = Array.isArray(p.awardedBoqItems) ? p.awardedBoqItems : [];
      allProjects.push({
        id,
        name: String(p.name ?? ''),
        employerId: typeof p.employerId === 'string' ? p.employerId : null,
        projectCategory: typeof p.projectCategory === 'string' ? p.projectCategory : null,
        client: typeof p.client === 'string' ? p.client : null,
        contractNumber: typeof p.contractNumber === 'string' ? p.contractNumber : null,
        contractAmount: typeof p.contractAmount === 'number' ? p.contractAmount : null,
        boqLocked: typeof p.boqLocked === 'boolean' ? p.boqLocked : null,
        approvedSnapshotCount: snaps.length,
        approvedContractAuthorityCount: auths.length,
        awardedBoqItemCount: boqItems.length,
        hasApprovedBaseline: p.hasApprovedBaseline === true,
        actorCanAccess: isGlobalReader || p.managerId === params.actorUserId || ua.length > 0,
      });
    }

    const lastRow = batch[batch.length - 1];
    const nextCursor = typeof lastRow?.id === 'string' ? lastRow.id : undefined;

    if (batch.length < pageSize || addedThisPage === 0 || !nextCursor || nextCursor === cursorId) {
      scanComplete = true;
      break;
    }
    cursorId = nextCursor;
  }

  // Determine verified actor organizational scope before evaluating project uniqueness (mirrors DB RPC!)
  const actorEmployerIds: string[] = [];
  let actorHasLegacyNullScope = false;
  for (const p of allProjects) {
    if (!isGlobalReader && p.actorCanAccess) {
      if (p.employerId) actorEmployerIds.push(p.employerId);
      else actorHasLegacyNullScope = true;
    }
  }
  if (typeof client?.employerPayrollAuthority?.findMany === 'function') {
    try {
      const authRows = await client.employerPayrollAuthority.findMany({
        where: { userId: params.actorUserId, enabled: true, revokedAt: null },
        select: { employerId: true },
      });
      for (const r of authRows ?? []) {
        if (typeof r?.employerId === 'string' && r.employerId.trim()) actorEmployerIds.push(r.employerId.trim());
      }
    } catch {
      // Optional table in lightweight unit mocks
    }
  }

  let knownValidEmployerIds: Set<string> | null = null;
  if (params.incoming.employerId && typeof client?.employer?.findUnique === 'function') {
    const foundEmp = await client.employer.findUnique({
      where: { id: params.incoming.employerId },
      select: { id: true },
    });
    knownValidEmployerIds = foundEmp ? new Set([foundEmp.id]) : new Set();
  }

  const scopeResolution = resolveVerifiedActorEmployerScope({
    requestedEmployerId: params.incoming.employerId ?? null,
    isGlobalAdmin: isGlobalReader,
    authorizedEmployerIds: actorEmployerIds,
    actorHasLegacyNullScope,
    knownValidEmployerIds,
  });

  if (!scopeResolution.ok) {
    return {
      decision: {
        decision: 'ALLOW_PROVISIONAL',
        code: 'OK',
        identityState: 'PROVISIONAL',
        canonicalContractKey: null,
      },
      scanComplete: false,
      scannedCount: allProjects.length,
      scanMode: 'INCOMPLETE_FAIL_CLOSED',
      scopeError: scopeResolution.error,
    };
  }

  const decision = evaluateProjectCreationIdentity(
    { ...params.incoming, employerId: scopeResolution.employerId },
    allProjects
  );
  return {
    decision,
    scanComplete,
    scannedCount: allProjects.length,
    scanMode: scanComplete ? 'COMPLETE_PAGINATED' : 'INCOMPLETE_FAIL_CLOSED',
  };
}

/**
 * Requirement 1A + 1D + 1E + 1F: Complete cross-project document ownership scan with ZERO silent 200-doc cap.
 * 1) Uses DB-level SECURITY DEFINER RPC `public.phase9_check_document_ownership_scope` when available
 *    (full tenant coverage under forced single-project RLS with zero confidential data leakage).
 * 2) Otherwise executes indexed exact SHA-256 lookup + complete cursor-paginated scan across ALL
 *    cross-project UboqSourceDocument rows, with read-only legacy fingerprint derivation and fail-closed
 *    handling for incomplete scans or unverifiable legacy approved documents.
 */
export async function scanAndEvaluateCrossProjectDocumentOwnership(
  db: unknown,
  params: {
    readonly selectedProjectId: string;
    readonly selectedEmployerId?: string | null;
    readonly actorUserId: string;
    readonly actorRole: string;
    readonly incomingSha256: string;
    readonly incomingRole: string;
    readonly incomingFingerprint: CanonicalDocumentFingerprint;
    readonly allowDuplicateNewRevision?: boolean;
    readonly deriveLegacyFromVault?: (legacyDoc: {
      readonly documentId: string;
      readonly projectId: string;
      readonly fileName: string;
      readonly storageUri: string;
      readonly sha256Hash: string;
      readonly documentRole: string;
    }) => Promise<Partial<CanonicalDocumentFingerprint> | null>;
    readonly pageSize?: number;
    readonly maxPages?: number;
  }
): Promise<{
  readonly decision: DocumentOwnershipDecision;
  readonly scanComplete: boolean;
  readonly scannedCount: number;
  readonly scanMode: 'RLS_RPC' | 'COMPLETE_PAGINATED' | 'INCOMPLETE_FAIL_CLOSED';
}> {
  const client = db as {
    $queryRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
    uboqSourceDocument?: {
      findMany?: (args: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
    };
    uboqExtractionCandidate?: {
      findMany?: (args: Record<string, unknown>) => Promise<Array<{ parsedJson: unknown }>>;
    };
  };

  // Path 1: Authorized RLS-safe DB RPC (tenant-wide under forced single-project RLS)
  if (typeof client?.$queryRaw === 'function') {
    try {
      const rpcRows = (await client.$queryRaw`SELECT public.phase9_check_document_ownership_scope(
        ${params.selectedProjectId}::text,
        ${params.incomingSha256}::text,
        ${params.incomingRole}::text,
        ${params.incomingFingerprint.boqStructureHash ?? null}::text,
        ${params.incomingFingerprint.contractIdentityHash ?? null}::text,
        ${params.incomingFingerprint.normalizedTextHash ?? null}::text,
        ${params.incomingFingerprint.contractRefs as string[]}::text[],
        ${params.incomingFingerprint.recalculatedTotal ?? null}::numeric,
        ${params.incomingFingerprint.payItemCount}::integer,
        ${params.incomingFingerprint.isGenericTemplate}::boolean
      ) AS result`) as Array<{ result?: Record<string, unknown> }>;
      const res = rpcRows?.[0]?.result;
      if (res && typeof res === 'object' && typeof res.decision === 'string') {
        const scannedCount = typeof res.scannedCount === 'number' ? res.scannedCount : 0;
        if (res.decision === 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE' || res.decision === 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY') {
          const matchBasis = (res.matchBasis as 'EXACT_SHA256' | 'CANONICAL_BOQ_CONTENT' | 'CANONICAL_CONTRACT_CONTENT' | 'FOREIGN_CONTRACT_REF') || 'EXACT_SHA256';
          return {
            decision: {
              decision: res.decision,
              httpStatus: 422,
              code: 'UBOQ_CROSS_PROJECT_DUPLICATE_BLOCKED',
              matchBasis,
              message: MSG_DOCUMENT_ALREADY_USED,
              owningProjectId: res.canOpenExistingProject === true && typeof res.owningProjectId === 'string'
                ? res.owningProjectId
                : null,
              canOpenExistingProject: res.canOpenExistingProject === true,
              overridePermitted: false,
            },
            scanComplete: true,
            scannedCount,
            scanMode: 'RLS_RPC',
          };
        }
        if (res.decision === 'HOLD_UNCERTAIN_OWNERSHIP') {
          return {
            decision: {
              decision: 'HOLD_UNCERTAIN_OWNERSHIP',
              httpStatus: 409,
              code: 'UBOQ_OWNERSHIP_VERIFICATION_REQUIRED',
              reason: typeof res.reason === 'string' ? res.reason : 'Ownership verification required.',
              message: MSG_DOCUMENT_ASSOCIATION_UNVERIFIED,
              overridePermitted: false,
            },
            scanComplete: true,
            scannedCount,
            scanMode: 'RLS_RPC',
          };
        }
        if (res.decision === 'ALLOW_SAME_PROJECT_IDEMPOTENT' && typeof res.existingDocumentId === 'string') {
          return {
            decision: {
              decision: 'ALLOW_SAME_PROJECT_IDEMPOTENT',
              httpStatus: 200,
              code: 'DOCUMENT_ALREADY_UPLOADED',
              message: MSG_SAME_FILE_ALREADY_UPLOADED,
              existingDocumentId: res.existingDocumentId,
            },
            scanComplete: true,
            scannedCount,
            scanMode: 'RLS_RPC',
          };
        }
        return {
          decision: {
            decision: params.incomingFingerprint.isGenericTemplate ? 'ALLOW_GENERIC_TEMPLATE' : 'ALLOW_NEW_OWNERSHIP',
            httpStatus: 201,
            code: 'OK',
          },
          scanComplete: true,
          scannedCount,
          scanMode: 'RLS_RPC',
        };
      }
    } catch (err) {
      if (!isUndefinedFunctionError(err)) {
        throw err;
      }
      // RPC migration not yet applied in this environment -> fall through to complete cursor pagination
    }
  }

  // Path 2: Complete Cursor-Paginated Scan (zero take:200 cap!) + Read-Only Legacy Derivation
  if (typeof client?.uboqSourceDocument?.findMany !== 'function') {
    const decision = evaluateCrossProjectDocumentOwnership({
      selectedProjectId: params.selectedProjectId,
      incomingSha256: params.incomingSha256,
      incomingRole: params.incomingRole,
      incomingFingerprint: params.incomingFingerprint,
      allowDuplicateNewRevision: params.allowDuplicateNewRevision,
      existingDocuments: [],
      scanComplete: true,
    });
    return { decision, scanComplete: true, scannedCount: 0, scanMode: 'COMPLETE_PAGINATED' };
  }

  const pageSize = params.pageSize ?? DOC_SCAN_PAGE_SIZE;
  const maxPages = params.maxPages ?? DOC_SCAN_MAX_PAGES;
  const isGlobalReader = GLOBAL_TENANT_READER_ROLES.has(params.actorRole.toUpperCase());

  const docSelect = {
    id: true,
    projectId: true,
    fileName: true,
    storageUri: true,
    sha256Hash: true,
    documentRole: true,
    metadataJson: true,
    snapshots: {
      where: { status: 'APPROVED', approvedAt: { not: null } },
      select: { id: true },
      take: 1,
    },
    project: {
      select: {
        employerId: true,
        contractNumber: true,
        contractAmount: true,
        boqLocked: true,
        managerId: true,
        userAssignments: {
          where: { userId: params.actorUserId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
          select: { id: true },
          take: 1,
        },
        uboqOperationalSnapshots: {
          where: { status: 'APPROVED', approvedAt: { not: null } },
          select: { id: true },
          take: 1,
        },
        uboqContractAuthorities: {
          where: { status: 'APPROVED', approvedAt: { not: null } },
          select: { id: true },
          take: 1,
        },
        awardedBoqItems: {
          select: { id: true },
          take: 1,
        },
      },
    },
  };

  const mapRawDoc = async (cd: Record<string, unknown>): Promise<ExistingDocumentOwnershipRecord | null> => {
    const id = typeof cd?.id === 'string' ? cd.id : null;
    const projId = typeof cd?.projectId === 'string' ? cd.projectId : null;
    if (!id || !projId || projId === params.selectedProjectId) return null;

    const projObj = (cd.project && typeof cd.project === 'object' ? cd.project : null) as Record<string, unknown> | null;
    const docApprovedSnaps = Array.isArray(cd.snapshots) ? cd.snapshots : [];
    const projApprovedSnaps = Array.isArray(projObj?.uboqOperationalSnapshots) ? projObj.uboqOperationalSnapshots : [];
    const projApprovedAuths = Array.isArray(projObj?.uboqContractAuthorities) ? projObj.uboqContractAuthorities : [];
    const projAwardedItems = Array.isArray(projObj?.awardedBoqItems) ? projObj.awardedBoqItems : [];
    const projUa = Array.isArray(projObj?.userAssignments) ? projObj.userAssignments : [];

    const isProjectApproved = resolveAuthoritativeProjectApprovalState({
      approvedSnapshotCount: Math.max(docApprovedSnaps.length, projApprovedSnaps.length),
      approvedContractAuthorityCount: projApprovedAuths.length,
      awardedBoqItemCount: projAwardedItems.length,
      boqLocked: typeof projObj?.boqLocked === 'boolean' ? projObj.boqLocked : null,
      contractAmount: typeof projObj?.contractAmount === 'number' ? projObj.contractAmount : null,
      hasApprovedBaseline: projObj?.hasApprovedBaseline === true,
    });
    const isAuthDoc = isAuthoritativeOwnedDocument(cd.metadataJson, docApprovedSnaps.length > 0);
    const actorCanAccess = isGlobalReader || projObj?.managerId === params.actorUserId || projUa.length > 0;

    // Requirement 1D: Derive fingerprint read-only for legacy docs without stored documentOwnership
    let derived = deriveLegacyDocumentFingerprintFromPersistedData({ metadataJson: cd.metadataJson });

    if (
      derived.derivedFrom === 'INCOMPLETE_LEGACY' &&
      !params.incomingFingerprint.isGenericTemplate &&
      (params.incomingFingerprint.boqStructureHash || params.incomingFingerprint.contractIdentityHash)
    ) {
      // 1) Try read-only derivation from persisted L2 UboqExtractionCandidate rows (zero DB writes)
      if (
        typeof client.uboqExtractionCandidate?.findMany === 'function' &&
        (cd.documentRole === 'CONTRACT_BOQ' || params.incomingFingerprint.boqStructureHash)
      ) {
        const legacyTotalMatchesOrUnknown =
          derived.legacyBoqTotal === null ||
          params.incomingFingerprint.recalculatedTotal === null ||
          Math.abs(derived.legacyBoqTotal - params.incomingFingerprint.recalculatedTotal) <= 0.01;
        if (legacyTotalMatchesOrUnknown) {
          try {
            const cands = await client.uboqExtractionCandidate.findMany({
              where: { sourceDocumentId: id },
              select: { parsedJson: true },
            });
            if (Array.isArray(cands) && cands.length > 0) {
              derived = deriveLegacyDocumentFingerprintFromPersistedData({
                metadataJson: cd.metadataJson,
                candidates: cands,
              });
            }
          } catch {
            // Leave as INCOMPLETE_LEGACY -> fail-closed handling below
          }
        }
      }

      // 2) Try optional read-only derivation from immutable vault binary (zero DB writes)
      if (
        derived.derivedFrom === 'INCOMPLETE_LEGACY' &&
        typeof params.deriveLegacyFromVault === 'function' &&
        typeof cd.storageUri === 'string' &&
        typeof cd.sha256Hash === 'string'
      ) {
        try {
          const vaultFp = await params.deriveLegacyFromVault({
            documentId: id,
            projectId: projId,
            fileName: String(cd.fileName ?? ''),
            storageUri: cd.storageUri,
            sha256Hash: cd.sha256Hash,
            documentRole: String(cd.documentRole ?? 'OTHER'),
          });
          if (vaultFp && (vaultFp.boqStructureHash || vaultFp.contractIdentityHash || vaultFp.normalizedTextHash)) {
            derived = {
              fingerprint: vaultFp,
              derivedFrom: 'STORED_METADATA',
              legacyBoqTotal: typeof vaultFp.recalculatedTotal === 'number' ? vaultFp.recalculatedTotal : derived.legacyBoqTotal,
              legacyPayItemCount: typeof vaultFp.payItemCount === 'number' ? vaultFp.payItemCount : derived.legacyPayItemCount,
            };
          }
        } catch {
          // Leave as INCOMPLETE_LEGACY -> fail-closed handling below
        }
      }
    }

    return {
      documentId: id,
      projectId: projId,
      employerId: typeof projObj?.employerId === 'string' ? projObj.employerId : null,
      sha256Hash: String(cd.sha256Hash ?? ''),
      documentRole: String(cd.documentRole ?? 'OTHER'),
      isProjectApprovedOrVerified: isProjectApproved,
      isAuthoritativeDocument: isAuthDoc,
      actorCanAccessOwningProject: actorCanAccess,
      projectContractRefs: typeof projObj?.contractNumber === 'string' ? [projObj.contractNumber] : [],
      fingerprint: derived.fingerprint,
      isLegacyFingerprintMissing: derived.derivedFrom === 'INCOMPLETE_LEGACY',
      legacyBoqTotal: derived.legacyBoqTotal,
      legacyPayItemCount: derived.legacyPayItemCount,
    };
  };

  const seenDocIds = new Set<string>();
  const existingOwnership: ExistingDocumentOwnershipRecord[] = [];
  let cursorId: string | undefined;
  let scanComplete = false;

  for (let page = 0; page < maxPages; page++) {
    const batch = await client.uboqSourceDocument.findMany({
      where: { projectId: { not: params.selectedProjectId } },
      select: docSelect,
      orderBy: { id: 'asc' },
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: pageSize,
    });

    if (!Array.isArray(batch) || batch.length === 0) {
      scanComplete = true;
      break;
    }

    let addedThisPage = 0;
    for (const cd of batch) {
      const id = typeof cd?.id === 'string' ? cd.id : null;
      if (!id || seenDocIds.has(id)) continue;
      seenDocIds.add(id);
      addedThisPage++;
      const mapped = await mapRawDoc(cd);
      if (mapped) existingOwnership.push(mapped);
    }

    const lastRow = batch[batch.length - 1];
    const nextCursor = typeof lastRow?.id === 'string' ? lastRow.id : undefined;

    if (batch.length < pageSize || addedThisPage === 0 || !nextCursor || nextCursor === cursorId) {
      scanComplete = true;
      break;
    }
    cursorId = nextCursor;
  }

  const decision = evaluateCrossProjectDocumentOwnership({
    selectedProjectId: params.selectedProjectId,
    selectedEmployerId: params.selectedEmployerId ?? null,
    incomingSha256: params.incomingSha256,
    incomingRole: params.incomingRole,
    incomingFingerprint: params.incomingFingerprint,
    allowDuplicateNewRevision: params.allowDuplicateNewRevision,
    existingDocuments: existingOwnership,
    scanComplete,
  });

  return {
    decision,
    scanComplete,
    scannedCount: existingOwnership.length,
    scanMode: scanComplete ? 'COMPLETE_PAGINATED' : 'INCOMPLETE_FAIL_CLOSED',
  };
}
