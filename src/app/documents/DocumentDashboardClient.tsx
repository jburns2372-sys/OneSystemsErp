'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { deleteDocument } from '@/app/actions/documentActions';

export type UnifiedDocumentItem = {
  id: string;
  source: 'VAULT' | 'LEGACY';
  projectId: string | null;
  projectName: string;
  title: string;
  category: string;
  fileSize: number | null;
  sha256Prefix: string | null;
  downloadUrl: string;
  projectVaultUrl: string | null;
  uploaderName: string;
  createdAt: string;
  isImmutable: boolean;
  documentRef: string | null;
  moduleName: string | null;
  transactionRef: string | null;
  revisionLabel: string | null;
  canDownload?: boolean;
};

export default function DocumentDashboardClient({
  initialDocs,
  projects,
  activeProjectId,
  isReadOnly = false,
  canViewVault = true,
  canDownloadVault = true,
  canUploadVault = true,
  actorRole = '',
}: {
  initialDocs: UnifiedDocumentItem[];
  projects: Array<{ id: string; name: string; contractNumber?: string | null }>;
  activeProjectId?: string | null;
  isReadOnly?: boolean;
  canViewVault?: boolean;
  canDownloadVault?: boolean;
  canUploadVault?: boolean;
  actorRole?: string;
}) {
  const [docs, setDocs] = useState<UnifiedDocumentItem[]>(initialDocs);
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [notice, setNotice] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    if (isReadOnly) return;
    if (confirm('Are you sure you want to delete this legacy document?')) {
      startTransition(async () => {
        try {
          await deleteDocument(id);
          setDocs((prev) => prev.filter((d) => d.id !== id));
          setNotice('Document deleted.');
        } catch (err: any) {
          setNotice(err?.message || 'Failed to delete document.');
        }
      });
    }
  };

  const categories = Array.from(new Set(docs.map((d) => d.category))).sort();

  const filteredDocs = docs.filter((d) => {
    if (projectFilter !== 'ALL' && d.projectId !== projectFilter) return false;
    if (categoryFilter !== 'ALL' && d.category !== categoryFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      d.title.toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q) ||
      d.projectName.toLowerCase().includes(q) ||
      (d.documentRef || '').toLowerCase().includes(q) ||
      (d.moduleName || '').toLowerCase().includes(q) ||
      (d.transactionRef || '').toLowerCase().includes(q)
    );
  });

  const formatSize = (bytes: number | null) => {
    if (!bytes) return 'Unknown';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  };

  const uploadTargetProjectId =
    activeProjectId || (projectFilter !== 'ALL' ? projectFilter : projects[0]?.id || null);

  return (
    <div style={{ padding: '20px', color: 'var(--text-primary)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            aria-label="Search documents"
            placeholder="Search filename, ref, module, or transaction..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', width: '310px' }}
          />
          {projects.length > 1 && (
            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            >
              <option value="ALL">All Authorized Projects ({projects.length})</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
          >
            <option value="ALL">All Categories ({docs.length})</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            Showing {filteredDocs.length} of {docs.length} document{docs.length === 1 ? '' : 's'}
          </span>
          {!isReadOnly && canUploadVault && uploadTargetProjectId && (
            <Link
              href={`/projects/${encodeURIComponent(uploadTargetProjectId)}/documents`}
              style={{ padding: '10px 18px', backgroundColor: 'var(--accent-color)', color: '#000', borderRadius: '8px', textDecoration: 'none', fontWeight: 'bold', fontSize: '0.88rem' }}
            >
              + Upload to Project Vault
            </Link>
          )}
        </div>
      </div>

      {!canViewVault && (
        <div role="status" style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.45)', backgroundColor: 'rgba(245,158,11,0.12)', color: '#fde68a', fontSize: '0.88rem' }}>
          Private project document vault access is restricted for role <strong>{actorRole || 'current role'}</strong> under the active <code>DOCUMENTS</code> RolePermission matrix.
        </div>
      )}

      {canViewVault && !canDownloadVault && (
        <div role="status" style={{ marginBottom: '14px', padding: '10px 14px', borderRadius: '8px', border: '1px solid rgba(56,189,248,0.35)', backgroundColor: 'rgba(56,189,248,0.1)', color: '#bae6fd', fontSize: '0.85rem' }}>
          View-only vault register: role <strong>{actorRole}</strong> holds <code>DOCUMENTS.canView</code> without <code>canDownloadAttachment</code>.
        </div>
      )}

      {notice && (
        <div role="status" style={{ marginBottom: '14px', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--glass-border)', backgroundColor: 'rgba(56,189,248,0.12)', color: 'var(--text-primary)' }}>
          {notice}
        </div>
      )}

      <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--glass-border)', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
          <thead>
            <tr style={{ backgroundColor: 'rgba(255,255,255,0.05)', borderBottom: '1px solid var(--glass-border)' }}>
              <th style={{ padding: '13px 14px' }}>Document &amp; Reference</th>
              <th style={{ padding: '13px 14px' }}>Project</th>
              <th style={{ padding: '13px 14px' }}>Category &amp; Module</th>
              <th style={{ padding: '13px 14px' }}>Size / Integrity</th>
              <th style={{ padding: '13px 14px' }}>Uploaded</th>
              <th style={{ padding: '13px 14px', textAlign: 'center' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredDocs.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '30px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No documents match the current scope or filter.
                </td>
              </tr>
            ) : (
              filteredDocs.map((doc) => (
                <tr key={`${doc.source}-${doc.id}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                  <td style={{ padding: '12px 14px' }}>
                    <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                      {doc.title}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      {doc.documentRef ? `Ref: ${doc.documentRef}` : `ID: ${doc.id.slice(0, 12)}`}
                      {doc.revisionLabel ? ` · ${doc.revisionLabel}` : ''}
                      {doc.transactionRef ? ` · Tx: ${doc.transactionRef}` : ''}
                    </div>
                  </td>
                  <td style={{ padding: '12px 14px', color: 'var(--text-primary)' }}>
                    {doc.projectVaultUrl ? (
                      <Link href={doc.projectVaultUrl} style={{ color: '#7dd3fc', textDecoration: 'none', fontWeight: 600 }}>
                        {doc.projectName}
                      </Link>
                    ) : (
                      doc.projectName
                    )}
                  </td>
                  <td style={{ padding: '12px 14px' }}>
                    <span style={{ display: 'inline-block', padding: '3px 8px', backgroundColor: 'rgba(0,240,255,0.1)', color: 'var(--accent-color)', borderRadius: '4px', fontSize: '0.78rem', fontWeight: 600 }}>
                      {doc.category}
                    </span>
                    {doc.moduleName && (
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                        Module: {doc.moduleName}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                    <div>{formatSize(doc.fileSize)}</div>
                    {doc.sha256Prefix && (
                      <div style={{ fontSize: '0.74rem', fontFamily: 'monospace' }}>
                        SHA {doc.sha256Prefix}…
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                    <div suppressHydrationWarning>{new Date(doc.createdAt).toLocaleDateString('en-US', { timeZone: 'Asia/Manila' })}</div>
                    <div style={{ fontSize: '0.76rem' }}>{doc.uploaderName}</div>
                  </td>
                  <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {((doc.source === 'LEGACY' && !isReadOnly) || (doc.source === 'VAULT' && (doc.canDownload ?? canDownloadVault))) ? (
                        <a
                          href={doc.downloadUrl}
                          style={{ padding: '6px 12px', backgroundColor: 'transparent', color: 'var(--accent-color)', border: '1px solid var(--accent-color)', borderRadius: '4px', textDecoration: 'none', fontSize: '0.82rem', fontWeight: 600 }}
                        >
                          Download
                        </a>
                      ) : (
                        <span
                          style={{ padding: '6px 10px', backgroundColor: 'rgba(148,163,184,0.12)', color: 'var(--text-secondary)', border: '1px solid var(--glass-border)', borderRadius: '4px', fontSize: '0.78rem' }}
                        >
                          View Only
                        </span>
                      )}
                      {doc.projectVaultUrl && (
                        <Link
                          href={doc.projectVaultUrl}
                          style={{ padding: '6px 10px', backgroundColor: 'transparent', color: 'var(--text-primary)', border: '1px solid var(--glass-border)', borderRadius: '4px', textDecoration: 'none', fontSize: '0.82rem' }}
                        >
                          Vault
                        </Link>
                      )}
                      {!isReadOnly && doc.source === 'LEGACY' && !doc.isImmutable && (
                        <button
                          type="button"
                          onClick={() => handleDelete(doc.id)}
                          disabled={isPending}
                          style={{ padding: '6px 10px', backgroundColor: 'transparent', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '4px', cursor: isPending ? 'not-allowed' : 'pointer', fontSize: '0.82rem' }}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
