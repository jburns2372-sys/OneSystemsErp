// @ts-nocheck
import { Router } from 'express';
import { backendPrisma } from '../lib/prismaRls';
import { assertBackendProjectAccess } from '../lib/uboq/backendResourceGuard';
import fs from 'fs';
import path from 'path';

const prisma = backendPrisma;
const router = Router();
const GLOBAL_ADMIN_ROLES = new Set(['SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS']);

const getUploadDirPath = () => path.join(process.cwd(), 'public', 'uploads', 'documents');

async function requireAuthenticatedUser(req: any) {
  const userId = String(req.user?.id || req.headers['x-user-session'] || '').trim();
  if (!userId) {
    throw Object.assign(new Error('UNAUTHORIZED: Authenticated actor session is required.'), { statusCode: 401 });
  }
  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true },
  });
  if (!dbUser || String(dbUser.status || '').toUpperCase() !== 'ACTIVE') {
    throw Object.assign(new Error('UNAUTHORIZED: Active user session required.'), { statusCode: 401 });
  }
  return {
    userId: dbUser.id,
    userRole: dbUser.role,
    isGlobalAdmin: GLOBAL_ADMIN_ROLES.has(String(dbUser.role || '').toUpperCase()),
  };
}

router.post('/uploadDocument', async (req, res) => {
  try {
    const actor = await requireAuthenticatedUser(req);

    if (process.env.VERCEL) {
      return res.status(501).json({
        success: false,
        error: 'SERVERLESS_LEGACY_UPLOAD_UNSUPPORTED',
        message:
          'Legacy base64 JSON document uploads are disabled on Vercel serverless runtime (4.5 MB body limit and ephemeral disk). Use the governed direct-to-Blob document intake endpoint.',
      });
    }

    const { fileName, fileContentBase64, fileType, fileSize, category, projectId } = req.body || {};
    if (!fileName || !fileContentBase64) {
      return res.status(400).json({ success: false, error: 'No file content provided.' });
    }
    if (projectId) {
      await assertBackendProjectAccess(prisma, actor.userId, actor.userRole, projectId);
    } else if (!actor.isGlobalAdmin) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN: Project scope is required for document upload.' });
    }

    const uploadDir = getUploadDirPath();
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const fileExtension = path.extname(fileName);
    const baseName = path.basename(fileName, fileExtension);
    const safeBaseName = baseName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const uniqueName = `${safeBaseName}_${Date.now()}${fileExtension}`;
    const filePath = path.join(uploadDir, uniqueName);

    const buffer = Buffer.from(fileContentBase64, 'base64');
    fs.writeFileSync(filePath, buffer);

    const fileUrl = `/uploads/documents/${uniqueName}`;

    await prisma.document.create({
      data: {
        title: fileName,
        category: category || 'OTHER',
        fileUrl,
        fileType: fileType || 'application/octet-stream',
        fileSize,
        projectId: projectId || null,
        uploaderId: actor.userId,
      },
    });

    res.json({ success: true, message: 'Document uploaded successfully!' });
  } catch (error: any) {
    console.error('Error uploading document:', error);
    const msg = error?.message || 'Upload failed';
    const status = error?.statusCode || (/UBOQ_PBAC|FORBIDDEN|DENIED/i.test(msg) ? 403 : 500);
    res.status(status).json({ success: false, error: msg });
  }
});

router.post('/getAllDocuments', async (req, res) => {
  try {
    const actor = await requireAuthenticatedUser(req);

    const whereClause = actor.isGlobalAdmin
      ? {}
      : {
          project: {
            OR: [
              { managerId: actor.userId },
              {
                userAssignments: {
                  some: { userId: actor.userId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
                },
              },
            ],
          },
        };

    const docs = await prisma.document.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      include: {
        uploader: { select: { name: true } },
        project: { select: { id: true, name: true } },
      },
    });
    res.json(docs);
  } catch (error: any) {
    console.error('Error fetching documents:', error);
    res.status(error?.statusCode || 500).json({ success: false, error: error.message });
  }
});

router.post('/deleteDocument', async (req, res) => {
  try {
    const actor = await requireAuthenticatedUser(req);
    const { id } = req.body || {};
    if (!id) {
      return res.status(400).json({ success: false, error: 'Document ID is required.' });
    }

    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    if (doc.projectId) {
      await assertBackendProjectAccess(prisma, actor.userId, actor.userRole, doc.projectId);
    }
    if (!actor.isGlobalAdmin && doc.uploaderId !== actor.userId) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN: Only the original uploader or a system administrator may delete this document.',
      });
    }

    try {
      if (doc.fileUrl.startsWith('/uploads/documents/')) {
        const filePath = path.join(process.cwd(), 'public', doc.fileUrl);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
    } catch (e) {
      console.error('Failed to delete physical file:', e);
    }

    await prisma.document.delete({ where: { id } });
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error deleting document:', error);
    const msg = error?.message || 'Delete failed';
    const status = error?.statusCode || (/UBOQ_PBAC|FORBIDDEN|DENIED/i.test(msg) ? 403 : 500);
    res.status(status).json({ success: false, error: msg });
  }
});

export default router;
