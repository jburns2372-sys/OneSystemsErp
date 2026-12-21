import styles from '../page.module.css';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { getAllDocuments } from '@/app/actions/documentActions';
import { prisma } from '@/lib/prisma';
import { listAuthorizedProjectsBasic } from '@/lib/uboq/project-discovery';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';
import { evaluateDocumentAccessPolicy } from '@/lib/uboq/security/document-access-policy';
import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';
import DocumentDashboardClient, { type UnifiedDocumentItem } from './DocumentDashboardClient';

export const dynamic = 'force-dynamic';

export default async function DocumentsPage() {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');

  const cookieStore = await cookies();
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const discovered = await listAuthorizedProjectsBasic(
    prisma,
    { userId: actor.userId, sessionVersion: actor.sessionVersion },
    { fallbackActiveProjectId: activeProjectId, orderByName: true }
  );
  const projects = discovered.projects.map((p) => ({
    id: p.id,
    name: p.name,
  }));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const isGuest = String(actor.role || '').toUpperCase() === 'GUEST_USER';

  let canViewVault = false;
  let canDownloadVault = false;
  let canUploadVault = false;
  try {
    await requireProjectDocumentPermission(actor.role, 'canView');
    canViewVault = true;
  } catch {
    canViewVault = false;
  }
  if (canViewVault) {
    try {
      await requireProjectDocumentPermission(actor.role, 'canDownloadAttachment');
      canDownloadVault = true;
    } catch {
      canDownloadVault = false;
    }
    try {
      await requireProjectDocumentPermission(actor.role, 'canUploadAttachment');
      canUploadVault = true;
    } catch {
      canUploadVault = false;
    }
  }

  let vaultDocs: UnifiedDocumentItem[] = [];
  if (canViewVault && projects.length > 0) {
    const { items } = await runAcrossAuthorizedProjectScope(async (pid) => {
      return prisma.$transaction(async (tx) => {
        await applyProjectRlsSessionVars(tx, {
          projectId: pid,
          userId: actor.userId,
          sessionVersion: actor.sessionVersion,
        });
        return tx.uboqSourceDocument.findMany({
          where: { projectId: pid },
          select: {
            id: true,
            projectId: true,
            fileName: true,
            documentRole: true,
            byteSize: true,
            sha256Hash: true,
            isLockedImmutable: true,
            createdAt: true,
            metadataJson: true,
            uploadedById: true,
          },
          orderBy: { createdAt: 'desc' },
        });
      });
    }, activeProjectId);

    const uploaderIds = Array.from(new Set(items.map((d) => d.uploadedById).filter(Boolean)));
    const uploaderNameMap = new Map<string, string>();
    if (uploaderIds.length > 0) {
      try {
        const users = await prisma.user.findMany({
          where: { id: { in: uploaderIds } },
          select: { id: true, name: true },
        });
        for (const u of users) {
          if (u.name) uploaderNameMap.set(u.id, u.name);
        }
      } catch {
        // Fallback to uploaderId if User lookup is restricted
      }
    }

    vaultDocs = items
      .filter((d) => !String(d.documentRole || '').includes(':REVIEW_REVISION:'))
      .filter((d) => evaluateDocumentAccessPolicy(actor.role, d, 'VIEW').allowed)
      .map((d) => {
        const meta =
          d.metadataJson && typeof d.metadataJson === 'object'
            ? (d.metadataJson as Record<string, unknown>)
            : null;
        const trace =
          meta?.traceability && typeof meta.traceability === 'object'
            ? (meta.traceability as Record<string, unknown>)
            : null;
        const proj = projectMap.get(d.projectId);
        const dlAllowed = canDownloadVault && evaluateDocumentAccessPolicy(actor.role, d, 'DOWNLOAD').allowed;
        return {
          id: d.id,
          source: 'VAULT',
          projectId: d.projectId,
          projectName: proj?.name || d.projectId,
          title: d.fileName,
          category: d.documentRole,
          fileSize: d.byteSize,
          sha256Prefix: d.sha256Hash.slice(0, 12),
          downloadUrl: `/api/projects/${encodeURIComponent(d.projectId)}/documents/${encodeURIComponent(d.id)}/download`,
          projectVaultUrl: `/projects/${encodeURIComponent(d.projectId)}/documents`,
          uploaderName: uploaderNameMap.get(d.uploadedById) || d.uploadedById || 'Authorized Project Actor',
          createdAt: d.createdAt.toISOString(),
          isImmutable: d.isLockedImmutable !== false,
          documentRef: typeof trace?.documentRef === 'string' ? trace.documentRef : null,
          moduleName: typeof trace?.moduleName === 'string' ? trace.moduleName : null,
          transactionRef: typeof trace?.transactionRef === 'string' ? trace.transactionRef : null,
          revisionLabel: typeof trace?.revisionLabel === 'string' ? trace.revisionLabel : 'Rev 1.0',
          canDownload: dlAllowed,
        };
      });
  }

  let legacyDocs: UnifiedDocumentItem[] = [];
  try {
    const rawLegacy = await getAllDocuments();
    if (Array.isArray(rawLegacy)) {
      const activeConcrete =
        activeProjectId && !isConsolidatedScopeValue(activeProjectId) ? activeProjectId : null;
      legacyDocs = rawLegacy
        .filter((d: any) => !activeConcrete || d.projectId === activeConcrete)
        .map((d: any) => ({
          id: d.id,
          source: 'LEGACY' as const,
          projectId: d.projectId || null,
          projectName: d.project?.name || (d.projectId ? projectMap.get(d.projectId)?.name || d.projectId : 'Company-Wide'),
          title: d.title,
          category: d.category || 'OTHER',
          fileSize: d.fileSize ?? null,
          sha256Prefix: null,
          downloadUrl: d.fileUrl,
          projectVaultUrl: d.projectId ? `/projects/${encodeURIComponent(d.projectId)}/documents` : null,
          uploaderName: d.uploader?.name || 'System Generated',
          createdAt: new Date(d.createdAt).toISOString(),
          isImmutable: false,
          documentRef: null,
          moduleName: null,
          transactionRef: null,
          revisionLabel: null,
        }));
    }
  } catch {
    legacyDocs = [];
  }

  const unifiedDocs = [...vaultDocs, ...legacyDocs].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const concreteActiveProjectId =
    activeProjectId && !isConsolidatedScopeValue(activeProjectId) && projectMap.has(activeProjectId)
      ? activeProjectId
      : projects.length === 1
        ? projects[0].id
        : null;

  return (
    <div className={styles.pageContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>Centralized Documents</h1>
          <p>
            Encrypted private-vault project register and authorized supporting documents across your active scope.
          </p>
        </div>
      </header>

      <DocumentDashboardClient
        initialDocs={unifiedDocs}
        projects={projects}
        activeProjectId={concreteActiveProjectId}
        isReadOnly={isGuest}
        canViewVault={canViewVault}
        canDownloadVault={canDownloadVault}
        canUploadVault={canUploadVault}
        actorRole={actor.role}
      />
    </div>
  );
}
