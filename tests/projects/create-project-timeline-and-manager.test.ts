import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateCompletionDate,
  calculateDurationFromDates,
  computeProjectTimelineMonitoring,
  formatDateOnlyUtc,
  parseDateOnlyUtc,
  reconcileProjectTimelineInput,
  validateContractDurationDays,
} from '../../src/lib/projects/timeline';
import {
  canActorAssignProjectManager,
  listEligibleProjectManagers,
  validateSelectedProjectManager,
} from '../../src/lib/projects/manager-eligibility';
import { calculateBackendCompletionDate } from '../../apps/aws-backend/src/lib/projectTimeline';

test('Day-1 inclusive calendar-day calculation matches Owner example (Jan 1, 2027 + 365 days = Dec 31, 2027)', () => {
  const res = calculateCompletionDate('2027-01-01', 365);
  assert.ok(!('error' in res));
  assert.equal(res.completionDateStr, '2027-12-31');

  const back = calculateDurationFromDates('2027-01-01', '2027-12-31');
  assert.ok(!('error' in back));
  assert.equal(back.durationDays, 365);

  const backend = calculateBackendCompletionDate('2027-01-01', 365);
  assert.ok(!('error' in backend));
  assert.equal(backend.completionDateStr, '2027-12-31');
});

test('Leap year, month-end, year-end and single-day boundary calculations are exact in UTC', () => {
  // 2028 is a leap year (366 days)
  const leapFull = calculateCompletionDate('2028-01-01', 366);
  assert.ok(!('error' in leapFull));
  assert.equal(leapFull.completionDateStr, '2028-12-31');

  // Feb 28 + 2 days (Day 1 = Feb 28, Day 2 = Feb 29)
  const leapDay = calculateCompletionDate('2028-02-28', 2);
  assert.ok(!('error' in leapDay));
  assert.equal(leapDay.completionDateStr, '2028-02-29');

  // Non-leap Feb 28 + 2 days = Mar 1
  const nonLeap = calculateCompletionDate('2027-02-28', 2);
  assert.ok(!('error' in nonLeap));
  assert.equal(nonLeap.completionDateStr, '2027-03-01');

  // Month-end & year-end crossing
  const yearCross = calculateCompletionDate('2026-12-30', 5);
  assert.ok(!('error' in yearCross));
  assert.equal(yearCross.completionDateStr, '2027-01-03');

  // Single-day contract (Start == Completion)
  const oneDay = calculateCompletionDate('2027-06-15', 1);
  assert.ok(!('error' in oneDay));
  assert.equal(oneDay.completionDateStr, '2027-06-15');
  const oneDayBack = calculateDurationFromDates('2027-06-15', '2027-06-15');
  assert.ok(!('error' in oneDayBack));
  assert.equal(oneDayBack.durationDays, 1);
});

test('Invalid calendar dates, negative/zero/fractional durations, and completion < start are rejected', () => {
  assert.equal(parseDateOnlyUtc('2026-02-29'), null); // 2026 is not a leap year
  assert.equal(parseDateOnlyUtc('2027-04-31'), null); // April has 30 days
  assert.equal(parseDateOnlyUtc('not-a-date'), null);

  assert.ok('error' in validateContractDurationDays(0));
  assert.ok('error' in validateContractDurationDays(-15));
  assert.ok('error' in validateContractDurationDays(30.5));
  assert.ok('error' in validateContractDurationDays('abc'));

  const rev = calculateDurationFromDates('2027-05-10', '2027-05-09');
  assert.ok('error' in rev);

  const compOnly = reconcileProjectTimelineInput({ targetCompletionDateStr: '2027-12-31' });
  assert.ok('error' in compOnly);

  const mismatch = reconcileProjectTimelineInput({
    startDateStr: '2027-01-01',
    durationDays: 100,
    targetCompletionDateStr: '2027-12-31',
  });
  assert.ok('error' in mismatch);

  const backendReject = calculateBackendCompletionDate('2027-05-10', null, '2027-05-01');
  assert.ok('error' in backendReject);
});

test('Pending pre-NTP timelines never substitute today as start date', () => {
  const allBlank = reconcileProjectTimelineInput({});
  assert.ok(!('error' in allBlank));
  assert.equal(allBlank.isPending, true);
  assert.equal(allBlank.startDate, null);
  assert.equal(allBlank.durationDays, null);
  assert.equal(allBlank.targetCompletionDate, null);

  const durOnly = reconcileProjectTimelineInput({ durationDays: 180 });
  assert.ok(!('error' in durOnly));
  assert.equal(durOnly.isPending, true);
  assert.equal(durOnly.startDate, null);
  assert.equal(durOnly.durationDays, 180);
  assert.equal(durOnly.targetCompletionDate, null);

  const monitorPending = computeProjectTimelineMonitoring({ startDate: null, originalCompletionDate: null });
  assert.equal(monitorPending.hasConfirmedTimeline, false);
  assert.equal(monitorPending.daysRemaining, null);
  assert.equal(monitorPending.timeElapsedPercent, null);
});

test('Timeline monitoring distinguishes Original vs Revised completion and derives Days Remaining accurately', () => {
  const mon = computeProjectTimelineMonitoring(
    {
      startDate: new Date('2027-01-01T00:00:00.000Z'),
      originalContractDuration: 100,
      originalCompletionDate: new Date('2027-04-10T00:00:00.000Z'),
      revisedCompletionDate: new Date('2027-05-10T00:00:00.000Z'),
    },
    new Date('2027-01-10T12:00:00.000Z')
  );
  assert.equal(mon.hasConfirmedTimeline, true);
  assert.equal(mon.originalDurationDays, 100);
  assert.equal(formatDateOnlyUtc(mon.originalCompletionDate), '2027-04-10');
  assert.equal(formatDateOnlyUtc(mon.revisedCompletionDate), '2027-05-10');
  assert.equal(mon.daysElapsed, 10); // Jan 1..Jan 10 inclusive = 10 days
  assert.equal(mon.daysRemaining, 120); // May 10 - Jan 10 = 120 days
  assert.equal(mon.effectiveDurationDays, 130); // Jan 1..May 10 inclusive = 130 days
  assert.equal(mon.isPastDue, false);
});

test('Project Manager server-side validation rejects inactive, locked, guest, and unknown users', async () => {
  const users: Record<string, any> = {
    'u-active': { id: 'u-active', name: 'Engr. Cruz', email: 'cruz@test.local', role: 'PROJECT_MANAGER', department: 'Ops', status: 'ACTIVE', lockedUntil: null },
    'u-inactive': { id: 'u-inactive', name: 'Former PM', email: 'old@test.local', role: 'PROJECT_MANAGER', department: 'Ops', status: 'INACTIVE', lockedUntil: null },
    'u-locked': { id: 'u-locked', name: 'Locked PM', email: 'lock@test.local', role: 'PROJECT_MANAGER', department: 'Ops', status: 'ACTIVE', lockedUntil: new Date(Date.now() + 3600_000) },
    'u-guest': { id: 'u-guest', name: 'Guest Viewer', email: 'guest@test.local', role: 'GUEST_USER', department: null, status: 'ACTIVE', lockedUntil: null },
  };
  const fakePrisma = {
    user: {
      findUnique: async ({ where }: any) => users[where.id] ?? null,
      findMany: async () => [users['u-active']],
    },
    rolePermission: {
      findFirst: async ({ where }: any) =>
        where.role.roleCode === 'PROJECT_DIRECTOR' ? { id: 'rp-1' } : null,
    },
    role: {
      findFirst: async ({ where }: any) =>
        where.OR.some((c: any) => c.roleCode === 'SUPER_ADMIN') ? { id: 'r-admin' } : null,
    },
  } as any;

  const ok = await validateSelectedProjectManager(fakePrisma, 'u-active');
  assert.ok(!('error' in ok));
  assert.equal(ok.manager.id, 'u-active');

  assert.ok('error' in (await validateSelectedProjectManager(fakePrisma, 'u-inactive')));
  assert.ok('error' in (await validateSelectedProjectManager(fakePrisma, 'u-locked')));
  assert.ok('error' in (await validateSelectedProjectManager(fakePrisma, 'u-guest')));
  assert.ok('error' in (await validateSelectedProjectManager(fakePrisma, 'u-missing')));

  assert.equal(await canActorAssignProjectManager(fakePrisma, { role: 'SUPER_ADMIN' }), true);
  assert.equal(await canActorAssignProjectManager(fakePrisma, { role: 'PROJECT_DIRECTOR' }), true);
  assert.equal(await canActorAssignProjectManager(fakePrisma, { role: 'PROJECT_ENGINEER' }), false);
  assert.equal(await canActorAssignProjectManager(fakePrisma, { role: 'GUEST_USER' }), false);

  const list = await listEligibleProjectManagers(fakePrisma);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'u-active');
});
