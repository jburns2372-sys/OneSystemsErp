import fs from 'node:fs';
import path from 'node:path';
import { redactAiPromptPayload } from '@/lib/ai/prompt-redactor';
import {
  signAsyncJobEnvelope,
  verifySignedAsyncJobEnvelope,
} from '../../apps/aws-backend/src/lib/signedJobContext';

describe('Section 63 V2.1 Workstream 63.2 — Tenant Foundation & Isolation Contracts', () => {
  describe('Pre-prompt PII & Secret Redactor', () => {
    test('redacts PH TIN, SSS, bank accounts, and secret tokens', () => {
      const sample =
        'TIN 123-456-789-000, SSS 34-1234567-8, Bank No: 1234-5678-9012, Token sk-abcdef1234567890abcdef123456';
      const result = redactAiPromptPayload(sample);

      expect(result.redactionCount).toBe(4);
      expect(result.redactedCategories).toEqual(
        expect.arrayContaining(['PH_TIN', 'PH_SSS', 'BANK_ACCOUNT', 'SECRET_TOKEN'])
      );
      expect(result.sanitizedText).toContain('[REDACTED_TIN]');
      expect(result.sanitizedText).toContain('[REDACTED_SSS]');
      expect(result.sanitizedText).toContain('[REDACTED_BANK_ACCOUNT]');
      expect(result.sanitizedText).toContain('[REDACTED_SECRET]');
      expect(result.sanitizedText).not.toContain('123-456-789-000');
      expect(result.sanitizedText).not.toContain('34-1234567-8');
      expect(result.sanitizedText).not.toContain('1234-5678-9012');
    });
  });

  describe('Signed Async Job Envelope', () => {
    const testSecret = 'a'.repeat(64);

    test('verifies a valid signed tenant job envelope', () => {
      const env = signAsyncJobEnvelope(
        {
          tenantId: 'tnt_osipi_owner_workspace',
          companyId: 'cmp_jejors_construction',
          projectId: 'proj_trn_a',
          actorUserId: 'usr_1',
          sessionVersion: 2,
          issuedAtEpochSec: 1700000000,
        },
        testSecret
      );

      const verified = verifySignedAsyncJobEnvelope(env, {
        nowEpochSec: 1700000050,
        secretOverride: testSecret,
      });
      expect(verified.ok).toBe(true);
    });

    test('rejects tampered tenantId or expired envelope', () => {
      const env = signAsyncJobEnvelope(
        {
          tenantId: 'tnt_alpha',
          projectId: 'proj_1',
          actorUserId: 'usr_1',
          issuedAtEpochSec: 1700000000,
        },
        testSecret
      );

      const tampered = verifySignedAsyncJobEnvelope(
        { ...env, tenantId: 'tnt_beta' },
        { nowEpochSec: 1700000010, secretOverride: testSecret }
      );
      expect(tampered.ok).toBe(false);
      if (!tampered.ok) expect(tampered.code).toBe('JOB_SIGNATURE_INVALID');

      const expired = verifySignedAsyncJobEnvelope(env, {
        nowEpochSec: 1700000999,
        secretOverride: testSecret,
      });
      expect(expired.ok).toBe(false);
      if (!expired.ok) expect(expired.code).toBe('JOB_ENVELOPE_EXPIRED');
    });
  });

  describe('Neon PgBouncer SET LOCAL & Isolation Static Invariants', () => {
    test('frontend and backend Prisma RLS wrappers use transaction-local set_config(..., true) with tenant & company GUCs', () => {
      const frontendOwnership = fs.readFileSync(
        path.join(__dirname, '../../src/lib/uboq/project-ownership.ts'),
        'utf8'
      );
      const frontendPrisma = fs.readFileSync(
        path.join(__dirname, '../../src/lib/prisma.ts'),
        'utf8'
      );
      const backendPrismaRls = fs.readFileSync(
        path.join(__dirname, '../../apps/aws-backend/src/lib/prismaRls.ts'),
        'utf8'
      );

      for (const src of [frontendOwnership, frontendPrisma, backendPrismaRls]) {
        expect(src).toContain("set_config('app.current_tenant_id'");
        expect(src).toContain("set_config('app.current_company_id'");
        expect(src).toContain(', true)');
        expect(src).not.toMatch(/set_config\([^)]*,\s*false\)/);
      }
    });

    test('boqWorker uses backendPrisma + backendRlsStorage + verifySignedAsyncJobEnvelope', () => {
      const workerSrc = fs.readFileSync(
        path.join(__dirname, '../../apps/aws-backend/src/jobs/boqWorker.ts'),
        'utf8'
      );
      expect(workerSrc).not.toContain('new PrismaClient()');
      expect(workerSrc).toContain('backendRlsStorage.run');
      expect(workerSrc).toContain('verifySignedAsyncJobEnvelope');
    });

    test('chat RAG route enforces tenantId / isPlatformGlobal filter and pre-prompt redaction', () => {
      const chatSrc = fs.readFileSync(
        path.join(__dirname, '../../src/app/api/chat/route.ts'),
        'utf8'
      );
      expect(chatSrc).toContain('resolveAuthoritativeTenantScope');
      expect(chatSrc).toContain('isPlatformGlobal: true');
      expect(chatSrc).toContain('redactAiPromptPayload');
    });

    test('proxy.ts gates legacy debug routes outside development and enables self camera/geolocation for PWA', () => {
      const proxySrc = fs.readFileSync(
        path.join(__dirname, '../../src/proxy.ts'),
        'utf8'
      );
      expect(proxySrc).toContain('LEGACY_DEBUG_PREFIXES');
      expect(proxySrc).toContain("'/api/debug-db'");
      expect(proxySrc).toContain('camera=(self), microphone=(), geolocation=(self)');
    });
  });

  describe('Migration #64 Additive & Preservation Invariants', () => {
    const migSql = fs.readFileSync(
      path.join(
        __dirname,
        '../../prisma/migrations/20261225063000_sec63_2_tenant_foundation_and_atomic_numbering/migration.sql'
      ),
      'utf8'
    );

    test('enables FORCE ROW LEVEL SECURITY on Tenant, TenantMembership, and DocumentSequence', () => {
      expect(migSql).toContain('ALTER TABLE public."Tenant" FORCE ROW LEVEL SECURITY;');
      expect(migSql).toContain('ALTER TABLE public."TenantMembership" FORCE ROW LEVEL SECURITY;');
      expect(migSql).toContain('ALTER TABLE public."DocumentSequence" FORCE ROW LEVEL SECURITY;');
    });

    test('defines atomic gap-aware sec63_next_document_number RPC with FOR UPDATE, pinned search_path, REVOKE FROM PUBLIC, and zero destructive DDL', () => {
      expect(migSql).toContain('CREATE OR REPLACE FUNCTION public.sec63_next_document_number');
      expect(migSql).toContain('SET search_path = pg_catalog, public');
      expect(migSql).toContain('FOR UPDATE;');
      expect(migSql).toContain('REVOKE ALL ON FUNCTION public.sec63_next_document_number(text, text, text, integer, text, integer) FROM PUBLIC;');
      expect(migSql).toContain('REVOKE ALL ON FUNCTION public.sec63_list_authorized_tenant_ids(text, text, text) FROM PUBLIC;');
      expect(migSql).not.toMatch(/\bDROP\s+TABLE\b/i);
      expect(migSql).not.toMatch(/\bTRUNCATE\b/i);
      expect(migSql).not.toMatch(/\bDELETE\s+FROM\b/i);
    });
  });
});
