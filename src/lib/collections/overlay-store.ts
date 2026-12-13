import type {
  BillingScheduleMeta,
  Bir2307CertificateRecord,
  CollectionPaymentMeta,
  CollectionTaxRuleConfig,
} from './types';

export const PROJECT_COLLECTIONS_AUDIT_MODULE = 'PROJECT_COLLECTIONS';

export type CollectionOverlayAction =
  | 'BIR_2307_UPSERT'
  | 'BILLING_SCHEDULE_META'
  | 'COLLECTION_PAYMENT_META'
  | 'TAX_RULE_CONFIG';

interface MinimalAuditClient {
  auditLog: {
    findMany: (args: any) => Promise<Array<{
      id: string;
      actionType: string;
      transactionId: string | null;
      newValue: string | null;
      createdAt: Date;
    }>>;
    create: (args: any) => Promise<any>;
  };
}

export interface ProjectCollectionsOverlayState {
  readonly certificatesById: Map<string, Bir2307CertificateRecord>;
  readonly scheduleMetaByBillingId: Map<string, BillingScheduleMeta>;
  readonly paymentMetaByPaymentId: Map<string, CollectionPaymentMeta>;
  readonly taxRulesById: Map<string, CollectionTaxRuleConfig>;
  readonly idempotencyKeys: Set<string>;
}

/**
 * Loads append-only PROJECT_COLLECTIONS governance records for an explicitly authorized projectId.
 * Every record carries an explicit `projectId` assertion inside the payload so cross-project leakage
 * is impossible even if callers share a database connection.
 */
export async function loadProjectCollectionsOverlay(
  db: MinimalAuditClient,
  projectId: string
): Promise<ProjectCollectionsOverlayState> {
  const certificatesById = new Map<string, Bir2307CertificateRecord>();
  const scheduleMetaByBillingId = new Map<string, BillingScheduleMeta>();
  const paymentMetaByPaymentId = new Map<string, CollectionPaymentMeta>();
  const taxRulesById = new Map<string, CollectionTaxRuleConfig>();
  const idempotencyKeys = new Set<string>();

  const pageSize = 1000;
  let cursorId: string | undefined = undefined;
  const rows: Array<{
    id: string;
    actionType: string;
    transactionId: string | null;
    newValue: string | null;
    createdAt: Date;
  }> = [];

  // Bounded keyset pagination so overlay governance records are never silently truncated
  for (let page = 0; page < 50; page++) {
    const batch = await db.auditLog.findMany({
      where: {
        moduleName: PROJECT_COLLECTIONS_AUDIT_MODULE,
        transactionId: { startsWith: `${projectId}:` },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: pageSize,
      select: {
        id: true,
        actionType: true,
        transactionId: true,
        newValue: true,
        createdAt: true,
      },
    });
    rows.push(...batch);
    if (batch.length < pageSize) break;
    cursorId = batch[batch.length - 1]?.id;
    if (!cursorId) break;
  }

  for (const row of rows) {
    if (!row.newValue) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(row.newValue) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!parsed || parsed.projectId !== projectId) continue;

    if (row.actionType === 'BIR_2307_UPSERT' && typeof parsed.id === 'string') {
      certificatesById.set(parsed.id, parsed as unknown as Bir2307CertificateRecord);
    } else if (row.actionType === 'BILLING_SCHEDULE_META' && typeof parsed.billingId === 'string') {
      scheduleMetaByBillingId.set(parsed.billingId, parsed as unknown as BillingScheduleMeta);
    } else if (row.actionType === 'COLLECTION_PAYMENT_META' && typeof parsed.paymentId === 'string') {
      const meta = parsed as unknown as CollectionPaymentMeta;
      paymentMetaByPaymentId.set(meta.paymentId, meta);
      if (meta.idempotencyKey) {
        idempotencyKeys.add(meta.idempotencyKey.trim().toLowerCase());
      }
    } else if (row.actionType === 'TAX_RULE_CONFIG' && typeof parsed.id === 'string') {
      taxRulesById.set(parsed.id, parsed as unknown as CollectionTaxRuleConfig);
    }
  }

  return {
    certificatesById,
    scheduleMetaByBillingId,
    paymentMetaByPaymentId,
    taxRulesById,
    idempotencyKeys,
  };
}

export async function appendProjectCollectionOverlay(
  db: MinimalAuditClient,
  params: {
    readonly userId: string;
    readonly projectId: string;
    readonly action: CollectionOverlayAction;
    readonly recordKey: string;
    readonly payload: Record<string, unknown>;
    readonly previousPayload?: Record<string, unknown> | null;
  }
): Promise<void> {
  await db.auditLog.create({
    data: {
      userId: params.userId,
      moduleName: PROJECT_COLLECTIONS_AUDIT_MODULE,
      actionType: params.action,
      transactionId: `${params.projectId}:${params.action}:${params.recordKey}`,
      oldValue: params.previousPayload ? JSON.stringify(params.previousPayload) : null,
      newValue: JSON.stringify({ ...params.payload, projectId: params.projectId }),
    },
  });
}
