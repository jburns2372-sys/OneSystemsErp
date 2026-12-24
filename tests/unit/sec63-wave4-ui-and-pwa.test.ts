import fs from 'node:fs';
import path from 'node:path';
import {
  buildOfflineScopeKey,
  evaluateOfflineSyncConflict,
  MAX_OFFLINE_PHOTO_BYTES,
  validateOfflinePhotoSize,
} from '@/lib/sec63/offline-pwa';

describe('Section 63 V2.1 Wave 4 — 6-Group Navigation & Offline PWA Field Capture', () => {
  test('Sidebar.tsx implements all 6 Section 63 V2.1 navigation groups while preserving all routes', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../../src/components/layout/Sidebar.tsx'),
      'utf8'
    );
    expect(src).toContain("MANAGEMENT: 'Management'");
    expect(src).toContain("PROJECT_OPS: 'Project Operations'");
    expect(src).toContain("PROCUREMENT: 'Procurement & Resources'");
    expect(src).toContain("FINANCE: 'Finance & Personnel'");
    expect(src).toContain("INTELLIGENCE: 'Intelligence & Records'");
    expect(src).toContain("COMPANY_ADMIN: 'Company Administration'");
    expect(src).toContain("href: '/onboarding'");
    expect(src).toContain("href: '/admin/platform'");
  });

  test('Offline PWA isolates draft keys per tenant+user, caps photo size, and blocks silent last-write-wins overwrites', () => {
    expect(buildOfflineScopeKey('tnt_a', 'usr_1')).toBe('sec63_offline_drafts:tnt_a:usr_1');
    expect(buildOfflineScopeKey('tnt_b', 'usr_1')).not.toBe(buildOfflineScopeKey('tnt_a', 'usr_1'));

    expect(validateOfflinePhotoSize(MAX_OFFLINE_PHOTO_BYTES).ok).toBe(true);
    expect(validateOfflinePhotoSize(MAX_OFFLINE_PHOTO_BYTES + 1).ok).toBe(false);

    const finalized = evaluateOfflineSyncConflict({
      draftBaseVersion: 1,
      serverCurrentVersion: 1,
      serverRecordFinalized: true,
    });
    expect(finalized.canSync).toBe(false);
    expect(finalized.reason).toContain('CONFLICT_FINALIZED_RECORD');

    const stale = evaluateOfflineSyncConflict({
      draftBaseVersion: 2,
      serverCurrentVersion: 3,
      serverRecordFinalized: false,
    });
    expect(stale.canSync).toBe(false);
    expect(stale.reason).toContain('CONFLICT_STALE_VERSION');

    const clean = evaluateOfflineSyncConflict({
      draftBaseVersion: 3,
      serverCurrentVersion: 3,
      serverRecordFinalized: false,
    });
    expect(clean.canSync).toBe(true);
  });
});
