'use server';
import { fetchAuthenticatedBackend } from '@/lib/backendAuth';
import { verifyOperationalSession } from '@/lib/dal/auth';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import * as xlsx from 'xlsx';
import { scanUploadedDocumentSecurity } from '@/lib/uboq/intake/security-guard';

const API_ROUTE_PREFIX = '/api/consolidation'; // The base route name for the AWS backend
const MAX_MATERIALS_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const CONSOLIDATION_WRITE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'PROJECT_MANAGER',
  'COMMERCIAL_DIRECTOR',
  'COST_CONTROL_MANAGER',
  'PROJECT_ENGINEER',
  'QUANTITY_SURVEYOR',
]);

function assertSafeProjectId(projectId: string): string {
  const clean = String(projectId || '').trim();
  if (!clean || !/^[a-zA-Z0-9_-]+$/.test(clean)) {
    throw new Error('Invalid project identifier.');
  }
  return clean;
}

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
  const safeProjectId = assertSafeProjectId(projectId);
  await fetchWithAuth(`${API_ROUTE_PREFIX}/${safeProjectId}/auto-consolidate`, {
    method: 'POST',
    body: JSON.stringify({ force })
  });

  revalidatePath(`/projects/${safeProjectId}`);
}

export async function uploadMasterMaterialsList(formData: FormData) {
  // 1) Authenticate, block active role simulation, and enforce RBAC BEFORE reading/parsing any upload bytes
  const actor = await verifyOperationalSession();
  if (!actor) {
    throw new Error('Unauthorized: Active authenticated session required.');
  }
  const cookieStore = await cookies();
  if (cookieStore.get('simulatedRole')?.value) {
    throw new Error('SIMULATION_WRITE_BLOCKED: Cannot upload Master Materials while role simulation is active.');
  }
  if (!CONSOLIDATION_WRITE_ROLES.has(actor.role.toUpperCase())) {
    throw new Error('FORBIDDEN: Insufficient authority to upload Master Materials List.');
  }

  const projectId = assertSafeProjectId(String(formData.get('projectId') || ''));
  const materialsFile = formData.get('materialsFile') as File | null;
  if (!materialsFile || materialsFile.size === 0) {
    throw new Error('No file uploaded');
  }
  if (materialsFile.size > MAX_MATERIALS_UPLOAD_BYTES) {
    throw new Error('File exceeds the 25 MB maximum size limit.');
  }

  const buffer = Buffer.from(await materialsFile.arrayBuffer());
  // Enforce ZIP-bomb, magic-byte, macro & embedded-object security scan before parsing
  const securityScan = scanUploadedDocumentSecurity(materialsFile.name, buffer, materialsFile.type || undefined);
  if (!securityScan.safe || !['XLSX', 'XLS', 'CSV'].includes(securityScan.detectedFormat)) {
    throw new Error('SECURITY_BLOCKED: Uploaded file failed security validation or is not a valid spreadsheet (.xlsx/.xls/.csv).');
  }

  // Keep proprietary pricing private — never expose Master Materials workbooks on public blob URLs
  const safeFileName = materialsFile.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const privateDocRef = `/vault-ref/master-materials/${projectId}/${securityScan.sha256Hash.slice(0, 16)}-${safeFileName}`;

  const documentData = {
    title: 'Master Materials Template',
    fileUrl: privateDocRef,
    fileType: materialsFile.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileSize: buffer.length
  };

  // Bounded Excel parsing (sheetRows cap prevents memory exhaustion)
  const workbook = xlsx.read(buffer, { type: 'buffer', sheetRows: 5000 });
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
  const safeProjectId = assertSafeProjectId(data.projectId);
  await fetchWithAuth(`${API_ROUTE_PREFIX}/items`, {
    method: 'POST',
    body: JSON.stringify({ ...data, projectId: safeProjectId })
  });

  revalidatePath(`/projects/${safeProjectId}`);
}

export async function deleteMasterMaterialsList(projectId: string) {
  const safeProjectId = assertSafeProjectId(projectId);
  await fetchWithAuth(`${API_ROUTE_PREFIX}/${safeProjectId}`, {
    method: 'DELETE'
  });

  revalidatePath(`/projects/${safeProjectId}`);
}

export async function downloadMasterMaterialsTemplate(projectId: string): Promise<string> {
  const safeProjectId = assertSafeProjectId(projectId);
  // The AWS backend now handles the template fetching, modification, and returns a base64 string
  const result = await fetchWithAuth(`${API_ROUTE_PREFIX}/${safeProjectId}/download-template`, {
    method: 'POST' // Using POST for consistency with other backend routes
  });
  // The backend's response will have the base64 file data in the 'file' property
  return result.file;
}
