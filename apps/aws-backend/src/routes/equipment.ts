// @ts-nocheck
import { Router } from 'express';
import { backendPrisma as prisma } from '../lib/prismaRls';
import {
  assertAuthorizedProjectAccess,
  BackendModuleAccessError,
  handleModuleRouteError,
  resolveVerifiedBackendActor,
  type VerifiedBackendActor,
} from '../lib/erpModuleScope';

const router = Router();

function resolveConcreteEquipmentCompanyId(req: any): string | null {
  const raw = String(
    req?.query?.activeCompanyId ||
    req?.body?.activeCompanyId ||
    req?.headers?.['x-active-company-id'] ||
    req?.cookies?.activeCompanyId ||
    ''
  ).trim();
  if (!raw || ['ALL', 'ALL_COMPANIES'].includes(raw.toUpperCase())) return null;
  return raw;
}

function equipmentScopeWhere(actor: VerifiedBackendActor, activeCompanyId?: string | null): Record<string, unknown> {
  const companyFilter = activeCompanyId
    ? { OR: [{ companyId: activeCompanyId }, { isSharedAuthorized: true }] }
    : {};
  if (actor.isGlobalScope) return companyFilter;
  return {
    ...companyFilter,
    deployments: {
      some: {
        projectId: { in: [...actor.authorizedProjectIds] },
      },
    },
  };
}

function projectFilterWhere(actor: VerifiedBackendActor, requestedProjectId?: string): Record<string, unknown> {
  if (requestedProjectId) {
    assertAuthorizedProjectAccess(actor, requestedProjectId);
    return { projectId: requestedProjectId };
  }
  if (actor.isGlobalScope) return {};
  return { projectId: { in: [...actor.authorizedProjectIds] } };
}

async function assertEquipmentScope(actor: VerifiedBackendActor, equipmentId: string): Promise<void> {
  if (actor.isGlobalScope) return;
  const linked = await prisma.equipmentDeployment.findFirst({
    where: {
      equipmentId,
      projectId: { in: [...actor.authorizedProjectIds] },
    },
    select: { id: true },
  });
  if (!linked) {
    throw new BackendModuleAccessError(403, 'EQUIPMENT_PROJECT_SCOPE_DENIED', 'Forbidden: Equipment is outside your authorized project scope');
  }
}

// ------------------------------------------------------------------
// EQUIPMENT REGISTRY ACTIONS
// ------------------------------------------------------------------

router.get('/list', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const activeCompanyId = resolveConcreteEquipmentCompanyId(req);
    const data = await prisma.equipment.findMany({
      where: equipmentScopeWhere(actor, activeCompanyId),
      orderBy: { name: 'asc' },
      include: {
        deployments: {
          where: {
            status: 'ACTIVE',
            ...(actor.isGlobalScope ? {} : { projectId: { in: [...actor.authorizedProjectIds] } }),
          },
          include: { project: { select: { id: true, name: true } } },
        },
      },
    });
    res.json(data);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/create', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    if (!actor.isGlobalScope) {
      throw new BackendModuleAccessError(403, 'EQUIPMENT_GLOBAL_CREATE_REQUIRED', 'Forbidden: Creating fleet master equipment requires global equipment authority');
    }
    const {
      code,
      name,
      category,
      brand,
      model,
      plateNumber,
      ownershipType,
      status,
      hourlyRate,
      fmsDeviceId,
      fmsProvider,
      lastEngineHours,
    } = req.body ?? {};
    const data = await prisma.equipment.create({
      data: {
        code,
        name,
        category,
        brand: brand ?? null,
        model: model ?? null,
        plateNumber: plateNumber ?? null,
        ownershipType: ownershipType || 'OWNED',
        status: status || 'ACTIVE',
        hourlyRate: Number(hourlyRate) || 0,
        fmsDeviceId: fmsDeviceId || null,
        fmsProvider: fmsProvider ?? null,
        lastEngineHours: Number(lastEngineHours) || 0,
      },
    });
    res.json(data);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

// ------------------------------------------------------------------
// TELEMETRY & FMS ACTIONS
// ------------------------------------------------------------------

router.get('/telemetry/active', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const fleet = await prisma.equipment.findMany({
      where: {
        fmsDeviceId: { not: null },
        ...equipmentScopeWhere(actor),
      },
      include: {
        telemetry: { orderBy: { timestamp: 'desc' }, take: 1 },
        deployments: {
          where: {
            status: 'ACTIVE',
            ...(actor.isGlobalScope ? {} : { projectId: { in: [...actor.authorizedProjectIds] } }),
          },
          include: { project: { select: { name: true } } },
        },
      },
    });
    res.json(fleet);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/telemetry/stats', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const eqWhere = { fmsDeviceId: { not: null }, ...equipmentScopeWhere(actor) };
    const fleet = await prisma.equipment.findMany({
      where: eqWhere,
      select: { id: true, lastEngineHours: true },
    });
    const scopedIds = fleet.map((eq) => eq.id);
    const totalVehicles = fleet.length;
    const totalEngineHours = fleet.reduce((sum, eq) => sum + (eq.lastEngineHours || 0), 0);
    const [activeNow, faultEvents] =
      scopedIds.length === 0
        ? [0, 0]
        : await Promise.all([
            prisma.equipmentTelemetry.count({
              where: {
                equipmentId: { in: scopedIds },
                engineState: 'MOVING',
                timestamp: { gte: new Date(Date.now() - 3600000) },
              },
            }),
            prisma.equipmentTelemetry.count({
              where: {
                equipmentId: { in: scopedIds },
                faultCodes: { not: null },
                timestamp: { gte: new Date(Date.now() - 86400000) },
              },
            }),
          ]);
    res.json({ totalVehicles, activeNow, totalEngineHours, faultEvents });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

// ------------------------------------------------------------------
// DEPLOYMENT WORKFLOW ACTIONS
// ------------------------------------------------------------------

router.get('/deployment/options', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const [equipment, projects, workers] = await Promise.all([
      prisma.equipment.findMany({
        where: actor.isGlobalScope ? {} : { OR: [{ status: 'ACTIVE' }, equipmentScopeWhere(actor)] },
        select: { id: true, code: true, name: true, category: true, status: true },
      }),
      prisma.project.findMany({
        where: {
          status: { notIn: ['CANCELLED', 'ARCHIVED'] },
          ...(actor.isGlobalScope ? {} : { id: { in: [...actor.authorizedProjectIds] } }),
        },
        select: { id: true, name: true },
      }),
      prisma.worker.findMany({
        where: {
          employmentStatus: 'ACTIVE',
          ...(actor.isGlobalScope ? {} : { projectId: { in: [...actor.authorizedProjectIds] } }),
        },
        select: { id: true, firstName: true, lastName: true, designation: true },
      }),
    ]);
    res.json({ equipment, projects, workers });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/deployment/list', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const activeProjectId = typeof req.headers['x-active-project-id'] === 'string' ? req.headers['x-active-project-id'].trim() : undefined;
    const where = projectFilterWhere(actor, activeProjectId && actor.authorizedProjectSet.has(activeProjectId) ? activeProjectId : undefined);

    const deployments = await prisma.equipmentDeployment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        equipment: { select: { code: true, name: true } },
        project: { select: { name: true } },
        driver: { select: { firstName: true, lastName: true } },
        requestedBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
      },
    });
    res.json(deployments);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/deployment/request', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    const {
      equipmentId,
      targetDate,
      expectedReturnDate,
      purpose,
      destinationAddress,
      destinationLat,
      destinationLng,
      projectId,
      driverId,
    } = req.body;

    assertAuthorizedProjectAccess(actor, projectId);

    const start = new Date(targetDate);
    if (!targetDate || Number.isNaN(start.getTime())) {
      return res.status(400).json({ success: false, error: 'A valid targetDate is required for equipment deployment.' });
    }
    const end = expectedReturnDate ? new Date(expectedReturnDate) : null;
    if (end && Number.isNaN(end.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid expectedReturnDate supplied.' });
    }

    const overlaps = await prisma.equipmentDeployment.findMany({
      where: {
        equipmentId,
        status: { in: ['APPROVED', 'DISPATCHED'] },
        OR: [{ targetDate: { lte: end || start }, expectedReturnDate: { gte: start } }],
      },
    });

    if (overlaps.length > 0) {
      return res.status(409).json({ success: false, error: 'Equipment is already deployed or approved for deployment during these dates.' });
    }

    const result = await prisma.equipmentDeployment.create({
      data: {
        equipmentId,
        projectId,
        driverId: driverId || null,
        targetDate: start,
        expectedReturnDate: end,
        purpose,
        destinationAddress,
        destinationLat,
        destinationLng,
        status: 'REQUESTED',
        requestedById: actor.userId,
      },
    });
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.put('/deployment/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { newStatus } = req.body;
    const requiredAction = newStatus === 'APPROVED' ? 'canApprove' : 'canEdit';
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: requiredAction });

    const existing = await prisma.equipmentDeployment.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, error: 'Deployment not found' });
    assertAuthorizedProjectAccess(actor, existing.projectId);

    const updateData: any = { status: newStatus };
    if (newStatus === 'APPROVED') updateData.approvedById = actor.userId;
    else if (newStatus === 'DISPATCHED') {
      updateData.dateDeployed = new Date();
      await prisma.equipment.update({ where: { id: existing.equipmentId }, data: { status: 'DEPLOYED' } });
    } else if (newStatus === 'RETURNED') {
      updateData.dateReturned = new Date();
      await prisma.equipment.update({ where: { id: existing.equipmentId }, data: { status: 'ACTIVE' } });
    }

    const result = await prisma.equipmentDeployment.update({
      where: { id },
      data: updateData,
      include: {
        equipment: { select: { code: true, name: true } },
        project: { select: { name: true } },
        driver: { select: { firstName: true, lastName: true } },
      },
    });
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

// ------------------------------------------------------------------
// UTILIZATION LOG ACTIONS
// ------------------------------------------------------------------

router.post('/utilization/list', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const { equipmentId, projectId, source, dateFrom, dateTo } = req.body ?? {};
    const where: any = projectFilterWhere(actor, projectId);
    if (equipmentId) where.equipmentId = equipmentId;
    if (source) where.source = source;
    if (dateFrom || dateTo) {
      where.date = {};
      if (dateFrom) where.date.gte = new Date(dateFrom);
      if (dateTo) where.date.lte = new Date(dateTo);
    }

    const logs = await prisma.equipmentUtilization.findMany({
      where,
      orderBy: { date: 'desc' },
      include: {
        equipment: { select: { id: true, code: true, name: true, category: true, lastEngineHours: true, hourlyRate: true } },
        project: { select: { id: true, name: true } },
      },
    });
    res.json(logs);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/utilization/options', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const [equipment, projects] = await Promise.all([
      prisma.equipment.findMany({
        where: equipmentScopeWhere(actor),
        select: {
          id: true,
          code: true,
          name: true,
          category: true,
          status: true,
          lastEngineHours: true,
          fmsDeviceId: true,
          fmsProvider: true,
          deployments: {
            where: {
              status: { in: ['DISPATCHED', 'APPROVED'] },
              ...(actor.isGlobalScope ? {} : { projectId: { in: [...actor.authorizedProjectIds] } }),
            },
            include: { project: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { code: 'asc' },
      }),
      prisma.project.findMany({
        where: {
          status: { notIn: ['CANCELLED', 'ARCHIVED'] },
          ...(actor.isGlobalScope ? {} : { id: { in: [...actor.authorizedProjectIds] } }),
        },
        select: { id: true, name: true },
      }),
    ]);
    res.json({ equipment, projects });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/utilization/create', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    const { equipmentId, projectId, date, hoursUsed, fuelConsumed, taskDescription } = req.body;
    assertAuthorizedProjectAccess(actor, projectId);

    const log = await prisma.equipmentUtilization.create({
      data: {
        equipmentId,
        projectId,
        date: new Date(date),
        hoursUsed,
        fuelConsumed,
        taskDescription: taskDescription || null,
        loggedBy: actor.userId,
        source: 'MANUAL',
      },
      include: {
        equipment: { select: { code: true, name: true } },
        project: { select: { name: true } },
      },
    });

    const equipment = await prisma.equipment.findUnique({ where: { id: equipmentId } });
    if (equipment) {
      const newTotalHours = (equipment.lastEngineHours || 0) + hoursUsed;
      await prisma.equipment.update({ where: { id: equipmentId }, data: { lastEngineHours: newTotalHours } });
      const hourlyRate = Number(equipment.hourlyRate || 0);
      const utilizationCost = Number((Number(hoursUsed || 0) * hourlyRate).toFixed(2));
      if (utilizationCost > 0) {
        await prisma.projectCostLedger.create({
          data: {
            projectId,
            costDate: new Date(date),
            costCategory: 'EQUIPMENT',
            costType: 'DIRECT',
            directIndirect: 'DIRECT',
            supplierName: `${equipment.code} - ${equipment.name}`,
            referenceDocumentType: 'EQUIPMENT_UTILIZATION',
            referenceDocumentNo: log.id,
            quantity: Number(hoursUsed || 0),
            unitCost: hourlyRate,
            grossAmount: utilizationCost,
            vatAmount: 0,
            withholdingTaxAmount: 0,
            netAmount: utilizationCost,
            paidAmount: utilizationCost,
            unpaidBalance: 0,
            paymentStatus: 'PAID',
            approvalStatus: 'APPROVED',
            encodedById: actor.userId,
          },
        });
      }
      await prisma.auditLog.create({
        data: {
          actionType: 'EQUIPMENT_UTILIZATION_LOGGED',
          moduleName: 'EQUIPMENT',
          transactionId: log.id,
          userId: actor.userId,
          newValue: JSON.stringify({ projectId, equipmentId, hoursUsed, fuelConsumed, utilizationCost }),
        },
      });
    }
    res.json(log);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/utilization/sync', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    const { equipmentId } = req.body;

    const equipment = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: {
        telemetry: { orderBy: { timestamp: 'desc' }, take: 1 },
        deployments: {
          where: { status: { in: ['DISPATCHED', 'APPROVED'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { project: { select: { id: true, name: true } } },
        },
      },
    });

    if (!equipment) return res.status(404).json({ success: false, error: 'Equipment not found' });
    if (!equipment.fmsDeviceId) return res.status(400).json({ success: false, error: 'Equipment is not connected to an FMS device' });
    if (!equipment.telemetry || equipment.telemetry.length === 0) {
      return res.status(400).json({ success: false, error: 'No telemetry data available for this equipment' });
    }

    const latestTelemetry = equipment.telemetry[0];
    const activeDeployment = equipment.deployments[0];
    if (!activeDeployment) {
      return res.status(400).json({ success: false, error: 'Equipment has no active deployment. Assign it to a project first.' });
    }
    assertAuthorizedProjectAccess(actor, activeDeployment.projectId);

    const telemetryHours = latestTelemetry.engineHours || 0;
    const previousHours = equipment.lastEngineHours || 0;
    const deltaHours = Math.max(0, telemetryHours - previousHours);

    const log = await prisma.equipmentUtilization.create({
      data: {
        equipmentId,
        projectId: activeDeployment.projectId,
        date: latestTelemetry.timestamp,
        hoursUsed: deltaHours,
        fuelConsumed: latestTelemetry.fuelLevel || 0,
        taskDescription: `Auto-synced from FMS (${equipment.fmsProvider || 'Unknown'}) — Engine: ${latestTelemetry.engineState || 'N/A'}, Speed: ${latestTelemetry.speed?.toFixed(1) || '0'} km/h`,
        loggedBy: actor.userId,
        source: 'FMS_AUTO',
      },
      include: {
        equipment: { select: { code: true, name: true } },
        project: { select: { name: true } },
      },
    });

    if (telemetryHours > previousHours) {
      await prisma.equipment.update({ where: { id: equipmentId }, data: { lastEngineHours: telemetryHours } });
    }
    res.json(log);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.delete('/utilization/:id', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canEdit' });
    const { id } = req.params;

    const log = await prisma.equipmentUtilization.findUnique({ where: { id } });
    if (!log) return res.status(404).json({ success: false, error: 'Utilization log not found' });
    assertAuthorizedProjectAccess(actor, log.projectId);

    const equipment = await prisma.equipment.findUnique({ where: { id: log.equipmentId } });
    if (equipment) {
      const correctedHours = Math.max(0, (equipment.lastEngineHours || 0) - log.hoursUsed);
      await prisma.equipment.update({ where: { id: log.equipmentId }, data: { lastEngineHours: correctedHours } });
    }

    const result = await prisma.equipmentUtilization.delete({ where: { id } });
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/utilization/summary', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    const allLogs = await prisma.equipmentUtilization.findMany({
      where: {
        date: { gte: startOfMonth, lte: endOfMonth },
        ...projectFilterWhere(actor),
      },
      include: { equipment: { select: { code: true, name: true, hourlyRate: true } } },
    });

    const totalHours = allLogs.reduce((sum, l) => sum + l.hoursUsed, 0);
    const totalFuel = allLogs.reduce((sum, l) => sum + l.fuelConsumed, 0);
    const totalCost = allLogs.reduce((sum, l) => sum + l.hoursUsed * (l.equipment.hourlyRate || 0), 0);
    const manualCount = allLogs.filter((l) => l.source === 'MANUAL').length;
    const fmsCount = allLogs.filter((l) => l.source === 'FMS_AUTO').length;

    const byEquipment: Record<string, { code: string; name: string; hours: number }> = {};
    for (const log of allLogs) {
      const key = log.equipmentId;
      if (!byEquipment[key]) byEquipment[key] = { code: log.equipment.code, name: log.equipment.name, hours: 0 };
      byEquipment[key].hours += log.hoursUsed;
    }
    const topEquipment = Object.values(byEquipment).sort((a, b) => b.hours - a.hours).slice(0, 5);

    res.json({ totalLogs: allLogs.length, totalHours, totalFuel, totalCost, manualCount, fmsCount, topEquipment });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

// ------------------------------------------------------------------
// MAINTENANCE & REPAIR ACTIONS
// ------------------------------------------------------------------

router.post('/maintenance/list', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const { equipmentId, type, status, dateFrom, dateTo } = req.body ?? {};
    const where: any = actor.isGlobalScope ? {} : { equipment: equipmentScopeWhere(actor) };
    if (equipmentId) {
      await assertEquipmentScope(actor, equipmentId);
      where.equipmentId = equipmentId;
    }
    if (type) where.type = type;
    if (status) where.status = status;
    if (dateFrom || dateTo) {
      where.scheduledDate = {};
      if (dateFrom) where.scheduledDate.gte = new Date(dateFrom);
      if (dateTo) where.scheduledDate.lte = new Date(dateTo);
    }

    const data = await prisma.equipmentMaintenance.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { equipment: { select: { id: true, code: true, name: true, category: true, status: true, lastEngineHours: true } } },
    });
    res.json(data);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/maintenance/options', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const equipment = await prisma.equipment.findMany({
      where: equipmentScopeWhere(actor),
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        status: true,
        lastEngineHours: true,
        fmsDeviceId: true,
        telemetry: { orderBy: { timestamp: 'desc' }, take: 1, select: { faultCodes: true, engineHours: true, timestamp: true } },
      },
      orderBy: { code: 'asc' },
    });
    res.json({ equipment });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/maintenance/create', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    const { equipmentId, type, scheduledDate, description, cost, fmsFaultCode } = req.body;
    await assertEquipmentScope(actor, equipmentId);

    const record = await prisma.equipmentMaintenance.create({
      data: {
        equipmentId,
        type,
        scheduledDate: scheduledDate ? new Date(scheduledDate) : new Date(),
        description: description || null,
        cost: Number(cost) || 0,
        fmsFaultCode: fmsFaultCode || null,
        status: 'SCHEDULED',
      },
      include: { equipment: { select: { code: true, name: true } } },
    });
    res.json(record);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.put('/maintenance/:id/status', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canEdit' });
    const { id } = req.params;
    const { newStatus, completionData } = req.body;

    const maintenance = await prisma.equipmentMaintenance.findUnique({ where: { id } });
    if (!maintenance) return res.status(404).json({ success: false, error: 'Maintenance record not found' });
    await assertEquipmentScope(actor, maintenance.equipmentId);

    const updateData: any = { status: newStatus };
    if (newStatus === 'IN_PROGRESS') {
      await prisma.equipment.update({ where: { id: maintenance.equipmentId }, data: { status: 'MAINTENANCE' } });
    } else if (newStatus === 'COMPLETED') {
      updateData.completedDate = new Date();
      if (completionData?.cost !== undefined) updateData.cost = completionData.cost;
      if (completionData?.description) updateData.description = completionData.description;
      await prisma.equipment.update({ where: { id: maintenance.equipmentId }, data: { status: 'ACTIVE' } });
    }

    const result = await prisma.equipmentMaintenance.update({
      where: { id },
      data: updateData,
      include: { equipment: { select: { code: true, name: true, status: true } } },
    });
    if (newStatus === 'COMPLETED') {
      const finalCost = Number(result.cost || 0);
      const latestDep = await prisma.equipmentDeployment.findFirst({
        where: { equipmentId: maintenance.equipmentId },
        orderBy: { createdAt: 'desc' },
        select: { projectId: true },
      });
      if (finalCost > 0 && latestDep?.projectId) {
        await prisma.projectCostLedger.create({
          data: {
            projectId: latestDep.projectId,
            costDate: new Date(),
            costCategory: 'EQUIPMENT_MAINTENANCE',
            costType: 'DIRECT',
            directIndirect: 'DIRECT',
            supplierName: `${result.equipment.code} - ${result.equipment.name}`,
            referenceDocumentType: 'EQUIPMENT_MAINTENANCE',
            referenceDocumentNo: result.id,
            quantity: 1,
            unitCost: finalCost,
            grossAmount: finalCost,
            vatAmount: 0,
            withholdingTaxAmount: 0,
            netAmount: finalCost,
            paidAmount: finalCost,
            unpaidBalance: 0,
            paymentStatus: 'PAID',
            approvalStatus: 'APPROVED',
            encodedById: actor.userId,
          },
        });
      }
      await prisma.auditLog.create({
        data: {
          actionType: 'EQUIPMENT_MAINTENANCE_COMPLETED',
          moduleName: 'EQUIPMENT',
          transactionId: result.id,
          userId: actor.userId,
          newValue: JSON.stringify({ equipmentId: maintenance.equipmentId, projectId: latestDep?.projectId || null, cost: finalCost }),
        },
      });
    }
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.delete('/maintenance/:id', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canEdit' });
    const { id } = req.params;

    const record = await prisma.equipmentMaintenance.findUnique({ where: { id } });
    if (!record) return res.status(404).json({ success: false, error: 'Maintenance record not found' });
    await assertEquipmentScope(actor, record.equipmentId);

    if (record.status === 'IN_PROGRESS') {
      await prisma.equipment.update({ where: { id: record.equipmentId }, data: { status: 'ACTIVE' } });
    }
    const result = await prisma.equipmentMaintenance.delete({ where: { id } });
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/maintenance/summary', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const scope = actor.isGlobalScope ? {} : { equipment: equipmentScopeWhere(actor) };
    const [scheduled, inProgress, completed, allRecords, overdue] = await Promise.all([
      prisma.equipmentMaintenance.count({ where: { ...scope, status: 'SCHEDULED' } }),
      prisma.equipmentMaintenance.count({ where: { ...scope, status: 'IN_PROGRESS' } }),
      prisma.equipmentMaintenance.count({ where: { ...scope, status: 'COMPLETED' } }),
      prisma.equipmentMaintenance.findMany({ where: scope, select: { cost: true, type: true, status: true } }),
      prisma.equipmentMaintenance.count({ where: { ...scope, status: 'SCHEDULED', scheduledDate: { lt: new Date() } } }),
    ]);

    const totalCost = allRecords.reduce((sum, r) => sum + r.cost, 0);
    const preventiveCount = allRecords.filter((r) => r.type === 'PREVENTIVE').length;
    const repairCount = allRecords.filter((r) => r.type === 'REPAIR').length;

    res.json({ scheduled, inProgress, completed, overdue, totalCost, preventiveCount, repairCount, totalRecords: allRecords.length });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

// ------------------------------------------------------------------
// AI SAFETY & DIAGNOSTICS ACTIONS
// ------------------------------------------------------------------

router.post('/ai/validations', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const { type, severity, status } = req.body ?? {};
    const where: any = actor.isGlobalScope ? {} : { equipment: equipmentScopeWhere(actor) };
    if (type) where.type = type;
    if (severity) where.severity = severity;
    if (status) where.status = status;

    const data = await prisma.equipmentAIValidation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { equipment: { select: { id: true, code: true, name: true, category: true, status: true, lastEngineHours: true } } },
    });
    res.json(data);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.put('/ai/validations/:id/status', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canEdit' });
    const { id } = req.params;
    const { newStatus } = req.body;

    const existing = await prisma.equipmentAIValidation.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, error: 'Validation record not found' });
    await assertEquipmentScope(actor, existing.equipmentId);

    const result = await prisma.equipmentAIValidation.update({
      where: { id },
      data: { status: newStatus },
      include: { equipment: { select: { code: true, name: true } } },
    });
    res.json(result);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/fleet/events', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const where = actor.isGlobalScope ? {} : { equipment: equipmentScopeWhere(actor) };

    const data = await prisma.fleetEvent.findMany({
      where,
      orderBy: { eventTime: 'desc' },
      take: limit,
      include: {
        equipment: { select: { code: true, name: true } },
        driver: { select: { firstName: true, lastName: true } },
        aiReviews: { select: { aiSummary: true, aiRiskScore: true, aiRecommendation: true } },
      },
    });
    res.json(data);
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.get('/ai/dashboard', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canView' });
    const eqScope = actor.isGlobalScope ? {} : { equipment: equipmentScopeWhere(actor) };

    const [openFindings, resolvedFindings, criticalFindings, highFindings, safetyEvents] = await Promise.all([
      prisma.equipmentAIValidation.count({ where: { ...eqScope, status: 'OPEN' } }),
      prisma.equipmentAIValidation.count({ where: { ...eqScope, status: 'RESOLVED' } }),
      prisma.equipmentAIValidation.count({ where: { ...eqScope, severity: 'CRITICAL', status: 'OPEN' } }),
      prisma.equipmentAIValidation.count({ where: { ...eqScope, severity: 'HIGH', status: 'OPEN' } }),
      prisma.fleetEvent.count({
        where: { ...eqScope, status: { in: ['NEW', 'ACKNOWLEDGED'] }, eventTime: { gte: new Date(Date.now() - 7 * 86400000) } },
      }),
    ]);

    res.json({ openFindings, resolvedFindings, criticalFindings, highFindings, safetyEvents });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

router.post('/ai/run-diagnostics', async (req, res) => {
  try {
    const actor = await resolveVerifiedBackendActor(req, { moduleName: 'EQUIPMENT', permissionAction: 'canCreate' });
    const equipment = await prisma.equipment.findMany({
      where: equipmentScopeWhere(actor),
      include: {
        telemetry: { orderBy: { timestamp: 'desc' }, take: 1 },
        maintenances: { orderBy: { createdAt: 'desc' }, take: 3 },
        utilizations: { orderBy: { date: 'desc' }, take: 30 },
        deployments: {
          where: {
            status: { in: ['DISPATCHED', 'APPROVED'] },
            ...(actor.isGlobalScope ? {} : { projectId: { in: [...actor.authorizedProjectIds] } }),
          },
          take: 1,
        },
      },
    });

    const findings: { equipmentId: string; type: string; severity: string; findings: string; recommendations: string }[] = [];

    for (const eq of equipment) {
      const latestTelemetry = eq.telemetry[0] || null;
      const lastMaintenance = eq.maintenances[0] || null;
      const recentUtils = eq.utilizations;
      const engineHours = eq.lastEngineHours || 0;

      if (latestTelemetry?.faultCodes && latestTelemetry.faultCodes !== '[]' && latestTelemetry.faultCodes !== 'null') {
        findings.push({
          equipmentId: eq.id,
          type: 'PREDICTIVE_MAINTENANCE',
          severity: 'CRITICAL',
          findings: `Active Diagnostic Trouble Codes detected: ${latestTelemetry.faultCodes}. Equipment [${eq.code}] "${eq.name}" is reporting fault conditions from FMS telemetry recorded at ${latestTelemetry.timestamp.toISOString()}.`,
          recommendations: `Immediately schedule a diagnostic inspection and repair.`,
        });
      }

      const lastMaintDate = lastMaintenance?.completedDate || lastMaintenance?.scheduledDate;
      const hoursSinceLastMaint = lastMaintDate ? (Date.now() - new Date(lastMaintDate).getTime()) / (1000 * 60 * 60 * 24) : 999;
      if (engineHours > 250 && hoursSinceLastMaint > 90) {
        findings.push({
          equipmentId: eq.id,
          type: 'PREDICTIVE_MAINTENANCE',
          severity: engineHours > 500 ? 'HIGH' : 'MEDIUM',
          findings: `Equipment [${eq.code}] "${eq.name}" has accumulated ${engineHours.toFixed(0)} engine hours with no maintenance in the last ${Math.floor(hoursSinceLastMaint)} days.`,
          recommendations: `Schedule preventive maintenance immediately.`,
        });
      }

      if (recentUtils.length >= 5) {
        const avgHours = recentUtils.reduce((s, u) => s + u.hoursUsed, 0) / recentUtils.length;
        const avgFuel = recentUtils.reduce((s, u) => s + u.fuelConsumed, 0) / recentUtils.length;
        if (avgHours > 0 && avgFuel > 0 && avgFuel / avgHours > 8 && eq.category === 'HEAVY') {
          findings.push({
            equipmentId: eq.id,
            type: 'FUEL_AUDIT',
            severity: 'MEDIUM',
            findings: `Equipment [${eq.code}] "${eq.name}" shows average fuel consumption of ${(avgFuel / avgHours).toFixed(1)} L/hr.`,
            recommendations: `Investigate potential causes: fuel line leaks, injector problems, operator behavior.`,
          });
        }
        const highUtilDays = recentUtils.filter((u) => u.hoursUsed > 12).length;
        if (highUtilDays >= 3) {
          findings.push({
            equipmentId: eq.id,
            type: 'UTILIZATION_AUDIT',
            severity: 'MEDIUM',
            findings: `Equipment [${eq.code}] "${eq.name}" was operated for more than 12 hours/day on ${highUtilDays} of the last ${recentUtils.length} days.`,
            recommendations: `Review operator shift schedules. Consider rotating equipment.`,
          });
        }
      }

      if (eq.deployments.length > 0 && eq.status === 'DEPLOYED') {
        const lastUtil = recentUtils[0];
        const daysSinceLastUtil = lastUtil ? (Date.now() - new Date(lastUtil.date).getTime()) / (1000 * 60 * 60 * 24) : 999;
        if (daysSinceLastUtil > 14) {
          findings.push({
            equipmentId: eq.id,
            type: 'UTILIZATION_AUDIT',
            severity: 'LOW',
            findings: `Equipment [${eq.code}] "${eq.name}" is currently deployed but has no utilization logs in the last ${Math.floor(daysSinceLastUtil)} days.`,
            recommendations: `Verify with the project site if the equipment is actively being used.`,
          });
        }
      }
    }

    const scopedEqIds = equipment.map((e) => e.id);
    const existingOpen =
      scopedEqIds.length === 0
        ? []
        : await prisma.equipmentAIValidation.findMany({
            where: { status: 'OPEN', equipmentId: { in: scopedEqIds } },
            select: { equipmentId: true, type: true },
          });
    const existingKeys = new Set(existingOpen.map((e) => `${e.equipmentId}::${e.type}`));
    const newFindings = findings.filter((f) => !existingKeys.has(`${f.equipmentId}::${f.type}`));

    if (newFindings.length > 0) {
      await prisma.equipmentAIValidation.createMany({
        data: newFindings.map((f) => ({
          equipmentId: f.equipmentId,
          type: f.type,
          severity: f.severity,
          findings: f.findings,
          recommendations: f.recommendations,
          status: 'OPEN',
        })),
      });
    }

    res.json({ analyzed: equipment.length, newFindings: newFindings.length, skippedDuplicates: findings.length - newFindings.length });
  } catch (error: any) {
    return handleModuleRouteError(res, error);
  }
});

export default router;
