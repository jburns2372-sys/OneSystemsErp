// @ts-nocheck
import { invokeH02ProjectMutation } from '../lib/h02ProjectMutation';
import { Router } from 'express';
import * as express from 'express'; // Required for express.json()
import { PrismaClient } from '@prisma/client';
import { backendPrisma } from '../lib/prismaRls';
const prisma = backendPrisma;

const router = Router();

// Middleware to parse JSON body for this router specifically.
// In a full Express app, this might be defined globally: app.use(express.json());
router.use(express.json());

router.post('/getJobOrders', async (req, res) => {
  try {
    const { projectId } = req.body;
    const jobOrders = await backendPrisma.jobOrder.findMany({
      where: projectId ? { projectId } : undefined,
      include: {
        subcontractor: true,
        project: true,
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, data: jobOrders });
  } catch (error: any) {
    console.error("Error fetching job orders:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/getJobOrderById', async (req, res) => {
  try {
    const { id } = req.body;
    const jobOrder = await backendPrisma.jobOrder.findUnique({
      where: { id },
      include: {
        subcontractor: true,
        project: true,
        subcontractAccomplishments: true,
        subcontractBillings: true
      }
    });
    res.json({ success: true, data: jobOrder });
  } catch (error: any) {
    console.error("Error fetching job order by ID:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/getConsolidatedBoqItemsByProjectId', async (req, res) => {
  try {
    const { projectId } = req.body;
    const items = await prisma.consolidatedBOQItem.findMany({
      where: {
        projectId,
        quantity: { gt: 0 },
        totalCost: { gt: 0 }
      },
      select: { id: true, category: true, description: true, totalCost: true, itemCode: true, quantity: true, unitCost: true, unit: true }
    });
    const mapped = items.map(item => ({ ...item, combinedUnitCost: item.unitCost }));
    res.json({ success: true, items: mapped });
  } catch (error: any) {
    console.error("Error fetching consolidated BOQ items:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/createJobOrder', async (req, res) => {
  try {
    const data = req.body;
    const jobOrder = await backendPrisma.jobOrder.create({ data });
    res.json({ success: true, data: jobOrder });
  } catch (error: any) {
    console.error("Error creating job order:", error);
    const msg = String(error?.message || 'Failed to create job order');
    if (msg.includes('H02_ORDINARY_WRITE_DENIED')) {
      return res.status(403).json({
        success: false,
        code: 'H02_GOVERNED_JOB_ORDER_RESTRICTED',
        error: 'Direct Job Order writes on UBOQ-governed projects are protected by H02 governance. Use governed Subcontract Packages or DBA-approved governed workflow.',
      });
    }
    res.status(500).json({ success: false, error: msg });
  }
});

router.post('/updateJobOrder', async (req, res) => {
  try {
    const { id, data } = req.body;
    const jobOrder = await backendPrisma.jobOrder.update({
      where: { id },
      data,
    });
    res.json({ success: true, data: jobOrder });
  } catch (error: any) {
    console.error("Error updating job order:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/deleteJobOrder', async (req, res) => {
  try {
    const { id } = req.body;
    await invokeH02ProjectMutation(req, 'DELETE_JOB_ORDER', id);
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error deleting job order:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/updateJobOrderStatus', async (req, res) => {
  try {
    const { id, newStatus } = req.body;
    const jobOrder = await backendPrisma.jobOrder.update({
      where: { id },
      data: { status: newStatus },
    });
    res.json({ success: true, data: jobOrder });
  } catch (error: any) {
    console.error("Error updating job order status:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/unlockJobOrder', async (req, res) => {
  try {
    const { id } = req.body;
    // Assuming a 'locked' field in your JobOrder schema that can be set to false to unlock.
    const jobOrder = await backendPrisma.jobOrder.update({
      where: { id },
      data: { locked: false }, // Placeholder: adjust field name based on your schema
    });
    res.json({ success: true, data: jobOrder });
  } catch (error: any) {
    console.error("Error unlocking job order:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
