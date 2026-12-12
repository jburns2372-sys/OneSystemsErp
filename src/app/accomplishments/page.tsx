import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { listAuthorizedProjects } from '@/lib/uboq/project-discovery';
import AccomplishmentDashboardClient from './AccomplishmentDashboardClient';

export const dynamic = 'force-dynamic';

export default async function AccomplishmentDashboard() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    redirect('/login');
  }
  const cookieStore = await cookies();
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;

  const accSelect = {
    id: true,
    name: true,
    contractAmount: true,
    status: true,
    documentTemplates: true,
    projectAccomplishmentFiles: {
      orderBy: { createdAt: 'desc' as const },
    },
  };

  const discovered = await listAuthorizedProjects(
    prisma,
    { userId: actor.userId, sessionVersion: actor.sessionVersion },
    {
      fallbackActiveProjectId: activeProjectId,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({ where: { id: pid }, select: accSelect });
        if (!p || ['CLOSED', 'CANCELLED'].includes(p.status)) return null;
        return p;
      },
      fetchAllNonRls: (isGlobal) =>
        prisma.project.findMany({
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
          select: accSelect,
          orderBy: { createdAt: 'desc' },
        }),
    }
  );

  return <AccomplishmentDashboardClient projects={discovered.projects} />;
}
