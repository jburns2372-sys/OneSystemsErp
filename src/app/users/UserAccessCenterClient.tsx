'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Shield, UserPlus, Users, KeyRound, Lock } from 'lucide-react';
import {
  ErpModuleShell,
  ErpKpiStrip,
  ErpFilterToolbar,
  ErpDataTable,
  ErpStatusBadge,
  ErpDetailDrawer,
  ErpActionCenter,
  ErpPermissionMatrix,
  formatRoleLabel,
  formatDateManila,
  type ErpColumn,
  type ErpTabItem,
  type MatrixPermissionRow,
} from '@/components/erp';
import ManageRolesModal from './ManageRolesModal';
import AddUserWizardModal from './AddUserWizardModal';
import { updateUserAccountStatusAction, revokeUserSessionsAction } from '@/app/actions/user';

type UserTab = 'OVERVIEW' | 'USERS' | 'ROLES' | 'ASSIGNMENTS' | 'ACTIVITY';

const COMPANY_WIDE_ROLES = new Set([
  'SUPER_ADMIN',
  'SYSTEM_ADMIN',
  'PRESIDENT',
  'VP_OPERATIONS',
  'PROJECT_DIRECTOR',
  'DIRECTORS',
  'ADMINISTRATOR',
  'ADMIN',
]);

export default function UserAccessCenterClient({
  users,
  roles,
  rbacRoles,
  modules,
  permissions,
  assignments,
  companyAssignments = [],
  companies = [],
  projects,
  auditLogs,
  currentAdminId,
  readOnlyDirectory = false,
}: {
  users: any[];
  roles: string[];
  rbacRoles: any[];
  modules: any[];
  permissions: any[];
  assignments: any[];
  companyAssignments?: any[];
  companies?: Array<{ id: string; code: string; legalName: string }>;
  projects: Array<{ id: string; name: string; contractNumber?: string | null; status?: string | null }>;
  auditLogs: any[];
  currentAdminId: string;
  readOnlyDirectory?: boolean;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<UserTab>(readOnlyDirectory ? 'USERS' : 'OVERVIEW');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [assignMode, setAssignMode] = useState<'BY_USER' | 'BY_PROJECT'>('BY_USER');
  const [selectedRoleId, setSelectedRoleId] = useState<string>(rbacRoles[0]?.id || '');
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [showAddWizard, setShowAddWizard] = useState(false);
  const [showManageRoles, setShowManageRoles] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ user: any; action: 'SUSPEND' | 'DEACTIVATE' | 'REACTIVATE' | 'REVOKE_SESSIONS' } | null>(null);
  const [busy, setBusy] = useState(false);

  const assignmentsByUser = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const a of assignments) {
      const list = map.get(a.userId) || [];
      list.push(a);
      map.set(a.userId, list);
    }
    return map;
  }, [assignments]);

  const companyAssignmentsByUser = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const ca of companyAssignments) {
      const list = map.get(ca.userId) || [];
      list.push(ca);
      map.set(ca.userId, list);
    }
    return map;
  }, [companyAssignments]);

  const metrics = useMemo(() => {
    const active = users.filter((u) => String(u.status || 'ACTIVE').toUpperCase() === 'ACTIVE').length;
    const inactive = users.filter((u) => String(u.status || '').toUpperCase() === 'INACTIVE').length;
    const suspended = users.filter((u) => String(u.status || '').toUpperCase() === 'SUSPENDED').length;
    const assigned = users.filter((u) => (assignmentsByUser.get(u.id) || []).some((a) => String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE')).length;
    const companyWide = users.filter((u) => COMPANY_WIDE_ROLES.has(String(u.role || '').toUpperCase())).length;
    const locked = users.filter((u) => u.lockedUntil && new Date(u.lockedUntil) > new Date()).length;
    const failedAttempts = users.filter((u) => Number(u.failedLoginAttempts || 0) > 0).length;
    const unassignedNonAdmin = users.filter(
      (u) =>
        !COMPANY_WIDE_ROLES.has(String(u.role || '').toUpperCase()) &&
        !(assignmentsByUser.get(u.id) || []).some((a) => String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE')
    );
    return { active, inactive, suspended, assigned, companyWide, locked, failedAttempts, unassignedNonAdmin };
  }, [users, assignmentsByUser]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const uAssigns = (assignmentsByUser.get(u.id) || []).filter((a) => String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE');
      if (roleFilter !== 'ALL' && String(u.role || '').toUpperCase() !== roleFilter) return false;
      if (statusFilter !== 'ALL' && String(u.status || 'ACTIVE').toUpperCase() !== statusFilter) return false;
      if (projectFilter !== 'ALL' && !uAssigns.some((a) => a.projectId === projectFilter)) return false;
      if (!q) return true;
      return (
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        formatRoleLabel(u.role).toLowerCase().includes(q) ||
        String(u.role || '').toLowerCase().includes(q) ||
        String(u.department || '').toLowerCase().includes(q)
      );
    });
  }, [users, assignmentsByUser, search, roleFilter, statusFilter, projectFilter]);

  const selectedRolePerms: MatrixPermissionRow[] = useMemo(() => {
    if (!selectedRoleId) return [];
    return permissions
      .filter((p) => p.roleId === selectedRoleId)
      .map((p) => ({
        moduleName: p.moduleName || 'UNKNOWN',
        canView: Boolean(p.canView),
        canCreate: Boolean(p.canCreate),
        canEdit: Boolean(p.canEdit),
        canDelete: Boolean(p.canDelete),
        canSubmit: Boolean(p.canSubmit),
        canApprove: Boolean(p.canApprove),
        canReject: Boolean(p.canReject),
        canPost: Boolean(p.canPost),
        canExport: Boolean(p.canExport),
      }));
  }, [selectedRoleId, permissions]);

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setBusy(true);
    try {
      let res: { success: boolean; error?: string };
      if (confirmAction.action === 'REVOKE_SESSIONS') {
        res = await revokeUserSessionsAction(confirmAction.user.id);
      } else {
        const nextStatus =
          confirmAction.action === 'SUSPEND'
            ? 'SUSPENDED'
            : confirmAction.action === 'DEACTIVATE'
              ? 'INACTIVE'
              : 'ACTIVE';
        res = await updateUserAccountStatusAction(confirmAction.user.id, nextStatus);
      }
      if (!res.success) {
        toast.error(res.error || 'Action failed.');
      } else {
        toast.success(`Action ${confirmAction.action} completed for ${confirmAction.user.email}.`);
        setConfirmAction(null);
        setSelectedUser(null);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const userCols: ErpColumn<any>[] = [
    {
      key: 'name',
      label: 'Full Name & Email',
      sortable: true,
      render: (u) => (
        <div>
          <strong style={{ color: '#f8fafc' }}>{u.name || 'Unnamed User'}</strong>
          <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{u.email || '—'}</div>
        </div>
      ),
    },
    { key: 'department', label: 'Department', render: (u) => u.department || '—' },
    {
      key: 'role',
      label: 'Assigned Role',
      sortable: true,
      render: (u) => (
        <span title={`Internal role key: ${u.role}`}>
          <ErpStatusBadge label={formatRoleLabel(u.role)} tone="info" size="xs" />
        </span>
      ),
    },
    {
      key: 'companies',
      label: 'Contractor Companies',
      render: (u) => {
        const isGlobal = ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(String(u.role || '').toUpperCase());
        const activeC = (companyAssignmentsByUser.get(u.id) || []).filter((c) => String(c.status || '').toUpperCase() === 'ACTIVE');
        if (isGlobal) {
          return <span style={{ color: '#67e8f9', fontSize: '0.76rem', fontWeight: 600 }}>All Companies ({companies.length || 'Global'})</span>;
        }
        if (activeC.length === 0) {
          return <span style={{ color: '#94a3b8', fontSize: '0.76rem' }}>None</span>;
        }
        return (
          <span style={{ fontSize: '0.76rem', color: '#e2e8f0' }}>
            {activeC.map((c) => c.company?.code || c.company?.legalName || 'Company').join(', ')}
          </span>
        );
      },
    },
    {
      key: 'projects',
      label: 'Assigned Projects / Scope',
      render: (u) => {
        const activeList = (assignmentsByUser.get(u.id) || []).filter((a) => String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE');
        const isWide = COMPANY_WIDE_ROLES.has(String(u.role || '').toUpperCase());
        if (isWide) return <span style={{ color: '#c4b5fd', fontSize: '0.78rem', fontWeight: 600 }}>Company-Wide ({activeList.length} explicit)</span>;
        if (activeList.length === 0) return <span style={{ color: '#fbbf24', fontSize: '0.76rem' }}>Unassigned</span>;
        return (
          <span style={{ fontSize: '0.78rem', color: '#cbd5e1' }}>
            {activeList.map((a) => a.project?.contractNumber || a.project?.name || 'Project').join(', ')}
          </span>
        );
      },
    },
    { key: 'status', label: 'Status', sortable: true, render: (u) => <ErpStatusBadge label={u.status || 'ACTIVE'} size="xs" /> },
    ...(!readOnlyDirectory
      ? [
          {
            key: 'lastLoginAt',
            label: 'Last Login',
            sortable: true,
            sortValue: (u: any) => (u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0),
            render: (u: any) => formatDateManila(u.lastLoginAt, true),
          } as ErpColumn<any>,
        ]
      : []),
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (u) => (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
          <button type="button" onClick={(e) => { e.stopPropagation(); setSelectedUser(u); }} className="erp-btn erp-btn-secondary erp-btn-xs">
            Details
          </button>
          {!readOnlyDirectory && (
            <Link href={`/users/${u.id}`} className="erp-btn erp-btn-ghost erp-btn-xs" onClick={(e) => e.stopPropagation()}>
              Manage
            </Link>
          )}
        </div>
      ),
    },
  ];

  const tabs: ErpTabItem[] = readOnlyDirectory
    ? [
        { id: 'USERS', label: 'Project Personnel', badge: users.length },
        { id: 'ASSIGNMENTS', label: 'By Supervised Project', badge: assignments.length },
      ]
    : [
        { id: 'OVERVIEW', label: 'Overview' },
        { id: 'USERS', label: 'Users', badge: users.length },
        { id: 'ROLES', label: 'Roles & Permissions', badge: rbacRoles.length },
        { id: 'ASSIGNMENTS', label: 'Project Assignments', badge: assignments.length },
        { id: 'ACTIVITY', label: 'Activity & Security', badge: auditLogs.length },
      ];

  return (
    <ErpModuleShell
      title={readOnlyDirectory ? 'Project Team Directory' : 'User & Access Management Center'}
      subtitle={
        readOnlyDirectory
          ? 'Read-only personnel directory restricted to users assigned to projects you are authorized to supervise.'
          : 'Centralized directory, role permission matrix, project access boundaries, and security audit visibility. Existing accounts and credentials are preserved.'
      }
      scopeLabel={readOnlyDirectory ? `${projects.length} Supervised Project${projects.length === 1 ? '' : 's'} (Read-Only)` : 'System-Wide Administration'}
      scopeMode={readOnlyDirectory ? 'Supervised' : 'Global'}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: readOnlyDirectory ? 'Project Team Directory' : 'Users & Access' }]}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => { setActiveTab(id as UserTab); setSearch(''); }}
      testId={readOnlyDirectory ? 'project-team-directory-readonly' : 'user-access-management-center'}
      actions={
        readOnlyDirectory ? (
          <Link href="/projects" className="erp-btn erp-btn-secondary erp-btn-sm">
            View Supervised Projects →
          </Link>
        ) : (
          <>
            <Link href="/admin/security" className="erp-btn erp-btn-secondary erp-btn-sm">
              <Shield size={14} /> Security (SOC)
            </Link>
            <button type="button" onClick={() => setShowManageRoles(true)} className="erp-btn erp-btn-secondary erp-btn-sm">
              <KeyRound size={14} /> Manage Roles
            </button>
            <button type="button" onClick={() => setShowAddWizard(true)} className="erp-btn erp-btn-primary erp-btn-sm" data-testid="btn-open-add-user-wizard">
              <UserPlus size={14} /> + Add User
            </button>
          </>
        )
      }
    >
      <ErpKpiStrip
        items={
          readOnlyDirectory
            ? [
                { label: 'Supervised Team Members', value: users.length, sublabel: 'Restricted to authorized projects only', accent: 'cyan', testId: 'ptd-total-users' },
                { label: 'Active Personnel', value: metrics.active, sublabel: 'Current active project team', accent: 'green' },
                { label: 'Supervised Projects', value: projects.length, sublabel: 'Within Director scope', accent: 'blue' },
                { label: 'Active Assignments', value: assignments.length, sublabel: 'Read-only directory visibility', accent: 'purple' },
              ]
            : [
                { label: 'Total Users', value: users.length, sublabel: 'System-wide (no secrets exposed)', accent: 'cyan', testId: 'uam-total-users' },
                { label: 'Active Accounts', value: metrics.active, sublabel: `${metrics.inactive} inactive · ${metrics.suspended} suspended`, accent: 'green' },
                { label: 'Project Assigned', value: metrics.assigned, sublabel: `${assignments.length} explicit assignment rows`, accent: 'blue' },
                { label: 'Company-Wide Eligible', value: metrics.companyWide, sublabel: 'Admin / Executive roles', accent: 'purple' },
                { label: 'MFA Enrollment', value: 'Not Tracked', sublabel: 'Auth/session MFA managed externally', accent: 'neutral' },
                { label: 'Security Exceptions', value: metrics.locked, sublabel: `${metrics.failedAttempts} acct(s) w/ failed attempts`, accent: metrics.locked > 0 ? 'red' : 'green' },
              ]
        }
      />

      {activeTab === 'OVERVIEW' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: '16px' }}>
          <ErpActionCenter
            title="Administrative Action Center"
            items={[
              ...metrics.unassignedNonAdmin.map((u) => ({
                id: `unassigned-${u.id}`,
                title: `${u.name || u.email} has no project assignment`,
                subtitle: `${formatRoleLabel(u.role)} — assign projects before site access`,
                badge: 'UNASSIGNED',
                href: `/users/${u.id}`,
                actionLabel: 'Assign →',
              })),
              ...(metrics.locked > 0
                ? [{ id: 'locked', title: `${metrics.locked} account(s) currently locked`, subtitle: 'Review under Activity & Security or SOC', badge: 'LOCKED', onClick: () => setActiveTab('ACTIVITY'), actionLabel: 'Review →' }]
                : []),
            ]}
            quickActions={[
              { label: 'Browse Directory', onClick: () => setActiveTab('USERS'), variant: 'primary' },
              { label: 'View Role Matrix', onClick: () => setActiveTab('ROLES') },
              { label: 'Project Assignments', onClick: () => setActiveTab('ASSIGNMENTS') },
              { label: 'Activity & Security', onClick: () => setActiveTab('ACTIVITY') },
              { label: 'Compliance Reports', href: '/reports?group=compliance' },
            ]}
            emptyText="All non-admin accounts are assigned and zero accounts are currently locked."
          />

          <div className="erp-card">
            <h3 className="erp-section-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Users size={16} color="#22d3ee" /> Role Distribution Summary
            </h3>
            <div style={{ display: 'grid', gap: '6px' }}>
              {Array.from(
                users.reduce((acc: Map<string, number>, u: any) => {
                  const r = String(u.role || 'UNASSIGNED');
                  acc.set(r, (acc.get(r) || 0) + 1);
                  return acc;
                }, new Map<string, number>())
              )
                .sort((a, b) => b[1] - a[1])
                .slice(0, 8)
                .map(([r, cnt]) => (
                  <div key={r} className="erp-action-item" style={{ padding: '7px 10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{formatRoleLabel(r)}</span>
                    <ErpStatusBadge label={`${cnt}`} tone="info" size="xs" />
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'USERS' && (
        <>
          <ErpFilterToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search name, email, role, or department…"
            filters={[
              {
                id: 'role',
                label: 'Role filter',
                value: roleFilter,
                onChange: setRoleFilter,
                options: [
                  { value: 'ALL', label: 'All Roles' },
                  ...Array.from(new Set(users.map((u) => String(u.role || '')))).sort().map((r) => ({ value: r, label: formatRoleLabel(r) })),
                ],
              },
              {
                id: 'status',
                label: 'Status filter',
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: 'ALL', label: 'All Statuses' },
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'INACTIVE', label: 'Inactive' },
                  { value: 'SUSPENDED', label: 'Suspended' },
                ],
              },
              {
                id: 'project',
                label: 'Project filter',
                value: projectFilter,
                onChange: setProjectFilter,
                options: [
                  { value: 'ALL', label: 'All Projects' },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ],
              },
            ]}
            resultCount={`${filteredUsers.length} of ${users.length} user(s)`}
            onReset={() => { setSearch(''); setRoleFilter('ALL'); setStatusFilter('ALL'); setProjectFilter('ALL'); }}
          />
          <ErpDataTable
            columns={userCols}
            rows={filteredUsers}
            onRowClick={(u) => setSelectedUser(u)}
            emptyMessage="No users match your search and filters."
            testId="uam-users-directory-table"
            pageSize={25}
          />
        </>
      )}

      {activeTab === 'ROLES' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: '16px', alignItems: 'start' }} data-testid="uam-roles-panel">
          <div className="erp-card" style={{ gap: '6px' }}>
            <h3 className="erp-section-title" style={{ marginBottom: '4px' }}>System Roles ({rbacRoles.length})</h3>
            {rbacRoles.map((r) => {
              const count = users.filter((u) => String(u.role || '').toUpperCase() === String(r.roleCode || r.roleName).toUpperCase()).length;
              const isSelected = r.id === selectedRoleId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoleId(r.id)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '9px 10px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    background: isSelected ? 'rgba(0, 240, 255, 0.14)' : 'rgba(255,255,255,0.02)',
                    border: isSelected ? '1px solid rgba(0, 240, 255, 0.45)' : '1px solid rgba(255,255,255,0.07)',
                    color: '#f8fafc',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{formatRoleLabel(r.roleCode || r.roleName)}</div>
                    <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>{r.roleCode || r.roleName}</div>
                  </div>
                  <ErpStatusBadge label={`${count}`} tone="neutral" size="xs" />
                </button>
              );
            })}
          </div>

          <div className="erp-card">
            <div className="erp-card-header">
              <div>
                <h3 className="erp-section-title">
                  Effective Permissions Matrix — {formatRoleLabel(rbacRoles.find((r) => r.id === selectedRoleId)?.roleCode || rbacRoles.find((r) => r.id === selectedRoleId)?.roleName)}
                </h3>
                <p className="erp-empty-inline" style={{ fontSize: '0.78rem', marginTop: '2px' }}>
                  Read directly from authoritative <code>RolePermission</code> records. Project access requires explicit assignment. Separation-of-duties controls remain enforced server-side.
                </p>
              </div>
              <button type="button" onClick={() => setShowManageRoles(true)} className="erp-btn erp-btn-secondary erp-btn-sm">
                Edit via Manage Roles
              </button>
            </div>
            <ErpPermissionMatrix rows={selectedRolePerms} />
          </div>
        </div>
      )}

      {activeTab === 'ASSIGNMENTS' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="uam-assignments-panel">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setAssignMode('BY_USER')} className={`erp-btn erp-btn-sm ${assignMode === 'BY_USER' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>By User</button>
            <button type="button" onClick={() => setAssignMode('BY_PROJECT')} className={`erp-btn erp-btn-sm ${assignMode === 'BY_PROJECT' ? 'erp-btn-primary' : 'erp-btn-secondary'}`}>By Project</button>
          </div>
          {assignMode === 'BY_USER' ? (
            <ErpDataTable
              columns={[
                { key: 'user', label: 'User', sortable: true, sortValue: (a) => a.user?.name || '', render: (a) => <><strong>{a.user?.name || '—'}</strong><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{a.user?.email}</div></> },
                { key: 'project', label: 'Assigned Project', sortable: true, sortValue: (a) => a.project?.name || '', render: (a) => `${a.project?.name || '—'}${a.project?.contractNumber ? ` (${a.project.contractNumber})` : ''}` },
                { key: 'projectRole', label: 'Project Role', render: (a) => <ErpStatusBadge label={formatRoleLabel(a.projectRole)} tone="info" size="xs" /> },
                { key: 'accessLevel', label: 'Access Level', render: (a) => a.accessLevel || 'standard' },
                { key: 'status', label: 'Status', render: (a) => <ErpStatusBadge label={a.assignmentStatus} size="xs" /> },
                ...(!readOnlyDirectory
                  ? [
                      {
                        key: 'action',
                        label: 'Manage',
                        align: 'right' as const,
                        render: (a: any) => <Link href={`/users/${a.userId}`} className="erp-btn erp-btn-secondary erp-btn-xs">Edit Access</Link>,
                      },
                    ]
                  : []),
              ]}
              rows={assignments}
              emptyMessage="No explicit project assignments found."
            />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: '12px' }}>
              {projects.map((p) => {
                const pAssigns = assignments.filter((a) => a.projectId === p.id && String(a.assignmentStatus || '').toUpperCase() === 'ACTIVE');
                return (
                  <div key={p.id} className="erp-card">
                    <div className="erp-card-header">
                      <div>
                        <h3 className="erp-section-title">{p.name}</h3>
                        <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>{p.contractNumber || p.id}</div>
                      </div>
                      <ErpStatusBadge label={`${pAssigns.length} users`} tone="info" size="xs" />
                    </div>
                    <div style={{ display: 'grid', gap: '6px' }}>
                      {pAssigns.map((a) => (
                        <div key={a.id} className="erp-action-item" style={{ padding: '7px 10px' }}>
                          <div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>{a.user?.name || a.user?.email}</div>
                            <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{formatRoleLabel(a.projectRole)}</div>
                          </div>
                          {!readOnlyDirectory && (
                            <Link href={`/users/${a.userId}`} className="erp-btn erp-btn-ghost erp-btn-xs">Manage →</Link>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'ACTIVITY' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="uam-activity-panel">
          <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
            <div>
              <strong>Security Governance:</strong> Passwords, hashes, session tokens, and MFA secrets are never exposed here. For threat monitoring and deep forensics, open the Security Operations Center.
            </div>
            <Link href="/admin/security" className="erp-btn erp-btn-primary erp-btn-xs">Open Security (SOC) →</Link>
          </div>
          <ErpDataTable
            columns={[
              { key: 'createdAt', label: 'Timestamp', sortable: true, sortValue: (l) => new Date(l.createdAt).getTime(), render: (l) => formatDateManila(l.createdAt, true) },
              { key: 'moduleName', label: 'Module', sortable: true, render: (l) => <strong>{l.moduleName}</strong> },
              { key: 'actionType', label: 'Event / Action', sortable: true, render: (l) => <ErpStatusBadge label={l.actionType} tone="neutral" size="xs" /> },
              { key: 'userId', label: 'Actor ID', render: (l) => <code>{l.userId || 'system'}</code> },
              { key: 'transactionId', label: 'Target Ref', render: (l) => <code>{l.transactionId || '—'}</code> },
            ]}
            rows={auditLogs}
            emptyMessage="No recent administrative or security audit events recorded."
          />
        </div>
      )}

      {/* User Detail Slide-Over Drawer (§19.4 & V5.0 Decision 2 Read-Only Mode) */}
      <ErpDetailDrawer
        open={Boolean(selectedUser)}
        title={selectedUser?.name || selectedUser?.email || ''}
        subtitle={selectedUser ? `${formatRoleLabel(selectedUser.role)} · ${selectedUser.email}` : ''}
        onClose={() => setSelectedUser(null)}
        headerActions={
          !readOnlyDirectory && selectedUser && (
            <Link href={`/users/${selectedUser.id}`} className="erp-btn erp-btn-primary erp-btn-xs">
              Edit Profile &amp; Access →
            </Link>
          )
        }
        testId="uam-user-detail-drawer"
      >
        {selectedUser && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '0.84rem' }}>
              <div><span style={{ color: 'var(--text-secondary)' }}>Status:</span> <ErpStatusBadge label={selectedUser.status || 'ACTIVE'} size="xs" /></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Department:</span> <strong>{selectedUser.department || '—'}</strong></div>
              {!readOnlyDirectory && (
                <>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Last Login:</span> <strong>{formatDateManila(selectedUser.lastLoginAt, true)}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Session Version:</span> <strong>v{selectedUser.sessionVersion ?? 1}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Failed Logins:</span> <strong>{selectedUser.failedLoginAttempts ?? 0}</strong></div>
                  <div><span style={{ color: 'var(--text-secondary)' }}>Locked Until:</span> <strong>{selectedUser.lockedUntil ? formatDateManila(selectedUser.lockedUntil, true) : 'Not Locked'}</strong></div>
                </>
              )}
            </div>

            <div>
              <h4 className="erp-section-title" style={{ marginBottom: '8px' }}>Supervised Project Assignments</h4>
              {(assignmentsByUser.get(selectedUser.id) || []).length === 0 ? (
                <p className="erp-empty-inline">
                  {COMPANY_WIDE_ROLES.has(String(selectedUser.role || '').toUpperCase())
                    ? 'Company-wide administrative/executive role.'
                    : 'No explicit project assignments.'}
                </p>
              ) : (
                <div style={{ display: 'grid', gap: '6px' }}>
                  {(assignmentsByUser.get(selectedUser.id) || []).map((a: any) => (
                    <div key={a.id} className="erp-action-item" style={{ padding: '8px 10px' }}>
                      <span>{a.project?.name || a.projectId}</span>
                      <ErpStatusBadge label={formatRoleLabel(a.projectRole)} tone="info" size="xs" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {!readOnlyDirectory && (
              <div className="erp-card">
                <h4 className="erp-section-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Lock size={14} color="#fbbf24" /> Account Lifecycle Actions
                </h4>
                <p className="erp-empty-inline" style={{ fontSize: '0.76rem' }}>
                  Deactivation is preferred over deletion to preserve historical audit ownership. Sensitive actions require explicit confirmation.
                </p>
                <div className="erp-quick-actions">
                  <button type="button" className="erp-btn erp-btn-secondary erp-btn-xs" onClick={() => setConfirmAction({ user: selectedUser, action: 'REVOKE_SESSIONS' })}>
                    Revoke Active Sessions
                  </button>
                  {String(selectedUser.status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? (
                    <>
                      <button type="button" className="erp-btn erp-btn-danger erp-btn-xs" disabled={selectedUser.id === currentAdminId} onClick={() => setConfirmAction({ user: selectedUser, action: 'SUSPEND' })}>
                        Suspend Account
                      </button>
                      <button type="button" className="erp-btn erp-btn-danger erp-btn-xs" disabled={selectedUser.id === currentAdminId} onClick={() => setConfirmAction({ user: selectedUser, action: 'DEACTIVATE' })}>
                        Deactivate Account
                      </button>
                    </>
                  ) : (
                    <button type="button" className="erp-btn erp-btn-primary erp-btn-xs" onClick={() => setConfirmAction({ user: selectedUser, action: 'REACTIVATE' })}>
                      Reactivate Account
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </ErpDetailDrawer>

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="erp-drawer-backdrop" role="dialog" aria-modal="true" style={{ justifyContent: 'center', alignItems: 'center', padding: '16px' }}>
          <div className="erp-card" style={{ width: 'min(440px, 94vw)', border: '1px solid rgba(245, 158, 11, 0.5)' }}>
            <h3 className="erp-section-title" style={{ color: '#fde68a' }}>Confirm {confirmAction.action.replace(/_/g, ' ')}</h3>
            <p className="erp-empty-inline">
              Are you sure you want to execute <strong>{confirmAction.action.replace(/_/g, ' ')}</strong> for <strong>{confirmAction.user.email}</strong>?
              This action is audited and preserves all historical transaction ownership.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="erp-btn erp-btn-secondary erp-btn-sm" onClick={() => setConfirmAction(null)}>Cancel</button>
              <button type="button" disabled={busy} className="erp-btn erp-btn-danger erp-btn-sm" onClick={executeConfirmedAction}>
                {busy ? 'Applying…' : 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}

      {!readOnlyDirectory && showAddWizard && (
        <AddUserWizardModal
          onClose={() => setShowAddWizard(false)}
          roles={roles}
          rbacRoles={rbacRoles}
          permissions={permissions}
          projects={projects}
          existingEmails={users.map((u) => u.email)}
        />
      )}

      {!readOnlyDirectory && showManageRoles && (
        <ManageRolesModal
          onClose={() => setShowManageRoles(false)}
          roles={roles}
          rbacRoles={rbacRoles}
          modules={modules}
          permissions={permissions}
        />
      )}
    </ErpModuleShell>
  );
}
