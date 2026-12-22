'use server';
import { fetchAuthenticatedBackend } from '@/lib/backendAuth';
import { revalidatePath } from 'next/cache';

function sanitizeClientError(raw: string, status: number): string {
  const clean = String(raw || '').trim();
  const isUnsafeTechnical = /prisma|postgres|sql|select\s+|insert\s+|update\s+|delete\s+|stack|econnrefused|syntax error/i.test(clean);
  if (clean && !isUnsafeTechnical && clean.length <= 300) {
    return clean.replace(/^UBOQ_[A-Z0-9_]+:\s*/i, '');
  }
  if (status === 403) return 'Access denied. Check your project and procurement permissions.';
  if (status === 409) return 'The form changed. Refresh and verify the recommendation before proceeding.';
  if (status === 401) return 'Please sign in again.';
  return 'Could not confirm this operation. Refresh before retrying.';
}

async function fetchWithAuth<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await fetchAuthenticatedBackend(endpoint, { ...options, signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    let rawMsg = '';
    try {
      const parsed = await response.json();
      rawMsg = parsed?.error || parsed?.message || '';
    } catch {
      rawMsg = '';
    }
    return { success: false, status: response.status, error: sanitizeClientError(rawMsg, response.status) } as T;
  }
  return response.json();
}

export async function createCanvassForm(mrId: string) {
  const res = await fetchWithAuth('/api/canvass', {
    method: 'POST',
    body: JSON.stringify({ mrId })
  });
  if (res?.success) {
    revalidatePath('/procurement/canvassing');
  }
  return res;
}

export async function addSupplierQuotation(
  canvassId: string,
  supplierId: string,
  items: any[],
  terms?: { deliveryPeriod?: string; paymentTerms?: string }
) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/quotations`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items,
      deliveryPeriod: terms?.deliveryPeriod,
      paymentTerms: terms?.paymentTerms,
    })
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
  }
  return res;
}

export async function autoGeneratePOFromCanvass(canvassId: string, supplierId: string) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/generate-po`, {
    method: 'POST',
    body: JSON.stringify({ supplierId })
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/purchase-orders');
  }
  return res;
}

export async function sendCanvassEmail(canvassId: string, supplierIds: string[]) {
  return await fetchWithAuth(`/api/canvass/${canvassId}/email`, {
    method: 'POST',
    body: JSON.stringify({ supplierIds })
  });
}

export async function approveCanvassRecommendation(canvassId: string) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/approve`, {
    method: 'POST'
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/canvassing');
  }
  return res;
}

export async function endorseCanvassRecommendation(canvassId: string) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/endorse`, {
    method: 'POST'
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/canvassing');
  }
  return res;
}

export async function returnCanvassRecommendation(canvassId: string, reason: string) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/return`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/canvassing');
  }
  return res;
}

export async function addCanvassCommercialSupplement(
  canvassId: string,
  payload: {
    quotations: Array<{ supplierId: string; quotationId?: string; deliveryPeriod: string; paymentTerms: string }>;
    sourceDocument?: string;
    evidenceRef: string;
    reason: string;
    verificationStatus?: string;
  }
) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/commercial-supplement`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/purchase-orders');
  }
  return res;
}

export async function reviewCanvassCommercialSupplement(
  canvassId: string,
  decision: 'CLEAR_KEEP_SUPPLIER' | 'REOPEN_REQUIRED',
  reason: string
) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/commercial-review`, {
    method: 'POST',
    body: JSON.stringify({ decision, reason }),
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/purchase-orders');
  }
  return res;
}

export async function ratifyLegacyCanvassApproval(canvassId: string, reason: string) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/ratify-legacy-approval`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
    revalidatePath('/procurement/purchase-orders');
  }
  return res;
}

export async function deleteCanvass(canvassId: string) {
  const result = await fetchWithAuth(`/api/canvass/${canvassId}`, {
    method: 'DELETE'
  });

  if (result.success) {
    revalidatePath('/procurement/canvassing');
  }

  return result;
}

export async function updateSupplierQuotation(
  canvassId: string,
  quotationId: string,
  supplierId: string,
  items: any[],
  terms?: { deliveryPeriod?: string; paymentTerms?: string }
) {
  const res = await fetchWithAuth(`/api/canvass/${canvassId}/quotations/${quotationId}`, {
    method: 'PUT',
    body: JSON.stringify({
      supplierId,
      items,
      deliveryPeriod: terms?.deliveryPeriod,
      paymentTerms: terms?.paymentTerms,
    })
  });
  if (res?.success) {
    revalidatePath(`/procurement/canvassing/${canvassId}`);
  }
  return res;
}

