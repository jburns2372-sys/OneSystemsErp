import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { applyProjectRlsSessionVars, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';
import { evaluateDocumentAccessPolicy } from '@/lib/uboq/security/document-access-policy';

interface LinkedTransactionDocumentsProps {
  projectId: string;
  title?: string;
  /** Matches against metadataJson.traceability.transactionRef or fileName (case-insensitive substring) */
  matchTerms?: string[];
  /** Matches against metadataJson.traceability.moduleName (case-insensitive substring) */
  moduleKeywords?: string[];
  /** Optional fallback documentRole allowlist */
  documentRoles?: string[];
}

/**
 * Section 62.2 Direct Transaction-Level Vault Document Panel.
 * Queries encrypted UboqSourceDocument records under signed FORCE RLS and filters
 * strictly via Section 62.4.4 evaluateDocumentAccessPolicy (zero raw storageUri exposure).
 */
export default async function LinkedTransactionDocuments({
  projectId,
  title = 'Linked Supporting Documents (Private Vault)',
  matchTerms = [],
  moduleKeywords = [],
  documentRoles = [],
}: LinkedTransactionDocumentsProps) {
  const actor = await verifyOperationalSession();
  if (!actor || !projectId) return null;

  // Enforce DB DOCUMENTS.canView & DOCUMENTS.canDownloadAttachment RolePermissions (S62-M03)
  let canViewVaultPerm = false;
  let canDownloadVaultPerm = false;
  try {
    await requireProjectDocumentPermission(actor.role, 'canView');
    canViewVaultPerm = true;
  } catch {
    canViewVaultPerm = false;
  }
  if (!canViewVaultPerm) return null;
  try {
    await requireProjectDocumentPermission(actor.role, 'canDownloadAttachment');
    canDownloadVaultPerm = true;
  } catch {
    canDownloadVaultPerm = false;
  }

  let docs: Array<{
    id: string;
    fileName: string;
    documentRole: string;
    byteSize: number;
    sha256Hash: string;
    metadataJson: unknown;
    createdAt: Date;
  }> = [];

  try {
    docs = await withUboqRlsContext(
      { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
      () =>
        prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId,
            userId: actor.userId,
            sessionVersion: actor.sessionVersion,
          });
          return tx.uboqSourceDocument.findMany({
            where: { projectId },
            select: {
              id: true,
              fileName: true,
              documentRole: true,
              byteSize: true,
              sha256Hash: true,
              metadataJson: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          });
        })
    );
  } catch {
    return null;
  }

  const normTerms = matchTerms.map((t) => t.trim().toUpperCase()).filter(Boolean);
  const normMods = moduleKeywords.map((m) => m.trim().toUpperCase()).filter(Boolean);
  const normRoles = new Set(documentRoles.map((r) => r.trim().toUpperCase()).filter(Boolean));

  const matched = docs
    .filter((d) => !String(d.documentRole || '').includes(':REVIEW_REVISION:'))
    .filter((d) => {
      const m = d.metadataJson && typeof d.metadataJson === 'object' ? (d.metadataJson as Record<string, unknown>) : null;
      const trace = m?.traceability && typeof m.traceability === 'object' ? (m.traceability as Record<string, unknown>) : null;
      const txRef = String(trace?.transactionRef || '').toUpperCase();
      const modName = String(trace?.moduleName || '').toUpperCase();
      const fname = String(d.fileName || '').toUpperCase();
      const role = String(d.documentRole || '').toUpperCase();

      const termHit = normTerms.length > 0 && normTerms.some((t) => txRef.includes(t) || fname.includes(t));
      const modHit = normMods.length > 0 && normMods.some((k) => modName.includes(k));
      const roleHit = normRoles.size > 0 && normRoles.has(role);
      return termHit || modHit || roleHit;
    })
    .map((d) => {
      const viewDecision = evaluateDocumentAccessPolicy(actor.role, d, 'VIEW');
      if (!viewDecision.allowed) return null;
      const dlDecision = evaluateDocumentAccessPolicy(actor.role, d, 'DOWNLOAD');
      const m = d.metadataJson && typeof d.metadataJson === 'object' ? (d.metadataJson as Record<string, unknown>) : null;
      const trace = m?.traceability && typeof m.traceability === 'object' ? (m.traceability as Record<string, unknown>) : null;
      return {
        id: d.id,
        fileName: d.fileName,
        documentRole: d.documentRole,
        byteSize: d.byteSize,
        sha12: d.sha256Hash.slice(0, 12),
        documentRef: typeof trace?.documentRef === 'string' ? trace.documentRef : null,
        transactionRef: typeof trace?.transactionRef === 'string' ? trace.transactionRef : null,
        revisionLabel: typeof trace?.revisionLabel === 'string' ? trace.revisionLabel : 'Rev 1.0',
        canDownload: canDownloadVaultPerm && dlDecision.allowed,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return (
    <section
      data-testid="linked-transaction-documents"
      style={{
        marginTop: '22px',
        padding: '18px 20px',
        backgroundColor: 'var(--bg-secondary)',
        borderRadius: '12px',
        border: '1px solid var(--glass-border)',
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        overflowX: 'hidden',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px', maxWidth: '100%', minWidth: 0 }}>
        <div style={{ minWidth: 0, maxWidth: '100%', flex: '1 1 100%' }}>
          <h3 style={{ margin: 0, fontSize: '0.98rem', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
            {title} ({matched.length})
          </h3>
          <p style={{ margin: '3px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
            Encrypted private-vault documents linked directly to this record under role &amp; project access control.
          </p>
        </div>
        <Link
          href={`/projects/${encodeURIComponent(projectId)}/documents`}
          style={{ fontSize: '0.82rem', color: '#38bdf8', textDecoration: 'none', fontWeight: 600, overflowWrap: 'anywhere' }}
        >
          Open Full Project Vault &rarr;
        </Link>
      </div>

      {matched.length === 0 ? (
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
          No authorized supporting documents are linked to this record for your current role.
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', minWidth: 0 }}>
          {matched.map((d) => (
            <div
              key={d.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: 'rgba(15,23,42,0.45)',
                border: '1px solid rgba(148,163,184,0.18)',
                boxSizing: 'border-box',
                width: '100%',
                minWidth: 0,
              }}
            >
              <div style={{ minWidth: 0, maxWidth: '100%', flex: '1 1 100%', overflow: 'hidden' }}>
                <div style={{ fontWeight: 600, fontSize: '0.86rem', color: 'var(--text-primary)', overflowWrap: 'anywhere', wordBreak: 'break-all' }}>
                  {d.fileName}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                  {d.documentRef ? `${d.documentRef} · ` : ''}
                  {d.documentRole} · {d.revisionLabel} · {(d.byteSize / 1024).toFixed(1)} KB · SHA {d.sha12}&hellip;
                  {d.transactionRef ? ` · ${d.transactionRef}` : ''}
                </div>
              </div>
              {d.canDownload ? (
                <a
                  href={`/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(d.id)}/download`}
                  data-testid={`tx-doc-download-${d.id}`}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--accent-color)',
                    color: 'var(--accent-color)',
                    textDecoration: 'none',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                  }}
                >
                  Download
                </a>
              ) : (
                <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', padding: '5px 10px', border: '1px solid var(--glass-border)', borderRadius: '6px' }}>
                  View Only
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
