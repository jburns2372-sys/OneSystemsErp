/**
 * Authoritative backend project timeline helper (synchronized with src/lib/projects/timeline.ts).
 * Default contractual convention: Day 1 inclusive calendar days (Completion = Start + Duration - 1).
 */

export type ContractualCountingConvention = 'DAY1_INCLUSIVE' | 'EXCLUSIVE_END';

const MS_PER_DAY = 86_400_000;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MAX_CONTRACT_DURATION_DAYS = 36_500;

export function parseDateOnlyUtc(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = DATE_ONLY_REGEX.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

export function formatDateOnlyUtc(d: Date): string {
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function calculateBackendCompletionDate(
  startDateStr: unknown,
  durationDaysRaw: unknown,
  targetCompletionDateStr?: unknown,
  convention: ContractualCountingConvention = 'DAY1_INCLUSIVE'
):
  | { startDate: Date; durationDays: number; completionDate: Date; completionDateStr: string }
  | { error: string } {
  const start = parseDateOnlyUtc(startDateStr);
  if (!start) {
    return { error: 'Invalid project start date (expected YYYY-MM-DD).' };
  }

  const hasTarget =
    typeof targetCompletionDateStr === 'string' && targetCompletionDateStr.trim().length > 0;
  const hasDuration =
    durationDaysRaw !== null && durationDaysRaw !== undefined && String(durationDaysRaw).trim() !== '';

  if (hasDuration) {
    const durNum = Number(durationDaysRaw);
    if (!Number.isFinite(durNum) || !Number.isInteger(durNum) || durNum < 1 || durNum > MAX_CONTRACT_DURATION_DAYS) {
      return { error: 'Project duration must be a positive whole number of calendar days.' };
    }
    const offset = convention === 'DAY1_INCLUSIVE' ? durNum - 1 : durNum;
    const completion = new Date(start.getTime() + offset * MS_PER_DAY);
    if (hasTarget) {
      const target = parseDateOnlyUtc(targetCompletionDateStr);
      if (!target) return { error: 'Invalid target completion date (expected YYYY-MM-DD).' };
      if (target.getTime() < start.getTime()) {
        return { error: 'Target completion date cannot be earlier than start date.' };
      }
      if (formatDateOnlyUtc(target) !== formatDateOnlyUtc(completion)) {
        return {
          error: `Target completion date (${formatDateOnlyUtc(target)}) does not match start date + ${durNum} calendar days (expected ${formatDateOnlyUtc(completion)}).`,
        };
      }
    }
    return {
      startDate: start,
      durationDays: durNum,
      completionDate: completion,
      completionDateStr: formatDateOnlyUtc(completion),
    };
  }

  if (hasTarget) {
    const target = parseDateOnlyUtc(targetCompletionDateStr);
    if (!target) return { error: 'Invalid target completion date (expected YYYY-MM-DD).' };
    if (target.getTime() < start.getTime()) {
      return { error: 'Target completion date cannot be earlier than start date.' };
    }
    const diff = Math.round((target.getTime() - start.getTime()) / MS_PER_DAY);
    const durNum = convention === 'DAY1_INCLUSIVE' ? diff + 1 : diff;
    if (durNum < 1 || durNum > MAX_CONTRACT_DURATION_DAYS) {
      return { error: 'Calculated project duration is out of valid bounds.' };
    }
    return {
      startDate: start,
      durationDays: durNum,
      completionDate: target,
      completionDateStr: formatDateOnlyUtc(target),
    };
  }

  return { error: 'Provide a valid project duration or target completion date.' };
}
