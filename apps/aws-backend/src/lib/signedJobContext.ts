import crypto from 'node:crypto';

export interface SignedAsyncJobEnvelope {
  readonly tenantId: string;
  readonly companyId?: string;
  readonly projectId: string;
  readonly actorUserId: string;
  readonly sessionVersion: number;
  readonly issuedAtEpochSec: number;
  readonly nonce: string;
  readonly signature: string;
}

const DEFAULT_MAX_AGE_SECONDS = 300;

function getJobSigningSecret(secretOverride?: string): string {
  return (
    secretOverride ??
    process.env.SEC63_ASYNC_JOB_SECRET ??
    process.env.UBOQ_RLS_CONTEXT_SECRET ??
    process.env.AUTH_SECRET ??
    ''
  ).trim();
}

function buildEnvelopePayload(fields: Omit<SignedAsyncJobEnvelope, 'signature'>): string {
  return [
    'SEC63_JOB_V1',
    fields.tenantId,
    fields.companyId ?? '',
    fields.projectId,
    fields.actorUserId,
    String(fields.sessionVersion),
    String(fields.issuedAtEpochSec),
    fields.nonce,
  ].join('|');
}

export function signAsyncJobEnvelope(
  params: {
    tenantId: string;
    companyId?: string;
    projectId: string;
    actorUserId: string;
    sessionVersion?: number;
    issuedAtEpochSec?: number;
    nonce?: string;
  },
  secretOverride?: string
): SignedAsyncJobEnvelope {
  const secret = getJobSigningSecret(secretOverride);
  if (!secret || secret.length < 32) {
    throw new Error('SEC63_JOB_SIGNING_SECRET_MISSING: A 32+ char signing secret is required.');
  }
  const base: Omit<SignedAsyncJobEnvelope, 'signature'> = {
    tenantId: params.tenantId.trim(),
    companyId: params.companyId?.trim() || undefined,
    projectId: params.projectId.trim(),
    actorUserId: params.actorUserId.trim(),
    sessionVersion: params.sessionVersion ?? 0,
    issuedAtEpochSec: params.issuedAtEpochSec ?? Math.floor(Date.now() / 1000),
    nonce: params.nonce ?? crypto.randomBytes(12).toString('hex'),
  };
  const signature = crypto
    .createHmac('sha256', secret)
    .update(buildEnvelopePayload(base), 'utf8')
    .digest('hex');

  return { ...base, signature };
}

export function verifySignedAsyncJobEnvelope(
  envelope: SignedAsyncJobEnvelope | null | undefined,
  opts?: { maxAgeSeconds?: number; nowEpochSec?: number; secretOverride?: string }
): { ok: true; envelope: SignedAsyncJobEnvelope } | { ok: false; code: string; error: string } {
  if (!envelope || typeof envelope !== 'object') {
    return { ok: false, code: 'JOB_ENVELOPE_MISSING', error: 'Signed tenant job envelope is required.' };
  }
  if (!envelope.tenantId || !envelope.projectId || !envelope.actorUserId || !envelope.signature) {
    return { ok: false, code: 'JOB_ENVELOPE_INCOMPLETE', error: 'Signed tenant job envelope is missing required fields.' };
  }

  const secret = getJobSigningSecret(opts?.secretOverride);
  if (!secret || secret.length < 32) {
    return { ok: false, code: 'JOB_SIGNING_SECRET_MISSING', error: 'Server job signing secret is not configured.' };
  }

  const now = opts?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const maxAge = opts?.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
  if (Math.abs(now - envelope.issuedAtEpochSec) > maxAge) {
    return { ok: false, code: 'JOB_ENVELOPE_EXPIRED', error: 'Signed tenant job envelope has expired.' };
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(
      buildEnvelopePayload({
        tenantId: envelope.tenantId,
        companyId: envelope.companyId,
        projectId: envelope.projectId,
        actorUserId: envelope.actorUserId,
        sessionVersion: envelope.sessionVersion,
        issuedAtEpochSec: envelope.issuedAtEpochSec,
        nonce: envelope.nonce,
      }),
      'utf8'
    )
    .digest('hex');

  const sigBuf = Buffer.from(envelope.signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, code: 'JOB_SIGNATURE_INVALID', error: 'Signed tenant job envelope signature mismatch.' };
  }

  return { ok: true, envelope };
}
