// @ts-nocheck
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { backendPrisma as prisma } from '../lib/prismaRls';
import { requirePermission } from '../lib/permissions';

const router = Router();

router.post('/createSupplier', async (req, res) => {
  try {
    const userId = (req.user?.id || req.headers['x-user-session']) as string | undefined;
    const simulatedRole = req.headers['x-simulated-role'] as string | undefined;
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canCreate', simulatedRole);

    const { name, tin, contactPerson, contactNumber, email, address, paymentTerms, isVatable } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: 'Name is required' });
    }

    const newSupplier = await prisma.supplier.create({
      data: {
        name,
        tin,
        contactPerson,
        contactNumber,
        email,
        address,
        paymentTerms,
        isVatable: typeof isVatable === 'boolean' ? isVatable : false // Ensure boolean type
      }
    });

    return res.json({ success: true, supplier: newSupplier });
  } catch (error: any) {
    console.error('Error creating supplier:', error);
    const msg = String(error?.message || 'Failed to create supplier');
    const status = /Access Denied|UNAUTHORIZED|FORBIDDEN|UBOQ_PBAC/i.test(msg) ? 403 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

router.post('/updateSupplier', async (req, res) => {
  try {
    const userId = (req.user?.id || req.headers['x-user-session']) as string | undefined;
    const simulatedRole = req.headers['x-simulated-role'] as string | undefined;
    if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    await requirePermission(userId, 'PROCUREMENT', 'canCreate', simulatedRole);

    const { id, name, tin, contactPerson, contactNumber, email, address, paymentTerms, isVatable } = req.body;

    if (!id) {
      return res.status(400).json({ success: false, error: 'Supplier ID is required' });
    }
    if (!name) {
      return res.status(400).json({ success: false, error: 'Name is required' });
    }

    const updatedSupplier = await prisma.supplier.update({
      where: { id },
      data: {
        name,
        tin,
        contactPerson,
        contactNumber,
        email,
        address,
        paymentTerms,
        isVatable: typeof isVatable === 'boolean' ? isVatable : false // Ensure boolean type
      }
    });

    return res.json({ success: true, supplier: updatedSupplier });
  } catch (error: any) {
    console.error('Error updating supplier:', error);
    const msg = error?.message || 'Failed to update supplier';
    const status = /Access Denied|Unauthorized Action|FORBIDDEN/i.test(msg) ? 403 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

export default router;
