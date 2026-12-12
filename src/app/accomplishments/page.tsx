import React from 'react';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { isGlobalTenantAdminRole } from '@/lib/uboq/project-ownership';
import AccomplishmentDashboardClient from './AccomplishmentDashboardClient';

export const dynamic = 'force-dynamic';

export default async function AccomplishmentDashboard() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }

  const isGlobal = isGlobalTenantAdminRole(actor.role);

  const projects = await prisma.project.findMany({
    where: {
      status: { notIn: ['CLOSED', 'CANCELLED'] },
      ...(isGlobal
        ? {}
        : {
            OR: [
              { managerId: actor.userId },
              {
                userAssignments: {
                  some: {
                    userId: actor.userId,
                    assignmentStatus: { in: ['active', 'ACTIVE'] },
                  },
                },
              },
            ],
          }),
    },
    select: {
      id: true,
      name: true,
      contractAmount: true,
      status: true,
      documentTemplates: true,
      projectAccomplishmentFiles: {
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return <AccomplishmentDashboardClient projects={projects} />;
}
