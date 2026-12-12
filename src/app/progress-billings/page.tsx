import { verifySession } from '@/lib/dal/auth';
import React from "react";
import { prisma } from "@/lib/prisma";
import { listAuthorizedProjects } from "@/lib/uboq/project-discovery";
import ProgressBillingsClient from "./ProgressBillingsClient";
import { cookies } from 'next/headers';

export default async function ProgressBillingsDashboard() {
  const cookieStore = await cookies();
  const activeProjectId = cookieStore.get('activeProjectId')?.value || null;
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;

  const billingSelect = {
    id: true,
    name: true,
    contractAmount: true,
    status: true,
    projectAccomplishmentFiles: {
      where: { status: "BILLING" },
      orderBy: { createdAt: 'desc' as const }
    }
  };

  const discovered = await listAuthorizedProjects(
    prisma,
    { userId, sessionVersion },
    {
      fallbackActiveProjectId: activeProjectId,
      fetchById: async (pid) => {
        const p = await prisma.project.findUnique({ where: { id: pid }, select: billingSelect });
        if (!p || ["PLANNING", "COMPLETED", "CLOSED"].includes(p.status)) return null;
        return p;
      },
      fetchAllNonRls: (isGlobal) =>
        prisma.project.findMany({
          where: {
            status: { notIn: ["PLANNING", "COMPLETED", "CLOSED"] },
            ...(isGlobal ? {} : {
              OR: [
                { managerId: userId },
                { userAssignments: { some: { userId, assignmentStatus: { in: ['active', 'ACTIVE'] } } } }
              ]
            })
          },
          select: billingSelect,
        }),
    }
  );

  return <ProgressBillingsClient projects={discovered.projects} />;
}
