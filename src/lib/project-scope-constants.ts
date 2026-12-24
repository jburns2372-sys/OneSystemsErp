export const CONSOLIDATED_COMPANY_SCOPE = 'ALL_COMPANY' as const;
export const CONSOLIDATED_ASSIGNED_SCOPE = 'ALL_ASSIGNED' as const;
export const LEGACY_ALL_SCOPE = 'ALL' as const;
export const ALL_COMPANIES_SCOPE = 'ALL_COMPANIES' as const;

export type ProjectScopeMode = 'ALL_COMPANY' | 'ALL_ASSIGNED' | 'PROJECT';

export interface ProjectOptionSummary {
  id: string;
  name: string;
  status: string;
  companyId?: string | null;
  companyCode?: string | null;
  companyName?: string | null;
  contractNumber?: string | null;
  location?: string | null;
  contractAmount?: number;
  originalContractDuration?: number | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
}

export function isAllCompaniesScopeValue(raw?: string | null): boolean {
  const normalized = (raw ?? '').trim().toUpperCase();
  return normalized === '' || normalized === 'ALL' || normalized === ALL_COMPANIES_SCOPE;
}

const CONSOLIDATED_SET = new Set<string>([
  '',
  'ALL',
  CONSOLIDATED_COMPANY_SCOPE,
  CONSOLIDATED_ASSIGNED_SCOPE,
]);

/**
 * Returns true if the raw cookie / selector value represents a consolidated portfolio scope
 * (never a valid database Project ID or destructive mutation target).
 */
export function isConsolidatedScopeValue(raw?: string | null): boolean {
  const normalized = (raw ?? '').trim().toUpperCase();
  return CONSOLIDATED_SET.has(normalized);
}

/**
 * Normalizes a raw scope token into either a concrete project ID or a consolidated scope token.
 */
export function normalizeScopeToken(
  raw: string | null | undefined,
  isGlobalAdmin: boolean
): string {
  const trimmed = (raw ?? '').trim();
  const upper = trimmed.toUpperCase();
  if (!trimmed || upper === 'ALL') {
    return isGlobalAdmin ? CONSOLIDATED_COMPANY_SCOPE : CONSOLIDATED_ASSIGNED_SCOPE;
  }
  if (upper === CONSOLIDATED_COMPANY_SCOPE) {
    return isGlobalAdmin ? CONSOLIDATED_COMPANY_SCOPE : CONSOLIDATED_ASSIGNED_SCOPE;
  }
  if (upper === CONSOLIDATED_ASSIGNED_SCOPE) {
    return CONSOLIDATED_ASSIGNED_SCOPE;
  }
  return trimmed;
}

/**
 * Distinguishes projects with duplicate names by appending contractNumber, location, or short ID.
 */
export function formatProjectOptionLabel(
  project: ProjectOptionSummary,
  allProjects: ReadonlyArray<ProjectOptionSummary>
): string {
  const normalizedName = (project.name || '').trim().toLowerCase();
  const duplicateCount = allProjects.filter(
    (p) => (p.name || '').trim().toLowerCase() === normalizedName
  ).length;

  const statusUpper = String(project.status || '').toUpperCase();
  const statusTag = statusUpper === 'ARCHIVED' ? ' [ARCHIVED]' : '';

  if (duplicateCount > 1) {
    const distinguisher =
      (project.contractNumber || '').trim() ||
      (project.location || '').trim() ||
      project.id.slice(0, 8);
    return `${project.name} (${distinguisher})${statusTag}`;
  }
  if ((project.contractNumber || '').trim()) {
    return `${project.name} · ${project.contractNumber!.trim()}${statusTag}`;
  }
  return `${project.name}${statusTag}`;
}

export function consolidatedScopeLabel(isGlobalAdmin: boolean, mode?: ProjectScopeMode): string {
  if (mode === 'ALL_COMPANY' || (isGlobalAdmin && mode !== 'ALL_ASSIGNED')) {
    return 'All Authorized Company Projects';
  }
  return 'All My Assigned Projects';
}
