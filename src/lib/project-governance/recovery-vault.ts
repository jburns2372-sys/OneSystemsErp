import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { get, put } from '@vercel/blob';

const RECOVERY_MAGIC = Buffer.from('OSERPRV1', 'ascii'); // 8-byte header
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MIN_BYTES = RECOVERY_MAGIC.length + IV_BYTES + AUTH_TAG_BYTES;

export interface RecoveryVaultWriteReceipt {
  readonly storageUri: string;
  readonly plaintextSha256: string;
  readonly verifiedReadBackSha256: string;
  readonly byteSize: number;
  readonly environment: string;
}

export interface RecoveryVaultTransport {
  putEncrypted(pathname: string, envelope: Buffer): Promise<void>;
  getEncrypted(pathname: string): Promise<Buffer>;
}

function sanitizeSegment(seg: string, label: string): string {
  const clean = String(seg ?? '').trim();
  if (!clean || !/^[a-zA-Z0-9._-]+$/.test(clean) || clean.includes('..')) {
    throw new Error(`RECOVERY_VAULT_INVALID_${label}`);
  }
  return clean;
}

function parseStoreIdFromRwToken(rwToken: string): string | null {
  const m = /^vercel_blob_rw_([a-zA-Z0-9]+)_/.exec(rwToken);
  return m ? `store_${m[1].toLowerCase()}` : null;
}

function normalizeStoreId(rawStoreId: string): string {
  const trimmed = rawStoreId.trim();
  if (!/^store_[a-zA-Z0-9]+$/i.test(trimmed)) {
    throw new Error('RECOVERY_VAULT_INVALID_STORE_ID');
  }
  return `store_${trimmed.slice(6).toLowerCase()}`;
}

async function streamToBuffer(stream: ReadableStream<Uint8Array> | null): Promise<Buffer> {
  if (!stream) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function createLocalDurableTransport(baseDir: string): RecoveryVaultTransport {
  const root = path.resolve(baseDir);
  return {
    async putEncrypted(pathname: string, envelope: Buffer) {
      const target = path.resolve(root, pathname);
      if (!target.startsWith(root + path.sep) && target !== root) {
        throw new Error('RECOVERY_VAULT_PATH_TRAVERSAL_BLOCKED');
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, envelope, { flag: 'wx' });
    },
    async getEncrypted(pathname: string) {
      const target = path.resolve(root, pathname);
      if (!target.startsWith(root + path.sep) && target !== root) {
        throw new Error('RECOVERY_VAULT_PATH_TRAVERSAL_BLOCKED');
      }
      return fs.readFile(target);
    },
  };
}

function resolveVaultConfig() {
  const backendMode = (process.env.UBOQ_VAULT_BACKEND || '').trim().toLowerCase();
  const isProd = process.env.NODE_ENV === 'production';

  // Unconditional production fail-closed guard matching vault-storage.ts
  if (isProd && backendMode === 'local_durable') {
    throw new Error('RECOVERY_VAULT_PROD_LOCAL_FORBIDDEN: local_durable recovery storage is prohibited in production');
  }

  const keyHex = (process.env.UBOQ_VAULT_ENCRYPTION_KEY || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error('RECOVERY_VAULT_KEY_MISSING: 64-hex UBOQ_VAULT_ENCRYPTION_KEY required');
  }

  const envNamespace = sanitizeSegment(
    (process.env.UBOQ_VAULT_ENV_NAMESPACE || process.env.VERCEL_ENV || 'preview').trim().toLowerCase(),
    'ENV_NAMESPACE'
  );

  if (backendMode === 'local_durable') {
    const localDir = (process.env.UBOQ_LOCAL_VAULT_DIR || '').trim();
    if (!localDir) {
      throw new Error('RECOVERY_VAULT_LOCAL_DIR_REQUIRED: UBOQ_LOCAL_VAULT_DIR required for local_durable mode');
    }
    const storeId = 'store_localdurable';
    const derivedKey = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(keyHex, 'hex'),
        Buffer.from(storeId, 'utf8'),
        Buffer.from(`OSERP_PROJECT_RECOVERY_V1|${envNamespace}`, 'utf8'),
        32
      )
    );
    return {
      storeId,
      envNamespace,
      derivedKey,
      authOpts: {} as { token?: string; oidcToken?: string; storeId?: string },
      localDir,
    };
  }

  const rwToken = (
    process.env.UBOQ_VAULT_BLOB_READ_WRITE_TOKEN ||
    process.env.BLOB_READ_WRITE_TOKEN ||
    ''
  ).trim();
  const oidcToken = (process.env.VERCEL_OIDC_TOKEN || '').trim();
  const rawStoreEnv = (
    process.env.UBOQ_VAULT_BLOB_STORE_ID ||
    process.env.BLOB_STORE_ID ||
    ''
  ).trim();

  const parsedTokenStore = rwToken ? parseStoreIdFromRwToken(rwToken) : null;
  const envStore = rawStoreEnv ? normalizeStoreId(rawStoreEnv) : null;
  if (parsedTokenStore && envStore && parsedTokenStore !== envStore) {
    throw new Error('RECOVERY_VAULT_STORE_ID_MISMATCH');
  }
  const storeId = parsedTokenStore || envStore;
  if (!storeId || (!rwToken && !oidcToken)) {
    throw new Error('RECOVERY_VAULT_STORAGE_UNAVAILABLE: Private Vercel Blob credentials required');
  }

  const derivedKey = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(keyHex, 'hex'),
      Buffer.from(storeId, 'utf8'),
      Buffer.from(`OSERP_PROJECT_RECOVERY_V1|${envNamespace}`, 'utf8'),
      32
    )
  );

  const authOpts = rwToken
    ? { token: rwToken }
    : { oidcToken, storeId: rawStoreEnv || undefined };

  return { storeId, envNamespace, derivedKey, authOpts, localDir: null as string | null };
}

function createVercelBlobTransport(authOpts: { token?: string; oidcToken?: string; storeId?: string }): RecoveryVaultTransport {
  return {
    async putEncrypted(pathname: string, envelope: Buffer) {
      await put(pathname, envelope, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'application/octet-stream',
        ...authOpts,
      });
    },
    async getEncrypted(pathname: string) {
      const res = await get(pathname, { access: 'private', ...authOpts });
      if (!res || res.statusCode !== 200 || !res.stream) {
        throw new Error('RECOVERY_VAULT_READBACK_MISSING');
      }
      return streamToBuffer(res.stream);
    },
  };
}

function buildAad(storeId: string, envNamespace: string, projectId: string, snapshotId: string, sha256: string): Buffer {
  return Buffer.from(
    `OSERP_PROJECT_RECOVERY_AAD_V1|${storeId}|${envNamespace}|${projectId}|${snapshotId}|${sha256.toLowerCase()}`,
    'utf8'
  );
}

export function encryptRecoveryEnvelope(
  plaintext: Buffer,
  key: Buffer,
  aad: Buffer
): Buffer {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([RECOVERY_MAGIC, iv, tag, ct]);
}

export function decryptRecoveryEnvelope(
  envelope: Buffer,
  key: Buffer,
  aad: Buffer
): Buffer {
  if (envelope.length < MIN_BYTES || !envelope.subarray(0, RECOVERY_MAGIC.length).equals(RECOVERY_MAGIC)) {
    throw new Error('RECOVERY_VAULT_ENVELOPE_INVALID');
  }
  const ivStart = RECOVERY_MAGIC.length;
  const tagStart = ivStart + IV_BYTES;
  const dataStart = tagStart + AUTH_TAG_BYTES;
  const iv = envelope.subarray(ivStart, tagStart);
  const tag = envelope.subarray(tagStart, dataStart);
  const ct = envelope.subarray(dataStart);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export async function writeAndVerifyRecoverySnapshot(
  params: {
    projectId: string;
    snapshotId: string;
    payload: unknown;
  },
  transportOverride?: RecoveryVaultTransport
): Promise<RecoveryVaultWriteReceipt> {
  const cfg = resolveVaultConfig();
  const projectId = sanitizeSegment(params.projectId, 'PROJECT_ID');
  const snapshotId = sanitizeSegment(params.snapshotId, 'SNAPSHOT_ID');

  const plaintext = Buffer.from(JSON.stringify(params.payload), 'utf8');
  const plaintextSha256 = crypto.createHash('sha256').update(plaintext).digest('hex');
  const pathname = `project-recovery-snapshots/${cfg.envNamespace}/${projectId}/${snapshotId}.enc`;
  const storageUri = `oserp-recovery-blob://${cfg.storeId}/${pathname}`;
  const aad = buildAad(cfg.storeId, cfg.envNamespace, projectId, snapshotId, plaintextSha256);

  const envelope = encryptRecoveryEnvelope(plaintext, cfg.derivedKey, aad);
  const transport =
    transportOverride ??
    (cfg.localDir ? createLocalDurableTransport(cfg.localDir) : createVercelBlobTransport(cfg.authOpts));

  await transport.putEncrypted(pathname, envelope);

  // Immediate read-back, authenticated decryption, and SHA-256 verification (fail closed!)
  const readBackEnvelope = await transport.getEncrypted(pathname);
  const decrypted = decryptRecoveryEnvelope(readBackEnvelope, cfg.derivedKey, aad);
  const verifiedReadBackSha256 = crypto.createHash('sha256').update(decrypted).digest('hex');

  if (verifiedReadBackSha256 !== plaintextSha256) {
    throw new Error(
      `RECOVERY_BACKUP_VERIFICATION_FAILED: SHA-256 mismatch (${verifiedReadBackSha256} !== ${plaintextSha256})`
    );
  }

  return {
    storageUri,
    plaintextSha256,
    verifiedReadBackSha256,
    byteSize: plaintext.byteLength,
    environment: cfg.envNamespace,
  };
}

export async function readAndVerifyRecoverySnapshotRaw(
  params: {
    projectId: string;
    snapshotId: string;
    storageUri: string;
    expectedSha256: string;
  },
  transportOverride?: RecoveryVaultTransport
): Promise<{ rawJsonText: string; payload: Record<string, unknown>; sha256: string }> {
  const cfg = resolveVaultConfig();
  const projectId = sanitizeSegment(params.projectId, 'PROJECT_ID');
  const snapshotId = sanitizeSegment(params.snapshotId, 'SNAPSHOT_ID');
  const expectedSha256 = params.expectedSha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw new Error('RECOVERY_VAULT_INVALID_EXPECTED_SHA256');
  }

  const expectedPrefix = `oserp-recovery-blob://${cfg.storeId}/`;
  if (!params.storageUri.startsWith(expectedPrefix)) {
    throw new Error('RECOVERY_VAULT_STORAGE_URI_MISMATCH');
  }
  const pathname = params.storageUri.slice(expectedPrefix.length);
  const expectedPathname = `project-recovery-snapshots/${cfg.envNamespace}/${projectId}/${snapshotId}.enc`;
  if (pathname !== expectedPathname) {
    throw new Error('RECOVERY_VAULT_PATH_SCOPE_MISMATCH');
  }

  const aad = buildAad(cfg.storeId, cfg.envNamespace, projectId, snapshotId, expectedSha256);
  const transport =
    transportOverride ??
    (cfg.localDir ? createLocalDurableTransport(cfg.localDir) : createVercelBlobTransport(cfg.authOpts));
  const envelope = await transport.getEncrypted(pathname);
  const decrypted = decryptRecoveryEnvelope(envelope, cfg.derivedKey, aad);
  const actualSha256 = crypto.createHash('sha256').update(decrypted).digest('hex');

  if (actualSha256 !== expectedSha256) {
    throw new Error('RECOVERY_BACKUP_INTEGRITY_MISMATCH');
  }

  const rawJsonText = decrypted.toString('utf8');
  const parsed = JSON.parse(rawJsonText);
  if (!parsed || typeof parsed !== 'object' || (parsed as Record<string, unknown>).projectId !== projectId) {
    throw new Error('RECOVERY_BACKUP_PROJECT_SCOPE_MISMATCH');
  }
  return { rawJsonText, payload: parsed as Record<string, unknown>, sha256: actualSha256 };
}

export async function readAndVerifyRecoverySnapshot(
  params: {
    projectId: string;
    snapshotId: string;
    storageUri: string;
    expectedSha256: string;
  },
  transportOverride?: RecoveryVaultTransport
): Promise<Record<string, unknown>> {
  const { payload } = await readAndVerifyRecoverySnapshotRaw(params, transportOverride);
  return payload;
}
