'use server';
import { fetchAuthenticatedBackend } from '@/lib/backendAuth';
import { verifySession } from '@/lib/dal/auth';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { notifyProjectScheduleImpact } from '@/lib/scheduling/live-sync-orchestrator';


async function fetchWithAuth<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await fetchAuthenticatedBackend(endpoint, options);

  if (!response.ok) {
    const errorText = await response.text();
    let errorMessage = errorText;
    try {
      const parsed = JSON.parse(errorText);
      errorMessage = parsed.error || parsed.message || errorText;
    } catch {
      // non-JSON error body
    }
    throw new Error(errorMessage || `Backend Error: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

export async function createPOFromMRF(mrId: string, items: { consolidatedBoqItemId: string, quantity: number, unitCost: number, supplierId: string }[]) {
  const result = await fetchWithAuth('/api/procurement/po/from-mrf', {
    method: 'POST',
    body: JSON.stringify({ mrId, items })
  });

  if (result.success) {
    revalidatePath('/procurement/purchase-orders');
    revalidatePath('/material-requests');
  }

  return result;
}

function sanitizePoError(raw: string, status: number): string {
  const clean = String(raw || '').trim();
  const isUnsafe = /prisma|postgres|sql|select\s+|insert\s+|update\s+|delete\s+|stack|econnrefused/i.test(clean);
  if (clean && !isUnsafe && clean.length <= 300) {
    return clean.replace(/^UBOQ_[A-Z0-9_]+:\s*/i, '');
  }
  if (status === 403) return 'Access denied. Check your purchase order permissions and Segregation of Duties.';
  if (status === 409) return 'Purchase Order status changed. Refresh the page before retrying.';
  if (status === 401) return 'Please sign in again.';
  return 'Could not confirm this purchase order action. Refresh and retry.';
}

async function fetchWithAuthSafe<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await fetchAuthenticatedBackend(endpoint, { ...options, signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    let parsed: any = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    const rawMsg = parsed?.error || parsed?.message || '';
    return {
      success: false,
      status: response.status,
      code: parsed?.code || null,
      error: sanitizePoError(rawMsg, response.status),
      validationFailures: Array.isArray(parsed?.validationFailures) ? parsed.validationFailures : [],
      approvalEvidenceClass: parsed?.approvalEvidenceClass || null,
    } as T;
  }
  return response.json();
}

export async function updatePoCommercialTerms(
  poId: string,
  payload: {
    deliveryCommitment: string;
    paymentTerms: string;
    deliveryDate?: string | null;
    applyVatBreakdown?: boolean;
    evidenceRef: string;
    reason: string;
    expectedUpdatedAt?: string;
  }
) {
  const result = await fetchWithAuthSafe(`/api/procurement/po/${poId}/commercial-terms`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (result.success) {
    revalidatePath(`/procurement/purchase-orders/${poId}`);
    revalidatePath('/procurement/purchase-orders');
  }
  return result;
}

export async function approvePurchaseOrder(poId: string) {
  const result = await fetchWithAuthSafe(`/api/procurement/po/${poId}/approve`, {
    method: 'POST'
  });

  if (result.success) {
    revalidatePath(`/procurement/purchase-orders/${poId}`);
    revalidatePath('/procurement/purchase-orders');
    revalidatePath('/deliveries/new');
    const committedProjectId = result.projectId || result.po?.mr?.projectId;
    if (committedProjectId) {
      await notifyProjectScheduleImpact({
        projectId: committedProjectId,
        eventType: 'PURCHASE_ORDER_COMMITTED',
        sourceId: poId,
        idempotencyKey: `PURCHASE_ORDER_COMMITTED:${poId}`,
      });
    }
  }

  return result;
}

export async function submitPOForApproval(poId: string) {
  const result = await fetchWithAuthSafe(`/api/procurement/po/${poId}/submit`, {
    method: 'POST'
  });

  if (result.success) {
    revalidatePath(`/procurement/purchase-orders/${poId}`);
    revalidatePath('/procurement/purchase-orders');
  }

  return result;
}
