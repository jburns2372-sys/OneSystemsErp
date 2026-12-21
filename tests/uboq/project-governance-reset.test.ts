import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  readAndVerifyRecoverySnapshot,
  writeAndVerifyRecoverySnapshot,
  type RecoveryVaultTransport,
} from '../../src/lib/project-governance/recovery-vault';
import { expectedConfirmationPhrase } from '../../src/lib/project-governance/lifecycle-service';

function withTestVaultEnv<T>(fn: () => Promise<T>): Promise<T> {
  const prevKey = process.env.UBOQ_VAULT_ENCRYPTION_KEY;
  const prevToken = process.env.BLOB_READ_WRITE_TOKEN;
  const prevNs = process.env.UBOQ_VAULT_ENV_NAMESPACE;
  process.env.UBOQ_VAULT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_TestStore01_secretTokenValue';
  process.env.UBOQ_VAULT_ENV_NAMESPACE = 'preview-test';
  return fn().finally(() => {
    if (prevKey === undefined) delete process.env.UBOQ_VAULT_ENCRYPTION_KEY;
    else process.env.UBOQ_VAULT_ENCRYPTION_KEY = prevKey;
    if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = prevToken;
    if (prevNs === undefined) delete process.env.UBOQ_VAULT_ENV_NAMESPACE;
    else process.env.UBOQ_VAULT_ENV_NAMESPACE = prevNs;
  });
}

test('Recovery vault encrypts with AES-256-GCM, verifies read-back SHA-256, and restores exact payload', async () => {
  await withTestVaultEnv(async () => {
    const store = new Map<string, Buffer>();
    const transport: RecoveryVaultTransport = {
      async putEncrypted(pathname, envelope) {
        store.set(pathname, Buffer.from(envelope));
      },
      async getEncrypted(pathname) {
        const b = store.get(pathname);
        if (!b) throw new Error('NOT_FOUND');
        return Buffer.from(b);
      },
    };

    const payload = {
      schemaVersion: 'OSERP_PROJECT_BACKUP_V1',
      projectId: 'proj-alpha-1',
      operationType: 'RESET_TRANSACTIONS',
      tables: { Expense: [{ id: 'exp-1', amount: 12500 }] },
    };

    const receipt = await writeAndVerifyRecoverySnapshot(
      { projectId: 'proj-alpha-1', snapshotId: 'prs_unit_01', payload },
      transport
    );
    assert.equal(receipt.plaintextSha256, receipt.verifiedReadBackSha256);
    assert.match(receipt.plaintextSha256, /^[0-9a-f]{64}$/);
    assert.ok(receipt.storageUri.includes('project-recovery-snapshots/preview-test/proj-alpha-1/prs_unit_01.enc'));

    const restored = await readAndVerifyRecoverySnapshot(
      {
        projectId: 'proj-alpha-1',
        snapshotId: 'prs_unit_01',
        storageUri: receipt.storageUri,
        expectedSha256: receipt.plaintextSha256,
      },
      transport
    );
    assert.deepEqual(restored, payload);

    // Cross-project AAD / path scope tampering MUST fail closed
    await assert.rejects(
      () =>
        readAndVerifyRecoverySnapshot(
          {
            projectId: 'proj-beta-2',
            snapshotId: 'prs_unit_01',
            storageUri: receipt.storageUri,
            expectedSha256: receipt.plaintextSha256,
          },
          transport
        ),
      /RECOVERY_VAULT_PATH_SCOPE_MISMATCH/
    );
  });
});

test('Backup read-back verification failure aborts fail-closed before any destructive execution', async () => {
  await withTestVaultEnv(async () => {
    const corruptedTransport: RecoveryVaultTransport = {
      async putEncrypted() {
        // Simulate write
      },
      async getEncrypted() {
        // Corrupt ciphertext on read-back -> AES-GCM authentication MUST fail!
        return Buffer.concat([Buffer.from('OSERPRV1', 'ascii'), crypto.randomBytes(64)]);
      },
    };

    await assert.rejects(
      () =>
        writeAndVerifyRecoverySnapshot(
          {
            projectId: 'proj-alpha-1',
            snapshotId: 'prs_corrupt_01',
            payload: { projectId: 'proj-alpha-1', tables: {} },
          },
          corruptedTransport
        )
    );
  });
});

test('Project-specific confirmation phrases bind exact operation and project name', () => {
  assert.equal(expectedConfirmationPhrase('RESET_TRANSACTIONS', 'Training Project A'), 'RESET Training Project A');
  assert.equal(expectedConfirmationPhrase('DELETE_PROJECT', 'Duplicate Test'), 'DELETE Duplicate Test');
  assert.equal(expectedConfirmationPhrase('ARCHIVE_PROJECT', 'PGH HVAC'), 'ARCHIVE PGH HVAC');
  assert.equal(expectedConfirmationPhrase('RECOVER_PROJECT', 'Training Project A'), 'RECOVER Training Project A');
});
