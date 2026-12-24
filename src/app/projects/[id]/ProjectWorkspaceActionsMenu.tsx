'use client';

import React, { useState } from 'react';
import { ErpActionMenu } from '@/components/erp';
import EditProjectModal, { type EditableProjectRecord } from '../EditProjectModal';

export default function ProjectWorkspaceActionsMenu({
  project,
  docCount,
  companies,
  managers,
  canEditProject,
  canAssignManager,
  isGlobalSuperAdmin,
}: {
  project: EditableProjectRecord;
  docCount: number;
  companies: Array<{ id: string; code: string; legalName: string; status: string }>;
  managers: Array<{ id: string; name: string; role: string }>;
  canEditProject: boolean;
  canAssignManager: boolean;
  isGlobalSuperAdmin: boolean;
}) {
  const [showEdit, setShowEdit] = useState(false);

  return (
    <>
      <ErpActionMenu
        label="Project Actions"
        variant="secondary"
        size="sm"
        testId="project-tools-menu"
        items={[
          { id: 'scheduling', label: 'WBS / Gantt / PERT-CPM Schedule', href: `/projects/${project.id}/scheduling` },
          { id: 'doc-intake', label: 'Document Vault & Intake', href: `/projects/${project.id}/documents`, badge: String(docCount) },
          { id: 'uboq-workbench', label: 'BOQ Verification Workbench', href: `/projects/${project.id}/uboq`, dividerBefore: true },
          { id: 'uboq-templates', label: 'Universal BOQ Reports (T0–T12)', href: `/projects/${project.id}/uboq/templates` },
          { id: 'mrf-create', label: 'Create Material Request (MRF)', href: `/material-requests/create?projectId=${encodeURIComponent(project.id)}`, dividerBefore: true },
          { id: 'collections', label: 'Project Collections (AR)', href: `/collections?projectId=${encodeURIComponent(project.id)}` },
          ...(canEditProject
            ? [
                {
                  id: 'lifecycle-edit',
                  label: 'Edit Project',
                  dividerBefore: true,
                  onClick: () => setShowEdit(true),
                },
              ]
            : []),
          {
            id: 'lifecycle-archive',
            label: 'Archive Project (Governed)',
            dividerBefore: !canEditProject,
            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=ARCHIVE_PROJECT`,
          },
          {
            id: 'lifecycle-reset',
            label: 'Reset Project (Governed)',
            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=RESET_TRANSACTIONS`,
          },
          {
            id: 'lifecycle-delete',
            label: 'Delete Project (Governed)',
            danger: true,
            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=DELETE_PROJECT`,
          },
          {
            id: 'lifecycle-restore',
            label: 'Restore Project (Governed)',
            href: `/settings?section=lifecycle&projectId=${encodeURIComponent(project.id)}&op=RECOVER_PROJECT`,
          },
        ]}
      />

      {showEdit && (
        <EditProjectModal
          project={project}
          companies={companies}
          managers={managers}
          canAssignManager={canAssignManager}
          isGlobalSuperAdmin={isGlobalSuperAdmin}
          onClose={() => setShowEdit(false)}
        />
      )}
    </>
  );
}
