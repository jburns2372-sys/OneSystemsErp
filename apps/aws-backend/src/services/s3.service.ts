import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { put as vercelBlobPut, get as vercelBlobGet } from '@vercel/blob';

const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
  },
});

const BUCKET_NAME = process.env.S3_BUCKET_NAME || 'onesystemserp-storage';

function usePrivateVercelBlobFallback(): boolean {
  const hasAws = Boolean((process.env.AWS_ACCESS_KEY_ID || '').trim() && (process.env.AWS_SECRET_ACCESS_KEY || '').trim());
  const hasBlob = Boolean((process.env.BLOB_READ_WRITE_TOKEN || '').trim());
  return !hasAws && hasBlob;
}

function privateBlobPath(key: string): string {
  const ns = (process.env.UBOQ_VAULT_ENV_NAMESPACE || 'preview-p9-recovered').trim().replace(/^\/+|\/+$/g, '');
  const cleanKey = key.replace(/^\/+/, '');
  return `${ns}/attachments/${cleanKey}`;
}

export async function generateUploadUrl(key: string, contentType: string): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    ContentType: contentType,
  });

  return getSignedUrl(s3Client, command, { expiresIn: 3600 });
}

export async function generateDownloadUrl(key: string): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  return getSignedUrl(s3Client, command, { expiresIn: 3600 });
}

export async function downloadPrivateAttachmentIfBlob(key: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!usePrivateVercelBlobFallback()) return null;
  const res = await vercelBlobGet(privateBlobPath(key), {
    access: 'private',
    useCache: false,
    token: process.env.BLOB_READ_WRITE_TOKEN!.trim(),
  });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  const chunks: Buffer[] = [];
  const reader = res.stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(Buffer.from(value));
  }
  return {
    buffer: Buffer.concat(chunks),
    contentType: res.blob.contentType || 'application/octet-stream',
  };
}

export async function uploadFileToS3(buffer: Buffer, key: string, contentType: string): Promise<string> {
  if (usePrivateVercelBlobFallback()) {
    await vercelBlobPut(privateBlobPath(key), buffer, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: contentType || 'application/octet-stream',
      token: process.env.BLOB_READ_WRITE_TOKEN!.trim(),
    });
    return key;
  }

  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    Body: buffer,
    ContentType: contentType,
  });

  await s3Client.send(command);
  return key;
}
