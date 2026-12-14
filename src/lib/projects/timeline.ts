/**
 * Authoritative shared project timeline calculation utility.
 *
 * Uses strict UTC date-only arithmetic so dates never drift across timezones.
 * Default contractual convention: Day 1 inclusive calendar days
 *   Completion Date = Start Date + (Duration - 1) calendar days
 *   Duration        = (Completion Date - Start Date) in calendar days + 1
 *
 * Example:
 *   Start: 2027-01-01, Duration: 365 days -> Completion: 2027-12-31
 *   Leap year: Start: 2028-01-01, Duration: 366 days -> Completion: 2028-12-31
 *   Leap day:  Start: 2028-02-28, Duration: 2 days   -> Completion: 2028-02-29
 */

export type ContractualCountingConvention = 'DAY1_INCLUSIVE' | 'EXCLUSIVE_END';

export const DEFAULT_COUNTING_CONVENTION: ContractualCountingConvention = 'DAY1_INCLUSIVE';
export const MAX_CONTRACT_DURATION_DAYS = 36_500; // 100 years upper sanity bound
const MS_PER_DAY = 86_400_000;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Strictly parses a YYYY-MM-DD calendar date into UTC midnight.
 * Rejects invalid dates such as 2026-02-29 (non-leap year) or 2027-04-31.
 */
export function parseDateOnlyUtc(value: string | null | undefined): Date | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = DATE_ONLY_REGEX.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day);
  const d = new Date(utcMs);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

/**
 * Normalizes a Date or ISO date string to UTC midnight Date (date-only).
 */
export function normalizeToUtcDateOnly(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const direct = parseDateOnlyUtc(value);
    if (direct) return direct;
    const isoPrefix = value.trim().slice(0, 10);
    const fromPrefix = parseDateOnlyUtc(isoPrefix);
    if (fromPrefix) return fromPrefix;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
  }
  if (Number.isNaN(value.getTime())) return null;
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export function formatDateOnlyUtc(value: Date | string | null | undefined): string {
  const d = normalizeToUtcDateOnly(value);
  if (!d) return '';
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatHumanDateUtc(
  value: Date | string | null | undefined,
  pendingLabel = 'Pending'
): string {
  const d = normalizeToUtcDateOnly(value);
  if (!d) return pendingLabel;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function validateContractDurationDays(raw: unknown): { value: number } | { error: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { error: 'Project duration is required.' };
  }
  const str = String(raw).trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) {
    return { error: 'Project duration must be a positive whole number of calendar days.' };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1) {
    return { error: 'Project duration must be a positive whole number of calendar days (at least 1 day).' };
  }
  if (num > MAX_CONTRACT_DURATION_DAYS) {
    return { error: `Project duration cannot exceed ${MAX_CONTRACT_DURATION_DAYS.toLocaleString()} calendar days.` };
  }
  return { value: num };
}

export function calculateCompletionDate(
  startDateStr: string,
  durationDays: number,
  convention: ContractualCountingConvention = DEFAULT_COUNTING_CONVENTION
): { startDate: Date; completionDate: Date; completionDateStr: string; durationDays: number } | { error: string } {
  const start = parseDateOnlyUtc(startDateStr);
  if (!start) {
    return { error: 'Enter a valid Project Start Date (YYYY-MM-DD).' };
  }
  const durCheck = validateContractDurationDays(durationDays);
  if ('error' in durCheck) return durCheck;

  const offsetDays = convention === 'DAY1_INCLUSIVE' ? durCheck.value - 1 : durCheck.value;
  const completion = new Date(start.getTime() + offsetDays * MS_PER_DAY);
  return {
    startDate: start,
    completionDate: completion,
    completionDateStr: formatDateOnlyUtc(completion),
    durationDays: durCheck.value,
  };
}

export function calculateDurationFromDates(
  startDateStr: string,
  completionDateStr: string,
  convention: ContractualCountingConvention = DEFAULT_COUNTING_CONVENTION
): { startDate: Date; completionDate: Date; durationDays: number } | { error: string } {
  const start = parseDateOnlyUtc(startDateStr);
  if (!start) {
    return { error: 'Enter a valid Project Start Date (YYYY-MM-DD).' };
  }
  const completion = parseDateOnlyUtc(completionDateStr);
  if (!completion) {
    return { error: 'Enter a valid Target Completion Date (YYYY-MM-DD).' };
  }
  if (completion.getTime() < start.getTime()) {
    return { error: 'Target Completion Date cannot be earlier than Project Start Date.' };
  }
  const diffDays = Math.round((completion.getTime() - start.getTime()) / MS_PER_DAY);
  const durationDays = convention === 'DAY1_INCLUSIVE' ? diffDays + 1 : diffDays;
  if (durationDays < 1) {
    return { error: 'Contractual duration must be at least 1 calendar day.' };
  }
  if (durationDays > MAX_CONTRACT_DURATION_DAYS) {
    return { error: `Calculated duration exceeds the maximum allowed ${MAX_CONTRACT_DURATION_DAYS.toLocaleString()} days.` };
  }
  return { startDate: start, completionDate: completion, durationDays };
}

export interface ProjectTimelineReconciliationInput {
  startDateStr?: string | null;
  durationDays?: string | number | null;
  targetCompletionDateStr?: string | null;
  /** Optional hint indicating which field the user edited last when all three are present. */
  lastEdited?: 'duration' | 'completion' | null;
  convention?: ContractualCountingConvention;
}

export interface ProjectTimelineReconciliationOutput {
  isPending: boolean;
  startDate: Date | null;
  durationDays: number | null;
  targetCompletionDate: Date | null;
  startDateStr: string;
  targetCompletionDateStr: string;
  convention: ContractualCountingConvention;
}

/**
 * Authoritatively reconciles optional or complete Project Timeline inputs on both client & server.
 * - Never substitutes today's date when startDate is missing.
 * - Allows all-blank (pre-NTP Planning project) or duration-only (startDate still pending NTP).
 * - Rejects completion date without start date, invalid calendar dates, negative/decimal durations,
 *   or completion date earlier than start date.
 */
export function reconcileProjectTimelineInput(
  input: ProjectTimelineReconciliationInput
): ProjectTimelineReconciliationOutput | { error: string } {
  const convention = input.convention ?? DEFAULT_COUNTING_CONVENTION;
  const rawStart = typeof input.startDateStr === 'string' ? input.startDateStr.trim() : '';
  const rawCompletion =
    typeof input.targetCompletionDateStr === 'string' ? input.targetCompletionDateStr.trim() : '';
  const rawDuration =
    input.durationDays === null || input.durationDays === undefined
      ? ''
      : String(input.durationDays).trim();

  if (!rawStart && !rawDuration && !rawCompletion) {
    return {
      isPending: true,
      startDate: null,
      durationDays: null,
      targetCompletionDate: null,
      startDateStr: '',
      targetCompletionDateStr: '',
      convention,
    };
  }

  // Target completion date supplied without start date cannot determine duration or valid span.
  if (!rawStart && rawCompletion) {
    return { error: 'Enter a Project Start Date before setting a Target Completion Date.' };
  }

  // Duration-only (pre-NTP contractual duration known, start date pending NTP)
  if (!rawStart && rawDuration) {
    const dur = validateContractDurationDays(rawDuration);
    if ('error' in dur) return dur;
    return {
      isPending: true,
      startDate: null,
      durationDays: dur.value,
      targetCompletionDate: null,
      startDateStr: '',
      targetCompletionDateStr: '',
      convention,
    };
  }

  // Start date is present
  const start = parseDateOnlyUtc(rawStart);
  if (!start) {
    return { error: 'Project Start Date is not a valid calendar date.' };
  }

  // Start date only (duration & completion still pending)
  if (!rawDuration && !rawCompletion) {
    return {
      isPending: true,
      startDate: start,
      durationDays: null,
      targetCompletionDate: null,
      startDateStr: formatDateOnlyUtc(start),
      targetCompletionDateStr: '',
      convention,
    };
  }

  // Start + Duration only
  if (rawDuration && !rawCompletion) {
    const dur = validateContractDurationDays(rawDuration);
    if ('error' in dur) return dur;
    const calc = calculateCompletionDate(formatDateOnlyUtc(start), dur.value, convention);
    if ('error' in calc) return calc;
    return {
      isPending: false,
      startDate: calc.startDate,
      durationDays: calc.durationDays,
      targetCompletionDate: calc.completionDate,
      startDateStr: formatDateOnlyUtc(calc.startDate),
      targetCompletionDateStr: calc.completionDateStr,
      convention,
    };
  }

  // Start + Target Completion only
  if (!rawDuration && rawCompletion) {
    const calc = calculateDurationFromDates(formatDateOnlyUtc(start), rawCompletion, convention);
    if ('error' in calc) return calc;
    return {
      isPending: false,
      startDate: calc.startDate,
      durationDays: calc.durationDays,
      targetCompletionDate: calc.completionDate,
      startDateStr: formatDateOnlyUtc(calc.startDate),
      targetCompletionDateStr: formatDateOnlyUtc(calc.completionDate),
      convention,
    };
  }

  // All three supplied: validate each individually first, then reconcile strictly.
  const dur = validateContractDurationDays(rawDuration);
  if ('error' in dur) return dur;
  const fromDates = calculateDurationFromDates(formatDateOnlyUtc(start), rawCompletion, convention);
  if ('error' in fromDates) return fromDates;

  if (fromDates.durationDays !== dur.value) {
    if (input.lastEdited === 'completion') {
      return {
        isPending: false,
        startDate: fromDates.startDate,
        durationDays: fromDates.durationDays,
        targetCompletionDate: fromDates.completionDate,
        startDateStr: formatDateOnlyUtc(fromDates.startDate),
        targetCompletionDateStr: formatDateOnlyUtc(fromDates.completionDate),
        convention,
      };
    }
    if (input.lastEdited === 'duration') {
      const calc = calculateCompletionDate(formatDateOnlyUtc(start), dur.value, convention);
      if ('error' in calc) return calc;
      return {
        isPending: false,
        startDate: calc.startDate,
        durationDays: calc.durationDays,
        targetCompletionDate: calc.completionDate,
        startDateStr: formatDateOnlyUtc(calc.startDate),
        targetCompletionDateStr: calc.completionDateStr,
        convention,
      };
    }
    const expected = calculateCompletionDate(formatDateOnlyUtc(start), dur.value, convention);
    const expectedStr = 'error' in expected ? '' : expected.completionDateStr;
    return {
      error: `Target Completion Date (${rawCompletion}) does not match Start Date (${rawStart}) + ${dur.value} calendar days (expected ${expectedStr}).`,
    };
  }

  return {
    isPending: false,
    startDate: fromDates.startDate,
    durationDays: dur.value,
    targetCompletionDate: fromDates.completionDate,
    startDateStr: formatDateOnlyUtc(fromDates.startDate),
    targetCompletionDateStr: formatDateOnlyUtc(fromDates.completionDate),
    convention,
  };
}

export interface ProjectTimelineMonitoringSnapshot {
  hasConfirmedTimeline: boolean;
  startDate: Date | null;
  originalDurationDays: number | null;
  originalCompletionDate: Date | null;
  revisedCompletionDate: Date | null;
  effectiveCompletionDate: Date | null;
  effectiveDurationDays: number | null;
  daysElapsed: number | null;
  daysRemaining: number | null;
  isPastDue: boolean;
  overdueDays: number;
  timeElapsedPercent: number | null;
  statusLabel: string;
}

/**
 * Computes consistent UTC timeline monitoring values for Project Summary, Lists,
 * Scheduling & Reports. Never confuses elapsed contractual time with physical accomplishment
 * and never fabricates values when dates are pending.
 */
export function computeProjectTimelineMonitoring(
  project: {
    startDate?: Date | string | null;
    originalContractDuration?: number | null;
    originalCompletionDate?: Date | string | null;
    revisedCompletionDate?: Date | string | null;
    endDate?: Date | string | null;
  },
  asOfDate: Date = new Date(),
  convention: ContractualCountingConvention = DEFAULT_COUNTING_CONVENTION
): ProjectTimelineMonitoringSnapshot {
  const start = normalizeToUtcDateOnly(project.startDate);
  const originalComp = normalizeToUtcDateOnly(project.originalCompletionDate);
  const revisedComp = normalizeToUtcDateOnly(project.revisedCompletionDate);
  const fallbackEnd = normalizeToUtcDateOnly(project.endDate);
  const effectiveComp = revisedComp ?? originalComp ?? fallbackEnd;

  const originalDuration =
    typeof project.originalContractDuration === 'number' &&
    Number.isInteger(project.originalContractDuration) &&
    project.originalContractDuration > 0
      ? project.originalContractDuration
      : start && originalComp && originalComp.getTime() >= start.getTime()
        ? Math.round((originalComp.getTime() - start.getTime()) / MS_PER_DAY) +
          (convention === 'DAY1_INCLUSIVE' ? 1 : 0)
        : null;

  if (!start || !effectiveComp || effectiveComp.getTime() < start.getTime()) {
    return {
      hasConfirmedTimeline: false,
      startDate: start,
      originalDurationDays: originalDuration,
      originalCompletionDate: originalComp,
      revisedCompletionDate: revisedComp,
      effectiveCompletionDate: effectiveComp,
      effectiveDurationDays: originalDuration,
      daysElapsed: null,
      daysRemaining: null,
      isPastDue: false,
      overdueDays: 0,
      timeElapsedPercent: null,
      statusLabel: start ? 'Completion Pending' : 'Pending Timeline',
    };
  }

  const todayUtc = new Date(
    Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), asOfDate.getUTCDate())
  );
  const spanDays =
    Math.round((effectiveComp.getTime() - start.getTime()) / MS_PER_DAY) +
    (convention === 'DAY1_INCLUSIVE' ? 1 : 0);
  const effectiveDurationDays = Math.max(1, spanDays);

  let daysElapsed = 0;
  let daysRemaining = effectiveDurationDays;
  let isPastDue = false;
  let overdueDays = 0;

  if (todayUtc.getTime() < start.getTime()) {
    daysElapsed = 0;
    daysRemaining = effectiveDurationDays;
  } else if (todayUtc.getTime() > effectiveComp.getTime()) {
    daysElapsed = effectiveDurationDays;
    daysRemaining = 0;
    isPastDue = true;
    overdueDays = Math.round((todayUtc.getTime() - effectiveComp.getTime()) / MS_PER_DAY);
  } else {
    daysElapsed =
      Math.round((todayUtc.getTime() - start.getTime()) / MS_PER_DAY) +
      (convention === 'DAY1_INCLUSIVE' ? 1 : 0);
    daysRemaining = Math.max(0, Math.round((effectiveComp.getTime() - todayUtc.getTime()) / MS_PER_DAY));
  }

  const timeElapsedPercent = Math.min(100, Math.max(0, (daysElapsed / effectiveDurationDays) * 100));
  const statusLabel = isPastDue
    ? `${overdueDays}d Past Target`
    : todayUtc.getTime() < start.getTime()
      ? 'Not Yet Started'
      : `${daysRemaining}d Remaining`;

  return {
    hasConfirmedTimeline: true,
    startDate: start,
    originalDurationDays: originalDuration,
    originalCompletionDate: originalComp,
    revisedCompletionDate: revisedComp,
    effectiveCompletionDate: effectiveComp,
    effectiveDurationDays,
    daysElapsed,
    daysRemaining,
    isPastDue,
    overdueDays,
    timeElapsedPercent,
    statusLabel,
  };
}
