/**
 * Section 63 V2.1 — Section 18.2 Tenant-Scoped Cache & Storage Namespace Helpers
 * Ensures all new tenant uploads, branding assets, and cache keys are prefixed with
 * `tenants/{tenantId}/companies/{companyId}/...` while preserving legacy read paths.
 */

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]{1,128}$/;

function assertSegment(value: string, label: string): string {
  const clean = String(value ?? '').trim();
  if (!clean || !SAFE_SEGMENT.test(clean) || clean.includes('..')) {
    throw new Error(`SEC63_INVALID_${label}: Unsafe namespace identifier "${clean}"`);
  }
  return clean;
}

export function buildTenantStoragePrefix(params: {
  tenantId: string;
  companyId?: string | null;
  category: 'branding' | 'documents' | 'imports' | 'exports' | 'sandbox' | 'pwa-photos';
  objectKey?: string;
}): string {
  const tid = assertSegment(params.tenantId, 'TENANT_ID');
  const cat = assertSegment(params.category, 'STORAGE_CATEGORY');
  const parts = ['tenants', tid];
  if (params.companyId) {
    parts.push('companies', assertSegment(params.companyId, 'COMPANY_ID'));
  }
  parts.push(cat);
  if (params.objectKey) {
    parts.push(assertSegment(params.objectKey, 'OBJECT_KEY'));
  }
  return parts.join('/');
}

export function buildTenantCacheKey(params: {
  tenantId: string;
  companyId?: string | null;
  userId?: string | null;
  scope: string;
  resourceKey: string;
}): string {
  const tid = assertSegment(params.tenantId, 'TENANT_ID');
  const scope = assertSegment(params.scope, 'CACHE_SCOPE');
  const res = assertSegment(params.resourceKey, 'RESOURCE_KEY');
  const cid = params.companyId ? assertSegment(params.companyId, 'COMPANY_ID') : '_';
  const uid = params.userId ? assertSegment(params.userId, 'USER_ID') : '_';
  return `sec63:t:${tid}:c:${cid}:u:${uid}:${scope}:${res}`;
}
