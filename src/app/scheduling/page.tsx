import { verifySession } from '@/lib/dal/auth';
import React from "react";
import { prisma } from "@/lib/prisma";
import { listAuthorizedProjects } from "@/lib/uboq/project-discovery";
import SchedulingDashboardClient from "./SchedulingDashboardClient";
import { cookies } from 'next/headers';

export default async function SchedulingDashboard() {
  const cookieStore = await cookies();
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;

  const schedSelect = {
    id: true,
    name: true,
    contractAmount: true,
    status: true,
    projectSchedule: {
      select: {
        status: true,
        currentFinishDate: true
      }
    }
  } as const;

  const discovered = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion },
    {
      fallbackActiveProjectId: activeProjectId,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({ where: { id: pid }, select: schedSelect });
        if (!p || ["COMPLETED", "CLOSED"].includes(p.status)) return null;
        return p;
      },
      fetchAllNonRls: (isGlobalAdmin) =>
        prisma.project.findMany({
          where: {
            status: { notIn: ["COMPLETED", "CLOSED"] },
            ...(isGlobalAdmin ? {} : {
              OR: [
                { managerId: userId },
                { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } }
              ]
            })
          },
          select: schedSelect,
        }),
    }
  );

  return <SchedulingDashboardClient projects={discovered.projects} />;
}
