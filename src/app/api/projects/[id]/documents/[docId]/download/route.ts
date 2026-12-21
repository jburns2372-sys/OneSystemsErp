import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertUboqStageAuthorization } from '@/lib/uboq/security/stage-rbac';
import { withUboqRlsContext, applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import { resolveUboqVaultStorageProvider } from '@/lib/uboq/storage/vault-storage';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';
import { evaluateDocumentAccessPolicy } from '@/lib/uboq/security/document-access-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function recordDocumentDownloadAudit(params: {
  userId: string;
  userRole: string;
  docId: string;
  projectId: string;
  actionType: 'DOCUMENT_DOWNLOADED' | 'DOCUMENT_DOWNLOAD_DENIED';
  remarks: string;
  details: Record<string, unknown>;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId,
        userRole: params.userRole,
        moduleName: 'DOCUMENTS',
        transactionId: params.docId,
        actionType: params.actionType,
        newValue: JSON.stringify({ projectId: params.projectId, ...params.details }),
        remarks: params.remarks,
      },
    });
  } catch {
    // Audit logging must not leak internal storage errors
  }
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string; docId: string }> }
) {
  const actor = await verifyOperationalSession();
  if (!actor) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  const { id: projectId, docId } = await context.params;

  try {
    return await withUboqRlsContext(
      { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId, projectId, capability: 'UBOQ_VIEW',
        });
        try {
          await requireProjectDocumentPermission(actor.role, 'canDownloadAttachment');
        } catch (permErr) {
          await recordDocumentDownloadAudit({
            userId: actor.userId,
            userRole: actor.role,
            docId,
            projectId,
            actionType: 'DOCUMENT_DOWNLOAD_DENIED',
            remarks: 'DOCUMENT_PERMISSION_DENIED: role lacks DOCUMENTS.canDownloadAttachment',
            details: { reason: 'DOCUMENT_PERMISSION_DENIED' },
          });
          throw permErr;
        }
        const doc = await prisma.$transaction(async tx => {
          await applyProjectRlsSessionVars(tx, {
            userId: actor.userId, projectId, sessionVersion: actor.sessionVersion,
          });
          return tx.uboqSourceDocument.findFirst({
            where: { id: docId, projectId },
            select: {
              id: true,
              fileName: true,
              documentRole: true,
              metadataJson: true,
              mimeType: true,
              storageUri: true,
              sha256Hash: true,
            },
          });
        });
        if (!doc) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });

        const policy = evaluateDocumentAccessPolicy(actor.role, doc, 'DOWNLOAD');
        if (!policy.allowed) {
          await recordDocumentDownloadAudit({
            userId: actor.userId,
            userRole: actor.role,
            docId: doc.id,
            projectId,
            actionType: 'DOCUMENT_DOWNLOAD_DENIED',
            remarks: `${policy.reason} (${policy.sensitivityClass})`,
            details: {
              fileName: doc.fileName,
              documentRole: doc.documentRole,
              sensitivityClass: policy.sensitivityClass,
              reason: policy.reason,
            },
          });
          return NextResponse.json(
            { error: 'ACCESS_DENIED', reason: policy.reason, sensitivityClass: policy.sensitivityClass },
            { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
          );
        }

        const object = await resolveUboqVaultStorageProvider().getAndVerify({
          storageUri: doc.storageUri,
          expectedProjectId: projectId,
          expectedSha256Hash: doc.sha256Hash,
        });

        await recordDocumentDownloadAudit({
          userId: actor.userId,
          userRole: actor.role,
          docId: doc.id,
          projectId,
          actionType: 'DOCUMENT_DOWNLOADED',
          remarks: `Authorized download (${policy.sensitivityClass})`,
          details: {
            fileName: doc.fileName,
            documentRole: doc.documentRole,
            sensitivityClass: policy.sensitivityClass,
            sha256Prefix: doc.sha256Hash.slice(0, 12),
          },
        });

        // No raw storage URL is exposed, and filenames cannot inject HTTP headers.
        const safeName = doc.fileName.replace(/[\r\n"\\/]/g, '_').slice(0, 180);
        return new NextResponse(new Uint8Array(object.buffer), {
          headers: {
            'Content-Type': doc.mimeType || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${safeName}"`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    const isDenied = /UNAUTHORIZED|FORBIDDEN|DENIED|PBAC|RBAC/i.test(code);
    if (isDenied) {
      await recordDocumentDownloadAudit({
        userId: actor.userId,
        userRole: actor.role,
        docId,
        projectId,
        actionType: 'DOCUMENT_DOWNLOAD_DENIED',
        remarks: code.slice(0, 200) || 'ACCESS_DENIED',
        details: { reason: 'STAGE_OR_ROLE_DENIED' },
      });
    }
    return NextResponse.json({ error: isDenied ? 'ACCESS_DENIED' : 'DOCUMENT_UNAVAILABLE' }, {
      status: isDenied ? 403 : 404,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
