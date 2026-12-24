'use server';
import { fetchAuthenticatedBackend } from '@/lib/backendAuth';
import { cookies } from 'next/headers';
import { verifySession } from '@/lib/dal/auth';

// This `fetchWithAuth` function acts as a proxy to your AWS backend.
// It assumes NEXT_PUBLIC_AWS_BACKEND_URL is configured in your Next.js environment variables
// (e.g., .env.local, .env.production) and points to your AWS Express.js API base URL.
async function fetchWithAuth(urlPath: string, options?: RequestInit) {
  const normalizedUrl = urlPath.startsWith('/api/')
    ? urlPath
    : `/api${urlPath.startsWith('/') ? urlPath : `/${urlPath}`}`;

  const response = await fetchAuthenticatedBackend(normalizedUrl, options);

  if (!response.ok) {
    let errorDetail = 'Unknown error occurred.';
    try {
      const errorResponse = await response.json();
      errorDetail = errorResponse.error || errorResponse.message || errorDetail;
    } catch {
      // non-JSON response
    }
    throw new Error(`Backend fetch failed: ${response.status} ${response.statusText} - ${errorDetail}`);
  }

  const result = await response.json();
  if (!result.success) {
    throw new Error(result.error || 'Operation failed on the server.');
  }
  return result;
}

export async function getFinancialReport() {
  // Access cookies on the server side using Next.js headers API
  const { cookies } = await import('next/headers');
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const activeCompanyId = cookieStore.get('activeCompanyId')?.value || null;

  // Call the AWS backend through the fetchWithAuth proxy
  const response = await fetchWithAuth('/reportActions/getFinancialReport', {
    method: 'POST',
    body: JSON.stringify({ sessionId, activeProjectId, activeCompanyId })
  });

  // Return all reconciled report totals including company-level breakdown & supplier/subcontract payables
  return {
    projectFinancials: response.projectFinancials,
    companyBreakdown: response.companyBreakdown ?? [],
    globalOutstandingPayables: response.globalOutstandingPayables,
    globalSupplierPayables: response.globalSupplierPayables ?? 0,
    globalSubcontractPayables: response.globalSubcontractPayables ?? 0
  };
}

export async function getProjectReport() {
  const { cookies } = await import('next/headers');
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const activeCompanyId = cookieStore.get('activeCompanyId')?.value || null;

  const response = await fetchWithAuth('/reportActions/getProjectReport', {
    method: 'POST',
    body: JSON.stringify({ sessionId, activeProjectId, activeCompanyId })
  });

  // The backend is expected to return { success: true, data: reportArray }
  return response.data; 
}

export async function getInventoryReport() {
  const { cookies } = await import('next/headers');
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const activeCompanyId = cookieStore.get('activeCompanyId')?.value || null;

  const response = await fetchWithAuth('/reportActions/getInventoryReport', {
    method: 'POST',
    body: JSON.stringify({ sessionId, activeProjectId, activeCompanyId })
  });

  // The backend is expected to return { success: true, data: reportArray }
  return response.data;
}
