#!/usr/bin/env node
/**
 * OneSystemsERP Off-Host Disaster Recovery (DR) Vault Key Escrow Utility
 * Section 62.17 (Section 10) — G10 Off-Host Custody Preparation
 *
 * Security Design:
 *  - Independent of Windows DPAPI / machine profile so the Owner can relocate an
 *    encrypted vault key backup to an offline hardware security vault, password manager
 *    attachment, encrypted USB, or corporate KMS outside this Windows user profile.
 *  - Uses Node.js built-in crypto: scrypt (N=16384, r=8, p=1, keylen=32, random 32-byte salt)
 *    + AES-256-GCM (random 12-byte IV + 16-byte authentication tag) with AAD binding
 *    schemaVersion + namespace + keyFingerprintPrefix.
 *  - NEVER prints, logs, or writes plaintext key material to stdout, stderr, or disk.
 *  - NEVER accesses or extracts genuine Preview/Production/Training keys unless explicitly
 *    invoked interactively by the Owner via stdin/environment variable during G10 escrow.
 *
 * CLI Modes:
 *   --self-test                   Executes a purely synthetic round-trip test (seal -> verify
 *                                 metadata -> decrypt parity -> wrong-passphrase fail-closed
 *                                 -> tampered-ciphertext fail-closed). Zero real keys touched.
 *   --seal --namespace <ns> --out <file>
 *                                 Reads OSERP_ESCROW_KEY_HEX (64-hex / 32-byte) +
 *                                 OSERP_ESCROW_PASSPHRASE (>=16 chars) from env and writes
 *                                 an authenticated `.oserp-escrow.enc.json` bundle.
 *   --verify --in <file>          Verifies bundle integrity & fingerprint match using
 *                                 OSERP_ESCROW_PASSPHRASE without outputting plaintext key.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ESCROW_SCHEMA_VERSION = 'oserp-offhost-escrow-v1';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function computeKeyFingerprintPrefix(keyBuffer) {
  return crypto.createHash('sha256').update(keyBuffer).digest('hex').slice(0, 12);
}

function buildAad(namespace, fingerprintPrefix) {
  return Buffer.from(`${ESCROW_SCHEMA_VERSION}|${namespace}|${fingerprintPrefix}`, 'utf8');
}

export function sealOffHostKeyEscrow({ keyHex, passphrase, namespace, environment = 'non-production' }) {
  if (typeof keyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(keyHex.trim())) {
    throw new Error('INVALID_VAULT_KEY_FORMAT_EXPECTED_64_HEX_CHARS');
  }
  if (typeof passphrase !== 'string' || passphrase.length < 16) {
    throw new Error('WEAK_ESCROW_PASSPHRASE_MINIMUM_16_CHARS');
  }
  if (typeof namespace !== 'string' || !/^[a-zA-Z0-9._-]{3,64}$/.test(namespace)) {
    throw new Error('INVALID_VAULT_NAMESPACE');
  }

  const keyBuf = Buffer.from(keyHex.trim(), 'hex');
  const fingerprintPrefix = computeKeyFingerprintPrefix(keyBuf);
  const salt = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const derivedKey = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
    cipher.setAAD(buildAad(namespace, fingerprintPrefix));
    const ciphertext = Buffer.concat([cipher.update(keyBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      schemaVersion: ESCROW_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      environment,
      namespace,
      keyFingerprintPrefix: fingerprintPrefix,
      kdf: {
        algorithm: 'scrypt',
        N: SCRYPT_PARAMS.N,
        r: SCRYPT_PARAMS.r,
        p: SCRYPT_PARAMS.p,
        keylen: 32,
        saltB64: salt.toString('base64'),
      },
      cipher: {
        algorithm: 'aes-256-gcm',
        ivB64: iv.toString('base64'),
        authTagB64: authTag.toString('base64'),
        ciphertextB64: ciphertext.toString('base64'),
      },
      custodyNotes: 'Store this encrypted envelope in an off-host vault separate from the passphrase. Never commit to Git.',
    };
  } finally {
    derivedKey.fill(0);
    keyBuf.fill(0);
  }
}

export function verifyAndUnsealOffHostKeyEscrow(envelope, passphrase, { returnKeyBuffer = false } = {}) {
  if (!envelope || envelope.schemaVersion !== ESCROW_SCHEMA_VERSION) {
    throw new Error('UNSUPPORTED_ESCROW_SCHEMA_VERSION');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('MISSING_ESCROW_PASSPHRASE');
  }

  const salt = Buffer.from(envelope.kdf.saltB64, 'base64');
  const iv = Buffer.from(envelope.cipher.ivB64, 'base64');
  const authTag = Buffer.from(envelope.cipher.authTagB64, 'base64');
  const ciphertext = Buffer.from(envelope.cipher.ciphertextB64, 'base64');

  const derivedKey = crypto.scryptSync(passphrase, salt, envelope.kdf.keylen || 32, {
    N: envelope.kdf.N,
    r: envelope.kdf.r,
    p: envelope.kdf.p,
    maxmem: 64 * 1024 * 1024,
  });

  let plaintext = null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
    decipher.setAAD(buildAad(envelope.namespace, envelope.keyFingerprintPrefix));
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const computedFp = computeKeyFingerprintPrefix(plaintext);
    if (computedFp !== envelope.keyFingerprintPrefix) {
      throw new Error('ESCROW_FINGERPRINT_MISMATCH');
    }
    const result = {
      verified: true,
      namespace: envelope.namespace,
      environment: envelope.environment,
      keyBytes: plaintext.length,
      keyFingerprintPrefix: computedFp,
    };
    if (returnKeyBuffer) {
      result.keyBuffer = Buffer.from(plaintext);
    }
    return result;
  } finally {
    derivedKey.fill(0);
    if (plaintext) plaintext.fill(0);
  }
}

export function runSyntheticSelfTest() {
  const syntheticKey = crypto.randomBytes(32);
  const syntheticKeyHex = syntheticKey.toString('hex');
  const expectedFp = computeKeyFingerprintPrefix(syntheticKey);
  const passphrase = `Synthetic-DR-Escrow-${crypto.randomBytes(12).toString('hex')}`;
  const wrongPassphrase = `Wrong-Passphrase-${crypto.randomBytes(12).toString('hex')}`;

  const tmpFile = path.join(os.tmpdir(), `oserp-escrow-selftest-${crypto.randomBytes(6).toString('hex')}.enc.json`);
  try {
    const bundle = sealOffHostKeyEscrow({
      keyHex: syntheticKeyHex,
      passphrase,
      namespace: 'synthetic-dr-selftest',
      environment: 'disposable-selftest',
    });
    fs.writeFileSync(tmpFile, JSON.stringify(bundle, null, 2), { encoding: 'utf8', mode: 0o600 });
    const loaded = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));

    // 1. Verify raw file does not contain plaintext key
    const rawText = fs.readFileSync(tmpFile, 'utf8');
    const noPlaintextInBundle = !rawText.toLowerCase().includes(syntheticKeyHex.toLowerCase());

    // 2. Verify authentic unseal & exact byte-for-byte parity
    const unsealed = verifyAndUnsealOffHostKeyEscrow(loaded, passphrase, { returnKeyBuffer: true });
    const roundTripByteParity = crypto.timingSafeEqual(unsealed.keyBuffer, syntheticKey);
    unsealed.keyBuffer.fill(0);

    // 3. Verify wrong passphrase fails closed
    let wrongPassphraseRejected = false;
    try {
      verifyAndUnsealOffHostKeyEscrow(loaded, wrongPassphrase);
    } catch {
      wrongPassphraseRejected = true;
    }

    // 4. Verify tampered ciphertext fails closed
    let tamperedCiphertextRejected = false;
    const tampered = structuredClone(loaded);
    const ctBuf = Buffer.from(tampered.cipher.ciphertextB64, 'base64');
    ctBuf[0] ^= 0xff;
    tampered.cipher.ciphertextB64 = ctBuf.toString('base64');
    try {
      verifyAndUnsealOffHostKeyEscrow(tampered, passphrase);
    } catch {
      tamperedCiphertextRejected = true;
    }

    // 5. Verify tampered AAD namespace fails closed
    let tamperedNamespaceRejected = false;
    const tamperedNs = structuredClone(loaded);
    tamperedNs.namespace = 'other-namespace';
    try {
      verifyAndUnsealOffHostKeyEscrow(tamperedNs, passphrase);
    } catch {
      tamperedNamespaceRejected = true;
    }

    const checks = {
      noPlaintextInBundle,
      fingerprintMatch: unsealed.keyFingerprintPrefix === expectedFp,
      roundTripByteParity,
      wrongPassphraseRejected,
      tamperedCiphertextRejected,
      tamperedNamespaceRejected,
    };
    return {
      executedAt: new Date().toISOString(),
      mode: 'SYNTHETIC_SELF_TEST_ZERO_REAL_KEYS_TOUCHED',
      syntheticKeyFingerprintPrefix: expectedFp,
      checks,
      verdict: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
    };
  } finally {
    syntheticKey.fill(0);
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    const res = runSyntheticSelfTest();
    console.log(JSON.stringify(res, null, 2));
    if (res.verdict !== 'PASS') process.exit(1);
  } else if (args.includes('--seal')) {
    const nsIdx = args.indexOf('--namespace');
    const outIdx = args.indexOf('--out');
    const envIdx = args.indexOf('--env');
    const namespace = nsIdx >= 0 ? args[nsIdx + 1] : '';
    const outFile = outIdx >= 0 ? args[outIdx + 1] : '';
    const environment = envIdx >= 0 ? args[envIdx + 1] : 'preview';
    if (!namespace || !outFile) {
      console.error('Usage: node scripts/security/offhost-key-escrow-utility.mjs --seal --namespace <ns> --out <file> [--env <env>]');
      process.exit(1);
    }
    const bundle = sealOffHostKeyEscrow({
      keyHex: process.env.OSERP_ESCROW_KEY_HEX || '',
      passphrase: process.env.OSERP_ESCROW_PASSPHRASE || '',
      namespace,
      environment,
    });
    fs.writeFileSync(outFile, JSON.stringify(bundle, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    console.log(JSON.stringify({
      verdict: 'SEALED_OK',
      outFile,
      namespace: bundle.namespace,
      environment: bundle.environment,
      keyFingerprintPrefix: bundle.keyFingerprintPrefix,
    }, null, 2));
  } else if (args.includes('--verify')) {
    const inIdx = args.indexOf('--in');
    const inFile = inIdx >= 0 ? args[inIdx + 1] : '';
    if (!inFile || !fs.existsSync(inFile)) {
      console.error('Usage: node scripts/security/offhost-key-escrow-utility.mjs --verify --in <file>');
      process.exit(1);
    }
    const bundle = JSON.parse(fs.readFileSync(inFile, 'utf8'));
    const res = verifyAndUnsealOffHostKeyEscrow(bundle, process.env.OSERP_ESCROW_PASSPHRASE || '');
    console.log(JSON.stringify({ verdict: 'VERIFIED_OK', ...res }, null, 2));
  } else {
    console.error('Specify --self-test, --seal, or --verify.');
    process.exit(1);
  }
}
