import { verifySession } from '@/lib/dal/auth';
import React from 'react';
import Link from 'next/link';
import type { VariationOrder } from '@prisma/client';
import styles from '../../page.module.css';
import DashboardClient from './DashboardClient';
import SubcontractListClient from './SubcontractListClient';
import { getSubcontractPackages } from '@/app/actions/subcontractingActions';
import { getJobOrders } from '@/app/actions/jobOrderActions';
import { getAllSubcontractorVariationOrders } from '@/app/actions/variationOrderActions';

const subModules = [
  { name: 'Dashboard', href: '/subcontracting/dashboard', icon: '📊', description: 'Overview and KPIs' },
  { name: 'Subcontractors & Accreditation', href: '/subcontracting/subcontractors', icon: '🏢', description: 'Manage and accredit subcontractors' },
  { name: 'Create Subcontract Hub', href: '/subcontracting/create', icon: '📝', description: 'Unified wizard for Package, POW & BOQ' },
  { name: 'Progress & Payments Hub', href: '/subcontracting/progress-hub', icon: '📈', description: 'Unified Accomplishments, Billings & Payments' },
  { name: 'Retention', href: '/subcontracting/retention', icon: '🔒', description: 'Retention payables' },
  { name: 'Advances', href: '/subcontracting/advances', icon: '💰', description: 'Advance recoupment' },
  { name: 'Back Charges', href: '/subcontracting/back-charges', icon: '⚠️', description: 'Manage back charges' },
  { name: 'Variations', href: '/subcontracting/variations', icon: '🔄', description: 'Variation orders' },
  { name: 'Closeout', href: '/subcontracting/closeout', icon: '🏁', description: 'Final project closeout' },
  { name: 'AI Validation Center', href: '/subcontracting/ai-center', icon: '🤖', description: 'AI flags & audits' },
  { name: 'Reports', href: '/subcontracting/reports', icon: '📊', description: 'Generate reports' },
  { name: 'Settings', href: '/subcontracting/settings', icon: '⚙️', description: 'Module settings' }
];

const joModules = [
  { name: 'Job Orders Dashboard', href: '/job-orders/dashboard', icon: '📊', description: 'Master list and KPIs' },
  { name: 'Create Job Order', href: '/job-orders/create', icon: '⚡', description: 'New short-form JO' },
  { name: 'Progress & Payments Hub', href: '/job-orders/progress-hub', icon: '📈', description: 'Unified Accomplishments, Billings & Payments for JOs' },
];

import { cookies } from 'next/headers';
import { getUserPermissions } from '@/lib/permissions';
import { runAcrossAuthorizedProjectScope } from '@/lib/uboq/module-scope';
import { isConsolidatedScopeValue } from '@/lib/project-scope-constants';

export default async function SubcontractingDashboard() {
  const cookieStore = await cookies();
  const rawCookieProject = cookieStore.get('activeProjectId')?.value || undefined;
  const activeProjectId = rawCookieProject && !isConsolidatedScopeValue(rawCookieProject) ? rawCookieProject : undefined;
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const permissions = await getUserPermissions(sessionId);

  const scopedPkgResult = await runAcrossAuthorizedProjectScope(async (pid) => {
    try {
      const list = await getSubcontractPackages(pid);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, activeProjectId);

  if (scopedPkgResult.projectIds.length === 0 && !permissions.IS_ADMIN) {
    return (
      <div className={styles.dashboardContainer} style={{ maxWidth: '1400px', textAlign: 'center', padding: '100px 20px' }}>
        <h2>No Authorized Projects Available</h2>
        <p>You currently have no active project assignments for the Subcontracting Hub.</p>
      </div>
    );
  }

  const packages: any[] = scopedPkgResult.items;

  let jobOrders: any[] = [];
  for (const pid of scopedPkgResult.projectIds) {
    try {
      const joRes = await getJobOrders(pid);
      const list = Array.isArray(joRes) ? joRes : (joRes?.data || []);
      jobOrders.push(...list);
    } catch (error) {
      console.error('Failed to fetch job orders:', error);
    }
  }

  let variationOrders: VariationOrder[] = [];
  for (const pid of scopedPkgResult.projectIds) {
    try {
      const list = (await getAllSubcontractorVariationOrders(pid)) || [];
      variationOrders.push(...list);
    } catch (error) {
      console.error('Failed to fetch variation orders:', error);
    }
  }

  return (
    <div className={styles.dashboardContainer} style={{ maxWidth: '1400px' }}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>Subcontracting & Job Order Hub</h1>
          <p>Centralized management for all subcontracting workflows, job orders, and AI validation.</p>
        </div>
      </header>

      {/* KPI Stats Section */}
      <div className={styles.statsGrid} style={{ marginBottom: '40px' }}>
        <div className={styles.statCard}>
          <h3>Active Subcontracts</h3>
          <div className={styles.statValue}>{packages?.length ?? 0}</div>
        </div>
        <div className={styles.statCard}>
          <h3>Active Job Orders</h3>
          <div className={styles.statValue}>{jobOrders?.length ?? 0}</div>
        </div>
        <div className={styles.statCard}>
          <h3>Total Billed Amount</h3>
          <div className={styles.statValue}>₱{(packages?.reduce((sum: number, p: any) => sum + (Array.isArray(p.billings) ? p.billings.reduce((bs: number, b: any) => bs + Number(b.currentGross || 0), 0) : Number(p.totalBilledAmount || 0)), 0) ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        </div>
        <div className={styles.statCard}>
          <h3>Total Payable</h3>
          <div className={styles.statValue}>₱{(packages?.reduce((sum: number, p: any) => sum + (Array.isArray(p.billings) && p.billings.length > 0 ? p.billings.reduce((bs: number, b: any) => bs + Number(b.remainingBalance ?? b.netPayable ?? 0), 0) : Number(p.totalPayable || 0)), 0) ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        </div>
        <div className={styles.statCard}>
          <h3>AI Flags</h3>
          <div className={styles.statValue} style={{ color: '#ef4444' }}>0</div>
        </div>
      </div>

      {/* Modules Grid & Master List */}
      <DashboardClient subModules={subModules} joModules={joModules} packages={packages} jobOrders={jobOrders} variationOrders={variationOrders} />
    </div>
  );
}
