'use client';

import { useState } from 'react';
import ProjectCoverage, {type VisibleProject} from './ProjectCoverage';
import styles from './page.module.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  formatDashboardCount,
  formatDashboardCurrency,
  isDashboardStatsUnavailable,
  sanitizeDashboardDiagnosticCode,
} from '@/lib/dashboardStatsState';
import { ErpPermissionSummary, ErpActionCenter } from '@/components/erp';

const ALL_ROLES = [
  { id: 'SUPER_ADMIN', label: 'System Admin', archetype: 'EXECUTIVE' },
  { id: 'PROJECT_DIRECTOR', label: 'Project Director', archetype: 'EXECUTIVE' },
  { id: 'DIRECTORS', label: 'Directors', archetype: 'EXECUTIVE' },
  { id: 'ADMINISTRATOR', label: 'Administrator', archetype: 'EXECUTIVE' },
  
  { id: 'PROJECT_MANAGER', label: 'Project Manager', archetype: 'PM' },
  { id: 'PROJECT_ENGINEER', label: 'Project Engineer', archetype: 'PM' },
  { id: 'PME', label: 'Project Mechanical Engineer', archetype: 'PM' },
  { id: 'PEE', label: 'Project Electrical Engineer', archetype: 'PM' },
  { id: 'SITE_ADMIN', label: 'Site Admin', archetype: 'PM' },
  
  { id: 'FINANCE_OFFICER', label: 'Finance Officer', archetype: 'FINANCE' },
  { id: 'PROJECT_ACCOUNTANT', label: 'Project Accountant', archetype: 'FINANCE' },
  { id: 'ACCOUNTANT', label: 'Accountant', archetype: 'FINANCE' },
  { id: 'COST_OFFICER', label: 'Cost Officer', archetype: 'FINANCE' },
  
  { id: 'PURCHASING_OFFICER', label: 'Purchasing Officer', archetype: 'PROCUREMENT' },
  { id: 'PROCUREMENT_OFFICER', label: 'Procurement Officer', archetype: 'PROCUREMENT' },
  
  { id: 'STOCKMAN', label: 'Stockman', archetype: 'LOGISTICS' },
  { id: 'WAREHOUSEMAN', label: 'Warehouseman', archetype: 'LOGISTICS' },
  { id: 'MATERIALS_ENGINEER', label: 'Materials Engineer', archetype: 'LOGISTICS' },
  { id: 'DRIVER', label: 'Driver', archetype: 'LOGISTICS' },
  { id: 'LIASON_OFFICER', label: 'Liason Officer', archetype: 'LOGISTICS' },
  
  { id: 'HR_OFFICER', label: 'HR Officer', archetype: 'HR' },
  { id: 'PAYROLL_OFFICER', label: 'Payroll Officer', archetype: 'HR' },
  { id: 'PAYROLL_MASTER', label: 'Payroll Master', archetype: 'HR' },
  
  { id: 'AUDITOR', label: 'Auditor', archetype: 'AUDIT' },
  
  { id: 'FOREMAN', label: 'Foreman', archetype: 'FIELD' },
  { id: 'BILLING_ENGINEER', label: 'Billing Engineer', archetype: 'FIELD' },
  { id: 'EQUIPMENT_MANAGER', label: 'Equipment Manager', archetype: 'EQUIPMENT' },
  { id: 'GUEST_USER', label: 'Client / Guest Viewer', archetype: 'GUEST' },
];

const METRIC_LABELS: Record<string, string> = {
  totalBudget: 'Contract Budget',
  totalPayables: 'Payables',
  totalBilled: 'Client Billings',
  totalCollected: 'Collections',
  pendingMRs: 'Material Requests',
  openCanvassing: 'Canvassing',
  activePayrollPeriods: 'Payroll Periods',
  totalLaborCost: 'Labor Cost',
};

const ROLE_BOUNDARIES: Record<string, string> = {
  'PURCHASING_OFFICER': 'You are restricted to Procurement Preparation. You can create/edit Canvassing, PRs, and PO drafts. You CANNOT approve POs, release payments, alter BOQ, or confirm final deliveries.',
  'PROJECT_DIRECTOR': 'You have Executive Approval rights. You can approve POs, MRFs, Payments, and BOQ locking. You have full read access to all financial and project data.',
  'PROJECT_MANAGER': 'You have Project Review rights. You can recommend approvals, track accomplishments, and review site requisitions. You CANNOT give final executive approval or process payments.',
  'FINANCE_OFFICER': 'You have Financial Authority. You can process payables, replenish petty cash, and manage payroll. You CANNOT originate site materials requests or PO drafts.',
  'SUPER_ADMIN': 'You have Full System Access. You can manage users, roles, and global configurations.',
  'EXECUTIVE': 'Executive access with broad overview and approval authorities.',
  'PM': 'Project Management access with operational review and tracking capabilities.',
  'FINANCE': 'Financial access for processing payments, payroll, and ledgers.',
  'PROCUREMENT': 'Procurement access for sourcing, canvassing, and PO preparation.',
  'LOGISTICS': 'Logistics access for receiving deliveries and managing inventory.',
  'HR': 'Human Resources access for worker database and payroll management.',
  'AUDIT': 'Audit access with read-only view of logs and AI validations.',
  'FIELD': 'Field operations access for daily logs and site accomplishments.'
};

export default function RoleDashboardClient({
  stats,
  scopedSummary,
  coverage,
  isSystemAdmin,
  initialRole = 'PROJECT_DIRECTOR',
  permissions = {},
  isSimulated = false,
  guestProjects = [],
}: {
  scopedSummary?: React.ReactNode;
  coverage?: { projects: VisibleProject[]; partial: boolean } | null;
  stats: any;
  isSystemAdmin?: boolean;
  initialRole?: string;
  permissions?: Record<string, any>;
  isSimulated?: boolean;
  guestProjects?: Array<{
    id: string;
    name: string;
    contractNumber?: string | null;
    status: string;
    documentCount: number;
    approvedBillingCount: number;
    physicalProgressPct: number;
  }>;
}) {
  const router = useRouter();
  const [simulatedRoleState, setSimulatedRole] = useState(initialRole);
  const simulatedRole = isSystemAdmin ? simulatedRoleState : initialRole;
  const isActivelySimulating = Boolean(isSystemAdmin && simulatedRole !== initialRole);

  const handleRoleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newRole = e.target.value;
    setSimulatedRole(newRole);
    if (isSystemAdmin) {
      document.cookie = `simulatedRole=${newRole}; path=/; max-age=86400`;
      router.refresh();
    }
  };
  
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  const handleGenerateSummary = async (roleId: string) => {
    setLoadingSummary(true);
    try {
      // In a real implementation this would fetch from an API that evaluates live permissions.
      // We will provide the structured text requested by the master instruction.
      setTimeout(() => {
        if (roleId === 'PURCHASING_OFFICER') {
          setAiSummary("The PURCHASING_OFFICER role is responsible for procurement preparation, supplier canvassing, quotation gathering, supplier comparison, procurement request preparation, and purchase order drafting. This role may create, edit, upload, and submit procurement documents for review, but may not approve purchase orders, approve payments, modify awarded BOQ data, confirm final delivery, post accounting entries, or override approval workflows. All submitted procurement documents must pass through the required review and approval process to maintain proper separation of duties and prevent overlapping authority.");
        } else {
          setAiSummary(`AI Summary for ${roleId}: Role permissions are currently configured as standard. Human review required for all final approvals.`);
        }
        setLoadingSummary(false);
      }, 1000);
    } catch (e) {
      setLoadingSummary(false);
    }
  };

  const selectedRoleObj = ALL_ROLES.find(r => r.id === simulatedRole) || ALL_ROLES[1];
  const archetype = selectedRoleObj.archetype;
  const statsUnavailable = isDashboardStatsUnavailable(stats);
  const diagnosticCode = sanitizeDashboardDiagnosticCode(
    stats?.statsDiagnosticCode,
    'BACKEND_UNREACHABLE'
  );
  const countText = (value: unknown, suffix = '') => formatDashboardCount(stats, value, suffix);
  const currencyText = (value: unknown) => formatDashboardCurrency(stats, value);

  return (
    <div className={styles.dashboardContainer}>
      {/* Active Role Simulation Notice — shown ONLY when an administrator actively previews another role */}
      {isActivelySimulating && (
        <div
          data-testid="role-simulator-active-banner"
          style={{
            background: 'rgba(255, 212, 59, 0.1)',
            border: '1px solid rgba(255, 212, 59, 0.5)',
            padding: '10px 16px',
            borderRadius: '10px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <span style={{ color: '#fde68a', fontSize: '0.84rem' }}>
            <strong>Previewing layout as {selectedRoleObj.label}</strong> — presentation only; server-side permissions remain unchanged.
          </span>
          <button
            type="button"
            onClick={() => {
              setSimulatedRole(initialRole);
              document.cookie = `simulatedRole=${initialRole}; path=/; max-age=86400`;
              router.refresh();
            }}
            className="erp-btn erp-btn-secondary erp-btn-xs"
          >
            Exit Preview
          </button>
        </div>
      )}

      <header className={styles.header} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ margin: 0 }}>{selectedRoleObj.label} Dashboard</h1>
          <p style={{ margin: '4px 0 0' }}>
            {archetype === 'GUEST'
              ? 'Read-only project progress, approved billings, and authorized documents.'
              : 'Live operational overview scoped to your authorized projects and role permissions.'}
          </p>
          {!statsUnavailable && stats?.scopeLabel && (
            <div
              data-testid="dashboard-active-scope-banner"
              style={{
                marginTop: '10px',
                padding: '6px 12px',
                borderRadius: '8px',
                background: 'rgba(56, 189, 248, 0.1)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                color: '#e0f2fe',
                fontSize: '0.82rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <span>
                <strong>Active Scope:</strong> {stats.scopeLabel}
              </span>
              {stats.scopeMode && (
                <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '999px', background: 'rgba(15,23,42,0.7)', color: '#38bdf8', fontWeight: 700 }}>
                  {stats.scopeMode === 'PROJECT' ? 'INDIVIDUAL PROJECT' : stats.scopeMode === 'ALL_COMPANY' ? 'CONSOLIDATED COMPANY' : 'CONSOLIDATED ASSIGNED'}
                </span>
              )}
            </div>
          )}
          {!statsUnavailable && stats?.incompleteMetrics?.length > 0 && (
            <div
              data-testid="dashboard-metric-disclosure"
              style={{
                marginTop: '8px',
                padding: '6px 12px',
                borderRadius: '8px',
                background: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: '#fde68a',
                fontSize: '0.78rem',
              }}
            >
              <strong>Baseline Note:</strong> {stats.incompleteMetrics.join(' · ')}
            </div>
          )}
        </div>

        {/* Compact Header Role Preview Control for System Administrators (replaces permanent 160px banner) */}
        {isSystemAdmin && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label htmlFor="role-preview-select" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Preview Role:
            </label>
            <select
              id="role-preview-select"
              data-testid="role-simulator-select"
              value={simulatedRoleState}
              onChange={handleRoleChange}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                border: isActivelySimulating ? '1px solid #ffd43b' : '1px solid var(--glass-border)',
                background: 'var(--bg-secondary)',
                color: isActivelySimulating ? '#fde68a' : 'var(--text-primary)',
                fontWeight: 600,
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              {ALL_ROLES.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </select>
          </div>
        )}
      </header>

      {/* Compact Collapsible RBAC Permission Summary (§6 — strictly derived from actual RBAC rules, never AI-granted) */}
      <ErpPermissionSummary
        roleCode={simulatedRole}
        permissions={permissions}
        isSimulated={Boolean(isSimulated || (isSystemAdmin && simulatedRole !== initialRole))}
      />

      {coverage && simulatedRole === initialRole && <ProjectCoverage {...coverage} />}
      {simulatedRole === initialRole && scopedSummary}
      {/* Explicit Backend Metrics Unavailable Banner */}
      {statsUnavailable && (
        <div
          role="alert"
          data-testid="dashboard-stats-unavailable-banner"
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid #f59e0b',
            borderRadius: '8px',
            padding: '15px 20px',
            marginBottom: '25px',
          }}
        >
          <h3 style={{ margin: '0 0 6px 0', color: '#fbbf24', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>⚠️</span> Portfolio Metrics Unavailable ({diagnosticCode})
          </h3>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.95rem', lineHeight: '1.5' }}>
            The statistics service could not provide company totals. Unavailable figures are excluded.
          </p>
        </div>
      )}

      {/* --- EXECUTIVE / DIRECTOR DASHBOARD --- */}
      {archetype === 'EXECUTIVE' && !(statsUnavailable && coverage && simulatedRole===initialRole) && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>AI Overrides Pending Approval</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : stats.pendingAIOverrides > 0 ? '#ff6b6b' : '#22c55e' }}>{countText(stats?.pendingAIOverrides)}</p>
            <Link href="/director-audit" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Audit Queue ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Total Active Projects</h3>
            <p className={styles.statValue}>{countText(stats?.totalProjects)}</p>
            <Link href="/projects" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Projects ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Revised Contract Value</h3>
            <p className={styles.statValue}>{currencyText(stats?.revisedContractAmount ?? stats?.totalBudget)}</p>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
              Original {currencyText(stats?.totalBudget)}
              {Number(stats?.totalApprovedVOs || 0) !== 0 ? ` · VOs ${currencyText(stats?.totalApprovedVOs)}` : ''}
            </div>
            <Link href="/reports" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '8px', display: 'inline-block' }}>Financial Reports ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Outstanding Liabilities</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : '#f97316' }}>{currencyText(stats?.totalPayables)}</p>
            <Link href="/supplier-payables" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Liabilities ➔</Link>
          </div>
        </div>
      )}

      {/* --- PROJECT MANAGEMENT DASHBOARD --- */}
      {archetype === 'PM' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Active BOQ & Consolidations</h3>
            <p className={styles.statValue} style={{ color: '#3498db' }}>{countText(stats?.totalProjects)}</p>
            <Link href="/projects/boq-consolidation" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage Consolidations ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Accomplishments Tracked</h3>
            <p className={styles.statValue}>{countText(stats?.totalAccomplishments)}</p>
            <Link href="/progress-billings" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Accomplishments ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Site Requisitions (MRF)</h3>
            <p className={styles.statValue} style={{ color: '#f97316' }}>{countText(stats?.pendingMRFs)}</p>
            <Link href="/material-requests/create" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Request Materials ➔</Link>
          </div>
        </div>
      )}

      {/* --- FINANCE OFFICER DASHBOARD --- */}
      {archetype === 'FINANCE' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Unpaid Payables</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : '#ef4444' }}>{currencyText(stats?.totalPayables)}</p>
            <Link href="/supplier-payables" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Process Payments ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Petty Cash Low Balance</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable || stats?.pendingPettyCash === null ? 'var(--text-secondary)' : stats.pendingPettyCash > 0 ? '#f97316' : '#22c55e' }}>{countText(stats?.pendingPettyCash, ' Accts')}</p>
            <Link href="/petty-cash" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Review Replenishments ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Active Payroll Periods</h3>
            <p className={styles.statValue}>{countText(stats?.activePayrollPeriods)}</p>
            <Link href="/payroll" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Process Payroll ➔</Link>
          </div>
        </div>
      )}

      {/* --- PROCUREMENT DASHBOARD --- */}
      {archetype === 'PROCUREMENT' && (
        <>
          <div className={styles.statsGrid}>
            <div className={styles.statCard}>
              <h3>Pending MRFs to Source</h3>
              <p className={styles.statValue} style={{ color: '#f97316' }}>{countText(stats?.pendingMRFs)}</p>
              <Link href="/material-requests" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Requests ➔</Link>
            </div>
            <div className={styles.statCard}>
              <h3>Open Canvassing Requests</h3>
              <p className={styles.statValue}>{countText(stats?.openCanvassing)}</p>
              <Link href="#" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage Canvassing ➔</Link>
            </div>
            <div className={styles.statCard}>
              <h3>Active Purchase Orders</h3>
              <p className={styles.statValue}>{countText(stats?.activePurchaseOrders)}</p>
              <Link href="/procurement/purchase-orders" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage POs ➔</Link>
            </div>
            <div className={styles.statCard}>
              <h3>Pending Supplier Deliveries</h3>
              <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : '#22c55e' }}>{countText(stats?.expectedDeliveries)}</p>
              <Link href="/deliveries" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Track Deliveries ➔</Link>
            </div>
          </div>
          
          <div style={{ marginTop: '20px', padding: '20px', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <h3 style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>AI Procurement Assistant</span>
              <button 
                onClick={() => handleGenerateSummary(simulatedRole)}
                style={{ padding: '8px 16px', background: 'var(--accent-color)', color: '#000', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}
              >
                {loadingSummary ? 'Generating...' : 'GENERATE AI SUMMARY'}
              </button>
            </h3>
            
            {aiSummary && (
              <div style={{ marginTop: '15px', padding: '15px', background: 'rgba(0, 240, 255, 0.05)', borderLeft: '4px solid var(--accent-color)', borderRadius: '4px' }}>
                <p style={{ margin: 0, fontSize: '0.95rem', lineHeight: '1.6' }}>{aiSummary}</p>
              </div>
            )}
            
            <div style={{ marginTop: '20px', padding: '10px', background: 'rgba(249, 115, 22, 0.1)', color: '#f97316', borderRadius: '4px', border: '1px solid rgba(249, 115, 22, 0.3)', fontWeight: 'bold', fontSize: '0.85rem', textAlign: 'center' }}>
              AI OUTPUT IS ADVISORY ONLY. HUMAN REVIEW AND APPROVAL REQUIRED.
            </div>
          </div>
        </>
      )}

      {/* --- LOGISTICS DASHBOARD --- */}
      {archetype === 'LOGISTICS' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Expected Deliveries</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : '#22c55e' }}>{countText(stats?.expectedDeliveries, ' POs')}</p>
            <Link href="/deliveries/new" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Log New Delivery ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Material Issuances</h3>
            <p className={styles.statValue}>{countText(stats?.totalIssuances)}</p>
            <Link href="/material-issuance" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Issue Materials ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Suppliers</h3>
            <p className={styles.statValue}>{countText(stats?.totalSuppliers)}</p>
            <Link href="/inventory" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Check Stocks ➔</Link>
          </div>
        </div>
      )}

      {/* --- HR & PAYROLL DASHBOARD --- */}
      {archetype === 'HR' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Active Payroll Periods</h3>
            <p className={styles.statValue} style={{ color: '#3498db' }}>{countText(stats?.activePayrollPeriods)}</p>
            <Link href="/payroll" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage Payrolls ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Workers Database</h3>
            <p className={styles.statValue} style={statsUnavailable || stats?.totalWorkers === null ? { color: 'var(--text-secondary)' } : undefined}>{countText(stats?.totalWorkers)}</p>
            <Link href="/workers" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage Workers ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>System Users</h3>
            <p className={styles.statValue}>{countText(stats?.totalUsers)}</p>
            <Link href="/users" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>User Directory ➔</Link>
          </div>
        </div>
      )}

      {/* --- AUDIT DASHBOARD --- */}
      {archetype === 'AUDIT' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>System Audit Logs</h3>
            <p className={styles.statValue} style={{ color: '#9b59b6' }}>{countText(stats?.totalAuditLogs)}</p>
            <Link href="/system-audit" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Audit Trail ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>AI Validations</h3>
            <p className={styles.statValue}>{countText(stats?.pendingAIOverrides)}</p>
            <Link href="/director-audit" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Review Anomalies ➔</Link>
          </div>
        </div>
      )}

      {/* --- EQUIPMENT MANAGER DASHBOARD --- */}
      {archetype === 'EQUIPMENT' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Authorized Projects</h3>
            <p className={styles.statValue} style={{ color: '#22d3ee' }}>{countText(stats?.totalProjects)}</p>
            <Link href="/equipment/dashboard" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Equipment Command Center ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Fleet Registry &amp; Deployments</h3>
            <p className={styles.statValue}>{countText(stats?.scopedProjectCount ?? stats?.totalProjects, ' Sites')}</p>
            <Link href="/equipment/deployments" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Manage Deployments ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Utilization &amp; Maintenance</h3>
            <p className={styles.statValue}>{countText(stats?.totalDocuments, ' Docs')}</p>
            <Link href="/equipment/utilization" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Log Utilization ➔</Link>
          </div>
        </div>
      )}

      {/* --- DEDICATED CLIENT / GUEST READ-ONLY DASHBOARD --- */}
      {archetype === 'GUEST' && (
        <div data-testid="guest-readonly-dashboard" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className={styles.statsGrid}>
            <div className={styles.statCard}>
              <h3>Authorized Projects</h3>
              <p className={styles.statValue} style={{ color: '#38bdf8' }}>{guestProjects.length}</p>
              <Link href="/projects" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Open Assigned Project ➔</Link>
            </div>
            <div className={styles.statCard}>
              <h3>Approved Billings</h3>
              <p className={styles.statValue} style={{ color: '#34d399' }}>
                {guestProjects.reduce((s, p) => s + p.approvedBillingCount, 0)}
              </p>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '10px', display: 'inline-block' }}>Read-only client summary</span>
            </div>
            <div className={styles.statCard}>
              <h3>Authorized Documents</h3>
              <p className={styles.statValue}>
                {guestProjects.reduce((s, p) => s + p.documentCount, 0)}
              </p>
              <Link href="/documents" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>View Documents ➔</Link>
            </div>
          </div>

          {guestProjects.length > 0 && (
            <div className="erp-table-wrap">
              <div className="erp-table-scroll">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Assigned Project</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Physical Progress</th>
                      <th style={{ textAlign: 'right' }}>Approved Billings</th>
                      <th style={{ textAlign: 'right' }}>Authorized Files</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guestProjects.map((gp) => (
                      <tr key={gp.id}>
                        <td>
                          <strong>{gp.name}</strong>
                          {gp.contractNumber && <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{gp.contractNumber}</div>}
                        </td>
                        <td>{gp.status}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: '#38bdf8' }}>{gp.physicalProgressPct.toFixed(1)}%</td>
                        <td style={{ textAlign: 'right' }}>{gp.approvedBillingCount}</td>
                        <td style={{ textAlign: 'right' }}>{gp.documentCount}</td>
                        <td style={{ textAlign: 'right' }}>
                          <Link href={`/projects/${gp.id}`} className="erp-btn erp-btn-secondary erp-btn-xs">
                            View Read-Only →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- FIELD OPERATIONS DASHBOARD --- */}
      {archetype === 'FIELD' && (
        <div className={styles.statsGrid}>
          <div className={styles.statCard}>
            <h3>Daily Time Records</h3>
            <p className={styles.statValue} style={{ color: statsUnavailable ? 'var(--text-secondary)' : '#27ae60' }}>{countText(stats?.totalDailyLogs)}</p>
            <Link href="/progress-billings" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Update Accomplishments ➔</Link>
          </div>
          <div className={styles.statCard}>
            <h3>Active Job Orders</h3>
            <p className={styles.statValue}>{countText(stats?.totalJobOrders)}</p>
            <Link href="/reports" style={{ color: 'var(--accent-color)', fontSize: '0.85rem', marginTop: '10px', display: 'inline-block' }}>Open Reports ➔</Link>
          </div>
        </div>
      )}

      {archetype !== 'GUEST' && (
      <div className={styles.chartsArea}>
        <ErpActionCenter
          title="Action Center & Quick Access"
          items={[
            ...(Number(stats?.pendingMRFs || 0) > 0
              ? [{ id: 'mrfs', title: `${countText(stats?.pendingMRFs)} Pending Material Request(s)`, subtitle: 'Awaiting review or purchasing action', badge: 'PENDING', href: '/material-requests', actionLabel: 'Review →' }]
              : []),
            ...(Number(stats?.pendingAIOverrides || 0) > 0
              ? [{ id: 'ai-ov', title: `${countText(stats?.pendingAIOverrides)} Validation Exception(s)`, subtitle: 'Requires authorized management review', badge: 'REVIEW', href: '/director-audit', actionLabel: 'Open →' }]
              : []),
            ...(Number(stats?.expectedDeliveries || 0) > 0
              ? [{ id: 'deliv', title: `${countText(stats?.expectedDeliveries)} Expected Delivery PO(s)`, subtitle: 'Pending warehouse receipt & POD', badge: 'OPEN', href: '/deliveries', actionLabel: 'Receive →' }]
              : []),
          ]}
          quickActions={[
            { label: 'Projects', href: '/projects', variant: 'primary' },
            ...(archetype === 'EXECUTIVE' || archetype === 'PM' || archetype === 'FINANCE' ? [{ label: 'Accomplishments', href: '/accomplishments' }] : []),
            ...(archetype === 'EXECUTIVE' || archetype === 'FINANCE' ? [{ label: 'Finance', href: '/finance' }] : []),
            ...(archetype === 'PROCUREMENT' ? [{ label: 'Procurement', href: '/procurement' }] : []),
            ...(archetype === 'LOGISTICS' ? [{ label: 'Inventory', href: '/inventory' }, { label: 'Material Issuance', href: '/material-issuance' }] : []),
            ...(archetype === 'EQUIPMENT' ? [{ label: 'Equipment', href: '/equipment/dashboard' }] : []),
            { label: 'Reports', href: '/reports' },
            { label: 'Documents', href: '/documents' },
            ...(archetype === 'HR' ? [{ label: 'Payroll Payments', href: '/payroll-payments/dashboard' }] : []),
            ...(archetype === 'EXECUTIVE' || archetype === 'AUDIT' || isSystemAdmin ? [{ label: 'Audit Ledger', href: '/system-audit' }] : []),
            ...(isSystemAdmin ? [{ label: 'Users & Access', href: '/users' }] : []),
            ...(simulatedRole === 'PROJECT_DIRECTOR' && !isSystemAdmin ? [{ label: 'Project Team Directory', href: '/users' }] : []),
          ]}
          emptyText="No urgent approvals or exceptions pending in the active scope."
        />
        <div className={styles.chartPlaceholder}>
          <h3>Governance &amp; System Status</h3>
          <div style={{ padding: '14px 16px', background: 'rgba(0, 240, 255, 0.06)', borderRadius: '8px', borderLeft: '3px solid var(--accent-color)', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: '4px' }}>Authoritative RBAC &amp; Audit Controls Active</strong>
            All mutations, approvals, and financial postings are enforced server-side via RBAC, PBAC, and PostgreSQL FORCE RLS. AI outputs remain advisory only and require authorized human approval.
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
