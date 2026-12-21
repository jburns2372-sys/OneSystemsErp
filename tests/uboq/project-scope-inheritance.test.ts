import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSOLIDATED_ASSIGNED_SCOPE,
  CONSOLIDATED_COMPANY_SCOPE,
  consolidatedScopeLabel,
  formatProjectOptionLabel,
  isConsolidatedScopeValue,
  normalizeScopeToken,
  type ProjectOptionSummary,
} from '../../src/lib/project-scope-constants';
import { normalizeLiveDashboardStats, ZERO_DASHBOARD_STATS } from '../../src/lib/dashboardStatsState';

test('isConsolidatedScopeValue identifies ALL, ALL_COMPANY, ALL_ASSIGNED, and empty tokens only', () => {
  assert.equal(isConsolidatedScopeValue(null), true);
  assert.equal(isConsolidatedScopeValue(undefined), true);
  assert.equal(isConsolidatedScopeValue(''), true);
  assert.equal(isConsolidatedScopeValue('ALL'), true);
  assert.equal(isConsolidatedScopeValue('all'), true);
  assert.equal(isConsolidatedScopeValue(CONSOLIDATED_COMPANY_SCOPE), true);
  assert.equal(isConsolidatedScopeValue(CONSOLIDATED_ASSIGNED_SCOPE), true);
  assert.equal(isConsolidatedScopeValue('cmxmrs4yi0001qg0221m0ohdv'), false);
  assert.equal(isConsolidatedScopeValue('proj_a'), false);
});

test('normalizeScopeToken enforces global-admin boundary on ALL_COMPANY', () => {
  assert.equal(normalizeScopeToken('ALL', true), CONSOLIDATED_COMPANY_SCOPE);
  assert.equal(normalizeScopeToken('ALL', false), CONSOLIDATED_ASSIGNED_SCOPE);
  assert.equal(normalizeScopeToken('ALL_COMPANY', true), CONSOLIDATED_COMPANY_SCOPE);
  assert.equal(normalizeScopeToken('ALL_COMPANY', false), CONSOLIDATED_ASSIGNED_SCOPE);
  assert.equal(normalizeScopeToken('ALL_ASSIGNED', true), CONSOLIDATED_ASSIGNED_SCOPE);
  assert.equal(normalizeScopeToken('ALL_ASSIGNED', false), CONSOLIDATED_ASSIGNED_SCOPE);
  assert.equal(normalizeScopeToken('proj_123', false), 'proj_123');
});

test('formatProjectOptionLabel disambiguates duplicate project names cleanly', () => {
  const projects: ProjectOptionSummary[] = [
    { id: 'proj_aaaa1111', name: 'MRT3 Depot', status: 'PLANNING', contractNumber: 'CN-001', location: 'QC' },
    { id: 'proj_bbbb2222', name: 'MRT3 Depot', status: 'ACTIVE', contractNumber: null, location: 'Makati' },
    { id: 'proj_cccc3333', name: 'PGH HVAC', status: 'PLANNING', contractNumber: 'PGH-2026', location: 'Manila' },
    { id: 'proj_dddd4444', name: 'Legacy Job', status: 'ARCHIVED', contractNumber: null, location: null },
  ];

  assert.equal(formatProjectOptionLabel(projects[0], projects), 'MRT3 Depot (CN-001)');
  assert.equal(formatProjectOptionLabel(projects[1], projects), 'MRT3 Depot (Makati)');
  assert.equal(formatProjectOptionLabel(projects[2], projects), 'PGH HVAC · PGH-2026');
  assert.equal(formatProjectOptionLabel(projects[3], projects), 'Legacy Job [ARCHIVED]');
});

test('consolidatedScopeLabel distinguishes company vs assigned portfolios', () => {
  assert.equal(consolidatedScopeLabel(true, 'ALL_COMPANY'), 'All Authorized Company Projects');
  assert.equal(consolidatedScopeLabel(true, 'ALL_ASSIGNED'), 'All My Assigned Projects');
  assert.equal(consolidatedScopeLabel(false, 'ALL_ASSIGNED'), 'All My Assigned Projects');
});

test('normalizeLiveDashboardStats preserves scope metadata, weighted accomplishment, and metric disclosures', () => {
  const ok = normalizeLiveDashboardStats({
    ...ZERO_DASHBOARD_STATS,
    totalProjects: 3,
    totalBudget: 43106674.89,
    totalExpenses: 70000,
    accomplishmentPercentage: 27.84,
    pendingMRs: 1,
    scopeMode: 'ALL_COMPANY',
    scopeLabel: 'All Authorized Company Projects',
    scopedProjectCount: 3,
    totalApprovedVOs: 500000,
    revisedContractAmount: 43606674.89,
    totalBilled: 10000000,
    totalCollected: 8500000,
    totalReceivables: 1500000,
    totalLaborCost: 250000,
    delayedSchedules: 1,
    restrictedMetrics: ['Financial payables hidden for role'],
    incompleteMetrics: ['2 project(s) have zero awarded BOQ cost'],
  });

  assert.equal(ok.statsUnavailable, false);
  assert.equal(ok.statsStatus, 'LIVE');
  assert.equal(ok.totalProjects, 3);
  assert.equal(ok.scopeMode, 'ALL_COMPANY');
  assert.equal(ok.revisedContractAmount, 43606674.89);
  assert.equal(ok.restrictedMetrics?.length, 1);
  assert.equal(ok.incompleteMetrics?.length, 1);

  const nullPct = normalizeLiveDashboardStats({
    ...ZERO_DASHBOARD_STATS,
    totalProjects: 2,
    accomplishmentPercentage: null,
  });
  assert.equal(nullPct.statsUnavailable, false);
  assert.equal(nullPct.accomplishmentPercentage, null);
});
