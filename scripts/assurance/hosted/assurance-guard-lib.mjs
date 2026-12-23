#!/usr/bin/env node
/**
 * OneSystemsERP — Section 62.18.8 Reusable Anti-False-Positive Assurance Guard Library (§8)
 *
 * Enforces structural truthfulness across all hosted & database assurance suites:
 *  - Prohibits unconditional PASS declarations without before/after state & expected/actual evidence.
 *  - Prohibits promoting STATIC_INTERFACE_PASS (labels/explanatory text) into transactional acceptance.
 *  - Prohibits claiming HOSTED_BROWSER_TRANSACTION_PASS without actual browser UI actions + reload persistence.
 *  - Prohibits direct SQL substitution of business transactions in transactional tests.
 *  - Enforces exact numerical reconciliation (<= tolerance) for EVM, financial, and cross-module checks.
 *  - Requires structured audit evidence (IDs, actionTypes, actorIds) on governed mutating workflows.
 */

export const ALLOWED_CLASSIFICATIONS = Object.freeze([
  'HOSTED_BROWSER_TRANSACTION_PASS',
  'HOSTED_API_TRANSACTION_PASS',
  'HOSTED_READ_ONLY_PASS',
  'DATABASE_RECONCILIATION_PASS',
  'STATIC_INTERFACE_PASS',
  'ACCEPTED_REUSED_EVIDENCE',
  'BLOCKED',
  'FAIL',
  'NOT_RUN',
]);

export const TRANSACTIONAL_PASS_CLASSES = new Set([
  'HOSTED_BROWSER_TRANSACTION_PASS',
  'HOSTED_API_TRANSACTION_PASS',
]);

export const STATIC_VERIFICATION_METHODS = new Set([
  'STATIC_LABEL_CHECK',
  'DOM_TEXT_PRESENCE',
  'VISIBLE_CONTROL_ONLY',
]);

export const REQUIRED_RECORD_FIELDS = Object.freeze([
  'testId',
  'title',
  'actorRole',
  'environmentId',
  'buildSha',
  'transactionRef',
  'expectedResult',
  'actualResult',
  'verificationMethod',
  'beforeState',
  'afterState',
  'persistenceConfirmed',
  'auditEvidence',
  'classification',
]);

function isNonEmptyValue(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val).length > 0;
  return true;
}

export function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function assertNumericReconciliation(expected, actual, tolerance = 0.01, label = 'value') {
  const exp = Number(expected);
  const act = Number(actual);
  if (!Number.isFinite(exp) || !Number.isFinite(act)) {
    throw new Error(`ASSURANCE_GUARD_NUMERIC_INVALID: ${label} expected=${expected} actual=${actual}`);
  }
  const variance = Math.abs(exp - act);
  if (variance > tolerance) {
    throw new Error(
      `ASSURANCE_GUARD_NUMERIC_VARIANCE_REJECTED: ${label} expected=${exp.toFixed(4)} actual=${act.toFixed(4)} variance=${variance.toFixed(4)} > tolerance=${tolerance}`
    );
  }
  return { expected: exp, actual: act, variance: Number(variance.toFixed(6)), reconciled: true };
}

/**
 * Validates a single operational test record against Section 62.18.8 §8 anti-false-positive rules.
 * Throws a coded Error if any rule is violated so false-positive PASS results cannot be recorded.
 */
export function validateOperationalTestRecord(record) {
  if (!record || typeof record !== 'object') {
    throw new Error('ASSURANCE_GUARD_INVALID_RECORD: Record must be a non-null object.');
  }

  for (const field of REQUIRED_RECORD_FIELDS) {
    if (!(field in record)) {
      throw new Error(`ASSURANCE_GUARD_MISSING_FIELD: Test "${record.testId || 'UNKNOWN'}" is missing mandatory field "${field}".`);
    }
  }

  if (!ALLOWED_CLASSIFICATIONS.includes(record.classification)) {
    throw new Error(
      `ASSURANCE_GUARD_INVALID_CLASSIFICATION: Test "${record.testId}" used unsupported classification "${record.classification}".`
    );
  }

  const cls = record.classification;
  const isPassClass = cls.endsWith('_PASS') || cls === 'ACCEPTED_REUSED_EVIDENCE';

  // Rule 1: Prohibit unconditional PASS declarations without structured evidence
  if (isPassClass) {
    for (const f of ['testId', 'title', 'actorRole', 'environmentId', 'buildSha', 'transactionRef', 'expectedResult', 'actualResult', 'verificationMethod']) {
      if (!isNonEmptyValue(record[f])) {
        throw new Error(
          `ASSURANCE_GUARD_UNCONDITIONAL_PASS_REJECTED: Test "${record.testId}" claimed ${cls} with empty "${f}".`
        );
      }
    }
    if (cls !== 'ACCEPTED_REUSED_EVIDENCE' && cls !== 'STATIC_INTERFACE_PASS') {
      if (!isNonEmptyValue(record.beforeState) || !isNonEmptyValue(record.afterState)) {
        throw new Error(
          `ASSURANCE_GUARD_UNCONDITIONAL_PASS_REJECTED: Test "${record.testId}" claimed ${cls} without non-empty beforeState and afterState.`
        );
      }
    }
  }

  // Rule 2: Never promote static interface checks into transactional or DB reconciliation acceptance
  if (
    STATIC_VERIFICATION_METHODS.has(String(record.verificationMethod || '').toUpperCase()) &&
    (TRANSACTIONAL_PASS_CLASSES.has(cls) || cls === 'DATABASE_RECONCILIATION_PASS')
  ) {
    throw new Error(
      `ASSURANCE_GUARD_STATIC_PROMOTION_REJECTED: Test "${record.testId}" used static verificationMethod "${record.verificationMethod}" and cannot be classified as ${cls}.`
    );
  }

  // Rule 3: Prohibit direct SQL substitution of business transactions in transactional tests
  if (TRANSACTIONAL_PASS_CLASSES.has(cls) && String(record.mutationOrigin || '').toUpperCase() === 'DIRECT_SQL') {
    throw new Error(
      `ASSURANCE_GUARD_DIRECT_SQL_MUTATION_REJECTED: Test "${record.testId}" mutated business data via DIRECT_SQL and cannot be classified as ${cls}.`
    );
  }

  // Rule 4: HOSTED_BROWSER_TRANSACTION_PASS requires genuine browser UI execution + reload persistence
  if (cls === 'HOSTED_BROWSER_TRANSACTION_PASS') {
    const be = record.browserEvidence;
    const hasActions = Boolean(be && Array.isArray(be.uiActions) && be.uiActions.length > 0);
    const hasUrl = Boolean(be && typeof be.finalUrl === 'string' && be.finalUrl.startsWith('http'));
    const reloaded = Boolean(be && be.reloadedAfterMutation === true);
    if (!hasActions || !hasUrl || !reloaded || record.persistenceConfirmed !== true) {
      throw new Error(
        `ASSURANCE_GUARD_FAKE_BROWSER_PASS_REJECTED: Test "${record.testId}" claimed HOSTED_BROWSER_TRANSACTION_PASS without complete browserEvidence (uiActions=${hasActions}, finalUrl=${hasUrl}, reloadedAfterMutation=${reloaded}, persistenceConfirmed=${record.persistenceConfirmed === true}).`
      );
    }
    if (String(record.mutationOrigin || 'BROWSER_UI').toUpperCase() !== 'BROWSER_UI') {
      throw new Error(
        `ASSURANCE_GUARD_FAKE_BROWSER_PASS_REJECTED: Test "${record.testId}" claimed HOSTED_BROWSER_TRANSACTION_PASS with mutationOrigin="${record.mutationOrigin}".`
      );
    }
  }

  // Rule 5: Require persisted structured audit evidence when requireAuditEvidence === true
  if (isPassClass && record.requireAuditEvidence === true) {
    const ae = record.auditEvidence;
    const hasStructuredAudit =
      Array.isArray(ae)
        ? ae.length > 0 && ae.every((e) => e && (e.id || e.actionType))
        : Boolean(ae && typeof ae === 'object' && (ae.auditId || ae.actionType || (Array.isArray(ae.entries) && ae.entries.length > 0)));
    if (!hasStructuredAudit) {
      throw new Error(
        `ASSURANCE_GUARD_MISSING_AUDIT_EVIDENCE: Test "${record.testId}" requires concrete persisted AuditLog evidence (id/actionType/actorId), not generic boolean existence.`
      );
    }
  }

  // Rule 6: Numerical checks must have zero unexplained variance
  if (isPassClass && Array.isArray(record.numericChecks)) {
    for (const nc of record.numericChecks) {
      assertNumericReconciliation(nc.expected, nc.actual, nc.tolerance ?? 0.01, `${record.testId}:${nc.label}`);
    }
  }

  return Object.freeze({
    ...record,
    guardValidatedAt: new Date().toISOString(),
  });
}

export class StrictAssuranceRecorder {
  constructor({ suiteId, environmentId, buildSha }) {
    if (!suiteId || !environmentId || !buildSha) {
      throw new Error('ASSURANCE_GUARD_INIT_ERROR: suiteId, environmentId, and buildSha are required.');
    }
    this.suiteId = suiteId;
    this.environmentId = environmentId;
    this.buildSha = buildSha;
    this.records = [];
  }

  record(entry) {
    const full = {
      environmentId: this.environmentId,
      buildSha: this.buildSha,
      mutationOrigin: entry.classification === 'HOSTED_BROWSER_TRANSACTION_PASS' ? 'BROWSER_UI' : entry.mutationOrigin || 'READ_ONLY',
      ...entry,
    };
    const validated = validateOperationalTestRecord(full);
    this.records.push(validated);
    console.log(`[${validated.classification}] ${validated.testId} (${validated.actorRole}) — ${validated.title}`);
    return validated;
  }

  summarize() {
    const byClass = {};
    for (const c of ALLOWED_CLASSIFICATIONS) byClass[c] = 0;
    for (const r of this.records) byClass[r.classification] = (byClass[r.classification] || 0) + 1;
    const failedOrBlocked = byClass.FAIL + byClass.BLOCKED + byClass.NOT_RUN;
    return {
      suiteId: this.suiteId,
      environmentId: this.environmentId,
      buildSha: this.buildSha,
      total: this.records.length,
      countsByClassification: byClass,
      allPass: this.records.length > 0 && failedOrBlocked === 0,
      records: this.records,
    };
  }
}
