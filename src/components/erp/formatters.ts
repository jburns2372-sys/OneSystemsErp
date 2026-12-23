/**
 * Universal OneSystemsERP Formatting Utilities (Section 62.18.9 V3.0)
 * Pure helpers safe for both Server and Client components.
 */

export function formatPhp(value: number | null | undefined, options?: { compact?: boolean; signed?: boolean }): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : options?.signed && num > 0 ? '+' : '';
  if (options?.compact) {
    if (abs >= 1_000_000_000) return `${sign}₱${(abs / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(1)}K`;
  }
  return `${sign}₱${abs.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-PH', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatInteger(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Math.round(Number(value)).toLocaleString('en-PH');
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toFixed(decimals)}%`;
}

export function formatDateManila(value: string | Date | null | undefined, includeTime = false): string {
  if (!value) return '—';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  if (includeTime) {
    return dt.toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return dt.toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Administrator',
  SYSTEM_ADMIN: 'System Administrator',
  ADMINISTRATOR: 'Administrator',
  ADMIN: 'Administrator',
  PRESIDENT: 'President',
  VP_OPERATIONS: 'VP Operations',
  PROJECT_DIRECTOR: 'Project Director',
  DIRECTORS: 'Director',
  PROJECT_MANAGER: 'Project Manager',
  PROJECT_ENGINEER: 'Project Engineer',
  SITE_ENGINEER: 'Site Engineer',
  BILLING_ENGINEER: 'Billing Engineer',
  MATERIALS_ENGINEER: 'Materials Engineer',
  PME: 'Project Mechanical Engineer',
  PEE: 'Project Electrical Engineer',
  SITE_ADMIN: 'Site Administrator',
  FINANCE_OFFICER: 'Finance Officer',
  PROJECT_ACCOUNTANT: 'Project Accountant',
  ACCOUNTANT: 'Accountant',
  COST_OFFICER: 'Cost Officer',
  PURCHASING_OFFICER: 'Purchasing Officer',
  PROCUREMENT_OFFICER: 'Procurement Officer',
  STOCKMAN: 'Stockman',
  WAREHOUSEMAN: 'Warehouseman',
  DRIVER: 'Driver',
  LIASON_OFFICER: 'Liaison Officer',
  HR_OFFICER: 'HR Officer',
  PAYROLL_OFFICER: 'Payroll Officer',
  PAYROLL_MASTER: 'Payroll Master',
  EQUIPMENT_MANAGER: 'Equipment Manager',
  AUDITOR: 'Auditor',
  FOREMAN: 'Foreman',
  GUEST_USER: 'Guest User',
  SUBCONTRACTOR: 'Subcontractor',
  VIEWER: 'Viewer',
};

/**
 * Converts internal authorization role codes (e.g. PROJECT_DIRECTOR) to human-readable labels
 * without altering the internal identifier used by RBAC/PBAC/RLS.
 */
export function formatRoleLabel(roleCode: string | null | undefined): string {
  if (!roleCode) return 'Unassigned';
  const upper = String(roleCode).trim().toUpperCase();
  if (ROLE_LABELS[upper]) return ROLE_LABELS[upper];
  return upper
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Formats PayrollPeriod.periodType accurately instead of collapsing unknown values to "2nd Half".
 */
export function formatPayrollPeriodType(periodType: string | null | undefined): string {
  const upper = String(periodType || '').trim().toUpperCase();
  switch (upper) {
    case 'FIRST_HALF':
      return '1st Half';
    case 'SECOND_HALF':
      return '2nd Half';
    case 'PROJ_CUTOFF':
      return 'Project Cutoff';
    case 'WEEKLY':
      return 'Weekly';
    case 'MONTHLY':
      return 'Monthly';
    case 'SEMI_MONTHLY':
      return 'Semi-Monthly';
    case 'SPECIAL':
      return 'Special Run';
    default:
      return upper ? upper.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : 'Standard';
  }
}

export function formatPayrollCutoffRange(startDate: string | Date | null | undefined, endDate?: string | Date | null): string {
  if (!startDate) return '—';
  const s = startDate instanceof Date ? startDate : new Date(startDate);
  if (Number.isNaN(s.getTime())) return '—';
  const fmtOpts: Intl.DateTimeFormatOptions = { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' };
  const sLabel = s.toLocaleDateString('en-PH', fmtOpts);
  if (!endDate) return sLabel;
  const e = endDate instanceof Date ? endDate : new Date(endDate);
  if (Number.isNaN(e.getTime())) return sLabel;
  const eLabel = e.toLocaleDateString('en-PH', fmtOpts);
  return `${sLabel} – ${eLabel}`;
}
