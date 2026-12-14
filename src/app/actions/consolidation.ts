'use server';
import { fetchAuthenticatedBackend } from '@/lib/backendAuth';
import { verifySession } from '@/lib/dal/auth';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import * as xlsx from 'xlsx';
import { put as putVercelBlob } from '@vercel/blob';
import { uploadToS3 } from '@/lib/s3';

const API_ROUTE_PREFIX = '/api/consolidation'; // The base route name for the AWS backend

// fetchWithAuth wrapper to handle session/project headers and backend response structure
async function fetchWithAuth(endpoint: string, options: RequestInit = {}) {
  const res = await fetchAuthenticatedBackend(
    endpoint,
    options,
    { defaultJsonContentType: Boolean(options.body && typeof options.body === 'string') }
  );

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Backend Error: ${res.status}: ${errorText}`);
  }
  const result = await res.json();
  if (result.success === false) {
    throw new Error(result.error || 'Unknown backend error');
  }
  return result;
}

// --- Original Exported Functions (now acting as proxies) ---

export async function autoConsolidateBOQ(projectId: string, force: boolean = false) {
  await fetchWithAuth(`${API_ROUTE_PREFIX}/${projectId}/auto-consolidate`, {
    method: 'POST',
    body: JSON.stringify({ force })
  });

  revalidatePath(`/projects/${projectId}`);
}

export async function uploadMasterMaterialsList(formData: FormData) {
  const projectId = String(formData.get('projectId') || '').trim();
  if (!projectId || !/^[a-zA-Z0-9_-]+$/.test(projectId)) {
    throw new Error('Invalid project identifier.');
  }
  const materialsFile = formData.get('materialsFile') as File | null;
  if (!materialsFile || materialsFile.size === 0) {
    throw new Error('No file uploaded');
  }

  const buffer = Buffer.from(await materialsFile.arrayBuffer());

  let blobUrl = '';
  // Prefer Vercel Blob when BLOB_READ_WRITE_TOKEN is configured; use AWS S3 ONLY when actual AWS keys are present.
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const blob = await putVercelBlob(`templates/${projectId}/master-materials-template.xlsx`, buffer, {
        access: 'public',
        addRandomSuffix: true,
        contentType: materialsFile.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      blobUrl = blob.url;
    } catch (blobErr: any) {
      console.warn('Vercel Blob upload failed during Master Materials upload; continuing with metadata reference:', blobErr?.message);
      blobUrl = `/uploads/templates/${projectId}/${Date.now()}-${materialsFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    }
  } else if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    try {
      const blob = await uploadToS3(`templates/${projectId}/master-materials-template.xlsx`, buffer, {
        contentType: materialsFile.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      blobUrl = blob.url;
    } catch (s3Err: any) {
      console.warn('S3 upload failed during Master Materials upload; continuing with metadata reference:', s3Err?.message);
      blobUrl = `/uploads/templates/${projectId}/${Date.now()}-${materialsFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    }
  } else {
    blobUrl = `/uploads/templates/${projectId}/${Date.now()}-${materialsFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  }

  const documentData = {
    title: 'Master Materials Template',
    fileUrl: blobUrl,
    fileType: materialsFile.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileSize: buffer.length
  };

  // Excel parsing and item consolidation logic remains in this Next.js Server Action
  // as it prepares the data (`parsedItems`) to be sent to the backend.
  const workbook = xlsx.read(buffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows = xlsx.utils.sheet_to_json<any[]>(sheet, { header: 1 });

  let headerRowIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row && Array.isArray(row) && row.some(cell => typeof cell === 'string' && (cell.toLowerCase().includes('description') || cell.toLowerCase().includes('item')))) {
      headerRowIndex = i;
      break;
    }
  }

  const groups = new Map<string, any>();
  let parentHeading = '';

  if (headerRowIndex !== -1) {
    const headers = rows[headerRowIndex].map(h => (h || '').toString().toLowerCase().trim());
    
    for (let i = headerRowIndex + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !Array.isArray(row) || row.length === 0) continue;
      
      let itemCode = '';
      let itemDesc = '';
      let unit = '';
      let quantity = 0;
      let unitCost = 0;
      let category = '';

      headers.forEach((header, colIndex) => {
        const cellValue = row[colIndex];
        if (cellValue === undefined || cellValue === null) return;
        
        if (header.includes('item no') || header.includes('item code') || header === 'code' || header === 'item') itemCode = cellValue.toString().trim();
        else if (header.includes('desc') || header.includes('material') || header.includes('scope')) itemDesc = cellValue.toString().trim();
        else if (header === 'unit' || header === 'uom') unit = cellValue.toString().trim();
        else if (header.includes('qty') || header.includes('quantity')) {
          quantity = parseFloat(cellValue.toString().replace(/,/g, ''));
        }
        else if (header.includes('unit cost') || header.includes('unit price') || header.includes('price') || header.includes('rate')) {
          unitCost = parseFloat(cellValue.toString().replace(/,/g, ''));
        }
        else if (header.includes('category') || header.includes('section') || header.includes('discipline')) category = cellValue.toString().trim();
      });

      if (itemDesc) {
        if (isNaN(quantity)) quantity = 0;
        if (isNaN(unitCost)) unitCost = 0;
        
        if (!quantity && !unitCost && !unit) {
          parentHeading = itemDesc;
          continue;
        }
        category = category || parentHeading;
        const finalUnit = unit.trim() || 'lot';
        const key = JSON.stringify([category,itemDesc,finalUnit,itemCode]);
        if (!groups.has(key)) {
          groups.set(key, {
            itemCodePrefix:itemCode,
            category,
            description:category && category !== itemDesc ? [category,itemDesc].join(' — ') : itemDesc,
            unit:finalUnit,quantity:0,totalCost:0,unitCost
          });
        }
        const group = groups.get(key)!;
        group.totalCost += quantity * unitCost;
        group.quantity += quantity;
        if (group.quantity>0) group.unitCost = group.totalCost/group.quantity;
      }
    }
  }

  if (groups.size === 0) {
    throw new Error('No valid material items found in the uploaded file.');
  }

  const parsedItems: any[] = [];
  let index = 1;

  for (const group of groups.values()) {
    const consolidatedCode = group.itemCodePrefix && group.itemCodePrefix.length <= 24
      ? group.itemCodePrefix
      : `C${index.toString().padStart(3, '0')}`;
    parsedItems.push({
      itemCode: consolidatedCode,
      category: group.category || group.itemCodePrefix,
      description: group.description,
      unit: group.unit,
      quantity: group.quantity,
      unitCost: group.unitCost,
      totalCost: group.totalCost,
      status: 'PENDING'
    });
    index++;
  }

  // Call the AWS backend with the pre-processed document data and parsed items
  const response = await fetchWithAuth(`${API_ROUTE_PREFIX}/${projectId}/upload`, {
    method: 'POST',
    body: JSON.stringify({ documentData, parsedItems })
  });

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/scheduling`);
  return { success: true, itemCount: parsedItems.length, message: response?.message || 'Uploaded successfully.' };
}

export async function addManualConsolidatedItem(data: {
  projectId: string;
  itemCode: string;
  category: string;
  description: string;
  unit: string;
  quantity: number;
  unitCost: number;
}) {
  await fetchWithAuth(`${API_ROUTE_PREFIX}/items`, {
    method: 'POST',
    body: JSON.stringify(data)
  });

  revalidatePath(`/projects/${data.projectId}`);
}

export async function deleteMasterMaterialsList(projectId: string) {
  await fetchWithAuth(`${API_ROUTE_PREFIX}/${projectId}`, {
    method: 'DELETE'
  });

  revalidatePath(`/projects/${projectId}`);
}

export async function downloadMasterMaterialsTemplate(projectId: string): Promise<string> {
  // The AWS backend now handles the template fetching, modification, and returns a base64 string
  const result = await fetchWithAuth(`${API_ROUTE_PREFIX}/${projectId}/download-template`, {
    method: 'POST' // Using POST for consistency with other backend routes
  });
  // The backend's response will have the base64 file data in the 'file' property
  return result.file;
}
