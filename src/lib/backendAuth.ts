import crypto from 'crypto';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';
import { getBackendUrl, isTrustedFirstPartyBackendUrl } from '@/lib/backendUrl';

// Only active global system-admin roles may simulate roles; simulation never widens PBAC.
const PRIVILEGED_SIMULATION_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
]);

const FIRST_PARTY_AUTH_COOKIES = new Set([
  'authjs.session-token',
  '__Secure-authjs.session-token',
  '__Host-authjs.session-token',
  'authjs.csrf-token',
  '__Host-authjs.csrf-token',
  'next-auth.session-token',
  '__Secure-next-auth.session-token',
  'activeProjectId',
  'activeCompanyId',
  'companyScopeMode',
]);

export interface InternalAuthClaims {
  uid: string;
  role: string;
  sv: number;
  pid: string | null;
  cid?: string | null;
  sim: string | null;
  iat: number;
  exp: number;
}

export function signInternalBackendToken(claims: InternalAuthClaims, secretOverride?: string): string {
  const secret = secretOverride || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error('INTERNAL_AUTH_SECRET_MISSING: AUTH_SECRET must be configured.');
  }
  const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(`v1.${encoded}`).digest('hex');
  return `v1.${encoded}.${signature}`;
}

/**
 * Vercel Automation Protection Bypass for the dedicated, SSO-protected backend Preview project.
 * Returned ONLY when all hold:
 *  - running in a Vercel Preview deployment (never Production / local),
 *  - a server-only AWS_BACKEND_PROTECTION_BYPASS_SECRET is configured (never NEXT_PUBLIC_),
 *  - the request targets exactly the pinned AWS_BACKEND_URL origin over HTTPS,
 *  - that origin differs from this frontend deployment's own origin.
 * The backend continues to enforce HMAC x-internal-auth, sessionVersion, RBAC/PBAC and signed RLS.
 */
export function resolvePinnedPreviewBackendBypass(targetUrl: string): string | null {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  const secret = (process.env.AWS_BACKEND_PROTECTION_BYPASS_SECRET || '').trim();
  const pinned = (process.env.AWS_BACKEND_URL || '').trim();
  if (!secret || !pinned || !/^[A-Za-z0-9]{32}$/.test(secret)) return null;

  let pinnedOrigin: string;
  let targetOrigin: string;
  try {
    const pinnedParsed = new URL(pinned);
    const targetParsed = new URL(targetUrl);
    if (pinnedParsed.protocol !== 'https:' || targetParsed.protocol !== 'https:') return null;
    pinnedOrigin = pinnedParsed.origin;
    targetOrigin = targetParsed.origin;
  } catch {
    return null;
  }
  if (targetOrigin !== pinnedOrigin) return null;

  const selfHost = (process.env.VERCEL_URL || '').trim();
  if (selfHost && `https://${selfHost}` === targetOrigin) return null;

  return secret;
}

export interface BackendRequestOptions {
  defaultJsonContentType?: boolean;
}

/**
 * Resolve a verified first-party backend URL and attach cryptographically signed
 * internal auth headers plus scoped first-party session cookies.
 */
export async function buildAuthenticatedBackendRequest(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: BackendRequestOptions = {}
): Promise<{ url: string; init: RequestInit }> {
  const rawTarget =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const resolvedUrl = rawTarget.startsWith('/')
    ? `${getBackendUrl()}${rawTarget}`
    : rawTarget;

  if (!isTrustedFirstPartyBackendUrl(resolvedUrl)) {
    throw new Error('UNTRUSTED_BACKEND_DESTINATION: Refusing to send credentials to untrusted origin.');
  }

  const actor = await verifySession();
  if (!actor?.id) {
    throw new Error('Unauthorized: Active authenticated session required.');
  }
  if (actor.mustChangePassword) {
    throw new Error('PASSWORD_CHANGE_REQUIRED: Please update your password before continuing.');
  }

  const cookieStore = await cookies();
  // Bind project-scoped directory mutations (assign-manager / dates / consolidation) to the target project ID
  // so an unrelated Topbar activeProjectId cookie never causes a spurious cross-project 403 conflict.
  const projectActionTarget =
    init.method === 'POST'
      ? /^\/api\/(?:projects\/([a-zA-Z0-9_-]+)\/(?:assign-manager|dates)|consolidation\/([a-zA-Z0-9_-]+)\/(?:upload|auto-consolidate|download-template))$/.exec(
          rawTarget
        )
      : init.method === 'DELETE'
        ? /^\/api\/consolidation\/([a-zA-Z0-9_-]+)$/.exec(rawTarget)
        : null;
  const boundProjectActionTarget = projectActionTarget?.[1] || projectActionTarget?.[2];
  // A canvass URL carries a form ID. Bind the signed request to its verified owner.
  let formProject: string | undefined;
  const match = /^\/api\/canvass\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(rawTarget);
  const formId = match?.[1] || (rawTarget === '/api/ai/quotations' && typeof init.body === 'string'
    ? JSON.parse(init.body)?.canvassId : undefined);
  if (formId) {
    const { prisma } = await import('./prisma');
    const { withUboqRlsContext, assertProjectGraphOwnership } = await import('./uboq/project-ownership');
    const [owner] = await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_canvass_project(${formId}::text) AS proj`;
    if (!owner?.proj) throw new Error('Canvass unavailable');
    const ctx = {userId:actor.id,sessionVersion:actor.sessionVersion,projectId:owner.proj};
    await withUboqRlsContext(ctx,()=>assertProjectGraphOwnership(prisma,{...ctx,userRole:actor.role,canvassFormId:formId}));
    formProject = ctx.projectId;
  }
  const deliveryId = /^\/api\/delivery\/([\w-]+)\/(?:approve|upload-proof|reverse|proof)$/.exec(rawTarget)?.[1];
  const issuanceId = /^\/api\/issuance\/([\w-]+)\/(?:process|approve|reject)$/.exec(rawTarget)?.[1];
  const isPaymentRequestRoute = rawTarget === '/api/finance/payment-requests' || /^\/api\/finance\/payment-requests\/[\w-]+(?:\/(?:submit|approve|reject|release))?$/.test(rawTarget);
  const payload =
    (rawTarget === '/api/delivery/encode' ||
      rawTarget === '/api/finance/payment/issue' ||
      isPaymentRequestRoute ||
      rawTarget === '/api/returnActions/processMaterialReturn') &&
    typeof init.body === 'string'
      ? JSON.parse(init.body)
      : {};
  const payableId = /^\/api\/finance\/payment\/([\w-]+)\/clear-accrued$/.exec(rawTarget)?.[1] || payload.payableId;
  const returnId = rawTarget === '/api/returnActions/processMaterialReturn' ? payload.returnId : undefined;
  if (payload.poId || deliveryId || payableId || issuanceId || returnId) {
    const {prisma}=await import('./prisma');
    const {withUboqRlsContext,assertProjectGraphOwnership}=await import('./uboq/project-ownership');
    const [owner]=payload.poId
      ? await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_po_id_project(${payload.poId}::text) AS p`
      : deliveryId ? await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_delivery_project(${deliveryId}::text) AS p`
      : issuanceId ? await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_issuance_project(${issuanceId}::text) AS p`
      : returnId ? await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_return_project(${returnId}::text) AS p`
      : await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_payable_project(${payableId}::text) AS p`;
    if (!owner?.p) throw new Error('Record unavailable');
    const ctx={userId:actor.id,sessionVersion:actor.sessionVersion,projectId:owner.p};
    await withUboqRlsContext(ctx,()=>assertProjectGraphOwnership(prisma,{...ctx,userRole:actor.role,poId:payload.poId}));
    formProject=ctx.projectId;
  }
  const rawCookiePid = (
    cookieStore.get('activeProjectId')?.value ||
    cookieStore.get('executive_projectId')?.value ||
    ''
  ).trim();
  const normalizedCookiePid =
    rawCookiePid && !['ALL', 'ALL_COMPANY', 'ALL_ASSIGNED'].includes(rawCookiePid.toUpperCase())
      ? rawCookiePid
      : undefined;
  const activeProjectId = formProject || boundProjectActionTarget || normalizedCookiePid;
  const rawCookieCid = (cookieStore.get('activeCompanyId')?.value || '').trim();
  const activeCompanyId =
    rawCookieCid && !['ALL', 'ALL_COMPANIES'].includes(rawCookieCid.toUpperCase())
      ? rawCookieCid
      : undefined;
  const rawSimulatedRole = cookieStore.get('simulatedRole')?.value || undefined;
  const allowedSimulatedRole =
    rawSimulatedRole && PRIVILEGED_SIMULATION_ROLES.has(actor.role)
      ? rawSimulatedRole
      : undefined;

  const headers = new Headers(init.headers);
  // Strip any caller-supplied spoofable identity headers prior to setting verified values
  headers.delete('x-internal-auth');
  headers.delete('x-user-session');
  headers.delete('x-simulated-role');
  headers.delete('x-active-company-id');
  headers.delete('x-vercel-protection-bypass');
  headers.delete('x-vercel-set-bypass-cookie');

  const previewBypass = resolvePinnedPreviewBackendBypass(resolvedUrl);
  if (previewBypass) {
    headers.set('x-vercel-protection-bypass', previewBypass);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const signedToken = signInternalBackendToken({
    uid: actor.id,
    role: actor.role,
    sv: actor.sessionVersion,
    pid: activeProjectId || null,
    cid: activeCompanyId || null,
    sim: allowedSimulatedRole || null,
    iat: nowSec,
    exp: nowSec + 60,
  });

  headers.set('x-internal-auth', signedToken);
  headers.set('x-user-session', actor.id);
  if (activeProjectId) {
    headers.set('x-active-project-id', activeProjectId);
  }
  if (activeCompanyId) {
    headers.set('x-active-company-id', activeCompanyId);
  }
  if (allowedSimulatedRole) {
    headers.set('x-simulated-role', allowedSimulatedRole);
  }
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${actor.id}`);
  }

  const shouldSetJson = options.defaultJsonContentType !== false;
  const isFormDataBody = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (shouldSetJson && !isFormDataBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Forward only first-party auth/project cookies to verified first-party backend destinations
  const scopedCookies = cookieStore
    .getAll()
    .filter(
      (c) =>
        FIRST_PARTY_AUTH_COOKIES.has(c.name) ||
        c.name.startsWith('authjs.session-token.') ||
        c.name.startsWith('__Secure-authjs.session-token.') ||
        c.name.startsWith('next-auth.session-token.') ||
        c.name.startsWith('__Secure-next-auth.session-token.')
    )
    .map((c) => `${c.name}=${c.name === 'activeProjectId' && formProject ? formProject : c.value}`)
    .join('; ');

  if (scopedCookies) {
    headers.set('Cookie', scopedCookies);
  }

  return {
    url: resolvedUrl,
    init: {
      ...init,
      redirect: 'manual',
      headers,
    },
  };
}

export async function fetchAuthenticatedBackend(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: BackendRequestOptions = {}
): Promise<Response> {
  const prepared = await buildAuthenticatedBackendRequest(input, init, options);
  return fetch(prepared.url, prepared.init);
}

