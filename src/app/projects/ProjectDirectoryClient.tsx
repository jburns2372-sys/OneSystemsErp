'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ErpActionMenu,
  ErpFilterToolbar,
  ErpKpiStrip,
  ErpModuleShell,
  ErpStatusBadge,
  formatPhp,
} from '@/components/erp';
import { formatHumanDateUtc } from '@/lib/projects/timeline';
import ProjectStartButton from './ProjectStartButton';
import ManagerAssigner from './ManagerAssigner';
import EditProjectModal, { type EditableProjectRecord } from './EditProjectModal';
import type { EligibleProjectManager } from '@/lib/projects/manager-eligibility';

export interface ProjectDirectoryRow {
  id: string;
  name: string;
  contractNumber: string | null;
  client: string | null;
  location: string | null;
  projectCategory: string | null;
  description: string | null;
  status: string;
  companyId: string | null;
  companyCode: string | null;
  companyName: string | null;
  managerId: string | null;
  effectiveManager: { id: string; name: string | null; role: string } | null;
  originalContract: number;
  approvedVoNet: number;
  revisedContract: number;
  contractorMaterialsBudget: number | null;
  materialsCount: number;
  progressPct: number;
  startDate: string | null;
  targetCompletionDate: string | null;
  durationDays: number | null;
  documentCount: number;
}

export default function ProjectDirectoryClient({
  projects,
  authorizedCompanies,
  activeCompanyId,
  scopeLabel,
  scopeMode,
  eligibleManagers,
  canCreateProject,
  canEditProject,
  canAssignManager,
  isGlobalSuperAdmin,
  discoveryStatus,
  discoveryMessage,
  discoveryDiagnosticCode,
  recentOnly,
}: {
  projects: ProjectDirectoryRow[];
  authorizedCompanies: Array<{ id: string; code: string; legalName: string; status: string }>;
  activeCompanyId: string | null;
  scopeLabel: string;
  scopeMode: string;
  eligibleManagers: EligibleProjectManager[];
  canCreateProject: boolean;
  canEditProject: boolean;
  canAssignManager: boolean;
  isGlobalSuperAdmin: boolean;
  discoveryStatus: string;
  discoveryMessage?: string;
  discoveryDiagnosticCode?: string;
  recentOnly: boolean;
}) {
  const [search, setSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState<string>(activeCompanyId || 'ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [editingProject, setEditingProject] = useState<EditableProjectRecord | null>(null);

  const managerUsers = useMemo(
    () => eligibleManagers.map((u) => ({ id: u.id, name: u.name, role: u.role })),
    [eligibleManagers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (companyFilter !== 'ALL' && p.companyId !== companyFilter) return false;
      if (statusFilter === 'ACTIVE_ONLY' && String(p.status || '').toUpperCase() === 'ARCHIVED') return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'ACTIVE_ONLY' && String(p.status || '').toUpperCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        String(p.contractNumber || '').toLowerCase().includes(q) ||
        String(p.companyName || '').toLowerCase().includes(q) ||
        String(p.companyCode || '').toLowerCase().includes(q) ||
        String(p.location || '').toLowerCase().includes(q) ||
        String(p.effectiveManager?.name || '').toLowerCase().includes(q)
      );
    });
  }, [projects, companyFilter, statusFilter, search]);

  const totalOriginal = filtered.reduce((s, p) => s + p.originalContract, 0);
  const totalRevised = filtered.reduce((s, p) => s + p.revisedContract, 0);
  const totalMaterials = filtered.reduce((s, p) => s + (p.contractorMaterialsBudget ?? 0), 0);
  const totalDocs = filtered.reduce((s, p) => s + p.documentCount, 0);

  return (
    <ErpModuleShell
      title="Projects Directory"
      subtitle="Multi-company construction project portfolio with authoritative contractor ownership, contract revisions, materials budgets, progress, timelines, and governed lifecycle controls."
      scopeLabel={scopeLabel}
      scopeMode={scopeMode}
      breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Projects' }]}
      testId="projects-directory-shell"
      actions={
        canCreateProject ? (
          <ProjectStartButton
            eligibleManagers={eligibleManagers}
            canAssignManager={canAssignManager}
            authorizedCompanies={authorizedCompanies}
            defaultCompanyId={activeCompanyId}
          />
        ) : undefined
      }
    >
      {recentOnly && (
        <div role="status" data-testid="projects-recent-only" className="erp-alert erp-alert-info">
          Recent projects from your benchmark imports. The full directory is temporarily unavailable.
        </div>
      )}
      {discoveryStatus !== 'OK' && !recentOnly && (
        <div
          role="alert"
          data-testid="projects-discovery-error"
          className={`erp-alert ${discoveryStatus === 'DISCOVERY_RPC_UNAVAILABLE' ? 'erp-alert-warning' : 'erp-alert-error'}`}
        >
          <strong>Project directory discovery warning:</strong> {discoveryMessage}{' '}
          {discoveryDiagnosticCode && <code>[{discoveryDiagnosticCode}]</code>}
        </div>
      )}

      <ErpKpiStrip
        items={[
          { label: 'Authorized Projects', value: String(filtered.length), sublabel: `${authorizedCompanies.length} authorized ${authorizedCompanies.length === 1 ? 'company' : 'companies'}`, accent: 'cyan' },
          { label: 'Revised Contract Total', value: formatPhp(totalRevised), sublabel: `Original ${formatPhp(totalOriginal)}`, accent: 'blue' },
          { label: 'Contractor Materials Budget', value: formatPhp(totalMaterials), sublabel: 'Decomposed physical materials target', accent: 'green' },
          { label: 'Vaulted Documents', value: String(totalDocs), sublabel: 'Encrypted source & baseline files', accent: 'purple', href: '/documents' },
        ]}
      />

      <ErpFilterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Filter by project name, contract ref, contractor company, location, or PM…"
        filters={[
          ...(authorizedCompanies.length > 1
            ? [
                {
                  id: 'company',
                  label: 'Company',
                  value: companyFilter,
                  onChange: setCompanyFilter,
                  options: [
                    { value: 'ALL', label: `All Companies (${authorizedCompanies.length})` },
                    ...authorizedCompanies.map((c) => ({ value: c.id, label: `${c.legalName} (${c.code})` })),
                  ],
                },
              ]
            : []),
          {
            id: 'status',
            label: 'Status',
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: 'ALL', label: 'All Statuses' },
              { value: 'ACTIVE', label: 'Active' },
              { value: 'PLANNING', label: 'Planning' },
              { value: 'COMPLETED', label: 'Completed' },
              { value: 'ARCHIVED', label: 'Archived' },
            ],
          },
        ]}
      />

      <div className="erp-table-wrap">
        <div className="erp-table-scroll">
          <table className="erp-table" data-testid="projects-directory-table">
            <thead>
              <tr>
                <th>Project Name</th>
                <th>Contractor Company</th>
                <th>Project Manager</th>
                <th style={{ textAlign: 'right' }}>Contract Value</th>
                <th style={{ textAlign: 'right' }}>Revised Contract</th>
                <th style={{ textAlign: 'right' }}>Materials Budget</th>
                <th>Progress</th>
                <th>Timeline</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {discoveryStatus !== 'OK' && !recentOnly ? (
                <tr>
                  <td colSpan={10} className="erp-table-empty">
                    Unable to verify authorized project list ({discoveryDiagnosticCode || discoveryStatus}).
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="erp-table-empty">
                    No projects match the selected Contractor Company and filter criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((project) => (
                  <tr key={project.id} data-testid={`project-row-${project.id}`}>
                    <td style={{ minWidth: '210px' }}>
                      <Link
                        href={`/projects/${project.id}`}
                        style={{ color: '#f8fafc', fontWeight: 700, textDecoration: 'none', display: 'block' }}
                      >
                        {project.name}
                      </Link>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {project.contractNumber ? `${project.contractNumber} · ` : ''}
                        {project.location || 'No site specified'}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 600, color: '#e2e8f0', fontSize: '0.82rem' }}>
                        {project.companyName || 'Unassigned'}
                      </div>
                      {project.companyCode && (
                        <div style={{ fontSize: '0.72rem', color: '#38bdf8' }}>{project.companyCode}</div>
                      )}
                    </td>
                    <td>
                      <ManagerAssigner
                        projectId={project.id}
                        currentManager={project.effectiveManager}
                        users={managerUsers}
                        canEdit={canAssignManager}
                      />
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#cbd5e1' }}>
                      {project.originalContract > 0 ? formatPhp(project.originalContract) : 'Pending'}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ fontWeight: 700, color: '#f8fafc' }}>
                        {project.revisedContract > 0 ? formatPhp(project.revisedContract) : 'Pending'}
                      </div>
                      {project.approvedVoNet !== 0 && (
                        <div style={{ fontSize: '0.72rem', color: '#a78bfa' }}>
                          VO {formatPhp(project.approvedVoNet, { signed: true })}
                        </div>
                      )}
                    </td>
                    <td
                      style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                      data-testid={`project-materials-budget-${project.id}`}
                    >
                      {project.contractorMaterialsBudget !== null ? (
                        <>
                          <div style={{ fontWeight: 700, color: '#34d399' }}>
                            {formatPhp(project.contractorMaterialsBudget)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                            {project.materialsCount} materials
                          </div>
                        </>
                      ) : (
                        <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>Pending benchmark</span>
                      )}
                    </td>
                    <td style={{ minWidth: '105px' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f8fafc', marginBottom: '4px' }}>
                        {project.progressPct.toFixed(1)}%
                      </div>
                      <div style={{ height: '6px', borderRadius: '999px', background: 'rgba(148,163,184,0.2)', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, project.progressPct))}%`,
                            height: '100%',
                            background: project.progressPct >= 99.9 ? '#10b981' : '#38bdf8',
                          }}
                        />
                      </div>
                    </td>
                    <td style={{ fontSize: '0.78rem', color: '#cbd5e1', whiteSpace: 'nowrap' }}>
                      <div>{formatHumanDateUtc(project.startDate, 'Pending')}</div>
                      <div style={{ color: 'var(--text-secondary)' }}>
                        → {formatHumanDateUtc(project.targetCompletionDate, 'Pending')}
                      </div>
                    </td>
                    <td>
                      <ErpStatusBadge label={project.status} size="xs" />
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <ErpActionMenu
                        label="Actions"
                        variant="secondary"
                        size="xs"
                        testId={`project-actions-menu-${project.id}`}
                        items={[
                          { id: 'open', label: 'Open Workspace', href: `/projects/${project.id}` },
                          { id: 'docs', label: 'Project Documents', href: `/projects/${project.id}/documents`, badge: String(project.documentCount) },
                          ...(canEditProject
                            ? [
                                {
                                  id: 'edit',
                                  label: 'Edit Project',
                                  dividerBefore: true,
                                  onClick: () =>
                                    setEditingProject({
                                      id: project.id,
                                      name: project.name,
                                      client: project.client,
                                      location: project.location,
                                      contractNumber: project.contractNumber,
                                      projectCategory: project.projectCategory,
                                      description: project.description,
                                      managerId: project.managerId,
                                      companyId: project.companyId,
                                    }),
                                },
                              ]
                            : []),
                          {
                            id: 'archive',
                            label: 'Archive Project',
                            dividerBefore: !canEditProject,
                            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=ARCHIVE_PROJECT`,
                          },
                          {
                            id: 'reset',
                            label: 'Reset Project',
                            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=RESET_TRANSACTIONS`,
                          },
                          {
                            id: 'delete',
                            label: 'Delete Project',
                            danger: true,
                            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=DELETE_PROJECT`,
                          },
                          {
                            id: 'restore',
                            label: 'Restore Project',
                            dividerBefore: true,
                            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=RECOVER_PROJECT`,
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={3}>Portfolio Totals ({filtered.length} projects · PHP)</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatPhp(totalOriginal)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatPhp(totalRevised)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#34d399' }}>{formatPhp(totalMaterials)}</td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {editingProject && (
        <EditProjectModal
          project={editingProject}
          companies={authorizedCompanies}
          managers={managerUsers}
          canAssignManager={canAssignManager}
          isGlobalSuperAdmin={isGlobalSuperAdmin}
          onClose={() => setEditingProject(null)}
        />
      )}
    </ErpModuleShell>
  );
}
