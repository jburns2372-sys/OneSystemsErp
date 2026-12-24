"use client";

import React from "react";
import Link from "next/link";
import { FiFileText, FiLock, FiDownload, FiTrash2, FiMaximize } from "react-icons/fi";
import { deleteAccomplishmentFileAction } from "@/app/actions/accomplishmentFileActions";
import { ErpModuleShell, ErpFormSection, ErpStatusBadge, inferStatusTone, formatPhp } from "@/components/erp";

export default function ProgressBillingsClient({ projects }: { projects: any[] }) {
  return (
    <ErpModuleShell
      title="Progress Billings Archive"
      subtitle="View and manage saved Accomplishment Report and Progress Billing workbook files."
      breadcrumbs={[
        { label: "Dashboard", href: "/" },
        { label: "Accomplishments", href: "/accomplishments" },
        { label: "Saved Files" },
      ]}
      testId="legacy-progress-billings-files"
    >
      <div className="erp-form-grid-2">
        {projects.map((project) => (
          <ErpFormSection
            key={project.id}
            title={project.name}
            subtitle={`Contract Amount: ${formatPhp(project.contractAmount || 0)}`}
            badge={String(project.status || "ACTIVE")}
            badgeTone={inferStatusTone(project.status || "ACTIVE")}
          >
            <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-secondary)" }}>
              Saved Billings / Accomplishments
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {project.projectAccomplishmentFiles?.map((file: any) => (
                <div
                  key={file.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    padding: "12px",
                    background: "rgba(9, 13, 22, 0.72)",
                    border: "1px solid var(--glass-border)",
                    borderRadius: "10px",
                    gap: "10px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    {file.isLockedOriginal ? (
                      <FiLock size={16} style={{ color: "var(--accent-color)", flexShrink: 0 }} />
                    ) : (
                      <FiFileText size={16} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p
                        style={{
                          fontSize: "0.86rem",
                          fontWeight: 600,
                          color: "var(--text-primary)",
                          margin: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {file.fileName}
                      </p>
                      <p style={{ fontSize: "0.74rem", color: "var(--text-muted)", margin: "2px 0 0 0" }}>
                        Saved: {new Date(file.createdAt).toLocaleDateString()} · {(file.fileSize / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    {file.isLockedOriginal && <ErpStatusBadge label="LOCKED" tone="info" size="xs" />}
                  </div>

                  <div
                    style={{
                      paddingTop: "10px",
                      borderTop: "1px solid var(--glass-border)",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                    }}
                  >
                    <Link href={`/accomplishments/view/${file.id}`} className="erp-btn erp-btn-primary erp-btn-xs">
                      <FiMaximize size={12} />
                      <span>Open Grid</span>
                    </Link>
                    <a href={file.originalFilePath} download className="erp-btn erp-btn-secondary erp-btn-xs">
                      <FiDownload size={12} />
                      <span>Download Excel</span>
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!confirm("Delete this billing file?")) return;
                        await deleteAccomplishmentFileAction(file.id);
                      }}
                      className="erp-btn erp-btn-danger erp-btn-xs"
                      style={{ marginLeft: "auto" }}
                      title="Delete"
                    >
                      <FiTrash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}

              {(!project.projectAccomplishmentFiles || project.projectAccomplishmentFiles.length === 0) && (
                <div className="erp-state-box" style={{ padding: "16px" }}>
                  <span className="erp-state-desc">No billings saved yet.</span>
                </div>
              )}
            </div>
          </ErpFormSection>
        ))}

        {projects.length === 0 && (
          <div className="erp-state-box erp-form-span-full">
            <span className="erp-state-desc">No active projects found.</span>
          </div>
        )}
      </div>
    </ErpModuleShell>
  );
}
