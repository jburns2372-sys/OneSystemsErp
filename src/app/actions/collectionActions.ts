'use server';
import { recordCollection } from '@/services/collectionService';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { revalidatePath } from 'next/cache';
import type { PaymentMethodType } from '@/lib/collections/types';

const ALLOWED_PAYMENT_METHODS = new Set<PaymentMethodType>([
  'BANK_TRANSFER',
  'CHECK',
  'LAND_BANK_ADA',
  'CASH',
  'ONLINE_TRANSFER',
  'OTHER',
]);

const PAYMENT_METHOD_LABELS: Record<PaymentMethodType, string> = {
  BANK_TRANSFER: 'Bank Transfer',
  CHECK: 'Check',
  LAND_BANK_ADA: 'Land Bank ADA',
  CASH: 'Cash',
  ONLINE_TRANSFER: 'Online Transfer',
  OTHER: 'Other',
};

export async function processPaymentAction(formData: FormData) {
  try {
    const actor = await verifyOperationalSession();
    if (!actor) {
      return { success: false, error: 'Unauthorized: Please sign in again.' };
    }

    const billingId = String(formData.get('billingId') ?? '').trim();
    const amountPaid = parseFloat(String(formData.get('amountPaid') ?? ''));
    const paymentDateRaw = String(formData.get('paymentDate') ?? '').trim();
    const paymentDate = new Date(paymentDateRaw);
    const rawMethod = String(formData.get('paymentMethod') ?? '').trim().toUpperCase();
    const paymentMethod = ALLOWED_PAYMENT_METHODS.has(rawMethod as PaymentMethodType)
      ? (rawMethod as PaymentMethodType)
      : null;
    const paymentReferenceNumber = String(formData.get('paymentReferenceNumber') ?? '').trim() || null;
    const bankOrCheckNumber = String(formData.get('bankOrCheckNumber') ?? '').trim() || null;
    const orNumber = String(formData.get('orNumber') ?? '').trim() || null;
    const ewtCertificateReference = String(formData.get('ewtCertificateReference') ?? '').trim() || null;
    const rawRemarks = String(formData.get('remarks') ?? '').trim();

    if (!billingId || Number.isNaN(amountPaid) || amountPaid <= 0 || Number.isNaN(paymentDate.getTime())) {
      throw new Error('Missing or invalid required fields: Billing ID, positive Amount, and Date.');
    }

    const methodPrefix = paymentMethod ? `[Method: ${PAYMENT_METHOD_LABELS[paymentMethod]}]` : '';
    const remarks = [methodPrefix, rawRemarks].filter(Boolean).join(' ') || null;

    const payment = await recordCollection(
      billingId,
      amountPaid,
      paymentDate,
      paymentReferenceNumber,
      bankOrCheckNumber,
      orNumber,
      ewtCertificateReference,
      remarks,
      {
        userId: actor.userId,
        role: actor.role,
        sessionVersion: actor.sessionVersion,
      }
    );

    revalidatePath('/collections');
    revalidatePath(`/collections/${billingId}/receive`);
    revalidatePath('/progress-billings');
    revalidatePath('/finance');
    revalidatePath('/executive/home');

    return { success: true, data: payment };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to process payment.';
    console.error('Payment Processing Error:', error);
    return { success: false, error: message };
  }
}
