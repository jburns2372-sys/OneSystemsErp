import 'server-only';
import { prisma } from '@/lib/prisma';
import { withTenantRlsContext } from '@/lib/tenant-scope';

export type SequenceDocumentType =
  | 'MRF'
  | 'CANVASS'
  | 'PO'
  | 'DR'
  | 'MIS'
  | 'MRS'
  | 'BILLING'
  | 'OR'
  | 'SI'
  | 'VO'
  | 'PAYROLL'
  | 'EXPENSE';

export interface AllocatedDocumentNumber {
  readonly prefix: string;
  readonly sequenceNumber: number;
  readonly fiscalYear: number;
  readonly formattedNumber: string;
}

export function formatDocumentNumber(
  prefix: string,
  fiscalYear: number,
  sequenceNumber: number,
  paddingLength = 5
): string {
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const pad = Math.max(3, Math.min(10, Math.floor(paddingLength)));
  return `${cleanPrefix}-${fiscalYear}-${String(sequenceNumber).padStart(pad, '0')}`;
}

/**
 * Allocates the next atomic, gap-aware document number scoped per
 * (tenantId, companyId, documentType, fiscalYear) via PostgreSQL `sec63_next_document_number`
 * inside an explicit transaction with transaction-local `SET LOCAL` RLS variables.
 */
export async function allocateNextDocumentNumber(params: {
  actor: { userId: string; sessionVersion?: number };
  tenantId: string;
  companyId: string;
  documentType: SequenceDocumentType;
  fiscalYear?: number;
  prefix: string;
  paddingLength?: number;
}): Promise<AllocatedDocumentNumber> {
  const fiscalYear = params.fiscalYear ?? new Date().getFullYear();
  const paddingLength = params.paddingLength ?? 5;
  const cleanPrefix = params.prefix.trim().toUpperCase();

  if (!cleanPrefix || !/^[A-Z0-9-]{1,24}$/.test(cleanPrefix)) {
    throw new Error('SEC63_INVALID_SEQUENCE_PREFIX: Prefix must be 1-24 alphanumeric/hyphen characters.');
  }

  return withTenantRlsContext(
    params.actor,
    params.tenantId,
    async () => {
      const rows = await prisma.$queryRaw<
        Array<{ prefix: string; seq_number: number; formatted_number: string }>
      >`
        SELECT prefix, seq_number, formatted_number
        FROM public.sec63_next_document_number(
          ${params.tenantId}::text,
          ${params.companyId}::text,
          ${params.documentType}::text,
          ${fiscalYear}::integer,
          ${cleanPrefix}::text,
          ${paddingLength}::integer
        )
      `;
      const row = rows[0];
      if (!row) {
        throw new Error('SEC63_SEQUENCE_ALLOCATION_FAILED: No sequence row returned.');
      }
      return {
        prefix: row.prefix,
        sequenceNumber: Number(row.seq_number),
        fiscalYear,
        formattedNumber: row.formatted_number,
      };
    },
    { companyId: params.companyId }
  );
}
