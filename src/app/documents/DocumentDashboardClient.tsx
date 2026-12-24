'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  ErpDetailDrawer,
  ErpActionMenu,
  formatDateManila,
  type ErpColumn,
  type ErpTabItem,
} from '@/components/erp';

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

type DocTab = 'OVERVIEW' | 'ALL' | 'BY_PROJECT' | 'BY_MODULE' | 'VERIFICATION' | 'ARCHIVE';

export default function DocumentDashboardClient({
  initialDocs,
  projects,
  activeProjectId,
  canViewVault = true,
  canUploadVault = true,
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
  const [activeTab, setActiveTab] = useState<DocTab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedDoc, setSelectedDoc] = useState<UnifiedDocumentItem | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const categories = useMemo(() => Array.from(new Set(initialDocs.map((d) => d.category))).sort(), [initialDocs]);
  const modules = useMemo(
    () => Array.from(new Set(initialDocs.map((d) => d.moduleName || d.category))).sort(),
    [initialDocs]
  );

  const stats = useMemo(() => {
    const vaultCount = initialDocs.filter((d) => d.source === 'VAULT').length;
    const verifiedCount = initialDocs.filter((d) => d.isImmutable || Boolean(d.sha256Prefix)).length;
    const archivedCount = initialDocs.filter((d) => /SUPERSEDED|ARCHIVE|REVISION/i.test(`${d.revisionLabel || ''} ${d.category}`)).length;
    return { vaultCount, verifiedCount, archivedCount };
  }, [initialDocs]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialDocs.filter((d) => {
      if (activeTab === 'ARCHIVE' && !/SUPERSEDED|ARCHIVE|REVISION/i.test(`${d.revisionLabel || ''} ${d.category}`)) return false;
      if (activeTab === 'VERIFICATION' && !d.sha256Prefix) return false;
      if (projectFilter !== 'ALL' && d.projectId !== projectFilter) return false;
      if (categoryFilter !== 'ALL' && d.category !== categoryFilter) return false;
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
  }, [initialDocs, activeTab, projectFilter, categoryFilter, search]);

  const formatSize = (bytes: number | null) => {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  };

  const uploadTargetProjectId =
    activeProjectId || (projectFilter !== 'ALL' ? projectFilter : projects[0]?.id || null);

  const cols: ErpColumn<UnifiedDocumentItem>[] = [
    {
      key: 'title',
      label: 'Document Title / Filename',
      sortable: true,
      render: (d) => (
        <div>
          <strong style={{ color: '#f8fafc' }}>{d.title}</strong>
          {d.documentRef && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Ref: {d.documentRef}</div>}
        </div>
      ),
    },
    { key: 'projectName', label: 'Project', sortable: true, render: (d) => d.projectName },
    { key: 'category', label: 'Category / Type', sortable: true, render: (d) => d.category.replace(/_/g, ' ') },
    { key: 'moduleName', label: 'Module / Tx Ref', render: (d) => d.transactionRef || d.moduleName || '—' },
    { key: 'revisionLabel', label: 'Rev', align: 'center', render: (d) => d.revisionLabel || 'R0' },
    { key: 'createdAt', label: 'Uploaded', sortable: true, sortValue: (d) => new Date(d.createdAt).getTime(), render: (d) => formatDateManila(d.createdAt) },
    {
      key: 'status',
      label: 'Integrity',
      render: (d) => (
        <ErpStatusBadge label={d.sha256Prefix ? 'VAULT VERIFIED' : 'STORED'} tone={d.sha256Prefix ? 'success' : 'info'} size="xs" />
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (d) => (
        <div style={{ display: 'inline-flex', gap: '6px', justifyContent: 'flex-end', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
          <button type="button" className="erp-btn erp-btn-secondary erp-btn-xs" onClick={() => setSelectedDoc(d)}>
            Open
          </button>
          <ErpActionMenu
            iconOnly
            label="More document actions"
            items={[
              {
                id: 'details',
                label: 'View Metadata & Checksum',
                onClick: () => setSelectedDoc(d),
              },
              ...(d.canDownload !== false
                ? [{ id: 'download', label: 'Download Verified File', href: d.downloadUrl }]
                : []),
              ...(d.projectVaultUrl
                ? [{ id: 'vault', label: 'Open Project Vault', href: d.projectVaultUrl }]
                : []),
            ]}
          />
        </div>
      ),
    },
  ];

  const tabs: ErpTabItem[] = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'ALL', label: 'All Documents', badge: initialDocs.length },
    { id: 'BY_PROJECT', label: 'By Project', badge: projects.length },
    { id: 'BY_MODULE', label: 'By Module', badge: modules.length },
    { id: 'VERIFICATION', label: 'Verification', badge: stats.verifiedCount },
    { id: 'ARCHIVE', label: 'Archive', badge: stats.archivedCount },
  ];

  return (
    <ErpModuleShell
      title="Document Management Center"
      subtitle="Centralized encrypted private vault preserving document references, checksums, revisions, and bidirectional transaction links. Storage URLs and secrets are never exposed."
      scopeLabel={activeProjectId ? projects.find((p) => p.id === activeProjectId)?.name || 'Selected Project' : `All Authorized Projects (${projects.length})`}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Documents' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as DocTab)}
      testId="documents-command-center"
      actions={
        canUploadVault && uploadTargetProjectId ? (
          <Link href={`/projects/${uploadTargetProjectId}/documents`} className="erp-btn erp-btn-primary erp-btn-sm">
            + Upload to Project Vault
          </Link>
        ) : undefined
      }
    >
      {!canViewVault && (
        <div className="erp-alert erp-alert-warning">
          Encrypted vault access is restricted for your current role.
        </div>
      )}

      <ErpKpiStrip
        items={[
          { label: 'Authorized Documents', value: initialDocs.length, sublabel: `${stats.vaultCount} encrypted vault record(s)`, accent: 'cyan' },
          { label: 'Authorized Projects', value: projects.length, accent: 'blue' },
          { label: 'Document Categories', value: categories.length, accent: 'purple' },
          { label: 'Checksum Verified', value: stats.verifiedCount, sublabel: 'SHA-256 recorded in vault', accent: 'green' },
          { label: 'Superseded / Archived', value: stats.archivedCount, sublabel: 'Historical revisions retained', accent: 'neutral' },
        ]}
      />

      {activeTab === 'BY_PROJECT' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '12px' }}>
          {projects.map((p) => {
            const pDocs = initialDocs.filter((d) => d.projectId === p.id);
            return (
              <div key={p.id} className="erp-card">
                <div className="erp-card-header">
                  <h3 className="erp-section-title">{p.name}</h3>
                  <ErpStatusBadge label={`${pDocs.length} DOCS`} tone="info" size="xs" />
                </div>
                <p className="erp-empty-inline">Click to filter all vault documents or open project intake.</p>
                <div className="erp-quick-actions">
                  <button type="button" className="erp-btn erp-btn-secondary erp-btn-xs" onClick={() => { setProjectFilter(p.id); setActiveTab('ALL'); }}>
                    Filter Register
                  </button>
                  <Link href={`/projects/${p.id}/documents`} className="erp-btn erp-btn-primary erp-btn-xs">
                    Open Vault Intake →
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      ) : activeTab === 'BY_MODULE' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: '12px' }}>
          {modules.map((m) => {
            const cnt = initialDocs.filter((d) => (d.moduleName || d.category) === m).length;
            return (
              <div key={m} className="erp-card">
                <div className="erp-card-header">
                  <strong style={{ fontSize: '0.88rem' }}>{m.replace(/_/g, ' ')}</strong>
                  <ErpStatusBadge label={String(cnt)} tone="neutral" size="xs" />
                </div>
                <button type="button" className="erp-btn erp-btn-ghost erp-btn-xs" onClick={() => { setSearch(m); setActiveTab('ALL'); }}>
                  View Documents →
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search filename, ref, module, or transaction…"
            filters={[
              {
                id: 'project',
                label: 'Filter project',
                value: projectFilter,
                onChange: setProjectFilter,
                options: [
                  { value: 'ALL', label: `All Projects (${projects.length})` },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ],
              },
              {
                id: 'category',
                label: 'Filter category',
                value: categoryFilter,
                onChange: setCategoryFilter,
                options: [
                  { value: 'ALL', label: `All Categories (${categories.length})` },
                  ...categories.map((c) => ({ value: c, label: c.replace(/_/g, ' ') })),
                ],
              },
            ]}
            resultCount={`${filteredDocs.length} document(s)`}
            onReset={() => { setSearch(''); setProjectFilter('ALL'); setCategoryFilter('ALL'); }}
          />
          <ErpDataTable
            columns={cols}
            rows={filteredDocs}
            onRowClick={(d) => setSelectedDoc(d)}
            emptyMessage="No authorized documents match the current filters."
            testId="documents-master-table"
          />
        </>
      )}

      <ErpDetailDrawer
        open={Boolean(selectedDoc)}
        title={selectedDoc?.title || ''}
        subtitle={selectedDoc ? `${selectedDoc.projectName} · ${selectedDoc.category.replace(/_/g, ' ')}` : ''}
        onClose={() => { setSelectedDoc(null); setShowPreview(false); }}
        headerActions={
          selectedDoc && selectedDoc.canDownload !== false && (
            <a href={selectedDoc.downloadUrl} className="erp-btn erp-btn-primary erp-btn-xs">
              Download
            </a>
          )
        }
        testId="document-detail-drawer"
      >
        {selectedDoc && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '0.83rem' }}>
              <div><span style={{ color: 'var(--text-secondary)' }}>Uploaded By:</span> <strong>{selectedDoc.uploaderName}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Upload Date:</span> <strong>{formatDateManila(selectedDoc.createdAt, true)}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>File Size:</span> <strong>{formatSize(selectedDoc.fileSize)}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Revision:</span> <strong>{selectedDoc.revisionLabel || 'R0'}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Module:</span> <strong>{selectedDoc.moduleName || '—'}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Transaction Ref:</span> <strong>{selectedDoc.transactionRef || '—'}</strong></div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {selectedDoc.projectVaultUrl && (
                <Link href={selectedDoc.projectVaultUrl} className="erp-btn erp-btn-secondary erp-btn-sm">
                  Open in Project Vault →
                </Link>
              )}
              {selectedDoc.canDownload !== false && /\.(png|jpe?g|webp|pdf)$/i.test(selectedDoc.title) && (
                <button
                  type="button"
                  className="erp-btn erp-btn-primary erp-btn-sm"
                  data-testid="btn-toggle-doc-preview"
                  onClick={() => setShowPreview((v) => !v)}
                >
                  {showPreview ? 'Hide Preview' : 'Toggle In-App Preview'}
                </button>
              )}
            </div>

            {showPreview && selectedDoc.canDownload !== false && (
              <div className="erp-card" style={{ padding: '10px' }} data-testid="doc-inline-preview">
                {/\.(png|jpe?g|webp)$/i.test(selectedDoc.title) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selectedDoc.downloadUrl}
                    alt={selectedDoc.title}
                    style={{ maxWidth: '100%', maxHeight: '420px', objectFit: 'contain', borderRadius: '6px' }}
                  />
                ) : (
                  <iframe
                    src={selectedDoc.downloadUrl}
                    title={selectedDoc.title}
                    style={{ width: '100%', height: '420px', border: '1px solid var(--glass-border)', borderRadius: '6px', background: '#0f172a' }}
                  />
                )}
              </div>
            )}

            <details className="erp-card" style={{ padding: '12px' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem', color: '#67e8f9' }}>
                Technical Provenance &amp; Integrity Details
              </summary>
              <div style={{ marginTop: '10px', fontSize: '0.78rem', color: '#94a3b8', display: 'grid', gap: '4px' }}>
                <div>Document ID: <code>{selectedDoc.id}</code></div>
                <div>Storage Source: <code>{selectedDoc.source === 'VAULT' ? 'Encrypted Private Vault' : 'Legacy Record'}</code></div>
                <div>SHA-256 Prefix: <code>{selectedDoc.sha256Prefix || 'N/A'}</code></div>
                <div>Immutable Lock: <code>{selectedDoc.isImmutable ? 'YES' : 'NO'}</code></div>
                <div style={{ color: '#64748b' }}>Private storage URLs and encryption keys are never exposed to the browser.</div>
              </div>
            </details>
          </>
        )}
      </ErpDetailDrawer>
    </ErpModuleShell>
  );
}
