'use server';
import { verifySession } from '@/lib/dal/auth';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';

export async function setExecutiveProjectContext(projectId: string) {
  const cookieStore = await cookies();
  
  if (projectId === 'ALL') {
    cookieStore.delete('executive_projectId');
  } else {
    // Store cookie for 30 days
    cookieStore.set('executive_projectId', projectId, { maxAge: 60 * 60 * 24 * 30 });
  }

  // Revalidate the entire executive layout so all pages refresh their queries
  revalidatePath('/executive', 'layout');
}

export async function getGlobalProjectsAndContext() {
  const cookieStore = await cookies();
  const currentProjectId = cookieStore.get('executive_projectId')?.value || 'ALL';
  
  const __session = await verifySession();
  const userId = __session?.id || '';
  const sessionVersion = __session?.sessionVersion ?? 0;
  const { prisma } = await import('@/lib/prisma');
  const { listAuthorizedProjectsBasic } = await import('@/lib/uboq/project-discovery');

  const discovered = await listAuthorizedProjectsBasic(
    prisma,
    { userId, sessionVersion },
    { previewRecent: true, fallbackActiveProjectId: currentProjectId !== 'ALL' ? currentProjectId : null }
  );

  const projects = discovered.projects.map((p) => ({
    id: p.id,
    name: p.name,
    startDate: p.startDate,
    endDate: p.endDate,
  }));

  return {
    projects,
    currentProjectId,
    discoveryStatus: discovered.status,
    diagnosticCode: discovered.diagnosticCode ?? null,
  };
}
