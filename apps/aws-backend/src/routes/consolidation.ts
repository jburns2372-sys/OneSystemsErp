// @ts-nocheck
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
const prisma = backendPrisma; // Assuming prisma client is available at this path
import ExcelJS from 'exceljs'; // ExcelJS is used for modifying and creating Excel files

const router = Router();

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

async function guardMaterialWrite(projectId:string, req:any, res:any, replacing:boolean) {
  if (!projectId) return res.status(400).json({success:false,error:'Project required.'});
  if (req.pbacContext?.simulatedRole) {
    return res.status(403).json({success:false,error:'SIMULATION_WRITE_BLOCKED: Material list writes are prohibited during role simulation.'});
  }
  const effectiveRole = String(req.user?.role || '').toUpperCase();
  if (!CONSOLIDATION_WRITE_ROLES.has(effectiveRole)) {
    return res.status(403).json({success:false,error:'FORBIDDEN: Insufficient authority to modify the Master Materials List.'});
  }
  const project=await prisma.project.findUnique({
    where:{id:projectId},select:{consolidatedBOQLocked:true,uboqGovernanceEnabled:true}
  });
  if (!project || project.consolidatedBOQLocked)
    return res.status(409).json({success:false,error:'Project unavailable or materials locked.'});
  const existingCount = await prisma.consolidatedBOQItem.count({ where: { projectId } });
  const govItemsCount = await prisma.consolidatedBOQItem.count({ where: { projectId, isUboqResourceGoverned: true } });
  // Preserve strict UBOQ protection against destructive overwrite once governed/existing items exist;
  // allow initial non-destructive Master Materials population when the project currently has 0 items!
  if (govItemsCount > 0 || (project.uboqGovernanceEnabled && existingCount > 0))
    return res.status(409).json({success:false,error:'UBOQ_PROTECTED_CONSOLIDATED_BOQ: Destructive overwrite is blocked on UBOQ-governed projects with existing materials.'});
  if (replacing && existingCount > 0 && (await prisma.materialRequest.count({where:{projectId}}) ||
      await prisma.commitmentLedger.count({where:{projectId}})))
    return res.status(409).json({success:false,error:'Requests or commitments protect these materials.'});
  return null;
}

// Assuming express.json() middleware is already configured in your main Express app
// If not, you'd need `router.use(express.json());` here or in your main app file.

router.post('/:projectId/auto-consolidate', async (req, res) => {
  try {
    const { projectId } = req.params;
    const { force } = req.body;
    if (await guardMaterialWrite(projectId,req,res,Boolean(force))) return;

    // Full auto-consolidation logic migrated from Next.js Server Actions
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { consolidatedBOQLocked: true, procurementBenchmarkLocked: true, uboqGovernanceEnabled: true }
    });

    if (project?.consolidatedBOQLocked) return res.status(409).json({success:false,error:'Master materials are locked.'});
    if (project?.uboqGovernanceEnabled) {
      return res.status(409).json({
        success: false,
        error: 'UBOQ_PROTECTED_CONSOLIDATED_BOQ: Project is governed by Universal BOQ Engine; legacy force re-consolidation is blocked',
      });
    }

    const govItemsCount = await prisma.consolidatedBOQItem.count({
      where: { projectId, isUboqResourceGoverned: true },
    });
    if (govItemsCount > 0) {
      return res.status(409).json({
        success: false,
        error: 'UBOQ_PROTECTED_CONSOLIDATED_BOQ: Governed ConsolidatedBOQItem records exist on this project',
      });
    }

    if (!project?.procurementBenchmarkLocked) {
      throw new Error('Procurement Benchmark is not locked. Lock it first before consolidating.');
    }

    const existing = await prisma.consolidatedBOQItem.count({
      where: { projectId }
    });

    if (existing > 0 && !force) {
      throw new Error('BOQ is already consolidated for this project.');
    }

    const benchmarkItems = await prisma.procurementBenchmarkItem.findMany({
      where: { projectId }
    });

    if (benchmarkItems.length === 0) {
      throw new Error('No Procurement Benchmark items found to consolidate.');
    }

    const groups = new Map<string, any>();

    for (const item of benchmarkItems) {
      const heading = item.category?.trim() || '';
      const spec = item.description.trim();
      const unit = item.unit?.trim() || '';
      const key = JSON.stringify([heading,spec,unit,item.itemCode?.trim() || '']);
      if (!groups.has(key)) {
        groups.set(key, {
          itemCodePrefix: heading || item.itemCode,
          description: heading && heading !== spec ? [heading,spec].join(' — ') : spec,
          unit,quantity:0,totalCost:0,items:[]
        });
      }
      const group = groups.get(key)!;
      group.totalCost += item.totalCost;
      group.quantity += item.quantity;
      group.items.push(item);
    }

    let index = 1;

    // Use a transaction for safety with a longer timeout since there are thousands of BOQ mappings
    await prisma.$transaction(async (tx) => {
      if (existing > 0 && force) {
        await tx.bOQMapping.deleteMany({where:{consolidatedBoqItem:{projectId}}});
        await tx.consolidatedBOQItem.deleteMany({where:{projectId}});
      }
      for (const group of groups.values()) {
        // Calculate weighted unit cost. If quantity is 0, fallback to 0.
        const unitCost = group.quantity > 0 ? group.totalCost / group.quantity : 0;
        
        const itemCodePrefix = group.itemCodePrefix || 'N/A';
        const consolidatedCode = `C${index.toString().padStart(3, '0')}`;
        index++;

        // Create the parent consolidated item
        const consolidated = await tx.consolidatedBOQItem.create({
          data: {
            projectId,
            itemCode: consolidatedCode,
            category: itemCodePrefix,
            description: group.description,
            unit: group.unit,
            quantity: group.quantity,
            revisedQuantity: group.quantity,
            unitCost: unitCost,
            totalCost: group.totalCost,
            status: 'PENDING' // Awaiting final approval from procurement
          }
        });

        // Create mapping links to prove synchronization
        for (const item of group.items) {
          await tx.bOQMapping.create({
            data: {
              mappingType: group.items.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
              aiConfidenceScore: 98.5, // Simulated high confidence score for exact text match
              procurementBenchmarkItemId: item.id,
              consolidatedBoqItemId: consolidated.id
            }
          });
        }
      }
    }, {
      maxWait: 10000,
      timeout: 120000 // 2 minutes to accommodate thousands of AI heuristic mappings
    });

    res.json({ success: true, message: 'Auto-consolidation complete.' });
  } catch (error: any) {
    console.error('AWS Backend Error in autoConsolidateBOQ:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/:projectId/upload', async (req, res) => {
  try {
    const { projectId } = req.params;
    if (await guardMaterialWrite(projectId,req,res,true)) return;
    const existingCount = await prisma.consolidatedBOQItem.count({ where: { projectId } });

    // The Next.js Server Action preprocesses the file and sends documentData and parsedItems.
    const { documentData, parsedItems } = req.body;
    if (!Array.isArray(parsedItems) || parsedItems.length === 0) {
      return res.status(400).json({ success: false, error: 'At least one parsed material item is required.' });
    }

    // 1. Create or Update document record (gracefully tolerate missing Document permissions if restricted)
    try {
      const existingDocument = await prisma.document.findFirst({
        where: { projectId, title: documentData.title },
      });

      if (existingDocument) {
        await prisma.document.update({
          where: { id: existingDocument.id },
          data: {
            fileUrl: documentData.fileUrl,
            fileType: documentData.fileType,
            fileSize: documentData.fileSize,
            updatedAt: new Date(),
          },
        });
      } else {
        await prisma.document.create({
          data: {
            projectId,
            title: documentData.title,
            category: 'MASTER_MATERIALS_LIST',
            fileUrl: documentData.fileUrl,
            fileType: documentData.fileType,
            fileSize: documentData.fileSize,
          },
        });
      }
    } catch (docErr: any) {
      console.warn('Master Materials document metadata write skipped:', docErr?.message);
    }

    // Validate finite non-negative numbers on all items BEFORE modifying database state
    const sanitizedItems: Array<{
      itemCode: string;
      category: string;
      description: string;
      unit: string;
      quantity: number;
      unitCost: number;
      totalCost: number;
      status: string;
    }> = [];
    for (const item of parsedItems.slice(0, 5000)) {
      const qty = Number(item?.quantity);
      const unitCost = Number(item?.unitCost);
      const totalCost = Number(item?.totalCost);
      if (
        !Number.isFinite(qty) || qty < 0 ||
        !Number.isFinite(unitCost) || unitCost < 0 ||
        !Number.isFinite(totalCost) || totalCost < 0
      ) {
        return res.status(400).json({ success: false, error: 'Invalid non-finite or negative quantity/cost in parsed items.' });
      }
      sanitizedItems.push({
        itemCode: String(item.itemCode || '').trim().slice(0, 60) || 'ITEM',
        category: String(item.category || '').trim().slice(0, 120),
        description: String(item.description || '').trim().slice(0, 300) || 'Material Item',
        unit: String(item.unit || 'lot').trim().slice(0, 40),
        quantity: qty,
        unitCost,
        totalCost,
        status: 'PENDING',
      });
    }

    // 2 & 3. Atomic transaction for replace/create + AwardedBOQItem BOQMapping linkage
    const awardedItems = await prisma.awardedBOQItem.findMany({
      where: { projectId },
      select: { id: true, itemCode: true },
    });
    const awardedByCode = new Map(awardedItems.map((a) => [String(a.itemCode || '').trim().toUpperCase(), a.id]));

    const createdCount = await prisma.$transaction(async (tx) => {
      if (existingCount > 0) {
        await tx.consolidatedBOQItem.deleteMany({
          where: { projectId },
        });
      }

      let count = 0;
      for (const item of sanitizedItems) {
        const created = await tx.consolidatedBOQItem.create({
          data: {
            projectId,
            itemCode: item.itemCode,
            category: item.category,
            description: item.description,
            unit: item.unit,
            quantity: item.quantity,
            revisedQuantity: item.quantity,
            remainingBenchmarkQuantity: item.quantity,
            unitCost: item.unitCost,
            totalCost: item.totalCost,
            status: item.status,
          },
        });
        count++;
        const matchedAwardedId = awardedByCode.get(item.itemCode.toUpperCase());
        if (matchedAwardedId) {
          await tx.bOQMapping.create({
            data: {
              mappingType: 'ONE_TO_ONE',
              status: 'APPROVED',
              awardedBoqItemId: matchedAwardedId,
              consolidatedBoqItemId: created.id,
            },
          });
        }
      }
      return count;
    }, { maxWait: 10000, timeout: 60000 });

    res.json({ success: true, itemCount: createdCount, message: `Master materials list uploaded (${createdCount} items consolidated).` });
  } catch (error: any) {
    console.error('AWS Backend Error in uploadMasterMaterialsList:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/items', async (req, res) => {
  try {
    const { projectId, itemCode, category, description, unit, quantity, unitCost } = req.body;

    if (await guardMaterialWrite(projectId,req,res,false)) return;
    const newConsolidatedItem = await prisma.consolidatedBOQItem.create({
      data: {
        projectId,
        itemCode,
        category,
        description,
        unit,
        quantity,
        revisedQuantity: quantity,
        unitCost,
        totalCost: quantity * unitCost,
        status: 'MANUAL_ADDITION', // Or another appropriate status
      },
    });

    res.json({ success: true, item: newConsolidatedItem, message: 'Manual consolidated item added successfully.' });
  } catch (error: any) {
    console.error('AWS Backend Error in addManualConsolidatedItem:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete('/:projectId', async (req, res) => {
  if (!['SUPER_ADMIN','SYSTEM_ADMIN'].includes(req.user?.role) || req.pbacContext?.simulatedRole)
    return res.status(403).json({success:false,error:'An administrator outside simulation is required.'});
  try {
    const { projectId } = req.params;

    if (await guardMaterialWrite(projectId,req,res,true)) return;
    const govProj = await prisma.project.findUnique({
      where: { id: projectId },
      select: { uboqGovernanceEnabled: true },
    });
    const govItems = await prisma.consolidatedBOQItem.count({
      where: { projectId, isUboqResourceGoverned: true },
    });
    if (govProj?.uboqGovernanceEnabled || govItems > 0) {
      return res.status(409).json({
        success: false,
        error: 'UBOQ_PROTECTED_CONSOLIDATED_DELETE: Cannot delete UBOQ-governed ConsolidatedBOQItem records',
      });
    }

    // Delete all consolidated items associated with the project first
    await prisma.consolidatedBOQItem.deleteMany({
      where: { projectId },
    });

    // Then delete the document record for the master materials list
    await prisma.document.deleteMany({
      where: { projectId, category: 'MASTER_MATERIALS_LIST' }, // Assuming this category for deletion
    });

    res.json({ success: true, message: 'Master materials list and associated items deleted.' });
  } catch (error: any) {
    console.error('AWS Backend Error in deleteMasterMaterialsList:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/:projectId/download-template', async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, uboqGovernanceEnabled: true, contractAmount: true, vatRate: true },
    });

    const canonicalAccounts = await prisma.uboqCanonicalResourceAccount.findMany({
      where: { projectId },
      orderBy: { resourceCode: 'asc' },
      include: {
        prrVersions: {
          orderBy: { versionNumber: 'asc' },
          include: {
            workItemAllocations: {
              include: {
                phaseLine: { select: { itemCode: true } },
                awardedBoqItem: { select: { itemCode: true } },
              },
            },
          },
        },
      },
    });

    if (project?.uboqGovernanceEnabled || canonicalAccounts.length > 0) {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Master_Materials_List');
      sheet.addRow([
        'Material Code',
        'Material Name',
        'Specification',
        'Source WBS',
        'Unit',
        'Original Qty',
        '+ VO Additive Qty',
        '- VO Deductive Qty',
        'Revised Qty',
        'Agency Unit Cost (PHP)',
        'Contractor Target Unit Cost (PHP)',
        'Original Budget - Target (PHP)',
        'Revised Budget - Target (PHP)',
        'Revised Budget - Agency (PHP)',
        'Delivered Qty',
        'Consumed Qty',
        'On-Hand Stock Qty',
        'Remaining To Buy Qty',
      ]);
      for (const acct of canonicalAccounts) {
        const sorted = [...(acct.prrVersions || [])].sort((a, b) => a.versionNumber - b.versionNumber);
        const v1 = sorted.find((p) => p.versionNumber === 1) || sorted[0];
        const active =
          sorted.find((p) => p.id === acct.activeApprovedPrId) ||
          [...sorted].reverse().find((p) => p.status === 'APPROVED') ||
          sorted[sorted.length - 1];
        const origQty = Number(v1?.requiredQty ?? acct.activeApprovedQty ?? 0);
        const revQty = Number(active?.requiredQty ?? acct.activeApprovedQty ?? 0);
        const delta = revQty - origQty;
        const addQty = delta > 0 ? delta : 0;
        const dedQty = delta < 0 ? Math.abs(delta) : 0;
        const agencyRate = Number(active?.benchmarkUnitCost ?? v1?.benchmarkUnitCost ?? 0);
        const targetRate = Number(acct.targetResourceUnitCost || agencyRate);
        const wbsSet = new Set<string>();
        const allocs = active?.workItemAllocations?.length ? active.workItemAllocations : v1?.workItemAllocations || [];
        for (const al of allocs) {
          const code = String(al.phaseLine?.itemCode || al.awardedBoqItem?.itemCode || '').trim();
          if (code) wbsSet.add(code);
        }
        sheet.addRow([
          acct.resourceCode,
          acct.resourceDescription,
          acct.resourceSpec,
          Array.from(wbsSet).sort().join(', '),
          acct.resourceUomNormalized,
          origQty,
          addQty,
          dedQty,
          revQty,
          agencyRate,
          targetRate,
          Math.round(origQty * targetRate * 100) / 100,
          Math.round(revQty * targetRate * 100) / 100,
          Math.round(revQty * agencyRate * 100) / 100,
          Number(acct.deliveredReceivedQty || 0),
          Number(acct.consumedIssuedQty || 0),
          Number(acct.availablePhysicalStockQty || 0),
          Number(acct.remainingProcurementQty || 0),
        ]);
      }
      const buffer = await workbook.xlsx.writeBuffer();
      return res.json({ success: true, file: Buffer.from(buffer).toString('base64') });
    }

    const templateDoc = await prisma.document.findFirst({
      where: { projectId, category: 'BOQ_TEMPLATE' }, // Find the BOQ template document
      orderBy: { createdAt: 'desc' }
    });

    if (!templateDoc) {
      return res.status(404).json({ success: false, error: 'No BOQ template found for this project.' });
    }

    const response = await fetch(templateDoc.fileUrl); // Fetch the template file from its URL (e.g., S3)
    if (!response.ok) {
      throw new Error(`Failed to fetch template file from storage. Status: ${response.status}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(arrayBuffer); // Load the Excel template

    const sheet = workbook.worksheets[0];
    
    // Fetch consolidated items from the database to populate the template
    const consolidatedItems = await prisma.consolidatedBOQItem.findMany({
      where: { projectId }
    });

    const itemMap = new Map();
    consolidatedItems.forEach(item => {
      const descClean = item.description.trim();
      itemMap.set(descClean, itemMap.has(descClean) ? null : item);
    });

    let headerRowIndex = -1;
    let descColIndex = -1;
    let qtyColIndex = -1;
    let costColIndex = -1;

    // Iterate through the rows of the Excel sheet to find headers and populate data
    sheet.eachRow((row, rowNumber) => {
      if (headerRowIndex === -1) {
        let hasDesc = false;
        row.eachCell((cell, colNumber) => {
          const val = cell.text?.toLowerCase() || '';
          if (val.includes('desc') || val.includes('item')) {
            hasDesc = true;
            descColIndex = colNumber;
          } else if (val.includes('qty') || val.includes('quantity')) {
            qtyColIndex = colNumber;
          } else if (val.includes('unit cost') || val.includes('price')) {
            costColIndex = colNumber;
          }
        });
        if (hasDesc) {
          headerRowIndex = rowNumber; // Found the header row
        }
      } else {
        // Process data rows after the header
        if (descColIndex !== -1) {
          const descCell = row.getCell(descColIndex);
          const descVal = descCell.text?.trim();
          
          if (descVal) {
            let matchedItem = itemMap.get(descVal);
            if (matchedItem) {
              // Populate quantity and unit cost columns
              if (qtyColIndex !== -1) {
                row.getCell(qtyColIndex).value = matchedItem.quantity;
              }
              if (costColIndex !== -1) {
                row.getCell(costColIndex).value = matchedItem.unitCost;
              }
              row.commit(); // Save changes to the row
            }
          }
        }
      }
    });

    const buffer = await workbook.xlsx.writeBuffer(); // Write the modified workbook to a buffer
    // Return the buffer as a base64 encoded string
    res.json({ success: true, file: Buffer.from(buffer).toString('base64') });
  } catch (error: any) {
    console.error('AWS Backend Error in downloadMasterMaterialsTemplate:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
